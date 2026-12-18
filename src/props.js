// ---------- prop and architecture generators (geometry + collision + lamps) ----------
// Every generator receives the build context from MAP:
//   ctx.lm   lightmapped opaque builder      ctx.cut  lightmapped alpha-tested builder (two sided)
//   ctx.obj  probe-lit static builder        ctx.gnd  lightmapped ground (left out of downward bake views)
//   ctx.at(x, y, z, yaw) / ctx.end()  place local geometry; ctx.col(...) adds a local box to the collision world
const PROP = (() => {
  const C = {
    white: [0.92, 0.92, 0.9], grey: [0.62, 0.62, 0.6], dark: [0.25, 0.25, 0.25], black: [0.08, 0.08, 0.08],
    red: [0.62, 0.13, 0.08], oxide: [0.45, 0.16, 0.09], blue: [0.13, 0.27, 0.55], navy: [0.1, 0.15, 0.3], green: [0.17, 0.33, 0.2],
    teal: [0.12, 0.38, 0.4], orange: [0.95, 0.38, 0.07], yellow: [0.95, 0.72, 0.12], cream: [0.85, 0.8, 0.66], tan: [0.62, 0.5, 0.33],
    brown: [0.4, 0.27, 0.16], olive: [0.35, 0.36, 0.2], sky: [0.4, 0.6, 0.8], teamB: [0.12, 0.3, 0.85], teamR: [0.85, 0.14, 0.1],
  };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dt3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function axesFor(n) {
    if (Math.abs(n[1]) > 0.9) return [[1, 0, 0], n[1] > 0 ? [0, 0, -1] : [0, 0, 1]];
    const l = Math.hypot(n[2], n[0]) || 1;
    return [[n[2] / l, 0, -n[0] / l], [0, 1, 0]];
  }
  // quad (or polygon) with automatic winding and texture axes from its normal
  function qd(b, pts, n, opt) {
    const c = crs(sub(pts[1], pts[0]), sub(pts[2], pts[0]));
    if (dt3(c, n) < 0) pts = pts.slice().reverse();
    const [U, V] = axesFor(n);
    b.face(pts, n, U, V, opt);
  }

  // ------------------------------------------------ architecture
  // Round 5 architectural detail. Tunables in one place; all of it is decoration with no collision, so movement,
  // cover and sight lines stay as they were (the maps' bollards are the only new collision). Choices that vary from
  // place to place hash |x| (mh), so the two mirrored halves of a map get the same dressing.
  const ARCH = {
    dirtRings: [[0, 1], [0.3, 0.55], [1.0, 0]],   // dirt at a wall's foot: [height above the base, strength]
    dirtUp: [[0, 0.42], [0.75, 0]],               // the weaker dirt that carries on above a plinth
    dirt: [0.56, 0.5, 0.42],                      // colour multiplied in at full strength (damp and splash-back)
    seg: 0.9,                                     // the dirt varies along a wall every this many metres
    plinthH: 0.34, plinthOut: 0.035,              // concrete plinth under brick, plaster and sheet walls
    plinthTint: [0.74, 0.72, 0.68],
    frame: 0.075, frameOut: 0.03,                 // door and window frames: face width, how far they stand proud
    sillOut: 0.075, sillH: 0.055,
    pane: 1.05,                                   // widest window pane between mullions
    patch: 0.17,                                  // share of corrugated sheet columns that are odd replacement sheets
    shutterMin: 2.7,                              // floor-level openings at least this wide get roller shutters
    lap: 2.9,                                     // height of a run of corrugated sheets (end laps between runs)
    wallDecals: 0.55,                             // chance a long enough face of brick, plaster or concrete gets a stain
    fine: true,                                   // small parts (glass shards, hinges, tray rungs, gutter brackets); a cheap
                                                  // build may set PROP.ARCH.fine = false before MAP.build
  };
  const mh = (a, b, k) => hash3(Math.round(Math.abs(a) * 8), Math.round(Math.abs(b) * 8), 900 + k);
  const PLINTH = new Set(['brick', 'plaster', 'corrugated']);
  // frame colour for openings by wall material
  const FRAME = {
    brick: ['paint', [0.2, 0.24, 0.22]], plaster: ['paint', [0.74, 0.72, 0.66]], corrugated: ['galv', [0.6, 0.61, 0.6]],
    concrete: ['paint', [0.3, 0.31, 0.31]], concreteWall: ['paint', [0.3, 0.31, 0.31]], wood: ['rust', [0.5, 0.45, 0.4]],
  };
  const DOORS = [[0.3, 0.36, 0.4], [0.22, 0.3, 0.25], [0.42, 0.22, 0.13], [0.5, 0.5, 0.47]];
  // multiply the tint bytes of vertices i0.. (count n) by mul(k) where k is the vertex's index
  function shade(b, i0, n, f) {
    for (let k = 0; k < n; k++) {
      const m = f(k); if (!m) continue;
      const o = (i0 + k) * 40 + 36;
      for (let c = 0; c < 3; c++) b.u8[o + c] = Math.round(clamp(b.u8[o + c] * m[c], 0, 255));
    }
  }
  // a vertical strip of wall face (one lightmap chart) from pA to pB, rows at the given heights, with dirt multiplied
  // into the vertex colour: rings [[y, strength], ...]; P(a, y, off) gives the world point, n the face normal
  function band(b, P, n, off, pA, pB, rings, c) {
    const [U] = axesFor(n), al = sub(P(1, 0, 0), P(0, 0, 0)), dir = dt3(al, U) >= 0 ? 1 : -1;
    const first = dir > 0 ? pA : pB, L = Math.abs(pB - pA), N = Math.max(1, Math.ceil(L / ARCH.seg));
    const R = [], y0 = rings[0][0];
    for (const [y] of rings) {
      const ring = [];
      for (let k = 0; k <= N; k++) {
        const a = first + dir * L * k / N, p = P(a, y, off);
        ring.push({ p, n, t: U, u: dt3(p, U), v: p[1], s: L * k / N, l: y - y0 });
      }
      R.push(ring);
    }
    const i0 = b.grid(R, false);
    const C = N + 1;
    shade(b, i0, R.length * C, k => {
      const r = Math.floor(k / C), col = k % C, s = rings[r][1];
      if (s <= 0) return null;
      const p = R[r][col].p, j = s * (0.6 + 0.65 * mh(p[0], p[2], 7 + r));
      const D = ARCH.dirt;
      return [lerp(1, D[0], Math.min(1, j)), lerp(1, D[1], Math.min(1, j)), lerp(1, D[2], Math.min(1, j))];
    });
  }
  // rings for a band from yA to yB given relative [height, strength] pairs (cut off at yB with the strength there)
  function ringsFor(rel, yA, yB) {
    const out = [];
    for (let k = 0; k < rel.length; k++) {
      const y = yA + rel[k][0];
      if (y < yB - 1e-3) { out.push([y, rel[k][1]]); continue; }
      const p = rel[k - 1], t = (yB - yA - p[0]) / (rel[k][0] - p[0]);
      out.push([yB, lerp(p[1], rel[k][1], clamp(t, 0, 1))]); break;
    }
    if (out.length < 2) out.push([yB, 0]);
    return out;
  }
  // run-off streak on a wall: top centre p, face normal n, width w, length len (TG.D.streak runs down from its top)
  function streak(ctx, p, n, w, len, a = 0.7, col = [0.62, 0.52, 0.44]) {
    if (TG.D.streak === undefined) return;
    ctx.decal(p[0] + n[0] * 0.003, p[1] - len / 2, p[2] + n[2] * 0.003, n, TG.D.streak, w / 2, col, a, 0);
    ctx.decals[ctx.decals.length - 1].sy = len / w;
  }

  // wall along 'x' (spans x a0..a1, centred on z = c) or 'z' (spans z, centred on x = c); holes: [[a0, a1, y0, y1, kind], ...]
  // kind (optional): 'door', 'window', 'shutter', 'open' (frame only) or 'none'; left out, it follows from the shape.
  // o: mat, tint, noFront/noBack/noEnds/noTop, noCol, cmat, flags, inner; grounded (dirt and plinth at the foot; default
  // when y0 is ground level), dirt/plinth/dress/patch = false to leave those out, coping (a cap on a free-standing top)
  function wall(ctx, axis, c, t, a0, a1, y0, y1, holes = [], o = {}) {
    const b = o.b || ctx.lm, mat = o.mat || 'concreteWall'; b.mat(mat, o.tint);
    const P = axis === 'x' ? (a, y, s) => [a, y, c + s] : (a, y, s) => [c + s, y, a];
    const acr = axis === 'x' ? [0, 0, 1] : [1, 0, 0], alo = axis === 'x' ? [1, 0, 0] : [0, 0, 1];
    const neg = v => [-v[0], -v[1], -v[2]], h = t / 2;
    const grounded = o.grounded !== undefined ? o.grounded : y0 < 0.05;
    const dirt = grounded && o.dirt !== false && b === ctx.lm;
    const pl = dirt && o.plinth !== false && (o.plinth || PLINTH.has(mat)) ? ARCH.plinthH : 0, po = ARCH.plinthOut;
    let rects = [[a0, y0, a1, y1]];
    for (const q of holes) rects = GEO.rectSub(rects, [q[0], q[2], q[1], q[3]]);
    for (const [p0, q0, p1, q1] of rects) {
      for (const sg of [1, -1]) {
        if (sg > 0 ? o.noFront : o.noBack) continue;
        const n = sg > 0 ? acr : neg(acr);
        let qa = q0;
        if (dirt && q0 < y0 + 0.01) {
          if (pl) {
            // plinth: concrete band standing proud, a chamfered top, end caps; it runs past the wall's own ends
            const yT = Math.min(q1, y0 + pl), e0 = p0 <= a0 + 1e-3 ? p0 - po : p0, e1 = p1 >= a1 - 1e-3 ? p1 + po : p1;
            b.mat('concrete', ARCH.plinthTint);
            band(b, P, n, sg * (h + po), e0, e1, ringsFor(ARCH.dirtRings, q0, yT));
            qd(b, [P(e0, yT, sg * (h + po)), P(e1, yT, sg * (h + po)), P(e1, yT + po, sg * h), P(e0, yT + po, sg * h)], V3.norm([0, 0, 0], [n[0], 1, n[2]]));
            qd(b, [P(e0, q0, sg * h), P(e0, q0, sg * (h + po)), P(e0, yT, sg * (h + po)), P(e0, yT + po, sg * h)], neg(alo));
            qd(b, [P(e1, q0, sg * h), P(e1, q0, sg * (h + po)), P(e1, yT, sg * (h + po)), P(e1, yT + po, sg * h)], alo);
            b.mat(mat, o.tint);
            qa = yT;
            const yU = Math.min(q1, yT + ARCH.dirtUp[ARCH.dirtUp.length - 1][0]);
            if (yU > yT + 0.05) { band(b, P, n, sg * h, p0, p1, ringsFor(ARCH.dirtUp, yT, yU)); qa = yU; }
          } else {
            const top = ARCH.dirtRings[ARCH.dirtRings.length - 1][0], yU = Math.min(q1, q0 + top);
            band(b, P, n, sg * h, p0, p1, ringsFor(ARCH.dirtRings, q0, yU)); qa = yU;
          }
        }
        if (q1 > qa + 1e-4) qd(b, [P(p0, qa, sg * h), P(p1, qa, sg * h), P(p1, q1, sg * h), P(p0, q1, sg * h)], n);
        if (mat === 'corrugated' && o.patch !== false && b === ctx.lm) {
          sheets(ctx, b, P, n, axis === 'z' ? sg * Math.sign(c || 1) : sg, h, p0, qa === q0 ? q0 : y0 + pl, p1, q1, o);
          // horizontal end laps where one run of sheets overlaps the next, a little proud and darker, every ARCH.lap metres
          b.mat('corrugated', (o.tint || [1, 1, 1]).map(v => v * 0.72)); b.uv(0.21, 0);
          for (let yl = (o.floor !== undefined ? o.floor : y0) + ARCH.lap; yl < q1 - 0.3; yl += ARCH.lap) if (yl > q0 + 0.2) {
            const off = sg * (h + 0.018);
            qd(b, [P(p0, yl - 0.035, off), P(p1, yl - 0.035, off), P(p1, yl + 0.035, off), P(p0, yl + 0.035, off)], n);
          }
          b.uv(); b.mat(mat, o.tint);
        }
      }
      if (!o.noCol) ctx.W.add(...P(p0, q0, -h), ...P(p1, q1, h), o.cmat || 'concrete', o.flags || W.BLOCK);
    }
    if (o.inner) { b.mat(o.inner.mat, o.inner.tint); }
    for (const q of holes) {
      const ha = Math.max(q[0], a0), hb = Math.min(q[1], a1), hy0 = Math.max(q[2], y0), hy1 = Math.min(q[3], y1);
      if (ha > a0) qd(b, [P(ha, hy0, -h), P(ha, hy0, h), P(ha, hy1, h), P(ha, hy1, -h)], alo);
      if (hb < a1) qd(b, [P(hb, hy0, -h), P(hb, hy0, h), P(hb, hy1, h), P(hb, hy1, -h)], neg(alo));
      if (hy1 < y1) qd(b, [P(ha, hy1, -h), P(hb, hy1, -h), P(hb, hy1, h), P(ha, hy1, h)], [0, -1, 0]);
      if (hy0 > y0) qd(b, [P(ha, hy0, -h), P(hb, hy0, -h), P(hb, hy0, h), P(ha, hy0, h)], [0, 1, 0]);
    }
    b.mat(mat, o.tint);
    if (!o.noEnds) {
      qd(b, [P(a0, y0, -h), P(a0, y0, h), P(a0, y1, h), P(a0, y1, -h)], neg(alo));
      qd(b, [P(a1, y0, -h), P(a1, y0, h), P(a1, y1, h), P(a1, y1, -h)], alo);
    }
    if (!o.noTop) {
      // the top, only where the wall reaches it: an opening that runs up to the top cuts it (one cap ran across the hall's
      // big doorways as a floating plank, its shadow on the floor read as a kerb)
      let spans = [[a0, a1]];
      for (const q of holes) if (q[3] >= y1 - 1e-3 && q[2] < y1) spans = spans.flatMap(([u, v]) => q[1] <= u || q[0] >= v ? [[u, v]] : [...(q[0] > u ? [[u, q[0]]] : []), ...(q[1] < v ? [[q[1], v]] : [])]);
      for (const [u, v] of spans) if (v - u > 1e-3) qd(b, [P(u, y1, -h), P(v, y1, -h), P(v, y1, h), P(u, y1, h)], [0, 1, 0]);
    }
    if (o.dress !== false && b === ctx.lm) dressWall(ctx, axis, c, t, a0, a1, y0, y1, holes, o, P, acr, alo, rects, grounded);
    return rects;
  }
  // odd sheets on a corrugated face: replacement panels standing a little proud, newer or rustier than the rest
  function sheets(ctx, b, P, n, sk, h, p0, q0, p1, q1, o) {
    const sg = Math.sign(dt3(n, P(0, 0, 1)) - dt3(n, P(0, 0, 0))) || 1; // which face (offset sign)
    if (q1 - q0 < 0.8) return;
    const SW = 0.9, k0 = Math.ceil(Math.min(p0, p1) / SW), k1 = Math.floor(Math.max(p0, p1) / SW) - 1;
    for (let k = k0; k <= k1; k++) {
      const ma = (k + 0.5) * SW, pw = P(ma, 0, 0);
      const r = mh(pw[0], pw[2] * 3 + sk, 11);
      if (r > ARCH.patch) continue;
      const hgt = q1 - q0, ya = q0 + (mh(pw[0], pw[2], 12) < 0.5 ? 0 : hgt * 0.35 * mh(pw[0], pw[2], 13)), yb = q1 - (mh(pw[0], pw[2], 14) < 0.5 ? 0 : hgt * 0.3 * mh(pw[0], pw[2], 15));
      const tn = o.tint || [1, 1, 1], f = r < ARCH.patch * 0.45 ? [1.1, 1.1, 1.08] : [0.94, 0.86, 0.78];
      b.mat('corrugated', [tn[0] * f[0], tn[1] * f[1], tn[2] * f[2]]); b.uv(0.37, 0);
      const off = sg * (h + 0.014), a = k * SW, e = (k + 1) * SW;
      qd(b, [P(a, ya, off), P(e, ya, off), P(e, yb, off), P(a, yb, off)], n);
      b.uv(); b.mat('corrugated', o.tint);
      // rust run-off from the fixings along the sheet's top edge
      if (r >= ARCH.patch * 0.45 && mh(pw[0], pw[2], 16) < 0.6) streak(ctx, P(ma, yb - 0.05, off), n, 0.8, Math.min(1.6, yb - ya - 0.1), 0.55, [0.66, 0.5, 0.38]);
    }
  }
  // frames, sills, mullions, broken glass, door leaves, roller shutters and stains for a wall's openings
  function dressWall(ctx, axis, c, t, a0, a1, y0, y1, holes, o, P, acr, alo, rects, grounded) {
    const ob = ctx.obj, h = t / 2, mat = o.mat || 'concreteWall';
    const [fm, ft] = o.frame || FRAME[mat] || FRAME.concrete;
    const fw = ARCH.frame, fo = ARCH.frameOut;
    // an axis-aligned box given in wall terms: along a0..a1, height y0..y1, across s0..s1
    const wb = (A0, A1, Y0, Y1, S0, S1) => { const p = P(A0, Y0, S0), q = P(A1, Y1, S1); ob.box(p[0], p[1], p[2], q[0], q[1], q[2]); };
    const sides = [1, -1].filter(s => !(s > 0 ? o.noFront : o.noBack));
    const nOf = s => s > 0 ? acr : [-acr[0], -acr[1], -acr[2]];
    for (const q of holes) {
      const ha = Math.max(q[0], a0), hb = Math.min(q[1], a1), hy0 = Math.max(q[2], y0), hy1 = Math.min(q[3], y1);
      if (hb - ha < 0.2 || hy1 - hy0 < 0.2) continue;
      const W_ = hb - ha, H_ = hy1 - hy0, base = hy0 <= y0 + 0.02, head = hy1 < y1 - 0.02;
      const kind = q[4] || (!base ? 'window' : W_ >= ARCH.shutterMin ? 'shutter' : 'door');
      if (kind === 'none') continue;
      const m0 = P((ha + hb) / 2, 0, 0), seed = (k) => mh(m0[0], m0[2] + hy0 * 3, k), sk = s => axis === 'z' ? s * Math.sign(c || 1) : s;
      // face frames on both sides (architrave / steel angle / flashing)
      ob.mat(fm, ft);
      for (const s of sides) {
        const f0 = s * h, f1 = s * (h + fo), la = Math.max(a0, ha - fw), lb = Math.min(a1, hb + fw);
        const yb = base ? hy0 : hy0 - (kind === 'window' ? 0 : fw), yt = head ? hy1 + fw : hy1;
        if (ha - fw >= a0 - 1e-3) wb(la, ha, yb, yt, f0, f1);
        if (hb + fw <= a1 + 1e-3) wb(hb, lb, yb, yt, f0, f1);
        if (head) wb(la, lb, hy1, Math.min(y1, hy1 + fw), f0, f1);
      }
      if (kind === 'window') {
        // sills both sides, stained below; the window frame in the reveal; mullions and a transom; what is left of the glass
        ob.mat('concrete', [0.72, 0.7, 0.66]);
        for (const s of sides) wb(Math.max(a0, ha - 0.05), Math.min(a1, hb + 0.05), hy0 - ARCH.sillH, hy0, s * h, s * (h + ARCH.sillOut));
        ob.mat(fm, ft);
        const fr = 0.05, fd = 0.045;
        wb(ha, ha + fr, hy0, hy1, -fd, fd); wb(hb - fr, hb, hy0, hy1, -fd, fd);
        wb(ha, hb, hy0, hy0 + fr, -fd, fd); wb(ha, hb, hy1 - fr, hy1, -fd, fd);
        const np = Math.max(1, Math.ceil((W_ - 2 * fr) / ARCH.pane)), pw = (W_ - 2 * fr) / np;
        for (let k = 1; k < np; k++) { const x = ha + fr + k * pw; wb(x - 0.022, x + 0.022, hy0, hy1, -0.03, 0.03); }
        const tr = H_ > 1.25 ? hy0 + H_ * 0.62 : 0;
        if (tr) wb(ha, hb, tr - 0.022, tr + 0.022, -0.03, 0.03);
        const rows = tr ? [[hy0 + fr, tr - 0.022], [tr + 0.022, hy1 - fr]] : [[hy0 + fr, hy1 - fr]];
        ob.mat('glass', [0.2, 0.23, 0.23]);
        let pi = 0;
        for (let k = 0; k < np; k++) for (const [ya, yb] of rows) {
          const xa = ha + fr + k * pw + (k ? 0.022 : 0), xb = ha + fr + (k + 1) * pw - (k < np - 1 ? 0.022 : 0);
          shards(ob, P, xa, xb, ya, yb, seed(30 + pi++), acr);
        }
        // run-off under the sill on both faces
        for (const s of sides) if (seed(40 + sk(s)) < 0.85) {
          const n = nOf(s), len = Math.min(hy0 - y0 - 0.1, 0.6 + 1.2 * seed(42 + sk(s)));
          if (len > 0.3) streak(ctx, P((ha + hb) / 2, hy0 - ARCH.sillH, s * (h + 0.001)), n, Math.min(W_ * 0.9, 2.4), len, 0.5 + 0.3 * seed(44 + sk(s)));
        }
      } else if (kind === 'door') {
        // threshold plate, then the leaf folded back flat against the wall (if there is room) with hinges and a handle
        const fl = o.floor !== undefined ? o.floor : hy0, LH = hy1 - fl;
        if (grounded) { ob.mat('plate', [0.45, 0.45, 0.43]); wb(ha, hb, hy0, hy0 + 0.012, -h, h); }
        if (LH > 1.8 && W_ < 1.9) {
          const ls = o.leafSide || (c < 0 ? 1 : -1);
          const hinge = axis === 'x' ? (Math.abs(ha) > Math.abs(hb) ? ha : hb) : ha, dir = hinge === ha ? -1 : 1;
          const lw = W_ - 0.04, lh = Math.min(LH - 0.03, 2.12), e0 = hinge + dir * fw, e1 = e0 + dir * lw, hy0 = fl;
          const room = Math.min(e0, e1) >= a0 && Math.max(e0, e1) <= a1 && !holes.some(z => z !== q && z[0] < Math.max(e0, e1) && z[1] > Math.min(e0, e1) && z[2] < hy0 + lh && z[3] > hy0);
          if (room && sides.includes(ls)) {
            const s0 = ls * (h + fo + 0.004), s1 = ls * (h + fo + 0.05), tint = DOORS[Math.floor(seed(50) * DOORS.length)];
            ob.mat('paint', tint); wb(Math.min(e0, e1), Math.max(e0, e1), hy0 + 0.01, hy0 + lh, s0, s1);
            ob.mat('paint', [tint[0] * 0.8, tint[1] * 0.8, tint[2] * 0.8]);
            const pin = (lo, hi) => wb(Math.min(e0, e1) + 0.08, Math.max(e0, e1) - 0.08, lo, hi, s1, s1 + ls * 0.006);
            pin(hy0 + 0.25, hy0 + lh * 0.48); pin(hy0 + lh * 0.54, hy0 + lh - 0.15);
            ob.mat('rust', [0.55, 0.45, 0.38]); wb(Math.min(e0, e1) + 0.02, Math.max(e0, e1) - 0.02, hy0 + 0.02, hy0 + 0.22, s1, s1 + ls * 0.004);
            ob.mat('galv', [0.55, 0.55, 0.53]);
            if (ARCH.fine) for (const yy of [0.25, lh * 0.5, lh - 0.25]) wb(hinge + dir * (fw - 0.015) - 0.015, hinge + dir * (fw - 0.015) + 0.015, hy0 + yy - 0.07, hy0 + yy + 0.07, ls * h, s1 + ls * 0.01);
            const hx = e1 - dir * 0.08; wb(hx - 0.02, hx + 0.02, hy0 + 1.0, hy0 + 1.08, s1, s1 + ls * 0.06); wb(hx - dir * 0.11 - 0.012, hx + 0.012, hy0 + 1.02, hy0 + 1.05, s1 + ls * 0.045, s1 + ls * 0.065);
          }
        }
      } else if (kind === 'shutter') {
        // guide channels in the reveal, and the curtain rolled up to its last slats under the head
        ob.mat('galv', [0.5, 0.51, 0.5]);
        wb(ha, ha + 0.07, hy0, hy1, -0.06, 0.06); wb(hb - 0.07, hb, hy0, hy1, -0.06, 0.06);
        if (head) {
          const hang = Math.min(0.5, H_ * 0.11), ns = Math.max(2, Math.round(hang / 0.075));
          ob.mat('galv', [0.6, 0.61, 0.6]);
          for (let k = 0; k < ns; k++) { const yy = hy1 - (k + 1) * hang / ns; wb(ha + 0.04, hb - 0.04, yy + 0.006, yy + hang / ns, -0.02 + (k & 1) * 0.004, 0.02 + (k & 1) * 0.004); }
          ob.mat('paint', [0.25, 0.25, 0.25]); wb(ha + 0.04, hb - 0.04, hy1 - hang - 0.05, hy1 - hang, -0.03, 0.03);
          for (const s of sides) streak(ctx, P((ha + hb) / 2, hy1 + (head ? fw : 0), s * (h + fo + 0.001)), nOf(s), W_ * 0.8, 0.8, 0.35);
        }
      }
    }
    // corner trims on sheet walls, coping on free-standing tops
    if (mat === 'corrugated' && !o.noEnds) {
      ob.mat('galv', FRAME.corrugated[1]);
      for (const e of [a0, a1]) { const d = e === a0 ? -1 : 1; wb(e - d * 0.1, e + d * 0.012, y0 + (grounded ? ARCH.plinthH : 0), y1 + 0.01, -h - 0.012, h + 0.012); }
    }
    if (o.coping) {
      ob.mat('concrete', o.coping === true ? [0.7, 0.69, 0.66] : o.coping);
      wb(a0 - 0.03, a1 + 0.03, y1, y1 + 0.08, -h - 0.045, h + 0.045);
      ob.mat('concrete', [0.55, 0.54, 0.51]); wb(a0 - 0.03, a1 + 0.03, y1 - 0.012, y1, -h - 0.045, -h - 0.03); wb(a0 - 0.03, a1 + 0.03, y1 - 0.012, y1, h + 0.03, h + 0.045);
    }
    // stains on long plain faces at the foot or under the top
    if (grounded && o.stains !== false && mat !== 'corrugated') for (const [p0, q0, p1, q1] of rects) {
      if (p1 - p0 < 2.2 || q1 - q0 < 1.6) continue;
      for (const s of [1, -1]) {
        if (s > 0 ? o.noFront : o.noBack) continue;
        const pm = P((p0 + p1) / 2, 0, 0), sk = axis === 'z' ? s * Math.sign(c || 1) : s, r = mh(pm[0], pm[2] + sk * 0.37, 60);
        if (r > ARCH.wallDecals) continue;
        const n = nOf(s), u = lerp(p0 + 0.8, p1 - 0.8, mh(pm[0], pm[2] + sk, 61)), um = axis === 'x' && pm[0] < 0 ? p0 + p1 - u : u;
        if (r < ARCH.wallDecals * 0.5) streak(ctx, P(um, q1 - 0.05, s * (h + 0.001)), n, 0.9 + mh(pm[0], pm[2], 62) * 1.2, Math.min(q1 - q0 - 0.3, 1.2 + 1.5 * mh(pm[0], pm[2], 63)), 0.45, [0.6, 0.56, 0.5]);
        else { const pp = P(um, q0 + 0.9 + mh(pm[0], pm[2], 64) * Math.min(1.2, q1 - q0 - 1.4), s * (h + 0.001)); ctx.decal(pp[0], pp[1], pp[2], n, r < ARCH.wallDecals * 0.75 ? TG.D.crack : TG.D.stain, 0.7 + mh(pm[0], pm[2], 65) * 0.6, [1, 1, 1], 0.55, 0); }
      }
    }
  }
  // broken window glass: jagged shards left in some corners of a pane (two-sided, at the wall's centre plane)
  function shards(ob, P, xa, xb, ya, yb, r, acr) {
    if (r < 0.4 || !ARCH.fine) return; // pane gone completely
    const w = xb - xa, hh = yb - ya, ng = 1 + Math.floor((r - 0.4) * 3.4);
    for (let k = 0; k < ng; k++) {
      const cx = (k & 1) ? xb : xa, cy = (k & 2) ? yb : ya, sx = (k & 1) ? -1 : 1, sy = (k & 2) ? -1 : 1;
      const r1 = Math.min(0.3, 0.1 + 0.22 * hash3(k, Math.round(r * 1e4), 3)), r2 = Math.min(0.35, 0.1 + 0.3 * hash3(k, Math.round(r * 1e4), 4));
      const pts = [[cx, cy], [cx + sx * w * r1, cy], [cx + sx * w * r1 * 0.35, cy + sy * hh * r2 * 0.45], [cx, cy + sy * hh * r2]];
      for (const d of [0.004, -0.004]) {
        const n = [acr[0] * Math.sign(d), 0, acr[2] * Math.sign(d)];
        qd(ob, pts.map(([x, y]) => P(x, y, d)), n);
      }
    }
  }
  // ---- fixtures for building faces (visual; maps place them)
  // gutter along an eave from a to b ([x, z]) at height y, hanging off the outward side out ([dx, dz] unit)
  function gutter(ctx, a, b, y, out, o = {}) {
    const ob = ctx.obj, g = (t0, t1, o0, o1, y0, y1) => {
      const p = [a[0] + (b[0] - a[0]) * t0 + out[0] * o0, a[1] + (b[1] - a[1]) * t0 + out[1] * o0];
      const q = [a[0] + (b[0] - a[0]) * t1 + out[0] * o1, a[1] + (b[1] - a[1]) * t1 + out[1] * o1];
      ob.box(p[0], y0, p[1], q[0], y1, q[1]);
    };
    ob.mat(o.mat || 'galv', o.tint || [0.5, 0.51, 0.5]);
    g(0, 1, 0, 0.14, y - 0.13, y - 0.115); g(0, 1, 0.125, 0.14, y - 0.13, y - 0.01); g(0, 1, 0, 0.012, y - 0.13, y - 0.02);
    g(0, 0.004, 0, 0.14, y - 0.13, y - 0.02); g(0.996, 1, 0, 0.14, y - 0.13, y - 0.02);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / 0.9));
    if (ARCH.fine) for (let k = 1; k < n; k++) { const t = k / n; g(t - 0.012 / L, t + 0.012 / L, 0, 0.15, y - 0.14, y - 0.005); }
    // rust and dirt run down the fascia from the gutter's seams
    if (o.streaks !== false) for (let k = 0; k < Math.floor(L / 4); k++) {
      const t = (k + 0.5 + (hash3(Math.round(Math.abs(a[0] + b[0]) * 3), Math.round(a[1] * 3), k) - 0.5) * 0.6) / Math.floor(L / 4);
      if (o.face) streak(ctx, [a[0] + (b[0] - a[0]) * t - out[0] * o.face[0], y - 0.05 - o.face[1], a[1] + (b[1] - a[1]) * t - out[1] * o.face[0]], [out[0], 0, out[1]], 0.7, 1.0 + hash3(k, 5, 7) * 1.4, 0.45);
    }
  }
  // downpipe from a gutter at yTop down a wall face at (x, z) (the face point) to the ground at y0; out: [dx, dz] unit
  function downpipe(ctx, x, z, yTop, y0, out, o = {}) {
    const ob = ctx.obj, d = 0.085, R = o.r || 0.042;
    const at = (k, y) => [x + out[0] * k, y, z + out[1] * k];
    ob.mat(o.mat || 'galv', o.tint || [0.48, 0.49, 0.48]);
    ob.tube([at(0.16, yTop - 0.12), at(0.16, yTop - 0.24), at(d, yTop - 0.46), at(d, y0 + 0.3), at(d + 0.05, y0 + 0.14), at(d + 0.2, y0 + 0.08)], R, 8);
    ob.mat('galv', [0.4, 0.4, 0.4]);
    const al = out[0] ? [0, 1] : [1, 0], e = R + 0.012;
    for (let y = yTop - 0.9; y > y0 + 0.6; y -= 1.7) {
      const p = at(0, y), q = at(d + R + 0.01, y);
      ob.box(Math.min(p[0], q[0]) - al[0] * e, y - 0.03, Math.min(p[2], q[2]) - al[1] * e, Math.max(p[0], q[0]) + al[0] * e, y + 0.03, Math.max(p[2], q[2]) + al[1] * e);
    }
    // a dark wet streak on the wall behind it and a stain where it empties
    streak(ctx, [x, yTop - 0.3, z], [out[0], 0, out[1]], 0.45, yTop - y0 - 0.5, 0.4, [0.55, 0.52, 0.48]);
    const g = at(d + 0.45, y0); ctx.decal(g[0], y0 + 0.004, g[2], [0, 1, 0], TG.D.stain, 0.55, [1, 1, 1], 0.6, mh(x, z, 70) * TAU);
  }
  // wall-mounted pack light (yaw: the way it faces); on: a lit lens (no baked lamp of its own)
  function wallLight(ctx, x, y, z, yaw, o = {}) {
    const ob = ctx.obj; ctx.at(x, y, z, yaw);
    ob.mat('paint', [0.22, 0.23, 0.23]).box(-0.16, -0.12, -0.17, 0.16, 0.1, 0).box(-0.05, 0.1, -0.06, 0.05, 0.16, 0);
    ob.em = o.on ? 120 : 0; ob.mat(o.on ? 'lamp' : 'glass', o.on ? [1, 0.88, 0.7] : [0.6, 0.6, 0.58]).box(-0.13, -0.135, -0.15, 0.13, -0.12, -0.03); ob.em = 0;
    ob.mat('galv', [0.45, 0.45, 0.45]); for (const s of [-1, 1]) ob.box(s * 0.12 - 0.004, -0.12, -0.172, s * 0.12 + 0.004, 0.1, -0.168);
    ctx.end();
  }
  // louvred vent on a wall (yaw: the way it faces): frame and slanted blades
  function vent(ctx, x, y, z, yaw, w = 0.6, hh = 0.45) {
    const ob = ctx.obj; ctx.at(x, y, z, yaw);
    ob.mat('galv', [0.55, 0.55, 0.53]);
    ob.box(-w / 2, -hh / 2, -0.05, w / 2, -hh / 2 + 0.03, 0).box(-w / 2, hh / 2 - 0.03, -0.05, w / 2, hh / 2, 0);
    ob.box(-w / 2, -hh / 2, -0.05, -w / 2 + 0.03, hh / 2, 0).box(w / 2 - 0.03, -hh / 2, -0.05, w / 2, hh / 2, 0);
    ob.mat('paint', [0.08, 0.08, 0.08]).box(-w / 2 + 0.03, -hh / 2 + 0.03, -0.01, w / 2 - 0.03, hh / 2 - 0.03, -0.005);
    ob.mat('galv', [0.5, 0.5, 0.48]);
    const n = Math.max(3, Math.round(hh / 0.075));
    for (let k = 0; k < n; k++) { const yy = -hh / 2 + 0.04 + (k + 0.5) * (hh - 0.08) / n; ob.pushT(0, yy, -0.03, 0, -0.75, 0).box(-w / 2 + 0.03, -0.004, -0.035, w / 2 - 0.03, 0.004, 0.035).pop(); }
    ctx.end();
    const yw = yaw, n_ = [-Math.sin(yw), 0, -Math.cos(yw)];
    streak(ctx, [x + n_[0] * 0.01, y - hh / 2, z + n_[2] * 0.01], n_, w * 0.9, 0.9, 0.45, [0.6, 0.5, 0.42]);
  }
  // conduit run on a wall: pts are face points, out ([dx, dz]) the face normal; saddles every 0.8 m
  function conduit(ctx, pts, out, o = {}) {
    const ob = ctx.obj, k = o.off || 0.025, r = o.r || 0.012, P = pts.map(p => [p[0] + out[0] * k, p[1], p[2] + out[1] * k]);
    ob.mat('galv', o.tint || [0.55, 0.56, 0.55]).tube(P, r, 5);
    if (!ARCH.fine) return;
    for (let i = 0; i + 1 < P.length; i++) {
      const a = P[i], c = P[i + 1], L = V3.dist(a, c), n = Math.floor(L / 0.8);
      for (let j = 1; j <= n; j++) { const t = j / (n + 1); ob.cbox(lerp(a[0], c[0], t) - out[0] * 0.006, lerp(a[1], c[1], t), lerp(a[2], c[2], t) - out[1] * 0.006, 0.02 + Math.abs(out[1]) * 0.012, 0.02, 0.02 + Math.abs(out[0]) * 0.012); }
    }
  }
  // metal edge flashing along a roof edge from a to b ([x, z]) whose top is at y, folded down the outward side out
  function flashing(ctx, a, b, y, out, o = {}) {
    const ob = ctx.obj, bx = (o0, o1, y0, y1) => {
      const p = [Math.min(a[0], b[0]) + Math.min(out[0] * o0, out[0] * o1), Math.min(a[1], b[1]) + Math.min(out[1] * o0, out[1] * o1)];
      const q = [Math.max(a[0], b[0]) + Math.max(out[0] * o0, out[0] * o1), Math.max(a[1], b[1]) + Math.max(out[1] * o0, out[1] * o1)];
      ob.box(p[0], y0, p[1], q[0], y1, q[1]);
    };
    ob.mat(o.mat || 'galv', o.tint || [0.52, 0.53, 0.52]);
    bx(-0.12, 0.035, y, y + 0.022); bx(0.02, 0.035, y - (o.drop || 0.16), y + 0.022);
  }
  // scanned building fixtures (HD pack, tools/hd/props.mjs) with a plain stand-in for the low tier: id, depth (m) of the
  // scan from its back to its front, and whether it stands on the floor (then it gets a collision box)
  const FIX = {
    secLight: { d: 0.42, w: 0.32, h: 0.53 }, alarm: { d: 0.03, w: 0.1, h: 0.14 }, camera: { d: 0.55, w: 0.17, h: 0.29 },
    powerBox: { d: 0.4, w: 0.46, h: 0.5 }, ubox1: { d: 0.43, w: 0.52, h: 1.12, floor: true }, hydrant: { d: 0.32, w: 0.27, h: 0.8, floor: true, free: true },
  };
  // fixture on a wall face point (x, z) at height y (its bottom), facing out along n = [nx, nz] (unit, axis aligned)
  function fixture(ctx, id, x, y, z, n, o = {}) {
    const F = FIX[id], yaw = Math.atan2(n[0], n[1]), off = F.free ? 0 : F.d / 2;
    const cx = x + n[0] * off, cz = z + n[1] * off;
    ctx.dress(id, cx, y, cz, yaw, { s: o.s || 1 });
    const b = ctx.rep; ctx.at(cx, y, cz, yaw + PI); // stand-in: local -z out from the wall, like the other fixtures
    const hw = F.w / 2, hd = F.d / 2;
    if (id === 'secLight') {
      b.mat('paint', [0.2, 0.21, 0.21]).box(-0.06, 0.25, -0.05 + hd, 0.06, 0.4, hd).box(-0.03, 0.12, -0.05, 0.03, 0.3, hd - 0.04);
      b.mat('paint', [0.25, 0.26, 0.26]).box(-0.15, 0.0, -hd, 0.15, 0.22, -0.02);
      b.mat('glass', [0.7, 0.7, 0.66]).box(-0.13, 0.02, -hd - 0.005, 0.13, 0.2, -hd + 0.01);
    } else if (id === 'alarm') {
      b.mat('paint', [0.62, 0.08, 0.06]).pushT(0, F.h / 2, 0, 0, PI / 2).can(0.05, -hd, hd, 10).pop();
    } else if (id === 'camera') {
      b.mat('paint', [0.85, 0.85, 0.83]).box(-0.06, 0.1, -hd, 0.06, 0.22, 0.05);
      b.mat('paint', [0.3, 0.3, 0.3]).box(-0.02, 0.0, 0.05, 0.02, 0.16, hd).box(-0.05, 0.0, hd - 0.02, 0.05, 0.2, hd);
    } else if (id === 'powerBox') {
      b.mat('paint', [0.62, 0.63, 0.6]).box(-hw, 0, -hd * 0.6, hw, F.h, hd);
    } else if (id === 'ubox1') {
      b.mat('paint', [0.55, 0.57, 0.52]).box(-hw, 0, -hd, hw, F.h, hd);
      b.mat('concrete', [0.6, 0.6, 0.58]).box(-hw - 0.04, 0, -hd - 0.04, hw + 0.04, 0.08, hd + 0.04);
    } else if (id === 'hydrant') {
      b.mat('paint', [0.62, 0.14, 0.08]).lathe([[0.1, 0], [0.09, 0.6], [0.1, 0.66], [0.07, 0.74], [0.001, 0.8]], 10);
      b.pushT(0, 0.45, 0, 0, 0, PI / 2).can(0.045, -0.15, 0.15, 8).pop();
    }
    if (F.floor) ctx.col(-hw, 0, -hd, hw, F.h, hd, 'metal', W.BLOCK, id);
    ctx.end();
  }
  // fixed steel ladder up a wall face from y0 to y1 at (x, z) (the face point), facing yaw (out from the wall)
  function ladderUp(ctx, x, z, y0, y1, yaw, o = {}) {
    const ob = ctx.obj; ctx.at(x, 0, z, yaw);
    ob.mat('galv', o.tint || [0.55, 0.56, 0.55]);
    const w = 0.22, d = -0.2;
    for (const s of [-1, 1]) {
      ob.box(s * w - 0.025, y0, d - 0.03, s * w + 0.025, y1 + 1.0, d + 0.006);
      for (let y = y0 + 0.4; y < y1 + 0.5; y += 1.5) ob.box(s * w - 0.02, y, d, s * w + 0.02, y + 0.04, 0);
    }
    for (let y = y0 + 0.3; y < y1 + 0.05; y += 0.3) ob.tube([[-w, y, d - 0.012], [w, y, d - 0.012]], 0.012, 5);
    if (o.cage !== false && y1 - y0 > 3) {
      ob.mat('galv', [0.5, 0.5, 0.49]);
      const hoops = []; for (let y = y0 + 2.4; y < y1 + 1.0; y += 0.75) hoops.push(y);
      for (const y of hoops) { const pts = []; for (let k = 0; k <= 10; k++) { const a = PI * k / 10; pts.push([Math.cos(a) * 0.36, y, d - 0.03 - Math.sin(a) * 0.62]); } ob.tube(pts, 0.01, 4); }
      for (const a of [0.15, 0.5, 0.85]) ob.tube([[Math.cos(a * PI) * 0.36, hoops[0], d - 0.03 - Math.sin(a * PI) * 0.62], [Math.cos(a * PI) * 0.36, hoops[hoops.length - 1], d - 0.03 - Math.sin(a * PI) * 0.62]], 0.012, 4);
    }
    ctx.end();
  }
  // ladder-type cable tray along a wall from a to b ([x, z], face points) at height y, standing out along out ([dx, dz])
  function cableTray(ctx, a, b, y, out, o = {}) {
    const ob = ctx.obj, wdt = o.w || 0.3, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const at = (t, k) => [a[0] + (b[0] - a[0]) * t + out[0] * k, a[1] + (b[1] - a[1]) * t + out[1] * k];
    const bx = (t0, t1, k0, k1, ya, yb) => { const p = at(t0, k0), q = at(t1, k1); ob.box(p[0], ya, p[1], q[0], yb, q[1]); };
    ob.mat('galv', [0.58, 0.59, 0.58]);
    bx(0, 1, 0.05, 0.062, y, y + 0.08); bx(0, 1, 0.05 + wdt, 0.062 + wdt, y, y + 0.08);
    if (ARCH.fine) for (let k = 0; k <= L / 0.3; k++) { const t = k * 0.3 / L; bx(t - 0.012 / L, t + 0.012 / L, 0.05, 0.062 + wdt, y, y + 0.015); }
    for (let k = 0; k <= L / 1.5; k++) { const t = k * 1.5 / L; bx(t - 0.02 / L, t + 0.02 / L, 0, 0.062 + wdt, y - 0.04, y); }
    const cols = [[0.12, 0.12, 0.12], [0.6, 0.6, 0.62], [0.12, 0.12, 0.12], [0.55, 0.3, 0.12]];
    for (let i = 0; i < 4; i++) { const k = 0.1 + i * (wdt - 0.08) / 3, p = at(0, k), q = at(1, k); ob.mat('rubber', cols[i]).tube([[p[0], y + 0.03, p[1]], [q[0], y + 0.03, q[1]]], 0.014 + (i & 1) * 0.006, 4); }
  }
  // horizontal slab x0..x1, z0..z1, y0..y1 with rectangular holes [[x0, z0, x1, z1], ...]
  function slab(ctx, x0, z0, x1, z1, y0, y1, holes = [], o = {}) {
    const b = o.b || ctx.lm;
    let rects = [[x0, z0, x1, z1]];
    for (const q of holes) rects = GEO.rectSub(rects, q);
    for (const [a, c, d, e] of rects) {
      b.mat(o.top || o.mat || 'concrete', o.tint);
      if (!o.noTop) qd(b, [[a, y1, c], [d, y1, c], [d, y1, e], [a, y1, e]], [0, 1, 0]);
      b.mat(o.bot || o.mat || 'concrete', o.botTint || o.tint);
      if (!o.noBot) qd(b, [[a, y0, c], [d, y0, c], [d, y0, e], [a, y0, e]], [0, -1, 0]);
      if (!o.noCol) ctx.W.add(a, y0, c, d, y1, e, o.cmat || 'concrete', o.flags || W.BLOCK);
    }
    b.mat(o.edge || o.mat || 'concrete', o.tint);
    if (!o.noEdge) {
      qd(b, [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, -1]);
      qd(b, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]);
      qd(b, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0]);
      qd(b, [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], [1, 0, 0]);
    }
    for (const [hx0, hz0, hx1, hz1] of holes) {
      qd(b, [[hx0, y0, hz0], [hx1, y0, hz0], [hx1, y1, hz0], [hx0, y1, hz0]], [0, 0, 1]);
      qd(b, [[hx0, y0, hz1], [hx1, y0, hz1], [hx1, y1, hz1], [hx0, y1, hz1]], [0, 0, -1]);
      qd(b, [[hx0, y0, hz0], [hx0, y0, hz1], [hx0, y1, hz1], [hx0, y1, hz0]], [1, 0, 0]);
      qd(b, [[hx1, y0, hz0], [hx1, y0, hz1], [hx1, y1, hz1], [hx1, y1, hz0]], [-1, 0, 0]);
    }
    return rects;
  }
  // straight stair run from (x0, z0) at y0 to (x1, z1) at y1 along x or z, width w (centre line given)
  function stairs(ctx, axis, a0, a1, c, w, y0, y1, o = {}) {
    const rise = 0.2, nst = Math.max(1, Math.round((y1 - y0) / rise)), rh = (y1 - y0) / nst, run = (a1 - a0) / nst;
    const P = axis === 'x' ? (a, y, s) => [a, y, c + s] : (a, y, s) => [c + s, y, a];
    const hw = w / 2, dir = Math.sign(run);
    const b = ctx.lm;
    for (let i = 0; i < nst; i++) {
      const sa = a0 + run * i, sb = sa + run, ty = y0 + rh * (i + 1);
      // tread: steel checker plate; risers open (only the tread slab is drawn)
      b.mat(o.mat || 'tread', o.tint || C.grey);
      const lo = Math.min(sa, sb) - (dir > 0 ? 0.02 : 0), hi = Math.max(sa, sb) + (dir < 0 ? 0.02 : 0);
      const p0 = P(lo, ty - 0.05, -hw), p1 = P(hi, ty, hw);
      b.box(Math.min(p0[0], p1[0]), ty - 0.05, Math.min(p0[2], p1[2]), Math.max(p0[0], p1[0]), ty, Math.max(p0[2], p1[2]));
      // collision: a solid step down to the floor for walking (nothing slips underneath), but bullets and sight stop only on
      // the tread itself: the risers are open, so shots and eyes pass under the flight as they look like they should
      const q0 = P(Math.min(sa, sb), y0, -hw), q1 = P(Math.max(sa, sb), ty, hw);
      const sx0 = Math.min(q0[0], q1[0]), sx1 = Math.max(q0[0], q1[0]), sz0 = Math.min(q0[2], q1[2]), sz1 = Math.max(q0[2], q1[2]);
      if (ty - y0 > 0.3) {
        ctx.W.add(sx0, y0 - 0.05, sz0, sx1, ty - 0.06, sz1, 'metal', W.SOLID, 'stair');
        ctx.W.add(sx0, ty - 0.06, sz0, sx1, ty, sz1, 'metal', W.BLOCK, 'stair');
      } else ctx.W.add(sx0, y0 - 0.05, sz0, sx1, ty, sz1, 'metal', W.BLOCK, 'stair');
    }
    // stringers
    const ob = ctx.obj; ob.mat('paint', o.str || C.dark);
    for (const s of [-hw - 0.04, hw + 0.04]) {
      const pa = P(a0, y0, s), pb = P(a1, y1, s);
      ob.tube([[pa[0], pa[1] + 0.05, pa[2]], [pb[0], pb[1] + 0.05, pb[2]]], 0.06, 4);
    }
    // handrails
    if (!o.noRail) {
      ob.mat('galv', C.grey);
      for (const s of (o.rails || [-hw - 0.04, hw + 0.04])) {
        const pa = P(a0, y0 + 0.95, s), pb = P(a1, y1 + 0.95, s);
        ob.tube([pa, pb], 0.022, 6);
        for (let k = 0; k <= 3; k++) {
          const t = k / 3, a = lerp(a0, a1, t), y = lerp(y0, y1, t);
          const q = P(a, y, s); ob.tube([q, [q[0], q[1] + 0.95, q[2]]], 0.018, 5);
        }
        const r0 = P(a0, y0, s), r1 = P(a1, y1, s);
        // thin clip so you cannot fall off the side
        ctx.W.add(Math.min(r0[0], r1[0]) - 0.02, Math.min(r0[1], r1[1]), Math.min(r0[2], r1[2]) - 0.02, Math.max(r0[0], r1[0]) + 0.02, Math.max(r0[1], r1[1]) + 1.0, Math.max(r0[2], r1[2]) + 0.02, 'metal', W.CLIP);
      }
    }
  }
  // railing along a polyline at height y (posts + two rails); clip box for movement only
  function railing(ctx, pts, y, h = 1.05, o = {}) {
    const b = ctx.obj; b.mat('galv', o.tint || C.yellow);
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], c = pts[i + 1];
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      b.tube([[a[0], y + h, a[1]], [c[0], y + h, c[1]]], 0.025, 6);
      b.tube([[a[0], y + h * 0.5, a[1]], [c[0], y + h * 0.5, c[1]]], 0.02, 5);
      const np = Math.max(1, Math.round(len / 1.6));
      for (let k = 0; k <= np; k++) {
        if (k === np && i + 2 < pts.length) continue;
        const x = lerp(a[0], c[0], k / np), z = lerp(a[1], c[1], k / np);
        b.tube([[x, y, z], [x, y + h, z]], 0.022, 5);
      }
      b.mat('paint', C.yellow).box(Math.min(a[0], c[0]) - 0.01, y, Math.min(a[1], c[1]) - 0.01, Math.max(a[0], c[0]) + 0.01, y + 0.1, Math.max(a[1], c[1]) + 0.01);
      b.mat('galv', o.tint || C.yellow);
      ctx.W.add(Math.min(a[0], c[0]) - 0.03, y, Math.min(a[1], c[1]) - 0.03, Math.max(a[0], c[0]) + 0.03, y + h, Math.max(a[1], c[1]) + 0.03, 'metal', W.CLIP);
    }
  }
  // steel grate walkway deck with edge beams
  function catwalk(ctx, x0, z0, x1, z1, y, o = {}) {
    const c = ctx.cut; c.mat('grate', o.tint || C.grey);
    qd(c, [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], [0, 1, 0]);
    ctx.W.add(x0, y - 0.06, z0, x1, y, z1, 'grate', W.SOLID | W.CLIP | W.THIN, 'catwalk');
    const b = ctx.lm; b.mat('paint', o.beam || C.dark);
    const along = (x1 - x0) > (z1 - z0);
    if (along) { b.box(x0, y - 0.3, z0, x1, y - 0.02, z0 + 0.12); b.box(x0, y - 0.3, z1 - 0.12, x1, y - 0.02, z1); }
    else { b.box(x0, y - 0.3, z0, x0 + 0.12, y - 0.02, z1); b.box(x1 - 0.12, y - 0.3, z0, x1, y - 0.02, z1); }
    ctx.W.add(x0, y - 0.3, z0, x1, y - 0.06, z1, 'metal', W.SHOT | W.SIGHT | W.THIN);
    // cross beams
    const n = Math.max(1, Math.round((along ? x1 - x0 : z1 - z0) / 2));
    for (let k = 0; k <= n; k++) {
      if (along) { const x = lerp(x0 + 0.06, x1 - 0.06, k / n); b.box(x - 0.06, y - 0.28, z0, x + 0.06, y - 0.02, z1); }
      else { const z = lerp(z0 + 0.06, z1 - 0.06, k / n); b.box(x0, y - 0.28, z - 0.06, x1, y - 0.02, z + 0.06); }
    }
  }
  // I-beam column
  function column(ctx, x, z, y0, y1, o = {}) {
    const b = ctx.lm; b.mat('paint', o.tint || C.blue);
    const f = 0.18, w = 0.012 * 10;
    b.box(x - f, y0, z - f, x + f, y1, z - f + 0.04);
    b.box(x - f, y0, z + f - 0.04, x + f, y1, z + f);
    b.box(x - w / 2, y0, z - f + 0.04, x + w / 2, y1, z + f - 0.04);
    b.mat('concrete', C.grey).box(x - 0.32, y0, z - 0.32, x + 0.32, y0 + 0.3, z + 0.32);
    ctx.W.add(x - f, y0, z - f, x + f, y1, z + f, 'metal');
    ctx.W.add(x - 0.32, y0, z - 0.32, x + 0.32, y0 + 0.3, z + 0.32, 'concrete');
  }
  // horizontal I-beam between two points (truss member) - visual
  function beam(ctx, a, c, d = 0.3, w = 0.18, tint = C.dark) {
    const b = ctx.obj; b.mat('paint', tint);
    const dx = c[0] - a[0], dy = c[1] - a[1], dz = c[2] - a[2], len = Math.hypot(dx, dy, dz);
    const yaw = Math.atan2(-dx, -dz), pitch = Math.asin(dy / len);
    b.pushT(a[0], a[1], a[2], yaw, pitch, 0);
    b.box(-w / 2, -d / 2, -len, w / 2, -d / 2 + 0.03, 0); b.box(-w / 2, d / 2 - 0.03, -len, w / 2, d / 2, 0); b.box(-0.012, -d / 2, -len, 0.012, d / 2, 0);
    b.pop();
  }

  // ------------------------------------------------ industrial props
  function container(ctx, x, y, z, yaw, o = {}) {
    const L = 6.06, Wd = 2.44, H = 2.59, hl = L / 2, hw = Wd / 2;
    const tint = o.tint || C.red, b = ctx.lm;
    ctx.at(x, y, z, yaw);
    const open = o.open, inset = 0.035;
    b.mat('container', tint);
    // long sides
    b.uv(o.u || 0, 0);
    qd(b, [[-hl + 0.12, 0.15, hw - inset], [hl - 0.12, 0.15, hw - inset], [hl - 0.12, H - 0.15, hw - inset], [-hl + 0.12, H - 0.15, hw - inset]], [0, 0, 1]);
    qd(b, [[-hl + 0.12, 0.15, -hw + inset], [hl - 0.12, 0.15, -hw + inset], [hl - 0.12, H - 0.15, -hw + inset], [-hl + 0.12, H - 0.15, -hw + inset]], [0, 0, -1]);
    // closed end (+x) and door end (-x)
    qd(b, [[hl - inset, 0.15, -hw + 0.12], [hl - inset, 0.15, hw - 0.12], [hl - inset, H - 0.15, hw - 0.12], [hl - inset, H - 0.15, -hw + 0.12]], [1, 0, 0]);
    if (!open) qd(b, [[-hl + inset, 0.15, -hw + 0.12], [-hl + inset, 0.15, hw - 0.12], [-hl + inset, H - 0.15, hw - 0.12], [-hl + inset, H - 0.15, -hw + 0.12]], [-1, 0, 0]);
    b.uv();
    // roof plate and frame rails
    b.mat('plate', tint);
    if (!o.noRoof) qd(b, [[-hl, H - 0.02, -hw], [hl, H - 0.02, -hw], [hl, H - 0.02, hw], [-hl, H - 0.02, hw]], [0, 1, 0]);
    b.mat('paint', tint);
    for (const s of [-1, 1]) {
      b.box(-hl, 0, s * hw - (s > 0 ? 0.16 : 0), hl, 0.16, s * hw + (s < 0 ? 0.16 : 0), 0);
      b.box(-hl, H - 0.16, s * hw - (s > 0 ? 0.13 : 0), hl, H - 0.02, s * hw + (s < 0 ? 0.13 : 0), 0);
      for (const e of [-1, 1]) b.box(e * hl - (e > 0 ? 0.16 : 0), 0, s * hw - (s > 0 ? 0.16 : 0), e * hl + (e < 0 ? 0.16 : 0), H, s * hw + (s < 0 ? 0.16 : 0));
    }
    for (const e of [-1, 1]) { b.box(e * hl - (e > 0 ? 0.14 : 0), 0, -hw, e * hl + (e < 0 ? 0.14 : 0), 0.22, hw); b.box(e * hl - (e > 0 ? 0.14 : 0), H - 0.24, -hw, e * hl + (e < 0 ? 0.14 : 0), H, hw); }
    const ob = ctx.obj;
    if (!open) {
      // door hardware: four locking bars and handles
      ob.mat('galv', [0.7, 0.7, 0.7]);
      for (const zz of [-0.85, -0.3, 0.3, 0.85]) {
        ob.tube([[-hl - 0.03, 0.3, zz], [-hl - 0.03, H - 0.3, zz]], 0.022, 5);
        ob.box(-hl - 0.07, 1.0, zz - 0.02, -hl, 1.06, zz + 0.2);
      }
      ob.mat('paint', [0.35, 0.35, 0.35]).box(-hl - 0.01, 0.2, -0.012, -hl + 0.02, H - 0.2, 0.012);
      // code plate
      ctx.lm.mat('signCode'); qd(ctx.lm, [[-hl - 0.004, 1.65, 0.38], [-hl - 0.004, 1.65, 1.0], [-hl - 0.004, 2.27, 1.0], [-hl - 0.004, 2.27, 0.38]], [-1, 0, 0]);
    } else {
      // open container: inner walls and floor, door leaves swung open
      b.mat('container', [tint[0] * 0.8, tint[1] * 0.8, tint[2] * 0.8]);
      qd(b, [[-hl, 0.16, hw - inset - 0.02], [hl - 0.05, 0.16, hw - inset - 0.02], [hl - 0.05, H - 0.16, hw - inset - 0.02], [-hl, H - 0.16, hw - inset - 0.02]], [0, 0, -1]);
      qd(b, [[-hl, 0.16, -hw + inset + 0.02], [hl - 0.05, 0.16, -hw + inset + 0.02], [hl - 0.05, H - 0.16, -hw + inset + 0.02], [-hl, H - 0.16, -hw + inset + 0.02]], [0, 0, 1]);
      qd(b, [[hl - inset - 0.02, 0.16, -hw], [hl - inset - 0.02, 0.16, hw], [hl - inset - 0.02, H - 0.16, hw], [hl - inset - 0.02, H - 0.16, -hw]], [-1, 0, 0]);
      b.mat('plywood', [0.8, 0.75, 0.7]); qd(b, [[-hl, 0.16, -hw], [hl, 0.16, -hw], [hl, 0.16, hw], [-hl, 0.16, hw]], [0, 1, 0]);
      b.mat('plate', tint); qd(b, [[-hl, H - 0.18, -hw], [hl, H - 0.18, -hw], [hl, H - 0.18, hw], [-hl, H - 0.18, hw]], [0, -1, 0]);
      b.mat('container', tint);
      for (const s of [-1, 1]) {
        b.pushT(-hl, 0, s * hw, s * (o.doorAng || 1.95), 0, 0);
        b.box(-0.06, 0.15, s > 0 ? -1.2 : 0, 0.0, H - 0.15, s > 0 ? 0 : 1.2);
        b.pop();
      }
    }
    // collision
    if (!open) ctx.col(-hl, 0, -hw, hl, H, hw, 'metal', W.BLOCK, 'container');
    else {
      ctx.col(-hl, 0, -hw, hl, 0.16, hw, 'metal');
      ctx.col(-hl, H - 0.18, -hw, hl, H, hw, 'metal');
      ctx.col(-hl, 0, hw - 0.08, hl, H, hw, 'metal');
      ctx.col(-hl, 0, -hw, hl, H, -hw + 0.08, 'metal');
      ctx.col(hl - 0.08, 0, -hw, hl, H, hw, 'metal');
      for (const s of [-1, 1]) {
        const D = o.doorAng || 1.95, dx = -1.2 * Math.sin(D), dz = -1.2 * s * Math.cos(D);
        ctx.col(Math.min(-hl, -hl + dx) - 0.04, 0, Math.min(s * hw, s * hw + dz) - 0.04, Math.max(-hl, -hl + dx) + 0.04, H, Math.max(s * hw, s * hw + dz) + 0.04, 'metal', W.BLOCK | W.THIN);
      }
    }
    ctx.end();
  }
  function crate(ctx, x, y, z, yaw, w = 1.2, h = 1.0, d = 1.0, o = {}) {
    const b = ctx.lm; ctx.at(x, y, z, yaw);
    b.mat(o.ply ? 'plywood' : 'wood', o.tint || [1, 1, 1]);
    b.box(-w / 2 + 0.03, 0.02, -d / 2 + 0.03, w / 2 - 0.03, h - 0.03, d / 2 - 0.03);
    // frame boards
    b.mat('wood', o.frame || [0.85, 0.8, 0.75]);
    const t = 0.05, f = 0.09;
    for (const s of [-1, 1]) {
      b.box(-w / 2, 0, s * d / 2 - (s > 0 ? t : 0), w / 2, f, s * d / 2 + (s < 0 ? t : 0));
      b.box(-w / 2, h - f, s * d / 2 - (s > 0 ? t : 0), w / 2, h, s * d / 2 + (s < 0 ? t : 0));
      b.box(s * w / 2 - (s > 0 ? t : 0), 0, -d / 2, s * w / 2 + (s < 0 ? t : 0), f, d / 2);
      b.box(s * w / 2 - (s > 0 ? t : 0), h - f, -d / 2, s * w / 2 + (s < 0 ? t : 0), h, d / 2);
      for (const e of [-1, 1]) b.box(e * w / 2 - (e > 0 ? f : 0), 0, s * d / 2 - (s > 0 ? t : 0), e * w / 2 + (e < 0 ? f : 0), h, s * d / 2 + (s < 0 ? t : 0));
    }
    ctx.col(-w / 2, 0, -d / 2, w / 2, h, d / 2, 'wood', W.BLOCK, 'crate');
    ctx.end();
  }
  function pallet(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('wood', o.tint || [0.9, 0.82, 0.7]);
    for (let i = 0; i < 7; i++) { const zz = -0.5 + 0.08 + i * (0.84 / 6); b.box(-0.6, 0.1, zz - 0.045, 0.6, 0.13, zz + 0.045); }
    for (const zz of [-0.45, 0, 0.45]) b.box(-0.6, 0.0, zz - 0.05, 0.6, 0.1, zz + 0.05);
    ctx.end();
  }
  function palletStack(ctx, x, y, z, yaw, n) {
    for (let i = 0; i < n; i++) pallet(ctx, x + Math.sin(i * 7.3) * 0.04, y + i * 0.135, z + Math.cos(i * 5.1) * 0.04, yaw + Math.sin(i * 3.1) * 0.05);
    ctx.at(x, y, z, yaw); ctx.col(-0.6, 0, -0.5, 0.6, n * 0.135, 0.5, 'wood', W.BLOCK); ctx.end();
  }
  // bulk salt bag (soft box with lifting loops)
  function bigBag(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    const s = 0.47, h = o.h || 1.05;
    b.mat('bag', o.tint || [0.95, 0.95, 0.92]);
    // bulged sides as lathe-like quad strips: 4 sides x 3 rows
    const R = (u, v) => { const bul = Math.sin(v * PI) * 0.06 * (1 - Math.abs(u) * 0.6); return s + bul; };
    for (let side = 0; side < 4; side++) {
      const yawS = side * PI / 2;
      const rings = [];
      for (let r = 0; r <= 4; r++) {
        const v = r / 4, yy = v * h, ring = [];
        for (let c = 0; c <= 4; c++) {
          const u = c / 2 - 1, rr = R(u, v), lx = u * s, lz = rr;
          const cs = Math.cos(yawS), sn = Math.sin(yawS);
          const px = cs * lx + sn * lz, pz = -sn * lx + cs * lz;
          const nx = sn, nz = cs;
          ring.push({ p: [px, yy, pz], n: [nx * 0.9 + px * 0.2, Math.cos(v * PI) * 0.25, nz * 0.9 + pz * 0.2], t: [cs, 0, -sn], u: u * s + side, v: yy, s: 0, l: 0, ao: 0.75 + 0.25 * Math.min(1, v * 3) });
        }
        rings.push(ring);
      }
      b.grid(rings, false);
    }
    b.box(-s, h - 0.02, -s, s, h, s, 0b110111);
    b.mat('webbing', [0.85, 0.85, 0.8]);
    for (const [lx, lz] of [[-s * 0.8, -s * 0.8], [s * 0.8, -s * 0.8], [-s * 0.8, s * 0.8], [s * 0.8, s * 0.8]]) {
      const a = Math.atan2(lz, lx);
      b.tube([[lx, h, lz], [lx + Math.cos(a) * 0.04, h + 0.18, lz + Math.sin(a) * 0.04], [lx + Math.cos(a + 1.2) * 0.12, h + 0.2, lz + Math.sin(a + 1.2) * 0.12], [lx + Math.cos(a + 2) * 0.1, h, lz + Math.sin(a + 2) * 0.1]], 0.02, 4);
    }
    ctx.col(-s - 0.04, 0, -s - 0.04, s + 0.04, h, s + 0.04, 'salt', W.BLOCK, 'bag');
    ctx.end();
  }
  // the scanned barrel whose paint is nearest to a tint (all four are 0.88 m drums, like the procedural one)
  const DRUMS = [['barrelBlue', C.blue], ['barrelGreen', C.green], ['barrelYellow', C.yellow], ['barrelRed', C.oxide], ['barrelRed', C.red], ['barrelGreen', C.olive]];
  const drumFor = t => { let best = DRUMS[3][0], bd = 1e9; for (const [id, c] of DRUMS) { const d = (c[0] - t[0]) ** 2 + (c[1] - t[1]) ** 2 + (c[2] - t[2]) ** 2; if (d < bd) { bd = d; best = id; } } return best; };
  // turn of a scan placed at (x, z): fixed for a spot, different between spots
  const spin = (x, z, k = 0) => hash3(Math.round(x * 31), Math.round(z * 31), 77 + k) * TAU;
  // (map helpers pass a yaw before the options: barrel(ctx, x, y, z, yaw, o) works too)
  function barrel(ctx, x, y, z, o = {}, o2) {
    if (typeof o === 'number') o = Object.assign({ yaw: o }, o2 || {});
    const b = ctx.rep; ctx.at(x, y, z, o.yaw || 0);
    ctx.dress(drumFor(o.tint || C.blue), 0, 0, 0, spin(x, z));
    const r = 0.29, h = 0.88;
    b.mat('paint', o.tint || C.blue);
    const prof = [[r - 0.01, 0], [r, 0.03], [r, 0.28], [r + 0.012, 0.29], [r + 0.012, 0.31], [r, 0.32], [r, 0.56], [r + 0.012, 0.57], [r + 0.012, 0.59], [r, 0.6], [r, h - 0.03], [r - 0.012, h]];
    b.lathe(prof, 14);
    b.mat('rust', [0.8, 0.8, 0.8]);
    b.disc(h - 0.015, r - 0.012, 14, 1);
    b.mat('galv').pushT(0.12, h - 0.01, 0.08).can(0.03, 0, 0.012, 6).pop();
    ctx.col(-r, 0, -r, r, h, r, 'metal', W.BLOCK, 'barrel');
    ctx.end();
  }
  function jersey(ctx, x, y, z, yaw, len = 3, o = {}) {
    const b = ctx.rep; ctx.at(x, y, z, yaw);
    // scanned: precast road barriers end to end (1.55 m each, scaled to the run), every other one turned around
    { const n = Math.max(1, Math.round(len / 1.5)), seg = len / n;
      for (let i = 0; i < n; i++) ctx.dress('barrier', -len / 2 + seg * (i + 0.5), 0, 0, (i & 1 ? PI : 0) + (hash3(i, Math.round(x * 7 + z * 13), 5) - 0.5) * 0.04, { s: seg / 1.55 }); }
    b.mat('concrete', o.tint || [0.95, 0.93, 0.88]);
    const prof = [[-0.3, 0], [0.3, 0], [0.3, 0.08], [0.17, 0.33], [0.1, 0.85], [-0.1, 0.85], [-0.17, 0.33], [-0.3, 0.08]];
    // profile is in (z, y); extrude along x
    b.prism(prof, -len / 2, len / 2);
    ctx.col(-len / 2, 0, -0.26, len / 2, 0.85, 0.26, 'concrete', W.BLOCK, 'barrier');
    ctx.end();
  }
  // precast concrete T-wall (blast wall): a tall stem on a wide foot, extruded along local x
  function tWall(ctx, x, y, z, yaw, len = 2.3, h = 3.4, o = {}) {
    const b = ctx.lm; ctx.at(x, y, z, yaw);
    b.mat('concreteWall', o.tint || [0.86, 0.84, 0.8]);
    const prof = [[-0.62, 0], [0.62, 0], [0.62, 0.32], [0.2, 0.42], [0.15, h], [-0.15, h], [-0.2, 0.42], [-0.62, 0.32]];
    b.prism(prof, -len / 2, len / 2);
    // lifting loops on top
    b.mat('rust', [0.7, 0.55, 0.45]); for (const s of [-1, 1]) b.box(s * len * 0.3 - 0.06, h, -0.03, s * len * 0.3 + 0.06, h + 0.1, 0.03);
    ctx.col(-len / 2, 0, -0.62, len / 2, 0.32, 0.62, 'concrete', W.BLOCK, 'twall');
    ctx.col(-len / 2, 0.32, -0.2, len / 2, h, 0.2, 'concrete', W.BLOCK, 'twall');
    ctx.end();
  }
  function sandbags(ctx, x, y, z, yaw, len = 2.4, rows = 3) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('sandbag', [1, 1, 1]);
    const bw = 0.55, bh = 0.16, n = Math.max(1, Math.round(len / bw));
    for (let r = 0; r < rows; r++) for (let i = 0; i < n - (r & 1); i++) {
      const xx = -len / 2 + bw / 2 + i * (len - bw) / Math.max(1, n - 1) + (r & 1) * bw / 2;
      b.push(M4.trs(new Float32Array(16), xx, r * bh * 0.92, Math.sin(i * 3.7 + r) * 0.02, Math.sin(i * 1.3 + r * 2) * 0.08, 0, 0, 1, 1, 0.55));
      b.lathe([[0.001, 0], [0.24, 0.015], [0.27, 0.07], [0.24, bh - 0.02], [0.001, bh]], 8, { a0: 0 });
      b.pop();
    }
    ctx.col(-len / 2, 0, -0.3, len / 2, rows * bh * 0.92 + 0.04, 0.3, 'sand', W.BLOCK, 'sandbags');
    ctx.end();
  }
  function dumpster(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.lm; ctx.at(x, y, z, yaw);
    b.mat('paint', o.tint || C.green);
    b.prism([[-0.9, 0.15], [0.9, 0.15], [1.0, 1.25], [-1.0, 1.25]].map(([zz, yy]) => [zz, yy]), -0.9, 0.9);
    b.mat('rubber').box(-0.95, 1.2, -1.02, 0.95, 1.28, 1.02);
    const ob = ctx.obj; ob.mat('rubber');
    for (const [xx, zz] of [[-0.75, -0.7], [0.75, -0.7], [-0.75, 0.7], [0.75, 0.7]]) ob.pushT(xx, 0.08, zz, 0, 0, PI / 2).can(0.08, -0.04, 0.04, 8).pop();
    ctx.col(-0.92, 0, -1.0, 0.92, 1.28, 1.0, 'metal', W.BLOCK, 'dumpster');
    ctx.end();
  }
  function cabinet(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.lm; ctx.at(x, y, z, yaw);
    const w = o.w || 0.9, h = o.h || 1.9, d = o.d || 0.45;
    b.mat('paint', o.tint || [0.55, 0.6, 0.55]);
    b.box(-w / 2, 0, -d / 2, w / 2, h, d / 2);
    const ob = ctx.obj; ob.mat('galv');
    ob.box(-w / 2 + 0.04, 0.05, -d / 2 - 0.01, -0.01, h - 0.05, -d / 2);
    ob.box(0.01, 0.05, -d / 2 - 0.01, w / 2 - 0.04, h - 0.05, -d / 2);
    ob.mat('rubber').box(-0.06, h * 0.5, -d / 2 - 0.04, -0.03, h * 0.5 + 0.15, -d / 2);
    if (o.sign) { ctx.lm.mat('signHazard'); qd(ctx.lm, [[-0.2, h * 0.72, -d / 2 - 0.012], [0.2, h * 0.72, -d / 2 - 0.012], [0.2, h * 0.72 + 0.4, -d / 2 - 0.012], [-0.2, h * 0.72 + 0.4, -d / 2 - 0.012]], [0, 0, -1]); }
    ctx.col(-w / 2, 0, -d / 2, w / 2, h, d / 2, 'metal', W.BLOCK, 'cabinet');
    ctx.end();
  }
  function acUnit(ctx, x, y, z, yaw) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('paint', [0.8, 0.8, 0.76]).box(-0.5, 0, -0.35, 0.5, 0.75, 0.35);
    b.mat('grate', [0.4, 0.4, 0.4]).pushT(0.1, 0.38, -0.351).can(0.26, 0, 0.004, 14).pop();
    b.mat('rust', [0.7, 0.7, 0.7]).box(-0.52, 0, -0.37, 0.52, 0.05, 0.37);
    ctx.col(-0.5, 0, -0.35, 0.5, 0.75, 0.35, 'metal');
    ctx.end();
  }
  function tires(ctx, x, y, z, n = 4) {
    const b = ctx.rep; ctx.at(x, y, z, 0);
    b.mat('rubber');
    // scanned: worn car tyres scaled up to these truck tyres (0.6 m -> 0.84 m)
    for (let i = 0; i < n; i++) ctx.dress('tyre', Math.sin(i * 2.1) * 0.05, i * 0.226, Math.cos(i * 1.7) * 0.05, i * 0.7 + spin(x, z), { s: 1.4 });
    for (let i = 0; i < n; i++) {
      b.pushT(Math.sin(i * 2.1) * 0.05, i * 0.24, Math.cos(i * 1.7) * 0.05, i * 0.7);
      b.lathe([[0.25, 0], [0.38, 0.01], [0.42, 0.12], [0.38, 0.23], [0.25, 0.24], [0.24, 0.12], [0.25, 0]], 14);
      b.pop();
    }
    ctx.col(-0.42, 0, -0.42, 0.42, n * 0.24, 0.42, 'rubber');
    ctx.end();
  }
  function cableReel(ctx, x, y, z, yaw) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.pushT(0, 0.7, 0, 0, 0, PI / 2);
    b.mat('plywood', [0.85, 0.75, 0.6]);
    b.can(0.7, -0.5, -0.44, 16); b.can(0.7, 0.44, 0.5, 16);
    b.mat('rubber', [0.4, 0.4, 0.42]).cyl(0.5, -0.44, 0.44, 14);
    b.pop();
    ctx.col(-0.5, 0, -0.7, 0.5, 1.4, 0.7, 'wood');
    ctx.end();
  }
  function gasBottles(ctx, x, y, z, yaw) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('paint', C.dark).box(-0.6, 0, -0.25, 0.6, 0.05, 0.25);
    b.mat('galv').tube([[-0.6, 1.2, 0.25], [0.6, 1.2, 0.25]], 0.02, 5);
    const cols = [C.orange, C.dark, C.green, C.orange];
    for (let i = 0; i < 4; i++) {
      b.mat('paint', cols[i]).pushT(-0.45 + i * 0.3, 0.05, 0);
      b.lathe([[0.12, 0], [0.12, 1.15], [0.07, 1.3], [0.03, 1.34], [0.001, 1.35]], 10);
      b.pop();
    }
    ctx.col(-0.6, 0, -0.25, 0.6, 1.35, 0.25, 'metal');
    ctx.end();
  }
  function lockers(ctx, x, y, z, yaw, n = 4) {
    const b = ctx.lm; ctx.at(x, y, z, yaw);
    const w = 0.4 * n;
    b.mat('paint', [0.45, 0.5, 0.55]).box(-w / 2, 0, -0.25, w / 2, 1.85, 0.25);
    const ob = ctx.obj; ob.mat('paint', [0.38, 0.43, 0.48]);
    for (let i = 0; i < n; i++) {
      const xx = -w / 2 + 0.2 + i * 0.4;
      ob.box(xx - 0.18, 0.08, -0.262, xx + 0.18, 1.8, -0.25);
      ob.mat('rubber').box(xx + 0.1, 0.9, -0.28, xx + 0.13, 1.0, -0.262).mat('paint', [0.38, 0.43, 0.48]);
      ob.mat('grate', [0.3, 0.3, 0.3]).box(xx - 0.1, 1.55, -0.265, xx + 0.1, 1.7, -0.262).mat('paint', [0.38, 0.43, 0.48]);
    }
    ctx.col(-w / 2, 0, -0.25, w / 2, 1.85, 0.25, 'metal');
    ctx.end();
  }
  function bench(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    const w = o.w || 2.0;
    b.mat('wood', [0.8, 0.7, 0.6]).box(-w / 2, 0.86, -0.4, w / 2, 0.92, 0.4);
    b.mat('paint', C.dark);
    for (const [xx, zz] of [[-w / 2 + 0.06, -0.34], [w / 2 - 0.06, -0.34], [-w / 2 + 0.06, 0.34], [w / 2 - 0.06, 0.34]]) b.box(xx - 0.03, 0, zz - 0.03, xx + 0.03, 0.86, zz + 0.03);
    b.box(-w / 2, 0.25, -0.38, w / 2, 0.28, 0.38);
    if (o.vice) { b.mat('paint', C.blue).box(w / 2 - 0.35, 0.92, -0.3, w / 2 - 0.15, 1.05, -0.15); }
    if (o.tools) {
      b.mat('paint', C.red).box(-w / 2 + 0.2, 0.92, -0.2, -w / 2 + 0.75, 1.16, 0.1);
      b.mat('galv').box(-0.2, 0.92, 0.0, 0.25, 0.95, 0.3);
    }
    ctx.col(-w / 2, 0, -0.4, w / 2, 0.92, 0.4, 'wood', W.BLOCK, 'bench');
    ctx.end();
  }
  function desk(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('plywood', [0.75, 0.7, 0.65]).box(-0.8, 0.72, -0.4, 0.8, 0.76, 0.4);
    b.mat('paint', [0.4, 0.42, 0.45]);
    b.box(-0.78, 0, -0.38, -0.72, 0.72, 0.38); b.box(0.72, 0, -0.38, 0.78, 0.72, 0.38); b.box(-0.72, 0.4, 0.3, 0.72, 0.72, 0.34);
    if (o.monitor !== false) {
      b.mat('polymer').box(-0.25, 0.76, -0.05, 0.25, 1.1, 0.0);
      b.em = 60; b.mat('lamp', [0.35, 0.65, 0.55]).box(-0.22, 0.79, -0.06, 0.22, 1.07, -0.05); b.em = 0;
      b.mat('polymer').box(-0.04, 0.76, 0.0, 0.04, 0.85, 0.1);
      b.mat('polymer').box(-0.25, 0.76, -0.3, 0.2, 0.78, -0.15);
    }
    ctx.col(-0.8, 0, -0.4, 0.8, 0.76, 0.4, 'wood', W.BLOCK, 'desk');
    ctx.end();
  }
  function chair(ctx, x, y, z, yaw) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('fabric', [0.25, 0.25, 0.28]).box(-0.24, 0.45, -0.22, 0.24, 0.52, 0.22).box(-0.22, 0.52, 0.18, 0.22, 0.95, 0.24);
    b.mat('polymer').can(0.025, 0.08, 0.45, 6);
    for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; b.tube([[0, 0.08, 0], [Math.cos(a) * 0.28, 0.04, Math.sin(a) * 0.28]], 0.018, 4); }
    ctx.end();
  }
  // control console: slanted desk with lit buttons and screens
  function console_(ctx, x, y, z, yaw, w = 2.4) {
    const b = ctx.lm; ctx.at(x, y, z, yaw);
    b.mat('paint', [0.55, 0.57, 0.52]);
    b.prism([[-0.4, 0], [0.4, 0], [0.4, 0.8], [0.05, 1.05], [-0.4, 0.95]], -w / 2, w / 2);
    const ob = ctx.obj;
    for (let i = 0; i < 10; i++) {
      const xx = -w / 2 + 0.2 + i * (w - 0.4) / 9;
      ob.em = 90 + (i * 37 % 60); ob.mat('lamp', [[0.9, 0.2, 0.1], [0.2, 0.9, 0.3], [0.95, 0.7, 0.1]][i % 3]);
      ob.pushT(xx, 0.93, -0.05, 0, -0.62, 0).can(0.025, 0, 0.015, 6).pop();
    }
    ob.em = 45; ob.mat('lamp', [0.3, 0.55, 0.6]);
    for (const xx of [-w / 4, w / 4]) ob.pushT(xx, 1.0, 0.15, 0, -0.35).box(-0.3, 0.0, -0.01, 0.3, 0.32, 0.0).pop();
    ob.em = 0;
    ctx.col(-w / 2, 0, -0.4, w / 2, 1.0, 0.4, 'metal', W.BLOCK, 'console');
    ctx.end();
  }
  // ceiling fluorescent fixture; registers a baked lamp in the room
  function fluoro(ctx, x, y, z, yaw, room, o = {}) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('paint', [0.75, 0.75, 0.72]).box(-0.65, -0.08, -0.12, 0.65, 0, 0.12);
    b.em = o.off ? 0 : 160; b.mat('lamp', [1, 0.97, 0.9]);
    for (const zz of [-0.05, 0.05]) b.pushT(0, -0.1, zz, 0, 0, PI / 2).cyl(0.018, -0.6, 0.6, 6).pop();
    b.em = 0;
    if (o.hang) { b.mat('galv'); b.tube([[-0.5, 0, 0], [-0.5, o.hang, 0]], 0.006, 3); b.tube([[0.5, 0, 0], [0.5, o.hang, 0]], 0.006, 3); }
    ctx.end();
    if (!o.off) ctx.lamp(x, y - 0.15, z, o.c || [3.2, 3.05, 2.8], o.r || 9, room);
  }
  function bulkhead(ctx, x, y, z, yaw, room, o = {}) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('paint', [0.3, 0.3, 0.3]).box(-0.14, -0.1, -0.1, 0.14, 0.1, 0);
    b.em = 140; b.mat('lamp', o.tint || [1, 0.85, 0.6]).pushT(0, 0, -0.1, 0, PI / 2).lathe([[0.1, 0], [0.11, 0.03], [0.06, 0.07], [0.001, 0.075]], 10).pop(); b.em = 0;
    ctx.end();
    ctx.lamp(x - Math.sin(yaw) * 0.3, y - 0.1, z - Math.cos(yaw) * 0.3, o.c || [2.2, 1.7, 1.1], o.r || 6, room);
  }
  function lampPost(ctx, x, z, h = 7, yaw = 0) {
    const b = ctx.obj; ctx.at(x, 0, z, yaw);
    b.mat('galv', [0.75, 0.75, 0.72]);
    b.lathe([[0.11, 0], [0.09, h * 0.5], [0.06, h]], 8);
    b.tube([[0, h - 0.1, 0], [0, h + 0.15, -0.5], [0, h + 0.1, -1.2]], 0.05, 6);
    b.mat('paint', [0.3, 0.3, 0.3]).pushT(0, h + 0.05, -1.35).box(-0.18, -0.06, -0.3, 0.18, 0.08, 0.15).pop();
    b.em = 20; b.mat('lamp', [1, 0.8, 0.5]).pushT(0, h - 0.015, -1.35).box(-0.15, -0.012, -0.25, 0.15, 0.0, 0.12).pop(); b.em = 0;
    b.mat('concrete').box(-0.3, 0, -0.3, 0.3, 0.35, 0.3);
    ctx.col(-0.3, 0, -0.3, 0.3, 0.35, 0.3, 'concrete');
    ctx.col(-0.1, 0, -0.1, 0.1, h, 0.1, 'metal');
    ctx.end();
  }
  function bollard(ctx, x, z, o = {}) {
    const b = ctx.obj; ctx.at(x, o.y || 0, z, 0);
    b.mat('paint', o.tint || C.yellow).lathe([[0.1, 0], [0.1, 0.9], [0.08, 1.0], [0.001, 1.02]], 10);
    b.mat('paint', C.black).pushT(0, 0.7, 0).cyl(0.102, 0, 0.08, 10).pop();
    ctx.col(-0.1, 0, -0.1, 0.1, 1.0, 0.1, 'metal');
    ctx.end();
  }
  // chain-link fence between two points with posts and barbed wire on top
  function fence(ctx, a, c, h = 2.6, o = {}) {
    const cb = ctx.cut; cb.mat('chain', [0.85, 0.85, 0.85]);
    const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
    const n = [dz / len, 0, -dx / len];
    qd(cb, [[a[0], 0.05, a[1]], [c[0], 0.05, c[1]], [c[0], h, c[1]], [a[0], h, a[1]]], n);
    const ob = ctx.obj; ob.mat('galv', [0.7, 0.7, 0.7]);
    const np = Math.max(1, Math.round(len / 3));
    for (let k = 0; k <= np; k++) { const x = lerp(a[0], c[0], k / np), z = lerp(a[1], c[1], k / np); ob.tube([[x, 0, z], [x, h + 0.35, z]], 0.035, 6); }
    ob.tube([[a[0], h, a[1]], [c[0], h, c[1]]], 0.025, 5);
    if (o.wire !== false) {
      ob.mat('galv', [0.55, 0.55, 0.55]);
      for (const yy of [h + 0.12, h + 0.24, h + 0.34]) ob.tube([[a[0], yy, a[1]], [c[0], yy, c[1]]], 0.006, 3);
      // coil
      const coil = [];
      const steps = Math.round(len * 8);
      for (let k = 0; k <= steps; k++) { const t = k / steps, ang = t * len * 9; coil.push([lerp(a[0], c[0], t) + n[0] * Math.cos(ang) * 0.18, h + 0.25 + Math.sin(ang) * 0.18, lerp(a[1], c[1], t) + n[2] * Math.cos(ang) * 0.18]); }
      ob.tube(coil, 0.005, 3);
    }
    ctx.W.add(Math.min(a[0], c[0]) - 0.05, 0, Math.min(a[1], c[1]) - 0.05, Math.max(a[0], c[0]) + 0.05, h + 0.4, Math.max(a[1], c[1]) + 0.05, 'grate', W.SOLID | W.SHOT | W.THIN, 'fence');
  }
  function sign(ctx, x, y, z, yaw, name, w, h, o = {}) {
    const b = o.b || ctx.lm; ctx.at(x, y, z, yaw);
    b.mat(name);
    qd(b, [[-w / 2, 0, -0.012], [w / 2, 0, -0.012], [w / 2, h, -0.012], [-w / 2, h, -0.012]], [0, 0, -1]);
    b.mat('paint', [0.4, 0.4, 0.4]); b.box(-w / 2, 0, -0.01, w / 2, h, 0, 0b010000 /* front face skipped */);
    ctx.end();
  }
  // pipe run (visual) with clamps; collision optional
  function pipe(ctx, pts, r, o = {}) {
    const b = ctx.obj; b.mat(o.mat || 'paint', o.tint || C.grey);
    b.tube(pts, r, o.seg || 10);
    b.mat('galv', [0.6, 0.6, 0.6]);
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], c = pts[i + 1], len = V3.dist(a, c);
      const nf = Math.floor(len / 3);
      for (let k = 1; k <= nf; k++) {
        const t = k / (nf + 1), p = [lerp(a[0], c[0], t), lerp(a[1], c[1], t), lerp(a[2], c[2], t)];
        const d = V3.norm([0, 0, 0], sub(c, a));
        b.tube([[p[0] - d[0] * 0.04, p[1] - d[1] * 0.04, p[2] - d[2] * 0.04], [p[0] + d[0] * 0.04, p[1] + d[1] * 0.04, p[2] + d[2] * 0.04]], r * 1.15, o.seg || 10);
      }
      if (o.col) {
        const lo = [Math.min(a[0], c[0]) - r, Math.min(a[1], c[1]) - r, Math.min(a[2], c[2]) - r], hi = [Math.max(a[0], c[0]) + r, Math.max(a[1], c[1]) + r, Math.max(a[2], c[2]) + r];
        ctx.W.add(lo[0], lo[1], lo[2], hi[0], hi[1], hi[2], 'metal', W.BLOCK, 'pipe');
      }
    }
  }
  // pipe rack along x with T stands
  function pipeRack(ctx, x0, x1, z, h = 1.1) {
    const n = Math.max(1, Math.round((x1 - x0) / 3.5));
    const b = ctx.obj;
    for (let k = 0; k <= n; k++) {
      const x = lerp(x0, x1, k / n);
      b.mat('paint', C.dark);
      b.box(x - 0.06, 0, z - 0.06, x + 0.06, h, z + 0.06);
      b.box(x - 0.08, h - 0.08, z - 0.7, x + 0.08, h, z + 0.7);
      b.mat('concrete').box(x - 0.25, 0, z - 0.25, x + 0.25, 0.12, z + 0.25);
      ctx.W.add(x - 0.08, 0, z - 0.06, x + 0.08, h, z + 0.06, 'metal');
    }
    pipe(ctx, [[x0, h + 0.18, z - 0.4], [x1, h + 0.18, z - 0.4]], 0.18, { tint: [0.55, 0.62, 0.66] });
    pipe(ctx, [[x0, h + 0.13, z + 0.05], [x1, h + 0.13, z + 0.05]], 0.13, { tint: C.oxide });
    pipe(ctx, [[x0, h + 0.09, z + 0.45], [x1, h + 0.09, z + 0.45]], 0.09, { tint: [0.75, 0.75, 0.7] });
    ctx.W.add(x0, h - 0.08, z - 0.6, x1, h + 0.36, z + 0.6, 'metal', W.BLOCK, 'pipes');
  }
  function conveyor(ctx, x0, x1, z, h = 1.0, o = {}) {
    const b = ctx.lm, ob = ctx.obj;
    const hw = 0.5;
    b.mat('paint', o.tint || C.yellow);
    b.box(x0, h - 0.25, z - hw - 0.08, x1, h + 0.05, z - hw);
    b.box(x0, h - 0.25, z + hw, x1, h + 0.05, z + hw + 0.08);
    b.mat('rubber', [0.5, 0.5, 0.5]); qd(b, [[x0, h - 0.02, z - hw], [x1, h - 0.02, z - hw], [x1, h - 0.02, z + hw], [x0, h - 0.02, z + hw]], [0, 1, 0]);
    b.mat('rubber', [0.4, 0.4, 0.4]); qd(b, [[x0, h - 0.2, z - hw], [x1, h - 0.2, z - hw], [x1, h - 0.2, z + hw], [x0, h - 0.2, z + hw]], [0, -1, 0]);
    // spilled salt on the belt
    b.mat('salt', [1, 1, 1]);
    const r = RNG(Math.round(x0 * 31 + z * 7));
    for (let x = x0 + 0.4; x < x1 - 0.4; x += r.r(0.5, 1.4)) b.box(x - 0.15, h - 0.02, z - 0.3 + r.r(0, 0.2), x + r.r(0.1, 0.3), h + r.r(0.03, 0.08), z + 0.3 - r.r(0, 0.2));
    ob.mat('paint', o.tint || C.yellow);
    const n = Math.max(1, Math.round((x1 - x0) / 2.2));
    for (let k = 0; k <= n; k++) {
      const x = lerp(x0 + 0.1, x1 - 0.1, k / n);
      for (const s of [-1, 1]) ob.box(x - 0.05, 0, z + s * (hw + 0.04) - 0.04, x + 0.05, h - 0.25, z + s * (hw + 0.04) + 0.04);
      ob.box(x - 0.04, 0.35, z - hw, x + 0.04, 0.42, z + hw);
    }
    ob.mat('galv');
    for (let x = x0 + 0.3; x < x1; x += 1.2) ob.pushT(x, h - 0.12, z, 0, 0, 0).pushT(0, 0, 0, 0, PI / 2, 0).cyl(0.05, -hw, hw, 8).pop().pop();
    // motor box
    ob.mat('paint', C.blue).box(x1 - 0.6, 0.2, z + hw + 0.08, x1 - 0.1, 0.65, z + hw + 0.5);
    // the belt and its side rails stop bullets; the open frame below only stops you walking through (bullets and sight pass
    // between the legs, which used to be one solid box: shots stopped on nothing)
    ctx.W.add(x0, h - 0.25, z - hw - 0.08, x1, h + 0.05, z + hw + 0.08, 'metal', W.BLOCK, 'conveyor');
    ctx.W.add(x0, 0, z - hw - 0.08, x1, h - 0.25, z + hw + 0.08, 'metal', W.SOLID, 'conveyor');
    ctx.W.add(x1 - 0.6, 0.2, z + hw + 0.08, x1 - 0.1, 0.65, z + hw + 0.5, 'metal', W.BLOCK, 'conveyor');
  }
  function hopper(ctx, x, z, o = {}) {
    const b = ctx.lm, ob = ctx.obj, s = 1.5, y0 = 2.3, y1 = 3.7, y2 = 5.0;
    b.mat('plate', o.tint || [0.55, 0.6, 0.62]);
    // funnel: four trapezoids from the outlet to the top
    const o_ = 0.35;
    const quads = [
      [[x - o_, y0, z + o_], [x + o_, y0, z + o_], [x + s, y1, z + s], [x - s, y1, z + s]],
      [[x + o_, y0, z - o_], [x - o_, y0, z - o_], [x - s, y1, z - s], [x + s, y1, z - s]],
      [[x + o_, y0, z + o_], [x + o_, y0, z - o_], [x + s, y1, z - s], [x + s, y1, z + s]],
      [[x - o_, y0, z - o_], [x - o_, y0, z + o_], [x - s, y1, z + s], [x - s, y1, z - s]],
    ];
    const nrms = [[0, -0.7, 0.7], [0, -0.7, -0.7], [0.7, -0.7, 0], [-0.7, -0.7, 0]];
    quads.forEach((q, i) => qd(b, q, V3.norm([0, 0, 0], nrms[i])));
    b.box(x - s, y1, z - s, x + s, y2, z + s, 0b000100);
    b.mat('paint', C.dark).box(x - o_ - 0.05, y0 - 0.5, z - o_ - 0.05, x + o_ + 0.05, y0, z + o_ + 0.05);
    ob.mat('paint', o.leg || C.blue);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const lx = x + sx * (s - 0.1), lz = z + sz * (s - 0.1);
      ob.box(lx - 0.1, 0, lz - 0.1, lx + 0.1, y1 + 0.2, lz + 0.1);
      ctx.W.add(lx - 0.1, 0, lz - 0.1, lx + 0.1, y1, lz + 0.1, 'metal');
    }
    ob.box(x - s, 1.4, z - s - 0.06, x + s, 1.5, z - s + 0.06); ob.box(x - s, 1.4, z + s - 0.06, x + s, 1.5, z + s + 0.06);
    ctx.W.add(x - s, y1, z - s, x + s, y2, z + s, 'metal', W.BLOCK, 'hopper');
    // the funnel narrows to the outlet: a stack of boxes that follows it (one box used to fill the air beside the funnel)
    ctx.W.add(x - o_ - 0.05, y0 - 0.5, z - o_ - 0.05, x + o_ + 0.05, y0, z + o_ + 0.05, 'metal', W.BLOCK, 'hopper');
    for (let k = 0; k < 4; k++) { const ya = lerp(y0, y1, k / 4), yb = lerp(y0, y1, (k + 1) / 4), w = lerp(o_, s, (k + 0.5) / 4); ctx.W.add(x - w, ya, z - w, x + w, yb, z + w, 'metal', W.BLOCK, 'hopper'); }
  }
  // noisy salt or gravel heap; collision is a short stack of boxes
  function heap(ctx, x, z, r, h, seed = 1, o = {}) {
    const b = ctx.obj; b.mat(o.mat || 'salt', o.tint || [1, 1, 1]);
    const R = 14, S = 28, rng = RNG(seed);
    const off = []; for (let i = 0; i < 6; i++) off.push([rng.r(0, TAU), rng.r(0.04, 0.12), rng.i(3) + 2]);
    const H = (rr, a) => {
      const t = rr / r;
      let w = 1; for (const [ph, amp, f] of off) w += Math.sin(a * f + ph) * amp;
      const base = h * Math.pow(Math.max(0, 1 - Math.pow(t * w * 0.98, 1.6)), 0.9);
      return Math.max(0, base + (vnoise(x + Math.cos(a) * rr * 1.7, z + Math.sin(a) * rr * 1.7, seed) - 0.5) * 0.18 * Math.min(1, t * 3));
    };
    const rings = [];
    for (let i = 0; i <= R; i++) {
      const rr = r * 1.08 * i / R, ring = [];
      for (let j = 0; j <= S; j++) {
        const a = j / S * TAU, ca = Math.cos(a), sa = Math.sin(a);
        const y = H(rr, a);
        const e = 0.05, dr = (H(rr + e, a) - H(Math.max(0, rr - e), a)) / (2 * e), da = (H(rr, a + 0.02) - H(rr, a - 0.02)) / (0.04 * Math.max(rr, 0.05));
        const n = V3.norm([0, 0, 0], [-dr * ca + da * sa, 1, -dr * sa - da * ca]);
        ring.push({ p: [x + ca * rr, y, z + sa * rr], n, t: [1, 0, 0], h: -1, u: x + ca * rr, v: z + sa * rr, s: 0, l: 0, ao: 0.55 + 0.45 * clamp(y / (h * 0.5) + 0.2, 0, 1) });
      }
      rings.push(ring);
    }
    b.grid(rings, false);
    for (let k = 0; k < 3; k++) {
      const yy = h * (k + 1) / 3.6, rr = r * Math.pow(1 - (yy / h), 1 / 1.6) * 0.85;
      // the heap is round: a cross of two boxes and a square between them follow the circle (one square left its corners
      // standing in the air beside the heap)
      const yb = h * k / 3.6, m = o.cmat || 'salt';
      ctx.W.add(x - rr, yb, z - rr * 0.5, x + rr, yy, z + rr * 0.5, m, W.BLOCK, 'heap');
      ctx.W.add(x - rr * 0.5, yb, z - rr, x + rr * 0.5, yy, z + rr, m, W.BLOCK, 'heap');
      ctx.W.add(x - rr * 0.78, yb, z - rr * 0.78, x + rr * 0.78, yy, z + rr * 0.78, m, W.BLOCK, 'heap');
    }
  }

  // ------------------------------------------------ vehicles (probe lit)
  function wheel(b, x, y, z, r, w) {
    b.pushT(x, y, z, 0, 0, PI / 2);
    b.mat('rubber'); b.lathe([[r * 0.62, -w / 2], [r * 0.95, -w / 2], [r, -w * 0.3], [r, w * 0.3], [r * 0.95, w / 2], [r * 0.62, w / 2]], 16);
    b.mat('paint', [0.55, 0.55, 0.52]); b.disc(w / 2 - 0.02, r * 0.62, 12, 1); b.disc(-w / 2 + 0.02, r * 0.62, 12, -1);
    b.pop();
  }
  function boxTruck(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    const cab = o.tint || C.white, body = o.body || [0.85, 0.85, 0.82];
    // chassis
    b.mat('paint', C.dark).box(-0.5, 0.45, -3.4, 0.5, 0.75, 4.2);
    // cab (front at -z): side profile in (z, y)
    b.mat('paint', cab);
    b.prism([[-4.3, 0.75], [-1.95, 0.75], [-1.95, 2.95], [-3.5, 2.95], [-4.15, 2.0], [-4.35, 1.85]], -1.2, 1.2);
    b.mat('glass'); qd(b, [[-1.05, 2.1, -4.15], [1.05, 2.1, -4.15], [1.05, 2.85, -3.53], [-1.05, 2.85, -3.53]], V3.norm([0, 0, 0], [0, 0.64, -0.77]));
    for (const s of [-1, 1]) qd(b, [[s * 1.205, 1.9, -3.4], [s * 1.205, 1.9, -2.3], [s * 1.205, 2.75, -2.3], [s * 1.205, 2.75, -3.35]], [s, 0, 0]);
    b.mat('rubber').box(-1.2, 0.7, -4.45, 1.2, 1.05, -4.25);
    b.mat('galv', [0.8, 0.8, 0.8]).box(-0.9, 1.15, -4.37, 0.9, 1.6, -4.3);
    b.em = 0; b.mat('lamp', [0.9, 0.9, 0.85]); for (const s of [-1, 1]) b.box(s * 0.95 - 0.15, 1.2, -4.38, s * 0.95 + 0.15, 1.35, -4.33);
    b.mat('paint', C.dark); for (const s of [-1, 1]) b.box(s * 1.3 - 0.03, 2.2, -3.5, s * 1.3 + 0.03, 2.55, -3.3);
    // box body
    ctx.lm.mat('container', body);
    ctx.lm.box(-1.25, 1.0, -1.85, 1.25, 3.65, 4.4);
    if (o.sign) { ctx.lm.mat(o.sign); for (const s of [-1, 1]) qd(ctx.lm, [[s * 1.256, 2.0, -0.2], [s * 1.256, 2.0, 2.6], [s * 1.256, 3.3, 2.6], [s * 1.256, 3.3, -0.2]], [s, 0, 0]); }
    b.mat('paint', C.dark).box(-1.25, 0.85, 4.3, 1.25, 1.0, 4.45);
    for (const [zz, r] of [[-3.3, 0.5], [2.4, 0.5], [3.4, 0.5]]) for (const s of [-1, 1]) wheel(b, s * 1.0, r, zz, r, 0.32);
    ctx.col(-1.25, 0, -4.4, 1.25, 3.0, -1.9, 'metal', W.BLOCK, 'truck');
    ctx.col(-1.25, 0.3, -1.9, 1.25, 3.65, 4.45, 'metal', W.BLOCK, 'truck');
    ctx.end();
  }
  function pickup(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('paint', o.tint || C.cream);
    b.prism([[-2.6, 0.5], [2.5, 0.5], [2.55, 1.1], [0.4, 1.1], [0.35, 1.75], [-0.9, 1.8], [-1.55, 1.15], [-2.55, 1.05], [-2.65, 0.75]], -0.92, 0.92);
    b.mat('glass'); qd(b, [[-0.85, 1.18, -1.5], [0.85, 1.18, -1.5], [0.85, 1.76, -0.92], [-0.85, 1.76, -0.92]], V3.norm([0, 0, 0], [0, 0.7, -0.7]));
    for (const s of [-1, 1]) qd(b, [[s * 0.925, 1.17, -1.3], [s * 0.925, 1.17, 0.25], [s * 0.925, 1.68, 0.25], [s * 0.925, 1.72, -0.85]], [s, 0, 0]);
    b.mat('rust', [0.7, 0.7, 0.7]).box(-0.85, 1.1, 0.42, 0.85, 1.12, 2.45);
    b.mat('rubber').box(-0.95, 0.45, -2.75, 0.95, 0.7, -2.6).box(-0.95, 0.45, 2.5, 0.95, 0.65, 2.62);
    for (const zz of [-1.65, 1.6]) for (const s of [-1, 1]) wheel(b, s * 0.82, 0.38, zz, 0.38, 0.26);
    // body to the bed's height, then the cab alone (one box to the roof height stopped shots over the bed and bonnet)
    ctx.col(-0.95, 0, -2.7, 0.95, 1.12, 2.6, 'metal', W.BLOCK, 'pickup');
    ctx.col(-0.95, 1.12, -1.55, 0.95, 1.8, 0.4, 'metal', W.BLOCK, 'pickup');
    ctx.end();
  }
  function forklift(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('paint', o.tint || C.orange);
    b.prism([[-0.9, 0.25], [1.35, 0.25], [1.4, 1.15], [0.9, 1.2], [0.1, 0.95], [-0.95, 0.95]], -0.55, 0.55);
    b.mat('paint', C.dark).box(-0.5, 0.95, 0.6, 0.5, 1.25, 1.35);
    b.mat('fabric', [0.2, 0.2, 0.2]).box(-0.25, 0.95, 0.2, 0.25, 1.05, 0.6).box(-0.25, 1.05, 0.55, 0.25, 1.5, 0.65);
    b.mat('paint', C.dark);
    for (const [xx, zz] of [[-0.5, -0.65], [0.5, -0.65], [-0.5, 0.95], [0.5, 0.95]]) b.tube([[xx, 0.95, zz], [xx, 2.15, zz * 0.95]], 0.035, 5);
    b.box(-0.55, 2.12, -0.7, 0.55, 2.18, 1.0);
    // mast and forks at -z
    b.mat('paint', [0.25, 0.25, 0.25]).box(-0.4, 0.15, -1.05, -0.32, 2.3, -0.95).box(0.32, 0.15, -1.05, 0.4, 2.3, -0.95);
    b.box(-0.4, 0.3, -1.12, 0.4, 0.75, -1.05);
    b.mat('galv', [0.5, 0.5, 0.5]).box(-0.32, 0.08, -2.25, -0.2, 0.13, -1.1).box(0.2, 0.08, -2.25, 0.32, 0.13, -1.1);
    for (const [zz, r] of [[-0.6, 0.32], [0.95, 0.27]]) for (const s of [-1, 1]) wheel(b, s * 0.5, r, zz, r, 0.22);
    ctx.col(-0.6, 0, -1.1, 0.6, 2.2, 1.4, 'metal', W.BLOCK, 'forklift');
    ctx.end();
  }
  function loader(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('paint', o.tint || C.yellow);
    b.box(-1.1, 0.8, -1.2, 1.1, 1.8, 2.6);
    b.box(-0.9, 1.8, 1.4, 0.9, 2.4, 2.8);
    b.mat('paint', C.dark).box(-1.0, 1.8, -0.4, 1.0, 1.9, 1.2);
    b.mat('paint', o.tint || C.yellow);
    for (const [xx, zz] of [[-0.95, -0.3], [0.95, -0.3], [-0.95, 1.1], [0.95, 1.1]]) b.box(xx - 0.05, 1.9, zz - 0.05, xx + 0.05, 3.4, zz + 0.05);
    b.box(-1.0, 3.35, -0.35, 1.0, 3.5, 1.15);
    b.mat('glass'); b.box(-0.9, 2.0, -0.32, 0.9, 3.3, 1.1, 0b001100);
    b.mat('paint', o.tint || C.yellow);
    for (const s of [-1, 1]) b.tube([[s * 0.8, 1.3, -1.0], [s * 0.8, 1.7, -2.4], [s * 0.8, 1.2, -3.1]], 0.12, 6);
    b.mat('rust', [0.85, 0.8, 0.7]);
    b.prism([[-3.6, 0.15], [-2.6, 0.15], [-2.4, 0.5], [-2.65, 1.4], [-3.1, 1.25], [-3.65, 0.35]], -1.35, 1.35);
    for (const zz of [-0.9, 2.1]) for (const s of [-1, 1]) wheel(b, s * 1.12, 0.8, zz, 0.8, 0.55);
    // wheels and body; engine hood; the cab: open-sided glass between four posts under a roof (one box to the roof height
    // stood in the air around the cab and the hood)
    ctx.col(-1.4, 0, -1.8, 1.4, 1.8, 2.9, 'metal', W.BLOCK, 'loader');
    ctx.col(-0.9, 1.8, 1.4, 0.9, 2.4, 2.8, 'metal', W.BLOCK, 'loader');
    ctx.col(-1.0, 1.8, -0.4, 1.0, 3.3, 1.2, 'metal', W.SOLID, 'loader');
    for (const [xx, zz] of [[-0.95, -0.3], [0.95, -0.3], [-0.95, 1.1], [0.95, 1.1]]) ctx.col(xx - 0.06, 1.8, zz - 0.06, xx + 0.06, 3.4, zz + 0.06, 'metal', W.BLOCK, 'loader');
    ctx.col(-1.0, 3.3, -0.35, 1.0, 3.5, 1.15, 'metal', W.BLOCK, 'loader');
    ctx.col(-1.35, 0, -3.65, 1.35, 1.4, -1.8, 'metal', W.BLOCK, 'bucket');
    ctx.end();
  }
  // simple tree-less shrubs and weeds patch (cut geometry)
  function weeds(ctx, x, z, r, n, seed) {
    const cb = ctx.cut, rng = RNG(seed);
    cb.mat('weeds', [rng.r(0.8, 1), rng.r(0.85, 1), rng.r(0.7, 0.9)]);
    for (let i = 0; i < n; i++) {
      const a = rng.r(0, TAU), d = Math.sqrt(rng.f()) * r, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      const yaw = rng.r(0, PI), s = rng.r(0.35, 0.7), h = s * rng.r(0.6, 1.1);
      const cx = Math.cos(yaw) * s / 2, cz = Math.sin(yaw) * s / 2;
      cb.uv(rng.r(0, 1), 0, 1);
      cb.face([[px - cx, 0, pz - cz], [px + cx, 0, pz + cz], [px + cx, h, pz + cz], [px - cx, h, pz - cz]], [0, 1, 0], [Math.cos(yaw), 0, Math.sin(yaw)], [0, 1, 0], { tile: s });
    }
    cb.uv();
  }


  // ------------------------------------------------ scanned dressing (HD pack, see scan.js) and the clutter of a worn site
  // Props with bulk get a procedural stand-in (ctx.rep) and collision, so the game is the same with or without the pack;
  // small dressing that you walk over (stones, rocks, twigs, manhole covers) has neither and only shows with the pack.
  // A wall-mounted electrical cabinet; its back is on local -z (put it with that side to the wall)
  function utilityBox(ctx, x, y, z, yaw, o = {}) {
    const b = ctx.rep; ctx.at(x, y, z, yaw);
    b.mat('paint', o.tint || [0.42, 0.48, 0.4]).box(-0.46, 0, -0.21, 0.46, 1.12, 0.21);
    b.mat('galv').box(-0.44, 0.08, 0.21, -0.01, 1.04, 0.225).box(0.01, 0.08, 0.21, 0.44, 1.04, 0.225);
    ctx.col(-0.46, 0, -0.21, 0.46, 1.12, 0.21, 'metal', W.BLOCK, 'ubox');
    ctx.dress('ubox', 0, 0, 0, o.face || 0);
    ctx.end();
  }
  // black rubbish bags heaped against something
  function trashBags(ctx, x, y, z, yaw, n = 3) {
    const b = ctx.rep; ctx.at(x, y, z, yaw);
    b.mat('tarp', [0.09, 0.09, 0.1]);
    for (let i = 0; i < n; i++) {
      const lx = (i - (n - 1) / 2) * 0.46 + Math.sin(i * 2.3) * 0.06, lz = Math.cos(i * 1.9) * 0.1;
      b.pushT(lx, 0, lz, i * 1.3, 0, 0, 1).lathe([[0.001, 0], [0.2, 0.03], [0.26, 0.2], [0.22, 0.42], [0.1, 0.52], [0.04, 0.56], [0.001, 0.57]], 9).pop();
      ctx.dress('trash', lx, 0, lz, i * 1.3 + spin(x, z, i), { s: 0.95 + (i % 2) * 0.1 });
    }
    ctx.col(-n * 0.23 - 0.05, 0, -0.27, n * 0.23 + 0.05, 0.55, 0.27, 'cloth', W.BLOCK, 'bags');
    ctx.end();
  }
  // wooden crate with a lid (1.17 x 0.47 x 0.53 m), long along local z
  function woodCrate(ctx, x, y, z, yaw) {
    const b = ctx.rep; ctx.at(x, y, z, yaw);
    b.mat('wood', [0.8, 0.7, 0.6]).box(-0.26, 0, -0.58, 0.26, 0.44, 0.58);
    ctx.col(-0.27, 0, -0.59, 0.27, 0.46, 0.59, 'wood', W.BLOCK, 'crate');
    ctx.dress('crate', 0, 0.03, 0, 0);
    ctx.end();
  }
  // cardboard boxes, stacked and knocked about
  function cartons(ctx, x, y, z, yaw, n = 3) {
    const b = ctx.rep; ctx.at(x, y, z, yaw);
    b.mat('cardboard');
    const at = [[-0.2, 0, 0, 0], [0.22, 0, 0.05, 0.2], [-0.02, 0.34, 0.02, -0.25], [-0.25, 0.34, -0.06, 0.6]].slice(0, n);
    for (const [lx, ly, lz, r] of at) { b.pushT(lx, ly, lz, r).box(-0.19, 0, -0.26, 0.19, 0.34, 0.26).pop(); ctx.dress('carton', lx, ly, lz, r); }
    ctx.col(-0.5, 0, -0.35, 0.5, n > 2 ? 0.68 : 0.34, 0.35, 'cloth', W.BLOCK, 'cartons');
    ctx.end();
  }
  // tall precast barrier blocks (1.57 x 1.11 x 0.44 m) end to end along local x
  function blockRow(ctx, x, y, z, yaw, n = 2) {
    const b = ctx.rep; ctx.at(x, y, z, yaw);
    b.mat('concrete', [0.85, 0.83, 0.78]);
    const prof = [[-0.22, 0], [0.22, 0], [0.22, 0.12], [0.1, 0.45], [0.08, 1.11], [-0.08, 1.11], [-0.1, 0.45], [-0.22, 0.12]];
    for (let i = 0; i < n; i++) {
      const cx = (i - (n - 1) / 2) * 1.6;
      b.pushT(cx, 0, 0).prism(prof, -0.78, 0.78).pop();
      ctx.dress('barrier2', cx, 0, 0, (i & 1 ? PI : 0) + (hash3(i, Math.round(x * 5 + z * 3), 9) - 0.5) * 0.05);
    }
    ctx.col(-n * 0.8, 0, -0.22, n * 0.8, 1.11, 0.22, 'concrete', W.BLOCK, 'blocks');
    ctx.end();
  }
  // a dead tree grown up in a neglected corner: bare trunk, h metres tall
  function deadTree(ctx, x, z, h = 5, yaw = 0) {
    const b = ctx.rep; ctx.at(x, 0, z, yaw);
    const k = h / 2;
    b.mat('wood', [0.55, 0.52, 0.48]).tube([[0, -0.1, 0], [0.03 * k, h * 0.5, 0.02 * k], [-0.02 * k, h * 0.95, 0.04 * k]], [0.15 * k, 0.1 * k, 0.04 * k], 7);
    b.tube([[0.02 * k, h * 0.55, 0], [0.25 * k, h * 0.75, 0.1 * k]], [0.05 * k, 0.015 * k], 5);
    b.tube([[0, h * 0.7, 0.02 * k], [-0.2 * k, h * 0.85, -0.12 * k]], [0.04 * k, 0.012 * k], 5);
    ctx.col(-0.11 * k, 0, -0.11 * k, 0.11 * k, h * 0.9, 0.11 * k, 'wood', W.BLOCK, 'tree');
    // scanned: a broken dead trunk stood upright (3 m, scaled), with bundles of dry branches near its top
    ctx.dress('snag', 0, 0, 0, 0, { s: h / 3.0 });
    ctx.dress('branches', 0.05 * k, h * 0.6, 0, 0.3, { pitch: -0.95, s: 0.85 * Math.min(1.3, k), noContact: true });
    ctx.dress('branches', -0.04 * k, h * 0.76, 0.03 * k, 2.4, { pitch: -1.15, s: 0.7 * Math.min(1.3, k), noContact: true });
    ctx.end();
  }
  // a fallen trunk lying along local x (4 m)
  function log(ctx, x, z, yaw) {
    const b = ctx.rep; ctx.at(x, 0, z, yaw);
    b.mat('wood', [0.5, 0.45, 0.4]).tube([[-2.0, 0.32, 0], [0, 0.36, 0.05], [2.0, 0.3, 0.02]], [0.34, 0.36, 0.3], 8);
    ctx.col(-1.9, 0, -0.38, 1.9, 0.66, 0.38, 'wood', W.BLOCK, 'log');
    ctx.dress('log', 0, 0, 0, 0);
    ctx.end();
  }
  function stump(ctx, x, z, yaw) {
    const b = ctx.rep; ctx.at(x, 0, z, yaw);
    b.mat('wood', [0.5, 0.45, 0.4]).can(0.42, -0.05, 0.42, 9);
    ctx.col(-0.45, 0, -0.45, 0.45, 0.45, 0.45, 'wood', W.BLOCK, 'stump');
    ctx.dress('stump', 0, 0, 0, 0);
    ctx.end();
  }
  // stones, gravel and the odd rock along a wall base from a to b (no collision: they are ankle high)
  function stonesAlong(ctx, ax, az, bx, bz, seed) {
    const r = RNG(seed), len = Math.hypot(bx - ax, bz - az), yaw = Math.atan2(-(bz - az), bx - ax), n = Math.max(1, Math.round(len / 1.5));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5 + r.r(-0.2, 0.2)) / n, px = ax + (bx - ax) * t, pz = az + (bz - az) * t;
      if (r.f() < 0.25) continue;
      ctx.dress('stones', px, 0, pz, yaw + r.r(-0.15, 0.15) + (r.f() < 0.5 ? PI : 0), { s: r.r(0.9, 1.2) });
      if (r.f() < 0.35) ctx.dress('rock', px + r.r(-0.4, 0.4), 0, pz + r.r(-0.4, 0.4), r.r(0, TAU), { s: r.r(0.8, 1.8) });
    }
  }
  // loose rocks and lumps of broken concrete scattered around a point (the concrete is procedural and always there)
  function rubble(ctx, x, z, rad, n, seed, o = {}) {
    const r = RNG(seed), ob = ctx.obj;
    for (let i = 0; i < n; i++) {
      const a = r.r(0, TAU), d = Math.sqrt(r.f()) * rad, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      const k = r.f();
      if (k < 0.45) {
        const sx = r.r(0.06, 0.2), sy = r.r(0.04, 0.11), sz = r.r(0.05, 0.18);
        ob.mat('concrete', [r.r(0.7, 0.9), r.r(0.7, 0.88), r.r(0.68, 0.84)]);
        ob.pushT(px, sy * 0.35, pz, r.r(0, TAU), r.r(-0.35, 0.35), r.r(-0.35, 0.35)).box(-sx, -sy, -sz, sx, sy, sz).pop();
      } else if (k < 0.8) ctx.dress('rock', px, 0, pz, r.r(0, TAU), { s: r.r(0.7, 2.0) });
      else if (!o.noBoulders) ctx.dress('boulders', px, 0, pz, r.r(0, TAU), { s: r.r(0.6, 1.1) });
    }
  }
  // electrical cable sagging between clips; pts in world space along a wall
  function cable(ctx, pts, o = {}) {
    const ob = ctx.obj, path = [];
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], b = pts[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), sag = (o.sag === undefined ? 0.06 : o.sag) * Math.min(1, L / 1.5);
      for (let i = 0; i < 6; i++) { const t = i / 6; path.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t) - Math.sin(t * PI) * sag, lerp(a[2], b[2], t)]); }
    }
    path.push(pts[pts.length - 1]);
    ob.mat('rubber', o.tint || [0.6, 0.6, 0.62]).tube(path, o.r || 0.012, 4);
    ob.mat('galv', [0.5, 0.5, 0.5]);
    for (const p of pts) ob.cbox(p[0], p[1], p[2], 0.025, 0.02, 0.025);
  }
  // an irregular patch lying flat on the ground (gravel, dirt), centred on x, z; flat, so the bake treats it as ground
  function patch(ctx, x, z, rx, rz, mat, seed, o = {}) {
    const r = RNG(seed), g = ctx.gnd, n = 14, pts = [];
    for (let i = n - 1; i >= 0; i--) { const a = i / n * TAU, k = 0.72 + r.f() * 0.38; pts.push([x + Math.cos(a) * rx * k, o.y || 0.012, z + Math.sin(a) * rz * k]); }
    g.mat(mat, o.tint || [1, 1, 1]); g.uv(r.f(), r.f(), 1);
    qd(g, pts, [0, 1, 0]);
    g.uv();
  }
  // a shallow rain puddle: a flat sheet of water just above the ground
  function puddle(ctx, x, z, rx, rz, seed) {
    const r = RNG(seed), w = ctx.wat, n = 12, pts = [];
    for (let i = n - 1; i >= 0; i--) { const a = i / n * TAU, k = 0.7 + r.f() * 0.35; pts.push([x + Math.cos(a) * rx * k, 0.014, z + Math.sin(a) * rz * k]); }
    w.mat('water'); qd(w, pts, [0, 1, 0]);
    ctx.decal(x, 0, z, [0, 1, 0], TG.D.stain, Math.max(rx, rz) * 2.6, [1, 1, 1], 0.55, r.r(0, TAU));
  }
  return {
    C, qd, axesFor, wall, slab, stairs, railing, catwalk, column, beam, container, crate, pallet, palletStack, bigBag, barrel, jersey, tWall, sandbags, dumpster,
    cabinet, acUnit, tires, cableReel, gasBottles, lockers, bench, desk, chair, console: console_, fluoro, bulkhead, lampPost, bollard, fence, sign, pipe,
    pipeRack, conveyor, hopper, heap, wheel, boxTruck, pickup, forklift, loader, weeds,
    utilityBox, trashBags, woodCrate, cartons, blockRow, deadTree, log, stump, stonesAlong, rubble, cable, patch, puddle,
    ARCH, streak, gutter, downpipe, wallLight, vent, ladderUp, cableTray, fixture, conduit, flashing,
  };
})();
