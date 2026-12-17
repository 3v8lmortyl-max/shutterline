// ---------- touch layout: the on-screen buttons (icons, default places), the player's own layout, and the layout editor ----------
// A layout stores, per button, its centre as a fraction of the screen, a size factor and whether it is hidden:
// { fire: { x: 0.9, y: 0.7, s: 1.1, h: false }, ... }. Buttons without an entry sit at their default place.
const TUI = (() => {
  const $ = id => document.getElementById(id);
  // icons on a 24 x 24 grid: .s strokes, .f fills, .d faint ground lines, .k dark detail lines on a fill
  const fig = (head, limbs) => `<circle class="f" cx="${head[0]}" cy="${head[1]}" r="2.15"/><path class="s" d="${limbs}"/>`;
  const peek = `${fig([11.6, 5.4], 'M14.2 21l2.1-6.6 2.1 6.6M16.3 14.4L13 8.4M13.8 9.9l-3.9 2.2')}<path class="s" d="M9 18.6H2.8M5 16.4l-2.2 2.2L5 20.8"/>`;
  const ICON = {
    // a cartridge: the fire button
    fire: '<path class="f" d="M12 2.4c2.1 1.9 3 4.4 3 7V13H9V9.4c0-2.6.9-5.1 3-7z"/><rect class="f" x="9" y="14.1" width="6" height="5.3" rx=".6"/><rect class="f" x="8.3" y="20.2" width="7.4" height="1.7" rx=".5"/>',
    // a scope reticle
    ads: '<circle class="s" cx="12" cy="12" r="8.2"/><path class="s" d="M12 1.6v5.2M12 17.2v5.2M1.6 12h5.2M17.2 12h5.2"/><circle class="f" cx="12" cy="12" r="1.5"/>',
    // a figure in the air over the ground
    jump: fig([12, 3.4], 'M12 6.8v6.1M12 8.3L8.5 5.2M12 8.3l3.5-3.1M12 12.9l-3 2.3 1.3 3.2M12 12.9l3 2.3-1.3 3.2') + '<path class="d" d="M6 22h12"/>',
    // a crouching figure
    crouch: fig([14.2, 6.2], 'M13.4 8.8L11 13.6h4.8l-.4 5.6M11 13.6l-.9 5.6M13 10l4.6 1.6') + '<path class="d" d="M6 21.4h14"/><path class="s" d="M5 3.8v5.6M2.9 7.4L5 9.5l2.1-2.1"/>',
    // a cartridge on a magazine inside a turning arrow
    reload: '<path class="s" d="M19.1 9.2A7.6 7.6 0 1 0 19.6 13.6"/><path class="s" d="M19.8 4.4v4.9h-4.9"/><path class="f" d="M10.6 10.2h3.1l.6 5.9h-3.1z"/><path class="f" d="M11.3 9.4c0-1.5.3-2.4.9-2.9.6.5.9 1.4.9 2.9z"/>',
    // a frag grenade: segmented body, fuse, lever and pin ring
    nade: '<ellipse class="f" cx="12.3" cy="14.8" rx="5.3" ry="6"/><path class="k" d="M7.3 12.7h10M7.3 16.9h10M12.3 8.8v12"/><rect class="f" x="10.5" y="5.6" width="3.6" height="2.7" rx=".5"/><path class="s" d="M14.1 6.4h2.1c.9 0 1.4.6 1.3 1.4l-.6 5.4"/><circle cx="7.9" cy="5.6" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/>',
    // a figure leaning to the left or right with an arrow
    leanL: peek,
    leanR: `<g transform="matrix(-1 0 0 1 24 0)">${peek}</g>`,
    // a running figure: sprint lock
    run: fig([15.2, 3.5], 'M14.4 7.1l-2.9 6.3M14.1 8.1l3.5 2.5M14.1 8.1l-3.6 1.2-1.7 2.8M11.5 13.4l3.2 2.6-.9 4.8M11.5 13.4l-2.6 3.6H5.1'),
    score: '<path class="s" d="M5 6h14M5 12h14M5 18h14"/>',
    pause: '<path class="s" d="M9 6v12M15 6v12"/>',
  };
  // the buttons: id (element id), action, base size in px, name in the editor, and the default centre
  // (from the screen edges in vmin units u, plus px; sl/sr/st/sb are the safe-area insets)
  const BTN = [
    { k: 'stick', name: 'Move stick', size: 124 },
    { k: 'fire', id: 'tFire', a: 'fire', size: 86, name: 'Fire', cls: 'fire' },
    { k: 'fire2', id: 'tFire2', a: 'fire', size: 62, name: 'Left fire', icon: 'fire', cls: 'fire' },
    { k: 'ads', id: 'tAds', a: 'ads', size: 60, name: 'Scope' },
    { k: 'jump', id: 'tJump', a: 'jump', size: 58, name: 'Jump' },
    { k: 'crouch', id: 'tCrouch', a: 'crouch', size: 58, name: 'Crouch' },
    { k: 'reload', id: 'tReload', a: 'reload', size: 52, name: 'Reload' },
    { k: 'nade', id: 'tNade', a: 'nade', size: 52, name: 'Grenade' },
    { k: 'leanL', id: 'tLeanL', a: 'leanL', size: 48, name: 'Peek left' },
    { k: 'leanR', id: 'tLeanR', a: 'leanR', size: 48, name: 'Peek right' },
    { k: 'run', id: 'tRun', a: 'run', size: 46, name: 'Sprint lock' },
    { k: 'score', id: 'tScore', a: 'score', size: 40, name: 'Scoreboard', cls: 'small' },
    { k: 'pause', id: 'tPause', a: 'pause', size: 40, name: 'Pause', cls: 'small' },
  ];
  const BY = {}; for (const b of BTN) BY[b.k] = b;
  // safe-area insets, resolved from the CSS variables through a probe element
  let probe = null;
  function insets() {
    if (!probe) { probe = document.createElement('div'); probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:var(--st) var(--sr) var(--sb) var(--sl)'; document.body.appendChild(probe); }
    const c = getComputedStyle(probe);
    return { l: parseFloat(c.paddingLeft) || 0, r: parseFloat(c.paddingRight) || 0, t: parseFloat(c.paddingTop) || 0, b: parseFloat(c.paddingBottom) || 0 };
  }
  function defaults(W, H) {
    const u = Math.min(W, H) / 100, I = insets(), R = x => W - I.r - x, B = y => H - I.b - y, L = x => I.l + x, T = y => I.t + y;
    return {
      stick: [L(19 * u), H * 0.7],
      fire: [R(18 * u), B(27 * u)], ads: [R(40 * u), B(49 * u)], jump: [R(9 * u), B(55 * u)], crouch: [R(37 * u), B(12 * u)],
      reload: [R(47 * u), B(29 * u)], nade: [R(27 * u), B(73 * u)],
      fire2: [L(46 * u), H * 0.44], leanL: [L(40 * u), T(19 * u)], leanR: [L(40 * u) + 58, T(19 * u)], run: [L(19 * u), H * 0.7 - 33 * u],
      score: [R(84), T(34)], pause: [R(36), T(34)],
    };
  }
  // sizes grow a little on tablets
  const sizeK = () => clamp(Math.min(innerWidth, innerHeight) / 412, 0.9, 1.35);
  // the place of every button for a layout on the current screen: { k: { x, y, s, h, px } }
  function resolve(layout) {
    const W = innerWidth, H = innerHeight, D = defaults(W, H), out = {};
    for (const b of BTN) {
      const o = (layout && layout[b.k]) || {};
      const s = clamp(o.s || 1, 0.5, 1.8);
      out[b.k] = { x: o.x !== undefined ? o.x * W : D[b.k][0], y: o.y !== undefined ? o.y * H : D[b.k][1], s, h: !!o.h, px: b.size * s * (b.k === 'stick' ? 1 : sizeK()) };
    }
    return out;
  }
  function btnEl(b, p) {
    const el = document.createElement('div');
    el.className = 'tb' + (b.cls ? ' ' + b.cls : '');
    if (b.id) el.id = b.id;
    if (b.a) el.dataset.a = b.a;
    el.innerHTML = `<svg viewBox="0 0 24 24">${ICON[b.icon || b.k] || ''}</svg>`;
    place(el, p);
    return el;
  }
  function place(el, p) { el.style.left = p.x.toFixed(1) + 'px'; el.style.top = p.y.toFixed(1) + 'px'; el.style.width = el.style.height = p.px.toFixed(1) + 'px'; }

  // ------------------------------------------------ the layout in play
  let cur = { layout: {}, alpha: 0.85 };
  function apply(layout, alpha) {
    cur = { layout: layout || {}, alpha: alpha === undefined ? 0.85 : alpha };
    const root = $('touch'); if (!root) return;
    root.style.setProperty('--ta', cur.alpha);
    root.querySelectorAll('.tb').forEach(e => e.remove());
    const P = resolve(cur.layout);
    for (const b of BTN) { if (b.k === 'stick' || P[b.k].h) continue; root.appendChild(btnEl(b, P[b.k])); }
    const s = P.stick; IN.setStick(s.x, s.y, s.s);
  }
  addEventListener('resize', () => { if (!$('hudEdit') || $('hudEdit').classList.contains('hide')) apply(cur.layout, cur.alpha); else if (ED) ED.redraw(); });

  // ------------------------------------------------ the editor: drag buttons over the live map, change size and opacity
  let ED = null;
  function edit(layout, alpha, done) {
    const box = $('hudEdit');
    const work = JSON.parse(JSON.stringify(layout || {})), W = () => innerWidth, H = () => innerHeight;
    let a = alpha === undefined ? 0.85 : alpha, sel = 'fire', drag = null;
    box.innerHTML = `<div id="heBar"><b id="heName"></b>
      <label>Size <input type="range" id="heSize" min="0.5" max="1.8" step="0.05"></label>
      <label>Opacity <input type="range" id="heAlpha" min="0.2" max="1" step="0.05"></label>
      <button class="btn" id="heHide"></button><button class="btn" id="heReset">Reset all</button>
      <button class="btn" id="heCancel">Cancel</button><button class="btn go" id="heSave">Save</button></div>`;
    box.style.setProperty('--ta', a);
    const els = {};
    function redraw() {
      const P = resolve(work);
      for (const b of BTN) {
        let el = els[b.k];
        if (!el) {
          el = b.k === 'stick' ? Object.assign(document.createElement('div'), { className: 'tb stickE', innerHTML: '<i></i>' }) : btnEl(b, P[b.k]);
          el.removeAttribute('id'); delete el.dataset.a; el.dataset.k = b.k;
          el.insertAdjacentHTML('beforeend', `<em>${b.name}</em>`);
          box.appendChild(el); els[b.k] = el;
        }
        place(el, P[b.k]);
        el.classList.toggle('sel', b.k === sel); el.classList.toggle('off', P[b.k].h);
      }
      const p = P[sel];
      $('heName').textContent = BY[sel].name;
      $('heSize').value = p.s; $('heAlpha').value = a;
      $('heHide').textContent = p.h ? 'Show' : 'Hide';
      $('heHide').disabled = sel === 'stick' || sel === 'fire';
    }
    const ent = k => work[k] || (work[k] = {});
    function down(e) {
      const el = e.target.closest && e.target.closest('.tb'); if (!el || !box.contains(el)) return;
      sel = el.dataset.k;
      const P = resolve(work)[sel];
      drag = { id: e.pointerId, dx: P.x - e.clientX, dy: P.y - e.clientY };
      try { box.setPointerCapture(e.pointerId); } catch (er) { }
      AU.ui(); redraw(); e.preventDefault();
    }
    function move(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const P = resolve(work)[sel], r = P.px / 2;
      // the stick stays on the left, where a thumb on the open screen starts it
      const maxX = sel === 'stick' ? W() * 0.4 : W() - r;
      const x = clamp(e.clientX + drag.dx, Math.min(r, maxX), maxX), y = clamp(e.clientY + drag.dy, r, H() - r);
      Object.assign(ent(sel), { x: x / W(), y: y / H() });
      redraw(); e.preventDefault();
    }
    function up(e) { if (drag && e.pointerId === drag.id) drag = null; }
    box.addEventListener('pointerdown', down); box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
    $('heSize').addEventListener('input', e => { ent(sel).s = +e.target.value; redraw(); });
    $('heAlpha').addEventListener('input', e => { a = +e.target.value; box.style.setProperty('--ta', a); });
    $('heHide').addEventListener('click', () => { ent(sel).h = !ent(sel).h; AU.ui(); redraw(); });
    $('heReset').addEventListener('click', () => { for (const k in work) delete work[k]; a = 0.85; box.style.setProperty('--ta', a); AU.ui(); redraw(); });
    // the toolbar's own taps must not start a drag
    $('heBar').addEventListener('pointerdown', e => e.stopPropagation());
    const close = save => {
      box.classList.add('hide'); box.innerHTML = ''; ED = null;
      done(save ? { layout: work, alpha: a } : null);
    };
    $('heCancel').addEventListener('click', () => close(false));
    $('heSave').addEventListener('click', () => close(true));
    box.classList.remove('hide');
    ED = { redraw };
    redraw();
  }
  return { apply, edit, resolve, BTN, ICON, get editing() { return !!ED; } };
})();
