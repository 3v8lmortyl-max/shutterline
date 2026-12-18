// Scanned props for the HD pack: Poly Haven models (CC0) become the game's own compact meshes with two levels of
// detail, and their textures are packed into 1024-pixel atlas pages (2 x 2 cells of 512) that are GPU-compressed in
// the same two families as the scanned materials (BC for desktops, ETC2/EAC for phones). src/scan.js loads them.
// usage: node tools/hd/props.mjs [--src <folder>] [--only-geo]
//   --src: folder with <model>/<model>.gltf, its .bin and textures/ as downloaded from Poly Haven (1k JPG maps;
//          default: hd-src/models, not in git). --only-geo: rewrite the meshes and keep the encoded pages.
// Reading JPGs needs ffmpeg on the PATH. Output: hd/props/pack.json, hd/props/geo.bin (gzip) and
// hd/props/tex/page<k>.<bc|etc>.bin.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import * as C from './codec.mjs';
import { simplify } from './simplify.mjs';

const PAGE = 1024, RPAGE = 512, CELL = 512, PAD = 8;
// Geometry: Poly Haven model id, triangles kept at each level of detail, a turn to apply first (radians about x, y, z),
// a uniform scale, and how far to sink the base below the ground (rocks and stumps sit in the ground, not on it).
const GEO = {
  barrel: { src: 'Barrel_01', lod: [900, 260] },
  barrel3: { src: 'barrel_03', lod: [800, 240] },
  tyre: { src: 'old_tyre', lod: [700, 220], rot: [Math.PI / 2, 0, 0] },
  barrier: { src: 'concrete_road_barrier', lod: [1100, 300] },
  barrier2: { src: 'concrete_road_barrier_02', lod: [1000, 280] },
  cement: { src: 'cement_bag', lod: [500, 160] },
  ubox: { src: 'utility_box_02', lod: [1000, 300] },
  log: { src: 'dead_tree_trunk_02', lod: [2200, 600], sink: 0.12 },
  snag: { src: 'dead_tree_trunk', lod: [1600, 420], rot: [0, 0, Math.PI / 2], sink: 0.06 },
  stump: { src: 'tree_stump_01', lod: [1600, 450], sink: 0.1 },
  branches: { src: 'dry_branches_medium_01', lod: [1400, 500] },
  boulders: { src: 'namaqualand_boulders_01', lod: [1100, 320], sink: 0.03 },
  stones: { src: 'namaqualand_stones_01', lod: [900, 260], sink: 0.012 },
  rock: { src: 'rock_07', lod: [360, 110], sink: 0.02 },
  manhole: { src: 'water_manhole_cover', lod: [400, 200], sink: 0.035 },
  trash: { src: 'trashbag', lod: [800, 240] },
  crate: { src: 'wooden_crate_02', lod: [900, 280] },
  carton: { src: 'cardboard_box_01', lod: [600, 180] },
  // building fixtures (round 5): models face +z with their backs on z = 0 or near it; skip: material names left out
  secLight: { src: 'security_light', lod: [700, 220] },
  alarm: { src: 'fire_alarm', lod: [300, 120] },
  camera: { src: 'security_camera_01', lod: [700, 220] },
  powerBox: { src: 'power_box_01', lod: [900, 260] },
  ubox1: { src: 'utility_box_01', lod: [800, 240] },
  hydrant: { src: 'fire_hydrant', lod: [1200, 360], skip: /^fire_hydrant$/ },
};
// Atlas: four cells per page, in this order. tex: the texture set's file prefix; geo: the mesh it dresses.
const CELLS = [
  { id: 'barrelRed', geo: 'barrel', tex: 'Barrel_01_explosive' }, { id: 'barrelGreen', geo: 'barrel', tex: 'Barrel_01_oxide_green' },
  { id: 'barrelYellow', geo: 'barrel', tex: 'Barrel_01_radiation' }, { id: 'barrelBlue', geo: 'barrel3', tex: 'barrel_03' },
  { id: 'tyre', geo: 'tyre', tex: 'old_tyre' }, { id: 'barrier', geo: 'barrier', tex: 'concrete_road_barrier' },
  { id: 'cement', geo: 'cement', tex: 'cement_bag' }, { id: 'ubox', geo: 'ubox', tex: 'utility_box_02' },
  { id: 'log', geo: 'log', tex: 'dead_tree_trunk_02' }, { id: 'snag', geo: 'snag', tex: 'dead_tree_trunk' },
  { id: 'stump', geo: 'stump', tex: 'tree_stump_01' }, { id: 'branches', geo: 'branches', tex: 'dry_branches_medium_01' },
  { id: 'boulders', geo: 'boulders', tex: 'namaqualand_boulders_01' }, { id: 'stones', geo: 'stones', tex: 'namaqualand_stones_01' },
  { id: 'rock', geo: 'rock', tex: 'rock_07' }, { id: 'manhole', geo: 'manhole', tex: 'water_manhole_cover' },
  { id: 'trash', geo: 'trash', tex: 'trashbag', small: true }, { id: 'crate', geo: 'crate', tex: 'wooden_crate_02' },
  { id: 'carton', geo: 'carton', tex: 'cardboard_box_01', small: true }, { id: 'barrier2', geo: 'barrier2', tex: 'concrete_road_barrier_02' },
  // small cells (a quarter of a big one): fixtures that are small on screen
  { id: 'secLight', geo: 'secLight', tex: 'security_light', small: true }, { id: 'alarm', geo: 'alarm', tex: 'fire_alarm', small: true },
  { id: 'camera', geo: 'camera', tex: 'security_camera_01', small: true }, { id: 'powerBox', geo: 'powerBox', tex: 'power_box_01', small: true },
  { id: 'ubox1', geo: 'ubox1', tex: 'utility_box_01', small: true }, { id: 'hydrant', geo: 'hydrant', tex: 'fire_hydrant_aged', small: true },
];
// page layout: cells take the 512-pixel slots of a page in order; a small cell takes a quarter of a slot (256 pixels),
// four of which share one slot. The atlas layers for these pages are few (TG.SPARE), so keep the page count at 5.
const SLOTS = (() => {
  const out = []; let page = 0, used = 0, quad = null;
  for (const c of CELLS) {
    if (c.small) {
      if (!quad || quad.n === 4) { if (used === 4) { page++; used = 0; } quad = { page, slot: used++, n: 0 }; }
      const q = quad.n++, s = quad.slot;
      out.push({ page: quad.page, x: (s & 1) * CELL + (q & 1) * (CELL / 2), y: (s >> 1) * CELL + (q >> 1) * (CELL / 2), size: CELL / 2 });
    } else {
      if (used === 4) { page++; used = 0; quad = null; }
      const s = used++; out.push({ page, x: (s & 1) * CELL, y: (s >> 1) * CELL, size: CELL });
    }
  }
  return out;
})();
const PAGES = SLOTS[SLOTS.length - 1].page + 1;
// baked ambient occlusion goes into the albedo (the props are probe lit, with no lightmap of their own)
const AO_K = 0.65;

