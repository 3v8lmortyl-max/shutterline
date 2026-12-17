// Map checks in Node: builds each map, then tests spawns, symmetry, collision, sight lines and the bot navigation grid.
// usage: node tests/map.cjs [map id ...]   (default: every map)
const { load } = require('./load.cjs');
const G = load(['util', 'texgen', 'geo', 'world', 'props', 'map', 'yard', 'nav'], ['MAP', 'W', 'GEO', 'TG', 'V3', 'NAV', 'mulberry'], 'const GFX = { mesh: () => ({}) };');
const { MAP, W, NAV } = G;
let fails = 0;
// what differs between maps: where the spawn rooms end, the doorways a spawn can be watched from, stairs to climb, the lanes
const CFG = {
  saltworks: {
    spawnX: 33,
    exits: [[[-33.4, -2.8], [-33.4, 2.8]]],
    climbs: [{ p: [-8.3, 0, -5.3], v: [-4, 0], y: 3.5, what: 'north stairs' }, { p: [-14.8, 0, 5.3], v: [4, 0], y: 3.5, what: 'south stairs' }],
    lanes: {
      north: (x, y, z) => z < -16 && Math.abs(x) < 20 && y < 1,
      middle: (x, y, z) => Math.abs(z) < 5 && Math.abs(x) < 10 && y < 1,
      south: (x, y, z) => z > 16 && Math.abs(x) < 20 && y < 1,
      mezzanine: (x, y, z) => y > 3.5,
    },
  },
  ferrous: {
    spawnX: 34,
    exits: [[[-33.9, -4.8], [-33.9, -2.8]], [[-33.9, 2.8], [-33.9, 4.8]], [[-33.9, -1.2], [-33.9, 1.2]], [[-38.4, 7.7], [-37.4, 7.7]], [[-38.4, -7.7], [-37.4, -7.7]]],
    climbs: [{ p: [-9.8, 0, -3.2], v: [4, 0], y: 3.1, what: 'signal box stairs' }, { p: [-8.0, 0, 26.0], v: [-4, 0], y: 3.5, what: 'shed mezzanine stairs' }],
    lanes: {
      platform: (x, y, z) => z < -19.6 && Math.abs(x) < 20 && y > 1,
      sidings: (x, y, z) => z > -6 && z < 3 && Math.abs(x) < 12 && y < 1,
      shed: (x, y, z) => z > 10.6 && z < 26 && Math.abs(x) < 14 && y < 1,
      upper: (x, y, z) => y > 3,
    },
  },
};
const ids = process.argv.slice(2).length ? process.argv.slice(2) : MAP.ids;
for (const id of ids) {
const C = CFG[id];
if (!C) { fails++; console.log('FAIL no test settings for map', id); continue; }
const t0 = Date.now();
const ctx = MAP.build(id);
console.log(`[${id}] built in`, Date.now() - t0, 'ms', JSON.stringify(MAP.stats(ctx)));
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
// spawns: four or more per team, standing room, ground under them, inside their garage
for (const team of ['blue', 'red']) {
  const sp = ctx.spawns[team];
  ok(sp.length >= 4, `${team} has ${sp.length} spawns`);
  for (const s of sp) {
    ok(W.fits(s.p, 0.3, 1.8), `${team} spawn ${s.p} blocked`);
    ok(Math.abs(W.groundAt(s.p[0], s.p[2], 1) - s.p[1]) < 0.05, `${team} spawn ${s.p} not on ground`);
    ok(team === 'blue' ? s.p[0] < -C.spawnX : s.p[0] > C.spawnX, `${team} spawn ${s.p} outside its spawn room`);
  }
}
// mirror symmetry of collision boxes (x -> -x)
const R = W.raw(), key = (x0, y0, z0, x1, y1, z1) => [x0, y0, z0, x1, y1, z1].map(v => Math.round(v * 20)).join(',');
const set = new Map();
for (let b = 0; b < R.n; b++) { const k = key(R.X0[b], R.Y0[b], R.Z0[b], R.X1[b], R.Y1[b], R.Z1[b]); set.set(k, (set.get(k) || 0) + 1); }
let asym = 0; const asymList = [];
for (let b = 0; b < R.n; b++) {
  const k = key(-R.X1[b], R.Y0[b], R.Z0[b], -R.X0[b], R.Y1[b], R.Z1[b]);
  if (!set.has(k)) { asym++; if (asymList.length < 40) asymList.push(W.box(b)); }
}
ok(asym <= R.n * 0.02, `${asym} of ${R.n} collision boxes have no mirror twin`);
if (asym) console.log('examples without a twin:', asymList.map(b => `${b.tag || '?'} ${b.mn.map(v => v.toFixed(2))} .. ${b.mx.map(v => v.toFixed(2))}`).join('\n  '));
// the map is closed: rays from the middle never escape below 1.5 m
let escapes = 0;
for (let k = 0; k < 360; k += 3) {
  const a = k * Math.PI / 180, t = W.ray(0, 1.2, 0.5 + 15 * 0, Math.cos(a), 0, Math.sin(a), 200, W.SOLID | W.CLIP);
  if (t < 0) escapes++;
}
ok(escapes === 0, `${escapes} rays escaped the map`);
// no eye-level sight line from any doorway of one spawn room to any doorway of the other
let open = 0, total = 0; const openList = [];
const samples = seg => { const [[ax, az], [bx, bz]] = seg, n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 0.4)); return Array.from({ length: n + 1 }, (_, k) => [lerp(ax, bx, k / n), lerp(az, bz, k / n)]); };
const lerp = (a, b, t) => a + (b - a) * t;
const blueEx = C.exits.flatMap(samples), redEx = blueEx.map(([x, z]) => [-x, z]);
for (const [ax, az] of blueEx) for (const [bx, bz] of redEx) for (const y of [1.0, 1.55]) {
  total++; if (W.clear([ax, y, az], [bx, y, bz])) { open++; if (openList.length < 6) openList.push(`(${ax}, ${y}, ${az.toFixed(1)}) -> (${bx}, ${bz.toFixed(1)})`); }
}
ok(open === 0, `${open} of ${total} spawn-to-spawn sight lines are open: ${openList.join(', ')}`);
// Saltworks: no sight line from inside the wash hall's end doors into either garage (spawn kills from the hall)
if (ctx.id === 'saltworks') {
  let hOpen = 0, hTot = 0;
  for (const s of [-1, 1]) for (let z = -3.0; z <= 3.0; z += 0.5) for (const sp of ctx.spawns[s < 0 ? 'blue' : 'red']) for (const y of [1.0, 1.55]) {
    hTot++; if (W.clear([s * 18.6, y, z], [sp.p[0], y, sp.p[2]])) hOpen++;
  }
  ok(hOpen === 0, `${hOpen} of ${hTot} hall-door-to-spawn sight lines are open`);
}
// soldiers can walk: drop a body at every spawn and walk it east 3 m
for (const s of ctx.spawns.blue.slice(0, 2)) {
  const B = { p: s.p.slice(), v: [6, 0, 0], hw: 0.3, h: 1.8, ground: true };
  for (let i = 0; i < 60; i++) W.move(B, 1 / 60);
  ok(B.p[0] > s.p[0] + 2.5, `body from ${s.p} only moved to ${B.p.map(v => v.toFixed(2))}`);
}
// stairs can be climbed by walking up them
for (const c of C.climbs) {
  const B = { p: c.p.slice(), v: [c.v[0], 0, c.v[1]], hw: 0.3, h: 1.8, ground: true };
  for (let i = 0; i < 150; i++) { B.v[0] = c.v[0]; B.v[2] = c.v[1]; W.move(B, 1 / 60); }
  ok(B.p[1] > c.y, `${c.what} climb ended at ${B.p.map(v => v.toFixed(2))}`);
}
// ---- navigation grid
{
  const t1 = Date.now(), nb = NAV.build();
  console.log('nav built in', Date.now() - t1, 'ms', JSON.stringify(nb));
  ok(nb.nodes > 5000, `only ${nb.nodes} nav nodes`);
  ok(nb.cover > 200, `only ${nb.cover} cover spots`);
  const len = pts => { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]); return L; };
  const route = (a, b, what) => {
    const pts = NAV.path(a, b);
    ok(pts && pts.length >= 2, `no route ${what}`);
    if (!pts) return null;
    const L = len(pts), straight = Math.hypot(b[0] - a[0], b[2] - a[2]);
    ok(L < straight * 2.2 + 12, `route ${what} is ${L.toFixed(1)} m for ${straight.toFixed(1)} m straight`);
    // smoothed legs must be walkable in a straight line (one-cell hops through doorways are taken on trust)
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], c = pts[i];
      if (Math.hypot(c[0] - a[0], c[2] - a[2]) > NAV.CELL * 1.5 && !NAV.walkable(a, c)) { ok(false, `route ${what}: leg ${i} not walkable`); break; }
    }
    const end = pts[pts.length - 1];
    ok(Math.hypot(end[0] - b[0], end[2] - b[2]) < 2.5, `route ${what} stops ${Math.hypot(end[0] - b[0], end[2] - b[2]).toFixed(1)} m short`);
    return pts;
  };
  // every spawn sits on the main walkable area and reaches every enemy spawn
  for (const team of ['blue', 'red']) for (const s of ctx.spawns[team]) ok(NAV.nearest(s.p) >= 0, `${team} spawn ${s.p} has no nav node`);
  for (const a of ctx.spawns.blue) for (const b of ctx.spawns.red) route(a.p, b.p, `blue ${a.p[2]} -> red ${b.p[2]}`);
  // each lane, and the mezzanine, can be reached from both garages
  const lanes = C.lanes;
  for (const [name, f] of Object.entries(lanes)) {
    const cands = [];
    for (let i = 0; i < NAV.count; i++) { const p = NAV.node(i); if (NAV.isMain(i) && f(p[0], p[1], p[2])) cands.push(p); }
    ok(cands.length > 20, `only ${cands.length} reachable nav nodes in the ${name}`);
    for (let k = 0; k < 4 && cands.length; k++) {
      const p = cands[Math.floor((k + 0.5) / 4 * cands.length)];
      route(ctx.spawns.blue[k % 4].p, p, `blue spawn -> ${name} ${p.map(v => v.toFixed(1))}`);
      route(ctx.spawns.red[k % 4].p, p, `red spawn -> ${name} ${p.map(v => v.toFixed(1))}`);
    }
  }
  // cover spots are in the open (standing room) and on the ground or a floor
  let badCover = 0;
  for (const c of NAV.covers) if (!W.fits([c.x, c.y, c.z], 0.26, 1.0)) badCover++;
  ok(badCover <= NAV.coverCount * 0.01, `${badCover} cover spots have no room to crouch`);
}
// zone control: three zones, A and C mirrored, B on the centre line, most of each disc walkable at the zone's level
{
  const zs = ctx.def.zones || [];
  ok(zs.length === 3, `${zs.length} zones defined`);
  if (zs.length === 3) {
    const [A, B, Cz] = zs;
    ok(Math.abs(A.p[0] + Cz.p[0]) < 0.01 && Math.abs(A.p[2] - Cz.p[2]) < 0.01 && A.r === Cz.r, 'zones A and C are not mirror images');
    ok(Math.abs(B.p[0]) < 0.01, 'zone B is off the centre line');
  }
  for (const z of zs) {
    let n = 0, walk = 0;
    for (let ix = -6; ix <= 6; ix++) for (let iz = -6; iz <= 6; iz++) {
      const px = z.p[0] + ix / 6 * z.r, pz = z.p[2] + iz / 6 * z.r; if (Math.hypot(px - z.p[0], pz - z.p[2]) > z.r) continue;
      n++; const i = NAV.nearest([px, z.p[1], pz], 0.5);
      if (i >= 0 && NAV.isMain(i) && Math.abs(NAV.node(i)[1] - z.p[1]) < 0.7) walk++;
    }
    ok(walk / n > 0.75, `zone ${z.id} (${z.name}) is only ${(walk / n * 100).toFixed(0)}% walkable`);
    ok(Math.abs(W.groundAt(z.p[0], z.p[2], z.p[1] + 0.5) - z.p[1]) < 0.2, `zone ${z.id} centre is not on its ground`);
  }
  console.log(`zones ${zs.map(z => z.id + ' ' + z.name).join(', ')}`);
}
}
console.log(fails ? `${fails} map check(s) failed` : 'map checks passed');
process.exitCode = fails ? 1 : 0;
