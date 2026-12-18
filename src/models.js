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
  // weapon finishes: receiver, furniture, steel parts: [material, tint, painted coating over metal]. Tints keep the linear
  // albedos plausible: black anodizing ~0.03, flat dark earth paint ~0.25, olive drab ~0.1
  const FIN = {
    black: { rec: ['anodized', [0.6, 0.6, 0.64]], furn: ['polymer', [0.9, 0.9, 0.93]], steel: ['gunmetal', [0.55, 0.55, 0.57]] },
    tan: { rec: ['helmet', [0.66, 0.55, 0.4], 1], furn: ['helmet', [0.62, 0.52, 0.37]], steel: ['gunmetal', [0.5, 0.5, 0.52]] },
    olive: { rec: ['gunmetal', [0.42, 0.42, 0.43]], furn: ['helmet', [0.3, 0.32, 0.21]], steel: ['gunmetal', [0.5, 0.5, 0.52]] },
    ak: { rec: ['gunmetal', [0.3, 0.3, 0.32]], furn: ['wood', [0.56, 0.29, 0.14]], steel: ['gunmetal', [0.44, 0.44, 0.46]] }, // blued steel and laminated wood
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
      // wear channel (wearOn builders only): chamfers are edges, the corner facets wear most
      const w0 = b.we, nz = (n[0] ? 1 : 0) + (n[1] ? 1 : 0) + (n[2] ? 1 : 0);
      if (b.edge !== undefined && nz > 1) b.we = Math.max(w0, b.edge * (nz > 2 ? 1 : 0.82));
      b.face(F.map(p => [p[0] + C[0], p[1] + C[1], p[2] + C[2]]), n, U, V);
      b.we = w0;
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

  // ------------------------------------------------ wear channel and smooth, bevelled primitives (round 5, first-person detail)
  // Weapons and gloves carry two more numbers per vertex in the lightmap-uv slot that object meshes leave empty:
  // x edge wear (a coating wears through to bare metal on edges and corners; 1 = bare metal) and y handling (polish and
  // grease where hands hold it). The object shader reads them when flag bit 2 is set (gfx.js FS_OBJ, "guns-agent hook");
  // flag bit 3 marks a painted coating over metal. b.edge: wear of chamfers and bevel rims, b.we: of plain faces, b.gr: handling.
  // LO: building the lighter copy of each weapon that third-person soldiers and shadows use (no bevels, half the
  // segments, no screws, slots, rail teeth or grip texture); first person always gets the full one
  let LO = false;
  function wearOn(b, edge = 0.8) {
    const v0 = b.v;
    b.edge = edge; b.we = 0; b.gr = 0;
    b.v = function (x, y, z, nx, ny, nz, tx, ty, tz, tw, u, v) {
      const i = v0.call(this, x, y, z, nx, ny, nz, tx, ty, tz, tw, u, v);
      this.u16[i * 20 + 14] = Math.round(clamp(this.we, 0, 1) * 65535); this.u16[i * 20 + 15] = Math.round(clamp(this.gr, 0, 1) * 65535);
      this.u8[i * 40 + 34] |= 4;
      return i;
    };
    return b;
  }
  // edge wear of lathe rings after the fact: ring k of a lathe whose first vertex is i0 (null leaves a ring as it is)
  function ringWear(b, i0, seg, w) {
    for (let k = 0; k < w.length; k++) if (w[k] !== null) for (let s = 0; s <= seg; s++) b.u16[(i0 + k * (seg + 1) + s) * 20 + 14] = Math.round(clamp(w[k], 0, 1) * 65535);
  }
  // capped cylinder with chamfered, worn rims along -z (z0 back, z1 front), +x (x0 to x1) or +y (y0 to y1)
  function cylB(b, ax, x, y, z, a0, a1, r, seg = 12, c) {
    const L = Math.abs(a1 - a0);
    if (LO) { seg = Math.max(6, seg >> 1); c = 0; const o = { capTop: true, capBot: true }; if (ax === 'z') lathZ(b, x, y, Math.max(a0, a1), [[r, 0], [r, L]], seg, o); else if (ax === 'x') lathX(b, Math.min(a0, a1), y, z, [[r, 0], [r, L]], seg, o); else lathY(b, x, Math.min(a0, a1), z, [[r, 0], [r, L]], seg, o); return b; } c = c === undefined ? Math.min(r * 0.2, 0.0012, L * 0.25) : Math.min(c, r * 0.45, L * 0.45);
    const prof = [[r - c, 0], [r, c], [r, L - c], [r - c, L]], e = b.edge || 0, i0 = b.nv, o = { capTop: true, capBot: true };
    if (ax === 'z') lathZ(b, x, y, Math.max(a0, a1), prof, seg, o);
    else if (ax === 'x') lathX(b, Math.min(a0, a1), y, z, prof, seg, o);
    else lathY(b, x, Math.min(a0, a1), z, prof, seg, o);
    ringWear(b, i0, seg, [e, 0, 0, e]);
    return b;
  }
  // lathe with worn rims wherever the profile turns sharply (more than ~35 degrees), along -z from z
  function lathZW(b, x, y, z, prof, seg = 12, opt = {}) {
    if (LO) return lathZ(b, x, y, z, prof, Math.max(6, seg >> 1), opt);
    const e = b.edge || 0, W0 = [];
    for (let k = 0; k < prof.length; k++) {
      const p = prof[Math.max(0, k - 1)], q = prof[k], r = prof[Math.min(prof.length - 1, k + 1)];
      const a = Math.atan2(q[1] - p[1], q[0] - p[0]), bb = Math.atan2(r[1] - q[1], r[0] - q[0]);
      W0.push(k === 0 || k === prof.length - 1 || Math.abs(angDiff(a, bb)) > 0.6 ? e : 0);
    }
    // a ring 0.6 mm away from each worn corner keeps the wear (and the rounded highlight) on the edge itself
    const P = [], W = [], dd = 0.0006;
    for (let k = 0; k < prof.length; k++) {
      P.push(prof[k]); W.push(W0[k]);
      if (k + 1 < prof.length) {
        const q = prof[k], r = prof[k + 1], L = Math.hypot(r[0] - q[0], r[1] - q[1]);
        if (L > dd * 3.5) {
          if (W0[k] > 0) { P.push([q[0] + (r[0] - q[0]) * dd / L, q[1] + (r[1] - q[1]) * dd / L]); W.push(0); }
          if (W0[k + 1] > 0) { P.push([r[0] - (r[0] - q[0]) * dd / L, r[1] - (r[1] - q[1]) * dd / L]); W.push(0); }
        }
      }
    }
    const i0 = b.nv;
    lathZ(b, x, y, z, P, seg, opt);
    ringWear(b, i0, seg, W);
    return b;
  }

  // Extruded outline with rounded (bevelled) rims and smoothing. poly [[a, v], ...]: axis 'x' takes a side view (z, y)
  // extruded across x from w0 to w1, axis 'z' a front view (x, y) extruded along z. c: bevel size. Outline corners gentler
  // than about 40 degrees are smoothed; sharper ones keep a hard edge with a worn strip along it.
  const EX0 = [0, 0, 0], EX1 = [0, 0, 0], EX2 = [0, 0, 0];
  function ext(b, poly, w0, w1, c = 0.0018, axis = 'x', smooth = 0.7) {
    if (w1 < w0) { const t = w0; w0 = w1; w1 = t; }
    c = LO ? 0 : Math.min(c, (w1 - w0) * 0.3);
    const to3 = axis === 'x' ? (a, v, w) => [w, v, a] : (a, v, w) => [a, v, w];
    let area = 0; for (let k = 0; k < poly.length; k++) { const p = poly[k], q = poly[(k + 1) % poly.length]; area += p[0] * q[1] - q[0] * p[1]; }
    const P = area < 0 ? poly.slice().reverse() : poly.slice(), n = P.length;
    const EN = [], EL = [];
    for (let k = 0; k < n; k++) { const p = P[k], q = P[(k + 1) % n], da = q[0] - p[0], dv = q[1] - p[1], l = Math.hypot(da, dv) || 1e-6; EN.push([dv / l, -da / l]); EL.push(l); }
    const SM = [], IN = [], VN = [];
    for (let k = 0; k < n; k++) {
      const a = EN[(k + n - 1) % n], q = EN[k], d = a[0] * q[0] + a[1] * q[1];
      SM.push(d > Math.cos(smooth));
      const s = c / Math.max(0.4, 1 + d);
      IN.push([P[k][0] - (a[0] + q[0]) * s, P[k][1] - (a[1] + q[1]) * s]);
      const l = Math.hypot(a[0] + q[0], a[1] + q[1]) || 1; VN.push([(a[0] + q[0]) / l, (a[1] + q[1]) / l]);
    }
    const us = b.uvS / b.tile, e = b.edge || 0, base = b.we;
    const put = (p, nn, tt, u, v, w) => {
      const W = b.tp(p, EX0), N = b.tn(nn, EX1), T = b.tv(tt, EX2), w0_ = b.we; b.we = w;
      const i = b.v(W[0], W[1], W[2], N[0], N[1], N[2], T[0], T[1], T[2], 1, u * us + b.uo, v * us + b.vo);
      b.we = w0_; return i;
    };
    const F = b.f, I8 = b.i8;
    const tri = (i, j, k) => {
      const ax = F[j * 10] - F[i * 10], ay = F[j * 10 + 1] - F[i * 10 + 1], az = F[j * 10 + 2] - F[i * 10 + 2];
      const bx = F[k * 10] - F[i * 10], by = F[k * 10 + 1] - F[i * 10 + 1], bz = F[k * 10 + 2] - F[i * 10 + 2];
      const d = (ay * bz - az * by) * I8[i * 40 + 12] + (az * bx - ax * bz) * I8[i * 40 + 13] + (ax * by - ay * bx) * I8[i * 40 + 14];
      if (d < 0) b.tri(i, k, j); else b.tri(i, j, k);
    };
    // caps
    const tris = GEO.earcut(IN.map(q => [q[0], q[1]]));
    for (const dir of [-1, 1]) {
      const w = dir < 0 ? w0 : w1, nn = to3(0, 0, dir), tt = to3(1, 0, 0), i0 = b.nv;
      for (const q of IN) put(to3(q[0], q[1], w), nn, tt, q[0] * dir, q[1], base);
      for (const t of tris) tri(i0 + t[0], i0 + t[1], i0 + t[2]);
    }
    // walls: rows across the extrusion (rim, wall, wall, rim), columns along each edge (extra columns by hard corners)
    const WR = LO ? [w0, w1] : [w0, w0 + c, w1 - c, w1], NR = WR.length;
    let along = 0;
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n, L = EL[k], cc = Math.min(c * 1.6, L * 0.3) / L;
      const ts = [0]; if (!SM[k] && !LO) ts.push(cc); if (!SM[k1] && !LO) ts.push(1 - cc); ts.push(1);
      const da = P[k1][0] - P[k][0], dv = P[k1][1] - P[k][1], tt = to3(da / L, dv / L, 0);
      const cols = ts.map(t => {
        const nn = t === 0 ? (SM[k] ? VN[k] : EN[k]) : t === 1 ? (SM[k1] ? VN[k1] : EN[k]) : EN[k];
        const hard = (t === 0 && !SM[k]) || (t === 1 && !SM[k1]);
        return { t, nn, hard };
      });
      const grid = [];
      for (let r = 0; r < NR; r++) {
        const rim = !LO && (r === 0 || r === 3), dir = r < 2 ? -1 : 1, row = [];
        for (const cl of cols) {
          const A = rim ? IN[k] : P[k], Bp = rim ? IN[k1] : P[k1];
          const a = lerp(A[0], Bp[0], cl.t), v = lerp(A[1], Bp[1], cl.t);
          let nn = to3(cl.nn[0], cl.nn[1], 0);
          if (rim) { const m = to3(cl.nn[0], cl.nn[1], dir * 1.3), l = Math.hypot(m[0], m[1], m[2]); nn = [m[0] / l, m[1] / l, m[2] / l]; }
          row.push(put(to3(a, v, WR[r]), nn, tt, along + cl.t * L, WR[r], rim ? e : cl.hard ? e * 0.85 : base));
        }
        grid.push(row);
      }
      for (let r = 0; r + 1 < NR; r++) for (let j = 0; j + 1 < cols.length; j++) { const a = grid[r][j], bq = grid[r][j + 1], cq = grid[r + 1][j + 1], d = grid[r + 1][j]; tri(a, bq, cq); tri(a, cq, d); }
      along += L;
    }
    return b;
  }
  // a socket-head screw or pin head on a face whose outward normal is +x (side 1) or -x (side -1)
  function screw(b, side, y, z, r = 0.0026, x = 0) {
    if (LO) return b;
    const sv = [b.lay, b.tile, b.tc.slice(), b.flags, b.we];
    b.we = 0.5; lathX(b, side > 0 ? x : x - 0.0012, y, z, side > 0 ? [[r, 0], [r, 0.0008], [r * 0.7, 0.0012]] : [[r * 0.7, 0], [r, 0.0004], [r, 0.0012]], 10, side > 0 ? { capTop: true } : { capBot: true });
    b.mat('gunmetal', [0.02, 0.02, 0.02]); b.we = 0;
    lathX(b, side > 0 ? x + 0.0012 : x - 0.00125, y, z, [[r * 0.42, 0], [r * 0.42, 0.00005]], 6, side > 0 ? { capTop: true } : { capBot: true });
    [b.lay, b.tile, b.tc, b.flags, b.we] = sv;
    return b;
  }


  // ------------------------------------------------ hands (shared by the body and the first-person arms)
  // hand bone: fingers run along -y, the palm faces +z; the thumb sits on the -x side of the right hand, +x of the left
  // Gloves: a fine-grained leather palm and finger fronts, a synthetic back, a moulded knuckle guard and padded finger backs.
  const GLOVE = { palm: [0.2, 0.19, 0.18], back: [0.44, 0.42, 0.37], pad: [0.13, 0.13, 0.14], grain: 3.2 };
  const leather = b => b.mat('leather', GLOVE.palm).uv(0, 0, GLOVE.grain);
  function hand(b, side, fine) {
    const t = -side;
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

  // ------------------------------------------------ first-person gloves (round 5)
  // A rounded leather palm, a stretch-fabric back with a moulded knuckle guard and a padded back-of-hand plate, fingers as
  // tapered capsules (leather fronts and tips, padded fabric backs, side seams), a hook-and-loop wrist strap. Each hand has
  // its own finger bones so the fingers can wrap each grip and work during reloads (AN.viewModel poses them):
  // thumb (knuckle, middle joint), index and the other three fingers together (knuckle, middle, tip joints).
  // FING keeps each group's joint frames in hand-bone space at the reference pose the mesh is built in.
  const FB = { '-1': { th: [19, 20], ix: [21, 22, 23], fg: [0, 1, 2] }, '1': { th: [11, 12], ix: [13, 14, 15], fg: [16, 17, 18] } };
  const FREF = { th: [0.55, 0.35, 0.25], ix: [0.3, 0.9, 0.6], fg: [0.3, 0.9, 0.6] };
  const FING = {};
  // tints over the generated layers: leather ~0.05 (dark brown-black synthetic leather), fabric ~0.12 (coyote grey), rubber ~0.03
  const GL = { palm: [0.95, 0.88, 0.8], tip: [0.75, 0.7, 0.66], back: [0.42, 0.41, 0.37], pad: [0.8, 0.8, 0.82], seam: [0.05, 0.05, 0.05] };
  // one capsule segment hanging down -y from the joint: L long, w wide, th thick; tip: rounded end
  function fseg(b, L, w, th, tip) {
    const r = w / 2;
    b.push(M4.trs(new Float32Array(16), 0, 0, 0, 0, 0, 0, 1, 1, th / w));
    const prof = tip
      ? [[0.0003, -L - r * 0.95], [r * 0.55, -L - r * 0.8], [r * 0.85, -L - r * 0.42], [r * 0.98, -L * 0.45 - r * 0.1], [r, -L * 0.12], [r * 0.85, r * 0.3], [r * 0.35, r * 0.52]]
      : [[r * 0.5, -L - r * 0.35], [r * 0.9, -L - r * 0.05], [r, -L * 0.5], [r * 0.98, -L * 0.08], [r * 0.82, r * 0.32], [r * 0.35, r * 0.52]];
    b.lathe(prof, 10, {});
    b.pop();
  }
  function fingerVM(b, x, y, z, yaw, lens, w, th, bones, ref, roll = 0) {
    const J1 = M4.trs(new Float32Array(16), x, y, z, yaw, 0, roll);
    b.push(J1);
    const J = [J1];
    for (let i = 0; i < lens.length; i++) {
      b.bone = bones[Math.min(i, bones.length - 1)];
      b.pushT(0, 0, 0, 0, -ref[i], 0);
      const L = lens[i], ww = w * (1 - i * 0.06), tt = th * (1 - i * 0.07);
      b.mat('leather', i === lens.length - 1 ? GL.tip : GL.palm).uv(0, 0, 7); b.we = 0; b.gr = 0.3;
      fseg(b, L, ww, tt, i === lens.length - 1);
      // padded back of the segment (away from the palm), with seams down both sides
      b.mat('fabric', GL.back).uv(0, 0, 1); b.gr = 0; b.we = 0;
      bbox(b, -ww * 0.4, -L * 0.88, -tt / 2 - 0.0018, ww * 0.4, -L * 0.12, -tt * 0.12, Math.min(0.0024, tt * 0.18));
      b.mat('plain', GL.seam); for (const sd of [-1, 1]) b.box(sd * ww * 0.5 - 0.0003, -L * 0.95, -0.0007, sd * ww * 0.5 + 0.0003, -0.0005, 0.0007);
      if (i === 0) { b.mat('rubber', GL.pad); b.we = 0.2; ell(b, 0, -L * 0.08, -tt * 0.42, ww * 0.42, 0.0062, 0.0042, 8, 4); b.we = 0; }
      b.pushT(0, -L, 0);
      // the next joint's frame in hand space (reference pose)
      const M = new Float32Array(16); M4.mul(M, J[J.length - 1], M4.trs(new Float32Array(16), 0, 0, 0, 0, -ref[i], 0)); M4.mul(M, M, M4.trs(new Float32Array(16), 0, -L, 0));
      J.push(M);
    }
    for (let i = 0; i < lens.length * 2 + 1; i++) b.pop();
    return J;
  }
  function handVM(b, side, hb) {
    const t = -side, B0 = FB[side], F = FING[side] = {};
    const frames = J => J.map(m => ({ m, inv: M4.invert(new Float32Array(16), m) }));
    b.bone = hb; b.edge = 0.45;
    // palm (leather) and back of the hand (fabric), rounded
    b.mat('leather', GL.palm).uv(0, 0, 7); b.gr = 0.35;
    ext(b, [[-0.04, -0.093], [0.04, -0.093], [0.043, -0.06], [0.041, -0.012], [0.032, 0.012], [-0.032, 0.012], [-0.041, -0.012], [-0.043, -0.06]], -0.004, 0.021, 0.0075, 'z', 0.9);
    b.gr = 0; b.mat('fabric', GL.back).uv(0, 0, 1);
    ext(b, [[-0.041, -0.09], [0.041, -0.09], [0.044, -0.06], [0.042, -0.012], [0.033, 0.011], [-0.033, 0.011], [-0.042, -0.012], [-0.044, -0.06]], -0.022, -0.003, 0.0065, 'z', 0.9);
    b.mat('plain', GL.seam); b.box(-0.044, -0.088, -0.0042, 0.044, 0.008, -0.0028); // seam between palm and back
    // palm reinforcement patch between thumb and index (worn first on a real glove)
    b.mat('leather', GL.tip).uv(0, 0, 7); b.gr = 0.45; b.we = 0.3;
    ext(b, [[t * 0.012, -0.09], [t * 0.041, -0.09], [t * 0.043, -0.06], [t * 0.038, -0.035], [t * 0.012, -0.05]], 0.0205, 0.0235, 0.002, 'z', 0.8);
    b.gr = 0; b.we = 0;
    // moulded knuckle guard with a ridge over each knuckle, padded back-of-hand plate
    b.mat('rubber', GL.pad); b.we = 0.25;
    ext(b, [[-0.039, -0.093], [0.039, -0.093], [0.04, -0.072], [0.035, -0.064], [-0.035, -0.064], [-0.04, -0.072]], -0.031, -0.018, 0.0035, 'z', 0.9);
    for (let k = 0; k < 4; k++) ell(b, (k - 1.5) * 0.0195 * t, -0.08, -0.03, 0.0088, 0.009, 0.0055, 10, 6);
    ext(b, [[-0.024, -0.052], [0.024, -0.052], [0.027, -0.038], [0.022, -0.026], [-0.022, -0.026], [-0.027, -0.038]], -0.027, -0.019, 0.003, 'z', 0.9);
    b.we = 0;
    // fingers: little, ring, middle share one set of bones; the index has its own
    const LENS = [[0.03, 0.022, 0.019], [0.036, 0.026, 0.021], [0.039, 0.028, 0.022], [0.04, 0.027, 0.022]];
    for (let k = 0; k < 4; k++) {
      const x = (k - 1.5) * 0.0198 * t, ix = k === 3;
      const J = fingerVM(b, x, -0.088, 0.004, (k - 1.5) * 0.03 * t, LENS[k], ix ? 0.0182 : 0.0185, ix ? 0.0172 : 0.0175, ix ? B0.ix : B0.fg, ix ? FREF.ix : FREF.fg);
      if (ix) F.ix = { bones: B0.ix, ref: FREF.ix, J: frames(J.slice(0, 3)) };
      if (k === 2) F.fg = { bones: B0.fg, ref: FREF.fg, J: frames(J.slice(0, 3)) };
    }
    // thumb: from the base of the palm, across the far side of the grip
    b.bone = hb;
    const JT0 = M4.trs(new Float32Array(16), t * 0.036, -0.025, 0.012, 0, 0, -t * 0.35);
    b.push(JT0);
    const JT = fingerVM(b, 0, 0, 0, 0, [0.04, 0.03, 0.024], 0.021, 0.019, B0.th, FREF.th);
    b.pop();
    F.th = { bones: B0.th, ref: FREF.th, J: frames(JT.slice(0, 2).map(m => M4.mul(new Float32Array(16), JT0, m))) };
    // hook-and-loop wrist strap with a pull tab
    b.bone = hb; b.mat('webbing', [0.5, 0.5, 0.48]); b.we = 0.15;
    ext(b, [[-0.046, 0.0], [0.046, 0.0], [0.047, 0.017], [-0.047, 0.017]], -0.027, 0.002, 0.004, 'z', 0.9);
    b.mat('rubber', GL.pad); ext(b, [[t * 0.03, 0.001], [t * 0.058, 0.003], [t * 0.06, 0.015], [t * 0.03, 0.016]], -0.029, -0.025, 0.0015, 'z');
    b.we = 0; b.uv(0, 0, 1);
    b.edge = undefined;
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
    const K = KIT[team], b = wearOn(new GEO.Builder(false, 8192), 0.45);
    b.edge = undefined; // sleeves: dust only
    const U = AN.VM_UPPER, F = AN.VM_FORE;
    for (const [ua, fa, hb, s] of [[5, 6, 7, -1], [8, 9, 10, 1]]) {
      b.bone = ua; b.flags = 0; b.mat(K.camo, K.cloth);
      lathY(b, 0, 0, 0, [[0.05, -U - 0.03], [0.055, -U + 0.05], [0.062, -0.12], [0.067, 0.02]], 14);
      b.flags = 1; b.mat('fabric', [0.9, 0.9, 0.9]); lathY(b, 0, 0, 0, [[0.0655, -0.17], [0.068, -0.1]], 14); b.flags = 0;
      b.bone = fa; b.mat(K.camo, K.cloth);
      // a rolled, creased sleeve
      lathY(b, 0, 0, 0, [[0.044, -0.205], [0.049, -0.19], [0.047, -0.17], [0.052, -0.145], [0.05, -0.115], [0.055, -0.085], [0.057, -0.035], [0.055, 0.045]], 14);
      lathY(b, 0, 0, 0, [[0.05, -0.215], [0.053, -0.2], [0.05, -0.185]], 14);
      // creases bunched above the glove cuff (a few soft ridges, offset so they do not read as rings)
      for (let k = 0; k < 5; k++) { const a = k * 1.3 + (s > 0 ? 0.4 : 0), y = -0.12 - (k % 3) * 0.022; b.pushT(Math.cos(a) * 0.05, y, -Math.sin(a) * 0.05, -a, 0, 0); ell(b, 0, 0, 0, 0.007, 0.018, 0.022, 8, 5); b.pop(); }
      // glove cuff over the wrist
      b.mat('leather', GL.palm).uv(0, 0, 7); lathY(b, 0, 0, 0, [[0.041, -F - 0.012], [0.044, -F + 0.03], [0.046, -0.215], [0.043, -0.19]], 16); b.uv(0, 0, 1);
      b.mat('webbing', [0.18, 0.18, 0.18]); lathY(b, 0, 0, 0, [[0.0465, -0.268], [0.0465, -0.245]], 14);
      if (s < 0) { // watch on the left wrist, face up toward the eye
        b.mat('polymer', [0.07, 0.07, 0.075]); lathY(b, 0, 0, 0, [[0.0478, -0.238], [0.0478, -0.218]], 14);
        bbox(b, -0.019, -0.241, -0.061, 0.019, -0.215, -0.043, 0.004);
        b.mat('glass'); bbox(b, -0.0145, -0.237, -0.063, 0.0145, -0.219, -0.06, 0.002);
        b.mat('lamp', [0.45, 0.9, 0.7]); b.em = 10; bbox(b, -0.009, -0.231, -0.0634, 0.009, -0.225, -0.0626, 0.0005); b.em = 0;
      }
      b.bone = hb; handVM(b, s, hb);
      b.bone = fa; b.we = 0; b.gr = 0; b.flags = 0;
    }
    return b.toMesh();
  }

  // ------------------------------------------------ weapons
  // Round 5: every first-person weapon is built from bevelled, smoothed parts (ext, cylB, lathZW) with a worn finish:
  // coatings wear through to bright metal on edges and corners, polymer scuffs, hands polish what they hold (wearOn).
  // Original designs: the families are generic (direct-impingement style carbine, battle rifle, SMG, pump gun, bolt gun,
  // striker pistol, revolver) and no part copies a real or game weapon. Receivers are narrower than before (real
  // proportions against the hands): RW scales the old receiver width.
  const RW = 0.56;
  const EDGE = { rec: 0.9, furn: 0.5, steel: 0.78 };
  // paintable builders (BG) flag receiver and furniture surfaces for finishes; any other material switch clears the flag
  function finish(b, f, part) {
    const m = f[part]; b.mat(m[0], m[1]);
    b.flags = (b.paint && part !== 'steel' ? 2 : 0) | (m[2] ? 8 : 0);
    if (b.edge !== undefined) b.edge = EDGE[part];
    return b;
  }
  const BG = () => { const b = wearOn(B()), m = b.mat; b.paint = true; b.mat = function (n, t, ao) { this.flags = 0; return m.call(this, n, t, ao); }; return b; };
  const BW = (edge = 0.8) => wearOn(B(), edge);
  const hole = (b, k = 0.012) => b.mat('gunmetal', [k, k, k]); // shadowed openings: ports, slots, bores
  // flat stadium-shaped slot on a face: dark inside, a worn rim around it. Local frame: centre o, along a (unit), across c (unit), normal nn
  function slot(b, o, a, c, nn, L, W) {
    if (LO) return;
    if (dot(cross(a, c), nn) < 0) c = [-c[0], -c[1], -c[2]];
    const ring = (r, lift) => { const P = []; const h = L / 2 - W / 2; for (let k = 0; k <= 16; k++) { const ang = k < 9 ? -PI / 2 + k * PI / 8 : PI / 2 + (k - 9) * PI / 7; const u = (k < 9 ? h : -h) + Math.cos(ang) * r, v = Math.sin(ang) * r; P.push([o[0] + a[0] * u + c[0] * v + nn[0] * lift, o[1] + a[1] * u + c[1] * v + nn[1] * lift, o[2] + a[2] * u + c[2] * v + nn[2] * lift]); } return P; };
    const sv = [b.lay, b.tile, b.tc.slice(), b.flags, b.we];
    const rim = ring(W / 2 + 0.0008, 0.00035), inn = ring(W / 2, 0.0004);
    // rim: a band of quads between the outer and inner outline, worn
    b.we = Math.max(b.edge || 0, 0.7);
    for (let k = 0; k < rim.length; k++) { const k1 = (k + 1) % rim.length; b.face([rim[k], rim[k1], inn[k1], inn[k]], nn, a, c); }
    hole(b, 0.006); b.we = 0; b.face(inn, nn, a, c);
    [b.lay, b.tile, b.tc, b.flags, b.we] = sv;
  }
  function grip(b, f, x = 0.0148) { // raked pistol grip below the origin: finger swell, beavertail, stippled side panels
    finish(b, f, 'furn'); b.gr = 0.55;
    ext(b, [[0.022, -0.113], [0.013, -0.09], [0.006, -0.07], [0.002, -0.056], [-0.001, -0.047], [-0.004, -0.034], [-0.009, -0.018], [-0.014, -0.002], [-0.014, 0.003],
      [0.036, 0.003], [0.043, -0.004], [0.047, -0.016], [0.046, -0.026], [0.066, -0.098], [0.065, -0.109], [0.058, -0.116], [0.04, -0.118]], -x, x, 0.004, 'x', 0.75);
    b.uv(0, 0, 4.5);
    if (!LO) for (const s of [-1, 1]) ext(b, [[0.006, -0.016], [0.03, -0.016], [0.054, -0.096], [0.03, -0.104], [0.016, -0.08], [0.008, -0.05]], s * x - 0.0008, s * x + 0.0008, 0.0006, 'x');
    b.uv(0, 0, 1); b.gr = 0;
    // a bottom plug and the screw that holds the grip
    b.mat('polymer', [0.6, 0.6, 0.62]); bbox(b, -x * 0.7, -0.1195, 0.03, x * 0.7, -0.1165, 0.056, 0.001);
  }
  // integrated trigger guard (a flattened loop) and a curved trigger shoe
  function trigger(b, f, z0 = -0.062, z1 = 0.004, y = -0.052, top = -0.034) {
    finish(b, f, 'rec');
    b.push(M4.trs(new Float32Array(16), 0, 0, 0, 0, 0, 0, 1.9, 1, 1));
    b.tube([[0, top + 0.004, z0], [0, top - 0.008, z0 + 0.001], [0, y + 0.006, z0 + 0.006], [0, y, z0 + 0.018], [0, y, z1 - 0.022], [0, y + 0.004, z1 - 0.008], [0, top - 0.004, z1]], 0.0036, 8);
    b.pop();
    finish(b, f, 'steel'); b.gr = 0.3;
    const t0 = lerp(z0, z1, 0.5) + 0.004, ya = top + 0.008, yb = y + 0.01;
    ext(b, [[t0 - 0.006, ya], [t0 - 0.002, ya], [t0 + 0.001, lerp(ya, yb, 0.55)], [t0 + 0.0005, yb + 0.004], [t0 - 0.003, yb], [t0 - 0.007, yb + 0.002], [t0 - 0.0055, lerp(ya, yb, 0.7)], [t0 - 0.0045, lerp(ya, yb, 0.35)]], -0.0032, 0.0032, 0.0012, 'x', 0.8);
    b.gr = 0;
  }
  // picatinny-style rail: dovetailed base and chamfered teeth (their worn edges catch the light), top surface at y
  function rail(b, y, zBack, zFront, w = 0.021) {
    ext(b, [[-w / 2 + 0.0008, y - 0.0085], [w / 2 - 0.0008, y - 0.0085], [w / 2, y - 0.0058], [w / 2 - 0.0016, y - 0.0026], [-w / 2 + 0.0016, y - 0.0026], [-w / 2, y - 0.0058]], zFront, zBack, 0.0006, 'z', 0.2);
    if (LO) { bbox(b, -w / 2 + 0.0013, y - 0.0028, zFront + 0.004, w / 2 - 0.0013, y, zBack - 0.002, 0.0009); return b; }
    for (let z = zBack - 0.0045; z > zFront + 0.006; z -= 0.01) bbox(b, -w / 2 + 0.0013, y - 0.0028, z - 0.0052, w / 2 - 0.0013, y, z, 0.0009);
    return b;
  }
  // receiver group shared by the rifle family
  function rifleBody(b, d, f, railTo, parts) {
    const g = d.geo, p = d.pts, W = g.rec[0] * RW, zB = g.rec[2], zF = g.rec[3], hw = W / 2, bore = p.muzzle[1];
    const railY = p.rail[1], yTop = railY - 0.0078, mz = p.mag[2], my = p.mag[1], zLF = mz - 0.052, lw = hw * 0.96;
    // ---- upper receiver: flat sides, sloped shoulders up to the rail
    finish(b, f, 'rec');
    ext(b, [[-hw, 0.003], [hw, 0.003], [hw, yTop - 0.016], [hw - 0.0045, yTop - 0.0015], [-hw + 0.0045, yTop - 0.0015], [-hw, yTop - 0.016]], zF, zB, 0.0022, 'z', 0.3);
    rail(b, railY, zB - 0.002, railTo === undefined ? g.hg[1] + 0.012 : railTo);
    // ejection port (a dark opening; what shows inside is the separate bolt carrier part) and its rim
    const pz0 = -0.088, pz1 = -0.014, py0 = bore - 0.0095, py1 = bore + 0.0115;
    hole(b, 0.008); b.face([[hw + 0.0002, py0, pz1], [hw + 0.0002, py0, pz0], [hw + 0.0002, py1, pz0], [hw + 0.0002, py1, pz1]], [1, 0, 0], [0, 0, -1], [0, 1, 0]);
    finish(b, f, 'rec'); b.we = 0.85;
    for (const [y0, y1, za, zb] of [[py1, py1 + 0.0012, pz0 - 0.0012, pz1 + 0.0012], [py0 - 0.0012, py0, pz0 - 0.0012, pz1 + 0.0012]]) bbox(b, hw - 0.0004, y0, za, hw + 0.0006, y1, zb, 0.0003);
    for (const z of [pz0 - 0.0012, pz1]) bbox(b, hw - 0.0004, py0, z, hw + 0.0006, py1, z + 0.0012, 0.0003);
    b.we = 0;
    // forward assist housing and button, brass deflector behind the port
    finish(b, f, 'rec');
    ext(b, [[zB - 0.062, yTop - 0.032], [zB - 0.004, yTop - 0.032], [zB - 0.004, yTop - 0.015], [zB - 0.03, yTop - 0.011], [zB - 0.062, yTop - 0.016]], hw - 0.004, hw + 0.0055, 0.0018, 'x', 0.6);
    finish(b, f, 'steel'); b.gr = 0.3; cylB(b, 'z', hw + 0.0035, yTop - 0.0235, 0, zB - 0.006, zB + 0.006, 0.0058, 14, 0.0012); b.gr = 0;
    finish(b, f, 'rec'); bbox(b, hw - 0.002, py1 - 0.002, pz1 + 0.002, hw + 0.0075, yTop - 0.004, pz1 + 0.016, 0.0025);
    // dust cover, hinged open below the port, with its rod
    finish(b, f, 'steel'); bbox(b, hw + 0.0002, py0 - 0.0105, pz0, hw + 0.0024, py0 - 0.0035, pz1, 0.0008);
    cylB(b, 'z', hw + 0.0012, py0 - 0.0112, 0, pz1 + 0.002, pz0 - 0.002, 0.0016, 8, 0.0004);
    // takedown and pivot pin bosses in the upper
    finish(b, f, 'rec');
    // ---- lower receiver: magazine well with a flared lip, trigger housing, buffer boss
    ext(b, [[zLF, 0.003], [zB - 0.008, 0.003], [zB - 0.008, -0.024], [zB - 0.022, -0.034], [0.03, -0.036], [-0.006, -0.036], [mz + 0.034, -0.036], [mz + 0.038, my + 0.004],
      [mz + 0.041, my - 0.002], [mz - 0.044, my - 0.002], [mz - 0.042, my + 0.006], [mz - 0.04, -0.018], [zLF, -0.007]], -lw, lw, 0.0024, 'x', 0.35);
    b.we = 0.3; bbox(b, -lw - 0.0016, my - 0.006, mz - 0.046, lw + 0.0016, my + 0.003, mz + 0.043, 0.0022); b.we = 0;
    // seam between upper and lower
    hole(b, 0.01); bbox(b, -hw - 0.0004, 0.0024, zF + 0.012, hw + 0.0004, 0.0034, zB - 0.01, 0.0002);
    // pins and controls
    finish(b, f, 'steel');
    for (const [y, z] of [[-0.012, zB - 0.026], [-0.007, zLF + 0.012]]) { cylB(b, 'x', 0, y, z, -lw - 0.0015, lw + 0.0015, 0.0038, 10, 0.0008); }
    for (const z of [-0.035, -0.018]) { screw(b, 1, -0.024, z, 0.0021, lw); screw(b, -1, -0.024, z, 0.0021, -lw); } // trigger and hammer pins
    // magazine release button (right) inside a raised fence, bolt catch paddle (left), safety selector (both sides)
    finish(b, f, 'rec'); ext(b, [[mz + 0.016, -0.03], [mz + 0.036, -0.03], [mz + 0.036, -0.011], [mz + 0.016, -0.011]], lw - 0.001, lw + 0.003, 0.001, 'x');
    finish(b, f, 'steel'); b.gr = 0.4; cylB(b, 'x', 0, -0.0205, mz + 0.026, lw, lw + 0.0045, 0.0052, 12, 0.0009); b.gr = 0;
    finish(b, f, 'steel'); b.gr = 0.4;
    ext(b, [[mz + 0.012, -0.016], [mz + 0.04, -0.012], [mz + 0.042, 0.0], [mz + 0.034, 0.002], [mz + 0.014, -0.006]], -lw - 0.0035, -lw + 0.0005, 0.0008, 'x');
    for (const s of [-1, 1]) {
      cylB(b, 'x', 0, -0.013, 0.026, s > 0 ? lw : -lw - 0.0035, s > 0 ? lw + 0.0035 : -lw, 0.0058, 12, 0.0009);
      b.pushT(s * (lw + 0.0035), -0.013, 0.026, 0, 0, 0);
      ext(b, [[-0.002, -0.0035], [0.002, -0.0035], [0.0175, -0.0014], [0.0175, 0.0014], [-0.002, 0.0035]], s > 0 ? 0 : -0.0022, s > 0 ? 0.0022 : 0, 0.0007, 'x');
      b.pop();
    }
    b.gr = 0;
    // receiver extension boss and a sling cup at the rear
    finish(b, f, 'rec'); cylB(b, 'z', 0, bore - 0.008, 0, zB + 0.004, zB - 0.004, 0.019, 16, 0.002);
    finish(b, f, 'steel'); cylB(b, 'x', 0, -0.012, zB - 0.012, -lw - 0.007, -lw, 0.0058, 12, 0.0012);
    hole(b, 0.01); lathX(b, -lw - 0.0071, -0.012, zB - 0.012, [[0.0028, 0], [0.0028, 0.0001]], 8, { capBot: true });
    grip(b, f); trigger(b, f, mz + 0.0335, 0.004, -0.058, -0.036);
    // moving parts: charging handle at the rear of the upper (pulled back on an empty reload)
    const c = BG(); finish(c, f, 'rec'); c.gr = 0.5;
    bbox(c, -0.0055, yTop - 0.012, zB - 0.06, 0.0055, yTop - 0.004, zB + 0.004, 0.0015);
    ext(c, [[-0.02, yTop - 0.013], [0.02, yTop - 0.013], [0.021, yTop - 0.006], [0.017, yTop - 0.002], [-0.017, yTop - 0.002], [-0.021, yTop - 0.006]], zB + 0.003, zB + 0.016, 0.0016, 'z', 0.4);
    finish(c, f, 'steel'); bbox(c, -0.022, yTop - 0.012, zB + 0.004, -0.0165, yTop - 0.0035, zB + 0.012, 0.0008); // latch
    parts.ch = c.toMesh(); parts.chMax = 0.062; parts.chP = [-0.018, yTop - 0.008, zB + 0.01];
    // bolt carrier seen through the port: forward (closed) and locked back (open chamber, bolt face at the rear)
    const bf = BW(0.9); bf.mat('gunmetal', [0.62, 0.62, 0.64]); bf.we = 0.35;
    bbox(bf, hw - 0.0035, py0 + 0.0006, pz0 + 0.001, hw - 0.0004, py1 - 0.0006, pz1 - 0.001, 0.0012);
    hole(bf, 0.03); bbox(bf, hw - 0.0004, bore + 0.002, pz0 + 0.024, hw - 0.0002, bore + 0.006, pz0 + 0.034, 0.0004); // cam pin slot
    bf.mat('gunmetal', [0.8, 0.8, 0.82]); bf.we = 1; cylB(bf, 'x', 0, bore + 0.004, pz0 + 0.029, hw - 0.003, hw - 0.0001, 0.0024, 8, 0.0004);
    parts.portF = bf.toMesh();
    const bb2 = BW(0.9); hole(bb2, 0.004); bb2.face([[hw - 0.0001, py0 + 0.001, pz1 - 0.001], [hw - 0.0001, py0 + 0.001, pz0 + 0.03], [hw - 0.0001, py1 - 0.001, pz0 + 0.03], [hw - 0.0001, py1 - 0.001, pz1 - 0.001]], [1, 0, 0], [0, 0, -1], [0, 1, 0]);
    bb2.mat('gunmetal', [0.6, 0.6, 0.62]); bb2.we = 1; bbox(bb2, hw - 0.006, py0 + 0.001, pz1 - 0.016, hw - 0.0003, py1 - 0.001, pz1 - 0.001, 0.0012);
    bb2.mat('gunmetal', [0.85, 0.66, 0.34]); bb2.we = 0.2; lathZ(bb2, hw - 0.005, bore, pz0 + 0.02, [[0.0046, 0], [0.0046, 0.02], [0.0036, 0.024]], 8, { capTop: true }); // a round in the chamber mouth
    parts.portB = bb2.toMesh();
  }
  // free-floating handguard: rounded octagon tube with slots on the sides and bottom, top rail, end cap
  function handguard(b, d, f, slots = true) {
    const g = d.geo, p = d.pts, bore = p.muzzle[1], w = g.hg[2], h = w * 1.12, a = w / 2, hb = h / 2, k = w * 0.24, z0 = g.hg[1], z1 = g.hg[0] + 0.004;
    finish(b, f, 'rec'); b.gr = 0.4;
    ext(b, [[-a + k, bore - hb], [a - k, bore - hb], [a, bore - hb + k], [a, bore + hb - k], [a - k, bore + hb], [-a + k, bore + hb], [-a, bore + hb - k], [-a, bore - hb + k]], z0, z1, 0.0028, 'z', 0.9);
    b.gr = 0;
    ext(b, [[-0.0105, bore + hb - 0.004], [0.0105, bore + hb - 0.004], [0.0105, p.rail[1] - 0.008], [-0.0105, p.rail[1] - 0.008]], z0 + 0.004, z1 - 0.002, 0.0012, 'z');
    // dark muzzle-end opening of the tube
    hole(b, 0.01); lathZ(b, 0, bore, z0 - 0.0002, [[a - 0.004, 0], [a - 0.004, 0.0002]], 12, { capTop: true });
    if (slots) {
      const n = Math.floor((z1 - z0 - 0.04) / 0.045);
      for (let i = 0; i < n; i++) {
        const z = z1 - 0.035 - i * 0.045;
        for (const s of [-1, 1]) slot(b, [s * a, bore, z], [0, 0, 1], [0, 1, 0], [s, 0, 0], 0.03, 0.0072);
        slot(b, [0, bore - hb, z], [0, 0, 1], [1, 0, 0], [0, -1, 0], 0.03, 0.0072);
      }
    }
    // screws clamping it to the barrel nut
    finish(b, f, 'steel'); for (const s of [-1, 1]) for (const z of [z1 - 0.012, z1 - 0.03]) screw(b, s, bore - hb * 0.45, z, 0.0022, s * a);
  }
  // barrel with a stepped profile, a gas block under the hand guard's end and a threaded muzzle shoulder
  function barrel(b, d, f, z0, z1, r) {
    const bore = d.pts.muzzle[1], L = z0 - z1;
    finish(b, f, 'steel');
    lathZW(b, 0, bore, z0, [[r * 1.15, 0], [r * 1.15, L * 0.18], [r, L * 0.2], [r, L - 0.008], [r * 0.82, L - 0.007], [r * 0.82, L]], 14, { capTop: true, capBot: true });
    hole(b, 0.005); lathZ(b, 0, bore, z1 - 0.0002, [[r * 0.45, 0], [r * 0.45, 0.0002]], 10, { capTop: true });
  }
  function flashHider(b, d, f, z, L = 0.042, r = 0.0125) {
    const bore = d.pts.muzzle[1];
    finish(b, f, 'steel');
    lathZW(b, 0, bore, z, [[r * 0.8, 0], [r * 0.95, 0.003], [r, 0.008], [r, L - 0.003], [r * 0.9, L]], 14, { capBot: true });
    hole(b, 0.008);
    for (let k = 0; k < 3; k++) { const a = k * TAU / 3 + PI / 2; b.pushT(Math.cos(a) * r * 0.98, bore + Math.sin(a) * r * 0.98, z - L * 0.62, 0, 0, a); b.box(-0.0006, -0.0016, -L * 0.38, 0.0004, 0.0016, L * 0.38); b.pop(); }
    lathZ(b, 0, bore, z - L + 0.0004, [[r * 0.66, 0], [r * 0.66, 0.0002]], 12, { capTop: true });
  }
  function brake(b, d, f, z, L = 0.06) {
    const bore = d.pts.muzzle[1], w = 0.0165, h = 0.0135;
    finish(b, f, 'steel');
    ext(b, [[-w, bore - h + 0.004], [-w + 0.004, bore - h], [w - 0.004, bore - h], [w, bore - h + 0.004], [w, bore + h - 0.004], [w - 0.004, bore + h], [-w + 0.004, bore + h], [-w, bore + h - 0.004]], z - L, z + 0.004, 0.0016, 'z', 0.9);
    hole(b, 0.006);
    for (let k = 0; k < 3; k++) for (const s of [-1, 1]) b.face(s > 0
      ? [[w + 0.0002, bore - 0.0075, z - 0.012 - k * 0.017], [w + 0.0002, bore - 0.0075, z - 0.023 - k * 0.017], [w + 0.0002, bore + 0.0075, z - 0.023 - k * 0.017], [w + 0.0002, bore + 0.0075, z - 0.012 - k * 0.017]]
      : [[-w - 0.0002, bore - 0.0075, z - 0.023 - k * 0.017], [-w - 0.0002, bore - 0.0075, z - 0.012 - k * 0.017], [-w - 0.0002, bore + 0.0075, z - 0.012 - k * 0.017], [-w - 0.0002, bore + 0.0075, z - 0.023 - k * 0.017]], [s, 0, 0], [0, 0, -s], [0, 1, 0]);
    lathZ(b, 0, bore, z - L - 0.0002, [[0.0062, 0], [0.0062, 0.0002]], 10, { capTop: true });
  }
  function frontPost(b, d, f, z) {
    const p = d.pts, y0 = p.rail[1], y1 = p.sight[1];
    finish(b, f, 'rec');
    ext(b, [[-0.012, y0 - 0.002], [0.012, y0 - 0.002], [0.012, y0 + 0.006], [0.009, y0 + 0.009], [-0.009, y0 + 0.009], [-0.012, y0 + 0.006]], z - 0.011, z + 0.011, 0.0015, 'z');
    for (const s of [-1, 1]) ext(b, [[s * 0.0058, y0 + 0.008], [s * 0.0095, y0 + 0.008], [s * 0.0095, y1 + 0.004], [s * 0.0078, y1 + 0.0062], [s * 0.0058, y1 + 0.0062]], z - 0.0045, z + 0.0045, 0.0009, 'z', 0.3);
    finish(b, f, 'steel'); b.we = 0.5; cylB(b, 'y', 0, y0 + 0.006, z, y0 + 0.007, y1, 0.0016, 8, 0.0003); b.we = 0;
    screw(b, 1, y0 + 0.002, z, 0.0018, 0.012);
  }
  function rearAperture(b, d, f) {
    const p = d.pts, y0 = p.rail[1], y = p.sight[1], z = p.sight[2];
    finish(b, f, 'rec');
    ext(b, [[-0.012, y0 - 0.001], [0.012, y0 - 0.001], [0.012, y0 + 0.006], [0.009, y0 + 0.0085], [-0.009, y0 + 0.0085], [-0.012, y0 + 0.006]], z - 0.013, z + 0.013, 0.0015, 'z');
    // ring aperture: a thick ring with a fine bore, protected by two wings
    finish(b, f, 'steel');
    b.pushT(0, y, z + 0.0005, 0, -PI / 2, 0);
    b.lathe([[0.0034, -0.0025], [0.0068, -0.0025], [0.0078, -0.0015], [0.0078, 0.0015], [0.0068, 0.0025], [0.0034, 0.0025], [0.0034, -0.0025]], 18, {});
    b.pop();
    bbox(b, -0.0045, y0 + 0.006, z - 0.0025, 0.0045, y - 0.0068, z + 0.0035, 0.0008);
    finish(b, f, 'rec');
    for (const s of [-1, 1]) ext(b, [[s * 0.0082, y0 + 0.006], [s * 0.0112, y0 + 0.006], [s * 0.0112, y + 0.006], [s * 0.0095, y + 0.008], [s * 0.0082, y + 0.008]], z - 0.0055, z + 0.0055, 0.0009, 'z', 0.3);
    finish(b, f, 'steel'); cylB(b, 'x', 0, y0 + 0.0035, z + 0.004, 0.012, 0.0155, 0.0042, 12, 0.0008); // windage knob
  }
  function stock(b, d, f, type) {
    const p = d.pts, s = p.stock, bore = p.muzzle[1], zB = d.geo.rec[2];
    if (type === 'adj') {
      // receiver extension: ridged tube with the adjustment holes underneath, castle nut, end plate
      finish(b, f, 'rec');
      lathZW(b, 0, bore - 0.008, s - 0.03, [[0.0128, 0], [0.0145, 0.002], [0.0145, s - 0.03 - zB - 0.006], [0.0128, s - 0.03 - zB - 0.003]], 16, { capTop: true, capBot: true });
      hole(b, 0.01); for (let k = 0; k < 6; k++) cylB(b, 'y', 0, 0, s - 0.06 - k * 0.0125, bore - 0.0235, bore - 0.0226, 0.0024, 8, 0.0003);
      finish(b, f, 'steel'); const zn = zB + 0.012;
      lathZW(b, 0, bore - 0.008, zn, [[0.0172, 0], [0.0182, 0.0015], [0.0182, 0.008], [0.0172, 0.0095]], 18, { capTop: true, capBot: true });
      hole(b, 0.01); for (let k = 0; k < 6; k++) { const a = k * PI / 3; b.pushT(Math.cos(a) * 0.0183, bore - 0.008 + Math.sin(a) * 0.0183, zn - 0.0048, 0, 0, a); b.box(-0.0003, -0.0018, -0.0045, 0.0003, 0.0018, 0.0045); b.pop(); }
      finish(b, f, 'steel'); bbox(b, -0.016, bore - 0.03, zn - 0.0005, -0.004, bore + 0.006, zn + 0.0025, 0.001); // end plate with its sling loop
      // stock body: polymer shell with a cheek weld, release lever underneath, sling slot, rubber butt pad with ribs
      finish(b, f, 'furn'); b.gr = 0.25;
      ext(b, [[s - 0.13, bore + 0.016], [s - 0.095, bore + 0.026], [s - 0.004, bore + 0.028], [s + 0.002, bore + 0.02], [s + 0.002, bore - 0.072], [s - 0.03, bore - 0.078], [s - 0.07, bore - 0.045], [s - 0.13, bore - 0.03]], -0.019, 0.019, 0.004, 'x', 0.6);
      b.gr = 0;
      hole(b, 0.01); ext(b, [[s - 0.06, bore - 0.05], [s - 0.035, bore - 0.068], [s - 0.024, bore - 0.06], [s - 0.048, bore - 0.043]], -0.0195, 0.0195, 0.0008, 'x');
      finish(b, f, 'furn'); bbox(b, -0.006, bore - 0.034, s - 0.12, 0.006, bore - 0.026, s - 0.07, 0.002); // lock lever
      b.mat('rubber', [0.9, 0.9, 0.9]); b.edge = 0.35;
      ext(b, [[s + 0.001, bore + 0.026], [s + 0.014, bore + 0.026], [s + 0.016, bore + 0.018], [s + 0.016, bore - 0.072], [s + 0.012, bore - 0.078], [s + 0.001, bore - 0.078]], -0.0205, 0.0205, 0.003, 'x', 0.6);
      for (let k = 0; k < 7; k++) bbox(b, -0.0195, bore + 0.014 - k * 0.0135, s + 0.0155, 0.0195, bore + 0.018 - k * 0.0135, s + 0.0175, 0.0008);
    } else if (type === 'fold') {
      finish(b, f, 'steel');
      for (const y of [bore + 0.008, bore - 0.03]) cylB(b, 'z', 0.012, y, 0, s - 0.01, zB - 0.005, 0.005, 10, 0.001);
      finish(b, f, 'rec'); ext(b, [[zB - 0.006, bore - 0.036], [zB + 0.012, bore - 0.036], [zB + 0.014, bore - 0.03], [zB + 0.014, bore + 0.012], [zB - 0.006, bore + 0.014]], -0.004, 0.021, 0.002, 'x', 0.5); // hinge
      finish(b, f, 'steel'); cylB(b, 'y', 0.0175, bore - 0.038, zB + 0.004, bore - 0.038, bore + 0.016, 0.0035, 10, 0.0008);
      b.mat('rubber', [0.9, 0.9, 0.9]); b.edge = 0.35;
      ext(b, [[s - 0.012, bore + 0.02], [s + 0.006, bore + 0.02], [s + 0.008, bore + 0.012], [s + 0.008, bore - 0.054], [s + 0.004, bore - 0.06], [s - 0.012, bore - 0.06]], -0.017, 0.025, 0.004, 'x', 0.6);
    } else {
      finish(b, f, 'furn'); b.gr = 0.2;
      ext(b, [[zB - 0.005, bore + 0.03], [s - 0.004, bore + 0.034], [s + 0.006, bore + 0.026], [s + 0.006, bore - 0.088], [s - 0.035, bore - 0.094], [zB + 0.07, bore - 0.048], [zB + 0.025, bore - 0.03], [zB - 0.005, bore - 0.022]], -0.021, 0.021, 0.005, 'x', 0.55);
      b.gr = 0;
      // a thumbhole-like lightening cut, shown as a dark recess on both sides
      hole(b, 0.012); for (const sd of [-1, 1]) ext(b, [[zB + 0.07, bore - 0.03], [s - 0.07, bore - 0.026], [s - 0.05, bore - 0.06], [zB + 0.1, bore - 0.05]], sd * 0.021 - 0.0003, sd * 0.021 + 0.0003, 0.0002, 'x');
      finish(b, f, 'steel'); cylB(b, 'x', 0, bore - 0.07, s - 0.03, -0.0225, 0.0225, 0.0045, 10, 0.0009); // sling swivel stud
      b.mat('rubber', [0.9, 0.9, 0.9]); b.edge = 0.35;
      ext(b, [[s + 0.005, bore + 0.03], [s + 0.017, bore + 0.03], [s + 0.019, bore + 0.022], [s + 0.019, bore - 0.088], [s + 0.015, bore - 0.094], [s + 0.005, bore - 0.094]], -0.0222, 0.0222, 0.003, 'x', 0.6);
      for (let k = 0; k < 8; k++) bbox(b, -0.021, bore + 0.02 - k * 0.014, s + 0.0185, 0.021, bore + 0.024 - k * 0.014, s + 0.0205, 0.0008);
      if (type === 'riser') { // cheek riser on two posts with a locking knob
        finish(b, f, 'furn'); ext(b, [[s - 0.16, bore + 0.048], [s - 0.03, bore + 0.05], [s - 0.024, bore + 0.044], [s - 0.03, bore + 0.036], [s - 0.16, bore + 0.036]], -0.0175, 0.0175, 0.004, 'x', 0.6);
        finish(b, f, 'steel'); for (const z of [s - 0.14, s - 0.05]) cylB(b, 'y', 0, bore + 0.028, z, bore + 0.028, bore + 0.037, 0.003, 8, 0.0005);
        cylB(b, 'x', 0, bore + 0.031, s - 0.095, 0.017, 0.026, 0.006, 14, 0.0012);
      }
    }
  }
  // complete base mesh for one rifle-family weapon
  function rifle(id, d) {
    const f = FIN[d.geo.col], g = d.geo, p = d.pts, bore = p.muzzle[1], b = BG(), rw = g.rec[0] * RW;
    const parts = {};
    rifleBody(b, d, f, id === 'breacher' ? g.rec[3] + 0.006 : undefined, parts);
    if (id === 'breacher') {
      // pump gun: magazine tube under the barrel, saddle of spare shells on the receiver; no charging handle or port
      parts.ch = parts.portF = parts.portB = parts.chP = null;
      finish(b, f, 'steel'); cylB(b, 'z', 0, bore - 0.03, 0, g.rec[3] + 0.01, g.bar + 0.05, 0.0125, 14);
      finish(b, f, 'steel'); ext(b, [[-0.016, bore - 0.046], [0.016, bore - 0.046], [0.016, bore + 0.004], [0.008, bore + 0.012], [-0.008, bore + 0.012], [-0.016, bore + 0.004]], g.bar + 0.035, g.bar + 0.06, 0.0015, 'z', 0.6); // barrel clamp
      screw(b, 1, bore - 0.02, g.bar + 0.0475, 0.0024, 0.016);
      barrel(b, d, f, g.rec[3] + 0.01, g.bar, 0.011);
      b.mat('lamp', [0.95, 0.85, 0.6]); cylY(b, 0, bore + 0.01, bore + 0.016, g.bar + 0.012, 0.0022, 6); // bead
      finish(b, f, 'furn'); ext(b, [[-0.17, bore - 0.032], [-0.04, bore - 0.032], [-0.04, bore + 0.032], [-0.17, bore + 0.032]], -rw / 2 - 0.004, -rw / 2 + 0.0005, 0.0015, 'x');
      for (let k = 0; k < 4; k++) {
        b.mat('plain', [0.55, 0.08, 0.06]); b.edge = 0.3; cylB(b, 'x', 0, bore - 0.02, -0.16 + k * 0.032, -rw / 2 - 0.0335, -rw / 2 - 0.004, 0.0105, 12, 0.0008);
        b.mat('gunmetal', [0.85, 0.66, 0.34]); b.edge = 0.9; b.we = 0.6; cylB(b, 'x', 0, bore - 0.02, -0.16 + k * 0.032, -rw / 2 - 0.038, -rw / 2 - 0.0335, 0.011, 12, 0.0006); b.we = 0;
      }
      const pb = BG(); // pump (slides along the tube): ribbed polymer fore-end
      finish(pb, f, 'furn'); pb.gr = 0.55;
      lathZW(pb, 0, bore - 0.03, g.hg[0], [[0.019, 0], [0.0235, 0.008], [0.024, 0.012], [0.024, (g.hg[0] - g.hg[1]) - 0.012], [0.0235, (g.hg[0] - g.hg[1]) - 0.008], [0.019, g.hg[0] - g.hg[1]]], 16, { capTop: true, capBot: true });
      pb.gr = 0; pb.mat('polymer', [0.7, 0.7, 0.72]);
      for (let k = 0; k < 7; k++) lathZW(pb, 0, bore - 0.03, g.hg[0] - 0.03 - k * 0.019, [[0.0241, 0], [0.0252, 0.002], [0.0252, 0.006], [0.0241, 0.008]], 16, {});
      parts.pump = pb.toMesh();
      stock(b, d, f, 'fixed');
    } else if (id === 'anvil') {
      // machine gun: hinged feed cover with a latch, carry handle, heavy perforated barrel shroud, folded bipod
      finish(b, f, 'rec');
      const yT = p.rail[1] - 0.0078;
      ext(b, [[-rw / 2 - 0.004, yT - 0.024], [rw / 2 + 0.004, yT - 0.024], [rw / 2 + 0.004, yT - 0.006], [rw / 2 - 0.002, yT - 0.0005], [-rw / 2 + 0.002, yT - 0.0005], [-rw / 2 - 0.004, yT - 0.006]], -0.2, 0.04, 0.0025, 'z', 0.6);
      finish(b, f, 'steel'); b.gr = 0.4; bbox(b, -0.012, yT - 0.012, 0.036, 0.012, yT + 0.004, 0.05, 0.002); b.gr = 0; cylB(b, 'x', 0, yT - 0.014, -0.196, -rw / 2 - 0.006, rw / 2 + 0.006, 0.004, 10);
      handguard(b, d, f, false);
      finish(b, f, 'steel'); lathZW(b, 0, bore, g.hg[1], [[0.02, 0], [0.021, 0.003], [0.021, 0.137], [0.02, 0.14]], 16, { capTop: true });
      for (let k = 0; k < 5; k++) for (const s of [-1, 1]) slot(b, [s * 0.021, bore, g.hg[1] - 0.022 - k * 0.025], [0, 0, 1], [0, 1, 0], [s, 0, 0], 0.016, 0.008);
      barrel(b, d, f, g.hg[1] - 0.13, g.bar, 0.012);
      flashHider(b, d, f, g.bar + 0.004, 0.04, 0.015);
      finish(b, f, 'furn'); b.gr = 0.5; // carry handle
      ext(b, [[-0.27, bore + 0.03], [-0.255, bore + 0.03], [-0.25, bore + 0.068], [-0.21, bore + 0.068], [-0.205, bore + 0.03], [-0.19, bore + 0.03], [-0.198, bore + 0.078], [-0.31, bore + 0.082], [-0.316, bore + 0.074], [-0.275, bore + 0.07]], -0.0095, 0.0095, 0.003, 'x', 0.5);
      b.gr = 0;
      finish(b, f, 'steel'); // bipod folded under the guard
      for (const s of [-1, 1]) cylB(b, 'z', s * 0.014, bore - 0.04, 0, g.hg[1] + 0.02, g.hg[1] + 0.21, 0.005, 10);
      for (const s of [-1, 1]) { b.mat('rubber', [0.9, 0.9, 0.9]); cylB(b, 'z', s * 0.014, bore - 0.04, 0, g.hg[1] + 0.21, g.hg[1] + 0.228, 0.0062, 10); finish(b, f, 'steel'); }
      ext(b, [[-0.022, bore - 0.05], [0.022, bore - 0.05], [0.022, bore - 0.03], [-0.022, bore - 0.03]], g.hg[1] + 0.005, g.hg[1] + 0.03, 0.002, 'z');
      stock(b, d, f, 'fixed');
      frontPost(b, d, f, g.hg[1] + 0.02);
      parts.ch = parts.chP = null; // the machine gun is charged on the right; its cover and port take the visual load
    } else if (id === 'heron') {
      // bolt-action precision rifle: free-floated guard, heavy barrel and brake, round action, folded bipod; no carrier or charging handle
      parts.ch = parts.portF = parts.portB = parts.chP = null;
      handguard(b, d, f, true);
      barrel(b, d, f, g.hg[1] + 0.005, g.bar, 0.0128);
      brake(b, d, f, g.bar + 0.004, 0.075);
      stock(b, d, f, 'riser');
      frontPost(b, d, f, g.hg[1] + 0.02);
      finish(b, f, 'steel'); cylB(b, 'z', 0, bore + 0.008, 0, g.rec[2] - 0.012, g.rec[3] + 0.03, 0.0178, 18, 0.002);
      hole(b, 0.01); b.face([[0.0181, bore + 0.002, -0.01], [0.0181, bore + 0.002, -0.075], [0.0181, bore + 0.016, -0.075], [0.0181, bore + 0.016, -0.01]], [1, 0, 0], [0, 0, -1], [0, 1, 0]); // port in the round action
      finish(b, f, 'steel'); for (const s of [-1, 1]) cylB(b, 'z', s * 0.014, bore - 0.044, 0, g.hg[1] + 0.02, g.hg[1] + 0.24, 0.005, 10);
      ext(b, [[-0.022, bore - 0.054], [0.022, bore - 0.054], [0.022, bore - 0.034], [-0.022, bore - 0.034]], g.hg[1] + 0.005, g.hg[1] + 0.03, 0.002, 'z');
      // bolt: body, handle and knob, worked back and forward after every shot
      const bb = BG(); finish(bb, f, 'steel'); bb.gr = 0.5;
      bb.mat('gunmetal', [0.62, 0.62, 0.64]); bb.we = 0.6; cylB(bb, 'z', 0, bore + 0.008, 0, g.rec[2] + 0.012, g.rec[2] - 0.02, 0.0105, 14, 0.0012); bb.we = 0;
      finish(bb, f, 'steel'); bb.gr = 0.5;
      cylB(bb, 'x', 0, bore + 0.006, 0.042, 0.012, rw / 2 + 0.046 + (0.064 * (1 - RW)) / 2, 0.0045, 10);
      bb.mat('polymer', [0.8, 0.8, 0.82]); bb.edge = 0.5; ell(bb, rw / 2 + 0.054 + (0.064 * (1 - RW)) / 2, bore + 0.004, 0.042, 0.0115, 0.0115, 0.0125, 14, 8);
      parts.pump = bb.toMesh();
    } else if (id === 'wasp' || id === 'hornet') {
      handguard(b, d, f, true);
      barrel(b, d, f, g.hg[1] + 0.005, g.bar, 0.0095);
      finish(b, f, 'steel'); lathZW(b, 0, p.muzzle[1], g.bar + 0.002, [[0.011, 0], [0.012, 0.004], [0.012, 0.016], [0.0105, 0.02]], 12, { capTop: true });
      hole(b, 0.006); lathZ(b, 0, p.muzzle[1], g.bar - 0.0182, [[0.0045, 0], [0.0045, 0.0002]], 10, { capTop: true });
      finish(b, f, 'furn'); b.gr = 0.6; // built-in vertical grip at the support hand, finger grooves
      b.pushT(0, bore - g.hg[2] * 0.56, p.fore[2] - 0.005, 0, 0.12, 0);
      b.lathe([[0.012, -0.09], [0.0158, -0.086], [0.0155, -0.074], [0.0142, -0.066], [0.0155, -0.056], [0.0142, -0.046], [0.0155, -0.036], [0.0142, -0.026], [0.0152, -0.012], [0.013, 0.004]], 14, { capBot: true });
      b.pop(); b.gr = 0;
      // charging tube on the left; its handle is the moving part
      finish(b, f, 'steel'); cylB(b, 'z', -rw / 2 - 0.007, bore + 0.012, 0, -0.02, -0.16, 0.0075, 12);
      hole(b, 0.01); b.face([[-rw / 2 - 0.0146, bore + 0.009, -0.14], [-rw / 2 - 0.0146, bore + 0.009, -0.03], [-rw / 2 - 0.0146, bore + 0.015, -0.03], [-rw / 2 - 0.0146, bore + 0.015, -0.14]], [-1, 0, 0], [0, 0, 1], [0, 1, 0]);
      const c = BG(); finish(c, f, 'steel'); c.gr = 0.5;
      ext(c, [[-0.147, bore + 0.009], [-0.139, bore + 0.009], [-0.137, bore + 0.015], [-0.149, bore + 0.015]], -rw / 2 - 0.025, -rw / 2 - 0.006, 0.0012, 'x');
      c.mat('polymer', [0.8, 0.8, 0.82]); c.edge = 0.5; cylB(c, 'z', -rw / 2 - 0.026, bore + 0.012, 0, -0.137, -0.151, 0.0058, 12, 0.0015);
      parts.ch = c.toMesh(); parts.chMax = 0.09; parts.chP = [-rw / 2 - 0.026, bore + 0.012, -0.144]; parts.chHand = [-0.03, -0.025, 0.07];
      stock(b, d, f, 'fold');
      frontPost(b, d, f, g.hg[1] + 0.015);
    } else {
      handguard(b, d, f, true);
      barrel(b, d, f, g.hg[1] + 0.005, g.bar, id === 'kestrel' ? 0.0095 : 0.011);
      // low-profile gas block just ahead of the hand guard, pinned
      finish(b, f, 'steel'); ext(b, [[-0.013, bore - 0.012], [0.013, bore - 0.012], [0.013, bore + 0.018], [0.008, bore + 0.022], [-0.008, bore + 0.022], [-0.013, bore + 0.018]], g.hg[1] - 0.026, g.hg[1] - 0.002, 0.0016, 'z', 0.5);
      for (const y of [bore + 0.004, bore - 0.006]) cylB(b, 'x', 0, y, g.hg[1] - 0.014, -0.0135, 0.0135, 0.0018, 8, 0.0004);
      if (id === 'kestrel' || id === 'talon') flashHider(b, d, f, g.bar + 0.004);
      else brake(b, d, f, g.bar + 0.004);
      stock(b, d, f, g.stockT);
      frontPost(b, d, f, g.hg[1] + 0.018);
      if (id === 'talon') { // burst rifle: ribbed polymer guard over the rail, a selector block on the left
        finish(b, f, 'furn'); b.gr = 0.4;
        ext(b, [[-g.hg[2] / 2 - 0.003, bore - 0.03], [g.hg[2] / 2 + 0.003, bore - 0.03], [g.hg[2] / 2 + 0.003, bore + 0.006], [-g.hg[2] / 2 - 0.003, bore + 0.006]], g.hg[1] + 0.03, g.hg[0] - 0.02, 0.004, 'z', 0.6);
        b.gr = 0; b.mat('polymer', [0.75, 0.75, 0.78]); b.edge = 0.5;
        for (let k = 0; k < 5; k++) bbox(b, -g.hg[2] / 2 - 0.0045, bore - 0.024, g.hg[1] + 0.05 + k * 0.035, g.hg[2] / 2 + 0.0045, bore - 0.004, g.hg[1] + 0.062 + k * 0.035, 0.002);
        finish(b, f, 'steel'); bbox(b, -rw / 2 - 0.005, -0.022, -0.02, -rw / 2 + 0.001, -0.008, 0.01, 0.002);
      }
      if (id === 'bastion') { // battle rifle: heavier gas tube and a cheek piece
        finish(b, f, 'steel'); cylB(b, 'z', 0, bore + 0.022, 0, g.hg[1] + 0.004, g.hg[1] - 0.04, 0.008, 12);
        finish(b, f, 'furn'); ext(b, [[p.stock - 0.17, bore + 0.03], [p.stock - 0.05, bore + 0.03], [p.stock - 0.045, bore + 0.04], [p.stock - 0.055, bore + 0.047], [p.stock - 0.17, bore + 0.046]], -0.019, 0.019, 0.004, 'x', 0.6);
      }
    }
    // rear iron sight (hidden when an optic is mounted)
    const rb = BG();
    if (id === 'breacher') { // ghost ring
      finish(rb, f, 'steel'); const y = p.sight[1], z = p.sight[2];
      ext(rb, [[-0.014, p.rail[1] - 0.001], [0.014, p.rail[1] - 0.001], [0.014, p.rail[1] + 0.006], [-0.014, p.rail[1] + 0.006]], z - 0.016, z + 0.016, 0.0015, 'z');
      lathZW(rb, 0, y, z + 0.002, [[0.0055, 0], [0.0085, 0.001], [0.0085, 0.004], [0.0055, 0.005]], 16, {});
      for (const s of [-1, 1]) ext(rb, [[s * 0.009, p.rail[1] + 0.003], [s * 0.013, p.rail[1] + 0.003], [s * 0.013, y + 0.009], [s * 0.009, y + 0.009]], z - 0.005, z + 0.006, 0.001, 'z');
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
    ext(b, [[0.016, bore + 0.017], [-0.06, bore + 0.017], [-0.072, bore + 0.012], [-0.072, cy - 0.027], [0.016, cy - 0.027], [0.016, cy - 0.015], [-0.062, cy - 0.015], [-0.062, bore + 0.006], [0.012, bore + 0.006]], -0.0105, 0.0105, 0.002, 'x', 0.3);
    ext(b, [[0.0, cy - 0.027], [0.016, cy - 0.027], [0.016, bore + 0.017], [0.0, bore + 0.017]], -0.0135, 0.0135, 0.0025, 'x'); // recoil shield
    finish(b, f, 'steel');
    cylB(b, 'z', 0, bore, 0, -0.07, zm, 0.0088, 14);
    ext(b, [[-0.0062, bore - 0.023], [0.0062, bore - 0.023], [0.0062, bore - 0.004], [-0.0062, bore - 0.004]], zm + 0.003, -0.07, 0.0018, 'z'); // under-lug
    ext(b, [[-0.0045, bore + 0.005], [0.0045, bore + 0.005], [0.0045, bore + 0.0115], [0.003, bore + 0.0125], [-0.003, bore + 0.0125], [-0.0045, bore + 0.0115]], zm + 0.004, -0.066, 0.0008, 'z'); // rib
    hole(b, 0.004); lathZ(b, 0, bore, zm - 0.0002, [[0.0047, 0], [0.0047, 0.0006]], 10, { capTop: true });
    finish(b, f, 'steel');
    bbox(b, -0.0016, bore + 0.011, zm + 0.008, 0.0016, p.sight[1], zm + 0.022, 0.0005); // front blade
    for (const s of [-1, 1]) bbox(b, s * 0.0025, bore + 0.016, 0.004, s * 0.0085, p.sight[1] + 0.001, 0.014, 0.001); // rear notch
    b.gr = 0.4; ext(b, [[0.014, bore + 0.006], [0.026, bore + 0.006], [0.036, bore + 0.03], [0.034, bore + 0.034], [0.022, bore + 0.032], [0.016, bore + 0.024]], -0.0042, 0.0042, 0.0012, 'x', 0.6); b.gr = 0; // hammer and spur
    screw(b, -1, cy - 0.019, -0.04, 0.0022, -0.0105); screw(b, -1, cy - 0.005, 0.008, 0.0022, -0.0135);
    b.mat('wood', [0.5, 0.3, 0.16]); b.edge = 0.55; b.gr = 0.5;
    ext(b, [[-0.004, cy - 0.025], [0.03, cy - 0.025], [0.04, -0.05], [0.052, -0.09], [0.049, -0.108], [0.04, -0.114], [0.012, -0.11], [0.006, -0.09], [0.004, -0.066], [-0.002, -0.048], [-0.006, -0.03]], -0.0158, 0.0158, 0.005, 'x', 0.7);
    b.gr = 0; finish(b, f, 'steel'); screw(b, 1, -0.07, 0.025, 0.0028, 0.0158); screw(b, -1, -0.07, 0.025, 0.0028, -0.0158);
    trigger(b, f, -0.05, 0.002, -0.014, cy - 0.025);
    parts.base = b.toMesh();
    const c = BW(0.85); finish(c, f, 'steel');
    lathZW(c, 0, 0, 0, [[0.0176, 0], [0.019, 0.0018], [0.019, 0.0532], [0.0176, 0.055]], 24, { capTop: true, capBot: true });
    hole(c, 0.02);
    for (let k = 0; k < 6; k++) {
      const a = PI / 2 + PI / 6 + k * PI / 3; c.pushT(Math.cos(a) * 0.0188, Math.sin(a) * 0.0188, -0.0275, 0, 0, a); c.box(-0.0012, -0.003, -0.019, 0.0006, 0.003, 0.019); c.pop();
      const ac = PI / 2 + k * PI / 3; lathZ(c, Math.cos(ac) * 0.0125, Math.sin(ac) * 0.0125, -0.0551, [[0.0047, 0], [0.0047, 0.0004]], 8, { capTop: true });
    }
    parts.cyl = c.toMesh(); parts.cylY = cy; parts.cylZ = -0.004; parts.crane = [-0.009, cy - 0.021]; // the cylinder swings out to the left about the crane pin
    parts.rear = null;
    return parts;
  }
  // striker-fired pistol: polymer frame with stippled panels and an accessory rail, steel slide with chamfered top,
  // serrations, sights, extractor and the barrel hood showing in the port
  function pistol(d) {
    if (d.revolver) return revolver(d);
    const f = FIN[d.geo.col], p = d.pts, b = BG(), parts = {};
    finish(b, f, 'furn'); b.gr = 0.5;
    ext(b, [[-0.155, 0.021], [0.05, 0.021], [0.057, 0.012], [0.06, -0.004], [0.053, -0.012], [0.066, -0.1], [0.063, -0.113], [0.053, -0.118], [0.018, -0.115], [0.011, -0.1], [0.006, -0.082], [0.002, -0.068], [-0.001, -0.056], [-0.003, -0.042], [-0.006, -0.026], [-0.012, -0.014], [-0.06, -0.008], [-0.155, -0.008]], -0.0145, 0.0145, 0.003, 'x', 0.6);
    b.gr = 0; b.uv(0, 0, 4.5);
    for (const s of [-1, 1]) ext(b, [[0.008, -0.022], [0.046, -0.022], [0.058, -0.1], [0.022, -0.106], [0.012, -0.08], [0.006, -0.05]], s * 0.0145 - 0.0007, s * 0.0145 + 0.0007, 0.0005, 'x');
    b.uv(0, 0, 1);
    // accessory rail slots under the dust cover
    hole(b, 0.012); for (let k = 0; k < 3; k++) b.face([[-0.006, -0.0082, -0.126 + k * 0.012], [0.006, -0.0082, -0.126 + k * 0.012], [0.006, -0.0082, -0.12 + k * 0.012], [-0.006, -0.0082, -0.12 + k * 0.012]], [0, -1, 0], [1, 0, 0], [0, 0, 1]);
    trigger(b, f, -0.062, -0.006, -0.036, -0.008);
    finish(b, f, 'steel'); b.gr = 0.4;
    bbox(b, 0.0135, 0.004, -0.006, 0.0172, 0.012, 0.014, 0.0012); // slide stop
    ext(b, [[-0.044, 0.004], [-0.03, 0.004], [-0.03, 0.009], [-0.044, 0.009]], -0.0165, 0.0165, 0.0008, 'x'); // takedown lever
    b.gr = 0; b.mat('polymer', [0.6, 0.6, 0.62]); b.edge = 0.5; ext(b, [[0.02, -0.112], [0.057, -0.116], [0.061, -0.124], [0.02, -0.124]], -0.0155, 0.0155, 0.002, 'x'); // magazine base pad
    parts.base = b.toMesh();
    // slide (moves back when firing, locks back when empty)
    const s = BG();
    finish(s, f, 'rec'); s.gr = 0.2;
    ext(s, [[-0.0152, 0.021], [0.0152, 0.021], [0.0152, 0.05], [0.0105, 0.061], [-0.0105, 0.061], [-0.0152, 0.05]], -0.165, 0.058, 0.0025, 'z', 0.3);
    s.gr = 0; hole(s, 0.006);
    for (let k = 0; k < 7; k++) for (const sd of [-1, 1]) bbox(s, sd * 0.0151, 0.026, 0.051 - k * 0.0055, sd * 0.0156, 0.056, 0.0485 - k * 0.0055, 0.0002); // rear serrations
    for (let k = 0; k < 5; k++) for (const sd of [-1, 1]) bbox(s, sd * 0.0151, 0.03, -0.142 + k * 0.0055, sd * 0.0156, 0.054, -0.1445 + k * 0.0055, 0.0002); // front serrations
    hole(s, 0.004); s.face([[0.0154, 0.037, -0.012], [0.0154, 0.037, -0.07], [0.0154, 0.06, -0.07], [0.0154, 0.06, -0.012]], [1, 0, 0], [0, 0, -1], [0, 1, 0]); // port
    s.mat('gunmetal', [0.62, 0.62, 0.64]); s.we = 1; bbox(s, -0.01, 0.046, -0.07, 0.0152, 0.0605, -0.034, 0.0012); s.we = 0; // barrel hood
    finish(s, f, 'steel'); bbox(s, 0.0148, 0.044, -0.01, 0.0168, 0.05, 0.024, 0.0007); // extractor
    finish(s, f, 'steel'); lathZW(s, 0, p.muzzle[1], -0.163, [[0.0065, 0], [0.0065, 0.004]], 12, { capTop: true });
    hole(s, 0.003); lathZ(s, 0, p.muzzle[1], -0.1672, [[0.0046, 0], [0.0046, 0.0006]], 10, { capTop: true });
    finish(s, f, 'steel');
    ext(s, [[-0.0016, 0.06], [0.0016, 0.06], [0.0016, p.sight[1]], [-0.0016, p.sight[1]]], -0.152, -0.145, 0.0004, 'z'); // front post
    ext(s, [[-0.009, 0.059], [0.009, 0.059], [0.009, p.sight[1] + 0.001], [0.0025, p.sight[1] + 0.001], [0.0025, p.sight[1] - 0.005], [-0.0025, p.sight[1] - 0.005], [-0.0025, p.sight[1] + 0.001], [-0.009, p.sight[1] + 0.001]], 0.03, 0.041, 0.0008, 'z', 0.2); // rear notch
    s.mat('lamp', [0.5, 1, 0.6]); s.em = 18; bbox(s, -0.001, p.sight[1] - 0.003, -0.1525, 0.001, p.sight[1] - 0.001, -0.1515, 0.0002); s.em = 0;
    s.mat('lamp', [0.5, 1, 0.6]); s.em = 10; for (const sd of [-1, 1]) bbox(s, sd * 0.0058 - 0.001, p.sight[1] - 0.003, 0.0295, sd * 0.0058 + 0.001, p.sight[1] - 0.001, 0.0305, 0.0002); s.em = 0;
    parts.slide = s.toMesh();
    parts.rear = null;
    return parts;
  }
  // a cartridge lying in a magazine's feed lips: brass case and copper bullet, pointing forward (-z), at (0, y, z)
  function round(b, y, z, r = 0.0048, L = 0.036, nose = 0.022, pistol = false) {
    b.mat('gunmetal', [0.88, 0.67, 0.33]); b.we = 0.25; b.edge = 0.6;
    lathZW(b, 0, y, z + L * 0.5, [[r * 0.9, 0], [r, 0.0015], [r, L * (pistol ? 0.95 : 0.78)], [r * 0.8, L * (pistol ? 0.98 : 0.84)], [r * 0.72, L]], 10, { capBot: true });
    b.mat('gunmetal', [0.75, 0.42, 0.25]);
    lathZ(b, 0, y, z - L * 0.5, [[r * 0.72, 0], [r * 0.7, nose * 0.4], [r * 0.5, nose * 0.75], [r * 0.15, nose]], 10, {});
    b.we = 0;
  }
  // magazine in its own space: origin at the bottom of the magazine well, the body hangs down L metres
  function magazine(type, L, col) {
    const b = BW(0.6), f = FIN[col];
    if (type === 'pistol') {
      b.pushT(0, 0, 0, 0, -0.26, 0);
      b.mat('gunmetal', [0.5, 0.5, 0.52]); b.edge = 0.85; ext(b, [[-0.016, -0.004], [0.016, -0.004], [0.016, 0.075], [-0.016, 0.075]], -0.011, 0.011, 0.0025, 'x', 0.6);
      b.mat('polymer', [0.6, 0.6, 0.62]); b.edge = 0.5; b.gr = 0.5; ext(b, [[-0.02, -0.014], [0.021, -0.014], [0.021, -0.002], [-0.02, -0.002]], -0.0135, 0.0135, 0.0025, 'x'); b.gr = 0;
      round(b, 0.079, -0.002, 0.0047, 0.019, 0.012, true);
      b.pop();
      return b.toMesh();
    }
    if (type === 'speed') { // revolver speed loader: six rounds around a knurled knob
      // centred on the cylinder axis, rounds pointing forward from z 0.002 so they sit in the chambers when it is at the cylinder's rear face
      b.mat('gunmetal', [0.5, 0.5, 0.52]); cylB(b, 'z', 0, 0, 0, 0.012, 0.002, 0.017, 18, 0.0015);
      b.mat('rubber', [0.9, 0.9, 0.9]); b.edge = 0.3; lathZW(b, 0, 0, 0.026, [[0.007, 0], [0.0075, 0.002], [0.0075, 0.012], [0.007, 0.014]], 14, { capTop: true });
      b.mat('gunmetal', [0.88, 0.67, 0.33]); b.edge = 0.6;
      for (let k = 0; k < 6; k++) { const a = PI / 2 + k * PI / 3; lathZ(b, Math.cos(a) * 0.0125, Math.sin(a) * 0.0125, 0.002, [[0.0045, 0], [0.0045, 0.03], [0.003, 0.036]], 8, { capTop: true }); }
      return b.toMesh();
    }
    if (type === 'boxlmg') {
      finish(b, f, 'furn'); b.gr = 0.3; ext(b, [[-0.072, -L], [0.068, -L], [0.068, 0.022], [-0.072, 0.022]], -0.042, 0.042, 0.006, 'x', 0.6); b.gr = 0;
      b.mat('polymer', [0.6, 0.6, 0.62]);
      for (const s of [-1, 1]) ext(b, [[-0.05, -L * 0.75], [0.045, -L * 0.75], [0.045, -L * 0.15], [-0.05, -L * 0.15]], s * 0.042 - 0.0015, s * 0.042 + 0.0015, 0.001, 'x');
      b.mat('webbing', [0.5, 0.5, 0.48]); b.edge = 0.2; bbox(b, -0.03, -L - 0.004, -0.03, 0.03, -L + 0.004, 0.03, 0.003);
      return b.toMesh();
    }
    // curved, box and stick magazines: a side profile bent forward by 'bend', extruded across x, with grip ribs and a base plate
    const P = { curve: [0.027, 0.012, 0.055], ak: [0.029, 0.0125, 0.085], box: [0.031, 0.0145, 0.02], stick: [0.018, 0.0105, 0.01] }[type] || [0.027, 0.012, 0.03];
    const hd = P[0], hx = P[1], bend = P[2];
    const zc = t => -bend * t * t, yAt = t => 0.032 - (L + 0.032) * t;
    const back = [], front = [];
    for (let k = 0; k <= 8; k++) { const t = k / 8; back.push([zc(t) + hd, yAt(t)]); front.push([zc(t) - hd, yAt(t)]); }
    const poly = back.concat(front.reverse());
    if (type === 'ak') { b.mat('gunmetal', [0.3, 0.3, 0.32]); b.edge = 0.95; } else if (type === 'box') { b.mat('gunmetal', [0.5, 0.5, 0.52]); b.edge = 0.9; } else { b.mat('polymer', col === 'black' ? [0.9, 0.9, 0.93] : [0.75, 0.73, 0.7]); b.edge = 0.5; }
    ext(b, poly, -hx, hx, 0.0022, 'x', 0.5);
    // ribs across the lower half (anti-slip), a witness window strip on the box magazine
    if (type === 'ak') { // stamped steel: three ribs running down each side along the curve
      b.mat('gunmetal', [0.34, 0.34, 0.36]); b.edge = 1; b.we = 0.5;
      for (const s of [-1, 1]) for (const off of [-0.55, 0, 0.55]) {
        const A = [], Bk = []; for (let k = 0; k <= 10; k++) { const t = 0.1 + k * 0.08; A.push([zc(t) + hd * off + 0.0016, yAt(t)]); Bk.push([zc(t) + hd * off - 0.0016, yAt(t)]); }
        if (!LO) ext(b, A.concat(Bk.reverse()), s * hx - 0.0008, s * hx + 0.0008, 0.0004, 'x', 0.3);
      }
      b.we = 0;
    } else { b.mat('polymer', [0.7, 0.7, 0.72]); b.edge = 0.45; b.gr = 0.45; }
    if (type !== 'ak') for (const s of [-1, 1]) for (let k = 0; k < 6; k++) { const t = 0.46 + k * 0.075, z = zc(t); ext(b, [[z - hd * 0.78, yAt(t) - 0.0016], [z + hd * 0.78, yAt(t) - 0.0016], [z + hd * 0.78, yAt(t) + 0.0016], [z - hd * 0.78, yAt(t) + 0.0016]], s * hx - 0.0009, s * hx + 0.0009, 0.0005, 'x'); }
    b.gr = 0;
    if (type === 'box') { hole(b, 0.01); for (let k = 0; k < 4; k++) { const t = 0.15 + k * 0.08; b.face([[-hx - 0.0002, yAt(t) - 0.002, zc(t) + hd * 0.2], [-hx - 0.0002, yAt(t) - 0.002, zc(t) + hd * 0.5], [-hx - 0.0002, yAt(t) + 0.002, zc(t) + hd * 0.5], [-hx - 0.0002, yAt(t) + 0.002, zc(t) + hd * 0.2]], [-1, 0, 0], [0, 0, 1], [0, 1, 0]); } }
    const zt = zc(1);
    if (type === 'ak') { b.mat('gunmetal', [0.32, 0.32, 0.34]); b.edge = 0.95; b.gr = 0.3; } else { b.mat('polymer', [0.6, 0.6, 0.62]); b.edge = 0.55; b.gr = 0.55; }
    ext(b, [[zt - hd - 0.005, -L - 0.013], [zt + hd + 0.004, -L - 0.013], [zt + hd + 0.006, -L - 0.006], [zt + hd + 0.004, -L + 0.002], [zt - hd - 0.004, -L + 0.002]], -hx - 0.0022, hx + 0.0022, 0.0022, 'x', 0.5); // base plate
    b.gr = 0;
    b.mat('gunmetal', [0.5, 0.5, 0.52]); b.edge = 0.9; for (const s of [-1, 1]) bbox(b, s * hx * 0.45 - 0.0015, 0.029, -hd * 0.8, s * hx * 0.45 + 0.0015, 0.0345, hd * 0.6, 0.0006); // feed lips
    round(b, 0.035, -hd * 0.1, 0.0048, 0.036, 0.022);
    return b.toMesh();
  }

  // ------------------------------------------------ optics and attachments (origins at their mounting points)
  function optic(name) {
    const b = BW(0.85), O = WP.OPTICS[name], h = O.h;
    // mount: clamps the rail with a cross bolt and a throw knob; then the sight body (bevelled), with an open window
    const mount = (w, z0, z1) => {
      b.mat('anodized', [0.6, 0.6, 0.64]);
      ext(b, [[-w, -0.0025], [w, -0.0025], [w, 0.009], [w - 0.002, 0.012], [-w + 0.002, 0.012], [-w, 0.009]], z0, z1, 0.0015, 'z', 0.4);
      b.mat('gunmetal', [0.55, 0.55, 0.57]); cylB(b, 'x', 0, 0.002, (z0 + z1) / 2, -w - 0.003, w + 0.002, 0.0028, 10, 0.0006);
      b.mat('anodized', [0.6, 0.6, 0.64]); cylB(b, 'x', 0, 0.002, (z0 + z1) / 2, w + 0.002, w + 0.006, 0.006, 14, 0.0012);
      hole(b, 0.02); lathX(b, w + 0.006, 0.002, (z0 + z1) / 2, [[0.0024, 0], [0.0024, 0.0002]], 6, { capTop: true });
    };
    if (name === 'reflex') {
      mount(0.0125, -0.022, 0.024);
      b.mat('anodized', [0.6, 0.6, 0.64]);
      for (const sd of [-1, 1]) ext(b, [[sd * 0.0104, 0.009], [sd * 0.016, 0.009], [sd * 0.0166, h + 0.004], [sd * 0.0138, h + 0.0145], [sd * 0.0104, h + 0.011]], -0.021, -0.005, 0.0016, 'z', 0.6);
      ext(b, [[-0.0139, h + 0.0108], [0.0139, h + 0.0108], [0.0128, h + 0.0172], [0.006, h + 0.0195], [-0.006, h + 0.0195], [-0.0128, h + 0.0172]], -0.021, -0.005, 0.0016, 'z', 0.9);
      ext(b, [[-0.0095, 0.009], [0.0095, 0.009], [0.0095, h - 0.008], [0.0065, h - 0.004], [-0.0065, h - 0.004], [-0.0095, h - 0.008]], 0.005, 0.021, 0.0016, 'z', 0.5); // emitter housing
      hole(b, 0.02); bbox(b, -0.0015, h - 0.0075, 0.0045, 0.0015, h - 0.0045, 0.0052, 0.0004); // emitter window
      b.mat('rubber', [0.8, 0.8, 0.82]); b.edge = 0.3; for (const y of [0.016, 0.024]) cylB(b, 'x', 0, y, 0.013, 0.0094, 0.0118, 0.0028, 10, 0.0006);
      b.mat('glass'); b.face([[-0.0104, 0.0095, -0.0205], [0.0104, 0.0095, -0.0205], [0.0104, 0.0115, -0.0205], [-0.0104, 0.0115, -0.0205]], [0, 0, 1], [1, 0, 0], [0, 1, 0]); // lens edge
    } else if (name === 'holo') {
      mount(0.016, -0.034, 0.042);
      b.mat('anodized', [0.6, 0.6, 0.64]);
      ext(b, [[-0.0165, 0.009], [0.0165, 0.009], [0.0165, 0.017], [-0.0165, 0.017]], -0.034, 0.042, 0.002, 'z'); // body under the window
      for (const sd of [-1, 1]) ext(b, [[sd * 0.0148, 0.012], [sd * 0.0215, 0.012], [sd * 0.0215, h + 0.016], [sd * 0.0185, h + 0.022], [sd * 0.0148, h + 0.019]], -0.034, 0.012, 0.0018, 'z', 0.5);
      ext(b, [[-0.0192, h + 0.0185], [0.0192, h + 0.0185], [0.0185, h + 0.0235], [-0.0185, h + 0.0235]], -0.034, 0.012, 0.0018, 'z');
      ext(b, [[-0.0148, 0.016], [0.0148, 0.016], [0.0148, 0.024], [-0.0148, 0.024]], -0.034, -0.026, 0.0012, 'z'); // window bottom frame
      b.mat('polymer', [0.8, 0.8, 0.82]); b.edge = 0.5;
      cylB(b, 'x', 0, 0.006, -0.026, -0.0175, 0.0175, 0.0085, 14, 0.0016); // battery cap
      for (let k = 0; k < 3; k++) { b.mat('rubber', [0.8, 0.8, 0.82]); ext(b, [[-0.012 + k * 0.009, 0.012], [-0.006 + k * 0.009, 0.012], [-0.006 + k * 0.009, 0.018], [-0.012 + k * 0.009, 0.018]], 0.034, 0.042, 0.001, 'z'); }
      b.mat('glass'); b.face([[-0.0148, 0.0245, -0.0336], [0.0148, 0.0245, -0.0336], [0.0148, 0.0265, -0.0336], [-0.0148, 0.0265, -0.0336]], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
    } else if (name === 'x3') {
      b.mat('anodized', [0.12, 0.12, 0.13]);
      for (const z of [-0.045, 0.04]) { bbox(b, -0.013, -0.002, z - 0.008, 0.013, h - 0.01, z + 0.008, 0.003); lathZW(b, 0, h, z + 0.009, [[0.0165, 0], [0.0165, 0.018]], 14, {}); }
      lathZW(b, 0, h, 0.105, [[0.0175, 0], [0.0195, 0.004], [0.0195, 0.04], [0.0142, 0.058], [0.0142, 0.15], [0.0225, 0.19], [0.0228, 0.225]], 18, {});
      lathZW(b, 0, h, 0.105, [[0.0165, 0.0], [0.0165, 0.003]], 18, {});
      b.mat('glass'); lathZW(b, 0, h, -0.108, [[0.021, 0], [0.021, 0.0008]], 18, { capTop: true, capBot: true });
      b.mat('anodized', [0.12, 0.12, 0.13]); cylY(b, 0, h + 0.012, h + 0.03, -0.005, 0.0115, 12); cylX(b, 0.012, 0.03, h, -0.005, 0.0115, 12);
      b.mat('rubber', [0.06, 0.06, 0.06]); lathZW(b, 0, h, 0.112, [[0.0205, 0], [0.0205, 0.012]], 18, {});
    } else if (name === 'x6') {
      b.mat('anodized', [0.1, 0.1, 0.11]);
      for (const z of [-0.06, 0.05]) { bbox(b, -0.014, -0.002, z - 0.009, 0.014, h - 0.012, z + 0.009, 0.003); lathZW(b, 0, h, z + 0.01, [[0.0175, 0], [0.0175, 0.02]], 14, {}); }
      lathZW(b, 0, h, 0.13, [[0.018, 0], [0.021, 0.006], [0.021, 0.05], [0.0155, 0.07], [0.0155, 0.2], [0.028, 0.25], [0.0285, 0.3], [0.0285, 0.35]], 20, {});
      lathZW(b, 0, h, 0.13, [[0.0168, 0.0], [0.0168, 0.003]], 18, {});
      b.mat('glass'); lathZW(b, 0, h, -0.218, [[0.0275, 0], [0.0275, 0.0008]], 20, { capTop: true, capBot: true });
      b.mat('anodized', [0.1, 0.1, 0.11]); cylY(b, 0, h + 0.013, h + 0.036, -0.005, 0.013, 12); cylX(b, 0.013, 0.036, h, -0.005, 0.013, 12); cylX(b, -0.03, -0.013, h, -0.005, 0.011, 12);
      b.mat('rubber', [0.06, 0.06, 0.06]); lathZW(b, 0, h, 0.138, [[0.0215, 0], [0.0215, 0.014]], 18, {});
    }
    return b.toMesh();
  }
  function compensator() {
    const b = BW(0.8);
    b.mat('gunmetal', [0.28, 0.28, 0.3]); bbox(b, -0.0155, -0.014, -0.05, 0.0155, 0.014, 0.004, 0.004);
    b.mat('gunmetal', [0.04, 0.04, 0.04]);
    for (let k = 0; k < 3; k++) { bbox(b, -0.006, 0.0135, -0.012 - k * 0.013, 0.006, 0.0148, -0.019 - k * 0.013, 0.001); for (const s of [-1, 1]) bbox(b, s * 0.015, -0.006, -0.01 - k * 0.013, s * 0.0162, 0.006, -0.018 - k * 0.013, 0.001); }
    lathZ(b, 0, 0, -0.0498, [[0.006, 0], [0.006, 0.0003]], 10, { capTop: true });
    return b.toMesh();
  }
  function foregrip() {
    const b = BW(0.5); b.gr = 0.5;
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

  // ------------------------------------------------ AK-47 (AKM pattern): stamped receiver with trunnion rivets, ribbed dust cover,
  // wooden furniture (stock, pistol grip, lower and upper hand guard), gas tube, tangent rear sight, hooded front sight,
  // slant brake, cleaning rod, sling loops; the charging handle on the right rides with the bolt carrier
  function akRifle(id, d) {
    const f = FIN[d.geo.col], p = d.pts, bore = p.muzzle[1], b = BG(), parts = {};
    const hw = 0.0163, zB = 0.068, zF = -0.232, yBot = -0.006, yTop = 0.041, sy = p.sight[1];
    const woodM = (k = 1) => { b.mat('wood', [0.56 * k, 0.29 * k, 0.14 * k]); b.flags = b.paint ? 2 : 0; b.edge = 0.45; b.gr = 0.35; return b; };
    // ---- receiver: stamped sheet with a thicker lower edge, a little rise at the rear tang
    finish(b, f, 'rec');
    ext(b, [[zB, -0.004], [zB, yTop], [zF, yTop], [zF, yBot], [-0.03, yBot], [0.03, yBot], [0.05, yBot + 0.002], [zB - 0.004, -0.006]], -hw, hw, 0.0016, 'x', 0.3);
    // reinforcing rails along the lower edge and the magazine well lip
    b.we = 0.4; bbox(b, -hw - 0.0008, yBot, zF + 0.01, hw + 0.0008, yBot + 0.004, zB - 0.01, 0.0008);
    bbox(b, -hw - 0.0014, yBot - 0.003, p.mag[2] - 0.04, hw + 0.0014, yBot + 0.002, p.mag[2] + 0.036, 0.001); b.we = 0;
    // magazine well opening, dark
    hole(b, 0.006); b.face([[-hw + 0.002, yBot - 0.0031, p.mag[2] + 0.033], [hw - 0.002, yBot - 0.0031, p.mag[2] + 0.033], [hw - 0.002, yBot - 0.0031, p.mag[2] - 0.037], [-hw + 0.002, yBot - 0.0031, p.mag[2] - 0.037]], [0, -1, 0], [1, 0, 0], [0, 0, -1]);
    // rivets: front trunnion (the six-rivet pattern), centre support, rear trunnion; magazine guide dimples above the well
    finish(b, f, 'steel');
    if (!LO) for (const s of [-1, 1]) {
      const x0 = s > 0 ? hw : -hw - 0.0009, x1 = s > 0 ? hw + 0.0009 : -hw;
      for (const [y, z] of [[0.003, -0.224], [0.018, -0.224], [0.033, -0.224], [0.003, -0.207], [0.018, -0.207], [-0.006, -0.188], [-0.004, -0.02], [0.006, 0.058], [0.022, 0.058], [-0.002, 0.04]]) cylB(b, 'x', 0, y, z, x0, x1, 0.0021, 8, 0.0004);
      hole(b, 0.05); for (const z of [p.mag[2] - 0.02, p.mag[2] + 0.012]) lathX(b, s > 0 ? hw + 0.0002 : -hw - 0.0002, 0.016, z, [[0.0034, 0], [0.0034, 0.0001]], 10, s > 0 ? { capTop: true } : { capBot: true });
    }
    // ejection port on the right, under the dust cover, with the carrier behind it (moving parts below)
    hole(b, 0.006); b.face([[hw + 0.0003, 0.02, -0.03], [hw + 0.0003, 0.02, -0.112], [hw + 0.0003, yTop - 0.0005, -0.112], [hw + 0.0003, yTop - 0.0005, -0.03]], [1, 0, 0], [0, 0, -1], [0, 1, 0]);
    finish(b, f, 'rec'); b.we = 0.8; bbox(b, hw - 0.0004, 0.0185, -0.114, hw + 0.0008, 0.0205, -0.028, 0.0003); b.we = 0;
    // charging slot along the right side of the receiver top
    hole(b, 0.01); b.face([[hw + 0.0003, yTop - 0.0045, -0.005], [hw + 0.0003, yTop - 0.0045, -0.135], [hw + 0.0003, yTop - 0.0015, -0.135], [hw + 0.0003, yTop - 0.0015, -0.005]], [1, 0, 0], [0, 0, -1], [0, 1, 0]);
    // ---- dust cover: thin sheet with a rounded top and three stamped ribs, the recoil spring button through its rear
    finish(b, f, 'rec');
    const dc = [[-hw - 0.0006, yTop - 0.001], [hw + 0.0006, yTop - 0.001], [hw + 0.0006, yTop + 0.003], [hw - 0.0025, yTop + 0.0085], [0.0085, yTop + 0.0115], [0, yTop + 0.0125], [-0.0085, yTop + 0.0115], [-hw + 0.0025, yTop + 0.0085], [-hw - 0.0006, yTop + 0.003]];
    ext(b, dc, -0.168, zB + 0.004, 0.001, 'z', 0.9);
    if (!LO) for (const z of [0.042, -0.012, -0.066]) ext(b, dc.map(([x, y]) => [x * 1.025, yTop + (y - yTop) * 1.06]), z - 0.0035, z + 0.0035, 0.0008, 'z', 0.9);
    finish(b, f, 'steel'); cylB(b, 'z', 0, yTop + 0.006, 0, zB + 0.003, zB + 0.009, 0.0036, 12, 0.0008);
    // rear trunnion tang and the stock's steel butt cap at the receiver
    finish(b, f, 'rec'); ext(b, [[zB - 0.002, 0.0], [zB + 0.012, -0.002], [zB + 0.012, 0.034], [zB - 0.002, 0.039]], -hw + 0.001, hw - 0.001, 0.0012, 'x');
    // ---- fire controls: the long selector lever on the right (safe up), the magazine release paddle, the trigger and guard
    finish(b, f, 'steel'); b.gr = 0.3;
    b.pushT(hw + 0.0012, 0.004, 0.04, 0, 0, 0);
    ext(b, [[0.006, -0.006], [0.006, 0.006], [-0.012, 0.0065], [-0.075, 0.0185], [-0.098, 0.0215], [-0.1, 0.017], [-0.078, 0.0125], [-0.012, -0.002]], 0, 0.0016, 0.0005, 'x', 0.5);
    cylB(b, 'x', 0, 0, 0, -0.0012, 0.0028, 0.0058, 12, 0.0008);
    b.pop(); b.gr = 0;
    finish(b, f, 'steel'); ext(b, [[p.mag[2] + 0.04, yBot - 0.002], [p.mag[2] + 0.052, yBot - 0.004], [p.mag[2] + 0.056, yBot - 0.016], [p.mag[2] + 0.044, yBot - 0.018], [p.mag[2] + 0.038, yBot - 0.01]], -0.007, 0.007, 0.0012, 'x', 0.5);
    trigger(b, f, p.mag[2] + 0.06, 0.006, -0.05, yBot - 0.001);
    // ---- pistol grip: wood, more upright than a modern grip, with a bottom screw
    woodM(); b.uv(0, 0, 3.5);
    ext(b, [[0.012, yBot + 0.004], [0.05, yBot + 0.004], [0.054, yBot - 0.006], [0.07, -0.098], [0.066, -0.107], [0.054, -0.111], [0.036, -0.109], [0.031, -0.1], [0.022, -0.06], [0.014, -0.03], [0.01, -0.012]], -0.0142, 0.0142, 0.004, 'x', 0.8);
    b.uv(0, 0, 1); b.gr = 0;
    finish(b, f, 'steel'); if (!LO) cylB(b, 'y', 0.051, 0, -0.1065 + 0.06 * 0, -0.111, -0.108, 0.004, 10, 0.0006);
    // ---- buttstock: wood, dropped, with the steel butt plate and its trap door, a sling loop underneath
    woodM(0.95); b.uv(0, 0, 2.6);
    const st = p.stock, sB = st + 0.004;
    ext(b, [[zB + 0.012, 0.036], [zB + 0.06, 0.03], [sB, 0.013], [sB, -0.118], [sB - 0.03, -0.118], [zB + 0.11, -0.04], [zB + 0.02, -0.01], [zB + 0.012, -0.004]], -0.0185, 0.0185, 0.005, 'x', 0.85);
    b.uv(0, 0, 1); b.gr = 0;
    // the wrist is narrower: side scallops (thumb rest)
    if (!LO) { woodM(0.85); for (const s of [-1, 1]) ext(b, [[zB + 0.03, 0.02], [zB + 0.1, 0.005], [zB + 0.1, -0.02], [zB + 0.03, -0.006]], s * 0.0185 - 0.0006, s * 0.0185 + 0.0006, 0.0004, 'x'); b.gr = 0; }
    finish(b, f, 'steel'); b.we = 0.7;
    ext(b, [[sB, 0.014], [sB + 0.007, 0.014], [sB + 0.007, -0.119], [sB, -0.119]], -0.0195, 0.0195, 0.0015, 'x', 0.5);
    b.we = 0; hole(b, 0.02); if (!LO) b.face([[sB + 0.0072, -0.02, -0.008], [sB + 0.0072, -0.02, 0.008], [sB + 0.0072, -0.044, 0.008], [sB + 0.0072, -0.044, -0.008]].map(([z, y, x]) => [x, y, z]), [0, 0, 1], [1, 0, 0], [0, 1, 0]);
    finish(b, f, 'steel'); if (!LO) b.tube([[0, -0.07, sB - 0.07], [0, -0.084, sB - 0.064], [0, -0.084, sB - 0.046], [0, -0.07, sB - 0.04]], 0.0016, 6);
    // ---- barrel group: front trunnion, barrel, gas block at 45 degrees, gas tube, front sight base with hood and post, slant brake
    finish(b, f, 'steel');
    lathZW(b, 0, bore, zF + 0.002, [[0.0125, 0], [0.0125, 0.012], [0.0105, 0.016]], 14, { capTop: true });
    barrel(b, d, f, zF - 0.01, d.geo.bar, 0.0084);
    const zG = -0.45, zS = -0.545;
    finish(b, f, 'steel');
    ext(b, [[-0.0115, bore - 0.0115], [0.0115, bore - 0.0115], [0.0115, bore + 0.008], [0.0095, bore + 0.03], [-0.0095, bore + 0.03], [-0.0115, bore + 0.008]], zG - 0.03, zG, 0.0018, 'z', 0.6);
    cylB(b, 'z', 0, bore + 0.021, 0, zG, zG - 0.014, 0.0072, 12, 0.0012); // gas tube plug
    hole(b, 0.02); for (const s of [-1, 1]) if (!LO) lathX(b, s * 0.0116, bore + 0.003, zG - 0.015, [[0.0022, 0], [0.0022, 0.0001]], 8, s > 0 ? { capTop: true } : { capBot: true });
    finish(b, f, 'steel'); b.we = 0.3; cylB(b, 'z', 0, bore + 0.021, 0, zF + 0.002, zG + 0.002, 0.0086, 14, 0.001); b.we = 0;
    // front sight base: a block on the barrel with the bayonet lug below and the cleaning rod's seat
    ext(b, [[-0.0105, bore - 0.0135], [0.0105, bore - 0.0135], [0.0105, bore + 0.012], [0.006, sy - 0.018], [-0.006, sy - 0.018], [-0.0105, bore + 0.012]], zS - 0.022, zS + 0.01, 0.0016, 'z', 0.6);
    ext(b, [[-0.0045, bore - 0.03], [0.0045, bore - 0.03], [0.0045, bore - 0.012], [-0.0045, bore - 0.012]], zS - 0.012, zS + 0.01, 0.001, 'z');
    // hood: an open-topped ring around the post
    if (!LO) { b.pushT(0, sy - 0.007, zS - 0.006, 0, 0, 0); b.tube(Array.from({ length: 11 }, (_, k) => { const a = -0.15 * PI + k * 1.3 * PI / 10; return [Math.cos(a) * 0.0105, Math.sin(a) * 0.0105 + 0.002, 0]; }), 0.0018, 6); b.pop(); }
    else bbox(b, -0.011, sy - 0.018, zS - 0.01, 0.011, sy + 0.004, zS - 0.002, 0.001);
    b.we = 0.5; cylB(b, 'y', 0, 0, zS - 0.006, sy - 0.019, sy, 0.0015, 8, 0.0003); b.we = 0; // post
    // cleaning rod under the barrel, from the sight base back into the hand guard
    finish(b, f, 'steel'); b.we = 0.4; cylB(b, 'z', 0, bore - 0.0175, 0, zS + 0.012, -0.405, 0.0029, 8, 0.0004);
    ext(b, [[-0.004, bore - 0.0215], [0.004, bore - 0.0215], [0.004, bore - 0.014], [-0.004, bore - 0.014]], zS + 0.01, zS + 0.022, 0.0008, 'z'); b.we = 0;
    // slant brake (AKM): a cylinder cut at an angle at the front, with the vent on the left
    finish(b, f, 'steel');
    lathZW(b, 0, bore, d.geo.bar + 0.004, [[0.0105, 0], [0.0112, 0.003], [0.0112, 0.04]], 14, { capBot: true });
    ext(b, [[-0.0112, bore - 0.0112], [0.0112, bore - 0.0112], [0.0112, bore + 0.0112], [-0.0112, bore + 0.0112]], d.geo.bar - 0.036, d.geo.bar - 0.042, 0.001, 'z');
    hole(b, 0.006); lathZ(b, 0, bore, d.geo.bar - 0.0425, [[0.0055, 0], [0.0055, 0.0002]], 12, { capTop: true });
    if (!LO) b.face([[-0.0114, bore + 0.003, d.geo.bar - 0.012], [-0.0114, bore + 0.003, d.geo.bar - 0.03], [-0.0114, bore + 0.009, d.geo.bar - 0.03], [-0.0114, bore + 0.009, d.geo.bar - 0.012]], [-1, 0, 0], [0, 0, 1], [0, 1, 0]);
    // ---- hand guards: lower (wood, swelling under the hand, with grip ridges), upper (wood over the gas tube, two vents)
    const z0 = zF - 0.004, z1 = -0.398;
    woodM(); b.uv(0, 0, 3);
    ext(b, [[-0.0175, bore + 0.006], [-0.019, bore - 0.004], [-0.0175, bore - 0.016], [-0.011, bore - 0.0225], [0.011, bore - 0.0225], [0.0175, bore - 0.016], [0.019, bore - 0.004], [0.0175, bore + 0.006], [0.0105, bore + 0.009], [-0.0105, bore + 0.009]], z1, z0, 0.003, 'z', 0.9);
    woodM(0.98);
    ext(b, [[-0.0105, bore + 0.012], [0.0105, bore + 0.012], [0.0115, bore + 0.021], [0.009, bore + 0.0285], [0.004, bore + 0.031], [-0.004, bore + 0.031], [-0.009, bore + 0.0285], [-0.0115, bore + 0.021]], -0.39, zF - 0.004, 0.0022, 'z', 0.9);
    b.uv(0, 0, 1); b.gr = 0;
    hole(b, 0.02); if (!LO) for (const s of [-1, 1]) for (const z of [-0.29, -0.33]) b.face([[s * 0.0117, bore + 0.018, z], [s * 0.0117, bore + 0.018, z - 0.02], [s * 0.0117, bore + 0.023, z - 0.02], [s * 0.0117, bore + 0.023, z]].map(v => s > 0 ? v : [v[0], v[1], v[2]]), [s, 0, 0], [0, 0, -s], [0, 1, 0]);
    // retainers: the steel cap at the front of the lower guard (with the sling loop), the lever at the rear of the upper
    finish(b, f, 'steel'); b.we = 0.6;
    ext(b, [[-0.0195, bore + 0.01], [0.0195, bore + 0.01], [0.0198, bore - 0.017], [0.012, bore - 0.0245], [-0.012, bore - 0.0245], [-0.0198, bore - 0.017]], z1 - 0.009, z1 + 0.003, 0.0015, 'z', 0.7);
    if (!LO) b.tube([[0.0105, bore - 0.022, z1 - 0.003], [0.0175, bore - 0.03, z1 - 0.003], [0.0175, bore - 0.036, z1 - 0.003], [0.008, bore - 0.03, z1 - 0.003]], 0.0014, 6);
    ext(b, [[-0.0122, bore + 0.009], [0.0122, bore + 0.009], [0.0122, bore + 0.03], [-0.0122, bore + 0.03]], zF - 0.01, zF - 0.002, 0.001, 'z');
    b.we = 0; finish(b, f, 'steel'); cylB(b, 'x', 0, bore + 0.026, zF - 0.006, hw, hw + 0.006, 0.0032, 10, 0.0006);
    // ---- rear sight (hidden with an optic): base on the front trunnion, tangent leaf with a slider and the notch at sight height
    const rb = BG(); finish(rb, f, 'steel');
    const zR = -0.19;
    ext(rb, [[-0.0115, yTop], [0.0115, yTop], [0.0115, yTop + 0.012], [0.009, yTop + 0.015], [-0.009, yTop + 0.015], [-0.0115, yTop + 0.012]], zR - 0.045, zR + 0.002, 0.0014, 'z', 0.6);
    for (const s of [-1, 1]) ext(rb, [[s * 0.0085, yTop + 0.013], [s * 0.0115, yTop + 0.013], [s * 0.0115, yTop + 0.022], [s * 0.0085, yTop + 0.024]], zR - 0.044, zR - 0.02, 0.0006, 'z');
    rb.pushT(0, yTop + 0.015, zR - 0.004, -0.035, 0, 0);
    ext(rb, [[-0.0075, 0], [0.0075, 0], [0.0075, sy - yTop - 0.015], [0.0025, sy - yTop - 0.015], [0.0012, sy - yTop - 0.0185], [-0.0012, sy - yTop - 0.0185], [-0.0025, sy - yTop - 0.015], [-0.0075, sy - yTop - 0.015]], -0.035, 0, 0.0005, 'z', 0.3);
    finish(rb, f, 'rec'); rb.we = 0.7; bbox(rb, -0.0095, 0.004, -0.024, 0.0095, 0.0085, -0.014, 0.0008); rb.we = 0; // slider
    rb.pop();
    parts.rear = rb.toMesh();
    // ---- moving parts: the charging handle on the carrier (pulled back on an empty reload), the carrier seen through the port
    const c = BG(); finish(c, f, 'steel'); c.gr = 0.35; c.we = 0.4;
    ext(c, [[-0.128, yTop - 0.0055], [-0.1, yTop - 0.0055], [-0.1, yTop - 0.001], [-0.128, yTop - 0.001]], hw, hw + 0.012, 0.0008, 'x');
    c.pushT(hw + 0.012, yTop - 0.003, -0.12, 0, 0, 0.18); cylB(c, 'x', 0, 0, 0, 0, 0.014, 0.0058, 12, 0.0016); c.pop();
    c.gr = 0; c.we = 0;
    parts.ch = c.toMesh(); parts.chMax = 0.105; parts.chP = [hw + 0.02, yTop - 0.001, -0.12]; parts.chHand = [0.006, -0.026, 0.016];
    const bf = BW(0.9); bf.mat('gunmetal', [0.6, 0.6, 0.62]); bf.we = 0.4;
    bbox(bf, hw - 0.004, 0.021, -0.11, hw - 0.0003, yTop - 0.0015, -0.032, 0.0012);
    bf.mat('gunmetal', [0.75, 0.75, 0.78]); bf.we = 0.9; bbox(bf, hw - 0.0012, bore - 0.004, -0.078, hw - 0.0002, bore + 0.006, -0.05, 0.0006);
    parts.portF = bf.toMesh();
    const bb2 = BW(0.9); hole(bb2, 0.004); bb2.face([[hw - 0.0001, 0.021, -0.032], [hw - 0.0001, 0.021, -0.11], [hw - 0.0001, yTop - 0.0015, -0.11], [hw - 0.0001, yTop - 0.0015, -0.032]], [1, 0, 0], [0, 0, -1], [0, 1, 0]);
    bb2.mat('gunmetal', [0.6, 0.6, 0.62]); bb2.we = 1; bbox(bb2, hw - 0.006, 0.021, -0.048, hw - 0.0003, yTop - 0.0015, -0.032, 0.0012);
    bb2.mat('gunmetal', [0.85, 0.66, 0.34]); bb2.we = 0.2; lathZ(bb2, hw - 0.006, bore, -0.07, [[0.0055, 0], [0.0055, 0.022], [0.004, 0.027]], 8, { capTop: true });
    parts.portB = bb2.toMesh();
    parts.base = b.toMesh();
    return parts;
  }

  // ------------------------------------------------ build everything (needs GFX and the texture layers)
  const M = { soldier: {}, arms: {}, gun: {}, gunLo: {}, optic: {}, comp: null, grip: null, nade: null, casing: {}, mag: {}, magX: {} };
  let ready = false;
  function build() {
    if (ready) return M;
    // round 5: third-person bodies come from troops.js (variants and LODs); this older body is only the fallback
    for (const t of ['blue', 'red']) { M.soldier[t] = typeof TP !== 'undefined' ? null : soldier(t).toMesh(); M.arms[t] = fpArms(t); }
    if (typeof TP !== 'undefined') TP.buildAll();
    for (const id in WP.DEFS) {
      const d = WP.DEFS[id];
      M.gun[id] = d.kind === 'pistol' ? pistol(d) : d.geo.ak ? akRifle(id, d) : rifle(id, d);
      LO = true; M.gunLo[id] = d.kind === 'pistol' ? pistol(d) : d.geo.ak ? akRifle(id, d) : rifle(id, d); LO = false;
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
    return [d.geo.rec[0] * RW / 2 + 0.004, d.pts.muzzle[1] + 0.004, -0.05];
  }
  return { TEAM, KIT, FIN, FING, M, build, ejectPoint, bbox, get ready() { return ready; } };
})();