// ---------- glTF reading: every primitive of every node, in model space, as one triangle list
function readGltf(dir, id, skip) {
  const g = JSON.parse(readFileSync(join(dir, id, id + '.gltf'), 'utf8'));
  const bin = readFileSync(join(dir, id, g.buffers[0].uri));
  const acc = i => {
    const a = g.accessors[i], bv = g.bufferViews[a.bufferView], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType];
    const st = bv.byteStride || n * T.BYTES_PER_ELEMENT, o = bin.byteOffset + (bv.byteOffset || 0) + (a.byteOffset || 0), out = new T(a.count * n);
    const dv = new DataView(bin.buffer);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
      const p = o + k * st + c * T.BYTES_PER_ELEMENT;
      out[k * n + c] = T === Float32Array ? dv.getFloat32(p, true) : T === Uint32Array ? dv.getUint32(p, true) : T === Uint16Array ? dv.getUint16(p, true) : dv.getUint8(p);
    }
    return out;
  };
  const mul = (a, b) => { const o = new Array(16).fill(0); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k]; return o; };
  const local = n => {
    if (n.matrix) return n.matrix.slice();
    const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0];
    return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
  };
  const P = [], Nn = [], U = [], I = [];
  const visit = (ni, parent) => {
    const n = g.nodes[ni], M = mul(parent, local(n));
    if (n.mesh !== undefined) for (const p of g.meshes[n.mesh].primitives) {
      if (skip && skip.test((g.materials[p.material] || {}).name || '')) continue;
      const pos = acc(p.attributes.POSITION), nor = acc(p.attributes.NORMAL), uv = acc(p.attributes.TEXCOORD_0), base = P.length / 3;
      for (let k = 0; k < pos.length / 3; k++) {
        const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
        P.push(M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]);
        const a = nor[k * 3], b = nor[k * 3 + 1], c = nor[k * 3 + 2];
        let nx = M[0] * a + M[4] * b + M[8] * c, ny = M[1] * a + M[5] * b + M[9] * c, nz = M[2] * a + M[6] * b + M[10] * c; const l = Math.hypot(nx, ny, nz) || 1;
        Nn.push(nx / l, ny / l, nz / l); U.push(uv[k * 2], uv[k * 2 + 1]);
      }
      const idx = p.indices !== undefined ? acc(p.indices) : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
      for (const i of idx) I.push(i + base);
    }
    for (const c of n.children || []) visit(c, M);
  };
  const ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const r of g.scenes[g.scene || 0].nodes) visit(r, ID);
  return { pos: new Float32Array(P), nor: new Float32Array(Nn), uv: new Float32Array(U), idx: Uint32Array.from(I) };
}

