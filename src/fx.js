// ---------- effects: muzzle flashes, tracers, impacts per material, decals, casings and dropped gear, explosions, lights, camera jolts ----------
// Listens to simulation events (EV) and keeps its own particles; drawing goes through GFX sprites, decals and objects.
const FX = (() => {
  const MAXP = 1600, MAXDEC = 420, MAXOBJ = 90;
  const P = [], VMP = [], TR = [], OBJ = [], LIGHTS = [];
  const DEC = []; let decN = 0, decV = 0; // decV: bumped whenever a decal is added, fades or goes (the renderer rebuilds only then)
  let rooms = [], UV = [], DUV = [], ready = false, outL = [1.25, 1.18, 1.08], glints = [], rainK = 0;
  const RAIN = [];
  const V = { shake: 0, flash: 0, supp: 0, hurt: 0, kick: 0, viewer: null, time: 0, quality: 1, replay: false, since: 0 };
  const SP = { x: 0, y: 0, z: 0, s: 0, rot: 0, u0: 0, v0: 0, u1: 0, v1: 0, r: 1, g: 1, b: 1, a: 1, add: 0, sx: 0, sy: 0, sz: 0, st: 0 };
  const rnd = RNG(4242).f, rr = (a, b) => a + (b - a) * rnd();
  const t3 = [0, 0, 0], t4 = [0, 0, 0];

  function init(ctx) {
    rooms = ctx.rooms || [];
    const D = ctx.def || {};
    outL = D.outLight || [1.25, 1.18, 1.08];
    rainK = D.rain || 0; RAIN.length = 0;
    // street lamps give wet ground and metal a moving highlight (their diffuse light is baked)
    glints = ctx.lamps.filter(l => l.glint).map(l => ({ p: l.p, r: l.r * 1.25, c: l.c.map(v => v * 0.9), spec: true, d: 0 }));
    for (let k = 0; k < 16; k++) { UV[k] = TG.SPR(k); DUV[k] = TG.SPR(k); }
    ready = true;
  }
  // ------------------------------------------------ dust motes (medium, high; round 5): specks drifting in the air indoors,
  // drawn only where the sun reaches them (the sprite shader reads the shadow map), so they show in the light shafts
  const MOTES = [], MOTE_R = 4.5;
  function motes(eye, dt) {
    // (not through the body cam: its small sensor does not resolve them, and they read as white specks on the lens)
    const inside = V.motes !== false && typeof GFX !== 'undefined' && GFX.tier() > 0 && rooms.some(r => eye[0] > r.mn[0] && eye[0] < r.mx[0] && eye[1] > r.mn[1] - 0.5 && eye[1] < r.mx[1] && eye[2] > r.mn[2] && eye[2] < r.mx[2]);
    if (!inside) { MOTES.length = 0; return; }
    while (MOTES.length < 160) MOTES.push({ p: [eye[0] + rr(-1, 1) * MOTE_R, eye[1] + rr(-1.5, 2.5), eye[2] + rr(-1, 1) * MOTE_R], v: [rr(-0.04, 0.04), rr(-0.02, 0.02), rr(-0.04, 0.04)], s: rr(0.004, 0.01), ph: rr(0, TAU) });
    for (const m of MOTES) {
      // slow drift with a little turbulence; re-seeded on the far side when it leaves the box around the camera
      m.v[0] += (rnd() - 0.5) * 0.05 * dt; m.v[1] += (rnd() - 0.5) * 0.04 * dt - 0.002 * dt; m.v[2] += (rnd() - 0.5) * 0.05 * dt;
      for (let i = 0; i < 3; i++) { m.v[i] *= 1 - 0.3 * dt; m.p[i] += m.v[i] * dt; }
      const dx = m.p[0] - eye[0], dz = m.p[2] - eye[2], dy = m.p[1] - eye[1];
      if (Math.abs(dx) > MOTE_R) m.p[0] = eye[0] - Math.sign(dx) * (MOTE_R - 0.1);
      if (Math.abs(dz) > MOTE_R) m.p[2] = eye[2] - Math.sign(dz) * (MOTE_R - 0.1);
      if (dy > 2.6 || dy < -1.6) m.p[1] = eye[1] + (dy > 0 ? -1.5 : 2.5);
    }
  }
  // ------------------------------------------------ drizzle: streaks in a column around the camera, splashes where they land
  const REYE = [0, 0, 0];
  function rain(eye, dt) {
    motes(eye, dt); REYE[0] = eye[0]; REYE[1] = eye[1]; REYE[2] = eye[2];
    if (!rainK) return;
    const N = Math.round(420 * rainK * V.quality), R = 13;
    while (RAIN.length < N) RAIN.push({ x: eye[0] + rr(-R, R), y: eye[1] + rr(-4, 10), z: eye[2] + rr(-R, R), v: rr(7.5, 9.5), g: 0 });
    if (RAIN.length > N) RAIN.length = N;
    for (const d of RAIN) {
      d.y -= d.v * dt; d.x += 0.9 * dt; d.z += 0.35 * dt;
      const dx = d.x - eye[0], dz = d.z - eye[2];
      const landed = d.y < d.g;
      // splash: two tiny droplets thrown up and falling back (lit like the air around them, so only bright near lamps)
      if (landed && d.g > -50 && dx * dx + dz * dz < 49 && P.length < MAXP - 200) for (let j = 0; j < 2; j++) part({ p: [d.x, d.g + 0.01, d.z], v: [rr(-0.45, 0.45), rr(0.7, 1.3), rr(-0.45, 0.45)], life: rr(0.16, 0.26), s: 0.012, gs: 0, cell: TG.S.dot, c: [0.35, 0.37, 0.4], a: V.motes === false ? 0.12 : 0.4, add: 0, drag: 1, g: 9.8, lit: true, fade: 'out' });
      // re-seed above the camera when a drop lands (on the ground or a roof) or drifts out of the column
      if (landed || d.y < eye[1] - 4 || Math.abs(dx) > R || Math.abs(dz) > R) {
        d.x = eye[0] + rr(-R, R); d.z = eye[2] + rr(-R, R); d.y = eye[1] + rr(4, 10);
        d.g = W.groundAt(d.x, d.z, d.y, 0);
      }
    }
  }
  function reset() { P.length = 0; VMP.length = 0; TR.length = 0; OBJ.length = 0; LIGHTS.length = 0; DEC.length = 0; decN = 0; decV++; V.shake = V.flash = V.supp = V.hurt = V.kick = 0; }
  // light level for unlit sprites (smoke and dust): dim inside rooms, sunlit outside
  function lightAt(p, o) {
    for (const r of rooms) if (p[0] > r.mn[0] && p[0] < r.mx[0] && p[1] > r.mn[1] - 0.2 && p[1] < r.mx[1] && p[2] > r.mn[2] && p[2] < r.mx[2]) {
      o[0] = r.fill[0] * 5 + 0.08; o[1] = r.fill[1] * 5 + 0.08; o[2] = r.fill[2] * 5 + 0.08; return o;
    }
    o[0] = outL[0]; o[1] = outL[1]; o[2] = outL[2];
    // street lamps nearby
    for (const l of glints) { const d2 = V3.dist2(l.p, p), r2 = l.r * l.r; if (d2 < r2) { const k = (1 - d2 / r2) * 0.7; o[0] += l.c[0] * k; o[1] += l.c[1] * k; o[2] += l.c[2] * k; } }
    return o;
  }
  // ------------------------------------------------ particles
  // q: {p, v, life, s, gs, cell, c:[r,g,b], a, add, drag, g, rot, vr, st (stretch along velocity), lit, fade: 'in' | 'out' | 'pop'}
  function part(q, list = P) {
    if (list.length >= MAXP) return null;
    q.t = 0; if (q.gs === undefined) q.gs = 0; if (q.drag === undefined) q.drag = 0; if (q.g === undefined) q.g = 0; if (q.rot === undefined) q.rot = rnd() * TAU; if (q.vr === undefined) q.vr = 0;
    if (q.lit) { const L = lightAt(q.p, [0, 0, 0]); q.c = [q.c[0] * L[0], q.c[1] * L[1], q.c[2] * L[2]]; }
    q.rp = V.replay; list.push(q); return q;
  }
  const cell = a => Array.isArray(a) ? a[Math.floor(rnd() * a.length)] : a;
  const S = () => TG.S;
  function puff(p, n, o) {
    for (let i = 0; i < n; i++) part({
      p: [p[0] + rr(-1, 1) * (o.jit || 0), p[1] + rr(-1, 1) * (o.jit || 0), p[2] + rr(-1, 1) * (o.jit || 0)],
      v: [(o.v ? o.v[0] : 0) + rr(-1, 1) * (o.spread || 0.5), (o.v ? o.v[1] : 0) + rr(-0.3, 1) * (o.spread || 0.5) + (o.up || 0), (o.v ? o.v[2] : 0) + rr(-1, 1) * (o.spread || 0.5)],
      life: rr(o.life * 0.7, o.life * 1.3), s: rr(o.s * 0.7, o.s * 1.2), gs: o.gs || 0, cell: cell(o.cell === undefined ? S().smoke : o.cell), c: o.c.slice(), a: o.a === undefined ? 0.6 : o.a,
      add: o.add || 0, drag: o.drag === undefined ? 2 : o.drag, g: o.g || 0, vr: rr(-1, 1) * (o.vr || 0.6), lit: o.lit !== false && !o.add, fade: o.fade || 'out', st: o.st || 0,
    }, o.list || P);
  }
  // ------------------------------------------------ decals
  function decal(p, n, cellId, s, col, a = 1, life = 60, sy = 1) {
    let t = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [n[2], 0, -n[0]];
    const l = Math.hypot(t[0], t[1], t[2]) || 1; t = [t[0] / l, t[1] / l, t[2] / l];
    // random spin about the normal
    const ang = rnd() * TAU, c = Math.cos(ang), sn = Math.sin(ang), b = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
    t = [t[0] * c + b[0] * sn, t[1] * c + b[1] * sn, t[2] * c + b[2] * sn];
    const uv = DUV[cellId];
    const d = { p: p.slice(), n: n.slice(), t, s, sy, u0: uv[0], v0: uv[1], u1: uv[2], v1: uv[3], r: col[0], g: col[1], b: col[2], a, life, born: V.time, rp: V.replay };
    if (DEC.length < MAXDEC) DEC.push(d); else { DEC[decN] = d; decN = (decN + 1) % MAXDEC; } decV++;
  }
  // ------------------------------------------------ objects (casings, magazines, dropped weapons)
  function quatFromM(m) {
    const tr = m[0] + m[5] + m[10]; let x, y, z, w;
    if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; w = 0.25 * s; x = (m[6] - m[9]) / s; y = (m[8] - m[2]) / s; z = (m[1] - m[4]) / s; }
    else if (m[0] > m[5] && m[0] > m[10]) { const s = Math.sqrt(1 + m[0] - m[5] - m[10]) * 2; w = (m[6] - m[9]) / s; x = 0.25 * s; y = (m[4] + m[1]) / s; z = (m[8] + m[2]) / s; }
    else if (m[5] > m[10]) { const s = Math.sqrt(1 + m[5] - m[0] - m[10]) * 2; w = (m[8] - m[2]) / s; x = (m[4] + m[1]) / s; y = 0.25 * s; z = (m[9] + m[6]) / s; }
    else { const s = Math.sqrt(1 + m[10] - m[0] - m[5]) * 2; w = (m[1] - m[4]) / s; x = (m[8] + m[2]) / s; y = (m[9] + m[6]) / s; z = 0.25 * s; }
    return Q.norm([0, 0, 0, 0], [x, y, z, w]);
  }
  // parts: [{mesh, off (local matrix or null)}]; r: collision radius
  function object(parts, p, v, q, w, o = {}) {
    if (OBJ.length >= MAXOBJ) { const i = OBJ.findIndex(x => x.kind === 'casing'); OBJ.splice(i >= 0 ? i : 0, 1); }
    const ob = { parts, p: p.slice(), v: v.slice(), q: q.slice(), w: w.slice(), r: o.r || 0.02, life: o.life || 25, t: 0, rest: false, kind: o.kind || 'casing', bounces: 0, M: new Float32Array(16), snd: o.snd || null, restK: o.restK || 0.3, born: V.time, rp: V.replay };
    OBJ.push(ob); return ob;
  }
  const dq = [0, 0, 0, 1];
  function updateObjects(dt) {
    for (let i = OBJ.length - 1; i >= 0; i--) {
      const o = OBJ[i]; o.t += dt;
      if (o.t > o.life) { OBJ.splice(i, 1); continue; }
      if (o.rest) continue;
      o.v[1] -= W.G * dt;
      const ny = W.bounce(o.p, o.v, dt, o.r, o.restK, 0.55);
      if (ny !== null) {
        const sp = Math.hypot(o.v[0], o.v[1], o.v[2]);
        if (o.bounces < 3 && sp > 0.4) EV.emit('objBounce', { o, sp, mat: W.lastBounceMat });
        o.bounces++;
        o.w[0] *= 0.6; o.w[1] *= 0.6; o.w[2] *= 0.6;
        if (ny > 0.7 && sp < 0.35) {
          o.rest = true; o.v[0] = o.v[1] = o.v[2] = 0;
          // settle flat: keep the yaw, drop pitch and roll for long objects
          if (o.kind !== 'casing') { const f = M4.fromQuat(o.M, o.q, o.p); const yaw = Math.atan2(f[8], f[10]); o.q = Q.ypr([0, 0, 0, 1], yaw, 0, o.kind === 'gun' ? PI / 2 * (rnd() < 0.5 ? 1 : -1) : 0); o.p[1] += o.kind === 'gun' ? 0.02 : 0.0; }
          else o.q = Q.ypr([0, 0, 0, 1], rnd() * TAU, 0, PI / 2);
        }
      }
      const wl = Math.hypot(o.w[0], o.w[1], o.w[2]);
      if (wl > 1e-4) { Q.axis(dq, o.w[0] / wl, o.w[1] / wl, o.w[2] / wl, wl * dt); Q.mul(o.q, dq, o.q); Q.norm(o.q, o.q); }
    }
  }
  const PM = new Float32Array(16);
  function drawObjects(shadow) {
    for (const o of OBJ) {
      if (V.replay && !o.rp && o.born > V.since) continue;
      if (!GFX.sphereVisible(o.p[0], o.p[1], o.p[2], 0.6) && !shadow) continue;
      M4.fromQuat(o.M, o.q, o.p);
      for (const pt of o.parts) {
        if (!pt.mesh) continue;
        const M = pt.off ? M4.mul(PM, o.M, pt.off) : o.M;
        if (shadow) GFX.shadowMesh(pt.mesh, M); else GFX.drawObj(pt.mesh, M);
      }
    }
  }

  // ------------------------------------------------ lights
  function light(p, r, c, life) { if (LIGHTS.length > 24) LIGHTS.shift(); LIGHTS.push({ p: p.slice(), r, c0: c.slice(), c: c.slice(), life, t: 0, rp: V.replay }); }
  const lightTmp = [];
  function lightList(eye) {
    lightTmp.length = 0;
    for (const l of LIGHTS) { if (V.replay && !l.rp) continue; const k = 1 - l.t / l.life, kk = k * k; l.c[0] = l.c0[0] * kk; l.c[1] = l.c0[1] * kk; l.c[2] = l.c0[2] * kk; l.d = V3.dist2(l.p, eye); lightTmp.push(l); }
    lightTmp.sort((a, b) => a.d - b.d);
    if (lightTmp.length > 8) lightTmp.length = 8;
    // fill the free slots with the nearest street lamps (specular only)
    if (glints.length && lightTmp.length < 8) {
      for (const g of glints) g.d = V3.dist2(g.p, eye);
      glints.sort((a, b) => a.d - b.d);
      for (let i = 0; i < glints.length && lightTmp.length < 8; i++) if (glints[i].d < 1600) lightTmp.push(glints[i]);
    }
    return lightTmp;
  }

  // ------------------------------------------------ tracers
  function tracer(a, b, w, col, speed) {
    const d = V3.sub([0, 0, 0], b, a), len = V3.len(d); if (len < 2) return;
    V3.scale(d, d, 1 / len);
    TR.push({ a: a.slice(), d, len, pos: rr(0.5, 3), speed: speed || rr(380, 520), w, col, tail: rr(4, 7), rp: V.replay });
    if (TR.length > 80) TR.shift();
  }

  // ------------------------------------------------ material responses
  const MATC = {
    concrete: [0.66, 0.64, 0.6], metal: [0.45, 0.45, 0.46], wood: [0.5, 0.38, 0.25], dirt: [0.46, 0.4, 0.31], water: [0.8, 0.85, 0.88], salt: [0.86, 0.85, 0.82],
    glass: [0.85, 0.9, 0.92], sand: [0.7, 0.62, 0.48], rubber: [0.15, 0.15, 0.15], flesh: [0.32, 0.03, 0.02], grate: [0.4, 0.4, 0.4], cloth: [0.5, 0.48, 0.44],
    brick: [0.6, 0.38, 0.3], asphalt: [0.3, 0.3, 0.3], plastic: [0.55, 0.55, 0.55],
  };
  function impact(e) {
    if (!ready) return;
    const m = W.MATS[e.mat] || 'concrete', p = e.p, n = e.n || [0, 1, 0], c = MATC[m] || MATC.concrete;
    const far = V.viewer ? V3.dist(p, V.viewer.eye) : 0;
    if (far > 90) return;
    const lod = far > 40 ? 0.4 : 1;
    const out = [n[0] * 1.2, n[1] * 1.2, n[2] * 1.2];
    const T = TG.S, D = TG.D;
    if (m === 'flesh') {
      puff(p, Math.ceil(3 * lod), { v: [e.dir[0] * 1.2, e.dir[1] * 1.2 + 0.2, e.dir[2] * 1.2], spread: 0.5, life: 0.45, s: 0.12, gs: 0.6, cell: T.mist, c: [0.34, 0.04, 0.03], a: 0.75, drag: 4, lit: true });
      // round 5: a faint spray out of the far side and a little fabric dust from the hit (kept small: realistic, not gory)
      if (lod > 0.5) {
        puff(V3.madd([0, 0, 0], p, e.dir, 0.2), 1, { v: [e.dir[0] * 2.2, e.dir[1] * 2.2, e.dir[2] * 2.2], spread: 0.25, life: 0.3, s: 0.07, gs: 0.9, cell: T.mist, c: [0.3, 0.04, 0.03], a: 0.45, drag: 6, lit: true });
        puff(p, 1, { v: [-e.dir[0] * 0.6, 0.2, -e.dir[2] * 0.6], spread: 0.2, life: 0.5, s: 0.05, gs: 0.35, cell: T.dust, c: [0.5, 0.47, 0.42], a: 0.3, drag: 5, lit: true });
      }
      for (let i = 0; i < 4 * lod; i++) part({ p: p.slice(), v: [e.dir[0] * 2 + rr(-1, 1), rr(0, 1.5), e.dir[2] * 2 + rr(-1, 1)], life: 0.5, s: 0.02, cell: T.drops, c: [0.25, 0.02, 0.02], a: 0.9, g: 1, drag: 1, lit: true });
      // a stain on the wall or floor just behind
      const t = W.ray(p[0], p[1], p[2], e.dir[0], e.dir[1] - 0.3, e.dir[2], 1.8, W.SOLID);
      if (t > 0 && rnd() < 0.7) { const h = W.hit; decal(V3.madd([0, 0, 0], p, V3.norm([0, 0, 0], [e.dir[0], e.dir[1] - 0.3, e.dir[2]]), t), h.n, D.splash, rr(0.12, 0.24), [1, 1, 1], 0.85, 40); }
      return;
    }
    if (m === 'water') {
      for (let i = 0; i < 10 * lod; i++) part({ p: p.slice(), v: [rr(-0.6, 0.6), rr(2, 4.5), rr(-0.6, 0.6)], life: 0.7, s: 0.03, gs: 0.05, cell: T.drops, c: [0.9, 0.95, 1], a: 0.8, g: 1, drag: 0.5, lit: true });
      puff(p, 2, { spread: 0.3, up: 0.6, life: 0.6, s: 0.12, gs: 0.5, cell: T.mist, c: [0.85, 0.9, 0.95], a: 0.5 });
      part({ p: [p[0], p[1] + 0.01, p[2]], v: [0, 0, 0], life: 0.8, s: 0.05, gs: 0.9, cell: T.ring, c: [0.8, 0.85, 0.9], a: 0.6, lit: true });
      return;
    }
    const sparky = m === 'metal' || m === 'grate';
    if (sparky || (m === 'concrete' && rnd() < 0.25) || m === 'asphalt' && rnd() < 0.2) {
      const ns = sparky ? 7 : 3;
      for (let i = 0; i < ns * lod; i++) {
        const v = [out[0] * rr(2, 6) + rr(-2.5, 2.5), out[1] * rr(2, 6) + rr(-1, 3), out[2] * rr(2, 6) + rr(-2.5, 2.5)];
        part({ p: p.slice(), v, life: rr(0.12, 0.35), s: 0.006, cell: T.spark, c: [6, 4.2, 2], a: 1, add: 1, g: 1, drag: 1.5, st: 0.05, fade: 'pop' });
      }
      part({ p: p.slice(), v: [0, 0, 0], life: 0.06, s: 0.09, cell: T.glow, c: [4, 3, 1.8], a: 1, add: 1 });
    }
    // dust and chips
    const soft = m === 'dirt' || m === 'sand' || m === 'salt';
    puff([p[0] + n[0] * 0.04, p[1] + n[1] * 0.04, p[2] + n[2] * 0.04], Math.ceil((soft ? 4 : 2) * lod), { v: [n[0] * (soft ? 1.6 : 0.9), n[1] * (soft ? 1.6 : 0.9) + 0.15, n[2] * (soft ? 1.6 : 0.9)], spread: 0.35, life: soft ? 1.4 : 1.0, s: soft ? 0.13 : 0.08, gs: soft ? 0.8 : 0.5, cell: soft ? T.dust : S().smoke, c, a: soft ? 0.7 : 0.55, drag: 3 });
    if (m !== 'cloth' && m !== 'rubber') {
      for (let i = 0; i < 5 * lod; i++) part({ p: p.slice(), v: [out[0] * rr(1, 3) + rr(-1.5, 1.5), out[1] * rr(1, 3) + rr(0, 2), out[2] * rr(1, 3) + rr(-1.5, 1.5)], life: rr(0.4, 0.9), s: rr(0.008, 0.018), cell: T.chips, c: [c[0] * 0.8, c[1] * 0.8, c[2] * 0.8], a: 1, g: 1, drag: 0.8, vr: 12, lit: true });
    }
    // bullet hole
    const hole = { concrete: D.holeC, brick: D.holeC, asphalt: D.holeC, metal: D.holeM, wood: D.holeW, plastic: D.holeW, cloth: D.holeW, rubber: D.holeW, glass: D.crack, dirt: D.scuff, sand: D.scuff, salt: D.scuff }[m];
    if (hole !== undefined && !e.exit) decal(p, n, Array.isArray(hole) ? hole[Math.floor(rnd() * hole.length)] : hole, m === 'glass' ? rr(0.08, 0.14) : soft ? rr(0.05, 0.08) : rr(0.028, 0.04), [1, 1, 1], 1, 90);
    else if (hole !== undefined && e.exit) decal(p, n, Array.isArray(hole) ? hole[0] : hole, rr(0.035, 0.05), [1, 1, 1], 0.9, 90);
  }

  // ------------------------------------------------ event handlers
  // every handler here only shows things: it is held back during a killcam and receives the replay's events instead
  const onShow = (t, f) => EV.on(t, f, true);
  const vmFlash = { on: 0 };
  onShow('fire', e => {
    if (!ready) return;
    const so = e.so, s = e.s, big = s.id === 'heron' ? 1.6 : s.id === 'breacher' || s.id === 'anvil' || s.id === 'bastion' || s.id === 'lance' ? 1.35 : s.revolver ? 1.15 : s.kind === 'pistol' ? 0.75 : s.id === 'hornet' ? 0.85 : 1;
    const local = so === V.viewer && !V.thirdPerson;
    const mz = local && V.vmMuzzle ? V.vmMuzzle : e.muzzle, d = e.dir;
    if (local) {
      V.kick = Math.min(1.5, V.kick + 0.4 * s.kick);
      for (let i = 0; i < 2; i++) part({ p: V3.madd([0, 0, 0], mz, d, 0.02 + i * 0.03), v: [d[0] * 0.5, d[1] * 0.5, d[2] * 0.5], life: 0.05, s: rr(0.05, 0.08) * big, cell: cell(TG.S.flash), c: [6, 4.4, 2.4], a: 1, add: 1, fade: 'pop' }, VMP);
      part({ p: V3.madd([0, 0, 0], mz, d, 0.06), v: [0, 0, 0], life: 0.045, s: 0.03 * big, cell: TG.S.glow, c: [7, 5, 3], a: 1, add: 1, st: 0.16 * big, sx: d[0], sy: d[1], sz: d[2] }, VMP);
      puff(V3.madd([0, 0, 0], so.eye, d, 0.9), 1, { v: [d[0] * 0.6, 0.15, d[2] * 0.6], spread: 0.08, life: 0.7, s: 0.05, gs: 0.35, c: [0.7, 0.7, 0.7], a: 0.18, drag: 2 });
    } else {
      const far = V.viewer ? V3.dist(mz, V.viewer.eye) : 0;
      if (far < 140) {
        for (let i = 0; i < 2; i++) part({ p: V3.madd([0, 0, 0], mz, d, 0.04 + i * 0.05), v: [0, 0, 0], life: 0.05, s: rr(0.09, 0.14) * big * (1 + far / 60), cell: cell(TG.S.flash), c: [6, 4.4, 2.4], a: 1, add: 1, fade: 'pop' });
        part({ p: V3.madd([0, 0, 0], mz, d, 0.12), v: [0, 0, 0], life: 0.05, s: 0.05 * big, cell: TG.S.glow, c: [7, 5, 3], a: 1, add: 1, st: 0.3 * big, sx: d[0], sy: d[1], sz: d[2] });
        if (far < 50) puff(mz, 1, { v: [d[0] * 0.8, 0.2, d[2] * 0.8], spread: 0.1, life: 0.9, s: 0.06, gs: 0.4, c: [0.75, 0.75, 0.75], a: 0.25, drag: 2 });
      }
    }
    light(V3.madd([0, 0, 0], mz, d, 0.15), 6 * big, [5.5, 3.9, 2.1], 0.06);
    // spent case
    if (!s.pump && !s.revolver) eject(so, s, local);
  });
  // a revolver drops its empty cases when it is opened for a reload
  onShow('magOut', e => { if (!e.s.revolver || !e.so.w) return; const local = e.so === V.viewer && !V.thirdPerson; for (let i = Math.min(6, e.s.mag - e.so.w.ammo); i > 0; i--) eject(e.so, e.s, local); });
  // guns-agent hook (round 5): the case leaves when the action is fully back (WP.DEFS ejectT), not when its sound starts
  onShow('pump', e => { if (e.delay !== undefined) { const s = e.so.w.s, d = WP.DEFS[s.id]; setTimeoutSim(() => eject(e.so, e.so.w.s, e.so === V.viewer && !V.thirdPerson), d && d.ejectT !== undefined ? d.ejectT : e.delay); } });
  // delayed callbacks in simulation time
  const later = [];
  function setTimeoutSim(f, t) { later.push({ f, t, rp: V.replay }); }
  function eject(so, s, local) {
    if (!MD.ready) return;
    if (!local && V.viewer && V3.dist(so.pos, V.viewer.pos) > 22) return;
    const d = WP.DEFS[s.id], ep = MD.ejectPoint(d), M = local && V.vmW ? V.vmW : so.pose.w;
    const p = M4.tp([0, 0, 0], M, ep), r = M4.tv([0, 0, 0], M, [1, 0, 0]), u = M4.tv([0, 0, 0], M, [0, 1, 0]), f = M4.tv([0, 0, 0], M, [0, 0, -1]);
    // guns-agent hook (round 5): each action throws its cases its own way (WP.DEFS ejectV: right, up, back in m/s)
    const ev = d.ejectV || [2.7, 1.6, 0.6], sp = rr(0.85, 1.15), su = rr(0.8, 1.2);
    const v = [r[0] * ev[0] * sp + u[0] * ev[1] * su - f[0] * ev[2] + so.vel[0], r[1] * ev[0] * sp + u[1] * ev[1] * su - f[1] * ev[2] + so.vel[1], r[2] * ev[0] * sp + u[2] * ev[1] * su - f[2] * ev[2] + so.vel[2]];
    const kind = s.pellets ? 'shell' : s.kind === 'pistol' || s.calib === '9mm' || s.calib === '5.7' ? 'pistol' : 'rifle';
    object([{ mesh: MD.M.casing[kind], off: null }], p, v, Q.ypr([0, 0, 0, 1], so.yaw + PI / 2, 0, 0), [rr(-20, 20), rr(-30, 30), rr(-20, 20)], { r: kind === 'shell' ? 0.012 : 0.006, life: 14, kind: 'casing', restK: 0.35, snd: kind === 'shell' ? 'shellCase' : 'brass' });
  }
  onShow('tracer', e => {
    if (!ready) return;
    const local = e.so === V.viewer;
    if (local && rnd() < 0.55) return;
    const a = local && !V.thirdPerson && V.vmMuzzle ? V.vmMuzzle : e.from;
    tracer(a, e.to, e.s.pellets ? 0.006 : 0.009, e.s.pellets ? [2.2, 1.8, 1.2] : [4.5, 3.4, 1.9]);
  });
  onShow('impact', impact);
  onShow('whiz', e => {
    const vw = V.viewer; if (!vw || !vw.alive || e.so === vw) return;
    const o = e.o, d = e.d, eye = vw.eye;
    const t = clamp((eye[0] - o[0]) * d[0] + (eye[1] - o[1]) * d[1] + (eye[2] - o[2]) * d[2], 0, e.len);
    if (t < 2) return;
    const c = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], dist = V3.dist(c, eye);
    if (dist < 3) { V.supp = Math.min(1, V.supp + (3 - dist) / 3 * 0.45); EV[V.replay ? 'show' : 'emit']('nearMiss', { p: c, dist, so: e.so }); }
  });
  onShow('explode', e => {
    if (!ready) return;
    const p = [e.p[0], e.p[1] + 0.1, e.p[2]], T = TG.S;
    part({ p: p.slice(), v: [0, 0, 0], life: 0.14, s: 2.6, cell: T.glow, c: [8, 6, 3.5], a: 1, add: 1, fade: 'pop' });
    for (let i = 0; i < 7; i++) part({ p: [p[0] + rr(-0.4, 0.4), p[1] + rr(0, 0.6), p[2] + rr(-0.4, 0.4)], v: [rr(-2, 2), rr(1, 4), rr(-2, 2)], life: rr(0.25, 0.45), s: rr(0.5, 0.9), gs: 2.2, cell: T.fire, c: [7, 3.6, 1.2], a: 1, add: 1, drag: 3 });
    puff(p, 14, { spread: 2.4, up: 1.2, life: 4.5, s: 0.7, gs: 0.9, c: [0.36, 0.34, 0.32], a: 0.85, drag: 1.6, jit: 0.4 });
    puff([p[0], p[1] - 0.05, p[2]], 10, { spread: 5, life: 1.6, s: 0.35, gs: 1.4, cell: T.dust, c: [0.62, 0.58, 0.5], a: 0.7, drag: 2.5, jit: 0.2 });
    for (let i = 0; i < 22; i++) part({ p: p.slice(), v: [rr(-9, 9), rr(2, 10), rr(-9, 9)], life: rr(0.5, 1.2), s: rr(0.015, 0.03), cell: T.chips, c: [0.3, 0.28, 0.25], a: 1, g: 1, drag: 0.6, vr: 15, lit: true });
    for (let i = 0; i < 18; i++) part({ p: p.slice(), v: [rr(-12, 12), rr(1, 12), rr(-12, 12)], life: rr(0.2, 0.6), s: 0.01, cell: T.spark, c: [6, 3.5, 1.4], a: 1, add: 1, g: 0.6, drag: 1, st: 0.12, fade: 'pop' });
    light(p, 16, [9, 5.5, 2.4], 0.5);
    const g = W.groundAt(p[0], p[2], p[1] + 0.3, 0);
    if (g > p[1] - 1.5) decal([p[0], g, p[2]], [0, 1, 0], TG.D.scorch, rr(1.2, 1.6), [1, 1, 1], 0.95, 120);
    const vw = V.viewer;
    if (vw) {
      const d = V3.dist(vw.eye, p);
      V.shake = Math.min(2, V.shake + Math.max(0, 1 - d / 25) * 1.4);
      if (d < 14 && W.clear(vw.eye, [p[0], p[1] + 0.4, p[2]], W.SIGHT)) V.flash = Math.min(1, V.flash + (1 - d / 14) * 0.7);
    }
  });
  onShow('magOut', e => {
    if (!MD.ready || !e.so.w || !e.so.w.empty || e.s.revolver) return;
    const so = e.so, id = e.s.id, mesh = (so.w.s.att && so.w.s.att.xmag ? MD.M.magX : MD.M.mag)[id];
    if (!mesh) return;
    const local = so === V.viewer && !V.thirdPerson, M = local && V.vmW ? V.vmW : so.pose.w;
    const pts = WP.DEFS[id].pts, p = M4.tp([0, 0, 0], M, pts.mag);
    const q = quatFromM(M);
    object([{ mesh, off: null }], p, [so.vel[0], so.vel[1] - 0.5, so.vel[2]], q, [rr(-3, 3), rr(-2, 2), rr(-3, 3)], { r: 0.03, life: 30, kind: 'mag', restK: 0.15, snd: 'magDrop' });
  });
  onShow('kill', e => {
    if (!MD.ready) return;
    const so = e.v, sl = so.w; if (!sl) return;
    const id = sl.s.id, gm = MD.M.gun[id], d = WP.DEFS[id];
    const parts = [{ mesh: gm.base, off: null }];
    const mag = (sl.s.att.xmag ? MD.M.magX : MD.M.mag)[id]; if (mag) parts.push({ mesh: mag, off: M4.trs(new Float32Array(16), d.pts.mag[0], d.pts.mag[1], d.pts.mag[2]) });
    if (gm.slide) parts.push({ mesh: gm.slide, off: null });
    if (gm.pump) parts.push({ mesh: gm.pump, off: null });
    if (gm.ch) parts.push({ mesh: gm.ch, off: null }); if (gm.portF) parts.push({ mesh: gm.portF, off: null }); // guns-agent hook (round 5)
    if (sl.s.optic !== 'iron' && MD.M.optic[sl.s.optic]) parts.push({ mesh: MD.M.optic[sl.s.optic], off: M4.trs(new Float32Array(16), d.pts.rail[0], d.pts.rail[1], d.pts.rail[2]) });
    else if (gm.rear) parts.push({ mesh: gm.rear, off: null });
    const M = so.pose.w, p = M4.tp([0, 0, 0], M, [0, 0.03, -0.15]);
    const imp = e.info && e.info.dir ? e.info.dir : [0, 0, 0];
    object(parts, p, [so.vel[0] + imp[0] * 1.5 + rr(-0.5, 0.5), 1.2, so.vel[2] + imp[2] * 1.5 + rr(-0.5, 0.5)], quatFromM(M), [rr(-4, 4), rr(-3, 3), rr(-4, 4)], { r: 0.05, life: 30, kind: 'gun', restK: 0.12, snd: 'gunDrop' });
  });
  onShow('step', e => {
    if (!ready || !V.viewer || V3.dist(e.so.pos, V.viewer.pos) > 30) return;
    const p = e.so.pos, m = W.MATS[e.mat];
    if (e.water > 0.02) {
      for (let i = 0; i < 6; i++) part({ p: [p[0] + rr(-0.15, 0.15), p[1] + e.water, p[2] + rr(-0.15, 0.15)], v: [rr(-0.6, 0.6), rr(1, 2.4), rr(-0.6, 0.6)], life: 0.5, s: 0.025, cell: TG.S.drops, c: [0.85, 0.9, 0.95], a: 0.8, g: 1, lit: true });
      part({ p: [p[0], p[1] + e.water + 0.01, p[2]], v: [0, 0, 0], life: 0.9, s: 0.1, gs: 0.7, cell: TG.S.ring, c: [0.8, 0.85, 0.9], a: 0.5, lit: true });
    } else if (e.loud >= 1 && (m === 'dirt' || m === 'sand' || m === 'salt')) {
      puff([p[0], p[1] + 0.05, p[2]], 1, { spread: 0.3, up: 0.1, life: 1.2, s: 0.12, gs: 0.5, cell: TG.S.dust, c: MATC[m], a: 0.35, drag: 2 });
    }
  });
  onShow('land', e => {
    if (!ready || !V.viewer || V3.dist(e.so.pos, V.viewer.pos) > 30) return;
    const m = W.MATS[e.mat];
    if (m === 'dirt' || m === 'sand' || m === 'salt' || m === 'concrete') puff([e.so.pos[0], e.so.pos[1] + 0.05, e.so.pos[2]], 3, { spread: 0.8, life: 1.0, s: 0.12, gs: 0.6, cell: TG.S.dust, c: MATC[m], a: 0.35, drag: 3 });
    if (e.so === V.viewer) V.shake = Math.min(2, V.shake + e.v * 0.04);
  });
  onShow('hit', e => {
    if (e.v === V.viewer) { V.hurt = Math.min(1, V.hurt + e.dmg / 45); V.shake = Math.min(2, V.shake + e.dmg / 60); }
  });

  // ------------------------------------------------ per frame
  function update(dt) {
    V.time += dt;
    for (let i = later.length - 1; i >= 0; i--) { later[i].t -= dt; if (later[i].t <= 0) { const f = later[i].f; later.splice(i, 1); f(); } }
    for (const list of [P, VMP]) for (let i = list.length - 1; i >= 0; i--) {
      const q = list[i]; q.t += dt;
      if (q.t >= q.life) { list[i] = list[list.length - 1]; list.pop(); continue; }
      const dr = Math.exp(-q.drag * dt);
      q.v[0] *= dr; q.v[1] = q.v[1] * dr - W.G * q.g * dt; q.v[2] *= dr;
      q.p[0] += q.v[0] * dt; q.p[1] += q.v[1] * dt; q.p[2] += q.v[2] * dt;
      q.s += q.gs * dt; q.rot += q.vr * dt;
      if (q.g && q.p[1] < -0.5) q.t = q.life;
    }
    for (let i = TR.length - 1; i >= 0; i--) { const t = TR[i]; t.pos += t.speed * dt; if (t.pos - t.tail > t.len) TR.splice(i, 1); }
    for (let i = LIGHTS.length - 1; i >= 0; i--) { const l = LIGHTS[i]; l.t += dt; if (l.t >= l.life) LIGHTS.splice(i, 1); }
    updateObjects(dt);
    V.shake = Math.max(0, V.shake - dt * 2.2); V.flash = Math.max(0, V.flash - dt * 1.2); V.supp = Math.max(0, V.supp - dt * 0.55);
    V.hurt = Math.max(0, V.hurt - dt * 0.9); V.kick = Math.max(0, V.kick - dt * 8);
    // dynamic decals fade at the end of their life
    for (const d of DEC) { const age = V.time - d.born; if (age > d.life - 5) { const a = Math.max(0, (d.life - age) / 5); if (a !== d.a) { d.a = a; decV++; } } }
  }
  function fadeK(q) {
    const k = q.t / q.life;
    if (q.fade === 'pop') return 1 - k;
    if (q.fade === 'in') return Math.min(1, k * 4) * (1 - k);
    return Math.min(1, k * 8) * (1 - k) * (1 - k * 0.3);
  }
  function emit(list) {
    for (const q of list) {
      if (V.replay && !q.rp) continue;
      const uv = UV[q.cell], a = q.a * fadeK(q);
      if (a < 0.003) continue;
      SP.x = q.p[0]; SP.y = q.p[1]; SP.z = q.p[2]; SP.s = q.s; SP.rot = q.rot;
      SP.u0 = uv[0]; SP.v0 = uv[1]; SP.u1 = uv[2]; SP.v1 = uv[3];
      SP.r = q.c[0]; SP.g = q.c[1]; SP.b = q.c[2]; SP.a = a; SP.add = q.add;
      if (q.st) {
        const vl = Math.hypot(q.v[0], q.v[1], q.v[2]);
        if (q.sx !== undefined) { SP.sx = q.sx; SP.sy = q.sy; SP.sz = q.sz; SP.st = q.st; }
        else if (vl > 0.01) { SP.sx = q.v[0] / vl; SP.sy = q.v[1] / vl; SP.sz = q.v[2] / vl; SP.st = q.st * Math.min(3, vl / 3); }
        else SP.st = 0;
      } else SP.st = 0;
      GFX.sprite(SP);
    }
  }
  function sprites() {
    emit(P);
    const T = TG.S, uv = UV[T.spark];
    if (RAIN.length) {
      // Rain (round 5): thin, faint streaks the length the drop falls while the shutter is open; a drop is nearly clear
      // water, so it barely shows against the dark and lights up only near a lamp (refracted and reflected lamp light)
      const L = [0, 0, 0], p = [0, 0, 0];
      SP.u0 = uv[0]; SP.v0 = uv[1]; SP.u1 = uv[2]; SP.v1 = uv[3]; SP.add = 0; SP.rot = 0; SP.s = 0.0032;
      const vl = Math.hypot(0.9, 8.5, 0.35); SP.sx = 0.9 / vl; SP.sy = -8.5 / vl; SP.sz = 0.35 / vl; SP.st = 0.3;
      for (const d of RAIN) {
        if (d.y < d.g) continue;
        p[0] = d.x; p[1] = d.y; p[2] = d.z; lightAt(p, L);
        let lr = 0, lg = 0, lb = 0;
        for (const l of glints) { const d2 = V3.dist2(l.p, p), r2 = l.r * l.r * 1.6; if (d2 < r2) { const k = (1 - d2 / r2) ** 2 * 2.2; lr += l.c[0] * k; lg += l.c[1] * k; lb += l.c[2] * k; } }
        // drops close to the lens are a blur, not streaks (they read as white specks and scratches on the picture); the body
        // cam's small sensor shows rain fainter still
        const ex = d.x - REYE[0], ey = d.y - REYE[1], ez = d.z - REYE[2], near = Math.min(1, Math.max(0, (Math.sqrt(ex * ex + ey * ey + ez * ez) - 2) / 3));
        if (near <= 0) continue;
        // on the body cam, rain only shows where a lamp lights it (unlit drops far off read as white specks on a small sensor)
        const bc = V.motes === false, fk = near * near * (bc ? 0.8 : 1);
        SP.x = d.x; SP.y = d.y; SP.z = d.z; SP.r = L[0] * 0.3 + lr; SP.g = L[1] * 0.3 + lg; SP.b = L[2] * 0.32 + lb; SP.a = ((bc ? 0.025 : 0.1) + Math.min(bc ? 0.06 : 0.25, (lr + lg + lb) * 0.1)) * fk;
        // and a lamp-lit drop stays a faint glint, never a white dot (its light is capped below the lamp's own)
        { const m = Math.max(SP.r, SP.g, SP.b); if (m > 1.5) { const s = 1.5 / m; SP.r *= s; SP.g *= s; SP.b *= s; } }
        GFX.sprite(SP);
      }
    }
    if (MOTES.length) {
      const mu = UV[T.dot];
      SP.u0 = mu[0]; SP.v0 = mu[1]; SP.u1 = mu[2]; SP.v1 = mu[3]; SP.add = 1; SP.rot = 0; SP.st = 0; SP.mote = 1;
      for (const m of MOTES) {
        SP.x = m.p[0]; SP.y = m.p[1]; SP.z = m.p[2]; SP.s = m.s;
        const tw = 0.55 + 0.45 * Math.sin(V.time * 1.7 + m.ph);
        SP.r = 2.2 * tw; SP.g = 2.0 * tw; SP.b = 1.7 * tw; SP.a = 0.5;
        GFX.sprite(SP);
      }
      SP.mote = 0;
    }
    for (const t of TR) {
      if (V.replay && !t.rp) continue;
      const h = Math.min(t.len, t.pos), tl = Math.max(0, t.pos - t.tail);
      if (h <= tl) continue;
      const mid = (h + tl) / 2;
      SP.x = t.a[0] + t.d[0] * mid; SP.y = t.a[1] + t.d[1] * mid; SP.z = t.a[2] + t.d[2] * mid;
      SP.s = t.w; SP.rot = 0; SP.u0 = uv[0]; SP.v0 = uv[1]; SP.u1 = uv[2]; SP.v1 = uv[3];
      SP.r = t.col[0]; SP.g = t.col[1]; SP.b = t.col[2]; SP.a = 1; SP.add = 1;
      SP.sx = t.d[0]; SP.sy = t.d[1]; SP.sz = t.d[2]; SP.st = h - tl;
      GFX.sprite(SP);
    }
  }
  function vmSprites() { emit(VMP); }
  const DTMP = [];
  function decals() {
    if (!V.replay) { GFX.drawDecals(DEC, DEC.length, decV); return; }
    DTMP.length = 0; for (const d of DEC) if (d.rp || d.born <= V.since) DTMP.push(d);
    GFX.drawDecals(DTMP, DTMP.length, -1);
  }
  // killcam: while on, only what the replay makes is drawn, plus objects and decals older than the replayed window (since, in effects time);
  // turning it off removes everything the replay made, and the live effects that kept running underneath show again
  function replayMode(on, since = 0) {
    if (on) { V.replay = true; V.since = since; }
    else {
      V.replay = false;
      for (const list of [P, VMP, TR, LIGHTS, OBJ, later]) for (let i = list.length - 1; i >= 0; i--) if (list[i].rp) list.splice(i, 1);
      for (const d of DEC) if (d.rp) { d.a = 0; d.life = 0; } decV++;
    }
    V.shake = V.flash = V.supp = V.hurt = V.kick = 0;
  }
  return { V, init, rain, reset, update, sprites, vmSprites, decals, drawObjects, lightList, light, decal, part, puff, tracer, object, quatFromM, replayMode, get counts() { return { p: P.length, tr: TR.length, dec: DEC.length, obj: OBJ.length, l: LIGHTS.length }; } };
})();
