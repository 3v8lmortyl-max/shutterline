// ---------- GPU light bake: sun shadow map, lightmap (sky visibility + ground bounce + room fill + lamps), probe grid ----------
const BK = (() => {
  const PROBE = { o: [-44, 0.5, -34], cell: 2, n: [45, 7, 35] };
  let lmW = 0, lmH = 0, lmTex = null, done = false, prTex = [];
  const info = { dirs: 0, ms: 0, lmW: 0, lmH: 0, charts: 0, density: 0 };

  // lightmap vertex stage: place each vertex at its atlas position
  const VS_LM = `
layout(location = 0) in vec3 aP; layout(location = 1) in vec4 aN; layout(location = 3) in vec2 aU; layout(location = 4) in vec2 aL; layout(location = 5) in vec4 aB;
out vec3 vP; out vec3 vN; flat out float vLay; out vec2 vU;
uniform vec4 uJit;
void main() { vP = aP; vN = aN.xyz; vLay = aB.x; vU = aU; gl_Position = vec4((aL + uJit.xy) * 2.0 - 1.0, 0.0, 1.0); }`;
  const ROOMS = `
uniform vec4 uRmn[16]; uniform vec4 uRmx[16]; uniform vec4 uRf[16]; uniform vec4 uRc; // x room count
int roomOf(vec3 p) {
  int n = int(uRc.x);
  for (int i = 0; i < 16; i++) { if (i >= n) break; if (all(greaterThan(p, uRmn[i].xyz - 0.05)) && all(lessThan(p, uRmx[i].xyz + 0.05))) return i; }
  return -1;
}`;
  // radiance arriving from direction d at p (d points away from p), given visibility
  const RAD = `
uniform sampler2DShadow uTex3; uniform mat4 uDirM; uniform vec4 uD; uniform vec4 uOcc; uniform vec4 uGndA; // uD: dir, weight; uOcc: rgb outdoor occluder, w bias; uGndA: rgb E_sky/pi on open ground, w ground albedo
float sunStatic(vec3 q) {
  vec3 s = (uShSM * vec4(q, 1.0)).xyz;
  if (s.x <= 0.0 || s.x >= 1.0 || s.y <= 0.0 || s.y >= 1.0 || s.z >= 1.0) return 1.0;
  return texture(uShS, vec3(s.xy, s.z - 0.002));
}
float dirVis(vec3 p) {
  vec3 s = (uDirM * vec4(p, 1.0)).xyz;
  if (s.x <= 0.0 || s.x >= 1.0 || s.y <= 0.0 || s.y >= 1.0) return 1.0;
  return texture(uTex3, vec3(s.xy, s.z - uOcc.w));
}
vec3 inRad(vec3 p, vec3 d, float vis) {
  int r = roomOf(p);
  vec3 occ = r >= 0 ? uRf[r].rgb : uOcc.rgb;
  vec3 L;
  if (d.y > 0.0) L = skyRad(d);
  else {
    float gy = min(0.0, p.y - 0.35);
    float t = (p.y - gy) / max(-d.y, 0.04);
    vec3 q = p + d * t;
    float sh = sunStatic(q + vec3(0.0, 0.05, 0.0));
    L = uGndA.w * (uSunC.rgb * max(uSun.y, 0.0) * sh + uGndA.rgb);
  }
  return mix(occ, L, vis);
}`;
  const FS_ACC = ROOMS + RAD + `
in vec3 vP; in vec3 vN; flat in float vLay; in vec2 vU;
out vec4 oC;
void main() {
  vec3 n = normalize(vN), d = uD.xyz;
  float c = dot(n, d);
  if (c <= 0.0) { oC = vec4(0.0); return; }
  vec3 p = vP + n * 0.035 + d * 0.02;
  float vis = dirVis(p);
  vec3 L = inRad(p, d, vis);
  oC = vec4(L * c * uD.w, (d.y > 0.0 ? vis : 0.0) * c * uD.w);
}`;
  const FS_COV = `in vec3 vP; in vec3 vN; flat in float vLay; in vec2 vU; out vec4 oC; void main() { oC = vec4(1.0); }`;
  const FS_LAMP = ROOMS + `
uniform vec4 uLp[8]; uniform vec4 uLc[8]; uniform vec4 uLn;
in vec3 vP; in vec3 vN; flat in float vLay; in vec2 vU;
out vec4 oC;
void main() {
  vec3 n = normalize(vN), p = vP + n * 0.03;
  int r = roomOf(p);
  vec3 acc = vec3(0.0);
  int cnt = int(uLn.x);
  for (int i = 0; i < 8; i++) {
    if (i >= cnt) break;
    int lr = int(uLc[i].w);
    if (lr >= 0 && lr != r) continue;
    if (lr == -2 && r >= 0) continue; // street lamps stay outside
    vec3 d = uLp[i].xyz - p; float dd = dot(d, d), rr = uLp[i].w * uLp[i].w;
    if (dd > rr) continue;
    float at = (1.0 - dd / rr); at = at * at / (1.0 + dd);
    acc += uLc[i].rgb * max(dot(n, d * inversesqrt(dd + 1e-4)), 0.0) * at;
  }
  oC = vec4(acc, 0.0);
}`;
  const VS_FULL = `out vec2 vUV; void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0; vUV = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
  // probe accumulation: atlas of (nx * nz) x ny texels, three SH targets
  const FS_PROBE = ROOMS + RAD + `
uniform vec4 uPO; uniform vec4 uPN;
in vec2 vUV;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2;
void main() {
  float fx = floor(gl_FragCoord.x), fy = floor(gl_FragCoord.y);
  float k = floor(fx / uPN.x), i = fx - k * uPN.x;
  vec3 p = uPO.xyz + vec3(i, fy, k) * uPO.w;
  vec3 d = uD.xyz;
  float vis = dirVis(p + d * 0.05);
  vec3 L = inRad(p, d, vis) * uD.w * PI; // uD.w = 4/N, solid angle = 4 pi / N
  vec3 c0 = L * 0.282095, cx = L * 0.488603 * d.x, cy = L * 0.488603 * d.y, cz = L * 0.488603 * d.z;
  o0 = vec4(c0, cx.r); o1 = vec4(cx.g, cx.b, cy.r, cy.g); o2 = vec4(cy.b, cz.r, cz.g, cz.b);
}`;
  // dilate uncovered texels from covered neighbours
  const FS_DIL = `
uniform sampler2D uTex; uniform sampler2D uTex2; uniform vec4 uPP;
in vec2 vUV; layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oK;
void main() {
  float k = texture(uTex2, vUV).r;
  if (k > 0.5) { oC = texture(uTex, vUV); oK = vec4(1.0); return; }
  vec4 s = vec4(0.0); float w = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y)) * uPP.xy;
    float kk = texture(uTex2, vUV + o).r;
    if (kk > 0.5) { s += texture(uTex, vUV + o); w += 1.0; }
  }
  if (w > 0.0) { oC = s / w; oK = vec4(1.0); } else { oC = vec4(0.0); oK = vec4(0.0); }
}`;

  // ------------------------------------------------ environment helpers (JS copy of skyRad)
  // the sky picture's small copy (levels from SC), read like skyL(d, 2.5) in the shaders: nearest texel of level 2
  function skyEnvJS(d, e) {
    const L = e.skyEnv[Math.min(2, e.skyEnv.length - 1)], y = Math.max(d[1], 0);
    const u = Math.atan2(d[0], -d[2]) / (2 * PI) + 0.5, v = 1 - Math.asin(Math.min(1, y)) * 2 / PI;
    const x = ((Math.floor(u * L.w) % L.w) + L.w) % L.w, r = Math.min(L.h - 1, Math.floor(v * L.h)), o = (r * L.w + x) * 3;
    const c = [L.d[o], L.d[o + 1], L.d[o + 2]];
    if (d[1] < 0) { const t = clamp(-d[1] * 3.5, 0, 1); for (let i = 0; i < 3; i++) c[i] = lerp(c[i] * 0.9, e.gnd[i], t); }
    return c;
  }
  function skyRadJS(d, e) {
    if (e.skyEnv) return skyEnvJS(d, e);
    const y = d[1], hz = Math.pow(1 - clamp(y, 0, 1), 5);
    const c = [lerp(e.zen[0], e.hor[0], hz), lerp(e.zen[1], e.hor[1], hz), lerp(e.zen[2], e.hor[2], hz)];
    const mu = Math.max(V3.dot(d, e.sun), 0), g = (0.05 * Math.pow(mu, 5) + 0.35 * Math.pow(mu, 48)) * 0.4;
    for (let i = 0; i < 3; i++) c[i] += e.sunC[i] * g;
    if (y < 0) { const t = clamp(-y * 3.5, 0, 1); for (let i = 0; i < 3; i++) c[i] = lerp(e.hor[i] * 0.9, e.gnd[i], t); }
    return c;
  }
  function groundAmbient(e) { // E_sky / pi on an open horizontal surface
    const D = fibSphere(512), s = [0, 0, 0];
    for (const d of D) if (d[1] > 0) { const L = skyRadJS(d, e); for (let i = 0; i < 3; i++) s[i] += L[i] * d[1]; }
    return s.map(v => v * 4 / D.length);
  }

  // ------------------------------------------------ bake
  // world: { lmB: [builders with charts], depth: [{mesh, cut, ground}], acc: [meshes drawn into the lightmap], rooms, lamps, bounds, env, sky: builder, sea: builder }
  // a new map replaces the previous lightmap and probe volumes
  function release() { if (lmTex) GFX.delTex(lmTex); lmTex = null; for (const t of prTex) GFX.delTex(t); prTex = []; done = false; }
  // a digest of the packed atlas: light baked ahead of time only fits the chart layout it was baked for
  function chartHash(builders) {
    let h = 2166136261;
    for (const b of builders) for (const c of b.charts) { h = Math.imul(h ^ (c.x0 * 8191 + c.y0), 16777619); h = Math.imul(h ^ (c.tw * 8191 + c.th), 16777619); }
    return h >>> 0;
  }
  // pre: light baked ahead of time (HD pack): { lmMax, density, W, H, charts, hash, fill(y0, rows, out), probes: [3 x Float32Array] }
  async function run(world, q, progress, pre) {
    const gl = GFX.gl, t0 = performance.now();
    const env = world.env;
    release();
    // 1. pack charts and upload the static meshes (pre-baked light brings its own layout; a map that changed since gets baked here)
    let pk = null; info.preRejected = false;
    if (pre) {
      pk = GEO.packCharts(world.lmB, pre.lmMax, pre.lmMax, pre.density);
      if (pk.W !== pre.W || pk.H !== pre.H || pk.charts !== pre.charts || chartHash(world.lmB) !== pre.hash) { console.warn('pre-baked light does not fit this map; baking it here'); pre = null; info.preRejected = world.mapId || true; }
    }
    if (!pre) pk = GEO.packCharts(world.lmB, q.lmMax, q.lmMax, q.density);
    lmW = pk.W; lmH = pk.H; info.lmW = lmW; info.lmH = lmH; info.charts = pk.charts; info.density = pk.density; info.hash = chartHash(world.lmB); info.hd = !!pre;
    world.after && world.after();
    progress && progress(0.02, 'shadows');
    await nextFrame();
    // 2. static sun shadow map
    GFX.shadowSetup(env.sun, world.bounds.mn, world.bounds.mx, q.shadow);
    GFX.shadowBegin('static');
    for (const c of world.depth) GFX.shadowMesh(c.mesh, undefined, c.cut);
    GFX.shadowEnd();
    GFX.setEnv(env); GFX.upload();
    if (pre) { usePre(pre); info.dirs = 0; info.ms = performance.now() - t0; done = true; progress && progress(1, 'done'); return info; }
    if (!GFX.caps.cbf) { fallback(world, env); info.ms = performance.now() - t0; done = true; return info; }
    // 3. targets
    const ftex = (w, h) => GFX.tex2D(w, h, { internal: gl.RGBA16F, type: gl.HALF_FLOAT });
    const accA = ftex(lmW, lmH), accB = ftex(lmW, lmH);
    const covA = GFX.tex2D(lmW, lmH, { filter: 'nearest' }), covB = GFX.tex2D(lmW, lmH, { filter: 'nearest' });
    const fA = GFX.fbo([accA], null), fB = GFX.fbo([accB], null), fCov = GFX.fbo([covA], null);
    const fDA = GFX.fbo([accB, covB], null), fDB = GFX.fbo([accA, covA], null);
    const pW = PROBE.n[0] * PROBE.n[2], pH = PROBE.n[1];
    const pt = [ftex(pW, pH), ftex(pW, pH), ftex(pW, pH)], fP = GFX.fbo(pt, null);
    const DS = q.dirSize, dTex = GFX.depthTex(DS, DS), fDir = GFX.fbo([], dTex);
    const pAcc = GFX.program('bkAcc', VS_LM, FS_ACC), pCov = GFX.program('bkCov', VS_LM, FS_COV, '', false), pLamp = GFX.program('bkLamp', VS_LM, FS_LAMP);
    const pDil = GFX.program('bkDil', VS_FULL, FS_DIL, '', false), pProbe = GFX.program('bkProbe', VS_FULL, FS_PROBE);
    // room uniforms
    const rooms = world.rooms.slice(0, 16);
    const rmn = new Float32Array(64), rmx = new Float32Array(64), rf = new Float32Array(64);
    rooms.forEach((r, i) => { rmn.set([...r.mn, 0], i * 4); rmx.set([...r.mx, 0], i * 4); rf.set([...r.fill, 0], i * 4); });
    const setRooms = pr => { GFX.use(pr); gl.uniform4fv(pr.u.uRmn, rmn); gl.uniform4fv(pr.u.uRmx, rmx); gl.uniform4fv(pr.u.uRf, rf); gl.uniform4f(pr.u.uRc, rooms.length, 0, 0, 0); };
    setRooms(pAcc); setRooms(pLamp); setRooms(pProbe);
    const gA = groundAmbient(env), occ = env.occ || [gA[0] * 0.45 + env.sunC[0] * 0.07, gA[1] * 0.45 + env.sunC[1] * 0.07, gA[2] * 0.45 + env.sunC[2] * 0.07];
    gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    // 4. coverage
    gl.bindFramebuffer(gl.FRAMEBUFFER, fCov); gl.viewport(0, 0, lmW, lmH); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    GFX.use(pCov); gl.uniform4f(pCov.u.uJit, 0, 0, 0, 0);
    for (const m of world.acc) GFX.draw(m);
    for (const f of [fA, fP]) { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    // 5. directions
    const N = q.dirs, dirs = fibSphere(N, 0.37);
    const bmn = world.bounds.mn, bmx = world.bounds.mx;
    const view = new Float32Array(16), proj = new Float32Array(16), vp = new Float32Array(16), dm = new Float32Array(16);
    const BIAS = new Float32Array([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]);
    const IDM = M4.id();
    GFX.setTex('uTex3', dTex);
    for (let k = 0; k < N; k++) {
      const d = dirs[k];
      // light camera looking along -d
      const f = [-d[0], -d[1], -d[2]], up = Math.abs(d[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0];
      const r = V3.norm([0, 0, 0], V3.cross([0, 0, 0], f, up)), u = V3.cross([0, 0, 0], r, f);
      M4.view(view, [0, 0, 0], r, u, f);
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9; const p = [0, 0, 0];
      for (let i = 0; i < 8; i++) {
        M4.tp(p, view, [i & 1 ? bmx[0] : bmn[0], i & 2 ? bmx[1] : bmn[1], i & 4 ? bmx[2] : bmn[2]]);
        x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
      }
      // sub-texel jitter spreads the stair-steps of discrete directions
      const tx = (x1 - x0) / DS, jx = (hash3(k, 1, 7) - 0.5) * tx, jy = (hash3(k, 2, 7) - 0.5) * tx;
      M4.ortho(proj, x0 + jx, x1 + jx, y0 + jy, y1 + jy, -z1 - 1, -z0 + 1);
      M4.mul(vp, proj, view); M4.mul(dm, BIAS, vp);
      const depthRange = (z1 - z0) + 2;
      // depth from this direction (ground left out of the downward views)
      gl.bindFramebuffer(gl.FRAMEBUFFER, fDir); gl.viewport(0, 0, DS, DS);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2.5);
      let last = null;
      for (const c of world.depth) {
        if (d[1] < 0 && c.ground) continue;
        const pr = GFX.use(GFX.P[c.cut ? 'shadowCut' : 'shadow']);
        if (last !== pr) { gl.uniformMatrix4fv(pr.u.uSVP, false, vp); gl.uniformMatrix4fv(pr.u.uM, false, IDM); last = pr; }
        GFX.draw(c.mesh);
      }
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.DEPTH_TEST);
      // accumulate into the lightmap
      gl.bindFramebuffer(gl.FRAMEBUFFER, fA); gl.viewport(0, 0, lmW, lmH);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      GFX.use(pAcc);
      gl.uniformMatrix4fv(pAcc.u.uDirM, false, dm);
      gl.uniform4f(pAcc.u.uD, d[0], d[1], d[2], 4 / N);
      gl.uniform4f(pAcc.u.uOcc, occ[0], occ[1], occ[2], 0.035 / depthRange);
      gl.uniform4f(pAcc.u.uGndA, gA[0], gA[1], gA[2], env.gAlb || 0.3);
      gl.uniform4f(pAcc.u.uJit, 0, 0, 0, 0);
      for (const m of world.acc) GFX.draw(m);
      // probes
      gl.bindFramebuffer(gl.FRAMEBUFFER, fP); gl.viewport(0, 0, pW, pH);
      GFX.use(pProbe);
      gl.uniformMatrix4fv(pProbe.u.uDirM, false, dm);
      gl.uniform4f(pProbe.u.uD, d[0], d[1], d[2], 4 / N);
      gl.uniform4f(pProbe.u.uOcc, occ[0], occ[1], occ[2], 0.035 / depthRange);
      gl.uniform4f(pProbe.u.uGndA, gA[0], gA[1], gA[2], env.gAlb || 0.3);
      gl.uniform4f(pProbe.u.uPO, PROBE.o[0], PROBE.o[1], PROBE.o[2], PROBE.cell);
      gl.uniform4f(pProbe.u.uPN, PROBE.n[0], PROBE.n[1], PROBE.n[2], 0);
      GFX.full(pProbe);
      gl.disable(gl.BLEND);
      if ((k & 7) === 7) { progress && progress(0.05 + 0.85 * k / N, 'light'); await nextFrame(); }
    }
    info.dirs = N;
    // 6. lamps, eight per pass, room bounded
    gl.bindFramebuffer(gl.FRAMEBUFFER, fA); gl.viewport(0, 0, lmW, lmH);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    GFX.use(pLamp); gl.uniform4f(pLamp.u.uJit, 0, 0, 0, 0);
    const lamps = world.lamps;
    for (let i = 0; i < lamps.length; i += 8) {
      const lp = new Float32Array(32), lc = new Float32Array(32), n = Math.min(8, lamps.length - i);
      for (let j = 0; j < n; j++) { const l = lamps[i + j]; lp.set([...l.p, l.r], j * 4); lc.set([...l.c, l.room], j * 4); }
      gl.uniform4fv(pLamp.u.uLp, lp); gl.uniform4fv(pLamp.u.uLc, lc); gl.uniform4f(pLamp.u.uLn, n, 0, 0, 0);
      for (const m of world.acc) GFX.draw(m);
    }
    gl.disable(gl.BLEND);
    // 7. dilate (ping-pong) so bilinear lookups at chart borders stay clean
    let srcT = accA, srcK = covA, flip = false;
    for (let it = 0; it < 3; it++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, flip ? fDB : fDA); gl.viewport(0, 0, lmW, lmH);
      GFX.setTex('uTex', srcT); GFX.setTex('uTex2', srcK);
      GFX.use(pDil); gl.uniform4f(pDil.u.uPP, 1 / lmW, 1 / lmH, 0, 0);
      GFX.full(pDil);
      srcT = flip ? accA : accB; srcK = flip ? covA : covB; flip = !flip;
    }
    lmTex = srcT;
    GFX.setTex('uLM', lmTex);
    // 8. probes -> 3D textures
    gl.bindFramebuffer(gl.FRAMEBUFFER, fP);
    const [nx, ny, nz] = PROBE.n, buf = new Float32Array(pW * pH * 4);
    const out = [new Float32Array(nx * ny * nz * 4), new Float32Array(nx * ny * nz * 4), new Float32Array(nx * ny * nz * 4)];
    for (let a = 0; a < 3; a++) {
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + a);
      gl.readPixels(0, 0, pW, pH, gl.RGBA, gl.FLOAT, buf);
      for (let j = 0; j < ny; j++) for (let kk = 0; kk < nz; kk++) for (let i = 0; i < nx; i++) {
        const si = (j * pW + kk * nx + i) * 4, di = ((kk * ny + j) * nx + i) * 4;
        out[a][di] = buf[si]; out[a][di + 1] = buf[si + 1]; out[a][di + 2] = buf[si + 2]; out[a][di + 3] = buf[si + 3];
      }
    }
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    lampProbes(out, world.lamps, world.rooms);
    fixProbes(out);
    probeTextures(out);
    if (q.keep) info.probes = out; // the offline HD bake (tools/hd) starts from these
    // 9. clean up
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const f of [fA, fB, fCov, fDA, fDB, fP, fDir]) gl.deleteFramebuffer(f);
    for (const t of [...pt, dTex, covA, covB, flip ? accA : accB]) if (t !== lmTex) GFX.delTex(t);
    for (const p of [pAcc, pCov, pLamp, pDil, pProbe]) { gl.deleteProgram(p.p); delete GFX.P[p.name]; }
    gl.enable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST);
    info.ms = performance.now() - t0; done = true;
    progress && progress(1, 'done');
    return info;
  }
  // lamps reach the probes too, so soldiers under a lamp are lit by it (unshadowed, like the baked lamp pass)
  function lampProbes(out, lamps, rooms) {
    if (!lamps.length) return;
    const [nx, ny, nz] = PROBE.n, c = PROBE.cell, o = PROBE.o, RM = rooms.slice(0, 16), A0 = 0.282095, A1 = 0.488603;
    const roomOf = (x, y, z) => { for (let i = 0; i < RM.length; i++) { const r = RM[i]; if (x > r.mn[0] - 0.05 && y > r.mn[1] - 0.05 && z > r.mn[2] - 0.05 && x < r.mx[0] + 0.05 && y < r.mx[1] + 0.05 && z < r.mx[2] + 0.05) return i; } return -1; };
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = o[0] + i * c, y = o[1] + j * c, z = o[2] + k * c, r = roomOf(x, y, z), b = ((k * ny + j) * nx + i) * 4;
      for (const l of lamps) {
        if ((l.room >= 0 && l.room !== r) || (l.room === -2 && r >= 0)) continue;
        const dx = l.p[0] - x, dy = l.p[1] - y, dz = l.p[2] - z, dd = dx * dx + dy * dy + dz * dz, rr = l.r * l.r;
        if (dd > rr) continue;
        let at = 1 - dd / rr; at = at * at / (1 + dd) * PI;
        const inv = 1 / Math.sqrt(dd + 1e-4), ux = dx * inv * A1, uy = dy * inv * A1, uz = dz * inv * A1;
        const er = l.c[0] * at, eg = l.c[1] * at, eb = l.c[2] * at;
        out[0][b] += er * A0; out[0][b + 1] += eg * A0; out[0][b + 2] += eb * A0; out[0][b + 3] += er * ux;
        out[1][b] += eg * ux; out[1][b + 1] += eb * ux; out[1][b + 2] += er * uy; out[1][b + 3] += eg * uy;
        out[2][b] += eb * uy; out[2][b + 1] += er * uz; out[2][b + 2] += eg * uz; out[2][b + 3] += eb * uz;
      }
    }
  }
  // probes buried in walls or props would darken soldiers standing next to them: refill them from open neighbours
  function fixProbes(out) {
    const [nx, ny, nz] = PROBE.n, n = nx * ny * nz, valid = new Uint8Array(n), c = PROBE.cell, o = PROBE.o, r = 0.15;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = o[0] + i * c, y = o[1] + j * c, z = o[2] + k * c;
      valid[(k * ny + j) * nx + i] = W.overlaps(x - r, y - r, z - r, x + r, y + r, z + r, W.SOLID | W.SHOT) ? 0 : 1;
    }
    for (let pass = 0; pass < 6; pass++) {
      let changed = 0; const nv = valid.slice();
      for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const id = (k * ny + j) * nx + i; if (valid[id]) continue;
        let w = 0; const acc = [new Float32Array(4), new Float32Array(4), new Float32Array(4)];
        for (const [a, b, d] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          const ii = i + a, jj = j + b, kk = k + d;
          if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue;
          const nb = (kk * ny + jj) * nx + ii; if (!valid[nb]) continue;
          for (let s = 0; s < 3; s++) for (let q = 0; q < 4; q++) acc[s][q] += out[s][nb * 4 + q];
          w++;
        }
        if (!w) continue;
        for (let s = 0; s < 3; s++) for (let q = 0; q < 4; q++) out[s][id * 4 + q] = acc[s][q] / w;
        nv[id] = 1; changed++;
      }
      valid.set(nv);
      if (!changed) break;
    }
  }
  function probeTextures(data) {
    const gl = GFX.gl, [nx, ny, nz] = PROBE.n;
    ['uPr0', 'uPr1', 'uPr2'].forEach((n, a) => {
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + GFX.UNIT[n]); gl.bindTexture(gl.TEXTURE_3D, t);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, nx, ny, nz, 0, gl.RGBA, gl.FLOAT, data[a]);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
      GFX.setTex(n, t, gl.TEXTURE_3D); prTex.push(t);
    });
    GFX.setProbeGrid(PROBE.o, PROBE.cell, PROBE.n);
  }
  // no float render targets: flat ambient lightmap and probes from the sky estimate
  function fallback(world, env) {
    const gl = GFX.gl, gA = groundAmbient(env);
    const px = new Uint8Array([clamp(gA[0] * 0.8, 0, 1) * 255, clamp(gA[1] * 0.8, 0, 1) * 255, clamp(gA[2] * 0.8, 0, 1) * 255, 150]);
    release(); lmTex = GFX.tex2D(1, 1, { data: px }); GFX.setTex('uLM', lmTex);
    const [nx, ny, nz] = PROBE.n, n = nx * ny * nz, d = [new Float32Array(n * 4), new Float32Array(n * 4), new Float32Array(n * 4)];
    for (let i = 0; i < n; i++) { d[0][i * 4] = gA[0] * 2.6; d[0][i * 4 + 1] = gA[1] * 2.6; d[0][i * 4 + 2] = gA[2] * 2.6; d[1][i * 4 + 2] = gA[0] * 0.5; d[1][i * 4 + 3] = gA[1] * 0.5; d[2][i * 4] = gA[2] * 0.5; }
    probeTextures(d);
  }
  // light baked ahead of time: the atlas arrives a band of rows at a time (no full float copy in memory), then the probes
  function usePre(pre) {
    const gl = GFX.gl, R = 64, buf = new Float32Array(R * lmW * 4);
    lmTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D, lmTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, lmW, lmH);
    for (let y = 0; y < lmH; y += R) { const n = Math.min(R, lmH - y); pre.fill(y, n, buf); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, lmW, n, gl.RGBA, gl.FLOAT, buf, 0); }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, GFX.tex.uTex3 ? GFX.tex.uTex3.t : null);
    GFX.setTex('uLM', lmTex);
    probeTextures(pre.probes);
  }
  return { run, PROBE, info, skyRadJS, groundAmbient, chartHash, lampProbes, fixProbes, get done() { return done; }, get lmTex() { return lmTex; }, get size() { return [lmW, lmH]; } };
})();
