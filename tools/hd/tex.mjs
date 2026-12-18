// Encodes the HD pack's scanned materials: Poly Haven PBR maps (CC0) become GPU-compressed mip chains in two families,
// BC for desktop GPUs and ETC2/EAC for phones, written to hd/<map>/tex/<id>.<bc|etc>.bin and listed in hd/<map>/pack.json.
// usage: node build.mjs && node tools/hd/tex.mjs [map] [--src <folder>] [--synthetic] [--only id,id]
//   --src: folder with <id>_diff_2k.jpg, <id>_nor_gl_2k.jpg and <id>_arm_2k.jpg per material (default: hd-src/, not in git)
//   --synthetic: test maps (grid, arrow pointing up, domes) instead of scans, to check scale, orientation and lighting
//   --only: encode just these materials and keep the files already written for the others
// Reading JPGs needs ffmpeg on the PATH. Each scan's mean colour is matched to the game's own texture for its layer
// (measured in headless Edge), so tints, light and the baked bounce stay as they were; only the detail changes.
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { cpus } from 'node:os';
import * as C from './codec.mjs';

const SIZE = 1024, RSIZE = 512;
// id: Poly Haven asset; layer: the game's layer it replaces; size: metres per repeat (Poly Haven's real-world size);
// neutral: keep only its light and dark detail, because the game tints that layer per object
const MATS = [
  { id: 'dirty_concrete', layer: 'concrete', size: 3 },
  { id: 'worn_corrugated_iron', layer: 'corrugated', size: 1.8 },
  { id: 'green_metal_rust', layer: 'paint', size: 1, neutral: true },
  { id: 'dry_ground_01', layer: 'dirt', size: 4 },
  { id: 'asphalt_02', layer: 'asphalt', size: 3 },
  { id: 'concrete_wall_006', layer: 'concreteWall', size: 2 },
  { id: 'factory_brick', layer: 'brick', size: 1.5 },
  { id: 'container_side', layer: 'container', size: 1.94, neutral: true },
  { id: 'wood_planks', layer: 'wood', size: 1.5 },
  // added Dec 2026; metal_plate, metal_plate_02 and dirty_tiles were tried for plate, galv and tile but are too dark
  // for those layers (the colour match ran into its gain limit of 5), so those keep the generated textures
  { id: 'grey_plaster_02', layer: 'plaster', size: 1.5 },
  { id: 'rusty_metal_02', layer: 'rust', size: 1 },
  { id: 'gravel_floor', layer: 'gravel', size: 2.25 },
  { id: 'plywood', layer: 'plywood', size: 1.2 },
  { id: 'dense_sand', layer: 'salt', size: 1.8 },
  // added Dec 2026 (round 4): two of the darker metal scans with a higher gain limit (gainMax); metal_plate is a
  // diamond tread plate, so it goes to tread (stair treads, landings) rather than plate; hessian for the sandbags
  { id: 'metal_plate', layer: 'tread', size: 0.5, neutral: true, gainMax: 9 },
  { id: 'metal_plate_02', layer: 'plate', size: 2, gainMax: 9 },
  { id: 'hessian_230', layer: 'sandbag', size: 0.27 },
];

// ---------- image processing (runs in the workers)
const S2L = new Float32Array(256);
for (let v = 0; v < 256; v++) { const c = v / 255; S2L[v] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
const L2S = new Uint8Array(4097);
for (let i = 0; i <= 4096; i++) { const x = i / 4096; L2S[i] = Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)); }
const toSrgb = x => L2S[Math.round(Math.min(1, Math.max(0, x)) * 4096)];

function readJpg(file) {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number);
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-sws_flags', 'accurate_rnd+full_chroma_int', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
  if (w !== h || (w & (w - 1)) || raw.length !== w * h * 3) throw new Error(`${file}: expected a square power-of-two RGB image, got ${w}x${h}`);
  return { w, px: new Uint8Array(raw.buffer, raw.byteOffset, raw.length) };
}
// box-filter n channels of a square float image down by factor f
function box(src, w, n, f) {
  const d = w / f, out = new Float32Array(d * d * n), k = 1 / (f * f);
  for (let y = 0; y < d; y++) for (let x = 0; x < d; x++) for (let c = 0; c < n; c++) {
    let s = 0;
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += src[((y * f + j) * w + x * f + i) * n + c];
    out[(y * d + x) * n + c] = s * k;
  }
  return out;
}
// unit normals (3 floats a texel) down by f, renormalised
function boxN(src, w, f) {
  const o = box(src, w, 3, f);
  for (let i = 0; i < o.length; i += 3) { const l = Math.hypot(o[i], o[i + 1], o[i + 2]) || 1; o[i] /= l; o[i + 1] /= l; o[i + 2] /= l; }
  return o;
}

