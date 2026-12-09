// ---------- killcam: the last seconds before you went down, played back from your killer's helmet camera ----------
// Every soldier is recorded 30 times a second into a short ring buffer, together with the events that make sounds and effects.
// While you wait to respawn, the scene is drawn from "ghost" copies of that recording and the recorded events are staged again for the
// effects, audio and hit markers only (EV.show). The live match keeps running underneath, unseen and unheard (EV.hold).
const RP = (() => {
  const HZ = 30, SPAN = 5.5, N = Math.ceil(HZ * SPAN);
  const BEFORE = 3.2, AFTER = 0.7; // seconds shown before the kill and after it; playback starts AFTER seconds after you go down
  // events worth staging again: shots and their tracers and impacts, near misses, grenades, weapon handling, footsteps and movement, hits
  const EVENTS = ['fire', 'tracer', 'impact', 'whiz', 'explode', 'magOut', 'magIn', 'bolt', 'shellIn', 'pump', 'holster', 'equip', 'pin', 'nadeThrow', 'nadeBounce', 'dry', 'reload', 'step', 'land', 'jump', 'slide', 'mantle', 'hit', 'kill'];
  const ring = [], evs = [];
  let head = -1, count = 0, next = 0, roster = null;
  const st = { enabled: true, on: false, pending: null, t: 0, from: 0, len: 0, killer: null, k: null, info: null, ghosts: [], nades: [], cam: 0, staged: 0 };

  function snap(nm) {
    return {
      m: new Float32Array(nm), wm: new Float32Array(16), pos: [0, 0, 0], eye: [0, 0, 0], yaw: 0, pitch: 0, alive: false, rag: false, team: 'blue', name: '',
      s: null, camo: null, ammo: 0, cool: 0, reload: -1, pumpT: 0, empty: false, ads: 0, sprint: 0, walk: 0, move: 0, ground: true, kick: 0, kickR: 0, equip: 1, throwT: -1, cook: -1, lean: 0,
    };
  }
  // a ghost has what the scene, the view model, the camera and the effects read from a soldier
  function ghost(nm) {
    const g = snap(nm);
    g.pose = { m: g.m, w: g.wm, rag: null };
    g.w = { s: null, camo: null, ammo: 0, cool: 0, reload: -1, pumpT: 0, empty: false };
    g.vel = [0, 0, 0]; g.ghost = true;
    return g;
  }
  function start(L) {
    if (st.on) stop();
    roster = L; head = -1; count = 0; next = 0;
    ring.length = 0; evs.length = 0;
    for (let i = 0; i < N; i++) ring.push({ t: 0, s: L.map(so => snap(so.pose.m.length)), n: [] });
    st.ghosts = L.map(so => ghost(so.pose.m.length));
    st.pending = null;
  }
  const frameAt = i => ring[(head - count + 1 + i + N) % N]; // i-th oldest
  function grab(d, so) {
    d.m.set(so.pose.m); d.wm.set(so.pose.w);
    V3.copy(d.pos, so.pos); V3.copy(d.eye, so.eye);
    d.yaw = so.yaw; d.pitch = so.pitch; d.alive = so.alive; d.rag = !!so.pose.rag; d.team = so.team; d.name = so.name;
    const sl = so.w;
    if (sl) { d.s = sl.s; d.camo = sl.camo; d.ammo = sl.ammo; d.cool = sl.cool; d.reload = sl.reload; d.pumpT = sl.pumpT; d.empty = sl.empty; }
    d.ads = so.ads; d.sprint = so.sprint; d.walk = so.walk; d.move = so.move; d.ground = so.ground; d.kick = so.kick; d.kickR = so.kickR;
    d.equip = so.equip; d.throwT = so.throwT; d.cook = so.cook; d.lean = so.lean;
  }
  // called once a frame while a match with a player runs; now is the match clock
  function record(now) {
    const L = MT.soldiers;
    if (!L.length || !MT.player) return;
    if (roster !== L) start(L);
    if (count && now < next) return;
    next = now + 0.999 / HZ;
    head = (head + 1) % N; count = Math.min(N, count + 1);
    const f = ring[head]; f.t = now;
    for (let j = 0; j < L.length; j++) grab(f.s[j], L[j]);
    f.n.length = 0;
    for (const g of WP.nades) f.n.push(g.p[0], g.p[1], g.p[2], g.spin, g.rest ? 1 : 0);
    let n = 0; while (n < evs.length && evs[n].t < now - SPAN) n++;
    if (n) evs.splice(0, n);
  }
  const live = () => !!MT.player && roster === MT.soldiers && MT.phase === 'live';
  // events are copied when they happen: vectors by value (callers reuse them), soldiers by reference (mapped to ghosts on playback)
  function copy(e) {
    const o = {};
    for (const k in e) {
      const x = e[k];
      o[k] = x && (x instanceof Float32Array || (Array.isArray(x) && typeof x[0] === 'number')) ? x.slice() : k === 'g' && x && x.p ? { p: x.p.slice() } : x;
    }
    return o;
  }
  for (const name of EVENTS) EV.on(name, e => { if (live()) evs.push({ t: MT.time, name, e: copy(e) }); });
  EV.on('kill', e => {
    const P = MT.player;
    if (!st.enabled || !P || e.v !== P || !e.enemy || !e.a || e.a === P || !live()) return;
    st.pending = { t: MT.time, killer: e.a, info: e.info };
  });
  EV.on('spawn', e => { if (e.so === MT.player) stop(); });
  EV.on('end', () => stop());
  EV.on('matchStart', () => { stop(); roster = null; });

  function begin() {
    const p = st.pending; st.pending = null;
    const j = roster ? roster.indexOf(p.killer) : -1;
    if (!count || j < 0) return;
    st.from = Math.max(frameAt(0).t, p.t - BEFORE); st.len = p.t + AFTER - st.from; st.t = 0;
    if (st.len < 1) return;
    st.killer = p.killer; st.info = p.info; st.k = st.ghosts[j]; st.staged = 0;
    st.cam = 10 + ((j + 1) * 37) % 89;
    st.on = true; EV.hold = true;
    FX.replayMode(true, FX.V.time - (MT.time - st.from));
    SC.resetVM();
    pose(st.from);
    AU.play('radio', { vol: 0.3 });
    EV.emit('replay', { on: true, killer: p.killer, info: p.info });
  }
  function stop() {
    const was = st.on;
    st.on = false; st.pending = null; EV.hold = false;
    if (!was) return;
    FX.replayMode(false); SC.resetVM();
    EV.emit('replay', { on: false });
  }
  // ghosts at recorded time tr: blend the two frames around it (bones, weapon, eye, aim), take the nearer one's discrete state
  function pose(tr) {
    let a = null, b = null;
    for (let i = 0; i < count; i++) { const f = frameAt(i); if (f.t <= tr) a = f; else { b = f; break; } }
    if (!a) a = b; if (!b) b = a; if (!a) return;
    const k = b === a ? 0 : clamp((tr - a.t) / (b.t - a.t), 0, 1);
    for (let j = 0; j < st.ghosts.length; j++) {
      const A = a.s[j], B = b.s[j], G = st.ghosts[j], near = k < 0.5 ? A : B;
      // no blending across a respawn, a death or a weapon swap
      const mix = A.alive === B.alive && A.rag === B.rag && A.s === B.s && V3.dist(A.pos, B.pos) < 3 ? k : (k < 0.5 ? 0 : 1);
      for (let i = 0; i < G.m.length; i++) G.m[i] = A.m[i] + (B.m[i] - A.m[i]) * mix;
      for (let i = 0; i < 16; i++) G.wm[i] = A.wm[i] + (B.wm[i] - A.wm[i]) * mix;
      for (let i = 0; i < 3; i++) { G.pos[i] = lerp(A.pos[i], B.pos[i], mix); G.eye[i] = lerp(A.eye[i], B.eye[i], mix); }
      G.yaw = A.yaw + angDiff(A.yaw, B.yaw) * mix; G.pitch = lerp(A.pitch, B.pitch, mix);
      G.ads = lerp(A.ads, B.ads, mix); G.sprint = lerp(A.sprint, B.sprint, mix); G.walk = lerp(A.walk, B.walk, mix); G.move = lerp(A.move, B.move, mix);
      G.kick = lerp(A.kick, B.kick, mix); G.kickR = lerp(A.kickR, B.kickR, mix); G.equip = lerp(A.equip, B.equip, mix); G.lean = lerp(A.lean, B.lean, mix);
      G.alive = near.alive; G.rag = near.rag; G.team = near.team; G.name = near.name; G.ground = near.ground; G.throwT = near.throwT; G.cook = near.cook;
      G.pose.rag = near.rag ? true : null;
      const w = G.w, same = A.s === B.s;
      w.s = near.s; w.camo = near.camo; w.ammo = near.ammo; w.empty = near.empty;
      w.cool = same ? lerp(A.cool, B.cool, mix) : near.cool;
      w.reload = same && A.reload >= 0 && B.reload >= 0 ? lerp(A.reload, B.reload, mix) : near.reload;
      w.pumpT = same ? lerp(A.pumpT, B.pumpT, mix) : near.pumpT;
    }
    const nf = k < 0.5 ? a.n : b.n;
    st.nades.length = 0;
    for (let i = 0; i + 4 < nf.length; i += 5) st.nades.push({ p: [nf[i], nf[i + 1], nf[i + 2]], spin: nf[i + 3], rest: nf[i + 4] > 0 });
  }
  const ghostOf = so => { const j = roster.indexOf(so); return j >= 0 ? st.ghosts[j] : null; };
  function stage(r) {
    const e = Object.assign({}, r.e);
    for (const key of ['so', 'a', 'v']) {
      const x = e[key];
      if (x && typeof x === 'object' && x.pose) { const g = ghostOf(x); if (!g) return; e[key] = g; }
    }
    st.staged++;
    EV.show(r.name, e);
  }
  // advance playback by dt (match seconds) and stage the events that fall in this step
  function update(dt) {
    if (st.pending && !st.on && MT.time >= st.pending.t + AFTER) begin();
    if (!st.on) return;
    const prev = st.from + st.t;
    st.t += dt;
    if (st.t >= st.len) { stop(); return; }
    const tr = st.from + st.t;
    pose(tr);
    for (const r of evs) { if (r.t > tr) break; if (r.t > prev) stage(r); }
  }
  return { st, record, update, stop, BEFORE, AFTER, get busy() { return st.on || !!st.pending; }, get frames() { return count; }, get events() { return evs.length; } };
})();
