// Packs the recorded clips into small MP3 strips and writes src/sfxdata.js: each strip as base64 plus where each clip sits
// in it. The game decodes the strips once at load and cuts them back into clips.
//  - impacts: Kenney "Impact Sounds" (CC0), assets/sfx/kenney-impact. Every clip is trimmed to its first sound, shortened,
//    faded and normalised.
//  - guns: The Free Firearm Sound Library (CC0), one shot per weapon class, close up (near) and from further off (far),
//    kept in assets/sfx/firearms. `--firearms <dir>` cuts those shots afresh from the library's "Prepared SFX Library"
//    folder (it holds several shots per recording, separated by silence): the cleanest unclipped shot of each recording.
// Needs ffmpeg on the PATH. usage: node tools/sfx.mjs [--firearms <Prepared SFX Library dir>]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const KEN = join(root, 'assets', 'sfx', 'kenney-impact'), GUNS = join(root, 'assets', 'sfx', 'firearms');
const tmp = mkdtempSync(join(tmpdir(), 'sl-sfx-'));
const args = process.argv.slice(2), libDir = args.includes('--firearms') ? args[args.indexOf('--firearms') + 1] : null;

// ------------------------------------------------ impacts: kind_weight (l light rounds, m rifle rounds, h big rounds) -> [file, longest length in seconds]
const PICK = {
  metal_l: [['impactMetal_light_000', 0.3], ['impactMetal_light_001', 0.25]],
  metal_m: [['impactMetal_medium_000', 0.27], ['impactMetal_medium_001', 0.15]],
  metal_h: [['impactMetal_heavy_000', 0.17], ['impactMetal_heavy_001', 0.36]],
  grate_m: [['impactTin_medium_000', 0.16], ['impactTin_medium_001', 0.17]],
  wood_l: [['impactWood_light_000', 0.22], ['impactWood_light_001', 0.22]],
  wood_m: [['impactWood_medium_000', 0.28], ['impactWood_medium_001', 0.28]],
  wood_h: [['impactWood_heavy_000', 0.31], ['impactWood_heavy_001', 0.31]],
  glass_l: [['impactGlass_light_000', 0.21], ['impactGlass_light_001', 0.21]],
  glass_m: [['impactGlass_heavy_000', 0.24], ['impactGlass_heavy_002', 0.25]],
  glass_h: [['impactGlass_heavy_001', 0.43]],
  hard_l: [['impactGeneric_light_000', 0.14], ['impactGeneric_light_001', 0.12]],
  hard_m: [['impactMining_000', 0.3], ['impactMining_001', 0.3]],
  hard_h: [['impactMining_002', 0.42], ['impactMining_003', 0.42]],
  flesh_l: [['impactPunch_medium_000', 0.26], ['impactPunch_medium_001', 0.26]],
  flesh_m: [['impactPunch_medium_002', 0.3], ['impactPunch_heavy_002', 0.3]],
  flesh_h: [['impactPunch_heavy_000', 0.38], ['impactPunch_heavy_001', 0.38]],
  soft_m: [['impactSoft_medium_000', 0.12], ['impactSoft_medium_001', 0.18], ['impactSoft_medium_002', 0.14]],
  soft_h: [['impactSoft_heavy_000', 0.32], ['impactSoft_heavy_001', 0.32]],
  // a helmet hit: the head-shot confirmation
  head: [['impactMetal_light_002', 0.2]],
};
// ------------------------------------------------ guns: game sound class -> [library folder, near recording, far recording, near length s, far length s]
const GUN = {
  pistol: ['Walther PPQ', 'X_39P', 'X_31P', 0.55, 0.9], // 9mm
  pdw: ['Bersa', 'F_47P', 'F_41P', 0.5, 0.9], // .380: small and snappy
  smg: ['Carl Gustav M45', 'G_31P', 'G_20P', 0.5, 0.9], // 9mm sub machine gun
  ar: ['AR-15', 'D_32P', 'D_24P', 0.7, 1], // 5.56
  burst: ['Savage 10 .300 Blackout', 'T_27P', 'T_17P', 0.7, 1], // 7.62x35
  lmg: ['AK-47', 'C_28P', 'C_31P', 0.7, 1, 3], // 7.62x39: other shots of the same recording than the AK's
  ak: ['AK-47', 'C_28P', 'C_31P', 0.8, 1.1], // 7.62x39: the AK-47's own recording
  br: ['SKS', 'U_14P', 'U_19P', 0.8, 1.1], // 7.62x39
  dmr: ['Mosin Nagant', 'M_21P', 'M_26P', 0.9, 1.2], // 7.62x54
  sniper: ['Tikka', 'W_29P', 'W_24P', 1.2, 1.4], // .30-06
  revolver: ['Smith & Wesson 642', 'V_27P', 'V_22P', 0.7, 1], // .38 Special
  sg: ['Nova', 'O_21P', 'O_17P', 0.9, 1.1], // 12 gauge pump
};

