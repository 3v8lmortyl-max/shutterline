// Audio checks in Node: runs the sound module against a stand-in Web Audio API (records the node graph, renders nothing) on
// both maps. Checks that every synthesized sound is finite and in range, that rooms sort into the right kinds of space, that
// walls occlude (and corners diffract), that echo taps find the walls, and that game events start the expected voices.
// usage: node tests/audio.cjs
const { load } = require('./load.cjs');

// ---- a stand-in Web Audio API: just enough to build the graph and look at it afterwards
const FAKE = `
const NODES = [];
class Param { constructor(v) { this.value = v; this.ev = []; }
  setTargetAtTime(v, t, c) { this.value = v; this.ev.push(['target', v, t, c]); return this; }
  setValueAtTime(v, t) { this.value = v; this.ev.push(['set', v, t]); return this; }
  linearRampToValueAtTime(v, t) { this.value = v; this.ev.push(['lin', v, t]); return this; }
  exponentialRampToValueAtTime(v, t) { this.value = v; return this; } }
class Node { constructor(ac, kind, params = {}) { this.context = ac; this.kind = kind; this.out = []; for (const k in params) this[k] = new Param(params[k]); NODES.push(this); }
  connect(n) { this.out.push(n); return n; } disconnect() { this.out.length = 0; } start(t) { this.t0 = t || 0; } stop() {} }
class Buf { constructor(ch, n, sr) { this.numberOfChannels = ch; this.length = n; this.sampleRate = sr; this.duration = n / sr; this.ch = []; for (let i = 0; i < ch; i++) this.ch.push(new Float32Array(n)); }
  copyToChannel(x, i) { this.ch[i].set(x); } getChannelData(i) { return this.ch[i]; } }
class FakeAC {
  constructor() { this.sampleRate = 48000; this.currentTime = 1; this.state = 'running'; this.destination = new Node(this, 'destination'); }
  createGain() { return new Node(this, 'gain', { gain: 1 }); }
  createBiquadFilter() { return new Node(this, 'biquad', { frequency: 350, Q: 1, gain: 0 }); }
  createDynamicsCompressor() { return new Node(this, 'comp', { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 }); }
  createWaveShaper() { return new Node(this, 'shaper'); }
  createOscillator() { return new Node(this, 'osc', { frequency: 440 }); }
  createStereoPanner() { return new Node(this, 'pan', { pan: 0 }); }
  createDelay(m) { const d = new Node(this, 'delay', { delayTime: 0 }); d.max = m; return d; }
  createConvolver() { return new Node(this, 'conv'); }
  createBufferSource() { return new Node(this, 'src', { playbackRate: 1 }); }
  createBuffer(ch, n, sr) { return new Buf(ch, n, sr); }
  decodeAudioData(u8, ok, no) { const e = new Error('no decoder in node'); no(e); return Promise.reject(e); }
  resume() { return Promise.resolve(); }
}
const window = { AudioContext: FakeAC };
`;
const G = load(['util', 'texgen', 'geo', 'world', 'props', 'map', 'yard', 'sfxdata', 'audio'], ['MAP', 'W', 'AU', 'EV', 'V3', 'NODES'], 'const GFX = { mesh: () => ({}) }; const MT = { player: null };' + FAKE);
const { MAP, W, AU, EV, NODES } = G;
let fails = 0;
const ok = (c, what) => { if (!c) { fails++; console.log('FAIL', what); } };

