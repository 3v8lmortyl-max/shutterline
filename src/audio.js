// ---------- audio: synthesized gunshots, foley, impacts, explosions, ambience and music; distance, panning, occlusion, room reverb ----------
// Every sound is generated from noise, filters and damped sine modes when the game loads. Simulation events (EV) trigger them.
const AU = (() => {
  let ac = null, SR = 48000, ready = false, unlocked = false, muted = false;
  let master, comp, sfxBus, musBus, ambBus, muffle, revSend, revInG, revOutG, tinn, tinnG;
  const BUF = {};
  const L = { p: [0, 1.6, 0], f: [0, 0, -1], r: [1, 0, 0], inside: 0, hall: 0, so: null };
  const VOL = { master: 0.85, sfx: 1, music: 0.45 };
  const st = { voices: 0, muffle: 0, tinn: 0, heartT: 0, gullT: 6, impN: 0, impT: 0, mus: null, rooms: [] };
  const rnd = RNG(777).f, rr = (a, b) => a + (b - a) * rnd();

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
  // damped sine modes: [[freq, decay (s), amp]]
  function modes(x, list, off = 0, jit = 0) {
    for (const [f0, d, a] of list) {
      const f = f0 * (1 + (rnd() - 0.5) * jit), n = Math.min(x.length - off, len(d * 7)), w = TAU * f / SR, ph = rnd() * TAU;
      for (let i = 0; i < n; i++) x[off + i] += Math.sin(ph + w * i) * Math.exp(-i / SR / d) * a;
    }
    return x;
  }
  // a tiny ringing grain (grit, debris, brass)
  function grain(x, off, f, d, a) {
    const n = Math.min(x.length - off, len(d * 6)), w = TAU * f / SR;
    for (let i = 0; i < n; i++) x[off + i] += Math.sin(w * i) * Math.exp(-i / SR / d) * a * (0.6 + rnd() * 0.8);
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
        x.set(s); modes(x, g.mech, len(0.004), 0.05);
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
  function whiz() {
    return mono(0.3, x => {
      burst(x, 0, 5200, 0.6, 0.0001, 0.0015, 0.9); // supersonic snap
      const n = len(0.22), b = filt(noise(n), 'bp', t => 900 + 2600 * Math.exp(-t / 0.05), 2.2);
      for (let i = 0; i < n; i++) { const t = i / SR; x[i + len(0.004)] += b[i] * Math.min(1, t / 0.015) * Math.exp(-t / 0.05) * 1.6; }
    }, 0.7);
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
    hitHead: [0.3, x => { burst(x, 0, 5200, 0.9, 0.0001, 0.0012, 0.7); modes(x, [[rr(3050, 3250), 0.035, 0.5], [rr(4380, 4520), 0.022, 0.32], [rr(6750, 7000), 0.014, 0.2], [rr(9100, 9400), 0.008, 0.1]], 0, 0.02); thud(x, 0, 200, 0.01, 0.35, 80); }],
    kill: [0.3, x => { modes(x, [[1900, 0.03, 0.7], [3800, 0.015, 0.25]]); modes(x, [[2500, 0.05, 0.8], [5000, 0.02, 0.3]], len(0.07)); thud(x, 0, 90, 0.05, 0.5); }],
    radio: [0.32, x => { click(x, 0, 2500, 0.5); burst(x, len(0.01), 1800, 0.9, 0.003, 0.2, 0.45, 0.22); click(x, len(0.24), 2200, 0.5); }],
    ui: [0.06, x => { modes(x, [[1800, 0.008, 0.7], [3600, 0.005, 0.2]]); }],
    // zone control cues: a rising pair when your team takes a zone, a falling pair when one is taken from you
    zoneUp: [0.7, x => { modes(x, [[880, 0.16, 0.45], [1760, 0.05, 0.12]]); modes(x, [[1318, 0.24, 0.5], [2636, 0.06, 0.12]], len(0.15)); }],
    zoneDown: [0.7, x => { modes(x, [[1046, 0.16, 0.45], [2092, 0.05, 0.12]]); modes(x, [[698, 0.26, 0.5], [1396, 0.06, 0.12]], len(0.15)); }],
    uiHover: [0.04, x => { modes(x, [[2600, 0.004, 0.4]]); }],
  };
  function brass() { return mono(0.3, x => { const k = rr(0.85, 1.2); modes(x, [[3200 * k, 0.12, 0.3], [5600 * k, 0.08, 0.2], [8400 * k, 0.05, 0.15], [1500 * k, 0.03, 0.1]]); burst(x, 0, 6000, 0.7, 0.0001, 0.001, 0.25); }, 0.5); }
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
    for (let k = 0; k < 900; k++) {
      const o = Math.floor(rnd() * (n - 400)), f = rr(1800, 6500), a = rr(0.05, 0.35) * (rnd() < 0.1 ? 2.2 : 1);
      for (let i = 0; i < 300; i++) x[o + i] += Math.sin(TAU * f * i / SR) * a * Math.exp(-i / rr(20, 60));
    }
  });
  // the same rain drumming on a roof overhead: duller and closer
  const roofLoop = () => loop(7, (x, n) => {
    const b = filt(brown(n), 'lp', 700);
    for (let i = 0; i < n; i++) x[i] = b[i] * 0.9;
    for (let k = 0; k < 2600; k++) {
      const o = Math.floor(rnd() * (n - 600)), f = rr(300, 1400), a = rr(0.04, 0.2);
      for (let i = 0; i < 500; i++) x[o + i] += Math.sin(TAU * f * i / SR) * a * Math.exp(-i / rr(40, 110));
    }
  });
  const humLoop = () => loop(4, (x, n) => {
    const b = filt(noise(n), 'bp', 240, 3);
    for (let i = 0; i < n; i++) { const t = i / SR; x[i] = Math.sin(TAU * 50 * t) * 0.5 + Math.sin(TAU * 100 * t) * 0.3 + Math.sin(TAU * 150 * t) * 0.12 + b[i] * 0.3; }
  });
  // reverb impulse: diffuse decay plus a few discrete early echoes
  function impulse(s, decay, bright, early) {
    const n = len(s), out = [];
    for (let ch = 0; ch < 2; ch++) {
      const x = filt(noise(n), 'lp', t => bright * Math.exp(-t / (s * 0.5)) + 300);
      for (let i = 0; i < n; i++) { const t = i / SR; x[i] *= Math.exp(-t / decay) * Math.min(1, t / 0.008); }
      for (const [d, a] of early) { const o = len(d + (ch ? 0.004 : 0)); for (let i = 0; i < 96 && o + i < n; i++) x[o + i] += (rnd() * 2 - 1) * a * Math.exp(-i / 16); }
      out.push(x);
    }
    peak(out, 0.5); return mk(out);
  }

  // ------------------------------------------------ setup
  // a new map: rooms for reverb and which ambience bed plays
  function setMap(ctx) { st.rooms = ctx.rooms || []; st.kind = (ctx.def && ctx.def.ambience) || 'coast'; }
  async function init(rooms) {
    if (ready || ac) return;
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return;
    try { ac = new AC({ latencyHint: 'interactive' }); } catch (e) { return; }
    SR = ac.sampleRate; st.rooms = rooms || [];
    comp = ac.createDynamicsCompressor(); comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 5; comp.attack.value = 0.002; comp.release.value = 0.18;
    master = ac.createGain(); master.gain.value = VOL.master; master.connect(comp); comp.connect(ac.destination);
    muffle = ac.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = 20000; muffle.Q.value = 0.5; muffle.connect(master);
    sfxBus = ac.createGain(); sfxBus.gain.value = VOL.sfx; sfxBus.connect(muffle);
    ambBus = ac.createGain(); ambBus.gain.value = 0.9; ambBus.connect(muffle);
    musBus = ac.createGain(); musBus.gain.value = VOL.music; musBus.connect(master);
    tinn = ac.createOscillator(); tinn.frequency.value = 3650; tinnG = ac.createGain(); tinnG.gain.value = 0; tinn.connect(tinnG); tinnG.connect(master); tinn.start();
    const steps = [
      () => { for (const k in GUN) { BUF['gun_' + k] = [gunNear(GUN[k]), gunNear(GUN[k])]; } },
      () => { for (const k in GUN) BUF['far_' + k] = [gunFar(GUN[k])]; BUF.boom = [boomNear()]; BUF.boomFar = [gunFar({ f0: 34, td: 0.4, crack: 0.6, bd: 0.4, body: 1.6 }, 1.8)]; },
      () => { for (const k of ['hard', 'soft', 'metal', 'grate', 'dirt', 'salt', 'water', 'wood']) { BUF['step_' + k] = [0, 1, 2, 3].map(() => stepSound(k)); BUF['imp_' + k] = [0, 1, 2].map(() => impactSound(k)); } BUF.imp_glass = [impactSound('glass'), impactSound('glass')]; BUF.imp_flesh = [0, 1, 2].map(() => impactSound('flesh')); BUF.imp_heavy = [heavyLayer(), heavyLayer()]; },
      () => { for (const k in FOLEY) BUF[k] = [mono(FOLEY[k][0], FOLEY[k][1], 0.8), mono(FOLEY[k][0], FOLEY[k][1], 0.8)]; BUF.whiz = [whiz(), whiz(), whiz()]; BUF.brass = [brass(), brass(), brass(), brass()]; BUF.horn = [horn()]; BUF.gull = [gull(), gull(), gull()]; BUF.freight = [freightHorn(), freightHorn()]; BUF.clank = [clank(), clank(), clank()]; },
      () => {
        BUF.wind = windLoop(); BUF.surf = surfLoop(); BUF.hum = humLoop(); BUF.rain = rainLoop(); BUF.roof = roofLoop();
        const cin = ac.createConvolver(); cin.buffer = impulse(1.3, 0.3, 5200, [[0.011, 0.5], [0.019, 0.4], [0.027, 0.35], [0.041, 0.3], [0.06, 0.2]]);
        const cout = ac.createConvolver(); cout.buffer = impulse(2.4, 0.55, 2400, [[0.07, 0.55], [0.15, 0.45], [0.24, 0.4], [0.37, 0.3], [0.55, 0.22], [0.8, 0.12]]);
        revSend = ac.createGain(); revInG = ac.createGain(); revOutG = ac.createGain(); revInG.gain.value = 0; revOutG.gain.value = 0.6;
        revSend.connect(cin); revSend.connect(cout); cin.connect(revInG); cout.connect(revOutG); revInG.connect(sfxBus); revOutG.connect(sfxBus);
      },
    ];
    // recorded impacts last: they replace the synthesized hit confirmations made with the foley
    steps.push(async () => { st.rec = await recorded(); });
    steps.push(async () => { st.recGuns = await recordedGuns(); });
    for (const s of steps) { await s(); await nextFrame(); }
    // ambience beds
    st.amb = {};
    for (const k of ['wind', 'surf', 'hum', 'rain', 'roof']) {
      const src = ac.createBufferSource(); src.buffer = BUF[k]; src.loop = true;
      const g = ac.createGain(); g.gain.value = 0; const pn = ac.createStereoPanner();
      src.connect(g); g.connect(pn); pn.connect(ambBus); src.start(ac.currentTime + rnd() * 0.5);
      st.amb[k] = { g, pn };
    }
    ready = true;
  }
  function unlock() {
    if (!ac) return;
    if (ac.state !== 'running') ac.resume().catch(() => { });
    unlocked = true;
  }

  // ------------------------------------------------ playback
  // o: { p (world position; omit for 2D), vol, rate, jit (random rate), delay, pan, ref (full-volume distance), max (cut-off), rev (reverb send), occl, speed (speed-of-sound delay), lp }
  function play(name, o = {}) {
    if (!ready || muted || ac.state !== 'running') return null;
    const list = BUF[name]; if (!list) return null;
    const buf = list[Math.floor(rnd() * list.length)];
    let vol = o.vol === undefined ? 1 : o.vol, pan = o.pan || 0, cut = o.lp || 20000, delay = o.delay || 0;
    if (o.p) {
      const dx = o.p[0] - L.p[0], dy = o.p[1] - L.p[1], dz = o.p[2] - L.p[2], d = Math.hypot(dx, dy, dz);
      const ref = o.ref || 2, max = o.max || 60;
      if (d > max) return null;
      vol *= Math.min(1, ref / Math.max(d, 1e-3)) * (1 - sstep(max * 0.7, max, d));
      if (d > 0.4) {
        const id = 1 / d; pan = (dx * L.r[0] + dz * L.r[2]) * id * 0.85;
        if ((dx * L.f[0] + dz * L.f[2]) * id < -0.25) cut = Math.min(cut, 8000); // behind the head: a little duller
      }
      cut = Math.min(cut, 20000 * Math.exp(-d / 150));
      if (o.occl !== false && d > 1.5 && !W.clear(L.p, [o.p[0], o.p[1] + 0.3, o.p[2]], W.SOLID)) { vol *= 0.55; cut = Math.min(cut, 1400); }
      if (o.speed) delay += d / 343;
    }
    if (vol < 0.003 || (st.voices > 56 && vol < 0.2)) return null;
    const src = ac.createBufferSource(); src.buffer = buf;
    src.playbackRate.value = (o.rate || 1) * (1 + (rnd() - 0.5) * (o.jit === undefined ? 0.06 : o.jit));
    let node = src;
    if (cut < 18000) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = Math.max(250, cut); node.connect(f); node = f; }
    const g = ac.createGain(); g.gain.value = vol; node.connect(g);
    let out = g;
    if (pan) { const pn = ac.createStereoPanner(); pn.pan.value = clamp(pan, -1, 1); g.connect(pn); out = pn; }
    out.connect(o.bus || sfxBus);
    if (o.rev) { const s = ac.createGain(); s.gain.value = o.rev; g.connect(s); s.connect(revSend); }
    src.start(ac.currentTime + delay);
    st.voices++; src.onended = () => { st.voices--; };
    return { src, g };
  }
  const me = so => so && so === L.so;
  const at = so => so.eye || so.pos;
  // a sound made by a soldier: 2D for the local player, positioned for everyone else
  function soPlay(so, name, vol = 1, o = {}) { return me(so) ? play(name, Object.assign({ vol: vol * 0.75 }, o)) : play(name, Object.assign({ p: at(so), vol, ref: 2, max: 30 }, o)); }

  // ------------------------------------------------ events
  // sounds of the world are held back during a killcam (which stages its own); match-wide cues and settling objects are not
  const onShow = (t, f) => EV.on(t, f, true);
  onShow('fire', e => {
    const k = 'gun_' + e.s.snd;
    if (me(e.so)) { play(k, { vol: 0.8, rev: 0.4 }); return; }
    const d = V3.dist(e.muzzle, L.p);
    if (d < 75) play(k, { p: e.muzzle, vol: 0.95, ref: 7, max: 150, rev: 0.45, speed: true, occl: true });
    if (d > 30) play('far_' + e.s.snd, { p: e.muzzle, vol: 0.85 * sstep(30, 70, d), ref: 45, max: 450, rev: 0.25, speed: true, occl: false });
  });
  onShow('dry', e => soPlay(e.so, 'dry', 0.6));
  onShow('reload', e => soPlay(e.so, 'holster', 0.45));
  onShow('magOut', e => soPlay(e.so, 'magOut', 0.7));
  onShow('magIn', e => soPlay(e.so, 'magIn', 0.8));
  onShow('bolt', e => soPlay(e.so, 'bolt', 0.8));
  onShow('shellIn', e => soPlay(e.so, 'shellIn', 0.7));
  onShow('pump', e => soPlay(e.so, e.so.w && e.so.w.s.cycle === 'bolt' ? 'boltAct' : 'pump', 0.8, { delay: e.delay || 0 }));
  onShow('holster', e => soPlay(e.so, 'holster', 0.5));
  onShow('equip', e => soPlay(e.so, 'equip', 0.6));
  onShow('pin', e => soPlay(e.so, 'pin', 0.7, { max: 20 }));
  onShow('nadeThrow', e => soPlay(e.so, 'throw', 0.7));
  onShow('nadeBounce', e => play('nadeBounce', { p: e.g.p, vol: clamp(e.sp / 8, 0.15, 1), ref: 2, max: 25 }));
  onShow('explode', e => {
    const d = V3.dist(e.p, L.p);
    if (d < 60) play('boom', { p: e.p, vol: 1, ref: 9, max: 140, rev: 0.6, speed: true, jit: 0.1 });
    if (d > 25) play('boomFar', { p: e.p, vol: 0.9 * sstep(25, 60, d), ref: 50, max: 500, rev: 0.3, speed: true, occl: false });
    if (d < 12 && L.so && L.so.alive) { st.tinn = Math.max(st.tinn, (1 - d / 12) * 1.2); st.muffle = Math.max(st.muffle, 1 - d / 14); }
  });
  onShow('step', e => {
    const kind = e.water > 0.12 ? 'water' : (STEPM[W.MATS[e.mat]] || 'hard');
    if (me(e.so)) play('step_' + kind, { vol: 0.16 + e.loud * 0.12 });
    else play('step_' + kind, { p: e.so.pos, vol: 0.25 + e.loud * 0.75, ref: 2.5, max: 32 });
  });
  onShow('land', e => soPlay(e.so, 'land', clamp(e.v / 8, 0.3, 1)));
  onShow('jump', e => soPlay(e.so, 'jump', 0.6));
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
    if (c[2] && kind !== 'water') play('imp_heavy', { p: e.p, vol: 0.6 * c[2], ref: ref + 1, max: far + 10, rev: 0.25 });
  });
  // [volume, playback rate, heavy layer, recorded weight]
  const CAL = { pistol: [0.8, 1.12, 0, 'l'], pdw: [0.75, 1.15, 0, 'l'], smg: [0.78, 1.1, 0, 'l'], ar: [1, 1, 0, 'm'], burst: [1, 1.02, 0, 'm'], lmg: [1.05, 0.95, 0.3, 'm'], br: [1.1, 0.94, 0.4, 'h'], dmr: [1.2, 0.9, 0.6, 'h'], revolver: [1.15, 0.92, 0.5, 'h'], sniper: [1.35, 0.82, 1, 'h'], sg: [0.5, 1.06, 0, 'l'] };
  onShow('nearMiss', e => { if (L.so && L.so.alive) play('whiz', { p: e.p, vol: clamp(1.2 - e.dist / 3, 0.2, 1), ref: 1, max: 6, occl: false }); });
  onShow('hit', e => {
    if (me(e.a) && e.v !== e.a) play(e.info.zone === 'head' ? 'hitHead' : 'hit', { vol: e.info.zone === 'head' ? 0.65 : 0.5, jit: 0.02 });
    if (me(e.v)) { play('hurt', { vol: clamp(e.dmg / 50, 0.35, 1) }); st.muffle = Math.max(st.muffle, clamp(e.dmg / 120, 0.1, 0.6)); }
  });
  onShow('kill', e => { if (me(e.a) && e.enemy) setTimeout(() => play('kill', { vol: 0.6, jit: 0 }), 60); });
  EV.on('zone', e => { const P = MT.player; if (!P || !L.so) return; if (e.kind === 'cap') play(e.team === P.team ? 'zoneUp' : 'zoneDown', { vol: 0.42, jit: 0 }); else if (e.team === P.team) play('zoneDown', { vol: 0.28, jit: 0 }); });
  EV.on('objBounce', e => {
    if (!e.o.snd || e.o.bounces > 1) return;
    play(e.o.snd, { p: e.o.p, vol: clamp(e.sp / 4, 0.15, 0.8), ref: 1.5, max: 14 });
  });
  EV.on('spawn', e => { if (me(e.so)) play('radio', { vol: 0.35 }); });
  EV.on('matchStart', () => { play('horn', { vol: 0.35 }); });
  EV.on('end', () => { play('horn', { vol: 0.4 }); });

  // ------------------------------------------------ listener, ambience and per-frame mixing
  function listen(eye, yaw, so) {
    V3.copy(L.p, eye); L.so = so || null;
    L.f[0] = -Math.sin(yaw); L.f[2] = -Math.cos(yaw); L.r[0] = Math.cos(yaw); L.r[2] = -Math.sin(yaw);
    let inside = 0, hall = 0;
    for (const r of st.rooms) if (eye[0] > r.mn[0] && eye[0] < r.mx[0] && eye[1] > r.mn[1] - 0.2 && eye[1] < r.mx[1] + 0.3 && eye[2] > r.mn[2] && eye[2] < r.mx[2]) {
      inside = 1; if (/hall|control|pump|shed|signal/.test(r.name || '')) hall = 1;
    }
    L.inside = inside; L.hall = hall;
  }
  let musicOn = false, musT = 0, musBar = 0;
  function update(dt, inMatch) {
    if (!ready || ac.state !== 'running') return;
    const t = ac.currentTime;
    st.impN = Math.max(0, st.impN - dt * 40);
    // room reverb follows the listener in and out of buildings
    st.revK = damp(st.revK || 0, L.inside, 4, dt);
    revInG.gain.setTargetAtTime(st.revK * 0.9, t, 0.05); revOutG.gain.setTargetAtTime((1 - st.revK) * 0.6, t, 0.05);
    // muffled hearing after a blast or heavy damage, with a ringing tone
    st.muffle = Math.max(0, st.muffle - dt * 0.35); st.tinn = Math.max(0, st.tinn - dt * 0.28);
    muffle.frequency.setTargetAtTime(20000 * Math.pow(0.035, Math.min(1, st.muffle)), t, 0.03);
    tinnG.gain.setTargetAtTime(Math.min(1, st.tinn) * 0.05, t, 0.05);
    // ambience: wind outside, surf from the sea to the north (coast) or drizzle and a distant town (rain), hum in the halls
    const A = st.amb, so = L.so, coast = st.kind !== 'rain';
    const out = inMatch ? 1 - L.inside * 0.7 : 0.35;
    A.wind.g.gain.setTargetAtTime((coast ? 0.16 : 0.07) * out, t, 0.3);
    const seaK = coast ? clamp(1 - (L.p[2] + 34) / 70, 0.12, 1) : 0;
    A.surf.g.gain.setTargetAtTime(0.2 * seaK * out, t, 0.3); A.surf.pn.pan.setTargetAtTime(clamp(-L.r[2] * 0.6, -0.8, 0.8), t, 0.1);
    A.rain.g.gain.setTargetAtTime(coast ? 0 : 0.2 * (inMatch ? 1 - L.inside * 0.85 : 0.5), t, 0.3);
    A.roof.g.gain.setTargetAtTime(coast || !inMatch ? 0 : 0.16 * L.inside, t, 0.3);
    A.hum.g.gain.setTargetAtTime(inMatch ? 0.05 * L.hall : 0, t, 0.4);
    if (inMatch) {
      st.gullT -= dt;
      if (st.gullT < 0 && coast) { st.gullT = rr(9, 22); play('gull', { p: [rr(-40, 40), rr(14, 24), rr(-60, -44)], vol: 0.5, ref: 30, max: 140, occl: false, jit: 0.15 }); }
      if (st.gullT < 0 && !coast) {
        st.gullT = rr(10, 26);
        if (rnd() < 0.3) play('freight', { p: [rr(-120, 120), 6, rr(60, 140) * (rnd() < 0.5 ? -1 : 1)], vol: 0.6, ref: 60, max: 400, occl: false, jit: 0.03 });
        else play('clank', { p: [rr(-90, 90), 1, rr(-80, 80)], vol: 0.45, ref: 25, max: 200, occl: false, jit: 0.1 });
      }
      // heartbeat when badly hurt
      if (so && so.alive && so.hp < 35) { st.heartT -= dt; if (st.heartT < 0) { st.heartT = 0.75 + so.hp / 60; play('heart', { vol: 0.5 * (1 - so.hp / 40) + 0.2 }); } }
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
    init, unlock, play, listen, update, music, setVol, ui, duck, VOL, L, st, BUF,
    get ready() { return ready; }, get ctx() { return ac; }, get unlocked() { return unlocked; },
    set muted(v) { muted = !!v; if (master) master.gain.setTargetAtTime(v ? 0 : VOL.master, ac.currentTime, 0.05); }, get muted() { return muted; },
  };
})();
