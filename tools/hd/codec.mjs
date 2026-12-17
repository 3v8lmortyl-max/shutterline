// Block encoders for GPU-compressed textures, written for Shutterline's HD pack (no dependencies).
// Desktop GPUs read BC: BC1 for sRGB albedo, BC4 for roughness, BC5 for normal xy. Phones read ETC2/EAC: ETC2 RGB for
// albedo (the ETC1 modes and the planar mode; the T and H modes are left out), EAC R11 for roughness, EAC RG11 for normals.
// Images: rgb is a Uint8Array of w*h*3 sRGB bytes; one channel is a Float32Array of w*h values in 0..1. Rows go in upload
// order (row 0 is texture row 0). Blocks come out row by row, 8 or 16 bytes each; texels past the edge repeat the last
// row and column. Each format has a decoder, used by tools/hd/test.mjs.

// ---- shared
function eachBlock(w, h, bpb, fn) {
  const bw = Math.max(1, Math.ceil(w / 4)), bh = Math.max(1, Math.ceil(h / 4)), out = new Uint8Array(bw * bh * bpb);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) fn(bx, by, out, (by * bw + bx) * bpb);
  return out;
}
// 4x4 texels, row-major (i = y * 4 + x), `ch` values each
function gather(src, w, h, bx, by, ch, out) {
  for (let y = 0; y < 4; y++) {
    const sy = Math.min(by * 4 + y, h - 1);
    for (let x = 0; x < 4; x++) {
      const s = (sy * w + Math.min(bx * 4 + x, w - 1)) * ch, d = (y * 4 + x) * ch;
      for (let c = 0; c < ch; c++) out[d + c] = src[s + c];
    }
  }
}
const e4 = q => (q << 4) | q, e5 = q => (q << 3) | (q >> 2), e6 = q => (q << 2) | (q >> 4);
// nearest 4/5/6-bit code for each byte value
const nearest = (bits, ex) => {
  const t = new Uint8Array(256), n = 1 << bits;
  for (let v = 0; v < 256; v++) { let b = 0; for (let q = 1; q < n; q++) if (Math.abs(ex(q) - v) < Math.abs(ex(b) - v)) b = q; t[v] = b; }
  return t;
};
const Q4 = nearest(4, e4), Q5 = nearest(5, e5), Q6 = nearest(6, e6);
const byte = v => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

// ---- BC1 (opaque, four-colour mode)
// one-colour blocks: the endpoint pair whose 2:1 mix lands closest to each byte value
const ONE5 = new Uint8Array(512), ONE6 = new Uint8Array(512);
for (const [tab, n, ex] of [[ONE5, 32, e5], [ONE6, 64, e6]])
  for (let v = 0; v < 256; v++) {
    let be = 1e9;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      const e = Math.abs((2 * ex(a) + ex(b)) / 3 - v);
      if (e < be) { be = e; tab[v * 2] = a; tab[v * 2 + 1] = b; }
    }
  }