// turn, scale, then stand the model on y = 0 (less its sink), centred on x and z
function place(m, G) {
  const [ax, ay, az] = G.rot || [0, 0, 0], s = G.scale || 1;
  const rx = (v, a) => [v[0], v[1] * Math.cos(a) - v[2] * Math.sin(a), v[1] * Math.sin(a) + v[2] * Math.cos(a)];
  const ry = (v, a) => [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1], -v[0] * Math.sin(a) + v[2] * Math.cos(a)];
  const rz = (v, a) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a), v[2]];
  const T = v => rz(ry(rx(v, ax), ay), az);
  const n = m.pos.length / 3, mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let k = 0; k < n; k++) {
    const p = T([m.pos[k * 3], m.pos[k * 3 + 1], m.pos[k * 3 + 2]]).map(v => v * s), q = T([m.nor[k * 3], m.nor[k * 3 + 1], m.nor[k * 3 + 2]]);
    for (let c = 0; c < 3; c++) { m.pos[k * 3 + c] = p[c]; m.nor[k * 3 + c] = q[c]; mn[c] = Math.min(mn[c], p[c]); mx[c] = Math.max(mx[c], p[c]); }
  }
  const off = [-(mn[0] + mx[0]) / 2, -mn[1] - (G.sink || 0), -(mn[2] + mx[2]) / 2];
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) m.pos[k * 3 + c] += off[c];
  return m;
}

// one level of detail: the kept wedges, compacted, as quantised arrays
function lodData(m, idx) {
  const remap = new Map(), keep = [];
  const ix = new Uint16Array(idx.length);
  for (let i = 0; i < idx.length; i++) { let r = remap.get(idx[i]); if (r === undefined) { r = keep.length; remap.set(idx[i], r); keep.push(idx[i]); } ix[i] = r; }
  if (keep.length > 65535) throw new Error('too many vertices for 16-bit indices');
  return { keep, ix };
}
function encodeGeo(m, lods) {
  const n = m.pos.length / 3, mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], m.pos[k * 3 + c]); mx[c] = Math.max(mx[c], m.pos[k * 3 + c]); }
  const parts = [], meta = [];
  const pad4 = b => { const r = (4 - (b.length & 3)) & 3; return r ? Buffer.concat([b, Buffer.alloc(r)]) : b; };
  for (const idx of lods) {
    const { keep, ix } = lodData(m, idx), nv = keep.length;
    const P = new Uint16Array(nv * 3), Nn = new Int8Array(nv * 2), U = new Uint16Array(nv * 2);
    keep.forEach((w, i) => {
      for (let c = 0; c < 3; c++) P[i * 3 + c] = Math.round((m.pos[w * 3 + c] - mn[c]) / Math.max(1e-6, mx[c] - mn[c]) * 65535);
      // octahedral normal
      let x = m.nor[w * 3], y = m.nor[w * 3 + 1], z = m.nor[w * 3 + 2]; const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1; x /= s; y /= s; z /= s;
      if (z < 0) { const ox = x; x = (1 - Math.abs(y)) * Math.sign(ox || 1); y = (1 - Math.abs(ox)) * Math.sign(y || 1); }
      Nn[i * 2] = Math.round(x * 127); Nn[i * 2 + 1] = Math.round(y * 127);
      // uv inside the cell; v turned so it grows toward the top of the picture, as the game's textures do
      U[i * 2] = Math.round(Math.min(1, Math.max(0, m.uv[w * 2])) * 65535); U[i * 2 + 1] = Math.round(Math.min(1, Math.max(0, 1 - m.uv[w * 2 + 1])) * 65535);
    });
    const blk = Buffer.concat([pad4(Buffer.from(P.buffer)), pad4(Buffer.from(Nn.buffer)), Buffer.from(U.buffer), pad4(Buffer.from(ix.buffer))]);
    meta.push({ nv, ni: ix.length, bytes: blk.length }); parts.push(blk);
  }
  return { mn, mx, meta, data: Buffer.concat(parts) };
}

