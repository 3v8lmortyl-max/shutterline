// ---------- clutter: bare trees, lattice pylons, scaffolding, gravel and debris ----------
// Real places are busy. These generators fill the edges of a map with the things a camera picks up without anyone
// placing them on purpose: a tree line behind the fence, power pylons, a building site next door, gravel and rubble
// along the walls. Everything here is decoration: trees, pylons and scaffolding sit outside the playable area, and the
// small things inside it have no collision, so the navigation grid and the map tests do not change.
// CLUT.detail (0..1) scales the counts: main sets it from the graphics tier (low phones get fewer, simpler trees).
const CLUT = (() => {
  const S = { detail: 1 };
  const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  // a direction turned away from d by angle a, around a random axis at right angles to it
  function turn(d, a, rng) {
    const u = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let x = norm([d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]]);
    const y = [d[1] * x[2] - d[2] * x[1], d[2] * x[0] - d[0] * x[2], d[0] * x[1] - d[1] * x[0]];
    const ph = rng.r(0, TAU), c = Math.cos(ph), s = Math.sin(ph);
    x = [x[0] * c + y[0] * s, x[1] * c + y[1] * s, x[2] * c + y[2] * s];
    const ca = Math.cos(a), sa = Math.sin(a);
    return norm([d[0] * ca + x[0] * sa, d[1] * ca + x[1] * sa, d[2] * ca + x[2] * sa]);
  }

  // ------------------------------------------------ bare deciduous tree (winter, no leaves)
  // A trunk that forks into tapering, slightly crooked limbs, then twigs. h: height in metres.
  function tree(b, x, y, z, h, seed, o = {}) {
    const rng = RNG(seed), maxD = o.depth !== undefined ? o.depth : (S.detail > 0.8 ? 5 : S.detail > 0.5 ? 4 : 3);
    b.mat('wood', o.tint || [rng.r(0.34, 0.42), rng.r(0.32, 0.38), rng.r(0.29, 0.33)]);
    const limb = (p, dir, len, r, depth) => {
      // twigs are a single straight piece; real twigs are far thinner than a pixel at this range, so they are drawn
      // a little thick to keep the grey haze a winter crown has from a distance
      const n = depth < 2 ? 4 : depth < 3 ? 3 : 1, pts = [p.slice()], rad = [r];
      let q = p.slice(), d = dir.slice();
      for (let i = 1; i <= n; i++) {
        d = norm([d[0] + rng.g() * 0.12, d[1] + rng.g() * 0.12 + 0.06, d[2] + rng.g() * 0.12]);
        q = [q[0] + d[0] * len / n, q[1] + d[1] * len / n, q[2] + d[2] * len / n];
        pts.push(q); rad.push(Math.max(0.014, r * (1 - 0.6 * i / n)));
      }
      b.tube(pts, rad, depth === 0 ? 7 : depth < 3 ? 4 : 3);
      if (depth >= maxD) return;
      const kids = depth === 0 ? 3 + rng.i(2) : depth >= 3 ? 3 + rng.i(2) : 2 + rng.i(2);
      for (let k = 0; k < kids; k++) {
        const at = n === 1 ? 1 : Math.min(n, 1 + rng.i(n) + (depth === 0 ? 1 : 0));
        const nd = turn(d, rng.r(0.35, 0.85), rng), up = norm([nd[0], nd[1] + 0.35, nd[2]]);
        limb(pts[at], up, len * rng.r(0.55, 0.78), rad[at] * rng.r(0.55, 0.75), depth + 1);
      }
    };
    limb([x, y - 0.2, z], norm([rng.g() * 0.06, 1, rng.g() * 0.06]), h * rng.r(0.38, 0.48), h * 0.02, 0);
  }

  // ------------------------------------------------ lattice power pylon
  function pylon(b, x, y, z, yaw, h = 32) {
    b.pushT(x, y, z, yaw);
    b.mat('galv', [0.62, 0.63, 0.62]);
    const lv = 7, base = 4.2, top = 1.1;
    const half = t => lerp(base, top, Math.pow(t, 0.8));
    const corner = (t, sx, sz) => [sx * half(t), t * h * 0.82, sz * half(t)];
    const C4 = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [sx, sz] of C4) { const p = []; for (let i = 0; i <= lv; i++) p.push(corner(i / lv, sx, sz)); b.tube(p, 0.13, 4); }
    // X bracing on every face and a ring at each level
    for (let i = 0; i < lv; i++) {
      const t0 = i / lv, t1 = (i + 1) / lv;
      for (let f = 0; f < 4; f++) {
        const [ax, az] = C4[f], [cx, cz] = C4[(f + 1) % 4];
        b.tube([corner(t0, ax, az), corner(t1, cx, cz)], 0.045, 3);
        b.tube([corner(t0, cx, cz), corner(t1, ax, az)], 0.045, 3);
        b.tube([corner(t1, ax, az), corner(t1, cx, cz)], 0.05, 3);
      }
    }
    // top mast and three cross arms with insulators
    const ty = h * 0.82;
    for (const [sx, sz] of C4) b.tube([corner(1, sx, sz), [sx * 0.4, h, sz * 0.4]], 0.08, 3);
    for (const [k, w] of [[0.84, 7.5], [0.91, 6.0], [0.97, 4.5]]) {
      const ay = h * k;
      b.tube([[-w, ay, -0.5], [w, ay, -0.5]], 0.07, 3); b.tube([[-w, ay, 0.5], [w, ay, 0.5]], 0.07, 3);
      b.tube([[-w, ay, -0.5], [-w * 0.15, ay - 1.6, 0]], 0.05, 3); b.tube([[w, ay, -0.5], [w * 0.15, ay - 1.6, 0]], 0.05, 3);
      b.mat('glass', [0.55, 0.6, 0.62]);
      for (const s of [-1, 1]) b.tube([[s * (w - 0.3), ay, 0], [s * (w - 0.3), ay - 1.4, 0]], 0.09, 5);
      b.mat('galv', [0.62, 0.63, 0.62]);
    }
    void ty;
    b.pop();
    return { arms: [[0.84, 7.2], [0.91, 5.7], [0.97, 4.2]].map(([k, w]) => [w, h * k - 1.4]) };
  }
  // a sagging cable between two points
  function cable(b, a, c, sag, r = 0.025) {
    const n = 14, pts = [];
    for (let i = 0; i <= n; i++) { const t = i / n; pts.push([lerp(a[0], c[0], t), lerp(a[1], c[1], t) - Math.sin(t * PI) * sag, lerp(a[2], c[2], t)]); }
    b.tube(pts, r, 3);
  }

  // ------------------------------------------------ tube-and-clamp scaffolding against a facade
  // along +x from x0, w metres long, d deep, levels of 2 m; planks on some lifts, a few braces, clamps at the joints
  function scaffold(b, x0, y0, z0, w, d, lifts, seed) {
    const rng = RNG(seed), bay = 2.4, nb = Math.max(1, Math.round(w / bay)), bw = w / nb, lh = 2.0, r = 0.024;
    b.mat('galv', [0.72, 0.73, 0.72]);
    const top = y0 + lifts * lh + 1.0;
    for (let i = 0; i <= nb; i++) for (const dz of [0, d]) b.tube([[x0 + i * bw, y0, z0 + dz], [x0 + i * bw, top - rng.r(0, 0.4), z0 + dz]], r, 5);
    for (let l = 1; l <= lifts; l++) {
      const y = y0 + l * lh;
      for (const dz of [0, d]) b.tube([[x0 - 0.15, y, z0 + dz], [x0 + w + 0.15, y, z0 + dz]], r, 5);
      for (let i = 0; i <= nb; i++) b.tube([[x0 + i * bw, y + 0.05, z0 - 0.15], [x0 + i * bw, y + 0.05, z0 + d + 0.15]], r, 4);
      // guard rails on the open side
      b.tube([[x0, y + 1.0, z0 + d], [x0 + w, y + 1.0, z0 + d]], r, 4);
    }
    // diagonal braces on the face
    for (let i = 0; i < nb; i += 2) b.tube([[x0 + i * bw, y0 + 0.2, z0 + d], [x0 + (i + 1) * bw, Math.min(top - 0.5, y0 + lh * 2), z0 + d]], r, 4);
    // clamps
    b.mat('galv', [0.5, 0.5, 0.48]);
    for (let l = 1; l <= lifts; l++) for (let i = 0; i <= nb; i++) for (const dz of [0, d]) b.cbox(x0 + i * bw, y0 + l * lh, z0 + dz, 0.045, 0.04, 0.045);
    // scaffold boards (some lifts boarded, some boards missing) and base plates
    b.mat('wood', [0.75, 0.68, 0.55]);
    for (let l = 1; l <= lifts; l++) {
      if (l > 1 && rng.chance(0.35)) continue;
      const y = y0 + l * lh + 0.08;
      for (let k = 0; k < 4; k++) {
        if (rng.chance(0.12)) continue;
        const zz = z0 + 0.1 + k * (d - 0.2) / 4;
        b.box(x0 + rng.r(-0.1, 0.1), y, zz, x0 + w + rng.r(-0.1, 0.1), y + 0.04, zz + (d - 0.2) / 4 - 0.02);
      }
    }
    b.mat('wood', [0.5, 0.44, 0.36]);
    for (let i = 0; i <= nb; i++) for (const dz of [0, d]) b.cbox(x0 + i * bw, y0 + 0.02, z0 + dz, 0.22, 0.02, 0.11);
  }

  // ------------------------------------------------ ground scatter
  // gravel: many small flattened stones inside a rectangle. o.ok(x, z) rejects a spot, o.yAt(x, z) gives the ground
  function gravel(b, x0, z0, x1, z1, n, seed, o = {}) {
    const rng = RNG(seed);
    n = Math.round(n * S.detail);
    for (let i = 0; i < n; i++) {
      // clumped: most stones gather in patches, the rest are spread thin
      let x = rng.r(x0, x1), z = rng.r(z0, z1);
      if (vnoise(x * 0.35, z * 0.35, seed) < 0.45 && rng.chance(0.7)) continue;
      if (o.ok && !o.ok(x, z)) continue;
      const s = Math.pow(rng.f(), 2.2) * (o.max || 0.09) + 0.018, g = rng.r(0.72, 1.05);
      b.mat(rng.chance(0.75) ? 'gravel' : 'concrete', o.tint ? o.tint.map(c => c * g) : [g, g * 0.98, g * 0.94]);
      b.pushT(x, (o.yAt ? o.yAt(x, z) : 0) + s * 0.12, z, rng.r(0, TAU), rng.r(-0.4, 0.4), rng.r(-0.4, 0.4));
      b.push(M4.trs(new Float32Array(16), 0, 0, 0, 0, 0, 0, s * rng.r(0.8, 1.4), s * rng.r(0.35, 0.7), s));
      b.sphere(1, 5, 2);
      b.pop(); b.pop();
    }
  }
  // rubble, boards, rebar and litter in a band along a wall. Nothing here collides.
  // a, c: ends of the band on the ground; side: +1 or -1, which side of the line the band lies on; depth in metres
  function debris(b, a, c, side, depth, n, seed, ok = null) {
    const rng = RNG(seed), dx = c[0] - a[0], dz = c[2] - a[2], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, nx = -uz * side, nz = ux * side;
    n = Math.round(n * S.detail);
    for (let i = 0; i < n; i++) {
      const t = rng.f(), off = Math.pow(rng.f(), 1.6) * depth;
      const x = a[0] + dx * t + nx * off, z = a[2] + dz * t + nz * off, y = a[1];
      const kind = rng.f();
      if (ok && !ok(x, z)) continue;
      if (kind < 0.45) { // broken concrete
        const s = rng.r(0.06, 0.28);
        b.mat('concrete', [rng.r(0.5, 0.7), rng.r(0.49, 0.68), rng.r(0.46, 0.64)]);
        b.pushT(x, y + s * 0.3, z, rng.r(0, TAU), rng.r(-0.5, 0.5), rng.r(-0.5, 0.5));
        b.box(-s, -s * 0.45, -s * 0.7, s * rng.r(0.6, 1.1), s * 0.5, s * 0.8);
        b.pop();
      } else if (kind < 0.62) { // a board, flat or leaning on the wall
        const len = rng.r(1.0, 2.6), lean = off < 0.25 && rng.chance(0.5);
        b.mat('wood', [rng.r(0.55, 0.8), rng.r(0.5, 0.7), rng.r(0.4, 0.55)]);
        const yaw = Math.atan2(-ux, -uz) + (lean ? 0 : rng.r(-0.5, 0.5));
        if (lean) b.pushT(x - nx * off, y, z - nz * off, yaw + PI / 2, 1.2, 0);
        else b.pushT(x, y + 0.012, z, yaw + rng.r(-0.3, 0.3), 0, 0);
        b.box(-0.1, 0, -len / 2, 0.1, 0.025, len / 2);
        b.pop();
      } else if (kind < 0.74) { // rusty rebar
        b.mat('rust', [0.75, 0.55, 0.45]);
        const yaw = rng.r(0, TAU), len = rng.r(0.6, 2.2), bend = rng.r(-0.3, 0.4);
        b.tube([[x, y + 0.012, z], [x + Math.cos(yaw) * len * 0.6, y + 0.012, z + Math.sin(yaw) * len * 0.6], [x + Math.cos(yaw + bend) * len, y + 0.012 + Math.max(0, bend) * 0.4, z + Math.sin(yaw + bend) * len]], 0.008, 4);
      } else if (kind < 0.86) { // flattened cardboard and plastic sheet
        b.mat(rng.chance(0.6) ? 'cardboard' : 'tarp', rng.chance(0.5) ? [0.9, 0.85, 0.75] : [0.55, 0.62, 0.7]);
        const s = rng.r(0.25, 0.6);
        b.pushT(x, y + 0.006, z, rng.r(0, TAU), rng.r(-0.06, 0.06), rng.r(-0.06, 0.06));
        b.box(-s, 0, -s * rng.r(0.5, 0.9), s, 0.006, s * rng.r(0.5, 0.9));
        b.pop();
      } else { // a broken brick or block
        b.mat('brick', [0.85, 0.7, 0.6]);
        b.pushT(x, y + 0.04, z, rng.r(0, TAU), 0, rng.r(-0.3, 0.3));
        b.box(-0.11, -0.04, -0.05, rng.r(0.0, 0.11), 0.04, 0.05);
        b.pop();
      }
    }
  }

  return { S, tree, pylon, cable, scaffold, gravel, debris, get detail() { return S.detail; }, set detail(v) { S.detail = clamp(v, 0, 1); } };
})();