const W0 = [1, 0, 2 / 3, 1 / 3];
const bcPal = new Float64Array(12), bcSel = new Uint8Array(16), bcBestSel = new Uint8Array(16);
function bc1Palette(q) {
  const r0 = e5(q[0]), g0 = e6(q[1]), b0 = e5(q[2]), r1 = e5(q[3]), g1 = e6(q[4]), b1 = e5(q[5]);
  bcPal[0] = r0; bcPal[1] = g0; bcPal[2] = b0; bcPal[3] = r1; bcPal[4] = g1; bcPal[5] = b1;
  bcPal[6] = (2 * r0 + r1) / 3; bcPal[7] = (2 * g0 + g1) / 3; bcPal[8] = (2 * b0 + b1) / 3;
  bcPal[9] = (r0 + 2 * r1) / 3; bcPal[10] = (g0 + 2 * g1) / 3; bcPal[11] = (b0 + 2 * b1) / 3;
}
// nearest palette entry per texel; returns the squared error
function bc1Assign(p, q, sel) {
  bc1Palette(q); let err = 0;
  for (let i = 0; i < 16; i++) {
    const r = p[i * 3], g = p[i * 3 + 1], b = p[i * 3 + 2]; let be = Infinity, bk = 0;
    for (let k = 0; k < 4; k++) {
      const dr = bcPal[k * 3] - r, dg = bcPal[k * 3 + 1] - g, db = bcPal[k * 3 + 2] - b, e = dr * dr + dg * dg + db * db;
      if (e < be) { be = e; bk = k; }
    }
    sel[i] = bk; err += be;
  }
  return err;
}
const quant565 = (a, b, q) => { q[0] = Q5[byte(a[0])]; q[1] = Q6[byte(a[1])]; q[2] = Q5[byte(a[2])]; q[3] = Q5[byte(b[0])]; q[4] = Q6[byte(b[1])]; q[5] = Q5[byte(b[2])]; };
function bc1Write(out, o, q, sel) {
  let c0 = (q[0] << 11) | (q[1] << 5) | q[2], c1 = (q[3] << 11) | (q[4] << 5) | q[5], bits = 0;
  const swap = c0 < c1;
  if (swap) { const t = c0; c0 = c1; c1 = t; }
  if (c0 !== c1) for (let i = 15; i >= 0; i--) bits = (bits << 2) | (swap ? sel[i] ^ 1 : sel[i]);
  out[o] = c0 & 255; out[o + 1] = c0 >> 8; out[o + 2] = c1 & 255; out[o + 3] = c1 >> 8;
  out[o + 4] = bits & 255; out[o + 5] = (bits >>> 8) & 255; out[o + 6] = (bits >>> 16) & 255; out[o + 7] = (bits >>> 24) & 255;
}
const ALL2 = new Uint8Array(16).fill(2);
function bc1Block(p, out, o) {
  let flat = true;
  for (let i = 3; i < 48 && flat; i += 3) flat = p[i] === p[0] && p[i + 1] === p[1] && p[i + 2] === p[2];
  if (flat) {
    const r = p[0] * 2, g = p[1] * 2, b = p[2] * 2;
    bc1Write(out, o, [ONE5[r], ONE6[g], ONE5[b], ONE5[r + 1], ONE6[g + 1], ONE5[b + 1]], ALL2);
    return;
  }
  // principal axis of the colours (power iteration from the covariance row with the most spread)
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < 48; i += 3) { mr += p[i]; mg += p[i + 1]; mb += p[i + 2]; }
  mr /= 16; mg /= 16; mb /= 16;
  let c00 = 0, c01 = 0, c02 = 0, c11 = 0, c12 = 0, c22 = 0;
  for (let i = 0; i < 48; i += 3) {
    const r = p[i] - mr, g = p[i + 1] - mg, b = p[i + 2] - mb;
    c00 += r * r; c01 += r * g; c02 += r * b; c11 += g * g; c12 += g * b; c22 += b * b;
  }
  let vr, vg, vb;
  if (c00 >= c11 && c00 >= c22) { vr = c00; vg = c01; vb = c02; } else if (c11 >= c22) { vr = c01; vg = c11; vb = c12; } else { vr = c02; vg = c12; vb = c22; }
  for (let k = 0; k < 8; k++) {
    const r = vr * c00 + vg * c01 + vb * c02, g = vr * c01 + vg * c11 + vb * c12, b = vr * c02 + vg * c12 + vb * c22;
    const m = Math.max(Math.abs(r), Math.abs(g), Math.abs(b));
    if (m < 1e-12) break;
    vr = r / m; vg = g / m; vb = b / m;
  }
  let lo = Infinity, hi = -Infinity, ilo = 0, ihi = 0;
  for (let i = 0; i < 16; i++) {
    const d = p[i * 3] * vr + p[i * 3 + 1] * vg + p[i * 3 + 2] * vb;
    if (d < lo) { lo = d; ilo = i; } if (d > hi) { hi = d; ihi = i; }
  }
  const a = [p[ihi * 3], p[ihi * 3 + 1], p[ihi * 3 + 2]], b = [p[ilo * 3], p[ilo * 3 + 1], p[ilo * 3 + 2]];
  const q = [0, 0, 0, 0, 0, 0], bq = [0, 0, 0, 0, 0, 0];
  let best = Infinity;
  for (let it = 0; it < 4; it++) {
    quant565(a, b, q);
    const err = bc1Assign(p, q, bcSel);
    if (err < best) { best = err; bq.splice(0, 6, ...q); bcBestSel.set(bcSel); } else if (it) break;
    // least-squares endpoints for these selections
    let aa = 0, ab = 0, bb = 0, ar = 0, ag = 0, abl = 0, br = 0, bg = 0, bbl = 0;
    for (let i = 0; i < 16; i++) {
      const w0 = W0[bcSel[i]], w1 = 1 - w0, r = p[i * 3], g = p[i * 3 + 1], bl = p[i * 3 + 2];
      aa += w0 * w0; ab += w0 * w1; bb += w1 * w1;
      ar += w0 * r; ag += w0 * g; abl += w0 * bl; br += w1 * r; bg += w1 * g; bbl += w1 * bl;
    }
    const det = aa * bb - ab * ab;
    if (Math.abs(det) < 1e-9) break;
    a[0] = (bb * ar - ab * br) / det; a[1] = (bb * ag - ab * bg) / det; a[2] = (bb * abl - ab * bbl) / det;
    b[0] = (aa * br - ab * ar) / det; b[1] = (aa * bg - ab * ag) / det; b[2] = (aa * bbl - ab * abl) / det;
  }
  bc1Write(out, o, bq, bcBestSel);
}
export function bc1(rgb, w, h) {
  const p = new Float64Array(48);
  return eachBlock(w, h, 8, (bx, by, out, o) => { gather(rgb, w, h, bx, by, 3, p); bc1Block(p, out, o); });
}
export function bc1Decode(data, w, h) {
  const img = new Uint8Array(w * h * 3), bw = Math.max(1, Math.ceil(w / 4)), pal = new Float64Array(12);
  for (let by = 0; by * 4 < h; by++) for (let bx = 0; bx * 4 < w; bx++) {
    const o = (by * bw + bx) * 8, c0 = data[o] | (data[o + 1] << 8), c1 = data[o + 2] | (data[o + 3] << 8);
    const bits = (data[o + 4] | (data[o + 5] << 8) | (data[o + 6] << 16) | (data[o + 7] << 24)) >>> 0;
    const col = c => [e5(c >> 11), e6((c >> 5) & 63), e5(c & 31)], A = col(c0), B = col(c1);
    for (let c = 0; c < 3; c++) {
      pal[c] = A[c]; pal[3 + c] = B[c];
      if (c0 > c1) { pal[6 + c] = (2 * A[c] + B[c]) / 3; pal[9 + c] = (A[c] + 2 * B[c]) / 3; } else { pal[6 + c] = (A[c] + B[c]) / 2; pal[9 + c] = 0; }
    }
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      if (bx * 4 + x >= w || by * 4 + y >= h) continue;
      const s = (bits >>> (2 * (y * 4 + x))) & 3, d = ((by * 4 + y) * w + bx * 4 + x) * 3;
      for (let c = 0; c < 3; c++) img[d + c] = Math.round(pal[s * 3 + c]);
    }
  }
  return img;
}

