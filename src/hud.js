// ---------- HUD (DOM): helmet-cam overlay, score and clock, kill feed, minimap, health, ammo, crosshair, hit markers, damage arcs, medals, death and end screens ----------
const HUD = (() => {
  const $ = id => document.getElementById(id);
  const E = {};
  const st = { labels: [], zones: [], shown: false, hitT: 0, hitK: 0, hitHead: false, arcs: [], medalQ: [], medalT: 0, feed: [], noteT: 0, rec: 0, last: {}, mmBg: null, mmScale: 4, big: false, killer: null, deathInfo: null, endShown: false, spotted: new Map(), scoreTally: 0, tallyT: 0, streakT: 0, nums: [], dmgOn: true };
  const WNAME = id => id === 'frag' ? 'Frag' : id === 'fall' ? 'Fall' : (WP.DEFS[id] ? WP.DEFS[id].name : id);
  // set text only when it changed (cheap per-frame updates)
  function txt(el, v) { v = String(v); if (el && el.__t !== v) { el.textContent = v; el.__t = v; } }
  function cls(el, c, on) { if (el && el.classList.contains(c) !== !!on) el.classList.toggle(c, !!on); }
  function css(el, k, v) { if (el && el.style[k] !== v) el.style[k] = v; }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function init() {
    for (const id of ['endXp', 'hud', 'rec', 'recT', 'recL', 'kc', 'kcName', 'kcInfo', 'kcBar', 'kcSkip', 'camId', 'camTime', 'sBlue', 'sRed', 'clock', 'bBlue', 'bRed', 'goal', 'mini', 'feed', 'xh', 'hitm', 'arcs', 'medals', 'note', 'hpBar', 'hpN', 'hpWrap', 'aMag', 'aRes', 'aName', 'aOpt', 'nades', 'death', 'dName', 'dInfo', 'dTime', 'board', 'boardBlue', 'boardRed', 'end', 'endTitle', 'endSub', 'endMe', 'endBoard', 'scope', 'fps', 'bigmap', 'bigmapC', 'tally', 'reloadBar', 'protect', 'streak', 'sw0', 'sw1', 'tName0', 'tName1', 'sBlueL', 'sRedL', 'zones', 'zmarks', 'zcap', 'zcapT', 'zcapBar', 'dmgn'])
      E[id] = $(id);
    E.mctx = E.mini.getContext('2d');
    E.bctx = E.bigmapC.getContext('2d');
    // pooled damage arcs
    for (let i = 0; i < 4; i++) { const d = document.createElement('i'); E.arcs.appendChild(d); st.arcs.push({ el: d, t: 0, a: 0 }); }
    E.cam = Math.floor(10 + Math.random() * 80);
  }
  // the minimap background: every wall and piece of cover, water and roofed areas, drawn once per map at 4 px per metre
  function setMap(ctx) {
    const D = ctx.def, mc = D.mm || {};
    st.labels = D.labels || [];
    const B = MAP.BOUNDS, k = st.mmScale, w = Math.ceil((B.mx[0] - B.mn[0]) * k), h = Math.ceil((B.mx[2] - B.mn[2]) * k);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    const X = x => (x - B.mn[0]) * k, Z = z => (z - B.mn[2]) * k;
    g.fillStyle = mc.bg || '#3b3a36'; g.fillRect(0, 0, w, h);
    for (const [col, x0, z0, x1, z1] of mc.bands || []) { g.fillStyle = col; g.fillRect(X(x0), Z(z0), (x1 - x0) * k, (z1 - z0) * k); }
    for (const p of W.water) { g.fillStyle = mc.water || '#4d6a6c'; g.fillRect(X(p.x0), Z(p.z0), (p.x1 - p.x0) * k, (p.z1 - p.z0) * k); }
    for (const r of ctx.mm) {
      const col = { b: '#57534b', h: '#4f4b44', u: '#605a50', c: '#5b5248', v: '#4b4a49', B: '#2d4a73', R: '#73392d' }[r[4]] || '#57534b';
      g.fillStyle = col; g.fillRect(X(r[0]), Z(r[1]), (r[2] - r[0]) * k, (r[3] - r[1]) * k);
    }
    const R = W.raw();
    for (let i = 0; i < R.n; i++) {
      if (!(R.FL[i] & W.SOLID)) continue;
      const y0 = R.Y0[i], y1 = R.Y1[i];
      if (y1 - y0 < 0.45 || y0 > 3.2 || y1 < 0.5) continue;
      g.fillStyle = y1 - Math.max(0, y0) < 1.35 ? '#8c877c' : '#c9c4b8';
      const x0 = X(R.X0[i]), z0 = Z(R.Z0[i]);
      g.fillRect(x0, z0, Math.max(1, (R.X1[i] - R.X0[i]) * k), Math.max(1, (R.Z1[i] - R.Z0[i]) * k));
    }
    st.mmBg = c;
  }

  // ------------------------------------------------ events from the match
  EV.on('matchStart', () => {
    st.feed.length = 0; if (E.feed) E.feed.innerHTML = ''; st.medalQ.length = 0; st.rec = 0; st.endShown = false; st.spotted.clear(); if (E.end) E.end.classList.add('hide');
    // zone badges and on-screen markers for this match
    st.zones = MT.zones.map(z => ({ z, badge: null, mark: null }));
    if (E.zones) {
      E.zones.innerHTML = ''; E.zmarks.innerHTML = '';
      for (const o of st.zones) {
        o.badge = document.createElement('i'); o.badge.innerHTML = `<s></s><span>${o.z.id}</span>`; E.zones.appendChild(o.badge);
        o.mark = document.createElement('b'); o.mark.innerHTML = `${o.z.id}<small></small>`; E.zmarks.appendChild(o.mark);
      }
    }
  });
  EV.on('fire', e => { if (MT.player && MT.foe(e.so, MT.player)) st.spotted.set(e.so, 2.2); });
  EV.on('zone', e => {
    const P = MT.player, team = e.team === 'blue' ? 'Blue' : 'Red';
    if (E.feed) {
      const row = document.createElement('div');
      row.innerHTML = `<b class="${e.team}">${team}</b><span class="w">${e.kind === 'cap' ? 'took' : 'lost'}</span><b>${e.z.id} · ${esc(e.z.name)}</b>`;
      if (P && e.team === P.team) row.classList.add('mine');
      E.feed.prepend(row); st.feed.unshift({ el: row, t: 6 });
      while (st.feed.length > 5) { const o = st.feed.pop(); o.el.remove(); }
    }
    if (P && e.kind === 'cap' && e.by.includes(P)) { st.medalQ.push('capture'); st.scoreTally += MT.MEDALS.capture.pts; st.tallyT = 2.5; }
  });
  EV.on('hit', e => {
    const P = MT.player; if (!P) return;
    if (e.a === P && e.v !== P) { st.hitT = 0.28; st.hitK = e.kill ? 2 : 1; st.hitHead = e.info.zone === 'head'; if (st.dmgOn && e.dmg > 0) dmgNum(e); }
    if (e.v === P && e.info.weapon !== 'fall') {
      const src = e.a ? e.a.pos : e.info.p, dx = src[0] - P.pos[0], dz = src[2] - P.pos[2];
      // angle of the attacker relative to where the player looks (0 = ahead, clockwise)
      const a = Math.atan2(-dx, -dz), rel = wrapAng(P.yaw - a);
      const arc = st.arcs.find(x => x.src === e.a && x.t > 0) || st.arcs.reduce((m, x) => x.t < m.t ? x : m, st.arcs[0]);
      arc.t = 1.6; arc.a = rel; arc.src = e.a; arc.p = src;
      IN.buzz(Math.min(60, e.dmg * 1.2));
    }
  });
  EV.on('kill', e => {
    const P = MT.player;
    addFeed(e);
    if (P && e.a === P && e.enemy) {
      for (const m of e.medals) st.medalQ.push(m);
      st.medalQ.push({ kill: e.v.name, head: e.head });
      st.scoreTally += 100 + e.medals.reduce((s, m) => s + MT.MEDALS[m].pts, 0); st.tallyT = 2.5;
      if (P.st.streak >= 3) { st.streakT = 2; txt(E.streak, P.st.streak + ' kill streak'); }
    }
    if (P && e.assists.includes(P)) { st.scoreTally += 50; st.tallyT = 2.5; st.medalQ.push({ assist: e.v.name }); }
    if (P && e.v === P) { st.killer = e.a && e.a !== P ? e.a : null; st.deathInfo = e.info; }
  });
  EV.on('end', e => { st.endData = e; });
  // killcam: the killer's hit markers come from the replayed events (a "show" listener); the skip hint follows the input in use
  EV.on('hit', e => { if (RP.st.on && e.a === RP.st.k && e.v !== e.a) { st.hitT = 0.28; st.hitK = e.kill ? 2 : 1; st.hitHead = e.info.zone === 'head'; } }, true);
  EV.on('replay', e => { if (e.on) { st.hitT = 0; txt(E.kcSkip, IN.mode === 'touch' ? 'Tap here to skip' : IN.mode === 'pad' ? 'Press A to skip' : 'Click or press Space to skip'); } });

  // damage numbers: hits on one target in quick succession add up, body and head in separate numbers (head in amber)
  function dmgNum(e) {
    const head = e.info.zone === 'head', p = e.info.p || e.v.eye;
    let n = st.nums.find(o => o.v === e.v && o.head === head && o.t < 0.9);
    if (!n) {
      if (st.nums.length >= 8) { const o = st.nums.shift(); o.el.remove(); }
      const el = document.createElement('b'); el.className = head ? 'head' : '';
      E.dmgn.appendChild(el);
      n = { v: e.v, head, total: 0, t: 0, p: [0, 0, 0], el, side: head ? 1.6 : -1.6 };
      st.nums.push(n);
    }
    n.total += e.dmg; n.t = 0; V3.copy(n.p, p);
    n.el.textContent = Math.max(1, Math.round(n.total));
    if (e.kill) n.el.classList.add('kill');
    n.el.classList.remove('pop'); void n.el.offsetWidth; n.el.classList.add('pop');
  }
  const nd = [0, 0, 0];
  function dmgNums(v, dt) {
    const cam = v.cam, W2 = VP.w, H2 = VP.h;
    for (let i = st.nums.length - 1; i >= 0; i--) {
      const n = st.nums[i]; n.t += dt;
      const life = 1.15;
      if (n.t > life || !cam || !cam.b || !st.dmgOn) { n.el.remove(); st.nums.splice(i, 1); continue; }
      V3.set(nd, n.p[0] - cam.eye[0], n.p[1] + 0.25 + n.t * 0.5 - cam.eye[1], n.p[2] - cam.eye[2]);
      const dz = V3.dot(nd, cam.b.f), tf = Math.tan(cam.fov / 2);
      if (dz < 0.3) { css(n.el, 'display', 'none'); continue; }
      const wq = GFX.warp(W2 / 2 + V3.dot(nd, cam.b.r) / dz / tf * (H2 / 2), H2 / 2 - V3.dot(nd, cam.b.u) / dz / tf * (H2 / 2), W2, H2); // through the lens
      const sx = wq[0] + n.side * 16, sy = wq[1];
      css(n.el, 'display', '');
      css(n.el, 'transform', `translate(${sx.toFixed(0)}px, ${sy.toFixed(0)}px)`);
      css(n.el, 'opacity', clamp((life - n.t) / 0.45, 0, 1).toFixed(2));
    }
  }

  function addFeed(e) {
    if (!E.feed) return;
    const P = MT.player, row = document.createElement('div');
    const nm = so => `<b class="${so.team}${so === P ? ' me' : ''}">${esc(so.name)}</b>`;
    const w = e.info.weapon, wt = WNAME(w);
    let mid = `<span class="w">${esc(wt)}</span>`;
    if (e.head) mid += '<span class="hs" title="Headshot">◎</span>';
    if (e.info.pierced) mid += '<span class="hs" title="Through cover">⧄</span>';
    row.innerHTML = e.a && e.a !== e.v ? `${nm(e.a)}${mid}${nm(e.v)}` : `${nm(e.v)}<span class="w">${w === 'fall' ? 'fell' : 'self'}</span>`;
    if (P && (e.a === P || e.v === P)) row.classList.add('mine');
    E.feed.prepend(row);
    st.feed.unshift({ el: row, t: 6 });
    while (st.feed.length > 5) { const o = st.feed.pop(); o.el.remove(); }
  }

  // ------------------------------------------------ per frame
  // v: { so (viewer), fov (rad), ads, spread (rad), dt, time, zoomScope (bool), touch, fps, kills info }
  function update(dt, v) {
    if (!st.shown) return;
    const P = MT.player, so = v.so || P, S = MT.st;
    st.rec += dt;
    const rp = v.replay && v.replay.on ? v.replay : null;
    cls(E.hud, 'replay', !!rp);
    // helmet-cam overlay; during a killcam it is the killer's camera, with its clock at the moment shown
    const t = rp ? rp.from + rp.t : st.rec, hh = Math.floor(t / 3600), mm = Math.floor(t / 60) % 60, ss = Math.floor(t) % 60, ff = Math.floor((t % 1) * 30);
    txt(E.recT, `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`);
    cls(E.rec, 'blink', (t % 1.2) > 0.6); txt(E.recL, rp ? 'PLAY' : 'REC');
    const now = new Date(), pad2 = n => String(n).padStart(2, '0');
    txt(E.camTime, `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`);
    const mode = MT.mode, lim = MT.RULES.limit;
    const ct = (v.cam && v.cam.tag) || 'HC'; // camera label: HC helmet cam, BC body cam (round 5, set by main.js)
    if (rp) txt(E.camId, `${ct}-${rp.cam} ${mode === 'ffa' ? 'FFA' : rp.killer.team === 'blue' ? 'BLU' : 'RED'} · ${rp.killer.name.toUpperCase()}`);
    else if (P) txt(E.camId, `${ct}-${E.cam} ${mode === 'ffa' ? 'FFA' : P.team === 'blue' ? 'BLU' : 'RED'} · ${P.name.toUpperCase()}`);
    // score and clock: team totals, or in free-for-all your kills against the leader's (the runner-up's when you lead)
    let sl = S.score.blue, sr = S.score.red;
    if (mode === 'ffa') {
      let lead = 0; for (const s of MT.soldiers) if (s !== P && s.st.k > lead) lead = s.st.k;
      sl = P ? P.st.k : 0; sr = lead;
      txt(E.sBlueL, 'YOU'); txt(E.sRedL, P && sl > lead ? 'NEXT' : 'LEAD');
    } else { txt(E.sBlueL, 'BLUE'); txt(E.sRedL, 'RED'); }
    txt(E.sBlue, sl); txt(E.sRed, sr);
    const left = Math.max(0, S.left), lm = Math.floor(left / 60), ls = Math.floor(left % 60);
    txt(E.clock, `${lm}:${String(ls).padStart(2, '0')}`);
    cls(E.clock, 'low', left < 60 && S.phase === 'live');
    css(E.bBlue, 'width', Math.min(100, sl / lim * 100).toFixed(1) + '%');
    css(E.bRed, 'width', Math.min(100, sr / lim * 100).toFixed(1) + '%');
    txt(E.goal, lim >= 99999 ? '' : `FIRST TO ${lim}${mode === 'ffa' ? ' KILLS' : mode === 'zone' ? ' POINTS' : ''}`);
    if (P) { cls(E.hud, 'teamRed', mode !== 'ffa' && P.team === 'red'); }
    if (mode === 'zone') zoneHud(P, v);
    if (st.nums.length) dmgNums(v, dt);
    // health
    if (P) {
      const hp = Math.max(0, Math.ceil(P.hp));
      txt(E.hpN, hp); css(E.hpBar, 'width', hp + '%');
      cls(E.hpWrap, 'low', hp < 35 && P.alive); cls(E.hpWrap, 'regen', P.alive && P.hp < 100 && P.time - P.lastHurt > 4.5);
      cls(E.protect, 'hide', !(P.alive && P.prot > 0));
    }
    // ammo and weapon
    if (P && P.w) {
      const w = P.w, s = w.s;
      txt(E.aMag, w.ammo); txt(E.aRes, w.res); txt(E.aName, s.name);
      txt(E.aOpt, s.cycle === 'bolt' ? 'Bolt' : s.burst ? 'Burst' : s.kind === 'pistol' ? 'Semi' : s.pump ? 'Pump' : s.auto ? 'Auto' : 'Semi');
      cls(E.aMag, 'low', w.ammo <= Math.ceil(s.mag * 0.25));
      txt(E.nades, '●'.repeat(Math.max(0, P.nades)) + '○'.repeat(Math.max(0, WP.GRENADE.count - P.nades)));
      const rl = w.reload >= 0 ? w.reload : -1;
      cls(E.reloadBar, 'hide', rl < 0); if (rl >= 0) css(E.reloadBar.firstElementChild, 'width', (rl * 100).toFixed(0) + '%');
      for (let i = 0; i < 2; i++) { const el = E['sw' + i]; if (!el) continue; cls(el, 'cur', P.cur === i); if (P.slots[i]) txt(E['tName' + i], P.slots[i].s.name.split(' ')[0]); }
      let note = '';
      if (P.alive) {
        if (w.ammo === 0 && w.res === 0 && w.reload < 0) note = 'No ammo · switch weapons';
        else if (w.ammo === 0 && w.reload < 0) note = 'Reload';
        else if (w.ammo <= Math.ceil(s.mag * 0.2) && w.reload < 0 && w.res > 0) note = 'Low ammo';
        if (P.cook >= 0) note = 'Cooking ' + Math.max(0, WP.GRENADE.fuse - P.cook).toFixed(1) + ' s';
      }
      txt(E.note, note); cls(E.note, 'hide', !note);
    }
    // crosshair: four ticks at the spread cone, hidden when aiming or sprinting
    const showX = so && so.alive && v.ads < 0.4 && so.sprint < 0.4 && so.throwT < 0 && !st.big;
    cls(E.xh, 'hide', !showX);
    // body cam (round 5): the camera sits on the chest and looks through a lens, so the aim point is not the screen centre;
    // main.js projects it (v.cam.aimPx, pixels from the centre) and the crosshair and hit marker follow it
    const ap = v.cam && v.cam.aimPx, apT = ap ? `translate(${ap[0].toFixed(1)}px, ${ap[1].toFixed(1)}px)` : '';
    if (E.xh.__t !== apT) { E.xh.style.transform = apT; E.hitm.style.transform = apT; E.xh.__t = apT; }
    if (showX) {
      const px = Math.tan(v.spread) / Math.tan(v.fov / 2) * (VP.h / 2);
      const gap = clamp(px, 4, 120).toFixed(1) + 'px';
      if (E.xh.__g !== gap) { E.xh.style.setProperty('--g', gap); E.xh.__g = gap; }
    }
    // hit marker
    st.hitT = Math.max(0, st.hitT - dt);
    css(E.hitm, 'opacity', st.hitT > 0 ? Math.min(1, st.hitT / 0.12).toFixed(2) : '0');
    cls(E.hitm, 'kill', st.hitK === 2); cls(E.hitm, 'head', st.hitHead);
    // damage arcs
    for (const a of st.arcs) {
      if (a.t <= 0) { css(a.el, 'opacity', '0'); continue; }
      a.t -= dt;
      if (P && a.p) { const dx = a.p[0] - P.pos[0], dz = a.p[2] - P.pos[2]; a.a = wrapAng(P.yaw - Math.atan2(-dx, -dz)); }
      css(a.el, 'opacity', Math.min(1, a.t / 0.6).toFixed(2));
      css(a.el, 'transform', `rotate(${(a.a / DEG).toFixed(1)}deg)`);
    }
    // medals, one at a time
    st.medalT -= dt;
    if (st.medalT <= 0 && st.medalQ.length) {
      const m = st.medalQ.shift(), el = document.createElement('div');
      if (typeof m === 'string') { el.className = 'medal'; el.innerHTML = `<i></i><b>${esc(MT.MEDALS[m].name)}</b><span>+${MT.MEDALS[m].pts}</span>`; }
      else if (m.kill) { el.className = 'medal kill'; el.innerHTML = `<b>${m.head ? 'Headshot · ' : ''}${esc(m.kill)}</b><span>+100</span>`; }
      else { el.className = 'medal assist'; el.innerHTML = `<b>Assist · ${esc(m.assist)}</b><span>+50</span>`; }
      E.medals.appendChild(el);
      setTimeout(() => el.remove(), 1700);
      st.medalT = 0.55;
    }
    st.tallyT -= dt; if (st.tallyT <= 0) st.scoreTally = 0;
    txt(E.tally, st.scoreTally ? '+' + st.scoreTally : ''); cls(E.tally, 'hide', !st.scoreTally);
    st.streakT -= dt; cls(E.streak, 'hide', st.streakT <= 0);
    // kill feed ageing
    for (let i = st.feed.length - 1; i >= 0; i--) { const f = st.feed[i]; f.t -= dt; if (f.t < 0.6) f.el.style.opacity = Math.max(0, f.t / 0.6).toFixed(2); if (f.t <= 0) { f.el.remove(); st.feed.splice(i, 1); } }
    // death screen
    const dead = P && !P.alive && S.phase === 'live' && !rp;
    cls(E.death, 'hide', !dead);
    if (dead) {
      const k = st.killer, inf = st.deathInfo || {};
      txt(E.dName, k ? k.name : (inf.weapon === 'fall' ? 'Fall damage' : 'Your own grenade'));
      E.dName.className = k ? k.team : '';
      txt(E.dInfo, k ? `${WNAME(inf.weapon)}${inf.zone === 'head' ? ' · headshot' : ''} · ${Math.round(inf.dist != null ? inf.dist : V3.dist(k.pos, P.pos))} m · ${k.alive ? Math.ceil(k.hp) + ' hp left' : 'also down'}` : '');
      txt(E.dTime, P.respawn > 0 ? `Back in ${P.respawn.toFixed(1)} s` : 'Deploying');
    }
    cls(E.kc, 'hide', !rp);
    if (rp) {
      const k = rp.killer, inf = rp.info || {};
      txt(E.kcName, k.name); if (E.kcName.className !== k.team) E.kcName.className = k.team;
      txt(E.kcInfo, `${WNAME(inf.weapon)}${inf.zone === 'head' ? ' · headshot' : ''}${inf.dist != null ? ' · ' + Math.round(inf.dist) + ' m' : ''}`);
      css(E.kcBar, 'width', (clamp(rp.t / rp.len, 0, 1) * 100).toFixed(1) + '%');
    }
    // scope overlay for magnified optics when fully aimed
    cls(E.scope, 'hide', !v.scoped);
    // spotted enemies fade from the minimap
    for (const [s, tt] of st.spotted) { if (tt - dt <= 0 || !s.alive) st.spotted.delete(s); else st.spotted.set(s, tt - dt); }
    // the minimap redraws about 30 times a second (a rotated canvas copy of the whole map is costly on phones)
    st.mmT = (st.mmT || 0) + dt; if (st.mmT >= 0.03) { st.mmT = 0; minimap(P, v); }
    if (st.big) bigmap(P);
    cls(E.bigmap, 'hide', !st.big);
    if (E.fps) txt(E.fps, v.fps ? v.fps + ' fps' + (v.res && v.res < 1 ? ' · ' + Math.round(v.res * 100) + '% res' : '') : '');
  }

  // player-centred, rotating minimap
  function minimap(P, v) {
    const c = E.mini, g = E.mctx; if (!c || !P || !st.mmBg) return;
    const W2 = c.width, H2 = c.height, B = MAP.BOUNDS, k = st.mmScale, z = (v.mmZoom || 1) * (W2 / 150);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W2, H2);
    g.save();
    g.beginPath(); g.arc(W2 / 2, H2 / 2, W2 / 2 - 1, 0, TAU); g.clip();
    g.fillStyle = '#1e3036'; g.fillRect(0, 0, W2, H2);
    g.translate(W2 / 2, H2 / 2); g.rotate(P.yaw); g.scale(z * 0.55, z * 0.55);
    g.translate(-(P.pos[0] - B.mn[0]) * k, -(P.pos[2] - B.mn[2]) * k);
    g.drawImage(st.mmBg, 0, 0);
    // soldiers: team mates always, enemies while they are firing
    const dot = (s, col, r) => {
      const x = (s.pos[0] - B.mn[0]) * k, y = (s.pos[2] - B.mn[2]) * k;
      g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    };
    zoneRings(g, k, 1 / (z * 0.55), P.yaw);
    for (const s of MT.soldiers) {
      if (s === P || !s.alive) continue;
      if (MT.ally(s, P)) {
        dot(s, s.team === 'blue' ? '#5aa2ff' : '#ff6a4d', 5);
        const x = (s.pos[0] - B.mn[0]) * k, y = (s.pos[2] - B.mn[2]) * k;
        g.strokeStyle = '#e8e6e1'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x - Math.sin(s.yaw) * 11, y - Math.cos(s.yaw) * 11); g.stroke();
      } else if (st.spotted.has(s)) {
        g.globalAlpha = Math.min(1, st.spotted.get(s)); dot(s, '#ff3b2f', 6); g.globalAlpha = 1;
      }
    }
    // grenades
    for (const n of WP.nades) { g.fillStyle = '#ffd24a'; const x = (n.p[0] - B.mn[0]) * k, y = (n.p[2] - B.mn[2]) * k; g.fillRect(x - 3, y - 3, 6, 6); }
    g.restore();
    // the player and the view cone
    g.save(); g.translate(W2 / 2, H2 / 2);
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, W2 / 2, -PI / 2 - (v.fov * 0.62), -PI / 2 + (v.fov * 0.62)); g.closePath(); g.fill();
    g.fillStyle = '#f2efe6'; g.beginPath(); g.moveTo(0, -7); g.lineTo(5, 5); g.lineTo(0, 2.5); g.lineTo(-5, 5); g.closePath(); g.fill();
    g.restore();
    // north marker on the rim
    const na = P.yaw - PI / 2, nx = W2 / 2 + Math.cos(na) * (W2 / 2 - 9), ny = H2 / 2 + Math.sin(na) * (H2 / 2 - 9);
    g.fillStyle = '#e8e6e1'; g.font = 'bold 10px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', nx, ny);
  }
  // zones on a map canvas already transformed to map pixels; s scales the letters back to screen size, rot keeps them upright
  function zoneRings(g, k, s, rot) {
    const B = MAP.BOUNDS;
    for (const z of MT.zones) {
      const x = (z.p[0] - B.mn[0]) * k, y = (z.p[2] - B.mn[2]) * k, col = z.own === 'blue' ? '79,147,255' : z.own === 'red' ? '255,90,60' : '232,230,225';
      g.fillStyle = `rgba(${col},0.22)`; g.strokeStyle = `rgba(${col},0.9)`; g.lineWidth = 2 * s;
      g.beginPath(); g.arc(x, y, z.r * k, 0, TAU); g.fill(); g.stroke();
      g.save(); g.translate(x, y); g.rotate(-rot); g.scale(s, s);
      g.fillStyle = `rgb(${col})`; g.font = 'bold 13px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(z.id, 0, 0.5);
      g.restore();
    }
  }
  // zone control: badges under the score, markers over the zones, and a capture bar while you stand in one
  const zd = [0, 0, 0];
  function zoneHud(P, v) {
    const cam = v.cam, W2 = VP.w, H2 = VP.h;
    const tf = cam ? Math.tan(cam.fov / 2) : 1;
    for (const o of st.zones) {
      const z = o.z, b = o.badge, m = o.mark;
      if (!b) continue;
      cls(b, 'blue', z.own === 'blue'); cls(b, 'red', z.own === 'red'); cls(b, 'hot', z.contested || (z.own && Math.abs(z.prog) < 0.999));
      const pushing = z.prog < 0 ? 'var(--blue)' : 'var(--red)';
      css(b.firstChild, 'height', (Math.abs(z.prog) * 100).toFixed(0) + '%'); css(b.firstChild, 'background', pushing);
      // marker: projected a little above the zone centre, hidden behind the camera and when standing in it
      let show = false;
      if (cam && cam.b && P) {
        V3.set(zd, z.p[0] - cam.eye[0], z.p[1] + 2.2 - cam.eye[1], z.p[2] - cam.eye[2]);
        const f = cam.b.f, r = cam.b.r, u = cam.b.u, dz = V3.dot(zd, f);
        const dist = Math.hypot(z.p[0] - P.pos[0], z.p[2] - P.pos[2]);
        if (dz > 0.5 && !(dist < z.r && P.alive)) {
          const [sx, sy] = GFX.warp(W2 / 2 + V3.dot(zd, r) / dz / tf * (H2 / 2), H2 / 2 - V3.dot(zd, u) / dz / tf * (H2 / 2), W2, H2); // through the lens
          show = true;
          css(m, 'left', clamp(sx, 30, W2 - 30).toFixed(0) + 'px'); css(m, 'top', clamp(sy, 60, H2 - 40).toFixed(0) + 'px');
          txt(m.lastChild, Math.round(dist) + ' m');
          cls(m, 'blue', z.own === 'blue'); cls(m, 'red', z.own === 'red');
          css(m, 'opacity', v.ads > 0.6 ? '0.35' : '1');
        }
      }
      css(m, 'display', show ? '' : 'none');
    }
    // capture bar
    const z = P && P.alive ? MT.zoneAt(P.pos) : null;
    cls(E.zcap, 'hide', !z);
    if (z) {
      const mine = P.team, full = z.prog === (mine === 'blue' ? -1 : 1), ours = mine === 'blue' ? -z.prog : z.prog;
      txt(E.zcapT, z.contested ? `CONTESTED · ${z.id}` : full ? `${z.id} SECURED` : `${z.own && z.own !== mine ? 'NEUTRALISING' : 'TAKING'} ${z.id} · ${esc(z.name).toUpperCase()}`);
      css(E.zcapBar, 'width', (Math.abs(z.prog) * 100).toFixed(0) + '%');
      css(E.zcapBar, 'background', ours >= 0 ? (mine === 'blue' ? 'var(--blue)' : 'var(--red)') : (mine === 'blue' ? 'var(--red)' : 'var(--blue)'));
    }
  }
  // full map overlay (M)
  function bigmap(P) {
    const c = E.bigmapC, g = E.bctx, bg = st.mmBg; if (!c || !bg) return;
    if (c.width !== bg.width) { c.width = bg.width; c.height = bg.height; }
    g.drawImage(bg, 0, 0);
    const B = MAP.BOUNDS, k = st.mmScale;
    zoneRings(g, k, 1.2, 0);
    for (const s of MT.soldiers) {
      if (!s.alive || (s !== P && !MT.ally(s, P) && !st.spotted.has(s))) continue;
      const x = (s.pos[0] - B.mn[0]) * k, y = (s.pos[2] - B.mn[2]) * k;
      g.fillStyle = s === P ? '#fff' : s.team === 'blue' ? '#5aa2ff' : '#ff6a4d';
      g.beginPath(); g.arc(x, y, s === P ? 6 : 5, 0, TAU); g.fill();
      if (s === P) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x - Math.sin(s.yaw) * 14, y - Math.cos(s.yaw) * 14); g.stroke(); }
    }
    g.fillStyle = 'rgba(232,230,225,0.85)'; g.font = 'bold 13px system-ui, sans-serif'; g.textAlign = 'center';
    // keep every label inside the map: names near the edges (the garages) would otherwise run off it
    for (const [x, z, n] of st.labels) {
      const w = g.measureText(n).width / 2 + 4, px = clamp((x - B.mn[0]) * k, w, c.width - w), py = clamp((z - B.mn[2]) * k, 14, c.height - 4);
      g.fillText(n, px, py);
    }
  }

  // ------------------------------------------------ scoreboard and end screen
  function rows(list, P) {
    const z = MT.mode === 'zone';
    return list.map((r, i) => `<tr class="${r.so === P ? 'me' : ''}${r.so.alive ? '' : ' dead'}"><td>${i + 1}</td><td class="n">${esc(r.name)}${r.bot ? '' : ' <em>you</em>'}</td><td>${r.k}</td><td>${r.d}</td><td>${r.a}</td>${z ? `<td>${r.cap}</td>` : ''}<td>${r.score}</td></tr>`).join('');
  }
  const head = () => `<tr><th>#</th><th class="n">Operator</th><th>K</th><th>D</th><th>A</th>${MT.mode === 'zone' ? '<th>Z</th>' : ''}<th>Score</th></tr>`;
  function board(show) {
    cls(E.board, 'hide', !show);
    if (!show) return;
    const b = MT.board(), P = MT.player;
    const sig = MT.mode + b.map(r => r.name + r.k + r.d + r.a + r.cap + r.so.alive).join() + MT.st.score.blue + MT.st.score.red;
    if (E.board.__sig === sig) return; E.board.__sig = sig;
    if (MT.mode === 'ffa') {
      E.boardBlue.innerHTML = `<caption>FREE-FOR-ALL · FIRST TO ${MT.RULES.limit}</caption>` + head() + rows(b, P); E.boardRed.innerHTML = '';
      return;
    }
    E.boardBlue.innerHTML = `<caption class="blue">BLUE · ${MT.st.score.blue}</caption>` + head() + rows(b.filter(r => r.team === 'blue'), P);
    E.boardRed.innerHTML = `<caption class="red">RED · ${MT.st.score.red}</caption>` + head() + rows(b.filter(r => r.team === 'red'), P);
  }
  // what the match earned: experience, a promotion, finishes unlocked (the bar fills from where it was)
  function xpBlock(x) {
    const r = CR.rank(x.lv), top = x.lv >= CR.MAXLV;
    const to = top ? 100 : x.xpNow / x.needNow * 100, from = x.ups ? 0 : Math.min(to, x.xp0 / x.need0 * 100);
    const res = x.result === 'win' ? (x.mode === 'ffa' ? 'First place' : 'Victory') : x.result === 'draw' ? 'Draw' : x.mode === 'ffa' ? (x.bonus > 250 ? 'Top three' : 'Finished') : 'Defeat';
    return `<div class="xprow">${CR.badge(x.lv, 46)}<div class="xpm"><div class="xpl"><b style="color:${r.col}">${x.ups ? 'Promoted · ' : ''}${r.name}</b><span>+${x.xp.toLocaleString()} XP</span></div>`
      + `<div class="xpbar"><i style="width:${from.toFixed(1)}%" data-to="${to.toFixed(1)}"></i></div>`
      + `<small>Score ${x.score.toLocaleString()} · ${res} +${x.bonus} · Level ${x.lv}${top ? ' (top level)' : ` · ${(x.needNow - x.xpNow).toLocaleString()} XP to level ${x.lv + 1}`}</small></div></div>`
      + (x.camos.length ? `<div class="xpc">${x.camos.map(c => `<span><b>${esc(WP.CAMOS[c.camo].name)}</b> finish unlocked for the ${esc(WP.DEFS[c.id].name)}</span>`).join('')}</div>` : '');
  }
  function endScreen(e) {
    const P = MT.player, win = e.winner;
    st.endShown = true;
    E.end.classList.remove('hide'); E.hud.classList.add('ended');
    const mine = P ? P.team : 'blue', b = e.board, me = b.find(r => r.so === P), mvp = b[0];
    const why = e.reason === 'limit' ? (e.mode === 'zone' ? 'score limit reached' : 'kill limit reached') : 'time expired';
    if (e.mode === 'ffa') {
      const place = me ? b.indexOf(me) + 1 : 0, nth = n => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
      const won = win !== 'draw' && win === P;
      txt(E.endTitle, won ? 'VICTORY' : win === 'draw' && place === 1 ? 'DRAW' : place ? nth(place).toUpperCase() + ' PLACE' : 'MATCH OVER');
      E.endTitle.className = won ? 'win' : place && place <= 3 ? '' : 'lose';
      txt(E.endSub, `${win === 'draw' ? 'Tied at the top' : win.name + ' wins'} with ${mvp.k} kills · ${why}`);
    } else {
      txt(E.endTitle, win === 'draw' ? 'DRAW' : win === mine ? 'VICTORY' : 'DEFEAT');
      E.endTitle.className = win === 'draw' ? '' : win === mine ? 'win' : 'lose';
      txt(E.endSub, `${win === 'draw' ? 'Teams tied' : (win === 'blue' ? 'Blue' : 'Red') + ' team wins'} ${e.score.blue} – ${e.score.red}${e.mode === 'zone' ? ' points' : ''} · ${why}`);
    }
    E.endMe.innerHTML = me ? [['Score', me.score], ['Kills', me.k], ['Deaths', me.d], ['Assists', me.a], ['K/D', (me.k / Math.max(1, me.d)).toFixed(2)], ['Accuracy', Math.round(me.acc * 100) + '%'], ['Headshots', me.hs], ['Best streak', me.best], ['Place', (b.indexOf(me) + 1) + ' of ' + b.length]]
      .map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('') + `<p class="mvp">Top operator: <b class="${mvp.team}">${esc(mvp.name)}</b> · ${mvp.score} pts</p>` : '';
    E.endXp.innerHTML = CR.st.last ? xpBlock(CR.st.last) : '';
    const bar = E.endXp.querySelector('.xpbar i'); if (bar) setTimeout(() => { bar.style.width = bar.dataset.to + '%'; }, 120);
    E.endBoard.innerHTML = e.mode === 'ffa' ? `<table>${head()}${rows(b, P)}</table>`
      : `<table>${head()}${rows(b.filter(r => r.team === 'blue'), P)}</table><table>${head()}${rows(b.filter(r => r.team === 'red'), P)}</table>`;
  }
  function show(on) { st.shown = on; cls(E.hud, 'hide', !on); if (!on) { board(false); cls(E.end, 'hide', true); cls(E.hud, 'ended', false); } }
  function reset() {
    st.killer = null; st.deathInfo = null; st.scoreTally = 0; st.medalQ.length = 0; if (E.medals) E.medals.innerHTML = ''; for (const a of st.arcs) a.t = 0; st.hitT = 0; st.big = false;
    for (const f of st.feed) f.el.remove(); st.feed.length = 0;
    for (const n of st.nums) n.el.remove(); st.nums.length = 0;
    st.endShown = false; st.endData = null; cls(E.end, 'hide', true); cls(E.hud, 'ended', false);
  }
  return { init, setMap, update, board, endScreen, show, reset, st, E, esc, WNAME, set big(v) { st.big = v; }, get big() { return st.big; } };
})();
