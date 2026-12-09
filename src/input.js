// ---------- input: keyboard and mouse (pointer lock), gamepad, touch layout (floating stick, look drag, action buttons) ----------
// Each frame IN.cmd() merges every device into one soldier command (same shape as MT.IDLE).
const IN = (() => {
  const S = { sens: 1, touchSens: 1, padSens: 1, invertY: false, adsSens: 0.85, toggleAds: false, toggleCrouch: true, assist: true, vibrate: true, holdSprint: true };
  const BIND = {
    fwd: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
    sprint: ['ShiftLeft', 'ShiftRight'], crouch: ['KeyC'], crouchHold: ['ControlLeft'], jump: ['Space'], reload: ['KeyR'], nade: ['KeyG'],
    leanL: ['KeyQ'], leanR: ['KeyE'], slot1: ['Digit1'], slot2: ['Digit2'], swap: ['KeyX'], score: ['Tab'], pause: ['Escape', 'KeyP'], map: ['KeyM'],
  };
  const NAMES = { fwd: 'Forward', back: 'Back', left: 'Left', right: 'Right', sprint: 'Sprint', crouch: 'Crouch (toggle)', crouchHold: 'Crouch (hold)', jump: 'Jump / mantle', reload: 'Reload', nade: 'Grenade (hold to cook)', leanL: 'Lean left', leanR: 'Lean right', slot1: 'Primary', slot2: 'Sidearm', swap: 'Swap weapon', score: 'Scoreboard', pause: 'Pause', map: 'Big map' };
  const keys = Object.create(null), edge = Object.create(null);
  let mdx = 0, mdy = 0, mL = false, mR = false, mLedge = false, wheel = 0;
  let mode = 'kbm', enabled = false, cv = null, root = null, locked = false, lockWanted = false, lockFailed = false;
  const st = { crouchT: false, adsT: false, lean: 0, autoRun: false, padSprint: false, lastPad: null, assistK: 1 };
  const ui = { pause: false, score: false, map: false, any: false };
  const listeners = {};
  const emit = (n, d) => (listeners[n] || []).forEach(f => f(d));
  const isKey = (act, code) => BIND[act] && BIND[act].includes(code);
  const held = act => BIND[act].some(c => keys[c]);
  const hit = act => BIND[act].some(c => edge[c]);

  // ------------------------------------------------ keyboard and mouse
  function onKey(e, down) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    const c = e.code;
    if (down && !keys[c]) edge[c] = true;
    keys[c] = down;
    if (down) { mode = 'kbm'; ui.any = true; }
    if (enabled && (c === 'Tab' || c === 'Space' || c.startsWith('Arrow') || (e.ctrlKey && c !== 'KeyR'))) e.preventDefault();
    if (down && isKey('pause', c)) emit('pause');
    if (isKey('score', c)) { ui.score = down; e.preventDefault(); }
    if (down && isKey('map', c)) ui.map = !ui.map;
  }
  function onMouse(e, down) {
    if (!enabled) return;
    mode = 'kbm';
    if (e.button === 0) { if (down && !mL) mLedge = true; mL = down; }
    if (e.button === 2) { if (down && S.toggleAds) st.adsT = !st.adsT; mR = down; }
  }
  // ------------------------------------------------ touch
  const T = { ptr: new Map(), stick: null, look: [0, 0], fire: 0, fireEdge: false, nade: false, jump: false, reload: false, sw: -1, mx: 0, mz: 0, sprint: false, scoreHeld: false };
  let stickEl = null, knobEl = null, STICK_R = 56;
  function tbtn(el) { while (el && el !== root) { if (el.dataset && el.dataset.a) return el; el = el.parentElement; } return null; }
  function onTouchDown(e) {
    if (e.pointerType === 'mouse') return;
    mode = 'touch'; ui.any = true;
    const x = e.clientX, y = e.clientY;
    let b = tbtn(e.target);
    // HUD elements under the touch layer can be buttons too (weapon slots, the minimap)
    if (!b && document.elementsFromPoint) for (const el of document.elementsFromPoint(x, y)) { if (el === root || root.contains(el)) continue; const c = el.closest && el.closest('[data-a]'); if (c) { b = c; break; } }
    const p = { id: e.pointerId, x0: x, y0: y, x, y, lx: x, ly: y, kind: 'look', el: b, act: b ? b.dataset.a : null };
    if (b) {
      p.kind = 'btn'; p.el = b; p.act = b.dataset.a; b.classList.add('on');
      const a = p.act;
      if (a === 'fire') { T.fire++; T.fireEdge = true; }
      else if (a === 'ads') { st.adsT = !st.adsT; b.classList.toggle('lit', st.adsT); }
      else if (a === 'crouch') { st.crouchT = !st.crouchT; st.autoRun = false; T.crouchEdge = true; }
      else if (a === 'jump') T.jump = true;
      else if (a === 'reload') T.reload = true;
      else if (a === 'nade') T.nade = true;
      else if (a === 'leanL') st.lean = st.lean === -1 ? 0 : -1;
      else if (a === 'leanR') st.lean = st.lean === 1 ? 0 : 1;
      else if (a === 'sw') T.sw = +b.dataset.s;
      else if (a === 'score') T.scoreHeld = true;
      else if (a === 'pause') emit('pause');
      else if (a === 'map') ui.map = !ui.map;
      else if (a === 'skip') emit('skip');
      buzz(8);
    } else if (x < innerWidth * 0.42 && !T.stick) {
      p.kind = 'stick'; T.stick = p; st.autoRun = false;
      if (stickEl) { stickEl.style.left = x + 'px'; stickEl.style.top = y + 'px'; stickEl.classList.add('on'); }
    }
    T.ptr.set(e.pointerId, p);
    if (root.setPointerCapture) try { root.setPointerCapture(e.pointerId); } catch (er) { }
    e.preventDefault();
  }
  function onTouchMove(e) {
    const p = T.ptr.get(e.pointerId); if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (p.kind === 'look' || (p.kind === 'btn' && p.act === 'fire')) {
      T.look[0] += p.x - p.lx; T.look[1] += p.y - p.ly;
    } else if (p.kind === 'stick') stickMove(p);
    p.lx = p.x; p.ly = p.y;
    e.preventDefault();
  }
  function stickMove(p) {
    let dx = p.x - p.x0, dy = p.y - p.y0;
    const L = Math.hypot(dx, dy), R = STICK_R;
    T.sprint = dy < -R * 1.25 && Math.abs(dx) < -dy * 0.6;
    if (L > R && !T.sprint) { dx *= R / L; dy *= R / L; }
    const kx = clamp(dx / R, -1, 1), ky = clamp(-dy / R, -1, 1.6);
    const dead = 0.12, mag = Math.hypot(kx, Math.min(ky, 1));
    const k = mag < dead ? 0 : (mag - dead) / (1 - dead) / (mag || 1);
    T.mx = kx * k; T.mz = Math.min(1, ky * k);
    if (knobEl) knobEl.style.transform = `translate(${clamp(dx, -R * 1.6, R * 1.6)}px, ${clamp(dy, -R * 1.9, R * 1.6)}px)`;
    if (stickEl) stickEl.classList.toggle('run', T.sprint);
  }
  function onTouchUp(e) {
    const p = T.ptr.get(e.pointerId); if (!p) return;
    T.ptr.delete(e.pointerId);
    if (p.kind === 'btn') {
      p.el.classList.remove('on');
      if (p.act === 'fire') T.fire = Math.max(0, T.fire - 1);
      if (p.act === 'nade') T.nade = false;
      if (p.act === 'score') T.scoreHeld = false;
    } else if (p.kind === 'stick') {
      // let go while pushed into the sprint zone: keep running forward until the stick is touched again
      st.autoRun = T.sprint;
      T.stick = null; T.mx = 0; T.mz = 0; if (!st.autoRun) T.sprint = false;
      if (stickEl) { stickEl.classList.remove('on'); stickEl.classList.toggle('run', st.autoRun); }
      if (knobEl) knobEl.style.transform = '';
    }
  }
  function buzz(ms) { if (S.vibrate && mode === 'touch' && navigator.vibrate) try { navigator.vibrate(ms); } catch (e) { } }

  // ------------------------------------------------ gamepad
  const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15 };
  const padPrev = [];
  function pad() {
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const g of gps) if (g && g.connected && g.mapping === 'standard') return g;
    for (const g of gps) if (g && g.connected) return g;
    return null;
  }
  const dz = (v, d = 0.16) => Math.abs(v) < d ? 0 : Math.sign(v) * (Math.abs(v) - d) / (1 - d);

  // ------------------------------------------------ per-frame command
  // v: { zoom (view zoom), ads (0..1), alive, crouch (soldier crouch 0..1) }
  function cmd(dt, v = {}) {
    const c = { mx: 0, mz: 0, dyaw: 0, dpitch: 0, fire: false, firePressed: false, ads: false, sprint: false, crouch: false, jump: false, reload: false, nade: false, lean: 0, sw: -1, respawn: false };
    let cEdge = T.crouchEdge;
    const g = pad();
    if (g) {
      const b = i => g.buttons[i] && (g.buttons[i].pressed || g.buttons[i].value > 0.4);
      const was = i => padPrev[i];
      const anyB = g.buttons.some(x => x.pressed) || Math.abs(g.axes[0]) > 0.3 || Math.abs(g.axes[1]) > 0.3 || Math.abs(g.axes[2]) > 0.3 || Math.abs(g.axes[3]) > 0.3;
      if (anyB) { mode = 'pad'; ui.any = true; }
      if (b(PAD.start) && !was(PAD.start)) emit('pause');
      ui.padScore = b(PAD.back);
      if (enabled && mode === 'pad') {
        c.mx = dz(g.axes[0]); c.mz = -dz(g.axes[1]);
        // look with an exponent curve for fine aim near the centre
        const lx = dz(g.axes[2], 0.12), ly = dz(g.axes[3], 0.12), cur = a => Math.sign(a) * Math.pow(Math.abs(a), 1.8);
        const zk = lerp(1, S.adsSens / (v.zoom || 1), v.ads || 0) * S.padSens * st.assistK;
        c.dyaw -= cur(lx) * 3.6 * dt * zk; c.dpitch -= cur(ly) * 2.6 * dt * zk * (S.invertY ? -1 : 1);
        c.fire = b(PAD.rt); c.firePressed = c.fire && !was(PAD.rt);
        c.ads = b(PAD.lt);
        if (b(PAD.l3) && !was(PAD.l3)) st.padSprint = !st.padSprint;
        if (c.mz < 0.3) st.padSprint = false;
        c.sprint = st.padSprint;
        if (b(PAD.b) && !was(PAD.b)) { st.crouchT = !st.crouchT; cEdge = true; }
        c.jump = b(PAD.a) && !was(PAD.a);
        c.reload = b(PAD.x) && !was(PAD.x);
        if (b(PAD.y) && !was(PAD.y)) c.sw = (v.cur === 0 ? 1 : 0);
        c.nade = b(PAD.rb);
        c.lean = (b(PAD.right) ? 1 : 0) - (b(PAD.left) ? 1 : 0);
        c.respawn = c.firePressed || c.jump;
      }
      for (let i = 0; i < g.buttons.length; i++) padPrev[i] = b(i);
    }
    if (!enabled) { flush(); return c; }
    // keyboard and mouse
    const zk = lerp(1, S.adsSens / (v.zoom || 1), v.ads || 0);
    const mk = 0.0022 * S.sens * zk;
    c.dyaw -= mdx * mk; c.dpitch -= mdy * mk * (S.invertY ? -1 : 1);
    const kx = (held('right') ? 1 : 0) - (held('left') ? 1 : 0), kz = (held('fwd') ? 1 : 0) - (held('back') ? 1 : 0);
    if (kx || kz) { c.mx = kx; c.mz = kz; }
    if (mL) c.fire = true;
    if (mLedge) c.firePressed = true;
    if (S.toggleAds ? st.adsT && mode === 'kbm' : mR) c.ads = true;
    if (held('sprint') && kz > 0) c.sprint = true;
    if (hit('crouch')) { st.crouchT = !st.crouchT; cEdge = true; }
    if (hit('jump')) { c.jump = true; if (st.crouchT && (v.crouch || 0) > 0.5) st.crouchT = false; }
    if (hit('reload')) c.reload = true;
    if (held('nade')) c.nade = true;
    if (held('leanL')) c.lean -= 1; if (held('leanR')) c.lean += 1;
    if (hit('slot1')) c.sw = 0; if (hit('slot2')) c.sw = 1;
    if (hit('swap') || wheel) c.sw = v.cur === 0 ? 1 : 0;
    if (c.firePressed || c.jump || keys.Enter) c.respawn = true;
    // touch
    if (mode === 'touch' || T.ptr.size || st.autoRun) {
      if (T.stick || st.autoRun) { c.mx = T.stick ? T.mx : 0; c.mz = T.stick ? T.mz : 1; c.sprint = T.sprint || st.autoRun; }
      const tk = 0.0052 * S.touchSens * zk * st.assistK;
      c.dyaw -= T.look[0] * tk; c.dpitch -= T.look[1] * tk * 0.85 * (S.invertY ? -1 : 1);
      if (T.fire > 0) c.fire = true;
      if (T.fireEdge) { c.firePressed = true; c.respawn = true; }
      if (st.adsT) c.ads = true;
      if (T.jump) { c.jump = true; c.respawn = true; if (st.crouchT) st.crouchT = false; }
      if (T.reload) c.reload = true;
      if (T.nade) c.nade = true;
      if (T.sw >= 0) c.sw = T.sw;
      c.lean += st.lean;
    }
    c.lean = clamp(c.lean, -1, 1);
    // crouch while sprinting slides (and stays crouched); sprinting from a crouch stands you up
    if (c.sprint && c.mz > 0.5 && st.crouchT && !cEdge && (v.crouch || 0) > 0.9 && !(v.slide > 0)) st.crouchT = false;
    // firing or aiming stops an auto-run
    if ((c.ads || c.fire) && st.autoRun && !T.stick) { st.autoRun = false; if (stickEl) stickEl.classList.remove('run'); }
    c.crouch = st.crouchT || held('crouchHold');
    if (!v.alive) { st.crouchT = false; st.adsT = false; st.lean = 0; st.autoRun = false; }
    ui.score = ui.score || T.scoreHeld;
    flush();
    return c;
  }
  function flush() {
    mdx = 0; mdy = 0; mLedge = false; wheel = 0;
    for (const k in edge) delete edge[k];
    T.look[0] = 0; T.look[1] = 0; T.fireEdge = false; T.jump = false; T.reload = false; T.sw = -1; T.crouchEdge = false;
  }

  // ------------------------------------------------ setup
  function init(canvas, touchRoot) {
    cv = canvas; root = touchRoot;
    stickEl = root.querySelector('#stick'); knobEl = root.querySelector('#knob');
    addEventListener('keydown', e => onKey(e, true));
    addEventListener('keyup', e => onKey(e, false));
    addEventListener('blur', () => { for (const k in keys) keys[k] = false; mL = mR = false; });
    cv.addEventListener('mousedown', e => { onMouse(e, true); if (enabled && mode === 'kbm' && !locked) lock(); });
    addEventListener('mouseup', e => onMouse(e, false));
    // where pointer lock is refused (some embedded views), plain mouse movement over the game still turns the view
    addEventListener('mousemove', e => { if ((locked || (lockFailed && e.target === cv)) && enabled) { mdx += e.movementX || 0; mdy += e.movementY || 0; } });
    addEventListener('wheel', e => { if ((locked || lockFailed) && enabled) wheel += Math.sign(e.deltaY); }, { passive: true });
    cv.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      const was = locked; locked = document.pointerLockElement === cv; if (locked) lockFailed = false;
      if (was && !locked && enabled && lockWanted) emit('pause');
    });
    root.addEventListener('pointerdown', onTouchDown, { passive: false });
    root.addEventListener('pointermove', onTouchMove, { passive: false });
    root.addEventListener('pointerup', onTouchUp); root.addEventListener('pointercancel', onTouchUp);
    root.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('gamepadconnected', () => { mode = 'pad'; emit('pad'); });
    STICK_R = Math.max(44, Math.min(70, innerHeight * 0.09));
  }
  function lock() {
    lockWanted = true;
    // raw mouse input where the browser offers it; otherwise plain pointer lock; embedded pages may refuse both
    const tryLock = raw => {
      try { const r = raw ? cv.requestPointerLock({ unadjustedMovement: true }) : cv.requestPointerLock(); if (r && r.catch) r.catch(() => { if (raw) tryLock(false); else lockFailed = true; }); }
      catch (e) { if (raw) tryLock(false); else lockFailed = true; }
    };
    if (cv && cv.requestPointerLock && !locked) tryLock(true);
  }
  function unlock() { lockWanted = false; if (document.exitPointerLock && locked) document.exitPointerLock(); }
  function setEnabled(v) {
    enabled = !!v;
    if (!enabled) { mL = mR = false; T.fire = 0; T.nade = false; for (const p of T.ptr.values()) if (p.el) p.el.classList.remove('on'); T.ptr.clear(); T.stick = null; T.mx = T.mz = 0; st.autoRun = false; if (stickEl) stickEl.classList.remove('on', 'run'); }
  }
  function resetToggles() { st.crouchT = false; st.adsT = false; st.lean = 0; st.autoRun = false; root && root.querySelectorAll('.lit').forEach(e => e.classList.remove('lit')); }
  const ARROWS = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  function keyName(code) {
    if (ARROWS[code]) return ARROWS[code];
    return code.replace(/^Key/, '').replace(/^Digit/, '').replace(/Left$/, ' L').replace(/Right$/, ' R').replace('Control', 'Ctrl').replace('Escape', 'Esc');
  }
  function on(n, f) { (listeners[n] || (listeners[n] = [])).push(f); }
  return {
    S, BIND, NAMES, ui, st, T, init, cmd, lock, unlock, setEnabled, resetToggles, on, buzz, keyName, flush,
    get mode() { return mode; }, set mode(m) { mode = m; }, get locked() { return locked; }, get enabled() { return enabled; },
    set assist(k) { st.assistK = k; },
  };
})();