// ---- BC4 (one channel, eight-value mode) and BC5 (two BC4 blocks: red, then green)
const bc4Pal = new Float64Array(8);
function bc4Set(r0, r1) { bc4Pal[0] = r0; bc4Pal[1] = r1; for (let k = 2; k < 8; k++) bc4Pal[k] = ((8 - k) * r0 + (k - 1) * r1) / 7; }
function bc4Err(t, best) {
  let err = 0;
  for (let i = 0; i < 16 && err < best; i++) {
    let be = Infinity;
    for (let k = 0; k < 8; k++) { const d = bc4Pal[k] - t[i], e = d * d; if (e < be) be = e; }
    err += be;
  }
  return err;
}
const bc4T = new Float64Array(16);
function bc4Block(v, out, o) {
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < 16; i++) { const t = Math.min(255, Math.max(0, v[i] * 255)); bc4T[i] = t; if (t < mn) mn = t; if (t > mx) mx = t; }
  const hi = Math.round(mx), lo = Math.round(mn);
  out[o] = hi; out[o + 1] = lo;
  for (let k = 2; k < 8; k++) out[o + k] = 0;
  if (hi === lo) return; // r0 == r1: every texel takes r0
  let best = Infinity, b0 = hi, b1 = lo;
  for (let r0 = Math.min(255, hi + 1); r0 >= Math.max(1, hi - 1); r0--)
    for (let r1 = Math.max(0, lo - 1); r1 <= Math.min(r0 - 1, lo + 1); r1++) {
      bc4Set(r0, r1); const e = bc4Err(bc4T, best);
      if (e < best) { best = e; b0 = r0; b1 = r1; }
    }
  bc4Set(b0, b1);
  let lo24 = 0, hi24 = 0;
  for (let i = 0; i < 16; i++) {
    let be = Infinity, bk = 0;
    for (let k = 0; k < 8; k++) { const d = bc4Pal[k] - bc4T[i], e = d * d; if (e < be) { be = e; bk = k; } }
    if (i < 8) lo24 |= bk << (3 * i); else hi24 |= bk << (3 * (i - 8));
  }
  out[o] = b0; out[o + 1] = b1;
  out[o + 2] = lo24 & 255; out[o + 3] = (lo24 >> 8) & 255; out[o + 4] = (lo24 >> 16) & 255;
  out[o + 5] = hi24 & 255; out[o + 6] = (hi24 >> 8) & 255; out[o + 7] = (hi24 >> 16) & 255;
}
export function bc4(ch, w, h) {
  const v = new Float32Array(16);
  return eachBlock(w, h, 8, (bx, by, out, o) => { gather(ch, w, h, bx, by, 1, v); bc4Block(v, out, o); });
}
export function bc5(x, y, w, h) {
  const v = new Float32Array(16);
  return eachBlock(w, h, 16, (bx, by, out, o) => {
    gather(x, w, h, bx, by, 1, v); bc4Block(v, out, o);
    gather(y, w, h, bx, by, 1, v); bc4Block(v, out, o + 8);
  });
}
function bc4DecodeInto(data, w, h, bpb, off, out) {
  const bw = Math.max(1, Math.ceil(w / 4)), pal = new Float64Array(8);
  for (let by = 0; by * 4 < h; by++) for (let bx = 0; bx * 4 < w; bx++) {
    const o = (by * bw + bx) * bpb + off, r0 = data[o], r1 = data[o + 1];
    pal[0] = r0; pal[1] = r1;
    if (r0 > r1) for (let k = 2; k < 8; k++) pal[k] = ((8 - k) * r0 + (k - 1) * r1) / 7;
    else { for (let k = 2; k < 6; k++) pal[k] = ((6 - k) * r0 + (k - 1) * r1) / 5; pal[6] = 0; pal[7] = 255; }
    const lo24 = data[o + 2] | (data[o + 3] << 8) | (data[o + 4] << 16), hi24 = data[o + 5] | (data[o + 6] << 8) | (data[o + 7] << 16);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      if (bx * 4 + x >= w || by * 4 + y >= h) continue;
      const i = y * 4 + x, s = i < 8 ? (lo24 >> (3 * i)) & 7 : (hi24 >> (3 * (i - 8))) & 7;
      out[(by * 4 + y) * w + bx * 4 + x] = pal[s] / 255;
    }
  }
  return out;
}
export const bc4Decode = (data, w, h) => bc4DecodeInto(data, w, h, 8, 0, new Float32Array(w * h));
export const bc5Decode = (data, w, h) => [bc4DecodeInto(data, w, h, 16, 0, new Float32Array(w * h)), bc4DecodeInto(data, w, h, 16, 8, new Float32Array(w * h))];

