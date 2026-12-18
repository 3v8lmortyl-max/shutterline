// ---------- bots: perception (sight, hearing, damage), memory, decisions, aim model, movement along nav paths, grenades ----------
const BOT = (() => {
  // reaction time range (s), aim error (rad at first sight), tracking gain, turn rate (rad/s), field of view (deg), burst lengths, hearing range
  const DIFF = {
    recruit: { react: [0.55, 0.9], err: 0.13, track: 4, turn: 3, fov: 95, burst: [2, 4], pause: [0.4, 0.8], hear: 20, head: 0.03, nade: 0.03, strafe: 0.3, recoilCtl: 0.4, see: 50, jit: 1.4 },
    regular: { react: [0.38, 0.66], err: 0.1, track: 5, turn: 4.2, fov: 105, burst: [3, 6], pause: [0.3, 0.55], hear: 28, head: 0.08, nade: 0.07, strafe: 0.55, recoilCtl: 0.55, see: 65, jit: 1.0 },
    veteran: { react: [0.22, 0.38], err: 0.06, track: 8, turn: 6, fov: 118, burst: [4, 8], pause: [0.18, 0.32], hear: 36, head: 0.2, nade: 0.1, strafe: 0.8, recoilCtl: 0.78, see: 85, jit: 0.6 },
  };
  const NAMES = ['Vesper', 'Halyard', 'Cobble', 'Marten', 'Quill', 'Tamsin', 'Brack', 'Orrin', 'Sable', 'Kittiwake', 'Foxglove', 'Wren', 'Corran', 'Dunlin',
    'Ferro', 'Gannet', 'Hollis', 'Isla', 'Juniper', 'Kestle', 'Larch', 'Moraine', 'Nettle', 'Osric', 'Pell', 'Rook', 'Sorrel', 'Teague', 'Umber', 'Vane', 'Whit', 'Yarrow'];
  const LOADOUTS = [
    { primary: 'kestrel', optic: 'reflex', comp: true, w: 5 }, { primary: 'kestrel', optic: 'holo', grip: true, w: 3 }, { primary: 'kestrel', optic: 'iron', xmag: true, w: 2 },
    { primary: 'bastion', optic: 'holo', comp: true, w: 3 }, { primary: 'wasp', optic: 'reflex', xmag: true, w: 4 }, { primary: 'wasp', optic: 'iron', grip: true, w: 2 },
    { primary: 'breacher', optic: 'iron', w: 2 }, { primary: 'lance', optic: 'x3', w: 2 }, { primary: 'anvil', optic: 'reflex', grip: true, w: 2 },
    { primary: 'talon', optic: 'holo', comp: true, w: 3 }, { primary: 'hornet', optic: 'reflex', w: 3 }, { primary: 'heron', optic: 'x6', w: 1 },
    { primary: 'vostok', optic: 'iron', w: 3 }, { primary: 'vostok', optic: 'iron', comp: true, w: 2 },
  ];
  const BOT_CAMOS = ['field', 'dune', 'slate', 'brine', 'rust', 'ember', 'nocturne'];
  const botCamo = () => { const r = Math.random(); return r < 0.4 ? 'factory' : r < 0.96 ? BOT_CAMOS[Math.floor(Math.random() * BOT_CAMOS.length)] : r < 0.985 ? 'brass' : 'tempered'; };
  function pickLoadout(rnd) {
    const tot = LOADOUTS.reduce((a, l) => a + l.w, 0); let r = rnd() * tot;
    const side = rnd() < 0.3 ? 'warden' : 'picket';
    let pick = LOADOUTS[0];
    for (const l of LOADOUTS) { r -= l.w; if (r <= 0) { pick = l; break; } }
    return Object.assign({ secondary: side }, pick, { camo: { [pick.primary]: botCamo(), [side]: Math.random() < 0.5 ? botCamo() : 'factory' } });
  }
  // landing distance on flat ground for a grenade thrown at a given pitch (matches WP.throwNade)
  const NADE_TABLE = [];
  (() => {
    for (let p = -0.35; p <= 1.0; p += 0.025) {
      const a = p + 0.12, v = 17;
      let x = 0, y = 1.5, vx = Math.cos(a) * v, vy = Math.sin(a) * v + 2.2;
      for (let t = 0; t < 4; t += 1 / 120) { vy -= 9.81 * 1.75 / 120; x += vx / 120; y += vy / 120; if (y <= 0) break; }
      NADE_TABLE.push([p, x]);
    }
  })();
  function nadePitch(dist) {
    let best = NADE_TABLE[0], bd = 1e9;
    for (const e of NADE_TABLE) { if (e[0] > 0.7) break; const d = Math.abs(e[1] - dist); if (d < bd) { bd = d; best = e; } }
    return best[0];
  }

  // does a throw from where the bot stands fly clear for its first 8 m? a throw that hits cover right in front
  // bounces back to the thrower's feet (the playtest saw grenades kill their own throwers about once a match)
  function nadeArcClear(so, at) {
    const d = V3.distXZ(at, so.pos), yaw = yawTo(at[0] - so.pos[0], at[2] - so.pos[2]);
    const b = camBasis(yaw, nadePitch(d * 0.95) + 0.12), e = [so.pos[0], so.pos[1] + 1.55, so.pos[2]];
    const p = [e[0] + b.f[0] * 0.4, e[1] + b.f[1] * 0.4 - 0.05, e[2] + b.f[2] * 0.4], v = [b.f[0] * 17, b.f[1] * 17 + 2.2, b.f[2] * 17];
    if (!W.clear(e, p, 1)) return false;
    const q = [0, 0, 0];
    for (let t = 0; t < 1.6; t += 1 / 30) {
      v[1] -= 9.81 * 1.75 / 30;
      q[0] = p[0] + v[0] / 30; q[1] = p[1] + v[1] / 30; q[2] = p[2] + v[2] / 30;
      if (!W.clear(p, q, 1)) return Math.hypot(q[0] - so.pos[0], q[2] - so.pos[2]) > 8;
      p[0] = q[0]; p[1] = q[1]; p[2] = q[2];
      if (Math.hypot(p[0] - so.pos[0], p[2] - so.pos[2]) > 8) return true;
    }
    return true;
  }

  const tE = [0, 0, 0], tT = [0, 0, 0];
  class Brain {
    constructor(so, diff, lane, all) {
      this.so = so; this.D = DIFF[diff] || DIFF.regular; this.lane = lane; this.all = all;
      this.rnd = RNG(so.id * 104729 + 7).f;
      this.mem = new Map(); // enemy id -> { t (time visible), last (time seen), p (last pos), v, spotted, heard }
      this.target = null; this.state = 'roam'; this.goal = null; this.path = null; this.pi = 0; this.repath = 0;
      // spread the bots' work over frames: each looks around on its own beat (not all in one frame ten times a second), and
      // at the start each waits a moment before planning its first route (all of them in one frame was a hitch on phones)
      this.think = 0; this.vis = (so.id % 6) / 60; this.wake = (so.id % 8) * 0.05; this.strafe = 0; this.strafeT = 0; this.burst = 0; this.pauseT = 0; this.crouchT = 0; this.crouch = false;
      this.errY = 0; this.errP = 0; this.acq = 0; this.stuckT = 0; this.lastP = so.pos.slice(); this.jump = false; this.adsHold = false;
      this.nadeT = 0; this.nadeCool = 6 + this.rnd() * 10; this.coverP = null; this.coverT = 0; this.hurtFrom = null; this.lookYaw = so.yaw; this.timeAlive = 0;
      this.time = 0; this.reactT = 0; this.aimBone = 2; this.holdT = 0; this.holdCrouch = false; this.watch = null; this.lastRecP = 0; this.lastRecY = 0;
    }
    reset() { this.mem.clear(); this.target = null; this.state = 'roam'; this.goal = null; this.path = null; this.coverP = null; this.timeAlive = 0; this.hurtFrom = null; this.nadeCool = 5 + this.rnd() * 10; this.holdT = 0; this.leanT = 0; this.leanDir = 0; this.lastRecP = 0; this.lastRecY = 0; }
    // stop at a point and watch the most open direction toward the enemy side (or the nearest fight)
    startHold() {
      const so = this.so, e = so.eye, side = MT.mode === 'ffa' ? 0 : so.team === 'blue' ? 1 : -1;
      this.holdT = 2.5 + this.rnd() * 6.5;
      this.holdCrouch = this.rnd() < 0.4;
      const hot = MT.hot.filter(h => MT.time - h.t < 15 && V3.dist(h.p, so.pos) > 4);
      hot.sort((a, b) => V3.dist2(a.p, so.pos) - V3.dist2(b.p, so.pos));
      let best = null, bs = -1e9;
      for (let k = 0; k < 12; k++) {
        const a = k / 12 * TAU, dx = Math.cos(a), dz = Math.sin(a);
        let t = W.ray(e[0], e[1], e[2], dx, 0, dz, 40, W.SIGHT); if (t < 0) t = 40;
        let sc = Math.min(t, 30) + dx * side * 10 + this.rnd() * 5;
        if (hot.length) { const h = hot[0].p, hl = Math.hypot(h[0] - so.pos[0], h[2] - so.pos[2]) || 1; sc += ((h[0] - so.pos[0]) * dx + (h[2] - so.pos[2]) * dz) / hl * 12; }
        if (t < 3) sc -= 30;
        if (sc > bs) { bs = sc; best = [e[0] + dx * Math.min(t, 25), e[1] - 0.1, e[2] + dz * Math.min(t, 25)]; }
      }
      this.watch = best;
    }
    // ------------------------------------------------ perception
    perceive(dt) {
      const so = this.so, D = this.D, eye = so.eye;
      const fy = so.yaw, fwd = [-Math.sin(fy), -Math.cos(fy)];
      const cosF = Math.cos(D.fov * DEG / 2);
      for (const e of this.all) {
        if (!MT.foe(so, e) || !e.alive) { if (!e.alive) this.mem.delete(e.id); continue; }
        let m = this.mem.get(e.id);
        // line of sight to the head and the chest
        const dx = e.pos[0] - so.pos[0], dz = e.pos[2] - so.pos[2], dist = Math.hypot(dx, dz);
        let visible = false;
        if (dist < D.see) {
          const dot = (dx * fwd[0] + dz * fwd[1]) / (dist || 1);
          const inFov = dot > cosF || dist < 2.5 || (m && m.spotted && dot > -0.2);
          if (inFov) {
            AN.boneCentre(e.pose, 2, tT);
            visible = W.clear(eye, tT, W.SIGHT);
            if (!visible) { AN.boneCentre(e.pose, 4, tT); visible = W.clear(eye, tT, W.SIGHT); }
          }
        }
        if (visible) {
          if (!m) { m = { t: 0, last: this.time, p: e.pos.slice(), v: [0, 0, 0], spotted: false, heard: 0 }; this.mem.set(e.id, m); }
          // spotting takes longer far away, in the corner of the eye, and for crouched still targets; firing gives you away
          const dot = (dx * fwd[0] + dz * fwd[1]) / (dist || 1);
          let rate = 1 / lerp(D.react[0], D.react[1], this.rnd());
          rate *= lerp(0.55, 1, clamp(dot, 0, 1)) * clamp(1.3 - dist / 90, 0.35, 1.3);
          if (e.crouch > 0.5 && Math.hypot(e.vel[0], e.vel[2]) < 0.5) rate *= 0.75;
          if (e.noise > 0.5) rate *= 1.8;
          if (m.heard > 0) rate *= 1.5;
          m.t = Math.min(1.5, m.t + dt * rate);
          if (m.t >= 1 && !m.spotted) { m.spotted = true; this.onSpot(e, m, dist); }
          V3.copy(m.p, e.pos); V3.copy(m.v, e.vel); m.last = this.time; m.vis = true;
        } else if (m) {
          m.vis = false;
          m.t = Math.max(0, m.t - dt * 0.6);
          if (this.time - m.last > 7 && !m.heard) this.mem.delete(e.id);
        }
        if (m) m.heard = Math.max(0, m.heard - dt);
      }
    }
    onSpot(e, m, dist) {
      // first sight: the aim starts off by an error that shrinks while tracking
      const D = this.D, k = clamp(0.6 + dist / 40, 0.6, 1.6);
      const a = this.rnd() * TAU;
      this.errY = Math.cos(a) * D.err * k; this.errP = Math.sin(a) * D.err * k * 0.6 - 0.01;
      this.acq = 0;
      this.aimBone = this.rnd() < D.head ? 4 : this.rnd() < 0.65 ? 1 : 2;
      this.reactT = 0;
    }
    hear(src, kind, p) {
      const so = this.so;
      if (!MT.foe(so, src) || !src.alive) return;
      const d = V3.dist(p, so.pos);
      const range = kind === 'shot' ? this.D.hear * (src.w && src.w.s.kind === 'pistol' ? 0.8 : 1.2) : kind === 'step' ? 13 : 30;
      if (d > range) return;
      let m = this.mem.get(src.id);
      const err = d * 0.08;
      const q = [p[0] + (this.rnd() - 0.5) * err, p[1], p[2] + (this.rnd() - 0.5) * err];
      if (!m) { m = { t: 0, last: this.time, p: q, v: [0, 0, 0], spotted: false, heard: 2.5, vis: false }; this.mem.set(src.id, m); }
      else if (!m.vis) { m.p = q; m.last = this.time; m.heard = 2.5; }
    }
    hurt(att) {
      if (!att || !MT.foe(this.so, att)) return;
      // being hit spoils the aim for a moment
      this.errY += (this.rnd() - 0.5) * 0.06; this.errP += (this.rnd() - 0.5) * 0.04;
      this.hurtFrom = { p: att.pos.slice(), t: this.time, so: att };
      let m = this.mem.get(att.id);
      if (!m) { m = { t: 0.5, last: this.time, p: att.pos.slice(), v: [0, 0, 0], spotted: false, heard: 3, vis: false }; this.mem.set(att.id, m); }
      else { m.heard = 3; if (!m.vis) { m.p = att.pos.slice(); m.last = this.time; } m.t = Math.max(m.t, 0.55); }
    }
    // ------------------------------------------------ decisions
    pickTarget() {
      let best = null, bs = -1e9;
      for (const e of this.all) {
        const m = this.mem.get(e.id); if (!m || !m.spotted || !m.vis || !e.alive) continue;
        const d = V3.dist(e.pos, this.so.pos);
        let s = -d;
        if (e === this.target) s += 6;
        if (this.hurtFrom && this.hurtFrom.so === e && this.time - this.hurtFrom.t < 3) s += 8;
        if (e.hp < 50) s += 3;
        if (s > bs) { bs = s; best = e; }
      }
      return best;
    }
    lastKnown() {
      let best = null, bt = -1;
      for (const [id, m] of this.mem) if (m.last > bt && this.time - m.last < 6) { bt = m.last; best = m; }
      return best;
    }
    // zone control: take zones the team does not hold, go back to ones being lost, now and then guard a safe one
    zoneGoal() {
      const so = this.so, zs = MT.zones;
      let best = null, bs = -1e9;
      for (const z of zs) {
        const ours = z.own === so.team, full = z.prog === (so.team === 'blue' ? -1 : 1), d = V3.distXZ(z.p, so.pos);
        let s = this.rnd() * 6 - d * 0.12;
        if (!ours) s += z.own ? 9 : 11; else if (!full || z.contested) s += 10; else s -= 2;
        if (s > bs) { bs = s; best = z; }
      }
      if (!best) return null;
      const a = this.rnd() * TAU, rr = Math.sqrt(this.rnd()) * best.r * 0.55;
      return [best.p[0] + Math.cos(a) * rr, best.p[1], best.p[2] + Math.sin(a) * rr];
    }
    chooseGoal() {
      const so = this.so, cps = MT.cps, mine = MT.mode === 'ffa' ? 0 : so.team === 'blue' ? -1 : 1;
      if (MT.mode === 'zone' && MT.zones.length && this.rnd() < 0.8) { const g = this.zoneGoal(); if (g) return g; }
      // hot zones: where the fighting was recently
      const hot = MT.hot.filter(h => MT.time - h.t < 12);
      if (hot.length && this.rnd() < (MT.mode === 'zone' ? 0.2 : 0.45)) { const h = hot[Math.floor(this.rnd() * hot.length)]; return [h.p[0] + (this.rnd() - 0.5) * 6, h.p[1], h.p[2] + (this.rnd() - 0.5) * 6]; }
      // otherwise work along the lane toward the enemy side
      const lane = cps.filter(c => c.lane === this.lane || (this.lane === 'M' && c.lane === 'U' && this.rnd() < 0.3));
      const pool = lane.length ? lane : cps;
      let best = null, bs = -1e9;
      for (const c of pool) {
        const side = c.p[0] * mine; // > 0 is the enemy half
        // a point the bot is already standing on is not somewhere to go: without this, a bot deep on the enemy side kept
        // picking the control point it had just held (it scores highest there) and guarded the same corner for good
        const s = this.rnd() * 10 + side * 0.15 - V3.dist(c.p, so.pos) * 0.05 - (V3.distXZ(c.p, so.pos) < 6 ? 30 : 0);
        if (s > bs) { bs = s; best = c; }
      }
      return best ? [best.p[0] + (this.rnd() - 0.5) * 3, best.p[1], best.p[2] + (this.rnd() - 0.5) * 3] : null;
    }
    setGoal(g) {
      this.goal = g; this.path = g ? NAV.path(this.so.pos, g) : null; this.pi = 1; this.repath = 2.5 + this.rnd();
      if (!this.path) this.goal = null;
    }
    // which way to lean to see a point that a wall or a box edge hides from the straight-up eye: -1, 1 or 0
    peekSide(p) {
      const so = this.so, head = [p[0], p[1] + 1.5, p[2]];
      if (W.clear(so.eyeBase, head)) return 0;
      const cy = Math.cos(so.yaw), sy = Math.sin(so.yaw), q = [0, so.eyeBase[1] - 0.06, 0];
      for (const side of this.rnd() < 0.5 ? [-1, 1] : [1, -1]) {
        q[0] = so.eyeBase[0] + cy * side * 0.42; q[2] = so.eyeBase[2] - sy * side * 0.42;
        if (!W.clear(so.eyeBase, q, 1)) continue; // a wall right at the shoulder
        if (W.clear(q, head)) return side;
      }
      return 0;
    }
    // ------------------------------------------------ main tick: returns a command for the soldier
    update(dt) {
      const so = this.so, D = this.D;
      this.time += dt; this.timeAlive += dt;
      const cmd = { mx: 0, mz: 0, dyaw: 0, dpitch: 0, fire: false, firePressed: false, ads: false, sprint: false, crouch: false, jump: false, reload: false, nade: false, lean: 0, sw: -1 };
      if (!so.alive) return cmd;
      if (this.wake > 0) { this.wake -= dt; return cmd; }
      const dRP = Math.max(0, so.recP - this.lastRecP), dRY = so.recY - this.lastRecY;
      this.lastRecP = so.recP; this.lastRecY = so.recY;
      this.vis -= dt;
      if (this.vis <= 0) { this.vis = 0.1; this.perceive(0.1); }
      this.think -= dt;
      const w = so.w, s = w.s;
      const tgt = this.pickTarget();
      if (tgt !== this.target) { this.target = tgt; if (tgt) { const m = this.mem.get(tgt.id); this.onSpot(tgt, m, V3.dist(tgt.pos, so.pos)); } }
      // state
      const lk = this.lastKnown();
      if (this.target) this.state = 'fight';
      else if (so.hp < 45 && this.time - (this.hurtFrom ? this.hurtFrom.t : -99) < 5) this.state = 'hide';
      else if (lk) this.state = 'hunt';
      else this.state = 'roam';
      let aimAt = null, moveTo = null, careful = false;
      if (this.state === 'fight') {
        const e = this.target, dist = V3.dist(e.pos, so.pos);
        AN.boneCentre(e.pose, this.aimBone, tT);
        // lead moving targets a little
        tT[0] += e.vel[0] * 0.06; tT[2] += e.vel[2] * 0.06;
        aimAt = tT;
        this.reactT += dt;
        // movement in a fight: strafe, close in with short guns, keep distance with long ones
        this.strafeT -= dt;
        if (this.strafeT <= 0) { this.strafeT = 0.35 + this.rnd() * 0.9; this.strafe = this.rnd() < D.strafe ? (this.rnd() < 0.5 ? -1 : 1) : 0; this.crouch = dist > 18 && this.rnd() < 0.35; }
        cmd.mx = this.strafe;
        // holding still behind something: peek around it by leaning, like the player can
        if (this.leanT === undefined || (this.leanT -= dt) <= 0) { this.leanT = 0.3; this.leanDir = this.strafe ? 0 : this.peekSide(e.pos); }
        cmd.lean = this.leanDir;
        const ideal = s.id === 'breacher' ? 5 : s.id === 'wasp' || s.id === 'hornet' ? 10 : s.id === 'lance' ? 30 : s.id === 'heron' ? 38 : 18;
        if (dist > ideal + 8) { moveTo = e.pos; } else if (dist < ideal * 0.4 && s.id !== 'breacher') cmd.mz = -0.6;
        cmd.crouch = this.crouch;
        cmd.ads = dist > (s.id === 'breacher' ? 99 : 7) && this.reactT > D.react[0] * 0.5;
        // switch to the pistol when the primary runs dry up close
        if (w.ammo === 0 && so.cur === 0 && dist < 14 && so.slots[1].ammo > 0) cmd.sw = 1;
        else if (so.cur === 1 && (dist > 20 || w.ammo === 0) && so.slots[0].ammo + so.slots[0].res > 0) cmd.sw = 0;
        if (w.ammo === 0) cmd.reload = true;
        // hurt and losing: break off to cover
        if (so.hp < 35 && this.rnd() < 0.02 && !this.coverP) { const c = NAV.cover(so.pos, e.pos, 8); if (c) { this.coverP = [c.x, c.y, c.z]; this.coverT = 3; } }
      } else if (this.state === 'hunt') {
        // pre-aim where the enemy was and move there carefully
        aimAt = [lk.p[0] + lk.v[0] * 0.3, lk.p[1] + 1.35, lk.p[2] + lk.v[2] * 0.3];
        moveTo = lk.p; careful = true;
        cmd.ads = V3.dist(lk.p, so.pos) > 10 && this.rnd() < 0.98;
        // grenade at someone behind cover
        this.nadeCool -= dt;
        const d = V3.distXZ(lk.p, so.pos);
        if (this.nadeCool <= 0 && so.nades > 0 && d > 9 && d < 28 && this.rnd() < D.nade && !this.teamNear(lk.p, 6) && nadeArcClear(so, lk.p)) { this.nadeT = 0.9; this.nadeAt = lk.p.slice(); this.nadeCool = 14 + this.rnd() * 10; }
      } else if (this.state === 'hide') {
        if (!this.coverP && this.hurtFrom) { const c = NAV.cover(so.pos, this.hurtFrom.p, 10); this.coverP = c ? [c.x, c.y, c.z] : null; this.coverT = 4; }
        if (this.coverP) moveTo = this.coverP;
        if (this.hurtFrom) aimAt = [this.hurtFrom.p[0], this.hurtFrom.p[1] + 1.4, this.hurtFrom.p[2]];
        if (w.ammo < w.s.mag) cmd.reload = true;
      }
      if (this.coverP) { this.coverT -= dt; moveTo = this.coverP; if (this.coverT <= 0 || V3.distXZ(this.coverP, so.pos) < 0.6 && this.coverT < 1) this.coverP = null; if (V3.distXZ(this.coverP || so.pos, so.pos) < 0.7) cmd.crouch = true; }
      if (this.state !== 'roam') this.holdT = 0;
      if (this.state === 'roam') {
        if (this.holdT > 0) {
          this.holdT -= dt;
          // stay on a zone until the team holds it outright
          if (MT.mode === 'zone') { const z = MT.zoneAt(so.pos); if (z && z.prog !== (so.team === 'blue' ? -1 : 1)) this.holdT = Math.max(this.holdT, 0.4); }
          aimAt = this.watch; cmd.crouch = this.holdCrouch;
          if (this.holdT <= 0) { this.setGoal(this.chooseGoal()); this.think = 0; }
        } else if (!this.goal || this.think < -20) { this.setGoal(this.chooseGoal()); this.think = 0; }
        else if (V3.distXZ(this.goal, so.pos) < 2.5) this.startHold();
        if (this.holdT <= 0) moveTo = this.goal;
        if (w.ammo < w.s.mag * 0.5) cmd.reload = true;
      }
      // grenade throw sequence: turn to the arc, cook briefly, release
      if (this.nadeT > 0) {
        this.nadeT -= dt;
        const d = V3.distXZ(this.nadeAt, so.pos);
        const yawT = yawTo(this.nadeAt[0] - so.pos[0], this.nadeAt[2] - so.pos[2]);
        cmd.dyaw = clamp(angDiff(so.yaw, yawT), -D.turn * dt, D.turn * dt);
        cmd.dpitch = clamp(nadePitch(d * 0.95) - so.pitch, -D.turn * dt, D.turn * dt);
        cmd.nade = this.nadeT > 0.25;
        cmd.crouch = false; // throw standing: a crouched throw is slower and falls short of the aimed arc
        aimAt = null;
        moveTo = null;
      }
      // ---- follow the path
      if (moveTo) {
        if (!this.path || this.repath <= 0 || (this.goal && V3.dist(this.goal, moveTo) > 3)) { this.goal = moveTo.slice(); this.path = NAV.path(so.pos, moveTo); this.pi = 1; this.repath = 1.2 + this.rnd(); }
        this.repath -= dt;
        if (this.path && this.pi < this.path.length) {
          let wp = this.path[this.pi];
          if (V3.distXZ(wp, so.pos) < 0.55 || (this.pi < this.path.length - 1 && V3.distXZ(this.path[this.pi + 1], so.pos) < V3.distXZ(this.path[this.pi + 1], wp))) { this.pi++; wp = this.path[this.pi] || wp; }
          let dx = wp[0] - so.pos[0], dz = wp[2] - so.pos[2];
          const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
          // keep apart from team mates
          for (const o of this.all) if (o.alive && MT.ally(so, o)) { const ox = so.pos[0] - o.pos[0], oz = so.pos[2] - o.pos[2], od = Math.hypot(ox, oz); if (od < 1.4 && od > 0.01) { dx += ox / od * (1.4 - od); dz += oz / od * (1.4 - od); } }
          // world direction -> local stick
          const cy = Math.cos(so.yaw), sy = Math.sin(so.yaw);
          const right = dx * cy - dz * sy, fwd = -dx * sy - dz * cy;
          const l = Math.hypot(right, fwd) || 1;
          const sp = careful ? 0.75 : 1;
          cmd.mx = clamp(cmd.mx + right / l * sp, -1, 1); cmd.mz = clamp(cmd.mz + fwd / l * sp, -1, 1);
          if (!aimAt) { // look where we walk, a bit ahead
            const look = this.path[Math.min(this.path.length - 1, this.pi + 2)];
            aimAt = [look[0], look[1] + 1.5, look[2]];
            cmd.sprint = !careful && this.state === 'roam' && this.timeAlive > 1 && dl > 4;
          }
        }
      }
      // ---- stuck: jump or repath
      this.stuckT += dt;
      if (this.stuckT > 1.2) {
        const moved = V3.distXZ(this.lastP, so.pos);
        if ((cmd.mx || cmd.mz) && moved < 0.35) { cmd.jump = true; this.path = null; this.repath = 0; if (this.rnd() < 0.3) this.goal = null; }
        this.stuckT = 0; V3.copy(this.lastP, so.pos);
      }
      // ---- aim and fire
      if (aimAt) {
        V3.copy(tE, so.eye);
        const dx = aimAt[0] - tE[0], dy = aimAt[1] - tE[1], dz = aimAt[2] - tE[2];
        const yawT = yawTo(dx, dz), pitchT = Math.atan2(dy, Math.hypot(dx, dz));
        const fighting = this.state === 'fight';
        // the error shrinks while tracking; recoil is countered only in part
        if (fighting) {
          this.acq += dt; const k = Math.exp(-dt * D.track * 0.45); this.errY *= k; this.errP *= k;
          // hands are never perfectly still: a random walk that grows with distance
          const j = D.err * D.jit * 0.6 * Math.sqrt(dt) * (0.4 + Math.hypot(dx, dz) / 35);
          this.errY += (this.rnd() - 0.5) * j; this.errP += (this.rnd() - 0.5) * j * 0.7;
        }
        const wantY = yawT + (fighting ? this.errY : 0), wantP = pitchT + (fighting ? this.errP : 0);
        const gain = fighting ? D.track : 5;
        let dyw = angDiff(so.yaw, wantY), dpt = wantP - so.pitch;
        // pulling the gun down after recoil climbs takes effort: only part of it is corrected each tick
        const lim = D.turn * dt, kk = Math.min(1, dt * gain * 1.6);
        // pull against each shot's kick, as a player would (only partly)
        const pull = fighting && so.recT > 0 ? D.recoilCtl : 0;
        cmd.dyaw = clamp(dyw * kk, -lim, lim) - dRY * pull * 0.8;
        cmd.dpitch = clamp(dpt * kk, -lim, lim) - dRP * pull;
        if (fighting && this.reactT > lerp(D.react[0], D.react[1], 0.5)) {
          // fire when the aim is on the body (angular size of a torso at that distance)
          const dist = Math.hypot(dx, dy, dz);
          const tol = Math.atan(0.3 / Math.max(dist, 1)) * (s.pellets ? 2.2 : 1.2);
          const off = Math.hypot(angDiff(so.yaw, yawT), (so.pitch - pitchT));
          const burstMode = dist > 22 && s.auto;
          if (this.pauseT > 0) this.pauseT -= dt;
          else if (off < tol + 0.01) {
            cmd.fire = s.auto ? true : (this.time % 0.3 < 0.15 && w.cool <= 0);
            cmd.firePressed = cmd.fire;
            if (burstMode && w.shots >= this.burstLen()) { this.pauseT = lerp(D.pause[0], D.pause[1], this.rnd()); cmd.fire = false; }
          }
        }
      }
      if (cmd.fire) cmd.sprint = false;
      return cmd;
    }
    burstLen() { if (!this._bl || this.rnd() < 0.2) this._bl = Math.round(lerp(this.D.burst[0], this.D.burst[1], this.rnd())); return this._bl; }
    teamNear(p, r) { for (const o of this.all) if (o.alive && (o === this.so || MT.ally(this.so, o)) && V3.dist(o.pos, p) < r) return true; return false; }
  }
  return { Brain, DIFF, NAMES, pickLoadout, nadePitch };
})();
