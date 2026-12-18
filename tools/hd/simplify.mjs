// Mesh simplifier for the scanned props (tools/hd/props.mjs): quadric error metrics (Garland and Heckbert, 1997) with
// half-edge collapses, so every kept vertex keeps its own position, normal and uv and no new attributes are invented.
// UV seams and open borders survive: a vertex on a seam (two uv "wedges" at one position) may only slide along that
// seam, a vertex on a border only along the border, and vertices where seams meet never move.
// usage: simplify(pos, idx, target, maxErr) -> Uint32Array of indices into the same wedge list
//   pos: Float32Array, 3 floats per wedge (vertex); idx: triangle list of wedge indices; target: triangles wanted
export function simplify(pos, idx, target, maxErr = Infinity) {
  const nW = pos.length / 3;
  // ---- weld wedges that share a position
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let i = 0; i < nW; i++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i * 3 + k]); mx[k] = Math.max(mx[k], pos[i * 3 + k]); }
  const ext = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1, q = 1e6 / ext;
  const pidOf = new Int32Array(nW), map = new Map(); let nP = 0;
  const P = [];
  for (let i = 0; i < nW; i++) {
    const key = Math.round(pos[i * 3] * q) + ',' + Math.round(pos[i * 3 + 1] * q) + ',' + Math.round(pos[i * 3 + 2] * q);
    let p = map.get(key);
    if (p === undefined) { p = nP++; map.set(key, p); P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); }
    pidOf[i] = p;
  }
  const X = new Float64Array(P);
  // ---- triangles: wedge per corner (tw) and position per corner (tp)
  const nT0 = idx.length / 3, tw = new Int32Array(idx.length), tp = new Int32Array(idx.length), alive = new Uint8Array(nT0);
  let nT = 0;
  const vt = Array.from({ length: nP }, () => []);
  for (let t = 0; t < nT0; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    tw[t * 3] = a; tw[t * 3 + 1] = b; tw[t * 3 + 2] = c;
    const pa = pidOf[a], pb = pidOf[b], pc = pidOf[c];
    tp[t * 3] = pa; tp[t * 3 + 1] = pb; tp[t * 3 + 2] = pc;
    if (pa === pb || pb === pc || pa === pc) continue;
    alive[t] = 1; nT++;
    vt[pa].push(t); vt[pb].push(t); vt[pc].push(t);
  }
  // ---- quadrics (10 doubles per position: a2 ab ac ad b2 bc bd c2 cd d2)
  const Q = new Float64Array(nP * 10);
  const addPlane = (p, a, b, c, d, w) => {
    const o = p * 10;
    Q[o] += w * a * a; Q[o + 1] += w * a * b; Q[o + 2] += w * a * c; Q[o + 3] += w * a * d; Q[o + 4] += w * b * b;
    Q[o + 5] += w * b * c; Q[o + 6] += w * b * d; Q[o + 7] += w * c * c; Q[o + 8] += w * c * d; Q[o + 9] += w * d * d;
  };
  const tnorm = (t, out) => {
    const a = tp[t * 3] * 3, b = tp[t * 3 + 1] * 3, c = tp[t * 3 + 2] * 3;
    const ux = X[b] - X[a], uy = X[b + 1] - X[a + 1], uz = X[b + 2] - X[a + 2], vx = X[c] - X[a], vy = X[c + 1] - X[a + 1], vz = X[c + 2] - X[a + 2];
    out[0] = uy * vz - uz * vy; out[1] = uz * vx - ux * vz; out[2] = ux * vy - uy * vx;
    return out;
  };
  const N = [0, 0, 0];
  for (let t = 0; t < nT0; t++) if (alive[t]) {
    tnorm(t, N); const l = Math.hypot(N[0], N[1], N[2]); if (l < 1e-20) continue;
    const a = N[0] / l, b = N[1] / l, c = N[2] / l, p0 = tp[t * 3] * 3, d = -(a * X[p0] + b * X[p0 + 1] + c * X[p0 + 2]), area = l / 2;
    for (let k = 0; k < 3; k++) addPlane(tp[t * 3 + k], a, b, c, d, area);
  }
  // border and seam edges get a plane through the edge, perpendicular to the face, so they keep their shape
  const shared = (u, v) => { const s = []; for (const t of vt[u]) if (alive[t] && (tp[t * 3] === v || tp[t * 3 + 1] === v || tp[t * 3 + 2] === v)) s.push(t); return s; };
  const wedgeAt = (t, p) => (tp[t * 3] === p ? tw[t * 3] : tp[t * 3 + 1] === p ? tw[t * 3 + 1] : tw[t * 3 + 2]);
  const edgeKind = (u, v, s) => { // 1 border, 2 seam, 0 plain, -1 non-manifold
    if (s.length === 1) return 1;
    if (s.length !== 2) return -1;
    return wedgeAt(s[0], u) !== wedgeAt(s[1], u) || wedgeAt(s[0], v) !== wedgeAt(s[1], v) ? 2 : 0;
  };
  const W8 = 8;
  for (let t = 0; t < nT0; t++) if (alive[t]) for (let k = 0; k < 3; k++) {
    const u = tp[t * 3 + k], v = tp[t * 3 + (k + 1) % 3]; if (u > v) continue;
    const s = shared(u, v), kind = edgeKind(u, v, s);
    if (kind !== 1 && kind !== 2) continue;
    tnorm(s[0], N);
    const ex = X[v * 3] - X[u * 3], ey = X[v * 3 + 1] - X[u * 3 + 1], ez = X[v * 3 + 2] - X[u * 3 + 2];
    let a = ey * N[2] - ez * N[1], b = ez * N[0] - ex * N[2], c = ex * N[1] - ey * N[0];
    const l = Math.hypot(a, b, c); if (l < 1e-20) continue; a /= l; b /= l; c /= l;
    const d = -(a * X[u * 3] + b * X[u * 3 + 1] + c * X[u * 3 + 2]), w = W8 * (ex * ex + ey * ey + ez * ez);
    addPlane(u, a, b, c, d, w); addPlane(v, a, b, c, d, w);
  }
  const err = (u, v) => { // (Qu + Qv) at v
    const x = X[v * 3], y = X[v * 3 + 1], z = X[v * 3 + 2], o = u * 10, p = v * 10;
    const g = i => Q[o + i] + Q[p + i];
    return Math.max(0, g(0) * x * x + 2 * g(1) * x * y + 2 * g(2) * x * z + 2 * g(3) * x + g(4) * y * y + 2 * g(5) * y * z + 2 * g(6) * y + g(7) * z * z + 2 * g(8) * z + g(9));
  };
  // ---- can u move onto v? returns the wedge map, or null
  const neigh = u => { const s = new Set(); for (const t of vt[u]) if (alive[t]) for (let k = 0; k < 3; k++) if (tp[t * 3 + k] !== u) s.add(tp[t * 3 + k]); return s; };
  const N0 = [0, 0, 0], N1 = [0, 0, 0];
  function check(u, v) {
    const s = shared(u, v); if (!s.length) return null;
    const ek = edgeKind(u, v, s); if (ek < 0) return null;
    // u's own kind: wedges, border and seam edges around it
    const wset = new Set(); let border = 0, seam = 0;
    for (const t of vt[u]) if (alive[t]) wset.add(wedgeAt(t, u));
    for (const n of neigh(u)) { const k = edgeKind(u, n, shared(u, n)); if (k < 0) return null; if (k === 1) border++; else if (k === 2) seam++; }
    if (wset.size === 1 && border === 0) { if (ek !== 0 && seam) return null; }
    else if (wset.size === 1 && border === 2 && seam === 0) { if (ek !== 1) return null; }
    else if (wset.size === 2 && seam === 2 && border === 0) { if (ek !== 2) return null; }
    else return null;
    // link condition: the only common neighbours are the far corners of the shared triangles
    const nu = neigh(u), nv = neigh(v); let common = 0;
    for (const n of nu) if (nv.has(n)) common++;
    if (common !== s.length) return null;
    // wedge map from the shared triangles; every wedge of u must be covered
    const m = new Map();
    for (const t of s) { const a = wedgeAt(t, u), b = wedgeAt(t, v); if (m.has(a) && m.get(a) !== b) return null; m.set(a, b); }
    for (const w of wset) if (!m.has(w)) return null;
    // no flipped or collapsed triangles
    for (const t of vt[u]) {
      if (!alive[t] || s.includes(t)) continue;
      tnorm(t, N0);
      const k = tp[t * 3] === u ? 0 : tp[t * 3 + 1] === u ? 1 : 2;
      tp[t * 3 + k] = v; tnorm(t, N1); tp[t * 3 + k] = u;
      const l0 = Math.hypot(N0[0], N0[1], N0[2]), l1 = Math.hypot(N1[0], N1[1], N1[2]);
      if (l1 < l0 * 1e-3) return null;
      if ((N0[0] * N1[0] + N0[1] * N1[1] + N0[2] * N1[2]) < 0.3 * l0 * l1) return null;
    }
    return { s, m };
  }
  // ---- min-heap of candidate collapses
  const hc = [], hu = [], hv = [], hs = [];
  const ver = new Int32Array(nP);
  const push = (c, u, v) => {
    let i = hc.length; hc.push(c); hu.push(u); hv.push(v); hs.push(ver[u] * 65536 + (ver[v] & 65535));
    while (i > 0) { const p = (i - 1) >> 1; if (hc[p] <= hc[i]) break; swap(i, p); i = p; }
  };
  const swap = (a, b) => { [hc[a], hc[b]] = [hc[b], hc[a]]; [hu[a], hu[b]] = [hu[b], hu[a]]; [hv[a], hv[b]] = [hv[b], hv[a]]; [hs[a], hs[b]] = [hs[b], hs[a]]; };
  const pop = () => {
    const r = [hc[0], hu[0], hv[0], hs[0]], last = hc.length - 1;
    swap(0, last); hc.pop(); hu.pop(); hv.pop(); hs.pop();
    let i = 0; const n = hc.length;
    for (; ;) { const l = i * 2 + 1, rr = l + 1; let m = i; if (l < n && hc[l] < hc[m]) m = l; if (rr < n && hc[rr] < hc[m]) m = rr; if (m === i) break; swap(i, m); i = m; }
    return r;
  };
  const dead = new Uint8Array(nP);
  const consider = u => { for (const n of neigh(u)) { push(err(u, n), u, n); push(err(n, u), n, u); } };
  for (let p = 0; p < nP; p++) if (vt[p].length) for (const n of neigh(p)) if (n > p) { push(err(p, n), p, n); push(err(n, p), n, p); }
  while (nT > target && hc.length) {
    const [c, u, v, st] = pop();
    if (c > maxErr) break;
    if (dead[u] || dead[v] || st !== ver[u] * 65536 + (ver[v] & 65535)) continue;
    const r = check(u, v); if (!r) continue;
    for (const t of r.s) { alive[t] = 0; nT--; }
    for (const t of vt[u]) {
      if (!alive[t]) continue;
      for (let k = 0; k < 3; k++) if (tp[t * 3 + k] === u) { tp[t * 3 + k] = v; tw[t * 3 + k] = r.m.get(tw[t * 3 + k]); }
      vt[v].push(t);
    }
    vt[u] = []; dead[u] = 1;
    vt[v] = vt[v].filter(t => alive[t]);
    for (let i = 0; i < 10; i++) Q[v * 10 + i] += Q[u * 10 + i];
    ver[v]++;
    for (const n of neigh(v)) ver[n]++;
    consider(v);
    for (const n of neigh(v)) consider(n);
  }
  const out = [];
  for (let t = 0; t < nT0; t++) if (alive[t]) out.push(tw[t * 3], tw[t * 3 + 1], tw[t * 3 + 2]);
  return Uint32Array.from(out);
}
