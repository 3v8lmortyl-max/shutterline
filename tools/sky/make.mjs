// Makes the sky files for each map from a Poly Haven HDRI (CC0, "pure sky" versions: sky only, no ground).
//   node tools/sky/make.mjs <folder with the .hdr files>
// For each map it rotates the sky so its sun (or moon) sits where the map's light comes from, cuts the sun out of the
// image (its light becomes the map's direct sun, which casts shadows; leaving it in the sky would count it twice),
// scales the sky to the game's light units and writes:
//   hd/sky/<map>-4k.png, hd/sky/<map>-2k.png   the visible sky: upper hemisphere, RGBE in an RGBA PNG (rows: zenith to horizon)
//   src/skydata.js                               a small copy (128 x 32, RGBE, gzip, base64) that lights the map on every device
// and prints the sun and sky values to put in the map definition (env), so baked and live light agree with the picture.
import { readHDR, dirOf, luma } from './hdr.mjs';
import { png } from './png.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = process.argv[2] || '.';
const D2R = Math.PI / 180;
// az: where the map's sun stands (degrees, game convention atan2(x, -z)); sunE: the sun's irradiance / pi (luma) in
// game units, which sets the scale; or skyL: the mean sky radiance (luma) when the light source is too dim to measure.
const MAPS = {
  saltworks: { hdri: 'kloofendal_38d_partly_cloudy_puresky', az: Math.atan2(0.12, -0.83) / D2R, sunE: 2.9, cut: 3.0 },
  ferrous: { hdri: 'kloppenheim_07_puresky', az: Math.atan2(0.12, 0.78) / D2R, skyL: 0.0105, cut: 1.2 },
};
const SMALL = [128, 32];

function rgbe(r, g, b, out, o) {
  const m = Math.max(r, g, b);
  if (m < 1e-32) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0; return; }
  const e = Math.ceil(Math.log2(m) + 1e-9), f = 256 / Math.pow(2, e);
  // keep the mantissa below 256
  let k = f; if (m * k >= 255.5) k *= 0.5;
  const ee = k === f ? e : e + 1;
  out[o] = Math.min(255, Math.round(r * k)); out[o + 1] = Math.min(255, Math.round(g * k)); out[o + 2] = Math.min(255, Math.round(b * k)); out[o + 3] = ee + 128;
}
// area-weighted resample of the upper hemisphere (src rows 0 .. H/2) to w x h, with a column shift (rotation)
function hemi(src, w, h, shift) {
  const { W, H, d } = src, out = new Float32Array(w * h * 3), sx = W / w, sy = (H / 2) / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
      const X = ((xx - shift) % W + W) % W, o = (yy * W + X) * 3;
      r += d[o]; g += d[o + 1]; b += d[o + 2]; n++;
    }
    const o = (y * w + x) * 3; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
  }
  return out;
}
function encode(f, w, h) { const b = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) rgbe(f[i * 3], f[i * 3 + 1], f[i * 3 + 2], b, i * 4); return b; }

