// ---------- boot, menus, attract mode, the body-cam and helmet-cam cameras, the frame loop and the debug hook ----------
(() => {
  const $ = id => document.getElementById(id);
  const cv = $('cv');
  const QUALITY = {
    low: { scale: 0.85, msaa: 0, tex: 256, lmMax: 1024, density: 3.2, shadow: 2048, dirs: 48, dirSize: 1024, anti: false },
    medium: { scale: 1.0, msaa: 2, tex: 512, lmMax: 2048, density: 4.5, shadow: 4096, dirs: 96, dirSize: 1536, anti: true },
    high: { scale: 1.0, msaa: 4, tex: 512, lmMax: 2048, density: 6, shadow: 4096, dirs: 160, dirSize: 2048, anti: true },
  };
  const touch = matchMedia('(pointer: coarse)').matches;
  // Graphics "auto": desktops get high; phones are sorted by their GPU. Recent Adreno (640 and up), Mali G76 and later,
  // Immortalis, Xclipse and Apple GPUs get medium (scanned materials, anti-aliasing, full-size render);
  // everything else keeps low, the fallback that runs on any WebGL 2 phone.
  let GPU = null; // the graphics chip's name as the browser reports it (asked once)
  function gpuName() {
    if (GPU !== null) return GPU;
    GPU = '';
    try {
      const g = document.createElement('canvas').getContext('webgl2');
      if (g) {
        const e = g.getExtension('WEBGL_debug_renderer_info');
        GPU = String(g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER) || '');
        const lose = g.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
      }
    } catch (e) { }
    return GPU;
  }
  function autoQ() {
    if (!touch) return 'high';
    const r = gpuName();
    const a = /Adreno[^0-9]*(\d{3})/i.exec(r); if (a) return +a[1] >= 640 ? 'medium' : 'low';
    if (/Immortalis|Xclipse|Apple/i.test(r)) return 'medium';
    const m = /Mali-G(\d+)/i.exec(r); if (m) { const n = +m[1]; return (n >= 76 && n < 100) || n >= 610 ? 'medium' : 'low'; }
    return 'low';
  }
  // ------------------------------------------------ preferences (kept in local storage)
  const store = {
    get(k, d) { try { const v = localStorage.getItem('shutterline.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('shutterline.' + k, JSON.stringify(v)); } catch (e) { } },
  };
  const DEF = {
    name: 'Operator', map: 'saltworks', mode: 'tdm', team: 'blue', diff: 'regular', killLimit: 40, time: 600, q: 'auto', cam: 'helmet', fov: 92, sens: 1, touchSens: 1, padSens: 1, adsSens: 0.85,
    invertY: false, adsMode: touch ? 'tap' : 'hold', leanMode: touch ? 'tap' : 'hold', gyro: 'off', gyroSens: 1, gyroAds: 1, dmgNums: true, touchLayout: {}, touchAlpha: 0.85,
    assist: true, vol: 0.85, sfx: 1, music: 0.45, fx: 1, bob: 1, showFps: false, scale: 1, dynRes: true, fpsCap: touch ? 60 : 0, killcam: true, fullscreen: true,
    loadout: { primary: 'kestrel', optic: 'reflex', comp: false, grip: false, xmag: false, secondary: 'picket', camo: {} },
  };
  const stored = store.get('prefs', {});
  // the old mouse-only "toggle aim" switch became the tap / hold setting for aiming on every device
  if (stored.toggleAds && !stored.adsMode) stored.adsMode = 'tap';
  delete stored.toggleAds;
  const PREF = Object.assign({}, DEF, stored);
  // phones used to be saved with "low": move them to "auto" once (a later pick is kept)
  if (!stored.gfxV) { if (touch && PREF.q === 'low') PREF.q = 'auto'; PREF.gfxV = 1; }
  // the old phone default of 30 frames a second felt choppy: move it to 60 once (a later pick is kept)
  if ((PREF.gfxV | 0) < 2) { if (touch && PREF.fpsCap === 30) PREF.fpsCap = 60; PREF.gfxV = 2; }
  // the clean, sharp helmet cam is the default again (the body cam's washed-out fisheye is an option): move everyone once
  if ((PREF.gfxV | 0) < 3) { PREF.cam = 'helmet'; PREF.gfxV = 3; }
  const MODES3 = ['tap', 'hold', 'mixed'];
  if (!MODES3.includes(PREF.adsMode)) PREF.adsMode = DEF.adsMode; if (!MODES3.includes(PREF.leanMode)) PREF.leanMode = DEF.leanMode;
  if (!['off', 'scope', 'on'].includes(PREF.gyro)) PREF.gyro = 'off';
  if (!['body', 'helmet'].includes(PREF.cam)) PREF.cam = 'helmet';
  if (!PREF.touchLayout || typeof PREF.touchLayout !== 'object') PREF.touchLayout = {};
  // stored or passed-in loadouts may name weapons that no longer exist: fall back to the defaults
  function cleanLoadout(L) {
    L = Object.assign({}, DEF.loadout, L || {});
    if (!WP.PRIMARY.includes(L.primary)) L.primary = DEF.loadout.primary;
    if (!WP.OPTICS[L.optic]) L.optic = DEF.loadout.optic;
    if (!WP.SECONDARY.includes(L.secondary)) L.secondary = DEF.loadout.secondary;
    for (const k of ['comp', 'grip', 'xmag']) L[k] = !!L[k];
    // finishes per weapon: only ones that exist and are earned
    const c = {}; for (const id in (L.camo || {})) if (WP.DEFS[id] && WP.CAMOS[L.camo[id]] && CR.unlocked(id, L.camo[id])) c[id] = L.camo[id];
    L.camo = c;
    return L;
  }
  PREF.loadout = cleanLoadout(PREF.loadout);
  if (!MT.MODES[PREF.mode]) PREF.mode = 'tdm';
  const tagLine = () => { const D = MAP.DEFS[MAP.current] || MAP.DEFS.saltworks; $('tagLine').textContent = `${MT.MODES[PREF.mode].tag} · ${D.name} · ${PREF.cam === 'helmet' ? 'helmet' : 'body'} camera`; };
  const params = new URLSearchParams(location.search);
  const qname = params.get('q') || (PREF.q === 'auto' ? autoQ() : PREF.q);
  const q = QUALITY[qname] || QUALITY.high;
  const save = () => store.set('prefs', PREF);
  // HD pack test (Saltworks): ?hd=1 switches it on and keeps it on, ?hd=0 switches it off
  if (params.has('hd')) { PREF.hd = params.get('hd') === '1'; save(); }
  // until it is set, it follows the graphics tier: on for medium and high, off for low
  else if (PREF.hd === undefined) PREF.hd = qname !== 'low';

  let ctx = null, t = 0, last = 0, ready = false, state = 'boot', paused = false, endT = 0, fpsN = 0, fpsT = 0, fps = 0;
  const SCOPE = { on: false, x: 0, y: 0, vx: 0, vy: 0, t: 0 };
  const CAM = { eye: [0, 2, 0], yaw: 0, pitch: 0, roll: 0, fov: 70 * DEG, b: null, land: 0, shake: 0, dYaw: 0, dPitch: 0, specT: 0, spec: null, deathYaw: 0, deathPitch: 0, deathInit: false, first: true };
  const SIZE = { w: 0, h: 0 };
  // ------------------------------------------------ full screen on phones and tablets: hides the browser's tabs and address bar.
  // Browsers allow it only right after a tap, so the game asks when a tap ends, turns the screen sideways, and asks again
  // on the next tap if full screen was left (with the back gesture, say). iPhone Safari has no full screen for pages:
  // there the home menu suggests Add to Home Screen, which starts the game without the browser around it (the manifest
  // and the apple-mobile-web-app tags in shell.html).
  const FS = (() => {
    const el = document.documentElement;
    const can = () => !!(el.requestFullscreen || el.webkitRequestFullscreen) && document.fullscreenEnabled !== false && document.webkitFullscreenEnabled !== false;
    const on = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
    const app = () => navigator.standalone === true || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
    const iOS = () => /iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const framed = () => { try { return top !== self; } catch (e) { return true; } };
    const wanted = () => touch && PREF.fullscreen !== false && can() && !app();
    let asked = -1e9;
    function enter() {
      if (on() || !wanted() || performance.now() - asked < 1500) return;
      asked = performance.now();
      const lock = () => { try { const o = screen.orientation; if (o && o.lock) o.lock('landscape').catch(() => { }); } catch (e) { } };
      try {
        const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen();
        if (p && p.then) p.then(lock, () => { }); else lock();
      } catch (e) { }
    }
    function exit() {
      try { if (!on()) return; const p = (document.exitFullscreen || document.webkitExitFullscreen).call(document); if (p && p.catch) p.catch(() => { }); } catch (e) { }
    }
    // an iPhone in Safari, not started from the home screen
    const tip = () => touch && iOS() && !can() && !app() && !framed();
    // the turn-sideways notice offers full screen as well: it also turns the screen
    const hint = () => $('rotateTap').classList.toggle('hide', on() || !wanted());
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, hint);
    return { can, on, app, enter, exit, tip, hint };
  })();
  FS.hint();

  // ------------------------------------------------ steady frame rate: when the graphics chip falls behind (frames slower than
  // about 50 a second), draw fewer pixels, in steps, and go back up after a few seconds of full speed. A step that has to be
  // undone soon after going up blocks going up again for half a minute, so the resolution does not keep bouncing.
  // The resolution never drops below 80 %: a phone that still cannot keep 60 a second there runs at a steady 30 (every
  // second refresh) at full resolution for the rest of the session, rather than a blurred picture.
  // the display's refresh interval (ms): snaps down to the shortest gap between refreshes, creeps up slowly
  const DISP = { dt: 1000 / 60, prev: 0, skip: 0 };
  const DYN = { k: 1, acc: 0, n: 0, slow: 0, good: 0, lastUp: -99, hold: 0, half: false, bad: 0 }, DYN_STEPS = [0.8, 0.9, 1];
  // the frame-rate limit in force: the setting's, or 30 once the steady-rate fallback has kicked in
  const capNow = () => { const c = PREF.fpsCap | 0; return DYN.half && c > 30 && PREF.dynRes !== false ? 30 : c; };
  function dynRes(dt, active) {
    if (PREF.dynRes === false || !active) { DYN.acc = DYN.n = DYN.slow = 0; if (PREF.dynRes === false && DYN.k !== 1) { DYN.k = 1; size(); } return; }
    const cap = capNow(), T = cap ? Math.max(1 / cap, (DISP.every || 1) * DISP.dt / 1000) : 1 / 60;
    DYN.acc += dt; DYN.n++; if (dt > T * 1.3) DYN.slow++;
    if (DYN.acc < 1.5) return;
    const avg = DYN.acc / DYN.n, slow = DYN.slow / DYN.n, i = DYN_STEPS.indexOf(DYN.k);
    DYN.acc = DYN.n = DYN.slow = 0;
    if (avg > T * 1.17 || slow > 0.12) {
      DYN.good = 0;
      if (i > 0) { if (t - DYN.lastUp < 6) DYN.hold = t + 30; DYN.k = DYN_STEPS[i - 1]; size(); }
      else if ((PREF.fpsCap | 0) > 30 && !DYN.half && ++DYN.bad >= 2) { DYN.half = true; DYN.k = 1; DYN.hold = 0; size(); }
    } else if (avg < T * 1.07 && slow < 0.03 && (DYN.bad = 0, ++DYN.good >= 2) && i < DYN_STEPS.length - 1 && t > DYN.hold) {
      DYN.good = 0; DYN.k = DYN_STEPS[i + 1]; DYN.lastUp = t; size();
    }
  }
  function size() {
    const dpr = Math.min(devicePixelRatio || 1, touch ? 2 : 1.5);
    GFX.resize(innerWidth, innerHeight, dpr * q.scale * PREF.scale * (PREF.dynRes === false ? 1 : DYN.k));
    VP.read(); SIZE.w = VP.w; SIZE.h = VP.h;
  }
  function progress(p, label) {
    $('bootBar').style.width = (p * 100).toFixed(1) + '%';
    if (label) $('bootMsg').textContent = label;
  }
  function applyPrefs() {
    Object.assign(IN.S, { sens: PREF.sens, touchSens: PREF.touchSens, padSens: PREF.padSens, invertY: PREF.invertY, adsSens: PREF.adsSens, assist: PREF.assist, adsMode: PREF.adsMode, leanMode: PREF.leanMode, gyro: PREF.gyro, gyroSens: PREF.gyroSens, gyroAds: PREF.gyroAds });
    // Android and others need no permission for motion data; iPhones ask on a tap (gyroOn)
    if (PREF.gyro !== 'off' && !(window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === 'function')) IN.gyroAsk();
    HUD.st.dmgOn = PREF.dmgNums !== false;
    TUI.apply(PREF.touchLayout, PREF.touchAlpha);
    AU.setVol(PREF.vol, PREF.sfx, PREF.music);
    RP.st.enabled = PREF.killcam !== false;
  }
  // vertical field of view from the horizontal setting (measured on a 16:9 screen)
  // Body cam (round 5, the default; the helmet cam stays as a setting): a small camera clipped to the chest rig, about
  // 25 cm below the eyes, so it rides the torso: a heavier dip on each footfall, a sway and roll of the shoulders, and a
  // turn that trails the head a hair, and a roll into fast turns as the shoulders lead. Aiming brings the rifle to the eye
  // and the rig up with it, so the sights still line up. Its lens is much wider than the field of view setting: the final
  // pass bends it into a fisheye (the centre stays about as large as before, the edges curve and darken).
  const BODY = { down: 0.25, fwd: 0.07, adsDown: 0.06, bobY: 1.6, bobX: 1.35, roll: 2.1, yaw: 1.1, lag: 26, lagMax: 0.012, fovAdd: 6, fovMax: 132,
    turnRoll: 0.024, turnRollMax: 0.1 };
  const bodyCam = () => PREF.cam !== 'helmet';
  // the body-cam lens alone (fisheye bend, image circle, colour fringes, soft edges) over the helmet cam's clean picture
  const lensOn = () => PREF.lens !== false;
  // the body cam renders wide enough that, after the fisheye magnifies the centre, the middle of the picture shows about the
  // field of view setting (plus fovAdd); 1.04 is the corner of a 16:9 frame squared, where the lens is pinned
  const hfovDeg = () => {
    if (!bodyCam() && !lensOn()) return PREF.fov;
    // the lens alone: a very wide, nearly straight-line lens (about 130 degrees across, measured from body-cam game footage)
    if (!bodyCam()) return lerp(PREF.fov, GFX.TUNE.lens.hfov, PREF.fx);
    const k = GFX.TUNE.cam.barrel * PREF.fx, h = (PREF.fov + BODY.fovAdd) * DEG / 2;
    return Math.min(BODY.fovMax, 2 * Math.atan(Math.tan(h) * (1 + k * 1.04)) / DEG);
  };
  const vfov = () => 2 * Math.atan(Math.tan(hfovDeg() * DEG / 2) / (16 / 9));

  // ------------------------------------------------ boot
  async function boot() {
    try {
      GFX.st.antitile = q.anti; GFX.st.phone = touch;
      PROP.ARCH.fine = qname !== 'low'; // low tier skips the smallest architectural parts (about 6k triangles on Saltworks)
      GFX.init(cv);
      GFX.setMSAA(q.msaa);
      size();
      // the HD pack downloads in the background while the game starts
      HD.ev.change = hdNote; HD.ev.light = () => relight();
      if (PREF.hd) HD.want(true, PREF.map);
      progress(0.02, 'Generating materials');
      await nextFrame();
      await TG.generate(q.tex, p => progress(0.02 + p * 0.26));
      if (!MAP.DEFS[PREF.map]) PREF.map = 'saltworks';
      progress(0.3, 'Building ' + MAP.DEFS[PREF.map].name);
      await nextFrame();
      ctx = MAP.build(PREF.map); HD.setMap(PREF.map);
      progress(0.36, 'Baking light');
      await nextFrame();
      const info = await SC.build(ctx, q, (p, l) => progress(0.36 + p * 0.5, l === 'light' ? 'Baking light' : 'Baking ' + l), HD.light(PREF.map));
      window.__sl.bake = info;
      progress(0.87, 'Building operators and weapons');
      await nextFrame();
      MD.build();
      progress(0.9, 'Mapping routes');
      await nextFrame();
      NAV.build();
      progress(0.93, 'Synthesizing sound');
      await nextFrame();
      FX.init(ctx);
      await AU.init(ctx.rooms); AU.setMap(ctx);
      HUD.init(); HUD.setMap(ctx);
      IN.init(cv, $('touch'));
      applyPrefs();
      progress(1, 'Ready');
      $('boot').style.display = 'none';
      ready = true;
      if (touch) document.body.classList.add('touch');
      home();
      requestAnimationFrame(loop);
    } catch (e) {
      console.error(e);
      $('bootMsg').textContent = 'Could not start: ' + e.message;
      $('bootNote').textContent = 'This game needs WebGL 2. Try another browser or update your graphics drivers.';
    }
  }

  // ------------------------------------------------ switching maps: rebuild the world, bake its light, map its routes
  let loading = null;
  function loadMap(id) {
    if (loading) return loading;
    const D = MAP.DEFS[id] || MAP.DEFS.saltworks, B = $('boot');
    loading = (async () => {
      B.style.display = ''; B.classList.add('swap');
      progress(0.02, 'Building ' + D.name);
      await nextFrame(); await nextFrame();
      ctx = MAP.build(D.id); HD.setMap(D.id);
      const info = await SC.build(ctx, q, (p, l) => progress(0.08 + p * 0.8, l === 'light' ? 'Baking light' : 'Baking ' + l), HD.light(D.id));
      window.__sl.bake = info;
      progress(0.9, 'Mapping routes'); await nextFrame();
      NAV.build();
      FX.reset(); FX.init(ctx); AU.setMap(ctx); HUD.setMap(ctx);
      tagLine();
      // the menu's background match was on the old map
      if (state === 'menu') attract();
      progress(1, 'Ready');
      B.style.display = 'none'; B.classList.remove('swap');
      loading = null;
    })();
    return loading;
  }
  // the HD pack's light arrived, or the pack was switched off: rebuild this map's light. In a match it waits for the menu.
  function relight() {
    if (!ready || loading || state !== 'menu') return;
    const pre = HD.light(MAP.current);
    if (!!pre === !!SC.S.hd) return;
    // light baked ahead of time that this map's layout already turned down: do not bake the whole map again on the phone
    if (pre && window.__sl.bake && window.__sl.bake.preRejected === MAP.current) return;
    const B = $('boot'), label = l => pre ? 'Applying HD light' : l === 'light' ? 'Baking light' : 'Baking ' + l;
    loading = (async () => {
      B.style.display = ''; B.classList.add('swap');
      progress(0.05, label('light'));
      await nextFrame(); await nextFrame();
      window.__sl.bake = await SC.build(ctx, q, (p, l) => progress(0.05 + p * 0.9, label(l)), pre);
      progress(1, 'Ready');
      B.style.display = 'none'; B.classList.remove('swap');
      loading = null;
    })();
  }
  // light baked by path tracing leaves interiors darker (as they are): exposure may open further, as a camera does
  const expMax = () => SC.S.hd ? Math.max(8, ctx.def.expMax || 4.5) : ctx.def.expMax || 4.5;
  let hdT = 0;
  function hdText() {
    const s = HD.st, mb = x => (x / 1048576).toFixed(1);
    if (!PREF.hd) return `Off. Light ray-traced on a PC${HD.hasTex() ? ' and scanned materials' : ''}: about ${HD.MB()} MB, downloaded in the background while you play.`;
    if (s.phase === 'loading') return `HD pack: ${mb(s.got)} of ${s.total ? mb(s.total) : '…'} MB${s.light ? ' · light ready' : ''}${s.matsN ? ` · materials ${s.mats} of ${s.matsN}` : ''}`;
    if (s.phase === 'ready') return `HD pack ready${s.noTex ? ', light only: this device cannot read the compressed materials' : ''}.${MAP.current === HD.MAPS[0] ? '' : ' It shows on Saltworks.'}`;
    if (s.phase === 'error') return `The HD pack could not load (${s.err}). The normal graphics are in use.`;
    return '';
  }
  function hdNote() {
    const now = performance.now();
    if (HD.st.phase === 'loading' && now - hdT < 120) return;
    hdT = now;
    for (const id of ['sHDNote', 'hdLine']) { const el = $(id); if (el) el.textContent = hdText(); }
    $('hdLine').classList.toggle('hide', !PREF.hd);
  }

  // ------------------------------------------------ menus
  const panels = ['mHome', 'mPlay', 'mLoadout', 'mCareer', 'mSettings', 'mHelp', 'mPause'];
  let back = 'mHome';
  function panel(id) {
    for (const p of panels) $(p).classList.toggle('hide', p !== id);
    $('menu').classList.remove('hide');
    $('menu').classList.toggle('sub', id !== 'mHome' && id !== 'mPause');
    $(id).scrollTop = 0;
    const first = $(id).querySelector('button, input');
    if (first && !touch) first.focus({ preventScroll: true });
  }
  function hideMenu() { $('menu').classList.add('hide'); }
  // attract mode: the menu shows a bot match from over a soldier's shoulder
  function home() {
    state = 'menu'; paused = false;
    HUD.show(false); $('touch').classList.add('hide');
    IN.setEnabled(false); IN.unlock();
    $('menu').classList.remove('over');
    back = 'mHome'; panel('mHome'); rankBox();
    $('fullTip').classList.toggle('hide', !FS.tip());
    attract();
    AU.music(true); AU.duck(0.35);
    hdNote(); relight();
  }
  function attract() {
    MT.setup(ctx, { player: false, mode: PREF.mode, seed: (Math.random() * 1e6) | 0, diff: 'veteran', killLimit: 999, time: 99999 });
    FX.reset(); CAM.spec = null; CAM.specT = 0;
  }
  function opts(list, cur, on, extra = '') {
    return `<div class="opts">${list.map(([v, label, c]) => `<button class="opt ${c || ''}${String(v) === String(cur) ? ' on' : ''}" data-v="${v}" ${extra}>${label}</button>`).join('')}</div>`;
  }
  function bindOpts(root, sel, fn) {
    root.querySelectorAll(sel).forEach(box => box.addEventListener('click', e => {
      const b = e.target.closest('.opt'); if (!b || b.disabled) return;
      box.querySelectorAll('.opt').forEach(o => o.classList.toggle('on', o === b));
      AU.ui(); fn(b.dataset.v);
    }));
  }
  function playPanel() {
    const P = $('mPlay');
    const mapNote = () => { const D = MAP.DEFS[PREF.map]; return `${D.time}. ${D.blurb}`; };
    const Mo = MT.MODES[PREF.mode], ffa = PREF.mode === 'ffa';
    const lims = [20, 30, 40, 60].map(k => [k, MT.limitFor(PREF.mode, k) + (PREF.mode === 'zone' ? ' pts' : '')]);
    P.innerHTML = `<h2>Deploy · ${Mo.name.toLowerCase()}</h2>
      <label class="field">Call sign <input type="text" id="fName" maxlength="14" value="${HUD.esc(PREF.name)}"></label>
      <div class="field">Mode <span id="fMode">${opts(Object.keys(MT.MODES).map(id => [id, MT.MODES[id].name]), PREF.mode)}</span></div>
      <div class="field">Map <span id="fMap">${opts(MAP.ids.map(id => [id, MAP.DEFS[id].name]), PREF.map)}</span></div>
      <p class="muted" id="fMapNote">${mapNote()}</p>
      ${ffa ? '' : `<div class="field">Team <span id="fTeam">${opts([['blue', 'Blue', 'blue'], ['red', 'Red', 'red']], PREF.team)}</span></div>`}
      <div class="field">Bot skill <span id="fDiff">${opts([['recruit', 'Recruit'], ['regular', 'Regular'], ['veteran', 'Veteran']], PREF.diff)}</span></div>
      <div class="field">${PREF.mode === 'zone' ? 'Score limit' : 'Kill limit'} <span id="fKills">${opts(lims, PREF.killLimit)}</span></div>
      <div class="field">Time limit <span id="fTime">${opts([[300, '5 min'], [600, '10 min'], [900, '15 min']], PREF.time)}</span></div>
      <p class="muted">${Mo.blurb} You are back in the fight a few seconds after you go down${ffa ? ', wherever it is quietest' : ', at your garage'}.</p>
      <div class="row" style="justify-content:flex-start"><button class="btn big" data-go="start">Start match</button><button class="btn" data-go="loadout">Loadout</button><button class="btn" data-go="menu">Back</button></div>`;
    bindOpts(P, '#fMode .opts', v => { PREF.mode = v; save(); tagLine(); playPanel(); if (state === 'menu') attract(); });
    bindOpts(P, '#fMap .opts', v => { PREF.map = v; save(); $('fMapNote').textContent = mapNote(); });
    if (!ffa) bindOpts(P, '#fTeam .opts', v => { PREF.team = v; save(); });
    bindOpts(P, '#fDiff .opts', v => { PREF.diff = v; save(); });
    bindOpts(P, '#fKills .opts', v => { PREF.killLimit = +v; save(); });
    bindOpts(P, '#fTime .opts', v => { PREF.time = +v; save(); });
    $('fName').addEventListener('input', e => { PREF.name = e.target.value.replace(/[^\w .-]/g, '').slice(0, 14) || 'Operator'; save(); });
  }
  function statRows(id) {
    const s = WP.stats(id, PREF.loadout.primary === id ? PREF.loadout : {});
    const rows = [['Damage', s.d0 / 64], ['Range', s.r1 / 95], ['Fire rate', s.rpm / 900], ['Control', clamp(0.0075 / (s.rv + s.rh * 0.6), 0, 1)], ['Handling', clamp(0.13 / s.ads, 0, 1)], ['Mobility', (s.mv - 0.8) / 0.25], ['Magazine', s.mag / 75]];
    return rows.map(([k, v]) => `<span>${k}</span><i><b style="width:${Math.round(clamp(v, 0.04, 1) * 100)}%"></b></i>`).join('');
  }
  // ------------------------------------------------ career
  function rankBox() {
    const C = CR.C, r = CR.rank(C.lv), pct = C.lv >= CR.MAXLV ? 100 : C.xp / CR.need(C.lv) * 100;
    $('rankBox').innerHTML = `${CR.badge(C.lv, 40)}<div><b style="color:${r.col}">${r.name}</b><span>Level ${C.lv}${C.lv < CR.MAXLV ? ` · ${C.xp.toLocaleString()} / ${CR.need(C.lv).toLocaleString()} XP` : ''}</span><div class="xpbar"><i style="width:${pct.toFixed(1)}%"></i></div></div>`;
  }
  function careerPanel() {
    const P = $('mCareer'), C = CR.C, r = CR.rank(C.lv), top = C.lv >= CR.MAXLV, pct = top ? 100 : C.xp / CR.need(C.lv) * 100;
    const mins = Math.floor(C.time / 60), played = mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`;
    const stat = [['Matches', C.matches], ['Wins', C.wins], ['Win rate', C.matches ? Math.round(C.wins / C.matches * 100) + '%' : '–'], ['Kills', C.k], ['Deaths', C.d], ['K/D', (C.k / Math.max(1, C.d)).toFixed(2)],
      ['Assists', C.a], ['Headshots', C.hs], ['Accuracy', C.shots ? Math.round(C.hits / C.shots * 100) + '%' : '–'], ['Best streak', C.best], ['Longest kill', Math.round(C.far) + ' m'], ['Zones taken', C.cap], ['Time played', played]];
    const nC = Object.keys(WP.CAMOS).length;
    P.innerHTML = `<h2>Career</h2>
      <div class="rankHead">${CR.badge(C.lv, 64)}<div><b style="color:${r.col}">${r.name}</b><span>Level ${C.lv} of ${CR.MAXLV}${top ? '' : ` · ${C.xp.toLocaleString()} / ${CR.need(C.lv).toLocaleString()} XP to level ${C.lv + 1}`}</span><div class="xpbar"><i style="width:${pct.toFixed(1)}%"></i></div></div></div>
      <div class="cstats">${stat.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>
      <table class="ctab"><tr><th>Weapon</th><th>Kills</th><th>Heads</th><th>Finishes</th><th>Next finish</th></tr>${WP.PRIMARY.concat(WP.SECONDARY).map(id => {
        const w = CR.wrec(id), nx = CR.nextCamo(id);
        return `<tr><td>${WP.DEFS[id].name}</td><td>${w.k}</td><td>${w.hs}</td><td>${CR.countUnlocked(id)} / ${nC}</td><td>${nx ? `${WP.CAMOS[nx].name}: ${CR.progress(id, nx).text}` : 'All earned'}</td></tr>`;
      }).join('')}</table>
      <p class="muted">Each finished match adds your score plus a result bonus (victory +800, draw +400, defeat +250; in free-for-all first +800, top three +500) as experience. Ten ranks of five levels each. Weapon finishes unlock with kills and headshots with that weapon; pick them in the loadout. A match you leave early does not count.</p>
      <div class="row" style="justify-content:flex-start"><button class="btn" data-go="back">Back</button><button class="btn small" data-go="careerReset">Reset career</button></div>`;
  }
  const srgb = v => Math.round(Math.pow(clamp(v, 0, 1), 1 / 2.2) * 255);
  const css3 = (c, k = 1) => `rgb(${srgb(c[0] * k)},${srgb(c[1] * k)},${srgb(c[2] * k)})`;
  // a little preview of a finish
  function swatch(c) {
    if (!c.pat) return 'linear-gradient(135deg, #1d1e20, #3a3b3e 60%, #232426)';
    if (c.pat === 4) return `linear-gradient(135deg, ${css3(c.a, 1.5)}, ${css3(c.a)} 45%, ${css3(c.a, 0.45)})`;
    if (c.pat === 6) return `linear-gradient(120deg, ${css3(c.a)}, ${css3(c.b)} 50%, ${css3(c.c)})`;
    if (c.pat === 3) return `repeating-linear-gradient(115deg, ${css3(c.a)} 0 5px, ${css3(c.b)} 5px 8px, ${css3(c.c)} 8px 10px)`;
    if (c.pat === 2) return `conic-gradient(${css3(c.a)} 0 25%, ${css3(c.b)} 0 50%, ${css3(c.c)} 0 75%, ${css3(c.a)} 0) 0 0 / 9px 9px`;
    return `radial-gradient(circle at 30% 35%, ${css3(c.b)} 0 28%, transparent 30%), radial-gradient(circle at 75% 70%, ${css3(c.c)} 0 24%, transparent 26%), ${css3(c.a)}`;
  }
  function camoPicker(id) {
    const L = PREF.loadout, cur = L.camo[id] || 'factory', nx = CR.nextCamo(id);
    return `<div class="camos" data-id="${id}">${Object.keys(WP.CAMOS).map(k => {
      const c = WP.CAMOS[k], ok = CR.unlocked(id, k);
      return `<button class="camo${k === cur ? ' on' : ''}${ok ? '' : ' locked'}" data-c="${k}" title="${c.name}${ok ? '' : ': ' + CR.reqText(c) + ' with this weapon'}"${ok ? '' : ' disabled'}><i style="background:${swatch(c)}"></i>${c.name}</button>`;
    }).join('')}</div>${nx ? `<small class="muted">Next: ${WP.CAMOS[nx].name}, ${CR.progress(id, nx).text}</small>` : ''}`;
  }
  function loadoutPanel() {
    const P = $('mLoadout'), L = PREF.loadout;
    const d = WP.DEFS[L.primary];
    const att = (k, label, ok) => `<button class="opt${L[k] ? ' on' : ''}" data-k="${k}" ${ok ? '' : 'disabled style="opacity:.35"'}>${label}</button>`;
    P.innerHTML = `<h2>Loadout</h2>
      <div class="wlist">${WP.PRIMARY.map(id => `<button class="wcard${id === L.primary ? ' on' : ''}" data-w="${id}"><b>${WP.DEFS[id].name}</b><span>${WP.DEFS[id].cls}</span><em>${CR.wrec(id).k} kills · ${CR.countUnlocked(id)} finishes</em></button>`).join('')}</div>
      <div class="field">Optic <span id="fOptic">${d.geo.irons ? '<span class="muted">Iron sights (no rail)</span>' : opts([['iron', 'Iron'], ['reflex', 'Reflex'], ['holo', 'Holo'], ['x3', '3x'], ['x6', '6x']], L.optic)}</span></div>
      <div class="field">Attachments <div class="opts" id="fAtt">${att('comp', 'Compensator', true)}${att('grip', 'Foregrip', !d.geo.vgrip)}${att('xmag', 'Extended mag', L.primary !== 'breacher')}</div></div>
      <div class="field">Finish <div id="fCamo">${camoPicker(L.primary)}</div></div>
      <div class="field">Sidearm <span id="fSec">${opts(WP.SECONDARY.map(id => [id, WP.DEFS[id].name]), L.secondary)}</span></div>
      <div class="field">Sidearm finish <div id="fCamo2">${camoPicker(L.secondary)}</div></div>
      <div class="stats" id="fStats">${statRows(L.primary)}</div>
      <p class="muted">${d.name}: ${d.cls.toLowerCase()}, ${d.burst ? `${d.burst}-round bursts` : d.cycle === 'bolt' ? 'bolt action' : d.rpm + ' rounds per minute'}, ${d.mag}-round ${d.shell ? 'tube' : 'magazine'}. Sidearm: ${WP.DEFS[L.secondary].name} (${WP.DEFS[L.secondary].cls.toLowerCase()}). Two fragmentation grenades.${state === 'play' ? ' Optic, attachments and finishes change as soon as you resume; a different weapon arrives when you next deploy.' : ''}</p>
      <div class="row" style="justify-content:flex-start"><button class="btn big" data-go="${back === 'mPause' ? 'resume' : back === 'end' ? 'again' : 'play'}">${back === 'mPause' ? 'Resume' : 'Deploy'}</button><button class="btn" data-go="back">Back</button></div>`;
    P.querySelectorAll('.wcard').forEach(b => b.addEventListener('click', () => {
      L.primary = b.dataset.w; const dd = WP.DEFS[L.primary];
      if (dd.defOptic) L.optic = dd.defOptic; else if (L.optic === 'x6') L.optic = 'reflex';
      if (dd.geo.vgrip) L.grip = false; if (L.primary === 'breacher') L.xmag = false;
      save(); AU.ui(); loadoutPanel(); queueLoadout();
    }));
    bindOpts(P, '#fOptic .opts', v => { L.optic = v; save(); $('fStats').innerHTML = statRows(L.primary); queueLoadout(); });
    bindOpts(P, '#fSec .opts', v => { L.secondary = v; save(); loadoutPanel(); queueLoadout(); });
    P.querySelectorAll('.camos').forEach(box => box.addEventListener('click', e => {
      const b = e.target.closest('.camo'); if (!b || b.disabled) return;
      L.camo[box.dataset.id] = b.dataset.c; save(); AU.ui(); loadoutPanel(); queueLoadout();
    }));
    P.querySelectorAll('#fAtt .opt').forEach(b => b.addEventListener('click', () => { if (b.disabled) return; L[b.dataset.k] = !L[b.dataset.k]; b.classList.toggle('on', L[b.dataset.k]); save(); AU.ui(); $('fStats').innerHTML = statRows(L.primary); queueLoadout(); }));
  }
  function queueLoadout() { const P = MT.player; if (P) P.nextLoadout = cleanLoadout(PREF.loadout); }
  // what this device is running: its graphics chip, the quality in use, the picture size and the frame rate
  function gpuText() {
    const name = gpuName().replace(/^ANGLE \((.*)\)$/, '$1').replace(/, (OpenGL|Vulkan|Direct3D|D3D).*$/, '')
      .replace(/\s*\(0x[0-9a-f]+\)/i, '').replace(/\s+Direct3D.*$/, '') || 'not reported';
    const Q = { low: 'Low', medium: 'Medium', high: 'High' }[qname] || qname;
    const txt = `Graphics chip: ${name}. Running: ${Q}, picture ${GFX.st.w} × ${GFX.st.h} pixels${fps ? ', ' + fps + ' frames a second' : ''}${DYN.half ? ' (held at a steady 30 to keep the full picture)' : ''}.`;
    return txt.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);
  }
  function settingsPanel() {
    const P = $('mSettings');
    const rng = (id, label, min, max, step, v, fmt = x => x) => `<label class="field">${label}<span><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${v}"><span class="v" id="${id}V">${fmt(v)}</span></span></label>`;
    const tog = (id, label, v) => `<div class="field">${label}<span id="${id}">${opts([[1, 'On'], [0, 'Off']], v ? 1 : 0)}</span></div>`;
    const PRESS = [['tap', 'Tap'], ['hold', 'Hold'], ['mixed', 'Mixed']];
    const touchUI = touch || IN.mode === 'touch' || document.body.classList.contains('touch');
    P.innerHTML = `<h2>Settings</h2>
      <h3>Controls</h3>
      <div class="field">Scope (aim) <span id="sAdsM">${opts(PRESS, PREF.adsMode)}</span></div>
      <div class="field">Peek (lean) <span id="sLeanM">${opts(PRESS, PREF.leanMode)}</span></div>
      <p class="muted">Tap: press once to switch on, again to switch off. Hold: on while held. Mixed: a quick tap switches it on, a long press holds it.</p>
      ${touchUI ? rng('sTouch', 'Touch sensitivity', 0.2, 3, 0.05, PREF.touchSens) : rng('sSens', 'Mouse sensitivity', 0.2, 3, 0.05, PREF.sens)}
      ${rng('sAds', 'Aiming sensitivity', 0.3, 1.5, 0.05, PREF.adsSens)}
      ${touchUI ? rng('sSens', 'Mouse sensitivity', 0.2, 3, 0.05, PREF.sens) : rng('sTouch', 'Touch sensitivity', 0.2, 3, 0.05, PREF.touchSens)}
      ${rng('sPad', 'Gamepad sensitivity', 0.3, 2.5, 0.05, PREF.padSens)}
      ${tog('sInv', 'Invert look', PREF.invertY)}${tog('sAssist', 'Aim slowdown (touch, pad)', PREF.assist)}
      ${touchUI ? `<h3>Touch and gyroscope</h3>
      <div class="field">Gyroscope <span id="sGyro">${opts([['off', 'Off'], ['scope', 'Scope only'], ['on', 'Always']], PREF.gyro)}</span></div>
      <div class="field">Touch buttons <span><button class="btn small" data-go="hudEdit">Customise layout</button></span></div>
      ${rng('sGyroS', 'Gyro sensitivity (no scope)', 0.1, 4, 0.05, PREF.gyroSens, x => Math.round(x * 100) + '%')}
      ${rng('sGyroA', 'Gyro sensitivity (scope)', 0.1, 4, 0.05, PREF.gyroAds, x => Math.round(x * 100) + '%')}` : ''}
      <h3>Display</h3>
      ${tog('sDmg', 'Damage numbers (body and head)', PREF.dmgNums !== false)}
      <div class="field">Graphics <span id="sQ">${opts([['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], PREF.q)}</span></div>
      <p class="muted" id="sGpu">${gpuText()}</p>
      ${tog('sHD', 'HD test on Saltworks', PREF.hd)}
      <p class="muted" id="sHDNote">${hdText()}</p>
      ${rng('sScale', 'Render scale', 0.5, 1, 0.05, PREF.scale, x => Math.round(x * 100) + '%')}
      ${rng('sFov', 'Field of view', 70, 110, 1, PREF.fov, x => x + '°')}
      <div class="field">Camera <span id="sCam">${opts([['body', 'Body cam'], ['helmet', 'Helmet cam']], PREF.cam)}</span></div>
      <div class="field">Body cam lens <span id="sLens">${opts([['1', 'On'], ['0', 'Off']], PREF.lens !== false ? '1' : '0')}</span></div>
      ${rng('sFx', 'Camera look (lens, blur, noise, compression)', 0, 1, 0.05, PREF.fx, x => Math.round(x * 100) + '%')}
      ${rng('sBob', 'Head bob', 0, 1, 0.05, PREF.bob, x => Math.round(x * 100) + '%')}
      ${tog('sDyn', 'Steady frame rate (lowers the resolution when the phone or PC falls behind)', PREF.dynRes !== false)}${tog('sKill', 'Killcam after you go down', PREF.killcam !== false)}${tog('sFps', 'Show frame rate', PREF.showFps)}<div class="field">Frame rate limit (lower keeps phones cooler)<span id="sCap">${opts([[30, '30'], [60, '60'], [0, 'No limit']], PREF.fpsCap | 0)}</span></div>
      ${touch && FS.can() ? tog('sFull', 'Full screen (hides the browser bars)', PREF.fullscreen !== false) : ''}
      <h3>Sound</h3>
      ${rng('sVol', 'Master volume', 0, 1, 0.05, PREF.vol, x => Math.round(x * 100) + '%')}
      ${rng('sSfx', 'Effects volume', 0, 1, 0.05, PREF.sfx, x => Math.round(x * 100) + '%')}
      ${rng('sMus', 'Music volume', 0, 1, 0.05, PREF.music, x => Math.round(x * 100) + '%')}
      <p class="muted" id="sNote"></p>
      <div class="row" style="justify-content:flex-start"><button class="btn" data-go="back">Back</button><button class="btn small" data-go="reset">Reset to defaults</button></div>`;
    const bindR = (id, key, after) => { const el = $(id); el.addEventListener('input', () => { PREF[key] = +el.value; $(id + 'V').textContent = el.parentElement.querySelector('.v').textContent = fmtOf(id)(+el.value); save(); applyPrefs(); if (after) after(); }); };
    const pct = x => Math.round(x * 100) + '%', fmts = { sScale: pct, sFov: x => x + '°', sFx: pct, sBob: pct, sVol: pct, sSfx: pct, sMus: pct, sGyroS: pct, sGyroA: pct };
    const fmtOf = id => fmts[id] || (x => x);
    bindR('sScale', 'scale', size); bindR('sFov', 'fov'); bindR('sSens', 'sens'); bindR('sTouch', 'touchSens'); bindR('sPad', 'padSens'); bindR('sAds', 'adsSens');
    bindR('sFx', 'fx'); bindR('sBob', 'bob'); bindR('sVol', 'vol'); bindR('sSfx', 'sfx'); bindR('sMus', 'music');
    bindOpts(P, '#sInv .opts', v => { PREF.invertY = v === '1'; save(); applyPrefs(); });
    bindOpts(P, '#sAdsM .opts', v => { PREF.adsMode = v; save(); applyPrefs(); });
    bindOpts(P, '#sLeanM .opts', v => { PREF.leanMode = v; save(); applyPrefs(); });
    bindOpts(P, '#sDmg .opts', v => { PREF.dmgNums = v === '1'; save(); applyPrefs(); });
    if ($('sGyro')) {
      bindR('sGyroS', 'gyroSens'); bindR('sGyroA', 'gyroAds');
      bindOpts(P, '#sGyro .opts', v => {
        PREF.gyro = v; save(); applyPrefs();
        // the tap that picks it is the moment an iPhone may ask for motion access
        if (v !== 'off') IN.gyroAsk().then(ok => { $('sNote').textContent = ok ? '' : 'Motion access was refused, so the gyroscope cannot be used. Allow motion and orientation access for this site in the browser settings.'; });
      });
    }
    bindOpts(P, '#sAssist .opts', v => { PREF.assist = v === '1'; save(); applyPrefs(); });
    bindOpts(P, '#sFps .opts', v => { PREF.showFps = v === '1'; save(); });
    bindOpts(P, '#sCap .opts', v => { PREF.fpsCap = +v; save(); DYN.acc = DYN.n = DYN.slow = 0; DYN.half = false; DYN.bad = 0; });
    bindOpts(P, '#sDyn .opts', v => { PREF.dynRes = v === '1'; save(); dynRes(0, false); });
    bindOpts(P, '#sKill .opts', v => { PREF.killcam = v === '1'; save(); applyPrefs(); });
    if ($('sFull')) bindOpts(P, '#sFull .opts', v => { PREF.fullscreen = v === '1'; save(); if (PREF.fullscreen) FS.enter(); else FS.exit(); FS.hint(); });
    bindOpts(P, '#sHD .opts', v => { PREF.hd = v === '1'; save(); HD.want(PREF.hd, MAP.current); hdT = 0; hdNote(); relight(); });
    bindOpts(P, '#sCam .opts', v => { PREF.cam = v; save(); tagLine(); });
    bindOpts(P, '#sLens .opts', v => { PREF.lens = v === '1'; save(); });
    bindOpts(P, '#sQ .opts', v => { PREF.q = v; save(); $('sNote').innerHTML = (v === 'auto' ? autoQ() : v) === qname ? '' : 'Graphics quality changes after a reload. <button class="btn small" data-go="reload">Reload now</button>'; });
  }
  function helpPanel() {
    const k = a => IN.BIND[a].map(c => `<kbd>${IN.keyName(c)}</kbd>`).join(' ');
    $('mHelp').innerHTML = `<h2>How to play</h2>
      <p class="muted">Three modes. <b>Team deathmatch</b>: four against four, every kill scores for your team, first to the kill limit wins (or the leader when the clock runs out). <b>Zone control</b>: three zones; stand in one to take it, and every zone your team holds scores a point every 3 seconds. <b>Free-for-all</b>: eight operators, everyone for themselves. Health comes back a few seconds after you stop taking damage. Firing shows you on the enemy minimap for a moment. When an enemy takes you down you see the last seconds through their helmet camera; skip it with fire, jump or a tap. Every finished match earns experience for your career, and kills and headshots with a weapon unlock finishes for it in the loadout.</p>
      <div class="keys">
        <span>${k('fwd')} ${k('left')} ${k('back')} ${k('right')}</span><span>Move</span>
        <span><kbd>Mouse</kbd></span><span>Look · left button fires · right button aims</span>
        <span>${k('sprint')}</span><span>Sprint (crouch while sprinting to slide)</span>
        <span>${k('crouch')} / ${k('crouchHold')}</span><span>Crouch (toggle / hold)</span>
        <span>${k('jump')}</span><span>Jump, or climb over low cover</span>
        <span>${k('leanL')} ${k('leanR')}</span><span>Lean around corners</span>
        <span>${k('reload')}</span><span>Reload</span>
        <span>${k('nade')}</span><span>Grenade: hold to cook, release to throw</span>
        <span>${k('slot1')} ${k('slot2')} ${k('swap')} <kbd>Wheel</kbd></span><span>Switch weapons</span>
        <span>${k('score')} · ${k('map')}</span><span>Scoreboard · big map</span>
        <span>${k('pause')}</span><span>Pause</span>
      </div>
      <p class="muted">Gamepad: left stick moves, right stick looks, right trigger fires, left trigger aims, A jump, B crouch, X reload, Y switch, right bumper grenade, left stick click sprint, d-pad lean, Start pause.<br>
      Touch: drag the left side to move (push the stick up past the ring to run), drag the right side to look, the large button fires (drag it to aim while firing). Scope, crouch, jump, reload, grenade, peek left and right, and sprint lock have their own buttons; move and resize them in Settings, Customise layout, where you can also switch on the gyroscope. Tap a weapon name to switch and the minimap to open the big map. On phones and tablets the game goes full screen when you tap (switch it off in Settings); on an iPhone, add it to your home screen for full screen.</p>
      <div class="row" style="justify-content:flex-start"><button class="btn" data-go="back">Back</button></div>`;
  }
  // every menu button goes through here
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-go]'); if (!b) return;
    const go = b.dataset.go;
    AU.unlock(); AU.ui(); if (go !== 'reload') FS.enter();
    if ((go === 'start' || go === 'again' || go === 'resume') && PREF.gyro !== 'off') IN.gyroAsk();
    if (go === 'play') { playPanel(); panel('mPlay'); }
    else if (go === 'start' || go === 'again') startMatch();
    else if (go === 'loadout') { if (state === 'end') back = 'end'; else if (state !== 'play') back = $('mPlay').classList.contains('hide') ? 'mHome' : 'mPlay'; loadoutPanel(); if (state === 'end') { $('end').classList.add('hide'); } panel('mLoadout'); }
    else if (go === 'settings') { settingsPanel(); panel('mSettings'); }
    else if (go === 'hudEdit') {
      // the editor sits over the live map (the menu's bot match, or the paused match); the menu comes back after it
      hideMenu();
      TUI.edit(PREF.touchLayout, PREF.touchAlpha, res => {
        if (res) { PREF.touchLayout = res.layout; PREF.touchAlpha = res.alpha; save(); applyPrefs(); }
        settingsPanel(); panel('mSettings'); if (state === 'play') $('menu').classList.add('over');
      });
    }
    else if (go === 'career') { careerPanel(); panel('mCareer'); }
    else if (go === 'careerReset') { if (b.dataset.sure) { CR.reset(); PREF.loadout = cleanLoadout(PREF.loadout); save(); careerPanel(); rankBox(); } else { b.dataset.sure = '1'; b.textContent = 'Erase all progress? Click again'; } }
    else if (go === 'help') { helpPanel(); panel('mHelp'); }
    else if (go === 'back') { if (back === 'end') { hideMenu(); $('end').classList.remove('hide'); } else if (back === 'mPlay') { playPanel(); panel('mPlay'); } else panel(back); }
    else if (go === 'home') home();
    else if (go === 'menu') { back = 'mHome'; panel('mHome'); rankBox(); }
    else if (go === 'resume') resume();
    else if (go === 'leave') home();
    else if (go === 'reset') { Object.assign(PREF, DEF, { loadout: PREF.loadout, name: PREF.name }); save(); applyPrefs(); size(); settingsPanel(); }
    else if (go === 'reload') location.reload();
  });
  document.addEventListener('pointerover', e => { if (e.pointerType === 'mouse' && e.target.closest && e.target.closest('.btn, .opt, .wcard') && !e.target.closest('.btn, .opt, .wcard').contains(e.relatedTarget)) AU.ui('hover'); });
  addEventListener('pointerdown', () => AU.unlock(), { capture: true });
  // full screen when a tap ends with no finger left on the screen (the setting's own switch is left to its handler)
  addEventListener('touchend', e => { if (!e.touches.length && !(e.target.closest && e.target.closest('#sFull'))) FS.enter(); }, { capture: true, passive: true });
  addEventListener('keydown', () => AU.unlock(), { capture: true });

  // ------------------------------------------------ match flow
  function startMatch() {
    AU.unlock(); DYN.since = performance.now();
    if (!MAP.DEFS[PREF.map]) PREF.map = 'saltworks';
    if (MAP.current !== PREF.map) { hideMenu(); state = 'loading'; loadMap(PREF.map).then(startMatch); return; }
    PREF.loadout = cleanLoadout(PREF.loadout);
    MT.setup(ctx, { player: true, mode: PREF.mode, team: PREF.team, name: PREF.name, loadout: Object.assign({}, PREF.loadout), diff: PREF.diff, killLimit: PREF.killLimit, time: PREF.time, seed: (Math.random() * 1e6) | 0 });
    FX.reset(); HUD.reset(); SC.resetVM(); IN.resetToggles();
    state = 'play'; paused = false; endT = 0; CAM.first = true; CAM.deathInit = false;
    hideMenu(); HUD.show(true);
    const useTouch = touch || IN.mode === 'touch';
    document.body.classList.toggle('touch', useTouch);
    $('touch').classList.toggle('hide', !useTouch);
    IN.setEnabled(true);
    if (!useTouch) IN.lock();
    AU.music(false); AU.duck(1);
  }
  function pause() {
    if (state !== 'play' || paused) return;
    paused = true; IN.setEnabled(false); IN.unlock();
    $('menu').classList.add('over'); back = 'mPause'; panel('mPause');
    $('touch').classList.add('hide');
  }
  function resume() {
    if (state !== 'play') return;
    paused = false; hideMenu(); $('menu').classList.remove('over'); DYN.since = performance.now();
    // scope and attachment changes made in the pause menu are fitted now; another weapon waits for the next spawn
    const P = MT.player;
    if (P && P.nextLoadout && P.refit(P.nextLoadout)) P.nextLoadout = null;
    IN.setEnabled(true);
    const useTouch = document.body.classList.contains('touch');
    $('touch').classList.toggle('hide', !useTouch);
    if (!useTouch) IN.lock();
  }
  // Esc both releases the pointer lock and may arrive as a key press: ignore a second toggle right after the first
  let pauseAt = 0;
  IN.on('pause', () => { if (TUI.editing) return; const n = performance.now(); if (n - pauseAt < 400) return; pauseAt = n; if (state === 'play') (paused ? resume() : pause()); });
  EV.on('end', () => { if (state === 'play') { state = 'ending'; endT = 2.8; } });
  // your own shot kicks the scope's eye box (the shadow jumps and settles)
  EV.on('fire', e => { if (e.so === MT.player && CAM.scoped) { SCOPE.vy -= 1.6 * (e.s.kick || 1); SCOPE.vx += (Math.random() - 0.5) * 0.8; SCOPE.t = Math.min(1, SCOPE.t + 0.25); } });
  IN.on('skip', () => RP.stop());
  $('kc').addEventListener('click', () => RP.stop());
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') pause(); });

  // ------------------------------------------------ camera
  const tmpV = [0, 0, 0];
  // the first-person motion (AN.vmUpdate) drives the camera's footfalls, landings and recoil; the gun on its springs follows it
  function playerCam(P, dt) {
    const s = P.w.s, ads = easeInOut(clamp(P.ads, 0, 1)), spr = P.sprint;
    const b0 = camBasis(P.yaw, 0), V = AN.VMS, live = V.alive && V.so === P, C = V.cam, bob = V.bob, k = PREF.bob;
    // footfalls (the head drops as the weight lands on each leg and sways over two steps), landings and recoil push
    const bc = bodyCam(), BX = bc ? BODY.bobX : 1, BY = bc ? BODY.bobY : 1, BR = bc ? BODY.roll : 1;
    const bx = live ? bob[3] * k * BX + C[3] : 0, by = live ? bob[4] * k * BY + C[4] * (0.5 + 0.5 * k) : 0, bz = live ? C[5] : 0;
    const bf = camBasis(P.yaw, P.pitch).f;
    // body cam: the chest mount, below and a little in front of the eyes (rising toward the eye as the rifle comes up)
    const md = bc ? lerp(BODY.down, BODY.adsDown, ads) * (1 - 0.25 * (P.crouch || 0)) : 0, mf = bc ? BODY.fwd * (1 - ads) : 0;
    V3.set(CAM.eye, P.eye[0] + b0.r[0] * bx - bf[0] * bz - b0.f[0] * -mf, P.eye[1] + by - bf[1] * bz - md, P.eye[2] + b0.r[2] * bx - bf[2] * bz - b0.f[2] * -mf);
    // strafing tilts the camera a touch; leaning rolls it; footfalls and shots shake it a little
    const vr = P.vel[0] * b0.r[0] + P.vel[2] * b0.r[2];
    CAM.rollB = damp(CAM.rollB || 0, -P.lean * 0.15 - vr * 0.004 * k * BR, 10, dt);
    // body cam: the shoulders lead a fast turn, so the chest (and the camera on it) rolls into it
    const yr = CAM.lastYaw === undefined || !bc || !live ? 0 : wrapAng(P.yaw - CAM.lastYaw) / Math.max(dt, 1e-3);
    CAM.lastYaw = P.yaw;
    CAM.turnRoll = damp(CAM.turnRoll || 0, clamp(yr * BODY.turnRoll, -BODY.turnRollMax, BODY.turnRollMax) * k * (1 - ads), 6, dt);
    CAM.roll = CAM.rollB + CAM.turnRoll + (live ? bob[2] * k * BR + C[2] : 0);
    // body cam: the torso turns with each stride and trails a quick turn of the head (none while aiming down the sights)
    let ty = 0;
    if (bc && live) {
      if (CAM.torso === undefined || CAM.torsoSo !== P || Math.abs(wrapAng(P.yaw - CAM.torso)) > 1.0) { CAM.torso = P.yaw; CAM.torsoSo = P; }
      CAM.torso = dampAng(CAM.torso, P.yaw, BODY.lag, dt);
      ty = (clamp(wrapAng(CAM.torso - P.yaw), -BODY.lagMax, BODY.lagMax) + bob[3] * BODY.yaw * k) * (1 - ads);
    } else CAM.torso = undefined;
    // shake from blasts and near misses
    const sh = FX.V.shake * 0.02 + FX.V.supp * 0.004;
    CAM.yaw = P.yaw + ty + (sh ? (vnoise(t * 23, 1.3, 0) - 0.5) * sh : 0) + (live ? C[1] : 0);
    CAM.pitch = clamp(P.pitch + (live ? C[0] : P.kick * 0.006) + (sh ? (vnoise(t * 19, 7.1, 0) - 0.5) * sh : 0), -1.5, 1.5);
    // zoom: optics magnify, sprinting widens a little
    const zoom = lerp(1, s.zoom, ads);
    CAM.scoped = !!s.scope && P.ads > 0.94 && P.alive;
    CAM.fov = vfov() / (CAM.scoped ? s.zoom : zoom) * (1 + spr * 0.045);
    CAM.zoom = CAM.scoped ? s.zoom : zoom;
  }
  function deathCam(P, dt) {
    const m = P.pose.m, h = [m[4 * 16 + 12], m[4 * 16 + 13] + 0.35, m[4 * 16 + 14]];
    if (!CAM.deathInit) { CAM.deathYaw = P.yaw; CAM.deathPitch = P.pitch; CAM.deathInit = true; }
    V3.copy(CAM.eye, h);
    const k = HUD.st.killer;
    if (k && k.alive) {
      const dx = k.eye[0] - h[0], dy = k.eye[1] - h[1], dz = k.eye[2] - h[2];
      CAM.deathYaw = dampAng(CAM.deathYaw, Math.atan2(-dx, -dz), 3, dt);
      CAM.deathPitch = damp(CAM.deathPitch, Math.atan2(dy, Math.hypot(dx, dz)), 3, dt);
    } else CAM.deathPitch = damp(CAM.deathPitch, -0.2, 1, dt);
    CAM.yaw = CAM.deathYaw; CAM.pitch = CAM.deathPitch; CAM.roll = damp(CAM.roll, 0.25, 2, dt);
    CAM.fov = vfov() * 0.85; CAM.scoped = false; CAM.zoom = 1;
  }
  // menu camera: over the shoulder of a bot, switching every few seconds
  function specCam(dt) {
    CAM.specT -= dt;
    let so = CAM.spec;
    if (!so || !so.alive || CAM.specT <= 0) {
      const alive = MT.soldiers.filter(s => s.alive);
      if (alive.length) { const busy = alive.filter(s => s.brain && s.brain.target); const pool = busy.length ? busy : alive; so = pool[Math.floor(Math.random() * pool.length)]; }
      CAM.spec = so; CAM.specT = 9; CAM.first = true;
    }
    if (!so) return;
    const b = camBasis(so.yaw, so.pitch * 0.5 - 0.06);
    const want = [so.eye[0] - b.f[0] * 1.9 + b.r[0] * 0.55, so.eye[1] + 0.3 - b.f[1] * 1.2, so.eye[2] - b.f[2] * 1.9 + b.r[2] * 0.55];
    const d = V3.sub(tmpV, want, so.eye), L = V3.len(d);
    const hit = W.ray(so.eye[0], so.eye[1], so.eye[2], d[0] / L, d[1] / L, d[2] / L, L, W.SOLID);
    const k = hit >= 0 ? Math.max(0.2, hit - 0.25) / L : 1;
    const target = [so.eye[0] + d[0] * k, so.eye[1] + d[1] * k, so.eye[2] + d[2] * k];
    if (CAM.first) { V3.copy(CAM.eye, target); CAM.yaw = so.yaw; CAM.pitch = so.pitch * 0.5 - 0.06; CAM.first = false; }
    for (let i = 0; i < 3; i++) CAM.eye[i] = damp(CAM.eye[i], target[i], 6, dt);
    CAM.yaw = dampAng(CAM.yaw, so.yaw, 5, dt); CAM.pitch = damp(CAM.pitch, so.pitch * 0.5 - 0.06, 5, dt); CAM.roll = 0;
    CAM.fov = 60 * DEG; CAM.scoped = false; CAM.zoom = 1;
  }

  // aim slowdown for touch and gamepads: the look slows when the crosshair crosses a visible enemy
  function assist(P) {
    if (!PREF.assist || IN.mode === 'kbm' || !P.alive) return 1;
    const f = camBasis(P.yaw, P.pitch).f;
    for (const o of MT.soldiers) {
      if (!o.alive || !MT.foe(o, P)) continue;
      const c = AN.boneCentre(o.pose, 2, tmpV), dx = c[0] - P.eye[0], dy = c[1] - P.eye[1], dz = c[2] - P.eye[2], L = Math.hypot(dx, dy, dz);
      if (L > 70) continue;
      const cos = (dx * f[0] + dy * f[1] + dz * f[2]) / L;
      if (cos > Math.cos(Math.max(2.2 * DEG, 0.55 / L)) && W.clear(P.eye, c, W.SIGHT)) return 0.55;
    }
    return 1;
  }

  // Body cam: where the shot goes, on screen. Shots leave from the eyes along the aim, the camera sits on the chest (and
  // trails the head a little), so the aim point shows above the centre up close; it is found along the aim (smoothed in
  // distance so it glides over edges) and projected through the camera and its lens, for the crosshair and hit marker.
  const AIM = { d: 30, p: [0, 0, 0], dir: [0, 0, 0] };
  CAM.aimPx = null; CAM.tag = 'BC';
  function aimPoint(so, b, dt) {
    CAM.tag = bodyCam() ? 'BC' : 'HC';
    if (!so) { CAM.aimPx = null; return; }
    const f = camBasis(so.yaw, so.pitch).f, e = so.eye;
    const hit = W.ray(e[0], e[1], e[2], f[0], f[1], f[2], 250, W.SOLID), d = clamp(hit >= 0 ? hit : 250, 0.5, 250);
    AIM.d = Math.exp(damp(Math.log(AIM.d), Math.log(d), 14, dt));
    V3.set(AIM.dir, e[0] + f[0] * AIM.d - CAM.eye[0], e[1] + f[1] * AIM.d - CAM.eye[1], e[2] + f[2] * AIM.d - CAM.eye[2]);
    const dz = V3.dot(AIM.dir, b.f), W2 = VP.w, H2 = VP.h, tf = Math.tan(CAM.fov / 2);
    if (dz < 0.05) { CAM.aimPx = null; return; }
    const w = GFX.warp(W2 / 2 + V3.dot(AIM.dir, b.r) / dz / tf * (H2 / 2), H2 / 2 - V3.dot(AIM.dir, b.u) / dz / tf * (H2 / 2), W2, H2);
    CAM.aimPx = CAM.aimPx || [0, 0]; CAM.aimPx[0] = w[0] - W2 / 2; CAM.aimPx[1] = w[1] - H2 / 2;
  }

  // ------------------------------------------------ frame
  const vmMz = [0, 0, 0], vmW = new Float32Array(16), LOOK = [0, 0];
  function frame(dt) {
    const P = MT.player;
    let pcmd = null;
    const live = state === 'play' && !paused && P;
    if (live) IN.assist = assist(P);
    const c = IN.cmd(dt, P ? { zoom: CAM.zoom || 1, ads: P.ads, alive: P.alive, crouch: P.crouch, cur: P.cur, slide: P.slide } : {});
    if (live) {
      pcmd = c;
      // look is applied every frame (smooth at any refresh rate); the rest goes through the simulation
      if (P.alive) { P.yaw = wrapAng(P.yaw + pcmd.dyaw); P.pitch = clamp(P.pitch + pcmd.dpitch, -1.45, 1.45); }
      LOOK[0] = pcmd.dyaw; LOOK[1] = pcmd.dpitch;
      const go = pcmd.respawn;
      pcmd.dyaw = 0; pcmd.dpitch = 0; pcmd.respawn = !RP.busy;
      if (go && RP.st.on && RP.st.t > 0.35) RP.stop();
      HUD.big = IN.ui.map;
    }
    // simulation in steps of at most 1/50 s
    const simulate = state === 'menu' || state === 'ending' || (state === 'play' && !paused);
    if (simulate) {
      const slow = state === 'ending' ? 0.35 : 1;
      const n = Math.max(1, Math.ceil(dt * slow / 0.02)), h = dt * slow / n;
      for (let i = 0; i < n; i++) {
        MT.update(h, pcmd);
        if (pcmd) { pcmd.firePressed = false; pcmd.jump = false; pcmd.reload = false; pcmd.sw = -1; }
      }
      FX.update(dt * slow);
      if (state === 'play' && P) { RP.record(MT.time); RP.update(dt * slow); }
    }
    if (RP.st.on && state !== 'play' && state !== 'ending') RP.stop();
    if (state === 'ending') {
      endT -= dt;
      if (endT <= 0) {
        state = 'end'; IN.setEnabled(false); IN.unlock(); $('touch').classList.add('hide');
        HUD.endScreen(HUD.st.endData || { winner: MT.st.winner, reason: MT.st.reason, score: MT.st.score, board: MT.board() });
        HUD.board(false); AU.music(true);
      }
    }
    // camera
    const playing = (state === 'play' || state === 'ending' || state === 'end') && P;
    const kc = playing && RP.st.on ? RP.st : null, view = kc ? kc.k : P;
    const firstPerson = playing && view.alive;
    // first-person motion: the player's own look drives the sway; the killcam's ghost is measured from its aim
    if (firstPerson) AN.vmUpdate(view, dt, t, kc ? null : LOOK); else AN.vmUpdate(null);
    LOOK[0] = LOOK[1] = 0;
    if (kc) playerCam(view, dt);
    else if (playing) { if (P.alive) { playerCam(P, dt); CAM.deathInit = false; } else deathCam(P, dt); }
    else specCam(dt);
    FX.V.viewer = playing ? view : CAM.spec; FX.V.thirdPerson = !firstPerson; FX.V.motes = !bodyCam();
    AU.listen(CAM.eye, CAM.yaw, playing ? view : null);
    AU.update(dt, state === 'play' || state === 'ending');
    FX.rain(CAM.eye, simulate ? dt : 0);
    const b = camBasis(CAM.yaw, CAM.pitch, CAM.roll);
    CAM.b = b;
    // camera look: wide lens, sensor grain, chromatic fringes (helmet cam: calmer when aiming); the body cam's own look
    // (gfx.js TUNE.cam) is scaled by the "camera look" setting
    const ads = firstPerson ? easeInOut(view.ads) : 0, fxK = PREF.fx, bodyK = bodyCam() ? fxK : 0;
    const hp = playing ? P.hp : 100;
    // motion blur follows the turn rate; a jump of more than ~20 degrees is a cut (spawn, new spectator target) and gets none
    CAM.dYaw = wrapAng(CAM.yaw - (CAM.lastYaw === undefined ? CAM.yaw : CAM.lastYaw)); CAM.dPitch = CAM.pitch - (CAM.lastPitch === undefined ? CAM.pitch : CAM.lastPitch);
    CAM.lastYaw = CAM.yaw; CAM.lastPitch = CAM.pitch;
    if (Math.abs(CAM.dYaw) > 0.35 || Math.abs(CAM.dPitch) > 0.35) CAM.dYaw = CAM.dPitch = 0;
    const turnX = CAM.dYaw, turnY = CAM.dPitch;
    // scope eye box (PUBG-like): the shadow follows turning, walking, breathing and recoil on a spring; it starts closed
    // when the scope comes up and opens as the eye settles behind it
    if (CAM.scoped) {
      const S = SCOPE, sp = P ? Math.hypot(P.vel[0], P.vel[2]) : 0;
      if (!S.on) { S.on = true; S.t = 1; S.x = 0; S.y = -0.06; S.vx = S.vy = 0; }
      S.t = Math.max(Math.min(1, sp / 4) * 0.55, S.t - dt * 3.2);
      const ix = clamp(-turnX / Math.max(dt, 1e-3) * 0.02, -0.14, 0.14), iy = clamp(turnY / Math.max(dt, 1e-3) * 0.02, -0.14, 0.14);
      const bob = sp > 0.3 ? Math.sin(t * 7.5) * 0.012 * Math.min(1, sp / 4) : 0;
      const tx = ix + Math.sin(t * 0.9) * 0.006 + bob, ty = iy + Math.sin(t * 0.63 + 1) * 0.006 + Math.abs(bob) * 0.6;
      S.vx += ((tx - S.x) * 90 - S.vx * 12) * dt; S.vy += ((ty - S.y) * 90 - S.vy * 12) * dt;
      S.x += S.vx * dt; S.y += S.vy * dt;
      S.x = clamp(S.x, -0.2, 0.2); S.y = clamp(S.y, -0.2, 0.2);
    } else SCOPE.on = false;
    const post = {
      body: bodyK, lensB: bodyCam() ? 0 : lensOn() ? fxK : 0, blur: fxK, prevB: camBasis(CAM.yaw - turnX, CAM.pitch - turnY, CAM.roll),
      lens: CAM.scoped ? 0 : lerp(0.025, 0.01, ads) * fxK, chroma: (CAM.scoped ? 0.0004 : 0.0009) * fxK, vignette: 0.2 + FX.V.supp * 0.25 + (kc ? 0.12 : playing && !P.alive ? 0.3 : 0),
      // night maps let auto exposure open further and show more sensor noise
      grain: ((0.022 + FX.V.supp * 0.03) * fxK + 0.008 + (kc ? 0.025 : 0)) * (ctx.def.grain || 1), expComp: 1.0, expMax: expMax(), time: t, bloom: 0.04, dt,
      hurt: playing && P.alive ? clamp((55 - hp) / 55, 0, 1) * 0.85 + FX.V.hurt * 0.25 : 0, flash: FX.V.flash, desat: kc ? 0.22 + FX.V.supp * 0.25 : playing && !P.alive ? 0.75 : FX.V.supp * 0.25,
      scope: CAM.scoped ? 0.435 : 0, scopeX: SCOPE.x, scopeY: SCOPE.y, scopeT: SCOPE.t,
    };
    const vmFov = lerp(bodyK > 0 ? 60 : 64, 54, ads) * DEG;
    SC.frame({
      eye: CAM.eye, yaw: CAM.yaw, pitch: CAM.pitch, roll: CAM.roll, fov: CAM.fov, time: t, dt, post, lights: FX.lightList(CAM.eye),
      dyn: () => { SC.shadows(kc ? kc.ghosts : MT.soldiers, CAM.eye); SC.nades(true, kc ? kc.nades : WP.nades); FX.drawObjects(true); },
      draw: () => { SC.soldiers(kc ? kc.ghosts : MT.soldiers, firstPerson ? view : null); SC.nades(false, kc ? kc.nades : WP.nades); FX.drawObjects(false); },
      decals: () => FX.decals(),
      sprites: () => FX.sprites(),
      vm: firstPerson ? () => {
        const v = SC.viewModel(view, { eye: CAM.eye, b }, dt, t, { fov: vmFov, hide: CAM.scoped, body: bodyCam() ? 1 : 0, side: touch || IN.mode === 'touch' ? 1 : 0, sprites: () => FX.vmSprites() });
        if (v) { vmW.set(v.w); FX.V.vmW = vmW; M4.tp(vmMz, vmW, view.w.s.pts.muzzle); FX.V.vmMuzzle = vmMz; }
      } : null,
    });
    if (!firstPerson) { FX.V.vmW = null; FX.V.vmMuzzle = null; }
    aimPoint(firstPerson && !kc && bodyCam() ? view : null, b, dt);
    // HUD
    if (state === 'play' || state === 'ending') {
      HUD.update(dt, { so: P, fov: CAM.fov, ads: P.ads, spread: P.alive ? WP.spread(P, P.w) : 0, scoped: CAM.scoped, fps: PREF.showFps ? fps : 0, res: DYN.k, mmZoom: 1, cam: CAM, replay: RP.st });
      HUD.board(state === 'play' && (IN.ui.score || IN.ui.padScore) && !paused);
    }
  }
  function loop(now) {
    // frame-rate limit: draw every n-th display refresh, so frames stay evenly spaced (a 60 limit on a 120 Hz phone draws
    // every second refresh; on a 90 Hz one, every refresh rather than an uneven 45 or 60)
    if (DISP.prev) { const g = now - DISP.prev; if (g > 3 && g < 50) DISP.dt = Math.min(DISP.dt * 1.002, g); }
    DISP.prev = now;
    const cap = capNow(), every = cap ? Math.max(1, Math.floor(1000 / DISP.dt / cap + 0.25)) : 1;
    DISP.every = every;
    if (++DISP.skip < every) { requestAnimationFrame(loop); return; }
    DISP.skip = 0;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now; t += dt;
    fpsN++; fpsT += dt; if (fpsT >= 0.5) { fps = Math.round(fpsN / fpsT); fpsN = 0; fpsT = 0; }
    // the size comes from resize events; once a second (at the start of the frame, before the HUD writes) it is read
    // directly in case an event was missed
    if ((DISP.vpT = (DISP.vpT || 0) + dt) > 1) { DISP.vpT = 0; VP.read(); }
    if (VP.w !== SIZE.w || VP.h !== SIZE.h) size();
    if (!window.__sl.paused && !loading) frame(dt);
    // the first frames after a pause or a menu are often slow for other reasons: only count frames of live play
    dynRes(dt, state === 'play' && !paused && !loading && !window.__sl.paused && last - (DYN.since || 0) > 1000);
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------ debug hook for tests and screenshots
  window.__sl = {
    paused: false, q: qname, scope: SCOPE,
    get state() { return state; }, get ready() { return ready; }, get ctx() { return ctx; },
    // start a match now; o overrides the preferences for this match
    start(o = {}) { Object.assign(PREF, o); startMatch(); return this.stats(); },
    // build and bake another map (resolves when it is ready)
    map(id) { PREF.map = id; return loadMap(id); },
    // advance the game n frames of dt seconds with a fixed player command, then render once
    step(n = 1, cmd = {}, dt = 1 / 60) {
      const P = MT.player;
      for (let i = 0; i < n; i++) {
        if (P && P.alive && cmd.dyaw) P.yaw += cmd.dyaw; if (P && P.alive && cmd.dpitch) P.pitch = clamp(P.pitch + cmd.dpitch, -1.45, 1.45);
        MT.update(dt, Object.assign({}, MT.IDLE, cmd, { dyaw: 0, dpitch: 0, respawn: !RP.busy })); FX.update(dt); t += dt;
        if (P && P.alive && !RP.st.on) AN.vmUpdate(P, dt, t, [cmd.dyaw || 0, cmd.dpitch || 0]);
        if (state === 'play' && MT.player) { RP.record(MT.time); RP.update(dt); }
      }
      this.paused = true; CAM.lastYaw = CAM.lastPitch = undefined; frame(0.0001); return this.stats();
    },
    // one frame while the player turns by (dyaw, dpitch) radians in 1/60 s (motion blur and rolling shutter in screenshots)
    turnFrame(dyaw = 0.07, dpitch = 0) {
      const P = MT.player; if (!P) return this.stats();
      this.paused = true; P.yaw += dyaw; P.pitch += dpitch; LOOK[0] = dyaw; LOOK[1] = dpitch; frame(1 / 60); return this.stats();
    },
    cam(x, y, z, yaw, pitch, fovDeg) {
      this.paused = true; state = state === 'menu' ? 'menu' : state;
      const b = camBasis(yaw || 0, pitch || 0);
      SC.frame({ eye: [x, y, z], yaw: yaw || 0, pitch: pitch || 0, roll: 0, fov: (fovDeg || 70) * DEG, time: t, dt: 0.016, lights: FX.lightList([x, y, z]), post: { lens: 0.02, chroma: 0.0009, vignette: 0.2, grain: 0.03 * (ctx.def.grain || 1), expComp: 1, expMax: expMax(), time: t, bloom: 0.04, dt: 0.016 }, draw: () => { SC.soldiers(MT.soldiers, null); SC.nades(false); FX.drawObjects(false); }, dyn: () => SC.shadows(MT.soldiers, [x, y, z]), sprites: () => FX.sprites(), decals: () => FX.decals() });
      return this.stats();
    },
    stats: () => ({ state, ready, draws: GFX.stats.draws, tris: GFX.stats.tris, w: GFX.st.w, h: GFX.st.h, fps, score: Object.assign({}, MT.st.score), phase: MT.phase, time: MT.time, fx: FX.counts, audio: AU.ready }),
    player: () => { const P = MT.player; return P ? { pos: P.pos.slice(), yaw: P.yaw, pitch: P.pitch, hp: P.hp, alive: P.alive, ammo: P.w && P.w.ammo, weapon: P.w && P.w.s.id, k: P.st.k, d: P.st.d } : null; },
    pause, resume, home, prefs: PREF, CAM, fs: FS,
    // the modules themselves, for tests and debugging
    mod: { GFX, TG, BK, HD, SCAN, W, MAP, SC, MD, AN, WP, FX, AU, IN, TUI, SO, NAV, BOT, MT, HUD, EV, RP, CR },
  };
  boot();
})();
