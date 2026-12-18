// ---------- models: soldiers (skinned, parts built in bone space), first-person arms, weapons, attachments, grenade, casings ----------
// Every vertex of a skinned mesh is written in the space of the bone it moves with (AN.BONES), so the
// shader needs only the bone's world matrix. Torso bones grow up (+y) from their joint, limbs grow down (-y).
// Weapon space: origin at the top of the pistol grip, -z toward the muzzle, +y up (see WP.DEFS pts).
const MD = (() => {
  // team colour (rgb, mix amount) for faces flagged with bit 0
  const TEAM = { blue: new Float32Array([0.16, 0.42, 0.98, 0.86]), red: new Float32Array([0.95, 0.22, 0.14, 0.86]) };
  // kit per team: blue wears grey-blue gear, red wears sand gear, so the two sides read apart at a distance
  const KIT = {
    blue: { camo: 'camoBlue', cloth: [0.92, 0.95, 1.0], gear: [0.4, 0.45, 0.5], helm: [0.36, 0.4, 0.45], pad: [0.2, 0.22, 0.25] },
    red: { camo: 'camoTan', cloth: [1.0, 0.97, 0.92], gear: [0.68, 0.57, 0.4], helm: [0.6, 0.51, 0.37], pad: [0.3, 0.26, 0.2] },
  };
  // weapon finishes: receiver, furniture, steel parts
  const FIN = {
    black: { rec: ['anodized', [0.2, 0.2, 0.21]], furn: ['polymer', [0.15, 0.15, 0.16]], steel: ['gunmetal', [0.34, 0.34, 0.36]] },
    tan: { rec: ['anodized', [0.66, 0.55, 0.4]], furn: ['polymer', [0.62, 0.52, 0.37]], steel: ['gunmetal', [0.32, 0.32, 0.33]] },
    olive: { rec: ['gunmetal', [0.27, 0.27, 0.28]], furn: ['polymer', [0.38, 0.4, 0.27]], steel: ['gunmetal', [0.3, 0.3, 0.31]] },
  };

  // ------------------------------------------------ geometry helpers
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  // in-plane axes with U x V = n, so sorting by angle gives counter-clockwise order seen from the front
  function basisN(n) { const a = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]; const U = norm(cross(a, n)); return [U, cross(n, U)]; }
  const DIRS = [];
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) DIRS.push(norm([x, y, z]));
  // box with chamfered edges: the hull of the 24 points made by pulling every corner in by c and pushing it back out along one axis
  function bbox(b, x0, y0, z0, x1, y1, z1, c = 0.005) {
    if (x1 < x0) { const t = x0; x0 = x1; x1 = t; }
    if (y1 < y0) { const t = y0; y0 = y1; y1 = t; }
    if (z1 < z0) { const t = z0; z0 = z1; z1 = t; }
    c = Math.min(c, (x1 - x0) * 0.45, (y1 - y0) * 0.45, (z1 - z0) * 0.45);
    if (c < 2e-4) return b.box(x0, y0, z0, x1, y1, z1);
    const C = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], h = [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2];
    const P = [];
    for (let s = 0; s < 8; s++) {
      const sg = [s & 1 ? 1 : -1, s & 2 ? 1 : -1, s & 4 ? 1 : -1];
      for (let a = 0; a < 3; a++) P.push([0, 1, 2].map(k => sg[k] * (h[k] - c + (k === a ? c : 0))));
    }
    for (const n of DIRS) {
      let mx = -1e9; for (const p of P) { const d = dot(p, n); if (d > mx) mx = d; }
      const F = P.filter(p => dot(p, n) > mx - 1e-7);
      if (F.length < 3) continue;
      const [U, V] = basisN(n), m = [0, 0, 0];
      for (const p of F) { m[0] += p[0] / F.length; m[1] += p[1] / F.length; m[2] += p[2] / F.length; }
      const ang = p => Math.atan2((p[0] - m[0]) * V[0] + (p[1] - m[1]) * V[1] + (p[2] - m[2]) * V[2], (p[0] - m[0]) * U[0] + (p[1] - m[1]) * U[1] + (p[2] - m[2]) * U[2]);
      F.sort((p, q) => ang(p) - ang(q));
      b.face(F.map(p => [p[0] + C[0], p[1] + C[1], p[2] + C[2]]), n, U, V);
    }
    return b;
  }
  // lathe around local y placed at (x, y, z); profile [[r, y], ...] from bottom to top
  function lathY(b, x, y, z, prof, seg = 10, opt = {}) { b.pushT(x, y, z); b.lathe(prof, seg, opt); b.pop(); return b; }
  // lathe pointing forward (-z): profile [[r, d], ...] where d runs forward from z
  function lathZ(b, x, y, z, prof, seg = 10, opt = {}) { b.pushT(x, y, z, 0, -PI / 2, 0); b.lathe(prof, seg, opt); b.pop(); return b; }
  // lathe pointing along +x
  function lathX(b, x, y, z, prof, seg = 10, opt = {}) { b.pushT(x, y, z, 0, 0, -PI / 2); b.lathe(prof, seg, opt); b.pop(); return b; }
  // capped cylinder from z0 (back) to z1 (front)
  function cylZ(b, x, y, z0, z1, r, seg = 10, caps = true) { return lathZ(b, x, y, z0, [[r, 0], [r, z0 - z1]], seg, caps ? { capTop: true, capBot: true } : {}); }
  function cylY(b, x, y0, y1, z, r, seg = 10, caps = true) { return lathY(b, x, y0, z, [[r, 0], [r, y1 - y0]], seg, caps ? { capTop: true, capBot: true } : {}); }
  function cylX(b, x0, x1, y, z, r, seg = 10, caps = true) { return lathX(b, x0, y, z, [[r, 0], [r, x1 - x0]], seg, caps ? { capTop: true, capBot: true } : {}); }
  // ellipsoid
  function ell(b, x, y, z, rx, ry, rz, seg = 12, rings = 8) {
    b.push(M4.trs(new Float32Array(16), x, y, z, 0, 0, 0, rx, ry, rz)); b.sphere(1, seg, rings); b.pop(); return b;
  }
  // side profile [[z, y], ...] extruded across x
  function side(b, poly, x0, x1) { b.prism(poly, x0, x1); return b; }
  // picatinny-style rail: base strip and teeth, top surface at y
  function rail(b, y, zBack, zFront, w = 0.021) {
    bbox(b, -w / 2, y - 0.008, zFront, w / 2, y - 0.0025, zBack, 0.0015);
    for (let z = zBack - 0.004; z > zFront + 0.003; z -= 0.01) b.box(-w / 2 + 0.0015, y - 0.0026, z - 0.0052, w / 2 - 0.0015, y, z);
    return b;
  }
  const B = () => new GEO.Builder(false, 2048);

  // ------------------------------------------------ hands (shared by the body and the first-person arms)
  // hand bone: fingers run along -y, the palm faces +z; the thumb sits on the -x side of the right hand, +x of the left
  // Gloves: a fine-grained leather palm and finger fronts, a synthetic back, a moulded knuckle guard and padded finger backs.
  const GLOVE = { palm: [0.2, 0.19, 0.18], back: [0.44, 0.42, 0.37], pad: [0.13, 0.13, 0.14], grain: 3.2 };
  const leather = b => b.mat('leather', GLOVE.palm).uv(0, 0, GLOVE.grain);
  // one finger as jointed, tapering segments: lens from the knuckle out, curls (rad, + bends toward the palm), width, thickness
  function finger(b, x, y, z, yaw, lens, curls, w, th) {
    b.pushT(x, y, z, yaw, 0, 0);
    for (let i = 0; i < lens.length; i++) {
      b.pushT(0, 0, 0, 0, -curls[i], 0);
      const L = lens[i], ww = w * (1 - i * 0.07), tt = th * (1 - i * 0.07), c = Math.min(ww, tt) * 0.42;
      leather(b); bbox(b, -ww / 2, -L - tt * 0.2, -tt / 2, ww / 2, tt * 0.3, tt / 2, c);
      // padded back of each segment (the side away from the palm)
      if (i < 2) { b.mat('fabric', GLOVE.back); bbox(b, -ww * 0.42, -L * 0.85, -tt / 2 - 0.0022, ww * 0.42, -L * 0.15, -tt * 0.2, 0.002); }
      b.pushT(0, -L, 0);
    }
    for (let i = 0; i < lens.length * 2 + 1; i++) b.pop();
  }
  function hand(b, side, fine) {
    const t = -side;
    if (fine === 'vm') {
      // palm and back of the hand
      leather(b); bbox(b, -0.041, -0.094, -0.004, 0.041, 0.012, 0.022, 0.012);
      b.mat('fabric', GLOVE.back); bbox(b, -0.043, -0.09, -0.022, 0.043, 0.01, 0.0, 0.012);
      // moulded knuckle guard with a ridge over each knuckle
      b.mat('rubber', GLOVE.pad); bbox(b, -0.039, -0.092, -0.03, 0.039, -0.066, -0.016, 0.006);
      for (let k = 0; k < 4; k++) ell(b, (k - 1.5) * 0.0195 * t, -0.08, -0.028, 0.0088, 0.009, 0.0055, 8, 5);
      bbox(b, -0.026, -0.05, -0.027, 0.026, -0.03, -0.018, 0.005); // back-of-hand pad
      // four fingers closed around a grip; the right index lies straight along the frame, off the trigger
      const LENS = [[0.03, 0.022, 0.019], [0.036, 0.026, 0.021], [0.039, 0.028, 0.022], [0.036, 0.025, 0.021]];
      for (let k = 0; k < 4; k++) {
        const x = (k - 1.5) * 0.0198 * t, trig = side > 0 && k === 3;
        if (trig) finger(b, x, -0.088, 0.002, 0, [0.04, 0.027, 0.022], [0.12, 0.18, 0.1], 0.0182, 0.0172);
        else finger(b, x, -0.088, 0.004, (k - 1.5) * 0.03 * t, LENS[k], [0.3, 1.35, 0.85], 0.0185, 0.0175);
      }
      // thumb: from the base of the palm, across the far side of the grip
      b.pushT(t * 0.036, -0.025, 0.012, 0, 0, -t * 0.35);
      finger(b, 0, 0, 0, 0, [0.04, 0.03, 0.024], [0.55, 0.35, 0.25], 0.021, 0.019);
      b.pop();
      // cuff closure strap
      b.mat('webbing', [0.18, 0.18, 0.18]); bbox(b, -0.045, 0.0, -0.026, 0.045, 0.016, 0.0, 0.004);
      b.uv(0, 0, 1);
      return;
    }
    leather(b);
    bbox(b, -0.04, -0.092, -0.02, 0.04, 0.012, 0.021, 0.011); // palm and back
    if (fine) {
      // four fingers wrapped around a grip: a straight segment then a curled one
      for (let k = 0; k < 4; k++) {
        const x = (k - 1.5) * 0.0195 * t, w = 0.0088;
        const len = [0.034, 0.041, 0.044, 0.04][k];
        bbox(b, x - w, -0.092 - len * 0.55, -0.014, x + w, -0.086, 0.01, 0.006);
        bbox(b, x - w * 0.95, -0.092 - len * 0.62, 0.006, x + w * 0.95, -0.092 - len * 0.3, 0.045, 0.006);
      }
      b.mat('polymer', [0.12, 0.12, 0.13]);
      bbox(b, -0.036, -0.09, -0.027, 0.036, -0.066, -0.018, 0.005); // knuckle guard
      leather(b);
    } else {
      bbox(b, -0.039, -0.126, -0.006, 0.038, -0.084, 0.046, 0.01);
    }
    bbox(b, t * 0.034, -0.07, -0.002, t * 0.057, -0.02, 0.03, 0.008); // thumb root
    bbox(b, t * 0.036, -0.1, 0.012, t * 0.052, -0.062, 0.04, 0.007); // thumb tip
    b.uv(0, 0, 1);
  }

  // ------------------------------------------------ soldier body
  function soldier(team) {
    const K = KIT[team], b = new GEO.Builder(false, 16384);
    const on = bone => { b.bone = bone; b.flags = 0; return b; };
    const mat = (n, t) => { b.flags = 0; return b.mat(n, t || [1, 1, 1], 1); };
    const camo = () => mat(K.camo, K.cloth), gear = (k = 1) => mat('webbing', [K.gear[0] * k, K.gear[1] * k, K.gear[2] * k]);
    const dark = () => mat('fabric', [0.15, 0.15, 0.16]), poly = () => mat('polymer', [0.17, 0.17, 0.18]);
    const team1 = () => { b.mat('fabric', [0.9, 0.9, 0.9], 1); b.flags = 1; };
    // ---- pelvis (0)
    on(0); camo();
    bbox(b, -0.165, -0.12, -0.1, 0.165, 0.09, 0.11, 0.035);
    bbox(b, -0.075, -0.175, -0.075, 0.075, -0.06, 0.08, 0.03);
    gear(0.85); bbox(b, -0.177, 0.0, -0.114, 0.177, 0.056, 0.124, 0.008);
    mat('gunmetal', [0.3, 0.3, 0.31]); bbox(b, -0.028, 0.006, -0.127, 0.028, 0.05, -0.11, 0.004);
    gear(); bbox(b, -0.16, -0.075, 0.11, -0.05, 0.045, 0.165, 0.016); // dump pouch
    bbox(b, -0.212, -0.065, -0.05, -0.17, 0.05, 0.05, 0.012); // utility pouch
    poly(); bbox(b, 0.168, -0.19, -0.035, 0.212, 0.035, 0.085, 0.012); // holster
    mat('polymer', [0.1, 0.1, 0.1]); bbox(b, 0.172, 0.0, -0.025, 0.208, 0.07, 0.06, 0.01); // pistol grip in the holster
    // ---- spine (1)
    on(1); camo(); bbox(b, -0.155, -0.035, -0.1, 0.155, 0.235, 0.115, 0.045);
    gear(0.9); bbox(b, -0.169, 0.0, -0.119, 0.169, 0.13, 0.13, 0.016);
    // ---- chest (2)
    on(2); camo();
    bbox(b, -0.175, -0.045, -0.11, 0.175, 0.205, 0.12, 0.055);
    bbox(b, -0.14, 0.16, -0.07, 0.14, 0.238, 0.092, 0.035);
    for (const s of [-1, 1]) ell(b, s * 0.163, 0.15, 0.004, 0.072, 0.074, 0.074, 10, 6); // shoulders
    gear(); bbox(b, -0.152, -0.03, -0.157, 0.152, 0.2, -0.104, 0.022); // front plate bag
    bbox(b, -0.152, -0.03, 0.114, 0.152, 0.212, 0.168, 0.022); // back plate bag
    for (const s of [-1, 1]) bbox(b, s * 0.062, 0.17, -0.135, s * 0.132, 0.217, 0.145, 0.012); // straps
    for (let i = -1; i <= 1; i++) { // rifle magazine pouches
      gear(0.92); bbox(b, i * 0.085 - 0.037, -0.025, -0.207, i * 0.085 + 0.037, 0.095, -0.154, 0.012);
      gear(0.8); bbox(b, i * 0.085 - 0.039, 0.088, -0.212, i * 0.085 + 0.039, 0.106, -0.15, 0.006);
    }
    gear(0.82); bbox(b, -0.112, 0.1, -0.177, 0.112, 0.186, -0.152, 0.01); // admin panel
    team1(); bbox(b, -0.1, 0.13, -0.181, -0.045, 0.17, -0.172, 0.003); // chest patch
    // chest camera: the reason this game exists
    poly(); bbox(b, 0.045, 0.118, -0.205, 0.1, 0.178, -0.174, 0.007);
    mat('glass'); cylZ(b, 0.0725, 0.148, -0.2, -0.214, 0.0115, 12);
    mat('lamp', [1, 0.15, 0.1]); b.em = 70; bbox(b, 0.088, 0.168, -0.207, 0.095, 0.174, -0.203, 0.001); b.em = 0;
    poly(); bbox(b, 0.018, 0.015, 0.166, 0.122, 0.182, 0.216, 0.012); // radio
    mat('rubber', [0.1, 0.1, 0.1]); cylY(b, 0.1, 0.18, 0.43, 0.192, 0.0035, 5);
    gear(0.95); bbox(b, -0.135, -0.005, 0.166, -0.005, 0.172, 0.2, 0.02); // water bladder
    team1(); bbox(b, -0.065, 0.118, 0.165, 0.065, 0.168, 0.171, 0.003); // back patch
    // ---- neck (3)
    on(3); dark(); lathY(b, 0, -0.035, 0, [[0.057, 0], [0.06, 0.06], [0.057, 0.15]], 10);
    // ---- head (4): balaclava, glasses, helmet with camera, headset
    on(4); dark(); ell(b, 0, 0.085, -0.008, 0.084, 0.106, 0.099, 14, 9);
    mat('polymer', [0.08, 0.08, 0.09]); bbox(b, -0.079, 0.053, -0.113, 0.079, 0.099, -0.087, 0.01);
    mat('glass'); for (const s of [-1, 1]) bbox(b, s * 0.0055, 0.057, -0.118, s * 0.071, 0.096, -0.11, 0.005);
    mat('polymer', [0.12, 0.12, 0.13]); // headset cups
    for (const s of [-1, 1]) { b.pushT(s * 0.078, 0.07, 0.006, 0, 0, -s * PI / 2); b.lathe([[0.034, 0], [0.036, 0.012], [0.03, 0.03]], 12, { capTop: true }); b.pop(); }
    mat('rubber', [0.1, 0.1, 0.1]); b.tube([[0.098, 0.05, -0.015], [0.088, 0.02, -0.07], [0.04, 0.008, -0.108]], 0.0035, 5);
    b.push(M4.trs(new Float32Array(16), 0, 0.115, 0.004, 0, 0.23, 0)); // helmet frame (front tipped up)
    mat('helmet', K.helm);
    b.lathe([[0.129, -0.046], [0.135, -0.01], [0.131, 0.035], [0.112, 0.08], [0.076, 0.112], [0.03, 0.126], [0.0005, 0.129]], 18);
    b.lathe([[0.1225, -0.046], [0.1295, -0.046]], 18); // rim
    team1(); b.lathe([[0.1365, -0.004], [0.1365, 0.02]], 18, { a0: -PI * 0.15, a1: PI * 1.15 });
    poly(); bbox(b, -0.026, 0.018, -0.146, 0.026, 0.06, -0.12, 0.006); // night-vision mount
    for (const s of [-1, 1]) bbox(b, s * 0.126, -0.01, -0.065, s * 0.141, 0.016, 0.06, 0.003); // side rails
    // helmet camera on the left rail, with its recording light
    poly(); bbox(b, -0.143, -0.004, -0.02, -0.131, 0.02, 0.022, 0.003);
    cylZ(b, -0.152, 0.008, 0.045, -0.072, 0.016, 12);
    mat('glass'); cylZ(b, -0.152, 0.008, -0.072, -0.076, 0.012, 12);
    mat('lamp', [1, 0.12, 0.08]); b.em = 90; bbox(b, -0.158, 0.024, -0.05, -0.147, 0.028, -0.042, 0.001); b.em = 0;
    b.pop();
    // ---- arms
    for (const [ua, fa, hb, s] of [[5, 6, 7, -1], [8, 9, 10, 1]]) {
      on(ua); camo(); lathY(b, 0, 0, 0, [[0.048, -0.33], [0.052, -0.26], [0.06, -0.12], [0.066, -0.03], [0.064, 0.035]], 10);
      team1(); lathY(b, 0, 0, 0, [[0.0645, -0.135], [0.067, -0.075]], 10);
      on(fa); camo(); lathY(b, 0, 0, 0, [[0.039, -0.28], [0.043, -0.21], [0.05, -0.1], [0.054, -0.02], [0.05, 0.035]], 10);
      mat('leather', [0.2, 0.19, 0.18]); lathY(b, 0, 0, 0, [[0.041, -0.305], [0.045, -0.2]], 10);
      if (s < 0) { mat('polymer', [0.08, 0.08, 0.08]); lathY(b, 0, 0, 0, [[0.0475, -0.235], [0.0475, -0.214]], 10); }
      on(hb); hand(b, s, false);
    }
    // ---- legs
    for (const [th, sh, ft, s] of [[11, 12, 13, -1], [14, 15, 16, 1]]) {
      on(th); camo(); lathY(b, 0, 0, 0, [[0.064, -0.46], [0.07, -0.38], [0.085, -0.15], [0.092, 0.0], [0.087, 0.05]], 12);
      bbox(b, s * 0.078, -0.27, -0.055, s * 0.108, -0.12, 0.05, 0.014); // cargo pocket
      on(sh); camo(); lathY(b, 0, 0, 0, [[0.05, -0.33], [0.06, -0.2], [0.066, -0.05], [0.064, 0.04]], 12);
      mat('leather', [0.16, 0.15, 0.14]); lathY(b, 0, 0, 0, [[0.062, -0.445], [0.063, -0.3], [0.057, -0.26]], 12);
      mat('polymer', K.pad); bbox(b, -0.056, -0.09, -0.093, 0.056, 0.055, -0.045, 0.022); // knee pad
      on(ft); mat('rubber', [0.09, 0.09, 0.09]); bbox(b, -0.053, -0.078, -0.205, 0.053, -0.05, 0.072, 0.009);
      mat('leather', [0.16, 0.15, 0.14]);
      bbox(b, -0.05, -0.056, -0.178, 0.05, 0.0, 0.066, 0.018);
      bbox(b, -0.047, -0.056, -0.203, 0.047, -0.014, -0.15, 0.02);
      lathY(b, 0, -0.01, 0, [[0.058, 0], [0.06, 0.09]], 10);
    }
    return b;
  }

  // ------------------------------------------------ first-person arms (bones 5..10 with the longer view-model bones)
  function fpArms(team) {
    const K = KIT[team], b = new GEO.Builder(false, 8192);
    const U = AN.VM_UPPER, F = AN.VM_FORE;
    for (const [ua, fa, hb, s] of [[5, 6, 7, -1], [8, 9, 10, 1]]) {
      b.bone = ua; b.flags = 0; b.mat(K.camo, K.cloth);
      lathY(b, 0, 0, 0, [[0.05, -U - 0.03], [0.055, -U + 0.05], [0.062, -0.12], [0.067, 0.02]], 14);
      b.flags = 1; b.mat('fabric', [0.9, 0.9, 0.9]); lathY(b, 0, 0, 0, [[0.0655, -0.17], [0.068, -0.1]], 14); b.flags = 0;
      b.bone = fa; b.mat(K.camo, K.cloth);
      // a rolled, creased sleeve
      lathY(b, 0, 0, 0, [[0.044, -0.205], [0.049, -0.19], [0.047, -0.17], [0.052, -0.145], [0.05, -0.115], [0.055, -0.085], [0.057, -0.035], [0.055, 0.045]], 14);
      lathY(b, 0, 0, 0, [[0.05, -0.215], [0.053, -0.2], [0.05, -0.185]], 14);
      // glove cuff over the wrist
      b.mat('leather', [0.2, 0.19, 0.18]); lathY(b, 0, 0, 0, [[0.041, -F - 0.012], [0.044, -F + 0.03], [0.046, -0.215], [0.043, -0.19]], 14);
      b.mat('webbing', [0.18, 0.18, 0.18]); lathY(b, 0, 0, 0, [[0.0465, -0.268], [0.0465, -0.245]], 14);
      if (s < 0) { // watch on the left wrist, face up toward the eye
        b.mat('polymer', [0.07, 0.07, 0.075]); lathY(b, 0, 0, 0, [[0.0478, -0.238], [0.0478, -0.218]], 14);
        bbox(b, -0.019, -0.241, -0.061, 0.019, -0.215, -0.043, 0.004);
        b.mat('glass'); bbox(b, -0.0145, -0.237, -0.063, 0.0145, -0.219, -0.06, 0.002);
        b.mat('lamp', [0.45, 0.9, 0.7]); b.em = 10; bbox(b, -0.009, -0.231, -0.0634, 0.009, -0.225, -0.0626, 0.0005); b.em = 0;
      }
      b.bone = hb; hand(b, s, 'vm');
    }
    return b.toMesh();
  }

  // ------------------------------------------------ weapons
  // paintable builders (BG) flag receiver and furniture surfaces for finishes; any other material switch clears the flag
  function finish(b, f, part) { const m = f[part]; b.mat(m[0], m[1]); b.flags = b.paint && part !== 'steel' ? 2 : 0; return b; }
  const BG = () => { const b = B(), m = b.mat; b.paint = true; b.mat = function (n, t, ao) { this.flags = 0; return m.call(this, n, t, ao); }; return b; };
  function grip(b, f, x = 0.0155) { // raked pistol grip below the origin
    finish(b, f, 'furn');
    side(b, [[-0.013, 0.002], [0.034, 0.002], [0.067, -0.1], [0.06, -0.114], [0.022, -0.11], [-0.008, -0.016]], -x, x);
    for (let k = 0; k < 4; k++) { const y = -0.03 - k * 0.019, z = -0.008 + k * 0.0055; bbox(b, -x - 0.0008, y - 0.006, z - 0.004, x + 0.0008, y, z + 0.003, 0.002); }
  }
  function trigger(b, f, z0 = -0.064, z1 = 0.002, y = -0.048) {
    finish(b, f, 'rec');
    bbox(b, -0.009, y - 0.006, z0, 0.009, y, z1, 0.002); // guard bottom
    bbox(b, -0.009, y - 0.006, z0, 0.009, -0.006, z0 + 0.006, 0.002); // guard front
    finish(b, f, 'steel');
    const tip = y + 0.01;
    side(b, [[-0.024, -0.006], [-0.018, -0.006], [-0.012, tip + 0.008], [-0.016, tip], [-0.022, tip + 0.012]], -0.003, 0.003);
  }
  // receiver group shared by the rifle family
  function rifleBody(b, d, f, railTo) {
    const g = d.geo, p = d.pts, W = g.rec[0], H = g.rec[1], zB = g.rec[2], zF = g.rec[3], hw = W / 2, bore = p.muzzle[1];
    const railY = p.rail[1];
    finish(b, f, 'rec');
    bbox(b, -hw, 0.0, zF, hw, H, zB, 0.007); // upper
    bbox(b, -hw * 0.92, -0.038, -0.13, hw * 0.92, 0.002, zB - 0.01, 0.006); // lower
    bbox(b, -hw * 0.78, p.mag[1], p.mag[2] - 0.038, hw * 0.78, 0.0, p.mag[2] + 0.034, 0.005); // magazine well
    // ejection port and forward assist on the right
    b.mat('gunmetal', [0.07, 0.07, 0.075]); bbox(b, hw - 0.002, bore - 0.009, -0.085, hw + 0.0015, bore + 0.012, -0.01, 0.002);
    finish(b, f, 'rec'); cylZ(b, hw * 0.75, H * 0.62, zB - 0.035, zB - 0.075, 0.009, 8);
    // charging handle at the back
    finish(b, f, 'steel'); bbox(b, -0.016, H - 0.016, zB - 0.004, 0.016, H - 0.004, zB + 0.012, 0.003);
    // magazine release and safety
    bbox(b, hw * 0.92 - 0.001, -0.026, p.mag[2] + 0.02, hw * 0.92 + 0.004, -0.016, p.mag[2] + 0.034, 0.002);
    cylX(b, -hw * 0.92 - 0.004, hw * 0.92 + 0.004, -0.014, 0.03, 0.005, 8);
    rail(b, railY, zB - 0.004, railTo === undefined ? g.hg[1] + 0.012 : railTo);
    grip(b, f); trigger(b, f);
    // small parts that sell it up close: the split line between the receivers, takedown and pivot pins, the bolt catch on the
    // left (where the support hand slaps it on an empty reload), the hinged dust cover, a case deflector and a sling point
    b.mat('gunmetal', [0.04, 0.04, 0.045]); bbox(b, -hw - 0.0006, -0.0012, zF + 0.01, hw + 0.0006, 0.0012, zB - 0.012, 0.0004);
    finish(b, f, 'steel');
    for (const z of [zB - 0.03, p.mag[2] - 0.05]) cylX(b, -hw * 0.92 - 0.0016, hw * 0.92 + 0.0016, -0.018, z, 0.0042, 8);
    bbox(b, -hw * 0.92 - 0.0045, -0.014, p.mag[2] + 0.012, -hw * 0.92 + 0.001, 0.004, p.mag[2] + 0.04, 0.0015); // bolt catch
    bbox(b, -hw * 0.92 - 0.006, -0.012, p.mag[2] + 0.014, -hw * 0.92 - 0.0035, -0.002, p.mag[2] + 0.022, 0.001);
    finish(b, f, 'rec');
    bbox(b, hw - 0.0005, bore - 0.016, -0.088, hw + 0.0035, bore - 0.009, -0.006, 0.0015); // dust cover, open below the port
    cylZ(b, hw + 0.002, bore - 0.017, -0.004, -0.09, 0.0018, 6);
    bbox(b, hw - 0.002, bore + 0.004, -0.004, hw + 0.007, H - 0.004, 0.016, 0.003); // case deflector
    if (zB > 0.06) { finish(b, f, 'steel'); lathZ(b, 0, bore - 0.008, zB + 0.008, [[0.019, 0], [0.019, 0.007]], 12, { capTop: true, capBot: true }); } // castle nut
    finish(b, f, 'steel'); cylX(b, -hw * 0.92 - 0.006, -hw * 0.92 - 0.001, -0.012, zB - 0.012, 0.0055, 10); // sling cup
  }
  function handguard(b, d, f, slots = true) {
    const g = d.geo, p = d.pts, bore = p.muzzle[1], w = g.hg[2], h = w * 1.12;
    finish(b, f, 'rec');
    bbox(b, -w / 2, bore - h / 2, g.hg[1], w / 2, bore + h / 2, g.hg[0] + 0.004, w * 0.27);
    bbox(b, -0.0105, bore + h / 2 - 0.004, g.hg[1] + 0.006, 0.0105, p.rail[1] - 0.0075, g.hg[0] + 0.002, 0.002);
    if (slots) {
      b.mat('gunmetal', [0.05, 0.05, 0.055]);
      const n = Math.floor((g.hg[0] - g.hg[1] - 0.04) / 0.045);
      for (let k = 0; k < n; k++) {
        const z = g.hg[0] - 0.03 - k * 0.045;
        for (const s of [-1, 1]) bbox(b, s * (w / 2 - 0.001), bore - 0.006, z - 0.026, s * (w / 2 + 0.0008), bore + 0.006, z, 0.002);
        bbox(b, -0.006, bore - h / 2 - 0.0008, z - 0.026, 0.006, bore - h / 2 + 0.001, z, 0.002);
      }
    }
  }
  function barrel(b, d, f, z0, z1, r) { finish(b, f, 'steel'); cylZ(b, 0, d.pts.muzzle[1], z0, z1, r, 10); }
  function flashHider(b, d, f, z, L = 0.042, r = 0.0125) {
    const bore = d.pts.muzzle[1];
    finish(b, f, 'steel'); lathZ(b, 0, bore, z, [[r * 0.85, 0], [r, 0.006], [r, L - 0.004], [r * 0.9, L]], 10, { capBot: true });
    b.mat('gunmetal', [0.04, 0.04, 0.04]);
    for (let k = 0; k < 4; k++) { const a = k * PI / 2 + PI / 4; b.pushT(Math.cos(a) * r, bore + Math.sin(a) * r, z - L * 0.55, 0, 0, a); b.box(-0.0012, -0.0018, -L * 0.42, 0.0012, 0.0012, L * 0.42); b.pop(); }
    lathZ(b, 0, bore, z - L + 0.0005, [[r * 0.62, 0], [r * 0.62, 0.0002]], 10, { capTop: true });
  }
  function brake(b, d, f, z, L = 0.06) {
    const bore = d.pts.muzzle[1];
    finish(b, f, 'steel'); bbox(b, -0.016, bore - 0.013, z - L, 0.016, bore + 0.013, z + 0.004, 0.004);
    b.mat('gunmetal', [0.04, 0.04, 0.04]);
    for (let k = 0; k < 3; k++) for (const s of [-1, 1]) bbox(b, s * 0.0155, bore - 0.008, z - 0.012 - k * 0.016, s * 0.0168, bore + 0.008, z - 0.022 - k * 0.016, 0.001);
  }
  function frontPost(b, d, f, z) {
    const p = d.pts, y0 = p.rail[1], y1 = p.sight[1];
    finish(b, f, 'steel');
    bbox(b, -0.012, y0 - 0.002, z - 0.011, 0.012, y0 + 0.007, z + 0.011, 0.003);
    bbox(b, -0.0016, y0, z - 0.0022, 0.0016, y1, z + 0.0022, 0.0005);
    for (const s of [-1, 1]) bbox(b, s * 0.0062, y0 + 0.004, z - 0.0045, s * 0.0092, y1 + 0.0055, z + 0.0045, 0.0015);
  }
  function rearAperture(b, d, f) {
    const p = d.pts, y0 = p.rail[1], y = p.sight[1], z = p.sight[2];
    finish(b, f, 'steel');
    bbox(b, -0.012, y0 - 0.001, z - 0.012, 0.012, y0 + 0.007, z + 0.012, 0.003);
    const ri = 0.0034, ro = 0.0078;
    bbox(b, -ro, y0 + 0.006, z - 0.002, ro, y - ri, z + 0.003, 0.001);
    bbox(b, -ro, y + ri, z - 0.002, ro, y + ro, z + 0.003, 0.001);
    bbox(b, -ro, y - ri, z - 0.002, -ri, y + ri, z + 0.003, 0.0008);
    bbox(b, ri, y - ri, z - 0.002, ro, y + ri, z + 0.003, 0.0008);
    for (const s of [-1, 1]) bbox(b, s * 0.0078, y0 + 0.004, z - 0.005, s * 0.0105, y + ro * 0.6, z + 0.005, 0.0015);
  }
  function stock(b, d, f, type) {
    const p = d.pts, s = p.stock, bore = p.muzzle[1], zB = d.geo.rec[2];
    if (type === 'adj') {
      finish(b, f, 'rec'); cylZ(b, 0, bore - 0.008, s - 0.05, zB - 0.006, 0.0155, 12);
      finish(b, f, 'furn');
      side(b, [[s - 0.13, bore + 0.018], [s - 0.005, bore + 0.026], [s + 0.002, bore + 0.018], [s + 0.002, bore - 0.072], [s - 0.03, bore - 0.078], [s - 0.075, bore - 0.04], [s - 0.13, bore - 0.03]], -0.019, 0.019);
      b.mat('rubber', [0.08, 0.08, 0.08]); bbox(b, -0.02, bore - 0.076, s - 0.004, 0.02, bore + 0.024, s + 0.012, 0.004);
    } else if (type === 'fold') {
      finish(b, f, 'steel');
      for (const y of [bore + 0.008, bore - 0.03]) cylZ(b, 0.012, y, s - 0.01, zB - 0.005, 0.005, 6);
      bbox(b, -0.004, bore - 0.034, zB - 0.006, 0.02, bore + 0.012, zB + 0.012, 0.003); // hinge
      b.mat('rubber', [0.08, 0.08, 0.08]); bbox(b, -0.017, bore - 0.06, s - 0.012, 0.025, bore + 0.02, s + 0.006, 0.005);
    } else {
      finish(b, f, 'furn');
      side(b, [[zB - 0.005, bore + 0.03], [s - 0.004, bore + 0.034], [s + 0.006, bore + 0.026], [s + 0.006, bore - 0.088], [s - 0.035, bore - 0.094], [zB + 0.07, bore - 0.048], [zB + 0.025, bore - 0.03], [zB - 0.005, bore - 0.022]], -0.021, 0.021);
      b.mat('rubber', [0.08, 0.08, 0.08]); bbox(b, -0.022, bore - 0.09, s, 0.022, bore + 0.03, s + 0.014, 0.004);
      if (type === 'riser') { finish(b, f, 'furn'); bbox(b, -0.017, bore + 0.03, s - 0.16, 0.017, bore + 0.056, s - 0.03, 0.008); }
    }
  }
  // complete base mesh for one rifle-family weapon
  function rifle(id, d) {
    const f = FIN[d.geo.col], g = d.geo, p = d.pts, bore = p.muzzle[1], b = BG();
    const parts = {};
    rifleBody(b, d, f, id === 'breacher' ? g.rec[3] + 0.006 : undefined);
    if (id === 'breacher') {
      // pump gun: magazine tube under the barrel, saddle of spare shells on the receiver
      finish(b, f, 'steel'); cylZ(b, 0, bore - 0.03, g.rec[3] + 0.01, g.bar + 0.05, 0.0125, 12);
      bbox(b, -0.016, bore - 0.045, g.bar + 0.035, 0.016, bore + 0.012, g.bar + 0.06, 0.004); // barrel clamp
      barrel(b, d, f, g.rec[3] + 0.01, g.bar, 0.011);
      b.mat('lamp', [0.95, 0.85, 0.6]); cylY(b, 0, bore + 0.01, bore + 0.016, g.bar + 0.012, 0.0022, 6); // bead
      finish(b, f, 'furn'); bbox(b, -0.032, bore - 0.03, -0.17, -0.029, bore + 0.03, -0.04, 0.003);
      for (let k = 0; k < 4; k++) {
        b.mat('plain', [0.62, 0.1, 0.07]); lathX(b, -0.046, bore - 0.02, -0.16 + k * 0.032, [[0.0105, 0], [0.0105, 0.015]], 8, {});
        b.mat('gunmetal', [0.85, 0.66, 0.34]); lathX(b, -0.05, bore - 0.02, -0.16 + k * 0.032, [[0.011, 0], [0.011, 0.0045]], 8, { capBot: true });
      }
      const pb = BG(); // pump (slides along the tube)
      finish(pb, f, 'furn');
      lathZ(pb, 0, bore - 0.03, g.hg[0], [[0.019, 0], [0.024, 0.01], [0.024, (g.hg[0] - g.hg[1]) - 0.01], [0.019, g.hg[0] - g.hg[1]]], 12, { capTop: true, capBot: true });
      pb.mat('polymer', [0.1, 0.1, 0.1]);
      for (let k = 0; k < 7; k++) lathZ(pb, 0, bore - 0.03, g.hg[0] - 0.03 - k * 0.019, [[0.0245, 0], [0.0245, 0.008]], 12, {});
      parts.pump = pb.toMesh();
      stock(b, d, f, 'fixed');
      // ghost ring rear sight is part of the separate rear sight mesh
    } else if (id === 'anvil') {
      // machine gun: feed cover, carry handle, heavy perforated barrel shroud, folded bipod
      finish(b, f, 'rec');
      bbox(b, -g.rec[0] / 2 - 0.003, g.rec[1] - 0.012, -0.2, g.rec[0] / 2 + 0.003, g.rec[1] + 0.004, 0.04, 0.006);
      handguard(b, d, f, false);
      finish(b, f, 'steel'); lathZ(b, 0, bore, g.hg[1], [[0.02, 0], [0.02, 0.14]], 12, { capTop: true });
      b.mat('gunmetal', [0.04, 0.04, 0.04]);
      for (let k = 0; k < 5; k++) for (const s of [-1, 1]) bbox(b, s * 0.0195, bore - 0.005, g.hg[1] - 0.015 - k * 0.025, s * 0.0205, bore + 0.005, g.hg[1] - 0.028 - k * 0.025, 0.001);
      barrel(b, d, f, g.hg[1] - 0.13, g.bar, 0.012);
      flashHider(b, d, f, g.bar + 0.004, 0.04, 0.015);
      finish(b, f, 'furn'); // carry handle
      bbox(b, -0.009, bore + 0.03, -0.27, 0.009, bore + 0.075, -0.255, 0.003);
      bbox(b, -0.009, bore + 0.07, -0.31, 0.009, bore + 0.082, -0.2, 0.004);
      bbox(b, -0.009, bore + 0.03, -0.255, 0.009, bore + 0.075, -0.24, 0.003);
      finish(b, f, 'steel'); // bipod folded under the guard
      for (const s of [-1, 1]) cylZ(b, s * 0.014, bore - 0.04, g.hg[1] + 0.02, g.hg[1] + 0.21, 0.005, 6);
      bbox(b, -0.022, bore - 0.05, g.hg[1] + 0.005, 0.022, bore - 0.03, g.hg[1] + 0.03, 0.004);
      stock(b, d, f, 'fixed');
      frontPost(b, d, f, g.hg[1] + 0.02);
    } else if (id === 'heron') {
      // bolt-action precision rifle: free-floated guard, heavy barrel and brake, round action, folded bipod
      handguard(b, d, f, true);
      barrel(b, d, f, g.hg[1] + 0.005, g.bar, 0.0128);
      brake(b, d, f, g.bar + 0.004, 0.075);
      stock(b, d, f, 'riser');
      frontPost(b, d, f, g.hg[1] + 0.02);
      finish(b, f, 'steel'); cylZ(b, 0, bore + 0.008, g.rec[2] - 0.012, g.rec[3] + 0.03, 0.0178, 12);
      for (const s of [-1, 1]) cylZ(b, s * 0.014, bore - 0.044, g.hg[1] + 0.02, g.hg[1] + 0.24, 0.005, 6);
      bbox(b, -0.022, bore - 0.054, g.hg[1] + 0.005, 0.022, bore - 0.034, g.hg[1] + 0.03, 0.004);
      // bolt handle on the right: worked back and forward after every shot
      const bb = B(); finish(bb, f, 'steel');
      cylX(bb, g.rec[0] / 2 - 0.004, g.rec[0] / 2 + 0.046, bore + 0.006, 0.042, 0.0045, 8);
      ell(bb, g.rec[0] / 2 + 0.052, bore + 0.004, 0.042, 0.0105, 0.0105, 0.0105, 10, 6);
      parts.pump = bb.toMesh();
    } else if (id === 'wasp' || id === 'hornet') {
      handguard(b, d, f, true);
      barrel(b, d, f, g.hg[1] + 0.005, g.bar, 0.0095);
      finish(b, f, 'steel'); lathZ(b, 0, p.muzzle[1], g.bar + 0.002, [[0.011, 0], [0.012, 0.006], [0.012, 0.016], [0.01, 0.02]], 10, { capTop: true });
      finish(b, f, 'furn'); // built-in vertical grip at the support hand
      b.pushT(0, bore - g.hg[2] * 0.56, p.fore[2] - 0.005, 0, 0.12, 0);
      b.lathe([[0.012, -0.085], [0.0155, -0.078], [0.014, -0.05], [0.0155, -0.02], [0.013, 0.004]], 10, { capBot: true });
      b.pop();
      // charging tube on the left
      finish(b, f, 'steel'); cylZ(b, -g.rec[0] / 2 - 0.007, bore + 0.012, -0.02, -0.15, 0.0075, 8);
      bbox(b, -g.rec[0] / 2 - 0.022, bore + 0.006, -0.155, -g.rec[0] / 2 - 0.006, bore + 0.018, -0.145, 0.003);
      stock(b, d, f, 'fold');
      frontPost(b, d, f, g.hg[1] + 0.015);
    } else {
      handguard(b, d, f, true);
      barrel(b, d, f, g.hg[1] + 0.005, g.bar, id === 'kestrel' ? 0.0095 : 0.011);
      if (id === 'kestrel' || id === 'talon') flashHider(b, d, f, g.bar + 0.004);
      else brake(b, d, f, g.bar + 0.004);
      stock(b, d, f, g.stockT);
      frontPost(b, d, f, g.hg[1] + 0.018);
      if (id === 'talon') { // burst rifle: ribbed polymer guard over the rail, a selector block on the left
        finish(b, f, 'furn'); bbox(b, -g.hg[2] / 2 - 0.003, bore - 0.03, g.hg[1] + 0.03, g.hg[2] / 2 + 0.003, bore + 0.006, g.hg[0] - 0.02, 0.008);
        b.mat('polymer', [0.09, 0.09, 0.1]); for (let k = 0; k < 5; k++) bbox(b, -g.hg[2] / 2 - 0.0045, bore - 0.024, g.hg[1] + 0.05 + k * 0.035, g.hg[2] / 2 + 0.0045, bore - 0.004, g.hg[1] + 0.062 + k * 0.035, 0.002);
        finish(b, f, 'steel'); bbox(b, -g.rec[0] / 2 - 0.005, -0.022, -0.02, -g.rec[0] / 2 + 0.001, -0.008, 0.01, 0.002);
      }
      if (id === 'bastion') { // battle rifle: heavier gas tube and a cheek piece
        finish(b, f, 'steel'); cylZ(b, 0, bore + 0.022, g.hg[1] + 0.004, g.hg[1] - 0.04, 0.008, 8);
        finish(b, f, 'furn'); bbox(b, -0.019, bore + 0.03, p.stock - 0.17, 0.019, bore + 0.046, p.stock - 0.05, 0.008);
      }
    }
    // rear iron sight (hidden when an optic is mounted)
    const rb = B();
    if (id === 'breacher') { // ghost ring
      finish(rb, f, 'steel'); const y = p.sight[1], z = p.sight[2];
      bbox(rb, -0.014, p.rail[1] - 0.001, z - 0.016, 0.014, p.rail[1] + 0.006, z + 0.016, 0.003);
      lathZ(rb, 0, y, z + 0.002, [[0.0055, 0], [0.0085, 0.001], [0.0085, 0.004], [0.0055, 0.005]], 14, {});
      for (const s of [-1, 1]) bbox(rb, s * 0.009, p.rail[1] + 0.003, z - 0.005, s * 0.013, y + 0.009, z + 0.006, 0.002);
      bbox(rb, -0.003, p.rail[1] + 0.003, z - 0.002, 0.003, y - 0.008, z + 0.004, 0.001);
    } else rearAperture(rb, d, f);
    parts.rear = rb.toMesh();
    parts.base = b.toMesh();
    return parts;
  }
  // double-action revolver: frame, barrel with under-lug and rib, wooden grip, hammer; the cylinder is its own part so it can turn
  function revolver(d) {
    const f = FIN[d.geo.col], p = d.pts, b = BG(), parts = {}, bore = p.muzzle[1], cy = bore - 0.0125, zm = p.muzzle[2];
    finish(b, f, 'rec');
    bbox(b, -0.0095, bore + 0.006, -0.062, 0.0095, bore + 0.017, 0.012, 0.003); // top strap
    bbox(b, -0.0115, cy - 0.027, -0.062, 0.0115, cy - 0.015, 0.018, 0.003); // under the cylinder
    bbox(b, -0.011, cy - 0.027, -0.072, 0.011, bore + 0.017, -0.06, 0.003); // front of the frame
    bbox(b, -0.0135, cy - 0.027, 0.0, 0.0135, bore + 0.017, 0.016, 0.004); // recoil shield
    finish(b, f, 'steel');
    cylZ(b, 0, bore, -0.07, zm, 0.0088, 12);
    bbox(b, -0.0062, bore - 0.023, zm + 0.003, 0.0062, bore - 0.004, -0.07, 0.003); // under-lug
    bbox(b, -0.0045, bore + 0.005, zm + 0.004, 0.0045, bore + 0.0125, -0.066, 0.0015); // rib
    b.mat('gunmetal', [0.02, 0.02, 0.02]); lathZ(b, 0, bore, zm - 0.0002, [[0.0047, 0], [0.0047, 0.0006]], 10, { capTop: true });
    finish(b, f, 'steel');
    bbox(b, -0.0016, bore + 0.011, zm + 0.008, 0.0016, p.sight[1], zm + 0.022, 0.0005); // front blade
    for (const s of [-1, 1]) bbox(b, s * 0.0025, bore + 0.016, 0.004, s * 0.0085, p.sight[1] + 0.001, 0.014, 0.001); // rear notch
    bbox(b, -0.0042, bore + 0.006, 0.014, 0.0042, bore + 0.03, 0.026, 0.002); // hammer
    bbox(b, -0.0042, bore + 0.024, 0.02, 0.0042, bore + 0.032, 0.036, 0.002); // hammer spur
    b.mat('wood', [0.42, 0.25, 0.13]);
    side(b, [[-0.004, cy - 0.025], [0.03, cy - 0.025], [0.052, -0.09], [0.047, -0.112], [0.012, -0.108], [-0.006, -0.03]], -0.0158, 0.0158);
    trigger(b, f, -0.05, 0.002, -0.012);
    parts.base = b.toMesh();
    const c = B(); finish(c, f, 'steel');
    lathZ(c, 0, 0, 0, [[0.0182, 0], [0.019, 0.003], [0.019, 0.052], [0.0182, 0.055]], 18, { capTop: true, capBot: true });
    c.mat('gunmetal', [0.05, 0.05, 0.055]);
    for (let k = 0; k < 6; k++) {
      const a = PI / 2 + PI / 6 + k * PI / 3; c.pushT(Math.cos(a) * 0.0186, Math.sin(a) * 0.0186, -0.0275, 0, 0, a); c.box(-0.0012, -0.003, -0.019, 0.0012, 0.003, 0.019); c.pop();
      const ac = PI / 2 + k * PI / 3; lathZ(c, Math.cos(ac) * 0.0125, Math.sin(ac) * 0.0125, -0.0551, [[0.0047, 0], [0.0047, 0.0004]], 8, { capTop: true });
    }
    parts.cyl = c.toMesh(); parts.cylY = cy; parts.cylZ = -0.004; parts.crane = [-0.009, cy - 0.021]; // the cylinder swings out to the left about the crane pin
    parts.rear = null;
    return parts;
  }
  function pistol(d) {
    if (d.revolver) return revolver(d);
    const f = FIN[d.geo.col], p = d.pts, b = BG(), parts = {};
    finish(b, f, 'furn');
    bbox(b, -0.0145, -0.008, -0.155, 0.0145, 0.022, 0.05, 0.005); // frame
    bbox(b, -0.0105, -0.015, -0.15, 0.0105, -0.006, -0.075, 0.002); // dust cover
    side(b, [[-0.016, 0.0], [0.045, 0.0], [0.064, -0.104], [0.057, -0.117], [0.016, -0.113], [-0.008, -0.022]], -0.0155, 0.0155);
    for (let k = 0; k < 5; k++) { const y = -0.022 - k * 0.018; bbox(b, -0.016, y - 0.008, 0.0 + k * 0.0035, 0.016, y - 0.002, 0.045 + k * 0.0035, 0.002); }
    trigger(b, f, -0.06, -0.005, -0.03);
    b.mat('polymer', [0.08, 0.08, 0.09]); bbox(b, 0.0135, 0.004, -0.004, 0.0165, 0.012, 0.012, 0.0015); // slide stop
    parts.base = b.toMesh();
    // slide (moves back when firing, locks back when empty)
    const s = BG();
    finish(s, f, 'rec'); bbox(s, -0.0155, 0.02, -0.165, 0.0155, 0.062, 0.058, 0.004);
    s.mat('gunmetal', [0.06, 0.06, 0.065]);
    for (let k = 0; k < 6; k++) for (const sd of [-1, 1]) bbox(s, sd * 0.0152, 0.027, 0.054 - k * 0.006, sd * 0.0162, 0.057, 0.051 - k * 0.006, 0.0005);
    bbox(s, 0.0145, 0.038, -0.07, 0.0162, 0.06, -0.01, 0.001); // ejection port
    finish(s, f, 'steel'); lathZ(s, 0, p.muzzle[1], -0.163, [[0.0065, 0], [0.0065, 0.004]], 10, { capTop: true });
    s.mat('gunmetal', [0.02, 0.02, 0.02]); lathZ(s, 0, p.muzzle[1], -0.166, [[0.0046, 0], [0.0046, 0.0006]], 10, { capTop: true });
    finish(s, f, 'steel');
    bbox(s, -0.0016, 0.061, -0.152, 0.0016, p.sight[1], -0.146, 0.0006); // front post
    for (const sd of [-1, 1]) bbox(s, sd * 0.0025, 0.061, 0.03, sd * 0.009, p.sight[1] + 0.001, 0.04, 0.001); // rear notch
    s.mat('lamp', [0.5, 1, 0.6]); s.em = 18; bbox(s, -0.001, p.sight[1] - 0.003, -0.1525, 0.001, p.sight[1] - 0.001, -0.1515, 0.0002); s.em = 0;
    parts.slide = s.toMesh();
    parts.rear = null;
    return parts;
  }
  // magazine in its own space: origin at the bottom of the magazine well, the body hangs down L metres
  function magazine(type, L, col) {
    const b = B(), f = FIN[col];
    if (type === 'pistol') {
      b.pushT(0, 0, 0, 0, -0.26, 0);
      b.mat('gunmetal', [0.2, 0.2, 0.21]); bbox(b, -0.011, -0.004, -0.016, 0.011, 0.075, 0.016, 0.003);
      b.mat('polymer', [0.1, 0.1, 0.1]); bbox(b, -0.0135, -0.014, -0.02, 0.0135, -0.002, 0.021, 0.004);
      b.mat('gunmetal', [0.8, 0.62, 0.3]); bbox(b, -0.0045, 0.075, -0.01, 0.0045, 0.081, 0.006, 0.002); // top round
      b.pop();
      return b.toMesh();
    }
    if (type === 'speed') { // revolver speed loader: six rounds around a knurled knob
      // centred on the cylinder axis, rounds pointing forward from z 0.002 so they sit in the chambers when it is at the cylinder's rear face
      b.mat('gunmetal', [0.2, 0.2, 0.21]); lathZ(b, 0, 0, 0.012, [[0.017, 0], [0.017, 0.01]], 14, { capTop: true, capBot: true });
      b.mat('rubber', [0.08, 0.08, 0.08]); lathZ(b, 0, 0, 0.026, [[0.007, 0], [0.007, 0.014]], 10, { capTop: true });
      b.mat('gunmetal', [0.85, 0.66, 0.34]);
      for (let k = 0; k < 6; k++) { const a = PI / 2 + k * PI / 3; lathZ(b, Math.cos(a) * 0.0125, Math.sin(a) * 0.0125, 0.002, [[0.0045, 0], [0.0045, 0.03], [0.003, 0.036]], 8, { capTop: true }); }
      return b.toMesh();
    }
    if (type === 'boxlmg') {
      finish(b, f, 'furn'); bbox(b, -0.042, -L, -0.072, 0.042, 0.022, 0.068, 0.012);
      b.mat('polymer', [0.1, 0.1, 0.1]);
      for (const s of [-1, 1]) bbox(b, s * 0.042, -L * 0.75, -0.05, s * 0.045, -L * 0.15, 0.045, 0.004);
      bbox(b, -0.03, -L - 0.004, -0.03, 0.03, -L + 0.004, 0.03, 0.003);
      return b.toMesh();
    }
    // curved, box and stick magazines: a side profile bent forward by 'bend', extruded across x
    const P = { curve: [0.027, 0.012, 0.055], box: [0.031, 0.0145, 0.02], stick: [0.018, 0.0105, 0.01] }[type] || [0.027, 0.012, 0.03];
    const hd = P[0], hx = P[1], bend = P[2];
    const zc = t => -bend * t * t, yAt = t => 0.032 - (L + 0.032) * t;
    const back = [], front = [];
    for (let k = 0; k <= 6; k++) { const t = k / 6; back.push([zc(t) + hd, yAt(t)]); front.push([zc(t) - hd, yAt(t)]); }
    const poly = back.concat(front.reverse());
    b.mat(type === 'box' ? 'gunmetal' : 'polymer', type === 'box' ? [0.22, 0.22, 0.23] : f.furn[1]);
    side(b, poly, -hx, hx);
    b.mat('polymer', [0.1, 0.1, 0.1]);
    for (const s of [-1, 1]) for (let k = 1; k < 5; k++) { const t = k / 5.5; bbox(b, s * hx - 0.0008, yAt(t) - 0.004, zc(t) - hd * 0.7, s * hx + 0.0008, yAt(t) + 0.004, zc(t) + hd * 0.7, 0.001); }
    const zt = zc(1);
    bbox(b, -hx - 0.002, -L - 0.012, zt - hd - 0.004, hx + 0.002, -L + 0.002, zt + hd + 0.004, 0.004); // base plate
    b.mat('gunmetal', [0.8, 0.62, 0.3]); bbox(b, -0.0045, 0.032, -hd * 0.7, 0.0045, 0.038, hd * 0.4, 0.002); // top round
    return b.toMesh();
  }

  // ------------------------------------------------ optics and attachments (origins at their mounting points)
  function optic(name) {
    const b = B(), O = WP.OPTICS[name], h = O.h;
    if (name === 'reflex') {
      b.mat('anodized', [0.14, 0.14, 0.15]);
      bbox(b, -0.0125, -0.002, -0.022, 0.0125, 0.012, 0.024, 0.003);
      for (const s of [-1, 1]) bbox(b, s * 0.0115, 0.008, -0.02, s * 0.0158, h + 0.017, -0.006, 0.003);
      bbox(b, -0.0158, h + 0.0135, -0.02, 0.0158, h + 0.0185, -0.006, 0.0025);
      bbox(b, -0.009, 0.01, 0.006, 0.009, h - 0.006, 0.02, 0.003); // emitter
      b.mat('glass'); bbox(b, -0.004, h - 0.009, 0.0055, 0.004, h - 0.005, 0.0062, 0.001);
      b.mat('polymer', [0.1, 0.1, 0.1]); cylX(b, 0.0125, 0.017, 0.006, 0.012, 0.004, 8);
    } else if (name === 'holo') {
      b.mat('anodized', [0.13, 0.13, 0.14]);
      bbox(b, -0.017, -0.002, -0.034, 0.017, 0.016, 0.042, 0.004);
      for (const s of [-1, 1]) bbox(b, s * 0.0155, 0.012, -0.034, s * 0.021, h + 0.021, 0.012, 0.004);
      bbox(b, -0.021, h + 0.016, -0.034, 0.021, h + 0.023, 0.012, 0.004);
      bbox(b, -0.0155, 0.012, -0.034, 0.0155, h - 0.017, -0.026, 0.002); // window bottom frame
      b.mat('polymer', [0.08, 0.08, 0.08]);
      cylX(b, -0.017, 0.017, 0.008, -0.025, 0.0085, 10);
      for (let k = 0; k < 3; k++) bbox(b, -0.012 + k * 0.009, 0.012, 0.035, -0.006 + k * 0.009, 0.017, 0.041, 0.0015);
    } else if (name === 'x3') {
      b.mat('anodized', [0.12, 0.12, 0.13]);
      for (const z of [-0.045, 0.04]) { bbox(b, -0.013, -0.002, z - 0.008, 0.013, h - 0.01, z + 0.008, 0.003); lathZ(b, 0, h, z + 0.009, [[0.0165, 0], [0.0165, 0.018]], 14, {}); }
      lathZ(b, 0, h, 0.105, [[0.0175, 0], [0.0195, 0.004], [0.0195, 0.04], [0.0142, 0.058], [0.0142, 0.15], [0.0225, 0.19], [0.0228, 0.225]], 18, {});
      lathZ(b, 0, h, 0.105, [[0.0165, 0.0], [0.0165, 0.003]], 18, {});
      b.mat('glass'); lathZ(b, 0, h, -0.108, [[0.021, 0], [0.021, 0.0008]], 18, { capTop: true, capBot: true });
      b.mat('anodized', [0.12, 0.12, 0.13]); cylY(b, 0, h + 0.012, h + 0.03, -0.005, 0.0115, 12); cylX(b, 0.012, 0.03, h, -0.005, 0.0115, 12);
      b.mat('rubber', [0.06, 0.06, 0.06]); lathZ(b, 0, h, 0.112, [[0.0205, 0], [0.0205, 0.012]], 18, {});
    } else if (name === 'x6') {
      b.mat('anodized', [0.1, 0.1, 0.11]);
      for (const z of [-0.06, 0.05]) { bbox(b, -0.014, -0.002, z - 0.009, 0.014, h - 0.012, z + 0.009, 0.003); lathZ(b, 0, h, z + 0.01, [[0.0175, 0], [0.0175, 0.02]], 14, {}); }
      lathZ(b, 0, h, 0.13, [[0.018, 0], [0.021, 0.006], [0.021, 0.05], [0.0155, 0.07], [0.0155, 0.2], [0.028, 0.25], [0.0285, 0.3], [0.0285, 0.35]], 20, {});
      lathZ(b, 0, h, 0.13, [[0.0168, 0.0], [0.0168, 0.003]], 18, {});
      b.mat('glass'); lathZ(b, 0, h, -0.218, [[0.0275, 0], [0.0275, 0.0008]], 20, { capTop: true, capBot: true });
      b.mat('anodized', [0.1, 0.1, 0.11]); cylY(b, 0, h + 0.013, h + 0.036, -0.005, 0.013, 12); cylX(b, 0.013, 0.036, h, -0.005, 0.013, 12); cylX(b, -0.03, -0.013, h, -0.005, 0.011, 12);
      b.mat('rubber', [0.06, 0.06, 0.06]); lathZ(b, 0, h, 0.138, [[0.0215, 0], [0.0215, 0.014]], 18, {});
    }
    return b.toMesh();
  }
  function compensator() {
    const b = B();
    b.mat('gunmetal', [0.28, 0.28, 0.3]); bbox(b, -0.0155, -0.014, -0.05, 0.0155, 0.014, 0.004, 0.004);
    b.mat('gunmetal', [0.04, 0.04, 0.04]);
    for (let k = 0; k < 3; k++) { bbox(b, -0.006, 0.0135, -0.012 - k * 0.013, 0.006, 0.0148, -0.019 - k * 0.013, 0.001); for (const s of [-1, 1]) bbox(b, s * 0.015, -0.006, -0.01 - k * 0.013, s * 0.0162, 0.006, -0.018 - k * 0.013, 0.001); }
    lathZ(b, 0, 0, -0.0498, [[0.006, 0], [0.006, 0.0003]], 10, { capTop: true });
    return b.toMesh();
  }
  function foregrip() {
    const b = B();
    b.mat('polymer', [0.12, 0.12, 0.13]);
    bbox(b, -0.012, -0.006, -0.024, 0.012, 0.004, 0.024, 0.003);
    b.pushT(0, -0.004, 0, 0, 0.1, 0); b.lathe([[0.0125, -0.088], [0.0158, -0.082], [0.0145, -0.05], [0.016, -0.02], [0.0135, 0.0]], 10, { capBot: true }); b.pop();
    return b.toMesh();
  }
  function grenade() {
    const b = B();
    b.mat('polymer', [0.3, 0.33, 0.22]);
    lathY(b, 0, 0, 0, [[0.0005, -0.046], [0.02, -0.043], [0.03, -0.026], [0.0325, 0.0], [0.029, 0.022], [0.019, 0.036], [0.0125, 0.04]], 14);
    b.mat('polymer', [0.2, 0.22, 0.15]); for (const y of [-0.012, 0.012]) lathY(b, 0, y, 0, [[0.0333, -0.002], [0.0333, 0.002]], 14, {});
    b.mat('gunmetal', [0.45, 0.45, 0.42]); cylY(b, 0, 0.038, 0.058, 0, 0.0095, 10);
    bbox(b, 0.004, 0.05, -0.006, 0.03, 0.058, 0.006, 0.002); // lever top
    bbox(b, 0.026, -0.015, -0.0055, 0.031, 0.056, 0.0055, 0.002); // lever along the body
    b.mat('gunmetal', [0.7, 0.68, 0.6]);
    const ring = []; for (let k = 0; k <= 12; k++) { const a = k / 12 * TAU; ring.push([-0.004 + Math.cos(a) * 0.011, 0.06 + Math.sin(a) * 0.011, 0.0]); }
    b.tube(ring, 0.0013, 5);
    return b.toMesh();
  }
  function casing(kind) {
    const b = B();
    if (kind === 'shell') {
      b.mat('plain', [0.62, 0.1, 0.07]); lathY(b, 0, -0.033, 0, [[0.0104, 0.008], [0.0104, 0.066]], 10, { capTop: true });
      b.mat('gunmetal', [0.85, 0.66, 0.34]); lathY(b, 0, -0.033, 0, [[0.0109, 0], [0.0109, 0.013]], 10, { capBot: true });
    } else if (kind === 'pistol') {
      b.mat('gunmetal', [0.88, 0.67, 0.33]); lathY(b, 0, -0.0095, 0, [[0.0047, 0], [0.0047, 0.019]], 8, { capBot: true, capTop: true });
    } else {
      b.mat('gunmetal', [0.88, 0.67, 0.33]);
      lathY(b, 0, -0.0225, 0, [[0.0048, 0], [0.0048, 0.032], [0.0034, 0.036], [0.0032, 0.045]], 8, { capBot: true, capTop: true });
    }
    return b.toMesh();
  }

  // ------------------------------------------------ build everything (needs GFX and the texture layers)
  const M = { soldier: {}, arms: {}, gun: {}, optic: {}, comp: null, grip: null, nade: null, casing: {}, mag: {}, magX: {} };
  let ready = false;
  function build() {
    if (ready) return M;
    // round 5: third-person bodies come from troops.js (variants and LODs); this older body is only the fallback
    for (const t of ['blue', 'red']) { M.soldier[t] = typeof TP !== 'undefined' ? null : soldier(t).toMesh(); M.arms[t] = fpArms(t); }
    if (typeof TP !== 'undefined') TP.buildAll();
    for (const id in WP.DEFS) {
      const d = WP.DEFS[id];
      M.gun[id] = d.kind === 'pistol' ? pistol(d) : rifle(id, d);
      const mt = d.revolver ? 'speed' : d.kind === 'pistol' ? 'pistol' : d.geo.magT;
      if (mt !== 'tube') {
        M.mag[id] = magazine(mt, d.geo.magL || 0.1, d.geo.col);
        M.magX[id] = mt === 'pistol' || mt === 'speed' ? M.mag[id] : magazine(mt, (d.geo.magL || 0.1) * 1.45, d.geo.col);
      }
    }
    for (const o of ['reflex', 'holo', 'x3', 'x6']) M.optic[o] = optic(o);
    M.comp = compensator(); M.grip = foregrip(); M.nade = grenade();
    for (const k of ['rifle', 'pistol', 'shell']) M.casing[k] = casing(k);
    ready = true;
    return M;
  }
  // where casings leave each weapon (weapon space)
  function ejectPoint(d) {
    if (d.kind === 'pistol') return [0.018, 0.05, -0.04];
    return [d.geo.rec[0] / 2 + 0.004, d.pts.muzzle[1] + 0.004, -0.05];
  }
  return { TEAM, KIT, FIN, M, build, ejectPoint, bbox, get ready() { return ready; } };
})();
