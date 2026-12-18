// ---------- skeleton, procedural poses (locomotion, aim, lean, reload), two-bone IK, hit boxes, ragdoll, first-person motion and view model ----------
const AN = (() => {
  // bones: name, parent, joint offset from the parent joint in the rest pose (model space: faces -z, +x right, +y up)
  // torso bones extend up (+y) from their joint, limbs extend down (-y)
  const BONES = [
    ['pelvis', -1, [0, 0.96, 0]], ['spine', 0, [0, 0.11, 0]], ['chest', 1, [0, 0.21, 0]], ['neck', 2, [0, 0.22, 0]], ['head', 3, [0, 0.08, 0]],
    ['armL', 2, [-0.18, 0.17, 0]], ['foreL', 5, [0, -0.3, 0]], ['handL', 6, [0, -0.27, 0]],
    ['armR', 2, [0.18, 0.17, 0]], ['foreR', 8, [0, -0.3, 0]], ['handR', 9, [0, -0.27, 0]],
    ['thighL', 0, [-0.1, -0.05, 0]], ['shinL', 11, [0, -0.43, 0]], ['footL', 12, [0, -0.42, 0]],
    ['thighR', 0, [0.1, -0.05, 0]], ['shinR', 14, [0, -0.43, 0]], ['footR', 15, [0, -0.42, 0]],
  ];
  const NB = BONES.length, B = {};
  BONES.forEach((b, i) => { B[b[0]] = i; });
  // in-between joint bones (17..23, after the 17 real ones) for the third-person skin in troops.js: each sits at its
  // child's joint with the rotation halfway between parent and child, so the ring of skin there bends like a sleeve.
  // They carry no hit boxes and no gameplay; [joint, parent, child]
  const JOINTS = [[17, 5, 6], [18, 8, 9], [19, 11, 12], [20, 14, 15], [21, 0, 11], [22, 0, 14], [23, 0, 1]];
  const JB = { elbowL: 17, elbowR: 18, kneeL: 19, kneeR: 20, hipL: 21, hipR: 22, waist: 23 };
  const UPPER = 0.3, FORE = 0.27, THIGH = 0.43, SHIN = 0.42;
  const VM_UPPER = 0.33, VM_FORE = 0.32; // first-person arms are a little longer so the hands reach the hand guard
  const EYE = [0, 0.07, -0.1]; // eye in head-bone space
  // hit boxes in bone space: [bone, x0, y0, z0, x1, y1, z1, damage multiplier, zone]
  const HIT = [
    [B.head, -0.105, -0.015, -0.125, 0.105, 0.24, 0.11, 2.0, 'head'],
    [B.neck, -0.07, -0.02, -0.08, 0.07, 0.09, 0.07, 1.25, 'neck'],
    [B.chest, -0.2, -0.02, -0.14, 0.2, 0.25, 0.13, 1.0, 'chest'],
    [B.spine, -0.17, -0.02, -0.13, 0.17, 0.22, 0.12, 1.0, 'chest'],
    [B.pelvis, -0.18, -0.12, -0.12, 0.18, 0.12, 0.12, 0.9, 'stomach'],
    [B.armL, -0.065, -0.3, -0.065, 0.065, 0.03, 0.065, 0.8, 'arm'], [B.armR, -0.065, -0.3, -0.065, 0.065, 0.03, 0.065, 0.8, 'arm'],
    [B.foreL, -0.055, -0.27, -0.055, 0.055, 0.0, 0.055, 0.75, 'arm'], [B.foreR, -0.055, -0.27, -0.055, 0.055, 0.0, 0.055, 0.75, 'arm'],
    [B.handL, -0.05, -0.13, -0.05, 0.05, 0.0, 0.05, 0.7, 'arm'], [B.handR, -0.05, -0.13, -0.05, 0.05, 0.0, 0.05, 0.7, 'arm'],
    [B.thighL, -0.085, -0.43, -0.085, 0.085, 0.04, 0.085, 0.8, 'leg'], [B.thighR, -0.085, -0.43, -0.085, 0.085, 0.04, 0.085, 0.8, 'leg'],
    [B.shinL, -0.065, -0.42, -0.075, 0.065, 0.0, 0.075, 0.75, 'leg'], [B.shinR, -0.065, -0.42, -0.075, 0.065, 0.0, 0.075, 0.75, 'leg'],
    [B.footL, -0.065, -0.08, -0.21, 0.065, 0.03, 0.07, 0.7, 'leg'], [B.footR, -0.065, -0.08, -0.21, 0.065, 0.03, 0.07, 0.7, 'leg'],
  ];

  // ------------------------------------------------ small matrix helpers (column-major, rigid)
  const tA = [0, 0, 0], tB = [0, 0, 0], tC = [0, 0, 0], tD = [0, 0, 0];
  const TM = new Float32Array(16), TM2 = new Float32Array(16);
  function setCols(o, off, x, y, z, p) {
    o[off] = x[0]; o[off + 1] = x[1]; o[off + 2] = x[2]; o[off + 3] = 0;
    o[off + 4] = y[0]; o[off + 5] = y[1]; o[off + 6] = y[2]; o[off + 7] = 0;
    o[off + 8] = z[0]; o[off + 9] = z[1]; o[off + 10] = z[2]; o[off + 11] = 0;
    o[off + 12] = p[0]; o[off + 13] = p[1]; o[off + 14] = p[2]; o[off + 15] = 1;
  }
  // point / direction through the matrix stored at m[off]
  function mp(o, m, off, x, y, z) { o[0] = m[off] * x + m[off + 4] * y + m[off + 8] * z + m[off + 12]; o[1] = m[off + 1] * x + m[off + 5] * y + m[off + 9] * z + m[off + 13]; o[2] = m[off + 2] * x + m[off + 6] * y + m[off + 10] * z + m[off + 14]; return o; }
  function mv(o, m, off, x, y, z) { o[0] = m[off] * x + m[off + 4] * y + m[off + 8] * z; o[1] = m[off + 1] * x + m[off + 5] * y + m[off + 9] * z; o[2] = m[off + 2] * x + m[off + 6] * y + m[off + 10] * z; return o; }
  // o[off] = parent[poff] * T(offset) * Ry Rx Rz
  function child(o, off, parent, poff, ox, oy, oz, yaw, pitch, roll) {
    M4.trs(TM, ox, oy, oz, yaw, pitch, roll);
    const a = parent, r = TM2;
    for (let c = 0; c < 4; c++) for (let w = 0; w < 4; w++) r[c * 4 + w] = a[poff + w] * TM[c * 4] + a[poff + 4 + w] * TM[c * 4 + 1] + a[poff + 8 + w] * TM[c * 4 + 2] + a[poff + 12 + w] * TM[c * 4 + 3];
    o.set(r, off);
  }
  const nrm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; };
  const crs = (o, a, b) => { const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0]; o[0] = x; o[1] = y; o[2] = z; return o; };
  // limb frame: the bone runs along -y toward dir; zHint gives the local +z side
  const fx = [0, 0, 0], fy = [0, 0, 0], fz = [0, 0, 0];
  function limb(o, off, p, dir, zHint) {
    fy[0] = -dir[0]; fy[1] = -dir[1]; fy[2] = -dir[2]; nrm(fy);
    const d = zHint[0] * fy[0] + zHint[1] * fy[1] + zHint[2] * fy[2];
    fz[0] = zHint[0] - fy[0] * d; fz[1] = zHint[1] - fy[1] * d; fz[2] = zHint[2] - fy[2] * d;
    if (Math.hypot(fz[0], fz[1], fz[2]) < 1e-4) { fz[0] = 0; fz[1] = 0; fz[2] = 1; }
    nrm(fz); crs(fx, fy, fz);
    setCols(o, off, fx, fy, fz, p);
  }
  // upright frame: y = up, x = right (both perpendicularised)
  function upright(o, off, p, up, right) {
    fy[0] = up[0]; fy[1] = up[1]; fy[2] = up[2]; nrm(fy);
    const d = right[0] * fy[0] + right[1] * fy[1] + right[2] * fy[2];
    fx[0] = right[0] - fy[0] * d; fx[1] = right[1] - fy[1] * d; fx[2] = right[2] - fy[2] * d; nrm(fx);
    crs(fz, fx, fy);
    setCols(o, off, fx, fy, fz, p);
  }
  // two-bone IK: root a, target t, lengths l1 l2, pole direction; writes the middle joint and the reached end
  function ik2(a, t, l1, l2, pole, mid, end) {
    let dx = t[0] - a[0], dy = t[1] - a[1], dz = t[2] - a[2];
    let L = Math.hypot(dx, dy, dz) || 1e-4;
    dx /= L; dy /= L; dz /= L;
    L = clamp(L, Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.002);
    const ca = clamp((l1 * l1 + L * L - l2 * l2) / (2 * l1 * L), -1, 1), sa = Math.sqrt(1 - ca * ca);
    const pd = pole[0] * dx + pole[1] * dy + pole[2] * dz;
    let px = pole[0] - dx * pd, py = pole[1] - dy * pd, pz = pole[2] - dz * pd;
    const pl = Math.hypot(px, py, pz) || 1; px /= pl; py /= pl; pz /= pl;
    mid[0] = a[0] + dx * l1 * ca + px * l1 * sa; mid[1] = a[1] + dy * l1 * ca + py * l1 * sa; mid[2] = a[2] + dz * l1 * ca + pz * l1 * sa;
    end[0] = a[0] + dx * L; end[1] = a[1] + dy * L; end[2] = a[2] + dz * L;
  }
  const sub = (o, a, b) => { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; return o; };
  // joint bones: x and y axes of parent and child averaged and made orthonormal again, origin at the child's joint
  const jx = [0, 0, 0], jy = [0, 0, 0], jz = [0, 0, 0], jp = [0, 0, 0];
  function joints(m) {
    for (let k = 0; k < JOINTS.length; k++) {
      const j = JOINTS[k][0] * 16, a = JOINTS[k][1] * 16, c = JOINTS[k][2] * 16;
      jx[0] = m[a] + m[c]; jx[1] = m[a + 1] + m[c + 1]; jx[2] = m[a + 2] + m[c + 2]; nrm(jx);
      jy[0] = m[a + 4] + m[c + 4]; jy[1] = m[a + 5] + m[c + 5]; jy[2] = m[a + 6] + m[c + 6];
      const d = jx[0] * jy[0] + jx[1] * jy[1] + jx[2] * jy[2]; jy[0] -= jx[0] * d; jy[1] -= jx[1] * d; jy[2] -= jx[2] * d; nrm(jy);
      crs(jz, jx, jy); jp[0] = m[c + 12]; jp[1] = m[c + 13]; jp[2] = m[c + 14];
      setCols(m, j, jx, jy, jz, jp);
    }
  }

  // ------------------------------------------------ pose state
  class Pose {
    constructor() {
      this.m = new Float32Array(24 * 16);
      this.w = new Float32Array(16); // weapon (third person)
      this.phase = 0; this.moveAmt = 0; this.bob = 0; this.vx = 0; this.vz = 0; this.crouch = 0; this.lean = 0; this.land = 0;
      this.foot = [[0, 0, 0], [0, 0, 0]]; this.first = true;
      this.rag = null; this.eye = [0, 0, 0];
      for (let i = 0; i < 24; i++) M4.id(this.m.subarray(i * 16, i * 16 + 16));
    }
  }
  const sh = [0, 0, 0], el = [0, 0, 0], hd = [0, 0, 0], tg = [0, 0, 0], pole = [0, 0, 0], hip = [0, 0, 0], kn = [0, 0, 0], an = [0, 0, 0];
  const wf = [0, 0, 0], wr = [0, 0, 0], wu = [0, 0, 0], tmp = [0, 0, 0], tmp2 = [0, 0, 0], fwd = [0, 0, 0], rgt = [0, 0, 0];
  const WM = new Float32Array(16), ROOT = new Float32Array(16);

  // ------------------------------------------------ third-person pose (round 5)
  // Locomotion plants the feet: a foot in stance stays where it landed (its heel peels up late in the stance), a foot in
  // swing travels on an arc to where it will land, predicted from the velocity, so nothing slides at any speed or in any
  // direction. Standing still, a foot that ends up too far from where it should stand (after a turn in place or a drift)
  // takes a short step there. The pelvis drops as far as the planted feet need. Upper body: rifle at low ready until the
  // soldier aims or shoots, shouldered with a cheek weld when aiming, recoil into the shoulder, breathing and weight
  // shifts at rest, a head that looks at a reload, a wound-up throw, and flinches that follow where a hit came from.
  // All tunables are in TP3. Bones keep their meaning and hit boxes (HIT) are unchanged.
  const TP3 = {
    cadence: [1.0, 0.16, 1.1, 2.1], // cycles per second = a + b * speed, clamped to [c, d]
    stance: [0.5, 0.22, 2, 3.5], // share of the cycle a foot is planted: from [0] at speed [2] to [1] at speed [2] + [3]
    ahead: 0.42, // share of the contact travel the foot lands ahead of the hip
    lift: [0.08, 0.06], // swing height, extra at sprint
    heel: 0.07, // heel rise at toe-off
    leg: 0.84, // usable leg reach (thigh + shin, knee never quite straight)
    maxDrop: 0.09, // the most the pelvis sinks to keep the feet in reach (beyond it the heel peel covers the rest)
    side: [0.6, 0.5], // sideways steps: shorter (share) and quicker (share)
    minSide: 0.06, // how close to the centre line a foot may come (m)
    step: [0.17, 0.55, 0.26], // idle: step when a foot is this far (m) or turned this much (rad) from its spot; step time (s)
    lowReady: [0.42, 0.12], // muzzle down, inboard when not aiming
    aimHold: 1.6, // seconds the rifle stays up after aiming or shooting
    kick: [0.035, 0.07, 0.05], // recoil: back (m), muzzle up, shoulders back
    breathe: [1.7, 0.012], sway: [0.55, 0.014],
    flinch: { head: 0.45, chest: 0.22, stomach: 0.3, arm: 0.25, leg: 0.12 },
  };
  const rs = [0, 0, 0], tgt = [0, 0, 0], hp2 = [0, 0, 0];
  const smooth = u => u * u * (3 - 2 * u);
  function footRest(o, s, cy, sy, lx, lz) { o[0] = s.pos[0] + cy * lx + sy * lz; o[1] = s.pos[1]; o[2] = s.pos[2] - sy * lx + cy * lz; return o; }
  // a foot never crosses under the body to the other side (sideways steps open and close instead of crossing over)
  function keepSide(o, s, cy, sy, side) {
    const dx = o[0] - s.pos[0], dz = o[2] - s.pos[2], lx = dx * cy - dz * sy, lz = dx * sy + dz * cy;
    const nx = side > 0 ? Math.max(lx, TP3.minSide) : Math.min(lx, -TP3.minSide);
    if (nx === lx) return;
    o[0] = s.pos[0] + cy * nx + sy * lz; o[2] = s.pos[2] - sy * nx + cy * lz;
  }
  function groundY(x, z, y0, onGround) {
    if (!onGround || typeof W === 'undefined') return y0;
    const g = W.groundAt(x, z, y0 + 0.45, 0.05);
    return g > y0 - 0.5 ? g : y0;
  }
  // s: { pos, yaw, pitch, vel, ground, crouch, lean, sprint, ads, wk ('rifle' | 'pistol'), pts (weapon points), reload (-1 | 0..1),
  //      throwT (-1 | 0..1), equip (0..1), flinch, kick, hitDir, hitZone }
  function pose(P, s, dt) {
    if (P.rag) return ragPose(P);
    const m = P.m, yaw = s.yaw, cy = Math.cos(yaw), sy = Math.sin(yaw);
    fwd[0] = -sy; fwd[1] = 0; fwd[2] = -cy; rgt[0] = cy; rgt[1] = 0; rgt[2] = -sy;
    if (!P.ft || P.first) {
      P.ft = [0, 1].map(() => ({ p: [s.pos[0], s.pos[1], s.pos[2]], a: [0, 0, 0], b: [0, 0, 0], sw: -1, yaw, ay: yaw, u: 0, heel: 0 }));
      P.t = 0; P.aim = s.ads > 0.3 ? 1 : 0; P.aimHold = 0; P.drop = 0; P.stepCool = 0; P.fl = 0; P.flD = [0, 0, 0]; P.flZ = 'chest';
    }
    P.t += dt;
    // local velocity and gait
    const vx = s.vel[0] * cy - s.vel[2] * sy, vz = s.vel[0] * sy + s.vel[2] * cy; // right / back components
    P.vx = damp(P.vx, vx, 10, dt); P.vz = damp(P.vz, vz, 10, dt);
    const sp = s.ground ? Math.hypot(s.vel[0], s.vel[2]) : 0;
    P.moveAmt = damp(P.moveAmt, clamp(sp / 1.2, 0, 1), 8, dt);
    const C = TP3.cadence, ST = TP3.stance;
    const lat = sp > 0.05 ? Math.abs(vx) / sp : 0;
    const freq = clamp(C[0] + C[1] * sp, C[2], C[3]) * (1 + TP3.side[1] * lat), beta = lerp(ST[0], ST[1], clamp((sp - ST[2]) / ST[3], 0, 1));
    if (sp > 0.05) P.phase = (P.phase + freq * dt) % 1;
    P.crouch = damp(P.crouch, s.crouch, 12, dt); P.lean = damp(P.lean, s.lean, 12, dt);
    P.land = Math.max(0, P.land - dt * 3);
    P.stepCool = Math.max(0, P.stepCool - dt);
    const cr = P.crouch, lean = P.lean, spr = s.sprint || 0, ph = P.phase, ma = P.moveAmt;
    // ---- feet (world space)
    const moving = s.ground && sp > 0.25;
    const D = moving ? sp * beta / freq * (1 - TP3.side[0] * lat) : 0, Ts = (1 - beta) / freq;
    for (let k = 0; k < 2; k++) {
      const F = P.ft[k], side = k === 0 ? -1 : 1;
      footRest(rs, s, cy, sy, side * (0.11 + cr * 0.05), cr * (k ? 0.18 : -0.12));
      rs[1] = s.pos[1];
      const far = Math.hypot(F.p[0] - rs[0], F.p[2] - rs[2]);
      if (!s.ground || far > 1.2) { // in the air, or knocked far off (mantle, respawn): feet follow the body
        F.p[0] = rs[0]; F.p[1] = s.pos[1] + (s.ground ? 0 : 0.15); F.p[2] = rs[2]; F.sw = -1; F.yaw = yaw; F.u = 0; F.heel = 0;
        continue;
      }
      if (moving) {
        const fph = (ph + k * 0.5) % 1;
        if (fph >= beta) { // swing
          const u = (fph - beta) / (1 - beta);
          if (F.sw < 0) { F.a[0] = F.p[0]; F.a[1] = F.p[1]; F.a[2] = F.p[2]; F.ay = F.yaw; }
          const tRem = (1 - u) * Ts, vl = Math.max(sp, 0.01);
          tgt[0] = rs[0] + s.vel[0] * tRem + s.vel[0] / vl * D * TP3.ahead;
          tgt[2] = rs[2] + s.vel[2] * tRem + s.vel[2] / vl * D * TP3.ahead;
          keepSide(tgt, s, cy, sy, side);
          tgt[1] = groundY(tgt[0], tgt[2], s.pos[1], true);
          F.b[0] = tgt[0]; F.b[1] = tgt[1]; F.b[2] = tgt[2]; F.sw = u; F.u = u;
          const e = smooth(u);
          F.p[0] = lerp(F.a[0], tgt[0], e); F.p[2] = lerp(F.a[2], tgt[2], e); keepSide(F.p, s, cy, sy, side);
          F.p[1] = lerp(F.a[1], tgt[1], e) + Math.sin(PI * u) * (TP3.lift[0] + TP3.lift[1] * spr) * ma * (1 - cr * 0.4);
          F.yaw = F.ay + angDiff(F.ay, yaw - side * 0.1) * e;
          F.heel = (1 - e) * F.heel;
        } else { // stance: planted; the heel peels up in the last part
          if (F.sw >= 0) { F.p[0] = F.b[0]; F.p[1] = F.b[1]; F.p[2] = F.b[2]; F.sw = -1; }
          F.u = -fph / beta;
          F.heel = smooth(clamp((fph / beta - 0.55) / 0.45, 0, 1));
        }
      } else {
        F.heel = damp(F.heel, 0, 10, dt);
        if (F.sw >= 0) { // finish a step (from a stride, or an idle shuffle)
          F.sw = Math.min(1, F.sw + dt / TP3.step[2]);
          rs[1] = groundY(rs[0], rs[2], s.pos[1], true);
          const e = smooth(F.sw);
          F.p[0] = lerp(F.a[0], rs[0], e); F.p[2] = lerp(F.a[2], rs[2], e);
          F.p[1] = lerp(F.a[1], rs[1], e) + Math.sin(PI * F.sw) * 0.05;
          F.yaw = F.ay + angDiff(F.ay, yaw - side * 0.1) * e; F.u = F.sw;
          if (F.sw >= 1) { F.sw = -1; F.p[1] = rs[1]; F.u = 0; }
        } else {
          const turn = Math.abs(angDiff(F.yaw, yaw - side * 0.1)), other = P.ft[1 - k];
          if ((far > TP3.step[0] || turn > TP3.step[1]) && other.sw < 0 && P.stepCool <= 0) {
            F.a[0] = F.p[0]; F.a[1] = F.p[1]; F.a[2] = F.p[2]; F.ay = F.yaw; F.sw = 0; P.stepCool = TP3.step[2] * 0.6;
          }
        }
      }
    }
    // pelvis drop: low enough that both planted feet are within reach
    let need = 0;
    for (let k = 0; k < 2; k++) {
      const F = P.ft[k], side = k === 0 ? -1 : 1;
      footRest(hp2, s, cy, sy, side * 0.1 + lean * 0.08, cr * 0.06);
      const h = Math.hypot(F.p[0] - hp2[0], F.p[2] - hp2[2]), ankY = F.p[1] + 0.075 + F.heel * TP3.heel;
      const top = ankY + Math.sqrt(Math.max(0, TP3.leg * TP3.leg - h * h)) + 0.05; // highest pelvis that reaches
      need = Math.max(need, (s.pos[1] + 0.96 - cr * 0.4) - top);
    }
    P.drop = damp(P.drop, clamp(need, 0, TP3.maxDrop), need > P.drop ? 25 : 8, dt);
    // ---- aim state: low ready unless aiming or shooting
    const kick = s.kick || 0;
    if (s.ads > 0.3 || kick > 0.02) P.aimHold = TP3.aimHold; else P.aimHold = Math.max(0, P.aimHold - dt);
    P.aim = damp(P.aim, P.aimHold > 0 ? 1 : 0, P.aimHold > 0 ? 16 : 2.5, dt);
    // flinch direction and zone (s.hitDir is the bullet's direction in the world)
    if ((s.flinch || 0) > P.fl + 0.05 && s.hitDir) { P.flD[0] = s.hitDir[0]; P.flD[1] = s.hitDir[1]; P.flD[2] = s.hitDir[2]; P.flZ = s.hitZone || 'chest'; }
    P.fl = s.flinch || 0;
    const fl = P.fl, fz = P.flZ, FK = TP3.flinch[fz] || 0.2;
    const fF = P.flD[0] * fwd[0] + P.flD[2] * fwd[2], fR = P.flD[0] * rgt[0] + P.flD[2] * rgt[2]; // + : travelling forward / right
    const idle = 1 - ma, br = Math.sin(P.t * TAU / TP3.breathe[0] * 0.5) * TP3.breathe[1], sw = Math.sin(P.t * TP3.sway[0]) * TP3.sway[1] * idle;
    // root
    M4.trs(ROOT, s.pos[0], s.pos[1], s.pos[2], yaw, 0, 0);
    // pelvis: height, bob, forward tilt, sideways shift for lean and weight shift
    const bob = -Math.abs(Math.sin(ph * TAU)) * 0.025 * ma - P.land * 0.12 - P.drop - (fz === 'leg' ? fl * 0.08 : 0);
    const tilt = -cr * 0.32 - spr * 0.26 - ma * 0.06;
    const pelY = 0.96 - cr * 0.4 + bob;
    child(m, 0, ROOT, 0, lean * 0.08 + sw, pelY, cr * 0.06, Math.sin(ph * TAU) * 0.1 * ma, tilt, -lean * 0.05 - sw * 1.5 + (fz === 'leg' ? fl * 0.1 * Math.sign(fR || 1) : 0));
    // spine and chest: pitch follows the aim, the chest twists right when holding a rifle (left shoulder forward)
    const pitch = s.pitch, rifle = s.wk !== 'pistol';
    let twist = rifle ? -0.32 : -0.08;
    // throw: wind the right shoulder back, then whip through
    const tt = s.throwT;
    if (tt >= 0) twist += tt < 0.3 ? 0.5 * smooth(tt / 0.3) : tt < 0.5 ? lerp(0.5, -0.45, smooth((tt - 0.3) / 0.2)) : lerp(-0.45, 0, smooth((tt - 0.5) / 0.5));
    const comp = -tilt; // straighten the back over a tilted pelvis
    const push = fl * FK * (-fF); // a hit from the front rocks the body back
    const chestP = comp * 0.4 + pitch * 0.3 + br + (fz === 'stomach' ? -fl * FK : fz === 'head' ? 0 : push) - kick * TP3.kick[2];
    const chestY = twist * 0.6 - (fz === 'arm' || fz === 'chest' ? fR * fl * FK * 0.8 : 0);
    child(m, 16, m, 0, 0, 0.11, 0, twist * 0.4 - Math.sin(ph * TAU) * 0.08 * ma, comp * 0.6 + pitch * 0.2, -lean * 0.2 + sw);
    child(m, 32, m, 16, 0, 0.21, 0, chestY, chestP, -lean * 0.22);
    const rl = s.reload >= 0 ? bump(s.reload, 0.02, 0.98) : 0, ads = s.ads || 0;
    const headP = pitch * 0.3 - rl * 0.28 - ads * 0.08 + (fz === 'head' ? fl * FK * -fF * 1.2 : 0);
    child(m, 48, m, 32, 0, 0.22, 0, -twist * 0.55, pitch * 0.2 - rl * 0.1, lean * 0.12);
    child(m, 64, m, 48, 0, 0.08, 0, -twist * 0.45 + rl * 0.15 - (fz === 'head' ? fR * fl * FK : 0), headP, lean * 0.1 - ads * 0.12 * (rifle ? 1 : 0));
    // eye in world space
    mp(P.eye, m, 64, EYE[0], EYE[1], EYE[2]);
    // ---- weapon in world space: stock in the right shoulder pocket, pointing along the aim (low ready when not aiming)
    const pts = s.pts;
    let wyaw = yaw, wp = pitch;
    const low = Math.max(spr, tt >= 0 ? 1 : 0, 1 - (s.equip === undefined ? 1 : s.equip));
    const ready = (1 - P.aim) * (1 - low) * (1 - rl);
    wp -= low * 0.85 + ready * TP3.lowReady[0]; wyaw += low * 0.55 + ready * TP3.lowReady[1];
    wp += rl * 0.25 + kick * TP3.kick[1];
    M4.trs(WM, 0, 0, 0, wyaw, wp, -rl * 0.45 - lean * 0.15 - ready * 0.1);
    if (rifle) mp(tmp, m, 32, 0.11 - ads * 0.025, 0.15 + rl * -0.05 + ads * 0.035 - ready * 0.03, -0.08 - rl * 0.05 + kick * TP3.kick[0]);
    else mp(tmp, m, 32, 0.05, 0.06 - low * 0.1 + ads * 0.12 - ready * 0.06, -0.12);
    const reach = rifle ? pts.stock : 0.4 - low * 0.18 + ads * 0.06;
    mv(wf, WM, 0, 0, 0, -1);
    WM[12] = tmp[0] + wf[0] * reach; WM[13] = tmp[1] + wf[1] * reach; WM[14] = tmp[2] + wf[2] * reach;
    P.w.set(WM);
    // ---- arms: IK to the grip and the hand guard
    const g = pts.grip, f = pts.fore;
    mp(sh, m, 32, 0.18, 0.17, 0);
    mp(tg, WM, 0, g[0] + 0.01, g[1] - 0.02, g[2] + 0.02);
    mv(tmp2, m, 32, 0.5, -1.0, 0.45); pole[0] = tmp2[0]; pole[1] = tmp2[1]; pole[2] = tmp2[2];
    if (tt >= 0) { // right hand: back and up behind the head, over the top to release, then follow through
      const K = [[0, 0.2, 0.2, 0.0], [0.28, 0.26, 0.44, 0.26], [0.38, 0.14, 0.46, -0.3], [0.62, 0.02, 0.12, -0.42], [1, 0.12, 0.1, -0.25]];
      let i = 0; while (i < K.length - 2 && tt > K[i + 1][0]) i++;
      const u = smooth(clamp((tt - K[i][0]) / (K[i + 1][0] - K[i][0]), 0, 1));
      mp(tg, m, 32, lerp(K[i][1], K[i + 1][1], u), lerp(K[i][2], K[i + 1][2], u), lerp(K[i][3], K[i + 1][3], u));
      mv(tmp2, m, 32, 0.8, -0.2, 0.5); pole[0] = tmp2[0]; pole[1] = tmp2[1]; pole[2] = tmp2[2];
    }
    arm(m, 8, sh, tg, UPPER, FORE, pole, WM, 1);
    mp(sh, m, 32, -0.18, 0.17, -0.02);
    if (s.reload >= 0) reloadHand(tg, m, WM, pts, s.reload);
    else if (rifle) mp(tg, WM, 0, f[0] - 0.02, f[1] - 0.03, f[2]);
    else mp(tg, WM, 0, g[0] - 0.035, g[1] - 0.01, g[2] + 0.0);
    mv(tmp2, m, 32, -0.6, -1.0, 0.25); pole[0] = tmp2[0]; pole[1] = tmp2[1]; pole[2] = tmp2[2];
    arm(m, 5, sh, tg, UPPER, FORE, pole, WM, -1);
    // ---- legs: two-bone IK from the hips to the planted or swinging ankles
    for (let k = 0; k < 2; k++) {
      const F = P.ft[k], bi = k === 0 ? 11 : 14, side = k === 0 ? -1 : 1;
      mp(hip, m, 0, side * 0.1, -0.05, 0);
      // heel peel: the ankle rises and swings forward a little around the toes
      const hl = F.heel * TP3.heel;
      an[0] = F.p[0] - Math.sin(F.yaw) * hl * 0.5; an[1] = F.p[1] + 0.075 + hl; an[2] = F.p[2] - Math.cos(F.yaw) * hl * 0.5;
      // knees point the way the foot points, a little outward
      const fy = F.yaw; pole[0] = -Math.sin(fy) + rgt[0] * side * 0.15; pole[1] = 0; pole[2] = -Math.cos(fy) + rgt[2] * side * 0.15;
      ik2(hip, an, THIGH, SHIN, pole, kn, an);
      tmp[0] = -fwd[0]; tmp[1] = 0; tmp[2] = -fwd[2];
      limb(m, bi * 16, hip, sub(tmp2, kn, hip), tmp);
      limb(m, (bi + 1) * 16, kn, sub(tmp2, an, kn), tmp);
      // foot: toes along its own yaw; heel up at toe-off, toes down early in the swing and up for the heel strike
      const u = F.u > 0 ? F.u : 0, fp = (F.sw >= 0 ? 0.55 * Math.sin(PI * u) * (u - 0.4) * ma : 0) - F.heel * 0.55;
      M4.trs(TM, an[0], an[1], an[2], fy, fp, 0);
      m.set(TM, (bi + 2) * 16);
    }
    joints(m);
    P.first = false;
  }
  // arm from shoulder to target; hand aligned with the weapon
  function arm(m, bi, shoulder, target, l1, l2, pl, WM, side) {
    ik2(shoulder, target, l1, l2, pl, el, hd);
    // the elbow points toward the pole, which is the local +z side of both arm bones
    limb(m, bi * 16, shoulder, sub(tA, el, shoulder), pl);
    limb(m, (bi + 1) * 16, el, sub(tA, hd, el), pl);
    // hand: fingers forward along the weapon, palm toward the grip
    mv(wf, WM, 0, 0, 0, -1); mv(wu, WM, 0, 0, 1, 0);
    tB[0] = -wu[0] * 0.6 + wf[0] * 0.8; tB[1] = -wu[1] * 0.6 + wf[1] * 0.8; tB[2] = -wu[2] * 0.6 + wf[2] * 0.8;
    mv(wr, WM, 0, 1, 0, 0);
    tC[0] = -wr[0] * side; tC[1] = -wr[1] * side; tC[2] = -wr[2] * side;
    limb(m, (bi + 2) * 16, hd, tB, tC);
  }
  // left hand path during a reload: hand guard -> magazine -> vest pouch -> magazine -> hand guard
  function reloadHand(o, m, WM, pts, t) {
    const f = pts.fore, g = pts.mag;
    mp(tC, WM, 0, f[0], f[1] - 0.03, f[2]);
    mp(tD, WM, 0, g[0], g[1] - 0.06, g[2]);
    mp(tB, m, 32, -0.06, 0.02, -0.17);
    let a = tC, b = tD, k = 0;
    if (t < 0.15) { a = tC; b = tD; k = t / 0.15; }
    else if (t < 0.4) { a = tD; b = tB; k = (t - 0.15) / 0.25; }
    else if (t < 0.6) { a = tB; b = tD; k = (t - 0.4) / 0.2; }
    else if (t < 0.85) { a = tD; b = tD; k = 0; }
    else { a = tD; b = tC; k = (t - 0.85) / 0.15; }
    k = easeInOut(clamp(k, 0, 1));
    o[0] = lerp(a[0], b[0], k); o[1] = lerp(a[1], b[1], k); o[2] = lerp(a[2], b[2], k);
  }

  // ------------------------------------------------ hit boxes
  const ro = [0, 0, 0], rd = [0, 0, 0];
  // ray against one soldier's boxes; returns {t, bone, mult, zone} or null
  function rayHit(P, ox, oy, oz, dx, dy, dz, maxT) {
    const m = P.m;
    let best = maxT, hit = null;
    for (const h of HIT) {
      const o = h[0] * 16;
      // inverse of a rigid transform: R^T (p - t)
      const px = ox - m[o + 12], py = oy - m[o + 13], pz = oz - m[o + 14];
      ro[0] = m[o] * px + m[o + 1] * py + m[o + 2] * pz; ro[1] = m[o + 4] * px + m[o + 5] * py + m[o + 6] * pz; ro[2] = m[o + 8] * px + m[o + 9] * py + m[o + 10] * pz;
      rd[0] = m[o] * dx + m[o + 1] * dy + m[o + 2] * dz; rd[1] = m[o + 4] * dx + m[o + 5] * dy + m[o + 6] * dz; rd[2] = m[o + 8] * dx + m[o + 9] * dy + m[o + 10] * dz;
      let t0 = 0, t1 = best;
      for (let a = 0; a < 3 && t0 <= t1; a++) {
        const lo = h[1 + a], hi = h[4 + a];
        if (Math.abs(rd[a]) < 1e-9) { if (ro[a] < lo || ro[a] > hi) { t0 = 2; t1 = 1; } continue; }
        let ta = (lo - ro[a]) / rd[a], tb = (hi - ro[a]) / rd[a];
        if (ta > tb) { const q = ta; ta = tb; tb = q; }
        if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
      }
      if (t0 <= t1 && t0 < best) { best = t0; hit = h; }
    }
    return hit ? { t: best, bone: hit[0], mult: hit[7], zone: hit[8] } : null;
  }
  // world-space centre of a bone's hit box (for bots aiming at a body part)
  function boneCentre(P, bone, o = [0, 0, 0]) {
    const h = HIT.find(x => x[0] === bone);
    return mp(o, P.m, bone * 16, (h[1] + h[4]) / 2, (h[2] + h[5]) / 2, (h[3] + h[6]) / 2);
  }

  // ------------------------------------------------ ragdoll (Verlet points + distance constraints)
  // points: 0 pelvis, 1 neck, 2 head, 3 shL, 4 elL, 5 wrL, 6 shR, 7 elR, 8 wrR, 9 hipL, 10 knL, 11 anL, 12 hipR, 13 knR, 14 anR
  const RP = 15;
  const LINKS = [[0, 1], [1, 2], [1, 3], [1, 6], [3, 6], [3, 4], [4, 5], [6, 7], [7, 8], [0, 9], [0, 12], [9, 12], [9, 10], [10, 11], [12, 13], [13, 14],
    [3, 9], [6, 12], [3, 12], [6, 9], [3, 0], [6, 0], [2, 3], [2, 6]];
  const MINL = [[9, 11, 0.3], [12, 14, 0.3], [3, 5, 0.2], [6, 8, 0.2], [2, 0, 0.45], [11, 14, 0.12], [5, 0, 0.12], [8, 0, 0.12]];
  // round 5: a body keeps some muscle tone for a moment after the hit (posture links that fade out), so it staggers and
  // folds instead of dropping like a puppet with cut strings; how long depends on where it was hit. A head or heart hit
  // buckles the knees at once; a leg hit drops that side. Knees only bend forward and elbows never fold forward.
  const RAG = {
    tone: { head: 0.08, neck: 0.12, chest: 0.26, stomach: 0.34, arm: 0.42, leg: 0.36, blast: 0 },
    toneK: 0.45, // stiffness of the posture links at the start
    buckle: { head: [1.6, 1.3], neck: [1.3, 1.0], chest: [0.9, 0.5], stomach: [1.1, 0.7], arm: [0.5, 0.3], leg: [0.6, 0.5], blast: [0, 0] }, // knees forward, pelvis down (m/s)
  };
  // posture pairs held during the tone phase: pelvis-head, pelvis-ankles, hips-ankles, shoulders-wrists, neck-ankles, shoulders-hips
  const POST = [[0, 2], [0, 11], [0, 14], [9, 11], [12, 14], [3, 5], [6, 8], [1, 11], [1, 14], [3, 9], [6, 12]];
  const ZONE_OF = b => b === 4 ? 'head' : b === 3 ? 'neck' : b === 2 || b === 1 ? 'chest' : b === 0 ? 'stomach' : b >= 11 ? 'leg' : 'arm';
  function ragStart(P, vel, impulse, at, info) {
    const m = P.m, p = new Float32Array(RP * 3), q = new Float32Array(RP * 3);
    const put = (i, b, x, y, z) => { mp(tA, m, b * 16, x, y, z); p[i * 3] = tA[0]; p[i * 3 + 1] = tA[1]; p[i * 3 + 2] = tA[2]; };
    put(0, 0, 0, 0, 0); put(1, 3, 0, 0, 0); put(2, 4, 0, 0.1, 0);
    put(3, 5, 0, 0, 0); put(4, 6, 0, 0, 0); put(5, 7, 0, 0, 0); put(6, 8, 0, 0, 0); put(7, 9, 0, 0, 0); put(8, 10, 0, 0, 0);
    put(9, 11, 0, 0, 0); put(10, 12, 0, 0, 0); put(11, 13, 0, 0, 0); put(12, 14, 0, 0, 0); put(13, 15, 0, 0, 0); put(14, 16, 0, 0, 0);
    const dt = 1 / 60;
    for (let i = 0; i < RP; i++) for (let a = 0; a < 3; a++) q[i * 3 + a] = p[i * 3 + a] - vel[a] * dt;
    // the shot pushes the hit point and its neighbours
    if (impulse && at !== undefined) {
      const near = { 4: [2, 1], 3: [1, 2], 2: [1, 3, 6], 1: [0, 1], 0: [0, 9, 12], 5: [3, 4], 6: [4, 5], 7: [5], 8: [6, 7], 9: [7, 8], 10: [8], 11: [9, 10], 12: [10, 11], 13: [11], 14: [12, 13], 15: [13, 14], 16: [14] }[at] || [0];
      for (const i of near) for (let a = 0; a < 3; a++) q[i * 3 + a] -= impulse[a] * dt;
      for (let a = 0; a < 3; a++) q[a] -= impulse[a] * dt * 0.3;
    }
    const L = LINKS.map(([a, b]) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]));
    const zone = info && info.blast ? 'blast' : ZONE_OF(at || 0);
    // knees buckle forward and the pelvis sinks; a leg hit drops the hit side first
    mv(tB, m, 0, 0, 0, -1);
    const bk = RAG.buckle[zone] || RAG.buckle.chest, legHit = zone === 'leg' ? (at <= 13 ? 10 : 13) : -1;
    for (const kn of [10, 13]) { const s = legHit < 0 ? 1 : kn === legHit ? 1.6 : 0.4; for (let a = 0; a < 3; a++) q[kn * 3 + a] -= tB[a] * bk[0] * s * dt; }
    q[1] += bk[1] * dt; q[9 * 3 + 1] += bk[1] * dt * 0.8; q[12 * 3 + 1] += bk[1] * dt * 0.8;
    const PL = POST.map(([a, b]) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]));
    P.rag = { p, q, L, PL, t: 0, rest: 0, tone: RAG.tone[zone] === undefined ? 0.25 : RAG.tone[zone], legHit, zone };
  }
  // knees bend forward only, elbows do not fold forward (body axes from the hips and the neck)
  const hf = [0, 0, 0], hr = [0, 0, 0], hu = [0, 0, 0];
  function hinge(p, a, k, c, dir, minD) {
    const ao = a * 3, ko = k * 3, co = c * 3;
    const ex = p[co] - p[ao], ey = p[co + 1] - p[ao + 1], ez = p[co + 2] - p[ao + 2], el = ex * ex + ey * ey + ez * ez || 1e-6;
    const t = ((p[ko] - p[ao]) * ex + (p[ko + 1] - p[ao + 1]) * ey + (p[ko + 2] - p[ao + 2]) * ez) / el;
    const bx = p[ko] - (p[ao] + ex * t), by = p[ko + 1] - (p[ao + 1] + ey * t), bz = p[ko + 2] - (p[ao + 2] + ez * t);
    const d = (bx * hf[0] + by * hf[1] + bz * hf[2]) * dir;
    if (d >= minD) return;
    const s = (minD - d) * dir * 0.5;
    p[ko] += hf[0] * s; p[ko + 1] += hf[1] * s; p[ko + 2] += hf[2] * s;
    p[ao] -= hf[0] * s * 0.25; p[ao + 1] -= hf[1] * s * 0.25; p[ao + 2] -= hf[2] * s * 0.25;
    p[co] -= hf[0] * s * 0.25; p[co + 1] -= hf[1] * s * 0.25; p[co + 2] -= hf[2] * s * 0.25;
  }
  function ragStep(P, dt) {
    const R = P.rag; if (!R) return;
    const p = R.p, q = R.q, g = (typeof W !== 'undefined' ? W.G : 17) * dt * dt;
    R.t += dt;
    let motion = 0;
    for (let i = 0; i < RP; i++) {
      const o = i * 3;
      for (let a = 0; a < 3; a++) {
        const v = (p[o + a] - q[o + a]) * 0.985;
        q[o + a] = p[o + a]; p[o + a] += v - (a === 1 ? g : 0);
        motion += Math.abs(v);
      }
    }
    const tone = R.tone > 0 ? Math.max(0, 1 - R.t / R.tone) * RAG.toneK : 0;
    for (let it = 0; it < 6; it++) {
      if (tone > 0) for (let k = 0; k < POST.length; k++) {
        const [a, b] = POST[k];
        if (R.legHit >= 0 && (b === R.legHit + 1 || (a === R.legHit - 1 && b === R.legHit + 1))) continue; // the hit leg goes limp at once
        const ao = a * 3, bo = b * 3;
        const dx = p[bo] - p[ao], dy = p[bo + 1] - p[ao + 1], dz = p[bo + 2] - p[ao + 2], d = Math.hypot(dx, dy, dz) || 1e-4;
        const s = (d - R.PL[k]) / d * 0.5 * tone;
        p[ao] += dx * s; p[ao + 1] += dy * s; p[ao + 2] += dz * s; p[bo] -= dx * s; p[bo + 1] -= dy * s; p[bo + 2] -= dz * s;
      }
      for (let k = 0; k < LINKS.length; k++) {
        const [a, b] = LINKS[k], ao = a * 3, bo = b * 3;
        const dx = p[bo] - p[ao], dy = p[bo + 1] - p[ao + 1], dz = p[bo + 2] - p[ao + 2], d = Math.hypot(dx, dy, dz) || 1e-4;
        const s = (d - R.L[k]) / d * 0.5 * (k >= 16 ? 0.6 : 1);
        p[ao] += dx * s; p[ao + 1] += dy * s; p[ao + 2] += dz * s; p[bo] -= dx * s; p[bo + 1] -= dy * s; p[bo + 2] -= dz * s;
      }
      for (const [a, b, mn] of MINL) {
        const ao = a * 3, bo = b * 3, dx = p[bo] - p[ao], dy = p[bo + 1] - p[ao + 1], dz = p[bo + 2] - p[ao + 2], d = Math.hypot(dx, dy, dz) || 1e-4;
        if (d >= mn) continue;
        const s = (d - mn) / d * 0.5;
        p[ao] += dx * s; p[ao + 1] += dy * s; p[ao + 2] += dz * s; p[bo] -= dx * s; p[bo + 1] -= dy * s; p[bo + 2] -= dz * s;
      }
      // hinges: forward from the hips and the neck (right x up)
      hr[0] = p[36] - p[27]; hr[1] = p[37] - p[28]; hr[2] = p[38] - p[29];
      hu[0] = p[3] - p[0]; hu[1] = p[4] - p[1]; hu[2] = p[5] - p[2];
      crs(hf, hu, hr); nrm(hf);
      hinge(p, 9, 10, 11, 1, 0); hinge(p, 12, 13, 14, 1, 0);
      hinge(p, 3, 4, 5, -1, -0.03); hinge(p, 6, 7, 8, -1, -0.03);
      if (typeof W !== 'undefined') for (let i = 0; i < RP; i++) collide(p, q, i * 3, i === 2 ? 0.13 : 0.07);
    }
    R.rest = motion < 0.004 ? R.rest + dt : 0;
  }
  // push a point out of the collision boxes along the shallowest axis, with friction
  function collide(p, q, o, r) {
    const x = p[o], y = p[o + 1], z = p[o + 2];
    const near = W.gather(x - r, y - r, z - r, x + r, y + r, z + r, W.SOLID);
    if (!near.length) return;
    const raw = W.raw();
    for (const b of near) {
      const px = p[o], py = p[o + 1], pz = p[o + 2];
      const dx0 = px + r - raw.X0[b], dx1 = raw.X1[b] - (px - r), dy0 = py + r - raw.Y0[b], dy1 = raw.Y1[b] - (py - r), dz0 = pz + r - raw.Z0[b], dz1 = raw.Z1[b] - (pz - r);
      if (dx0 <= 0 || dx1 <= 0 || dy0 <= 0 || dy1 <= 0 || dz0 <= 0 || dz1 <= 0) continue;
      const mn = Math.min(dx0, dx1, dy0, dy1, dz0, dz1);
      if (mn === dy1) { p[o + 1] += dy1; q[o] = lerp(q[o], p[o], 0.6); q[o + 2] = lerp(q[o + 2], p[o + 2], 0.6); q[o + 1] = p[o + 1]; }
      else if (mn === dy0) p[o + 1] -= dy0;
      else if (mn === dx0) p[o] -= dx0; else if (mn === dx1) p[o] += dx1;
      else if (mn === dz0) p[o + 2] -= dz0; else p[o + 2] += dz1;
    }
  }
  const pa = [0, 0, 0], pb = [0, 0, 0], up = [0, 0, 0], rt = [0, 0, 0], bk = [0, 0, 0];
  function rp(o, R, i) { o[0] = R.p[i * 3]; o[1] = R.p[i * 3 + 1]; o[2] = R.p[i * 3 + 2]; return o; }
  function ragPose(P) {
    const R = P.rag, m = P.m;
    // pelvis and torso from the hips and shoulders
    rp(pa, R, 0); rp(pb, R, 1); sub(up, pb, pa);
    rp(tA, R, 12); rp(tB, R, 9); sub(rt, tA, tB);
    upright(m, 0, pa, up, rt);
    mp(tC, m, 0, 0, 0.11, 0); upright(m, 16, tC, up, rt);
    rp(tA, R, 6); rp(tB, R, 3); sub(rt, tA, tB);
    mp(tC, m, 16, 0, 0.21, 0); upright(m, 32, tC, up, rt);
    rp(tA, R, 2); sub(up, tA, pb); upright(m, 48, pb, up, rt);
    mp(tC, m, 48, 0, 0.08, 0); upright(m, 64, tC, up, rt);
    mv(bk, m, 32, 0, 0, 1);
    const limbs = [[5, 3, 4, 5], [8, 6, 7, 8], [11, 9, 10, 11], [14, 12, 13, 14]];
    for (const [bi, a, b, c] of limbs) {
      rp(pa, R, a); rp(pb, R, b); rp(tC, R, c);
      const hint = bi >= 11 ? (mv(tD, m, 0, 0, 0, 1), tD) : bk;
      limb(m, bi * 16, pa, sub(tA, pb, pa), hint);
      limb(m, (bi + 1) * 16, pb, sub(tA, tC, pb), hint);
      // hand / foot continue the last segment
      if (bi < 11) limb(m, (bi + 2) * 16, tC, sub(tA, tC, pb), hint);
      else { mv(tB, m, (bi + 1) * 16, 0, 0, -1); M4.trs(TM, tC[0], tC[1], tC[2], Math.atan2(-tB[0], -tB[2]), 0, 0); m.set(TM, (bi + 2) * 16); }
    }
    mp(P.eye, m, 64, EYE[0], EYE[1], EYE[2]);
    joints(m);
  }

  // ------------------------------------------------ first-person motion
  // The view model hangs off the camera on damped springs, so the weapon has mass: it lags behind the look and the body,
  // overshoots and settles, dips on every footstep, compresses on landings, kicks back into the shoulder on every shot and
  // comes home on its own. The camera gets its own, smaller recoil and footfalls. All of it only moves what is drawn:
  // aim, recoil and timings in the simulation are untouched.
  // Camera space: x right, y up, z back (metres). Rotations: yaw + turns the muzzle left, pitch + raises it, roll + cants the top left.
  // Every tunable number is in VMK and RECOIL.
  const VMK = {
    swayHz: 5.2, swayZeta: 0.4,      // the gun on the arms: frequency (Hz, divided by the square root of the weapon's mass) and damping
    recHz: 16, recZeta: 0.5,          // recoil into the shoulder (position)
    recRotHz: 9.5, recRotZeta: 0.42,  // recoil rotation (muzzle rise, wander, cant)
    camHz: 9, camZeta: 0.62,          // camera recoil, footfalls and landings
    lookLag: 0.02, lookLagMax: 0.085, lookShift: 0.0055, lookRoll: 0.012, // per rad/s of look
    moveShift: 0.0022, moveRoll: 0.0065, movePush: 0.0025,  // per m/s of strafe / forward speed
    // gait: vertical dip at each footfall, side sway over two steps, roll, yaw swing, muzzle dip, footfall thump (peak m)
    walk: { y: 0.0075, x: 0.0065, roll: 0.016, yaw: 0.012, pitch: 0.012, hit: 0.0035 },
    sprint: { y: 0.016, x: 0.014, roll: 0.055, yaw: 0.05, pitch: 0.04, hit: 0.008 },
    camWalk: { y: 0.011, x: 0.005, roll: 0.005, hit: 0.004 }, camSprint: { y: 0.024, x: 0.011, roll: 0.011, hit: 0.009 },
    breath: 0.23,                     // breaths per second at rest; winded after sprinting adds up to breathWind
    breathWind: 0.32,
    wallPad: 0.1,                     // start pulling the gun back when the muzzle is this close to a wall
    // round 5: looking through a magnified scope, breathing moves the aim itself (rad, scaled by the square root of the
    // weapon's sway mass); holding the breath (sprint key / L3 while scoped, or resting the look thumb on a touch screen)
    // steadies it for breathHold seconds, then the shooter is short of breath for a while
    scopeSway: 0.0011, scopeHold: 0.12, breathHold: 4.5, breathOut: 2.2, breathRegen: 1.2,
    inspect: 3.4,                     // weapon inspection length (s)
  };
  // per shot, by sound class: z (m back into the shoulder), rise, yaw, roll (rad, peaks), camP, camR (camera, rad), push (eye back, m)
  const RECOIL = {
    ar: { z: 0.0312, rise: 0.0562, yaw: 0.012, roll: 0.03, camP: 0.0045, camR: 0.0053, push: 0.0035 },
    burst: { z: 0.0288, rise: 0.05, yaw: 0.01, roll: 0.026, camP: 0.0042, camR: 0.0045, push: 0.0032 },
    br: { z: 0.0432, rise: 0.0813, yaw: 0.016, roll: 0.04, camP: 0.0067, camR: 0.0067, push: 0.005 },
    smg: { z: 0.0192, rise: 0.0325, yaw: 0.016, roll: 0.03, camP: 0.0031, camR: 0.006, push: 0.0022 },
    pdw: { z: 0.0168, rise: 0.0275, yaw: 0.015, roll: 0.028, camP: 0.0028, camR: 0.0057, push: 0.002 },
    lmg: { z: 0.036, rise: 0.0425, yaw: 0.016, roll: 0.03, camP: 0.0049, camR: 0.006, push: 0.004 },
    dmr: { z: 0.042, rise: 0.08, yaw: 0.014, roll: 0.04, camP: 0.0084, camR: 0.0075, push: 0.006 },
    sg: { z: 0.06, rise: 0.15, yaw: 0.02, roll: 0.05, camP: 0.0168, camR: 0.012, push: 0.011 },
    sniper: { z: 0.07, rise: 0.16, yaw: 0.02, roll: 0.05, camP: 0.0168, camR: 0.012, push: 0.012 },
    pistol: { z: 0.014, rise: 0.12, yaw: 0.02, roll: 0.035, camP: 0.0049, camR: 0.0045, push: 0.0018 },
    revolver: { z: 0.022, rise: 0.25, yaw: 0.03, roll: 0.05, camP: 0.0098, camR: 0.0075, push: 0.0028 },
  };
  // gun pose offsets [x, y, z, yaw, pitch, roll] blended on top of the hip pose
  const POSE = {
    sprint: [-0.02, -0.02, 0.03, 0.62, -0.45, 0.5],
    sprintPistol: [-0.03, -0.07, 0.07, 0.2, -0.7, 0.25],
    wall: [-0.015, -0.035, 0.13, 0.2, -0.55, 0.22],
    crouch: [-0.006, 0.006, 0, 0, 0, 0.03],
    magTilt: [-0.08, 0.085, 0.03, 0.1, 0.32, -0.42],   // rifle mag change: in, up and canted so the well faces the left hand
    magBolt: [-0.06, 0.06, 0.03, 0.08, 0.12, 0.25],  // empty rifle: left side of the receiver toward the hand for the bolt release
    pistolTilt: [-0.07, 0.07, 0.06, 0.14, 0.3, -0.32],
    revEject: [-0.045, 0.06, 0.08, 0.1, 0.95, 0.3],    // muzzle up to dump the cases
    revLoad: [-0.055, 0.0, 0.07, 0.16, -0.3, 0.38],    // cylinder up toward the eye for the speed loader
    shell: [-0.03, 0.012, 0.035, 0.05, 0.1, -0.55],    // pump gun rolled to show the loading port
    charge: [-0.04, -0.06, -0.16, 0.25, 0.12, 0.5],     // empty rifle: pushed out and rolled so the left hand can reach over to the charging handle
    equip: [0.05, -0.28, 0.02, -0.1, -0.75, 0.55],
  };
  const NCH = 6, X = 0, Y = 1, Z = 2, YW = 3, PT = 4, RL = 5;
  const SW = { x: new Float64Array(NCH), v: new Float64Array(NCH), t: new Float64Array(NCH) };
  const RC = { x: new Float64Array(NCH), v: new Float64Array(NCH), t: new Float64Array(NCH) };
  // camera: pitch, yaw, roll, eye x, eye y, eye z (back)
  const CM = { x: new Float64Array(NCH), v: new Float64Array(NCH), t: new Float64Array(NCH) };
  const VMS = {
    so: null, yaw: 0, pitch: 0, wy: 0, wp: 0, ph: 0, step: 0, m: 0, ground: true, crouch: 0, ads: 0, equip: 1, rl: -1, bolt: 0, wall: 0, fat: 0,
    bp: 0, time: 0, pos: [0, 0, 0], vel: [0, 0, 0], ev: [], insp: -1, fireT: -9, breath: VMK.breathHold, holding: false, short: 0, aimOff: [0, 0], seed: 0x9e3779b9, rp: new Float64Array(NCH), mass: 1, swW: 30, alive: false,
    // read by the camera (main.js): recoil, footfalls and landings (cam: p, yaw, roll, eye x, y, z) and the gait sway (bob, already scaled by aim)
    cam: CM.x, bob: new Float64Array(NCH),
    springs: { sway: SW.x, recoil: RC.x }, // for tests and tuning
  };
  const rnd = () => { VMS.seed = (Math.imul(VMS.seed, 1664525) + 1013904223) >>> 0; return VMS.seed / 4294967296; };
  const sgn = () => rnd() < 0.5 ? -1 : 1;
  // events of the soldier being viewed; show listeners also hear the killcam's replayed events
  if (typeof EV !== 'undefined') for (const n of ['fire', 'step', 'land', 'jump', 'equip', 'mantle', 'slide']) EV.on(n, e => { if (e && e.so && e.so === VMS.so) VMS.ev.push(n, e); }, true);
  function vmReset(so) {
    for (const S of [SW, RC, CM]) { S.x.fill(0); S.v.fill(0); S.t.fill(0); }
    VMS.so = so; VMS.yaw = so.yaw; VMS.pitch = so.pitch; VMS.wy = VMS.wp = 0; VMS.ph = 0; VMS.step = 0; VMS.m = 0;
    VMS.ground = so.ground !== false; VMS.crouch = so.crouch || 0; VMS.ads = so.ads || 0; VMS.equip = so.equip; VMS.rl = -1; VMS.bolt = 0; VMS.wall = 0;
    VMS.pos[0] = so.pos[0]; VMS.pos[1] = so.pos[1]; VMS.pos[2] = so.pos[2]; VMS.vel[0] = VMS.vel[1] = VMS.vel[2] = 0; VMS.ev.length = 0; VMS.rp.fill(0); VMS.bob.fill(0);
    VMS.insp = -1; VMS.fireT = -9; VMS.breath = VMK.breathHold; VMS.holding = false; VMS.short = 0; VMS.aimOff[0] = VMS.aimOff[1] = 0;
  }
  // spring set: frequency w (rad/s) for channels [a, b), damping z
  function springs(S, a, b, w, z, h) {
    for (let i = a; i < b; i++) { S.v[i] += (w * w * (S.t[i] - S.x[i]) - 2 * z * w * S.v[i]) * h; S.x[i] += S.v[i] * h; }
  }
  // a kick whose peak displacement is about `peak` on a spring of frequency w
  const imp = (S, i, peak, w) => { S.v[i] += peak * w * 1.8; };
  const W_REC = TAU * VMK.recHz, W_RECR = TAU * VMK.recRotHz, W_CAM = TAU * VMK.camHz;
  // reload pose of the gun (offsets), by kind and progress t
  const rpT = new Float64Array(NCH);
  function reloadPose(o, s, t, empty) {
    o.fill(0);
    if (t < 0) return;
    const set = (P, k) => { for (let i = 0; i < NCH; i++) o[i] += P[i] * k; };
    if (s.shell) { set(POSE.shell, 1); return; }
    if (s.revolver) {
      const open = sstep(0.0, 0.12, t) * (1 - sstep(0.84, 0.97, t));
      const ej = sstep(0.1, 0.2, t) * (1 - sstep(0.3, 0.4, t));
      set(POSE.revEject, ej * open); set(POSE.revLoad, (1 - ej) * open);
      return;
    }
    const tilt = s.kind === 'pistol' ? POSE.pistolTilt : POSE.magTilt;
    const inK = sstep(0, 0.12, t);
    const G = typeof MD !== 'undefined' && MD.ready ? MD.M.gun[s.id] : null;
    if (empty && s.kind !== 'pistol' && G && G.chP) {
      const toCh = sstep(0.64, 0.76, t), out = 1 - sstep(0.9, 1, t);
      set(tilt, inK * (1 - toCh)); set(POSE.charge, toCh * out);
    } else if (empty && s.kind !== 'pistol') {
      const toBolt = sstep(0.66, 0.8, t), out = 1 - sstep(0.9, 1, t);
      set(tilt, inK * (1 - toBolt)); set(POSE.magBolt, toBolt * out);
    } else set(tilt, inK * (1 - sstep(0.82, 1, t)));
  }
  // advance the motion of the soldier seen in first person; look: [dyaw, dpitch] of the player's own look this frame (null: from the aim)
  function vmUpdate(so, dt, time, look) {
    if (!so || !so.alive || !so.w || !so.w.s) { VMS.so = null; VMS.alive = false; return; }
    if (VMS.so !== so || !VMS.alive) vmReset(so);
    VMS.alive = true;
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    const sl = so.w, s = sl.s, mass = s.sway || 1;
    VMS.time = time; VMS.mass = mass;
    const ads = easeInOut(clamp(so.ads, 0, 1)), aimK = 1 - ads;
    // ---- look rate (rad/s), lightly smoothed
    let dy = look ? look[0] : angDiff(VMS.yaw, so.yaw), dp = look ? look[1] : so.pitch - VMS.pitch;
    VMS.yaw = so.yaw; VMS.pitch = so.pitch;
    VMS.wy = damp(VMS.wy, clamp(dy / dt, -14, 14), 20, dt); VMS.wp = damp(VMS.wp, clamp(dp / dt, -14, 14), 20, dt);
    // ---- body velocity (ghosts in the killcam carry none: measure it)
    const v = VMS.vel;
    if (so.ghost) { for (let i = 0; i < 3; i++) { const d = so.pos[i] - VMS.pos[i]; v[i] = Math.abs(d) > 2 ? 0 : damp(v[i], d / dt, 12, dt); } }
    else { v[0] = so.vel[0]; v[1] = so.vel[1]; v[2] = so.vel[2]; }
    VMS.pos[0] = so.pos[0]; VMS.pos[1] = so.pos[1]; VMS.pos[2] = so.pos[2];
    const cy = Math.cos(so.yaw), sy = Math.sin(so.yaw);
    const vr = v[0] * cy - v[2] * sy, vf = -v[0] * sy - v[2] * cy, hs = Math.hypot(v[0], v[2]);
    const ground = so.ground !== false, crouch = so.crouch || 0, spr = clamp(so.sprint || 0, 0, 1);
    VMS.m = damp(VMS.m, ground ? clamp(hs / 4.7, 0, 1.4) : 0, 9, dt);
    // ---- footfalls: one phase unit per step, matched to the soldier's step sounds
    const stride = spr > 0.5 ? 1.45 : crouch > 0.5 ? 0.7 : 1.05;
    if (ground) VMS.ph += hs * dt / stride;
    // winded after sprinting: breathing grows and quickens
    VMS.fat = clamp(VMS.fat + (spr > 0.5 ? dt / 5 : -dt / 9), 0, 1);
    const w = TAU * VMK.swayHz / Math.sqrt(mass); VMS.swW = w;
    const A = VMK.walk, B = VMK.sprint, gk = VMS.m * (1 - ads * 0.72) * (1 - crouch * 0.3);
    // ---- events
    const ev = VMS.ev;
    for (let i = 0; i < ev.length; i += 2) {
      const n = ev[i], e = ev[i + 1];
      if (n === 'step') { const r = Math.round(VMS.ph); if (Math.abs(r - VMS.ph) < 0.45) VMS.ph = r + (VMS.ph - r) * 0.2; }
      else if (n === 'fire') {
        VMS.fireT = time; VMS.insp = -1;
        const P = RECOIL[s.snd] || RECOIL.ar, k = (s.att && s.att.comp ? 0.88 : 1) * (crouch > 0.5 ? 0.9 : 1), rot = lerp(1, 0.55, ads);
        const wander = Math.min(1.6, 0.8 + (e.n || 1) * 0.06);
        imp(RC, Z, P.z * k * lerp(1, 0.85, ads), W_REC); imp(RC, Y, P.z * 0.2 * k * aimK, W_REC);
        imp(RC, PT, P.rise * k * rot * (0.85 + rnd() * 0.3), W_RECR);
        imp(RC, YW, P.yaw * k * rot * wander * (rnd() * 2 - 1), W_RECR); imp(RC, RL, P.roll * k * rot * (rnd() * 2 - 1), W_RECR);
        imp(CM, 0, P.camP * k * (0.8 + rnd() * 0.4), W_CAM); imp(CM, 1, P.camR * 0.5 * k * (rnd() * 2 - 1), W_CAM);
        imp(CM, 2, P.camR * k * sgn(), W_CAM); imp(CM, 5, P.push * k, W_CAM);
      } else if (n === 'land') {
        const f = clamp((e.v || 4) / 9, 0.2, 1.4);
        imp(SW, Y, -0.03 * f, w); imp(SW, PT, -0.07 * f, w); imp(SW, RL, 0.02 * f * sgn(), w);
        imp(CM, 4, -0.045 * f, W_CAM); imp(CM, 0, -0.012 * f, W_CAM); imp(CM, 2, 0.006 * f * sgn(), W_CAM);
      } else if (n === 'jump') { imp(SW, Y, -0.018, w); imp(SW, PT, -0.03, w); imp(CM, 4, -0.008, W_CAM); }
      else if (n === 'mantle') { imp(SW, Y, -0.03, w); imp(SW, PT, -0.08, w); imp(SW, RL, 0.05, w); }
      else if (n === 'slide') { imp(SW, RL, 0.08, w); imp(SW, Y, -0.02, w); imp(CM, 4, -0.02, W_CAM); }
      else if (n === 'equip') { /* the raise is in the pose; the settle comes when it ends */ }
    }
    ev.length = 0;
    // a footfall: the gun and the camera dip with the weight coming down on the leg
    const stepNow = Math.floor(VMS.ph);
    if (stepNow !== VMS.step) {
      VMS.step = stepNow;
      if (ground && VMS.m > 0.15) {
        const hit = lerp(A.hit, B.hit, spr) * gk, ch = lerp(VMK.camWalk.hit, VMK.camSprint.hit, spr) * VMS.m * (1 - ads * 0.6);
        imp(SW, Y, -hit, w); imp(SW, PT, -hit * 2.2, w); imp(SW, RL, hit * 2 * (stepNow & 1 ? 1 : -1), w);
        imp(CM, 4, -ch, W_CAM); imp(CM, 2, ch * 0.4 * (stepNow & 1 ? 1 : -1), W_CAM);
      }
    }
    // take-off and touch-down for soldiers without events (killcam ghosts)
    if (so.ghost && ground !== VMS.ground) { if (ground) { imp(SW, Y, -0.025, w); imp(CM, 4, -0.03, W_CAM); } else imp(SW, Y, -0.015, w); }
    VMS.ground = ground;
    // ---- spring targets: lag behind the look and the body
    const rotK = lerp(1, 0.32, ads), posK = lerp(1, 0.15, ads), mk = Math.sqrt(mass);
    const T = SW.t, L = VMK.lookLagMax;
    T[YW] = clamp(-VMS.wy * VMK.lookLag * mk, -L, L) * rotK;
    T[PT] = clamp(-VMS.wp * VMK.lookLag * mk, -L, L) * rotK;
    T[X] = clamp(VMS.wy * VMK.lookShift * mk, -0.025, 0.025) * posK - clamp(vr * VMK.moveShift, -0.015, 0.015) * posK;
    T[Y] = clamp(-VMS.wp * VMK.lookShift * mk, -0.02, 0.02) * posK + (ground ? 0 : clamp(-v[1] * 0.0035, -0.012, 0.02) * posK);
    T[Z] = clamp(vf * VMK.movePush, -0.012, 0.016) * lerp(1, 0.3, ads);
    T[RL] = clamp(VMS.wy * VMK.lookRoll * mk, -0.06, 0.06) * rotK - clamp(vr * VMK.moveRoll, -0.04, 0.04) * rotK + (so.lean || 0) * 0.07;
    // crouching moves the body down under the gun for a moment
    const dc = (crouch - VMS.crouch) / dt; VMS.crouch = crouch;
    if (dc) { SW.v[Y] += dc * 0.06 * dt * w; SW.v[PT] += dc * 0.08 * dt * w; }
    // reaching full aim: the stock seats in the shoulder and the gun settles
    if (so.ads >= 0.97 && VMS.ads < 0.97) { imp(SW, PT, -0.006, w); imp(SW, Z, 0.004, w); imp(SW, Y, -0.002, w); }
    VMS.ads = so.ads;
    // raising the weapon ends in a small settle
    if (so.equip >= 0.99 && VMS.equip < 0.99) { imp(SW, PT, -0.025, w); imp(SW, Y, -0.008, w); imp(SW, RL, -0.02, w); }
    VMS.equip = so.equip;
    // ---- reloads: the gun is tipped toward the support hand (smoothed); the magazine seating and the bolt jolt it
    const rl = sl.reload, prl = VMS.rl;
    if (rl >= 0 && prl >= 0 && rl >= prl) {
      const x = a => prl < a && rl >= a;
      if (s.shell) { if (x(0.86)) { imp(SW, Z, -0.006, w); imp(SW, Y, 0.008, w); imp(SW, PT, 0.025, w); } }
      else if (s.revolver) { if (x(0.1)) imp(SW, RL, 0.08, w); if (x(0.86)) { imp(SW, RL, -0.1, w); imp(SW, Y, 0.01, w); } }
      else {
        if (x(0.15)) { imp(SW, Y, 0.006, w); imp(SW, PT, -0.02, w); }
        if (x(0.62)) { imp(SW, Y, 0.014, w); imp(SW, PT, 0.05, w); imp(SW, RL, -0.04, w); }
        if (sl.empty && s.kind !== 'pistol' && x(0.88)) { imp(SW, Z, 0.012, w); imp(SW, PT, -0.03, w); imp(SW, RL, 0.05, w); imp(CM, 2, 0.003, W_CAM); }
        if (sl.empty && s.kind === 'pistol' && x(0.6)) { imp(SW, Z, 0.008, w); imp(SW, PT, 0.04, w); }
      }
    }
    VMS.rl = rl;
    reloadPose(rpT, s, rl, sl.empty);
    for (let i = 0; i < NCH; i++) VMS.rp[i] = damp(VMS.rp[i], rpT[i], rl >= 0 ? 9 : 7, dt);
    // ---- bolt action: the handle going back and slamming home jolts the gun
    if (s.cycle === 'bolt') {
      const u = sl.pumpT > 0 ? 1 - sl.pumpT / s.pump : 1, k = easeInOut(clamp((u - 0.04) / 0.22, 0, 1)) * (1 - easeInOut(clamp((u - 0.78) / 0.2, 0, 1)));
      if (k > 0.95 && VMS.bolt <= 0.95) { imp(SW, Z, 0.01, w); imp(SW, RL, 0.04, w); }
      if (k < 0.05 && VMS.bolt >= 0.05) { imp(SW, Z, -0.012, w); imp(SW, PT, 0.02, w); imp(SW, RL, -0.05, w); imp(CM, 2, -0.002, W_CAM); }
      VMS.bolt = k;
    }
    // ---- wall in front: the gun pulls back and dips instead of sinking into it
    let wall = 0;
    if (typeof W !== 'undefined' && W.ray && !so.ghost) {
      const cp = Math.cos(so.pitch), fx = -sy * cp, fy = Math.sin(so.pitch), fz = -cy * cp;
      const reach = -(s.pts.muzzle[2]) + (s.kind === 'pistol' ? 0.43 : 0.3) - (s.kind === 'pistol' ? 0 : s.pts.stock * 0.4);
      const ox = so.eye[0] + cy * 0.08, oy = so.eye[1] - 0.1, oz = so.eye[2] - sy * 0.08;
      const hit = W.ray(ox, oy, oz, fx, fy, fz, reach + VMK.wallPad, W.SOLID);
      if (hit >= 0) wall = clamp((reach + VMK.wallPad - hit) / 0.45, 0, 1);
    }
    VMS.wall = damp(VMS.wall, wall, wall > VMS.wall ? 10 : 5, dt);
    // ---- integrate (small steps keep the stiff recoil springs stable at any frame rate)
    const n = Math.min(12, Math.ceil(dt * 240)), h = dt / n;
    for (let k = 0; k < n; k++) {
      springs(SW, 0, NCH, w, VMK.swayZeta, h);
      springs(RC, 0, 3, W_REC, VMK.recZeta, h); springs(RC, 3, NCH, W_RECR, VMK.recRotZeta, h);
      springs(CM, 0, NCH, W_CAM, VMK.camZeta, h);
    }
    // ---- camera gait sway (direct, not sprung), for main.js to scale by the head-bob setting
    const ph = VMS.ph, u = ph - stepNow, dip = 0.5 + 0.5 * Math.cos(TAU * u), sw2 = Math.sin(PI * ph);
    const ca = VMK.camWalk, cb = VMK.camSprint, cg = VMS.m * (1 - ads * 0.75);
    VMS.bob[3] = lerp(ca.x, cb.x, spr) * sw2 * cg;
    VMS.bob[4] = -lerp(ca.y, cb.y, spr) * dip * cg;
    VMS.bob[2] = lerp(ca.roll, cb.roll, spr) * sw2 * cg;
    VMS.bp += dt * TAU * (VMK.breath + VMS.fat * VMK.breathWind) * (VMS.holding ? 0.15 : 1 + VMS.short * 0.6);
    // ---- weapon inspection (key I, or a double tap on the touch reload button): visual only, ends on any action
    const ui = typeof IN !== 'undefined' ? IN.ui : null;
    if (ui && ui.inspect) { ui.inspect = false; if (!so.ghost && rl < 0 && so.ads < 0.1 && so.equip >= 1 && spr < 0.2 && so.throwT < 0 && (sl.pumpT || 0) <= 0) VMS.insp = 0; }
    if (VMS.insp >= 0) { VMS.insp += dt; if (VMS.insp > VMK.inspect || rl >= 0 || so.ads > 0.1 || spr > 0.3 || so.throwT >= 0 || so.cook >= 0 || so.equip < 1) VMS.insp = -1; }
    // ---- breathing through a scope moves the aim; holding the breath steadies it for a few seconds
    const scoped = !!s.scope && so.ads > 0.94 && !so.ghost;
    const want = scoped && !!(ui && ui.breath) && VMS.breath > 0 && VMS.short <= 0;
    if (VMS.holding && !want) VMS.short = clamp((1 - VMS.breath / VMK.breathHold) * VMK.breathOut + (VMS.breath <= 0 ? 0.6 : 0), 0, VMK.breathOut + 0.6);
    VMS.holding = want;
    if (want) VMS.breath = Math.max(0, VMS.breath - dt); else { VMS.short = Math.max(0, VMS.short - dt); VMS.breath = Math.min(VMK.breathHold, VMS.breath + dt * VMK.breathRegen); }
    const amp = VMK.scopeSway * mk * (1 + VMS.fat * 1.5 + VMS.short * 0.6) * (crouch > 0.5 ? 0.65 : 1) * (VMS.holding ? VMK.scopeHold : 1), bp = VMS.bp;
    const tx = scoped ? (Math.sin(bp * 0.5 + 0.7) * 0.8 + wob(time * 0.35, 5.3) * 0.5) * amp : 0;
    const ty = scoped ? (Math.sin(bp) * 0.9 + wob(time * 0.3, 9.1) * 0.4) * amp : 0;
    const o = VMS.aimOff, nx = damp(o[0], tx, 6, dt), ny = damp(o[1], ty, 6, dt);
    if (!so.ghost && so.alive) { so.yaw += nx - o[0]; so.pitch = clamp(so.pitch + ny - o[1], -1.45, 1.45); }
    o[0] = nx; o[1] = ny;
  }
  // ---- moving parts drawn with the weapon (round 5): the charging handle and the bolt carrier showing in the
  // ejection port. draw(mesh, z): the mesh at the weapon, moved z metres back along the bore. Visual only.
  const chargePull = t => t < 0.785 ? 0 : t < 0.86 ? easeInOut((t - 0.785) / 0.075) : t < 0.88 ? 1 : Math.max(0, 1 - (t - 0.88) / 0.015);
  function gunParts(sl, G, draw) {
    const s = sl.s, rl = sl.reload, empty = rl >= 0 ? !!sl.empty : sl.ammo === 0;
    if (G.ch) draw(G.ch, rl >= 0 && empty && !s.shell ? (G.chMax || 0.06) * chargePull(rl) : 0);
    if (G.portF) {
      const open = (empty && (rl < 0 || rl < 0.88)) || (sl.cool > 0 && sl.cool > s.interval * 0.5);
      draw(open ? G.portB : G.portF, 0);
    }
  }

  // ------------------------------------------------ first-person view model
  // v: { eye, b (camera basis), pts, ads, sight, relief, pistol, sprint, walk, move, time, swayX, swayY, kick, kickR, reload, equip, throwT, lean, bolt }
  // writes arm bone matrices (5..10) into vmBones and the weapon matrix into vmW; the motion comes from vmUpdate
  const vmBones = new Float32Array(24 * 16), vmW = new Float32Array(16), CAM = new Float32Array(16), LOC = new Float32Array(16);
  for (let i = 0; i < 24; i++) M4.id(vmBones.subarray(i * 16, i * 16 + 16));
  const vT = [0, 0, 0], G = new Float64Array(NCH);
  function viewModel(v) {
    const b = v.b, e = v.eye;
    // camera frame (columns right, up, back)
    M4.basis(CAM, b.r, b.u, b.f, e);
    const pts = v.pts, a = clamp(v.ads, 0, 1), spr = v.sprint, rl = v.reload >= 0 ? v.reload : -1;
    const so = VMS.alive ? VMS.so : null, sl = so && so.w, s = sl && sl.s;
    // hip and aimed positions of the weapon origin in camera space
    const sx = v.sight[0], sy = v.sight[1], sz = v.sight[2];
    // the pistol sits further out, toed in and canted so its slide reads from the side
    // body cam: the camera rides the chest rig behind the gun, so the rifle reads low and near the middle of the frame,
    // pointing into it (a pistol held out in both hands, just below the centre)
    // on a touch screen the health bar and ammo count sit at the bottom middle, so the gun is held lower and to the right
    // of them (as phone shooters do); aiming still brings the sights to the centre
    const bk = v.body || 0, sd = v.side || 0;
    const hipP = v.pistol ? [lerp(lerp(0.12, 0.035, bk), lerp(0.18, 0.13, bk), sd), lerp(lerp(-0.135, -0.12, bk), lerp(-0.17, -0.155, bk), sd), -0.43]
      : [lerp(lerp(0.13, 0.05, bk), lerp(0.21, 0.16, bk), sd), lerp(lerp(-0.15, -0.178, bk), lerp(-0.2, -0.195, bk), sd), lerp(lerp(-0.3, -0.34, bk), -0.33, sd)];
    const adsP = [-sx, -sy, -(v.relief || 0.16) - sz];
    // raising to the eye: the gun swings up and across first, the cheek meets the stock last, with a slight cant on the way
    const ex = easeInOut(clamp(a * 1.12, 0, 1)), ez = easeInOut(clamp((a - 0.08) / 0.92, 0, 1)), ads = easeInOut(a);
    let px = lerp(hipP[0], adsP[0], ex), py = lerp(hipP[1], adsP[1], ex), pz = lerp(hipP[2], adsP[2], ez);
    let yw = lerp(v.pistol ? lerp(lerp(0.13, 0.03, bk), 0.1, sd) : lerp(lerp(0.04, -0.02, bk), 0.05, sd), 0, ex), pt = 0, rl2 = lerp(v.pistol ? -0.12 : -0.03, 0, ex);
    const arc = Math.sin(PI * a) * (1 - spr);
    py += arc * 0.012; rl2 += arc * 0.13; yw += arc * 0.03; pt += arc * 0.02;
    G.fill(0);
    const add = (P, k) => { if (k) for (let i = 0; i < NCH; i++) G[i] += P[i] * k; };
    if (so) {
      // springs: sway and recoil
      for (let i = 0; i < NCH; i++) G[i] += SW.x[i] + RC.x[i];
      // gait: the gun dips with each footfall, swings side to side over two steps
      const A = VMK.walk, B = VMK.sprint, spg = clamp(so.sprint || 0, 0, 1), gk = VMS.m * (1 - ads * 0.72) * (1 - (so.crouch || 0) * 0.3);
      const ph = VMS.ph, u = ph - Math.floor(ph), dip = 0.5 + 0.5 * Math.cos(TAU * u), sw2 = Math.sin(PI * ph);
      G[Y] -= lerp(A.y, B.y, spg) * dip * gk; G[X] += lerp(A.x, B.x, spg) * sw2 * gk;
      G[RL] += lerp(A.roll, B.roll, spg) * sw2 * gk; G[YW] += lerp(A.yaw, B.yaw, spg) * Math.sin(PI * ph + 0.6) * gk;
      G[PT] -= lerp(A.pitch, B.pitch, spg) * dip * gk;
      // breathing (a slow figure eight on the sights when aimed) and a faint muscle tremor; more when winded and with heavier guns
      const br = VMS.bp, wind = 1 + VMS.fat * 2.2, mk = Math.sqrt(VMS.mass);
      G[Y] += Math.sin(br) * lerp(0.0022, 0.0005, ads) * wind;
      G[PT] += Math.sin(br + 0.4) * lerp(0.004, 0.0011, ads) * wind * mk;
      G[YW] += Math.sin(br * 2 + 0.9) * lerp(0.0018, 0.0007, ads) * wind * mk + wob(VMS.time * 0.9, 3.1) * 0.0012 * mk * (1 - ads * 0.5);
      G[PT] += wob(VMS.time * 1.1, 7.7) * 0.0009 * mk * (1 - ads * 0.5);
      // crouched: tucked a little lower and canted
      add(POSE.crouch, (so.crouch || 0) * (1 - ads));
      // reload tilt (smoothed in vmUpdate)
      for (let i = 0; i < NCH; i++) G[i] += VMS.rp[i] * (v.bolt > 0 ? 0 : 1);
      // close to a wall: pulled back and dipped (only pulled back when aimed)
      const wl = VMS.wall;
      if (wl > 0) { const k = wl * (1 - ads * 0.75); G[X] += POSE.wall[X] * k; G[Y] += POSE.wall[Y] * k; G[Z] += POSE.wall[Z] * wl * lerp(1, 0.6, ads); G[YW] += POSE.wall[YW] * k; G[PT] += POSE.wall[PT] * k; G[RL] += POSE.wall[RL] * k; }
      // pump: racking the fore-end rocks the gun
      if (s && s.pump && s.cycle !== 'bolt' && sl.pumpT > 0) {
        const u2 = 1 - sl.pumpT / s.pump, pz2 = Math.sin(PI * clamp((u2 - 0.3) / 0.45, 0, 1));
        G[Z] -= pz2 * 0.018; G[PT] -= pz2 * 0.05; G[RL] += pz2 * 0.04;
      }
    } else {
      // no motion state (first frame): the old simple bob
      px += Math.sin(v.walk) * 0.012 * (1 - ads * 0.8) * v.move; py += -Math.abs(Math.cos(v.walk)) * 0.014 * (1 - ads * 0.8) * v.move;
      pz += v.kick * 0.055; pt += v.kick * 0.09; yw += v.kickR * 0.03;
      if (rl >= 0) { const k = bump(rl, 0.0, 1.0); px += k * -0.03; py += k * 0.03; rl2 += k * 0.6; pt += k * 0.22; yw += k * -0.15; }
    }
    // sprint: carried low across the chest, muzzle down and left
    const sp = easeInOut(clamp(spr, 0, 1));
    add(v.pistol ? POSE.sprintPistol : POSE.sprint, sp);
    // working a bolt: the gun cants over and comes up a little so the right hand on the handle stays in view
    if (v.bolt > 0) { const k = v.bolt * (1 - ads * 0.8); px += k * -0.035; py += k * 0.02; rl2 += k * 0.42; pt += k * 0.06; yw += k * 0.1; }
    // equip: swung up from low on the right, with a settle at the end (vmUpdate)
    add(POSE.equip, 1 - easeOut(clamp(v.equip, 0, 1)));
    // inspection: turned to show the left side, then over to the right and the top, then back
    if (so && VMS.insp >= 0) {
      const u = VMS.insp / VMK.inspect, a1 = sstep(0.0, 0.16, u) * (1 - sstep(0.4, 0.55, u)), a2 = sstep(0.42, 0.58, u) * (1 - sstep(0.84, 1.0, u));
      const near = sstep(0, 0.14, u) * (1 - sstep(0.86, 1, u)), dr = wob(VMS.time * 0.6, 2.2) * near;
      px += -0.07 * near - 0.02 * a2; py += 0.045 * near + 0.02 * a1; pz += 0.07 * near;
      yw += 0.55 * a1 - 0.5 * a2 + dr * 0.03; pt += 0.06 * a1 + 0.28 * a2 + dr * 0.02; rl2 += 0.95 * a1 - 0.75 * a2 + dr * 0.04;
    }
    // grenade throw: weapon drops away
    if (v.throwT >= 0) { const k = bump(v.throwT, 0, 1); py -= k * 0.35; pt -= k * 0.6; }
    // lean rolls the gun a little against the camera roll (more of it lives in the sway spring)
    rl2 += v.lean * 0.02;
    px += G[X]; py += G[Y]; pz += G[Z]; yw += G[YW]; pt += G[PT]; rl2 += G[RL];
    M4.trs(LOC, px, py, pz, yw, pt, rl2);
    M4.mul(vmW, CAM, LOC);
    // shoulders sit below and behind the eye and ride with the stock a little, so a kick or a footfall moves the arms too
    const S = (x, y, z, o) => mp(o, CAM, 0, x, y, z);
    const ride = so ? clamp(RC.x[Z], -0.03, 0.05) * 0.6 : 0;
    // right arm to the grip
    const g = pts.grip;
    S(0.19 + G[X] * 0.5, -0.3 + G[Y] * 0.5, 0.1 + ride, sh);
    mp(tg, vmW, 0, g[0] + 0.01, g[1] - 0.025, g[2] + 0.02);
    if (v.throwT >= 0) { const t = v.throwT, k = t < 0.45 ? t / 0.45 : 1; S(lerp(0.25, 0.1, k), lerp(-0.05, -0.12, k), lerp(0.05, -0.55, k * k), tg); }
    S(0.6, -0.9, 0.5, tmp); pole[0] = tmp[0] - e[0]; pole[1] = tmp[1] - e[1]; pole[2] = tmp[2] - e[2];
    vmArm(8, sh, tg, pole, 1);
    // left arm to the hand guard, the magazine or the bolt
    S(-0.15 + G[X] * 0.5, -0.3 + G[Y] * 0.5, 0.02 + ride, sh);
    HOV.k = 0;
    if (rl >= 0) reloadHandVM(tg, vmW, pts, rl, CAM, s, sl && sl.empty, v.pistol);
    else if (v.pistol) mp(tg, vmW, 0, g[0] - 0.035, g[1] - 0.015, g[2]);
    else { const f = pts.fore; mp(tg, vmW, 0, f[0] - 0.015, f[1] - 0.03, f[2]); }
    S(-0.7, -0.9, 0.35, tmp); pole[0] = tmp[0] - e[0]; pole[1] = tmp[1] - e[1]; pole[2] = tmp[2] - e[2];
    // keep the hand in reach: slide the shoulder toward the target when needed
    sub(vT, tg, sh); const L = Math.hypot(vT[0], vT[1], vT[2]), mx = VM_UPPER + VM_FORE - 0.02;
    if (L > mx) { const k = (L - mx) / L; sh[0] += vT[0] * k; sh[1] += vT[1] * k; sh[2] += vT[2] * k; }
    vmArm(5, sh, tg, pole, -1);
    if (typeof MD !== 'undefined' && MD.ready && MD.FING[1]) handShapes(v, so, sl, s, rl, a, spr);
    return { bones: vmBones, w: vmW };
  }
  // ---- fingers (round 5): each grip and each step of a reload has its own hand shape. Values (rad, + curls toward the
  // palm): thumb [knuckle, middle], index and the three other fingers [knuckle, middle, tip].
  const FP = {
    grip: [[0.55, 0.35], [0.12, 0.18, 0.1], [0.3, 1.35, 0.85]],     // firing hand on a pistol grip, index straight along the frame
    trig: [[0.55, 0.35], [0.5, 0.95, 0.35], [0.3, 1.35, 0.85]],     // index on the trigger
    guard: [[0.25, 0.15], [0.35, 0.8, 0.45], [0.45, 1.05, 0.65]],    // support hand under a hand guard
    vgrip: [[0.6, 0.45], [0.3, 1.4, 0.85], [0.3, 1.45, 0.9]],       // wrapped round a vertical grip
    pump: [[0.4, 0.3], [0.3, 1.15, 0.7], [0.35, 1.2, 0.75]],        // round a pump fore-end
    support: [[0.2, 0.1], [0.35, 1.2, 0.7], [0.35, 1.25, 0.75]],    // pistol: wrapped over the firing hand
    open: [[0.1, 0.05], [0.05, 0.2, 0.1], [0.1, 0.3, 0.15]],
    mag: [[0.55, 0.45], [0.45, 1.15, 0.7], [0.5, 1.25, 0.8]],       // holding a magazine
    press: [[0.2, 0.1], [0.15, 0.35, 0.2], [0.2, 0.45, 0.25]],      // heel of the hand seating the magazine
    hook: [[0.35, 0.4], [0.8, 1.5, 0.9], [0.9, 1.55, 0.95]],        // fingers hooked over a charging handle
    slap: [[0.05, 0.0], [0.0, 0.1, 0.05], [0.05, 0.15, 0.1]],
    pinch: [[0.7, 0.55], [0.5, 0.8, 0.4], [0.9, 1.4, 0.9]],         // a shell between thumb and fingers
    knob: [[0.4, 0.3], [0.7, 1.1, 0.6], [0.95, 1.4, 0.9]],          // working a bolt knob
    relMag: [[0.55, 0.35], [0.6, 0.35, 0.15], [0.3, 1.35, 0.85]],   // firing hand: index on the magazine release
    relTh: [[0.9, 0.7], [0.12, 0.18, 0.1], [0.3, 1.35, 0.85]],      // firing hand: thumb on a release
  };
  // support-hand key frames through a reload ('G' is the hand's usual grip on this weapon)
  const HK = {
    tac: [0, 'G', 0.07, 'open', 0.12, 'open', 0.15, 'mag', 0.36, 'mag', 0.4, 'open', 0.44, 'mag', 0.62, 'mag', 0.65, 'press', 0.7, 'mag', 0.84, 'mag', 0.92, 'open', 1, 'G'],
    drop: [0, 'G', 0.07, 'open', 0.12, 'open', 0.15, 'mag', 0.19, 'open', 0.4, 'open', 0.44, 'mag', 0.62, 'mag', 0.65, 'press', 0.72, 'open', 0.8, 'slap', 0.9, 'slap', 1, 'G'],
    charge: [0, 'G', 0.07, 'open', 0.12, 'open', 0.15, 'mag', 0.19, 'open', 0.4, 'open', 0.44, 'mag', 0.62, 'mag', 0.65, 'press', 0.7, 'open', 0.765, 'open', 0.79, 'hook', 0.88, 'hook', 0.9, 'open', 1, 'G'],
    shell: [0, 'G', 0.08, 'pinch', 0.86, 'pinch', 1, 'G'],
    rev: [0, 'G', 0.08, 'open', 0.14, 'mag', 0.86, 'mag', 0.94, 'open', 1, 'G'],
  };
  const HS = [[[0, 0], [0, 0, 0], [0, 0, 0]], [[0, 0], [0, 0, 0], [0, 0, 0]]];
  function mixPose(o, A, B, k) { for (let g = 0; g < 3; g++) for (let i = 0; i < A[g].length; i++) o[g][i] = lerp(A[g][i], B[g][i], k); return o; }
  function keyPose(o, keys, t, G) {
    const P = n => n === 'G' ? G : FP[n];
    if (t <= keys[0]) return mixPose(o, P(keys[1]), P(keys[1]), 0);
    for (let i = 0; i + 2 < keys.length; i += 2) if (t <= keys[i + 2]) return mixPose(o, P(keys[i + 1]), P(keys[i + 3]), easeInOut(clamp((t - keys[i]) / Math.max(1e-4, keys[i + 2] - keys[i]), 0, 1)));
    return mixPose(o, P(keys[keys.length - 1]), P(keys[keys.length - 1]), 0);
  }
  function handShapes(v, so, sl, s, rl, ads, spr) {
    const G = s ? MD.M.gun[s.id] : null, pistol = v.pistol, L = HS[0], R = HS[1];
    // support hand
    const grip = pistol ? FP.support : s && (s.att.grip || (WP.DEFS[s.id].geo || {}).vgrip) ? FP.vgrip : s && s.pump && s.cycle !== 'bolt' ? FP.pump : FP.guard;
    if (rl >= 0 && s) {
      const empty = !!(sl && sl.empty);
      keyPose(L, s.shell ? HK.shell : s.revolver ? HK.rev : empty && !pistol ? (G && G.chP ? HK.charge : HK.drop) : HK.tac, rl, grip);
    } else if (v.throwT >= 0) mixPose(L, FP.open, FP.open, 0);
    else mixPose(L, grip, grip, 0);
    if (VMS.insp >= 0) { const u = VMS.insp / VMK.inspect; mixPose(L, L, FP.open, bump(u, 0.45, 0.62) * 0.7); }
    // firing hand: index on the trigger when aiming or shooting, off it when moving fast, reloading or inspecting
    const on = so && rl < 0 && VMS.insp < 0 && spr < 0.3 && (so.equip || 0) >= 1 ? clamp(Math.max(ads * 1.6, 1 - (VMS.time - VMS.fireT) / 1.2), 0, 1) : 0;
    mixPose(R, FP.grip, FP.trig, on);
    if (sl && s && sl.cool > 0 && on > 0.5) { const k = clamp(sl.cool / s.interval, 0, 1); R[1][0] += 0.12 * k; R[1][1] += 0.25 * k; }
    if (rl >= 0 && s && !s.shell && !s.revolver) mixPose(R, R, pistol ? FP.relTh : FP.relMag, bump(rl, 0.08, 0.2));
    if (rl >= 0 && s && pistol && sl && sl.empty) mixPose(R, R, FP.relTh, bump(rl, 0.82, 0.94));
    if (v.bolt > 0) mixPose(R, R, FP.knob, v.bolt);
    if (v.throwT >= 0 || (so && so.cook >= 0)) mixPose(R, R, FP.mag, 1);
    fingerBones(-1, 7, L); fingerBones(1, 10, R);
  }
  const FM = new Float32Array(16), FM2 = new Float32Array(16), FR = new Float32Array(16);
  function fingerBones(side, hb, P) {
    const F = MD.FING[side]; if (!F) return;
    const H = vmBones.subarray(hb * 16, hb * 16 + 16);
    for (let gi = 0; gi < 3; gi++) {
      const g = F[gi === 0 ? 'th' : gi === 1 ? 'ix' : 'fg'], vals = P[gi];
      let parent = H;
      for (let i = 0; i < g.J.length; i++) {
        const J = g.J[i], o = vmBones.subarray(g.bones[i] * 16, g.bones[i] * 16 + 16);
        M4.trs(FR, 0, 0, 0, 0, -(vals[i] - g.ref[i]), 0);
        M4.mul(FM, J.m, FR); M4.mul(FM2, FM, J.inv); M4.mul(o, parent, FM2);
        parent = o;
      }
    }
  }
  // optional hand orientation for the support hand (round 5): k blends toward fingers along dir with the palm facing away from z
  const HOV = { k: 0, dir: [0, 0, 0], z: [0, 0, 0] };
  function vmArm(bi, s, t, pl, side) {
    sub(vT, t, s); const L = Math.hypot(vT[0], vT[1], vT[2]), mx = VM_UPPER + VM_FORE - 0.02;
    if (L > mx) { const k = (L - mx) / L; s[0] += vT[0] * k; s[1] += vT[1] * k; s[2] += vT[2] * k; }
    ik2(s, t, VM_UPPER, VM_FORE, pl, el, hd);
    limb(vmBones, bi * 16, s, sub(tA, el, s), pl);
    limb(vmBones, (bi + 1) * 16, el, sub(tA, hd, el), pl);
    mv(wf, vmW, 0, 0, 0, -1); mv(wu, vmW, 0, 0, 1, 0); mv(wr, vmW, 0, 1, 0, 0);
    tB[0] = -wu[0] * 0.55 + wf[0] * 0.85; tB[1] = -wu[1] * 0.55 + wf[1] * 0.85; tB[2] = -wu[2] * 0.55 + wf[2] * 0.85;
    tC[0] = -wr[0] * side; tC[1] = -wr[1] * side; tC[2] = -wr[2] * side;
    if (side < 0 && HOV.k > 0) for (let i = 0; i < 3; i++) { tB[i] = lerp(tB[i], HOV.dir[i], HOV.k); tC[i] = lerp(tC[i], HOV.z[i], HOV.k); }
    limb(vmBones, (bi + 2) * 16, hd, tB, tC);
  }
  // support hand during a reload, as a path of key points (weapon space unless noted) timed to the reload sounds:
  // magazine out at 0.15, in at 0.62, bolt released at 0.88 on an empty gun
  const kA = [0, 0, 0], kB = [0, 0, 0], kB2 = [0, 0, 0], kP = [0, 0, 0], kF = [0, 0, 0], kR = [0, 0, 0], kC = [0, 0, 0];
  function path(o, keys, t) {
    // keys: [t0, point, t1, point, ...]; eased between neighbours, held outside
    if (t <= keys[0]) { const p = keys[1]; o[0] = p[0]; o[1] = p[1]; o[2] = p[2]; return o; }
    for (let i = 0; i + 2 < keys.length; i += 2) {
      const t0 = keys[i], t1 = keys[i + 2];
      if (t <= t1) { const a = keys[i + 1], b = keys[i + 3], k = easeInOut(clamp((t - t0) / Math.max(1e-4, t1 - t0), 0, 1)); o[0] = lerp(a[0], b[0], k); o[1] = lerp(a[1], b[1], k); o[2] = lerp(a[2], b[2], k); return o; }
    }
    const p = keys[keys.length - 1]; o[0] = p[0]; o[1] = p[1]; o[2] = p[2]; return o;
  }
  function reloadHandVM(o, Wm, pts, t, C, s, empty, pistol) {
    const f = pts.fore, g = pts.mag;
    if (pistol) mp(kA, Wm, 0, pts.grip[0] - 0.035, pts.grip[1] - 0.015, pts.grip[2]); else mp(kA, Wm, 0, f[0] - 0.015, f[1] - 0.03, f[2]);
    if (s && s.shell) {
      // pump gun, one shell per cycle: belt carrier -> under the receiver -> thumbed up into the loading port
      mp(kB, Wm, 0, 0, -0.055, -0.085); mp(kB2, Wm, 0, 0.0, -0.1, -0.06); mp(kP, C, 0, -0.02, -0.4, -0.16);
      return path(o, [0, kB, 0.08, kB, 0.38, kP, 0.5, kP, 0.72, kB2, 0.86, kB, 1, kB], t);
    }
    mp(kB, Wm, 0, g[0], g[1] - 0.07, g[2]);                 // gripping the magazine in the well
    mp(kB2, Wm, 0, g[0], g[1] - 0.2, g[2] + 0.015);          // pulled straight out
    mp(kF, Wm, 0, g[0] - 0.01, g[1] - 0.17, g[2] + 0.03);    // fresh magazine lined up under the well
    mp(kP, C, 0, -0.12, -0.42, -0.2);                        // vest pouch
    if (s && s.revolver) return path(o, [0, kA, 0.08, kB, 0.2, kB, 0.34, kP, 0.44, kP, 0.56, kF, 0.62, kB, 0.86, kB, 1, kA], t);
    const G = s && typeof MD !== 'undefined' && MD.ready ? MD.M.gun[s.id] : null;
    if (empty && !pistol && G && G.chP) {
      // charging handle: reach over, hook it, pull it to the rear and let it fly (with the bolt sound at 0.88)
      const c = G.chP, k = chargePull(t) * (G.chMax || 0.06), o2 = G.chHand || [-0.1, 0.03, 0.004];
      mp(kR, Wm, 0, c[0] + o2[0], c[1] + o2[1], c[2] + o2[2] + k);
      // a handle at the top: the hand comes over from the left, fingers across toward it, palm down
      if (!G.chHand) {
        HOV.k = sstep(0.68, 0.76, t) * (1 - sstep(0.88, 0.96, t));
        mv(HOV.dir, Wm, 0, 0.9, -0.25, 0.2); mv(HOV.z, Wm, 0, 0, -1, 0);
      }
      mp(kC, Wm, 0, c[0] + o2[0] - 0.02, c[1] + o2[1] + 0.03, c[2] + o2[2] - 0.04);
      return path(o, [0, kA, 0.12, kB, 0.15, kB, 0.23, kB2, 0.38, kP, 0.44, kP, 0.55, kF, 0.62, kB, 0.67, kB, 0.74, kC, 0.785, kR, 0.88, kR, 0.91, kC, 1, kA], t);
    }
    if (empty && !pistol) {
      mp(kR, Wm, 0, -0.045, -0.005, g[2] + 0.035);          // bolt release on the left of the receiver
      return path(o, [0, kA, 0.12, kB, 0.15, kB, 0.23, kB2, 0.38, kP, 0.44, kP, 0.55, kF, 0.62, kB, 0.68, kB, 0.8, kR, 0.88, kR, 0.9, kR, 1, kA], t);
    }
    return path(o, [0, kA, 0.12, kB, 0.15, kB, 0.23, kB2, 0.38, kP, 0.44, kP, 0.55, kF, 0.62, kB, 0.85, kB, 1, kA], t);
  }
  // where the magazine is during a reload (weapon space offset), for drawing it in the hand:
  // the old one leaves the well at 0.15 and is stowed by 0.38, the fresh one comes out of the pouch at 0.42 and is in at 0.62
  function magOffset(t) {
    if (t < 0.15 || t > 0.85) return null;
    if (t < 0.42) return { out: true, k: Math.min(1, (t - 0.15) / 0.24) };
    if (t < 0.62) return { out: true, k: 1 - (t - 0.42) / 0.2, fresh: true };
    return { out: false };
  }

  return { BONES, B, NB, JOINTS, JB, joints, TP3, HIT, EYE, UPPER, FORE, THIGH, SHIN, VM_UPPER, VM_FORE, Pose, pose, rayHit, boneCentre, ragStart, ragStep, viewModel, vmUpdate, VMS, VMK, RECOIL, POSE, FP, magOffset, gunParts, ik2, limb, mp };
})();
