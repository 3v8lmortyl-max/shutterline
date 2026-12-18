// ---------- soldier: movement (walk, sprint, crouch, slide, jump, mantle, lean), aim, recoil, health, weapons, grenades ----------
const SO = (() => {
  const HW = 0.3, H_STAND = 1.8, H_CROUCH = 1.22;
  const EYE_STAND = 1.64, EYE_CROUCH = 1.14;
  const SPD = { walk: 4.7, sprint: 6.6, crouch: 2.5, ads: 2.9, slide: 8.2 };
  const REGEN_DELAY = 4.5, REGEN_RATE = 40, PROTECT = 3;
  let nextId = 1;

  class Soldier {
    constructor(team, name, bot = false) {
      this.id = nextId++; this.team = team; this.name = name; this.bot = bot;
      this.pos = [0, 0, 0]; this.vel = [0, 0, 0]; this.yaw = 0; this.pitch = 0;
      this.body = { p: this.pos, v: this.vel, hw: HW, h: H_STAND, ground: true, gy: 0, gmat: 0, water: 0, stepUp: 0, jumped: false, blocked: false };
      this.pose = new AN.Pose();
      this.eye = [0, EYE_STAND, 0]; this.eyeBase = [0, 0, 0];
      this.alive = false; this.hp = 100; this.lastHurt = -99; this.prot = 0; this.respawn = 0;
      this.crouch = 0; this.crouchHeld = false; this.lean = 0; this.sprint = 0; this.ads = 0; this.slide = 0; this.mantle = null;
      this.ground = true; this.walk = 0; this.move = 0; this.land = 0; this.airT = 0; this.fallV = 0;
      this.slots = []; this.cur = 0; this.swT = 0; this.swTo = -1; this.equip = 1;
      this.nades = WP.GRENADE.count; this.cook = -1; this.throwT = -1;
      this.recP = 0; this.recY = 0; this.recT = 0; this.kick = 0; this.kickR = 0; this.flinch = 0;
      this.loadout = null; this.rnd = RNG(this.id * 7919 + 13).f;
      this.st = { k: 0, d: 0, a: 0, dmg: 0, hs: 0, shots: 0, hits: 0, streak: 0, best: 0, cap: 0 };
      this.dmgLog = []; this.lastAttacker = null; this.killedBy = null;
      this.time = 0; this.stepD = 0; this.noise = 0; this.lastShot = -99; this.seenBy = 0;
    }
    get w() { return this.slots[this.cur]; }
    setLoadout(lo) {
      this.loadout = lo;
      this.slots = [WP.slot(lo.primary, lo), WP.slot(WP.SECONDARY.includes(lo.secondary) ? lo.secondary : 'picket', { camo: lo.camo })];
      this.cur = 0;
    }
    // a new optic, attachments or finish on the same weapons, fitted at once (mid-match, from the pause menu): rounds carry
    // over (up to the new magazine size) and a reload in progress is cancelled. Returns false when the weapons differ.
    refit(lo) {
      const old = this.loadout || {};
      if (!this.alive || lo.primary !== old.primary || lo.secondary !== old.secondary) return false;
      const cur = this.cur, prev = this.slots;
      this.setLoadout(lo);
      this.slots.forEach((n, i) => { const o = prev[i]; if (!o) return; n.ammo = Math.min(o.ammo, n.s.mag); n.res = Math.min(o.res + Math.max(0, o.ammo - n.ammo), n.s.res); });
      this.cur = cur; this.ads = 0;
      return true;
    }
    spawn(p, yaw) {
      V3.copy(this.pos, p); this.vel[0] = this.vel[1] = this.vel[2] = 0;
      this.yaw = yaw; this.pitch = 0; this.alive = true; this.hp = 100; this.prot = PROTECT; this.lastHurt = -99;
      this.crouch = 0; this.lean = 0; this.sprint = 0; this.ads = 0; this.slide = 0; this.mantle = null; this.cook = -1; this.throwT = -1;
      this.recP = this.recY = 0; this.kick = this.kickR = 0; this.flinch = 0;
      this.body.ground = true; this.body.h = H_STAND; this.body.jumped = false;
      this.setLoadout(this.loadout);
      this.nades = WP.GRENADE.count; this.equip = 0; this.swT = 0; this.swTo = -1;
      this.dmgLog.length = 0; this.lastAttacker = null;
      if (this.pose.rag && typeof TP !== 'undefined') TP.keepBody(this); // round 5: the body stays on the ground after respawn (visual)
      this.pose.rag = null; this.pose.first = true;
      this.eyeCalc();
      EV.emit('spawn', { so: this });
    }
    jumpNow() {
      if (this.crouch > 0.5) { this.crouchHeld = false; return; } // stand up first
      const B = this.body; this.vel[1] = 4.7; B.jumped = true; B.ground = false; EV.emit('jump', { so: this });
    }
    canFire() { return this.alive && this.sprint < 0.25 && this.equip >= 1 && this.throwT < 0 && this.cook < 0 && !this.mantle && this.swTo < 0; }
    // camera kick for a shot; returns nothing, changes the aim
    recoil(s, n) {
      const r = this.rnd;
      const first = n === 1 ? 0.6 : 1;
      const v = s.rv * first * (0.85 + r() * 0.3) * (this.crouch > 0.5 ? 0.85 : 1) * lerp(1, 0.9, this.ads);
      // side kick: a weapon-specific drift plus a wandering push that carries from shot to shot and grows as the burst
      // goes on, so a long spray snakes left and right instead of climbing in a straight line every time
      const bias = s.rb * (Math.floor(n / 9) % 2 ? -1 : 1);
      if (n === 1) this.recW = 0;
      this.recW = (this.recW || 0) * 0.78 + (r() * 2 - 1) * 0.7;
      const grow = Math.min(1.6, 0.5 + n / 8);
      const h = s.rh * (bias + this.recW * 1.7 * grow + (r() * 2 - 1) * 0.45) * (this.crouch > 0.5 ? 0.85 : 1);
      this.pitch = clamp(this.pitch + v, -1.45, 1.45); this.yaw += h;
      this.recP += v; this.recY += h; this.recT = 0.09;
      this.kick = Math.min(1.6, this.kick + s.kick * 0.55); this.kickR = clamp(this.kickR + (r() - 0.5) * s.kick * 0.6, -1, 1);
      this.prot = 0; this.lastShot = this.time; this.noise = 1;
      this.st.shots++;
    }
    eyeCalc() {
      const h = lerp(EYE_STAND, EYE_CROUCH, this.crouch);
      const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
      const lx = this.lean * 0.42;
      this.eyeBase[0] = this.pos[0]; this.eyeBase[1] = this.pos[1] + h; this.eyeBase[2] = this.pos[2];
      this.eye[0] = this.pos[0] + cy * lx; this.eye[1] = this.pos[1] + h - Math.abs(this.lean) * 0.06; this.eye[2] = this.pos[2] - sy * lx;
    }
    muzzleWorld() {
      const pts = this.w.s.pts, m = this.pose.w;
      return [m[0] * pts.muzzle[0] + m[4] * pts.muzzle[1] + m[8] * pts.muzzle[2] + m[12], m[1] * pts.muzzle[0] + m[5] * pts.muzzle[1] + m[9] * pts.muzzle[2] + m[13], m[2] * pts.muzzle[0] + m[6] * pts.muzzle[1] + m[10] * pts.muzzle[2] + m[14]];
    }

    // cmd: { mx, mz (-1..1 right / forward), dyaw, dpitch, fire, firePressed, ads, sprint, crouch, jump, reload, nade (held), lean (-1..1), sw (slot or -1) }
    update(cmd, dt) {
      this.time += dt;
      if (!this.alive) {
        if (this.pose.rag) { AN.ragStep(this.pose, dt); AN.pose(this.pose, null, dt); }
        return;
      }
      const B = this.body, w = this.w, s = w.s;
      this.prot = Math.max(0, this.prot - dt);
      this.noise = Math.max(0, this.noise - dt * 1.5);
      // ---- aim
      this.yaw = wrapAng(this.yaw + (cmd.dyaw || 0));
      this.pitch = clamp(this.pitch + (cmd.dpitch || 0), -1.45, 1.45);
      // part of the recoil climbs back down once the burst ends
      if (this.recT > 0) this.recT -= dt;
      else if (this.recP > 0 || this.recY !== 0) {
        const k = 1 - Math.exp(-dt * 7), dp = this.recP * k * 0.55, dy = this.recY * k * 0.4;
        this.pitch -= dp; this.yaw -= dy; this.recP -= this.recP * k; this.recY -= this.recY * k;
        if (this.recP < 1e-4) this.recP = 0;
      }
      this.kick = Math.max(0, this.kick - dt * 9 * (0.4 + this.kick)); this.kickR *= Math.exp(-dt * 10);
      this.flinch = Math.max(0, this.flinch - dt * 4);
      // ---- weapon switch
      if (cmd.sw >= 0 && cmd.sw !== this.cur && cmd.sw < this.slots.length && this.swTo < 0 && this.throwT < 0 && this.cook < 0) {
        this.swTo = cmd.sw; this.swT = 0.22; w.reload = -1; w.burstLeft = 0; EV.emit('holster', { so: this });
      }
      if (this.swTo >= 0) {
        this.swT -= dt; this.equip = clamp(this.swT / 0.22, 0, 1);
        if (this.swT <= 0) { this.cur = this.swTo; this.swTo = -1; this.equip = 0; EV.emit('equip', { so: this, s: this.w.s }); }
      } else if (this.equip < 1) this.equip = Math.min(1, this.equip + dt / this.w.s.eq);
      // ---- movement intent
      let mx = clamp(cmd.mx || 0, -1, 1), mz = clamp(cmd.mz || 0, -1, 1);
      const ml = Math.hypot(mx, mz); if (ml > 1) { mx /= ml; mz /= ml; }
      const wantSprint = cmd.sprint && mz > 0.5 && this.crouch < 0.5 && this.ads < 0.3 && this.w.reload < 0 && this.cook < 0 && B.ground && !this.slide;
      this.sprint = approach(this.sprint, wantSprint ? 1 : 0, dt / (wantSprint ? 0.18 : 0.12));
      // crouch, stand only where there is head room; sprint + crouch starts a slide
      const wantCrouch = !!cmd.crouch;
      if (wantCrouch && !this.crouchHeld && this.sprint > 0.8 && B.ground && !this.slide) {
        this.slide = 0.75; const f = [-Math.sin(this.yaw), -Math.cos(this.yaw)];
        this.vel[0] = f[0] * SPD.slide; this.vel[2] = f[1] * SPD.slide; this.sprint = 0; EV.emit('slide', { so: this });
      }
      this.crouchHeld = wantCrouch;
      let ct = wantCrouch || this.slide > 0 ? 1 : 0;
      if (!ct && this.crouch > 0 && !W.fits(this.pos, HW - 0.02, H_STAND)) ct = 1;
      this.crouch = approach(this.crouch, ct, dt * 6.5);
      B.h = lerp(H_STAND, H_CROUCH, this.crouch);
      // ADS
      const adsOk = cmd.ads && this.sprint < 0.3 && w.reload < 0 && this.equip >= 1 && this.throwT < 0 && !this.mantle && this.swTo < 0;
      this.ads = approach(this.ads, adsOk ? 1 : 0, dt / s.ads);
      // lean: limited by walls beside the head
      let lt = clamp(cmd.lean || 0, -1, 1);
      if (lt) {
        const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), sd = Math.sign(lt);
        const t = W.ray(this.eyeBase[0], this.eyeBase[1], this.eyeBase[2], cy * sd, 0, -sy * sd, 0.7, W.SOLID);
        if (t >= 0) lt = sd * Math.min(Math.abs(lt), Math.max(0, (t - 0.2) / 0.42));
      }
      this.lean = approach(this.lean, lt, dt * 5);
      // ---- mantle over low cover
      if (this.mantle) {
        const M = this.mantle; M.t += dt / M.dur;
        const k = easeInOut(clamp(M.t, 0, 1));
        this.pos[0] = lerp(M.a[0], M.b[0], clamp(k * 1.4 - 0.4, 0, 1)); this.pos[2] = lerp(M.a[2], M.b[2], clamp(k * 1.4 - 0.4, 0, 1));
        this.pos[1] = lerp(M.a[1], M.b[1], clamp(k * 1.6, 0, 1));
        this.vel[0] = this.vel[1] = this.vel[2] = 0;
        if (M.t >= 1) { this.mantle = null; B.ground = true; }
      } else {
        this.moveBody(mx, mz, cmd, dt);
      }
      // ---- weapons and grenades
      if (cmd.nade && this.nades > 0 && this.cook < 0 && this.throwT < 0 && this.equip >= 1 && this.swTo < 0 && !this.mantle) { this.cook = 0; w.reload = -1; EV.emit('pin', { so: this }); }
      if (this.cook >= 0) {
        this.cook += dt;
        if (!cmd.nade || this.cook > WP.GRENADE.fuse - 0.6) { this.throwT = 0; this.nadeCook = this.cook; this.cook = -1; }
      }
      if (this.throwT >= 0) {
        const was = this.throwT; this.throwT += dt / 0.55;
        if (was < 0.38 && this.throwT >= 0.38) { WP.throwNade(this, Math.min(this.nadeCook, 2.6)); this.nades--; }
        if (this.throwT >= 1) { this.throwT = -1; this.equip = 0.35; }
      }
      WP.update(this, this.w, this.equip >= 1 && this.throwT < 0 && this.cook < 0 ? cmd : { fire: false, firePressed: false, reload: cmd.reload && this.cook < 0 }, dt);
      // ---- health
      if (this.hp < 100 && this.time - this.lastHurt > REGEN_DELAY) this.hp = Math.min(100, this.hp + REGEN_RATE * dt);
      this.eyeCalc();
      this.poseNow(dt);
    }
    moveBody(mx, mz, cmd, dt) {
      const B = this.body, s = this.w.s;
      const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
      // wish direction in world space: forward (-sin, -cos), right (cos, -sin)
      let wx = cy * mx - sy * mz, wz = -sy * mx - cy * mz;
      let speed = SPD.walk * s.mv;
      speed = lerp(speed, SPD.crouch * s.mv, this.crouch);
      speed = lerp(speed, SPD.ads * s.mv, this.ads * (1 - this.crouch * 0.4));
      speed = lerp(speed, SPD.sprint * s.mv, this.sprint);
      if (mz < -0.1) speed *= 0.86;
      if (this.cook >= 0) speed *= 0.85;
      if (B.water > 0.25) speed *= 0.72;
      const tvx = wx * speed, tvz = wz * speed;
      if (this.slide > 0) {
        this.slide = Math.max(0, this.slide - dt);
        const k = Math.exp(-dt * 2.2); this.vel[0] *= k; this.vel[2] *= k;
        // a little steering while sliding
        this.vel[0] += tvx * dt * 1.5; this.vel[2] += tvz * dt * 1.5;
        if (!B.ground) this.slide = 0;
      } else if (B.ground) {
        const acc = (mx || mz) ? 42 : 30;
        this.vel[0] = approach(this.vel[0], tvx, acc * dt * Math.max(0.3, Math.abs(tvx - this.vel[0]) / (speed + 0.01)) + acc * dt * 0.5);
        this.vel[2] = approach(this.vel[2], tvz, acc * dt * Math.max(0.3, Math.abs(tvz - this.vel[2]) / (speed + 0.01)) + acc * dt * 0.5);
      } else {
        this.vel[0] += (tvx - this.vel[0]) * Math.min(1, dt * 1.6); this.vel[2] += (tvz - this.vel[2]) * Math.min(1, dt * 1.6);
      }
      // jump or mantle
      // a jump press is remembered for a moment, so running at a barrier vaults it as soon as it is in reach
      // (also mid-hop) instead of bouncing off it until the timing happens to be right
      this.vaultBuf = cmd.jump ? 0.5 : Math.max(0, (this.vaultBuf || 0) - dt);
      const goingFwd = mz > 0.2 || this.sprint > 0.2;
      if (this.vaultBuf > 0 && !this.mantle && goingFwd && (cmd.jump || !B.ground || this.vaultWait)) {
        const f = [-sy, -cy];
        const top = W.ledge(this.pos, f[0], f[1], HW, B.ground ? 0.45 : 0.1, 1.3, 0.75);
        const later = top === null && B.ground && cmd.jump && [1.5, 2.3, 3.1, 3.9].some(r => W.ledge(this.pos, f[0], f[1], HW, 0.45, 1.3, r) !== null);
        if (top !== null) {
          this.vaultBuf = 0; this.vaultWait = false;
          this.mantle = { t: 0, dur: 0.32 + (top - this.pos[1]) * 0.18, a: this.pos.slice(), b: [this.pos[0] + f[0] * 0.95, top + 0.01, this.pos[2] + f[1] * 0.95] };
          // keep the landing spot clear
          if (!W.fits(this.mantle.b, HW, H_CROUCH)) this.mantle.b = [this.pos[0] + f[0] * 0.6, top + 0.01, this.pos[2] + f[1] * 0.6];
          EV.emit('mantle', { so: this });
        } else if (later) this.vaultWait = true; // the barrier is a step or two ahead: keep running, vault on arrival
        else if (cmd.jump && B.ground) this.jumpNow(cmd);
      } else if (cmd.jump && B.ground && !this.mantle) this.jumpNow(cmd);
      if (!this.vaultBuf) this.vaultWait = false;
      const wasGround = B.ground, vy = this.vel[1];
      W.move(B, dt);
      if (!B.ground) { this.airT += dt; this.fallV = Math.min(this.fallV, this.vel[1]); }
      if (B.ground && !wasGround) {
        const v = -Math.min(vy, this.fallV);
        if (v > 3) { this.land = clamp(v / 10, 0.2, 1); this.pose.land = this.land; EV.emit('land', { so: this, v, mat: B.gmat }); }
        // falls hurt from about 2.4 m: a 3 m drop costs ~15, the 4 m catwalk ~35, 6 m ~70, 8 m is fatal
        if (v > 9.0) MT.damage(this, (v - 9.0) * 13, null, { weapon: 'fall', zone: 'leg', bone: 13, p: this.pos.slice(), dir: [0, -1, 0], dist: 0 });
        this.airT = 0; this.fallV = 0;
      }
      this.ground = B.ground;
      // footsteps by distance travelled
      const hs = Math.hypot(this.vel[0], this.vel[2]);
      this.move = damp(this.move, B.ground ? clamp(hs / SPD.walk, 0, 1.4) : 0, 10, dt);
      if (B.ground) {
        this.walk += hs * dt * (PI / 1.25);
        this.stepD += hs * dt;
        const stride = this.sprint > 0.5 ? 1.45 : this.crouch > 0.5 ? 0.7 : 1.05;
        if (this.stepD > stride) { this.stepD -= stride; EV.emit('step', { so: this, mat: B.gmat, water: B.water, loud: this.sprint > 0.5 ? 1 : this.crouch > 0.5 ? 0.25 : this.ads > 0.5 ? 0.45 : 0.7 }); if (this.sprint > 0.5) this.noise = Math.max(this.noise, 0.6); }
      }
    }
    poseNow(dt) {
      const sl = this.w, s = sl.s;
      AN.pose(this.pose, {
        pos: this.pos, yaw: this.yaw, pitch: this.pitch, vel: this.vel, ground: this.body.ground, crouch: this.crouch, lean: this.lean, sprint: this.sprint,
        ads: this.ads, wk: s.kind, pts: s.pts, reload: sl.reload, throwT: this.throwT >= 0 ? this.throwT : (this.cook >= 0 ? 0.05 : -1), equip: this.equip, flinch: this.flinch,
        kick: this.kick, hitDir: this.hitDir, hitZone: this.hitZone, // round 5: third-person recoil and flinch direction (visual)
      }, dt);
    }
    hurt(dmg, dir) {
      this.hp -= dmg; this.lastHurt = this.time; this.hitDir = dir; // hitDir, hitZone: only shape the flinch pose
      this.flinch = Math.min(1, this.flinch + dmg / 40);
      // aim punch, smaller when aiming down sights
      const k = (dmg / 100) * (1 - this.ads * 0.5);
      this.pitch += (this.rnd() - 0.3) * 0.05 * k; this.yaw += (this.rnd() - 0.5) * 0.06 * k;
    }
    die(info) {
      // a grenade being cooked, or wound up but not yet thrown, falls at the feet with its fuse still running
      const held = this.cook >= 0 ? this.cook : this.throwT >= 0 && this.throwT < 0.38 ? this.nadeCook : -1;
      if (held >= 0 && this.nades > 0) { WP.dropNade(this, held); this.nades--; }
      this.alive = false; this.hp = 0; this.cook = -1; this.throwT = -1; this.mantle = null;
      const imp = info && info.dir ? info.dir.map(v => v * (info.blast ? 6 : 3.2)) : [0, 0, 0];
      if (info && info.blast) imp[1] += 3.5;
      AN.ragStart(this.pose, this.vel, imp, info ? info.bone : 0, info);
      this.vel[0] = this.vel[1] = this.vel[2] = 0;
    }
  }
  // the zone of the latest hit, for the flinch pose (the hit event carries it; hurt() only gets the direction)
  if (typeof EV !== 'undefined') EV.on('hit', e => { if (e.v && e.info) e.v.hitZone = e.info.zone; });
  return { Soldier, HW, H_STAND, H_CROUCH, EYE_STAND, EYE_CROUCH, SPD, PROTECT };
})();