// ---- ETC2 RGB: the ETC1 modes (individual and differential, both splits) and the planar mode for smooth gradients
// texel numbers inside an ETC block go down the columns: n = x * 4 + y
const ETC = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]].map(([a, b]) => [a, b, -a, -b]);
const HALF = [[[0, 1, 2, 3, 4, 5, 6, 7], [8, 9, 10, 11, 12, 13, 14, 15]], [[0, 1, 4, 5, 8, 9, 12, 13], [2, 3, 6, 7, 10, 11, 14, 15]]];
const clampB = v => (v < 0 ? 0 : v > 255 ? 255 : v);
// squared error of 8 texels against base (R, G, B) with table M; sel gets the modifier per texel
function subErr(px, R, G, B, M, sel, best) {
  let err = 0;
  for (let i = 0; i < 8 && err < best; i++) {
    const r = px[i * 3], g = px[i * 3 + 1], b = px[i * 3 + 2]; let be = Infinity, bk = 0;
    for (let k = 0; k < 4; k++) {
      const m = M[k], dr = clampB(R + m) - r, dg = clampB(G + m) - g, db = clampB(B + m) - b, e = dr * dr + dg * dg + db * db;
      if (e < be) { be = e; bk = k; }
    }
    if (sel) sel[i] = bk;
    err += be;
  }
  return err;
}
// best base colour (4 or 5 bits a channel) and table for one half; res = [err, qr, qg, qb, table]
function fitHalf(px, bits, res) {
  const ex = bits === 4 ? e4 : e5, Q = bits === 4 ? Q4 : Q5, top = (1 << bits) - 1;
  let ar = 0, ag = 0, ab = 0;
  for (let i = 0; i < 24; i += 3) { ar += px[i]; ag += px[i + 1]; ab += px[i + 2]; }
  ar /= 8; ag /= 8; ab /= 8;
  res[0] = Infinity;
  for (let t = 0; t < 8; t++) {
    const M = ETC[t];
    let br = ar, bg = ag, bb = ab;
    // the base that the chosen modifiers centre on, twice
    for (let pass = 0; pass < 2; pass++) {
      const R = ex(Q[byte(br)]), G = ex(Q[byte(bg)]), B = ex(Q[byte(bb)]);
      let sum = 0;
      for (let i = 0; i < 8; i++) {
        const r = px[i * 3], g = px[i * 3 + 1], b = px[i * 3 + 2]; let be = Infinity, bm = 0;
        for (let k = 0; k < 4; k++) {
          const m = M[k], dr = clampB(R + m) - r, dg = clampB(G + m) - g, db = clampB(B + m) - b, e = dr * dr + dg * dg + db * db;
          if (e < be) { be = e; bm = m; }
        }
        sum += bm;
      }
      br = ar - sum / 8; bg = ag - sum / 8; bb = ab - sum / 8;
    }
    const qr = Q[byte(br)], qg = Q[byte(bg)], qb = Q[byte(bb)];
    for (let d = -1; d <= 1; d++) {
      const r = Math.min(top, Math.max(0, qr + d)), g = Math.min(top, Math.max(0, qg + d)), b = Math.min(top, Math.max(0, qb + d));
      const e = subErr(px, ex(r), ex(g), ex(b), M, null, res[0]);
      if (e < res[0]) { res[0] = e; res[1] = r; res[2] = g; res[3] = b; res[4] = t; }
    }
  }
  return res;
}
// best table for a fixed 5-bit base
function fitFixed(px, qr, qg, qb, res) {
  res[0] = Infinity; res[1] = qr; res[2] = qg; res[3] = qb;
  for (let t = 0; t < 8; t++) { const e = subErr(px, e5(qr), e5(qg), e5(qb), ETC[t], null, res[0]); if (e < res[0]) { res[0] = e; res[4] = t; } }
  return res;
}
// planar: three colours (origin, +4 in x, +4 in y) of 6/7/6 bits; texels take the plane through them
const e7 = q => (q << 1) | (q >> 6);
const planarAt = (O, H, V, x, y) => { const v = (x * (H - O) + y * (V - O) + 4 * O + 2) >> 2; return v < 0 ? 0 : v > 255 ? 255 : v; };
const plQ = new Int32Array(9);
function planarFit(p) {
  let total = 0;
  for (let c = 0; c < 3; c++) {
    const bits = c === 1 ? 7 : 6, top = (1 << bits) - 1, ex = c === 1 ? e7 : e6;
    let m = 0; for (let i = 0; i < 16; i++) m += p[i * 3 + c]; m /= 16;
    let sx = 0, sy = 0;
    for (let i = 0; i < 16; i++) { const v = p[i * 3 + c] - m; sx += ((i & 3) - 1.5) * v; sy += ((i >> 2) - 1.5) * v; }
    const b = sx / 20, d = sy / 20, a = m - 1.5 * b - 1.5 * d;
    const q = v => Math.min(top, Math.max(0, Math.round(v * top / 255)));
    const o0 = q(a), h0 = q(a + 4 * b), v0 = q(a + 4 * d);
    let best = Infinity;
    for (let o = Math.max(0, o0 - 1); o <= Math.min(top, o0 + 1); o++)
      for (let h = Math.max(0, h0 - 1); h <= Math.min(top, h0 + 1); h++)
        for (let v = Math.max(0, v0 - 1); v <= Math.min(top, v0 + 1); v++) {
          const O = ex(o), H = ex(h), V = ex(v); let e = 0;
          for (let i = 0; i < 16 && e < best; i++) { const dd = planarAt(O, H, V, i & 3, i >> 2) - p[i * 3 + c]; e += dd * dd; }
          if (e < best) { best = e; plQ[c] = o; plQ[3 + c] = h; plQ[6 + c] = v; }
        }
    total += best;
  }
  return total;
}
// the planar fields, with the spare bits set so that a decoder sees R and G in range and B overflowing (that selects planar)
function planarWrite(out, o) {
  const [RO, GO, BO, RH, GH, BH, RV, GV, BV] = plQ, s3 = v => (v & 4 ? v - 8 : v);
  const r63 = (RO >> 2) + s3(((RO & 3) << 1) | (GO >> 6)) < 0 ? 1 : 0;
  const g55 = ((GO >> 2) & 15) + s3(((GO & 3) << 1) | (BO >> 5)) < 0 ? 1 : 0;
  const bLow = ((BO >> 3) & 3) + ((BO >> 1) & 3) < 4;
  const hi = (r63 << 31) | (RO << 25) | ((GO >> 6) << 24) | (g55 << 23) | ((GO & 63) << 17) | ((BO >> 5) << 16) | ((bLow ? 0 : 7) << 13) |
    (((BO >> 3) & 3) << 11) | ((bLow ? 1 : 0) << 10) | ((BO & 7) << 7) | ((RH >> 1) << 2) | (1 << 1) | (RH & 1);
  const lo = (GH << 25) | (BH << 19) | (RV << 13) | (GV << 6) | BV;
  out[o] = hi >>> 24; out[o + 1] = (hi >>> 16) & 255; out[o + 2] = (hi >>> 8) & 255; out[o + 3] = hi & 255;
  out[o + 4] = lo >>> 24; out[o + 5] = (lo >>> 16) & 255; out[o + 6] = (lo >>> 8) & 255; out[o + 7] = lo & 255;
}
const etcP = new Float64Array(48), etcH = [new Float64Array(24), new Float64Array(24)], etcSel = new Uint8Array(8);
const fA = new Float64Array(5), fB = new Float64Array(5), fC = new Float64Array(5), fD = new Float64Array(5);
function etcBlock(p, out, o) {
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) for (let c = 0; c < 3; c++) etcP[(x * 4 + y) * 3 + c] = p[(y * 4 + x) * 3 + c];
  let best = Infinity, enc = null;
  for (let flip = 0; flip < 2; flip++) {
    for (let hf = 0; hf < 2; hf++) HALF[flip][hf].forEach((n, i) => { etcH[hf][i * 3] = etcP[n * 3]; etcH[hf][i * 3 + 1] = etcP[n * 3 + 1]; etcH[hf][i * 3 + 2] = etcP[n * 3 + 2]; });
    // individual: two 4-bit bases
    fitHalf(etcH[0], 4, fA); fitHalf(etcH[1], 4, fB);
    if (fA[0] + fB[0] < best) { best = fA[0] + fB[0]; enc = [flip, 0, fA[1], fA[2], fA[3], fA[4], fB[1], fB[2], fB[3], fB[4]]; }
    // differential: a 5-bit base and a second one within -4..3 of it
    fitHalf(etcH[0], 5, fA); fitHalf(etcH[1], 5, fB);
    const dr = fB[1] - fA[1], dg = fB[2] - fA[2], db = fB[3] - fA[3];
    const ok = d => d >= -4 && d <= 3, cl = d => Math.min(3, Math.max(-4, d));
    if (ok(dr) && ok(dg) && ok(db)) {
      if (fA[0] + fB[0] < best) { best = fA[0] + fB[0]; enc = [flip, 1, fA[1], fA[2], fA[3], fA[4], fB[1], fB[2], fB[3], fB[4]]; }
    } else {
      fitFixed(etcH[1], fA[1] + cl(dr), fA[2] + cl(dg), fA[3] + cl(db), fC);
      if (fA[0] + fC[0] < best) { best = fA[0] + fC[0]; enc = [flip, 1, fA[1], fA[2], fA[3], fA[4], fC[1], fC[2], fC[3], fC[4]]; }
      fitFixed(etcH[0], fB[1] - cl(dr), fB[2] - cl(dg), fB[3] - cl(db), fD);
      if (fD[0] + fB[0] < best) { best = fD[0] + fB[0]; enc = [flip, 1, fD[1], fD[2], fD[3], fD[4], fB[1], fB[2], fB[3], fB[4]]; }
    }
  }
  if (planarFit(p) < best) { planarWrite(out, o); return; }
  const [flip, diff, r0, g0, b0, t0, r1, g1, b1, t1] = enc;
  if (diff) { out[o] = (r0 << 3) | ((r1 - r0) & 7); out[o + 1] = (g0 << 3) | ((g1 - g0) & 7); out[o + 2] = (b0 << 3) | ((b1 - b0) & 7); }
  else { out[o] = (r0 << 4) | r1; out[o + 1] = (g0 << 4) | g1; out[o + 2] = (b0 << 4) | b1; }
  out[o + 3] = (t0 << 5) | (t1 << 2) | (diff << 1) | flip;
  const ex = diff ? e5 : e4; let msb = 0, lsb = 0;
  for (let hf = 0; hf < 2; hf++) {
    const H = HALF[flip][hf];
    H.forEach((n, i) => { etcH[0][i * 3] = etcP[n * 3]; etcH[0][i * 3 + 1] = etcP[n * 3 + 1]; etcH[0][i * 3 + 2] = etcP[n * 3 + 2]; });
    if (hf) subErr(etcH[0], ex(r1), ex(g1), ex(b1), ETC[t1], etcSel, Infinity); else subErr(etcH[0], ex(r0), ex(g0), ex(b0), ETC[t0], etcSel, Infinity);
    H.forEach((n, i) => { msb |= (etcSel[i] >> 1) << n; lsb |= (etcSel[i] & 1) << n; });
  }
  out[o + 4] = msb >> 8; out[o + 5] = msb & 255; out[o + 6] = lsb >> 8; out[o + 7] = lsb & 255;
}
export function etc2(rgb, w, h) {
  const p = new Float64Array(48);
  return eachBlock(w, h, 8, (bx, by, out, o) => { gather(rgb, w, h, bx, by, 3, p); etcBlock(p, out, o); });
}
// decoder for the two ETC1 modes (enough for this encoder's output)
export function etc2Decode(data, w, h) {
  const img = new Uint8Array(w * h * 3), bw = Math.max(1, Math.ceil(w / 4));
  for (let by = 0; by * 4 < h; by++) for (let bx = 0; bx * 4 < w; bx++) {
    const o = (by * bw + bx) * 8, diff = (data[o + 3] >> 1) & 1, flip = data[o + 3] & 1, t = [data[o + 3] >> 5, (data[o + 3] >> 2) & 7];
    if (diff) {
      const s3 = v => (v & 4 ? v - 8 : v), R = (data[o] >> 3) + s3(data[o] & 7), G = (data[o + 1] >> 3) + s3(data[o + 1] & 7), B = (data[o + 2] >> 3) + s3(data[o + 2] & 7);
      if (R < 0 || R > 31 || G < 0 || G > 31) throw new Error('T and H blocks are not decoded here');
      if (B < 0 || B > 31) {
        const hi = ((data[o] << 24) | (data[o + 1] << 16) | (data[o + 2] << 8) | data[o + 3]) >>> 0, lo = ((data[o + 4] << 24) | (data[o + 5] << 16) | (data[o + 6] << 8) | data[o + 7]) >>> 0;
        const RO = (hi >>> 25) & 63, GO = (((hi >>> 24) & 1) << 6) | ((hi >>> 17) & 63), BO = (((hi >>> 16) & 1) << 5) | (((hi >>> 11) & 3) << 3) | ((hi >>> 7) & 7);
        const RH = (((hi >>> 2) & 31) << 1) | (hi & 1), GH = lo >>> 25, BH = (lo >>> 19) & 63, RV = (lo >>> 13) & 63, GV = (lo >>> 6) & 127, BV = lo & 63;
        const O = [e6(RO), e7(GO), e6(BO)], H = [e6(RH), e7(GH), e6(BH)], V = [e6(RV), e7(GV), e6(BV)];
        for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
          if (bx * 4 + x >= w || by * 4 + y >= h) continue;
          const d = ((by * 4 + y) * w + bx * 4 + x) * 3;
          for (let c = 0; c < 3; c++) img[d + c] = planarAt(O[c], H[c], V[c], x, y);
        }
        continue;
      }
    }
    let base;
    if (diff) {
      const s3 = v => (v & 4 ? v - 8 : v), a = [data[o] >> 3, data[o + 1] >> 3, data[o + 2] >> 3];
      const b = [a[0] + s3(data[o] & 7), a[1] + s3(data[o + 1] & 7), a[2] + s3(data[o + 2] & 7)];
      base = [a.map(e5), b.map(e5)];
    } else base = [[data[o] >> 4, data[o + 1] >> 4, data[o + 2] >> 4].map(e4), [data[o] & 15, data[o + 1] & 15, data[o + 2] & 15].map(e4)];
    const msb = (data[o + 4] << 8) | data[o + 5], lsb = (data[o + 6] << 8) | data[o + 7];
    for (let hf = 0; hf < 2; hf++) for (const n of HALF[flip][hf]) {
      const x = n >> 2, y = n & 3; if (bx * 4 + x >= w || by * 4 + y >= h) continue;
      const k = (((msb >> n) & 1) << 1) | ((lsb >> n) & 1), m = ETC[t[hf]][k], d = ((by * 4 + y) * w + bx * 4 + x) * 3;
      for (let c = 0; c < 3; c++) img[d + c] = clampB(base[hf][c] + m);
    }
  }
  return img;
}

