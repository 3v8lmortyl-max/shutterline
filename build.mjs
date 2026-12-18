// Builds index.html: the shell with every module inlined as one script. It also writes the web app manifest and the
// icons a phone uses when the game is added to its home screen.
// usage: node build.mjs [--min]   (--min minifies with esbuild when it is available)
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { icon } from './icons.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const ORDER = ['util', 'glsl', 'gfx', 'texgen', 'geo', 'world', 'props', 'map', 'yard', 'bake', 'hd', 'scan', 'models', 'anim', 'troops', 'weapons', 'fx', 'sfxdata', 'skydata', 'audio', 'input', 'touchui', 'soldier', 'nav', 'bots', 'match', 'replay', 'career', 'scene', 'hud', 'main'];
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

// home screen app: full screen in landscape, with icons drawn by icons.mjs
const manifest = {
  name: 'Shutterline', short_name: 'Shutterline',
  description: 'An original helmet-cam bot shooter: 4v4 team deathmatch, zone control and free-for-all.',
  start_url: './', scope: './', display: 'fullscreen', display_override: ['fullscreen', 'standalone'], orientation: 'landscape',
  background_color: '#0b0d0e', theme_color: '#0b0d0e',
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
writeFileSync(join(here, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');
for (const [name, n] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) writeFileSync(join(here, name), icon(n));
console.log('manifest.webmanifest, icon-192.png, icon-512.png, apple-touch-icon.png');
