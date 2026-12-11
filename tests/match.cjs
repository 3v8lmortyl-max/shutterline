// Headless bot match: eight bots play a map for a few simulated minutes; checks that the simulation stays sane.
// usage: node tests/match.cjs [seconds=240] [seed=7] [map=saltworks] [mode=tdm|ffa|zone]
const { load } = require('./load.cjs');
const G = load(['util', 'texgen', 'geo', 'world', 'props', 'map', 'yard', 'warehouse', 'anim', 'weapons', 'soldier', 'nav', 'bots', 'match'],
  ['MAP', 'W', 'NAV', 'MT', 'EV', 'WP', 'SO', 'BOT', 'AN'], 'const GFX = { mesh: () => ({}) };');
const secs = +(process.argv[2] || 240), seed = +(process.argv[3] || 7);
const mapId = process.argv[4] || 'saltworks', mode = process.argv[5] || 'tdm';
const ctx = G.MAP.build(mapId);
console.log('map', mapId, 'mode', mode);
const nav = G.NAV.build();
const fail = [];
G.MT.setup(ctx, { player: false, seed, diff: 'regular', mode });
let caps = 0, losses = 0;
G.EV.on('zone', e => { if (e.kind === 'cap') caps++; else losses++; });
let kills = 0, shots = 0, nades = 0, hits = 0, walls = 0, heads = 0;
const weapons = {}, lanes = {}, killDist = [];
G.EV.on('kill', e => {
  kills++; if (e.head) heads++; if (e.info.pierced) walls++;
  weapons[e.info.weapon] = (weapons[e.info.weapon] || 0) + 1; killDist.push(e.info.dist || 0);
});
G.EV.on('fire', () => shots++);
G.EV.on('nadeThrow', () => nades++);
G.EV.on('hit', () => hits++);
const dt = 1 / 60, t0 = Date.now();
// stuck detection: a living bot that stays inside 1.5 m for 25 s while not fighting
const track = new Map();
let steps = 0;
for (let i = 0; i < secs * 60 && G.MT.phase === 'live'; i++) {
  G.MT.update(dt, null); steps++;
  if (i % 30) continue;
  for (const s of G.MT.soldiers) {
    const p = s.pos;
    if (![p[0], p[1], p[2], s.yaw, s.pitch].every(Number.isFinite)) fail.push(`non-finite state for ${s.name} at ${(i * dt).toFixed(1)} s`);
    if (s.alive && p[1] < -1.5) fail.push(`${s.name} fell out of the world at ${p.map(v => v.toFixed(1))}`);
    if (Math.abs(p[0]) > 43 || Math.abs(p[2]) > 33) fail.push(`${s.name} left the map at ${p.map(v => v.toFixed(1))}`);
    let tr = track.get(s);
    if (!tr || !s.alive || s.brain.state === 'fight' || Math.hypot(tr.p[0] - p[0], tr.p[1] - p[1], tr.p[2] - p[2]) > 1.5) { tr = { p: p.slice(), t: i * dt }; track.set(s, tr); }
    else if (i * dt - tr.t > 25 && !tr.told) { tr.told = true; fail.push(`${s.name} stuck near ${p.map(v => v.toFixed(1))} (${s.brain.state}, lane ${s.brain.lane})`); }
    if (s.alive) { const k = s.brain.lane + ':' + s.brain.state; lanes[k] = (lanes[k] || 0) + 1; }
  }
}
const ms = Date.now() - t0;
const simT = steps * dt;
console.log(`nav ${nav.nodes} nodes, ${nav.cover} cover spots`);
console.log(`simulated ${simT.toFixed(0)} s in ${ms} ms (${(ms / steps).toFixed(2)} ms per tick), phase ${G.MT.phase} ${G.MT.st.reason}`);
console.log(`score blue ${G.MT.st.score.blue} red ${G.MT.st.score.red}; kills ${kills} (${heads} head, ${walls} through walls), shots ${shots}, hits ${hits}, grenades ${nades}`);
if (mode === 'zone') {
  console.log(`zones taken ${caps} times, lost ${losses} times; held at the end: ${G.MT.zones.map(z => z.id + ':' + (z.own || '-')).join(' ')}`);
  if (caps < 3) fail.push(`zones changed hands only ${caps} times`);
  if (G.MT.st.score.blue + G.MT.st.score.red < 20) fail.push('almost no zone points scored');
}
if (mode === 'ffa') {
  const ks = G.MT.board().map(r => r.k), top = Math.max(...ks);
  console.log(`free-for-all kills per operator: ${ks.join(' ')}`);
  if (ks.filter(k => k > 0).length < 6) fail.push('kills are concentrated on too few operators');
  if (top > kills * 0.5) fail.push('one operator took more than half the kills');
}
console.log('kills by weapon', weapons);
killDist.sort((a, b) => a - b);
if (killDist.length) console.log(`kill distance median ${killDist[killDist.length >> 1].toFixed(1)} m, max ${killDist[killDist.length - 1].toFixed(1)} m`);
for (const r of G.MT.board()) console.log(`  ${r.team.padEnd(4)} ${r.name.padEnd(10)} ${String(r.k).padStart(2)}/${String(r.d).padStart(2)}/${String(r.a).padStart(2)} ${String(r.score).padStart(5)} acc ${(r.acc * 100).toFixed(0)}%${mode === 'zone' ? ' caps ' + r.cap : ''}`);
if (kills < secs / 30) fail.push(`too few kills: ${kills} in ${simT.toFixed(0)} s`);
if (shots < kills * 3) fail.push('suspiciously few shots per kill');
if (ms / steps > 8) fail.push(`simulation too slow: ${(ms / steps).toFixed(2)} ms per tick`);
if (fail.length) { console.log('FAIL\n  ' + [...new Set(fail)].slice(0, 30).join('\n  ')); process.exit(1); }
console.log('match checks passed');