// ---- EAC R11 and RG11 (two R11 blocks: red, then green)
const EAC = [[-3, -6, -9, -15, 2, 5, 8, 14], [-3, -7, -10, -13, 2, 6, 9, 12], [-2, -5, -8, -13, 1, 4, 7, 12], [-2, -4, -6, -13, 1, 3, 5, 12],
  [-3, -6, -8, -12, 2, 5, 7, 11], [-3, -7, -9, -11, 2, 6, 8, 10], [-4, -7, -8, -11, 3, 6, 7, 10], [-3, -5, -8, -11, 2, 4, 7, 10],
  [-2, -6, -8, -10, 1, 5, 7, 9], [-2, -5, -8, -10, 1, 4, 7, 9], [-2, -4, -8, -10, 1, 3, 7, 9], [-2, -5, -7, -10, 1, 4, 6, 9],
  [-3, -4, -7, -10, 2, 3, 6, 9], [-1, -2, -3, -10, 0, 1, 2, 9], [-4, -6, -8, -9, 3, 5, 7, 8], [-3, -5, -7, -9, 2, 4, 6, 8]];
const eacPal = new Float64Array(8), eacV = new Float64Array(16);
function eacSet(base, mult, t) {
  const M = EAC[t], sc = mult ? mult * 8 : 1;
  for (let k = 0; k < 8; k++) { const v = base * 8 + 4 + M[k] * sc; eacPal[k] = v < 0 ? 0 : v > 2047 ? 2047 : v; }
}
function eacErr(best) {
  let err = 0;
  for (let i = 0; i < 16 && err < best; i++) {
    let be = Infinity;
    for (let k = 0; k < 8; k++) { const d = eacPal[k] - eacV[i], e = d * d; if (e < be) be = e; }
    err += be;
  }
  return err;
}
function eacBlock(v, out, o) {
  let mn = Infinity, mx = -Infinity;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const t = Math.min(2047, Math.max(0, v[y * 4 + x] * 2047)); eacV[x * 4 + y] = t;
    if (t < mn) mn = t; if (t > mx) mx = t;
  }
  let best = Infinity, bb = 0, bm = 0, bt = 0;
  const mults = new Set();
  for (let t = 0; t < 16; t++) {
    const M = EAC[t], lo = M[3], hi = M[7], ideal = (mx - mn) / ((hi - lo) * 8);
    mults.clear();
    for (const m of [Math.floor(ideal), Math.ceil(ideal), Math.ceil(ideal) + 1]) mults.add(Math.min(15, Math.max(1, m)));
    if (mx - mn <= (hi - lo) * 2) mults.add(0);
    for (const m of mults) {
      const sc = m ? m * 8 : 1, b0 = Math.round(((mn + mx) / 2 - 4 - (lo + hi) / 2 * sc) / 8);
      for (let b = Math.max(0, b0 - 1); b <= Math.min(255, b0 + 1); b++) {
        eacSet(b, m, t); const e = eacErr(best);
        if (e < best) { best = e; bb = b; bm = m; bt = t; }
      }
    }
  }
  eacSet(bb, bm, bt);
  let hi24 = 0, lo24 = 0;
  for (let n = 0; n < 16; n++) {
    let be = Infinity, bk = 0;
    for (let k = 0; k < 8; k++) { const d = eacPal[k] - eacV[n], e = d * d; if (e < be) { be = e; bk = k; } }
    if (n < 8) hi24 |= bk << (21 - 3 * n); else lo24 |= bk << (21 - 3 * (n - 8));
  }
  out[o] = bb; out[o + 1] = (bm << 4) | bt;
  out[o + 2] = hi24 >> 16; out[o + 3] = (hi24 >> 8) & 255; out[o + 4] = hi24 & 255;
  out[o + 5] = lo24 >> 16; out[o + 6] = (lo24 >> 8) & 255; out[o + 7] = lo24 & 255;
}
export function eacR(ch, w, h) {
  const v = new Float32Array(16);
  return eachBlock(w, h, 8, (bx, by, out, o) => { gather(ch, w, h, bx, by, 1, v); eacBlock(v, out, o); });
}
export function eacRG(x, y, w, h) {
  const v = new Float32Array(16);
  return eachBlock(w, h, 16, (bx, by, out, o) => {
    gather(x, w, h, bx, by, 1, v); eacBlock(v, out, o);
    gather(y, w, h, bx, by, 1, v); eacBlock(v, out, o + 8);
  });
}
function eacDecodeInto(data, w, h, bpb, off, out) {
  const bw = Math.max(1, Math.ceil(w / 4));
  for (let by = 0; by * 4 < h; by++) for (let bx = 0; bx * 4 < w; bx++) {
    const o = (by * bw + bx) * bpb + off, base = data[o], mult = data[o + 1] >> 4, M = EAC[data[o + 1] & 15];
    const hi24 = (data[o + 2] << 16) | (data[o + 3] << 8) | data[o + 4], lo24 = (data[o + 5] << 16) | (data[o + 6] << 8) | data[o + 7];
    for (let n = 0; n < 16; n++) {
      const x = n >> 2, y = n & 3; if (bx * 4 + x >= w || by * 4 + y >= h) continue;
      const k = n < 8 ? (hi24 >> (21 - 3 * n)) & 7 : (lo24 >> (21 - 3 * (n - 8))) & 7;
      const v = base * 8 + 4 + M[k] * (mult ? mult * 8 : 1);
      out[(by * 4 + y) * w + bx * 4 + x] = (v < 0 ? 0 : v > 2047 ? 2047 : v) / 2047;
    }
  }
  return out;
}
export const eacRDecode = (data, w, h) => eacDecodeInto(data, w, h, 8, 0, new Float32Array(w * h));
export const eacRGDecode = (data, w, h) => [eacDecodeInto(data, w, h, 16, 0, new Float32Array(w * h)), eacDecodeInto(data, w, h, 16, 8, new Float32Array(w * h))];
