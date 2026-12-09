// ---------- career: experience and rank, lifetime and per-weapon records, weapon finishes earned by kills and headshots ----------
// Kept in localStorage. Only finished matches count: a match you leave early earns nothing.
const CR = (() => {
  const KEY = 'shutterline.career', MAXLV = 50;
  const RANKS = ['Recruit', 'Operator', 'Specialist', 'Pointman', 'Team lead', 'Veteran', 'Elite', 'Vanguard', 'Ironside', 'Legend'];
  const ROMAN = ['I', 'II', 'III', 'IV', 'V'];
  // badge colours by rank band
  const BAND = ['#8d8a82', '#7fa36b', '#5f9ccf', '#4fb3a6', '#c9a44a', '#d0804a', '#c95b5b', '#a66fd1', '#9fb7c9', '#f0c860'];
  // experience from level lv to the next
  const need = lv => 1000 + 200 * (lv - 1);
  // result bonus on top of the match score
  const BONUS = { win: 800, draw: 400, loss: 250, top3: 500 };
  const blank = () => ({ v: 1, xp: 0, lv: 1, matches: 0, wins: 0, losses: 0, draws: 0, k: 0, d: 0, a: 0, hs: 0, shots: 0, hits: 0, best: 0, cap: 0, time: 0, far: 0, w: {} });
  let C = load();
  function load() {
    try { const o = JSON.parse(localStorage.getItem(KEY)); return o && typeof o === 'object' ? Object.assign(blank(), o, { w: o.w || {} }) : blank(); } catch (e) { return blank(); }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(C)); } catch (e) { } }
  const wrec = id => C.w[id] || { k: 0, hs: 0, far: 0 };
  // rank for a level: title, tier I-V within it, band (colour), full name
  function rank(lv) {
    const i = Math.min(RANKS.length - 1, Math.floor((lv - 1) / 5)), t = (lv - 1) % 5;
    return { title: RANKS[i], tier: t + 1, band: i, col: BAND[i], name: `${RANKS[i]} ${ROMAN[t]}` };
  }
  // a small shield with one chevron per tier, in the band's colour
  function badge(lv, size = 34) {
    const r = rank(lv);
    let ch = '';
    for (let i = 0; i < r.tier; i++) { const y = 30 - i * 5.2; ch += `<path d="M11 ${y}l9 -5 9 5" />`; }
    return `<svg class="badge" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 3l14 5v11c0 9-6 15-14 18C12 34 6 28 6 19V8z" fill="rgba(0,0,0,0.45)" stroke="${r.col}" stroke-width="2"/>`
      + `<g fill="none" stroke="${r.col}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${ch}</g><text x="20" y="15.5" font-size="8.5" text-anchor="middle" fill="${r.col}" font-family="sans-serif" font-weight="700">${lv}</text></svg>`;
  }
  // can this weapon wear this finish yet
  function unlocked(id, camo) {
    const c = WP.CAMOS[camo]; if (!c) return false; if (!c.need) return true;
    const w = wrec(id); return (!c.need.k || w.k >= c.need.k) && (!c.need.hs || w.hs >= c.need.hs);
  }
  const reqText = c => [c.need.k ? `${c.need.k} kills` : '', c.need.hs ? `${c.need.hs} headshots` : ''].filter(Boolean).join(' and ');
  // progress towards a finish, 0..1, and what is left
  function progress(id, camo) {
    const c = WP.CAMOS[camo], w = wrec(id); if (!c || !c.need) return { p: 1, text: 'Unlocked' };
    const parts = []; let p = 1;
    if (c.need.k) { p = Math.min(p, w.k / c.need.k); if (w.k < c.need.k) parts.push(`${c.need.k - w.k} more kills`); }
    if (c.need.hs) { p = Math.min(p, w.hs / c.need.hs); if (w.hs < c.need.hs) parts.push(`${c.need.hs - w.hs} more headshots`); }
    return { p: Math.min(1, p), text: parts.length ? parts.join(', ') : 'Unlocked', req: reqText(c) };
  }
  // the next finish this weapon can earn
  function nextCamo(id) { for (const k in WP.CAMOS) if (!unlocked(id, k)) return k; return null; }
  const countUnlocked = id => Object.keys(WP.CAMOS).filter(k => unlocked(id, k)).length;

  // ---- this match: kills by weapon, committed when it ends
  const M = { w: {}, far: 0 };
  EV.on('matchStart', () => { M.w = {}; M.far = 0; st.last = null; });
  EV.on('kill', e => {
    const P = MT.player;
    if (!P || e.a !== P || !e.enemy || e.v === P || !WP.DEFS[e.info.weapon]) return;
    const w = M.w[e.info.weapon] || (M.w[e.info.weapon] = { k: 0, hs: 0, far: 0 });
    w.k++; if (e.head) w.hs++;
    const d = e.info.dist || 0; if (d > w.far) w.far = d; if (d > M.far) M.far = d;
  });
  const st = { last: null };
  EV.on('end', e => { st.last = commit(e); });
  // add a finished match to the career; returns what the end screen shows
  function commit(e) {
    const P = MT.player; if (!P || !e || !e.board) return null;
    const me = e.board.find(r => r.so === P); if (!me) return null;
    let result, bonus;
    if (e.mode === 'ffa') {
      const place = e.board.indexOf(me) + 1;
      result = e.winner === P ? 'win' : e.winner === 'draw' && place === 1 ? 'draw' : 'loss';
      bonus = place === 1 ? BONUS.win : place <= 3 ? BONUS.top3 : BONUS.loss;
    } else {
      result = e.winner === 'draw' ? 'draw' : e.winner === P.team ? 'win' : 'loss';
      bonus = BONUS[result];
    }
    const xp = Math.max(0, me.score) + bonus, lv0 = C.lv, xp0 = C.xp;
    C.matches++; C[result === 'win' ? 'wins' : result === 'draw' ? 'draws' : 'losses']++;
    C.k += me.k; C.d += me.d; C.a += me.a; C.hs += me.hs; C.shots += P.st.shots; C.hits += P.st.hits; C.cap += me.cap;
    C.best = Math.max(C.best, me.best); C.time += MT.time; C.far = Math.max(C.far, M.far);
    // weapon records and the finishes they unlock
    const camos = [];
    for (const id in M.w) {
      const had = Object.keys(WP.CAMOS).filter(k => unlocked(id, k));
      const w = C.w[id] || (C.w[id] = { k: 0, hs: 0, far: 0 }), m = M.w[id];
      w.k += m.k; w.hs += m.hs; w.far = Math.max(w.far, m.far);
      for (const k in WP.CAMOS) if (!had.includes(k) && unlocked(id, k)) camos.push({ id, camo: k });
    }
    // experience and levels (at the top level the bar stays full)
    C.xp += xp; let ups = 0;
    while (C.lv < MAXLV && C.xp >= need(C.lv)) { C.xp -= need(C.lv); C.lv++; ups++; }
    if (C.lv >= MAXLV) C.xp = Math.min(C.xp, need(MAXLV));
    save();
    return { xp, score: me.score, bonus, result, mode: e.mode, lv0, xp0, need0: need(lv0), lv: C.lv, xpNow: C.xp, needNow: need(C.lv), ups, camos };
  }
  function reset() { C = blank(); save(); }
  return {
    RANKS, MAXLV, st, need, rank, badge, unlocked, progress, nextCamo, countUnlocked, reqText, reset, wrec,
    get C() { return C; }, get level() { return C.lv; },
  };
})();
