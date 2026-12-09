// Desktop smoke test of the built game in Chromium: boot, menus, a live match driven by keyboard and mouse,
// pause, a fast-forward to the end screen and a rematch. Screenshots land in tests/out.
// usage: node tests/play.cjs [--quality=low|medium|high]
// Needs Playwright and its Chromium (npm i -D playwright && npx playwright install chromium); skips when they are missing.
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');
let pw;
try { pw = require('playwright'); } catch (e) { console.log('play: Playwright is not installed, skipping (npm i -D playwright && npx playwright install chromium)'); process.exit(0); }
const GAME = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const Q = (process.argv.find(a => a.startsWith('--quality=')) || '--quality=low').slice(10);
const fails = [], ok = (c, m) => { if (!c) { fails.push(m); console.log('FAIL', m); } };

(async () => {
  let b;
  try { b = await pw.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] }); }
  catch (e) { console.log('play: Playwright\'s Chromium is missing, skipping (npx playwright install chromium)'); process.exit(0); }
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + (e.stack || e)));
  // a refused pointer lock is expected in headless Chromium; the game falls back to free mouse look
  p.on('console', m => { if ((m.type() === 'error' || /WebGL: INVALID/.test(m.text())) && !/pointer lock/i.test(m.text())) errs.push(m.type() + ': ' + m.text()); });
  const shot = n => p.screenshot({ path: path.join(OUT, n + '.png') });
  const state = () => p.evaluate(() => __sl.state);
  const P = () => p.evaluate(() => __sl.player());

  // ---- boot
  const t0 = Date.now();
  await p.goto(GAME + '?q=' + Q);
  await p.waitForFunction(() => window.__sl && (__sl.ready || /Could not start/.test(document.getElementById('bootMsg').textContent)), null, { timeout: 300000 });
  const boot = await p.evaluate(() => ({ ready: __sl.ready, msg: document.getElementById('bootMsg').textContent, bake: __sl.bake && Math.round(__sl.bake.ms) }));
  console.log(`booted in ${((Date.now() - t0) / 1000).toFixed(1)} s (light bake ${boot.bake} ms) at quality ${Q}`);
  ok(boot.ready, 'the game did not boot: ' + boot.msg);
  if (!boot.ready) return finish();
  await p.waitForTimeout(1200);
  const menu = await p.evaluate(() => __sl.stats());
  ok(menu.state === 'menu' && menu.draws > 30, `menu backdrop is not rendering: ${JSON.stringify(menu)}`);
  await shot('p_menu');

  // ---- menus with the mouse: settings, loadout, deploy
  await p.click('#mHome [data-go=settings]'); await p.waitForTimeout(150);
  ok(await p.isVisible('#mSettings #sFov'), 'settings panel did not open');
  await shot('p_settings');
  await p.click('#mSettings [data-go=back]');
  await p.click('#mHome [data-go=loadout]'); await p.waitForTimeout(150);
  await p.click('#mLoadout .wcard[data-w=bastion]'); await p.waitForTimeout(100);
  await p.click('#mLoadout #fOptic .opt[data-v=holo]');
  ok(await p.evaluate(() => __sl.prefs.loadout.primary === 'bastion' && __sl.prefs.loadout.optic === 'holo'), 'loadout choice was not stored');
  await shot('p_loadout');
  await p.click('#mLoadout [data-go=play]'); await p.waitForTimeout(150);
  await p.click('#mPlay [data-go=start]'); await p.waitForTimeout(800);
  ok(await state() === 'play', 'Start match did not start a match');
  const w0 = await P();
  ok(w0 && w0.weapon === 'bastion', `deployed with ${w0 && w0.weapon} instead of the chosen rifle`);

  // ---- live play: sprint out of the garage, look with the mouse, fire, reload, switch weapons
  await p.keyboard.down('KeyW'); await p.keyboard.down('ShiftLeft');
  await p.waitForTimeout(1300);
  await p.keyboard.up('ShiftLeft'); await p.keyboard.up('KeyW');
  const w1 = await P();
  const moved = Math.hypot(w1.pos[0] - w0.pos[0], w1.pos[2] - w0.pos[2]);
  console.log('sprinted', moved.toFixed(2), 'm');
  ok(moved > 3, `sprinting 1.3 s only moved ${moved.toFixed(2)} m`);
  await p.mouse.move(640, 360); await p.mouse.down({ button: 'left' }); await p.mouse.up({ button: 'left' }); // first click asks for pointer lock
  await p.waitForTimeout(200);
  const y0 = (await P()).yaw;
  for (let k = 1; k <= 10; k++) { await p.mouse.move(640 + k * 12, 360); await p.waitForTimeout(16); }
  const y1 = (await P()).yaw;
  console.log('mouse look turned', (y1 - y0).toFixed(3), 'rad');
  ok(Math.abs(y1 - y0) > 0.05, 'mouse movement did not turn the view');
  const a0 = (await P()).ammo;
  await p.mouse.down({ button: 'right' }); await p.waitForTimeout(350);
  for (let k = 0; k < 4; k++) { await p.mouse.down({ button: 'left' }); await p.waitForTimeout(60); await p.mouse.up({ button: 'left' }); await p.waitForTimeout(140); }
  await shot('p_aim_fire');
  await p.mouse.up({ button: 'right' });
  const a1 = (await P()).ammo;
  console.log('fired', a0 - a1, 'rounds');
  ok(a1 < a0, `firing did not use ammo (${a0} -> ${a1})`);
  await p.keyboard.press('KeyR'); await p.waitForTimeout(3200);
  ok((await P()).ammo > a1, 'reload did not refill the magazine');
  await p.keyboard.press('Digit2'); await p.waitForTimeout(700);
  ok((await P()).weapon === 'picket', 'pressing 2 did not draw the sidearm');
  await shot('p_sidearm');
  await p.keyboard.press('Digit1'); await p.waitForTimeout(700);

  // ---- scoreboard and pause
  await p.keyboard.down('Tab'); await p.waitForTimeout(200);
  ok(await p.evaluate(() => !document.getElementById('board').classList.contains('hide')), 'holding Tab did not show the scoreboard');
  await shot('p_board');
  await p.keyboard.up('Tab');
  await p.keyboard.press('KeyP'); await p.waitForTimeout(300);
  ok(await p.evaluate(() => !document.getElementById('mPause').classList.contains('hide')), 'P did not pause');
  await shot('p_pause');
  await p.click('#mPause [data-go=resume]'); await p.waitForTimeout(300);
  ok(await p.evaluate(() => document.getElementById('menu').classList.contains('hide')), 'Resume did not close the menu');

  // ---- fast-forward the match to its end, then a rematch
  const s = await p.evaluate(() => {
    __sl.start({ killLimit: 20 });
    let n = 0; while (__sl.mod.MT.phase === 'live' && n < 600) { __sl.step(60, {}); n++; }
    __sl.paused = false;
    return { phase: __sl.mod.MT.phase, score: __sl.mod.MT.st.score, time: Math.round(__sl.mod.MT.time) };
  });
  console.log('fast-forwarded match:', JSON.stringify(s));
  ok(s.phase === 'end', 'the match never ended');
  await p.waitForTimeout(3800);
  ok(await state() === 'end', `no end screen (state ${await state()})`);
  ok(await p.evaluate(() => !document.getElementById('end').classList.contains('hide') && document.getElementById('endBoard').children.length > 0), 'end screen is empty');
  await shot('p_end');
  await p.click('#end [data-go=again]'); await p.waitForTimeout(600);
  ok(await state() === 'play', 'Play again did not start a new match');
  const fresh = await p.evaluate(() => __sl.stats());
  ok(fresh.score.blue === 0 && fresh.score.red === 0, 'the rematch kept the old score');

  // ---- frame cost with everything running
  const perf = await p.evaluate(async () => {
    __sl.paused = true; const t = performance.now(); for (let i = 0; i < 30; i++) __sl.step(1, {}); return (performance.now() - t) / 30;
  });
  console.log('average simulated + rendered frame:', perf.toFixed(1), 'ms (software GL)');
  finish();

  async function finish() {
    if (errs.length) { console.log('page errors:\n  ' + errs.slice(0, 12).join('\n  ')); fails.push(errs.length + ' page error(s)'); }
    await b.close();
    console.log(fails.length ? `${fails.length} play check(s) failed` : 'play checks passed');
    process.exitCode = fails.length ? 1 : 0;
  }
})();
