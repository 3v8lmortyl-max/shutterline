// ---------- scanned props (HD pack): Poly Haven models placed around the map in place of, or beside, procedural props ----------
// The map lists placements in ctx.scan ({ m: cell id, p, yaw, pitch, roll, s, tint }). Props that the scans replace are
// built as procedural stand-ins in ctx.rep (lightmapped, with collision), which is what the low tier and a game without the
// pack draw. When the HD pack's props have arrived (hd/props, made by tools/hd/props.mjs), the stand-ins are hidden and
// the scans are drawn instead: probe lit like the other static objects, merged into cells of the map with two levels of
// detail, and drawn into the static sun shadow map. Dressing that has no stand-in (rocks, debris) only shows with the pack.
// Scene hooks: SCAN.after(ctx, world) when a map's meshes are built, SCAN.draw(eye) in the main pass.
const SCAN = (() => {
  // tunables: cell size (m), distance where the detailed meshes give way to the light ones, how far small dressing is drawn
  const CFG = { cell: 16, lod: 22, smallFar: 48, smallSize: 0.7 };
  let pack = null; // { geo: {id: [lod0, lod1]}, cells: {id: {geo, layer, uv}} }
  let ctx = null, stand = [], depthRef = null, groups = [], active = false, pending = false;
  const st = { models: 0, groups: 0, tris0: 0, tris1: 0, verts: 0, placed: 0 };

  // ---------- decoding the pack (called by HD once the geometry and the atlas pages are on the GPU)
  // P: pack.json; raw: geo.bin unzipped; layers: vertex layer index for each atlas page (-1 when there is none)
  function setPack(P, raw, layers) {
    const geo = {};
    for (const g of P.geo.list) {
      let o = g.o; const lods = [];
      for (const L of g.lods) {
        const nv = L.nv, ni = L.ni, pad = n => (n + 3) & ~3;
        const qp = new Uint16Array(raw.buffer, raw.byteOffset + o, nv * 3); o += pad(nv * 6);
        const qn = new Int8Array(raw.buffer, raw.byteOffset + o, nv * 2); o += pad(nv * 2);
        const qu = new Uint16Array(raw.buffer, raw.byteOffset + o, nv * 2); o += nv * 4;
        const ix = new Uint16Array(raw.buffer, raw.byteOffset + o, ni).slice(); o += pad(ni * 2);
        const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), tan = new Float32Array(nv * 4);
        for (let i = 0; i < nv; i++) {
          for (let c = 0; c < 3; c++) pos[i * 3 + c] = g.mn[c] + qp[i * 3 + c] / 65535 * (g.mx[c] - g.mn[c]);
          let x = qn[i * 2] / 127, y = qn[i * 2 + 1] / 127, z = 1 - Math.abs(x) - Math.abs(y);
          if (z < 0) { const ox = x; x = (1 - Math.abs(y)) * Math.sign(ox || 1); y = (1 - Math.abs(ox)) * Math.sign(y || 1); }
          const l = Math.hypot(x, y, z) || 1; nor[i * 3] = x / l; nor[i * 3 + 1] = y / l; nor[i * 3 + 2] = z / l;
          uv[i * 2] = qu[i * 2] / 65535; uv[i * 2 + 1] = qu[i * 2 + 1] / 65535;
        }
        tangents(pos, nor, uv, ix, tan);
        lods.push({ pos, nor, uv, tan, ix, nv, ni });
      }
      geo[g.id] = { lods, mn: g.mn, mx: g.mx };
    }
    const cells = {};
    for (const c of P.cells) if (layers[c.page] >= 0 && geo[c.geo]) cells[c.id] = { geo: geo[c.geo], layer: layers[c.page], uv: c.uv };
    pack = { geo, cells };
    st.models = Object.keys(cells).length;
    rebuild();
  }
  function drop() { pack = null; st.models = 0; rebuild(); }
  // per-vertex tangents from the uv layout (u along the tangent, v along the bitangent), handedness in w
  function tangents(pos, nor, uv, ix, out) {
    const nv = pos.length / 3, t = new Float32Array(nv * 3), b = new Float32Array(nv * 3);
    for (let k = 0; k < ix.length; k += 3) {
      const i0 = ix[k], i1 = ix[k + 1], i2 = ix[k + 2];
      const e1 = [pos[i1 * 3] - pos[i0 * 3], pos[i1 * 3 + 1] - pos[i0 * 3 + 1], pos[i1 * 3 + 2] - pos[i0 * 3 + 2]];
      const e2 = [pos[i2 * 3] - pos[i0 * 3], pos[i2 * 3 + 1] - pos[i0 * 3 + 1], pos[i2 * 3 + 2] - pos[i0 * 3 + 2]];
      const du1 = uv[i1 * 2] - uv[i0 * 2], dv1 = uv[i1 * 2 + 1] - uv[i0 * 2 + 1], du2 = uv[i2 * 2] - uv[i0 * 2], dv2 = uv[i2 * 2 + 1] - uv[i0 * 2 + 1];
      const d = du1 * dv2 - du2 * dv1; if (Math.abs(d) < 1e-14) continue;
      const r = 1 / d;
      for (const i of [i0, i1, i2]) for (let c = 0; c < 3; c++) { t[i * 3 + c] += (e1[c] * dv2 - e2[c] * dv1) * r; b[i * 3 + c] += (e2[c] * du1 - e1[c] * du2) * r; }
    }
    for (let i = 0; i < nv; i++) {
      const n = [nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]];
      let tx = t[i * 3], ty = t[i * 3 + 1], tz = t[i * 3 + 2];
      const d = tx * n[0] + ty * n[1] + tz * n[2]; tx -= n[0] * d; ty -= n[1] * d; tz -= n[2] * d;
      let l = Math.hypot(tx, ty, tz);
      if (l < 1e-8) { const a = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]; tx = a[1] * n[2] - a[2] * n[1]; ty = a[2] * n[0] - a[0] * n[2]; tz = a[0] * n[1] - a[1] * n[0]; l = Math.hypot(tx, ty, tz); }
      tx /= l; ty /= l; tz /= l;
      const cx = n[1] * tz - n[2] * ty, cy = n[2] * tx - n[0] * tz, cz = n[0] * ty - n[1] * tx;
      const w = cx * b[i * 3] + cy * b[i * 3 + 1] + cz * b[i * 3 + 2] < 0 ? -1 : 1;
      out[i * 4] = tx; out[i * 4 + 1] = ty; out[i * 4 + 2] = tz; out[i * 4 + 3] = w;
    }
  }

  // ---------- merged meshes per map cell
  function free() {
    for (const g of groups) { GFX.freeMesh(g.m0); GFX.freeMesh(g.m1); }
    groups = []; st.groups = st.tris0 = st.tris1 = st.verts = st.placed = 0;
  }
  const M = new Float32Array(16);
  function put(b, c, L, P) {
    M4.trs(M, P.p[0], P.p[1], P.p[2], P.yaw || 0, P.pitch || 0, P.roll || 0, P.s || 1);
    const s = P.s || 1, u0 = c.uv[0], v0 = c.uv[1], su = c.uv[2], i0 = b.nv;
    b.lay = c.layer; b.tint(P.tint || [1, 1, 1]);
    const hgt = Math.max(0.05, (c.geo.mx[1] - c.geo.mn[1]) * s), cao = P.noContact ? 1 : 0;
    for (let i = 0; i < L.nv; i++) {
      const x = L.pos[i * 3], y = L.pos[i * 3 + 1], z = L.pos[i * 3 + 2];
      const wx = M[0] * x + M[4] * y + M[8] * z + M[12], wy = M[1] * x + M[5] * y + M[9] * z + M[13], wz = M[2] * x + M[6] * y + M[10] * z + M[14];
      const nx = L.nor[i * 3], ny = L.nor[i * 3 + 1], nz = L.nor[i * 3 + 2], tx = L.tan[i * 4], ty = L.tan[i * 4 + 1], tz = L.tan[i * 4 + 2];
      const Nx = (M[0] * nx + M[4] * ny + M[8] * nz) / s, Ny = (M[1] * nx + M[5] * ny + M[9] * nz) / s, Nz = (M[2] * nx + M[6] * ny + M[10] * nz) / s;
      const Tx = (M[0] * tx + M[4] * ty + M[8] * tz) / s, Ty = (M[1] * tx + M[5] * ty + M[9] * tz) / s, Tz = (M[2] * tx + M[6] * ty + M[10] * tz) / s;
      // contact shading: the lower part of a prop standing on the ground sees less of the sky (no lightmap here)
      const k = cao ? 1 : Math.min(1, Math.max(0, (wy - P.p[1]) / Math.min(0.35, hgt * 0.6)));
      b.ao = 0.58 + 0.42 * k * k * (3 - 2 * k);
      b.v(wx, wy, wz, Nx, Ny, Nz, Tx, Ty, Tz, L.tan[i * 4 + 3], u0 + L.uv[i * 2] * su, v0 + L.uv[i * 2 + 1] * su);
    }
    for (let k = 0; k < L.ni; k += 3) b.tri(i0 + L.ix[k], i0 + L.ix[k + 1], i0 + L.ix[k + 2]);
    return L.ni / 3;
  }
  function rebuild() {
    free();
    active = false;
    if (pack && ctx && ctx.scan && ctx.scan.length) {
      const map = new Map();
      for (const P of ctx.scan) {
        const c = pack.cells[P.m]; if (!c) continue;
        const sz = Math.max(c.geo.mx[0] - c.geo.mn[0], c.geo.mx[1] - c.geo.mn[1], c.geo.mx[2] - c.geo.mn[2]) * (P.s || 1);
        const small = sz < CFG.smallSize;
        const key = (small ? 1 : 0) + ',' + Math.floor(P.p[0] / CFG.cell) + ',' + Math.floor(P.p[2] / CFG.cell);
        let g = map.get(key);
        if (!g) { g = { small, b0: new GEO.Builder(false, 4096), b1: new GEO.Builder(false, 1024) }; map.set(key, g); }
        st.tris0 += put(g.b0, c, c.geo.lods[0], P); st.tris1 += put(g.b1, c, c.geo.lods[1], P); st.placed++;
      }
      for (const g of map.values()) {
        if (!g.b0.nv) continue;
        st.verts += g.b0.nv + g.b1.nv;
        groups.push({ small: g.small, mn: g.b0.mn.slice(), mx: g.b0.mx.slice(), m0: g.b0.toMesh(), m1: g.b1.toMesh() });
      }
      st.groups = groups.length;
      active = groups.length > 0;
    }
    shadowSoon();
  }

  // ---------- scene hooks
  // after a map's static meshes are built (SC.build, every time its light is baked): the stand-ins' chunks, drawn into the
  // lightmap and the shadow maps like the rest of the world. The bake always sees the stand-ins, so it is the same with or
  // without the pack; the static shadow map is redrawn with the scans once the bake is done.
  function after(c, world) {
    for (const s of stand) GFX.freeMesh(s.mesh);
    stand = c.rep && c.rep.nv ? c.rep.chunks(12).map(k => ({ ...k, cut: false })) : [];
    world.depth.push(...stand); world.acc.push(...stand.map(k => k.mesh));
    depthRef = world.depth;
    if (c !== ctx) { ctx = c; rebuild(); } else shadowSoon();
  }
  // static sun shadows with the scans in place of the stand-ins, once the scene is ready (never in the middle of a bake)
  function shadowSoon() {
    if (pending || typeof requestAnimationFrame !== 'function') return;
    pending = true;
    const go = () => {
      if (!SC.S.ready || !depthRef) { requestAnimationFrame(go); return; }
      pending = false;
      GFX.shadowBegin('static');
      for (const c of depthRef) if (!active || !stand.includes(c)) GFX.shadowMesh(c.mesh, undefined, c.cut);
      if (active) for (const g of groups) GFX.shadowMesh(g.m1);
      GFX.shadowEnd();
    };
    requestAnimationFrame(go);
  }
  const vis = [];
  function draw(eye) {
    if (!active) { if (stand.length) GFX.drawWorld(stand, false); return; }
    const L2 = CFG.lod * CFG.lod, F2 = CFG.smallFar * CFG.smallFar;
    for (const g of groups) {
      const dx = Math.max(g.mn[0] - eye[0], 0, eye[0] - g.mx[0]), dz = Math.max(g.mn[2] - eye[2], 0, eye[2] - g.mx[2]), d2 = dx * dx + dz * dz;
      if (g.small && d2 > F2) continue;
      if (!GFX.boxVisible(g.mn, g.mx)) continue;
      vis.push(d2 < L2 ? g.m0 : g.m1);
    }
    for (const m of vis) GFX.drawObj(m, SC.IDM);
    vis.length = 0;
  }
  return { CFG, st, setPack, drop, after, draw, get active() { return active; } };
})();
