// ---------- Distribution Centre: high-bay logistics warehouse ----------
// Built with Shutterline's native GEO / TG / W / BK pipeline. No external meshes or textures.
const WH = (() => {
  const C = PROP.C;
  const half = (x, y, z, hx, hy, hz) => ({ x0: x - hx, y0: y - hy, z0: z - hz, x1: x + hx, y1: y + hy, z1: z + hz });

  function floor(ctx) {
    const g = ctx.gnd;
    g.mat('concrete', [0.94, 0.93, 0.9]);
    PROP.qd(g, [[-42.4, 0, -32.4], [42.4, 0, -32.4], [42.4, 0, 32.4], [-42.4, 0, 32.4]], [0, 1, 0]);
    ctx.W.add(-42.4, -0.65, -32.4, 42.4, 0, 32.4, 'concrete', W.BLOCK, 'warehouse slab');

    // Forklift lanes: deliberately restrained, worn safety paint.
    const paint = ctx.gnd;
    paint.mat('paint', [0.92, 0.64, 0.12]);
    for (const z of [-10.2, 10.2]) {
      PROP.qd(paint, [[-32, 0.012, z - 0.045], [32, 0.012, z - 0.045], [32, 0.012, z + 0.045], [-32, 0.012, z + 0.045]], [0, 1, 0]);
    }
    paint.mat('paint', [0.8, 0.79, 0.72]);
    for (const x of [-12, 12]) {
      for (let z = -20; z <= 20; z += 4) {
        PROP.qd(paint, [[x - 0.025, 0.014, z - 1.0], [x + 0.025, 0.014, z - 1.0], [x + 0.025, 0.014, z + 1.0], [x - 0.025, 0.014, z + 1.0]], [0, 1, 0]);
      }
    }
    // Loading dock approach stripes, mirrored.
    paint.mat('paint', [0.93, 0.68, 0.14]);
    for (const x of [-22, 0, 22]) {
      for (let k = -2; k <= 2; k++) {
        const xx = x + k * 0.42;
        PROP.qd(paint, [[xx, 0.016, 20.1], [xx + 0.16, 0.016, 20.1], [xx + 0.16, 0.016, 23.2], [xx, 0.016, 23.2]], [0, 1, 0]);
      }
    }

    // Localised tyre rub, oil and pallet scuffs, using Shutterline's decal atlas.
    const rng = RNG(261211);
    for (let i = 0; i < 30; i++) {
      const x = rng.r(-30, 30), z = rng.r(-21, 21);
      ctx.decal(x, 0.018, z, [0, 1, 0], i % 3 ? TG.D.scuff : TG.D.oil, rng.r(0.45, 1.5),
        i % 3 ? [0.48, 0.46, 0.42] : [0.32, 0.29, 0.25], rng.r(0.16, 0.35), rng.r(0, TAU));
    }
  }

  function perimeter(ctx) {
    // A closed, walkable industrial compound. These walls also keep the combat space bounded.
    PROP.wall(ctx, 'x', -32.15, 0.45, -42.2, 42.2, 0, 8.5, [], { mat: 'concreteWall', tint: [0.78, 0.79, 0.77] });
    PROP.wall(ctx, 'x', 32.15, 0.45, -42.2, 42.2, 0, 8.5, [], { mat: 'concreteWall', tint: [0.78, 0.79, 0.77] });
    for (const x of [-42.15, 42.15]) {
      PROP.wall(ctx, 'z', x, 0.45, -32.2, 32.2, 0, 8.5, [], { mat: 'concreteWall', tint: [0.78, 0.79, 0.77] });
    }
    const b = ctx.obj;
    b.mat('galv', [0.42, 0.46, 0.46]);
    // Fence posts and a continuous cap rail on the compound wall.
    for (const x of [-42.15, 42.15]) {
      for (let z = -30; z <= 30; z += 4) b.box(x - 0.08, 8.5, z - 0.08, x + 0.08, 9.2, z + 0.08);
      b.box(x - 0.045, 9.12, -32, x + 0.045, 9.2, 32);
    }
    b.box(-42, 9.12, -32.2, 42, 9.2, -32.1);
    b.box(-42, 9.12, 32.1, 42, 9.2, 32.2);
    // Sodium yard lights, paired across the central axis.
    for (const x of [-38, -12, 12, 38]) {
      PROP.lampPost(ctx, x, -29.3, 7.2, x < 0 ? 0.08 : -0.08);
      PROP.lampPost(ctx, x, 29.3, 7.2, x < 0 ? -0.08 : 0.08);
    }
  }

  function shell(ctx) {
    const wall = { mat: 'corrugated', tint: [0.82, 0.84, 0.83], cmat: 'metal' };
    // High-bay building, with large shutter apertures on the loading side.
    PROP.wall(ctx, 'x', -24, 0.42, -34, 34, 0, 10.4, [], wall);
    PROP.wall(ctx, 'x', 24, 0.42, -34, 34, 0, 10.4,
      [[-26.3, -17.7, 0, 5.5], [-4.2, 4.2, 0, 5.5], [17.7, 26.3, 0, 5.5]], wall);
    PROP.wall(ctx, 'z', -34, 0.42, -24, 24, 0, 10.4,
      [[-3.8, 3.8, 0, 4.1]], wall);
    PROP.wall(ctx, 'z', 34, 0.42, -24, 24, 0, 10.4,
      [[-3.8, 3.8, 0, 4.1]], wall);

    // Structural columns and impact guards.
    for (const x of [-31, -23, -15, -7, 1, 9, 17, 25, 33]) {
      for (const z of [-21, -12, 12, 21]) {
        PROP.column(ctx, x, z, 0, 10.25, { tint: [0.18, 0.22, 0.23] });
        const ob = ctx.obj;
        ob.mat('paint', [0.87, 0.58, 0.1]).box(x - 0.25, 0.05, z - 0.25, x + 0.25, 0.62, z + 0.25);
        ob.mat('paint', [0.18, 0.2, 0.2]).box(x - 0.25, 0.62, z - 0.25, x + 0.25, 0.76, z + 0.25);
      }
    }

    // Main roof slab with long inset skylights; steel purlins and trusses remain visible below.
    PROP.slab(ctx, -34, -24, 34, 24, 10.55, 10.9,
      [[-29, -2.1, -16, 2.1], [16, -2.1, 29, 2.1]],
      { mat: 'corrugated', top: 'corrugated', bot: 'plate', edge: 'galv', tint: [0.68, 0.72, 0.72], cmat: 'metal', noCol: true });
    const ob = ctx.obj;
    for (const x of [-32, -24, -16, -8, 0, 8, 16, 24, 32]) {
      PROP.beam(ctx, [x, 10.35, -23.8], [x, 10.35, 23.8], 0.32, 0.22, [0.19, 0.23, 0.24]);
      PROP.beam(ctx, [x, 10.35, -23.8], [x, 8.9, 0], 0.12, 0.12, [0.25, 0.29, 0.3]);
      PROP.beam(ctx, [x, 8.9, 0], [x, 10.35, 23.8], 0.12, 0.12, [0.25, 0.29, 0.3]);
    }
    ob.mat('galv', [0.5, 0.54, 0.54]);
    for (const z of [-22, -18, -14, -10, -6, -2, 2, 6, 10, 14, 18, 22]) {
      ob.box(-33.8, 10.25, z - 0.045, 33.8, 10.38, z + 0.045);
    }
    // Skylight glass and its mullions.
    ob.mat('glass', [0.72, 0.78, 0.77]);
    for (const [x0, x1] of [[-29, -16], [16, 29]]) {
      ob.box(x0, 10.61, -1.98, x1, 10.68, 1.98);
      ob.mat('galv', [0.36, 0.4, 0.4]);
      for (let x = x0; x <= x1; x += 2.0) ob.box(x - 0.035, 10.69, -2, x + 0.035, 10.78, 2);
      ob.box(x0, 10.69, -0.06, x1, 10.78, 0.06);
      ob.mat('glass', [0.72, 0.78, 0.77]);
    }

    // Two cross partitions form a defensible central sortation hall; north/south bypasses remain open.
    for (const x of [-7.5, 7.5]) {
      PROP.wall(ctx, 'z', x, 0.32, -23.8, 23.8, 0, 8.4,
        [[-20.2, -11.1, 0, 4.8], [11.1, 20.2, 0, 4.8]],
        { mat: 'plaster', tint: [0.66, 0.68, 0.66], cmat: 'concrete' });
      const b = ctx.obj;
      b.mat('paint', [0.9, 0.62, 0.12]);
      for (const z of [-23.5, -10.95, 10.95, 23.5]) b.box(x - 0.18, 0, z - 0.08, x + 0.18, 0.18, z + 0.08);
    }

    // Loading dock aprons, dock levellers, seals and shutter guide rails.
    const lm = ctx.lm;
    for (const x of [-22, 0, 22]) {
      lm.mat('concrete', [0.42, 0.44, 0.43]).box(x - 3.7, 0, 22.3, x + 3.7, 0.28, 23.85);
      lm.mat('galv', [0.39, 0.43, 0.44]);
      for (const s of [-1, 1]) lm.box(x + s * 3.05 - 0.07, 0.3, 23.6, x + s * 3.05 + 0.07, 5.65, 23.78);
      lm.mat('rubber', [0.07, 0.075, 0.07]);
      for (const s of [-1, 1]) lm.box(x + s * 3.35 - 0.13, 0.22, 23.95, x + s * 3.35 + 0.13, 1.0, 24.25);
      lm.mat('paint', [0.86, 0.57, 0.12]);
      lm.box(x - 2.85, 5.4, 23.76, x + 2.85, 5.52, 23.86);
    }
    // A pair of team-entry shutters on the east and west side walls.
    for (const x of [-34, 34]) {
      const s = Math.sign(x), b = ctx.obj;
      b.mat('galv', [0.42, 0.46, 0.46]);
      for (const z of [-3.85, 3.85]) b.box(x - 0.22, 0, z - 0.08, x + 0.22, 4.3, z + 0.08);
      b.mat('paint', [0.88, 0.62, 0.16]);
      b.box(x - 0.15, 4.05, -3.85, x + 0.15, 4.2, 3.85);
      // Thin overhead shutter housing above the opening.
      b.mat('galv', [0.3, 0.34, 0.35]).box(x - 0.3, 4.15, -3.9, x + 0.3, 4.55, 3.9);
    }
  }

  function racking(ctx, x, z0, z1, tint, seed) {
    const b = ctx.obj, width = 1.85;
    const levels = [1.25, 3.35, 5.45, 7.55];
    const bays = Math.floor((z1 - z0) / 3.1);
    for (let k = 0; k <= bays; k++) {
      const z = z0 + (z1 - z0) * k / bays;
      b.mat('galv', [0.37, 0.42, 0.43]);
      for (const sx of [-1, 1]) {
        const px = x + sx * width * 0.5;
        b.box(px - 0.07, 0.12, z - 0.07, px + 0.07, 8.2, z + 0.07);
        b.mat('paint', tint);
        b.box(px - 0.09, 0.15, z - 0.09, px + 0.09, 0.42, z + 0.09);
        b.mat('galv', [0.37, 0.42, 0.43]);
      }
    }
    for (const y of levels) {
      b.mat('paint', tint);
      b.box(x - width * 0.5, y - 0.09, z0, x + width * 0.5, y + 0.09, z1);
      b.mat('plate', [0.48, 0.51, 0.5]);
      b.box(x - width * 0.5, y, z0, x + width * 0.5, y + 0.045, z1);
    }
    // Load units: corrugated cartons, wrapped pallets, and torn/open carton flaps.
    const rng = RNG(seed);
    for (let k = 0; k < bays; k++) {
      const z = z0 + (z1 - z0) * (k + 0.5) / bays;
      for (let li = 0; li < 3; li++) {
        const y = levels[li] + 0.18;
        const w = rng.r(0.62, 0.9), d = rng.r(1.2, 1.55), h = rng.r(0.72, 1.12);
        for (const sx of [-1, 1]) {
          const cx = x + sx * 0.46;
          b.mat('cardboard', [rng.r(0.78, 1), rng.r(0.78, 0.94), rng.r(0.7, 0.83)]);
          b.box(cx - w * 0.5, y, z - d * 0.5, cx + w * 0.5, y + h, z + d * 0.5);
          // Parcel tape and an occasional white shipping label.
          b.mat('tarp', [0.77, 0.69, 0.51]);
          b.box(cx - 0.035, y + h + 0.006, z - d * 0.48, cx + 0.035, y + h + 0.012, z + d * 0.48);
          if ((k + li) % 3 === 0) {
            b.mat('plain', [0.82, 0.82, 0.78]);
            b.box(cx - w * 0.22, y + h * 0.42, z - d * 0.505, cx + w * 0.22, y + h * 0.68, z - d * 0.49);
          }
        }
      }
    }
    // Rack end protection and diagonal bracing.
    b.mat('paint', [0.9, 0.54, 0.1]);
    for (const zz of [z0, z1]) {
      b.box(x - 1.08, 0, zz - 0.12, x - 0.88, 0.85, zz + 0.12);
      b.box(x + 0.88, 0, zz - 0.12, x + 1.08, 0.85, zz + 0.12);
    }
    // Collision keeps the rack itself solid while leaving a generous aisle.
    ctx.W.add(x - 1.0, 0, z0, x + 1.0, 8.25, z1, 'metal', W.BLOCK, 'pallet racking');
  }

  function packing(ctx) {
    // Two mirrored packing / sortation islands.
    for (const s of [-1, 1]) {
      const x = s * 11.2, b = ctx.obj;
      b.mat('paint', [0.18, 0.23, 0.24]);
      b.box(x - 2.8, 0.82, -7.5, x + 2.8, 1.0, -6.5);
      b.mat('wood', [0.63, 0.52, 0.38]);
      b.box(x - 2.6, 1.0, -7.35, x + 2.6, 1.08, -6.65);
      b.mat('galv', [0.38, 0.43, 0.43]);
      for (const xx of [-2.4, 2.4]) for (const zz of [-7.25, -6.75]) {
        b.box(x + xx - 0.06, 0, zz - 0.06, x + xx + 0.06, 0.83, zz + 0.06);
      }
      b.mat('cardboard', [0.7, 0.55, 0.34]);
      b.box(x - 0.55, 1.08, -7.28, x + 0.55, 1.6, -6.72);
      b.mat('plain', [0.77, 0.78, 0.74]);
      b.box(x + s * 1.55, 1.09, -7.28, x + s * 2.05, 1.38, -6.72);
      // Short conveyor section and drive motor.
      PROP.conveyor(ctx, x - 3.3, x + 3.3, -12.2, 0.95, { tint: [0.78, 0.48, 0.12] });
      // Pallet staging.
      PROP.palletStack(ctx, x, 0, -16.1, 0, 2);
      PROP.pallet(ctx, x, 0, 16.5, 0.05);
      PROP.barrel(ctx, x + s * 3.0, 0, 16.0, { tint: [0.22, 0.32, 0.35] });
    }
    // Central gravity roller line, with a safety cage and a hanging indicator board.
    const b = ctx.obj;
    b.mat('paint', [0.2, 0.25, 0.25]);
    b.box(-3.4, 0.88, 5.9, 3.4, 1.05, 6.55);
    b.mat('galv', [0.53, 0.57, 0.56]);
    for (let x = -3.1; x <= 3.1; x += 0.38) {
      b.pushT(x, 1.02, 6.2, 0, 0, Math.PI / 2).cyl(0.045, -0.28, 0.28, 8).pop();
    }
    b.mat('paint', [0.88, 0.58, 0.1]);
    for (const x of [-3.3, 3.3]) b.box(x - 0.04, 0, 5.9, x + 0.04, 1.4, 6.55);
    b.mat('plain', [0.14, 0.17, 0.17]);
    b.box(-2.3, 7.0, 5.8, 2.3, 8.6, 5.95);
    b.mat('lamp', [0.55, 0.78, 0.66]);
    b.box(-1.65, 7.55, 5.72, 1.65, 8.05, 5.76);
  }

  function cargoAndEquipment(ctx) {
    // Heavy loads staged on both sides of each picking aisle.
    for (const s of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const x = s * (26.0 + (i % 2) * 0.75), z = -4.8 + i * 4.5;
        PROP.pallet(ctx, x, 0, z, s * 0.02);
        const b = ctx.obj;
        b.mat('cardboard', [0.72, 0.54, 0.32]);
        b.box(x - 0.55, 0.14, z - 0.48, x + 0.55, 1.12, z + 0.48);
        b.mat('tarp', [0.16, 0.22, 0.24]);
        b.box(x - 0.62, 0.95, z - 0.55, x + 0.62, 1.55, z + 0.55);
        b.mat('webbing', [0.78, 0.73, 0.58]);
        for (const dx of [-0.3, 0.3]) b.box(x + dx - 0.025, 0.92, z - 0.57, x + dx + 0.025, 1.58, z + 0.57);
      }
      PROP.forklift(ctx, s * 30.1, 0, 17.8, s < 0 ? Math.PI / 2 : -Math.PI / 2, { tint: [0.88, 0.48, 0.08] });
      PROP.dumpster(ctx, s * 30.2, 0, -16.9, 0);
      PROP.cableReel(ctx, s * 30.1, 0, 8.0, 0);
      PROP.gasBottles(ctx, s * 30.4, 0, -9.0, 0);
    }

    // Loading trucks, mirrored at the three recessed loading bays.
    PROP.boxTruck(ctx, -22, 0, 27.1, 0.02, { tint: [0.23, 0.29, 0.31], body: [0.65, 0.67, 0.64] });
    PROP.boxTruck(ctx, 22, 0, 27.1, -0.02, { tint: [0.23, 0.29, 0.31], body: [0.65, 0.67, 0.64] });

    // Fire cabinet, electrical panels and dock office details.
    for (const s of [-1, 1]) {
      const x = s * 32.4, b = ctx.obj;
      b.mat('paint', [0.72, 0.12, 0.08]).box(x - 0.16, 0.5, -19.4, x + 0.16, 1.65, -18.65);
      b.mat('plain', [0.82, 0.82, 0.78]).box(x - 0.18, 1.75, -19.4, x + 0.18, 2.55, -18.65);
      b.mat('galv', [0.48, 0.5, 0.49]).box(x - 0.24, 0.05, -18.4, x + 0.24, 2.8, -18.25);
      PROP.lockers(ctx, s * 32.0, 0, 3.8, 0);
    }
  }

  function lighting(ctx) {
    const mainRoom = ctx.room(-33.7, 0, -23.7, 33.7, 10.5, 23.7, [0.17, 0.18, 0.18], 'main warehouse');
    const lamps = [];
    for (const x of [-27, -16, -5, 5, 16, 27]) {
      for (const z of [-18, 0, 18]) lamps.push([x, z]);
    }
    for (const [x, z] of lamps) PROP.fluoro(ctx, x, 10.25, z, 0, mainRoom, { c: [2.6, 2.55, 2.4], r: 8.8, hang: 0.22 });
    const leftRoom = ctx.room(-41.8, 0, -7.2, -34.2, 8.2, 7.2, [0.2, 0.19, 0.17], 'west receiving bay');
    const rightRoom = ctx.room(34.2, 0, -7.2, 41.8, 8.2, 7.2, [0.2, 0.19, 0.17], 'east receiving bay');
    for (const z of [-4, 0, 4]) {
      PROP.bulkhead(ctx, -38.5, 6.2, z, 0, leftRoom, { c: [1.0, 0.92, 0.74], r: 5 });
      PROP.bulkhead(ctx, 38.5, 6.2, z, Math.PI, rightRoom, { c: [1.0, 0.92, 0.74], r: 5 });
    }
  }

  function spawns(ctx) {
    // Side receiving/dispatch bays are spawn garages; both teams have mirrored starting positions.
    for (const team of ['blue', 'red']) {
      const s = team === 'blue' ? -1 : 1;
      const yaw = s < 0 ? -Math.PI / 2 : Math.PI / 2;
      for (const z of [-4.8, -1.6, 1.6, 4.8]) ctx.spawns[team].push({ p: [s * 38.5, 0, z], yaw });
      // Additional positions keep FFA spawn selection from collapsing onto four points.
      ctx.spawns[team].push({ p: [s * 36.6, 0, -5.7], yaw }, { p: [s * 36.6, 0, 5.7], yaw });
    }
    ctx.mmRect(-42, -32, 42, 32, 'b');
  }

  function build(ctx) {
    floor(ctx);
    perimeter(ctx);
    shell(ctx);
    racking(ctx, -28.2, -18.5, -12.0, [0.12, 0.28, 0.42], 211);
    racking(ctx, -20.2, -18.5, 18.5, [0.88, 0.52, 0.12], 212);
    racking(ctx, 20.2, -18.5, 18.5, [0.88, 0.52, 0.12], 213);
    racking(ctx, 28.2, -18.5, 18.5, [0.12, 0.28, 0.42], 214);
    packing(ctx);
    cargoAndEquipment(ctx);
    lighting(ctx);
    spawns(ctx);

    // Sky reference for the static lightmap bake.
    ctx.sky.mat('plain');
    PROP.qd(ctx.sky, [[0, 60, 0], [1, 60, 0], [1, 60, 1], [0, 60, 1]], [0, 1, 0]);
  }

  MAP.register({
    id: 'distribution',
    name: 'Distribution Centre',
    time: 'Overcast daylight',
    blurb: 'A working high-bay distribution warehouse: pallet racking, carton stock, sortation conveyors and recessed loading docks.',
    env: {
      sun: V3.norm([0, 0, 0], [0.18, 0.72, 0.67]),
      sunC: [1.55, 1.52, 1.42], zen: [0.38, 0.43, 0.47], hor: [0.57, 0.59, 0.58],
      gnd: [0.2, 0.21, 0.2], fog: [0.48, 0.51, 0.51], fogD: 0.008,
      fogP: [0, 0.04, 0.92, 0.92], cloud: 0.78, gAlb: 0.42, ldrExp: 1.35,
    },
    water: [0.12, 0.15, 0.15], sea: [0.035, 0.045, 0.05], wet: 0.08, stars: 0, rain: 0,
    outLight: [0.72, 0.76, 0.76], ambience: 'rain',
    mm: { bg: '#555754', water: '#6b7775', bands: [] },
    labels: [[0, -17, 'PALLET STORAGE'], [0, 0, 'SORTATION'], [0, 18, 'LOADING DOCKS']],
    zones: [
      { id: 'A', name: 'West picking', p: [-14, 0, 0], r: 3.6 },
      { id: 'B', name: 'Sortation', p: [0, 0, 0], r: 3.2 },
      { id: 'C', name: 'East picking', p: [14, 0, 0], r: 3.6 },
    ],
    build,
  });
  return { build };
})();