(async () => {
  let ctx = MAP.build('saltworks');
  const t0 = Date.now();
  await AU.init(ctx.rooms); AU.setMap(ctx); AU.unlock();
  ok(AU.ready, 'audio ready');
  console.log(`init ${Date.now() - t0} ms (synthesis of every sound in Node), ${Object.keys(AU.BUF).length} sounds, ${NODES.length} nodes`);
  // every sound finite, under full scale, and not silent
  for (const k in AU.BUF) {
    const list = Array.isArray(AU.BUF[k]) ? AU.BUF[k] : [AU.BUF[k]];
    for (const b of list) {
      let m = 0, bad = 0;
      for (const x of b.ch) for (let i = 0; i < x.length; i++) { const v = x[i]; if (!Number.isFinite(v)) bad++; else if (Math.abs(v) > m) m = Math.abs(v); }
      ok(bad === 0 && m <= 1 && m > 0.01, `sound ${k}: peak ${m.toFixed(3)}, ${bad} bad samples`);
    }
  }
  // the mix ends in a limiter and a soft clipper whose curve never reaches 1
  const shaper = NODES.find(n => n.kind === 'shaper');
  ok(shaper && shaper.out[0] && shaper.out[0].kind === 'destination', 'soft clipper feeds the output');
  ok(shaper && Math.max(...shaper.curve.map(Math.abs)) < 1, 'soft clipper stays under full scale');
  // spaces: rooms sort into kinds, and the listener's space follows them
  const places = { saltworks: [['yard', [-26, 1.6, 2], 'out'], ['wash hall', [-9, 1.6, 1], 'hall'], ['garage', [-37, 1.6, 0], 'mid'], ['container', [-36.5, 1.4, 22], 'small']],
    ferrous: [['engine shed', [0, 1.6, 20], 'hall'], ['crew room', [-37.7, 1.6, 0], 'mid'], ['yard', [-26, 1.6, 2], 'out']] };
  for (const id of ['saltworks', 'ferrous']) {
    if (id !== 'saltworks') { ctx = MAP.build(id); AU.setMap(ctx); }
    for (const [what, p, kind] of places[id]) { AU.listen(p, 0, null); ok(AU.L.env === kind, `${id} ${what}: space ${AU.L.env}, want ${kind}`); }
  }
  ctx = MAP.build('saltworks'); AU.setMap(ctx);
  // walls: the garage's back wall from inside takes off a lot, an open line takes off nothing, and from the yard a source just
  // round the garage door's edge is heard round the corner, not through the wall
  AU.listen([-37, 1.6, 0], 0, null);
  const wall = AU.occ([-46, 1.6, 0]), open = AU.occ([-35, 1.6, 0]);
  console.log('garage wall', JSON.stringify(wall), 'open', JSON.stringify(open));
  ok(wall.db > 20 && wall.lp < 1500, 'solid wall muffles');
  ok(open.db === 0 && open.g === 1, 'open line is clear');
  AU.listen([-30, 1.6, 1.5], 0, null);
  const corner = AU.occ([-36, 1.6, -9.5]);
  console.log('round the garage corner', JSON.stringify(corner));
  ok(corner.db > 0 && corner.db < 20, 'corner diffracts (some loss, not a solid wall)');
  // echo taps: re-traced in update; standing in the garage, every horizontal tap finds a wall within a few metres
  AU.listen([-37, 1.6, 0], 0, null); AU.st.echoT = 0; AU.update(1 / 60, true);
  const taps = AU.taps();
  console.log('garage taps', JSON.stringify(taps));
  // walls closer than CFG.echo.near are the room reverb's job (short delays comb into a metallic ring): taps that are on are distinct slaps
  ok(taps.some(t => t.on) && taps.every(t => !t.on || t.d >= 0.04), 'garage: echo taps find the walls, only as distinct slaps');
  ok(taps.every(t => !t.on || (t.d > 0.005 && t.d < 0.2)), 'garage: echo delays are short (slapback)');
  // reverb follows the space: in the hall its own reverb is full and the yard's comes in duller
  AU.listen([-9, 1.6, 1], 0, null); AU.update(1 / 60, true);
  const rv = AU.rev();
  ok(rv.hall[0] === AU.CFG.wet.hall && rv.hall[1] > 15000 && rv.out[1] < 5000, 'hall reverb full, yard reverb heard through openings');
  // events start voices
  const P = { pos: [-26, 0, 2], eye: [-26, 1.6, 2], vel: [0, 0, 0], alive: true, hp: 100, sprint: 0, ads: 0, crouch: 0, slide: 0, w: { s: { snd: 'ar', rl: 2.2, rle: 2.8 } } };
  const B = { pos: [-16, 0, 2], eye: [-16, 1.6, 2], vel: [0, 0, 0], alive: true, w: { s: { snd: 'ar' } } };
  AU.listen(P.eye, -Math.PI / 2, P); AU.update(1 / 60, true);
  const count = () => NODES.filter(n => n.kind === 'src').length;
  const ev = (t, d) => { const a = count(); EV.emit(t, d); return count() - a; };
  ok(ev('fire', { so: P, s: P.w.s, muzzle: P.eye, dir: [-1, 0, 0], n: 1 }) === 2, 'own shot: report and the weapon action');
  ok(ev('fire', { so: B, s: B.w.s, muzzle: B.eye, dir: [-1, 0, 0], n: 1 }) === 1, 'shot at 10 m: near report only');
  ok(ev('fire', { so: B, s: B.w.s, muzzle: [-96, 1.6, 2], dir: [1, 0, 0], n: 1 }) >= 1, 'shot at 70 m: far report');
  ok(ev('whiz', { o: [-16, 1.6, 2.5], d: [-1, 0, 0], len: 40, so: B }) === 2, 'close round: crack and whizz');
  ok(ev('whiz', { o: [-16, 1.6, 10], d: [-1, 0, 0], len: 40, so: B }) === 1, 'round 8 m off: crack only');
  B.w.s.snd = 'sg'; ok(ev('whiz', { o: [-16, 1.6, 2.5], d: [-1, 0, 0], len: 40, so: B }) === 1, 'pellet: flutter, no crack'); B.w.s.snd = 'ar';
  ok(ev('reload', { so: P, s: P.w.s, empty: false }) === 2, 'reload: grip shift and the pouch');
  ok(ev('magIn', { so: P, s: P.w.s }) === 2, 'mag in: seat and palm tap');
  ok(ev('step', { so: P, mat: W.M.concrete, water: 0, loud: 1 }) >= 1, 'sprint step: the recorded boot (body thump and kit rustle removed on request)');
  ok(ev('objBounce', { o: { snd: 'brass', bounces: 0, p: [-25.5, 0.02, 2.4] }, sp: 3, mat: W.M.metal }) === 1, 'brass on steel');
  const brassSrc = NODES.filter(n => n.kind === 'src').pop();
  ok(AU.BUF.brass_metal.includes(brassSrc.buffer), 'brass on steel uses the steel sound');
  AU.st.tinn = 0; EV.emit('explode', { p: [-29, 0.2, 2], owner: null });
  ok(AU.st.tinn > 0.5 && AU.st.muffle > 0.5, 'blast at 3 m rings the ears and dulls hearing');
  // breathing after a sprint
  P.sprint = 1; P.vel[0] = 6; for (let i = 0; i < 60 * 6; i++) AU.update(1 / 60, true);
  ok(AU.st.exert > 0.6, 'sprinting builds breath');
  const a = count(); P.sprint = 0; P.vel[0] = 0; for (let i = 0; i < 60 * 4; i++) AU.update(1 / 60, true);
  ok(count() - a === 0, 'no synthetic breathing after the sprint (removed on request)');
  console.log(fails ? `${fails} audio checks failed` : 'audio checks passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
