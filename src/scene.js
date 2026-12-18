// ---------- per-frame drawing: static world, soldiers, view model, effects, body-cam post (light shafts, screen reflections) ----------
const SC = (() => {
  // sun, sky and fog come from the map definition (MAP.DEFS[id].env) when a map is built
  const ENV = {};
  const S = { chunks: [], obj: [], water: null, sea: null, far: null, skyM: null, ready: false, decals: [] };
  const IDM = M4.id(), FOG_INDOOR = 24;
  const FAR = { tint: new Float32Array([1, 1, 1, 1]), param: new Float32Array([1, 0, 1, 1]) };
  let BRINE = [0.16, 0.2, 0.18], SEA = [0.035, 0.085, 0.1], LOOK = null;

  // ------------------------------------------------ the map's sky picture (tools/sky): a small copy built into the game lights
  // the map on every device; the sharp one (hd/sky) is downloaded in the background and only changes what the sky looks like
  async function skyLevels(id) {
    const D = typeof SKYDATA !== 'undefined' && SKYDATA[id];
    if (!D || typeof DecompressionStream === 'undefined') return null;
    try {
      const bin = Uint8Array.from(atob(D.z), c => c.charCodeAt(0));
      const raw = new Uint8Array(await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      let w = D.w, h = D.h, f = new Float32Array(w * h * 3);
      for (let i = 0; i < w * h; i++) { const e = raw[i * 4 + 3], k = e ? Math.pow(2, e - 136) : 0; for (let c = 0; c < 3; c++) f[i * 3 + c] = raw[i * 4 + c] * k; }
      const levels = [{ w, h, d: f }];
      while (w > 1 || h > 1) {
        const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), g = new Float32Array(nw * nh * 3), sx = w / nw, sy = h / nh;
        for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let c = 0; c < 3; c++) {
          let a = 0;
          for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) a += f[((y * sy + j) * w + x * sx + i) * 3 + c];
          g[(y * nw + x) * 3 + c] = a / (sx * sy);
        }
        levels.push({ w: nw, h: nh, d: g }); w = nw; h = nh; f = g;
      }
      return levels;
    } catch (e) { console.warn('sky picture', e); return null; }
  }
  let skyJob = 0;
  function loadSky(id) {
    const job = ++skyJob;
    GFX.setSkyBig(null);
    if (typeof SKYDATA === 'undefined' || !SKYDATA[id] || typeof fetch === 'undefined' || typeof createImageBitmap === 'undefined') return;
    fetch(`hd/sky/${id}-${GFX.tier() ? '4k' : '2k'}.png`)
      .then(r => r.ok ? r.blob() : null)
      .then(b => b && createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
      .then(img => { if (!img) return; if (job === skyJob) GFX.setSkyBig(img); if (img.close) img.close(); })
      .catch(() => { });
  }

  // drop the previous map's GPU meshes
  function clear() {
    for (const c of S.chunks) GFX.freeMesh(c.mesh);
    for (const c of S.obj) GFX.freeMesh(c.mesh);
    for (const m of [S.water, S.sea, S.far, S.skyM]) GFX.freeMesh(m);
    S.chunks = []; S.obj = []; S.water = S.sea = S.far = S.skyM = null; S.decals = []; S.ready = false;
  }
  // build GPU meshes for the static map, then bake its light (pre: light baked ahead of time, from the HD pack)
  async function build(ctx, q, progress, pre) {
    clear();
    const def = ctx.def;
    for (const k in ENV) delete ENV[k];
    Object.assign(ENV, def.env);
    BRINE = def.water || BRINE; SEA = def.sea || SEA; LOOK = def.look || null;
    GFX.setWeather(def.wet || 0, def.stars || 0, def.rain || 0);
    const levels = await skyLevels(def.id);
    GFX.setSkyEnv(levels);
    if (levels) ENV.skyEnv = levels;
    loadSky(def.id);
    const world = {
      mapId: def.id, lmB: [ctx.lm, ctx.cut, ctx.gnd, ctx.wat, ctx.sky, ...(ctx.rep ? [ctx.rep] : [])], depth: [], acc: [], rooms: ctx.rooms, lamps: ctx.lamps, bounds: MAP.BOUNDS, env: ENV,
      // runs after the lightmap atlas is packed: the atlas uvs live in the vertex data
      after() {
        const lm = ctx.lm.chunks(12).map(c => ({ ...c, cut: false }));
        const cut = ctx.cut.chunks(16).map(c => ({ ...c, cut: true }));
        const gnd = ctx.gnd.chunks(16).map(c => ({ ...c, cut: false, ground: true }));
        S.chunks = [...lm, ...gnd, ...cut];
        S.obj = ctx.obj.chunks(10);
        // the sea reads the lightmap texel of a quad high above the map (open sky)
        const sv = ctx.sky, su = [0, 0];
        for (let v = 0; v < sv.nv; v++) { su[0] += sv.u16[v * 20 + 14] / sv.nv; su[1] += sv.u16[v * 20 + 15] / sv.nv; }
        for (let v = 0; v < ctx.sea.nv; v++) { ctx.sea.u16[v * 20 + 14] = Math.round(su[0]); ctx.sea.u16[v * 20 + 15] = Math.round(su[1]); }
        S.water = ctx.wat.toMesh(); S.sea = ctx.sea.toMesh(); S.far = ctx.far.toMesh();
        const skyM = S.skyM = ctx.sky.toMesh();
        world.depth.push(...lm, ...gnd, ...cut, ...S.obj.map(c => ({ mesh: c.mesh, cut: false })));
        world.acc.push(...lm.map(c => c.mesh), ...gnd.map(c => c.mesh), ...cut.map(c => c.mesh), S.water, skyM);
        // hook: scanned props (src/scan.js) add their procedural stand-ins (ctx.rep) to the depth and lightmap lists
        SCAN.after(ctx, world);
      },
    };
    S.rooms = ctx.rooms; S.fog0 = 0;
    const info = await BK.run(world, q, progress, pre);
    S.hd = !!info.hd;
    S.decals = ctx.decals;
    S.ready = true;
    return info;
  }

  // ------------------------------------------------ frame
  // v: {eye, yaw, pitch, roll, fov, post, time, dt, dyn: fn(drawn into the dynamic shadow map), draw: fn(main pass), vm: fn(view model pass), sprites: fn}
  function frame(v) {
    const b = camBasis(v.yaw, v.pitch, v.roll || 0);
    GFX.setTime(v.time);
    GFX.setCamera(v.eye, b, v.fov, 0.04, 460);
    GFX.setLights(v.lights || []);
    // inside a building the first stretch of air is unlit by the sky: push the fog out (eased, so doors do not pop)
    const e = v.eye, inside = (S.rooms || []).some(r => e[0] > r.mn[0] && e[0] < r.mx[0] && e[1] > r.mn[1] && e[1] < r.mx[1] + 1 && e[2] > r.mn[2] && e[2] < r.mx[2]);
    // (medium and high draw their own dusty air indoors, the light shafts, so the fog keeps further off there)
    S.fog0 = damp(S.fog0 || 0, inside ? FOG_INDOOR * (GFX.tier() ? 1.8 : 1) : 0, 3, v.dt || 0.016); GFX.setFogStart(S.fog0);
    if (v.post && LOOK && !v.post.look) v.post.look = LOOK;
    // dynamic shadows around the camera (soldiers, dropped objects)
    GFX.shadowBegin('dyn', v.eye[0] + b.f[0] * 8, v.eye[1], v.eye[2] + b.f[2] * 8);
    if (v.dyn) v.dyn();
    GFX.shadowEnd();
    GFX.beginMain();
    GFX.drawWorld(S.chunks, false);
    for (const c of S.obj) if (GFX.boxVisible(c.mn, c.mx)) GFX.drawObj(c.mesh, IDM);
    SCAN.draw(v.eye); // hook: scanned props (src/scan.js), or their procedural stand-ins without the HD pack
    if (v.draw) v.draw();
    GFX.drawObj(S.far, IDM, FAR);
    GFX.drawWorld(S.chunks, true);
    GFX.drawWater(S.water, TG.L.water, BRINE);
    if (S.sea.n) GFX.drawWater(S.sea, TG.L.water, SEA);
    GFX.drawSky();
    GFX.drawDecals(S.decals, S.decals.length, S.decals.length, 1); // the map's wear never changes after load
    if (v.decals) v.decals();
    GFX.spriteBegin();
    if (v.sprites) v.sprites();
    GFX.spriteFlush();
    if (v.vm) v.vm();
    GFX.endMain(v.post);
  }

  // ------------------------------------------------ soldiers, weapons and grenades
  const PM = new Float32Array(16), MM = new Float32Array(16), HM = new Float32Array(16), CM = new Float32Array(16), SWM = new Float32Array(16);
  const VMO = { tint: new Float32Array([1, 1, 1, 1]), param: new Float32Array([1, 0, 1, 1]), noCull: false };
  const OPT = { noCull: true }, FIN = { camo: null };
  // draws one carried weapon with its moving parts and attachments at world matrix Wm
  // o: { shadow, vm, hand (left hand bone matrix, for the magazine during a reload) }
  function gun(sl, Wm, o = {}) {
    if (!MD.ready || !sl) return;
    // guns-agent (round 5): third-person soldiers and shadows use the lighter copy (MD.M.gunLo)
    const s = sl.s, id = s.id, G = (o.vm || !MD.M.gunLo[id] ? MD.M.gun : MD.M.gunLo)[id], pts = s.pts, d = WP.DEFS[id];
    FIN.camo = sl.camo || null;
    const draw = (mesh, M, nc) => { if (!mesh) return; if (o.shadow) GFX.shadowMesh(mesh, M); else GFX.drawObj(mesh, M, nc ? OPT : FIN); };
    draw(G.base, Wm);
    // guns-agent hook (round 5): charging handle and the bolt carrier in the ejection port (meshes MD, motion AN.gunParts)
    if (o.vm && (G.ch || G.portF)) AN.gunParts(sl, G, (m, z) => draw(m, z ? M4.translate(PM, Wm, 0, 0, z) : Wm));
    // pistol slide: kicks back with each shot and locks open on an empty magazine
    if (G.slide) {
      const k = sl.ammo === 0 && sl.reload < 0.6 ? 1 : (sl.cool > 0 ? clamp(sl.cool / s.interval, 0, 1) : 0);
      draw(G.slide, M4.translate(PM, Wm, 0, 0, 0.024 * k));
    }
    // pump fore-end: back and forward after each shot
    if (G.pump) draw(G.pump, M4.translate(PM, Wm, 0, 0, pumpZ(sl)));
    // revolver cylinder: turns one chamber per shot, swings out on the crane for a reload, takes the speed loader while it is open
    if (G.cyl) {
      const t = sl.reload, sw = t >= 0 ? easeInOut(clamp((t - 0.02) / 0.12, 0, 1)) * (1 - easeInOut(clamp((t - 0.86) / 0.1, 0, 1))) : 0;
      const px = G.crane[0], py = G.crane[1], a = (s.mag - sl.ammo) * PI / 3 + clamp(sl.cool / s.interval, 0, 1) * -PI / 3 * (sl.ammo < s.mag ? 1 : 0);
      M4.mul(SWM, Wm, M4.trs(CM, px, py, 0, 0, 0, sw * 1.25)); M4.translate(SWM, SWM, -px, G.cylY - py, G.cylZ);
      draw(G.cyl, M4.mul(MM, SWM, M4.trs(CM, 0, 0, 0, 0, 0, a)));
      const mo = t >= 0 ? AN.magOffset(t) : null;
      if (mo && !mo.out) draw(MD.M.mag[id], SWM);
    }
    if (s.optic !== 'iron' && MD.M.optic[s.optic] && pts.rail) draw(MD.M.optic[s.optic], M4.translate(PM, Wm, pts.rail[0], pts.rail[1], pts.rail[2]), true);
    else if (G.rear) draw(G.rear, Wm);
    if (s.att.comp) draw(MD.M.comp, M4.translate(PM, Wm, 0, d.pts.muzzle[1], d.geo.bar + 0.004));
    if (s.att.grip && s.gripP) draw(MD.M.grip, M4.translate(PM, Wm, s.gripP[0], s.gripP[1], s.gripP[2]));
    // magazine: in the well, or in the support hand during a reload
    const mag = (s.att.xmag ? MD.M.magX : MD.M.mag)[id];
    if (mag) {
      const mo = sl.reload >= 0 && !s.shell ? AN.magOffset(sl.reload) : null;
      if (!mo || !mo.out) { if (!s.revolver) draw(mag, M4.translate(PM, Wm, pts.mag[0], pts.mag[1], pts.mag[2])); }
      else if (o.hand && (mo.fresh || (!sl.empty && !s.revolver))) {
        // carried in the hand: keep the gun's orientation, centred on the palm
        MM.set(Wm); const h = o.hand;
        MM[12] = h[12] - h[4] * 0.07 + h[8] * 0.03 + Wm[4] * 0.04; MM[13] = h[13] - h[5] * 0.07 + h[9] * 0.03 + Wm[5] * 0.04; MM[14] = h[14] - h[6] * 0.07 + h[10] * 0.03 + Wm[6] * 0.04;
        draw(mag, MM);
      }
    }
  }
  function pumpZ(sl) {
    if (!sl.s.pump || sl.pumpT <= 0) return 0;
    const u = 1 - sl.pumpT / sl.s.pump;
    return 0.075 * Math.sin(PI * clamp((u - 0.3) / 0.45, 0, 1));
  }
  // a grenade held in a hand (bone matrix), drawn in the palm
  function handNade(h, shadow) {
    if (!MD.ready) return;
    M4.translate(HM, h, 0, -0.08, 0.035);
    if (shadow) GFX.shadowMesh(MD.M.nade, HM); else GFX.drawObj(MD.M.nade, HM);
  }
  const holding = so => so.cook >= 0 || (so.throwT >= 0 && so.throwT < 0.38);
  // all third-person soldiers; skip: the first-person viewer (drawn as a view model)
  function soldiers(list, skip) {
    if (!MD.ready) return;
    for (const so of list) {
      if (so === skip || (!so.alive && !so.pose.rag)) continue;
      if (!GFX.sphereVisible(so.pos[0], so.pos[1] + 0.9, so.pos[2], 1.3)) continue;
      // round 5 hook: per-soldier kit variant and distance LOD from troops.js
      if (TP.ready) GFX.drawSkin(TP.mesh(so, GFX.cam.eye, GFX.cam.fov), so.pose.m, { team: MD.TEAM[so.team], tint: TP.tintOf(so) });
      else GFX.drawSkin(MD.M.soldier[so.team], so.pose.m, { team: MD.TEAM[so.team] });
      if (!so.alive) continue;
      gun(so.w, so.pose.w, { hand: so.pose.m.subarray(7 * 16, 8 * 16) });
      if (holding(so)) handNade(so.pose.m.subarray(10 * 16, 11 * 16));
    }
    if (TP.ready && !RP.st.on) TP.drawBodies(false); // round 5 hook: bodies left by respawned soldiers
  }
  function shadows(list, eye) {
    if (!MD.ready) return;
    for (const so of list) {
      if (!so.alive && !so.pose.rag) continue;
      if (Math.abs(so.pos[0] - eye[0]) > 30 || Math.abs(so.pos[2] - eye[2]) > 30) continue;
      GFX.shadowSkin(TP.ready ? TP.shadowMesh(so, eye) : MD.M.soldier[so.team], so.pose.m); // round 5 hook: shadow LOD
      if (so.alive) gun(so.w, so.pose.w, { shadow: true });
    }
    if (TP.ready && !RP.st.on) TP.drawBodies(true, eye); // round 5 hook
  }
  const NM = new Float32Array(16), NQ = [0, 0, 0, 1];
  function nades(shadow, list = WP.nades) {
    if (!MD.ready) return;
    for (const g of list) {
      M4.trs(NM, g.p[0], g.p[1], g.p[2], g.spin * 0.7, g.spin, g.rest ? PI / 2 : g.spin * 0.4);
      if (shadow) GFX.shadowMesh(MD.M.nade, NM); else GFX.drawObj(MD.M.nade, NM);
    }
  }

  // ------------------------------------------------ first-person view model
  const VM = { swayX: 0, swayY: 0, yaw: 0, pitch: 0, walk: 0, init: false };
  const SPR = { x: 0, y: 0, z: 0, s: 0, rot: 0, u0: 0, v0: 0, u1: 0, v1: 0, r: 1, g: 1, b: 1, a: 1, add: 1, st: 0 };
  // so: the player; cam: { eye, b, fov }; returns the view model state used for effects (muzzle, weapon matrix)
  function viewModel(so, cam, dt, time, opts = {}) {
    if (!MD.ready || !so.alive) return null;
    const sl = so.w, s = sl.s;
    if (!VM.init) { VM.yaw = so.yaw; VM.pitch = so.pitch; VM.init = true; }
    const dy = wrapAng(so.yaw - VM.yaw), dp = so.pitch - VM.pitch; VM.yaw = so.yaw; VM.pitch = so.pitch;
    const k = dt > 0 ? 1 / dt : 0;
    VM.swayX = damp(VM.swayX, clamp(dy * k * 0.06, -1, 1), 7, dt);
    VM.swayY = damp(VM.swayY, clamp(-dp * k * 0.06, -1, 1), 7, dt);
    const pz = pumpZ(sl);
    let pts = s.pts, bolt = 0;
    if (s.cycle === 'bolt' && sl.pumpT > 0) {
      const u = 1 - sl.pumpT / s.pump, k = easeInOut(clamp((u - 0.04) / 0.22, 0, 1)) * (1 - easeInOut(clamp((u - 0.78) / 0.2, 0, 1))), g = s.pts.grip, h = s.pts.bolt;
      pts = Object.assign({}, s.pts, { grip: [lerp(g[0], h[0], k), lerp(g[1], h[1], k), lerp(g[2], h[2] + pz, k)] }); bolt = k;
    } else if (pz) pts = Object.assign({}, s.pts, { fore: [s.pts.fore[0], s.pts.fore[1], s.pts.fore[2] + pz] });
    const v = AN.viewModel({
      eye: cam.eye, b: cam.b, pts, ads: so.ads, sight: s.sightP, relief: s.relief, pistol: s.kind === 'pistol', sprint: so.sprint,
      walk: so.walk, move: clamp(so.move, 0, 1.2) * (so.ground ? 1 : 0.3), time, swayX: VM.swayX, swayY: VM.swayY, kick: so.kick, kickR: so.kickR,
      body: opts.body || 0, side: opts.side || 0, reload: sl.reload, equip: so.equip, throwT: so.throwT >= 0 ? so.throwT : (so.cook >= 0 ? 0.0 : -1), lean: so.lean, bolt,
    });
    if (opts.hide) return v;
    GFX.beginViewmodel(opts.fov || 62 * DEG);
    GFX.drawSkin(MD.M.arms[so.team], v.bones, { team: MD.TEAM[so.team] });
    gun(sl, v.w, { vm: true, hand: v.bones.subarray(7 * 16, 8 * 16) });
    if (holding(so)) handNade(v.bones.subarray(10 * 16, 11 * 16));
    // reflex and holographic reticles: a lit dot (and ring) projected along the bore, just in front of the glass
    GFX.spriteBegin();
    if ((s.optic === 'reflex' || s.optic === 'holo') && so.ads > 0.55 && s.pts.rail) {
      const Wm = v.w, rl = s.pts.rail, h = WP.OPTICS[s.optic].h;
      const g = M4.tp([0, 0, 0], Wm, [0, rl[1] + h, rl[2] + 0.004]);
      const f = [-Wm[8], -Wm[9], -Wm[10]], e = cam.eye;
      const dist = Math.max(0.05, (g[0] - e[0]) * f[0] + (g[1] - e[1]) * f[1] + (g[2] - e[2]) * f[2]) - 0.004;
      // a collimated dot sits at infinity along the bore, so it only shows while the eye looks through the window
      const ex = e[0] - g[0], ey = e[1] - g[1], ez = e[2] - g[2], al = ex * f[0] + ey * f[1] + ez * f[2];
      const off = Math.hypot(ex - f[0] * al, ey - f[1] * al, ez - f[2] * al), win = s.optic === 'holo' ? 0.0135 : 0.0105;
      const a = clamp((so.ads - 0.55) / 0.3, 0, 1) * clamp((win - off) / 0.004, 0, 1);
      const put = (cell, size, r, gg, bb) => {
        if (a <= 0) return;
        const uv = TG.SPR(cell);
        SPR.x = e[0] + f[0] * dist; SPR.y = e[1] + f[1] * dist; SPR.z = e[2] + f[2] * dist; SPR.s = size * dist;
        SPR.u0 = uv[0]; SPR.v0 = uv[1]; SPR.u1 = uv[2]; SPR.v1 = uv[3]; SPR.r = r; SPR.g = gg; SPR.b = bb; SPR.a = a; SPR.add = 1; SPR.st = 0; SPR.rot = 0;
        GFX.sprite(SPR);
      };
      if (s.optic === 'reflex') put(TG.S.dot, 0.0022, 6, 0.5, 0.3);
      else { put(TG.S.dot, 0.0016, 6, 0.9, 0.3); put(TG.S.ring, 0.0115, 4, 0.6, 0.2); }
    }
    if (opts.sprites) opts.sprites();
    GFX.spriteFlush();
    return v;
  }
  function resetVM() { VM.init = false; VM.swayX = VM.swayY = 0; }
  return { build, clear, frame, ENV, S, IDM, soldiers, shadows, nades, gun, viewModel, resetVM, VM };
})();
