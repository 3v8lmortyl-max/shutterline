// Phone emulation in Chromium with real multi-touch input through CDP: menus by tap, the move stick and sprint zone,
// look drag, fire, aim, weapon slots and minimap under the touch layer, pause, and the portrait notice.
// Screenshots land in tests/out.
// usage: node tests/touch.cjs
// Needs Playwright and its Chromium (npm i -D playwright && npx playwright install chromium); skips when they are missing.
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');
let pw;
try { pw = require('playwright'); } catch (e) { console.log('touch: Playwright is not installed, skipping (npm i -D playwright && npx playwright install chromium)'); process.exit(0); }
const GAME = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const fails = [], ok = (c, m) => { if (!c) { fails.push(m); console.log('FAIL', m); } };

(async () => {
  let b;
  try { b = await pw.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }); }
  catch (e) { console.log('touch: Playwright\'s Chromium is missing, skipping (npx playwright install chromium)'); process.exit(0); }
  const W = 915, H = 412;
  const ctx = await b.newContext({ ...pw.devices['Pixel 7'], viewport: { width: W, height: H }, screen: { width: W, height: H }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + (e.stack || e)));
  p.on('console', m => { if (m.type() === 'error' || /WebGL: INVALID/.test(m.text())) errs.push(m.type() + ': ' + m.text()); });
  const shot = n => p.screenshot({ path: path.join(OUT, n + '.png') });
  const P = () => p.evaluate(() => __sl.player());
  const rect = sel => p.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; }, sel);
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 1 })) });
  const tap = async sel => { const r = await rect(sel); ok(!!r, `nothing to tap at ${sel}`); if (r) await p.touchscreen.tap(r.x, r.y); await p.waitForTimeout(120); };

  await p.goto(GAME);
  await p.waitForFunction(() => window.__sl && (__sl.ready || /Could not start/.test(document.getElementById('bootMsg').textContent)), null, { timeout: 300000 });
  ok(await p.evaluate(() => __sl.ready), 'the game did not boot');
  ok(await p.evaluate(() => document.body.classList.contains('touch') && __sl.q === 'low'), 'a phone did not get the touch layout and low quality');
  await p.waitForTimeout(800); await shot('t_menu');

  // ---- start by tapping through the menus
  await tap('#mHome [data-go=play]');
  await tap('#mPlay #fTeam .opt[data-v=red]');
  ok(await p.evaluate(() => __sl.prefs.team === 'red'), 'tapping Red did not pick the red team');
  await shot('t_deploy');
  await tap('#mPlay [data-go=start]'); await p.waitForTimeout(700);
  ok(await p.evaluate(() => __sl.state === 'play' && !document.getElementById('touch').classList.contains('hide')), 'no touch controls after Start');
  await shot('t_play');

  // ---- left thumb: move stick, then push past the ring into the sprint zone
  const s0 = await P();
  const st = await rect('#stick');
  await touch('touchStart', [[st.x, st.y, 1]]);
  for (let k = 1; k <= 5; k++) await touch('touchMove', [[st.x, st.y - k * 9, 1]]);
  await p.waitForTimeout(900);
  const s1 = await P();
  const walk = Math.hypot(s1.pos[0] - s0.pos[0], s1.pos[2] - s0.pos[2]);
  for (let k = 1; k <= 6; k++) await touch('touchMove', [[st.x, st.y - 45 - k * 14, 1]]);
  await p.waitForTimeout(100);
  const run = await p.evaluate(() => document.getElementById('stick').classList.contains('run'));
  // right thumb: look drag on open screen while still moving
  const y0 = (await P()).yaw;
  await touch('touchStart', [[st.x, st.y - 129, 1], [W * 0.62, H * 0.45, 2]]);
  for (let k = 1; k <= 8; k++) await touch('touchMove', [[st.x, st.y - 129, 1], [W * 0.62 + k * 10, H * 0.45, 2]]);
  await p.waitForTimeout(80);
  const y1 = (await P()).yaw;
  await touch('touchEnd', [[st.x, st.y - 129, 1]]);
  await touch('touchEnd', []);
  await p.waitForTimeout(400);
  console.log(`stick walked ${walk.toFixed(2)} m; sprint zone ${run}; look drag turned ${(y1 - y0).toFixed(3)} rad`);
  ok(walk > 1.5, `stick only moved ${walk.toFixed(2)} m`);
  ok(run, 'pushing past the ring did not enter the sprint zone');
  ok(Math.abs(y1 - y0) > 0.05, 'look drag did not turn the view');
  await shot('t_moved');

  // ---- fire button (held), aim toggle
  const a0 = (await P()).ammo, f = await rect('#tFire');
  await touch('touchStart', [[f.x, f.y, 3]]); await p.waitForTimeout(450); await touch('touchEnd', []);
  await p.waitForTimeout(100);
  const a1 = (await P()).ammo;
  console.log('fire button spent', a0 - a1, 'rounds');
  ok(a1 < a0, 'holding fire did not shoot');
  await tap('#tAds'); await p.waitForTimeout(450);
  ok(await p.evaluate(() => __sl.mod.MT.player.ads > 0.6), 'the aim button did not raise the sights');
  await shot('t_aim');
  await tap('#tAds');

  // ---- weapon slot and minimap: HUD elements under the touch layer still take taps
  await tap('#slots > div:nth-child(2)'); await p.waitForTimeout(700);
  ok((await P()).weapon === 'picket', 'tapping the sidearm slot did not switch weapons');
  await tap('#mini'); await p.waitForTimeout(200);
  ok(await p.evaluate(() => __sl.mod.HUD.big), 'tapping the minimap did not open the big map');
  await shot('t_bigmap');
  await tap('#mini');

  // ---- pause button, resume
  await tap('#tPause'); await p.waitForTimeout(250);
  ok(await p.evaluate(() => !document.getElementById('mPause').classList.contains('hide')), 'the pause button did not pause');
  await shot('t_pause');
  await tap('#mPause [data-go=resume]'); await p.waitForTimeout(250);
  ok(await p.evaluate(() => document.getElementById('menu').classList.contains('hide') && !document.getElementById('touch').classList.contains('hide')), 'resume did not bring the touch controls back');

  // ---- portrait shows the rotate notice
  await p.setViewportSize({ width: H, height: W }); await p.waitForTimeout(400);
  ok(await p.evaluate(() => getComputedStyle(document.getElementById('rotate')).display !== 'none'), 'no rotate notice in portrait');
  await shot('t_portrait');

  if (errs.length) { console.log('page errors:\n  ' + errs.slice(0, 12).join('\n  ')); fails.push(errs.length + ' page error(s)'); }
  await b.close();
  console.log(fails.length ? `${fails.length} touch check(s) failed` : 'touch checks passed');
  process.exitCode = fails.length ? 1 : 0;
})();