// ---------- textures (workers): one page of four cells, both families
const S2L = new Float32Array(256);
for (let v = 0; v < 256; v++) { const c = v / 255; S2L[v] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
const L2S = new Uint8Array(4097);
for (let i = 0; i <= 4096; i++) { const x = i / 4096; L2S[i] = Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)); }
const toSrgb = x => L2S[Math.round(Math.min(1, Math.max(0, x)) * 4096)];
function readJpg(file) {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number);
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
  return { w, h, px: new Uint8Array(raw.buffer, raw.byteOffset, raw.length) };
}
function box(src, w, n) {
  const d = w / 2, out = new Float32Array(d * d * n);
  for (let y = 0; y < d; y++) for (let x = 0; x < d; x++) for (let c = 0; c < n; c++)
    out[(y * d + x) * n + c] = (src[((y * 2) * w + x * 2) * n + c] + src[((y * 2) * w + x * 2 + 1) * n + c] + src[((y * 2 + 1) * w + x * 2) * n + c] + src[((y * 2 + 1) * w + x * 2 + 1) * n + c]) / 4;
  return out;
}
function encodePage(job) {
  const { cells, src } = job;
  const alb = new Float32Array(PAGE * PAGE * 3).fill(0.2), nrm = new Float32Array(PAGE * PAGE * 3), rgh = new Float32Array(PAGE * PAGE).fill(0.8);
  for (let i = 0; i < PAGE * PAGE; i++) nrm[i * 3 + 2] = 1;
  cells.forEach(({ cell, slot: S }) => {
    const dir = join(src, GEO[cell.geo].src, 'textures');
    const D = readJpg(join(dir, `${cell.tex}_diff_1k.jpg`)), Nm = readJpg(join(dir, `${cell.tex}_nor_gl_1k.jpg`)), A = readJpg(join(dir, `${cell.tex}_arm_1k.jpg`));
    const cx = S.x, cy = S.y, inner = S.size - 2 * PAD;
    const samp = (I, u, v, c) => { // bilinear, rows from the top of the picture
      const x = Math.min(I.w - 1, Math.max(0, u * I.w - 0.5)), y = Math.min(I.h - 1, Math.max(0, v * I.h - 0.5));
      const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(I.w - 1, x0 + 1), y1 = Math.min(I.h - 1, y0 + 1), fx = x - x0, fy = y - y0;
      const g = (xx, yy) => I.px[(yy * I.w + xx) * 3 + c];
      return (g(x0, y0) * (1 - fx) + g(x1, y0) * fx) * (1 - fy) + (g(x0, y1) * (1 - fx) + g(x1, y1) * fx) * fy;
    };
    for (let j = 0; j < S.size; j++) for (let i = 0; i < S.size; i++) {
      const u = Math.min(1, Math.max(0, (i + 0.5 - PAD) / inner)), t = Math.min(1, Math.max(0, (j + 0.5 - PAD) / inner)), v = 1 - t;
      const o = (cy + j) * PAGE + cx + i;
      const ao = samp(A, u, v, 0) / 255, k = 1 - AO_K * (1 - ao);
      for (let c = 0; c < 3; c++) {
        const s = samp(D, u, v, c), lo = Math.floor(s), f = s - lo;
        alb[o * 3 + c] = (S2L[lo] * (1 - f) + S2L[Math.min(255, lo + 1)] * f) * k;
      }
      let nx = samp(Nm, u, v, 0) / 127.5 - 1, ny = samp(Nm, u, v, 1) / 127.5 - 1, nz = Math.max(0.05, samp(Nm, u, v, 2) / 127.5 - 1);
      const l = Math.hypot(nx, ny, nz); nrm[o * 3] = nx / l; nrm[o * 3 + 1] = ny / l; nrm[o * 3 + 2] = nz / l;
      rgh[o] = samp(A, u, v, 1) / 255;
    }
  });
  // roughness at half size, then mip chains (box filters stay inside their cells until a cell is one texel)
  const r0 = new Float32Array(RPAGE * RPAGE);
  for (let y = 0; y < RPAGE; y++) for (let x = 0; x < RPAGE; x++) r0[y * RPAGE + x] = (rgh[(y * 2) * PAGE + x * 2] + rgh[(y * 2) * PAGE + x * 2 + 1] + rgh[(y * 2 + 1) * PAGE + x * 2] + rgh[(y * 2 + 1) * PAGE + x * 2 + 1]) / 4;
  const aL = [alb], nL = [nrm], rL = [r0];
  for (let s = PAGE; s > 1; s >>= 1) {
    aL.push(box(aL[aL.length - 1], s, 3));
    const nn = box(nL[nL.length - 1], s, 3); for (let i = 0; i < nn.length; i += 3) { const l = Math.hypot(nn[i], nn[i + 1], nn[i + 2]) || 1; nn[i] /= l; nn[i + 1] /= l; nn[i + 2] /= l; } nL.push(nn);
  }
  for (let s = RPAGE; s > 1; s >>= 1) rL.push(box(rL[rL.length - 1], s, 1));
  const parts = { bc: [], etc: [] };
  let s = PAGE;
  for (const lv of aL) { const rgb = new Uint8Array(s * s * 3); for (let i = 0; i < rgb.length; i++) rgb[i] = toSrgb(lv[i]); parts.bc.push(C.bc1(rgb, s, s)); parts.etc.push(C.etc2(rgb, s, s)); s >>= 1; }
  s = PAGE;
  for (const lv of nL) { const x = new Float32Array(s * s), y = new Float32Array(s * s); for (let i = 0; i < s * s; i++) { x[i] = lv[i * 3] * 0.5 + 0.5; y[i] = lv[i * 3 + 1] * 0.5 + 0.5; } parts.bc.push(C.bc5(x, y, s, s)); parts.etc.push(C.eacRG(x, y, s, s)); s >>= 1; }
  s = RPAGE;
  for (const lv of rL) { parts.bc.push(C.bc4(lv, s, s)); parts.etc.push(C.eacR(lv, s, s)); s >>= 1; }
  const join2 = a => { const o = new Uint8Array(a.reduce((n, p) => n + p.length, 0)); let k = 0; for (const p of a) { o.set(p, k); k += p.length; } return o; };
  return { bc: join2(parts.bc), etc: join2(parts.etc) };
}

