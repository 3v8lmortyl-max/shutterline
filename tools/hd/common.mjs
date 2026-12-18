// Shared bits of the HD pack tools.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// PNG-style Paeth prediction over RGBA rows (the game undoes it in hd.js before using the light)
export function paeth(src, W, H) {
  const R = W * 4, out = Buffer.alloc(src.length);
  for (let y = 0; y < H; y++) {
    const o = y * R;
    for (let x = 0; x < R; x++) {
      const a = x >= 4 ? src[o + x - 4] : 0, u = y ? src[o + x - R] : 0, c = x >= 4 && y ? src[o + x - R - 4] : 0;
      const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c);
      out[o + x] = (src[o + x] - (pa <= pb && pa <= pc ? a : pb <= pc ? u : c)) & 255;
    }
  }
  return out;
}

// download sizes shown in the game's settings (src/hd.js), from the pack descriptions
export function packSizes(root) {
  const pf = join(root, 'hd', 'saltworks', 'pack.json');
  if (!existsSync(pf)) return;
  const p = JSON.parse(readFileSync(pf, 'utf8')), MB = 1048576;
  const light = p.light ? (p.light.bytes + p.light.probeBytes) / MB : 0;
  const fam = id => p.tex && p.tex[id] ? p.tex[id].bytes.reduce((a, b) => a + b, 0) / MB : 0;
  // scanned props (hd/props, tools/hd/props.mjs): atlas pages of one family plus the shared meshes
  const qf = join(root, 'hd', 'props', 'pack.json'), pp = existsSync(qf) ? JSON.parse(readFileSync(qf, 'utf8')) : null;
  const pfam = id => pp ? (pp.tex[id].bytes.reduce((a, b) => a + b, 0) + pp.geo.bytes) / MB : 0;
  const f = join(root, 'src', 'hd.js'), s = readFileSync(f, 'utf8');
  const line = `const SIZE = { light: ${light.toFixed(1)}, bc: ${fam('bc').toFixed(1)}, etc: ${fam('etc').toFixed(1)}, pbc: ${pfam('bc').toFixed(1)}, petc: ${pfam('etc').toFixed(1)} };`;
  writeFileSync(f, s.replace(/const SIZE = \{[^}]*\};/, line));
  console.log('src/hd.js: ' + line + ' (run node build.mjs)');
}
