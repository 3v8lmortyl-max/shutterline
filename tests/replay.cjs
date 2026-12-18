// Killcam in Node: the player stands in the middle of the map until the bots take them down, again and again. Each time the replay
// must start, show the killer's footage (ghost poses, staged shots and the kill itself), keep the live match unheard and unseen,
// hold the respawn until it ends, and let go cleanly. One replay is skipped halfway.
// usage: node tests/replay.cjs [seconds=150] [seed=5] [map=saltworks]
const { load } = require('./load.cjs');
const stubs = `
const GFX = { mesh: () => ({}) };
const FX = { V: { time: 0 }, modes: [], replayMode(on, since) { this.modes.push(on); this.since = since; } };
const SC = { resetVM() {} };
const AU = { play() {} };`;
const G = load(['util', 'texgen', 'geo', 'world', 'props', 'map', 'yard', 'anim', 'weapons', 'soldier', 'nav', 'bots', 'match', 'replay'],
  ['MAP', 'W', 'NAV', 'MT', 'EV', 'WP', 'RP', 'FX', 'V3'], stubs);
const secs = +(process.argv[2] || 150), seed = +(process.argv[3] || 5), mapId = process.argv[4] || 'saltworks';
const ctx = G.MAP.build(mapId); G.NAV.build();
const { MT, EV, RP, FX, V3 } = G;
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
MT.setup(ctx, { seed, diff: 'veteran', mode: 'tdm' });
const P = MT.player;
ok(P, 'no player in the match');
const mid = G.NAV.node(G.NAV.nearest([0, 0, 0], 6)).slice();
// what the effects and audio would receive: replayed events come with ghosts, live ones must not get through while the killcam plays
let leaks = 0, ghostShots = 0, killerShots = 0, killShown = 0, cur = null, killWith = '';
for (const name of ['fire', 'step', 'impact', 'tracer']) EV.on(name, e => {
  if (!RP.st.on) return;
  if (!(e.so && e.so.ghost) && name !== 'impact') leaks++;
  if (name === 'fire') { ghostShots++; if (e.so === RP.st.k) killerShots++; }
}, true);
// the kill of the player, as replayed (the killer may take someone else down in the same seconds)
EV.on('kill', e => { if (RP.st.on && e.v === RP.st.ghosts[MT.soldiers.indexOf(P)] && e.a === RP.st.k) { killShown++; killWith = (e.info && e.info.weapon) || ''; } }, true);
const done = [];
EV.on('replay', e => {
  if (e.on) {
    cur = { killer: e.killer, t0: MT.time, len: RP.st.len, shots: ghostShots, kshots: killerShots, kills: killShown, leaks, staged: 0 };
    ok(EV.hold, 'live effects are not held during the killcam');
    ok(RP.st.ghosts.length === MT.soldiers.length, 'not one ghost per soldier');
    ok(RP.st.len >= 1 && RP.st.len <= RP.BEFORE + RP.AFTER + 0.05, `killcam length ${RP.st.len.toFixed(2)} s`);
    ok(RP.st.k && RP.st.k.alive, 'the killer ghost is not alive at the start of the replay');
    ok(e.killer !== P && MT.foe(e.killer, P), 'killcam for a kill that was not by an enemy');
  } else if (cur) {
    cur.dur = MT.time - cur.t0; cur.staged = RP.st.staged;
    cur.shots = ghostShots - cur.shots; cur.kshots = killerShots - cur.kshots; cur.kills = killShown - cur.kills; cur.leaks = leaks - cur.leaks; cur.with = killWith;
    done.push(cur); cur = null;
    ok(!EV.hold, 'live effects still held after the killcam');
  }
});
const dt = 1 / 60;
let placed = false, deaths = 0, skipped = 0, waitedBad = 0, badPose = 0, deadAt = 0, respawnGap = [];
for (let i = 0; i < secs * 60 && MT.phase === 'live'; i++) {
  // stand in the open, unprotected, until shot
  if (P.alive && !placed) { P.spawn(mid.slice(), 0); P.prot = 0; placed = true; if (deaths) respawnGap.push(MT.time - deadAt); }
  if (!P.alive && placed) { placed = false; deaths++; deadAt = MT.time; }
  MT.update(dt, Object.assign({}, MT.IDLE, { respawn: !RP.busy }));
  FX.V.time += dt;
  RP.record(MT.time); RP.update(dt);
  if (RP.st.on) {
    if (P.alive) waitedBad++;
    const g = RP.st.k;
    for (let k = 0; k < g.m.length; k += 37) if (!Number.isFinite(g.m[k])) { badPose++; break; }
    if (!Number.isFinite(g.eye[0] + g.eye[1] + g.eye[2]) || V3.dist(g.eye, g.pos) > 2.2) badPose++;
    // skip the second killcam halfway
    if (done.length === 1 && RP.st.t > RP.st.len / 2) { RP.stop(); skipped++; }
  }
}
const finished = done.length;
RP.stop(); // leaving the match ends a killcam that is still playing (not checked below)
console.log(`${deaths} deaths, ${done.length} killcams, ${skipped} skipped, ${RP.frames} frames and ${RP.events} events in the buffer`);
for (const d of done) console.log(`  by ${d.killer.name.padEnd(8)} ${d.len.toFixed(2)} s footage, played ${d.dur.toFixed(2)} s, ${d.staged} events staged, ${d.shots} shots (${d.kshots} by the killer), kill shown ${d.kills}, leaks ${d.leaks}`);
console.log('respawn after going down:', respawnGap.map(x => x.toFixed(1)).join(' '), 's');
ok(finished >= 3, `only ${finished} killcams played`);
ok(skipped === 1, 'the skip did not happen');
ok(leaks === 0, `${leaks} live events reached the effects during killcams`);
ok(waitedBad === 0, `the player respawned during a killcam (${waitedBad} frames)`);
ok(badPose === 0, `${badPose} frames with a broken killer ghost`);
for (const [i, d] of done.slice(0, finished).entries()) {
  if (i !== 1) { ok(d.kshots >= 1 || d.with === 'frag', // a grenade kill has no shots
 `killcam ${i + 1}: the killer never fires`); ok(d.kills === 1, `killcam ${i + 1}: the kill is shown ${d.kills} times`); ok(Math.abs(d.dur - d.len) < 0.05, `killcam ${i + 1}: played ${d.dur.toFixed(2)} s of ${d.len.toFixed(2)} s`); }
}
// a killcam holds the respawn past the usual 3.5 s, but not by much
for (const g of respawnGap) ok(g < MT.RULES.respawn + RP.AFTER + RP.BEFORE + 0.5, `respawn took ${g.toFixed(1)} s`);
ok(FX.modes.filter(x => x).length === FX.modes.filter(x => !x).length, 'replay mode turned on and off unevenly');
console.log(fails ? `${fails} killcam check(s) failed` : 'killcam checks passed');
process.exitCode = fails ? 1 : 0;
