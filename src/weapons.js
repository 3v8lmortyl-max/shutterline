// ---------- weapons: data, attachments, firing, recoil, spread, damage falloff, wall penetration, grenades ----------
const WP = (() => {
  // Weapon space: origin at the top of the grip, -z toward the muzzle, +y up. Points in metres.
  //  grip: right hand, fore: left hand, mag: magazine well, stock: shoulder distance behind the grip,
  //  muzzle, sight: iron sight eye point, rail: optic mount
  // d0/d1 damage near/far, r0/r1 falloff ranges (m), rpm, mag, res (spare rounds), rl/rle reload (tactical / empty),
  // eq equip time, ads time, mv move speed factor, hip/ads/mov spread (rad), rv/rh recoil (rad per shot), pen penetration power
  // ejectV: how the spent case leaves (m/s to the right, up, back); ejectT: case out this long after a pump or bolt shot (s)
  // pump: time to work the action after each shot (cycle 'bolt' for a bolt handle instead of a pump), burst/burstGap: rounds per
  // trigger pull and the pause after them, revolver: no casings until the reload, cylinder turns with each shot
  const DEFS = {
    kestrel: {
      name: 'Kestrel A7', cls: 'Assault rifle', kind: 'rifle', auto: true, d0: 31, d1: 23, r0: 28, r1: 62, rpm: 760, mag: 30, res: 120,
      rl: 2.05, rle: 2.55, eq: 0.42, ads: 0.22, mv: 0.95, hip: 0.048, adsS: 0.0016, mov: 0.026, rv: 0.0105, rh: 0.0045, rb: 0.3, kick: 1.0, pen: 1.0,
      snd: 'ar', calib: '5.56', zoomIron: 1.18, sway: 1.0, ejectV: [2.9, 1.3, 0.3],
      pts: { grip: [0, -0.045, 0.012], fore: [0, -0.012, -0.29], mag: [0, -0.06, -0.075], stock: 0.27, muzzle: [0, 0.034, -0.58], sight: [0, 0.098, 0.02], rail: [0, 0.079, -0.06] },
      geo: { rec: [0.06, 0.072, 0.075, -0.19], hg: [-0.19, -0.42, 0.05], bar: -0.56, magT: 'curve', magL: 0.2, stockT: 'adj', col: 'black' },
    },
    vostok: {
      name: 'AK-47', cls: 'Assault rifle', kind: 'rifle', auto: true, d0: 38, d1: 28, r0: 30, r1: 66, rpm: 600, mag: 30, res: 120,
      rl: 2.35, rle: 3.0, eq: 0.5, ads: 0.26, mv: 0.93, hip: 0.052, adsS: 0.0019, mov: 0.03, rv: 0.0128, rh: 0.0064, rb: 0.24, kick: 1.12, pen: 1.25,
      snd: 'ak', calib: '7.62', zoomIron: 1.15, sway: 1.1, ejectV: [3.6, 1.1, -0.4],
      pts: { grip: [0, -0.045, 0.02], fore: [0, 0.012, -0.31], mag: [0, -0.009, -0.098], stock: 0.27, muzzle: [0, 0.036, -0.62], sight: [0, 0.079, 0.04], rail: [0, 0.0685, -0.04] },
      geo: { rec: [0.059, 0.07, 0.068, -0.232], hg: [-0.232, -0.398, 0.04], bar: -0.578, magT: 'ak', magL: 0.21, stockT: 'fixed', col: 'ak', ak: true, irons: true }, // no rail: iron sights only
    },
    bastion: {
      name: 'Bastion R62', cls: 'Battle rifle', kind: 'rifle', auto: true, d0: 42, d1: 33, r0: 34, r1: 75, rpm: 590, mag: 20, res: 80,
      rl: 2.3, rle: 2.85, eq: 0.48, ads: 0.27, mv: 0.91, hip: 0.056, adsS: 0.0018, mov: 0.03, rv: 0.0165, rh: 0.0062, rb: 0.45, kick: 1.35, pen: 1.25,
      snd: 'br', calib: '7.62', zoomIron: 1.18, sway: 1.15, ejectV: [3.6, 1.6, 0.2],
      pts: { grip: [0, -0.045, 0.012], fore: [0, -0.012, -0.33], mag: [0, -0.06, -0.085], stock: 0.29, muzzle: [0, 0.036, -0.68], sight: [0, 0.104, 0.03], rail: [0, 0.083, -0.08] },
      geo: { rec: [0.064, 0.078, 0.085, -0.22], hg: [-0.22, -0.48, 0.056], bar: -0.66, magT: 'box', magL: 0.17, stockT: 'fixed', col: 'tan' },
    },
    wasp: {
      name: 'Wasp S9', cls: 'Submachine gun', kind: 'rifle', auto: true, d0: 25, d1: 15, r0: 11, r1: 30, rpm: 900, mag: 32, res: 128,
      rl: 1.75, rle: 2.15, eq: 0.33, ads: 0.16, mv: 1.03, hip: 0.032, adsS: 0.0026, mov: 0.014, rv: 0.0072, rh: 0.0052, rb: -0.2, kick: 0.7, pen: 0.6,
      snd: 'smg', calib: '9mm', zoomIron: 1.12, sway: 0.75, ejectV: [2.4, 2.0, 0.7],
      pts: { grip: [0, -0.04, 0.01], fore: [0, -0.06, -0.165], mag: [0, -0.05, -0.065], stock: 0.22, muzzle: [0, 0.03, -0.37], sight: [0, 0.09, 0.02], rail: [0, 0.071, -0.04] },
      geo: { rec: [0.054, 0.065, 0.065, -0.17], hg: [-0.17, -0.27, 0.045], bar: -0.35, magT: 'stick', magL: 0.22, stockT: 'fold', col: 'black', vgrip: true },
    },
    breacher: {
      name: 'Breacher 12', cls: 'Pump shotgun', kind: 'rifle', auto: false, pump: 0.82, pellets: 8, d0: 17, d1: 5, r0: 7, r1: 22, rpm: 70, mag: 6, res: 24,
      shell: 0.47, rlStart: 0.32, eq: 0.5, ads: 0.2, mv: 0.97, hip: 0.07, adsS: 0.052, pelletSpread: 0.052, mov: 0.02, rv: 0.05, rh: 0.012, rb: 0, kick: 2.2, pen: 0.25,
      snd: 'sg', calib: '12ga', zoomIron: 1.1, sway: 1.0, ejectV: [2.2, 1.0, 0.4], ejectT: 0.42,
      pts: { grip: [0, -0.045, 0.012], fore: [0, -0.02, -0.33], mag: [0, -0.03, -0.07], stock: 0.31, muzzle: [0, 0.03, -0.72], sight: [0, 0.075, 0.0], rail: [0, 0.07, -0.05] },
      geo: { rec: [0.058, 0.07, 0.07, -0.2], hg: [-0.24, -0.42, 0.05], bar: -0.7, magT: 'tube', magL: 0, stockT: 'fixed', col: 'olive' },
    },
    lance: {
      name: 'Lance M8', cls: 'Marksman rifle', kind: 'rifle', auto: false, d0: 64, d1: 56, r0: 45, r1: 95, rpm: 300, mag: 10, res: 40,
      rl: 2.35, rle: 2.9, eq: 0.5, ads: 0.3, mv: 0.9, hip: 0.07, adsS: 0.0006, mov: 0.04, rv: 0.032, rh: 0.007, rb: 0.2, kick: 1.7, pen: 1.35,
      snd: 'dmr', calib: '7.62', zoomIron: 1.2, sway: 1.3, defOptic: 'x3', ejectV: [3.4, 1.5, 0.2],
      pts: { grip: [0, -0.045, 0.012], fore: [0, -0.012, -0.36], mag: [0, -0.06, -0.085], stock: 0.29, muzzle: [0, 0.036, -0.76], sight: [0, 0.104, 0.03], rail: [0, 0.084, -0.08] },
      geo: { rec: [0.062, 0.076, 0.085, -0.22], hg: [-0.22, -0.52, 0.054], bar: -0.74, magT: 'box', magL: 0.11, stockT: 'riser', col: 'tan' },
    },
    anvil: {
      name: 'Anvil L100', cls: 'Light machine gun', kind: 'rifle', auto: true, d0: 33, d1: 26, r0: 32, r1: 70, rpm: 700, mag: 75, res: 150,
      rl: 4.9, rle: 5.4, eq: 0.6, ads: 0.36, mv: 0.84, hip: 0.064, adsS: 0.0022, mov: 0.04, rv: 0.0112, rh: 0.0068, rb: 0.15, kick: 1.15, pen: 1.4,
      snd: 'lmg', calib: '5.56', zoomIron: 1.15, sway: 1.4, ejectV: [1.2, -0.6, 0.2],
      pts: { grip: [0, -0.045, 0.012], fore: [0, -0.01, -0.34], mag: [0, -0.07, -0.1], stock: 0.3, muzzle: [0, 0.04, -0.72], sight: [0, 0.112, 0.04], rail: [0, 0.09, -0.1] },
      geo: { rec: [0.07, 0.085, 0.09, -0.27], hg: [-0.27, -0.5, 0.06], bar: -0.7, magT: 'boxlmg', magL: 0.16, stockT: 'fixed', col: 'black', bipod: true },
    },
    talon: {
      name: 'Talon B3', cls: 'Burst rifle', kind: 'rifle', auto: false, burst: 3, burstGap: 0.2, d0: 34, d1: 25, r0: 32, r1: 70, rpm: 950, mag: 30, res: 120,
      rl: 2.15, rle: 2.7, eq: 0.44, ads: 0.23, mv: 0.95, hip: 0.05, adsS: 0.0012, mov: 0.026, rv: 0.0082, rh: 0.0032, rb: 0.45, kick: 1.0, pen: 1.05,
      snd: 'burst', calib: '6.5', zoomIron: 1.18, sway: 0.95, ejectV: [3.0, 1.4, 0.4],
      pts: { grip: [0, -0.045, 0.012], fore: [0, -0.012, -0.3], mag: [0, -0.06, -0.08], stock: 0.28, muzzle: [0, 0.034, -0.61], sight: [0, 0.1, 0.02], rail: [0, 0.08, -0.06] },
      geo: { rec: [0.062, 0.074, 0.078, -0.2], hg: [-0.2, -0.45, 0.054], bar: -0.59, magT: 'curve', magL: 0.19, stockT: 'adj', col: 'olive' },
    },
    hornet: {
      name: 'Hornet K5', cls: 'Personal defence weapon', kind: 'rifle', auto: true, d0: 22, d1: 15, r0: 12, r1: 28, rpm: 1150, mag: 40, res: 160,
      rl: 1.9, rle: 2.3, eq: 0.3, ads: 0.15, mv: 1.04, hip: 0.028, adsS: 0.0028, mov: 0.012, rv: 0.0056, rh: 0.0058, rb: -0.1, kick: 0.6, pen: 0.55,
      snd: 'pdw', calib: '5.7', zoomIron: 1.1, sway: 0.7, ejectV: [2.0, 2.2, 0.8],
      pts: { grip: [0, -0.04, 0.01], fore: [0, -0.058, -0.15], mag: [0, -0.05, -0.06], stock: 0.21, muzzle: [0, 0.03, -0.33], sight: [0, 0.088, 0.02], rail: [0, 0.07, -0.04] },
      geo: { rec: [0.052, 0.062, 0.062, -0.155], hg: [-0.155, -0.245, 0.044], bar: -0.31, magT: 'stick', magL: 0.25, stockT: 'fold', col: 'tan', vgrip: true },
    },
    heron: {
      name: 'Heron B4', cls: 'Bolt-action rifle', kind: 'rifle', auto: false, pump: 1.1, cycle: 'bolt', d0: 112, d1: 100, r0: 60, r1: 120, rpm: 60, mag: 5, res: 25,
      rl: 2.7, rle: 3.3, eq: 0.6, ads: 0.36, mv: 0.88, hip: 0.1, adsS: 0.0002, mov: 0.05, rv: 0.06, rh: 0.01, rb: 0.1, kick: 2.4, pen: 1.7,
      snd: 'sniper', calib: '.338', zoomIron: 1.25, sway: 1.5, defOptic: 'x6', ejectV: [1.4, 0.9, 0.5], ejectT: 0.56,
      pts: { grip: [0, -0.045, 0.012], fore: [0, -0.012, -0.4], mag: [0, -0.06, -0.09], stock: 0.31, muzzle: [0, 0.036, -0.92], sight: [0, 0.106, 0.03], rail: [0, 0.086, -0.09], bolt: [0.079, 0.053, 0.027] },
      geo: { rec: [0.064, 0.078, 0.09, -0.24], hg: [-0.24, -0.58, 0.056], bar: -0.88, magT: 'box', magL: 0.09, stockT: 'riser', col: 'tan', bipod: true },
    },
    picket: {
      name: 'Picket P9', cls: 'Pistol', kind: 'pistol', auto: false, d0: 28, d1: 17, r0: 10, r1: 32, rpm: 420, mag: 15, res: 60,
      rl: 1.45, rle: 1.75, eq: 0.3, ads: 0.13, mv: 1.05, hip: 0.034, adsS: 0.0028, mov: 0.014, rv: 0.018, rh: 0.007, rb: 0, kick: 1.0, pen: 0.4,
      snd: 'pistol', calib: '9mm', zoomIron: 1.1, sway: 0.8, ejectV: [1.9, 2.8, 0.5],
      pts: { grip: [0, -0.045, 0.01], fore: [0, -0.05, 0.0], mag: [0, -0.07, 0.015], stock: 0, muzzle: [0, 0.034, -0.17], sight: [0, 0.072, 0.03], rail: null },
      geo: { rec: [0.032, 0.03, 0.06, -0.17], col: 'black' },
    },
    warden: {
      name: 'Warden 357', cls: 'Revolver', kind: 'pistol', revolver: true, auto: false, d0: 56, d1: 36, r0: 14, r1: 36, rpm: 170, mag: 6, res: 30,
      rl: 2.5, rle: 2.5, eq: 0.34, ads: 0.15, mv: 1.04, hip: 0.04, adsS: 0.002, mov: 0.016, rv: 0.055, rh: 0.012, rb: 0, kick: 2.0, pen: 0.75,
      snd: 'revolver', calib: '.357', zoomIron: 1.12, sway: 0.9,
      pts: { grip: [0, -0.045, 0.01], fore: [0, -0.05, 0.0], mag: [-0.026, 0.099, 0.03], stock: 0, muzzle: [0, 0.052, -0.2], sight: [0, 0.079, 0.035], rail: null },
      geo: { col: 'black' },
    },
  };
  const PRIMARY = ['kestrel', 'vostok', 'talon', 'bastion', 'wasp', 'hornet', 'breacher', 'lance', 'heron', 'anvil'], SECONDARY = ['picket', 'warden'];
  // optics: h sight height above the rail, zoom, relief (eye distance), ads time factor
  const OPTICS = {
    iron: { name: 'Iron sights', h: 0, zoom: 0, relief: 0.16, adsK: 1 },
    reflex: { name: 'Reflex sight', h: 0.034, zoom: 1.3, relief: 0.2, adsK: 1.03 },
    holo: { name: 'Holographic sight', h: 0.04, zoom: 1.4, relief: 0.2, adsK: 1.06 },
    x3: { name: '3x scope', h: 0.046, zoom: 3.0, relief: 0.13, adsK: 1.2, scope: true },
    x6: { name: '6x scope', h: 0.052, zoom: 6.0, relief: 0.12, adsK: 1.28, scope: true },
  };
  const ATTACH = {
    comp: { name: 'Compensator', desc: 'Less vertical and side recoil' },
    grip: { name: 'Vertical foregrip', desc: 'Less side recoil, steadier hip fire' },
    xmag: { name: 'Extended magazine', desc: 'More rounds, slower reload' },
  };
  const GRENADE = { fuse: 3.4, radius: 7.5, dmg: 150, minDmg: 12, throwV: 17, count: 2 };

  // effective stats for a loadout slot
  function stats(id, opt = {}) {
    const d = DEFS[id], s = Object.assign({}, d);
    s.id = id;
    s.optic = d.kind === 'pistol' || d.geo.irons ? 'iron' : (opt.optic || d.defOptic || 'iron');
    const o = OPTICS[s.optic];
    s.zoom = o.zoom || d.zoomIron; s.relief = o.relief; s.scope = !!o.scope;
    s.ads = d.ads * o.adsK;
    // sight point: irons, or the optic's centre line above the rail
    s.sightP = (o.h && d.pts.rail) ? [0, d.pts.rail[1] + o.h, d.pts.rail[2] + 0.06] : d.pts.sight.slice();
    if (opt.comp && d.kind !== 'pistol') { s.rv *= 0.84; s.rh *= 0.86; s.kick *= 0.9; }
    if (opt.grip && d.kind !== 'pistol' && !d.geo.vgrip) { s.rh *= 0.75; s.hip *= 0.9; }
    if (opt.xmag && d.kind !== 'pistol' && id !== 'breacher') { s.mag = Math.round(d.mag * 1.5); s.res = Math.round(d.res * 1.25); s.rl *= 1.1; s.rle *= 1.1; s.ads *= 1.05; }
    s.att = { comp: !!opt.comp, grip: !!opt.grip && d.kind !== 'pistol' && !d.geo.vgrip, xmag: !!opt.xmag && d.kind !== 'pistol' && id !== 'breacher' };
    // a fitted foregrip hangs under the hand guard and the support hand moves down onto it
    s.pts = Object.assign({}, d.pts);
    if (s.att.grip) {
      s.gripP = [0, d.pts.muzzle[1] - d.geo.hg[2] / 2, d.pts.fore[2]];
      s.pts.fore = [d.pts.fore[0], s.gripP[1] - 0.035, d.pts.fore[2] + 0.035];
    }
    s.interval = 60 / d.rpm;
    return s;
  }
  // ------------------------------------------------ finishes: a pattern the object shader paints on the receiver and furniture
  // pat: 1 blotches, 2 digital squares, 3 stripes, 4 solid, 5 splinter shards, 6 heat-tinted steel; sc: pattern scale (per metre);
  // need: kills (k) and headshots (hs) with that weapon before the finish unlocks
  const CAMOS = {
    factory: { name: 'Factory', pat: 0 },
    field: { name: 'Field', pat: 1, a: [0.2, 0.23, 0.14], b: [0.36, 0.3, 0.18], c: [0.07, 0.07, 0.06], sc: 15, need: { k: 10 } },
    dune: { name: 'Dune', pat: 2, a: [0.56, 0.47, 0.33], b: [0.34, 0.28, 0.19], c: [0.78, 0.71, 0.58], sc: 24, need: { k: 25 } },
    slate: { name: 'Slate', pat: 2, a: [0.28, 0.29, 0.31], b: [0.15, 0.16, 0.18], c: [0.45, 0.46, 0.48], sc: 24, need: { hs: 10 } },
    brine: { name: 'Brine', pat: 5, a: [0.6, 0.61, 0.58], b: [0.36, 0.38, 0.39], c: [0.16, 0.18, 0.2], sc: 17, need: { k: 50 } },
    rust: { name: 'Rust', pat: 1, a: [0.36, 0.18, 0.09], b: [0.2, 0.1, 0.06], c: [0.5, 0.29, 0.15], sc: 21, need: { hs: 25 } },
    ember: { name: 'Ember', pat: 3, a: [0.07, 0.07, 0.07], b: [0.6, 0.25, 0.05], c: [0.28, 0.1, 0.03], sc: 16, need: { k: 80 } },
    nocturne: { name: 'Nocturne', pat: 5, a: [0.025, 0.03, 0.045], b: [0.07, 0.085, 0.14], c: [0.15, 0.18, 0.28], sc: 17, need: { k: 120 } },
    brass: { name: 'Brass', pat: 4, a: [0.78, 0.56, 0.27], metal: 1, need: { k: 160, hs: 40 } },
    tempered: { name: 'Tempered', pat: 6, a: [0.1, 0.2, 0.62], b: [0.5, 0.14, 0.48], c: [0.82, 0.56, 0.22], sc: 10, metal: 1, need: { k: 250, hs: 60 } },
  };
  const CAMO_U = {};
  // shader parameters for a finish: [colour a + pattern, colour b + scale, colour c + metalness]; null for the factory finish
  function camoU(id) {
    const c = CAMOS[id]; if (!c || !c.pat) return null;
    return CAMO_U[id] || (CAMO_U[id] = [new Float32Array([...c.a, c.pat]), new Float32Array([...(c.b || c.a), c.sc || 10]), new Float32Array([...(c.c || c.a), c.metal || 0])]);
  }
  // a carried weapon: stats + ammo state (+ its finish, from opt.camo[id])
  function slot(id, opt) {
    const s = stats(id, opt);
    return { s, ammo: s.mag, res: s.res, cool: 0, reload: -1, reloadT: 0, shellT: 0, pumpT: 0, bloom: 0, shots: 0, trig: false, empty: false, burstLeft: 0, camo: camoU(opt && opt.camo ? opt.camo[id] : null) };
  }

  // ------------------------------------------------ firing
  // the match sets this to the soldiers that can be hit
  let targets = [];
  function setTargets(list) { targets = list; }
  const dirT = [0, 0, 0], hitP = [0, 0, 0];
  // spread cone for the shooter's current state
  function spread(so, sl) {
    const s = sl.s, ads = so.ads;
    let sp = lerp(s.hip + sl.bloom, s.adsS, easeInOut(ads));
    const mv = Math.hypot(so.vel[0], so.vel[2]);
    sp += s.mov * clamp(mv / 4.6, 0, 1.3) * (1 - ads * 0.65);
    if (!so.ground) sp += 0.07;
    if (so.crouch > 0.5) sp *= 0.8;
    if (so.slide > 0) sp += 0.02;
    return sp;
  }
  // pick a direction inside the cone (uniform over the disc)
  function coneDir(o, f, r, u, sp, rnd) {
    const a = rnd() * TAU, k = Math.sqrt(rnd()) * Math.tan(sp);
    const x = Math.cos(a) * k, y = Math.sin(a) * k;
    o[0] = f[0] + r[0] * x + u[0] * y; o[1] = f[1] + r[1] * x + u[1] * y; o[2] = f[2] + r[2] * x + u[2] * y;
    return V3.norm(o, o);
  }
  // one shot (all pellets) from the shooter's eye along its aim
  function fire(so, sl) {
    const s = sl.s, b = camBasis(so.yaw, so.pitch), sp = spread(so, sl), eye = so.eye;
    const n = s.pellets || 1, rnd = so.rnd || RG.f;
    const res = { hits: 0, kills: 0, head: false };
    const muzzle = so.muzzleWorld ? so.muzzleWorld() : eye;
    for (let k = 0; k < n; k++) {
      if (n > 1) { coneDir(dirT, b.f, b.r, b.u, s.pelletSpread * (1 - so.ads * 0.25), rnd); if (sp > s.adsS) { const extra = coneDir([0, 0, 0], dirT, b.r, b.u, (sp - s.adsS) * 0.6, rnd); V3.copy(dirT, extra); } }
      else coneDir(dirT, b.f, b.r, b.u, sp, rnd);
      const r = trace(so, eye, dirT, s, muzzle, k < 3 ? 1 : 0);
      if (r.hit) { res.hits++; if (r.kill) res.kills++; if (r.head) res.head = true; }
    }
    if (res.hits) so.st.hits++;
    EV.emit('fire', { so, s, muzzle, dir: b.f, n });
    return res;
  }
  // bullet: world boxes and soldiers sorted along the ray, penetrating while the power lasts
  function trace(so, o, d, s, muzzle, tracer) {
    const maxT = 260;
    const world = W.rayAll(o[0], o[1], o[2], d[0], d[1], d[2], maxT, W.SHOT).map(h => ({ t0: h.t0, t1: h.t1, mat: h.mat, n: h.n, inside: h.inside, b: h.b }));
    const men = [];
    for (const t of targets) {
      if (t === so || !t.alive) continue;
      // broad phase: distance from the ray to the body axis
      const px = t.pos[0] - o[0], pz = t.pos[2] - o[2], along = px * d[0] + pz * d[2];
      if (along < -1) continue;
      const hz = Math.hypot(d[0], d[2]) || 1e-6, tt = along / (hz * hz);
      const cx = o[0] + d[0] * tt - t.pos[0], cz = o[2] + d[2] * tt - t.pos[2];
      if (cx * cx + cz * cz > 1.0 && Math.hypot(px, pz) > 1.2) continue;
      const h = AN.rayHit(t.pose, o[0], o[1], o[2], d[0], d[1], d[2], maxT);
      if (h) men.push({ t: h.t, so: t, h });
    }
    men.sort((a, b) => a.t - b.t);
    let power = s.pen, dmgK = 1, end = maxT, endN = null, endMat = -1, wi = 0, mi = 0, pierced = 0;
    const out = { hit: false, kill: false, head: false };
    while (wi < world.length || mi < men.length) {
      const w = world[wi], m = men[mi];
      if (m && (!w || m.t < w.t0)) {
        mi++;
        const dist = m.t;
        const base = s.d0 + (s.d1 - s.d0) * invLerp(s.r0, s.r1, dist);
        let dmg = base * m.h.mult * dmgK;
        if (m.h.zone === 'head' && s.id === 'lance') dmg *= 1.1;
        V3.madd(hitP, o, d, dist);
        const r = MT.damage(m.so, dmg, so, { weapon: s.id, zone: m.h.zone, bone: m.h.bone, p: hitP.slice(), dir: d.slice(), dist, pierced: pierced > 0 });
        out.hit = true; if (r && r.kill) out.kill = true; if (m.h.zone === 'head') out.head = true;
        EV.emit('impact', { snd: s.snd, by: so, p: hitP.slice(), n: [-d[0], -d[1], -d[2]], mat: W.M.flesh, so: m.so, dir: d.slice() });
        // a body stops pistol and SMG rounds; rifles carry on weakened
        power -= 0.55; dmgK *= 0.55;
        if (power <= 0.2) { end = dist; endMat = W.M.flesh; break; }
        continue;
      }
      wi++;
      if (w.inside && w.t0 <= 0) continue;
      V3.madd(hitP, o, d, w.t0);
      const thick = Math.max(0.02, w.t1 - w.t0), cost = thick * W.RES[w.mat];
      const isWater = w.mat === W.M.water;
      if (isWater) { EV.emit('impact', { snd: s.snd, by: so, p: hitP.slice(), n: [0, 1, 0], mat: w.mat, dir: d.slice() }); end = w.t0; endMat = w.mat; break; }
      if (cost < power && thick < 0.9) {
        // through: entry and exit marks, weaker afterwards
        EV.emit('impact', { snd: s.snd, by: so, p: hitP.slice(), n: w.n, mat: w.mat, dir: d.slice(), pierce: true });
        power -= cost; dmgK *= clamp(1 - cost / Math.max(s.pen, 0.3) * 0.6, 0.35, 1); pierced++;
        const ex = V3.madd([0, 0, 0], o, d, w.t1);
        EV.emit('impact', { snd: s.snd, by: so, p: ex, n: [d[0], d[1], d[2]], mat: w.mat, dir: d.slice(), exit: true });
        continue;
      }
      end = w.t0; endN = w.n; endMat = w.mat;
      EV.emit('impact', { snd: s.snd, by: so, p: hitP.slice(), n: w.n, mat: w.mat, dir: d.slice() });
      break;
    }
    if (tracer) EV.emit('tracer', { from: muzzle, to: V3.madd([0, 0, 0], o, d, Math.min(end, maxT)), so, s, endMat });
    // near misses for the people the round flew past
    EV.emit('whiz', { o: o.slice(), d: d.slice(), len: end, so });
    return out;
  }

  // ------------------------------------------------ per-tick weapon logic for one soldier
  // cmd: { fire, firePressed, reload }
  function update(so, sl, cmd, dt) {
    const s = sl.s;
    sl.cool = Math.max(0, sl.cool - dt);
    sl.bloom = Math.max(0, sl.bloom - dt * 0.12);
    if (sl.pumpT > 0) sl.pumpT = Math.max(0, sl.pumpT - dt);
    if (!cmd.fire) { sl.trig = false; if (!(sl.burstLeft > 0)) sl.shots = 0; }
    // reload in progress
    if (sl.reload >= 0) {
      if (s.shell) { // shotgun: one shell at a time, can be interrupted by firing
        sl.shellT -= dt;
        if (cmd.firePressed && sl.ammo > 0 && sl.shellT < s.shell * 0.6) { sl.reload = -1; }
        else if (sl.shellT <= 0) {
          if (sl.res > 0 && sl.ammo < s.mag) { sl.ammo++; sl.res--; EV.emit('shellIn', { so }); }
          if (sl.ammo >= s.mag || sl.res <= 0) { sl.reload = -1; sl.pumpT = s.pump * 0.6; EV.emit('pump', { so }); }
          else sl.shellT = s.shell;
        }
        if (sl.reload >= 0) sl.reload = 1 - clamp(sl.shellT / s.shell, 0, 1);
        return;
      }
      sl.reloadT -= dt;
      const total = sl.empty ? s.rle : s.rl, k = 1 - sl.reloadT / total;
      if (sl.reload < 0.15 && k >= 0.15) EV.emit('magOut', { so, s });
      if (sl.reload < 0.62 && k >= 0.62) EV.emit('magIn', { so, s });
      if (sl.empty && sl.reload < 0.88 && k >= 0.88) EV.emit('bolt', { so, s });
      sl.reload = clamp(k, 0, 1);
      if (sl.reloadT <= 0) {
        const need = s.mag - sl.ammo, take = Math.min(need, sl.res);
        sl.ammo += take; sl.res -= take; sl.reload = -1;
      }
      return;
    }
    if ((cmd.reload || (sl.ammo === 0 && (cmd.firePressed || cmd.fire))) && startReload(so, sl)) return;
    // fire
    const inBurst = sl.burstLeft > 0;
    if ((cmd.fire || inBurst) && sl.cool <= 0 && sl.pumpT <= 0 && so.canFire()) {
      if (!s.auto && sl.trig && !inBurst) return;
      if (sl.ammo <= 0) { sl.burstLeft = 0; if (!sl.trig) EV.emit('dry', { so }); sl.trig = true; return; }
      if (cmd.fire) sl.trig = true;
      if (s.burst) sl.burstLeft = (inBurst ? sl.burstLeft : s.burst) - 1;
      sl.ammo--; sl.cool += s.interval + (s.burst && sl.burstLeft === 0 ? s.burstGap : 0); if (sl.cool < 0) sl.cool = 0;
      if (s.pump) sl.pumpT = s.pump;
      sl.shots++;
      so.recoil(s, sl.shots);
      sl.bloom = Math.min(0.05, sl.bloom + s.hip * 0.14);
      fire(so, sl);
      if (s.pump) EV.emit('pump', { so, delay: 0.3 });
    }
  }
  function startReload(so, sl) {
    const s = sl.s;
    if (sl.reload >= 0 || sl.ammo >= s.mag || sl.res <= 0) return false;
    sl.empty = sl.ammo === 0; sl.burstLeft = 0;
    if (s.shell) { sl.reload = 0; sl.shellT = s.rlStart + s.shell; }
    else { sl.reload = 0; sl.reloadT = sl.empty ? s.rle : s.rl; }
    EV.emit('reload', { so, s, empty: sl.empty });
    return true;
  }

  // ------------------------------------------------ grenades
  const nades = [];
  function throwNade(so, cooked) {
    const b = camBasis(so.yaw, so.pitch + 0.12), e = so.eye;
    const v = GRENADE.throwV * (so.crouch > 0.5 ? 0.85 : 1);
    const p = [e[0] + b.f[0] * 0.4 + b.r[0] * 0.15, e[1] + b.f[1] * 0.4 - 0.05, e[2] + b.f[2] * 0.4 + b.r[2] * 0.15];
    // start inside a wall? keep it on the thrower's side
    if (!W.clear(e, p, W.SOLID)) V3.copy(p, e);
    const g = { p, v: [b.f[0] * v + so.vel[0] * 0.6, b.f[1] * v + 2.2 + so.vel[1] * 0.3, b.f[2] * v + so.vel[2] * 0.6], fuse: GRENADE.fuse - cooked, owner: so, spin: 0, rest: false, id: (nades.idc = (nades.idc || 0) + 1) };
    nades.push(g);
    EV.emit('nadeThrow', { so, g });
    return g;
  }
  // a cooked grenade let go when its thrower goes down: it falls from the hand at chest height, fuse still running
  function dropNade(so, cooked) {
    const p = [so.pos[0], so.pos[1] + 1.1, so.pos[2]];
    const g = { p, v: [so.vel[0] * 0.5, 0.6, so.vel[2] * 0.5], fuse: Math.max(0.2, GRENADE.fuse - cooked), owner: so, spin: 0, rest: false, id: (nades.idc = (nades.idc || 0) + 1) };
    nades.push(g);
    EV.emit('nadeThrow', { so, g, dropped: true });
    return g;
  }
  function updateNades(dt) {
    for (let i = nades.length - 1; i >= 0; i--) {
      const g = nades[i];
      g.fuse -= dt;
      if (!g.rest) {
        g.v[1] -= W.G * dt;
        const ny = W.bounce(g.p, g.v, dt, 0.05, 0.32, 0.72);
        if (ny !== null) {
          const sp = Math.hypot(g.v[0], g.v[1], g.v[2]);
          if (sp > 1.2) EV.emit('nadeBounce', { g, sp, mat: W.lastBounceMat });
          if (ny > 0.7 && sp < 0.6) { g.rest = true; g.v[0] = g.v[1] = g.v[2] = 0; }
        }
        g.spin += dt * Math.hypot(g.v[0], g.v[2]) * 3;
        if (g.p[1] < -20) g.fuse = 0;
      }
      if (g.fuse <= 0) { nades.splice(i, 1); explode(g); }
    }
  }
  function explode(g) {
    const p = g.p;
    EV.emit('explode', { p: p.slice(), owner: g.owner });
    for (const t of targets) {
      if (!t.alive) continue;
      let best = 0;
      for (const hy of [0.4, 1.0, 1.5]) {
        const q = [t.pos[0], t.pos[1] + hy * (t.crouch > 0.5 ? 0.7 : 1), t.pos[2]];
        const d = V3.dist(p, q);
        if (d > GRENADE.radius) continue;
        const lift = [p[0], p[1] + 0.12, p[2]];
        if (!W.clear(lift, q, W.SOLID | W.SHOT)) continue;
        const k = Math.pow(1 - d / GRENADE.radius, 1.25);
        best = Math.max(best, GRENADE.minDmg + (GRENADE.dmg - GRENADE.minDmg) * k);
      }
      if (best > 0) {
        const dir = V3.norm([0, 0, 0], [t.pos[0] - p[0], t.pos[1] + 1 - p[1], t.pos[2] - p[2]]);
        MT.damage(t, best, g.owner, { weapon: 'frag', zone: 'chest', bone: 2, p: [t.pos[0], t.pos[1] + 1, t.pos[2]], dir, dist: V3.dist(p, t.pos), blast: true });
      }
    }
  }
  function clearNades() { nades.length = 0; }

  return { DEFS, PRIMARY, SECONDARY, OPTICS, ATTACH, GRENADE, CAMOS, camoU, stats, slot, setTargets, spread, fire, trace, update, startReload, throwNade, dropNade, updateNades, clearNades, nades, get targets() { return targets; } };
})();
