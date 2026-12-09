// ---------- mesh builder: 40-byte vertices, primitives, lightmap charts, chunk splitting ----------
const GEO = (() => {
  const lay = n => typeof n === 'number' ? n : TG.L[n];
  const T0 = [0, 0, 0], T1 = [0, 0, 0], T2 = [0, 0, 0], T3 = [0, 0, 0];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const crs = (o, a, b) => V3.cross(o, a, b);
  const nrm = (o, a) => V3.norm(o, a);

  class Builder {
    // lm: faces get lightmap charts (world geometry drawn with the lightmapped shader)
    constructor(lm = false, cap = 1024) {
      this.cap = cap; this.ab = new ArrayBuffer(cap * 40); this._views();
      this.nv = 0; this.ix = new Uint32Array(cap * 2); this.ni = 0;
      this.lay = 0; this.tile = 1; this.tc = [255, 255, 255]; this.ao = 1; this.bone = 0; this.flags = 0; this.em = 0;
      this.uo = 0; this.vo = 0; this.uvS = 1;
      this.M = null; this.N = null; this.stack = [];
      this.charts = lm ? [] : null;
      this.mn = [1e9, 1e9, 1e9]; this.mx = [-1e9, -1e9, -1e9];
    }
    _views() { this.f = new Float32Array(this.ab); this.i8 = new Int8Array(this.ab); this.u8 = new Uint8Array(this.ab); this.u16 = new Uint16Array(this.ab); }
    _grow(n) {
      if (n <= this.cap) return;
      let c = this.cap; while (c < n) c *= 2;
      const ab = new ArrayBuffer(c * 40); new Uint8Array(ab).set(this.u8); this.ab = ab; this.cap = c; this._views();
    }
    _growI(n) { if (n <= this.ix.length) return; let c = this.ix.length; while (c < n) c *= 2; const a = new Uint32Array(c); a.set(this.ix); this.ix = a; }
    // ---- state
    mat(name, tint, ao) {
      this.lay = lay(name); this.tile = TG.LIST[this.lay].tile;
      this.tint(tint || [1, 1, 1]); if (ao !== undefined) this.ao = ao;
      return this;
    }
    tint(t) { this.tc[0] = Math.round(clamp(t[0], 0, 1) * 255); this.tc[1] = Math.round(clamp(t[1], 0, 1) * 255); this.tc[2] = Math.round(clamp(t[2], 0, 1) * 255); return this; }
    uv(uo = 0, vo = 0, s = 1) { this.uo = uo; this.vo = vo; this.uvS = s; return this; }
    // ---- transform stack (M is local -> world; normals use the inverse transpose)
    push(M) {
      this.stack.push([this.M, this.N]);
      const m = this.M ? M4.mul(new Float32Array(16), this.M, M) : new Float32Array(M);
      this.M = m;
      const inv = M4.invert(new Float32Array(16), m);
      this.N = [inv[0], inv[4], inv[8], inv[1], inv[5], inv[9], inv[2], inv[6], inv[10]];
      return this;
    }
    pushT(x, y, z, yaw = 0, pitch = 0, roll = 0, s = 1) { return this.push(M4.trs(new Float32Array(16), x, y, z, yaw, pitch, roll, s, s, s)); }
    pop() { const [M, N] = this.stack.pop(); this.M = M; this.N = N; return this; }
    tp(p, o) {
      const M = this.M, x = p[0], y = p[1], z = p[2];
      if (!M) { o[0] = x; o[1] = y; o[2] = z; return o; }
      o[0] = M[0] * x + M[4] * y + M[8] * z + M[12]; o[1] = M[1] * x + M[5] * y + M[9] * z + M[13]; o[2] = M[2] * x + M[6] * y + M[10] * z + M[14]; return o;
    }
    tv(v, o) {
      const M = this.M, x = v[0], y = v[1], z = v[2];
      if (!M) { o[0] = x; o[1] = y; o[2] = z; return o; }
      o[0] = M[0] * x + M[4] * y + M[8] * z; o[1] = M[1] * x + M[5] * y + M[9] * z; o[2] = M[2] * x + M[6] * y + M[10] * z; return nrm(o, o);
    }
    tn(n, o) {
      const N = this.N, x = n[0], y = n[1], z = n[2];
      if (!N) { o[0] = x; o[1] = y; o[2] = z; return o; }
      o[0] = N[0] * x + N[1] * y + N[2] * z; o[1] = N[3] * x + N[4] * y + N[5] * z; o[2] = N[6] * x + N[7] * y + N[8] * z; return nrm(o, o);
    }
    // ---- raw vertex in world space
    v(x, y, z, nx, ny, nz, tx, ty, tz, tw, u, v) {
      const i = this.nv++; this._grow(this.nv);
      const o = i * 10, b = i * 40, f = this.f, i8 = this.i8, u8 = this.u8;
      f[o] = x; f[o + 1] = y; f[o + 2] = z;
      i8[b + 12] = Math.round(nx * 127); i8[b + 13] = Math.round(ny * 127); i8[b + 14] = Math.round(nz * 127); i8[b + 15] = 0;
      i8[b + 16] = Math.round(tx * 127); i8[b + 17] = Math.round(ty * 127); i8[b + 18] = Math.round(tz * 127); i8[b + 19] = tw < 0 ? -127 : 127;
      f[o + 5] = u; f[o + 6] = v;
      this.u16[i * 20 + 14] = 0; this.u16[i * 20 + 15] = 0;
      u8[b + 32] = this.lay; u8[b + 33] = this.bone; u8[b + 34] = this.flags; u8[b + 35] = this.em;
      u8[b + 36] = this.tc[0]; u8[b + 37] = this.tc[1]; u8[b + 38] = this.tc[2]; u8[b + 39] = Math.round(clamp(this.ao, 0, 1) * 255);
      const mn = this.mn, mx = this.mx;
      if (x < mn[0]) mn[0] = x; if (y < mn[1]) mn[1] = y; if (z < mn[2]) mn[2] = z;
      if (x > mx[0]) mx[0] = x; if (y > mx[1]) mx[1] = y; if (z > mx[2]) mx[2] = z;
      return i;
    }
    tri(a, b, c) { this._growI(this.ni + 3); const x = this.ix; x[this.ni++] = a; x[this.ni++] = b; x[this.ni++] = c; }
    // ---- planar convex polygon given in local space, counter-clockwise seen from the front.
    // n: local normal, U/V: local axes for texture u and v (u, v = position . axis / tile)
    face(pts, n, U, V, opt) {
      const tile = (opt && opt.tile) || this.tile, us = this.uvS / tile, uo = this.uo, vo = this.vo;
      const wn = this.tn(n, [0, 0, 0]), wt = this.tv(U, [0, 0, 0]), wv = this.tv(V, [0, 0, 0]);
      // keep the tangent perpendicular to the normal
      const d = dot(wt, wn); wt[0] -= wn[0] * d; wt[1] -= wn[1] * d; wt[2] -= wn[2] * d; nrm(wt, wt);
      const hand = dot(crs(T0, wn, wt), wv) < 0 ? -1 : 1;
      const i0 = this.nv, W = [];
      for (let k = 0; k < pts.length; k++) {
        const p = pts[k], w = this.tp(p, [0, 0, 0]); W.push(w);
        this.v(w[0], w[1], w[2], wn[0], wn[1], wn[2], wt[0], wt[1], wt[2], hand, dot(p, U) * us + uo, dot(p, V) * us + vo);
      }
      for (let k = 1; k + 1 < pts.length; k++) this.tri(i0, i0 + k, i0 + k + 1);
      if (this.charts && !(opt && opt.noLM)) this.chartPlanar(i0, W, wt, wv);
      return i0;
    }
    chartPlanar(i0, W, a, b) {
      const n = W.length, ls = new Float32Array(n), lt = new Float32Array(n);
      let s0 = 1e9, t0 = 1e9;
      for (let k = 0; k < n; k++) { ls[k] = dot(W[k], a); lt[k] = dot(W[k], b); s0 = Math.min(s0, ls[k]); t0 = Math.min(t0, lt[k]); }
      let w = 0, h = 0;
      for (let k = 0; k < n; k++) { ls[k] -= s0; lt[k] -= t0; w = Math.max(w, ls[k]); h = Math.max(h, lt[k]); }
      this.charts.push({ b: this, vs: null, v0: i0, n, ls, lt, w: Math.max(w, 0.01), h: Math.max(h, 0.01) });
    }
    // rectangle: origin o, axes U (length a) and V (length b); front = U x V
    rect(o, U, a, V, b, opt) {
      const p = (s, t) => [o[0] + U[0] * s + V[0] * t, o[1] + U[1] * s + V[1] * t, o[2] + U[2] * s + V[2] * t];
      return this.face([p(0, 0), p(a, 0), p(a, b), p(0, b)], crs([0, 0, 0], U, V), U, V, opt);
    }
    // axis-aligned box in local space; skip: bit mask of faces to leave out (1 -x, 2 +x, 4 -y, 8 +y, 16 -z, 32 +z)
    box(x0, y0, z0, x1, y1, z1, skip = 0, opt) {
      if (x1 < x0) [x0, x1] = [x1, x0]; if (y1 < y0) [y0, y1] = [y1, y0]; if (z1 < z0) [z0, z1] = [z1, z0];
      if (!(skip & 2)) this.face([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], [0, 0, -1], [0, 1, 0], opt);
      if (!(skip & 1)) this.face([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], [0, 0, 1], [0, 1, 0], opt);
      if (!(skip & 8)) this.face([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], [1, 0, 0], [0, 0, -1], opt);
      if (!(skip & 4)) this.face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], [1, 0, 0], [0, 0, 1], opt);
      if (!(skip & 32)) this.face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], [1, 0, 0], [0, 1, 0], opt);
      if (!(skip & 16)) this.face([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], [-1, 0, 0], [0, 1, 0], opt);
      return this;
    }
    // centred box: half sizes
    cbox(cx, cy, cz, hx, hy, hz, skip, opt) { return this.box(cx - hx, cy - hy, cz - hz, cx + hx, cy + hy, cz + hz, skip, opt); }
    // ---- strips that unroll into one lightmap chart (cylinders, lathes, tubes)
    // rows: array of rings; ring = array of {p:[x,y,z], n:[..], t:[..], u, v, s, l} in local space
    // s, l: unrolled lightmap coords in metres
    grid(rings, closed, opt) {
      const i0 = this.nv, R = rings.length, C = rings[0].length;
      const W = [], LS = [], LT = [];
      let w = 0, h = 0;
      for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
        const q = rings[r][c];
        const wp = this.tp(q.p, [0, 0, 0]), wn = this.tn(q.n, [0, 0, 0]), wt = this.tv(q.t, [0, 0, 0]);
        const d = dot(wt, wn); wt[0] -= wn[0] * d; wt[1] -= wn[1] * d; wt[2] -= wn[2] * d; nrm(wt, wt);
        const ao0 = this.ao; if (q.ao !== undefined) this.ao = ao0 * q.ao;
        this.v(wp[0], wp[1], wp[2], wn[0], wn[1], wn[2], wt[0], wt[1], wt[2], q.h || 1, q.u * this.uvS / this.tile + this.uo, q.v * this.uvS / this.tile + this.vo);
        this.ao = ao0;
        if (this.charts) { LS.push(q.s); LT.push(q.l); w = Math.max(w, q.s); h = Math.max(h, q.l); }
      }
      for (let r = 0; r + 1 < R; r++) for (let c = 0; c + 1 < C; c++) {
        const a = i0 + r * C + c, b = a + 1, d = a + C, e = d + 1;
        this.tri(a, b, e); this.tri(a, e, d);
      }
      if (this.charts && !(opt && opt.noLM)) this.charts.push({ b: this, vs: null, v0: i0, n: R * C, ls: new Float32Array(LS), lt: new Float32Array(LT), w: Math.max(w, 0.01), h: Math.max(h, 0.01) });
      return i0;
    }
    // surface of revolution around local y. prof: [[r, y], ...] bottom to top. a0..a1 angle range
    lathe(prof, seg = 12, opt = {}) {
      const a0 = opt.a0 || 0, a1 = opt.a1 === undefined ? TAU : opt.a1;
      const rings = [];
      // profile arc length for v
      const L = [0]; for (let k = 1; k < prof.length; k++) L.push(L[k - 1] + Math.hypot(prof[k][0] - prof[k - 1][0], prof[k][1] - prof[k - 1][1]));
      const rmax = Math.max(...prof.map(p => p[0]), 0.01);
      for (let k = 0; k < prof.length; k++) {
        const [r, y] = prof[k];
        // profile normal from neighbours (smooth), or hard edges when opt.flat
        const kp = Math.max(0, k - 1), kn = Math.min(prof.length - 1, k + 1);
        let dr = prof[kn][0] - prof[kp][0], dy = prof[kn][1] - prof[kp][1];
        const l = Math.hypot(dr, dy) || 1; dr /= l; dy /= l;
        const nr = dy, ny = -dr; // outward normal in (r, y)
        const ring = [];
        for (let s = 0; s <= seg; s++) {
          const a = a0 + (a1 - a0) * s / seg, ca = Math.cos(a), sa = Math.sin(a);
          ring.push({ p: [ca * r, y, -sa * r], n: [ca * nr, ny, -sa * nr], t: [-sa, 0, -ca], u: a * rmax, v: L[k], s: a * rmax, l: L[k] });
        }
        rings.push(ring);
      }
      this.grid(rings, true, opt);
      if (opt.capTop) this.disc(prof[prof.length - 1][1], prof[prof.length - 1][0], seg, 1, opt);
      if (opt.capBot) this.disc(prof[0][1], prof[0][0], seg, -1, opt);
      return this;
    }
    disc(y, r, seg, dir, opt = {}) {
      if (r <= 0.001) return this;
      const pts = [];
      for (let s = 0; s < seg; s++) { const a = s / seg * TAU * dir; pts.push([Math.cos(a) * r, y, -Math.sin(a) * r]); }
      this.face(pts, [0, dir, 0], [1, 0, 0], [0, 0, -dir], opt);
      return this;
    }
    cyl(r, y0, y1, seg = 12, opt = {}) { return this.lathe([[r, y0], [r, y1]], seg, opt); }
    // cylinder with flat caps and hard edges
    can(r, y0, y1, seg = 12, opt = {}) { this.lathe([[r, y0], [r, y1]], seg, opt); this.disc(y1, r, seg, 1, opt); this.disc(y0, r, seg, -1, opt); return this; }
    sphere(r, seg = 10, rings = 6, opt = {}) {
      const prof = []; for (let k = 0; k <= rings; k++) { const a = -PI / 2 + PI * k / rings; prof.push([Math.cos(a) * r, Math.sin(a) * r]); }
      prof[0][0] = 0.0001; prof[rings][0] = 0.0001;
      return this.lathe(prof, seg, opt);
    }
    // tube along a local polyline, radius r (number or per-point array)
    tube(path, r, seg = 8, opt = {}) {
      const rings = []; let along = 0;
      let prevN = null;
      for (let k = 0; k < path.length; k++) {
        const p = path[k], a = path[Math.max(0, k - 1)], b = path[Math.min(path.length - 1, k + 1)];
        const d = nrm([0, 0, 0], [b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
        if (k > 0) along += V3.dist(p, path[k - 1]);
        // parallel-transport a normal
        let n0 = prevN || (Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
        const dd = dot(n0, d); n0 = nrm([0, 0, 0], [n0[0] - d[0] * dd, n0[1] - d[1] * dd, n0[2] - d[2] * dd]);
        prevN = n0;
        const bn = crs([0, 0, 0], d, n0);
        const rr = Array.isArray(r) ? r[k] : r, ring = [];
        for (let s = 0; s <= seg; s++) {
          const ang = s / seg * TAU, c = Math.cos(ang), sn = Math.sin(ang);
          const nx = n0[0] * c + bn[0] * sn, ny = n0[1] * c + bn[1] * sn, nz = n0[2] * c + bn[2] * sn;
          ring.push({ p: [p[0] + nx * rr, p[1] + ny * rr, p[2] + nz * rr], n: [nx, ny, nz], t: d, h: -1, u: along, v: ang * rr, s: along, l: ang * rr });
        }
        rings.push(ring);
      }
      this.grid(rings, false, opt);
      return this;
    }
    // extruded simple polygon (may be concave): poly in local (z, y) plane (side view), extruded along x from x0 to x1
    prism(poly, x0, x1, opt = {}) {
      // make the polygon counter-clockwise in (z, y) seen from +x: +x face uses axes U = -z, V = y
      let area = 0; for (let k = 0; k < poly.length; k++) { const a = poly[k], b = poly[(k + 1) % poly.length]; area += (-a[0]) * b[1] - (-b[0]) * a[1]; }
      const P = area < 0 ? poly.slice().reverse() : poly;
      const tris = earcut(P.map(q => [-q[0], q[1]]));
      // caps
      const cap = (x, dir) => {
        const n = [dir, 0, 0], U = [0, 0, -dir], V = [0, 1, 0];
        const wn = this.tn(n, [0, 0, 0]), wt = this.tv(U, [0, 0, 0]);
        const i0 = this.nv, us = this.uvS / this.tile, W = [];
        for (const q of P) {
          const lp = [x, q[1], q[0]], w = this.tp(lp, [0, 0, 0]); W.push(w);
          this.v(w[0], w[1], w[2], wn[0], wn[1], wn[2], wt[0], wt[1], wt[2], 1, dot(lp, U) * us + this.uo, q[1] * us + this.vo);
        }
        for (const t of tris) dir > 0 ? this.tri(i0 + t[0], i0 + t[1], i0 + t[2]) : this.tri(i0 + t[0], i0 + t[2], i0 + t[1]);
        if (this.charts && !opt.noLM) this.chartPlanar(i0, W, wt, this.tv(V, [0, 0, 0]));
      };
      cap(x1, 1); cap(x0, -1);
      // sides
      for (let k = 0; k < P.length; k++) {
        const a = P[k], b = P[(k + 1) % P.length];
        const ez = b[0] - a[0], ey = b[1] - a[1], l = Math.hypot(ez, ey); if (l < 1e-5) continue;
        // outward normal of a polygon that is counter-clockwise in the (-z, y) plane; U runs along the edge, V along x
        const n = [0, ez / l, -ey / l], U = [0, ey / l, ez / l];
        const pa0 = [x0, a[1], a[0]], pb0 = [x0, b[1], b[0]], pb1 = [x1, b[1], b[0]], pa1 = [x1, a[1], a[0]];
        this.face([pa0, pb0, pb1, pa1], n, U, [1, 0, 0], opt);
      }
      return this;
    }
    // ---- output
    toMesh(dynamic = false) {
      const ab = this.ab.slice(0, this.nv * 40);
      const idx = this.nv < 65536 ? Uint16Array.from(this.ix.subarray(0, this.ni)) : this.ix.slice(0, this.ni);
      return GFX.mesh(ab, idx, dynamic);
    }
    // split triangles into square cells on xz (for culling); returns [{mesh, mn, mx}]
    chunks(cell) {
      const groups = new Map(), f = this.f;
      for (let t = 0; t < this.ni; t += 3) {
        const a = this.ix[t], b = this.ix[t + 1], c = this.ix[t + 2];
        const cx = (f[a * 10] + f[b * 10] + f[c * 10]) / 3, cz = (f[a * 10 + 2] + f[b * 10 + 2] + f[c * 10 + 2]) / 3;
        const key = Math.floor(cx / cell) * 4096 + Math.floor(cz / cell);
        let g = groups.get(key); if (!g) { g = []; groups.set(key, g); }
        g.push(t);
      }
      const out = [], remap = new Int32Array(this.nv).fill(-1);
      for (const g of groups.values()) {
        const used = [];
        const idx = new Uint32Array(g.length * 3);
        let k = 0;
        for (const t of g) for (let j = 0; j < 3; j++) {
          const v = this.ix[t + j];
          if (remap[v] < 0) { remap[v] = used.length; used.push(v); }
          idx[k++] = remap[v];
        }
        const ab = new ArrayBuffer(used.length * 40), dst = new Uint8Array(ab);
        const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
        used.forEach((v, i) => {
          dst.set(this.u8.subarray(v * 40, v * 40 + 40), i * 40);
          for (let a = 0; a < 3; a++) { const x = f[v * 10 + a]; if (x < mn[a]) mn[a] = x; if (x > mx[a]) mx[a] = x; }
          remap[v] = -1;
        });
        const ix = used.length < 65536 ? Uint16Array.from(idx) : idx;
        out.push({ mesh: GFX.mesh(ab, ix), mn, mx, tris: g.length });
      }
      return out;
    }
  }

  // ---- ear clipping for simple polygons [[x, y], ...] (counter-clockwise); returns index triples
  function earcut(P) {
    const n = P.length, V = []; for (let i = 0; i < n; i++) V.push(i);
    const out = [];
    const area2 = (a, b, c) => (P[b][0] - P[a][0]) * (P[c][1] - P[a][1]) - (P[c][0] - P[a][0]) * (P[b][1] - P[a][1]);
    const inside = (p, a, b, c) => {
      const d1 = (P[b][0] - P[a][0]) * (p[1] - P[a][1]) - (p[0] - P[a][0]) * (P[b][1] - P[a][1]);
      const d2 = (P[c][0] - P[b][0]) * (p[1] - P[b][1]) - (p[0] - P[b][0]) * (P[c][1] - P[b][1]);
      const d3 = (P[a][0] - P[c][0]) * (p[1] - P[c][1]) - (p[0] - P[c][0]) * (P[a][1] - P[c][1]);
      return d1 >= 0 && d2 >= 0 && d3 >= 0;
    };
    let guard = 0;
    while (V.length > 3 && guard++ < 5000) {
      let cut = false;
      for (let i = 0; i < V.length; i++) {
        const a = V[(i + V.length - 1) % V.length], b = V[i], c = V[(i + 1) % V.length];
        if (area2(a, b, c) <= 1e-12) continue;
        let ok = true;
        for (const j of V) { if (j === a || j === b || j === c) continue; if (inside(P[j], a, b, c)) { ok = false; break; } }
        if (!ok) continue;
        out.push([a, b, c]); V.splice(i, 1); cut = true; break;
      }
      if (!cut) break;
    }
    if (V.length === 3) out.push([V[0], V[1], V[2]]);
    return out;
  }

  // ---- lightmap atlas packing. Each chart gets a 1-texel border that the bake dilates into.
  function packCharts(builders, maxW, maxH, density) {
    const all = []; for (const b of builders) for (const c of b.charts) all.push(c);
    let k = density, W = maxW, H = 0;
    for (let attempt = 0; attempt < 16; attempt++) {
      for (const c of all) {
        c.rot = c.h > c.w * 1.25;
        const w = c.rot ? c.h : c.w, h = c.rot ? c.w : c.h;
        c.nw = Math.max(1, Math.ceil(w * k)); c.nh = Math.max(1, Math.ceil(h * k));
        c.tw = c.nw + 2; c.th = c.nh + 2;
      }
      all.sort((a, b) => b.th - a.th || b.tw - a.tw);
      let x = 0, y = 0, rowH = 0, ok = true;
      for (const c of all) {
        if (c.tw > W) { ok = false; break; }
        if (x + c.tw > W) { x = 0; y += rowH; rowH = 0; }
        c.x0 = x; c.y0 = y; x += c.tw; rowH = Math.max(rowH, c.th);
      }
      H = y + rowH;
      if (ok && H <= maxH) break;
      k *= 0.86;
    }
    H = Math.max(4, Math.ceil(H / 4) * 4);
    // write uvs
    for (const c of all) {
      const b = c.b, sw = c.rot ? c.h : c.w, sh = c.rot ? c.w : c.h;
      for (let j = 0; j < c.n; j++) {
        const v = c.v0 + j;
        const s = c.rot ? c.lt[j] : c.ls[j], t = c.rot ? c.ls[j] : c.lt[j];
        const x = c.x0 + 1 + (s / sw) * c.nw, y = c.y0 + 1 + (t / sh) * c.nh;
        b.u16[v * 20 + 14] = Math.round(clamp(x / W, 0, 1) * 65535);
        b.u16[v * 20 + 15] = Math.round(clamp(y / H, 0, 1) * 65535);
      }
    }
    return { W, H, density: k, charts: all.length };
  }

  // ---- 2D rectangle subtraction (for ground with holes): rect = [x0, z0, x1, z1]
  function rectSub(rects, hole) {
    const out = [];
    for (const r of rects) {
      const [x0, z0, x1, z1] = r, [hx0, hz0, hx1, hz1] = hole;
      if (hx0 >= x1 || hx1 <= x0 || hz0 >= z1 || hz1 <= z0) { out.push(r); continue; }
      if (z0 < hz0) out.push([x0, z0, x1, hz0]);
      if (hz1 < z1) out.push([x0, hz1, x1, z1]);
      const mz0 = Math.max(z0, hz0), mz1 = Math.min(z1, hz1);
      if (x0 < hx0) out.push([x0, mz0, hx0, mz1]);
      if (hx1 < x1) out.push([hx1, mz0, x1, mz1]);
    }
    return out;
  }
  return { Builder, earcut, packCharts, rectSub, lay };
})();
