// Headless Microsoft Edge (or Chrome) over the DevTools protocol, for the HD pack tools. No dependencies.
// The GPU backend is D3D11 by default; ANGLE=swiftshader picks the software one (it reads ETC2 and ASTC textures).
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BROWSERS = [process.env.BROWSER, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function launch({ width = 1600, height = 900, angle = process.env.ANGLE || (process.platform === 'win32' ? 'd3d11' : 'default'), onLog = console.log } = {}) {
  const exe = BROWSERS.find(p => existsSync(p));
  if (!exe) throw new Error('no Edge or Chrome found (set BROWSER to its path)');
  const port = 9400 + Math.floor(Math.random() * 400), prof = mkdtempSync(join(tmpdir(), 'sl-hd-'));
  const br = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, `--window-size=${width},${height}`, '--enable-gpu', '--ignore-gpu-blocklist',
    `--use-angle=${angle}`, '--enable-unsafe-swiftshader', '--disable-gpu-watchdog', '--no-first-run', ...(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
  let ws;
  for (let i = 0; i < 80 && !ws; i++) {
    try { const t = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { }
    if (!ws) await sleep(250);
  }
  if (!ws) throw new Error('the browser did not start');
  await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    else if (m.method === 'Runtime.consoleAPICalled') onLog(m.params.args.map(a => a.value ?? a.description).join(' '));
    else if (m.method === 'Runtime.exceptionThrown') onLog('page error: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  };
  const cmd = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await cmd('Runtime.enable'); await cmd('Page.enable');
  await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  return {
    cmd,
    async go(url) { await cmd('Page.navigate', { url }); await sleep(1500); },
    // run an async expression in the page; its value comes back as JSON
    async eval(expr) {
      const r = await cmd('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
      return r.result?.result?.value;
    },
    async shot(file, write) { const r = await cmd('Page.captureScreenshot', { format: 'png' }); write(file, Buffer.from(r.result.data, 'base64')); },
    close() { try { ws.close(); } catch { } br.kill(); setTimeout(() => { try { rmSync(prof, { recursive: true, force: true }); } catch { } }, 1500); },
  };
}
