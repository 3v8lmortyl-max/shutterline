// ---------- HD pack (a test on Saltworks): light baked ahead of time on a PC with ray tracing, and scanned PBR materials in
// GPU-compressed formats, downloaded in the background. The game starts and plays without it. When the pack has arrived,
// the map's light is swapped for the pre-baked atlas (no bake on the device) and the listed material layers sample the
// scans instead of the generated textures (HDMAT in gfx.js), on every map: each scan is colour matched to the generated
// layer it replaces, not to a map. Files live in hd/<map>/, described by pack.json; tools/hd makes them.
// Scanned props (hd/props: meshes and atlas pages, see scan.js) come last, into extra layers of the same arrays.
const HD = (() => {
  const BASE = 'hd/', MAPS = ['saltworks'], PROPS = 'props';
  // phase: off, loading, ready, error
  const st = { want: false, map: '', phase: 'off', err: '', got: 0, total: 0, mats: 0, matsN: 0, fam: '', light: false, noTex: false, props: 0 };
  let man = null, light = null, abort = null, A = null, Nm = null, Rg = null, ph = null, onMap = '', job = 0;
  const table = new Float32Array(256), none = new Float32Array(256);
  for (let i = 0; i < 64; i++) table[i * 4] = none[i * 4] = -1;
  const ev = { light: null, change: null };
  const tick = () => ev.change && ev.change(st);

  // compressed formats this device samples natively: BC (desktop GPUs) or ETC2/EAC (phones and tablets).
  // For testing on a PC, ?hdtex=etc skips BC and ?hdtex=none keeps only the light.
  const pick = new URLSearchParams(location.search).get('hdtex') || '';
  function family() {
    const gl = GFX.gl;
    if (pick === 'none') return null;
    const s3 = gl.getExtension('WEBGL_compressed_texture_s3tc_srgb'), rg = gl.getExtension('EXT_texture_compression_rgtc');
    if (pick !== 'etc' && s3 && rg && gl.getExtension('WEBGL_compressed_texture_s3tc')) return { id: 'bc', alb: s3.COMPRESSED_SRGB_S3TC_DXT1_EXT, nrm: rg.COMPRESSED_RED_GREEN_RGTC2_EXT, rgh: rg.COMPRESSED_RED_RGTC1_EXT };
    const etc = gl.getExtension('WEBGL_compressed_texture_etc');
    if (etc) return { id: 'etc', alb: etc.COMPRESSED_SRGB8_ETC2, nrm: etc.COMPRESSED_RG11_EAC, rgh: etc.COMPRESSED_R11_EAC };
    return null;
  }

  // fetch a pack file, counting bytes for the progress line
  async function get(url, sig) {
    const r = await fetch(BASE + url, { signal: sig });
    if (!r.ok) throw new Error(url + ' (' + r.status + ')');
    if (!r.body || !r.body.getReader) { const b = new Uint8Array(await r.arrayBuffer()); st.got += b.length; tick(); return b; }
    const rd = r.body.getReader(), parts = []; let len = 0;
    for (; ;) {
      const { done, value } = await rd.read(); if (done) break;
      parts.push(value); len += value.length; st.got += value.length; tick();
    }
    const out = new Uint8Array(len); let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  async function gunzip(u8) {
    const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  // light atlas: W x H x RGBA bytes, rows from the bottom, PNG-style Paeth prediction per channel, gzip.
  // rgb: 0 is black, else 2^(lo + (c - 1) / 254 * (hi - lo)); a: sky visibility c / 255
  function unfilter(b, W, H) {
    const R = W * 4;
    for (let y = 0; y < H; y++) {
      const o = y * R;
      for (let x = 0; x < R; x++) {
        const a = x >= 4 ? b[o + x - 4] : 0, u = y ? b[o + x - R] : 0, c = x >= 4 && y ? b[o + x - R - 4] : 0;
        const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c);
        b[o + x] = (b[o + x] + (pa <= pb && pa <= pc ? a : pb <= pc ? u : c)) & 255;
      }
    }
  }
  function lightFrom(L, bytes, probes) {
    const W = L.W, H = L.H, lut = new Float32Array(256);
    for (let c = 1; c < 256; c++) lut[c] = Math.pow(2, L.lo + (c - 1) / 254 * (L.hi - L.lo));
    return {
      map: man.map, lmMax: L.lmMax, density: L.density, W, H, charts: L.charts, hash: L.hash, probes,
      fill(y0, rows, out) {
        let o = 0;
        for (let i = y0 * W * 4, e = (y0 + rows) * W * 4; i < e; i += 4) {
          out[o++] = lut[bytes[i]]; out[o++] = lut[bytes[i + 1]]; out[o++] = lut[bytes[i + 2]]; out[o++] = bytes[i + 3] / 255;
        }
      },
    };
  }

  // material arrays: albedo (sRGB), normal xy, roughness; one layer per scanned material
  const levels = s => Math.floor(Math.log2(s)) + 1;
  const lvBytes = (s, lv, bpb) => { const w = Math.max(1, s >> lv); return Math.max(1, Math.ceil(w / 4)) ** 2 * bpb; };
  function arr(fmt, size, n) {
    const gl = GFX.gl, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels(size), fmt, size, size, n);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    if (GFX.caps.aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, GFX.caps.aniso.TEXTURE_MAX_ANISOTROPY_EXT, GFX.caps.maxAniso);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    return t;
  }
  // upload one material's three mip chains into layer i; false if the GPU refused it
  function upload(fam, T, i, data) {
    const gl = GFX.gl; let o = 0;
    gl.activeTexture(gl.TEXTURE0 + 15);
    for (const [t, fmt, size, bpb] of [[A, fam.alb, T.size, 8], [Nm, fam.nrm, T.size, 16], [Rg, fam.rgh, T.rsize, 8]]) {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      for (let lv = 0; lv < levels(size); lv++) {
        const n = lvBytes(size, lv, bpb), w = Math.max(1, size >> lv);
        gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, lv, 0, 0, i, w, w, 1, fmt, data, o, n); o += n;
      }
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    return gl.getError() === gl.NO_ERROR && o === data.length;
  }
  function bindArrays(on) {
    const gl = GFX.gl;
    if (!ph) ph = GFX.tex.uHDA.t;
    GFX.setTex('uHDA', on ? A : ph, gl.TEXTURE_2D_ARRAY); GFX.setTex('uHDN', on ? Nm : ph, gl.TEXTURE_2D_ARRAY); GFX.setTex('uHDR', on ? Rg : ph, gl.TEXTURE_2D_ARRAY);
  }
  // the scans replace their layers on every map (the light is only for the pack's own map, see lightFor)
  function setMap(id) { onMap = id; GFX.setHD(st.want && man ? table : none); }

  async function load(mapId) {
    const my = ++job; abort = new AbortController(); const sig = abort.signal;
    Object.assign(st, { phase: 'loading', err: '', got: 0, total: 0, mats: 0, matsN: 0, light: false, noTex: false }); tick();
    try {
      const json = async f => JSON.parse(new TextDecoder().decode(await get(f, sig)));
      const [m, pp] = await Promise.all([json(mapId + '/pack.json'), json(PROPS + '/pack.json').catch(() => null)]);
      if (my !== job) return;
      man = m; const L = m.light, T = m.tex, fam = (T || pp) && family();
      // props need the same texture sizes as the materials, room in the layer table, and gzip in the browser
      const PT = pp && pp.tex, np = fam && PT && (!T || (PT.size === T.size && PT.rsize === T.rsize)) && typeof DecompressionStream === 'function' ? Math.min(PT.pages, TG.SPARE.length) : 0;
      const nm = fam && T ? T.mats.length : 0, TS = T || PT;
      st.fam = fam ? fam.id : ''; st.noTex = !!(T || pp) && !fam; st.matsN = nm + np;
      st.total = (L ? L.bytes + L.probeBytes : 0) + (nm ? T[fam.id].bytes.reduce((a, b) => a + b, 0) : 0) + (np ? PT[fam.id].bytes.slice(0, np).reduce((a, b) => a + b, 0) + pp.geo.bytes : 0); tick();
      // 1. light (needs DecompressionStream; without it the map keeps the light it bakes itself)
      if (L && typeof DecompressionStream === 'function') {
        const [lb, pb] = await Promise.all([get(mapId + '/' + L.file, sig), get(mapId + '/' + L.probes, sig)]);
        if (my !== job) return;
        const bytes = await gunzip(lb), praw = await gunzip(pb);
        if (bytes.length !== L.W * L.H * 4) throw new Error('light atlas size');
        unfilter(bytes, L.W, L.H);
        const n = praw.byteLength / 12, pf = new Float32Array(praw.buffer, praw.byteOffset, praw.byteLength / 4);
        light = lightFrom(L, bytes, [pf.slice(0, n), pf.slice(n, 2 * n), pf.slice(2 * n)]);
        st.light = true; tick();
        if (ev.light) ev.light(mapId);
      }
      // 2. materials, one file each, shown as they arrive
      if (nm + np) {
        A = arr(fam.alb, TS.size, nm + np); Nm = arr(fam.nrm, TS.size, nm + np); Rg = arr(fam.rgh, TS.rsize, nm + np);
        bindArrays(true);
        for (let i = 0; i < nm; i++) {
          const M = T.mats[i], data = await get(mapId + '/tex/' + M.id + '.' + fam.id + '.bin', sig);
          if (my !== job) return;
          if (!upload(fam, T, i, data)) throw new Error('the GPU refused the ' + fam.id + ' textures');
          const li = TG.L[M.layer]; if (li === undefined) continue;
          table[li * 4] = i; table[li * 4 + 1] = TG.TILE[M.layer] / M.size; table[li * 4 + 3] = M.metal || 0;
          st.mats = i + 1; setMap(onMap); tick();
          await nextFrame();
        }
      }
      // 3. scanned props: meshes, then their atlas pages into the layers after the materials
      if (np) {
        const raw = await gunzip(await get(PROPS + '/' + pp.geo.file, sig));
        if (my !== job) return;
        if (raw.length !== pp.geo.raw) throw new Error('props geometry size');
        const layers = [];
        for (let k = 0; k < np; k++) {
          const data = await get(PROPS + '/tex/page' + k + '.' + fam.id + '.bin', sig);
          if (my !== job) return;
          if (!upload(fam, PT, nm + k, data)) throw new Error('the GPU refused the ' + fam.id + ' textures');
          const li = TG.SPARE[k]; layers.push(li);
          table[li * 4] = nm + k; table[li * 4 + 1] = 1; table[li * 4 + 2] = 0; table[li * 4 + 3] = 0;
          st.mats = nm + k + 1; tick();
          await nextFrame();
        }
        for (let k = layers.length; k < PT.pages; k++) layers.push(-1);
        setMap(onMap);
        SCAN.setPack(pp, raw, layers); st.props = SCAN.st.models;
      }
      st.phase = 'ready'; tick();
    } catch (e) {
      if (my !== job) return;
      console.warn('HD pack:', e);
      st.phase = sig.aborted ? 'off' : 'error'; st.err = e.message || String(e);
      dropTex(); tick();
    }
  }
  function dropTex() {
    const gl = GFX.gl;
    for (let i = 0; i < 64; i++) { table[i * 4] = -1; table[i * 4 + 1] = table[i * 4 + 2] = table[i * 4 + 3] = 0; }
    if (st.props) SCAN.drop();
    st.props = 0;
    setMap(onMap); bindArrays(false);
    for (const t of [A, Nm, Rg]) if (t) gl.deleteTexture(t);
    A = Nm = Rg = null; st.mats = 0;
  }
  // switch the pack on or off (mapId: the map that is up now)
  function want(on, mapId) {
    st.want = !!on;
    if (!on) {
      job++; if (abort) abort.abort(); abort = null;
      light = null; man = null; st.light = false; st.phase = 'off'; dropTex(); tick();
      return;
    }
    const id = MAPS.includes(mapId) ? mapId : MAPS[0];
    if (st.phase === 'loading' || st.phase === 'ready') return;
    st.map = id; load(id);
  }
  // pre-baked light for this map, if it has arrived
  const lightFor = id => (st.want && light && light.map === id ? light : null);
  // download size in MB for this device (filled in by the tools in tools/hd)
  const SIZE = { light: 3.2, bc: 36.8, etc: 36.8, pbc: 11.3, petc: 11.3 };
  const MB = () => { const f = GFX.gl && family(), v = SIZE.light + (f ? SIZE[f.id] + SIZE['p' + f.id] : 0); return v < 10 ? +v.toFixed(1) : Math.round(v); };
  const hasTex = () => SIZE.bc > 0 || SIZE.etc > 0;
  return { st, ev, want, setMap, light: lightFor, family, MB, hasTex, MAPS };
})();
