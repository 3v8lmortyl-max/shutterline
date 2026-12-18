// ---------- audio: recorded and synthesized gunshots, foley, impacts, explosions, ambience and music ----------
// Spaces: each room kind (small, mid, hall) and the open yard has its own reverb; sounds go to the reverb of the space they are
// made in and you hear another space's reverb through its openings (quieter, duller). Echo taps traced against the walls around
// you add the slapback and the long echoes off buildings. Distance brings air absorption and the near/far character of shots;
// walls between you and a sound take off level and highs by material and thickness, with diffraction round corners.
// First person: per-weapon action, brass by floor, reload timing, footsteps by surface and speed, gear and cloth, breathing,
// ear ringing. Mix: the body cam mic's AGC (pumps after loud shots), a limiter and a soft clipper (no clipping on phone speakers).
const AU = (() => {
  let ac = null, SR = 48000, ready = false, unlocked = false, muted = false, LITE = false;
  let master, agc, agcMake, limiter, clipper, sfxBus, musBus, ambBus, muffle, tinnA, tinnB, tinnG, clothG, echoIn;
  const BUF = {};
  const L = { p: [0, 1.6, 0], f: [0, 0, -1], r: [1, 0, 0], yaw: 0, inside: 0, hall: 0, env: 'out', so: null };
  const VOL = { master: 0.85, sfx: 1, music: 0.45 };
  const st = { voices: 0, muffle: 0, tinn: 0, heartT: 0, gullT: 6, impN: 0, impT: 0, mus: null, rooms: [], exert: 0, breathT: 0, turn: 0, foot: 1, echoT: 0, loud: 0 };
  const rnd = RNG(777).f, rr = (a, b) => a + (b - a) * rnd();

  // ------------------------------------------------ tunables (one place)
  const CFG = {
    air: 49000,                     // air absorption: low-pass cut-off (Hz) = air / sqrt(distance in m), about where 20 C air has taken 3 dB
    wet: { out: 0.42, small: 0.5, mid: 0.72, hall: 0.9 },   // each space's reverb level while you are in it
    // [gain, low-pass Hz] for a space's reverb heard from another space: a room heard from outside, the yard heard from inside, room to room
    leak: { inOut: [0.32, 1100], outIn: [0.42, 2600], inIn: [0.16, 700] },
    irLen: { out: 2.4, small: 0.6, mid: 1.6, hall: 2.6 }, irLite: 0.5, // reverb lengths (s); phones use irLite of them
    echo: { rays: 8, raysLite: 6, max: 160, near: 7, g0: 0.3, d0: 4, every: 0.2 }, // geometric echoes off the walls around you
    occl: { maxDb: 42, diffDb: 4, floor: 0.05 },  // walls: most loss, least loss of a path bent round a corner or over cover, quietest gain
    agc: { thr: -20, knee: 12, ratio: 2.5, att: 0.003, rel: 0.38, make: 1.3 }, // body cam mic AGC; make = make-up gain
    lim: { thr: -2.5, knee: 0, ratio: 20, att: 0.001, rel: 0.09 }, clip: 0.93,  // limiter, then a soft clipper that holds peaks under 1
    crack: { range: 14, whiz: 4, v: 800 },  // supersonic crack heard within range m, flutter/whizz within whiz m; bullet speed m/s
    breath: { up: 1 / 7, down: 1 / 9 },     // breathing: how fast sprinting builds it (per s) and rest takes it away
  };
  // transmission loss of a solid box in dB: [base, per metre of thickness], by material
  const TL = { concrete: [24, 30], brick: [22, 28], asphalt: [30, 30], metal: [11, 60], wood: [7, 25], glass: [6, 20], grate: [0.5, 2], cloth: [1.5, 6], plastic: [4, 12], rubber: [6, 16], dirt: [28, 30], sand: [28, 30], salt: [22, 26], water: [8, 20], flesh: [3, 10] };
  // how much of a sound a wall throws back (echoes)
  const REFL = { concrete: 0.9, brick: 0.85, asphalt: 0.9, metal: 0.95, wood: 0.6, glass: 0.85, grate: 0.1, cloth: 0.15, plastic: 0.6, rubber: 0.4, dirt: 0.45, sand: 0.4, salt: 0.6, water: 0.8, flesh: 0.2 };

  // ------------------------------------------------ small DSP kit (works on Float32Array)
  function coef(type, f, q) {
    const w = TAU * Math.min(Math.max(f, 10), SR * 0.45) / SR, c = Math.cos(w), s = Math.sin(w), a = s / (2 * q);
    let b0, b1, b2;
    if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
    else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
    else { b0 = a; b1 = 0; b2 = -a; }
    const a0 = 1 + a;
    return [b0 / a0, b1 / a0, b2 / a0, -2 * c / a0, (1 - a) / a0];
  }
  // filter in place; f is a number or a function of time (re-evaluated every 32 samples)
  function filt(x, type, f, q = 0.707, from = 0) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, C = null;
    const fn = typeof f === 'function';
    for (let i = from; i < x.length; i++) {
      if (C === null || (fn && (i & 31) === 0)) C = coef(type, fn ? f((i - from) / SR) : f, q);
      const v = x[i], y = C[0] * v + C[1] * x1 + C[2] * x2 - C[3] * y1 - C[4] * y2;
      x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
    }
    return x;
  }
  const len = s => Math.max(1, Math.round(s * SR));
  function noise(n, amp = 1) { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = (rnd() * 2 - 1) * amp; return a; }
  function brown(n) { const a = new Float32Array(n); let v = 0; for (let i = 0; i < n; i++) { v = v * 0.996 + (rnd() * 2 - 1) * 0.06; a[i] = v; } return a; }
  function add(dst, src, g = 1, off = 0) { for (let i = 0; i < src.length && off + i < dst.length; i++) if (off + i >= 0) dst[off + i] += src[i] * g; return dst; }
  // damped sine modes: [[freq, decay (s), amp]] (sine and decay run as recurrences: a rotation and a multiply per sample)
  function modes(x, list, off = 0, jit = 0) {
    for (const [f0, d, a] of list) {
      const f = f0 * (1 + (rnd() - 0.5) * jit), n = Math.min(x.length - off, len(d * 7)), w = TAU * f / SR, ph = rnd() * TAU;
      const cw = Math.cos(w), sw = Math.sin(w), r = Math.exp(-1 / SR / d);
      let sn = Math.sin(ph), cs = Math.cos(ph), e = a;
      for (let i = 0; i < n; i++) { x[off + i] += sn * e; const t = sn * cw + cs * sw; cs = cs * cw - sn * sw; sn = t; e *= r; }
    }
    return x;
  }
  // a tiny ringing grain (grit, debris, brass)
  function grain(x, off, f, d, a) {
    const n = Math.min(x.length - off, len(d * 6)), w = TAU * f / SR, cw = Math.cos(w), sw = Math.sin(w), r = Math.exp(-1 / SR / d);
    let sn = 0, cs = 1, e = a;
    for (let i = 0; i < n; i++) { x[off + i] += sn * e * (0.6 + rnd() * 0.8); const t = sn * cw + cs * sw; cs = cs * cw - sn * sw; sn = t; e *= r; }
  }
  // a falling low sine (body thud)
  function thud(x, off, f, d, a, drop = 60) {
    const n = Math.min(x.length - off, len(d * 7)); let ph = 0;
    for (let i = 0; i < n; i++) { const t = i / SR; ph += TAU * (f + drop * Math.exp(-t / 0.01)) / SR; x[off + i] += Math.sin(ph) * Math.exp(-t / d) * a * Math.min(1, t / 0.0008); }
  }
  // a noise burst through a band pass with an attack and decay
  function burst(x, off, f, q, att, d, a, dur) {
    const n = Math.min(x.length - off, len(dur || d * 7)), b = noise(n);
    filt(b, 'bp', f, q);
    for (let i = 0; i < n; i++) { const t = i / SR; x[off + i] += b[i] * a * Math.min(1, t / Math.max(att, 1e-4)) * Math.exp(-t / d); }
  }
  function sat(x, k) { const n = Math.tanh(k); for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * k) / n; return x; }
  function fade(x, s) { const n = Math.min(x.length, len(s)); for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n; return x; }
  function peak(list, p) { let m = 1e-6; for (const x of list) for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i])); for (const x of list) for (let i = 0; i < x.length; i++) x[i] *= p / m; return list; }
  function mk(chs) { const b = ac.createBuffer(chs.length, chs[0].length, SR); chs.forEach((c, i) => b.copyToChannel(c, i)); return b; }
  const mono = (s, fn, p = 0.8) => { const x = new Float32Array(len(s)); fn(x); fade(x, Math.min(0.03, s * 0.2)); peak([x], p); return mk([x]); };

  // ------------------------------------------------ gunshots
  // f0 thump pitch, td thump decay, crack level, lp blast brightness, bd blast decay, mech bolt modes, len, tail ring-out, body loudness
  const GUN = {
    ar: { f0: 78, td: 0.085, crack: 0.85, lp: 6200, bd: 0.045, mech: [[2400, 0.03, 0.12], [3900, 0.02, 0.08]], len: 0.55, tail: 0.16, body: 1.0 },
    br: { f0: 64, td: 0.11, crack: 1.0, lp: 5200, bd: 0.06, mech: [[2100, 0.035, 0.12], [3300, 0.025, 0.08]], len: 0.65, tail: 0.2, body: 1.15 },
    smg: { f0: 108, td: 0.055, crack: 0.55, lp: 7000, bd: 0.03, mech: [[2900, 0.025, 0.16], [4700, 0.018, 0.1]], len: 0.42, tail: 0.11, body: 0.8 },
    sg: { f0: 52, td: 0.15, crack: 0.9, lp: 4200, bd: 0.09, mech: [[1700, 0.04, 0.1]], len: 0.8, tail: 0.26, body: 1.3 },
    dmr: { f0: 60, td: 0.13, crack: 1.15, lp: 6800, bd: 0.055, mech: [[2300, 0.04, 0.1], [3600, 0.03, 0.06]], len: 0.75, tail: 0.22, body: 1.2 },
    lmg: { f0: 70, td: 0.095, crack: 0.9, lp: 5600, bd: 0.05, mech: [[2000, 0.03, 0.14], [3100, 0.025, 0.1]], len: 0.6, tail: 0.18, body: 1.1 },
    pistol: { f0: 122, td: 0.045, crack: 0.7, lp: 7500, bd: 0.028, mech: [[3300, 0.02, 0.14], [5200, 0.015, 0.1]], len: 0.38, tail: 0.1, body: 0.75 },
    burst: { f0: 84, td: 0.08, crack: 0.9, lp: 6600, bd: 0.042, mech: [[2600, 0.028, 0.12], [4200, 0.02, 0.08]], len: 0.5, tail: 0.15, body: 0.95 },
    pdw: { f0: 118, td: 0.05, crack: 0.62, lp: 7600, bd: 0.026, mech: [[3200, 0.022, 0.16], [5000, 0.016, 0.1]], len: 0.38, tail: 0.1, body: 0.72 },
    sniper: { f0: 48, td: 0.17, crack: 1.4, lp: 7200, bd: 0.075, mech: [[1900, 0.05, 0.1], [3000, 0.035, 0.06]], len: 1.0, tail: 0.32, body: 1.4 },
    ak: { f0: 66, td: 0.105, crack: 1.0, lp: 5600, bd: 0.058, mech: [[1900, 0.035, 0.12], [3000, 0.025, 0.08]], len: 0.65, tail: 0.2, body: 1.15 },
    revolver: { f0: 90, td: 0.085, crack: 1.05, lp: 6400, bd: 0.05, mech: [[2500, 0.03, 0.1]], len: 0.62, tail: 0.2, body: 1.05 },
  };
  function gunNear(g) {
    const n = len(g.len), out = [];
    for (let ch = 0; ch < 2; ch++) {
      const x = new Float32Array(n);
      // crack: the muzzle blast front, a few milliseconds of bright noise
      const cr = filt(noise(len(0.006)), 'hp', 1400);
      for (let i = 0; i < cr.length; i++) x[i] += cr[i] * g.crack * Math.exp(-i / SR / 0.0012) * 1.6;
      // blast: noise through a falling low pass
      const bl = filt(noise(n), 'lp', t => 180 + g.lp * Math.exp(-t / 0.025), 0.8);
      for (let i = 0; i < n; i++) { const t = i / SR; x[i] += bl[i] * g.body * (1 - Math.exp(-t / 0.0006)) * Math.exp(-t / g.bd) * 2.2; }
      thud(x, 0, g.f0, g.td, 0.9 * g.body, 140);
      modes(x, g.mech, len(0.004), 0.05);
      // early reflections and a short ring-out (the room reverb adds the long tail)
      const tl = filt(filt(noise(n), 'lp', 2400), 'hp', 120);
      for (let i = 0; i < n; i++) { const t = i / SR; x[i] += tl[i] * g.tail * Math.min(1, t / 0.012) * Math.exp(-t / (g.len * 0.28)); }
      sat(x, 1.8); fade(x, 0.05); out.push(x);
    }
    peak(out, 0.95); return mk(out);
  }
  function gunFar(g, big = 1) {
    const n = len(1.7 * big), x = new Float32Array(n);
    const bl = filt(filt(noise(n), 'lp', 600 + g.crack * 300), 'lp', 900);
    for (let i = 0; i < n; i++) { const t = i / SR; x[i] = bl[i] * (1 - Math.exp(-t / 0.004)) * Math.exp(-t / ((0.07 + g.bd) * big)) * 2.5; }
    thud(x, 0, g.f0 * 0.8, g.td * 1.8 * big, 0.8 * g.body, 30);
    // rolling echoes off the buildings and the sea wall
    const dry = x.slice();
    for (const [d, a] of [[0.16, 0.45], [0.31, 0.3], [0.55, 0.2], [0.82, 0.12]]) add(x, dry, a, len(d * big));
    filt(x, 'lp', 1400); fade(x, 0.3); peak([x], 0.9);
    return mk([x]);
  }
  // ------------------------------------------------ explosions
  function boomNear() {
    const n = len(2.6), out = [];
    for (let ch = 0; ch < 2; ch++) {
      const x = new Float32Array(n);
      const bl = filt(noise(n), 'lp', t => 90 + 3800 * Math.exp(-t / 0.06), 0.7);
      for (let i = 0; i < n; i++) { const t = i / SR; x[i] = bl[i] * (1 - Math.exp(-t / 0.002)) * (Math.exp(-t / 0.18) * 2.5 + Math.exp(-t / 0.9) * 0.6); }
      thud(x, 0, 32, 0.35, 1.4, 90);
      for (let k = 0; k < 70; k++) { const at = len(rr(0.25, 1.9)); grain(x, at, rr(1500, 5000), 0.006, rr(0.02, 0.12) * Math.exp(-(at / SR) / 1.2)); }
      sat(x, 1.5); fade(x, 0.4); out.push(x);
    }
    peak(out, 0.98); return mk(out);
  }
  // ------------------------------------------------ footsteps, impacts and foley
  const STEPM = { concrete: 'hard', asphalt: 'hard', brick: 'hard', glass: 'hard', plastic: 'hard', rubber: 'soft', cloth: 'soft', flesh: 'soft', metal: 'metal', grate: 'grate', dirt: 'dirt', sand: 'dirt', salt: 'salt', water: 'water', wood: 'wood' };
  function splash(x, o, a) {
    burst(x, o, rr(900, 1400), 0.7, 0.004, 0.06, a * 0.8, 0.25);
    for (let j = 0; j < 7; j++) { // bubbles: short rising chirps
      const off = o + len(rr(0.01, 0.12)), n = Math.min(x.length - off, len(0.025)), f0 = rr(500, 1300); let ph = 0;
      for (let i = 0; i < n; i++) { const t = i / SR; ph += TAU * f0 * (1 + t * 20) / SR; x[off + i] += Math.sin(ph) * Math.exp(-t / 0.008) * a * 0.12; }
    }
  }
  function stepSound(kind) {
    return mono(0.22, x => {
      for (const [d, a] of [[0, 1], [rr(0.03, 0.05), 0.55]]) {
        const o = len(d);
        if (kind === 'metal' || kind === 'grate') {
          thud(x, o, 85, 0.03, a * 0.8);
          modes(x, [[rr(420, 520), 0.09, a * 0.15], [rr(900, 1100), 0.06, a * 0.1], [rr(1700, 2100), 0.04, a * 0.08], [rr(2900, 3300), 0.02, a * 0.05]], o);
          if (kind === 'grate') for (let j = 0; j < 6; j++) grain(x, o + len(rr(0, 0.05)), rr(2500, 4500), 0.004, a * 0.08);
        } else if (kind === 'dirt' || kind === 'salt') {
          thud(x, o, 70, 0.025, a * 0.5);
          for (let j = 0; j < 26; j++) grain(x, o + len(rr(0, 0.07)), rr(1200, 5500), 0.003, a * rr(0.03, 0.09) * (kind === 'salt' ? 1.3 : 1));
        } else if (kind === 'water') splash(x, o, a);
        else if (kind === 'wood') { thud(x, o, 110, 0.04, a * 0.8); modes(x, [[rr(260, 330), 0.05, a * 0.12], [rr(600, 700), 0.03, a * 0.06]], o); }
        else if (kind === 'soft') { thud(x, o, 80, 0.03, a * 0.6); burst(x, o, 700, 0.8, 0.003, 0.02, a * 0.3); }
        else {
          thud(x, o, 90, 0.022, a * 0.7);
          burst(x, o, rr(2200, 3200), 1.2, 0.0005, 0.006, a * 0.5);
          for (let j = 0; j < 5; j++) grain(x, o + len(rr(0.005, 0.04)), rr(3000, 6000), 0.002, a * 0.04);
        }
      }
    }, 0.6);
  }
  function impactSound(kind) {
    return mono(0.4, x => {
      if (kind === 'metal' || kind === 'grate') {
        burst(x, 0, 4000, 0.8, 0.0002, 0.002, 0.8);
        modes(x, [[rr(1700, 2400), 0.12, 0.4], [rr(3100, 3900), 0.08, 0.3], [rr(5100, 6100), 0.05, 0.2], [rr(700, 900), 0.06, 0.15]]);
      } else if (kind === 'wood') {
        burst(x, 0, 2500, 0.9, 0.0002, 0.003, 0.7); modes(x, [[rr(380, 480), 0.05, 0.45], [rr(900, 1100), 0.03, 0.2]]);
        for (let j = 0; j < 8; j++) grain(x, len(rr(0.005, 0.06)), rr(1800, 3500), 0.004, 0.06);
      } else if (kind === 'dirt' || kind === 'salt') {
        thud(x, 0, 80, 0.03, 0.6); burst(x, 0, 1800, 0.6, 0.001, 0.02, 0.5);
        for (let j = 0; j < 40; j++) grain(x, len(rr(0, 0.22)), rr(1500, 6000), 0.003, rr(0.02, 0.07));
      } else if (kind === 'water') { splash(x, 0, 1); burst(x, 0, 3000, 0.7, 0.0003, 0.004, 0.5); }
      else if (kind === 'glass') {
        burst(x, 0, 5000, 0.7, 0.0002, 0.003, 0.8);
        for (let j = 0; j < 36; j++) grain(x, len(rr(0, 0.3)), rr(3500, 9500), rr(0.01, 0.04), rr(0.03, 0.12) * Math.exp(-j / 30));
      } else if (kind === 'flesh') {
        // a bullet into a body: the slap of fabric and skin, a deep thump, a short wet crunch
        burst(x, 0, rr(1500, 2100), 0.9, 0.0002, 0.0035, 0.75);
        thud(x, 0, rr(85, 105), 0.045, 1, 70);
        burst(x, len(0.001), rr(400, 520), 0.9, 0.001, 0.022, 0.55);
        burst(x, 0, 3800, 0.6, 0.0005, 0.018, 0.12);
        for (let j = 0; j < 6; j++) grain(x, len(rr(0.003, 0.03)), rr(800, 1700), 0.003, rr(0.03, 0.08));
      }
      else if (kind === 'soft') { thud(x, 0, 120, 0.03, 0.6); burst(x, 0, 600, 0.7, 0.001, 0.025, 0.5); }
      else { // concrete and other hard stone
        burst(x, 0, 3600, 0.6, 0.0002, 0.0025, 0.9); thud(x, 0, 120, 0.015, 0.5);
        for (let j = 0; j < 22; j++) grain(x, len(rr(0.003, 0.16)), rr(2500, 7000), 0.002, rr(0.03, 0.1) * Math.exp(-j / 18));
      }
    }, 0.8);
  }
  // ------------------------------------------------ recorded impacts (Kenney, CC0; src/sfxdata.js): one MP3 strip decoded at
  // load and cut into clips, each with a short synthesized layer on top for the crack of a bullet rather than a blow.
  // If the strip cannot be decoded the synthesized impacts stay in use.
  const LAYER = {
    flesh: x => { burst(x, 0, rr(1500, 2100), 0.9, 0.0002, 0.0035, 0.35); for (let j = 0; j < 5; j++) grain(x, len(rr(0.003, 0.025)), rr(800, 1700), 0.003, rr(0.02, 0.05)); },
    hard: x => { burst(x, 0, 3600, 0.6, 0.0002, 0.0022, 0.5); for (let j = 0; j < 16; j++) grain(x, len(rr(0.004, 0.14)), rr(2500, 7000), 0.002, rr(0.02, 0.07) * Math.exp(-j / 14)); },
    metal: x => { burst(x, 0, 4400, 0.8, 0.0002, 0.0014, 0.4); },
    grate: x => { burst(x, 0, 4000, 0.8, 0.0002, 0.0015, 0.4); for (let j = 0; j < 6; j++) grain(x, len(rr(0, 0.05)), rr(2500, 4500), 0.004, 0.06); },
    wood: x => { burst(x, 0, 2600, 0.9, 0.0002, 0.003, 0.35); for (let j = 0; j < 7; j++) grain(x, len(rr(0.005, 0.06)), rr(1800, 3500), 0.004, 0.05); },
    glass: x => { burst(x, 0, 5200, 0.7, 0.0002, 0.002, 0.3); for (let j = 0; j < 18; j++) grain(x, len(rr(0.01, 0.3)), rr(3500, 9500), rr(0.01, 0.03), rr(0.02, 0.08) * Math.exp(-j / 16)); },
    soft: x => { burst(x, 0, 1200, 0.8, 0.0003, 0.004, 0.25); },
    dirt: x => { burst(x, 0, 1800, 0.6, 0.001, 0.015, 0.35); for (let j = 0; j < 34; j++) grain(x, len(rr(0, 0.22)), rr(1500, 6000), 0.003, rr(0.02, 0.07)); },
  };
  // which recorded group each surface uses (dirt and salt: a soft thud under synthesized grit)
  const REC = { flesh: 'flesh', hard: 'hard', metal: 'metal', grate: 'grate', wood: 'wood', glass: 'glass', soft: 'soft', dirt: 'soft', salt: 'soft' };
  // one strip: decoded, lined up on its first sound (MP3 decoders add a little silence in front, more or less by browser),
  // and a cutter that returns a clip by its [start, length] in seconds; null if the browser cannot decode it
  async function decodeStrip(b64, lead) {
    try {
      const bin = atob(b64), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const buf = await new Promise((ok, no) => { const p = ac.decodeAudioData(u8.buffer, ok, no); if (p && p.catch) p.catch(no); });
      const ch = buf.getChannelData(0), r = buf.sampleRate;
      let on = 0; while (on < ch.length && Math.abs(ch[on]) < 0.015) on++;
      const shift = Math.max(0, on - Math.round(((lead === undefined ? 4 / 22050 : lead) + 0.0005) * r));
      return { ch, r, shift, cut: ([s, l]) => ch.slice(shift + Math.round(s * r), shift + Math.round((s + l) * r)) };
    } catch (e) { return null; }
  }
  // recorded gunshots (The Free Firearm Sound Library, CC0): the close-up shot with a little of the weapon's own action on
  // top, louder for bigger rounds; the far one muffled, with the same rolling echoes as the synthesized far shots
  async function recordedGuns() {
    if (typeof SFXD === 'undefined' || !SFXD.guns) return false;
    const [N, F] = await Promise.all([decodeStrip(SFXD.guns.mp3, SFXD.guns.lead), decodeStrip(SFXD.far.mp3, SFXD.far.lead)]);
    if (!N) return false;
    for (const k in GUN) {
      const g = GUN[k], c = SFXD.guns.clips[k]; if (!c) continue;
      BUF['gun_' + k] = c.map(cl => {
        const s = N.cut(cl), x = new Float32Array(s.length + len(0.02));
        x.set(s);
        fade(x, 0.02); peak([x], 0.95 * Math.min(1, 0.55 + 0.32 * g.body)); return mk([x]);
      });
      const f = F && SFXD.far.clips[k]; if (!f) continue;
      BUF['far_' + k] = f.map(cl => {
        const s = F.cut(cl), x = new Float32Array(s.length + len(0.9));
        x.set(s); filt(x, 'lp', 2600);
        const dry = x.slice();
        for (const [d, a] of [[0.16, 0.45], [0.31, 0.3], [0.55, 0.2], [0.82, 0.12]]) add(x, dry, a, len(d));
        filt(x, 'lp', 1800); fade(x, 0.3); peak([x], 0.9); return mk([x]);
      });
    }
    return true;
  }
  // recorded foley (Freesound, CC0): AK and rifle reloads and bolts, the dry click, brass on concrete, bullets into bodies.
  // Each replaces the synthesized sound of the same name; the AK's own takes are used by the AK only (name_ak).
  async function recordedFoley() {
    if (typeof SFXD === 'undefined' || !SFXD.foley) return false;
    const D = await decodeStrip(SFXD.foley.mp3, SFXD.foley.lead); if (!D) return false;
    const MAP = { ak_magout: 'magOut_ak', ak_magin: 'magIn_ak', ak_bolt: 'bolt_ak', rifle_magout: 'magOut', rifle_magin: 'magIn', rifle_bolt: 'bolt', dry: 'dry', brass_hard: 'brass_hard', flesh: 'imp_flesh', hit: 'hit', step_hard: 'step_hard', step_dirt: 'step_dirt', step_metal: 'step_metal', step_dirt_run: 'step_dirt_run', step_grate_run: 'step_grate_run' };
    for (const k in MAP) {
      const c = SFXD.foley.clips[k]; if (!c) continue;
      BUF[MAP[k]] = c.map(cl => { const s = D.cut(cl), x = new Float32Array(s.length + len(0.01)); x.set(s); fade(x, 0.012); peak([x], 0.85); return mk([x]); });
    }
    // footsteps (boots): concrete for every hard floor, gravel for dirt and salt, steel plate for metal and grates; running takes
    // where recorded (gravel, grating)
    const alias = { step_wood: 'step_hard', step_soft: 'step_hard', step_salt: 'step_dirt', step_grate: 'step_metal', step_salt_run: 'step_dirt_run', step_metal_run: 'step_grate_run' };
    for (const k in alias) if (BUF[alias[k]]) BUF[k] = BUF[alias[k]];
    st.recSteps = !!BUF.step_hard;
    // bullets into bodies, heard in the world: the same takes for every weight of round
    for (const w of ['l', 'm', 'h']) if (BUF.imp_flesh) BUF['imp_flesh_' + w] = BUF.imp_flesh;
    if (BUF.brass_hard) for (const k of ['metal', 'grate', 'wood']) BUF['brass_' + k] = BUF.brass_hard;
    if (BUF.hit) BUF.hitHead = BUF.hit; // the head shot: the same wet hit, played a little higher and louder
    return true;
  }
  async function recorded() {
    if (typeof SFXD === 'undefined') return false;
    const D = await decodeStrip(SFXD.mp3, SFXD.lead); if (!D) return false;
    const { ch, r, shift, cut } = D;
    // for tests: how far into each cut clip its first loud sample sits (ms), and the largest level in the gap after it
    st.recCheck = Object.values(SFXD.clips).flat().map(c => { const x = cut(c); let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); let i = 0; while (i < x.length && Math.abs(x[i]) < m * 0.1) i++; const g = ch.slice(shift + Math.round((c[0] + c[1] + 0.008) * r), shift + Math.round((c[0] + c[1] + 0.04) * r)); let gm = 0; for (const v of g) gm = Math.max(gm, Math.abs(v)); return [+(i / r * 1000).toFixed(1), +gm.toFixed(3)]; });
    const mixed = (clip, layer, g = 1) => {
      const x = new Float32Array(Math.max(clip.length + len(0.01), layer ? len(0.15) : 0));
      for (let i = 0; i < clip.length; i++) x[i] = clip[i] * g;
      if (layer) layer(x);
      fade(x, 0.015); peak([x], 0.85); return mk([x]);
    };
    for (const kind in REC) for (const w of ['l', 'm', 'h']) {
      const g = SFXD.clips[REC[kind] + '_' + w]; if (!g) continue;
      BUF['imp_' + kind + '_' + w] = g.map(c => mixed(cut(c), LAYER[kind] || LAYER.hard, kind === 'dirt' || kind === 'salt' ? 0.7 : 1));
    }
    // hit confirmations: a short punch for the body, a helmet for the head, each with a dry tick on top
    if (SFXD.clips.flesh_l) BUF.hit = SFXD.clips.flesh_l.map(c => mixed(cut(c).slice(0, len(0.14)), x => { burst(x, 0, 3200, 1.1, 0.0001, 0.0016, 0.5); }));
    if (SFXD.clips.head) BUF.hitHead = SFXD.clips.head.map(c => mixed(cut(c), x => { burst(x, 0, 5200, 0.9, 0.0001, 0.0012, 0.35); thud(x, 0, 200, 0.01, 0.25, 80); }));
    return true;
  }
  // under a big round's impact: a low punch and falling grit
  function heavyLayer() {
    return mono(0.45, x => {
      thud(x, 0, rr(55, 70), 0.07, 1, 50);
      burst(x, 0, 260, 0.7, 0.001, 0.05, 0.5);
      for (let j = 0; j < 18; j++) grain(x, len(rr(0.04, 0.35)), rr(1800, 5000), 0.003, rr(0.02, 0.05) * Math.exp(-j / 14));
    }, 0.8);
  }
  // a supersonic round going past: the N-wave of its shock cone (a sharp snap a fraction of a millisecond long, then the same
  // wave off the ground a moment later), a short ring of the ear and the cam housing; d = N-wave length in seconds
  function crack(d) {
    return mono(0.22, x => {
      for (const [o, a] of [[0, 1], [rr(0.0016, 0.003), -0.5]]) { const n = Math.max(3, len(d)), at = len(o); for (let i = 0; i < n; i++) x[at + i] += a * (1 - 2 * i / (n - 1)); }
      burst(x, 0, rr(4800, 6200), 0.7, 0.0001, 0.0022, 0.35);
      burst(x, len(0.0005), 2400, 0.8, 0.0002, 0.006, 0.12);
      filt(x, 'hp', 250);
    }, 0.9);
  }
  // the air torn behind a close round: a falling band of noise
  function whiz() {
    return mono(0.3, x => {
      const n = len(0.22), b = filt(noise(n), 'bp', t => 900 + 2600 * Math.exp(-t / 0.05), 2.2);
      for (let i = 0; i < n; i++) { const t = i / SR; x[i + len(0.002)] += b[i] * Math.min(1, t / 0.008) * Math.exp(-t / 0.05) * 1.6; }
    }, 0.7);
  }
  // a subsonic round or pellet: a lower whirring flutter, no snap
  function zip() {
    return mono(0.32, x => {
      const n = len(0.28), b = filt(noise(n), 'bp', t => 1500 - 700 * t / 0.28, 1.6), fm = rr(55, 90);
      for (let i = 0; i < n; i++) { const t = i / SR; x[i] += b[i] * Math.sin(PI * Math.min(1, t / 0.28)) * (0.6 + 0.4 * Math.sin(TAU * fm * t)); }
    }, 0.6);
  }
  // mechanical foley built from clicks and scrapes
  const click = (x, o, f, a) => { burst(x, o, f * 1.6, 0.7, 0.0001, 0.0015, a * 0.7); modes(x, [[f, 0.012, a * 0.5], [f * 1.7, 0.008, a * 0.3]], o, 0.08); };
  const scrape = (x, o, f, d, a) => { const n = len(d), b = filt(noise(n), 'bp', f, 1.6); for (let i = 0; i < n && o + i < x.length; i++) x[o + i] += b[i] * a * Math.sin(PI * i / n); for (let j = 0; j < 6; j++) grain(x, o + len(rr(0, d)), f * rr(1.2, 2.5), 0.002, a * 0.15); };
  const rustle = (x, o, d, a) => { const n = len(d), b = filt(filt(noise(n), 'lp', 1500), 'hp', 200); for (let i = 0; i < n && o + i < x.length; i++) { const k = i / n; x[o + i] += b[i] * a * Math.sin(PI * k) * (0.6 + 0.4 * Math.sin(k * 23)); } };
  const rattle = (x, o, d, a) => { for (let j = 0; j < 14; j++) grain(x, o + len(rr(0, d)), rr(1800, 4200), 0.006, a * rr(0.3, 1)); };
  const FOLEY = {
    dry: [0.08, x => click(x, 0, 3200, 0.8)],
    magOut: [0.3, x => { click(x, 0, 2600, 0.7); scrape(x, len(0.02), 1900, 0.09, 0.5); rattle(x, len(0.05), 0.12, 0.12); }],
    magIn: [0.3, x => { scrape(x, 0, 1700, 0.06, 0.4); click(x, len(0.07), 2300, 1); click(x, len(0.1), 3600, 0.5); }],
    bolt: [0.42, x => { scrape(x, 0, 1500, 0.08, 0.5); click(x, len(0.09), 1900, 0.9); scrape(x, len(0.16), 1600, 0.05, 0.4); click(x, len(0.22), 1500, 1); thud(x, len(0.22), 140, 0.02, 0.3); }],
    pump: [0.4, x => { scrape(x, 0, 1200, 0.08, 0.6); click(x, len(0.08), 1700, 0.9); scrape(x, len(0.17), 1300, 0.07, 0.5); click(x, len(0.25), 1500, 1); thud(x, len(0.25), 110, 0.02, 0.4); }],
    boltAct: [0.5, x => { click(x, 0, 2300, 0.7); scrape(x, len(0.05), 1500, 0.1, 0.55); click(x, len(0.15), 1900, 0.9); scrape(x, len(0.24), 1600, 0.08, 0.45); click(x, len(0.33), 2200, 1); click(x, len(0.38), 2800, 0.5); }],
    shellIn: [0.22, x => { scrape(x, 0, 1100, 0.04, 0.4); click(x, len(0.05), 1300, 0.8); }],
    equip: [0.4, x => { rustle(x, 0, 0.25, 0.6); rattle(x, len(0.08), 0.2, 0.15); click(x, len(0.24), 2100, 0.6); }],
    holster: [0.3, x => { rustle(x, 0, 0.22, 0.6); rattle(x, len(0.05), 0.15, 0.12); }],
    pin: [0.5, x => { click(x, 0, 2400, 0.6); modes(x, [[4200, 0.15, 0.3], [6100, 0.1, 0.2], [7900, 0.06, 0.12]], len(0.03)); }],
    throw: [0.45, x => { const n = len(0.4), b = filt(noise(n), 'bp', t => 600 + 1400 * Math.sin(PI * Math.min(1, t / 0.4)), 1.2); for (let i = 0; i < n; i++) x[i] += b[i] * Math.sin(PI * i / n) * 1.2; rustle(x, 0, 0.3, 0.3); }],
    nadeBounce: [0.25, x => { burst(x, 0, 1800, 0.8, 0.0002, 0.003, 0.6); modes(x, [[rr(700, 900), 0.05, 0.5], [rr(1500, 1900), 0.03, 0.3]]); }],
    jump: [0.35, x => { rustle(x, 0, 0.25, 0.7); rattle(x, len(0.03), 0.15, 0.18); }],
    land: [0.35, x => { thud(x, 0, 60, 0.05, 1); rustle(x, 0, 0.2, 0.5); rattle(x, len(0.01), 0.12, 0.22); }],
    // under the recorded boots: the body's weight arriving through the chest (low, no hiss), and the kit (buckles, mags) settling
    landBody: [0.2, x => thud(x, 0, 55, 0.07, 1)],
    kitSettle: [0.22, x => rattle(x, 0, 0.14, 0.16)],
    slide: [0.8, x => { const n = len(0.7), b = filt(filt(noise(n), 'bp', 900, 0.8), 'lp', 2500); for (let i = 0; i < n; i++) x[i] += b[i] * Math.min(1, i / SR / 0.03) * Math.exp(-i / SR / 0.35) * 1.1; for (let j = 0; j < 40; j++) grain(x, len(rr(0, 0.5)), rr(1500, 4000), 0.003, 0.06); rustle(x, 0, 0.5, 0.4); }],
    mantle: [0.5, x => { rustle(x, 0, 0.4, 0.8); scrape(x, len(0.05), 900, 0.15, 0.4); rattle(x, len(0.1), 0.3, 0.15); }],
    ads: [0.22, x => { rustle(x, 0, 0.16, 0.5); click(x, len(0.12), 2800, 0.15); }],
    magDrop: [0.4, x => { burst(x, 0, 1600, 0.8, 0.0002, 0.003, 0.6); modes(x, [[rr(600, 800), 0.04, 0.5], [rr(1400, 1700), 0.03, 0.3], [rr(2900, 3400), 0.02, 0.2]]); }],
    gunDrop: [0.5, x => { for (const o of [0, 0.07, 0.16]) { burst(x, len(o), 1300, 0.8, 0.0002, 0.004, 0.6); modes(x, [[rr(420, 560), 0.05, 0.5], [rr(1000, 1300), 0.04, 0.3], [rr(2200, 2700), 0.03, 0.2]], len(o)); } }],
    shellCase: [0.15, x => { modes(x, [[rr(900, 1300), 0.03, 0.4], [rr(2200, 2600), 0.015, 0.2]]); burst(x, 0, 2600, 0.8, 0.0002, 0.002, 0.3); }],
    hurt: [0.3, x => { thud(x, 0, 70, 0.06, 1, 50); burst(x, 0, 300, 0.7, 0.002, 0.04, 0.9); }],
    heart: [0.45, x => { thud(x, 0, 52, 0.05, 1, 20); thud(x, len(0.21), 48, 0.06, 0.75, 20); }],
    // hit confirmations: a dry thwack for the body, a helmet's short metallic tink for the head (inharmonic, so not a beep)
    hit: [0.12, x => { burst(x, 0, 3200, 1.1, 0.0001, 0.0016, 0.9); thud(x, 0, 170, 0.012, 0.55, 90); burst(x, len(0.0008), 900, 0.9, 0.0003, 0.006, 0.35); }],
    hitHead: [0.2, x => { burst(x, 0, 5200, 0.9, 0.0001, 0.0012, 0.7); burst(x, 0, 2400, 0.9, 0.0002, 0.003, 0.4); thud(x, 0, 200, 0.012, 0.45, 80); }],
    kill: [0.25, x => { thud(x, 0, 90, 0.05, 0.8); burst(x, 0, 1200, 0.8, 0.0003, 0.012, 0.4); }],
    radio: [0.32, x => { click(x, 0, 2500, 0.5); burst(x, len(0.01), 1800, 0.9, 0.003, 0.2, 0.45, 0.22); click(x, len(0.24), 2200, 0.5); }],
    ui: [0.06, x => { modes(x, [[1800, 0.008, 0.7], [3600, 0.005, 0.2]]); }],
    // zone control cues: a rising pair when your team takes a zone, a falling pair when one is taken from you
    zoneUp: [0.7, x => { modes(x, [[880, 0.16, 0.45], [1760, 0.05, 0.12]]); modes(x, [[1318, 0.24, 0.5], [2636, 0.06, 0.12]], len(0.15)); }],
    zoneDown: [0.7, x => { modes(x, [[1046, 0.16, 0.45], [2092, 0.05, 0.12]]); modes(x, [[698, 0.26, 0.5], [1396, 0.06, 0.12]], len(0.15)); }],
    uiHover: [0.04, x => { modes(x, [[2600, 0.004, 0.4]]); }],
    // reload timeline (weapons.js: magOut at 15%, magIn at 62%, bolt at 88% on an empty reload; the pouch is timed here)
    rlStart: [0.3, x => { rustle(x, 0, 0.2, 0.5); click(x, len(0.06), 3000, 0.45); }],                       // grip shifts, thumb on the release
    pouch: [0.45, x => { rustle(x, 0, 0.18, 0.8); scrape(x, len(0.06), 1100, 0.12, 0.35); rattle(x, len(0.14), 0.12, 0.12); rustle(x, len(0.2), 0.2, 0.45); }], // fresh mag out of the pouch
    magTap: [0.15, x => { thud(x, 0, 160, 0.015, 0.6); burst(x, 0, 900, 0.8, 0.0003, 0.008, 0.4); click(x, len(0.004), 2200, 0.35); }], // palm seats it
    coverOpen: [0.4, x => { click(x, 0, 1700, 0.9); scrape(x, len(0.03), 1300, 0.1, 0.5); thud(x, len(0.12), 120, 0.03, 0.4); rattle(x, len(0.05), 0.2, 0.2); }], // feed cover up, belt out
    coverShut: [0.4, x => { rattle(x, 0, 0.14, 0.25); scrape(x, len(0.05), 1200, 0.08, 0.4); click(x, len(0.16), 1500, 1); thud(x, len(0.16), 110, 0.03, 0.5); }],
    slideRel: [0.2, x => { click(x, 0, 2700, 0.5); click(x, len(0.03), 2200, 1); thud(x, len(0.03), 180, 0.015, 0.3); }],
    cylOut: [0.75, x => { click(x, 0, 2400, 0.7); scrape(x, len(0.03), 2000, 0.06, 0.4); for (let j = 0; j < 6; j++) { const o = len(0.22 + j * rr(0.02, 0.05)); modes(x, [[rr(2800, 3600), 0.06, 0.12], [rr(5200, 6000), 0.04, 0.08]], o); } }], // cylinder out, empties dumped
    cylIn: [0.4, x => { scrape(x, 0, 1700, 0.06, 0.35); click(x, len(0.08), 2600, 0.6); click(x, len(0.2), 2200, 1); }],
    crouch: [0.35, x => { rustle(x, 0, 0.28, 0.8); rattle(x, len(0.06), 0.15, 0.12); thud(x, len(0.18), 70, 0.03, 0.25); }],
    // footsteps from the chest cam: the thump through the body, the kit bouncing on the vest, a scuff when running
    bodyStep: [0.18, x => { thud(x, 0, rr(55, 70), 0.04, 1, 30); }],
    gearStep: [0.3, x => { rattle(x, 0, 0.08, 0.25); rustle(x, 0, 0.14, 0.45); }], // kit on the vest: no tone (it rang with every step)
    scuff_hard: [0.25, x => { scrape(x, 0, rr(2200, 3000), 0.12, 0.35); for (let j = 0; j < 10; j++) grain(x, len(rr(0, 0.12)), rr(3000, 6500), 0.002, 0.04); }],
    scuff_dirt: [0.3, x => { for (let j = 0; j < 45; j++) grain(x, len(rr(0, 0.2)), rr(1200, 5000), 0.003, rr(0.02, 0.07)); burst(x, 0, 1500, 0.6, 0.004, 0.05, 0.25); }],
    scuff_metal: [0.3, x => { scrape(x, 0, 1600, 0.1, 0.3); }],
  };
  function brass() { return mono(0.15, x => { const k = rr(0.85, 1.2); modes(x, [[3200 * k, 0.006, 0.2], [5600 * k, 0.004, 0.1]]); burst(x, 0, 6000, 0.7, 0.0001, 0.001, 0.3); }, 0.5); }
  function horn() {
    return mono(1.6, x => {
      for (const f of [110, 138.6, 164.8]) {
        let ph = 0; const n = x.length;
        for (let i = 0; i < n; i++) { const t = i / SR; ph += TAU * f * (1 + 0.003 * Math.sin(t * 30)) / SR; let s = 0; for (let h = 1; h < 9; h++) s += Math.sin(ph * h) / h; x[i] += s * 0.3 * Math.min(1, t / 0.08) * Math.min(1, (1.6 - t) / 0.4); }
      }
      filt(x, 'lp', 1800);
    }, 0.6);
  }
  function gull() {
    return mono(1.2, x => {
      let o = 0;
      for (let k = 0; k < 3 + Math.floor(rr(0, 3)); k++) {
        const n = len(rr(0.12, 0.2)), f0 = rr(1400, 1700); let ph = 0;
        for (let i = 0; i < n && o + i < x.length; i++) { const t = i / n; ph += TAU * f0 * (1 - 0.35 * t) * (1 + 0.04 * Math.sin(i / SR * 90)) / SR; x[o + i] += (Math.sin(ph) + 0.3 * Math.sin(ph * 2)) * Math.sin(PI * t) * 0.5; }
        o += n + len(rr(0.03, 0.08));
      }
      filt(x, 'bp', 1500, 0.8);
    }, 0.5);
  }
  // a freight horn far across the town: three detuned reeds, swelling and fading, smeared by distance
  function freightHorn() {
    return mono(3.4, x => {
      const n = x.length;
      for (const f of [277.2, 349.2, 415.3]) {
        let ph = 0; const df = rr(-0.6, 0.6);
        for (let i = 0; i < n; i++) {
          const t = i / SR, env = Math.min(1, t / 0.25) * Math.min(1, Math.max(0, (2.7 - t) / 0.5)) * (t > 1.15 && t < 1.35 ? 0.35 : 1);
          ph += TAU * (f + df + 0.8 * Math.sin(t * 5)) / SR;
          let s = 0; for (let h = 1; h < 7; h++) s += Math.sin(ph * h) / (h * h * 0.7 + 0.3);
          x[i] += s * env * 0.22;
        }
      }
      filt(x, 'lp', 900); filt(x, 'hp', 120);
    }, 0.5);
  }
  // couplings banging together somewhere in the yard
  function clank() {
    return mono(1.4, x => {
      modes(x, [[rr(380, 520), 0.5, 0.6], [rr(900, 1150), 0.32, 0.4], [rr(1700, 2100), 0.18, 0.25], [rr(160, 210), 0.7, 0.5]]);
      burst(x, 0, 2500, 0.8, 0.0005, 0.02, 0.5);
      const o = len(rr(0.12, 0.3)); modes(x.subarray(o), [[rr(420, 560), 0.35, 0.35], [rr(1000, 1300), 0.2, 0.2]]);
      filt(x, 'lp', 2600);
    }, 0.5);
  }
  // ------------------------------------------------ ambience loops (seamless: the end is cross-faded into the start)
  function loop(s, fn) {
    const n = len(s), xf = len(0.6), x = new Float32Array(n + xf);
    fn(x, n + xf);
    for (let i = 0; i < xf; i++) { const k = i / xf; x[i] = x[i] * k + x[n + i] * (1 - k); }
    const y = x.subarray(0, n).slice(); peak([y], 0.8); return mk([y]);
  }
  const windLoop = () => loop(10, (x, n) => {
    const b = filt(filt(noise(n), 'lp', t => 320 + 260 * Math.sin(t * 0.9) + 140 * Math.sin(t * 2.3)), 'hp', 70);
    for (let i = 0; i < n; i++) { const t = i / SR; x[i] = b[i] * (0.55 + 0.25 * Math.sin(t * TAU / 5) + 0.2 * Math.sin(t * TAU / 2.5 + 1)); }
  });
  const surfLoop = () => loop(14, (x, n) => {
    const b = filt(brown(n), 'lp', 650), h = filt(noise(n), 'hp', 1800);
    for (let i = 0; i < n; i++) { const t = i / SR, w = Math.pow(Math.max(0, Math.sin(PI * t / 7)), 3); x[i] = b[i] * (0.35 + 0.65 * w) * 2 + h[i] * Math.pow(w, 4) * 0.08; }
  });
  // drizzle: a soft wide hiss with scattered drops ticking on metal and puddles
  const rainLoop = () => loop(9, (x, n) => {
    const b = filt(filt(noise(n), 'hp', 900), 'lp', 7000), w = filt(brown(n), 'lp', 400);
    for (let i = 0; i < n; i++) { const t = i / SR; x[i] = b[i] * (0.45 + 0.08 * Math.sin(t * 1.7)) + w[i] * 0.5; }
    for (let k = 0; k < 0; k++) {
      const o = Math.floor(rnd() * (n - 400)), f = rr(1800, 6500), a = rr(0.05, 0.35) * (rnd() < 0.1 ? 2.2 : 1);
      for (let i = 0; i < 300; i++) x[o + i] += Math.sin(TAU * f * i / SR) * a * Math.exp(-i / rr(20, 60));
    }
  });
  // the same rain drumming on a roof overhead: duller and closer
  const roofLoop = () => loop(7, (x, n) => {
    const b = filt(brown(n), 'lp', 700);
    for (let i = 0; i < n; i++) x[i] = b[i] * 0.9;
    for (let k = 0; k < 0; k++) {
      const o = Math.floor(rnd() * (n - 600)), f = rr(300, 1400), a = rr(0.04, 0.2);
      for (let i = 0; i < 500; i++) x[o + i] += Math.sin(TAU * f * i / SR) * a * Math.exp(-i / rr(40, 110));
    }
  });
  const humLoop = () => loop(4, (x, n) => {
    const b = filt(noise(n), 'bp', 240, 3);
    for (let i = 0; i < n; i++) { const t = i / SR; x[i] = Math.sin(TAU * 50 * t) * 0.5 + Math.sin(TAU * 100 * t) * 0.3 + Math.sin(TAU * 150 * t) * 0.12 + b[i] * 0.3; }
  });
  // reverb impulse: diffuse decay plus a few discrete early echoes; highs die faster than lows. sparse (0..1) thins the
  // diffuse part into scattered reflections (the open yard: echoes off buildings rather than a room's dense wash)
  function impulse(s, decay, bright, early, sparse = 0, hp = 60) {
    const n = len(s), out = [];
    for (let ch = 0; ch < 2; ch++) {
      let x = noise(n);
      if (sparse) for (let i = 0; i < n; i++) if (rnd() < sparse) x[i] = 0; else x[i] /= Math.sqrt(1 - sparse);
      x = filt(filt(x, 'lp', t => bright * Math.exp(-t / (s * 0.5)) + 300), 'hp', hp);
      for (let i = 0; i < n; i++) { const t = i / SR; x[i] *= Math.exp(-t / decay) * Math.min(1, t / 0.008); }
      for (const [d, a] of early) for (let j = 0; j < 5; j++) { const o = len(d * (0.72 + rnd() * 0.56) + (ch ? 0.0013 : 0)), aa = a * 0.42 * (0.6 + rnd() * 0.4), w = 10 + rnd() * 30; for (let i = 0; i < 160 && o + i < n; i++) x[o + i] += (rnd() * 2 - 1) * aa * Math.exp(-i / w); }
      fade(x, s * 0.15); out.push(x);
    }
    peak(out, 0.5); return mk(out);
  }
  // the four spaces: decay (s), brightness, early reflections [[delay s, level]], sparseness, high-pass
  const SPACE = {
    out: [0.5, 2000, [[0.07, 0.5], [0.15, 0.42], [0.24, 0.36], [0.37, 0.3], [0.55, 0.22], [0.8, 0.12]], 0.93, 90],
    small: [0.12, 6500, [[0.004, 0.6], [0.007, 0.5], [0.011, 0.42], [0.016, 0.32], [0.022, 0.2]], 0, 140],
    mid: [0.34, 5200, [[0.009, 0.5], [0.015, 0.45], [0.022, 0.4], [0.033, 0.3], [0.047, 0.2]], 0, 90],
    hall: [0.62, 3800, [[0.018, 0.5], [0.029, 0.45], [0.041, 0.38], [0.06, 0.3], [0.085, 0.22], [0.12, 0.15]], 0, 60],
  };

  // ------------------------------------------------ first-person detail
  // each weapon's own action after the shot (heard over your own fire): hammer and trigger, the carrier or slide slamming
  // home, the buffer spring's ring; bolt guns and pumps have their own cycling sounds
  const MECH = {
    ar: x => { click(x, 0, 3400, 0.45); click(x, len(0.018), 2100, 0.9); modes(x, [[rr(820, 880), 0.09, 0.12], [rr(1630, 1700), 0.06, 0.07], [rr(2950, 3050), 0.04, 0.04]], len(0.006), 0.02); },
    burst: x => { click(x, 0, 3500, 0.4); click(x, len(0.016), 2300, 0.8); modes(x, [[rr(900, 960), 0.08, 0.1], [rr(1750, 1820), 0.05, 0.06]], len(0.005), 0.02); },
    br: x => { click(x, 0, 3000, 0.45); click(x, len(0.022), 1800, 1); thud(x, len(0.022), 150, 0.02, 0.25); modes(x, [[rr(640, 690), 0.11, 0.13], [rr(1300, 1380), 0.07, 0.07]], len(0.008), 0.02); },
    dmr: x => { click(x, 0, 2900, 0.45); click(x, len(0.024), 1750, 1); thud(x, len(0.024), 140, 0.02, 0.25); modes(x, [[rr(600, 650), 0.12, 0.12], [rr(1250, 1320), 0.07, 0.06]], len(0.008), 0.02); },
    ak: x => { click(x, len(0.004), 1500, 1); thud(x, len(0.004), 130, 0.022, 0.3); rattle(x, len(0.01), 0.04, 0.18); },
    lmg: x => { click(x, len(0.004), 1600, 1); thud(x, len(0.004), 120, 0.025, 0.35); rattle(x, len(0.012), 0.05, 0.22); modes(x, [[rr(520, 570), 0.08, 0.1]], len(0.006), 0.03); },
    smg: x => { click(x, 0, 3200, 0.4); click(x, len(0.012), 2600, 0.8); modes(x, [[rr(1080, 1150), 0.06, 0.1], [rr(2200, 2300), 0.035, 0.05]], len(0.004), 0.02); },
    pdw: x => { click(x, 0, 3400, 0.35); click(x, len(0.01), 2800, 0.7); modes(x, [[rr(1250, 1330), 0.05, 0.09]], len(0.004), 0.02); },
    pistol: x => { click(x, 0, 3600, 0.4); click(x, len(0.008), 3000, 0.8); click(x, len(0.022), 2400, 0.9); modes(x, [[rr(1750, 1850), 0.03, 0.08]], len(0.02), 0.03); },
    revolver: x => { click(x, 0, 2600, 0.5); modes(x, [[rr(2200, 2400), 0.02, 0.1]], 0, 0.02); click(x, len(0.03), 3800, 0.35); },
    sniper: x => { modes(x, [[rr(1900, 2000), 0.05, 0.12], [rr(4100, 4300), 0.02, 0.05]], 0, 0.02); },
    sg: x => { thud(x, 0, 90, 0.03, 0.3); },
  };
  // spent brass landing: [mode table maker, ring, extra] by floor; rifle and pistol cases differ only by pitch (rate)
  function brassOn(kind) {
    return mono(0.45, x => {
      const k = rr(0.85, 1.2), hits = kind === 'soft' || kind === 'water' ? [[0, 1]] : [[0, 1], [rr(0.05, 0.09), 0.45], [rr(0.13, 0.19), 0.2], [rr(0.21, 0.28), 0.08]];
      for (const [o, a] of hits) {
        const at = len(o);
        if (kind === 'hard' || kind === 'metal' || kind === 'grate') {
          // the case rings, the floor answers: concrete is dry and bright, steel plate rings under it, a grate rattles
          modes(x, [[3200 * k, 0.006, 0.18 * a], [5600 * k, 0.004, 0.1 * a]], at, 0.04);
          burst(x, at, kind === 'metal' ? 3500 : 6000, 0.7, 0.0001, 0.001, 0.25 * a);

          if (kind === 'grate') for (let j = 0; j < 4; j++) grain(x, at + len(rr(0, 0.03)), rr(2500, 4500), 0.004, 0.05 * a);
        } else if (kind === 'wood') {
          modes(x, [[rr(900, 1100), 0.008, 0.2 * a], [3000 * k, 0.005, 0.08 * a]], at, 0.04);
          burst(x, at, 2200, 0.8, 0.0002, 0.0015, 0.2 * a);
        } else if (kind === 'water') {
          burst(x, at, 1800, 0.8, 0.0005, 0.01, 0.3); const n = len(0.02), f0 = rr(900, 1500); let ph = 0;
          for (let i = 0; i < n; i++) { const t = i / SR; ph += TAU * f0 * (1 + t * 30) / SR; x[at + i] += Math.sin(ph) * Math.exp(-t / 0.006) * 0.3; }
        } else { // dirt, salt, sand, rubber: a dull tick and a little grit, no ring
          burst(x, at, 1400, 0.8, 0.0003, 0.004, 0.4 * a); modes(x, [[3000 * k, 0.008, 0.05 * a]], at);
          for (let j = 0; j < 6; j++) grain(x, at + len(rr(0, 0.03)), rr(1800, 4500), 0.002, 0.03 * a);
        }
      }
    }, 0.6);
  }
  // a shotgun hull: plastic tube with a brass head, a hollow tock rather than a ring
  function shellOn(kind) {
    return mono(0.35, x => {
      const hits = kind === 'soft' || kind === 'water' ? [[0, 1]] : [[0, 1], [rr(0.06, 0.1), 0.4], [rr(0.15, 0.2), 0.15]];
      for (const [o, a] of hits) {
        const at = len(o);
        if (kind === 'soft' || kind === 'water') { burst(x, at, 900, 0.8, 0.0005, 0.008, 0.5); continue; }
        modes(x, [[rr(700, 900), 0.008, 0.3 * a], [rr(1500, 1800), 0.005, 0.12 * a]], at, 0.05);
        burst(x, at, kind === 'metal' ? 2600 : 1800, 0.8, 0.0002, 0.002, 0.3 * a);
      }
    }, 0.6);
  }
  const BRASSK = { hard: 'hard', metal: 'metal', grate: 'grate', wood: 'wood', water: 'water', soft: 'soft', dirt: 'soft', salt: 'soft' };
  // breath: air only (no voice) shaped by the mouth: a thin rising inhale, a broader falling exhale
  function breath(out) {
    return mono(out ? 0.75 : 0.6, x => {
      const n = x.length, b = noise(n), f = out ? [[650, 1.2, 1], [1250, 2, 0.6], [2500, 2.5, 0.25]] : [[900, 1.5, 0.6], [1900, 2.2, 0.8], [3600, 2.5, 0.35]];
      const y = new Float32Array(n);
      for (const [fc, q, a] of f) add(y, filt(b.slice(), 'bp', fc * rr(0.9, 1.1), q), a);
      const att = out ? 0.08 : 0.18, dec = out ? 0.28 : 0.2;
      for (let i = 0; i < n; i++) { const t = i / SR; x[i] = y[i] * Math.min(1, t / att) * Math.exp(-Math.max(0, t - att) / dec) * (1 + 0.15 * Math.sin(t * 37)); }
      filt(x, 'lp', out ? 3200 : 5200);
    }, 0.6);
  }
  // cloth and kit moving on the body (the chest cam sits right on it): a loop of rustle with crinkles and soft knocks,
  // its level follows how you move and turn
  const clothLoop = () => loop(6, (x, n) => {
    const b = filt(filt(noise(n), 'lp', 2200), 'hp', 250);
    for (let i = 0; i < n; i++) { const t = i / SR; x[i] = b[i] * (0.35 + 0.3 * Math.sin(t * 5.1) * Math.sin(t * 1.7 + 1)); }
    for (let k = 0; k < 160; k++) rustle(x, Math.floor(rnd() * (n - len(0.2))), rr(0.04, 0.16), rr(0.2, 0.7));
    for (let k = 0; k < 40; k++) grain(x, Math.floor(rnd() * (n - len(0.05))), rr(1500, 3800), 0.005, rr(0.03, 0.1));
  });
  // ------------------------------------------------ setup
  // a new map: rooms (sorted small to large, each with its kind of space) and which ambience bed plays
  function setMap(ctx) {
    st.rooms = (ctx.rooms || []).map(r => {
      const v = (r.mx[0] - r.mn[0]) * (r.mx[1] - r.mn[1]) * (r.mx[2] - r.mn[2]);
      return { mn: r.mn, mx: r.mx, name: r.name, v, kind: v < 70 ? 'small' : v < 900 ? 'mid' : 'hall' };
    }).sort((a, b) => a.v - b.v);
    st.kind = (ctx.def && ctx.def.ambience) || 'coast'; st.echoT = 0;
  }
  // the smallest room holding a point, or null outside
  function roomAt(p) {
    for (const r of st.rooms) if (p[0] > r.mn[0] && p[0] < r.mx[0] && p[1] > r.mn[1] - 0.2 && p[1] < r.mx[1] + 0.3 && p[2] > r.mn[2] && p[2] < r.mx[2]) return r;
    return null;
  }
  const envAt = p => { const r = roomAt(p); return r ? r.kind : 'out'; };
  const REV = {}; // per space: { in (send), lp, out } around a convolver
  const TAPS = []; // echo taps: { d (delay), f (low-pass), g, pn, dir }
  const eh = { t: 0, n: [0, 0, 0], b: -1, mat: 0, p: [0, 0, 0] };
  // the mix graph on the current context (the live one, or an offline one for render()); module node variables point at it
  function graph() {
    // mix: effects and ambience -> hearing loss (muffle) -> the cam mic's AGC -> make-up -> sub-sonic cut -> master -> limiter -> soft clip
    const A = CFG.agc, M = CFG.lim;
    agc = ac.createDynamicsCompressor(); agc.threshold.value = A.thr; agc.knee.value = A.knee; agc.ratio.value = A.ratio; agc.attack.value = A.att; agc.release.value = A.rel;
    agcMake = ac.createGain(); agcMake.gain.value = A.make;
    const sub = ac.createBiquadFilter(); sub.type = 'highpass'; sub.frequency.value = 32; sub.Q.value = 0.6;
    limiter = ac.createDynamicsCompressor(); limiter.threshold.value = M.thr; limiter.knee.value = M.knee; limiter.ratio.value = M.ratio; limiter.attack.value = M.att; limiter.release.value = M.rel;
    // soft clipper: straight up to clip, then a tanh knee that never passes 1 (cheap, no oversampling)
    clipper = ac.createWaveShaper(); const cv = new Float32Array(2049), c0 = CFG.clip;
    for (let i = 0; i < cv.length; i++) { const v = i / 1024 - 1, a = Math.abs(v); cv[i] = Math.sign(v) * (a <= c0 ? a : c0 + (1 - c0) * Math.tanh((a - c0) / (1 - c0))); }
    clipper.curve = cv;
    master = ac.createGain(); master.gain.value = VOL.master;
    agc.connect(agcMake); agcMake.connect(sub); sub.connect(master); master.connect(limiter); limiter.connect(clipper); clipper.connect(ac.destination);
    muffle = ac.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = 20000; muffle.Q.value = 0.5; muffle.connect(agc);
    sfxBus = ac.createGain(); sfxBus.gain.value = VOL.sfx; sfxBus.connect(muffle);
    ambBus = ac.createGain(); ambBus.gain.value = 0.82; ambBus.connect(muffle);
    musBus = ac.createGain(); musBus.gain.value = VOL.music; musBus.connect(master);
    // ear ringing: two close tones beating, in your head (after the AGC)
    tinnG = ac.createGain(); tinnG.gain.value = 0; tinnG.connect(master);
    tinnA = ac.createOscillator(); tinnA.frequency.value = 3650; tinnB = ac.createOscillator(); tinnB.frequency.value = 3650 * 1.012;
    const tbg = ac.createGain(); tbg.gain.value = 0.5; tinnA.connect(tinnG); tinnB.connect(tbg); tbg.connect(tinnG); tinnA.start(); tinnB.start();
    // echo taps: one delay line per direction traced from the listener (the walls around you throw your shots back)
    echoIn = ac.createGain();
    for (let i = 0, N = LITE ? CFG.echo.raysLite : CFG.echo.rays; i <= N; i++) {
      const up = i === N, a = i / N * TAU + 0.3;
      const d = ac.createDelay(1.2), f = ac.createBiquadFilter(), g = ac.createGain(), pn = ac.createStereoPanner();
      f.type = 'lowpass'; f.frequency.value = 4000; g.gain.value = 0; d.delayTime.value = 0.05;
      echoIn.connect(d); d.connect(f); f.connect(g); g.connect(pn); pn.connect(sfxBus);
      TAPS.push({ d, f, g, pn, dir: up ? [0, 1, 0] : [Math.cos(a), 0, Math.sin(a)], on: 0 });
    }
    // one reverb per kind of space; a send gates its convolver (idle ones get silence and cost nothing)
    for (const k in SPACE) {
      const c = ac.createConvolver(); c.buffer = BUF['ir_' + k];
      const i = ac.createGain(), f = ac.createBiquadFilter(), o = ac.createGain();
      f.type = 'lowpass'; f.frequency.value = 20000; o.gain.value = k === 'out' ? CFG.wet.out : 0;
      i.connect(c); c.connect(f); f.connect(o); o.connect(sfxBus);
      REV[k] = { in: i, f, o, c };
    }
    // ambience beds
    st.amb = {};
    for (const k of ['wind', 'surf', 'hum', 'rain', 'roof']) {
      const src = ac.createBufferSource(); src.buffer = BUF[k]; src.loop = true;
      const g = ac.createGain(); g.gain.value = 0; const pn = ac.createStereoPanner();
      src.connect(g); g.connect(pn); pn.connect(ambBus); src.start(ac.currentTime + rnd() * 0.5);
      st.amb[k] = { g, pn };
    }
    // cloth and kit on the body, level set every frame from how you move
    { const src = ac.createBufferSource(); src.buffer = BUF.cloth; src.loop = true; clothG = ac.createGain(); clothG.gain.value = 0; src.connect(clothG); clothG.connect(sfxBus); src.start(); }
  }
  // for tests and listening checks: render a scripted scene offline. script(at) schedules everything: at(t, fn) runs fn with
  // the clock held at t seconds (events, listen() and update() calls). Resolves to the rendered AudioBuffer.
  function render(sec, script) {
    if (!ready) return Promise.reject(new Error('audio not ready'));
    const keep = { ac, master, agc, agcMake, limiter, clipper, sfxBus, musBus, ambBus, muffle, tinnA, tinnB, tinnG, clothG, echoIn, taps: TAPS.splice(0), rev: Object.assign({}, REV), st: Object.assign({}, st) };
    const off = new OfflineAudioContext(2, Math.ceil(sec * SR), SR);
    ac = off; st.offline = true; graph(); st.echoT = 0;
    const at = (t, fn) => { Object.defineProperty(off, 'currentTime', { get: () => t, configurable: true }); try { fn(); } finally { delete off.currentTime; } };
    try { script(at); } finally {
      var pr = off.startRendering();
      ({ ac, master, agc, agcMake, limiter, clipper, sfxBus, musBus, ambBus, muffle, tinnA, tinnB, tinnG, clothG, echoIn } = keep);
      TAPS.length = 0; TAPS.push(...keep.taps); for (const k in REV) delete REV[k]; Object.assign(REV, keep.rev);
      Object.assign(st, keep.st); st.offline = false;
    }
    return pr;
  }
  async function init(rooms) {
    if (ready || ac) return;
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return;
    const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
    // phones: a bigger output buffer, so a busy frame cannot starve the sound card (heard as the sound breaking up)
    try { ac = new AC({ latencyHint: coarse ? 'playback' : 'interactive' }); } catch (e) { return; }
    SR = ac.sampleRate; setMap({ rooms: rooms || [] });
    // phones and small CPUs: shorter reverbs and fewer echo taps
    LITE = (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) || ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 8) <= 4;
    const steps = [
      () => { for (const k in GUN) { BUF['gun_' + k] = [gunNear(GUN[k]), gunNear(GUN[k])]; } },
      () => { for (const k in GUN) BUF['far_' + k] = [gunFar(GUN[k])]; BUF.boom = [boomNear()]; BUF.boomFar = [gunFar({ f0: 34, td: 0.4, crack: 0.6, bd: 0.4, body: 1.6 }, 1.8)]; },
      () => { for (const k of ['hard', 'soft', 'metal', 'grate', 'dirt', 'salt', 'water', 'wood']) { BUF['step_' + k] = [0, 1, 2, 3].map(() => stepSound(k)); BUF['imp_' + k] = [0, 1, 2].map(() => impactSound(k)); } BUF.imp_glass = [impactSound('glass'), impactSound('glass')]; BUF.imp_flesh = [0, 1, 2].map(() => impactSound('flesh')); BUF.imp_heavy = [heavyLayer(), heavyLayer()]; },
      () => { for (const k in FOLEY) BUF[k] = [mono(FOLEY[k][0], FOLEY[k][1], 0.8), mono(FOLEY[k][0], FOLEY[k][1], 0.8)]; BUF.whiz = [whiz(), whiz(), whiz()]; BUF.zip = [zip(), zip()]; BUF.crack = [crack(0.00025), crack(0.00035), crack(0.00045)]; BUF.brass = [brass(), brass(), brass(), brass()]; BUF.horn = [horn()]; BUF.gull = [gull(), gull(), gull()]; BUF.freight = [freightHorn(), freightHorn()]; BUF.clank = [clank(), clank(), clank()]; },
      () => {
        for (const k in MECH) BUF['mech_' + k] = [mono(0.25, MECH[k], 0.8), mono(0.25, MECH[k], 0.8)];
        for (const k of ['hard', 'metal', 'grate', 'wood', 'water', 'soft']) { BUF['brass_' + k] = [brassOn(k), brassOn(k), brassOn(k)]; BUF['shell_' + k] = [shellOn(k), shellOn(k)]; }
        BUF.breathIn = [breath(false), breath(false), breath(false)]; BUF.breathOut = [breath(true), breath(true), breath(true)];
      },
      () => {
        BUF.wind = windLoop(); BUF.surf = surfLoop(); BUF.hum = humLoop(); BUF.rain = rainLoop(); BUF.roof = roofLoop(); BUF.cloth = clothLoop();
        // one impulse per kind of space (the convolvers are built with the graph)
        for (const k in SPACE) { const [dec, br, early, sparse, hp] = SPACE[k]; BUF['ir_' + k] = impulse(CFG.irLen[k] * (LITE ? CFG.irLite : 1), dec * (LITE && k !== 'small' ? 0.85 : 1), br, early, sparse, hp); }
      },
    ];
    // recorded impacts last: they replace the synthesized hit confirmations made with the foley
    steps.push(async () => { st.rec = await recorded(); });
    steps.push(async () => { st.recGuns = await recordedGuns(); });
    steps.push(async () => { st.recFoley = await recordedFoley(); });
    for (const s of steps) { await s(); await nextFrame(); }
    graph();
    ready = true;
  }
  function unlock() {
    if (!ac) return;
    if (ac.state !== 'running') ac.resume().catch(() => { });
    unlocked = true;
  }

  // ------------------------------------------------ occlusion
  // loss in dB along a segment through solid boxes, by material and thickness (stops counting at the cap)
  let firstB = -1, firstT = 0; // the first box a lossAlong() segment hit, and where
  function lossAlong(a, b, tail = 0.2) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz);
    if (l <= tail + 0.05) return 0;
    const hits = W.rayAll(a[0], a[1], a[2], dx / l, dy / l, dz / l, l - tail, W.SOLID);
    let db = 0; firstB = -1;
    for (const h of hits) {
      if (h.inside) continue;
      if (firstB < 0) { firstB = h.b; firstT = h.t0; }
      const T = TL[W.MATS[h.mat]] || TL.concrete; db += T[0] + T[1] * Math.max(0, h.t1 - h.t0);
      if (db >= CFG.occl.maxDb) return CFG.occl.maxDb;
    }
    return db;
  }
  // what a wall between you and a sound does: { g, lp }. When the straight path is blocked, paths bent round the first
  // obstacle's edges (its corners, over its top) and over the source (low cover) are tried; a bent path loses less level but
  // more highs the further it bends.
  const OC = { g: 1, lp: 20000, db: 0 }, q1 = [0, 0, 0], C = [];
  function occlusion(p, d, soft, diff) {
    let db = lossAlong(L.p, p), lp = 20000;
    if (db > 0.5) lp = Math.max(300, 6000 * Math.pow(10, -db / 40));
    if (diff && db > CFG.occl.diffDb + 2 && firstB >= 0) {
      const bx = W.box(firstB), m = 0.35, y = (L.p[1] + p[1]) / 2, ux = (p[0] - L.p[0]) / d, uz = (p[2] - L.p[2]) / d;
      C.length = 0;
      if (bx.mx[1] < 14) C.push([L.p[0] + ux * firstT, bx.mx[1] + m, L.p[2] + uz * firstT]); // over the top where the line meets it
      for (const cx of [bx.mn[0] - m, bx.mx[0] + m]) for (const cz of [bx.mn[2] - m, bx.mx[2] + m]) C.push([cx, y, cz]); // round its corners
      C.push([p[0], p[1] + 2.4, p[2]]); // over low cover by the source
      C.push([p[0] - uz * 2.2, p[1], p[2] + ux * 2.2], [p[0] + uz * 2.2, p[1], p[2] - ux * 2.2], [L.p[0] - uz * 1.8, L.p[1], L.p[2] + ux * 1.8], [L.p[0] + uz * 1.8, L.p[1], L.p[2] - ux * 1.8]); // just beside it or you
      for (const c of C) {
        const det = V3.dist(L.p, c) + V3.dist(c, p) - d;
        if (det > 25 || !W.clear(L.p, c, W.SOLID)) continue;
        q1[0] = c[0]; q1[1] = c[1]; q1[2] = c[2];
        if (lossAlong(q1, p) > 0.5) continue;
        const ddb = CFG.occl.diffDb + 2.5 * Math.log2(1 + det);
        if (ddb < db) { db = ddb; lp = 3000 / (1 + det * 0.4); }
      }
    }
    if (soft) { db *= 0.5; lp = Math.max(lp, 900); } // distant shots: the low end carries over roofs
    OC.db = db; OC.g = db > 0.5 ? Math.max(CFG.occl.floor, Math.pow(10, -db / 20)) : 1; OC.lp = lp;
    return OC;
  }
  const panOf = p => { const dx = p[0] - L.p[0], dz = p[2] - L.p[2], l = Math.hypot(dx, dz); return l < 0.3 ? 0 : (dx * L.r[0] + dz * L.r[2]) / l * 0.85; };

  // ------------------------------------------------ playback
  // o: { p (world position; omit for 2D), vol, rate, jit (random rate), delay, pan, panTo + panDur (pan sweep), ref (full-volume
  // distance), max (cut-off), rev (reverb send, to the space the sound is in), echo (echo-tap send), occl (false: none, 'soft':
  // half, for distant shots), diff (try paths round corners), speed (speed-of-sound delay), lp }
  function play(name, o = {}) {
    if (!ready || muted || (ac.state !== 'running' && !st.offline)) return null;
    const list = BUF[name]; if (!list) return null;
    const buf = list[Math.floor(rnd() * list.length)];
    let vol = o.vol === undefined ? 1 : o.vol, pan = o.pan || 0, cut = o.lp || 20000, delay = o.delay || 0, env = L.env, revK = 1;
    if (o.p) {
      const dx = o.p[0] - L.p[0], dy = o.p[1] - L.p[1], dz = o.p[2] - L.p[2], d = Math.hypot(dx, dy, dz);
      const ref = o.ref || 2, max = o.max || 60;
      if (d > max) return null;
      vol *= Math.min(1, ref / Math.max(d, 1e-3)) * (1 - sstep(max * 0.7, max, d));
      if (d > 0.4) {
        const id = 1 / d; pan = (dx * L.r[0] + dz * L.r[2]) * id * 0.85;
        if ((dx * L.f[0] + dz * L.f[2]) * id < -0.25) cut = Math.min(cut, 8000); // behind the head: a little duller
      }
      cut = Math.min(cut, CFG.air / Math.sqrt(Math.max(d, 1)));
      if (o.occl !== false && d > 1.5 && vol > 0.004) {
        const oc = occlusion([o.p[0], o.p[1] + 0.15, o.p[2]], d, o.occl === 'soft', o.diff || vol > 0.3);
        vol *= oc.g; cut = Math.min(cut, oc.lp);
        if (oc.g < 0.9) revK = Math.min(2.5, 1 / Math.sqrt(oc.g)); // what gets through a wall is mostly the room's echo
      }
      env = envAt(o.p);
      if (o.speed) delay += d / 343;
    }
    if (vol < 0.003 || (st.voices > (LITE ? 28 : 56) && vol < 0.2) || st.voices > (LITE ? 48 : 96)) return null;
    const src = ac.createBufferSource(); src.buffer = buf;
    src.playbackRate.value = (o.rate || 1) * (1 + (rnd() - 0.5) * (o.jit === undefined ? 0.06 : o.jit));
    let node = src;
    if (cut < 18000) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = Math.max(250, cut); node.connect(f); node = f; }
    const g = ac.createGain(); g.gain.value = vol; node.connect(g);
    let out = g;
    const t0 = ac.currentTime + delay;
    if (pan || o.panTo !== undefined) {
      const pn = ac.createStereoPanner(); pn.pan.value = clamp(pan, -1, 1);
      if (o.panTo !== undefined) { pn.pan.setValueAtTime(clamp(pan, -1, 1), t0); pn.pan.linearRampToValueAtTime(clamp(o.panTo, -1, 1), t0 + (o.panDur || 0.1)); }
      g.connect(pn); out = pn;
    }
    out.connect(o.bus || sfxBus);
    if (o.rev && REV[env]) { const s = ac.createGain(); s.gain.value = o.rev * revK; g.connect(s); s.connect(REV[env].in); }
    if (o.echo) { const s = ac.createGain(); s.gain.value = o.echo; g.connect(s); s.connect(echoIn); }
    src.start(t0);
    if (!st.offline) { st.voices++; src.onended = () => { st.voices--; }; }
    return { src, g };
  }
  const me = so => so && so === L.so;
  const at = so => so.eye || so.pos;
  // a sound made by a soldier: 2D for the local player, positioned for everyone else
  function soPlay(so, name, vol = 1, o = {}) { return me(so) ? play(name, Object.assign({ vol: vol * 0.75 }, o)) : play(name, Object.assign({ p: at(so), vol, ref: 2, max: 30 }, o)); }

  // ------------------------------------------------ events
  // sounds of the world are held back during a killcam (which stages its own); match-wide cues and settling objects are not
  const onShow = (t, f) => EV.on(t, f, true);
  // ear ringing and dulled hearing: k (0..1+) ringing, m (0..1) muffle; a new ring picks a new pitch
  function ring(k, m) {
    if (!ready) return;
    if (k > st.tinn + 0.05) { const t = ac.currentTime, f = rr(3300, 5200); tinnA.frequency.setValueAtTime(f, t); tinnB.frequency.setValueAtTime(f * rr(1.008, 1.016), t); }
    st.tinn = Math.max(st.tinn, k); st.muffle = Math.max(st.muffle, m);
  }
  // rounds big enough to ring the ears when fired in a room
  const LOUD = { ak: 0.7, sniper: 1, sg: 0.9, revolver: 0.8, dmr: 0.8, br: 0.7, lmg: 0.5, ar: 0.4, burst: 0.4, pistol: 0.35, smg: 0.3, pdw: 0.3 };
  onShow('fire', e => {
    const cls = e.s.snd, k = 'gun_' + cls;
    if (me(e.so)) {
      const inside = L.env !== 'out';
      play(k, { vol: 0.8, rev: inside ? 0.5 : 0.32, echo: inside ? 0 : 0.8, jit: 0.04 });
      if (!st.recGuns) play('mech_' + cls, { vol: 0.3, delay: 0.003, jit: 0.05 });
      // indoors the report dulls your hearing a little (no ringing tone: that is kept for explosions)
      if (inside) ring(0, (L.env === 'small' ? 0.1 : L.env === 'mid' ? 0.05 : 0.025) * (LOUD[cls] || 0.4));
      return;
    }
    const d = V3.dist(e.muzzle, L.p);
    // near: the full report with its crack, fading into the far report (a dull thump and the echoes) with distance
    if (d < 90) play(k, { p: e.muzzle, vol: 0.95 * (1 - 0.6 * sstep(25, 90, d)), ref: 7, max: 150, rev: 0.45, echo: 0.45, speed: true, diff: true });
    if (d > 22) play('far_' + cls, { p: e.muzzle, vol: 0.85 * sstep(22, 70, d), ref: 45, max: 450, rev: 0.25, echo: 0.3, speed: true, occl: 'soft' });
    if (d < 3 && L.so && L.so.alive && W.clear(L.p, e.muzzle, W.SOLID)) ring(0, 0.1);
  });
  // supersonic rounds crack as they pass (before the report of a distant shooter arrives); slower ones only whirr
  const SUPER = { ak: 1.05, ar: 1, br: 1.1, dmr: 1.1, lmg: 1, burst: 1, sniper: 1.25, pdw: 0.8, smg: 0.35, pistol: 0.3, revolver: 0.45, sg: 0 };
  onShow('whiz', e => {
    const so = L.so; if (!so || !so.alive || e.so === so) return;
    const o = e.o, dv = e.d, eye = L.p;
    const t = clamp((eye[0] - o[0]) * dv[0] + (eye[1] - o[1]) * dv[1] + (eye[2] - o[2]) * dv[2], 0, e.len);
    if (t < 2) return;
    const c = [o[0] + dv[0] * t, o[1] + dv[1] * t, o[2] + dv[2] * t], dist = V3.dist(c, eye);
    if (dist > CFG.crack.range || (t >= e.len - 0.01 && dist > 2)) return; // stopped short of you
    const cls = e.so && e.so.w ? e.so.w.s.snd : 'ar', sup = SUPER[cls] === undefined ? 1 : SUPER[cls], at = t / CFG.crack.v;
    const a = [c[0] - dv[0] * 5, 0, c[2] - dv[2] * 5], b = [c[0] + dv[0] * 5, 0, c[2] + dv[2] * 5], p0 = panOf(a), p1 = panOf(b);
    if (sup > 0) play('crack', { vol: sup * clamp(2.2 / (dist + 0.6), 0.06, 1), delay: at, pan: p0, panTo: p1, panDur: 0.04, jit: 0.1, rev: 0.2, echo: 0.5 });
    if (dist < CFG.crack.whiz) play(sup > 0.5 ? 'whiz' : 'zip', { vol: clamp(1.2 - dist / 3.5, 0.15, 1) * (sup > 0.5 ? 0.55 : 0.85), delay: at + 0.002, pan: p0, panTo: p1, panDur: 0.14 });
  });
  // reloads: how heavy each weapon's parts sound (playback rate of the shared foley)
  const RLR = { ak: 0.9, pistol: 1.22, revolver: 1.08, smg: 1.1, pdw: 1.12, ar: 1, burst: 1, br: 0.94, dmr: 0.95, lmg: 0.86, sniper: 0.92, sg: 1 };
  const rlr = e => RLR[e.s ? e.s.snd : e.so && e.so.w ? e.so.w.s.snd : 'ar'] || 1;
  onShow('dry', e => soPlay(e.so, 'dry', 0.6));
  onShow('reload', e => {
    const r = rlr(e);
    soPlay(e.so, 'rlStart', 0.5, { rate: r });
    if (!e.s.shell && e.s.snd !== 'revolver') soPlay(e.so, 'pouch', 0.45, { rate: r, delay: (e.empty ? e.s.rle : e.s.rl) * 0.34 });
  });
  const own = (n, c) => BUF[n + '_' + c] ? n + '_' + c : n; // a weapon's own recording when there is one
  onShow('magOut', e => soPlay(e.so, e.s.snd === 'lmg' ? 'coverOpen' : e.s.snd === 'revolver' ? 'cylOut' : own('magOut', e.s.snd), 0.75, { rate: e.s.snd === 'ak' ? 1 : rlr(e) }));
  onShow('magIn', e => {
    const c = e.s.snd, r = rlr(e);
    soPlay(e.so, c === 'lmg' ? 'coverShut' : c === 'revolver' ? 'cylIn' : own('magIn', c), 0.85, { rate: c === 'ak' ? 1 : r });
    if (c !== 'lmg' && c !== 'revolver') soPlay(e.so, 'magTap', 0.5, { rate: r, delay: 0.1 });
  });
  onShow('bolt', e => soPlay(e.so, e.s.snd === 'pistol' ? 'slideRel' : own('bolt', e.s.snd), 0.8, { rate: e.s.snd === 'pistol' || e.s.snd === 'ak' ? 1 : rlr(e) }));
  onShow('shellIn', e => soPlay(e.so, 'shellIn', 0.7));
  onShow('pump', e => soPlay(e.so, e.so.w && e.so.w.s.cycle === 'bolt' ? 'boltAct' : 'pump', 0.8, { delay: e.delay || 0 }));
  onShow('holster', e => soPlay(e.so, 'holster', 0.5));
  onShow('equip', e => soPlay(e.so, 'equip', 0.6));
  onShow('pin', e => soPlay(e.so, 'pin', 0.7, { max: 20 }));
  onShow('nadeThrow', e => soPlay(e.so, 'throw', 0.7));
  onShow('nadeBounce', e => play('nadeBounce', { p: e.g.p, vol: clamp(e.sp / 8, 0.15, 1), ref: 2, max: 25, rev: 0.15 }));
  onShow('explode', e => {
    const d = V3.dist(e.p, L.p);
    // a blast is a big source: its low end wraps round cover (soft occlusion), and close up it drives everything into the limiter
    if (d < 60) play('boom', { p: e.p, vol: 1.5, ref: 9, max: 140, rev: 0.6, echo: 0.8, speed: true, jit: 0.1, occl: 'soft' });
    if (d > 25) play('boomFar', { p: e.p, vol: 0.9 * sstep(25, 60, d), ref: 50, max: 500, rev: 0.3, echo: 0.5, speed: true, occl: 'soft' });
    if (d < 12 && L.so && L.so.alive) ring((1 - d / 12) * 1.2, 1 - d / 14);
  });
  onShow('step', e => {
    const kind = e.water > 0.12 ? 'water' : (STEPM[W.MATS[e.mat]] || 'hard'), loud = e.loud;
    if (me(e.so)) {
      // the cam sits on your chest: your own steps come with the thump through the body and the kit bouncing on the vest
      st.foot = -st.foot;
      const run = loud > 0.9 && BUF['step_' + kind + '_run'] ? '_run' : '';
      // recorded boots are dry and short: no room wash and no synthetic kit rustle on top (together they read as a splash)
      play('step_' + kind + run, { vol: (0.11 + loud * 0.11) * (st.recSteps ? 1.2 : 1), pan: 0.1 * st.foot, rate: st.recSteps ? 1 : loud > 0.9 ? 0.95 : loud < 0.3 ? 1.06 : 1, jit: 0.06, rev: st.recSteps ? 0 : 0.08 });
      if (!st.recSteps && loud > 0.3) play('gearStep', { vol: 0.02 + loud * loud * 0.1, delay: rr(0.02, 0.05), jit: 0.12 });
      if (!st.recSteps && loud > 0.9 && rnd() < 0.5 && kind !== 'water') play(kind === 'dirt' || kind === 'salt' ? 'scuff_dirt' : kind === 'metal' || kind === 'grate' ? 'scuff_metal' : 'scuff_hard', { vol: 0.07, delay: 0.03 });
    } else play('step_' + kind + (loud > 0.9 && BUF['step_' + kind + '_run'] ? '_run' : ''), { p: e.so.pos, vol: 0.25 + loud * 0.75, ref: 2.5, max: 32, rev: 0.06, jit: 0.08 });
  });
  // jumping and landing are boots on the ground, so they use the same recordings as the footsteps on that surface: a jump is
  // one hard push-off (a run step, a touch lower), a landing is both boots arriving a few hundredths of a second apart, heavier
  // the harder the fall, with the weight thumping through the chest mount and the kit settling. The synthesized versions
  // remain only for a browser that cannot decode the recordings.
  const footKind = (so, mat) => (so.body && so.body.water > 0.12) ? 'water' : (STEPM[W.MATS[mat]] || 'hard');
  const footRec = kind => 'step_' + kind + (BUF['step_' + kind + '_run'] ? '_run' : '');
  onShow('land', e => {
    const k = clamp(e.v / 8, 0.3, 1);
    if (!st.recSteps) { soPlay(e.so, 'land', k, { rev: 0.1 }); return; }
    const name = footRec(footKind(e.so, e.mat)), gap = rr(0.03, 0.06);
    soPlay(e.so, name, 0.45 + k * 0.45, { rate: 0.9 - k * 0.06, jit: 0.04 });
    soPlay(e.so, name, 0.3 + k * 0.35, { rate: 0.94 - k * 0.06, jit: 0.04, delay: gap });
    if (me(e.so)) play('landBody', { vol: 0.25 + k * 0.45, delay: gap * 0.5 });
    soPlay(e.so, 'kitSettle', 0.18 + k * 0.2, { delay: gap + 0.01 });
  });
  onShow('jump', e => {
    if (!st.recSteps) { soPlay(e.so, 'jump', 0.6); return; }
    soPlay(e.so, footRec(footKind(e.so, e.so.body && e.so.body.gmat)), 0.55, { rate: 0.93, jit: 0.04 });
    soPlay(e.so, 'kitSettle', 0.12, { delay: 0.05 });
  });
  onShow('slide', e => soPlay(e.so, 'slide', 0.8));
  onShow('mantle', e => soPlay(e.so, 'mantle', 0.7));
  onShow('impact', e => {
    if (st.impN > 24) return;
    const m = W.MATS[e.mat], d = V3.dist(e.p, L.p);
    // your own rounds stay audible further out (feedback on where they land); everyone else's fade like real ones
    const mine = !!(e.by && e.by === L.so), far = mine ? 90 : 40, ref = mine ? 9 : 3;
    if (d > far || e.exit) return;
    st.impN++;
    const kind = m === 'glass' ? 'glass' : m === 'flesh' ? 'flesh' : (STEPM[m] || 'hard');
    // each weapon class hits with its own weight: louder and deeper for big rounds, lighter and sharper for pistols,
    // quieter per pellet for shotguns
    const c = CAL[e.snd] || CAL.ar, base = kind === 'flesh' ? 0.9 : 0.75;
    // recorded clips by the round's weight (light, rifle, big), falling back to the nearest weight, then to synthesis
    const w = c[3], name = ['imp_' + kind + '_' + w, 'imp_' + kind + '_m', 'imp_' + kind + '_l', 'imp_' + kind + '_h', 'imp_' + kind].find(k => BUF[k]);
    play(name, { p: e.p, vol: base * c[0] * (mine ? 1.15 : 1), rate: name !== 'imp_' + kind ? 1 + (c[1] - 1) * 0.5 : c[1], ref, max: far, rev: 0.15 });
    if (c[2] && kind !== 'water') play('imp_heavy', { p: e.p, vol: 0.6 * c[2], ref: ref + 1, max: far + 10, rev: 0.25, occl: false });
  });
  // [volume, playback rate, heavy layer, recorded weight]
  const CAL = { ak: [1.12, 0.93, 0.45, 'h'], pistol: [0.8, 1.12, 0, 'l'], pdw: [0.75, 1.15, 0, 'l'], smg: [0.78, 1.1, 0, 'l'], ar: [1, 1, 0, 'm'], burst: [1, 1.02, 0, 'm'], lmg: [1.05, 0.95, 0.3, 'm'], br: [1.1, 0.94, 0.4, 'h'], dmr: [1.2, 0.9, 0.6, 'h'], revolver: [1.15, 0.92, 0.5, 'h'], sniper: [1.35, 0.82, 1, 'h'], sg: [0.5, 1.06, 0, 'l'] };
  onShow('hit', e => {
    if (me(e.a) && e.v !== e.a) play(e.info.zone === 'head' ? 'hitHead' : 'hit', { vol: e.info.zone === 'head' ? 0.65 : 0.5, jit: 0.02, rate: e.info.zone === 'head' && st.recFoley ? 1.18 : 1 });
    if (me(e.v)) { play('hurt', { vol: clamp(e.dmg / 50, 0.35, 1) }); st.muffle = Math.max(st.muffle, clamp(e.dmg / 120, 0.1, 0.6)); }
  });
  onShow('kill', e => { if (me(e.a) && e.enemy) setTimeout(() => play('kill', { vol: 0.6, jit: 0 }), 60); });
  EV.on('zone', e => { const P = MT.player; if (!P || !L.so) return; if (e.kind === 'cap') play(e.team === P.team ? 'zoneUp' : 'zoneDown', { vol: 0.42, jit: 0 }); else if (e.team === P.team) play('zoneDown', { vol: 0.28, jit: 0 }); });
  EV.on('objBounce', e => {
    const o = e.o; if (!o.snd) return;
    // spent cases ring, tock or just tick by what they land on, and keep bouncing a little on hard floors
    if (o.snd === 'brass' || o.snd === 'shellCase') {
      if (o.bounces > 2) return;
      const kind = BRASSK[STEPM[W.MATS[e.mat]] || 'hard'] || 'hard', name = (o.snd === 'brass' ? 'brass_' : 'shell_') + kind;
      // the recorded cases already bounce in the recording: sound the first touch only
      if (o.bounces && st.recFoley && o.snd === 'brass' && ['hard', 'metal', 'grate', 'wood'].includes(kind)) return;
      play(BUF[name] ? name : o.snd, { p: o.p, vol: clamp(e.sp / 4, 0.12, 0.75) * (o.bounces ? 0.5 : 1), ref: 1.5, max: 14, rev: 0.1, occl: false, jit: 0.12 });
      return;
    }
    if (o.bounces > 1) return;
    play(o.snd, { p: o.p, vol: clamp(e.sp / 4, 0.15, 0.8), ref: 1.5, max: 14, rev: 0.12 });
  });
  EV.on('spawn', e => { if (me(e.so)) play('radio', { vol: 0.35 }); });

  // ------------------------------------------------ listener, ambience and per-frame mixing
  function listen(eye, yaw, so) {
    V3.copy(L.p, eye); L.so = so || null; L.yaw = yaw;
    L.f[0] = -Math.sin(yaw); L.f[2] = -Math.cos(yaw); L.r[0] = Math.cos(yaw); L.r[2] = -Math.sin(yaw);
    const r = roomAt(eye);
    L.inside = r ? 1 : 0; L.hall = r && /hall|control|pump|shed|signal/.test(r.name || '') ? 1 : 0; L.env = r ? r.kind : 'out';
  }
  // trace the echo taps: one ray per direction (and one up) to the nearest wall; delay, level and dullness follow its distance
  // and what it is made of; sounds sent to the echo bus come back off those walls
  function echoScan() {
    const t = ac.currentTime, E = CFG.echo, built = W.count > 0;
    for (const T of TAPS) {
      const hitT = built ? W.ray(L.p[0], L.p[1], L.p[2], T.dir[0], T.dir[1], T.dir[2], E.max, W.SOLID, eh) : -1;
      if (hitT < E.near) { T.g.gain.setTargetAtTime(0, t, 0.1); T.on = 0; continue; }
      const m = W.MATS[eh.mat], path = 2 * hitT;
      const g = (REFL[m] === undefined ? 0.7 : REFL[m]) * E.g0 / (1 + hitT / E.d0);
      T.g.gain.setTargetAtTime(g, t, 0.12);
      T.d.delayTime.setTargetAtTime(Math.min(1.15, path / 343), t, T.on ? 0.15 : 0.01);
      T.f.frequency.setTargetAtTime(Math.min(m === 'metal' ? 9000 : 5500, CFG.air / Math.sqrt(path)), t, 0.1);
      T.on = 1;
    }
  }
  let musicOn = false, musT = 0, musBar = 0;
  function update(dt, inMatch) {
    if (!ready || (ac.state !== 'running' && !st.offline)) return;
    const t = ac.currentTime, so = L.so;
    st.impN = Math.max(0, st.impN - dt * 40);
    // reverb: each space's at full level while you are in it, heard through openings from elsewhere
    for (const k in REV) {
      const R = REV[k], same = k === L.env, lk = same ? null : k === 'out' ? CFG.leak.outIn : L.env === 'out' ? CFG.leak.inOut : CFG.leak.inIn;
      R.o.gain.setTargetAtTime(CFG.wet[k] * (same ? 1 : lk[0]), t, 0.12);
      R.f.frequency.setTargetAtTime(same ? 20000 : lk[1], t, 0.12);
    }
    // echo taps: re-traced a few times a second, panned every frame as you turn
    st.echoT -= dt; if (st.echoT <= 0) { st.echoT = CFG.echo.every; echoScan(); }
    for (const T of TAPS) if (T.on) T.pn.pan.setTargetAtTime(T.dir[1] ? 0 : (T.dir[0] * L.r[0] + T.dir[2] * L.r[2]) * 0.85, t, 0.04);
    // muffled hearing after a blast or heavy damage, with a ringing tone that fades slowly
    st.muffle = Math.max(0, st.muffle - dt * 0.35); st.tinn = Math.max(0, st.tinn - dt * (0.1 + 0.2 * st.tinn));
    muffle.frequency.setTargetAtTime(20000 * Math.pow(0.035, Math.min(1, st.muffle)), t, 0.03);
    tinnG.gain.setTargetAtTime(0, t, 0.05); // no ear-ringing tone: only the muffle stays after a blast
    // ambience: wind outside, surf from the sea to the north (coast) or drizzle and a distant town (rain), hum in the halls
    const A = st.amb, coast = st.kind !== 'rain';
    const out = inMatch ? 1 - L.inside * 0.7 : 0.35;
    A.wind.g.gain.setTargetAtTime((coast ? 0.16 : 0.07) * out, t, 0.3);
    const seaK = coast ? clamp(1 - (L.p[2] + 34) / 70, 0.12, 1) : 0;
    A.surf.g.gain.setTargetAtTime(0.2 * seaK * out, t, 0.3); A.surf.pn.pan.setTargetAtTime(clamp(-L.r[2] * 0.6, -0.8, 0.8), t, 0.1);
    A.rain.g.gain.setTargetAtTime(coast ? 0 : 0.2 * (inMatch ? 1 - L.inside * 0.85 : 0.5), t, 0.3);
    A.roof.g.gain.setTargetAtTime(coast || !inMatch ? 0 : 0.16 * L.inside, t, 0.3);
    A.hum.g.gain.setTargetAtTime(0, t, 0.4); // hall hum removed (a steady tone)
    // your own body: cloth and kit as you move and turn, rustles on aiming and crouching, breathing after a sprint
    let dy = L.yaw - (st.lastYaw === undefined ? L.yaw : st.lastYaw); dy = Math.atan2(Math.sin(dy), Math.cos(dy)); st.lastYaw = L.yaw;
    st.turn = damp(st.turn, dt > 0 ? Math.abs(dy) / dt : 0, 10, dt);
    const alive = inMatch && so && so.alive;
    if (alive) {
      const spd = Math.hypot(so.vel[0], so.vel[2]);
      clothG.gain.setTargetAtTime(0, t, 0.08); // cloth rustle removed
      const ads = so.ads > 0.5, cr = so.crouch > 0.5;
      
      
      st.wasAds = ads; st.wasCr = cr;
      st.exert = so.sprint > 0.5 && spd > 3 ? Math.min(1, st.exert + dt * CFG.breath.up) : Math.max(0, st.exert - dt * CFG.breath.down);
      const k = Math.max(st.exert, so.hp < 40 ? (40 - so.hp) / 40 * 0.7 : 0);
      st.breathT -= dt;
      if (false && k > 0.18 && st.breathT < 0) {
        const per = lerp(3.4, 1.15, k); st.breathT = per * rr(0.9, 1.1);
        play('breathIn', { vol: 0.04 + 0.14 * k, jit: 0.08 }); play('breathOut', { vol: 0.05 + 0.16 * k, delay: per * 0.42, jit: 0.08 });
      }
    } else { clothG.gain.setTargetAtTime(0, t, 0.1); st.exert = 0; st.wasAds = st.wasCr = undefined; }
    if (inMatch) {
      st.gullT -= dt;
      // (sea gull calls removed: their synthesized cries read as a bird noise inside the hall)
      if (false && st.gullT < 0 && !coast) {
        st.gullT = rr(10, 26);
        if (rnd() < 0.3) play('freight', { p: [rr(-120, 120), 6, rr(60, 140) * (rnd() < 0.5 ? -1 : 1)], vol: 0.6, ref: 60, max: 400, occl: false, jit: 0.03 });
        else play('clank', { p: [rr(-90, 90), 1, rr(-80, 80)], vol: 0.45, ref: 25, max: 200, occl: 'soft', rev: 0.2, jit: 0.1 });
      }
      // heartbeat when badly hurt
      if (false && so && so.alive && so.hp < 35) { st.heartT -= dt; if (st.heartT < 0) { st.heartT = 0.75 + so.hp / 60; play('heart', { vol: 0.5 * (1 - so.hp / 40) + 0.2 }); } }
    }
    // menu music: a slow generative loop
    if (musicOn) { musT -= dt; if (musT < 0.4) scheduleBar(); }
  }

  // ------------------------------------------------ music (menus and the end screen)
  // A minor-key loop of pads, a pulse bass, plucks and soft drums, scheduled one bar ahead.
  const PROG = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 55, 60, 64], [55, 59, 62, 67], [57, 60, 64, 69], [50, 57, 60, 65], [53, 57, 60, 64], [52, 56, 59, 64]];
  const BPM = 84, BEAT = 60 / BPM, BAR = BEAT * 4;
  let barAt = 0;
  const hz = m => 440 * Math.pow(2, (m - 69) / 12);
  function note(type, f, t0, d, vol, cut, att = 0.01, rel = 0.3) {
    const o = ac.createOscillator(); o.type = type; o.frequency.value = f;
    const g = ac.createGain(); g.gain.value = 0;
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + att); g.gain.setTargetAtTime(0, t0 + Math.max(att, d - rel), rel / 3);
    let n = o;
    if (cut) { const f2 = ac.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = cut; o.connect(f2); n = f2; }
    n.connect(g); g.connect(musBus); o.start(t0); o.stop(t0 + d + rel * 2);
  }
  function scheduleBar() {
    const now = ac.currentTime;
    if (barAt < now) barAt = now + 0.1;
    const ch = PROG[musBar % PROG.length], t0 = barAt;
    for (const m of ch) { note('sawtooth', hz(m - 12) * 1.002, t0, BAR, 0.018, 900, 1.2, 1.4); note('sawtooth', hz(m - 12) * 0.998, t0, BAR, 0.018, 700, 1.2, 1.4); }
    for (let b = 0; b < 8; b++) note('sine', hz(ch[0] - 24), t0 + b * BEAT / 2, BEAT * 0.45, b % 2 ? 0.05 : 0.08, 0, 0.01, 0.12);
    const rp = RNG(musBar * 31 + 7).f;
    for (let b = 0; b < 8; b++) if (rp() < 0.45) note('triangle', hz(ch[Math.floor(rp() * 4)] + 12), t0 + b * BEAT / 2, 0.5, 0.035, 3000, 0.005, 0.4);
    if (musBar % 8 >= 2) for (let b = 0; b < 4; b++) { // kick on 1 and 3, ticks on the off-beats
      if (b % 2 === 0) { const o = ac.createOscillator(), g = ac.createGain(), tt = t0 + b * BEAT; o.frequency.setValueAtTime(110, tt); o.frequency.exponentialRampToValueAtTime(42, tt + 0.18); g.gain.setValueAtTime(0.12, tt); g.gain.exponentialRampToValueAtTime(0.001, tt + 0.3); o.connect(g); g.connect(musBus); o.start(tt); o.stop(tt + 0.32); }
      const s = ac.createBufferSource(); s.buffer = BUF.brass[0]; s.playbackRate.value = 1.6; const g2 = ac.createGain(); g2.gain.value = 0.05; s.connect(g2); g2.connect(musBus); s.start(t0 + b * BEAT + BEAT / 2);
    }
    barAt += BAR; musBar++; musT = barAt - now - 0.05;
  }
  function music(on) {
    if (!ready) return;
    if (on && !musicOn) { musicOn = true; musT = 0; barAt = 0; musBus.gain.setTargetAtTime(VOL.music, ac.currentTime, 0.5); }
    else if (!on && musicOn) { musicOn = false; musBus.gain.setTargetAtTime(0, ac.currentTime, 0.6); }
  }
  function setVol(m, s, mu) {
    if (m !== undefined) VOL.master = m; if (s !== undefined) VOL.sfx = s; if (mu !== undefined) VOL.music = mu;
    if (!ac) return;
    master.gain.setTargetAtTime(muted ? 0 : VOL.master, ac.currentTime, 0.05); sfxBus.gain.setTargetAtTime(VOL.sfx * duckK, ac.currentTime, 0.05);
    if (musicOn) musBus.gain.setTargetAtTime(VOL.music, ac.currentTime, 0.05);
  }
  // quieter effects behind the menus
  let duckK = 1;
  function duck(k) { duckK = k; if (ac) sfxBus.gain.setTargetAtTime(VOL.sfx * k, ac.currentTime, 0.3); }
  function ui(name) { play(name === 'hover' ? 'uiHover' : 'ui', { vol: 0.4, jit: 0.02 }); }
  return { setMap,
    init, unlock, play, listen, update, render, music, setVol, ui, duck, VOL, L, st, BUF, CFG,
    // for tests: what a wall between the listener and p does, the space at p, and the echo taps as traced
    occ: p => Object.assign({}, occlusion(p, Math.max(0.01, V3.dist(p, L.p)), false, true)), envAt, irs: () => Object.fromEntries(Object.entries(REV).map(([k, R]) => [k, R.c.buffer])), rev: () => Object.fromEntries(Object.entries(REV).map(([k, R]) => [k, [+R.o.gain.value.toFixed(3), Math.round(R.f.frequency.value)]])), taps: () => TAPS.map(T => ({ on: T.on, g: +T.g.gain.value.toFixed(3), d: +T.d.delayTime.value.toFixed(3), lp: Math.round(T.f.frequency.value) })),
    get ready() { return ready; }, get ctx() { return ac; }, get unlocked() { return unlocked; },
    set muted(v) { muted = !!v; if (master) master.gain.setTargetAtTime(v ? 0 : VOL.master, ac.currentTime, 0.05); }, get muted() { return muted; },
  };
})();
