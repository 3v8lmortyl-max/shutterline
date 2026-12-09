// App icons for installing Shutterline to a home screen, drawn by code at build time: an amber camera shutter with a red
// recording light in its opening, on the game's dark ground. Everything sits inside the central 80% circle, so the same
// image also works as a maskable Android icon.
import { deflateSync } from 'node:zlib';

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = buf => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const head = Buffer.alloc(4), tail = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}
// 8-bit RGB PNG from a Float32Array of linear 0..1 values, 3 per pixel
function png(n, rgb) {
  const row = n * 3 + 1, raw = Buffer.alloc(row * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n * 3; x++) raw[y * row + 1 + x] = Math.round(Math.min(1, Math.max(0, rgb[y * n * 3 + x])) * 255);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const BG_IN = hex('#1c2124'), BG_OUT = hex('#08090a'), AMBER = hex('#f2b448'), BLADE = hex('#d69a3a'), GAP = hex('#0b0d0e'), HOLE = hex('#101315'), RED = hex('#ff3b30');
const R1 = 0.34, R2 = 0.285, APO = 0.115, GAPW = 0.016, DOT = 0.05, ROT = 0.26;
// the hexagonal opening and the six blade edges that run from its corners out to the ring
const RH = APO / Math.cos(Math.PI / 6);
const V = [...Array(6)].map((_, k) => [RH * Math.cos(ROT + k * Math.PI / 3), RH * Math.sin(ROT + k * Math.PI / 3)]);
const D = V.map((v, k) => { const p = V[(k + 5) % 6], dx = v[0] - p[0], dy = v[1] - p[1], l = Math.hypot(dx, dy); return [dx / l, dy / l]; });
const N = [...Array(6)].map((_, k) => [Math.cos(ROT + (k + 0.5) * Math.PI / 3), Math.sin(ROT + (k + 0.5) * Math.PI / 3)]);

function sample(x, y) {
  const r = Math.hypot(x, y);
  if (r >= R2 && r <= R1) return AMBER;
  if (r < R2) {
    if (N.every(n => x * n[0] + y * n[1] <= APO)) return r < DOT ? RED : HOLE;
    for (let k = 0; k < 6; k++) {
      const px = x - V[k][0], py = y - V[k][1];
      if (px * D[k][0] + py * D[k][1] >= 0 && Math.abs(px * D[k][1] - py * D[k][0]) < GAPW / 2) return GAP;
    }
    const lit = 0.82 + 0.18 * Math.cos(Math.atan2(y, x) + 2.2);
    return BLADE.map(c => c * lit);
  }
  const t = Math.min(1, r / 0.72);
  return BG_IN.map((c, i) => c + (BG_OUT[i] - c) * t);
}
// n x n icon, 4 x 4 samples per pixel
export function icon(n) {
  const out = new Float32Array(n * n * 3), S = 4;
  for (let py = 0; py < n; py++) for (let px = 0; px < n; px++) {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const c = sample((px + (sx + 0.5) / S) / n - 0.5, (py + (sy + 0.5) / S) / n - 0.5);
      r += c[0]; g += c[1]; b += c[2];
    }
    const o = (py * n + px) * 3; out[o] = r / (S * S); out[o + 1] = g / (S * S); out[o + 2] = b / (S * S);
  }
  return png(n, out);
}