// test maps, 2048 square, rows from the top like a JPG: grid, an arrow pointing to the top edge, domes, rough/smooth halves
function synthetic(seed) {
  const W = 2048, diff = new Uint8Array(W * W * 3), nor = new Uint8Array(W * W * 3), arm = new Uint8Array(W * W * 3);
  let s = seed * 7919 + 1; const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  const hgt = (x, y) => { const cx = (x % 256) - 128, cy = (y % 256) - 128, r2 = 90 * 90 - cx * cx - cy * cy; return r2 > 0 ? Math.sqrt(r2) * 0.5 : 0; };
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, grid = x % 256 < 6 || y % 256 < 6;
    const ax = Math.abs(x - 1024), arrow = (y > 400 && y < 1600 && ax < 60) || (y >= 250 && y <= 650 && ax < (y - 250) * 0.9);
    const v = grid ? 40 : arrow ? 235 : 120 + rnd() * 50;
    diff[i] = v; diff[i + 1] = v * 0.97; diff[i + 2] = v * 0.92;
    const dx = hgt(x + 1, y) - hgt(x - 1, y), dy = hgt(x, y + 1) - hgt(x, y - 1); // y grows downward
    let nx = -dx / 2, ny = dy / 2, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    nor[i] = Math.round((nx * 0.5 + 0.5) * 255); nor[i + 1] = Math.round((ny * 0.5 + 0.5) * 255); nor[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    arm[i] = 255; arm[i + 1] = x < 1024 ? 60 : 230; arm[i + 2] = 0;
  }
  return { diff: { w: W, px: diff }, nor: { w: W, px: nor }, arm: { w: W, px: arm } };
}

