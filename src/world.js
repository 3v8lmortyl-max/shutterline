// ---------- collision world: axis-aligned boxes, water, grid broadphase, ray casts, body movement ----------
const W = (() => {
  // box flags
  const SOLID = 1, SHOT = 2, SIGHT = 4, CLIP = 8, THIN = 16, NOWALK = 32, GLASS = 64;
  const BLOCK = SOLID | SHOT | SIGHT;
  const MATS = ['concrete', 'metal', 'wood', 'dirt', 'water', 'salt', 'glass', 'sand', 'rubber', 'flesh', 'grate', 'cloth', 'brick', 'asphalt', 'plastic'];
  const M = {}; MATS.forEach((n, i) => M[n] = i);
  // bullet penetration resistance per metre of material (power is lost as resistance * thickness)
  const RES = [26, 9, 3.2, 14, 2.5, 7, 0.6, 12, 5, 1.6, 0.25, 0.4, 22, 30, 2.4];
  const G = 9.81 * 1.75; // gameplay gravity

  let n = 0, cap = 0;
  let X0, Y0, Z0, X1, Y1, Z1, FL, MT, ST;
  const tags = []; // optional names for debugging
  const water = []; // {x0, z0, x1, z1, y}
  function reset() {
    n = 0; cap = 1024; tags.length = 0; water.length = 0;
    X0 = new Float32Array(cap); Y0 = new Float32Array(cap); Z0 = new Float32Array(cap);
    X1 = new Float32Array(cap); Y1 = new Float32Array(cap); Z1 = new Float32Array(cap);
    FL = new Uint8Array(cap); MT = new Uint8Array(cap); ST = new Uint32Array(cap);
    built = false;
  }
  function grow() {
    cap *= 2;
    const g = (a, T) => { const b = new T(cap); b.set(a); return b; };
    X0 = g(X0, Float32Array); Y0 = g(Y0, Float32Array); Z0 = g(Z0, Float32Array);
    X1 = g(X1, Float32Array); Y1 = g(Y1, Float32Array); Z1 = g(Z1, Float32Array);
    FL = g(FL, Uint8Array); MT = g(MT, Uint8Array); ST = g(ST, Uint32Array);
  }
  // add a box; mat: material name; flags default BLOCK
  function add(x0, y0, z0, x1, y1, z1, mat = 'concrete', flags = BLOCK, tag) {
    if (x1 < x0) [x0, x1] = [x1, x0]; if (y1 < y0) [y0, y1] = [y1, y0]; if (z1 < z0) [z0, z1] = [z1, z0];
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4 || z1 - z0 < 1e-4) return -1;
    if (n >= cap) grow();
    X0[n] = x0; Y0[n] = y0; Z0[n] = z0; X1[n] = x1; Y1[n] = y1; Z1[n] = z1;
    FL[n] = flags; MT[n] = typeof mat === 'number' ? mat : M[mat] || 0;
    if (tag) tags[n] = tag;
    return n++;
  }
  // box rotated about y by a multiple of 90 degrees given as centre + half extents in local axes
  function addOriented(cx, cy, cz, hx, hy, hz, yaw, mat, flags, tag) {
    const q = Math.round(yaw / (PI / 2)) & 1;
    const ex = q ? hz : hx, ez = q ? hx : hz;
    if (Math.abs(wrapAng(yaw - Math.round(yaw / (PI / 2)) * PI / 2)) > 0.01) {
      // arbitrary yaw: slices that follow the turned footprint
      return addTurned(cx, cz, Math.cos(yaw), Math.sin(yaw), -hx, hx, -hz, hz, cy - hy, cy + hy, mat, flags, tag);
    }
    return add(cx - ex, cy - hy, cz - ez, cx + ex, cy + hy, cz + ez, mat, flags, tag);
  }
  // a box turned about y by any angle, given by its footprint in local axes (lx0..lx1, lz0..lz1) and the turn (c, s are the
  // cosine and sine, as a placed prop's transform keeps them; world = (x + c lx + s lz, z - s lx + c lz)). A right angle is one
  // box; any other angle is cut into slices along the longer side, each its own axis-aligned box, so the boxes hug the
  // turned footprint (one bounding box of a turned crate stood well clear of it: shots beside it hit empty air)
  function addTurned(x, z, c, s, lx0, lx1, lz0, lz1, y0, y1, mat, flags, tag) {
    const right = Math.abs(c) < 0.002 || Math.abs(s) < 0.002;
    const lenX = lx1 - lx0, lenZ = lz1 - lz0, alongX = lenX >= lenZ;
    // slices: enough that no slice's box stands more than about 12 cm clear of the turned footprint
    const dev = Math.min(Math.abs(c), Math.abs(s)), n = right ? 1 : Math.max(1, Math.min(12, Math.ceil(Math.max(lenX, lenZ) * dev / 0.12)));
    let first = -1;
    for (let k = 0; k < n; k++) {
      const a0 = alongX ? lx0 + lenX * k / n : lx0, a1 = alongX ? lx0 + lenX * (k + 1) / n : lx1;
      const b0 = alongX ? lz0 : lz0 + lenZ * k / n, b1 = alongX ? lz1 : lz0 + lenZ * (k + 1) / n;
      let ax = 1e9, az = 1e9, bx = -1e9, bz = -1e9;
      for (const [px, pz] of [[a0, b0], [a1, b0], [a0, b1], [a1, b1]]) {
        const wx = x + c * px + s * pz, wz = z - s * px + c * pz;
        ax = Math.min(ax, wx); az = Math.min(az, wz); bx = Math.max(bx, wx); bz = Math.max(bz, wz);
      }
      const i = add(ax, y0, az, bx, y1, bz, mat, flags, tag); if (first < 0) first = i;
    }
    return first;
  }
  function addWater(x0, z0, x1, z1, y) { water.push({ x0, z0, x1, z1, y }); }

  // ------------------------------------------------ grid broadphase on xz
  const CS = 2;
  let GX0 = -64, GZ0 = -56, GW = 64, GH = 56, cs = null, ci = null, built = false, stamp = 1;
  function build(mn = [-64, 0, -56], mx = [64, 0, 56]) {
    GX0 = Math.floor(mn[0] / CS) * CS - CS; GZ0 = Math.floor(mn[2] / CS) * CS - CS;
    GW = Math.ceil((mx[0] - GX0) / CS) + 2; GH = Math.ceil((mx[2] - GZ0) / CS) + 2;
    const cnt = new Int32Array(GW * GH + 1);
    const each = (b, f) => {
      const cx0 = clamp(Math.floor((X0[b] - GX0) / CS), 0, GW - 1), cx1 = clamp(Math.floor((X1[b] - GX0) / CS), 0, GW - 1);
      const cz0 = clamp(Math.floor((Z0[b] - GZ0) / CS), 0, GH - 1), cz1 = clamp(Math.floor((Z1[b] - GZ0) / CS), 0, GH - 1);
      for (let z = cz0; z <= cz1; z++) for (let x = cx0; x <= cx1; x++) f(z * GW + x);
    };
    for (let b = 0; b < n; b++) each(b, c => cnt[c + 1]++);
    for (let c = 0; c < GW * GH; c++) cnt[c + 1] += cnt[c];
    cs = cnt; ci = new Int32Array(cnt[GW * GH]);
    const fill = cnt.slice();
    for (let b = 0; b < n; b++) each(b, c => { ci[fill[c]++] = b; });
    ST = new Uint32Array(Math.max(cap, n)); stamp = 1; built = true;
  }
  const near = [];
  function gather(x0, y0, z0, x1, y1, z1, mask) {
    near.length = 0; stamp++;
    const cx0 = clamp(Math.floor((x0 - GX0) / CS), 0, GW - 1), cx1 = clamp(Math.floor((x1 - GX0) / CS), 0, GW - 1);
    const cz0 = clamp(Math.floor((z0 - GZ0) / CS), 0, GH - 1), cz1 = clamp(Math.floor((z1 - GZ0) / CS), 0, GH - 1);
    for (let z = cz0; z <= cz1; z++) for (let x = cx0; x <= cx1; x++) {
      const c = z * GW + x;
      for (let k = cs[c], e = cs[c + 1]; k < e; k++) {
        const b = ci[k]; if (ST[b] === stamp) continue; ST[b] = stamp;
        if (!(FL[b] & mask)) continue;
        if (X1[b] <= x0 || X0[b] >= x1 || Y1[b] <= y0 || Y0[b] >= y1 || Z1[b] <= z0 || Z0[b] >= z1) continue;
        near.push(b);
      }
    }
    return near;
  }
  function overlaps(x0, y0, z0, x1, y1, z1, mask = SOLID | CLIP) { return gather(x0, y0, z0, x1, y1, z1, mask).length > 0; }

  // ------------------------------------------------ rays
  // nearest hit: returns t or -1; fills hit {t, n:[..], b, mat}
  const hit = { t: 0, n: [0, 1, 0], b: -1, mat: 0, p: [0, 0, 0] };
  function ray(ox, oy, oz, dx, dy, dz, maxT, mask = SHOT, out = hit) {
    if (!built) return -1;
    stamp++;
    let best = maxT, bb = -1, bax = 1, bsg = 1;
    const ix = dx !== 0 ? 1 / dx : 1e30, iy = dy !== 0 ? 1 / dy : 1e30, iz = dz !== 0 ? 1 / dz : 1e30;
    let cx = Math.floor((ox - GX0) / CS), cz = Math.floor((oz - GZ0) / CS);
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = Math.abs(CS * ix), tdz = Math.abs(CS * iz);
    let tmx = dx !== 0 ? (GX0 + (cx + (dx > 0 ? 1 : 0)) * CS - ox) * ix : 1e30;
    let tmz = dz !== 0 ? (GZ0 + (cz + (dz > 0 ? 1 : 0)) * CS - oz) * iz : 1e30;
    for (let guard = 0; guard < 512; guard++) {
      if (cx >= 0 && cx < GW && cz >= 0 && cz < GH) {
        const c = cz * GW + cx;
        for (let k = cs[c], e = cs[c + 1]; k < e; k++) {
          const b = ci[k]; if (ST[b] === stamp) continue; ST[b] = stamp;
          if (!(FL[b] & mask)) continue;
          let t0 = (X0[b] - ox) * ix, t1 = (X1[b] - ox) * ix; if (t0 > t1) { const q = t0; t0 = t1; t1 = q; }
          let u0 = (Y0[b] - oy) * iy, u1 = (Y1[b] - oy) * iy; if (u0 > u1) { const q = u0; u0 = u1; u1 = q; }
          let w0 = (Z0[b] - oz) * iz, w1 = (Z1[b] - oz) * iz; if (w0 > w1) { const q = w0; w0 = w1; w1 = q; }
          if (dx === 0) { if (ox < X0[b] || ox > X1[b]) continue; t0 = -1e30; t1 = 1e30; }
          if (dy === 0) { if (oy < Y0[b] || oy > Y1[b]) continue; u0 = -1e30; u1 = 1e30; }
          if (dz === 0) { if (oz < Z0[b] || oz > Z1[b]) continue; w0 = -1e30; w1 = 1e30; }
          let tn = t0, ax = 0; if (u0 > tn) { tn = u0; ax = 1; } if (w0 > tn) { tn = w0; ax = 2; }
          const tf = Math.min(t1, u1, w1);
          if (tn > tf || tf < 0 || tn < 0 || tn >= best) continue;
          best = tn; bb = b; bax = ax; bsg = ax === 0 ? -Math.sign(dx) : ax === 1 ? -Math.sign(dy) : -Math.sign(dz);
        }
      } else if ((cx < 0 && sx < 0) || (cx >= GW && sx > 0) || (cz < 0 && sz < 0) || (cz >= GH && sz > 0)) break;
      if (tmx < tmz) { if (tmx > best) break; cx += sx; tmx += tdx; } else { if (tmz > best) break; cz += sz; tmz += tdz; }
    }
    if (bb < 0) return -1;
    out.t = best; out.b = bb; out.mat = MT[bb];
    out.n[0] = bax === 0 ? bsg : 0; out.n[1] = bax === 1 ? bsg : 0; out.n[2] = bax === 2 ? bsg : 0;
    out.p[0] = ox + dx * best; out.p[1] = oy + dy * best; out.p[2] = oz + dz * best;
    return best;
  }
  // every box crossed by the segment, sorted by entry: [{t0, t1, b, mat, n}]
  const allHits = [];
  function rayAll(ox, oy, oz, dx, dy, dz, maxT, mask = SHOT) {
    allHits.length = 0; if (!built) return allHits;
    stamp++;
    const ix = dx !== 0 ? 1 / dx : 1e30, iy = dy !== 0 ? 1 / dy : 1e30, iz = dz !== 0 ? 1 / dz : 1e30;
    let cx = Math.floor((ox - GX0) / CS), cz = Math.floor((oz - GZ0) / CS);
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = Math.abs(CS * ix), tdz = Math.abs(CS * iz);
    let tmx = dx !== 0 ? (GX0 + (cx + (dx > 0 ? 1 : 0)) * CS - ox) * ix : 1e30;
    let tmz = dz !== 0 ? (GZ0 + (cz + (dz > 0 ? 1 : 0)) * CS - oz) * iz : 1e30;
    for (let guard = 0; guard < 512; guard++) {
      if (cx >= 0 && cx < GW && cz >= 0 && cz < GH) {
        const c = cz * GW + cx;
        for (let k = cs[c], e = cs[c + 1]; k < e; k++) {
          const b = ci[k]; if (ST[b] === stamp) continue; ST[b] = stamp;
          if (!(FL[b] & mask)) continue;
          let t0 = (X0[b] - ox) * ix, t1 = (X1[b] - ox) * ix; if (t0 > t1) { const q = t0; t0 = t1; t1 = q; }
          let u0 = (Y0[b] - oy) * iy, u1 = (Y1[b] - oy) * iy; if (u0 > u1) { const q = u0; u0 = u1; u1 = q; }
          let w0 = (Z0[b] - oz) * iz, w1 = (Z1[b] - oz) * iz; if (w0 > w1) { const q = w0; w0 = w1; w1 = q; }
          if (dx === 0) { if (ox < X0[b] || ox > X1[b]) continue; t0 = -1e30; t1 = 1e30; }
          if (dy === 0) { if (oy < Y0[b] || oy > Y1[b]) continue; u0 = -1e30; u1 = 1e30; }
          if (dz === 0) { if (oz < Z0[b] || oz > Z1[b]) continue; w0 = -1e30; w1 = 1e30; }
          let tn = t0, ax = 0; if (u0 > tn) { tn = u0; ax = 1; } if (w0 > tn) { tn = w0; ax = 2; }
          const tf = Math.min(t1, u1, w1);
          if (tn > tf || tf <= 0 || tn > maxT) continue;
          const sg = ax === 0 ? -Math.sign(dx) : ax === 1 ? -Math.sign(dy) : -Math.sign(dz);
          allHits.push({ t0: Math.max(tn, 0), t1: Math.min(tf, maxT), b, mat: MT[b], n: [ax === 0 ? sg : 0, ax === 1 ? sg : 0, ax === 2 ? sg : 0], inside: tn < 0 });
        }
      } else if ((cx < 0 && sx < 0) || (cx >= GW && sx > 0) || (cz < 0 && sz < 0) || (cz >= GH && sz > 0)) break;
      if (tmx < tmz) { if (tmx > maxT) break; cx += sx; tmx += tdx; } else { if (tmz > maxT) break; cz += sz; tmz += tdz; }
    }
    allHits.sort((a, b) => a.t0 - b.t0);
    return allHits;
  }
  // clear line between two points for sight checks
  function clear(a, b, mask = SIGHT) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz);
    if (l < 1e-4) return true;
    return ray(a[0], a[1], a[2], dx / l, dy / l, dz / l, l, mask, tmpHit) < 0;
  }
  const tmpHit = { t: 0, n: [0, 0, 0], b: -1, mat: 0, p: [0, 0, 0] };

  // ------------------------------------------------ queries
  // highest walkable top at (x, z) not above yMax (feet + step); returns -1e9 when none
  function groundAt(x, z, yMax = 100, r = 0) {
    gather(x - r - 0.001, -50, z - r - 0.001, x + r + 0.001, yMax + 0.01, z + r + 0.001, SOLID);
    let best = -1e9, bm = 0;
    for (const b of near) if (Y1[b] <= yMax + 0.01 && Y1[b] > best && !(FL[b] & NOWALK)) { best = Y1[b]; bm = MT[b]; }
    lastGroundMat = bm;
    return best;
  }
  let lastGroundMat = 0;
  function waterAt(x, z) { for (const w of water) if (x > w.x0 && x < w.x1 && z > w.z0 && z < w.z1) return w.y; return -1e9; }

  // ------------------------------------------------ body movement
  // body: {p:[x,y,z] feet, v:[..], hw, h, ground, gy, gmat, water, stepUp, jumped}
  const MOVEMASK = SOLID | CLIP;
  function moveAxis(B, ax, d, step) {
    const p = B.p, hw = B.hw, h = B.h;
    const old = p[ax];
    p[ax] += d;
    const x0 = p[0] - hw, x1 = p[0] + hw, z0 = p[2] - hw, z1 = p[2] + hw, y0 = p[1] + 0.002, y1 = p[1] + h;
    gather(x0, y0, z0, x1, y1, z1, MOVEMASK);
    if (!near.length) return;
    if (B.ground && step > 0) {
      let top = -1e9, can = true;
      for (const b of near) { if (Y1[b] > p[1] + step || (FL[b] & NOWALK)) { can = false; break; } if (Y1[b] > top) top = Y1[b]; }
      if (can && !overlaps(x0, top + 0.002, z0, x1, top + h, z1, MOVEMASK)) { B.stepUp += top - p[1]; p[1] = top; return; }
      gather(x0, y0, z0, x1, y1, z1, MOVEMASK);
    }
    let lim = d > 0 ? 1e9 : -1e9;
    const A0 = ax === 0 ? X0 : Z0, A1 = ax === 0 ? X1 : Z1;
    for (const b of near) { if (d > 0) lim = Math.min(lim, A0[b] - hw - 1e-4); else lim = Math.max(lim, A1[b] + hw + 1e-4); }
    p[ax] = d > 0 ? Math.max(Math.min(p[ax], lim), old) : Math.min(Math.max(p[ax], lim), old);
    B.v[ax] = 0; B.blocked = true;
  }
  function depenetrate(B) {
    const p = B.p, hw = B.hw, h = B.h;
    for (let it = 0; it < 4; it++) {
      gather(p[0] - hw, p[1] + 0.002, p[2] - hw, p[0] + hw, p[1] + h, p[2] + hw, MOVEMASK);
      if (!near.length) return;
      const b = near[0];
      const opts = [[0, X0[b] - hw - p[0]], [0, X1[b] + hw - p[0]], [2, Z0[b] - hw - p[2]], [2, Z1[b] + hw - p[2]], [1, Y1[b] - p[1]]];
      let bi = 0; for (let k = 1; k < opts.length; k++) if (Math.abs(opts[k][1]) < Math.abs(opts[bi][1])) bi = k;
      p[opts[bi][0]] += opts[bi][1] + Math.sign(opts[bi][1]) * 1e-3;
    }
  }
  function move(B, dt, step = 0.48) {
    const p = B.p, v = B.v, hw = B.hw, h = B.h;
    const wasGround = B.ground;
    B.blocked = false; B.stepUp = 0;
    depenetrate(B);
    let dx = v[0] * dt, dz = v[2] * dt;
    const ns = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / 0.15));
    dx /= ns; dz /= ns;
    for (let i = 0; i < ns; i++) {
      if (dx) moveAxis(B, 0, dx, step);
      if (dz) moveAxis(B, 2, dz, step);
    }
    // vertical
    if (!B.noGrav) v[1] -= G * dt;
    const dy = v[1] * dt;
    p[1] += dy;
    B.ground = false;
    gather(p[0] - hw, p[1], p[2] - hw, p[0] + hw, p[1] + h, p[2] + hw, MOVEMASK);
    if (near.length) {
      if (dy <= 0) {
        let top = -1e9, m = 0; for (const b of near) if (Y1[b] > top) { top = Y1[b]; m = MT[b]; }
        p[1] = top; v[1] = 0; B.ground = true; B.gy = top; B.gmat = m;
      } else {
        let bot = 1e9; for (const b of near) bot = Math.min(bot, Y0[b]);
        p[1] = Math.min(p[1], bot - h - 1e-3); v[1] = Math.min(v[1], 0);
      }
    }
    if (!B.ground && wasGround && v[1] <= 0 && !B.jumped) {
      const g = groundAt(p[0], p[2], p[1] + 0.01, hw * 0.9);
      if (g > p[1] - step - 0.02) { p[1] = g; v[1] = 0; B.ground = true; B.gy = g; B.gmat = lastGroundMat; }
    }
    if (B.ground) B.jumped = false;
    const wy = waterAt(p[0], p[2]);
    B.water = wy > p[1] ? wy - p[1] : 0;
    if (p[1] < -30) { p[1] = 2; v[1] = 0; }
  }
  // can a body of height h stand at p?
  function fits(p, hw, h) { return !overlaps(p[0] - hw, p[1] + 0.01, p[2] - hw, p[0] + hw, p[1] + h, p[2] + hw, MOVEMASK); }
  // ledge for vaulting: the top of the obstacle ahead if it is between lo and hi above the feet and there is room on top
  function ledge(p, dirx, dirz, hw, lo, hi, reach = 0.7) {
    const x = p[0] + dirx * (hw + reach * 0.5), z = p[2] + dirz * (hw + reach * 0.5);
    gather(x - 0.12, p[1] + lo, z - 0.12, x + 0.12, p[1] + hi, z + 0.12, SOLID);
    if (!near.length) return null;
    let top = -1e9; for (const b of near) top = Math.max(top, Y1[b]);
    if (top > p[1] + hi || top < p[1] + lo) return null;
    // room above the ledge for a crouched body
    const tx = p[0] + dirx * (hw + reach), tz = p[2] + dirz * (hw + reach);
    if (overlaps(tx - hw * 0.8, top + 0.02, tz - hw * 0.8, tx + hw * 0.8, top + 1.0, tz + hw * 0.8)) return null;
    return top;
  }

  // ------------------------------------------------ point bodies (grenades, shells, ragdoll points)
  // moves a point with radius r; reflects on hit. returns the hit normal y (or null)
  function bounce(P, V, dt, r = 0.05, rest = 0.35, fric = 0.7) {
    const sp = Math.hypot(V[0], V[1], V[2]); if (sp < 1e-5) return null;
    const dx = V[0] / sp, dy = V[1] / sp, dz = V[2] / sp, d = sp * dt;
    const t = ray(P[0], P[1], P[2], dx, dy, dz, d + r, SOLID | SHOT, tmpHit);
    if (t < 0) { P[0] += V[0] * dt; P[1] += V[1] * dt; P[2] += V[2] * dt; return null; }
    const nn = tmpHit.n, tt = Math.max(0, t - r);
    P[0] += dx * tt + nn[0] * 0.002; P[1] += dy * tt + nn[1] * 0.002; P[2] += dz * tt + nn[2] * 0.002;
    const vn = V[0] * nn[0] + V[1] * nn[1] + V[2] * nn[2];
    V[0] = (V[0] - nn[0] * vn) * fric - nn[0] * vn * rest;
    V[1] = (V[1] - nn[1] * vn) * fric - nn[1] * vn * rest;
    V[2] = (V[2] - nn[2] * vn) * fric - nn[2] * vn * rest;
    lastBounceMat = tmpHit.mat;
    return nn[1];
  }
  let lastBounceMat = 0;

  reset();
  return {
    SOLID, SHOT, SIGHT, CLIP, THIN, NOWALK, GLASS, BLOCK, MATS, M, RES, G,
    reset, add, addOriented, addTurned, addWater, build, gather, overlaps, ray, rayAll, clear, groundAt, waterAt, move, fits, ledge, bounce, hit, water, tags,
    get count() { return n; }, get lastGroundMat() { return lastGroundMat; }, get lastBounceMat() { return lastBounceMat; },
    box(b) { return { mn: [X0[b], Y0[b], Z0[b]], mx: [X1[b], Y1[b], Z1[b]], f: FL[b], m: MATS[MT[b]], tag: tags[b] }; },
    raw: () => ({ X0, Y0, Z0, X1, Y1, Z1, FL, MT, n }),
  };
})();