const pcmOf = (file, rate) => {
  const b = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  return new Float32Array(b.buffer, b.byteOffset, b.length / 4).slice();
};
const peakOf = x => { let m = 1e-6; for (const v of x) m = Math.max(m, Math.abs(v)); return m; };
function writeWav(file, x, rate) {
  const pcm = Buffer.alloc(44 + x.length * 2);
  pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + x.length * 2, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(rate, 24); pcm.writeUInt32LE(rate * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  writeFileSync(file, pcm);
}

// one shot out of a recording of several: onsets are rises past 30% of the loudest sample at least 0.6 s apart; of the shots
// with quiet before them and room after, the one with the fewest clipped samples, then the loudest, wins
function cutShot(file, len, rate, take = 0) {
  const x = pcmOf(file, rate), P = peakOf(x), gap = Math.round(0.6 * rate), on = [];
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > P * 0.3 && (!on.length || i - on[on.length - 1] > gap)) on.push(i);
  const shots = on.map((o, k) => {
    const next = on[k + 1] ?? x.length, room = next - o;
    let pre = 0; for (let i = Math.max(0, o - Math.round(0.05 * rate)); i < o - Math.round(0.004 * rate); i++) pre = Math.max(pre, Math.abs(x[i]));
    let pk = 0, clip = 0; for (let i = o; i < Math.min(next, o + Math.round(0.05 * rate)); i++) { const a = Math.abs(x[i]); pk = Math.max(pk, a); if (a > 0.985) clip++; }
    return { o, room, pre, pk, clip };
  }).filter(s => s.pre < P * 0.08 && s.room > len * rate * 0.8);
  if (!shots.length) throw new Error('no clean shot in ' + file);
  shots.sort((a, b) => a.clip - b.clip || b.pk - a.pk);
  if (take >= shots.length) return null;
  const s = shots[take];
  // back up to where the blast starts rising
  let st = s.o; const lim = s.o - Math.round(0.015 * rate);
  while (st > lim && Math.abs(x[st - 1]) > s.pk * 0.01) st--;
  st = Math.max(0, st - Math.round(0.001 * rate));
  const y = x.slice(st, Math.min(st + Math.round(len * rate), s.o + s.room - Math.round(0.02 * rate)));
  // the ring-out is cut short: fade the last third so it dies away instead of stopping
  const f = Math.round(y.length / 3); for (let i = 0; i < f; i++) y[y.length - 1 - i] *= Math.pow(i / f, 1.5);
  const g = 0.89 / peakOf(y); for (let i = 0; i < y.length; i++) y[i] *= g;
  return { y, clipped: s.clip, shots: on.length };
}
if (libDir) {
  mkdirSync(GUNS, { recursive: true });
  const R = 48000;
  for (const [k, [dir, near, far, nl, fl, skip = 0]] of Object.entries(GUN)) {
    // close up: the three cleanest shots of the recording, so automatic fire does not repeat one sample; further off: one
    for (const [tag, name, len, takes] of [['near', near, nl, 3], ['far', far, fl, 1]]) for (let t = 0; t < takes; t++) {
      const c = cutShot(join(libDir, dir, name + '.wav'), len, R, t + (tag === 'near' ? skip : 0)) || (t ? null : cutShot(join(libDir, dir, name + '.wav'), len, R, 0)); if (!c) break;
      const out = `${k}_${tag}${t ? '_' + (t + 1) : ''}`, wav = join(tmp, out + '.wav');
      writeWav(wav, c.y, R);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-codec:a', 'libvorbis', '-q:a', '6', join(GUNS, out + '.ogg')]);
      console.log(`${out}: ${dir}/${name}.wav, ${c.shots} shots, take ${t + 1} has ${c.clipped} clipped samples, ${(c.y.length / R).toFixed(2)} s`);
    }
  }
  writeFileSync(join(GUNS, 'License.txt'), `Gunshots cut from "The Free Firearm Sound Library" (Prepared SFX Library), by a team of students funded on
Kickstarter in 2013 (freefirearmsfx.com, archived). Distributed through https://opengameart.org/content/the-free-firearm-sound-library
License: CC0 ("NO RIGHTS RESERVED"): free for any use, personal or commercial, no credit required.

Each file is one shot from one recording, trimmed, faded and normalised by tools/sfx.mjs:
${Object.entries(GUN).map(([k, [dir, near, far]]) => `  ${k}: ${dir} (${near}.wav close up, ${far}.wav further off)`).join('\n')}
`);
}

