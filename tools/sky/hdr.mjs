// Radiance .hdr (RGBE, new-style RLE) reader and small helpers shared by tools/sky
import { readFileSync } from 'node:fs';
export function readHDR(file) {
  const b = readFileSync(file);
  let p = 0;
  const line = () => { let s = ''; while (p < b.length && b[p] !== 10) s += String.fromCharCode(b[p++]); p++; return s; };
  let l, W = 0, H = 0;
  while ((l = line()) !== '') if (p > b.length) throw new Error('bad header');
  const dim = line(); const m = /-Y (\d+) \+X (\d+)/.exec(dim); if (!m) throw new Error('unsupported orientation ' + dim);
  H = +m[1]; W = +m[2];
  const out = new Float32Array(W * H * 3), row = new Uint8Array(W * 4);
  for (let y = 0; y < H; y++) {
    if (b[p] === 2 && b[p + 1] === 2 && (b[p + 2] & 0x80) === 0) {
      p += 4;
      for (let c = 0; c < 4; c++) {
        let x = 0;
        while (x < W) {
          let n = b[p++];
          if (n > 128) { n -= 128; const v = b[p++]; for (let i = 0; i < n; i++) row[(x++) * 4 + c] = v; }
          else for (let i = 0; i < n; i++) row[(x++) * 4 + c] = b[p++];
        }
      }
    } else { for (let x = 0; x < W * 4; x++) row[x] = b[p++]; }
    for (let x = 0; x < W; x++) {
      const e = row[x * 4 + 3], o = (y * W + x) * 3;
      if (!e) { out[o] = out[o + 1] = out[o + 2] = 0; continue; }
      const f = Math.pow(2, e - 136);
      out[o] = (row[x * 4] + 0.5) * f; out[o + 1] = (row[x * 4 + 1] + 0.5) * f; out[o + 2] = (row[x * 4 + 2] + 0.5) * f;
    }
  }
  return { W, H, d: out };
}
// equirect convention used by the game: u = az / 2pi + 0.5 with az = atan2(x, -z); elevation from v
export function dirOf(u, v) { // v: 0 top (zenith), 1 bottom (nadir) for a full sphere
  const az = (u - 0.5) * 2 * Math.PI, el = (0.5 - v) * Math.PI;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}
export const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
