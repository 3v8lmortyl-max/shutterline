// Loads game modules into a Node vm context so map, nav and match logic can be tested without a browser.
// usage: const G = load(['util', 'world', ...], ['W', ...], 'extra code run first')
const fs = require('fs'), path = require('path'), vm = require('vm');
const SRC = path.join(__dirname, '..', 'src');
function load(mods, names, pre = '') {
  const src = mods.map(n => `// ==== ${n}.js ====\n` + fs.readFileSync(path.join(SRC, n + '.js'), 'utf8')).join('\n');
  let t = 0;
  const ctx = vm.createContext({
    console, Math, Date, JSON, Promise, Error, Map, Set, WeakMap, Symbol, Float32Array, Float64Array, Int8Array, Int16Array, Int32Array, Uint8Array, Uint16Array, Uint32Array, Uint8ClampedArray, ArrayBuffer, DataView,
    performance: { now: () => t }, requestAnimationFrame: f => setTimeout(() => f(t), 0), setTimeout, clearTimeout,
    __advance: ms => { t += ms; },
  });
  vm.runInContext(`'use strict';\n${pre}\n${src}\n;globalThis.__out = { ${names.join(', ')} };`, ctx, { filename: 'shutterline.js' });
  return ctx.__out;
}
module.exports = { load };
