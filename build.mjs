// Builds web/shutterline/index.html: the shell with every module inlined as one script.
// usage: node build.mjs [--min]   (--min minifies with esbuild when it is available)
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const ORDER = ['util', 'glsl', 'gfx', 'texgen', 'geo', 'world', 'props', 'map', 'yard', 'bake', 'models', 'anim', 'weapons', 'fx', 'audio', 'input', 'soldier', 'nav', 'bots', 'match', 'replay', 'career', 'scene', 'hud', 'main'];
// Windows checkouts may turn LF into CRLF; normalise so the build is the same on every machine.
const src = n => readFileSync(join(here, 'src', n + '.js'), 'utf8').replace(/\r\n/g, '\n');
let js = ORDER.map(n => `// ==== ${n}.js ====\n` + src(n)).join('\n');
js = `'use strict';\n{\n${js}\n}`;

if (process.argv.includes('--min')) {
  try {
    js = execFileSync('npx', ['--yes', 'esbuild@0.24.0', '--minify', '--target=es2020', '--loader=js'], { input: js, maxBuffer: 1 << 27, shell: process.platform === 'win32' }).toString();
  } catch (e) { console.warn('esbuild unavailable, writing unminified build'); }
}
if (js.includes('</script')) throw new Error('script text contains a closing script tag');
const shell = readFileSync(join(here, 'shell.html'), 'utf8').replace(/\r\n/g, '\n');
const html = shell.replace('<!--SCRIPTS-->', () => `<script>\n${js}\n</script>`);
writeFileSync(join(here, 'index.html'), html);
console.log(`index.html: ${(html.length / 1024).toFixed(1)} KB (script ${(js.length / 1024).toFixed(1)} KB)`);