// one material: both families' files (albedo mips, then normal mips, then roughness mips)
function encode(job) {
  const { M, src, synth, target } = job;
  const I = synth ? synthetic(job.index) : {
    diff: readJpg(join(src, `${M.id}_diff_2k.jpg`)), nor: readJpg(join(src, `${M.id}_nor_gl_2k.jpg`)), arm: readJpg(join(src, `${M.id}_arm_2k.jpg`)),
  };
  const W = I.diff.w;
  if (I.nor.w !== W || I.arm.w !== W || W < SIZE) throw new Error(M.id + ': maps differ in size or are smaller than ' + SIZE);
  // texture row 0 is v = 0, the bottom of a wall: flip the pictures so their top ends up at the top
  const N = W * W, alb = new Float32Array(N * 3), nrm = new Float32Array(N * 3), rgh = new Float32Array(N);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const s = ((W - 1 - y) * W + x) * 3, d = y * W + x;
    const ao = I.arm.px[s] / 255, a = 0.5 + 0.5 * ao;
    let r = S2L[I.diff.px[s]] * a, g = S2L[I.diff.px[s + 1]] * a, b = S2L[I.diff.px[s + 2]] * a;
    if (M.neutral) r = g = b = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    alb[d * 3] = r; alb[d * 3 + 1] = g; alb[d * 3 + 2] = b;
    // OpenGL-style normal maps: green points to the top of the picture, which is +v after the flip
    let nx = I.nor.px[s] / 127.5 - 1, ny = I.nor.px[s + 1] / 127.5 - 1, nz = I.nor.px[s + 2] / 127.5 - 1;
    const l = Math.hypot(nx, ny, Math.max(nz, 0.05)) || 1; nrm[d * 3] = nx / l; nrm[d * 3 + 1] = ny / l; nrm[d * 3 + 2] = Math.max(nz, 0.05) / l;
    rgh[d] = I.arm.px[s + 1] / 255;
  }
  // mip chains: colour in linear light, normals renormalised
  const aL = [box(alb, W, 3, W / SIZE)], nL = [boxN(nrm, W, W / SIZE)], rL = [box(rgh, W, 1, W / RSIZE)];
  for (let s = SIZE; s > 1; s >>= 1) { aL.push(box(aL[aL.length - 1], s, 3, 2)); nL.push(boxN(nL[nL.length - 1], s, 2)); }
  for (let s = RSIZE; s > 1; s >>= 1) rL.push(box(rL[rL.length - 1], s, 1, 2));
  // match the mean colour of the game's own texture for this layer
  const top = aL[aL.length - 1], gain = [0, 1, 2].map(c => Math.min(M.gainMax || 5, Math.max(0.2, target.alb[c] / Math.max(1e-4, top[c]))));
  const parts = { bc: [], etc: [] };
  let s = SIZE;
  for (const lv of aL) {
    const rgb = new Uint8Array(s * s * 3);
    for (let i = 0; i < s * s * 3; i++) rgb[i] = toSrgb(lv[i] * gain[i % 3]);
    parts.bc.push(C.bc1(rgb, s, s)); parts.etc.push(C.etc2(rgb, s, s)); s >>= 1;
  }
  s = SIZE;
  for (const lv of nL) {
    const x = new Float32Array(s * s), y = new Float32Array(s * s);
    for (let i = 0; i < s * s; i++) { x[i] = lv[i * 3] * 0.5 + 0.5; y[i] = lv[i * 3 + 1] * 0.5 + 0.5; }
    parts.bc.push(C.bc5(x, y, s, s)); parts.etc.push(C.eacRG(x, y, s, s)); s >>= 1;
  }
  s = RSIZE;
  for (const lv of rL) { parts.bc.push(C.bc4(lv, s, s)); parts.etc.push(C.eacR(lv, s, s)); s >>= 1; }
  const join2 = a => { const o = new Uint8Array(a.reduce((n, p) => n + p.length, 0)); let k = 0; for (const p of a) { o.set(p, k); k += p.length; } return o; };
  let r = 0; for (const v of rL[0]) r += v;
  return { bc: join2(parts.bc), etc: join2(parts.etc), gain: gain.map(g => +g.toFixed(3)), rough: +(r / rL[0].length).toFixed(3) };
}

