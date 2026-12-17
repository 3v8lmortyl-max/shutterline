// ---------- match rules for three modes (team deathmatch, free-for-all, zone control): roster, spawns, damage, kills, assists, medals, zones, score, clock ----------
// Talks to effects, audio and the HUD only through EV, so a whole match runs headless in Node.
const MT = (() => {
  // limit: what wins the match in the current mode (team kills, a player's kills, or zone points)
  const RULES = { killLimit: 40, limit: 40, time: 600, respawn: 3.5, assistDmg: 20, assistWin: 10, multi: 4.5 };
  const MODES = {
    tdm: { name: 'Team deathmatch', tag: '4 v 4 team deathmatch', team: true, blurb: 'You and three bots against four bots. First team to the kill limit wins.' },
    ffa: { name: 'Free-for-all', tag: '8-operator free-for-all', team: false, blurb: 'Eight operators, no team mates. First to the kill limit wins.' },
    zone: { name: 'Zone control', tag: '4 v 4 zone control', team: true, blurb: 'Three zones. Stand in one to take it; every zone your team holds scores a point every 3 seconds.' },
  };
  // zone control: seconds to take a neutral zone alone (twice that from the enemy), seconds per scoring tick, drift back when empty (per second)
  const ZONE = { cap: 5, tick: 3, decay: 0.12 };
  // the match length setting is stored as a team kill limit; the other modes scale it
  function limitFor(mode, kl) {
    if (kl >= 999) return 99999;
    if (mode === 'ffa') return Math.max(8, Math.round(kl * 0.625));
    if (mode === 'zone') return { 20: 100, 30: 125, 40: 150, 60: 200 }[kl] || Math.round(kl * 3.75);
    return kl;
  }
  const MEDALS = {
    first: { name: 'First blood', pts: 50 }, headshot: { name: 'Headshot', pts: 25 }, double: { name: 'Double kill', pts: 50 }, triple: { name: 'Triple kill', pts: 100 },
    quad: { name: 'Clean sweep', pts: 150 }, streak5: { name: 'Five in a row', pts: 100 }, streak10: { name: 'Ten in a row', pts: 200 }, wall: { name: 'Through the wall', pts: 50 },
    long: { name: 'Long range', pts: 50 }, revenge: { name: 'Payback', pts: 50 }, avenger: { name: 'Covered', pts: 50 }, frag: { name: 'Frag out', pts: 25 },
    stopper: { name: 'Streak stopper', pts: 75 }, close: { name: 'Point blank', pts: 25 }, last: { name: 'Last word', pts: 50 },
    capture: { name: 'Zone taken', pts: 100 }, defend: { name: 'Zone defence', pts: 50 }, assault: { name: 'Zone assault', pts: 50 },
  };
  const IDLE = { mx: 0, mz: 0, dyaw: 0, dpitch: 0, fire: false, firePressed: false, ads: false, sprint: false, crouch: false, jump: false, reload: false, nade: false, lean: 0, sw: -1 };
  const st = { soldiers: [], bots: [], player: null, score: { blue: 0, red: 0 }, time: 0, left: RULES.time, phase: 'idle', winner: null, reason: '', first: true, ctx: null, opts: {}, rnd: RNG(1).f, recentDeaths: [],
    mode: 'tdm', zones: [], zoneT: 0, ffaSpawns: [] };
  const hot = [];
  let cps = [];
  // who shoots whom: team mates in the team modes, nobody in free-for-all
  const foe = (a, b) => a !== b && (st.mode === 'ffa' || a.team !== b.team);
  const ally = (a, b) => a !== b && st.mode !== 'ffa' && a.team === b.team;
  const inZone = (z, p) => Math.hypot(p[0] - z.p[0], p[2] - z.p[2]) < z.r && p[1] > z.p[1] - 1.2 && p[1] < z.p[1] + 2.6;
  function zoneAt(p) { for (const z of st.zones) if (inZone(z, p)) return z; return null; }

  function hotAdd(p) {
    if (!p) return;
    for (const h of hot) if (V3.dist2(h.p, p) < 36) { h.t = st.time; return; }
    hot.push({ p: [p[0], p[1], p[2]], t: st.time });
    if (hot.length > 24) hot.shift();
  }
  // the bots hear gunfire, loud steps and blasts; fights mark "hot" places bots like to visit
  EV.on('fire', e => { hotAdd(e.so.pos); for (const b of st.bots) if (b !== e.so && b.alive) b.brain.hear(e.so, 'shot', e.so.pos); });
  EV.on('step', e => { if (e.loud < 0.5) return; for (const b of st.bots) if (b !== e.so && b.alive) b.brain.hear(e.so, 'step', e.so.pos); });
  EV.on('explode', e => hotAdd(e.p));

  // o: { player (default true), mode ('tdm' | 'ffa' | 'zone'), team, name, loadout, diff, seed, killLimit, time }
  function setup(ctx, o = {}) {
    st.ctx = ctx; st.opts = o; cps = ctx.cps;
    st.mode = MODES[o.mode] ? o.mode : 'tdm';
    RULES.killLimit = o.killLimit || 40; RULES.limit = limitFor(st.mode, RULES.killLimit); RULES.time = o.time || 600;
    st.zones = st.mode === 'zone' ? (ctx.def.zones || []).map(z => ({ id: z.id, name: z.name, p: z.p.slice(), r: z.r, own: null, prog: 0, nb: 0, nr: 0, contested: false })) : [];
    st.zoneT = 0;
    // free-for-all spawns: the ground-level lane points, each facing the middle of the map. The garages are only used
    // when a map has too few lane points: as dead ends with one door they turned into camping spots (the playtest saw
    // 192 kills made from inside or at the mouth of a garage in 6 free-for-all matches)
    st.ffaSpawns = [];
    if (st.mode === 'ffa') for (const c of ctx.cps) {
      if (c.lane === 'U') continue;
      const i = NAV.count ? NAV.nearest(c.p, 2) : -1, p = i >= 0 ? NAV.node(i) : c.p.slice();
      st.ffaSpawns.push({ p, yaw: yawTo(-p[0], -p[2] * 0.3) });
    }
    if (st.ffaSpawns.length < 12) st.ffaSpawns.push(...ctx.spawns.blue.concat(ctx.spawns.red).map(s => ({ p: s.p.slice(), yaw: s.yaw })));
    st.rnd = RNG(o.seed || ((Date.now() & 0xffff) + 1)).f;
    st.soldiers = []; st.bots = []; st.player = null; st.recentDeaths = []; hot.length = 0;
    const names = BOT.NAMES.slice(); for (let i = names.length - 1; i > 0; i--) { const j = Math.floor(st.rnd() * (i + 1)); const t = names[i]; names[i] = names[j]; names[j] = t; }
    const pTeam = o.team || 'blue';
    const diffs = { blue: o.diffBlue || o.diff || 'regular', red: o.diffRed || o.diff || 'regular' };
    const ffa = st.mode === 'ffa';
    for (const team of ['blue', 'red']) {
      const lanes = ['N', 'M', 'S', 'U'];
      for (let i = lanes.length - 1; i > 0; i--) { const j = Math.floor(st.rnd() * (i + 1)); const t = lanes[i]; lanes[i] = lanes[j]; lanes[j] = t; }
      for (let i = 0; i < 4; i++) {
        let so;
        // in free-for-all the player wears blue and every bot red: anyone in red is fair game
        if (o.player !== false && (ffa ? team === 'blue' : team === pTeam) && i === 0) {
          so = new SO.Soldier(team, o.name || 'You', false);
          so.setLoadout(Object.assign({ primary: 'kestrel', optic: 'reflex' }, o.loadout || {}));
          st.player = so;
        } else {
          so = new SO.Soldier(ffa ? 'red' : team, names.pop(), true);
          so.setLoadout(BOT.pickLoadout(st.rnd));
          so.brain = new BOT.Brain(so, diffs[team], lanes[i], st.soldiers);
          st.bots.push(so);
        }
        st.soldiers.push(so);
      }
    }
    WP.setTargets(st.soldiers); WP.clearNades();
    st.score.blue = 0; st.score.red = 0; st.time = 0; st.left = RULES.time; st.phase = 'live'; st.winner = null; st.reason = ''; st.first = true;
    if (ffa) for (const s of st.soldiers) { const p = spawnPoint(s.team, s); s.spawn(p.p.slice(), p.yaw); s.prot = SO.PROTECT; }
    else for (const team of ['blue', 'red']) {
      const sp = ctx.spawns[team], mates = st.soldiers.filter(s => s.team === team);
      mates.forEach((s, i) => { const p = sp[i % sp.length]; s.spawn(p.p.slice(), p.yaw); s.prot = SO.PROTECT; });
    }
    EV.emit('matchStart', { st });
    return st;
  }
  // pick the spawn point with the fewest threats around it
  function spawnPoint(team, so) {
    const ffa = st.mode === 'ffa', list = ffa ? st.ffaSpawns : st.ctx.spawns[team];
    let best = list[0], bs = -1e9;
    const eye = [0, 0, 0];
    for (const s of list) {
      let sc = st.rnd() * 3;
      V3.set(eye, s.p[0], s.p[1] + 1.6, s.p[2]);
      for (const o of st.soldiers) {
        if (!o.alive || o === so) continue;
        const d = V3.dist(o.pos, s.p);
        if (!ffa && o.team === team) { if (d < 1.4) sc -= 60; else if (d < 8) sc += 2; }
        else {
          sc += Math.min(d, 40) * 0.6;
          if (d < (ffa ? 18 : 14)) sc -= 40;
          if (d < 60 && W.clear(eye, o.eye, W.SIGHT)) sc -= 50;
        }
      }
      if (sc > bs) { bs = sc; best = s; }
    }
    return best;
  }
  function respawn(so) {
    const s = spawnPoint(so.team, so);
    if (so.nextLoadout) { so.loadout = so.nextLoadout; so.nextLoadout = null; }
    so.spawn(s.p.slice(), s.yaw);
    if (so.brain) so.brain.reset();
  }

  // ------------------------------------------------ damage and kills
  function damage(v, dmg, a, info) {
    if (!v.alive || st.phase !== 'live') return null;
    if (a && a !== v && !foe(a, v)) return null; // no friendly fire
    if (v.prot > 0 && info.weapon !== 'fall') return null;
    const before = v.hp;
    v.hurt(dmg, info.dir);
    const dealt = Math.min(dmg, before);
    v.lastAttacker = a;
    if (a && a !== v) { v.dmgLog.push({ a, d: dealt, t: st.time }); a.st.dmg += dealt; }
    if (v.brain && a && a !== v) v.brain.hurt(a);
    hotAdd(v.pos);
    const kill = v.hp <= 0;
    EV.emit('hit', { v, a, dmg: dealt, info, kill });
    if (kill) killed(v, a, info);
    return { kill };
  }
  function killed(v, a, info) {
    const oldStreak = v.st.streak;
    v.die(info); v.st.d++; v.st.streak = 0; v.respawn = RULES.respawn; v.deathT = st.time;
    const enemy = a && a !== v && foe(a, v);
    const medals = [];
    if (enemy) {
      a.st.k++; a.st.streak++; a.st.best = Math.max(a.st.best, a.st.streak);
      if (st.mode === 'tdm') st.score[a.team]++;
      if (info.zone === 'head') { a.st.hs++; medals.push('headshot'); }
      if (st.first) { medals.push('first'); st.first = false; }
      a.multiN = st.time - (a.lastKillT === undefined ? -99 : a.lastKillT) < RULES.multi ? (a.multiN || 1) + 1 : 1; a.lastKillT = st.time;
      if (a.multiN === 2) medals.push('double'); else if (a.multiN === 3) medals.push('triple'); else if (a.multiN >= 4) medals.push('quad');
      if (a.st.streak === 5) medals.push('streak5'); else if (a.st.streak === 10) medals.push('streak10');
      if (info.pierced) medals.push('wall');
      if (info.dist > 45) medals.push('long'); else if (info.dist < 2.5 && info.weapon !== 'frag') medals.push('close');
      if (a.killedBy === v) { medals.push('revenge'); a.killedBy = null; }
      if (info.weapon === 'frag') medals.push('frag');
      if (oldStreak >= 3) medals.push('stopper');
      if (!a.alive) medals.push('last');
      // covered: this victim killed one of the killer's team mates a moment ago
      if (st.recentDeaths.some(r => r.by === v && ally(r.victim, a) && st.time - r.t < 4)) medals.push('avenger');
      // zone control: killing someone on a zone you hold, or clearing one you are taking
      if (st.mode === 'zone') {
        const zv = zoneAt(v.pos), za = zoneAt(a.pos);
        if (zv && zv.own === a.team) medals.push('defend');
        else if ((zv && zv.own !== a.team) || (za && za.own !== a.team)) medals.push('assault');
      }
      a.st.medals = (a.st.medals || 0) + medals.length;
      a.st.bonus = (a.st.bonus || 0) + medals.reduce((s, m) => s + MEDALS[m].pts, 0);
    }
    v.killedBy = enemy ? a : null;
    st.recentDeaths.push({ victim: v, by: a, t: st.time }); if (st.recentDeaths.length > 16) st.recentDeaths.shift();
    // assists: other enemies who did enough damage lately
    const sum = new Map();
    for (const e of v.dmgLog) if (e.a !== a && foe(e.a, v) && st.time - e.t < RULES.assistWin) sum.set(e.a, (sum.get(e.a) || 0) + e.d);
    const assists = [];
    for (const [s, d] of sum) if (d >= RULES.assistDmg) { s.st.a++; assists.push(s); }
    v.dmgLog.length = 0;
    EV.emit('kill', { v, a: a || null, info, medals, head: info.zone === 'head', assists, enemy });
    if (enemy && (st.mode === 'tdm' ? st.score[a.team] : st.mode === 'ffa' ? a.st.k : 0) >= RULES.limit) end('limit');
  }
  function end(reason) {
    if (st.phase === 'end') return;
    st.phase = 'end'; st.reason = reason;
    const b = board();
    // free-for-all: the winner is a soldier (a tie on kills at the top is a draw)
    if (st.mode === 'ffa') st.winner = b.length > 1 && b[0].k === b[1].k ? 'draw' : b[0] ? b[0].so : 'draw';
    else st.winner = st.score.blue > st.score.red ? 'blue' : st.score.red > st.score.blue ? 'red' : 'draw';
    EV.emit('end', { winner: st.winner, reason, score: Object.assign({}, st.score), board: b, mode: st.mode, limit: RULES.limit });
  }
  function scoreOf(s) { return s.st.k * 100 + s.st.a * 50 + (s.st.bonus || 0); }
  function board() {
    const ffa = st.mode === 'ffa';
    return st.soldiers.map(s => ({ so: s, name: s.name, team: s.team, k: s.st.k, d: s.st.d, a: s.st.a, cap: s.st.cap || 0, score: scoreOf(s), hs: s.st.hs, acc: s.st.shots ? s.st.hits / s.st.shots : 0, best: s.st.best, bot: s.bot }))
      .sort((x, y) => (ffa ? y.k - x.k : 0) || y.score - x.score || y.k - x.k || x.d - y.d);
  }

  // ------------------------------------------------ zones
  // progress runs from -1 (blue holds it) to 1 (red holds it); standing in a zone alone pushes it your way, faster with company
  function zoneTick(dt) {
    for (const z of st.zones) {
      let nb = 0, nr = 0;
      for (const s of st.soldiers) if (s.alive && inZone(z, s.pos)) { if (s.team === 'blue') nb++; else nr++; }
      z.nb = nb; z.nr = nr; z.contested = nb > 0 && nr > 0;
      const pre = z.prog, rate = n => (1 + 0.5 * Math.min(2, n - 1)) / ZONE.cap;
      if (nb && !nr) z.prog = Math.max(-1, z.prog - dt * rate(nb));
      else if (nr && !nb) z.prog = Math.min(1, z.prog + dt * rate(nr));
      else if (!nb && !nr) { const home = z.own === 'blue' ? -1 : z.own === 'red' ? 1 : 0; z.prog = home > z.prog ? Math.min(home, z.prog + dt * ZONE.decay) : Math.max(home, z.prog - dt * ZONE.decay); }
      if ((z.own === 'red' && pre > 0 && z.prog <= 0) || (z.own === 'blue' && pre < 0 && z.prog >= 0)) { const was = z.own; z.own = null; EV.emit('zone', { z, kind: 'lost', team: was }); }
      for (const t of ['blue', 'red']) {
        if (z.own === t || z.prog !== (t === 'blue' ? -1 : 1)) continue;
        z.own = t;
        const by = st.soldiers.filter(s => s.alive && s.team === t && inZone(z, s.pos));
        for (const s of by) { s.st.cap = (s.st.cap || 0) + 1; s.st.medals = (s.st.medals || 0) + 1; s.st.bonus = (s.st.bonus || 0) + MEDALS.capture.pts; }
        EV.emit('zone', { z, kind: 'cap', team: t, by });
      }
    }
    st.zoneT += dt;
    if (st.zoneT >= ZONE.tick) {
      st.zoneT -= ZONE.tick;
      for (const z of st.zones) if (z.own) st.score[z.own]++;
      if (st.score.blue >= RULES.limit || st.score.red >= RULES.limit) end('limit');
    }
  }

  // ------------------------------------------------ tick
  // pcmd: the player's command (or null); returns nothing
  function update(dt, pcmd) {
    const live = st.phase === 'live';
    if (live) { st.time += dt; st.left -= dt; }
    for (const so of st.soldiers) {
      if (so.alive) {
        let cmd = IDLE;
        if (live) cmd = so.bot ? so.brain.update(dt) : (pcmd || IDLE);
        so.update(cmd, dt);
      } else {
        so.update(IDLE, dt);
        if (!live) continue;
        so.respawn -= dt;
        if (so.respawn <= 0 && (so.bot || !pcmd || pcmd.respawn || so.respawn < -6)) respawn(so);
      }
    }
    WP.updateNades(dt);
    if (live && st.mode === 'zone') zoneTick(dt);
    for (let i = hot.length - 1; i >= 0; i--) if (st.time - hot[i].t > 20) hot.splice(i, 1);
    if (live && st.left <= 0) end('time');
  }
  function teamOf(t) { return st.soldiers.filter(s => s.team === t); }
  return {
    RULES, MEDALS, MODES, ZONE, IDLE, st, setup, update, damage, respawn, spawnPoint, board, scoreOf, end, teamOf, foe, ally, inZone, zoneAt, limitFor,
    get mode() { return st.mode; }, get zones() { return st.zones; },
    get time() { return st.time; }, get cps() { return cps; }, get hot() { return hot; }, get player() { return st.player; }, get soldiers() { return st.soldiers; }, get phase() { return st.phase; },
  };
})();
