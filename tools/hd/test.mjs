// Checks the texture encoders in codec.mjs: quality against the source image, and that a real GPU decodes each block
// the same way the JS decoders do (BC on the default backend, ETC2/EAC on SwiftShader). Run: node tools/hd/test.mjs
import * as C from './codec.mjs';
import { launch } from './edge.mjs';

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
// test pictures: gradients, material-like noise, hard edges, flat and saturated patches
function picture(w, h) {
  const rgb = new Uint8Array(w * h * 3), a = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, zone = ((x >> 4) + (y >> 4) * 3) % 5, n = rnd();
    let r, g, bl;
    if (zone === 0) { r = x * 4; g = y * 4; bl = 128; }
    else if (zone === 1) { r = 120 + n * 60; g = 110 + rnd() * 50; bl = 90 + rnd() * 40; }
    else if (zone === 2) { const s = (x + y) % 8 < 4; r = s ? 150 : 165; g = s ? 70 : 160; bl = s ? 50 : 150; } // brick and mortar
    else if (zone === 3) { r = 77; g = 140; bl = 201; }
    else { const v = 70 + 90 * (0.5 + 0.25 * Math.sin(x * 0.7 + y * 0.3) + 0.25 * n); r = v * 1.12; g = v; bl = v * 0.82; }
    rgb[i * 3] = Math.max(0, Math.min(255, r)); rgb[i * 3 + 1] = Math.max(0, Math.min(255, g)); rgb[i * 3 + 2] = Math.max(0, Math.min(255, bl));
    a[i] = zone === 3 ? 0.42 : Math.min(1, Math.max(0, 0.5 + 0.4 * Math.sin(x * 0.3) + (n - 0.5) * 0.2));
    b[i] = zone === 2 ? ((x + y) % 8 < 4 ? 0.9 : 0.1) : y / Math.max(1, h - 1);
  }
  return { rgb, a, b };
}
const psnr = (src, dec, scale) => {
  let s = 0; for (let i = 0; i < src.length; i++) { const d = (src[i] - dec[i]) * scale; s += d * d; }
  return 10 * Math.log10(255 * 255 / (s / src.length));
};
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };

// 1. quality, including sizes that are not multiples of 4
for (const [w, h] of [[64, 64], [6, 10], [2, 2], [1, 1]]) {
  const P = picture(w, h);
  const q = {
    bc1: psnr(P.rgb, C.bc1Decode(C.bc1(P.rgb, w, h), w, h), 1),
    bc4: psnr(P.a, C.bc4Decode(C.bc4(P.a, w, h), w, h), 255),
    bc5: psnr(P.b, C.bc5Decode(C.bc5(P.a, P.b, w, h), w, h)[1], 255),
    etc2: psnr(P.rgb, C.etc2Decode(C.etc2(P.rgb, w, h), w, h), 1),
    r11: psnr(P.a, C.eacRDecode(C.eacR(P.a, w, h), w, h), 255),
    rg11: psnr(P.b, C.eacRGDecode(C.eacRG(P.a, P.b, w, h), w, h)[1], 255),
  };
  // ETC2 loses most on the brick-and-mortar stripes: two colours in one half-block need the T and H modes, which this
  // encoder leaves out (scanned surfaces seldom have them; real material photos measure 36-42 dB, like BC1)
  const floor = { bc1: 32, bc4: 36, bc5: 38, etc2: 27, r11: 36, rg11: 38 };
  for (const k in q) check(q[k] > floor[k], `${k} ${w}x${h}: ${q[k].toFixed(1)} dB (needs ${floor[k]})`);
}

// 2. speed on a 256x256 tile
{
  const P = picture(256, 256), t = {};
  for (const [k, f] of [['bc1', () => C.bc1(P.rgb, 256, 256)], ['bc5', () => C.bc5(P.a, P.b, 256, 256)], ['etc2', () => C.etc2(P.rgb, 256, 256)], ['rg11', () => C.eacRG(P.a, P.b, 256, 256)]]) {
    const t0 = performance.now(); f(); t[k] = Math.round(performance.now() - t0);
  }
  console.log('time for 256x256 (ms): ' + JSON.stringify(t));
}

