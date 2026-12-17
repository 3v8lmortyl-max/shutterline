// Career in Node: plays short matches in which the player is handed kills (some headshots) with chosen weapons, then checks the
// experience, levels, lifetime records, weapon records, finish unlocks, storage, and that an abandoned match earns nothing.
// usage: node tests/career.cjs
const { load } = require('./load.cjs');
const stubs = `
const GFX = { mesh: () => ({}) };
const store = new Map();
const localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
globalThis.__store = store;`;
const G = load(['util', 'texgen', 'geo', 'world', 'props', 'clutter', 'map', 'yard', 'anim', 'weapons', 'soldier', 'nav', 'bots', 'match', 'career'],
  ['MAP', 'NAV', 'MT', 'EV', 'WP', 'CR', '__store'], stubs);
const { MT, EV, WP, CR } = G;
const ctx = G.MAP.build('saltworks'); G.NAV.build();
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
// play a match: the player takes down `kills` enemies with `weapon` (every third a headshot), then the match ends by time
function play(weapon, kills, opts = {}) {
  MT.setup(ctx, Object.assign({ seed: 3, diff: 'recruit', mode: 'tdm', killLimit: 999, loadout: { primary: weapon } }, opts));
  const P = MT.player, dt = 1 / 30;
  let given = 0;
  for (let i = 0; i < 60 * 30 && MT.phase === 'live'; i++) {
    MT.update(dt, Object.assign({}, MT.IDLE, { respawn: true }));
    if (given < kills && i % 20 === 0) {
      const v = MT.soldiers.find(s => s.alive && MT.foe(P, s) && s.prot <= 0);
      if (v) { MT.damage(v, 500, P, { weapon, zone: given % 3 === 0 ? 'head' : 'chest', dist: 20 + given, dir: [0, 0, -1], p: v.pos.slice() }); given++; }
    }
    if (opts.abandon && given >= kills) return { P, given };
  }
  if (MT.phase === 'live') MT.end('time');
  if (CR.st.last) xpSum += CR.st.last.xp;
  return { P, given };
}
let xpSum = 0;
// level and experience left over after a total
function levelFor(xp) { let lv = 1; while (lv < CR.MAXLV && xp >= CR.need(lv)) { xp -= CR.need(lv); lv++; } return { lv, xp }; }
// 1: a first match with the Kestrel
const C0 = JSON.parse(JSON.stringify(CR.C));
ok(C0.lv === 1 && C0.xp === 0 && C0.matches === 0, 'a new career does not start at level 1');
let r = play('kestrel', 12);
let x = CR.st.last;
ok(x, 'no career result after the match');
if (x) {
  console.log(`match 1: ${x.result}, score ${x.score} + bonus ${x.bonus} = ${x.xp} XP, level ${x.lv0} -> ${x.lv}, finishes ${x.camos.map(c => c.id + ':' + c.camo).join(' ') || 'none'}`);
  ok(x.xp === x.score + x.bonus, 'experience is not score plus bonus');
  ok(x.score >= 12 * 100, `score ${x.score} for 12 kills`);
  ok(CR.C.matches === 1 && CR.C.k === r.P.st.k && CR.C.hs === r.P.st.hs, 'lifetime kills or headshots not recorded');
  ok(CR.wrec('kestrel').k === 12 && CR.wrec('kestrel').hs === 4, `kestrel record ${JSON.stringify(CR.wrec('kestrel'))}`);
  ok(x.camos.some(c => c.id === 'kestrel' && c.camo === 'field'), 'the Field finish did not unlock at 10 kills');
  ok(CR.unlocked('kestrel', 'field') && !CR.unlocked('kestrel', 'dune'), 'unlock state after 12 kills is wrong');
  const e1 = levelFor(x.xp);
  ok(CR.C.lv === e1.lv && CR.C.xp === e1.xp && x.ups === e1.lv - 1, `expected level ${e1.lv} (+${e1.xp}) after ${x.xp} XP, got ${CR.C.lv} (+${CR.C.xp})`);
  ok(CR.C.far >= 31 && CR.wrec('kestrel').far >= 31, 'longest kill not recorded');
}
// 2: the career is in storage and survives a reload of the module's data
const saved = JSON.parse(G.__store.get('shutterline.career') || 'null');
ok(saved && saved.lv === CR.C.lv && saved.w.kestrel.k === 12, 'career not saved');
// 3: a match left early earns nothing
const before = JSON.stringify(CR.C);
play('talon', 5, { abandon: true });
MT.setup(ctx, { player: false, seed: 9, mode: 'tdm' }); // back to the menu's bot match
ok(JSON.stringify(CR.C) === before, 'an abandoned match changed the career');
// 4: a long run with the Heron: enough headshots for the headshot finishes, several level-ups in one go
for (let i = 0; i < 3; i++) play('heron', 30);
x = CR.st.last;
const h = CR.wrec('heron');
console.log(`heron after 3 matches: ${h.k} kills, ${h.hs} headshots; finishes ${CR.countUnlocked('heron')}; career level ${CR.C.lv} (${CR.rank(CR.C.lv).name}), ${CR.C.xp} XP into it`);
ok(h.k === 90 && h.hs === 30, 'heron record wrong');
ok(CR.unlocked('heron', 'slate') && CR.unlocked('heron', 'rust') && CR.unlocked('heron', 'ember') && !CR.unlocked('heron', 'nocturne'), 'heron finish unlocks wrong');
ok(CR.nextCamo('heron') === 'nocturne' && CR.progress('heron', 'nocturne').text === '30 more kills', `next heron finish: ${CR.nextCamo('heron')}, ${CR.progress('heron', 'nocturne').text}`);
ok(CR.C.matches === 4, `${CR.C.matches} matches recorded`);
// 5: levels add up over several matches
const e4 = levelFor(xpSum);
ok(CR.C.lv === e4.lv && CR.C.xp === e4.xp, `after ${xpSum} XP expected level ${e4.lv} (+${e4.xp}), got ${CR.C.lv} (+${CR.C.xp})`);
ok(CR.C.lv > 2, 'no further level-ups');
// 6: ranks and badges
ok(CR.rank(1).name === 'Recruit I' && CR.rank(5).name === 'Recruit V' && CR.rank(6).name === 'Operator I' && CR.rank(50).name === 'Legend V', 'rank names wrong');
ok(/<svg/.test(CR.badge(12)) && (CR.badge(13).match(/<path d="M11/g) || []).length === 3, 'badge chevrons wrong');
// 7: a slot carries the shader parameters of its finish; the factory finish has none
const sl = WP.slot('kestrel', { camo: { kestrel: 'brass' } }), sl0 = WP.slot('kestrel', {});
ok(sl.camo && sl.camo[0][3] === 4 && sl.camo[2][3] === 1 && sl0.camo === null, 'slot finish parameters wrong');
// 8: free-for-all result and bonus
play('wasp', 26, { mode: 'ffa' });
x = CR.st.last;
console.log(`free-for-all: ${x.result}, bonus ${x.bonus}`);
ok(x.result === 'win' && x.bonus === 800, 'free-for-all win not rewarded');
// 9: reset
CR.reset();
ok(CR.C.lv === 1 && CR.C.matches === 0 && !CR.unlocked('heron', 'slate'), 'reset did not clear the career');
console.log(fails ? `${fails} career check(s) failed` : 'career checks passed');
process.exitCode = fails ? 1 : 0;