// ------------------------------------------------ strips
function strip(groups, rate, kbps) {
  const parts = [], clips = {}, gapN = Math.round(0.05 * rate);
  let at = 0;
  for (const [k, list] of Object.entries(groups)) {
    clips[k] = [];
    for (const y of list) {
      clips[k].push([+(at / rate).toFixed(5), +(y.length / rate).toFixed(5)]);
      parts.push(y, new Float32Array(gapN)); at += y.length + gapN;
    }
  }
  const all = new Float32Array(at); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  const wav = join(tmp, 'strip.wav'), mp3 = join(tmp, 'strip.mp3');
  writeWav(wav, all, rate);
  // MP3: every browser decodes it, iPhones included
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', kbps + 'k', '-ar', String(rate), '-ac', '1', mp3]);
  const bin = readFileSync(mp3);
  // where the first sound starts: MP3 decoders add a little silence in front, and the game lines the strip up on this
  let on = 0; while (on < all.length && Math.abs(all[on]) < 0.015) on++;
  return { clips, b64: bin.toString('base64'), kb: bin.length / 1024, secs: at / rate, rate, kbps, lead: +(on / rate).toFixed(6) };
}

// punches start with a soft swoosh before the blow: a bullet has none, so they are cut at the blow itself
function shapeImpact(x, cap, name, rate) {
  const pk = peakOf(x);
  let s = 0; const th = /Punch/.test(name) ? 0.2 : 0.02;
  while (s < x.length && Math.abs(x[s]) < pk * th) s++;
  s = Math.max(0, s - 6);
  let e = Math.min(x.length, s + Math.round(cap * rate));
  while (e > s + 200 && Math.abs(x[e - 1]) < pk * 0.004) e--;
  const y = x.slice(s, e), f = Math.min(y.length, Math.round(0.015 * rate));
  for (let i = 0; i < f; i++) y[y.length - 1 - i] *= i / f;
  for (let i = 0; i < y.length; i++) y[i] *= 0.89 / pk;
  return y;
}
const IR = 32000, imp = {};
for (const [k, list] of Object.entries(PICK)) imp[k] = list.map(([name, cap]) => shapeImpact(pcmOf(join(KEN, name + '.ogg'), IR), cap, name, IR));
const S1 = strip(imp, IR, 64);

