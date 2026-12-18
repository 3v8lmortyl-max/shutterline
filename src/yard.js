// ---------- Ferrous Sidings: a freight yard at night in a drizzle, mirrored across x = 0 ----------
// Blue spawns in the west crew room, red in the east. Lanes: the covered goods platform to the north, the sidings
// around the signal box in the middle, the engine shed and fuel depot to the south.
const YARD = (() => {
  const C = PROP.C, qd = PROP.qd;
  // sidings: [z, x extent of the rails]; the two shed roads run from the depots through the engine shed
  const TRACKS = [[-17.6, 31.5], [-12.6, 32.5], [-7.8, 32.5], [1.4, 28.8]];
  const SHED_ROADS = [15.5, 22.6];
  const SODIUM = [24, 13, 3.8], HALIDE = [62, 66, 72], CANOPY = [6.2, 5.8, 4.8], TUBE = [3.0, 3.0, 2.85], BAY = [17, 16, 13.5];
  const dark = [0.12, 0.115, 0.11];

  // ------------------------------------------------ rolling stock (local x along the car, centred on it)
  // wheelset: two flanged steel wheels on an axle across the rails
  function wheelset(b, x) {
    b.mat('rust', [0.5, 0.46, 0.42]);
    for (const s of [-1, 1]) {
      b.pushT(x, 0.46, s * 0.72, 0, -s * PI / 2, 0);
      b.lathe([[0.1, -0.06], [0.44, -0.06], [0.46, 0.0], [0.46, 0.05], [0.51, 0.065], [0.51, 0.085], [0.1, 0.085]], 14);
      b.pop();
    }
    b.mat('paint', dark).pushT(x, 0.46, 0, 0, PI / 2, 0).cyl(0.075, -0.86, 0.86, 8).pop();
  }
  function bogie(ctx, x, axles = 2) {
    const b = ctx.obj, half = axles === 3 ? 2.15 : 1.35;
    b.mat('paint', dark);
    b.box(x - half, 0.3, -1.1, x + half, 0.74, -0.86); b.box(x - half, 0.3, 0.86, x + half, 0.74, 1.1);
    b.box(x - 0.28, 0.5, -0.98, x + 0.28, 0.84, 0.98);
    b.mat('rust', [0.42, 0.36, 0.3]);
    for (const s of [-1, 1]) for (const k of axles === 3 ? [-0.75, 0.75] : [0]) b.box(x + k - 0.18, 0.5, s * 1.1 - 0.07, x + k + 0.18, 0.74, s * 1.1 + 0.07);
    const ax = axles === 3 ? [-1.5, 0, 1.5] : [-0.9, 0.9];
    for (const a of ax) wheelset(b, x + a);
    ctx.col(x - half, 0.05, -1.1, x + half, 0.84, 1.1, 'metal');
  }
  // frame, bogies, couplers and buffer beams shared by every wagon
  function wagonBase(ctx, L) {
    const b = ctx.obj, hl = L / 2;
    bogie(ctx, -hl + 2.1); bogie(ctx, hl - 2.1);
    b.mat('paint', dark);
    b.box(-hl, 0.8, -0.26, hl, 1.12, 0.26);
    b.box(-hl, 0.9, -1.42, hl, 1.12, -1.3); b.box(-hl, 0.9, 1.3, hl, 1.12, 1.42);
    for (const s of [-1, 1]) {
      b.mat('paint', dark).box(s * hl, 0.78, -1.42, s * (hl + 0.12), 1.12, 1.42);
      b.mat('rust', [0.4, 0.36, 0.32]).box(s * (hl + 0.12), 0.84, -0.14, s * (hl + 0.62), 1.04, 0.14);
      // hazard-striped end corners and a step
      b.mat('paint', [0.85, 0.68, 0.1]).box(s * (hl + 0.12), 0.8, -1.42, s * (hl + 0.14), 1.12, -1.2);
      b.mat('paint', dark).box(s * (hl - 0.5), 0.45, 1.42, s * (hl - 0.05), 0.5, 1.62);
    }
    ctx.col(-hl - 0.12, 0.76, -1.42, hl + 0.12, 1.14, 1.42, 'metal');
  }
  // ladder on a wagon side (visual)
  function ladder(b, x, y0, y1, z, w = 0.42) {
    b.mat('paint', [0.85, 0.7, 0.12]);
    b.tube([[x - w / 2, y0, z], [x - w / 2, y1, z]], 0.02, 4); b.tube([[x + w / 2, y0, z], [x + w / 2, y1, z]], 0.02, 4);
    for (let y = y0 + 0.2; y < y1; y += 0.36) b.tube([[x - w / 2, y, z], [x + w / 2, y, z]], 0.016, 4);
  }
  function boxcar(ctx, x, z, o = {}) {
    const L = o.L || 13, hl = L / 2, hw = 1.45, y0 = 1.12, y1 = 4.08, tint = o.tint || [0.38, 0.15, 0.09];
    ctx.at(x, 0, z, 0);
    wagonBase(ctx, L);
    const b = ctx.lm, ob = ctx.obj, tD = tint.map(v => v * 0.82);
    b.mat('container', tint).uv(o.u || 0, 0);
    b.box(-hl, y0, -hw, hl, y1, hw);
    b.uv();
    b.mat('plate', tD).box(-hl - 0.04, y1, -hw - 0.06, hl + 0.04, y1 + 0.09, hw + 0.06, 0b000100);
    // sliding doors, offset from the shell, on both sides; door rails above and below
    for (const s of [-1, 1]) {
      const zf = s * hw, zo = s * (hw + 0.07);
      b.mat('container', tD).box(-1.55, y0 + 0.12, Math.min(zf, zo), 1.55, y1 - 0.2, Math.max(zf, zo), s > 0 ? 0b010000 : 0b100000);
      ob.mat('paint', dark).box(-3.4, y1 - 0.2, Math.min(zf, zo + s * 0.05), 3.4, y1 - 0.12, Math.max(zf, zo + s * 0.05));
      ob.box(-3.4, y0 + 0.04, Math.min(zf, zo + s * 0.05), 3.4, y0 + 0.12, Math.max(zf, zo + s * 0.05));
      ob.mat('galv', [0.5, 0.5, 0.48]).box(1.2, 2.2, Math.min(zo, zo + s * 0.06), 1.28, 2.9, Math.max(zo, zo + s * 0.06));
      ladder(ob, s * (hl - 0.45), 0.6, y1, s * (hw + 0.06));
    }
    // brake wheel on one end
    ob.mat('paint', [0.85, 0.7, 0.12]).pushT(hl + 0.16, 3.2, 0.6, 0, 0, PI / 2).cyl(0.3, -0.02, 0.02, 14).pop();
    ctx.col(-hl, y0, -hw - 0.07, hl, y1 + 0.09, hw + 0.07, 'metal', W.BLOCK, 'wagon');
    ctx.end();
  }
  // open hopper wagon: a high box with V-shaped discharge chutes below, part filled with ore
  function hopperCar(ctx, x, z, o = {}) {
    const L = 11, hl = L / 2, hw = 1.48, yb = 2.0, yt = 3.72, tint = o.tint || [0.34, 0.35, 0.34];
    ctx.at(x, 0, z, 0);
    wagonBase(ctx, L);
    const b = ctx.lm, ob = ctx.obj, i = 0.06;
    b.mat('plate', tint);
    b.box(-hl, yb, -hw, hl, yt, hw, 0b001100);
    // inside faces, seen over the rim
    qd(b, [[-hl + i, yt - 0.9, -hw + i], [hl - i, yt - 0.9, -hw + i], [hl - i, yt, -hw + i], [-hl + i, yt, -hw + i]], [0, 0, 1]);
    qd(b, [[-hl + i, yt - 0.9, hw - i], [hl - i, yt - 0.9, hw - i], [hl - i, yt, hw - i], [-hl + i, yt, hw - i]], [0, 0, -1]);
    qd(b, [[-hl + i, yt - 0.9, -hw + i], [-hl + i, yt - 0.9, hw - i], [-hl + i, yt, hw - i], [-hl + i, yt, -hw + i]], [1, 0, 0]);
    qd(b, [[hl - i, yt - 0.9, -hw + i], [hl - i, yt - 0.9, hw - i], [hl - i, yt, hw - i], [hl - i, yt, -hw + i]], [-1, 0, 0]);
    b.mat('plate', tint.map(v => v * 1.1)).box(-hl - 0.03, yt, -hw - 0.03, hl + 0.03, yt + 0.06, hw + 0.03, 0b000100);
    b.mat('gravel', o.load || [0.42, 0.3, 0.24]);
    qd(b, [[-hl + i, yt - 0.85, -hw + i], [hl - i, yt - 0.85, -hw + i], [hl - i, yt - 0.85, hw - i], [-hl + i, yt - 0.85, hw - i]], [0, 1, 0]);
    // chutes
    b.mat('plate', tint.map(v => v * 0.85));
    for (const cx of [-2.75, 0, 2.75]) {
      const a = 1.3, c = 0.36, yl = 1.05, zw = hw - 0.05, zc = 0.42;
      qd(b, [[cx - c, yl, zc], [cx + c, yl, zc], [cx + a, yb, zw], [cx - a, yb, zw]], V3.norm([0, 0, 0], [0, -0.75, 0.66]));
      qd(b, [[cx + c, yl, -zc], [cx - c, yl, -zc], [cx - a, yb, -zw], [cx + a, yb, -zw]], V3.norm([0, 0, 0], [0, -0.75, -0.66]));
      qd(b, [[cx + c, yl, zc], [cx + c, yl, -zc], [cx + a, yb, -zw], [cx + a, yb, zw]], V3.norm([0, 0, 0], [0.6, -0.8, 0]));
      qd(b, [[cx - c, yl, -zc], [cx - c, yl, zc], [cx - a, yb, zw], [cx - a, yb, -zw]], V3.norm([0, 0, 0], [-0.6, -0.8, 0]));
      ob.mat('paint', dark).box(cx - c - 0.04, yl - 0.18, -zc - 0.04, cx + c + 0.04, yl, zc + 0.04);
    }
    for (const s of [-1, 1]) ladder(ob, s * (hl - 0.4), 1.2, yt, s * (hw + 0.04));
    // ribs
    ob.mat('paint', tint.map(v => v * 0.7));
    for (let k = -4; k <= 4; k++) for (const s of [-1, 1]) ob.box(k * 1.2 - 0.05, yb, s * hw, k * 1.2 + 0.05, yt, s * (hw + 0.05));
    ctx.col(-hl, 1.0, -hw - 0.05, hl, yt + 0.06, hw + 0.05, 'metal', W.BLOCK, 'wagon');
    ctx.end();
  }
  function tankCar(ctx, x, z, o = {}) {
    const L = 12, hl = L / 2, R = 1.32, yc = 2.55, tint = o.tint || [0.07, 0.07, 0.075];
    ctx.at(x, 0, z, 0);
    wagonBase(ctx, L);
    const b = ctx.obj;
    b.mat('paint', tint);
    b.pushT(0, yc, 0, 0, 0, PI / 2).cyl(R, -hl + 0.55, hl - 0.55, 22).pop();
    for (const s of [-1, 1]) b.pushT(s * (hl - 0.55), yc, 0, 0, 0, -s * PI / 2).lathe([[R, 0], [R * 0.93, 0.25], [R * 0.68, 0.45], [0.001, 0.55]], 22).pop();
    // hazard band and placard, dome, walkway with handrails
    b.mat('paint', o.band || [0.72, 0.7, 0.66]).pushT(0, yc, 0, 0, 0, PI / 2).cyl(R + 0.008, -0.6, 0.6, 22).pop();
    b.mat('paint', [0.9, 0.45, 0.1]).box(-0.35, yc - 0.3, R + 0.02, 0.35, yc + 0.3, R + 0.04);
    b.mat('paint', [0.9, 0.45, 0.1]).box(-0.35, yc - 0.3, -R - 0.04, 0.35, yc + 0.3, -R - 0.02);
    b.mat('paint', tint).pushT(0, yc + R - 0.08, 0).can(0.45, 0, 0.42, 14).pop();
    b.mat('grate', [0.5, 0.5, 0.48]).box(-1.2, yc + R + 0.32, -0.9, 1.2, yc + R + 0.36, 0.9);
    b.mat('galv', [0.75, 0.72, 0.2]);
    for (const s of [-1, 1]) b.tube([[-1.2, yc + R + 1.25, s * 0.9], [1.2, yc + R + 1.25, s * 0.9]], 0.02, 4);
    // saddles over the bogies
    b.mat('paint', dark);
    for (const s of [-1, 1]) b.box(s * (hl - 2.1) - 0.45, 1.1, -1.0, s * (hl - 2.1) + 0.45, yc - R + 0.25, 1.0);
    for (const s of [-1, 1]) ladder(b, 0, 1.2, yc + R + 0.35, s * (R + 0.05));
    // the tank is round: a cross of two boxes and a square between them follow its section (one square box left the four
    // long corners standing in the air); the saddles and the dome walkway on their own
    ctx.col(-hl + 0.2, yc - R * 0.5, -R, hl - 0.2, yc + R * 0.5, R, 'metal', W.BLOCK, 'tank wagon');
    ctx.col(-hl + 0.2, yc - R, -R * 0.5, hl - 0.2, yc + R, R * 0.5, 'metal', W.BLOCK, 'tank wagon');
    ctx.col(-hl + 0.2, yc - R * 0.78, -R * 0.78, hl - 0.2, yc + R * 0.78, R * 0.78, 'metal', W.BLOCK, 'tank wagon');
    for (const sg of [-1, 1]) ctx.col(sg * (hl - 2.1) - 0.45, 1.12, -1.0, sg * (hl - 2.1) + 0.45, yc - R + 0.25, 1.0, 'metal', W.BLOCK, 'tank wagon');
    ctx.col(-1.2, yc + R - 0.1, -0.9, 1.2, yc + R + 0.4, 0.9, 'metal', W.SOLID, 'tank wagon');
    ctx.end();
  }
  // flat wagon with two short containers on it
  function flatCar(ctx, x, z, o = {}) {
    const L = 13.4, hl = L / 2;
    ctx.at(x, 0, z, 0);
    wagonBase(ctx, L);
    ctx.lm.mat('plate', [0.22, 0.2, 0.19]).box(-hl, 1.12, -1.42, hl, 1.3, 1.42);
    ctx.obj.mat('paint', [0.85, 0.68, 0.1]);
    for (const k of [-1, 1]) for (const s of [-1, 1]) ctx.obj.box(k * 6.0 - 0.1, 1.3, s * 1.2 - 0.1, k * 6.0 + 0.1, 1.38, s * 1.2 + 0.1);
    ctx.col(-hl, 0.76, -1.42, hl, 1.3, 1.42, 'metal');
    ctx.end();
    PROP.container(ctx, x - 3.15, 1.3, z, 0, { tint: o.tA || C.blue });
    PROP.container(ctx, x + 3.15, 1.3, z, PI, { tint: o.tB || C.green });
  }
  // a double-cab shunting locomotive (both ends alike, so it reads the same from either team's side)
  function loco(ctx, x, z, o = {}) {
    const L = 16.6, hl = L / 2, hw = 1.48, y0 = 1.15, y1 = 3.9, tint = o.tint || [0.68, 0.5, 0.11], band = [0.15, 0.15, 0.16];
    ctx.at(x, 0, z, 0);
    const b = ctx.lm, ob = ctx.obj;
    bogie(ctx, -hl + 3.3, 3); bogie(ctx, hl - 3.3, 3);
    ob.mat('paint', dark).box(-hl, 0.78, -1.45, hl, 1.15, 1.45);
    for (const s of [-1, 1]) {
      ob.mat('paint', [0.85, 0.15, 0.1]).box(s * hl, 0.78, -1.45, s * (hl + 0.14), 1.2, 1.45);
      ob.mat('rust').box(s * (hl + 0.14), 0.88, -0.14, s * (hl + 0.62), 1.06, 0.14);
      for (const zz of [-0.95, 0.95]) ob.mat('galv', [0.6, 0.6, 0.58]).pushT(s * (hl + 0.14), 1.0, zz, 0, 0, -s * PI / 2).cyl(0.17, 0, 0.36, 10).pop();
    }
    // long hood between two cabs
    b.mat('paint', tint).box(-hl + 2.6, y0, -1.2, hl - 2.6, 3.35, 1.2);
    b.mat('paint', band).box(-hl + 2.6, y0, -1.21, hl - 2.6, 1.55, 1.21, 0b001100);
    b.mat('plate', [0.25, 0.25, 0.25]).box(-hl + 2.6, 3.35, -1.1, hl - 2.6, 3.42, 1.1, 0b000100);
    ob.mat('grate', [0.35, 0.35, 0.35]);
    for (const k of [-3, -1, 1, 3]) ob.box(k * 1.1 - 0.45, 2.0, -1.22, k * 1.1 + 0.45, 3.0, -1.2), ob.box(k * 1.1 - 0.45, 2.0, 1.2, k * 1.1 + 0.45, 3.0, 1.22);
    ob.mat('paint', dark).pushT(0.9, 3.42, 0).cyl(0.16, 0, 0.45, 10).pop();
    ob.mat('paint', dark).pushT(-0.9, 3.42, 0).cyl(0.16, 0, 0.45, 10).pop();
    // walkways along the hood with handrails
    b.mat('tread', [0.4, 0.4, 0.38]).box(-hl + 2.6, y0 - 0.02, -hw, hl - 2.6, y0 + 0.03, -1.2, 0b000100).box(-hl + 2.6, y0 - 0.02, 1.2, hl - 2.6, y0 + 0.03, hw, 0b000100);
    ob.mat('galv', [0.85, 0.7, 0.15]);
    for (const s of [-1, 1]) {
      ob.tube([[-hl + 2.7, 2.2, s * (hw - 0.04)], [hl - 2.7, 2.2, s * (hw - 0.04)]], 0.022, 5);
      for (let k = 0; k <= 4; k++) { const xx = lerp(-hl + 2.7, hl - 2.7, k / 4); ob.tube([[xx, y0, s * (hw - 0.04)], [xx, 2.2, s * (hw - 0.04)]], 0.02, 4); }
    }
    // cabs at both ends with windscreens and side windows
    for (const s of [-1, 1]) {
      const xa = s * (hl - 2.6), xb = s * (hl - 0.05);
      b.mat('paint', tint).box(Math.min(xa, xb), y0, -hw, Math.max(xa, xb), y1, hw);
      b.mat('paint', band).box(Math.min(xa, xb), y0, -hw - 0.01, Math.max(xa, xb), 1.55, hw + 0.01, 0b001100);
      b.mat('plate', [0.24, 0.24, 0.24]).box(Math.min(xa, xb) - 0.04, y1, -hw - 0.04, Math.max(xa, xb) + 0.04, y1 + 0.1, hw + 0.04, 0b000100);
      b.mat('glass', [0.25, 0.3, 0.32]);
      for (const zz of [-0.72, 0.72]) qd(b, [[xb + s * 0.005, 2.55, zz - 0.55], [xb + s * 0.005, 2.55, zz + 0.55], [xb + s * 0.005, 3.55, zz + 0.55], [xb + s * 0.005, 3.55, zz - 0.55]], [s, 0, 0]);
      for (const zs of [-1, 1]) qd(b, [[xa + s * 0.35, 2.55, zs * (hw + 0.005)], [xa + s * 1.9, 2.55, zs * (hw + 0.005)], [xa + s * 1.9, 3.5, zs * (hw + 0.005)], [xa + s * 0.35, 3.5, zs * (hw + 0.005)]], [0, 0, zs]);
      // headlights and tail lights
      ob.em = 140; ob.mat('lamp', [1, 0.95, 0.8]).box(xb, 3.68, -0.12, xb + s * 0.05, 3.8, 0.12);
      ob.em = 90; ob.mat('lamp', [1, 0.1, 0.05]); for (const zz of [-1.1, 1.1]) ob.box(xb, 1.7, zz - 0.09, xb + s * 0.05, 1.86, zz + 0.09);
      ob.em = 0;
      ob.mat('paint', [0.85, 0.7, 0.12]); for (const zz of [-1.0, 1.0]) ob.tube([[xb + s * 0.08, 1.2, zz], [xb + s * 0.08, 2.4, zz]], 0.02, 4);
    }
    PROP.sign(ctx, 0, 1.7, -1.215, PI, 'signCode', 1.2, 0.5);
    ctx.col(-hl, 0.78, -hw, hl, y1 + 0.1, hw, 'metal', W.BLOCK, 'locomotive');
    ctx.end();
  }
  // buffer stop at the end of a siding; dir = +1 when the rails end toward +x
  function bufferStop(ctx, x, z, dir) {
    ctx.at(x, 0, z, 0);
    const b = ctx.obj;
    b.mat('paint', [0.72, 0.14, 0.09]).box(-0.16, 0.7, -1.35, 0.16, 1.2, 1.35);
    for (const s of [-1, 1]) b.mat('galv', [0.55, 0.55, 0.52]).box(-dir * 0.16, 0.84, s * 0.85 - 0.16, -dir * 0.52, 1.08, s * 0.85 + 0.16);
    b.mat('rust', [0.45, 0.4, 0.36]);
    for (const s of [-1, 1]) qd(b, [[0, 1.1, s * 1.2 - 0.08], [0, 1.1, s * 1.2 + 0.08], [dir * 1.6, 0.0, s * 1.2 + 0.08], [dir * 1.6, 0.0, s * 1.2 - 0.08]], V3.norm([0, 0, 0], [dir * 0.57, 0.82, 0]), { noLM: true }), b.box(dir * 0.1, 0, s * 1.2 - 0.06, dir * 1.6, 0.12, s * 1.2 + 0.06);
    b.mat('paint', dark).box(-0.03, 1.2, -0.03, 0.03, 1.55, 0.03);
    b.em = 160; b.mat('lamp', [1, 0.08, 0.04]).box(-0.07, 1.55, -0.07, 0.07, 1.68, 0.07); b.em = 0;
    // walking: one block; bullets and sight: only the beam and its buffers (it stands on open struts)
    ctx.col(-0.55, 0, -1.35, 0.55, 1.2, 1.35, 'metal', W.SOLID);
    ctx.col(Math.min(-dir * 0.52, 0.16), 0.7, -1.35, Math.max(-dir * 0.52, -0.16), 1.2, 1.35, 'metal', W.BLOCK);
    ctx.end();
  }
  // track: ballast bed with sleepers (one textured strip lined up with the rails) and two steel rails
  function track(ctx, z, x0, x1) {
    const g = ctx.gnd;
    g.mat('track').uv(0, 0.5 + z / 3.2);
    qd(g, [[x0, 0.004, z - 1.6], [x1, 0.004, z - 1.6], [x1, 0.004, z + 1.6], [x0, 0.004, z + 1.6]], [0, 1, 0]);
    g.uv();
    W.add(x0, -0.5, z - 1.5, x1, 0.002, z + 1.5, 'dirt', W.BLOCK, 'track');
    const ob = ctx.obj;
    for (const s of [-1, 1]) {
      const zc = z + s * 0.72;
      ob.mat('rust', [0.42, 0.38, 0.35]).box(x0, 0.03, zc - 0.07, x1, 0.06, zc + 0.07, 0b000011).box(x0, 0.06, zc - 0.012, x1, 0.15, zc + 0.012, 0b000111);
      ob.mat('galv', [0.78, 0.76, 0.74]).box(x0, 0.15, zc - 0.035, x1, 0.19, zc + 0.035, 0b000011);
    }
  }
  // lineside signal: a mast with a lamp head (red, yellow or green) and a ladder
  function signal(ctx, x, z, yaw, aspect = 'r') {
    const b = ctx.obj; ctx.at(x, 0, z, yaw);
    b.mat('galv', [0.6, 0.6, 0.58]).lathe([[0.09, 0], [0.07, 4.2], [0.06, 4.4]], 8);
    b.mat('concrete', [0.6, 0.6, 0.58]).box(-0.3, 0, -0.3, 0.3, 0.3, 0.3);
    b.mat('paint', [0.08, 0.08, 0.08]).box(-0.22, 3.4, -0.2, 0.22, 4.45, 0.12);
    b.mat('paint', [0.08, 0.08, 0.08]).box(-0.32, 3.3, -0.21, 0.32, 4.55, -0.2);
    const col = { r: [1, 0.06, 0.03], y: [1, 0.62, 0.08], g: [0.2, 1, 0.45] };
    for (const [k, yy] of [['r', 4.2], ['y', 3.95], ['g', 3.7]]) {
      b.em = k === aspect ? 220 : 0; b.mat('lamp', k === aspect ? col[k] : col[k].map(v => v * 0.12));
      b.pushT(0, yy, -0.21, 0, PI / 2).disc(0, 0.075, 10, 1).pop();
    }
    b.em = 0;
    ctx.col(-0.3, 0, -0.3, 0.3, 0.3, 0.3, 'concrete'); ctx.col(-0.09, 0, -0.09, 0.09, 4.4, 0.09, 'metal');
    ctx.end();
  }
  // floodlight mast over the sidings: one very bright metal halide lamp cluster
  function floodTower(ctx, x, z, h = 15) {
    const b = ctx.obj; ctx.at(x, 0, z, 0);
    b.mat('galv', [0.62, 0.62, 0.6]).lathe([[0.3, 0], [0.24, h * 0.4], [0.15, h]], 10);
    b.mat('concrete', [0.62, 0.6, 0.58]).box(-0.7, 0, -0.7, 0.7, 0.55, 0.7);
    b.mat('paint', [0.25, 0.25, 0.25]).box(-1.3, h - 0.1, -0.2, 1.3, h + 0.15, 0.2);
    for (const xx of [-1.0, -0.35, 0.35, 1.0]) for (const s of [-1, 1]) {
      b.mat('paint', [0.3, 0.3, 0.3]).pushT(xx, h + 0.3, s * 0.32, 0, -s * 0.6, 0).box(-0.26, -0.2, -0.05, 0.26, 0.2, 0.18).pop();
      b.em = 255; b.mat('lamp', [1, 1, 0.96]).pushT(xx, h + 0.3, s * 0.32, 0, -s * 0.6, 0).box(-0.23, -0.17, -0.07, 0.23, 0.17, -0.05).pop(); b.em = 0;
    }
    ctx.col(-0.7, 0, -0.7, 0.7, 0.55, 0.7, 'concrete'); ctx.col(-0.28, 0, -0.28, 0.28, h, 0.28, 'metal');
    ctx.end();
    ctx.lamp(x, h - 0.2, z, HALIDE, 46, -2);
    ctx.lamps[ctx.lamps.length - 1].glint = true;
  }
  // sodium street lamp on a post; the arm reaches toward local -z
  function sodiumPost(ctx, x, z, yaw, h = 7.4) {
    const b = ctx.obj; ctx.at(x, 0, z, yaw);
    b.mat('galv', [0.55, 0.55, 0.53]).lathe([[0.11, 0], [0.09, h * 0.5], [0.06, h]], 8);
    b.tube([[0, h - 0.1, 0], [0, h + 0.18, -0.5], [0, h + 0.12, -1.3]], 0.05, 6);
    b.mat('paint', [0.22, 0.22, 0.22]).pushT(0, h + 0.07, -1.45).box(-0.2, -0.07, -0.34, 0.2, 0.09, 0.18).pop();
    b.em = 200; b.mat('lamp', [1, 0.6, 0.22]).pushT(0, h - 0.005, -1.45).box(-0.17, -0.014, -0.3, 0.17, 0.0, 0.14).pop(); b.em = 0;
    b.mat('concrete', [0.55, 0.55, 0.53]).box(-0.3, 0, -0.3, 0.3, 0.35, 0.3);
    ctx.col(-0.3, 0, -0.3, 0.3, 0.35, 0.3, 'concrete'); ctx.col(-0.1, 0, -0.1, 0.1, h, 0.1, 'metal');
    ctx.end();
    ctx.lamp(x - Math.sin(yaw) * 1.45, h - 0.3, z - Math.cos(yaw) * 1.45, SODIUM, 17, -2);
    ctx.lamps[ctx.lamps.length - 1].glint = true;
  }
  // a lamp fixture hanging under a canopy or ceiling (outdoor by default)
  function hangLamp(ctx, x, y, z, c, r, room = -2) {
    const b = ctx.obj;
    b.mat('paint', [0.3, 0.3, 0.3]).box(x - 0.25, y - 0.12, z - 0.18, x + 0.25, y, z + 0.18);
    b.em = 170; b.mat('lamp', [1, 0.92, 0.78]).box(x - 0.21, y - 0.135, z - 0.14, x + 0.21, y - 0.12, z + 0.14); b.em = 0;
    ctx.lamp(x, y - 0.3, z, c, r, room);
  }
  // horizontal fuel tank on two cradles
  function fuelTank(ctx, x, z, L, R = 1.45) {
    const b = ctx.obj, yc = R + 0.55;
    b.mat('paint', [0.62, 0.62, 0.58]).pushT(x, yc, z, 0, 0, PI / 2).cyl(R, -L / 2, L / 2, 22).pop();
    for (const s of [-1, 1]) b.pushT(x + s * L / 2, yc, z, 0, 0, -s * PI / 2).lathe([[R, 0], [R * 0.85, 0.22], [0.001, 0.32]], 22).pop();
    b.mat('concrete', [0.6, 0.58, 0.55]);
    for (const s of [-1, 1]) b.box(x + s * L * 0.3 - 0.35, 0, z - R * 0.8, x + s * L * 0.3 + 0.35, yc - R * 0.5, z + R * 0.8);
    b.mat('paint', [0.85, 0.15, 0.1]).box(x - 0.6, yc + R - 0.1, z - 0.6, x + 0.6, yc + R + 0.15, z + 0.6);
    W.add(x - L / 2 - 0.3, 0, z - R, x + L / 2 + 0.3, yc + R, z + R, 'metal', W.BLOCK, 'fuel tank');
  }
  // sloped ramp along x from (x0, y0) to (x1, y1), with stepped collision
  function ramp(ctx, x0, x1, z0, z1, y0, y1) {
    const b = ctx.lm; b.mat('concrete', [0.72, 0.7, 0.66]);
    const n = V3.norm([0, 0, 0], [-(y1 - y0), Math.abs(x1 - x0), 0].map((v, i) => i === 0 ? v * Math.sign(x1 - x0) : v));
    qd(b, [[x0, y0, z0], [x1, y1, z0], [x1, y1, z1], [x0, y0, z1]], n);
    qd(b, [[x0, 0, z0], [x1, 0, z0], [x1, y1, z0], [x0, y0, z0]], [0, 0, -1]);
    qd(b, [[x0, 0, z1], [x1, 0, z1], [x1, y1, z1], [x0, y0, z1]], [0, 0, 1]);
    const steps = Math.ceil((y1 - y0) / 0.1);
    for (let k = 0; k < steps; k++) {
      const t0 = k / steps, t1 = (k + 1) / steps, xa = lerp(x0, x1, t0), xb = x1, y = lerp(y0, y1, t1);
      W.add(Math.min(xa, xb), -0.1, z0, Math.max(xa, xb), y, z1, 'concrete', W.BLOCK, 'ramp');
    }
  }
  // signalman's lever frame: a row of levers along local x
  function leverFrame(ctx, x, y, z, yaw, n = 14) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    b.mat('paint', [0.18, 0.17, 0.16]).box(-n * 0.11 - 0.1, 0, -0.25, n * 0.11 + 0.1, 0.5, 0.25);
    const cols = [[0.75, 0.1, 0.08], [0.75, 0.1, 0.08], [0.1, 0.12, 0.12], [0.12, 0.25, 0.6], [0.95, 0.75, 0.12]];
    for (let k = 0; k < n; k++) {
      const xx = (k - (n - 1) / 2) * 0.22, back = (k * 7) % 3 === 0;
      b.mat('galv', [0.75, 0.74, 0.7]).tube([[xx, 0.5, 0], [xx, 1.35, back ? 0.18 : -0.12]], 0.022, 5);
      b.mat('paint', cols[(k * 3) % cols.length]).box(xx - 0.05, 1.05, (back ? 0.13 : -0.08) - 0.03, xx + 0.05, 1.18, (back ? 0.13 : -0.08) + 0.03);
    }
    ctx.col(-n * 0.11 - 0.1, 0, -0.25, n * 0.11 + 0.1, 0.5, 0.25, 'metal');
    ctx.end();
  }
  // stacked sleepers (timber), a spare wheelset on the floor
  function sleeperStack(ctx, x, z, yaw, n = 4) {
    const b = ctx.lm; ctx.at(x, 0, z, yaw);
    for (let k = 0; k < n; k++) {
      const y = k * 0.16, along = k % 2 === 0;
      b.mat('wood', [0.32, 0.24, 0.17]);
      for (let j = -2; j <= 2; j++) {
        if (along) b.box(-1.3, y, j * 0.3 - 0.12, 1.3, y + 0.16, j * 0.3 + 0.12);
        else b.box(j * 0.5 - 0.12, y, -0.75, j * 0.5 + 0.12, y + 0.16, 0.75);
      }
    }
    ctx.col(-1.3, 0, -0.75, 1.3, n * 0.16, 0.75, 'wood');
    ctx.end();
  }
  function spareWheels(ctx, x, z, yaw) {
    const b = ctx.obj; ctx.at(x, 0, z, yaw);
    for (const xx of [-0.55, 0.55]) {
      ctx.obj.pushT(xx, 0, 0);
      b.mat('rust', [0.5, 0.45, 0.4]);
      for (const s of [-1, 1]) b.pushT(0, 0.5, s * 0.72, 0, -s * PI / 2, 0).lathe([[0.1, -0.06], [0.46, -0.06], [0.48, 0.03], [0.53, 0.06], [0.53, 0.085], [0.1, 0.085]], 14).pop();
      b.mat('paint', dark).pushT(0, 0.5, 0, 0, PI / 2, 0).cyl(0.08, -0.86, 0.86, 8).pop();
      ctx.obj.pop();
    }
    b.mat('wood', [0.3, 0.22, 0.15]).box(-1.2, 0, -1.0, 1.2, 0.08, -0.6).box(-1.2, 0, 0.6, 1.2, 0.08, 1.0);
    ctx.col(-1.1, 0, -0.85, 1.1, 1.0, 0.85, 'metal');
    ctx.end();
  }
  // low trolley with parcels (goods platform)
  function parcelCart(ctx, x, y, z, yaw, seed, m) {
    const b = ctx.obj; ctx.at(x, y, z, yaw);
    const r = RNG(seed);
    b.mat('paint', [0.2, 0.32, 0.22]).box(-1.2, 0.32, -0.62, 1.2, 0.42, 0.62);
    b.mat('paint', dark).box(-1.6, 0.36, -0.04, -1.2, 0.4, 0.04);
    for (const [xx, zz] of [[-0.9, -0.5], [0.9, -0.5], [-0.9, 0.5], [0.9, 0.5]]) b.mat('rubber').pushT(xx, 0.16, zz, 0, PI / 2, 0).cyl(0.16, -0.05, 0.05, 10).pop();
    ctx.col(-1.2, 0, -0.62, 1.2, 0.42, 0.62, 'metal');
    ctx.end();
    for (const lx of [-0.55, 0.55]) PROP.crate(ctx, x + Math.cos(yaw) * lx * m, y + 0.42, z - Math.sin(yaw) * lx * m, yaw + m * r.r(-0.1, 0.1), r.r(0.6, 0.95), r.r(0.4, 0.75), r.r(0.45, 0.65), { ply: lx > 0 });
  }

  // ------------------------------------------------ ground and boundary
  const ZONES = [
    { r: [-42.4, -32.6, 42.4, -19.4], mat: 'concrete', tint: [0.8, 0.79, 0.77], cm: 'concrete' },
    { r: [-42.4, -19.4, 42.4, 3.4], mat: 'gravel', tint: [0.62, 0.6, 0.58], cm: 'dirt' },
    { r: [-42.4, 3.4, 42.4, 9.8], mat: 'asphalt', tint: [1, 1, 1], cm: 'asphalt' },
    { r: [-42.4, 9.8, 42.4, 32.4], mat: 'concrete', tint: [0.72, 0.71, 0.69], cm: 'concrete' },
  ];
  function ground(ctx) {
    const g = ctx.gnd;
    const beds = [];
    for (const [z, hx] of TRACKS) beds.push([-hx, z - 1.6, hx, z + 1.6]);
    for (const z of SHED_ROADS) beds.push([-31, z - 1.6, 31, z + 1.6]);
    const yards = [[-42.4, -7.6, -30.2, 7.6], [30.2, -7.6, 42.4, 7.6]];
    for (const zn of [...ZONES, { r: yards[0], mat: 'concrete', tint: [0.7, 0.69, 0.66], cm: 'concrete', yard: true }, { r: yards[1], mat: 'concrete', tint: [0.7, 0.69, 0.66], cm: 'concrete', yard: true }]) {
      let rects = [zn.r];
      for (const q of beds) rects = GEO.rectSub(rects, q);
      if (!zn.yard) for (const q of yards) rects = GEO.rectSub(rects, q);
      g.mat(zn.mat, zn.tint);
      for (const [x0, z0, x1, z1] of rects) PROP.qd(g, [[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]], [0, 1, 0]);
      W.add(zn.r[0], -1, zn.r[1], zn.r[2], 0, zn.r[3], zn.cm, W.BLOCK, 'ground');
    }
    for (const [z, hx] of TRACKS) track(ctx, z, -hx, hx);
    for (const z of SHED_ROADS) track(ctx, z, -31, 31);
    // painted road edge lines and a pedestrian crossing at the centre
    const lm = ctx.lm; lm.mat('paint', [0.85, 0.82, 0.7]);
    for (const zz of [3.7, 9.5]) lm.box(-30.0, 0, zz - 0.06, 30.0, 0.006, zz + 0.06, 0b111111 ^ 0b001000);
  }
  function perimeter(ctx) {
    const brick = { mat: 'brick', tint: [0.62, 0.58, 0.55] }, panel = { mat: 'concreteWall', tint: [0.66, 0.65, 0.62] };
    PROP.wall(ctx, 'x', -32.25, 0.4, -42.4, 42.4, 0, 5.2, [], brick);
    PROP.wall(ctx, 'x', 32.2, 0.35, -42.4, 42.4, 0, 3.2, [], { ...panel, coping: true });
    for (const s of [-1, 1]) PROP.wall(ctx, 'z', s * 42.2, 0.35, -32.0, 32.0, 0, 4.0, [], { ...brick, coping: [0.5, 0.5, 0.48] });
    W.add(-42.4, 5.2, -32.6, 42.4, 9, -31.9, 'concrete', W.CLIP); W.add(-42.4, 3.2, 32.0, 42.4, 9, 32.4, 'concrete', W.CLIP);
    W.add(-42.4, 4.0, -32.6, -42.0, 9, 32.4, 'concrete', W.CLIP); W.add(42.0, 4.0, -32.6, 42.4, 9, 32.4, 'concrete', W.CLIP);
    // brick piers along the north wall, coping, wire above the south panels
    const lm = ctx.lm; lm.mat('brick', [0.5, 0.46, 0.43]);
    for (let x = -40; x <= 40; x += 5) lm.box(x - 0.3, 0, -32.05, x + 0.3, 5.4, -31.75, 0b010000);
    lm.mat('concrete', [0.5, 0.5, 0.48]).box(-42.4, 5.2, -32.5, 42.4, 5.35, -32.0);
    for (let x = -40; x <= 40; x += 4) lm.mat('concrete', [0.55, 0.55, 0.52]).box(x - 0.08, 0, 32.0, x + 0.08, 3.25, 32.05, 0b100000);
    const ob = ctx.obj; ob.mat('galv', [0.5, 0.5, 0.5]);
    for (let x = -42; x < 42; x += 3) ob.tube([[x, 3.2, 32.2], [x, 3.85, 32.0]], 0.02, 4);
    for (const yy of [3.5, 3.7, 3.85]) ob.tube([[-42.2, yy, 32.12], [42.2, yy, 32.12]], 0.006, 3);
    // the sky reference quad (lightmap texel of open sky, used for distant water)
    ctx.sky.mat('plain'); PROP.qd(ctx.sky, [[0, 60, 0], [1, 60, 0], [1, 60, 1], [0, 60, 1]], [0, 1, 0]);
  }

  // ------------------------------------------------ centre (symmetric pieces on x = 0)
  function centre(ctx) {
    const lm = ctx.lm;
    // ---- goods platform with canopy and office
    PROP.slab(ctx, -24.6, -27.8, 24.6, -19.4, 0, 1.1, [], { top: 'concrete', edge: 'concreteWall', tint: [0.74, 0.73, 0.7] });
    lm.mat('paint', [0.88, 0.72, 0.12]).box(-24.6, 1.1, -20.05, 24.6, 1.106, -19.85, 0b110111);
    lm.mat('concrete', [0.85, 0.84, 0.8]).box(-24.6, 0.98, -19.42, 24.6, 1.12, -19.25, 0b000100);
    PROP.wall(ctx, 'x', -27.95, 0.3, -24.6, 24.6, 1.1, 7.6, [], { mat: 'brick', tint: [0.55, 0.5, 0.47], grounded: true, noBack: false });
    PROP.wall(ctx, 'x', -27.95, 0.3, -24.6, 24.6, 0, 1.1, [], { mat: 'brick', tint: [0.5, 0.46, 0.43], noTop: true, dirt: false });
    // goods doors in the back wall (closed steel shutters)
    for (const xx of [-17.5, -8.5, 8.5, 17.5]) {
      lm.mat('container', [0.36, 0.38, 0.4]).box(xx - 1.9, 1.1, -27.8, xx + 1.9, 4.3, -27.76, 0b011111);
      lm.mat('paint', [0.3, 0.3, 0.3]).box(xx - 2.0, 4.3, -27.8, xx + 2.0, 4.6, -27.6);
    }
    PROP.sign(ctx, 0, 5.6, -27.79, PI, 'signFerrous', 3.2, 1.1);
    // canopy: columns along the platform edge, roof, fascia
    for (const xx of [-21, -14, -7, 7, 14, 21]) PROP.column(ctx, xx, -20.7, 1.1, 5.05, { tint: [0.16, 0.24, 0.19] });
    PROP.slab(ctx, -25.2, -27.8, 25.2, -19.0, 5.05, 5.2, [], { top: 'corrugated', bot: 'corrugated', edge: 'paint', tint: [0.34, 0.36, 0.35], botTint: [0.26, 0.27, 0.27] });
    lm.mat('paint', [0.16, 0.24, 0.19]).box(-25.2, 4.55, -19.1, 25.2, 5.05, -18.95);
    for (const xx of [-21, -14, -7, 0, 7, 14, 21]) PROP.beam(ctx, [xx, 4.95, -27.8], [xx, 4.95, -19.1], 0.22, 0.14, [0.16, 0.24, 0.19]);
    for (const xx of [-17.5, -10.5, -3.5, 3.5, 10.5, 17.5]) hangLamp(ctx, xx, 4.88, -23.2, CANOPY, 10);
    // platform office (on the platform, between the doors)
    const ow = { mat: 'plaster', tint: [0.7, 0.68, 0.62], grounded: true, floor: 1.1 };
    PROP.wall(ctx, 'x', -24.55, 0.2, -3.4, 3.4, 1.1, 4.0, [[-0.6, 0.6, 1.1, 3.3], [-2.9, -1.2, 2.2, 3.2], [1.2, 2.9, 2.2, 3.2]], ow);
    for (const s of [-1, 1]) PROP.wall(ctx, 'z', s * 3.3, 0.2, -27.8, -24.45, 1.1, 4.0, [[-26.8, -25.4, 2.2, 3.2]], { ...ow, noEnds: true });
    PROP.slab(ctx, -3.6, -27.8, 3.6, -24.3, 4.0, 4.2, [], { top: 'plate', bot: 'plaster', edge: 'paint', tint: [0.4, 0.4, 0.38], botTint: [0.8, 0.78, 0.74] });
    const oroom = ctx.room(-3.2, 1.1, -27.8, 3.2, 4.0, -24.65, [0.03, 0.028, 0.025], 'platform office');
    PROP.fluoro(ctx, 0, 3.95, -26.2, 0, oroom, { r: 6, c: TUBE });
    PROP.desk(ctx, -1.8, 1.1, -27.2, PI); PROP.chair(ctx, -1.7, 1.1, -26.4, 0.3);
    PROP.cabinet(ctx, 2.6, 1.1, -27.4, PI, { w: 0.9, h: 1.8, d: 0.4 });
    ctx.mmRect(-3.4, -27.8, 3.4, -24.4, 'u');
    ctx.mmRect(-24.6, -27.8, 24.6, -19.4, 'c');

    // ---- signal box: relay room below, lever room above with windows all round
    const bw = { mat: 'brick', tint: [0.6, 0.42, 0.34] }, uw = { mat: 'plaster', tint: [0.72, 0.7, 0.64] };
    PROP.wall(ctx, 'x', -5.4, 0.3, -3.3, 3.3, 0, 3.0, [[-0.6, 0.6, 0, 2.3]], bw);
    PROP.wall(ctx, 'x', -1.0, 0.3, -3.3, 3.3, 0, 3.0, [[-0.6, 0.6, 0, 2.3]], bw);
    for (const s of [-1, 1]) PROP.wall(ctx, 'z', s * 3.15, 0.3, -5.25, -1.15, 0, 3.0, [[-2.6, -1.8, 1.3, 2.2]], { ...bw, noEnds: true });
    PROP.slab(ctx, -3.3, -5.55, 3.3, -0.85, 3.0, 3.2, [], { top: 'wood', bot: 'plaster', edge: 'paint', tint: [0.62, 0.55, 0.45], botTint: [0.75, 0.73, 0.68] });
    PROP.wall(ctx, 'x', -5.4, 0.25, -3.3, 3.3, 3.2, 6.0, [[-2.9, 2.9, 4.1, 5.6]], uw);
    PROP.wall(ctx, 'x', -1.0, 0.25, -3.3, 3.3, 3.2, 6.0, [[-2.9, 2.9, 4.1, 5.6]], uw);
    for (const s of [-1, 1]) PROP.wall(ctx, 'z', s * 3.15, 0.25, -5.25, -1.15, 3.2, 6.0, [[-3.8, -2.6, 3.2, 5.3], [-2.3, -1.4, 4.1, 5.6], [-5.1, -4.1, 4.1, 5.6]], { ...uw, noEnds: true });
    PROP.slab(ctx, -3.8, -5.95, 3.8, -0.45, 6.0, 6.25, [], { top: 'plate', bot: 'wood', edge: 'paint', tint: [0.3, 0.3, 0.3], botTint: [0.5, 0.42, 0.33] });
    // (window frames, mullions and glass come from PROP.wall); gutters and downpipes off the roof
    for (const [zz, s] of [[-0.45, 1], [-5.95, -1]]) {
      PROP.gutter(ctx, [-3.8, zz], [3.8, zz], 6.23, [0, s], { face: [0.43, 0.3] });
      for (const xx of [-2.95, 2.95]) PROP.downpipe(ctx, xx, zz - s * 0.43, 6.1, 0, [0, s]);
    }
    const lroom = ctx.room(-3.0, 3.2, -5.25, 3.0, 6.0, -1.15, [0.035, 0.032, 0.028], 'signal box');
    const rroom = ctx.room(-3.0, 0, -5.25, 3.0, 3.0, -1.15, [0.02, 0.019, 0.018], 'relay room');
    leverFrame(ctx, 0, 3.2, -4.6, 0, 14);
    PROP.desk(ctx, -2.2, 3.2, -1.65, 0); PROP.chair(ctx, -2.0, 3.2, -2.4, 2.8);
    PROP.cabinet(ctx, 2.5, 3.2, -1.5, 0, { w: 0.8, h: 1.2, d: 0.35, tint: [0.4, 0.3, 0.2] });
    for (const xx of [-1.5, 1.5]) PROP.fluoro(ctx, xx, 5.95, -3.2, 0, lroom, { r: 6, c: TUBE });
    for (const s of [-1, 1]) for (const zz of [-4.8, -1.6]) PROP.cabinet(ctx, s * 2.5, 0, zz, s > 0 ? PI / 2 : -PI / 2, { w: 0.9, h: 2.0, d: 0.5, tint: [0.45, 0.47, 0.45] });
    PROP.bulkhead(ctx, 0, 2.8, -3.2, PI, rroom, { c: [1.6, 1.4, 1.1], r: 5 });
    for (const zz of [-5.56, -0.84]) PROP.sign(ctx, 0, 2.4, zz, zz < -3 ? 0 : PI, 'signBox', 1.5, 0.5);
    ctx.mmRect(-3.3, -5.55, 3.3, -0.85, 'u');

    // ---- weighbridge on the road: steel deck plate and the clerk's hut
    lm.mat('plate', [0.42, 0.42, 0.4]).box(-4.2, 0, 3.9, 4.2, 0.03, 6.5, 0b000100);
    lm.mat('paint', [0.85, 0.68, 0.1]).box(-4.3, 0, 3.8, 4.3, 0.032, 3.9, 0b000100).box(-4.3, 0, 6.5, 4.3, 0.032, 6.6, 0b000100);
    PROP.slab(ctx, -1.8, 6.9, 1.8, 9.5, 0, 2.7, [], { top: 'plate', bot: 'plate', edge: 'brick', tint: [0.6, 0.45, 0.36], noTop: true, noBot: true });
    PROP.slab(ctx, -2.1, 6.6, 2.1, 9.8, 2.7, 2.88, [], { top: 'plate', bot: 'plate', edge: 'paint', tint: [0.3, 0.3, 0.3] });
    lm.mat('glass', [0.16, 0.2, 0.22]);
    for (const s of [-1, 1]) qd(lm, [[s * 1.805, 1.1, 7.4], [s * 1.805, 1.1, 9.0], [s * 1.805, 2.1, 9.0], [s * 1.805, 2.1, 7.4]], [s, 0, 0]);
    qd(lm, [[-1.2, 1.1, 6.895], [1.2, 1.1, 6.895], [1.2, 2.1, 6.895], [-1.2, 2.1, 6.895]], [0, 0, -1]);
    lm.mat('paint', [0.25, 0.32, 0.3]); qd(lm, [[-0.45, 0, 9.505], [0.45, 0, 9.505], [0.45, 2.05, 9.505], [-0.45, 2.05, 9.505]], [0, 0, 1]);
    PROP.bulkhead(ctx, 0, 2.45, 9.52, PI, -2, { c: [2.4, 2.1, 1.6], r: 6 });
    PROP.sign(ctx, 0, 2.15, 6.88, 0, 'signCode', 1.0, 0.42);
    ctx.mmRect(-1.8, 6.9, 1.8, 9.5, 'b');

    // ---- engine shed
    const sw = { mat: 'brick', tint: [0.55, 0.38, 0.3], leafSide: 1 };
    const wins = [[-13.2, -9.8, 4.2, 6.6], [-4.7, -1.3, 4.2, 6.6], [1.3, 4.7, 4.2, 6.6], [9.8, 13.2, 4.2, 6.6]];
    PROP.wall(ctx, 'x', 10.4, 0.4, -15.6, 15.6, 0, 8.5, [[-7.8, -6.4, 0, 2.4], [6.4, 7.8, 0, 2.4], ...wins], sw);
    PROP.wall(ctx, 'x', 29.6, 0.4, -15.6, 15.6, 0, 8.5, [[-11.2, -9.9, 0, 2.3], [9.9, 11.2, 0, 2.3], ...wins], sw);
    for (const s of [-1, 1]) PROP.wall(ctx, 'z', s * 15.4, 0.4, 10.6, 29.4, 0, 8.5, [[13.0, 18.0, 0, 6.0], [20.1, 25.1, 0, 6.0]], { ...sw, noEnds: true });
    PROP.slab(ctx, -15.9, 10.0, 15.9, 30.0, 8.5, 8.8, [], { top: 'corrugated', bot: 'corrugated', edge: 'paint', tint: [0.3, 0.31, 0.32], botTint: [0.2, 0.21, 0.22] });
    for (const xx of [-12, -6, 0, 6, 12]) PROP.beam(ctx, [xx, 8.25, 10.6], [xx, 8.25, 29.4], 0.4, 0.2, [0.2, 0.22, 0.24]);
    for (const s of [-1, 1]) for (const zz of SHED_ROADS) {
      lm.mat('paint', [0.2, 0.2, 0.2]).box(s * 15.62, 6.0, zz - 2.6, s * 15.68, 6.3, zz + 2.6);
      PROP.sign(ctx, s * 15.63, 6.5, zz, s > 0 ? -PI / 2 : PI / 2, 'signShed', 2.4, 1.1);
    }
    // gutters along both eaves, downpipes between the doors and windows, pack lights over the personnel doors
    for (const [zz, s, face] of [[10.0, -1, 10.2], [30.0, 1, 29.8]]) {
      PROP.gutter(ctx, [-15.9, zz], [15.9, zz], 8.78, [0, s], { face: [0.2, 0.3] });
      for (const xx of [-15.2, -5.5, 5.5, 15.2]) PROP.downpipe(ctx, xx, face, 8.65, 0, [0, s]);
    }
    for (const xx of [-7.1, 7.1]) { PROP.wallLight(ctx, xx, 2.75, 10.19, 0, { on: true }); PROP.conduit(ctx, [[xx, 2.9, 10.2], [xx, 3.6, 10.2], [xx + Math.sign(xx) * 1.0, 3.6, 10.2], [xx + Math.sign(xx) * 1.0, 8.4, 10.2]], [0, -1]); }
    for (const s of [-1, 1]) PROP.flashing(ctx, [s * 15.9, 10.0], [s * 15.9, 30.0], 8.8, [s, 0], { drop: 0.3 });
    for (const xx of [-10.55, 10.55]) PROP.wallLight(ctx, xx, 2.65, 29.81, PI, { on: true });
    for (const s of [-1, 1]) for (const zz of [12.0, 27.5]) PROP.vent(ctx, s * 15.61, 7.2, zz, s > 0 ? -PI / 2 : PI / 2, 0.9, 0.6);
    for (const s of [-1, 1]) { PROP.fixture(ctx, 'camera', s * 14.6, 7.4, 10.2, [0, -1]); PROP.fixture(ctx, 'alarm', s * 8.6, 2.6, 10.2, [0, -1]); PROP.fixture(ctx, 'hydrant', s * 12.5, 0, 9.7, [0, -1]); }
    for (const s of [-1, 1]) PROP.fixture(ctx, 'ubox1', s * 3.3, 0, -4.6, [s, 0]);
    // foreman's office on the south mezzanine (its room first, so it wins over the shed in room lookups)
    const fw = { mat: 'plaster', tint: [0.7, 0.68, 0.62] };
    PROP.wall(ctx, 'x', 26.7, 0.2, -3.6, 3.6, 3.6, 6.4, [[-3.0, -0.8, 4.6, 5.8], [0.8, 3.0, 4.6, 5.8]], fw);
    for (const s of [-1, 1]) PROP.wall(ctx, 'z', s * 3.5, 0.2, 26.8, 29.4, 3.6, 6.4, [[27.4, 28.6, 3.6, 5.7]], { ...fw, noEnds: true });
    PROP.slab(ctx, -3.7, 26.6, 3.7, 29.4, 6.4, 6.6, [], { top: 'plate', bot: 'plaster', edge: 'paint', tint: [0.35, 0.35, 0.34], botTint: [0.8, 0.78, 0.74] });
    const froom = ctx.room(-3.4, 3.6, 26.8, 3.4, 6.4, 29.4, [0.035, 0.032, 0.028], 'foreman office');
    const shed = ctx.room(-15.2, 0, 10.6, 15.2, 8.5, 29.4, [0.03, 0.028, 0.026], 'engine shed');
    PROP.fluoro(ctx, 0, 6.35, 28.0, 0, froom, { r: 6, c: TUBE });
    PROP.desk(ctx, -2.0, 3.6, 28.9, PI); PROP.chair(ctx, -1.8, 3.6, 28.1, 0.4);
    PROP.cabinet(ctx, 2.6, 3.6, 29.0, PI, { w: 0.9, h: 1.8, d: 0.4 });
    for (const xx of [-10, 0, 10]) for (const zz of [13.4, 20.4]) hangLamp(ctx, xx, 7.9, zz, BAY, 17, shed);
    ctx.mmRect(-15.6, 10.4, 15.6, 29.6, 'h');
    ctx.mmRect(-3.6, 26.7, 3.6, 29.4, 'u');
    // locomotive on the north road, tank wagons on the south road
    loco(ctx, 0, 15.5);
    // mezzanine catwalk along the south wall
    PROP.catwalk(ctx, -14.9, 26.6, 14.9, 29.4, 3.6, { tint: [0.6, 0.6, 0.58] });
    PROP.railing(ctx, [[-14.1, 26.6], [-3.6, 26.6]], 3.6); PROP.railing(ctx, [[3.6, 26.6], [14.1, 26.6]], 3.6);
    for (const s of [-1, 1]) {
      // stairs climb from the open floor toward the end wall, then a landing turns onto the catwalk
      PROP.stairs(ctx, 'x', s * 8.6, s * 14.1, 26.0, 1.0, 0, 3.6, { tint: C.grey });
      PROP.slab(ctx, Math.min(s * 14.1, s * 14.95), 25.45, Math.max(s * 14.1, s * 14.95), 26.6, 3.4, 3.6, [], { mat: 'tread', tint: C.grey, edge: 'paint' });
    }
    ctx.cps.push({ p: [0, 0, -10.2], lane: 'M' }, { p: [0, 3.2, -3.2], lane: 'U' }, { p: [0, 1.1, -22.0], lane: 'N' }, { p: [0, 0, 19.6], lane: 'S' },
      { p: [0, 0, 6.6], lane: 'S' }, { p: [0, 3.6, 28.0], lane: 'U' }, { p: [0, 0, -16.0], lane: 'N' });
  }

  // ------------------------------------------------ one half (m = 1 west/blue, m = -1 east/red)
  function half(ctx, m) {
    const X = x => m * x, Yw = y => m * y;
    const xr = (a, b) => (m > 0 ? [a, b] : [-b, -a]);
    // barrels take their yaw in the options and tyre stacks take none
    const P = (fn, x, y, z, yaw, ...rest) => fn === 'barrel' ? PROP.barrel(ctx, X(x), y, z, { yaw: Yw(yaw), ...rest[0] })
      : fn === 'tires' ? PROP.tires(ctx, X(x), y, z, ...rest)
      : PROP[fn](ctx, X(x), y, z, fn === 'container' && m < 0 ? PI - yaw : Yw(yaw), ...rest);
    const wallZ = (x, t, z0, z1, y0, y1, holes, o) => PROP.wall(ctx, 'z', X(x), t, z0, z1, y0, y1, holes, o);
    const wallX = (z, t, x0, x1, y0, y1, holes = [], o) => { const [a, b] = xr(x0, x1); return PROP.wall(ctx, 'x', z, t, a, b, y0, y1, holes.map(h => [...xr(h[0], h[1]), h[2], h[3], h[4]]), o); };
    const slab = (x0, z0, x1, z1, y0, y1, holes = [], o) => { const [a, b] = xr(x0, x1); return PROP.slab(ctx, a, z0, b, z1, y0, y1, holes.map(h => { const [p, q] = xr(h[0], h[2]); return [p, h[1], q, h[3]]; }), o); };
    const room = (x0, y0, z0, x1, y1, z1, fill, name) => { const [a, b] = xr(x0, x1); return ctx.room(a, y0, z0, b, y1, z1, fill, name); };
    const mm = (x0, z0, x1, z1, k) => { const [a, b] = xr(x0, x1); ctx.mmRect(a, z0, b, z1, k); };
    const team = m > 0 ? 'blue' : 'red', tcol = m > 0 ? C.teamB : C.teamR;
    const lm = ctx.lm, ob = ctx.obj;

    // ---- crew room (spawn)
    const cw = { mat: 'brick', tint: [0.58, 0.44, 0.38] };
    wallZ(-41.3, 0.3, -7.3, 7.3, 0, 4.2, [], { ...cw, noEnds: true });
    wallZ(-34.15, 0.3, -7.3, 7.3, 0, 4.2, [[-4.8, -2.8, 0, 2.4], [2.8, 4.8, 0, 2.4], [-1.2, 1.2, 1.1, 2.1]], { ...cw, noEnds: true });
    wallX(-7.3, 0.3, -41.45, -34.0, 0, 4.2, [[-38.6, -37.2, 0, 2.3], [-36.2, -35.0, 1.2, 2.1]], cw);
    wallX(7.3, 0.3, -41.45, -34.0, 0, 4.2, [[-38.6, -37.2, 0, 2.3], [-36.2, -35.0, 1.2, 2.1]], cw);
    slab(-41.6, -7.6, -33.8, 7.6, 4.2, 4.5, [], { top: 'plate', bot: 'plaster', edge: 'concrete', tint: [0.42, 0.42, 0.4], botTint: [0.78, 0.76, 0.72] });
    // porch over the east doors, team coloured door frames
    slab(-34.0, -6.0, -32.4, 6.0, 2.85, 3.0, [], { top: 'plate', bot: 'plate', edge: 'paint', tint: [0.3, 0.3, 0.3] });
    for (const zz of [-5.8, 5.8]) { const [a, b] = xr(-32.6, -32.45); ob.mat('galv', [0.5, 0.5, 0.48]).box(a, 0, zz - 0.07, b, 2.85, zz + 0.07); W.add(a, 0, zz - 0.07, b, 2.85, zz + 0.07, 'metal'); }
    lm.mat('paint', tcol);
    for (const [z0, z1] of [[-4.8, -2.8], [2.8, 4.8]]) { const [a, b] = xr(-34.0, -33.97); lm.box(a, 0, z0 - 0.15, b, 2.55, z0, 0b000010 * 0).box(a, 0, z1, b, 2.55, z1 + 0.15).box(a, 2.4, z0 - 0.15, b, 2.55, z1 + 0.15); }
    P('sign', -33.98, 3.2, 0, -PI / 2, m > 0 ? 'signCrewW' : 'signCrewE', 2.4, 0.62);
    const croom = room(-41.15, 0, -7.15, -34.3, 4.2, 7.15, [0.03, 0.028, 0.026], team + ' crew room');
    for (const s of [-1, 1]) PROP.fixture(ctx, 'secLight', X(-37.9), 2.42, s * 7.45, [0, s]);
    PROP.fixture(ctx, 'powerBox', X(-41.15), 1.25, 2.0, [m, 0]);
    for (const zz of [-4.4, 0, 4.4]) P('fluoro', -37.7, 4.15, zz, PI / 2, croom, { r: 7, c: TUBE });
    P('lockers', -40.9, 0, -4.4, -PI / 2, 4); P('lockers', -40.9, 0, 4.4, -PI / 2, 4);
    P('bench', -38.6, 0, -6.75, PI, { w: 2.0 }); P('desk', -36.0, 0, 6.6, 0); P('chair', -36.2, 0, 5.8, 2.9);
    P('cabinet', -40.9, 0, 0, -PI / 2, { w: 0.9, h: 1.8, d: 0.45, sign: true });
    const sp = (x, z) => { const dx = X(-31) - X(x), dz = -z * 0.85; ctx.spawns[team].push({ p: [X(x), 0, z], yaw: Math.atan2(-dx, -dz) }); };
    for (const zz of [-5.2, -1.8, 1.8, 5.2]) sp(-39.2, zz);
    sp(-36.0, -4.0); sp(-36.0, 4.0);
    mm(-41.45, -7.45, -34.0, 7.45, team === 'blue' ? 'B' : 'R');
    // a wall of old sleepers between steel posts screens the doors from the yard
    wallZ(-30.5, 0.24, -5.5, 5.5, 0, 2.4, [], { mat: 'wood', tint: [0.3, 0.23, 0.17], cmat: 'wood' });
    for (let zz = -5.5; zz <= 5.51; zz += 2.75) { const [a, b] = xr(-30.72, -30.28); ob.mat('rust', [0.4, 0.36, 0.33]).box(a, 0, zz - 0.09, b, 2.55, zz + 0.09); }
    mm(-30.62, -5.5, -30.38, 5.5, 'h');

    // ---- north lot beside the platform: containers, a forklift, the platform ramp
    P('container', -35.4, 0, -29.6, 0, { tint: [0.2, 0.3, 0.42] });
    P('container', -35.4, 2.59, -29.6, 0.02, { tint: [0.55, 0.2, 0.12] });
    P('container', -31.2, 0, -25.6, PI / 2, { tint: [0.32, 0.36, 0.3] });
    P('crate', -34.4, 0, -25.0, 0.3, 1.3, 1.1, 1.1);
    P('palletStack', -38.6, 0, -24.6, 0.1, 3);
    P('forklift', -31.8, 0, -21.6, 0.4);
    P('dumpster', -40.6, 0, -19.2, PI / 2);
    P('gasBottles', -41.6, 0, -27.0, PI / 2);
    { const [a, b] = xr(-28.8, -24.6); ramp(ctx, m > 0 ? a : b, m > 0 ? b : a, -27.3, -21.2, 0, 1.1); }
    sodiumPost(ctx, X(-36.5), -21.4, m > 0 ? -PI / 2 : PI / 2);
    // platform cargo
    parcelCart(ctx, X(-17.0), 1.1, -23.0, Yw(0.1), 11, m);
    parcelCart(ctx, X(-9.5), 1.1, -25.6, Yw(-0.15), 21, m);
    P('palletStack', -21.6, 1.1, -26.4, 0, 4);
    P('crate', -13.0, 1.1, -21.6, 0.2, 1.2, 1.1, 1.0);
    P('crate', -13.0, 2.2, -21.6, 0.5, 0.8, 0.7, 0.8, { ply: true });
    P('bigBag', -6.2, 1.1, -21.2, 0); P('bigBag', -5.1, 1.1, -21.3, 0.2);
    P('barrel', -22.8, 1.1, -21.2, 0, { tint: C.blue });
    // stairs from the platform down to the crossing in the centre gap of the first siding
    PROP.stairs(ctx, 'z', -17.2, -19.35, X(-4.6), 1.2, 0, 1.1, { tint: C.grey });

    // ---- sidings: wagons staggered so the lanes between them open and close
    boxcar(ctx, X(-14.0), -17.6, { tint: m > 0 ? [0.38, 0.15, 0.09] : [0.22, 0.28, 0.34] });
    hopperCar(ctx, X(-26.0), -12.6, {});
    tankCar(ctx, X(-7.2), -12.6, {});
    flatCar(ctx, X(-17.0), -7.8, { tA: m > 0 ? C.navy : C.teal, tB: m > 0 ? C.red : C.olive });
    boxcar(ctx, X(-20.8), 1.4, { tint: m > 0 ? [0.27, 0.31, 0.26] : [0.4, 0.19, 0.1], u: 0.3 });
    hopperCar(ctx, X(-6.6), 1.4, { tint: [0.16, 0.16, 0.16], load: [0.2, 0.18, 0.17] });
    for (const [z, hx] of TRACKS) bufferStop(ctx, X(-hx + 0.3), z, -m);
    floodTower(ctx, X(-24.0), -3.4, 15);
    signal(ctx, X(-29.0), -10.2, Yw(-PI / 2), 'r');
    signal(ctx, X(-23.5), -15.1, Yw(PI / 2), m > 0 ? 'g' : 'y');
    signal(ctx, X(-26.0), -1.0, Yw(-PI / 2), 'r');
    // lineside cabinets and a cable drum in the middle lane
    P('cabinet', -15.0, 0, -4.9, 0, { w: 1.1, h: 1.4, d: 0.55, tint: [0.5, 0.53, 0.5] });
    P('cableReel', -10.5, 0, -2.2, 0.4);
    sleeperStack(ctx, X(-19.5), -3.0, 0.08 * m, 4);
    P('jersey', -27.6, 0, -3.2, PI / 2, 2.6);
    // the signal box's outside stair and landing
    PROP.stairs(ctx, 'x', X(-9.3), X(-4.0), -3.2, 1.1, 0, 3.2, { tint: C.grey });
    slab(-4.0, -3.8, -3.3, -2.6, 3.0, 3.2, [], { mat: 'tread', tint: C.grey, edge: 'paint' });
    PROP.bulkhead(ctx, X(-3.32), 5.7, -2.2, Yw(PI / 2), -2, { c: [2.0, 1.8, 1.4], r: 6 });

    // ---- road along the shed
    for (const xx of [-8.5, -20.5, -31.5]) sodiumPost(ctx, X(xx), 9.55, 0);
    P('pickup', -27.0, 0, 6.7, PI / 2, { tint: m > 0 ? [0.55, 0.56, 0.55] : [0.25, 0.3, 0.38] });
    P('jersey', -14.5, 0, 6.6, 0, 3.0);
    P('jersey', -4.4, 0, 5.0, 0.1, 2.6);
    P('barrel', -18.2, 0, 9.0, 0, { tint: C.oxide }); P('barrel', -17.6, 0, 9.3, 0, { tint: C.yellow });

    // ---- engine shed interior (this half)
    tankCar(ctx, X(-9.2), 22.6, { tint: [0.075, 0.1, 0.085], band: [0.9, 0.55, 0.15] });
    P('bench', -11.6, 0, 10.95, 0, { w: 2.4, tools: true, vice: true });
    P('bench', -3.6, 0, 10.95, 0, { w: 2.0, tools: true });
    P('cabinet', -14.8, 0, 12.4, -PI / 2, { w: 0.9, h: 1.9, d: 0.45, tint: [0.55, 0.15, 0.1] });
    P('gasBottles', -1.4, 0, 10.9, 0);
    spareWheels(ctx, X(-11.8), 19.6, 0);
    sleeperStack(ctx, X(-5.0), 19.9, 0, 3);
    P('palletStack', -14.3, 0, 19.0, 0, 3);
    P('barrel', -2.4, 0, 18.4, 0, { tint: C.oxide }); P('barrel', -1.8, 0, 18.9, 0, { tint: dark });
    P('cableReel', -13.6, 0, 27.6, 0.2);
    P('tires', -6.0, 0, 28.6, 0, 3);
    P('crate', -9.0, 0, 28.7, 0, 1.4, 1.1, 1.1);

    // ---- fuel depot outside the shed
    tankCar(ctx, X(-23.5), 22.6, {});
    for (const z of SHED_ROADS) bufferStop(ctx, X(-30.7), z, -m);
    { const [a, b] = xr(-33.6, -20.4); PROP.wall(ctx, 'x', 26.9, 0.3, a, b, 0, 0.95, [], { mat: 'concrete', tint: [0.6, 0.58, 0.55], coping: true }); }
    wallZ(-20.55, 0.3, 27.05, 32.0, 0, 0.95, [], { mat: 'concrete', tint: [0.6, 0.58, 0.55], noEnds: true, coping: true });
    fuelTank(ctx, X(-27.0), 29.5, 9.6, 1.4);
    P('sign', -20.7, 1.2, 28.5, -PI / 2, 'signFuel', 1.1, 0.8);
    PROP.hopper(ctx, X(-24.5), 11.9, { tint: [0.4, 0.42, 0.4], leg: [0.3, 0.3, 0.3] });
    // the sand bunker under the outlet (also keeps soldiers from wedging themselves under the funnel)
    { const [a, b] = xr(-25.3, -23.7); lm.mat('plate', [0.36, 0.34, 0.3]).box(a + 0.05, 0, 11.15, b - 0.05, 1.78, 12.65); W.add(a, 0, 11.1, b, 1.8, 12.7, 'metal', W.BLOCK, 'sand bunker'); }
    // fuel point between the shed roads
    slab(-21.6, 18.0, -17.6, 20.9, 3.6, 3.75, [], { top: 'plate', bot: 'plate', edge: 'paint', tint: [0.75, 0.15, 0.1] });
    for (const xx of [-21.4, -17.8]) for (const zz of [18.2, 20.7]) { const [a, b] = xr(xx - 0.07, xx + 0.07); ob.mat('galv', [0.6, 0.6, 0.58]).box(a, 0, zz - 0.07, b, 3.6, zz + 0.07); W.add(a, 0, zz - 0.07, b, 3.6, zz + 0.07, 'metal'); }
    { const [a, b] = xr(-20.2, -19.2); lm.mat('paint', [0.85, 0.85, 0.82]).box(a, 0, 19.0, b, 1.7, 19.9); W.add(a, 0, 19.0, b, 1.7, 19.9, 'metal', W.BLOCK, 'pump'); }
    hangLamp(ctx, X(-19.6), 3.55, 19.45, [3.2, 3.0, 2.6], 7);
    sodiumPost(ctx, X(-34.5), 19.4, m > 0 ? -PI / 2 : PI / 2);
    P('sign', -30.4, 1.2, 15.5 + 1.3, PI, 'signSiding', 0.6, 0.6);
    P('dumpster', -36.5, 0, 12.0, 0);
    P('palletStack', -38.6, 0, 27.6, 0, 3);
    P('crate', -40.6, 0, 22.6, 0.1, 1.2, 1.0, 1.0);
    // the alley behind the shed
    P('barrel', -6.0, 0, 31.4, 0, { tint: C.blue }); P('barrel', -5.4, 0, 31.6, 0, { tint: C.oxide });
    PROP.bulkhead(ctx, X(-10.55), 2.8, 29.85, 0, -2, { c: [1.6, 1.3, 0.9], r: 6 });

    // decals: oil under the wagons and loco, puddle stains, cracks
    ctx.decal(X(-14.0), 0.01, -17.6, [0, 1, 0], TG.D.oil, 2.4, [1, 1, 1], 0.7, 0.3);
    ctx.decal(X(-6.5), 0.01, -12.6, [0, 1, 0], TG.D.oil, 1.8, [1, 1, 1], 0.6, 1.2);
    ctx.decal(X(-27.0), 0.01, 6.6, [0, 1, 0], TG.D.oil, 1.6, [1, 1, 1], 0.6, 2.2);
    ctx.decal(X(-12.0), 0.01, 7.4, [0, 1, 0], TG.D.crack, 2.8, [1, 1, 1], 0.8, 0.4);
    ctx.decal(X(-36.5), 0.01, 0, [0, 1, 0], TG.D.grime, 2.6, [1, 1, 1], 0.6, 0.9);
    ctx.decal(X(-24.0), 0.01, 19.4, [0, 1, 0], TG.D.oil, 2.0, [1, 1, 1], 0.7, 0.6);
    ctx.decal(X(-5.0), 0.01, 13.0, [0, 1, 0], TG.D.oil, 1.6, [1, 1, 1], 0.6, 1.8);

    // waypoints for the bots on this side
    // ---- wear and dressing (scans with the HD pack; see PROP and scan.js)
    const sd = 301 + (m > 0 ? 0 : 50);
    P('trashBags', -40.9, 0, -17.55, PI / 2, 2);
    P('trashBags', -34.95, 0, 12.2, PI / 2, 2);
    PROP.rubble(ctx, X(-41.3), 24.3, 0.7, 6, sd);
    PROP.rubble(ctx, X(-39.6), -22.4, 0.8, 6, sd + 1);
    PROP.weeds(ctx, X(-41.4), 25.4, 0.9, 7, sd + 2);
    PROP.weeds(ctx, X(-41.3), -21.5, 0.8, 6, sd + 3);
    PROP.cable(ctx, [-7.0, -5.2, -3.4, -1.6, 0, 1.6, 3.4, 5.2, 7.0].map(zz => [X(-41.13), 3.4, zz]), { sag: 0.07 });

    ctx.cps.push({ p: [X(-14), 1.1, -23.5], lane: 'N' }, { p: [X(-37), 0, -22.0], lane: 'N' }, { p: [X(-26), 0, -9.9], lane: 'M' }, { p: [X(-14), 0, -3.3], lane: 'M' },
      { p: [X(-11), 0, -14.8], lane: 'M' }, { p: [X(-24), 0, 19.4], lane: 'S' }, { p: [X(-10), 0, 12.4], lane: 'S' }, { p: [X(-20), 0, 6.6], lane: 'S' }, { p: [X(-12), 3.6, 28.0], lane: 'U' });
  }

  // ------------------------------------------------ the town around the yard: dark blocks with lit windows, chimneys with beacons
  function far(ctx) {
    const b = ctx.far, r = RNG(9177);
    const block = (x, z, w, d, h) => {
      b.em = 9; b.mat('facade', [1, 1, 1]);
      b.box(x - w / 2, -2, z - d / 2, x + w / 2, h, z + d / 2, 0b001100);
      b.em = 0; b.mat('plain', [0.025, 0.025, 0.027]); qd(b, [[x - w / 2, h, z - d / 2], [x + w / 2, h, z - d / 2], [x + w / 2, h, z + d / 2], [x - w / 2, h, z + d / 2]], [0, 1, 0]);
      if (h > 34 && r.f() < 0.6) { b.em = 255; b.mat('lamp', [1, 0.08, 0.04]).box(x - 0.4, h, z - 0.4, x + 0.4, h + 0.6, z + 0.4); b.em = 0; }
    };
    for (let k = 0; k < 60; k++) {
      const side = k % 4, d = r.r(70, 230), t = r.r(-1, 1);
      let x, z;
      if (side === 0) { x = t * 220; z = d; } else if (side === 1) { x = t * 220; z = -d; } else if (side === 2) { x = d; z = t * 200; } else { x = -d; z = t * 200; }
      block(x, z, r.r(14, 40), r.r(14, 34), r.r(10, 26) * (1 + (d > 150 ? r.f() * 2 : r.f() * 0.6)));
    }
    // two chimneys with red beacons to the south east and north west
    for (const [x, z] of [[150, 120], [-170, -110]]) {
      b.mat('plain', [0.03, 0.03, 0.03]).pushT(x, 0, z).lathe([[4, 0], [2.8, 90], [2.6, 96]], 14).pop();
      b.em = 255; b.mat('lamp', [1, 0.06, 0.03]); for (const yy of [60, 95]) b.box(x - 0.7, yy, z - 0.7, x + 0.7, yy + 1.0, z + 0.7); b.em = 0;
    }
    // warehouse roofs just past the north wall
    b.mat('plain', [0.03, 0.03, 0.032]);
    for (const [x0, x1, h] of [[-44, -12, 9], [-10, 18, 11.5], [20, 44, 8]]) b.box(x0, 0, -52, x1, h, -33.5, 0b001000 ^ 0b001000);
  }

  function build(ctx) {
    ground(ctx);
    perimeter(ctx);
    centre(ctx);
    half(ctx, 1); half(ctx, -1);
    far(ctx);
  }

  MAP.register({
    id: 'ferrous', name: 'Ferrous Sidings', time: 'Night, light rain', blurb: 'A freight yard on the edge of town. A covered goods platform to the north, wagons and a signal box in the sidings, the engine shed and fuel depot to the south.',
    // moonlight through broken cloud, a warm glow from the town on the horizon; lamps do most of the work
    // the sky is a photographed night (Poly Haven "Kloppenheim 07 (Pure Sky)", CC0; tools/sky), turned so its moon is the map's
    env: {
      sun: V3.norm([0, 0, 0], [0.1441, 0.3156, -0.9379]), sunC: [0.034, 0.041, 0.058], zen: [0.0085, 0.0101, 0.0122], hor: [0.0102, 0.0103, 0.0107], gnd: [0.005, 0.005, 0.0055],
      fog: [0.012, 0.012, 0.013], fogD: 0.016, fogP: [0, 0.05, 0.35, 0.86], atm: [0.6, 1.0], cloud: 0.58, gAlb: 0.22, ldrExp: 2.6, occ: [0.004, 0.004, 0.005],
    },
    look: { key: 0.09, con: 0.55, sat: 1.04, wb: [1.0, 1.0, 1.0], bloom: 0.05 },
    water: [0.05, 0.06, 0.06], sea: [0.02, 0.025, 0.03], wet: 0.6, stars: 0.8, rain: 0.7, outLight: [0.07, 0.075, 0.09], ambience: 'rain', expMax: 3, grain: 1.8,
    mm: { bg: '#2c2d2f', water: '#3a4c55', bands: [['#323335', -30.2, 3.4, 30.2, 9.8], ...TRACKS.map(([z, hx]) => ['#252628', -hx, z - 1.6, hx, z + 1.6]), ...SHED_ROADS.map(z => ['#252628', -31, z - 1.6, 31, z + 1.6])] },
    labels: [[0, -23.5, 'GOODS PLATFORM'], [0, -6.6, 'SIGNAL BOX'], [0, 20, 'ENGINE SHED'], [-37.7, 0.6, 'BLUE'], [37.7, 0.6, 'RED'], [-27, 25.5, 'FUEL DEPOT'], [27, 25.5, 'FUEL DEPOT'], [-18, -10.2, 'SIDINGS'], [18, -10.2, 'SIDINGS'], [0, 5.2, 'WEIGHBRIDGE']],
    // zone control: the junctions either side of the signal box and the floor of the engine shed
    zones: [{ id: 'A', name: 'West junction', p: [-14, 0, -3.3], r: 4 }, { id: 'B', name: 'Engine shed', p: [0, 0, 19.5], r: 3.5 }, { id: 'C', name: 'East junction', p: [14, 0, -3.3], r: 4 }],
    build,
  });
  return { build };
})();