if (!isMainThread) {
  try { const r = encodePage(workerData); parentPort.postMessage(r, [r.bc.buffer, r.etc.buffer]); }
  catch (e) { parentPort.postMessage({ error: e.stack || e.message }); }
} else {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const args = process.argv.slice(2), si = args.indexOf('--src'), src = si >= 0 ? args[si + 1] : join(root, 'hd-src', 'models');
  const onlyGeo = args.includes('--only-geo');
  const pi = args.indexOf('--pages'), only = pi >= 0 ? args[pi + 1].split(',').map(Number) : null; // re-encode just these pages
  const t0 = Date.now(), say = m => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s] ${m}`);
  const out = join(root, 'hd', 'props'); mkdirSync(join(out, 'tex'), { recursive: true });
  // 1. meshes
  const geos = [], blobs = []; let off = 0;
  for (const [id, G] of Object.entries(GEO)) {
    const m = place(readGltf(src, G.src, G.skip), G);
    const tris = m.idx.length / 3;
    const l0 = tris > G.lod[0] ? simplify(m.pos, m.idx, G.lod[0]) : m.idx, l1 = simplify(m.pos, l0, G.lod[1]);
    const e = encodeGeo(m, [l0, l1]);
    geos.push({ id, src: G.src, mn: e.mn.map(v => +v.toFixed(5)), mx: e.mx.map(v => +v.toFixed(5)), o: off, lods: e.meta });
    blobs.push(e.data); off += e.data.length;
    say(`${id} (${G.src}): ${tris} -> ${l0.length / 3} / ${l1.length / 3} triangles, size ${e.mx.map((v, c) => (v - e.mn[c]).toFixed(2)).join(' x ')} m`);
  }
  const raw = Buffer.concat(blobs), gz = gzipSync(raw, { level: 9 });
  writeFileSync(join(out, 'geo.bin'), gz);
  say(`geo.bin: ${(raw.length / 1024).toFixed(0)} KB, ${(gz.length / 1024).toFixed(0)} KB gzipped`);
  // 2. atlas pages
  const levels = s => Math.log2(s) + 1, bytes = (s, bpb) => { let n = 0; for (let l = 0; l < levels(s); l++) n += Math.max(1, Math.ceil((s >> l) / 4)) ** 2 * bpb; return n; };
  const expect = bytes(PAGE, 8) + bytes(PAGE, 16) + bytes(RPAGE, 8);
  if (!onlyGeo) {
    for (const c of CELLS.filter((c, i) => !only || only.includes(SLOTS[i].page))) for (const k of ['diff', 'nor_gl', 'arm']) {
      const f = join(src, GEO[c.geo].src, 'textures', `${c.tex}_${k}_1k.jpg`);
      if (!existsSync(f)) { console.error('missing ' + f); process.exit(1); }
    }
    const todo = Array.from({ length: PAGES }, (_, p) => p).filter(p => !only || only.includes(p));
    let next = 0;
    await Promise.all(Array.from({ length: 2 }, async () => {
      while (next < todo.length) {
        const p = todo[next++], cells = CELLS.map((cell, i) => ({ cell, slot: SLOTS[i] })).filter(c => c.slot.page === p);
        const r = await new Promise((res, rej) => {
          const w = new Worker(fileURLToPath(import.meta.url), { workerData: { cells, src } });
          w.once('message', m => (m.error ? rej(new Error('page ' + p + ': ' + m.error)) : res(m))); w.once('error', rej);
        });
        for (const fam of ['bc', 'etc']) {
          if (r[fam].length !== expect) throw new Error(`page ${p}.${fam}: ${r[fam].length} bytes, expected ${expect}`);
          writeFileSync(join(out, 'tex', `page${p}.${fam}.bin`), r[fam]);
        }
        say(`page ${p}: ${cells.map(c => c.cell.id).join(', ')}`);
      }
    }));
  }
  // 3. description (the loader checks these sizes)
  const u = PAD / PAGE;
  const pack = {
    note: 'Scanned props from Poly Haven (CC0); made by tools/hd/props.mjs, loaded by src/scan.js',
    geo: { file: 'geo.bin', bytes: gz.length, raw: raw.length, list: geos },
    cells: CELLS.map((c, i) => { const S = SLOTS[i]; return { id: c.id, geo: c.geo, page: S.page, uv: [+(S.x / PAGE + u).toFixed(6), +(S.y / PAGE + u).toFixed(6), +((S.size - 2 * PAD) / PAGE).toFixed(6)] }; }),
    tex: { size: PAGE, rsize: RPAGE, pages: PAGES, bc: { bytes: Array(PAGES).fill(expect) }, etc: { bytes: Array(PAGES).fill(expect) } },
  };
  writeFileSync(join(out, 'pack.json'), JSON.stringify(pack, null, 1) + '\n');
  say(`hd/props: ${PAGES} pages of ${(expect / 1048576).toFixed(2)} MB a family, geometry ${(gz.length / 1048576).toFixed(2)} MB`);
  const { packSizes } = await import('./common.mjs');
  packSizes(root);
}
