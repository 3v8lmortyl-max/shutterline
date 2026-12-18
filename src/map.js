// ---------- Saltworks: an abandoned coastal salt plant, mirrored across x = 0 ----------
// Blue spawns in the west garage, red in the east. Lanes: north brine ponds, middle wash hall, south truck yard.
const MAP = (() => {
  const C = PROP.C;
  const BOUNDS = { mn: [-42.4, -3.5, -32.6], mx: [42.4, 12, 32.4] };
  const PONDS = [[-31, -29.2, -17.5, -19.8], [17.5, -29.2, 31, -19.8], [-10.5, -30.2, 10.5, -24.4]];
  const POND_FLOOR = -0.45, POND_WATER = -0.12;

  function makeCtx() {
    const ctx = {
      lm: new GEO.Builder(true, 8192), cut: new GEO.Builder(true), gnd: new GEO.Builder(true), wat: new GEO.Builder(true),
      obj: new GEO.Builder(false, 8192), sea: new GEO.Builder(false), sky: new GEO.Builder(true), far: new GEO.Builder(false, 4096),
      // rep: lightmapped stand-ins for props that the HD pack's scans replace; scan: where the scans go (see scan.js)
      rep: new GEO.Builder(true, 4096), scan: [],
      W, lamps: [], rooms: [], decals: [], mm: [], cps: [], spawns: { blue: [], red: [] }, tf: null, stack: [],
    };
    const placed = () => [ctx.lm, ctx.cut, ctx.obj, ctx.rep];
    ctx.at = (x, y, z, yaw = 0) => {
      const M = M4.trs(new Float32Array(16), x, y, z, yaw);
      for (const b of placed()) b.push(M);
      ctx.stack.push(ctx.tf); ctx.tf = { x, y, z, yaw, c: Math.cos(yaw), s: Math.sin(yaw) };
    };
    ctx.end = () => { for (const b of placed()) b.pop(); ctx.tf = ctx.stack.pop(); };
    ctx.col = (x0, y0, z0, x1, y1, z1, mat, flags, tag) => {
      const t = ctx.tf;
      if (!t) return W.add(x0, y0, z0, x1, y1, z1, mat, flags, tag);
      let ax = 1e9, az = 1e9, bx = -1e9, bz = -1e9;
      for (const [lx, lz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
        const wx = t.x + t.c * lx + t.s * lz, wz = t.z - t.s * lx + t.c * lz;
        ax = Math.min(ax, wx); az = Math.min(az, wz); bx = Math.max(bx, wx); bz = Math.max(bz, wz);
      }
      // rotated by a non-right angle: shrink the bounding box toward the true footprint
      const q = Math.abs(Math.sin(2 * t.yaw));
      if (q > 0.05) { const kx = (bx - ax) * 0.07 * q, kz = (bz - az) * 0.07 * q; ax += kx; bx -= kx; az += kz; bz -= kz; }
      return W.add(ax, t.y + y0, az, bx, t.y + y1, bz, mat, flags, tag);
    };
    // a scanned prop (cell id from hd/props/pack.json) at a local point, like ctx.col; o: pitch, roll, s (scale), tint
    ctx.dress = (m, x, y, z, yaw = 0, o = {}) => {
      const t = ctx.tf, P = { m, p: [x, y, z], yaw, pitch: o.pitch || 0, roll: o.roll || 0, s: o.s || 1, tint: o.tint || null, noContact: !!o.noContact };
      if (t) { P.p = [t.x + t.c * x + t.s * z, t.y + y, t.z - t.s * x + t.c * z]; P.yaw += t.yaw; }
      ctx.scan.push(P);
    };
    ctx.lamp = (x, y, z, c, r, room = -1) => ctx.lamps.push({ p: [x, y, z], c, r, room });
    ctx.room = (x0, y0, z0, x1, y1, z1, fill, name) => { ctx.rooms.push({ mn: [x0, y0, z0], mx: [x1, y1, z1], fill, name }); return ctx.rooms.length - 1; };
    ctx.decal = (x, y, z, n, cell, s, col = [1, 1, 1], a = 1, rot = 0) => {
      const t = Math.abs(n[1]) > 0.9 ? [Math.cos(rot), 0, Math.sin(rot)] : [n[2], 0, -n[0]];
      const uv = TG.SPR(cell);
      ctx.decals.push({ p: [x, y, z], n, t, s, u0: uv[0], v0: uv[1], u1: uv[2], v1: uv[3], r: col[0], g: col[1], b: col[2], a, sy: 1 });
    };
    ctx.mmRect = (x0, z0, x1, z1, k = 'b') => ctx.mm.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), k]);
    return ctx;
  }

  // ------------------------------------------------ ground, ponds, perimeter (built once)
  function ground(ctx) {
    const g = ctx.gnd;
    const zones = [
      { r: [-42.4, -32.6, 42.4, -10], mat: 'dirt', tint: [0.95, 0.92, 0.88] },
      { r: [-42.4, -10, 42.4, 10], mat: 'concrete', tint: [1, 1, 1] },
      { r: [-42.4, 10, 42.4, 32.4], mat: 'asphalt', tint: [1, 1, 1] },
    ];
    for (const zn of zones) {
      let rects = [zn.r];
      for (const p of PONDS) rects = GEO.rectSub(rects, p);
      for (const [x0, z0, x1, z1] of rects) {
        g.mat(zn.mat, zn.tint);
        PROP.qd(g, [[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]], [0, 1, 0]);
        W.add(x0, -1, z0, x1, 0, z1, zn.mat === 'dirt' ? 'dirt' : zn.mat === 'asphalt' ? 'asphalt' : 'concrete', W.BLOCK, 'ground');
      }
    }
    // ponds: sunken floors, concrete sides, rims and brine
    for (const [x0, z0, x1, z1] of PONDS) {
      g.mat('dirt', [0.55, 0.5, 0.48]);
      PROP.qd(g, [[x0, POND_FLOOR, z0], [x1, POND_FLOOR, z0], [x1, POND_FLOOR, z1], [x0, POND_FLOOR, z1]], [0, 1, 0]);
      W.add(x0, POND_FLOOR - 1, z0, x1, POND_FLOOR, z1, 'dirt', W.BLOCK, 'pond');
      g.mat('concrete', [0.75, 0.73, 0.7]);
      PROP.qd(g, [[x0, POND_FLOOR, z0], [x1, POND_FLOOR, z0], [x1, 0, z0], [x0, 0, z0]], [0, 0, 1]);
      PROP.qd(g, [[x0, POND_FLOOR, z1], [x1, POND_FLOOR, z1], [x1, 0, z1], [x0, 0, z1]], [0, 0, -1]);
      PROP.qd(g, [[x0, POND_FLOOR, z0], [x0, POND_FLOOR, z1], [x0, 0, z1], [x0, 0, z0]], [1, 0, 0]);
      PROP.qd(g, [[x1, POND_FLOOR, z0], [x1, POND_FLOOR, z1], [x1, 0, z1], [x1, 0, z0]], [-1, 0, 0]);
      // rim curb (walkable step)
      const lm = ctx.lm; lm.mat('concrete', [0.85, 0.83, 0.8]);
      const rw = 0.35, rh = 0.14;
      lm.box(x0 - rw, 0, z0 - rw, x1 + rw, rh, z0, 4); lm.box(x0 - rw, 0, z1, x1 + rw, rh, z1 + rw, 4);
      lm.box(x0 - rw, 0, z0, x0, rh, z1, 4); lm.box(x1, 0, z0, x1 + rw, rh, z1, 4);
      W.add(x0 - rw, 0, z0 - rw, x1 + rw, rh, z0, 'concrete'); W.add(x0 - rw, 0, z1, x1 + rw, rh, z1 + rw, 'concrete');
      W.add(x0 - rw, 0, z0, x0, rh, z1, 'concrete'); W.add(x1, 0, z0, x1 + rw, rh, z1, 'concrete');
      // brine surface
      const w = ctx.wat; w.mat('water');
      PROP.qd(w, [[x0, POND_WATER, z0], [x1, POND_WATER, z0], [x1, POND_WATER, z1], [x0, POND_WATER, z1]], [0, 1, 0]);
      W.addWater(x0, z0, x1, z1, POND_WATER);
      W.add(x0, POND_WATER - 0.02, z0, x1, POND_WATER, z1, 'water', W.SHOT, 'brine');
      // salt crust decals near the edges
      const r = RNG(Math.round(x0 * 13 + z0));
      for (let k = 0; k < 10; k++) ctx.decal(r.r(x0 - 1.5, x1 + 1.5), 0.0, r.pick([z0 - r.r(0.5, 1.6), z1 + r.r(0.5, 1.6)]), [0, 1, 0], TG.D.salt, r.r(0.8, 1.8), [1, 1, 1], 0.7, r.r(0, TAU));
    }
    // kerbs where the dirt meets the concrete apron (outside the hall)
    const lm = ctx.lm; lm.mat('concrete', [0.8, 0.8, 0.78]);
    for (const s of [-1, 1]) for (const zz of [-10, 10]) {
      const x0 = s < 0 ? -33 : 20, x1 = s < 0 ? -20 : 33;
      lm.box(x0, 0, zz - 0.15, x1, 0.12, zz + 0.15, 4);
      W.add(x0, 0, zz - 0.15, x1, 0.12, zz + 0.15, 'concrete');
    }
  }
  function perimeter(ctx) {
    const lm = ctx.lm;
    // north sea wall and quay face
    PROP.wall(ctx, 'x', -32.3, 0.6, -42.4, 42.4, 0, 1.15, [], { mat: 'concrete', tint: [0.82, 0.8, 0.76] });
    ctx.far.mat('concreteWall', [0.6, 0.58, 0.55]);
    PROP.qd(ctx.far, [[-300, -3.2, -32.6], [300, -3.2, -32.6], [300, 0, -32.6], [-300, 0, -32.6]], [0, 0, -1]);
    W.add(-42.4, 1.15, -32.6, 42.4, 7, -32, 'concrete', W.CLIP, 'clip');
    // south and side boundary walls (precast panels, wire on top)
    const panel = { mat: 'concreteWall', tint: [0.88, 0.86, 0.82], coping: true };
    PROP.wall(ctx, 'x', 32.2, 0.35, -42.4, 42.4, 0, 3.0, [], panel);
    for (const s of [-1, 1]) PROP.wall(ctx, 'z', s * 42.2, 0.35, -32, 32.4, 0, 3.0, [], panel);
    W.add(-42.4, 3.0, 32.0, 42.4, 7, 32.4, 'concrete', W.CLIP); W.add(-42.4, 3.0, -32.6, -42, 7, 32.4, 'concrete', W.CLIP); W.add(42, 3.0, -32.6, 42.4, 7, 32.4, 'concrete', W.CLIP);
    const ob = ctx.obj; ob.mat('galv', [0.55, 0.55, 0.55]);
    const coil = (a, c) => {
      const len = Math.hypot(c[0] - a[0], c[2] - a[2]), steps = Math.round(len * 6), pts = [];
      const nx = (c[2] - a[2]) / len, nz = -(c[0] - a[0]) / len;
      for (let k = 0; k <= steps; k++) { const t = k / steps, ang = t * len * 8; pts.push([lerp(a[0], c[0], t) + nx * Math.cos(ang) * 0.2, a[1] + 0.22 + Math.sin(ang) * 0.2, lerp(a[2], c[2], t) + nz * Math.cos(ang) * 0.2]); }
      ob.tube(pts, 0.006, 3);
    };
    for (let x = -42; x < 42; x += 12) coil([x, 3.0, 32.2], [Math.min(42, x + 12), 3.0, 32.2]);
    for (const s of [-1, 1]) for (let z = -32; z < 32; z += 12) coil([s * 42.2, 3.0, z], [s * 42.2, 3.0, Math.min(32.2, z + 12)]);
    // panel joints
    lm.mat('concrete', [0.7, 0.68, 0.64]);
    for (let x = -40; x <= 40; x += 4) lm.box(x - 0.08, 0, 32.0, x + 0.08, 3.05, 32.05, 4 | 32);
    for (const s of [-1, 1]) for (let z = -28; z <= 28; z += 4) { const xx = s * 42.0; lm.box(Math.min(xx, xx - s * 0.05), 0, z - 0.08, Math.max(xx, xx - s * 0.05), 3.05, z + 0.08, 4); }
    // bollards and mooring posts on the quay
    for (let x = -36; x <= 36; x += 12) {
      ob.mat('paint', [0.15, 0.15, 0.15]).pushT(x, 1.15, -32.3).lathe([[0.16, 0], [0.13, 0.25], [0.2, 0.32], [0.001, 0.34]], 10).pop();
    }
    // the sea, out to the horizon
    const sea = ctx.sea; sea.mat('water');
    PROP.qd(sea, [[-900, -3.0, -900], [900, -3.0, -900], [900, -3.0, -32.6], [-900, -3.0, -32.6]], [0, 1, 0]);
    // sky reference texel for the sea's ambient
    ctx.sky.mat('plain'); PROP.qd(ctx.sky, [[0, 60, 0], [1, 60, 0], [1, 60, 1], [0, 60, 1]], [0, 1, 0]);
  }

  // ------------------------------------------------ one half of the map (m = 1 west/blue, m = -1 east/red)
  function half(ctx, m) {
    const X = x => m * x, Yw = y => m * y;
    const xr = (a, b) => (m > 0 ? [a, b] : [-b, -a]);
    // props symmetric across their local x mirror with yaw -> -yaw; containers (long along local x) with yaw -> pi - yaw
    const P = (fn, x, y, z, yaw, ...rest) => PROP[fn](ctx, X(x), y, z, fn === 'container' && m < 0 ? PI - yaw : Yw(yaw), ...rest);
    const wallZ = (x, t, z0, z1, y0, y1, holes, o) => PROP.wall(ctx, 'z', X(x), t, z0, z1, y0, y1, holes, o);
    const wallX = (z, t, x0, x1, y0, y1, holes = [], o) => { const [a, b] = xr(x0, x1); return PROP.wall(ctx, 'x', z, t, a, b, y0, y1, holes.map(h => [...xr(h[0], h[1]), h[2], h[3], h[4]]), o); };
    const slab = (x0, z0, x1, z1, y0, y1, holes = [], o) => { const [a, b] = xr(x0, x1); return PROP.slab(ctx, a, z0, b, z1, y0, y1, holes.map(h => { const [p, q] = xr(h[0], h[2]); return [p, h[1], q, h[3]]; }), o); };
    const col = (x0, y0, z0, x1, y1, z1, mat, fl, tag) => { const [a, b] = xr(x0, x1); W.add(a, y0, z0, b, y1, z1, mat, fl, tag); };
    const room = (x0, y0, z0, x1, y1, z1, fill, name) => { const [a, b] = xr(x0, x1); return ctx.room(a, y0, z0, b, y1, z1, fill, name); };
    const mm = (x0, z0, x1, z1, k) => { const [a, b] = xr(x0, x1); ctx.mmRect(a, z0, b, z1, k); };
    const team = m > 0 ? 'blue' : 'red', tcol = m > 0 ? C.teamB : C.teamR;
    const lm = ctx.lm, ob = ctx.obj;

    // ---- spawn garage
    const gx0 = -41.3, gx1 = -33.0;
    const gw = { mat: 'brick', tint: [0.9, 0.85, 0.8] };
    wallZ(-41.15, 0.3, -7.7, 7.7, 0, 5, [], { ...gw, noEnds: true });
    wallZ(-33.15, 0.3, -7.7, 7.7, 0, 5, [[-3, 3, 0, 4.2, 'open']], { ...gw, noEnds: true });
    wallX(-7.85, 0.3, gx0, gx1, 0, 5, [[-39.4, -37.0, 0, 2.5], [-35.6, -34.2, 2.6, 3.6]], gw);
    wallX(7.85, 0.3, gx0, gx1, 0, 5, [[-39.4, -37.0, 0, 2.5], [-35.6, -34.2, 2.6, 3.6]], gw);
    slab(gx0 - 0.1, -8.1, gx1 + 0.1, 8.1, 5.0, 5.3, [[-38.5, -2, -35.8, 2]], { top: 'plate', bot: 'concrete', edge: 'concrete', tint: [0.8, 0.8, 0.78], botTint: [0.85, 0.85, 0.85] });
    // team coloured door surround, shutter housing, painted floor stripes
    lm.mat('paint', tcol);
    const fx = X(-33.0) + (m > 0 ? 0 : 0);
    const fa = m > 0 ? [fx, fx + 0.06] : [fx - 0.06, fx];
    lm.box(fa[0], 0, -3.25, fa[1], 4.45, -3.0); lm.box(fa[0], 0, 3.0, fa[1], 4.45, 3.25); lm.box(fa[0], 4.2, -3.25, fa[1], 4.45, 3.25);
    lm.mat('paint', [0.35, 0.36, 0.36]); { const [a, b] = xr(-33.9, -33.3); lm.box(a, 4.2, -3.2, b, 4.9, 3.2); }
    ob.mat('container', [0.6, 0.6, 0.58]); { const [a, b] = xr(-33.35, -33.3); ob.box(a, 3.85, -2.95, b, 4.2, 2.95); }
    P('sign', -32.97, 4.55, 0, -PI / 2, m > 0 ? 'signBlue' : 'signRed', 2.6, 0.62);
    ctx.decal(X(-36.5), 0, 0, [0, 1, 0], TG.D.oil, 1.4, [1, 1, 1], 0.8, 0.7);
    ctx.decal(X(-38.6), 0, -4.1, [0, 1, 0], TG.D.oil, 0.8, [1, 1, 1], 0.7, 2.0);
    ctx.decal(X(-34.6), 0, 5.0, [0, 1, 0], TG.D.tyre, 1.6, [1, 1, 1], 0.5, 0.1);
    // interior
    P('lockers', -40.8, 0, -6.2, -PI / 2, 4);
    P('lockers', -40.8, 0, 6.2, -PI / 2, 4);
    P('bench', -35.2, 0, -7.25, PI, { w: 2.2, tools: true, vice: true });
    P('cabinet', -34.0, 0, 7.45, 0, { w: 0.8, h: 1.7, d: 0.4, tint: [0.5, 0.52, 0.5], sign: true });
    P('gasBottles', -40.7, 0, 2.4, -PI / 2);
    P('tires', -34.2, 0, -6.6, 0, 3);
    const groom = room(-41.0, 0, -7.7, -33.3, 5.0, 7.7, [0.12, 0.11, 0.1], team + ' garage');
    for (const zz of [-4.2, 0, 4.2]) P('fluoro', -37.2, 4.95, zz, PI / 2, groom, { r: 8 });
    // spawn points
    // everyone starts facing a point just outside the shutter door, not the garage wall
    const sp = (x, z) => { const dx = X(-32) - X(x), dz = -z * 0.9; ctx.spawns[team].push({ p: [X(x), 0, z], yaw: Math.atan2(-dx, -dz) }); };
    for (const zz of [-5.4, -1.8, 1.8, 5.4]) sp(-39.2, zz);
    sp(-35.4, -5.2); sp(-35.4, 5.2);
    mm(gx0, -8, gx1, 8, team === 'blue' ? 'B' : 'R');

    // ---- west plaza between the garage and the hall
    // a row of T-walls across the shutter door: the wash hall's west door lines up with the garage door, so without
    // it a player in the hall could see (and shoot) straight into the spawn. The exits now turn north or south.
    for (const zz of [-2.3, 0, 2.3]) P('tWall', -29.0, 0, zz, PI / 2, 2.3);
    P('jersey', -24.6, 0, 6.2, PI / 2, 3.0);
    P('jersey', -25.5, 0, -6.4, 0, 3.0);
    P('palletStack', -30.2, 0, 5.0, 0.1, 4);
    P('crate', -26.6, 0, -8.6, 0, 1.4, 1.2, 1.1);
    P('crate', -26.6, 1.2, -8.6, 0.25, 1.0, 0.8, 0.9, { ply: true });
    P('dumpster', -22.4, 0, -8.6, 0);
    P('forklift', -31.6, 0, -6.4, PI / 2);
    P('bigBag', -22.6, 0, 8.4, 0); P('bigBag', -21.5, 0, 8.4, 0.1); P('bigBag', -22.05, 1.05, 8.4, 0.05);
    P('barrel', -30.6, 0, 8.9, 0, { tint: C.blue }); P('barrel', -31.25, 0, 8.6, 0, { tint: C.oxide }); P('barrel', -30.9, 0, 9.4, 0, { tint: C.blue });
    PROP.lampPost(ctx, X(-29.0), -9.1, 7, m > 0 ? -PI / 2 : PI / 2);
    PROP.lampPost(ctx, X(-29.0), 9.1, 7, m > 0 ? -PI / 2 : PI / 2);
    ctx.decal(X(-27.5), 0, 1.5, [0, 1, 0], TG.D.oil, 2.2, [1, 1, 1], 0.55, 1.1);
    ctx.decal(X(-24.0), 0, -3.0, [0, 1, 0], TG.D.crack, 2.6, [1, 1, 1], 0.8, 0.3);
    ctx.decal(X(-30.0), 0, -2.5, [0, 1, 0], TG.D.grime, 3.0, [1, 1, 1], 0.6, 0.9);

    // ---- wash hall: end wall, columns, stairs, landings, floor props
    const hw = { mat: 'corrugated', tint: [0.58, 0.64, 0.66], noTop: true };
    wallZ(-19.85, 0.3, -9.7, 9.7, 1.0, 9, [[-3.2, 3.2, 1.0, 5.2], [6.0, 7.3, 1.0, 2.5]], { ...hw, noEnds: true, floor: 0 });
    wallZ(-19.85, 0.32, -9.7, 9.7, 0, 1.0, [[-3.2, 3.2, 0, 1.0], [6.0, 7.3, 0, 1.0]], { mat: 'concrete', tint: [0.75, 0.74, 0.72], noEnds: true });
    lm.mat('paint', [0.85, 0.75, 0.15]); { const [a, b] = xr(-20.06, -19.98); lm.box(a, 0, -3.45, b, 5.4, -3.2, 4); lm.box(a, 0, 3.2, b, 5.4, 3.45, 4); }
    lm.mat('paint', [0.35, 0.36, 0.36]); { const [a, b] = xr(-19.7, -19.1); lm.box(a, 5.2, -3.4, b, 5.9, 3.4); }
    for (const xx of [-16, -11, -6]) for (const zz of [-6.25, 6.25]) PROP.column(ctx, X(xx), zz, 0, 9, { tint: [0.2, 0.32, 0.55] });
    // north mezzanine stairs: up toward the west end, landing onto the deck
    PROP.stairs(ctx, 'x', X(-8.0), X(-14.0), -5.3, 1.2, 0, 4.0, { tint: C.grey });
    slab(-15.4, -6.0, -13.95, -4.7, 3.8, 4.0, [], { mat: 'tread', tint: C.grey, edge: 'paint' });
    // south mezzanine stairs: up toward the centre
    PROP.stairs(ctx, 'x', X(-15.0), X(-9.0), 5.3, 1.2, 0, 4.0, { tint: C.grey });
    slab(-9.05, 4.7, -7.6, 6.0, 3.8, 4.0, [], { mat: 'tread', tint: C.grey, edge: 'paint' });
    // railings along the mezzanine edges with gaps for the landings and the bridge
    PROP.railing(ctx, [[X(-19.7), -6.0], [X(-15.4), -6.0]], 4.0);
    PROP.railing(ctx, [[X(-13.95), -6.0], [X(-1.0), -6.0]], 4.0);
    PROP.railing(ctx, [[X(-19.7), 6.0], [X(-9.05), 6.0]], 4.0);
    PROP.railing(ctx, [[X(-7.6), 6.0], [X(-1.0), 6.0]], 4.0);
    PROP.railing(ctx, [[X(-15.4), -4.7], [X(-13.95), -4.7]], 4.0);
    PROP.railing(ctx, [[X(-9.05), 4.7], [X(-7.6), 4.7]], 4.0);
    PROP.railing(ctx, [[X(-15.4), -6.0], [X(-15.4), -4.7]], 4.0);
    PROP.railing(ctx, [[X(-7.6), 4.7], [X(-7.6), 6.0]], 4.0);
    // conveyors and the hopper
    { const [a, b] = xr(-17.5, -7.5); PROP.conveyor(ctx, a, b, -2.6, 1.0); }
    { const [a, b] = xr(-16.5, -6.5); PROP.conveyor(ctx, a, b, 2.6, 1.0, { tint: C.orange }); }
    PROP.hopper(ctx, X(-12.0), 0);
    PROP.heap(ctx, X(-12.0), 0.0, 1.2, 0.45, 7 + m);
    PROP.heap(ctx, X(-8.6), -1.1, 1.4, 0.5, 9 + m);
    P('bigBag', -5.2, 0, -4.4, 0); P('bigBag', -5.2, 1.05, -4.4, 0.08); P('bigBag', -6.25, 0, -4.4, 0.05);
    P('crate', -4.6, 0, 4.2, 0.12, 1.3, 1.1, 1.0, { ply: true });
    P('palletStack', -17.6, 0, -4.4, 0, 6);
    P('barrel', -18.7, 0, 4.4, 0, { tint: C.green }); P('barrel', -18.9, 0, 3.75, 0, { tint: C.green }); P('barrel', -18.3, 0, 3.9, 0, { tint: C.oxide });
    P('cabinet', -9.0, 0, -9.45, PI, { w: 1.2, h: 2.0, d: 0.45, sign: true }); P('cabinet', -10.3, 0, -9.45, PI, { w: 1.0, h: 2.0, d: 0.45 });
    P('cabinet', -13.5, 0, 9.45, 0, { w: 1.2, h: 2.0, d: 0.45, tint: [0.62, 0.6, 0.52] });
    P('sign', -19.69, 2.2, -5.0, -PI / 2, 'signHall', 1.1, 1.1);
    P('sign', -14.6, 1.6, 9.69, 0, 'signHazard', 0.9, 0.9);
    // lamps
    const hroom = 0; // hall room is index 0 (created in centre(), before the halves)
    for (const xx of [-16, -11, -6]) for (const zz of [-2.6, 2.6]) P('fluoro', xx, 7.6, zz, 0, hroom, { hang: 1.4, r: 10 });
    for (const xx of [-16, -10, -4]) for (const zz of [-8.0, 8.0]) P('fluoro', xx, 3.72, zz, 0, hroom, { r: 7 });
    for (const xx of [-16, -10, -4]) for (const zz of [-8.0, 8.0]) P('fluoro', xx, 8.6, zz, 0, hroom, { r: 7, hang: 0.4 });
    ctx.decal(X(-12.0), 0, -0.2, [0, 1, 0], TG.D.salt, 3.5, [1, 1, 1], 0.6, 0.4);
    ctx.decal(X(-15.0), 0, 0.5, [0, 1, 0], TG.D.oil, 2.0, [1, 1, 1], 0.5, 1.4);
    ctx.decal(X(-7.0), 0, 3.6, [0, 1, 0], TG.D.grime, 3.5, [1, 1, 1], 0.5, 2.4);
    ctx.decal(X(-9.5), 0, -5.0, [0, 1, 0], TG.D.crack, 3.0, [1, 1, 1], 0.7, 0.9);

    // ---- building fixtures (round 5): gutters, downpipes, lights, vents, a roof ladder, cable trays (all visual)
    // garage: gutter along the plaza eave, downpipes at its corners, lights either side of the shutter
    PROP.gutter(ctx, [X(-32.9), -8.1], [X(-32.9), 8.1], 5.28, [m, 0], { face: [0.1, 0.3] });
    for (const zz of [-7.55, 7.55]) PROP.downpipe(ctx, X(-33.0), zz, 5.2, 0, [m, 0]);
    for (const zz of [-3.75, 3.75]) { PROP.wallLight(ctx, X(-32.99), 3.85, zz, Yw(-PI / 2)); PROP.conduit(ctx, [[X(-33.0), 4.0, zz], [X(-33.0), 5.0, zz]], [m, 0]); }
    PROP.flashing(ctx, [X(-41.4), -8.1], [X(-41.4), 8.1], 5.3, [-m, 0]);
    for (const s of [-1, 1]) PROP.flashing(ctx, [X(-41.4), s * 8.1], [X(-32.9), s * 8.1], 5.3, [0, s]);
    PROP.vent(ctx, X(-41.31), 3.9, -3.0, Yw(PI / 2), 0.7, 0.5);
    for (const s of [-1, 1]) PROP.fixture(ctx, 'secLight', X(-38.2), 2.62, s * 8.0, [0, s]);
    PROP.fixture(ctx, 'camera', X(-33.0), 4.35, -7.35, [m, 0]);
    PROP.fixture(ctx, 'powerBox', X(-41.0), 1.25, 0.0, [m, 0]);
    PROP.fixture(ctx, 'hydrant', X(-31.5), 0, -9.55, [0, 1]);
    // wash hall west end: pack lights over the doors, high vents, a caged ladder to the roof, a cable tray inside
    for (const zz of [-2.4, 2.4]) { PROP.wallLight(ctx, X(-20.03), 5.75, zz, Yw(PI / 2)); PROP.conduit(ctx, [[X(-20.0), 5.9, zz], [X(-20.0), 8.85, zz]], [-m, 0]); }
    PROP.conduit(ctx, [[X(-20.0), 3.17, 6.65], [X(-20.0), 3.6, 6.65], [X(-20.0), 3.6, 5.6], [X(-20.0), 8.85, 5.6]], [-m, 0]);
    PROP.flashing(ctx, [X(-20.1), -10.1], [X(-20.1), 10.1], 9.25, [-m, 0], { drop: 0.3 });
    PROP.fixture(ctx, 'secLight', X(-20.0), 2.62, 6.65, [-m, 0]);
    PROP.fixture(ctx, 'alarm', X(-20.0), 3.3, -4.05, [-m, 0]);
    PROP.fixture(ctx, 'camera', X(-20.0), 8.0, -9.2, [-m, 0]);
    for (const zz of [-6.2, 6.2]) PROP.vent(ctx, X(-20.03), 7.4, zz, Yw(PI / 2), 0.9, 0.6);
    PROP.ladderUp(ctx, X(-20.0), 8.75, 0, 9.25, Yw(PI / 2));
    PROP.cableTray(ctx, [X(-19.7), -9.4], [X(-19.7), -3.8], 3.05, [m, 0]);
    // pump-side sluice hut: gutter over its door, a downpipe
    PROP.gutter(ctx, [X(-15.75), -24.75], [X(-12.85), -24.75], 2.76, [0, 1], { face: [0.25, 0.2] });
    PROP.downpipe(ctx, X(-15.25), -25.0, 2.7, 0, [0, 1]);
    // west flank shed: a gutter and a downpipe off its roof
    PROP.gutter(ctx, [X(-41.8), -23.8], [X(-37.6), -23.8], 2.88, [0, 1], { face: [0.2, 0.15] });
    PROP.downpipe(ctx, X(-38.2), -24.0, 2.8, 0, [0, 1], { r: 0.035 });

    // ---- north lane (brine ponds)
    // sluice hut
    const hut = { mat: 'plaster', tint: [0.82, 0.78, 0.7] };
    wallZ(-15.45, 0.25, -27.6, -25.0, 0, 2.6, [[-26.8, -25.8, 1.0, 1.9]], hut);
    wallZ(-13.15, 0.25, -27.6, -25.0, 0, 2.6, [[-26.8, -25.8, 1.0, 1.9]], hut);
    wallX(-27.45, 0.25, -15.45, -13.15, 0, 2.6, [[-14.8, -13.8, 1.0, 1.9]], { ...hut, noEnds: true });
    wallX(-25.15, 0.25, -15.45, -13.15, 0, 2.6, [[-14.75, -13.85, 0, 2.15]], { ...hut, noEnds: true });
    slab(-15.75, -27.85, -12.85, -24.75, 2.6, 2.78, [], { top: 'plate', bot: 'plaster', edge: 'paint', tint: [0.6, 0.6, 0.58] });
    const sroom = room(-15.3, 0, -27.45, -13.3, 2.6, -25.3, [0.1, 0.1, 0.09], 'sluice hut');
    P('bulkhead', -14.3, 2.3, -27.3, PI, sroom, { r: 4, c: [1.2, 1.0, 0.7] });
    P('desk', -14.3, 0, -26.9, PI, { monitor: false });
    mm(-15.6, -27.6, -13.0, -25.0);
    // pipes, barriers and bags
    PROP.pipeRack(ctx, ...xr(-30.0, -21.0), -15.0, 1.1);
    P('jersey', -19.0, 0, -17.2, PI / 2, 3.0);
    P('jersey', -26.2, 0, -17.6, 0, 3.0);
    P('jersey', -12.6, 0, -22.8, PI / 2, 3.0);
    P('bigBag', -36.0, 0, -26.6, 0); P('bigBag', -36.0, 0, -25.5, 0.06); P('bigBag', -36.0, 1.05, -26.05, 0.1);
    P('sandbags', -22.8, 0, -18.4, 0, 2.6, 3);
    P('sandbags', -10.6, 0, -15.6, PI / 2, 2.2, 3);
    P('crate', -16.4, 0, -21.4, 0.3, 1.2, 1.0, 1.0);
    // west flank: shed, pickup, tyres, drums
    const shed = { mat: 'corrugated', tint: [0.55, 0.5, 0.42] };
    wallZ(-41.6, 0.15, -29.2, -24.0, 0, 2.8, [], shed);
    wallX(-29.15, 0.15, -41.6, -38.0, 0, 2.8, [], shed);
    wallX(-24.05, 0.15, -41.6, -38.0, 0, 2.8, [], shed);
    slab(-41.8, -29.4, -37.6, -23.8, 2.8, 2.9, [], { top: 'corrugated', bot: 'corrugated', edge: 'paint', tint: [0.5, 0.46, 0.4] });
    P('pallet', -40.4, 0, -27.8, 0.2); P('barrel', -40.6, 0, -25.4, 0, { tint: C.oxide }); P('barrel', -40.0, 0, -25.0, 0, { tint: C.yellow });
    room(-41.5, 0, -29.1, -38.0, 2.8, -24.1, [0.14, 0.13, 0.11], 'shed');
    mm(-41.6, -29.2, -38.0, -24.0);
    P('pickup', -36.6, 0, -19.6, 0.0, { tint: m > 0 ? C.cream : [0.5, 0.55, 0.6] });
    P('tires', -40.6, 0, -14.2, 0, 4); P('tires', -39.8, 0, -13.6, 0, 2);
    P('barrel', -40.8, 0, -30.6, 0, { tint: C.blue }); P('barrel', -40.2, 0, -31.0, 0, { tint: C.blue });
    PROP.lampPost(ctx, X(-33.0), -11.0, 7, m > 0 ? -PI / 2 : PI / 2);
    PROP.lampPost(ctx, X(-24.0), -31.4, 7, PI);
    PROP.weeds(ctx, X(-33.5), -16.5, 2.2, 18, 11 + m);
    PROP.weeds(ctx, X(-27.0), -31.2, 1.6, 12, 21 + m);
    PROP.weeds(ctx, X(-41.0), -21.0, 1.5, 10, 31 + m);
    P('sign', -24.0, 0.4, -19.2, PI, 'signPond', 1.0, 1.0);
    ob.mat('galv'); ob.tube([[X(-24.4), 0, -19.18], [X(-24.4), 1.4, -19.18]], 0.03, 5); ob.tube([[X(-23.6), 0, -19.18], [X(-23.6), 1.4, -19.18]], 0.03, 5);
    // pipes from the pump house to the pond
    PROP.pipe(ctx, [[X(-3.7), 0.6, -20.5], [X(-16.8), 0.6, -20.5], [X(-17.3), -0.1, -20.5]], 0.16, { tint: [0.4, 0.45, 0.48], col: true });
    ctx.decal(X(-34.5), 0, -21.0, [0, 1, 0], TG.D.tyre, 2.2, [1, 1, 1], 0.4, 0.05);

    // ---- south lane (truck yard)
    P('container', -27.0, 0, 29.0, 0, { tint: m > 0 ? C.blue : C.green });
    P('container', -27.2, 2.59, 29.0, 0, { tint: m > 0 ? C.red : C.orange, u: 0.3 });
    P('container', -21.0, 0, 20.5, PI / 2, { tint: m > 0 ? C.teal : C.oxide });
    P('container', -36.5, 0, 22.0, -PI / 2, { tint: C.white, open: true });
    mm(-30.03, 27.78, -23.97, 30.22, 'c'); mm(-22.22, 17.47, -19.78, 23.53, 'c'); mm(-37.72, 18.97, -35.28, 25.03, 'c');
    const croom = room(-37.6, 0.16, 19.0, -35.4, 2.4, 25.0, [0.09, 0.08, 0.07], 'container');
    P('boxTruck', -13.0, 0, 17.0, -PI / 2, { tint: m > 0 ? C.white : [0.75, 0.2, 0.15], body: [0.85, 0.85, 0.82], sign: 'signWorks' });
    mm(-17.5, 15.75, -8.6, 18.25, 'v');
    P('forklift', -24.6, 0, 14.8, 0);
    P('palletStack', -26.6, 0, 13.9, 0, 5);
    P('bigBag', -17.0, 0, 25.6, 0); P('bigBag', -15.95, 0, 25.6, 0.08); P('bigBag', -16.5, 0, 26.65, 0.03); P('bigBag', -16.5, 1.05, 26.1, 0.12);
    P('crate', -29.6, 0, 19.4, 0, 1.6, 1.4, 1.2); P('crate', -28.1, 0, 19.8, 0.2, 1.0, 0.9, 0.9, { ply: true });
    P('jersey', -9.6, 0, 13.8, 0, 3.0);
    P('jersey', -11.8, 0, 25.4, PI / 2, 3.0);
    P('tires', -40.6, 0, 13.0, 0, 4);
    P('cableReel', -38.6, 0, 30.2, 0.3);
    P('gasBottles', -41.55, 0, 16.5, -PI / 2);
    P('barrel', -33.8, 0, 13.0, 0, { tint: C.yellow }); P('barrel', -33.2, 0, 13.3, 0, { tint: C.yellow });
    P('acUnit', -19.0, 0, 11.0, 0);
    P('acUnit', -17.6, 0, -11.0, PI);
    PROP.lampPost(ctx, X(-19.5), 12.0, 7, m > 0 ? -PI / 2 : PI / 2);
    PROP.lampPost(ctx, X(-34.2), 31.6, 7, 0);
    for (const xx of [-30.0, -27.0, -24.0]) { const g = ctx.gnd; g.mat('paint', [1.0, 0.85, 0.3]); const [a, b] = xr(xx - 0.06, xx + 0.06); PROP.qd(g, [[a, 0.004, 23.5], [b, 0.004, 23.5], [b, 0.004, 26.8], [a, 0.004, 26.8]], [0, 1, 0]); }
    { const g = ctx.gnd; g.mat('paint', [0.95, 0.95, 0.92]); const [a, b] = xr(-33.0, -20.5); PROP.qd(g, [[a, 0.004, 11.6], [b, 0.004, 11.6], [b, 0.004, 11.75], [a, 0.004, 11.75]], [0, 1, 0]); }
    for (let k = 0; k < 8; k++) ctx.decal(X(-30 + k * 3.1), 0, 15 + (k * 7.3) % 12, [0, 1, 0], k % 3 ? TG.D.oil : TG.D.tyre, 1.2 + (k % 3) * 0.6, [1, 1, 1], 0.55, k * 1.3);
    PROP.weeds(ctx, X(-41.2), 27.0, 1.4, 10, 41 + m);
    PROP.weeds(ctx, X(-31.5), 31.4, 1.2, 8, 51 + m);
    // flank route markers along the alley walls
    P('sign', -38.2, 2.62, -7.68, PI, 'signExit', 0.6, 0.4);
    P('sign', -38.2, 2.62, 7.68, 0, 'signExit', 0.6, 0.4);

    // ---- wear and dressing: what years of neglect leave around the walls (scans with the HD pack; see PROP and scan.js)
    const S = (id, x, y, z, yaw, o) => ctx.dress(id, X(x), y, z, Yw(yaw), o);
    const sd = 101 + (m > 0 ? 0 : 50);
    // plaza: an electrical cabinet on the garage wall with its feed running up to the roof, bags by the dumpster
    P('utilityBox', -32.78, 0, 5.4, PI / 2);
    PROP.cable(ctx, [[X(-32.98), 1.1, 5.4], [X(-32.98), 2.4, 5.45], [X(-32.98), 3.7, 5.45], [X(-32.98), 4.75, 5.2], [X(-32.98), 4.75, 3.6]], { sag: 0.03 });
    P('trashBags', -24.2, 0, -9.35, 0, 2);
    S('manhole', -27.6, 0, -4.2, 0.3); S('manhole', -24.0, 0, 17.6, 1.1);
    for (const [dx, dz, y, r] of [[-0.25, -0.02, 0.54, 0.1], [0.25, 0.05, 0.54, -0.05], [0.0, 0.0, 0.72, 0.25]]) S('cement', -30.2 + dx, y, 5.0 + dz, r);
    PROP.stonesAlong(ctx, X(-32.88), -7.6, X(-32.88), -3.4, sd);
    PROP.stonesAlong(ctx, X(-32.88), 6.1, X(-32.88), 7.7, sd + 1);
    PROP.rubble(ctx, X(-32.4), -7.4, 0.6, 5, sd + 2, { noBoulders: true });
    PROP.puddle(ctx, X(-22.6), 2.6, 1.3, 0.8, sd + 3);
    // hall end wall, outside: cabinet, cable, stones, weeds
    P('utilityBox', -20.22, 0, -7.2, -PI / 2);
    PROP.cable(ctx, [[X(-20.02), 1.1, -7.2], [X(-20.02), 2.5, -7.2], [X(-20.02), 3.6, -7.4], [X(-20.02), 3.6, -8.8], [X(-20.02), 3.6, -9.6]]);
    PROP.stonesAlong(ctx, X(-20.12), -9.6, X(-20.12), -3.6, sd + 4);
    PROP.stonesAlong(ctx, X(-20.12), 3.6, X(-20.12), 5.8, sd + 5);
    PROP.weeds(ctx, X(-20.4), -8.9, 0.7, 6, sd + 6);
    // garage and hall interiors: cable runs along the walls
    PROP.cable(ctx, [-7.4, -5.6, -3.8, -2.0, 0, 2.0, 3.8, 5.6, 7.4].map(zz => [X(-40.98), 3.3, zz]), { sag: 0.07 });
    PROP.cable(ctx, [-9.5, -8.0, -6.5, -5.0, -3.6].map(zz => [X(-19.68), 3.1, zz]));
    P('cartons', -35.6, 0, 7.33, PI, 3);
    // north flank: a dead tree, a fallen trunk along the wall, a stump and twigs on bare dirt
    PROP.patch(ctx, X(-40.4), -19.8, 2.2, 3.4, 'dirt', sd + 7, { tint: [0.8, 0.74, 0.66] });
    P('deadTree', -41.0, -18.6, 5.2, 0.4);
    P('log', -41.35, -21.9, PI / 2);
    P('stump', -39.3, -16.2, 1.3);
    S('branches', -40.0, 0, -19.9, 0.7); S('branches', -39.0, 0, -22.6, 2.2); S('branches', -38.2, 0, -16.9, 4.0, { s: 0.8 });
    PROP.rubble(ctx, X(-38.4), -23.2, 1.2, 8, sd + 8);
    P('woodCrate', -39.0, 0, -28.4, 0);
    // along the sea wall: gravel, stones, weeds and two precast blocks
    for (let k = 0; k < 4; k++) PROP.patch(ctx, X(-35.5 + k * 4.4), -31.25, 2.6, 0.8, 'gravel', sd + 9 + k);
    PROP.stonesAlong(ctx, X(-37.4), -31.82, X(-20.6), -31.82, sd + 13);
    PROP.weeds(ctx, X(-29.0), -31.5, 1.3, 9, sd + 14);
    PROP.weeds(ctx, X(-21.5), -31.6, 0.9, 6, sd + 15);
    P('blockRow', -35.0, 0, -31.72, 0, 2);
    PROP.rubble(ctx, X(-31.75), -24.5, 0.6, 5, sd + 16);
    PROP.rubble(ctx, X(-16.9), -19.4, 0.7, 6, sd + 17);
    PROP.puddle(ctx, X(-23.0), -16.7, 1.1, 0.7, sd + 18);
    // south flank and truck yard: another dead tree, bags by the container, gravel and stones at the wall
    PROP.patch(ctx, X(-40.6), 25.0, 1.8, 2.6, 'dirt', sd + 19, { tint: [0.8, 0.74, 0.66] });
    P('deadTree', -41.1, 24.6, 4.6, 2.0);
    S('branches', -39.9, 0, 26.1, 1.2); S('branches', -40.6, 0, 22.6, 3.4, { s: 0.9 });
    P('trashBags', -30.45, 0, 29.0, PI / 2, 3);
    for (const [x0, x1] of [[-41.0, -39.4], [-33.0, -30.6], [-23.4, -9.2]]) {
      PROP.stonesAlong(ctx, X(x0), 31.84, X(x1), 31.84, sd + 20 + Math.round(-x0));
      PROP.patch(ctx, X((x0 + x1) / 2), 31.35, (x1 - x0) / 2 + 0.4, 0.75, 'gravel', sd + 21 + Math.round(-x0));
    }
    PROP.weeds(ctx, X(-32.0), 31.6, 0.9, 6, sd + 22);
    PROP.puddle(ctx, X(-28.4), 16.3, 1.6, 1.0, sd + 23);
    PROP.rubble(ctx, X(-41.3), 19.5, 0.8, 6, sd + 24);

    // control points for bots
    ctx.cps.push({ p: [X(-24), 0, -22], lane: 'N' }, { p: [X(-14.5), 0, -17], lane: 'N' }, { p: [X(-26), 0, 0], lane: 'M' }, { p: [X(-12), 0, -4.5], lane: 'M' },
      { p: [X(-12), 4, -8], lane: 'U' }, { p: [X(-12), 4, 8], lane: 'U' }, { p: [X(-24), 0, 22], lane: 'S' }, { p: [X(-14), 0, 25], lane: 'S' }, { p: [X(-36), 0, -18], lane: 'N' }, { p: [X(-36), 0, 16], lane: 'S' });
    void croom; void sroom;
  }

  // ------------------------------------------------ centre pieces (built once)
  function centre(ctx) {
    const lm = ctx.lm, ob = ctx.obj;
    // hall shell: room 0 must be the hall
    ctx.room(-19.7, 0, -9.7, 19.7, 9.0, 9.7, [0.2, 0.19, 0.17], 'wash hall');
    const hw = { mat: 'corrugated', tint: [0.58, 0.64, 0.66], noTop: true };
    const nDoors = [[-15.5, -14.0, 0, 2.5], [14.0, 15.5, 0, 2.5], [-1.2, 1.2, 0, 2.6]];
    const nWin = [[-17.5, -15.5, 4.9, 6.8], [-12.5, -9.5, 4.9, 6.8], [9.5, 12.5, 4.9, 6.8], [15.5, 17.5, 4.9, 6.8], [-2.5, 2.5, 4.9, 6.8]];
    const sDoors = [[-12.5, -8.5, 0, 4.2], [8.5, 12.5, 0, 4.2], [-1.2, 1.2, 0, 2.6]];
    const sWin = [[-17.5, -15.0, 4.9, 6.8], [-6.0, -3.0, 4.9, 6.8], [3.0, 6.0, 4.9, 6.8], [15.0, 17.5, 4.9, 6.8]];
    const clip = (holes, y0, y1) => holes.filter(h => h[2] < y1 && h[3] > y0).map(h => [h[0], h[1], Math.max(h[2], y0), Math.min(h[3], y1)]);
    for (const [z, D, Wn] of [[-9.85, nDoors, nWin], [9.85, sDoors, sWin]]) {
      PROP.wall(ctx, 'x', z, 0.3, -20, 20, 1.0, 9, clip([...D, ...Wn], 1.0, 9), { ...hw, floor: 0 });
      PROP.wall(ctx, 'x', z, 0.32, -20, 20, 0, 1.0, clip([...D, ...Wn], 0, 1.0), { mat: 'concrete', tint: [0.75, 0.74, 0.72] });
    }
    // roof with skylights
    const sky = [];
    for (const zz of [[-6.8, -5.2], [5.2, 6.8]]) for (const xx of [[-17, -11], [-9, -3], [3, 9], [11, 17]]) sky.push([xx[0], zz[0], xx[1], zz[1]]);
    PROP.slab(ctx, -20.1, -10.1, 20.1, 10.1, 9.0, 9.25, sky, { top: 'corrugated', bot: 'corrugated', edge: 'paint', tint: [0.5, 0.52, 0.52], botTint: [0.42, 0.44, 0.45] });
    for (const xx of [-17.5, -12.5, -7.5, -2.5, 2.5, 7.5, 12.5, 17.5]) { PROP.beam(ctx, [xx, 8.75, -9.7], [xx, 8.75, 9.7], 0.45, 0.2, [0.22, 0.3, 0.45]); }
    for (const zz of [-4.5, 0, 4.5]) PROP.beam(ctx, [-19.7, 8.55, zz], [19.7, 8.55, zz], 0.25, 0.14, [0.22, 0.3, 0.45]);
    // mezzanines (concrete decks on beams) and the grate bridge
    for (const [z0, z1] of [[-9.7, -6.0], [6.0, 9.7]]) {
      PROP.slab(ctx, -19.7, z0, 19.7, z1, 3.75, 4.0, [], { top: 'concrete', bot: 'concrete', edge: 'paint', tint: [0.8, 0.8, 0.78], botTint: [0.7, 0.7, 0.68] });
      lm.mat('paint', [0.22, 0.3, 0.45]);
      const ze = z0 < 0 ? z1 : z0;
      lm.box(-19.7, 3.4, ze - 0.12, 19.7, 3.75, ze + 0.12, 0);
    }
    PROP.catwalk(ctx, -1.0, -6.0, 1.0, 6.0, 4.0, { tint: [0.75, 0.75, 0.72] });
    PROP.railing(ctx, [[-1.0, -6.0], [-1.0, 6.0]], 4.0);
    PROP.railing(ctx, [[1.0, -6.0], [1.0, 6.0]], 4.0);
    // control room on the north mezzanine
    const cr = { mat: 'plaster', tint: [0.8, 0.78, 0.72] };
    PROP.wall(ctx, 'x', -6.1, 0.2, -4.0, 4.0, 4.0, 7.0, [[-3.6, -0.8, 5.0, 6.6], [0.8, 3.6, 5.0, 6.6]], cr);
    PROP.wall(ctx, 'z', -3.9, 0.2, -9.7, -6.2, 4.0, 7.0, [[-7.7, -6.6, 4.0, 6.15]], { ...cr, noEnds: true });
    PROP.wall(ctx, 'z', 3.9, 0.2, -9.7, -6.2, 4.0, 7.0, [[-7.7, -6.6, 4.0, 6.15]], { ...cr, noEnds: true });
    PROP.slab(ctx, -4.15, -9.7, 4.15, -6.0, 7.0, 7.2, [], { top: 'plate', bot: 'plaster', edge: 'paint', tint: [0.6, 0.6, 0.58], botTint: [0.85, 0.83, 0.8] });
    const croom = ctx.room(-3.8, 4.0, -9.7, 3.8, 7.0, -6.2, [0.16, 0.15, 0.13], 'control room');
    PROP.console(ctx, 0, 4.0, -6.75, 0, 4.0);
    PROP.desk(ctx, -2.6, 4.0, -9.1, PI); PROP.desk(ctx, 2.6, 4.0, -9.1, PI);
    PROP.chair(ctx, -2.4, 4.0, -8.3, 0.4); PROP.chair(ctx, 0.6, 4.0, -7.6, -0.3);
    PROP.cabinet(ctx, -3.45, 4.0, -8.3, -PI / 2, { w: 0.9, h: 1.8, d: 0.4 });
    PROP.cabinet(ctx, 3.45, 4.0, -8.3, PI / 2, { w: 0.9, h: 1.8, d: 0.4 });
    for (const xx of [-2.0, 2.0]) PROP.fluoro(ctx, xx, 6.95, -7.9, 0, croom, { r: 6, c: [2.4, 2.35, 2.2] });
    PROP.sign(ctx, 0, 7.25, -5.99, 0, 'signWorks', 1.6, 0.55);
    ctx.mmRect(-4, -9.7, 4, -6.0, 'u');
    // hall centre clutter
    PROP.forklift(ctx, 0, 0, 0.3, 0);
    // centre cover: a wall of salt bags north of the forklift, crates south of it (blocks garage-to-garage sight lines)
    for (const s of [-1, 1]) {
      for (const zz of [-1.42, -2.42]) {
        PROP.palletStack(ctx, s * 2.6, 0, zz, 0, 3);
        PROP.bigBag(ctx, s * 2.6, 0.405, zz, 0);
        PROP.bigBag(ctx, s * 2.6, 1.455, zz, s * 0.08);
      }
      PROP.crate(ctx, s * 2.7, 0, 2.3, 0, 1.4, 1.25, 1.4, { ply: true });
      PROP.crate(ctx, s * 2.7, 1.25, 2.3, s * 0.12, 1.2, 0.75, 1.2);
      PROP.barrel(ctx, s * 1.6, 0, 5.2, { tint: s < 0 ? C.blue : C.oxide });
    }
    ctx.decal(0, 0, 0, [0, 1, 0], TG.D.oil, 2.5, [1, 1, 1], 0.6, 0.2);
    ctx.decal(-1.5, 0, 6.5, [0, 1, 0], TG.D.crack, 3.2, [1, 1, 1], 0.7, 1.7);
    ctx.mmRect(-20, -10, 20, 10, 'h');
    // ---- wash hall outside and in: gutters along both eaves, downpipes clear of the doors and windows, bollards
    // guarding the truck doors, ladder trays of cable along the long walls under the mezzanines (all visual but the bollards)
    for (const s of [-1, 1]) {
      PROP.gutter(ctx, [-20.1, s * 10.1], [20.1, s * 10.1], 9.23, [0, s], { face: [0.1, 0.3] });
      for (const xx of [-19.55, -7.5, 7.5, 19.55]) PROP.downpipe(ctx, xx, s * 10.0, 9.1, 0, [0, s]);
      PROP.cableTray(ctx, [-19.4, s * 9.7], [19.4, s * 9.7], 3.05, [0, -s]);
      for (const xx of [-17.0, -11.0, -4.5, 4.5, 11.0, 17.0]) PROP.wallLight(ctx, xx, 3.2, s * 9.68, s > 0 ? 0 : PI, { on: false });
    }
    for (const xx of [-12.82, -8.18, 8.18, 12.82]) PROP.bollard(ctx, xx, 10.3, {});
    for (const xx of [-15.82, -13.68, 13.68, 15.82]) PROP.bollard(ctx, xx, -10.3, {});
    // pump house
    const ph = { mat: 'brick', tint: [0.92, 0.88, 0.84] };
    PROP.wall(ctx, 'z', -3.45, 0.3, -21.2, -15.6, 0, 3.6, [[-19.0, -17.8, 0, 2.3]], ph);
    PROP.wall(ctx, 'z', 3.45, 0.3, -21.2, -15.6, 0, 3.6, [[-19.0, -17.8, 0, 2.3]], ph);
    PROP.wall(ctx, 'x', -21.05, 0.3, -3.3, 3.3, 0, 3.6, [[-2.6, -1.0, 1.2, 2.4], [1.0, 2.6, 1.2, 2.4]], { ...ph, noEnds: true });
    PROP.wall(ctx, 'x', -15.75, 0.3, -3.3, 3.3, 0, 3.6, [[-2.8, -1.4, 1.2, 2.4], [1.4, 2.8, 1.2, 2.4], [-0.6, 0.6, 0, 2.3]], { ...ph, noEnds: true });
    PROP.slab(ctx, -3.8, -21.4, 3.8, -15.4, 3.6, 3.85, [], { top: 'concrete', bot: 'plaster', edge: 'concrete', tint: [0.75, 0.73, 0.7] });
    // gutters front and back, corner downpipes, vents high on the back wall, a ladder up the east side
    for (const [zz, s] of [[-15.4, 1], [-21.4, -1]]) {
      PROP.gutter(ctx, [-3.8, zz], [3.8, zz], 3.83, [0, s], { face: [0.2, 0.25] });
      for (const xx of [-3.35, 3.35]) PROP.downpipe(ctx, xx, zz - s * 0.2, 3.7, 0, [0, s]);
    }
    for (const xx of [-1.9, 1.9]) PROP.vent(ctx, xx, 2.95, -21.21, 0, 0.55, 0.4);
    for (const s of [-1, 1]) PROP.flashing(ctx, [s * 3.8, -21.4], [s * 3.8, -15.4], 3.85, [s, 0], { drop: 0.25 });
    for (const s of [-1, 1]) PROP.fixture(ctx, 'ubox1', s * 3.6, 0, -17.0, [s, 0]);
    const proom = ctx.room(-3.3, 0, -20.9, 3.3, 3.6, -15.9, [0.1, 0.095, 0.085], 'pump house');
    for (const xx of [-1.6, 1.6]) {
      ob.mat('paint', [0.2, 0.4, 0.55]);
      ob.box(xx - 0.7, 0, -20.4, xx + 0.7, 0.3, -19.2);
      ob.pushT(xx, 0.75, -19.8, 0, 0, PI / 2).can(0.38, -0.55, 0.15, 14).pop();
      ob.mat('paint', [0.6, 0.62, 0.6]).pushT(xx, 0.75, -19.8, 0, 0, PI / 2).can(0.3, 0.15, 0.6, 12).pop();
      ob.mat('paint', [0.4, 0.45, 0.48]).tube([[xx, 0.75, -20.1], [xx, 0.75, -21.4]], 0.14, 10);
      W.add(xx - 0.7, 0, -20.4, xx + 0.7, 1.15, -19.2, 'metal', W.BLOCK, 'pump');
    }
    PROP.pipe(ctx, [[0, 0.6, -21.3], [0, 0.6, -23.4], [0, -0.1, -24.6]], 0.2, { tint: [0.4, 0.45, 0.48], col: true });
    PROP.bulkhead(ctx, 0, 3.2, -15.92, 0, proom, { r: 6 });
    PROP.bulkhead(ctx, 0, 2.7, -15.55, PI, -1, { r: 4, c: [0.8, 0.7, 0.5] });
    PROP.sign(ctx, -3.62, 1.4, -18.4, -PI / 2 + PI, 'signSmoke', 0.5, 0.5);
    ctx.mmRect(-3.6, -21.2, 3.6, -15.6, 'b');
    // salt barn
    const sb = { mat: 'concreteWall', tint: [0.85, 0.84, 0.8] };
    PROP.wall(ctx, 'x', 31.15, 0.3, -8.6, 8.6, 0, 3.2, [], sb);
    for (const s of [-1, 1]) PROP.wall(ctx, 'z', s * 8.45, 0.3, 24.0, 31.0, 0, 3.2, [], { ...sb, noEnds: false });
    for (const xx of [-8.2, -2.8, 2.8, 8.2]) PROP.column(ctx, xx, 21.3, 0, 6.2, { tint: [0.55, 0.52, 0.45] });
    for (const xx of [-8.2, 8.2]) PROP.column(ctx, xx, 31.0, 3.2, 6.2, { tint: [0.55, 0.52, 0.45] });
    PROP.slab(ctx, -8.8, 20.9, 8.8, 31.5, 6.2, 6.4, [], { top: 'corrugated', bot: 'corrugated', edge: 'paint', tint: [0.6, 0.55, 0.48], botTint: [0.45, 0.42, 0.38] });
    for (const zz of [23.5, 26.2, 28.9]) PROP.beam(ctx, [-8.4, 5.95, zz], [8.4, 5.95, zz], 0.4, 0.18, [0.45, 0.42, 0.36]);
    ctx.room(-8.3, 0, 21.3, 8.3, 6.2, 31.0, [0.32, 0.31, 0.28], 'salt barn');
    PROP.heap(ctx, -3.9, 27.0, 3.3, 2.8, 3);
    PROP.heap(ctx, 3.9, 27.0, 3.3, 2.8, 5);
    PROP.heap(ctx, 0.0, 23.4, 1.5, 0.7, 6);
    PROP.sign(ctx, 0, 6.42, 20.88, 0, 'signWorks', 3.4, 1.1);
    PROP.gutter(ctx, [-8.8, 20.9], [8.8, 20.9], 6.38, [0, -1], { streaks: false });
    for (const s of [-1, 1]) PROP.downpipe(ctx, s * 8.2, 21.12, 6.3, 0, [0, -1]);
    PROP.bulkhead(ctx, -5.5, 5.8, 21.4, PI, -1, { r: 7, c: [1.6, 1.3, 0.8] });
    PROP.bulkhead(ctx, 5.5, 5.8, 21.4, PI, -1, { r: 7, c: [1.6, 1.3, 0.8] });
    ctx.mmRect(-8.6, 21, 8.6, 31.3, 'b');
    PROP.loader(ctx, 0.0, 0, 16.4, PI);
    ctx.mmRect(-1.4, 13.5, 1.4, 20.05, 'v');
    PROP.jersey(ctx, -5.2, 0, 12.6, 0, 3.0); PROP.jersey(ctx, 5.2, 0, 12.6, 0, 3.0);
    PROP.bigBag(ctx, -0.56, 0, -13.1, 0); PROP.bigBag(ctx, 0.56, 0, -13.1, 0);
    PROP.jersey(ctx, -6.0, 0, -18.0, 0, 3.0); PROP.jersey(ctx, 6.0, 0, -18.0, 0, 3.0);
    PROP.sign(ctx, -6.0, 0.0, -23.9, PI, 'signPond', 1.0, 1.0, {});
    ctx.cps.push({ p: [0, 0, -18.5], lane: 'N' }, { p: [0, 0, 0], lane: 'M' }, { p: [0, 4, 0], lane: 'U' }, { p: [0, 4, -7.6], lane: 'U' }, { p: [0, 0, 19.5], lane: 'S' }, { p: [0, 0, 13.0], lane: 'S' }, { p: [0, 0, -12.0], lane: 'N' });
    void croom; void proom;
  }

  // ------------------------------------------------ distant scenery (probe lit, no collision)
  function scenery(ctx) {
    const f = ctx.far;
    // land around the plant: flat near the walls, low dunes further out; the road runs past the south wall
    const hf = (x, z) => {
      const d = Math.max(Math.abs(x) - 42.4, z - 41, 0);
      if (d < 6) return 0;
      return (d - 6) * 0.035 * (0.5 + fbm2(x * 0.012, z * 0.012, 4, 7)) + Math.max(0, d - 80) * 0.1 * fbm2(x * 0.004, z * 0.006, 3, 9);
    };
    const patch = (x0, x1, z0, z1, nx, nz, zPow = 1) => {
      const rings = [];
      for (let i = 0; i <= nz; i++) {
        const z = z0 + (z1 - z0) * Math.pow(i / nz, zPow), ring = [];
        for (let j = nx; j >= 0; j--) { // x decreasing along a ring keeps the front face up
          const x = x0 + (x1 - x0) * j / nx, e = 0.5;
          const n = V3.norm([0, 0, 0], [hf(x - e, z) - hf(x + e, z), 2 * e, hf(x, z - e) - hf(x, z + e)]);
          ring.push({ p: [x, hf(x, z), z], n, t: [1, 0, 0], u: x, v: z, s: 0, l: 0 });
        }
        rings.push(ring);
      }
      f.grid(rings, false);
    };
    f.mat('asphalt', [0.9, 0.9, 0.9]); PROP.qd(f, [[-420, 0, 32.4], [420, 0, 32.4], [420, 0, 41], [-420, 0, 41]], [0, 1, 0]);
    f.mat('dirt', [1.1, 1.02, 0.9]);
    patch(-420, -42.4, -32.6, 32.4, 20, 10);
    patch(42.4, 420, -32.6, 32.4, 20, 10);
    patch(-420, 420, 41, 400, 36, 34, 1.6);
    // power line along the road
    for (let x = -260; x <= 260; x += 52) {
      f.mat('galv', [0.6, 0.6, 0.6]);
      f.tube([[x, 0, 44], [x, 14, 44]], 0.18, 6);
      f.tube([[x, 13.2, 41.6], [x, 13.2, 46.4]], 0.1, 4);
    }
    f.mat('galv', [0.25, 0.25, 0.25]);
    for (const dz of [-2.2, 0, 2.2]) {
      const pts = [];
      for (let x = -260; x <= 260; x += 6.5) { const t = ((x + 260) % 52) / 52; pts.push([x, 13.0 - Math.sin(t * PI) * 1.6, 44 + dz]); }
      f.tube(pts, 0.025, 3);
    }
    // a distant jetty and harbour crane to the north east, an old silo to the west
    f.mat('concrete', [0.8, 0.8, 0.78]);
    f.box(60, -3, -160, 74, 1.5, -60);
    f.mat('paint', [0.75, 0.3, 0.15]);
    f.pushT(67, 1.5, -150, 0.4).box(-3, 0, -3, 3, 26, -1).box(-3, 0, 1, 3, 26, 3).box(-4, 26, -12, 4, 29, 30).pop();
    f.mat('concreteWall', [0.85, 0.83, 0.8]);
    f.pushT(-120, hf(-120, 4) - 0.6, 4).cyl(9, 0, 34, 20).disc(34, 9, 20, 1).pop();
    f.pushT(-142, hf(-142, 22) - 0.6, 22).cyl(7, 0, 28, 18).disc(28, 7, 18, 1).pop();
    f.mat('corrugated', [0.55, 0.55, 0.52]); { const y = hf(-165, -10) - 0.8; f.box(-185, y, -28, -150, y + 14, 8); }
    f.mat('brick', [0.9, 0.85, 0.8]); { const y = hf(130, 65) - 0.8; f.box(110, y, 50, 150, y + 10, 80); }
    { const y = hf(162, 10) - 0.8; f.box(150, y, -10, 175, y + 18, 30); }
    // headland beyond the sea
    f.mat('dirt', [0.9, 0.85, 0.75]);
    const hl = []; for (let i = 0; i <= 2; i++) { const ring = []; for (let j = 0; j <= 24; j++) { const x = -700 + j * 1400 / 24, z = -620 - i * 60; const hh = i === 0 ? -3 : 18 + 26 * fbm2(x * 0.004, i, 3, 3); ring.push({ p: [x, hh, z], n: [0, 0.6, 0.8], t: [1, 0, 0], u: x, v: hh, s: 0, l: 0 }); } hl.push(ring); }
    f.grid(hl, false);
  }

  // ------------------------------------------------ build everything
  function saltworks(ctx) {
    centre(ctx);
    half(ctx, 1); half(ctx, -1);
    ground(ctx);
    perimeter(ctx);
    scenery(ctx);
  }
  // years of use on the open ground: oil drips, grime, cracks, tyre marks and salt crust scattered over every open
  // spot (not under boxes or in water), denser near walls and doors where trucks turned and people stood
  function wear(ctx, seed) {
    const r = RNG(seed), K = [TG.D.grime, TG.D.grime, TG.D.oil, TG.D.crack, TG.D.stain, TG.D.tyre, TG.D.scuff, TG.D.salt];
    let n = 0;
    for (let i = 0; i < 900 && n < 220; i++) {
      const x = r.r(-41, 41), z = r.r(-31, 31);
      if (W.overlaps(x - 0.6, 0.02, z - 0.6, x + 0.6, 0.4, z + 0.6)) continue;
      if (W.waterAt && W.waterAt(x, z) > -1e8) continue;
      const g = W.groundAt(x, z, 0.3, 0); if (!(g > -0.2 && g < 0.2)) continue;
      // near a wall or a box: more likely to keep the spot
      const nearWall = W.overlaps(x - 2.2, 0.3, z - 2.2, x + 2.2, 2.0, z + 2.2);
      if (!nearWall && r.f() < 0.55) continue;
      const k = K[Math.floor(r.f() * K.length)];
      ctx.decal(x, g, z, [0, 1, 0], k, r.r(0.8, k === TG.D.tyre ? 2.6 : 2.0), [1, 1, 1], r.r(0.35, 0.75), r.r(0, TAU));
      n++;
    }
  }

  // ------------------------------------------------ map registry
  // Every map shares one footprint (BOUNDS), mirrored across x = 0 with blue in the west, so the light probe grid,
  // the minimap scale and the navigation grid stay the same. A definition carries its own sky, light and weather.
  const DEFS = {}, IDS = [];
  function register(def) { DEFS[def.id] = def; if (!IDS.includes(def.id)) IDS.push(def.id); }
  register({
    id: 'saltworks', name: 'Saltworks', time: 'Late afternoon', blurb: 'An abandoned coastal salt plant. Brine ponds to the north, the wash hall in the middle, a truck yard and salt barn to the south.',
    // late afternoon over a hazy coast; the sun comes from the south, across the team axis. The sky is a photographed one
    // (Poly Haven "Kloofendal 38d Partly Cloudy (Pure Sky)", CC0; tools/sky): sun, sky and fog values below are measured
    // from it, so the baked light, the live sun and the picture agree.
    env: {
      sun: V3.norm([0, 0, 0], [0.1132, 0.6154, 0.78]), sunC: [3.05, 2.89, 2.59], zen: [0.38, 0.51, 0.75], hor: [1.38, 1.48, 1.56], gnd: [0.42, 0.39, 0.35],
      fog: [1.2, 1.26, 1.32], fogD: 0.0042, fogP: [0, 0.045, 0.35, 0.9], atm: [0.9, 0.95], cloud: 0.42, gAlb: 0.3, ldrExp: 1.0,
    },
    // camera: exposure key (mid grey), AgX contrast and saturation, white balance (a touch warm, late in the day), bloom share
    look: { key: 0.17, con: 0.6, sat: 1.12, wb: [1.04, 1.0, 0.94], bloom: 0.04 },
    water: [0.16, 0.2, 0.18], sea: [0.035, 0.085, 0.1], wet: 0, stars: 0, rain: 0, outLight: [1.25, 1.18, 1.08], ambience: 'coast',
    mm: { bg: '#3b3a36', water: '#4d6a6c', bands: [['#1e3036', -42.4, -32.6, 42.4, -31.5]] },
    labels: [[0, -22, 'BRINE PONDS'], [0, 0, 'WASH HALL'], [0, 25, 'SALT BARN'], [-37, -10, 'BLUE GARAGE'], [37, -10, 'RED GARAGE'], [-20, 23, 'TRUCK YARD'], [20, 23, 'TRUCK YARD']],
    // zone control: one zone in each truck yard and one on the wash hall floor
    zones: [{ id: 'A', name: 'West yard', p: [-20, 0, 23], r: 4 }, { id: 'B', name: 'Wash hall', p: [0, 0, 0], r: 4 }, { id: 'C', name: 'East yard', p: [20, 0, 23], r: 4 }],
    build: saltworks,
  });
  let cur = 'saltworks';
  function build(id = cur) {
    if (!DEFS[id]) id = 'saltworks';
    cur = id;
    W.reset();
    const ctx = makeCtx();
    ctx.id = id; ctx.def = DEFS[id];
    ctx.def.build(ctx);
    W.build([-46, 0, -36], [46, 0, 36]);
    wear(ctx, 0x5a17 + id.length * 131);
    // resolve lamp rooms (-2 marks street lamps that only light the outside)
    for (const l of ctx.lamps) if (l.room === -1) {
      l.room = ctx.rooms.findIndex(r => l.p[0] > r.mn[0] - 0.3 && l.p[0] < r.mx[0] + 0.3 && l.p[1] > r.mn[1] - 0.3 && l.p[1] < r.mx[1] + 0.3 && l.p[2] > r.mn[2] - 0.3 && l.p[2] < r.mx[2] + 0.3);
    }
    return ctx;
  }
  function stats(ctx) {
    return { lmVerts: ctx.lm.nv, repVerts: ctx.rep.nv, scans: ctx.scan.length, cutVerts: ctx.cut.nv, gndVerts: ctx.gnd.nv, objVerts: ctx.obj.nv, farVerts: ctx.far.nv, boxes: W.count, lamps: ctx.lamps.length, rooms: ctx.rooms.length, decals: ctx.decals.length };
  }
  return { build, stats, register, DEFS, get ids() { return IDS.slice(); }, get current() { return cur; }, BOUNDS, PONDS, POND_WATER };
})();
