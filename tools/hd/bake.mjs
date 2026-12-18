// Bakes the HD pack's light for a map: the game runs in headless Edge, pt.js path-traces the lightmap and probes on
// the GPU, and the result is written to hd/<map>/light.bin and probes.bin (gzip), described in hd/<map>/pack.json.
// usage: node build.mjs && node tools/hd/bake.mjs [map] [--quick]   (or SPP=384 for a middle quality)
// Re-run it whenever the map's geometry changes: the game checks the chart layout and bakes on the device if it differs.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './edge.mjs';
import { paeth, packSizes } from './common.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const map = process.argv.slice(2).find(a => !a.startsWith('--')) || 'saltworks';
const quick = process.argv.includes('--quick');
// SPP=n sets a middle quality (for software GPUs, where the full bake takes hours): n samples a texel on the last bounce
const SPP = +(process.env.SPP || 0);
const OPT = SPP ? { iters: 3, sppEarly: Math.max(16, SPP >> 2), spp: SPP, per: 16, denoise: 3, probeSpp: SPP * 4, lampReach: 2 } : quick ? { iters: 2, sppEarly: 24, spp: 48, per: 8, denoise: 3, probeSpp: 256, lampReach: 2 } : { iters: 3, sppEarly: 256, spp: 2048, per: 16, denoise: 3, probeSpp: 4096, lampReach: 2 };
const ATLAS = { lmMax: 2048, density: +(process.env.DENSITY || 9) };
const t0 = Date.now(), say = m => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s] ${m}`);

const port = 8700 + Math.floor(Math.random() * 200);
const srv = spawn(process.execPath, [join(root, 'serve.mjs'), String(port)], { stdio: 'ignore' });
const B = await launch({ onLog: m => say('page: ' + m) });
try {
  await B.go(`http://127.0.0.1:${port}/?q=high&hd=0`);
  // 1. the game's own bake at the pack's atlas size seeds the first bounce
  const info = await B.eval(`
    for (let i = 0; i < 1500 && !(window.__sl && __sl.ready); i++) await new Promise(r => setTimeout(r, 100));
    if (!window.__sl || !__sl.ready) throw new Error('the game did not start (' + location.href + ', ' + document.readyState + ', ' + (document.body ? document.body.innerText.slice(0, 160).replace(/\\s+/g, ' ') : '') + ')');
    __sl.paused = true;
    if (__sl.mod.MAP.current !== ${JSON.stringify(map)}) await __sl.map(${JSON.stringify(map)});
    await __sl.mod.SC.build(__sl.ctx, { lmMax: ${ATLAS.lmMax}, density: ${ATLAS.density}, shadow: 4096, dirs: 192, dirSize: 2048 }, null);
    const i = __sl.mod.BK.info; return { W: i.lmW, H: i.lmH, charts: i.charts, density: i.density, hash: i.hash };`);
  say(`atlas ${info.W} x ${info.H}, ${info.charts} charts, ${info.density.toFixed(3)} texels/m`);
  // 2. path tracing
  await B.cmd('Runtime.evaluate', { expression: readFileSync(join(root, 'tools/hd/pt.js'), 'utf8') });
  const r = await B.eval(`const r = await PT.run(${JSON.stringify(OPT)}, m => console.log(m)); window.__out = r; return { W: r.W, H: r.H, ms: r.ms };`);
  say(`traced in ${(r.ms / 1000).toFixed(0)} s`);
  // 3. 8-bit log light (dithered), sky visibility in alpha
  const q = await B.eval(`
    const { lm, W, H } = window.__out, v = [];
    for (let i = 0; i < lm.length; i += 28) for (let c = 0; c < 3; c++) if (lm[i + c] > 0) v.push(lm[i + c]);
    v.sort((a, b) => a - b);
    const lo = Math.max(-12, Math.floor(Math.log2(v[Math.floor(v.length * 0.001)] || 1e-3))), hi = Math.min(8, Math.ceil(Math.log2(v[v.length - 1] || 1)));
    const k = 254 / (hi - lo), out = new Uint8Array(W * H * 4); let s = 12345;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
    for (let i = 0; i < W * H * 4; i += 4) {
      for (let c = 0; c < 3; c++) { const x = lm[i + c]; out[i + c] = x > 0 ? Math.max(1, Math.min(255, Math.round((Math.log2(x) - lo) * k + rnd()) + 1)) : 0; }
      out[i + 3] = Math.round(Math.min(1, Math.max(0, lm[i + 3])) * 255);
    }
    const P = window.__out.probes, pb = new Uint8Array(P[0].length * 12);
    for (let a = 0; a < 3; a++) pb.set(new Uint8Array(P[a].buffer, P[a].byteOffset, P[a].byteLength), a * P[0].byteLength);
    window.__bin = { light: out, probes: pb };
    return { lo, hi, light: out.length, probes: pb.length };`);
  const fetchBin = async name => {
    const parts = [];
    for (let o = 0; o < q[name]; o += 3 << 20) {
      const b64 = await B.eval(`const u = window.__bin.${name}.subarray(${o}, ${o + (3 << 20)}); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s);`);
      parts.push(Buffer.from(b64, 'base64'));
    }
    return Buffer.concat(parts);
  };
  const light = await fetchBin('light'), probes = await fetchBin('probes');
  const lz = gzipSync(paeth(light, info.W, info.H), { level: 9 }), pz = gzipSync(probes, { level: 9 });
  const dir = join(root, 'hd', map); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'light.bin'), lz); writeFileSync(join(dir, 'probes.bin'), pz);
  const pf = join(dir, 'pack.json'), pack = existsSync(pf) ? JSON.parse(readFileSync(pf, 'utf8')) : { map };
  pack.light = { file: 'light.bin', probes: 'probes.bin', bytes: lz.length, probeBytes: pz.length, W: info.W, H: info.H, charts: info.charts, hash: info.hash, lmMax: ATLAS.lmMax, density: info.density, lo: q.lo, hi: q.hi, spp: OPT.spp, bounces: OPT.iters };
  writeFileSync(pf, JSON.stringify(pack, null, 1) + '\n');
  packSizes(root);
  say(`light ${(lz.length / 1048576).toFixed(2)} MB, probes ${(pz.length / 1024).toFixed(0)} KB (range 2^${q.lo} to 2^${q.hi})`);
} finally { B.close(); srv.kill(); }
