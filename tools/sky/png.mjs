// minimal PNG writer (8-bit RGB or RGBA, per-row adaptive filters), enough for the sky tools
import { deflateSync } from 'node:zlib';
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length), t = Buffer.from(type, 'ascii');
  out.writeUInt32BE(data.length, 0); t.copy(out, 4); Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc(Buffer.concat([t, Buffer.from(data)])), 8 + data.length);
  return out;
}
export function png(W, H, ch, px) { // px: Uint8Array W*H*ch, rows top to bottom
  const R = W * ch, raw = Buffer.alloc((R + 1) * H), cand = [0, 1, 2, 3, 4].map(() => Buffer.alloc(R));
  for (let y = 0; y < H; y++) {
    const o = y * R;
    let best = 0, bs = Infinity;
    for (let f = 0; f < 5; f++) {
      const c = cand[f]; let s = 0;
      for (let x = 0; x < R; x++) {
        const v = px[o + x], a = x >= ch ? px[o + x - ch] : 0, u = y ? px[o + x - R] : 0, cc = x >= ch && y ? px[o + x - R - ch] : 0;
        let p = 0;
        if (f === 1) p = a; else if (f === 2) p = u; else if (f === 3) p = (a + u) >> 1;
        else if (f === 4) { const q = a + u - cc, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - cc); p = pa <= pb && pa <= pc ? a : pb <= pc ? u : cc; }
        const r = (v - p) & 255; c[x] = r; s += r < 128 ? r : 256 - r;
      }
      if (s < bs) { bs = s; best = f; }
    }
    raw[y * (R + 1)] = best; cand[best].copy(raw, y * (R + 1) + 1);
  }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(H, 4); ih[8] = 8; ih[9] = ch === 4 ? 6 : 2; ih[10] = ih[11] = ih[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