if (!isMainThread) {
  try { const r = encode(workerData); parentPort.postMessage(r, [r.bc.buffer, r.etc.buffer]); }
  catch (e) { parentPort.postMessage({ error: e.message }); }
} else {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const args = process.argv.slice(2), map = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--src' && args[i - 1] !== '--only') || 'saltworks';
  const synth = args.includes('--synthetic'), si = args.indexOf('--src'), src = si >= 0 ? args[si + 1] : join(root, 'hd-src');
  const oi = args.indexOf('--only'), only = oi >= 0 ? args[oi + 1].split(',') : null;
  const keep = M => only && !only.includes(M.id) && existsSync(join(root, 'hd', map, 'tex', `${M.id}.bc.bin`)) && existsSync(join(root, 'hd', map, 'tex', `${M.id}.etc.bin`));
  const t0 = Date.now(), say = m => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s] ${m}`);
  if (!synth) for (const M of MATS) for (const k of keep(M) ? [] : ['diff', 'nor_gl', 'arm']) {
    const f = join(src, `${M.id}_${k}_2k.jpg`);
    if (!existsSync(f)) { console.error(`missing ${f} (download the 2K JPG maps from polyhaven.com, or use --synthetic)`); process.exit(1); }
  }
  // 1. the game's own textures: mean colour and metalness per layer
  const { launch } = await import('./edge.mjs');
  const port = 8500 + Math.floor(Math.random() * 200);
  const srv = spawn(process.execPath, [join(root, 'serve.mjs'), String(port)], { stdio: 'ignore' });
  const B = await launch({ onLog: () => { } });
  let means;
  try {
    await B.go(`http://127.0.0.1:${port}/?q=high&hd=0`);
    means = await B.eval(`
      for (let i = 0; i < 6000 && !(window.__sl && __sl.ready); i++) await new Promise(r => setTimeout(r, 100));
      if (!window.__sl || !__sl.ready) throw new Error('the game did not start');
      const { GFX, TG } = __sl.mod, gl = GFX.gl, n = TG.LIST.length;
      const t = GFX.tex2D(n, 1, { internal: gl.RGBA32F, type: gl.FLOAT, filter: 'nearest' }), f = GFX.fbo([t], null);
      const pr = GFX.program('texMean', 'out vec2 vUV; void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0; vUV = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }',
        'uniform sampler2DArray uAlb; uniform sampler2DArray uNrm; in vec2 vUV; out vec4 oC; void main() { float l = floor(gl_FragCoord.x); oC = vec4(textureLod(uAlb, vec3(0.5, 0.5, l), 14.0).rgb, textureLod(uNrm, vec3(0.5, 0.5, l), 14.0).w); }', '', false);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, n, 1); gl.disable(gl.BLEND); GFX.full(pr);
      const px = new Float32Array(n * 4); gl.readPixels(0, 0, n, 1, gl.RGBA, gl.FLOAT, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const out = {}; TG.LIST.forEach((L, i) => out[L.n] = { alb: [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]], metal: px[i * 4 + 3] });
      return out;`);
  } finally { B.close(); srv.kill(); }
  for (const M of MATS) if (!means[M.layer]) throw new Error('the game has no layer ' + M.layer);
  say(`measured the game's textures; encoding ${MATS.length} materials${synth ? ' (synthetic test maps)' : ''}`);
  // 2. encode, a few materials at a time
  const results = new Array(MATS.length); let next = 0;
  const pool = Math.max(1, Math.min(4, cpus().length - 1));
  await Promise.all(Array.from({ length: pool }, async () => {
    while (next < MATS.length) {
      const i = next++, M = MATS[i];
      if (keep(M)) { const t = join(root, 'hd', map, 'tex'); results[i] = { bc: readFileSync(join(t, `${M.id}.bc.bin`)), etc: readFileSync(join(t, `${M.id}.etc.bin`)), gain: ['kept'], rough: '-' }; continue; }
      results[i] = await new Promise((res, rej) => {
        const w = new Worker(fileURLToPath(import.meta.url), { workerData: { M, src, synth, index: i, target: means[M.layer] } });
        w.once('message', m => (m.error ? rej(new Error(M.id + ': ' + m.error)) : res(m))); w.once('error', rej);
      });
      say(`${M.id} -> ${M.layer}: ${(results[i].bc.length / 1048576).toFixed(2)} MB a family, colour gain ${results[i].gain.join(' ')}, roughness ${results[i].rough}`);
    }
  }));
  // 3. files and the pack description (the loader checks these sizes)
  const dir = join(root, 'hd', map), tdir = join(dir, 'tex'); mkdirSync(tdir, { recursive: true });
  const levels = s => Math.log2(s) + 1, bytes = (s, bpb) => { let n = 0; for (let l = 0; l < levels(s); l++) n += Math.max(1, Math.ceil((s >> l) / 4)) ** 2 * bpb; return n; };
  const expect = bytes(SIZE, 8) + bytes(SIZE, 16) + bytes(RSIZE, 8);
  for (const [i, M] of MATS.entries()) for (const fam of ['bc', 'etc']) {
    if (results[i][fam].length !== expect) throw new Error(`${M.id}.${fam}: ${results[i][fam].length} bytes, expected ${expect}`);
    writeFileSync(join(tdir, `${M.id}.${fam}.bin`), results[i][fam]);
  }
  const pf = join(dir, 'pack.json'), pack = existsSync(pf) ? JSON.parse(readFileSync(pf, 'utf8')) : { map };
  pack.tex = {
    size: SIZE, rsize: RSIZE, synthetic: synth || undefined,
    mats: MATS.map(M => ({ id: M.id, layer: M.layer, size: M.size, metal: +Math.min(1, Math.max(0, means[M.layer].metal)).toFixed(3) })),
    bc: { bytes: MATS.map(() => expect) }, etc: { bytes: MATS.map(() => expect) },
  };
  writeFileSync(pf, JSON.stringify(pack, null, 1) + '\n');
  const { packSizes } = await import('./common.mjs');
  packSizes(root);
  say(`wrote ${MATS.length * 2} files, ${(MATS.length * expect / 1048576).toFixed(1)} MB a family`);
}