const data = {};
mkdirSync(join(root, 'hd', 'sky'), { recursive: true });
for (const [map, cfg] of Object.entries(MAPS)) {
  const S = readHDR(join(SRC, cfg.hdri + '.hdr')), { W, H, d } = S;
  // 1. the light source: brightest pixel, refined by the energy-weighted centre of what is cut out
  let mx = 0, mi = 0;
  for (let i = 0; i < W * H / 2; i++) { const L = luma(d[i * 3], d[i * 3 + 1], d[i * 3 + 2]); if (L > mx) { mx = L; mi = i; } }
  const c0 = dirOf((mi % W + 0.5) / W, (Math.floor(mi / W) + 0.5) / H);
  const R = cfg.cut * D2R, ring = [0, 0, 0]; let rn = 0;
  const pix = [];
  for (let y = 0; y < H / 2; y++) {
    const v = (y + 0.5) / H, el = (0.5 - v) * Math.PI, dO = (2 * Math.PI / W) * (Math.PI / H) * Math.cos(el);
    for (let x = 0; x < W; x++) {
      const dd = dirOf((x + 0.5) / W, v), a = Math.acos(Math.min(1, dd[0] * c0[0] + dd[1] * c0[1] + dd[2] * c0[2]));
      if (a > R * 1.6) continue;
      const o = (y * W + x) * 3;
      if (a >= R) { ring[0] += d[o]; ring[1] += d[o + 1]; ring[2] += d[o + 2]; rn++; }
      else pix.push([o, a, dO, dd]);
    }
  }
  for (let c = 0; c < 3; c++) ring[c] /= rn;
  const E = [0, 0, 0], cen = [0, 0, 0];
  for (const [o, a, dO, dd] of pix) {
    const k = 1 + 0.6 * Math.pow(1 - a / R, 2); // a soft glow stays in the sky; the rest is the sun
    for (let c = 0; c < 3; c++) {
      const rep = Math.min(d[o + c], ring[c] * k), cut = d[o + c] - rep;
      E[c] += cut * dO; d[o + c] = rep;
      const w = cut * dO; cen[0] += dd[0] * w / 3; cen[1] += dd[1] * w / 3; cen[2] += dd[2] * w / 3;
    }
  }
  const cl = Math.hypot(...cen) || 1, sd = cl > 1e-12 ? cen.map(v => v / cl) : c0;
  const az = Math.atan2(sd[0], -sd[2]) / D2R, el = Math.asin(sd[1]) / D2R;
  // 2. rotation (whole columns) that puts the source at the map's azimuth
  let shift = Math.round((cfg.az - az) / 360 * W);
  const rot = shift / W * 2 * Math.PI, ca = Math.cos(rot), sa = Math.sin(rot);
  // az' = az + rot: (sin, -cos) rotates the same way
  const sx = Math.sin(az * D2R + rot) * Math.cos(el * D2R), sz = -Math.cos(az * D2R + rot) * Math.cos(el * D2R), sy = Math.sin(el * D2R);
  // 3. scale to game units
  const sunEpi = E.map(v => v / Math.PI);
  let avg = [0, 0, 0], wsum = 0;
  for (let y = 0; y < H / 2; y++) { const el2 = (0.5 - (y + 0.5) / H) * Math.PI, w = Math.cos(el2); for (let x = 0; x < W; x += 4) { const o = (y * W + x) * 3; for (let c = 0; c < 3; c++) avg[c] += d[o + c] * w; wsum += w; } }
  avg = avg.map(v => v / wsum);
  const scale = cfg.sunE ? cfg.sunE / luma(...sunEpi) : cfg.skyL / luma(...avg);
  for (let i = 0; i < W * H * 3; i++) d[i] *= scale;
  // 4. files
  for (const [tag, w] of [['4k', 4096], ['2k', 2048]]) {
    const h = w / 4, f = hemi(S, w, h, Math.round(shift * w / W));
    writeFileSync(join(root, 'hd', 'sky', `${map}-${tag}.png`), png(w, h, 4, encode(f, w, h)));
  }
  const sm = hemi(S, SMALL[0], SMALL[1], Math.round(shift * SMALL[0] / W));
  data[map] = { w: SMALL[0], h: SMALL[1], z: gzipSync(encode(sm, SMALL[0], SMALL[1]), { level: 9 }).toString('base64'), src: cfg.hdri };
  // 5. values for the map definition: zenith cap and horizon band averages, the sun
  const band = (e0, e1) => { const s = [0, 0, 0]; let n = 0; for (let y = 0; y < SMALL[1]; y++) { const e = 90 * (1 - (y + 0.5) / SMALL[1]); if (e < e0 || e > e1) continue; for (let x = 0; x < SMALL[0]; x++) { const o = (y * SMALL[0] + x) * 3; for (let c = 0; c < 3; c++) s[c] += sm[o + c]; n++; } } return s.map(v => +(v / n).toFixed(4)); };
  const r4 = v => +v.toFixed(4);
  console.log(map, JSON.stringify({ hdri: cfg.hdri, sourceEl: +el.toFixed(2), sourceAz: +az.toFixed(2), shiftCols: shift, scale: +scale.toPrecision(4),
    sun: [r4(sx), r4(sy), r4(sz)], sunC: sunEpi.map(v => r4(v * scale)), zen: band(60, 90), hor: band(0, 8), mid: band(8, 30) }));
}
const js = `// ---------- generated by tools/sky/make.mjs: small copies of each map's sky (Poly Haven HDRIs, CC0), RGBE 128 x 32 upper hemisphere, gzip + base64. Do not edit. ----------
const SKYDATA = ${JSON.stringify(data)};
`;
writeFileSync(join(root, 'src', 'skydata.js'), js);
console.log('skydata', js.length, 'bytes');
