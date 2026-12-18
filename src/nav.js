// ---------- navigation: layered walkable grid sampled from the collision world, A*, path smoothing, cover spots ----------
const NAV = (() => {
  const CELL = 0.5, R = 0.31, STEP = 0.52, H = 1.72; // R covers the soldier body (a 0.3 half-width box), so no node sits where a body cannot stand
  let X0 = 0, Z0 = 0, NX = 0, NZ = 0;
  let n = 0, px, py, pz, nb, colStart, colCount, comp, coverList = [];
  const D8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

  // the grid is centred on x = 0 (cell centres at +-0.25, +-0.75 ...) so the mirrored halves of a map get mirrored cells
  function build(mn = [-42.0, 0, -32.2], mx = [42.0, 0, 32.2]) {
    X0 = mn[0]; Z0 = mn[2]; NX = Math.floor((mx[0] - mn[0]) / CELL); NZ = Math.floor((mx[2] - mn[2]) / CELL);
    const xs = [], ys = [], zs = [];
    colStart = new Int32Array(NX * NZ); colCount = new Uint8Array(NX * NZ);
    const raw = W.raw();
    // walkable surfaces: tops of solid boxes in each column with room for a standing body
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const cx = X0 + (ix + 0.5) * CELL, cz = Z0 + (iz + 0.5) * CELL, c = iz * NX + ix;
      const list = W.gather(cx - 0.05, -5, cz - 0.05, cx + 0.05, 30, cz + 0.05, W.SOLID).slice();
      const tops = [];
      for (const b of list) {
        if (raw.FL[b] & W.NOWALK) continue;
        const t = raw.Y1[b];
        if (tops.some(v => Math.abs(v - t) < 0.05)) continue;
        tops.push(t);
      }
      tops.sort((a, b) => a - b);
      colStart[c] = xs.length;
      for (const t of tops) {
        if (t > 9) continue;
        let y = t;
        if (!W.fits([cx, y, cz], R, H)) {
          // stairs: a body here stands on the highest tread under its footprint, so sample there
          const g = W.groundAt(cx, cz, t + STEP, R);
          if (!(g > t + 0.01) || !W.fits([cx, g, cz], R, H)) continue;
          y = g;
        } else if (W.groundAt(cx, cz, t + 0.02, 0) < t - 0.02) continue; // the surface must really support the body (not a hole between boxes)
        let dup = false; for (let k = colStart[c]; k < xs.length; k++) if (Math.abs(ys[k] - y) < 0.05) dup = true;
        if (dup) continue;
        xs.push(cx); ys.push(y); zs.push(cz);
        colCount[c]++;
        if (colCount[c] >= 4) break;
      }
    }
    n = xs.length;
    px = new Float32Array(xs); py = new Float32Array(ys); pz = new Float32Array(zs);
    nb = new Int32Array(n * 8).fill(-1);
    // links between neighbouring columns within a step, with room to pass between them
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const c = iz * NX + ix;
      for (let k = 0; k < colCount[c]; k++) {
        const a = colStart[c] + k;
        for (let d = 0; d < 8; d++) {
          const jx = ix + D8[d][0], jz = iz + D8[d][1];
          if (jx < 0 || jz < 0 || jx >= NX || jz >= NZ) continue;
          const b = findIn(jz * NX + jx, py[a], STEP);
          if (b < 0) continue;
          if (d >= 4) { // diagonals only when both sides are open
            if (findIn(iz * NX + jx, py[a], STEP) < 0 || findIn(jz * NX + ix, py[a], STEP) < 0) continue;
          }
          const hy = Math.max(py[a], py[b]);
          const mid = [(px[a] + px[b]) / 2, hy, (pz[a] + pz[b]) / 2];
          if (!W.fits(mid, R * 0.9, H - 0.1)) continue;
          nb[a * 8 + d] = b;
        }
      }
    }
    // keep links two-way
    for (let a = 0; a < n; a++) for (let d = 0; d < 8; d++) { const b = nb[a * 8 + d]; if (b >= 0 && !linked(b, a)) nb[a * 8 + d] = -1; }
    components();
    buildCover();
    return { nodes: n, cols: NX * NZ, cover: coverList.length };
  }
  function linked(a, b) { for (let d = 0; d < 8; d++) if (nb[a * 8 + d] === b) return true; return false; }
  function findIn(c, y, tol) {
    let best = -1, bd = tol;
    for (let k = 0; k < colCount[c]; k++) { const i = colStart[c] + k, d = Math.abs(py[i] - y); if (d <= bd) { bd = d; best = i; } }
    return best;
  }
  // connected regions (so bots never path into islands such as the top of a crate)
  function components() {
    comp = new Int32Array(n).fill(-1);
    let id = 0; const st = [];
    for (let s = 0; s < n; s++) {
      if (comp[s] >= 0) continue;
      comp[s] = id; st.push(s);
      while (st.length) { const a = st.pop(); for (let d = 0; d < 8; d++) { const b = nb[a * 8 + d]; if (b >= 0 && comp[b] < 0) { comp[b] = id; st.push(b); } } }
      id++;
    }
    // the main region is the largest
    const cnt = new Int32Array(id); for (let i = 0; i < n; i++) cnt[comp[i]]++;
    let main = 0; for (let i = 1; i < id; i++) if (cnt[i] > cnt[main]) main = i;
    NAV.main = main;
  }
  // node nearest to a position (same or lower floor first)
  function nearest(p, maxR = 3) {
    const ix = Math.floor((p[0] - X0) / CELL), iz = Math.floor((p[2] - Z0) / CELL);
    let best = -1, bd = 1e9;
    const rr = Math.ceil(maxR / CELL);
    for (let r = 0; r <= rr; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const jx = ix + dx, jz = iz + dz; if (jx < 0 || jz < 0 || jx >= NX || jz >= NZ) continue;
        const c = jz * NX + jx;
        for (let k = 0; k < colCount[c]; k++) {
          const i = colStart[c] + k; if (comp[i] !== NAV.main) continue;
          const dy = py[i] - p[1], vy = dy > 0.6 ? dy * 4 : Math.abs(dy) * 1.5;
          const d = Math.hypot(px[i] - p[0], pz[i] - p[2]) + vy;
          if (d < bd) { bd = d; best = i; }
        }
      }
      if (best >= 0 && r >= 1) break;
    }
    return best;
  }
  // ------------------------------------------------ A*
  let G, F, CAME, OPEN, CLOSED, heap, stamp = 1;
  function alloc() { G = new Float32Array(n); F = new Float32Array(n); CAME = new Int32Array(n); OPEN = new Uint32Array(n); CLOSED = new Uint32Array(n); heap = new Heap(n * 8 + 16); }
  const keyF = i => F[i];
  // extra cost: callers can pass a function (node -> cost) to avoid danger
  function astar(s, g, extra) {
    if (!G || G.length !== n) alloc();
    stamp++;
    heap.clear();
    const gx = px[g], gy = py[g], gz = pz[g];
    G[s] = 0; F[s] = Math.hypot(px[s] - gx, (py[s] - gy) * 2, pz[s] - gz); CAME[s] = -1; OPEN[s] = stamp;
    heap.push(s, keyF);
    let it = 0;
    while (heap.n) {
      const a = heap.pop(keyF);
      if (CLOSED[a] === stamp) continue;
      if (a === g) break;
      CLOSED[a] = stamp;
      if (++it > 40000) return null;
      for (let d = 0; d < 8; d++) {
        const b = nb[a * 8 + d]; if (b < 0 || CLOSED[b] === stamp) continue;
        let c = d >= 4 ? 1.4142 : 1;
        c *= CELL;
        const dy = py[b] - py[a]; if (dy > 0.05) c += dy * 0.8;
        if (extra) c += extra(b);
        const ng = G[a] + c;
        if (OPEN[b] === stamp && ng >= G[b]) continue;
        G[b] = ng; CAME[b] = a; OPEN[b] = stamp;
        F[b] = ng + Math.hypot(px[b] - gx, py[b] - gy, pz[b] - gz);
        heap.push(b, keyF);
      }
    }
    if (OPEN[g] !== stamp) return null;
    const out = []; for (let i = g; i >= 0; i = CAME[i]) out.push(i);
    return out.reverse();
  }
  // straight walk test between two points over the grid (no holes, no tall steps)
  const SIDE_X = [1, -1, 0, 0], SIDE_Z = [0, 0, 1, -1]; // the four side columns (fixed: no garbage per step)
  function walkable(a, b) {
    const dx = b[0] - a[0], dz = b[2] - a[2], L = Math.hypot(dx, dz);
    const steps = Math.ceil(L / (CELL * 0.6));
    let y = a[1];
    for (let k = 1; k <= steps; k++) {
      const t = k / steps, x = a[0] + dx * t, z = a[2] + dz * t;
      const ix = Math.floor((x - X0) / CELL), iz = Math.floor((z - Z0) / CELL);
      if (ix < 0 || iz < 0 || ix >= NX || iz >= NZ) return false;
      const i = findIn(iz * NX + ix, y, STEP);
      if (i < 0) return false;
      // stay off the edge: the side columns must be walkable too
      for (let e = 0; e < 4; e++) {
        const jx = ix + SIDE_X[e], jz = iz + SIDE_Z[e];
        if (jx < 0 || jz < 0 || jx >= NX || jz >= NZ || findIn(jz * NX + jx, py[i], STEP) < 0) return false;
      }
      y = py[i];
    }
    return Math.abs(y - b[1]) < 0.6;
  }
  // path between world positions: smoothed waypoints [[x, y, z], ...]
  function path(from, to, extra) {
    const s = nearest(from), g = nearest(to, 5);
    if (s < 0 || g < 0) return null;
    const ids = astar(s, g, extra);
    if (!ids) return null;
    const pts = ids.map(i => [px[i], py[i], pz[i]]);
    // string pulling
    const out = [pts[0]];
    let i = 0;
    while (i < pts.length - 1) {
      let j = Math.min(pts.length - 1, i + 24);
      while (j > i + 1 && !walkable(pts[i], pts[j])) j--;
      out.push(pts[j]); i = j;
    }
    return out;
  }
  // ------------------------------------------------ cover: spots with a box at chest height on one side
  function buildCover() {
    coverList = [];
    const dirs = []; for (let k = 0; k < 8; k++) { const a = k * PI / 4; dirs.push([Math.cos(a), Math.sin(a)]); }
    for (let i = 0; i < n; i++) {
      if (comp[i] !== NAV.main) continue;
      const ix = Math.round((px[i] - X0) / CELL - 0.5), iz = Math.round((pz[i] - Z0) / CELL - 0.5);
      if ((ix & 1) || (iz & 1)) continue;
      let mask = 0, tall = 0;
      for (let k = 0; k < 8; k++) {
        const d = dirs[k];
        const t = W.ray(px[i], py[i] + 0.9, pz[i], d[0], 0, d[1], 0.9, W.SHOT);
        if (t >= 0) {
          mask |= 1 << k;
          if (W.ray(px[i], py[i] + 1.55, pz[i], d[0], 0, d[1], 0.9, W.SHOT) >= 0) tall |= 1 << k;
        }
      }
      if (mask) coverList.push({ i, x: px[i], y: py[i], z: pz[i], mask, tall });
    }
  }
  // best cover spot near p that hides from the threat (crouching behind low cover is fine)
  function cover(p, threat, radius = 9, avoid) {
    let best = null, bs = -1e9;
    const tx = threat[0], tz = threat[2];
    for (const c of coverList) {
      const dx = c.x - p[0], dz = c.z - p[2], d2 = dx * dx + dz * dz;
      if (d2 > radius * radius || Math.abs(c.y - p[1]) > 1.5) continue;
      if (avoid && avoid(c)) continue;
      // direction to the threat must hit one of the blocked sides
      const ax = tx - c.x, az = tz - c.z, al = Math.hypot(ax, az) || 1;
      const ang = Math.atan2(az / al, ax / al), k = ((Math.round(ang / (PI / 4)) % 8) + 8) % 8;
      if (!(c.mask & (1 << k))) continue;
      const dist = Math.sqrt(d2);
      const sc = -dist * 1.0 + ((c.tall & (1 << k)) ? 2.5 : 0) - Math.abs(al - 14) * 0.08;
      if (sc > bs) { bs = sc; best = c; }
    }
    return best;
  }
  function randomNode(rnd, region) {
    for (let k = 0; k < 60; k++) {
      const i = Math.floor(rnd() * n); if (comp[i] !== NAV.main) continue;
      if (region && !region(px[i], py[i], pz[i])) continue;
      return [px[i], py[i], pz[i]];
    }
    return null;
  }
  function node(i) { return [px[i], py[i], pz[i]]; }
  function isMain(i) { return comp[i] === NAV.main; }
  function sameRegion(a, b) { const i = nearest(a), j = nearest(b, 5); return i >= 0 && j >= 0 && comp[i] === comp[j]; }
  return { build, nearest, path, cover, walkable, randomNode, node, isMain, sameRegion, CELL, main: 0, get count() { return n; }, get coverCount() { return coverList.length; }, get covers() { return coverList; } };
})();