// close-up shots keep their full crack and air (44.1 kHz, 128 kbps); far shots are muffled in the game, so 24 kHz is plenty.
// Every take of a shot that exists (k_near.ogg, k_near_2.ogg, ...) goes in, so automatic fire does not repeat one sample.
const near = {}, far = {};
for (const k of Object.keys(GUN)) for (const [tag, out, r] of [['near', near, 44100], ['far', far, 24000]]) {
  const f = join(GUNS, `${k}_${tag}.ogg`);
  if (!existsSync(f)) throw new Error(f + ' is missing: run once with --firearms <Prepared SFX Library dir>');
  out[k] = [pcmOf(f, r)];
  for (let i = 2; existsSync(join(GUNS, `${k}_${tag}_${i}.ogg`)); i++) out[k].push(pcmOf(join(GUNS, `${k}_${tag}_${i}.ogg`), r));
}
const S2 = strip(near, 44100, 128), S3 = strip(far, 24000, 48);
// recorded foley (Freesound, CC0): reloads, bolts, the dry click, brass on concrete, bullets into bodies. Every take of a name
// (name.ogg, name_2.ogg, ...) goes in as a variant.
const FS = join(root, 'assets', 'sfx', 'freesound'), foley = {};
const FNAMES = [...new Set(readdirSync(FS).filter(f => f.endsWith('.ogg')).map(f => f.replace(/\.ogg$/, '').replace(/_\d+$/, '')))].sort();
for (const k of FNAMES) {
  const list = []; if (existsSync(join(FS, k + '.ogg'))) list.push(pcmOf(join(FS, k + '.ogg'), 44100));
  for (let i = 2; existsSync(join(FS, `${k}_${i}.ogg`)); i++) list.push(pcmOf(join(FS, `${k}_${i}.ogg`), 44100));
  if (list.length) foley[k] = list.map(y => { const g = 0.89 / peakOf(y); return y.map(v => v * g); });
}
const S4 = strip(foley, 44100, 96);

const js = `// ---------- recorded clips: generated by tools/sfx.mjs, do not edit ----------
// Impacts: Kenney "Impact Sounds" (www.kenney.nl), CC0 1.0 public domain: assets/sfx/kenney-impact/License.txt.
// Guns: The Free Firearm Sound Library, CC0 public domain: assets/sfx/firearms/License.txt.\n// Foley (reloads, bolts, brass, bullets into bodies): Freesound, CC0: assets/sfx/freesound/License.txt.
// Each strip is one mono MP3; clips: name -> [[start s, length s], ...].
const SFXD = {
  // ${S1.rate} Hz, ${S1.kbps} kbps, ${S1.secs.toFixed(2)} s
  clips: ${JSON.stringify(S1.clips)}, lead: ${S1.lead},
  mp3: '${S1.b64}',
  // guns close up: ${S2.rate} Hz, ${S2.kbps} kbps, ${S2.secs.toFixed(2)} s
  guns: { clips: ${JSON.stringify(S2.clips)}, lead: ${S2.lead},
    mp3: '${S2.b64}' },
  // guns further off: ${S3.rate} Hz, ${S3.kbps} kbps, ${S3.secs.toFixed(2)} s
  far: { clips: ${JSON.stringify(S3.clips)}, lead: ${S3.lead},
    mp3: '${S3.b64}' },
  // recorded foley (Freesound, CC0: assets/sfx/freesound/License.txt): ${S4.rate} Hz, ${S4.kbps} kbps, ${S4.secs.toFixed(2)} s
  foley: { clips: ${JSON.stringify(S4.clips)}, lead: ${S4.lead},
    mp3: '${S4.b64}' },
};
`;
writeFileSync(join(root, 'src', 'sfxdata.js'), js);
console.log(`impacts: ${Object.values(S1.clips).flat().length} clips, ${S1.secs.toFixed(2)} s, ${S1.kb.toFixed(1)} KB; guns near: ${S2.secs.toFixed(2)} s, ${S2.kb.toFixed(1)} KB; guns far: ${S3.secs.toFixed(2)} s, ${S3.kb.toFixed(1)} KB; foley: ${S4.secs.toFixed(2)} s, ${S4.kb.toFixed(1)} KB; sfxdata.js ${(js.length / 1024).toFixed(1)} KB`);
