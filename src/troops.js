// ---------- troops: third-person soldiers (bodies, faces, helmets, gear), per-soldier variants and distance LODs ----------
// Round 5. The body is one continuous skin: limbs, torso and head are lofted from rings, and the rings at the elbows,
// knees, hips and waist ride on the in-between joint bones that AN.joints() fills (17..23), so joints bend instead of
// showing gaps. Everything is authored in the rest pose in model space (rest rotations are all identity), then written
// in the space of the bone each ring or part moves with. Gear (plate carrier, pouches, helmet, boots, gloves) is rigid.
// Variants: four kits per team (headgear, face cover, eye protection, carrier layout, pads, pack), picked per soldier.
// LODs: 0 (close), 1 (mid), 2 (far), chosen by on-screen size and graphics tier (TP.mesh). Shadows use LOD 1 or 2.
// Original designs only; materials are the game's generated layers (texgen.js).
const TP = (() => {
  // ------------------------------------------------ tunables (one place)
  const TUNE = {
    // effective distance (metres at the default 62 degree view) where LOD 1 and LOD 2 take over, per tier: low, medium, high
    lod1: [9, 18, 26], lod2: [28, 48, 70], // the detailed body is kept further out (enemies read better at fighting range)
    shadowLod: 1, shadowFar: 12, // shadows never need the close mesh
    variants: 4,
    tintVar: 0.07, // per-soldier brightness spread of the whole kit
  };
  // rest-pose origin of every bone in model space; joint bones sit at their child's joint
  const O = [];
  AN.BONES.forEach(([, p, o], i) => { O[i] = p < 0 ? o.slice() : [O[p][0] + o[0], O[p][1] + o[1], O[p][2] + o[2]]; });
  for (const [j, , c] of AN.JOINTS) O[j] = O[c].slice();
  const JB = AN.JB;

  // team palettes: blue wears grey-blue and black, red wears sand and coyote; the camo layer carries the pattern
  const PAL = {
    blue: {
      camo: 'camoBlue', cloth: [[0.577, 0.601, 0.64], [0.499, 0.53, 0.577], [0.624, 0.64, 0.671], [0.546, 0.569, 0.608]],
      gear: [[0.34, 0.38, 0.43], [0.16, 0.17, 0.18], [0.42, 0.45, 0.48], [0.28, 0.32, 0.36]],
      helm: [[0.3, 0.33, 0.37], [0.17, 0.18, 0.19], [0.36, 0.38, 0.41], [0.24, 0.26, 0.28]],
      face: [[0.12, 0.12, 0.13], [0.16, 0.17, 0.18], [0.1, 0.1, 0.11], [0.2, 0.21, 0.23]],
      glove: [[0.14, 0.14, 0.15], [0.3, 0.31, 0.32], [0.12, 0.12, 0.12], [0.2, 0.21, 0.22]],
      boot: [[0.16, 0.15, 0.14], [0.12, 0.12, 0.12], [0.2, 0.19, 0.18], [0.14, 0.14, 0.14]],
    },
    red: {
      camo: 'camoTan', cloth: [[0.7, 0.679, 0.644], [0.672, 0.644, 0.588], [0.7, 0.7, 0.665], [0.644, 0.63, 0.574]],
      gear: [[0.62, 0.52, 0.37], [0.42, 0.42, 0.3], [0.68, 0.58, 0.42], [0.52, 0.45, 0.33]],
      helm: [[0.56, 0.48, 0.35], [0.38, 0.38, 0.28], [0.6, 0.52, 0.39], [0.48, 0.42, 0.31]],
      face: [[0.12, 0.12, 0.12], [0.36, 0.33, 0.26], [0.5, 0.44, 0.33], [0.13, 0.13, 0.12]],
      glove: [[0.5, 0.43, 0.32], [0.14, 0.14, 0.14], [0.42, 0.37, 0.28], [0.2, 0.19, 0.17]],
      boot: [[0.42, 0.34, 0.24], [0.3, 0.25, 0.19], [0.46, 0.38, 0.27], [0.18, 0.16, 0.14]],
    },
  };
  // kit per variant (same index for both teams, so each side has the same silhouettes to read)
  const KITS = [
    { helm: 'cover', face: 'bala', eyes: 'clear', carrier: 'plate', pouches: 3, knee: true, elbow: false, pack: false, radio: true, nvg: false, leg: false },
    { helm: 'paint', face: 'bala', eyes: 'smoke', carrier: 'rig', pouches: 4, knee: false, elbow: true, pack: false, radio: true, nvg: true, leg: false },
    { helm: 'cover', face: 'gaiter', eyes: 'goggles', carrier: 'plate', pouches: 3, knee: true, elbow: false, pack: true, radio: false, nvg: true, leg: false },
    { helm: 'paint', face: 'scarf', eyes: 'clear', carrier: 'plate', pouches: 4, knee: true, elbow: true, pack: false, radio: true, nvg: false, leg: true },
  ];

  // ------------------------------------------------ helpers
  // boxes are chamfered except on the far LOD, where every triangle counts and the edges are sub-pixel
  let farLod = false;
  const bbox = (b, x0, y0, z0, x1, y1, z1, c) => MD.bbox(b, x0, y0, z0, x1, y1, z1, farLod ? 0 : c);
  const nrm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; };
  const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dt3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // bone for the rigid parts that follow: geometry below is written in model rest space
  function on(b, bone) {
    if (b._on) b.pop();
    b.bone = bone; b.flags = 0; b.pushT(-O[bone][0], -O[bone][1], -O[bone][2]); b._on = true;
    return b;
  }
  function ell(b, x, y, z, rx, ry, rz, seg = 10, rings = 6) {
    b.push(M4.trs(new Float32Array(16), x, y, z, 0, 0, 0, rx, ry, rz)); b.sphere(1, seg, rings); b.pop(); return b;
  }
  // rounded pad: an ellipsoid squashed into a slab (knee and elbow pads, pouch fronts)
  const pad = (b, x, y, z, rx, ry, rz, seg = 8) => ell(b, x, y, z, rx, ry, rz, seg, 5);
  // tube along model-space points with a flat-ish section: done as a chain of boxes oriented along each segment
  function strap(b, pts, w, t) {
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], c = pts[k + 1], d = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], L = Math.hypot(d[0], d[1], d[2]);
      const yaw = Math.atan2(-d[0], -d[2]), pitch = Math.atan2(d[1], Math.hypot(d[0], d[2]));
      b.pushT((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2, yaw, pitch, 0);
      bbox(b, -w / 2, -t / 2, -L / 2 - t * 0.3, w / 2, t / 2, L / 2 + t * 0.3, Math.min(t * 0.4, 0.003));
      b.pop();
    }
  }
  // Skinned loft. rings: [{bone, pts: [[x,y,z] model space, seg+1 points, last = first], c: centre, ao, tint}]
  // Writes every ring in its own bone's space, so neighbouring rings on different bones stretch like skin.
  function loft(b, rings, o = {}) {
    const R = rings.length, C = rings[0].pts.length, us = b.uvS / b.tile;
    const N = [], T = [], H = [], U = [], V = [];
    // v along the loft (centre-line distance), u around each ring
    let along = 0;
    for (let r = 0; r < R; r++) {
      if (r) along += Math.hypot(rings[r].c[0] - rings[r - 1].c[0], rings[r].c[1] - rings[r - 1].c[1], rings[r].c[2] - rings[r - 1].c[2]);
      let around = 0; const ur = [];
      for (let s = 0; s < C; s++) { if (s) { const p = rings[r].pts[s], q = rings[r].pts[s - 1]; around += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); } ur.push(around); }
      U.push(ur); V.push(along);
    }
    for (let r = 0; r < R; r++) {
      const nr = [], tr = [], hr = [];
      for (let s = 0; s < C; s++) {
        const P = rings[r].pts;
        const sp = s === 0 ? C - 2 : s - 1, sn = s === C - 1 ? 1 : s + 1;
        const ta = [P[sn][0] - P[sp][0], P[sn][1] - P[sp][1], P[sn][2] - P[sp][2]];
        const rp = Math.max(0, r - 1), rn = Math.min(R - 1, r + 1);
        const la = [rings[rn].pts[s][0] - rings[rp].pts[s][0], rings[rn].pts[s][1] - rings[rp].pts[s][1], rings[rn].pts[s][2] - rings[rp].pts[s][2]];
        let n = crs(la, ta);
        if (Math.hypot(n[0], n[1], n[2]) < 1e-9) n = [P[s][0] - rings[r].c[0], P[s][1] - rings[r].c[1], P[s][2] - rings[r].c[2]];
        nrm(n);
        const out = [P[s][0] - rings[r].c[0], P[s][1] - rings[r].c[1], P[s][2] - rings[r].c[2]];
        if (dt3(n, out) < 0 && Math.hypot(out[0], out[1], out[2]) > 1e-5) { n[0] = -n[0]; n[1] = -n[1]; n[2] = -n[2]; }
        if (o.inward) { n[0] = -n[0]; n[1] = -n[1]; n[2] = -n[2]; }
        nrm(ta); const d = dt3(ta, n); ta[0] -= n[0] * d; ta[1] -= n[1] * d; ta[2] -= n[2] * d; nrm(ta);
        nr.push(n); tr.push(ta); hr.push(dt3(crs(n, ta), la) < 0 ? -1 : 1);
      }
      N.push(nr); T.push(tr); H.push(hr);
    }
    const i0 = b.nv, bone0 = b.bone, ao0 = b.ao, tc0 = b.tc.slice();
    for (let r = 0; r < R; r++) {
      const g = rings[r], ob = O[g.bone];
      b.bone = g.bone; b.ao = ao0 * (g.ao === undefined ? 1 : g.ao);
      if (g.tint) b.tint(g.tint);
      for (let s = 0; s < C; s++) {
        const p = g.pts[s], n = N[r][s], t = T[r][s];
        b.v(p[0] - ob[0], p[1] - ob[1], p[2] - ob[2], n[0], n[1], n[2], t[0], t[1], t[2], H[r][s], U[r][s] * us + b.uo, V[r] * us + b.vo);
      }
    }
    b.bone = bone0; b.ao = ao0; b.tc[0] = tc0[0]; b.tc[1] = tc0[1]; b.tc[2] = tc0[2];
    // winding: make the first quad face outward (rings may run either way along the loft)
    // (test on a middle quad: end rings may be shrunk to a point)
    const rm = Math.max(0, (R >> 1) - 1), sm = C >> 2;
    const p0 = rings[rm].pts[sm], p1 = rings[rm].pts[sm + 1], p2 = rings[rm + 1].pts[sm + 1];
    const gn = crs([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]);
    const flip = dt3(gn, N[rm][sm]) + dt3(gn, N[rm + 1][sm + 1]) < 0;
    for (let r = 0; r + 1 < R; r++) for (let s = 0; s + 1 < C; s++) {
      const a = i0 + r * C + s, c = a + 1, d = a + C, e = d + 1;
      if (flip) { b.tri(a, e, c); b.tri(a, d, e); } else { b.tri(a, c, e); b.tri(a, e, d); }
    }
    return b;
  }
  // vertical superellipse ring: centre (x, y, z), half width a, front depth f (toward -z), back depth k, power p,
  // optional wobble(angle) -> radial scale for cloth folds, and bump(x, side) -> extra outward offset at the front
  function vring(bone, x, y, z, a, f, k, seg, p = 2.2, wob, extra) {
    const pts = [];
    for (let s = 0; s <= seg; s++) {
      const ang = (s % seg) / seg * TAU, sa = Math.sin(ang), ca = Math.cos(ang);
      const ex = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / p), ez = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / p);
      const w = wob ? wob(ang) : 1;
      let px = x + a * ex * w, pz = z + (ez > 0 ? k : f) * ez * w;
      if (extra) { const e = extra(a * ex, ez); pz -= e; }
      pts.push([px, y, pz]);
    }
    return { bone, pts, c: [x, y, z] };
  }
  // fold pattern: a few soft ridges around the ring, varying with height so they do not line up
  const folds = (amp, y, n = 3, ph = 0) => ang => 1 + amp * (Math.sin(ang * n + y * 47 + ph) * 0.6 + Math.sin(ang * (n + 2) - y * 31 + ph * 1.7) * 0.4);
  // deterministic noise for per-ring variation
  const hsh = (a, b = 0) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };

  // ------------------------------------------------ body
  function build(team, vi, q) {
    const PL = PAL[team], K = KITS[vi % KITS.length], b = new GEO.Builder(false, q ? 4096 : 16384);
    farLod = q === 2;
    const pick = arr => arr[vi % arr.length];
    const cloth = pick(PL.cloth), gearC = pick(PL.gear), helmC = pick(PL.helm), faceC = pick(PL.face), gloveC = pick(PL.glove), bootC = pick(PL.boot);
    const S = q === 0 ? 1 : q === 1 ? 0.62 : 0.38; // segment scale
    const sg = n => Math.max(5, Math.round(n * S));
    const fine = q === 0, mid = q <= 1;
    const mat = (n, t, ao) => { b.flags = 0; b.mat(n, t || [1, 1, 1], ao === undefined ? 1 : ao); b.uv(0, 0, 1); return b; };
    const camo = (k = 1) => { mat(PL.camo, [cloth[0] * k * 0.88, cloth[1] * k * 0.88, cloth[2] * k * 0.88]); b.uv(0, 0, 2.6); return b; }; // smaller print than the texture's tile
    const gear = (k = 1) => mat('webbing', [gearC[0] * k, gearC[1] * k, gearC[2] * k]);
    const nylon = (k = 1) => mat('fabric', [gearC[0] * k * 1.15, gearC[1] * k * 1.15, gearC[2] * k * 1.15]);
    const poly = (k = 1) => mat('polymer', [0.17 * k, 0.17 * k, 0.18 * k]);
    const team1 = () => { b.mat('fabric', [0.9, 0.9, 0.9], 1); b.uv(0, 0, 1); b.flags = 1; };
    const dirt = (t, k) => [t[0] * k, t[1] * k * 0.97, t[2] * k * 0.92]; // darker and browner toward the ground

    // ---- legs: trousers from the boot tops to the hips, bending at knee and hip joint bones
    for (const side of [-1, 1]) {
      const th = side < 0 ? 11 : 14, sh = th + 1, kn = side < 0 ? JB.kneeL : JB.kneeR, hp = side < 0 ? JB.hipL : JB.hipR, x = side * 0.1;
      const seg = sg(14), rings = [];
      // y, bone, radius x, front, back, z offset, fold amplitude, ao
      const L = [ // loose combat trousers: wider than the leg inside them
        [0.15, sh, 0.052, 0.056, 0.058, 0.004, 0.02, 0.8], [0.2, sh, 0.066, 0.07, 0.072, 0.004, 0.06, 0.9], [0.25, sh, 0.066, 0.068, 0.072, 0.006, 0.05, 1],
        [0.33, sh, 0.063, 0.064, 0.074, 0.01, 0.035, 1], [0.41, sh, 0.064, 0.064, 0.068, 0.004, 0.045, 1], [0.48, kn, 0.068, 0.072, 0.064, -0.004, 0.06, 0.95],
        [0.54, th, 0.073, 0.073, 0.073, 0.0, 0.05, 1], [0.63, th, 0.081, 0.077, 0.081, 0.0, 0.035, 1], [0.73, th, 0.09, 0.086, 0.088, 0.002, 0.03, 1],
        [0.83, th, 0.096, 0.093, 0.096, 0.006, 0.02, 1], [0.89, hp, 0.098, 0.095, 0.102, 0.008, 0.015, 0.95], [0.95, 0, 0.094, 0.088, 0.098, 0.01, 0.01, 0.85],
      ];
      const use = q === 2 ? [0, 2, 5, 7, 9, 11] : q === 1 ? [0, 1, 3, 5, 6, 8, 10, 11] : L.map((_, i) => i);
      for (const i of use) {
        const [y, bone, a, f, k, z, fo, ao] = L[i];
        const r = vring(bone, x, y, z, a, f, k, seg, 2, mid ? folds(fo, y, 3, side) : null);
        r.ao = ao; r.tint = dirt(cloth, y < 0.3 ? 0.78 : y < 0.55 ? 0.9 : 1); rings.push(r);
      }
      camo(); loft(b, rings);
      // cargo pocket on the outer thigh, with its flap
      on(b, th); camo(0.94);
      bbox(b, x + side * 0.074, 0.6, -0.055, x + side * 0.106, 0.76, 0.045, 0.014);
      if (fine) { camo(0.86); bbox(b, x + side * 0.078, 0.735, -0.06, x + side * 0.11, 0.77, 0.05, 0.008); }
      // knee pads ride on the shin so they cover the knee as it bends
      if (K.knee) {
        on(b, sh); mat('polymer', [gearC[0] * 0.55, gearC[1] * 0.55, gearC[2] * 0.55]);
        pad(b, x, 0.5, -0.072, 0.062, 0.07, 0.026, sg(10));
        if (mid) { gear(0.8); bbox(b, x - 0.064, 0.445, -0.05, x + 0.064, 0.465, 0.07, 0.006); bbox(b, x - 0.064, 0.545, -0.05, x + 0.064, 0.565, 0.07, 0.006); }
      }
      if (K.leg && side > 0) { // drop-leg holster on the right thigh
        on(b, th); poly(0.8); bbox(b, x + 0.065, 0.56, -0.07, x + 0.11, 0.74, 0.04, 0.012);
        mat('polymer', [0.09, 0.09, 0.09]); bbox(b, x + 0.07, 0.72, -0.05, x + 0.105, 0.8, 0.02, 0.008);
        if (mid) { gear(0.8); bbox(b, x - 0.09, 0.6, -0.085, x + 0.09, 0.625, 0.09, 0.005); }
      }
      // ---- boot (foot bone; authored relative to the ankle, sole at -0.075)
      b._on && b.pop(); b._on = false; b.bone = side < 0 ? 13 : 16; b.flags = 0;
      mat('rubber', [0.09, 0.09, 0.09]);
      bbox(b, -0.052, -0.078, -0.2, 0.052, -0.056, 0.072, 0.01);
      if (fine) bbox(b, -0.05, -0.078, 0.02, 0.05, -0.05, 0.074, 0.01); // heel block
      mat('fabric', bootC);
      bbox(b, -0.049, -0.058, -0.17, 0.049, 0.0, 0.066, fine ? 0.024 : 0.016);
      b.pushT(0, -0.01, 0.0); b.lathe([[0.056, 0], [0.058, 0.08], [0.06, 0.15]], sg(12), {}); b.pop(); // shaft
      mat('leather', [Math.min(1, bootC[0] * 2.4), Math.min(1, bootC[1] * 2.4), Math.min(1, bootC[2] * 2.4)]);
      ell(b, 0, -0.04, -0.165, 0.049, 0.031, 0.046, sg(10), fine ? 5 : 4); // toe cap
      bbox(b, -0.05, -0.058, 0.03, 0.05, -0.01, 0.07, 0.012); // heel counter
      if (fine) {
        mat('fabric', [bootC[0] * 0.8, bootC[1] * 0.8, bootC[2] * 0.8]); bbox(b, -0.02, -0.006, -0.12, 0.02, 0.05, -0.04, 0.008); // tongue and laces
        mat('rubber', [0.06, 0.06, 0.06]); for (let k = 0; k < 4; k++) bbox(b, -0.022, 0.0 + k * 0.03 - 0.035, -0.058 - k * 0.006 - 0.04 * (k < 2 ? 1 : 0), 0.022, 0.006 + k * 0.03 - 0.035, -0.05 - k * 0.006 - 0.04 * (k < 2 ? 1 : 0), 0.002);
      }
    }

    // ---- torso: one shirt from the crotch to the neck (pelvis, waist joint, spine, chest)
    {
      const seg = sg(20), rings = [];
      const T = [ // y, bone, half width, front, back, z, ao
        [0.82, 0, 0.11, 0.07, 0.08, 0.01, 0.7], [0.88, 0, 0.165, 0.1, 0.118, 0.012, 0.85], [0.95, 0, 0.175, 0.105, 0.118, 0.01, 1],
        [1.02, 0, 0.165, 0.1, 0.1, 0.004, 1], [1.07, JB.waist, 0.152, 0.098, 0.096, 0.0, 1], [1.13, 1, 0.156, 0.104, 0.1, 0.0, 1],
        [1.21, 1, 0.166, 0.112, 0.106, 0.0, 1], [1.29, 2, 0.178, 0.12, 0.112, 0.0, 1], [1.37, 2, 0.186, 0.124, 0.114, 0.0, 1],
        [1.44, 2, 0.184, 0.11, 0.11, 0.004, 1], [1.49, 2, 0.15, 0.08, 0.09, 0.01, 0.95], [1.525, 2, 0.08, 0.06, 0.066, 0.012, 0.9],
      ];
      const use = q === 2 ? [0, 2, 3, 4, 6, 8, 10, 11] : q === 1 ? [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11] : T.map((_, i) => i);
      for (const i of use) {
        const [y, bone, a, f, k, z, ao] = T[i];
        const r = vring(bone, 0, y, z, a, f, k, seg, 2.5, mid ? folds(y < 1.05 ? 0.012 : 0.02, y, 4) : null);
        r.ao = ao; rings.push(r);
      }
      // shirt (a touch darker, another garment) above the belt, trousers below it; the belt hides the seam
      camo(0.9); loft(b, rings.filter(r => r.c[1] >= 1.019));
      camo(); loft(b, rings.filter(r => r.c[1] <= 1.021));
    }
    // ---- arms: sleeves from the glove cuffs to the shoulders, bending at the elbow joint bones
    for (const side of [-1, 1]) {
      const ua = side < 0 ? 5 : 8, fa = ua + 1, hb = ua + 2, el = side < 0 ? JB.elbowL : JB.elbowR, x = side * 0.18;
      const seg = sg(12), rings = [];
      const A = [ // y, bone, r x, front, back, fold, ao
        [0.885, fa, 0.036, 0.034, 0.036, 0.0, 0.8], [0.93, fa, 0.045, 0.043, 0.046, 0.06, 0.9], [0.99, fa, 0.046, 0.044, 0.047, 0.05, 1],
        [1.06, fa, 0.05, 0.048, 0.05, 0.04, 1], [1.115, fa, 0.053, 0.05, 0.053, 0.05, 1], [1.155, el, 0.054, 0.056, 0.05, 0.07, 0.92],
        [1.2, ua, 0.056, 0.056, 0.056, 0.05, 1], [1.28, ua, 0.059, 0.058, 0.06, 0.03, 1], [1.36, ua, 0.063, 0.062, 0.064, 0.02, 1],
        [1.44, ua, 0.066, 0.064, 0.066, 0.015, 1], [1.5, ua, 0.05, 0.05, 0.052, 0.0, 0.9],
      ];
      const use = q === 2 ? [0, 2, 5, 7, 10] : q === 1 ? [0, 1, 3, 5, 6, 8, 9, 10] : A.map((_, i) => i);
      for (const i of use) {
        const [y, bone, a, f, k, fo, ao] = A[i];
        const r = vring(bone, x, y, 0, a * 1.07, f * 1.07, k * 1.07, seg, 2, mid ? folds(fo, y, 3, side * 2) : null); r.ao = ao; rings.push(r);
      }
      camo(); loft(b, rings);
      // shoulder (deltoid) rides with the upper arm so the top of the sleeve never opens
      on(b, ua); camo(); ell(b, x - side * 0.006, 1.435, 0.004, 0.062, 0.062, 0.064, sg(12), fine ? 7 : 5);
      // armband in team colour, and a velcro patch above it
      team1(); b.pushT(x, 1.29, 0); b.lathe([[0.0615, 0], [0.063, 0.03], [0.0615, 0.06]], sg(12), {}); b.pop();
      if (fine) { mat('fabric', [gearC[0] * 0.8, gearC[1] * 0.8, gearC[2] * 0.8]); bbox(b, x + side * 0.05, 1.37, -0.03, x + side * 0.068, 1.42, 0.03, 0.004); }
      if (K.elbow) { on(b, fa); mat('polymer', [gearC[0] * 0.55, gearC[1] * 0.55, gearC[2] * 0.55]); pad(b, x, 1.13, 0.048, 0.046, 0.05, 0.02, sg(8)); }
      // ---- glove (hand bone: fingers along -y, palm toward +z, thumb on the -x side of the right hand)
      glove(b, hb, side, gloveC, q);
    }

    // ---- neck and head
    on(b, 3); mat('fabric', faceC);
    b.pushT(0, 1.47, 0.008); b.lathe([[0.06, 0], [0.058, 0.07], [0.056, 0.14]], sg(12), {}); b.pop();
    head(b, K, faceC, q);
    helmet(b, K, helmC, gearC, q, PL.camo, cloth);

    // ---- plate carrier or chest rig (chest bone), belt (pelvis)
    carrier(b, K, gearC, q, team1, gear, nylon, poly);
    belt(b, K, gearC, q, gear, poly);
    if (b._on) { b.pop(); b._on = false; }
    return b;
  }

  // ------------------------------------------------ glove
  function glove(b, hb, side, c, q) {
    const t = -side;
    if (b._on) { b.pop(); b._on = false; }
    b.bone = hb; b.flags = 0;
    const back = [c[0] * 1.15, c[1] * 1.15, c[2] * 1.15];
    b.mat('fabric', back).uv(0, 0, 3);
    bbox(b, -0.041, -0.09, -0.02, 0.041, 0.006, 0.0, 0.012);
    b.mat('leather', [Math.min(1, c[0] * 2.2), Math.min(1, c[1] * 2.2), Math.min(1, c[2] * 2.2)]);
    bbox(b, -0.04, -0.092, -0.004, 0.04, 0.008, 0.021, 0.011);
    // cuff
    b.mat('fabric', [c[0] * 0.8, c[1] * 0.8, c[2] * 0.8]); bbox(b, -0.044, -0.008, -0.024, 0.044, 0.03, 0.025, 0.01);
    if (q === 2) { bbox(b, -0.039, -0.13, -0.008, 0.038, -0.086, 0.046, 0.012); b.uv(0, 0, 1); return; }
    // fingers wrapped around a grip: a straight segment out of the knuckle and a curled one toward the palm
    b.mat('fabric', back);
    for (let k = 0; k < 4; k++) {
      const x = (k - 1.5) * 0.0195 * t, w = 0.0088, len = [0.034, 0.041, 0.044, 0.04][k];
      bbox(b, x - w, -0.092 - len * 0.55, -0.014, x + w, -0.086, 0.01, 0.006);
      bbox(b, x - w * 0.9, -0.092 - len * 0.6, 0.006, x + w * 0.9, -0.092 - len * 0.3, 0.036, 0.005);
    }
    if (q === 0) { b.mat('rubber', [0.1, 0.1, 0.1]); bbox(b, -0.037, -0.09, -0.027, 0.037, -0.066, -0.016, 0.005); }
    b.mat('leather', [Math.min(1, c[0] * 2.2), Math.min(1, c[1] * 2.2), Math.min(1, c[2] * 2.2)]);
    bbox(b, t * 0.034, -0.07, -0.002, t * 0.057, -0.02, 0.03, 0.008);
    bbox(b, t * 0.036, -0.1, 0.012, t * 0.052, -0.062, 0.04, 0.007);
    b.uv(0, 0, 1);
  }

  // ------------------------------------------------ head: a covered head (balaclava, gaiter or scarf) with eye protection
  function head(b, K, faceC, q) {
    const seg = q === 0 ? 18 : q === 1 ? 12 : 8, hy = O[4][1], rings = [];
    // y (from the head joint), half width, front, back, z
    const H = [
      [-0.045, 0.056, 0.058, 0.058, 0.01], [-0.005, 0.064, 0.075, 0.064, 0.0], [0.03, 0.071, 0.098, 0.078, -0.004], [0.065, 0.078, 0.104, 0.09, -0.004],
      [0.1, 0.081, 0.102, 0.098, -0.002], [0.14, 0.081, 0.098, 0.102, 0.0], [0.18, 0.074, 0.086, 0.096, 0.004], [0.215, 0.055, 0.06, 0.07, 0.006], [0.237, 0.012, 0.012, 0.014, 0.006],
    ];
    const use = q === 2 ? [0, 2, 4, 6, 8] : H.map((_, i) => i);
    // nose and brow under the fabric: a soft ridge down the middle of the face
    const nose = y => (y > 0.03 && y < 0.11 ? 0.016 * Math.sin(PI * (y - 0.03) / 0.08) : 0) + (y > 0.115 && y < 0.15 ? 0.006 : 0);
    for (const i of use) {
      const [y, a, f, k, z] = H[i], n = nose(y);
      rings.push(vring(4, 0, hy + y, z, a, f, k, seg, 2.3, null, n ? (x, ez) => ez < 0 ? n * Math.exp(-((x / 0.018) ** 2)) * -ez : 0 : null));
    }
    b.flags = 0; b.mat('fabric', faceC).uv(0, 0, 1);
    loft(b, rings);
    on(b, 4);
    if (q <= 1 && K.face !== 'bala') {
      // gaiter or scarf over the lower face: a second, looser layer in another colour
      const sc = K.face === 'scarf' ? [faceC[0] * 0.9 + 0.25, faceC[1] * 0.85 + 0.22, faceC[2] * 0.8 + 0.18] : [faceC[0] * 0.8, faceC[1] * 0.8, faceC[2] * 0.8];
      b.mat(K.face === 'scarf' ? 'bag' : 'fabric', sc);
      const R2 = [];
      for (const [y, a, f, k, z] of [[-0.09, 0.075, 0.07, 0.072, 0.01], [-0.04, 0.074, 0.08, 0.07, 0.0], [0.0, 0.074, 0.088, 0.074, -0.002], [0.04, 0.078, 0.108, 0.084, -0.004], [0.078, 0.084, 0.112, 0.094, -0.004]])
        R2.push(vring(y < -0.03 ? 3 : 4, 0, hy + y, z, a * (K.face === 'scarf' ? 1.12 : 1.04), f * (K.face === 'scarf' ? 1.1 : 1.03), k * (K.face === 'scarf' ? 1.12 : 1.04), seg, 2.2, q === 0 ? folds(K.face === 'scarf' ? 0.07 : 0.025, y, 5) : null));
      loft(b, R2);
      on(b, 4);
      if (K.face === 'scarf' && q === 0) { // knot and loose end at the back of the neck
        ell(b, 0.02, hy - 0.06, 0.085, 0.03, 0.022, 0.02, 8, 5);
        b.pushT(0.03, hy - 0.07, 0.1, 0, 0.2, 0.1); bbox(b, -0.022, -0.1, -0.008, 0.022, 0.0, 0.008, 0.006); b.pop();
      }
    }
    // eye protection
    const ey = hy + 0.098;
    if (K.eyes === 'goggles') {
      b.mat('polymer', [0.1, 0.1, 0.11]);
      b.pushT(0, ey - 0.024, -0.004); b.lathe([[0.104, 0], [0.108, 0.05]], q === 0 ? 16 : 10, { a0: PI * 0.17, a1: PI * 0.83 }); b.pop();
      b.mat('glass', [1, 1, 1]); b.pushT(0, ey - 0.016, -0.004); b.lathe([[0.1105, 0], [0.1105, 0.034]], q === 0 ? 14 : 8, { a0: PI * 0.22, a1: PI * 0.78 }); b.pop();
      b.mat('webbing', [0.12, 0.12, 0.12]); b.pushT(0, ey - 0.005, 0.0); b.lathe([[0.096, 0], [0.098, 0.02]], q === 0 ? 14 : 8, { a0: -PI * 0.22, a1: PI * 0.22 }); b.pop();
      b.pushT(0, ey - 0.005, 0.0); b.lathe([[0.096, 0], [0.098, 0.02]], q === 0 ? 14 : 8, { a0: PI * 0.78, a1: PI * 1.22 }); b.pop();
    } else {
      // wraparound glasses: a lens band across the face and a thin frame over it, arms back to the ears
      b.mat('glass', K.eyes === 'smoke' ? [0.35, 0.33, 0.3] : [0.75, 0.72, 0.6]);
      b.pushT(0, ey - 0.018, -0.006); b.lathe([[0.1075, 0], [0.111, 0.018], [0.109, 0.034]], q === 0 ? 14 : 8, { a0: PI * 0.24, a1: PI * 0.76 }); b.pop();
      b.mat('polymer', [0.08, 0.08, 0.085]);
      b.pushT(0, ey + 0.014, -0.006); b.lathe([[0.1105, 0], [0.111, 0.006]], q === 0 ? 14 : 8, { a0: PI * 0.24, a1: PI * 0.76 }); b.pop();
      if (q === 0) for (const s of [-1, 1]) bbox(b, s * 0.082, ey + 0.004, -0.05, s * 0.088, ey + 0.012, 0.05, 0.002);
    }
  }

  // ------------------------------------------------ helmet: high-cut shell, cover or paint, rails, mount, counterweight, headset, chin strap
  function helmet(b, K, helmC, gearC, q, camoN, cloth) {
    const hy = O[4][1], seg = q === 0 ? 20 : q === 1 ? 14 : 9;
    b.push(M4.trs(new Float32Array(16), 0, hy + 0.117, 0.006, 0, 0.2, 0));
    const covered = K.helm === 'cover';
    if (covered) b.mat(camoN, [cloth[0] * 0.84, cloth[1] * 0.84, cloth[2] * 0.84]).uv(0, 0, 2.6);
    else b.mat('helmet', helmC).uv(0, 0, 1);
    const shell = q === 2 ? [[0.13, -0.02], [0.128, 0.04], [0.08, 0.112], [0.0005, 0.13]] : [[0.132, -0.012], [0.135, 0.012], [0.131, 0.045], [0.113, 0.086], [0.077, 0.116], [0.032, 0.129], [0.0005, 0.132]];
    b.lathe(shell, seg, {});
    // high cut: the shell comes lower at the back and over the brow, and stays above the ears
    b.lathe([[0.127, -0.05], [0.13, -0.03], [0.132, -0.012]], Math.max(4, seg >> 2), { a0: PI * 1.15, a1: PI * 1.85 }); // back (lathe angles run from +x toward -z: front 0.5, back 1.5)
    b.lathe([[0.129, -0.03], [0.132, -0.012]], Math.max(3, seg >> 3), { a0: PI * 0.38, a1: PI * 0.62 }); // brow
    b.uv(0, 0, 1);
    if (covered && q === 0) { // cover seams and loose fabric at the rim
      b.mat('webbing', [gearC[0] * 0.8, gearC[1] * 0.8, gearC[2] * 0.8]);
      b.lathe([[0.1335, 0.03], [0.1345, 0.036]], seg, {});
    }
    if (q <= 1) {
      b.mat('polymer', [0.13, 0.13, 0.14]);
      b.lathe([[0.1225, -0.05], [0.1295, -0.05]], Math.max(6, seg >> 1), { a0: PI * 1.15, a1: PI * 1.85 }); // rim edge
      for (const s of [-1, 1]) bbox(b, s * 0.128, -0.008, -0.07, s * 0.142, 0.018, 0.07, 0.003); // side rails
      if (K.nvg) { bbox(b, -0.028, 0.02, -0.15, 0.028, 0.064, -0.122, 0.006); if (q === 0) { b.mat('gunmetal', [0.2, 0.2, 0.21]); bbox(b, -0.018, 0.0, -0.162, 0.018, 0.03, -0.146, 0.004); } }
      // counterweight or battery pouch on the back
      b.mat('webbing', gearC); bbox(b, -0.05, 0.005, 0.118, 0.05, 0.06, 0.145, 0.012);
      // helmet camera on the left rail, with its recording light (this game is about these cameras)
      if (q === 0) {
        b.mat('polymer', [0.15, 0.15, 0.16]); b.pushT(-0.152, 0.008, -0.01, 0, -PI / 2, 0); b.lathe([[0.016, 0], [0.016, 0.06]], 10, { capTop: true, capBot: true }); b.pop();
        b.mat('glass'); b.pushT(-0.152, 0.008, -0.07, 0, -PI / 2, 0); b.lathe([[0.012, 0], [0.012, 0.004]], 10, { capTop: true }); b.pop();
        b.mat('lamp', [1, 0.12, 0.08]); b.em = 90; bbox(b, -0.158, 0.024, -0.05, -0.147, 0.028, -0.042, 0.001); b.em = 0;
      }
      b.flags = 1; b.mat('fabric', [0.9, 0.9, 0.9]); bbox(b, -0.022, 0.118, 0.02, 0.022, 0.128, 0.06, 0.003); b.flags = 0; // team marker on top
    }
    b.pop();
    // headset cups over the ears, under the cut, and a mic boom
    if (q <= 1) {
      b.mat('polymer', [0.11, 0.11, 0.12]);
      for (const s of [-1, 1]) { b.pushT(s * 0.079, hy + 0.072, 0.008, 0, 0, -s * PI / 2); b.lathe([[0.036, 0], [0.038, 0.012], [0.032, 0.03]], q === 0 ? 12 : 8, { capTop: true }); b.pop(); }
      if (q === 0) { b.mat('rubber', [0.1, 0.1, 0.1]); b.tube([[0.1, hy + 0.055, -0.012], [0.092, hy + 0.03, -0.07], [0.04, hy + 0.012, -0.11]], 0.0035, 5); }
      // chin strap from the shell to under the jaw
      b.mat('webbing', [0.13, 0.13, 0.13]);
      for (const s of [-1, 1]) strap(b, [[s * 0.098, hy + 0.08, 0.035], [s * 0.078, hy + 0.0, 0.0], [s * 0.04, hy - 0.035, -0.045], [0, hy - 0.042, -0.06]], 0.016, 0.004);
    }
  }

  // ------------------------------------------------ plate carrier / chest rig
  function carrier(b, K, gC, q, team1, gear, nylon, poly) {
    on(b, 2);
    const fine = q === 0, mid = q <= 1;
    if (K.carrier === 'plate') {
      gear(); bbox(b, -0.152, 1.13, -0.167, 0.152, 1.425, -0.116, mid ? 0.022 : 0.03); // front plate bag
      bbox(b, -0.155, 1.13, 0.108, 0.155, 1.44, 0.158, mid ? 0.022 : 0.03); // back plate bag
      // cummerbund around the sides, with its elastic panels
      for (const s of [-1, 1]) { gear(0.9); bbox(b, s * 0.145, 1.12, -0.13, s * 0.198, 1.3, 0.12, 0.02); }
      // shoulder straps over the top
      if (mid) for (const s of [-1, 1]) { gear(0.95); strap(b, [[s * 0.1, 1.42, -0.15], [s * 0.11, 1.5, -0.07], [s * 0.115, 1.52, 0.02], [s * 0.11, 1.48, 0.12], [s * 0.1, 1.43, 0.15]], 0.055, 0.014); }
      if (fine) for (const s of [-1, 1]) { mat2(b, 'polymer', [0.1, 0.1, 0.1]); bbox(b, s * 0.09, 1.405, -0.172, s * 0.125, 1.425, -0.15, 0.003); } // quick-release buckles
    } else {
      // chest rig: a lighter panel lower on the chest, X straps over the back
      gear(); bbox(b, -0.165, 1.07, -0.17, 0.165, 1.26, -0.112, 0.022);
      if (mid) for (const s of [-1, 1]) {
        gear(0.9); strap(b, [[s * 0.12, 1.25, -0.15], [s * 0.115, 1.42, -0.12], [s * 0.11, 1.51, -0.01], [-s * 0.02, 1.38, 0.125], [-s * 0.15, 1.15, 0.12]], 0.04, 0.01);
        bbox(b, s * 0.15, 1.12, -0.13, s * 0.18, 1.2, 0.11, 0.008); // side strap
      }
      if (fine) { gear(0.85); bbox(b, -0.11, 1.18, 0.11, 0.11, 1.42, 0.155, 0.02); } // hydration carrier on the back
    }
    // magazine pouches with flaps and bungee retention
    const n = K.pouches, y0 = K.carrier === 'plate' ? 1.16 : 1.1, z0 = K.carrier === 'plate' ? -0.165 : -0.168;
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * (n === 4 ? 0.074 : 0.088), w = n === 4 ? 0.033 : 0.038;
      gear(0.94 - (i % 2) * 0.04); bbox(b, x - w, y0, z0 - 0.052, x + w, y0 + 0.12, z0 + 0.004, mid ? 0.012 : 0.016);
      if (mid) { gear(0.8); bbox(b, x - w - 0.002, y0 + 0.104, z0 - 0.057, x + w + 0.002, y0 + 0.13, z0 + 0.002, 0.006); }
      if (fine) { mat2(b, 'polymer', [0.08, 0.08, 0.08]); bbox(b, x - 0.007, y0 + 0.07, z0 - 0.058, x + 0.007, y0 + 0.11, z0 - 0.05, 0.003); }
    }
    if (K.carrier === 'plate' && mid) { // admin pouch above the magazines, team patch on it
      gear(0.86); bbox(b, -0.105, 1.295, -0.188, 0.105, 1.39, -0.162, 0.01);
      team1(); bbox(b, -0.09, 1.34, -0.192, -0.04, 1.375, -0.186, 0.003);
      // chest camera on the admin pouch
      poly(); bbox(b, 0.045, 1.33, -0.214, 0.095, 1.385, -0.186, 0.007);
      if (fine) { b.flags = 0; b.mat('glass'); b.pushT(0.07, 1.358, -0.212, 0, -PI / 2, 0); b.lathe([[0.011, 0], [0.011, 0.01]], 10, { capTop: true }); b.pop(); b.mat('lamp', [1, 0.15, 0.1]); b.em = 70; bbox(b, 0.083, 1.375, -0.216, 0.09, 1.381, -0.212, 0.001); b.em = 0; }
    }
    // radio on the back left with its antenna, team patch on the back
    if (K.radio && mid) {
      poly(); bbox(b, -0.13, 1.2, 0.15, -0.055, 1.36, 0.2, 0.012);
      mat2(b, 'rubber', [0.1, 0.1, 0.1]); b.pushT(-0.08, 1.36, 0.18); b.lathe([[0.004, 0], [0.003, 0.24], [0.002, 0.3]], 5, {}); b.pop();
    }
    team1(); bbox(b, -0.05, 1.37, 0.155, 0.05, 1.41, 0.162, 0.003);
    if (fine && K.carrier === 'plate') { gear(0.75); bbox(b, -0.03, 1.42, 0.13, 0.03, 1.45, 0.17, 0.006); } // drag handle
    if (K.pack && mid) { // small assault pack
      nylon(0.85); bbox(b, -0.14, 1.06, 0.15, 0.14, 1.42, 0.27, 0.04);
      if (fine) { nylon(0.7); bbox(b, -0.11, 1.1, 0.262, 0.11, 1.26, 0.29, 0.02); for (const s of [-1, 1]) bbox(b, s * 0.13, 1.1, 0.16, s * 0.15, 1.4, 0.24, 0.006); }
    }
  }
  function mat2(b, n, t) { b.flags = 0; b.mat(n, t); b.uv(0, 0, 1); return b; }

  // ------------------------------------------------ belt with pouches and holster (pelvis)
  function belt(b, K, gC, q, gear, poly) {
    on(b, 0);
    const mid = q <= 1, seg = q === 0 ? 20 : q === 1 ? 14 : 8;
    gear(0.82);
    loft(b, [vring(0, 0, 0.985, 0.006, 0.18, 0.112, 0.125, seg, 2.5), vring(0, 0, 1.045, 0.004, 0.172, 0.108, 0.112, seg, 2.5)]);
    on(b, 0);
    if (mid) { mat2(b, 'gunmetal', [0.3, 0.3, 0.31]); bbox(b, -0.028, 0.995, -0.122, 0.028, 1.038, -0.108, 0.004); } // buckle
    if (!K.leg) { poly(); bbox(b, 0.168, 0.82, -0.035, 0.212, 1.035, 0.085, 0.012); mat2(b, 'polymer', [0.1, 0.1, 0.1]); bbox(b, 0.172, 1.0, -0.025, 0.208, 1.07, 0.06, 0.01); } // holster
    gear(); bbox(b, -0.16, 0.9, 0.11, -0.05, 1.04, 0.168, 0.016); // dump pouch
    if (mid) { gear(0.92); bbox(b, -0.212, 0.93, -0.05, -0.168, 1.04, 0.05, 0.012); bbox(b, 0.02, 0.94, 0.112, 0.13, 1.04, 0.16, 0.014); } // utility, medical
  }

  // ------------------------------------------------ build all, choose per soldier
  const MESH = { blue: [], red: [] };
  let ready = false;
  function buildAll() {
    if (ready) return MESH;
    for (const t of ['blue', 'red']) {
      MESH[t] = [];
      for (let v = 0; v < TUNE.variants; v++) MESH[t].push([0, 1, 2].map(q => build(t, v, q).toMesh()));
    }
    ready = true;
    return MESH;
  }
  // stable per-soldier choice (by name, so a soldier keeps its kit through respawns and the killcam ghost matches)
  const VARC = new Map(), TINT = new Map();
  function variantOf(so) {
    const key = so.name || '';
    let v = VARC.get(key);
    if (v === undefined) { let h = 7; for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0; v = h % TUNE.variants; VARC.set(key, v); }
    return v;
  }
  function tintOf(so) {
    const key = so.name || '';
    let t = TINT.get(key);
    if (!t) { const h = hsh(key.length, key.charCodeAt(0) || 1), k = 1 - TUNE.tintVar + h * TUNE.tintVar * 2; t = new Float32Array([k, k * (0.99 + hsh(h) * 0.02), k * (0.98 + hsh(h, 2) * 0.03), 1]); TINT.set(key, t); }
    return t;
  }
  // mesh for one soldier seen from eye with vertical field of view fov; lod forced with q
  function mesh(so, eye, fov, q) {
    const team = so.team === 'red' ? 'red' : 'blue', set = MESH[team][variantOf(so)];
    if (q === undefined) {
      const d = Math.hypot(so.pos[0] - eye[0], so.pos[1] + 1 - eye[1], so.pos[2] - eye[2]) * Math.tan((fov || 62 * DEG) / 2) / Math.tan(31 * DEG);
      const t = GFX.tier();
      q = d < TUNE.lod1[t] ? 0 : d < TUNE.lod2[t] ? 1 : 2;
    }
    return set[q];
  }
  // shadows: the mid mesh near the camera, the far one beyond shadowFar metres
  const shadowMesh = (so, eye) => mesh(so, null, 0, eye && Math.hypot(so.pos[0] - eye[0], so.pos[2] - eye[2]) > TUNE.shadowFar ? 2 : TUNE.shadowLod);
  // ------------------------------------------------ bodies left behind
  // A soldier who respawns leaves its body where it fell (a copy of its last ragdoll pose). Bodies last BODY.life
  // seconds of match time, then sink into the ground over the last BODY.sink seconds; at most BODY.max are kept.
  const BODY = { life: 40, sink: 3, max: 8 };
  const bodies = [];
  function keepBody(so) {
    if (typeof MT === 'undefined') return;
    const m = new Float32Array(so.pose.m);
    bodies.push({ m, d: new Float32Array(m.length), team: so.team, name: so.name, pos: [m[12], m[13] - 0.9, m[14]], t0: MT.time });
    if (bodies.length > BODY.max) bodies.shift();
  }
  function drawBodies(shadow, eye) {
    if (!ready || !bodies.length || typeof MT === 'undefined') return;
    for (let i = bodies.length - 1; i >= 0; i--) {
      const o = bodies[i], age = MT.time - o.t0;
      if (age < 0 || age > BODY.life) { bodies.splice(i, 1); continue; }
      const sink = Math.max(0, age - (BODY.life - BODY.sink)) / BODY.sink * 0.45;
      let m = o.m;
      if (sink > 0) { o.d.set(o.m); for (let k = 0; k < 24; k++) o.d[k * 16 + 13] -= sink; m = o.d; }
      if (shadow) { if (Math.abs(o.pos[0] - eye[0]) < 30 && Math.abs(o.pos[2] - eye[2]) < 30) GFX.shadowSkin(shadowMesh(o, eye), m); continue; }
      if (!GFX.sphereVisible(o.pos[0], o.pos[1] + 0.3, o.pos[2], 1.3)) continue;
      GFX.drawSkin(mesh(o, GFX.cam.eye, GFX.cam.fov), m, { team: MD.TEAM[o.team], tint: tintOf(o) });
    }
  }
  if (typeof EV !== 'undefined') EV.on('matchStart', () => { bodies.length = 0; });
  return { TUNE, BODY, KITS, PAL, O, build, buildAll, mesh, shadowMesh, variantOf, tintOf, keepBody, drawBodies, bodies, get ready() { return ready; } };
})();