// 3. the GPU reads the blocks as the JS decoders do
const W = 64, H = 64, P = picture(W, H);
const sets = {
  d3d: [['bc1', 'WEBGL_compressed_texture_s3tc', 'COMPRESSED_RGB_S3TC_DXT1_EXT', C.bc1(P.rgb, W, H), d => Array.from(C.bc1Decode(d, W, H), v => v / 255), 3],
    ['bc4', 'EXT_texture_compression_rgtc', 'COMPRESSED_RED_RGTC1_EXT', C.bc4(P.a, W, H), d => Array.from(C.bc4Decode(d, W, H)), 1],
    ['bc5', 'EXT_texture_compression_rgtc', 'COMPRESSED_RED_GREEN_RGTC2_EXT', C.bc5(P.a, P.b, W, H), d => { const [x, y] = C.bc5Decode(d, W, H); return Array.from(x).flatMap((v, i) => [v, y[i]]); }, 2]],
  swiftshader: [['etc2', 'WEBGL_compressed_texture_etc', 'COMPRESSED_RGB8_ETC2', C.etc2(P.rgb, W, H), d => Array.from(C.etc2Decode(d, W, H), v => v / 255), 3],
    ['r11', 'WEBGL_compressed_texture_etc', 'COMPRESSED_R11_EAC', C.eacR(P.a, W, H), d => Array.from(C.eacRDecode(d, W, H)), 1],
    ['rg11', 'WEBGL_compressed_texture_etc', 'COMPRESSED_RG11_EAC', C.eacRG(P.a, P.b, W, H), d => { const [x, y] = C.eacRGDecode(d, W, H); return Array.from(x).flatMap((v, i) => [v, y[i]]); }, 2]],
};
const PAGE = `
const c = document.createElement('canvas'), gl = c.getContext('webgl2');
if (!gl || !gl.getExtension('EXT_color_buffer_float')) return { err: 'no float render target' };
const vs = 'void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0; gl_Position = vec4(p, 0.0, 1.0); }';
const fs = 'precision highp float; uniform highp sampler2D t; out vec4 o; void main() { o = texelFetch(t, ivec2(gl_FragCoord.xy), 0); }';
const sh = (k, s) => { const x = gl.createShader(k); gl.shaderSource(x, '#version 300 es\\n' + s); gl.compileShader(x); return x; };
const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr);
const out = {};
for (const [name, extName, fmtName, w, h, b64] of JOBS) {
  const ext = gl.getExtension(extName);
  if (!ext) { out[name] = { err: 'no ' + extName }; continue; }
  const data = Uint8Array.from(atob(b64), ch => ch.charCodeAt(0));
  const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.compressedTexImage2D(gl.TEXTURE_2D, 0, ext[fmtName], w, h, 0, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const e1 = gl.getError();
  const ft = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, ft); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, w, h);
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ft, 0);
  gl.viewport(0, 0, w, h); gl.useProgram(pr); gl.bindTexture(gl.TEXTURE_2D, t); gl.drawArrays(gl.TRIANGLES, 0, 3);
  const px = new Float32Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, px);
  out[name] = { err: e1 || gl.getError() || 0, px: Array.from(px) };
}
const d = gl.getExtension('WEBGL_debug_renderer_info');
out.renderer = d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : '?';
return out;`;
for (const [angle, jobs] of Object.entries(sets)) {
  let B;
  try { B = await launch({ angle: angle === 'd3d' ? undefined : angle, onLog: () => { } }); }
  catch (e) { check(false, `${angle}: browser did not start (${e.message})`); continue; }
  try {
    const J = jobs.map(([n, e, f, data]) => [n, e, f, W, H, Buffer.from(data).toString('base64')]);
    const r = await B.eval(`const JOBS = ${JSON.stringify(J)};` + PAGE);
    if (r.err) { check(false, `${angle}: ${r.err}`); continue; }
    console.log(`${angle}: ${r.renderer}`);
    for (const [n, , , data, dec, ch] of jobs) {
      const g = r[n];
      if (!g || g.err) { check(false, `${n} on ${angle}: ${g ? (typeof g.err === 'string' ? g.err : 'GL error ' + g.err) : 'missing'}`); continue; }
      const js = dec(data); let worst = 0;
      for (let i = 0; i < W * H; i++) for (let c = 0; c < ch; c++) worst = Math.max(worst, Math.abs(g.px[i * 4 + c] - js[i * ch + c]));
      check(worst <= 1.5 / 255, `${n}: GPU and JS decoders agree (largest difference ${(worst * 255).toFixed(2)}/255)`);
    }
  } finally { B.close(); }
}
console.log(fails ? `${fails} check(s) failed` : 'all checks passed');
process.exit(fails ? 1 : 0);
