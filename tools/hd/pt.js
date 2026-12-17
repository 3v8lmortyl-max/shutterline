// Offline light for the HD pack: a GPU path tracer (BVH in float textures, traced in fragment shaders), run by
// tools/hd/bake.mjs inside the game page after it has started. It is never shipped in the game.
// Lightmap texel = E/pi from everything except direct sun (sky, sun and sky bounced between surfaces, lamps with shadows),
// alpha = cosine-weighted share of rays that reach the sky: the same meaning as the bake in src/bake.js, so the game
// shades it the same way. Probes get L1 SH of the traced radiance.
window.PT = (() => {
  const { GFX, BK, SC, TG } = __sl.mod;
  const gl = GFX.gl, TW = 4096;
  const at = i => [i % TW, Math.floor(i / TW)];

  // ------------------------------------------------ scene: triangles from the map's builders
  // geometry texels per triangle: [v0, cut layer + 1 or 0], [e1, vertex AO], [e2, has lightmap]
  // attribute texels: [albedo, emissive], [lm uv0, lm uv1], [lm uv2, uv0], [uv1, uv2], [oriented normal, two-sided]
  function layerMeans() {
    const n = TG.LIST.length, t = GFX.tex2D(n, 1, { internal: gl.RGBA32F, type: gl.FLOAT, filter: 'nearest' }), f = GFX.fbo([t], null);
    const pr = GFX.program('ptMean', `out vec2 vUV; void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0; vUV = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`,
      `uniform sampler2DArray uAlb; uniform sampler2DArray uNrm; in vec2 vUV; out vec4 oC;
       void main() { float l = floor(gl_FragCoord.x); vec4 a = textureLod(uAlb, vec3(0.5, 0.5, l), 12.0), b = textureLod(uNrm, vec3(0.5, 0.5, l), 12.0); oC = vec4(a.rgb, b.w); }`, '', false);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, n, 1); gl.disable(gl.BLEND); GFX.full(pr);
    const px = new Float32Array(n * 4); gl.readPixels(0, 0, n, 1, gl.RGBA, gl.FLOAT, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f); GFX.delTex(t);
    // diffuse albedo: mean colour of the layer times (1 - metalness), as the game shades it
    return TG.LIST.map((L, i) => [px[i * 4] * (1 - px[i * 4 + 3]), px[i * 4 + 1] * (1 - px[i * 4 + 3]), px[i * 4 + 2] * (1 - px[i * 4 + 3])]);
  }
  function gather(ctx) {
    const mean = layerMeans();
    const src = [[ctx.lm, 1, 0], [ctx.gnd, 1, 0], [ctx.cut, 1, 1], [ctx.wat, 1, 2], [ctx.obj, 0, 0]];
    let n = 0; for (const [b] of src) n += b.ni / 3;
    const T = { n, cen: new Float32Array(n * 3), mn: new Float32Array(n * 3), mx: new Float32Array(n * 3), g: new Float32Array(n * 12), a: new Float32Array(n * 20) };
    let k = 0;
    for (const [b, lmd, kind] of src) {
      const f = b.f, i8 = b.i8, u8 = b.u8, u16 = b.u16;
      for (let t = 0; t < b.ni; t += 3, k++) {
        const v = [b.ix[t], b.ix[t + 1], b.ix[t + 2]], P = v.map(i => [f[i * 10], f[i * 10 + 1], f[i * 10 + 2]]);
        const e1 = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], e2 = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
        // facing from the winding: the game culls back faces, so the side it draws is the front (some meshes carry
        // normals that point inward, and alpha-tested parts, drawn from both sides, carry none)
        let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
        const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        const lay = u8[v[0] * 40 + 32], em = u8[v[0] * 40 + 35];
        let tr = 0, tg = 0, tb = 0, ao = 0;
        for (const i of v) { tr += u8[i * 40 + 36] / 765; tg += u8[i * 40 + 37] / 765; tb += u8[i * 40 + 38] / 765; ao += u8[i * 40 + 39] / 765; }
        const m = kind === 2 ? [0.05, 0.06, 0.06] : mean[lay] || [0.3, 0.3, 0.3];
        for (let j = 0; j < 3; j++) {
          T.mn[k * 3 + j] = Math.min(P[0][j], P[1][j], P[2][j]); T.mx[k * 3 + j] = Math.max(P[0][j], P[1][j], P[2][j]);
          T.cen[k * 3 + j] = (T.mn[k * 3 + j] + T.mx[k * 3 + j]) / 2;
        }
        T.g.set([P[0][0], P[0][1], P[0][2], kind === 1 ? lay + 1 : 0, e1[0], e1[1], e1[2], ao, e2[0], e2[1], e2[2], lmd], k * 12);
        const lu = i => [u16[i * 20 + 14] / 65535, u16[i * 20 + 15] / 65535], tu = i => [f[i * 10 + 5], f[i * 10 + 6]];
        T.a.set([m[0] * tr, m[1] * tg, m[2] * tb, kind === 2 ? 0 : em, ...lu(v[0]), ...lu(v[1]), ...lu(v[2]), ...tu(v[0]), ...tu(v[1]), ...tu(v[2]), nx, ny, nz, kind === 1 ? 1 : 0], k * 20);
      }
    }
    return T;
  }
  // the lightmapped surfaces in atlas space: position, normal (turned to the drawn side), atlas uv, two-sided
  function atlasMesh(ctx) {
    const src = [[ctx.lm, 0], [ctx.gnd, 0], [ctx.cut, 1], [ctx.wat, 0], [ctx.sky, 2]];
    let n = 0; for (const [b] of src) n += b.ni;
    const d = new Float32Array(n * 9); let o = 0;
    for (const [b, kind] of src) {
      const f = b.f, i8 = b.i8, u16 = b.u16;
      for (let t = 0; t < b.ni; t += 3) {
        const v = [b.ix[t], b.ix[t + 1], b.ix[t + 2]], P = v.map(i => [f[i * 10], f[i * 10 + 1], f[i * 10 + 2]]);
        const e1 = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], e2 = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
        let w = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const wl = Math.hypot(...w); w = wl > 1e-12 ? w.map(c => c / wl) : [0, 1, 0];
        if (kind === 2) w = [0, 1, 0]; // the quad above the map stands for open sky (the sea reads it)
        for (const i of v) {
          let m = [i8[i * 40 + 12] / 127, i8[i * 40 + 13] / 127, i8[i * 40 + 14] / 127];
          const ml = Math.hypot(...m);
          if (kind !== 0 || ml < 0.5) m = w; else { m = m.map(c => c / ml); if (m[0] * w[0] + m[1] * w[1] + m[2] * w[2] < 0) m = m.map(c => -c); }
          d.set([f[i * 10], f[i * 10 + 1], f[i * 10 + 2], m[0], m[1], m[2], u16[i * 20 + 14] / 65535, u16[i * 20 + 15] / 65535, kind === 1 ? 1 : 0], o); o += 9;
        }
      }
    }
    const vao = gl.createVertexArray(), vb = gl.createBuffer();
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    for (const [loc, size, off] of [[0, 3, 0], [1, 3, 12], [4, 2, 24], [5, 1, 32]]) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 36, off); }
    gl.bindVertexArray(null);
    return { draw() { gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, n); }, free() { gl.deleteVertexArray(vao); gl.deleteBuffer(vb); } };
  }

  // ------------------------------------------------ BVH: binned SAH, at most 8 triangles a leaf
  function bvh(T) {
    const n = T.n, idx = new Uint32Array(n); for (let i = 0; i < n; i++) idx[i] = i;
    const nodes = new Float32Array(n * 2 * 8); let used = 1;
    const B = 12, area = (a, b) => { const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2]; return x < 0 ? 0 : 2 * (x * y + y * z + z * x); };
    const bounds = (s, e) => { const a = [1e30, 1e30, 1e30], b = [-1e30, -1e30, -1e30]; for (let i = s; i < e; i++) { const t = idx[i] * 3; for (let j = 0; j < 3; j++) { if (T.mn[t + j] < a[j]) a[j] = T.mn[t + j]; if (T.mx[t + j] > b[j]) b[j] = T.mx[t + j]; } } return [a, b]; };
    const stack = [[0, 0, n]];
    while (stack.length) {
      const [nd, s, e] = stack.pop(), cnt = e - s, [a, b] = bounds(s, e);
      nodes.set([a[0], a[1], a[2], s, b[0], b[1], b[2], cnt], nd * 8);
      if (cnt <= 2) continue;
      // centroid bounds
      const ca = [1e30, 1e30, 1e30], cb = [-1e30, -1e30, -1e30];
      for (let i = s; i < e; i++) { const t = idx[i] * 3; for (let j = 0; j < 3; j++) { const c = T.cen[t + j]; if (c < ca[j]) ca[j] = c; if (c > cb[j]) cb[j] = c; } }
      let best = Infinity, bAx = -1, bSp = 0;
      for (let ax = 0; ax < 3; ax++) {
        const ext = cb[ax] - ca[ax]; if (ext < 1e-6) continue;
        const bc = new Int32Array(B), bmn = [], bmx = [];
        for (let i = 0; i < B; i++) { bmn.push([1e30, 1e30, 1e30]); bmx.push([-1e30, -1e30, -1e30]); }
        for (let i = s; i < e; i++) {
          const t = idx[i] * 3, bi = Math.min(B - 1, Math.floor((T.cen[t + ax] - ca[ax]) / ext * B));
          bc[bi]++; for (let j = 0; j < 3; j++) { bmn[bi][j] = Math.min(bmn[bi][j], T.mn[t + j]); bmx[bi][j] = Math.max(bmx[bi][j], T.mx[t + j]); }
        }
        const la = new Float64Array(B), lc = new Int32Array(B); let ra = [1e30, 1e30, 1e30], rb = [-1e30, -1e30, -1e30], c = 0;
        const ga = [1e30, 1e30, 1e30], gb = [-1e30, -1e30, -1e30];
        for (let i = 0; i < B - 1; i++) { c += bc[i]; for (let j = 0; j < 3; j++) { ga[j] = Math.min(ga[j], bmn[i][j]); gb[j] = Math.max(gb[j], bmx[i][j]); } la[i] = area(ga, gb); lc[i] = c; }
        c = 0;
        for (let i = B - 1; i > 0; i--) {
          c += bc[i]; for (let j = 0; j < 3; j++) { ra[j] = Math.min(ra[j], bmn[i][j]); rb[j] = Math.max(rb[j], bmx[i][j]); }
          const cost = lc[i - 1] * la[i - 1] + c * area(ra, rb);
          if (lc[i - 1] > 0 && c > 0 && cost < best) { best = cost; bAx = ax; bSp = i; }
        }
      }
      const leafCost = cnt * area(a, b);
      if (bAx < 0 || (best >= leafCost && cnt <= 8)) {
        if (cnt <= 8) continue;
        // no useful split: halve by order along the longest axis
        let ax = 0; for (let j = 1; j < 3; j++) if (b[j] - a[j] > b[ax] - a[ax]) ax = j;
        const part = Array.from(idx.subarray(s, e)).sort((p, q) => T.cen[p * 3 + ax] - T.cen[q * 3 + ax]); idx.set(part, s);
        const mid = s + (cnt >> 1), l = used; used += 2;
        nodes[nd * 8 + 3] = l; nodes[nd * 8 + 7] = 0;
        stack.push([l, s, mid], [l + 1, mid, e]);
        continue;
      }
      const ext = cb[bAx] - ca[bAx];
      let i = s, j = e - 1;
      while (i <= j) {
        const bi = Math.min(B - 1, Math.floor((T.cen[idx[i] * 3 + bAx] - ca[bAx]) / ext * B));
        if (bi < bSp) i++; else { const tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp; j--; }
      }
      const l = used; used += 2;
      nodes[nd * 8 + 3] = l; nodes[nd * 8 + 7] = 0;
      stack.push([l, s, i], [l + 1, i, e]);
    }
    // triangles in leaf order
    const g = new Float32Array(n * 12), a = new Float32Array(n * 20);
    for (let i = 0; i < n; i++) { g.set(T.g.subarray(idx[i] * 12, idx[i] * 12 + 12), i * 12); a.set(T.a.subarray(idx[i] * 20, idx[i] * 20 + 20), i * 20); }
    return { nodes: nodes.subarray(0, used * 8), g, a, count: used };
  }
  function dataTex(f32) {
    const texels = f32.length / 4, h = Math.ceil(texels / TW), d = new Float32Array(TW * h * 4); d.set(f32);
    return GFX.tex2D(TW, h, { internal: gl.RGBA32F, type: gl.FLOAT, data: d, filter: 'nearest' });
  }

  // ------------------------------------------------ shaders
  const TRACE = `
uniform highp sampler2D uTex;    // BVH nodes
uniform highp sampler2D uTex2;   // triangle geometry
uniform highp sampler2D uSprite; // triangle attributes
uniform sampler2D uLM;           // light from the previous pass
uniform sampler2DArray uAlb;
uniform vec4 uGndA;
ivec2 at(int i) { return ivec2(i & 4095, i >> 12); }
uint pcg(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
float boxHit(vec3 o, vec3 id, vec3 mn, vec3 mx, float tmax) {
  vec3 t0 = (mn - o) * id, t1 = (mx - o) * id, a = min(t0, t1), b = max(t0, t1);
  float tn = max(max(a.x, a.y), max(a.z, 0.0)), tf = min(min(b.x, b.y), min(b.z, tmax));
  return tn <= tf ? tn : 1e30;
}
bool opaque(int ti, float u, float v, float lay) {
  vec4 a2 = texelFetch(uSprite, at(ti * 5 + 2), 0), a3 = texelFetch(uSprite, at(ti * 5 + 3), 0);
  vec2 uv = a2.zw * (1.0 - u - v) + a3.xy * u + a3.zw * v;
  return textureLod(uAlb, vec3(uv, lay - 1.0), 0.0).a >= 0.5;
}
// nearest hit, or any hit for shadow rays
bool trace(vec3 o, vec3 d, float tmax, bool anyHit, out float th, out int tri, out vec2 bc) {
  vec3 dd = vec3(abs(d.x) < 1e-8 ? 1e-8 : d.x, abs(d.y) < 1e-8 ? 1e-8 : d.y, abs(d.z) < 1e-8 ? 1e-8 : d.z), id = 1.0 / dd;
  th = tmax; tri = -1; bc = vec2(0.0);
  int stack[48]; float sdist[48]; int sp = 0; int node = 0;
  vec4 ra = texelFetch(uTex, at(0), 0), rb = texelFetch(uTex, at(1), 0);
  if (boxHit(o, id, ra.xyz, rb.xyz, th) >= 1e30) return false;
  for (int it = 0; it < 6000; it++) {
    vec4 a = texelFetch(uTex, at(node * 2), 0), b = texelFetch(uTex, at(node * 2 + 1), 0);
    int cnt = int(b.w);
    if (cnt > 0) {
      int f = int(a.w);
      for (int k = 0; k < 8; k++) {
        if (k >= cnt) break;
        int ti = f + k;
        vec4 v0 = texelFetch(uTex2, at(ti * 3), 0);
        vec3 e1 = texelFetch(uTex2, at(ti * 3 + 1), 0).xyz, e2 = texelFetch(uTex2, at(ti * 3 + 2), 0).xyz;
        vec3 h = cross(d, e2); float det = dot(e1, h);
        if (abs(det) < 1e-14) continue;
        float inv = 1.0 / det; vec3 s = o - v0.xyz;
        float u = dot(s, h) * inv; if (u < 0.0 || u > 1.0) continue;
        vec3 qv = cross(s, e1); float v = dot(d, qv) * inv; if (v < 0.0 || u + v > 1.0) continue;
        float t = dot(e2, qv) * inv;
        if (t <= 1e-5 || t >= th) continue;
        if (v0.w > 0.5 && !opaque(ti, u, v, v0.w)) continue;
        th = t; tri = ti; bc = vec2(u, v);
        if (anyHit) return true;
      }
    } else {
      int l = int(a.w);
      vec4 la = texelFetch(uTex, at(l * 2), 0), lb = texelFetch(uTex, at(l * 2 + 1), 0);
      vec4 qa = texelFetch(uTex, at(l * 2 + 2), 0), qb = texelFetch(uTex, at(l * 2 + 3), 0);
      float tl = boxHit(o, id, la.xyz, lb.xyz, th), tr = boxHit(o, id, qa.xyz, qb.xyz, th);
      int nn = l, fn = l + 1; float tn = tl, tf = tr;
      if (tr < tl) { nn = l + 1; fn = l; tn = tr; tf = tl; }
      if (tn < 1e30) {
        if (tf < 1e30 && sp < 48) { stack[sp] = fn; sdist[sp] = tf; sp++; }
        node = nn; continue;
      }
    }
    // next node from the stack, skipping boxes beyond the nearest hit so far
    bool found = false;
    for (int s2 = 0; s2 < 48; s2++) {
      if (sp == 0) break;
      sp--;
      if (sdist[sp] < th) { node = stack[sp]; found = true; break; }
    }
    if (!found) break;
  }
  return tri >= 0;
}
float sunStatic(vec3 q) {
  vec3 s = (uShSM * vec4(q, 1.0)).xyz;
  if (s.x <= 0.0 || s.x >= 1.0 || s.y <= 0.0 || s.y >= 1.0 || s.z >= 1.0) return 1.0;
  return texture(uShS, vec3(s.xy, s.z - 0.002));
}
// rays that leave the map downward see the open ground model of the bake
vec3 groundRad(vec3 p, vec3 d) {
  float gy = min(0.0, p.y - 0.35), t = (p.y - gy) / max(-d.y, 0.04);
  vec3 q = p + d * t;
  return uGndA.w * (uSunC.rgb * max(uSun.y, 0.0) * sunStatic(q + vec3(0.0, 0.05, 0.0)) + uGndA.rgb);
}
// radiance leaving a hit toward the ray origin; valid: false when the ray met the inside of a closed shape
vec3 hitRad(vec3 o, vec3 d, float t, int ti, vec2 bc, out bool back) {
  vec4 a4 = texelFetch(uSprite, at(ti * 5 + 4), 0);
  vec3 n = a4.xyz;
  float dn = dot(d, n);
  back = false;
  if (dn > 0.0) { if (a4.w > 0.5) n = -n; else { back = true; return vec3(0.0); } }
  vec3 p = o + d * t + n * 0.003;
  vec4 a0 = texelFetch(uSprite, at(ti * 5), 0);
  vec4 g1 = texelFetch(uTex2, at(ti * 3 + 1), 0), g2 = texelFetch(uTex2, at(ti * 3 + 2), 0);
  vec3 E = vec3(0.0);
  float ns = dot(n, uSun.xyz);
  if (ns > 0.0) { float t2; int i2; vec2 b2; if (!trace(p, uSun.xyz, 1e4, true, t2, i2, b2)) E += uSunC.rgb * ns; }
  if (g2.w > 0.5) {
    vec4 a1 = texelFetch(uSprite, at(ti * 5 + 1), 0), a2 = texelFetch(uSprite, at(ti * 5 + 2), 0);
    vec2 luv = a1.xy * (1.0 - bc.x - bc.y) + a1.zw * bc.x + a2.xy * bc.y;
    E += textureLod(uLM, luv, 0.0).rgb * g1.w;
  } else E += probeIrr(p + n * 0.05, n) * g1.w;
  return a0.rgb * E + a0.rgb * a0.w * 0.06;
}
// radiance arriving at o from direction d; esc: reached the sky
vec3 radiance(vec3 o, vec3 d, out bool ok, out bool esc, out bool bk) {
  float t; int tri; vec2 bc;
  ok = true; esc = false; bk = false;
  if (trace(o, d, 1e4, false, t, tri, bc)) {
    bool back; vec3 L = hitRad(o, d, t, tri, bc, back);
    bk = back;
    if (back && t < 0.5) ok = false;
    return L;
  }
  if (d.y > 0.0) { esc = true; return skyRad(d); }
  return groundRad(o, d);
}
vec3 cosDir(vec3 n, vec2 u) {
  float s = n.z >= 0.0 ? 1.0 : -1.0, a = -1.0 / (s + n.z), b = n.x * n.y * a;
  vec3 t = vec3(1.0 + s * n.x * n.x * a, s * b, -s * n.x), bt = vec3(b, s + n.y * n.y * a, -n.y);
  float r = sqrt(u.x), ph = 6.2831853 * u.y;
  return normalize(t * (r * cos(ph)) + bt * (r * sin(ph)) + n * sqrt(max(0.0, 1.0 - u.x)));
}
vec2 r2(float i, vec2 off) { return fract(off + i * vec2(0.7548776662466927, 0.5698402909980532)); }`;

  const VS_LM = `
layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 4) in vec2 aL; layout(location = 5) in float aT;
out vec3 vP; out vec3 vN; flat out float vTwo;
uniform vec4 uJit;
void main() { vP = aP; vN = aN; vTwo = aT; gl_Position = vec4((aL + uJit.xy) * 2.0 - 1.0, 0.0, 1.0); }`;
  const ROOMS = `
uniform vec4 uRmn[16]; uniform vec4 uRmx[16]; uniform vec4 uRc;
uniform vec4 uLp[64]; uniform vec4 uLc[64]; uniform vec4 uLn;
int roomOf(vec3 p) {
  int n = int(uRc.x);
  for (int i = 0; i < 16; i++) { if (i >= n) break; if (all(greaterThan(p, uRmn[i].xyz - 0.05)) && all(lessThan(p, uRmx[i].xyz + 0.05))) return i; }
  return -1;
}
// lamps lighting p directly, with shadow rays (same falloff and room rules as the bake)
vec3 lampsAt(vec3 p, vec3 n) {
  int r = roomOf(p), cnt = int(uLn.x);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 64; i++) {
    if (i >= cnt) break;
    int lr = int(uLc[i].w);
    if (lr >= 0 && lr != r) continue;
    if (lr == -2 && r >= 0) continue;
    vec3 d = uLp[i].xyz - p; float dd = dot(d, d), rr = uLp[i].w * uLp[i].w;
    if (dd > rr) continue;
    float dist = sqrt(dd); vec3 l = d / max(dist, 1e-4);
    float c = dot(n, l); if (c <= 0.0) continue;
    float t; int tri; vec2 bc;
    if (dist > 0.8 && trace(p, l, dist - 0.6, true, t, tri, bc)) continue;
    float a = 1.0 - dd / rr; a = a * a / (1.0 + dd);
    acc += uLc[i].rgb * c * a;
  }
  return acc;
}`;
  const FS_LM = TRACE + ROOMS + `
uniform vec4 uPass; // x first sample, y samples this pass
in vec3 vP; in vec3 vN; flat in float vTwo;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() {
  vec3 n = normalize(vN);
  bool two = vTwo > 0.5;
  uint h = pcg(uint(gl_FragCoord.x) * 7919u + pcg(uint(gl_FragCoord.y) + 17u));
  vec2 off = vec2(float(h & 65535u), float(h >> 16)) / 65536.0;
  vec3 o = vP + n * 0.004;
  vec3 sum = vec3(0.0); float esc = 0.0, ok = 0.0;
  int n0 = int(uPass.x), ns = int(uPass.y);
  for (int s = 0; s < 64; s++) {
    if (s >= ns) break;
    vec3 ns2 = two && ((n0 + s) & 1) == 1 ? -n : n;
    vec3 d = cosDir(ns2, r2(float(n0 + s), off));
    bool good, e, bk;
    vec3 L = radiance(vP + ns2 * 0.004, d, good, e, bk);
    if (!good) continue;
    sum += L; ok += 1.0; if (e) esc += 1.0;
  }
  if (ok > 0.0) sum += (two ? 0.5 * (lampsAt(o, n) + lampsAt(vP - n * 0.004, -n)) : lampsAt(o, n)) * ok;
  o0 = vec4(sum, esc); o1 = vec4(ok, float(ns), 0.0, 0.0);
}`;
  const VS_FULL = `out vec2 vUV; void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0; vUV = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
  // accumulated sums -> light, coverage (texels mostly inside other geometry stay empty and get dilated)
  const FS_RES = `
uniform sampler2D uTex; uniform sampler2D uTex2;
in vec2 vUV; layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oK;
void main() {
  vec4 s = texture(uTex, vUV), c = texture(uTex2, vUV);
  if (c.x <= 0.0 || c.x < c.y * 0.3) { oC = vec4(0.0); oK = vec4(0.0); return; }
  oC = vec4(s.rgb / c.x, s.a / c.x); oK = vec4(1.0);
}`;
  // probes: uniform sphere directions, L1 SH as in the bake
  const FS_PR = TRACE + `
uniform vec4 uPO; uniform vec4 uPN; uniform vec4 uPass; // x first sample, y samples, z total samples
in vec2 vUV;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2; layout(location = 3) out vec4 o3;
void main() {
  float fx = floor(gl_FragCoord.x), fy = floor(gl_FragCoord.y);
  float k = floor(fx / uPN.x), i = fx - k * uPN.x;
  vec3 p = uPO.xyz + vec3(i, fy, k) * uPO.w;
  uint h = pcg(uint(fx) * 9781u + pcg(uint(fy) + 3u));
  vec2 off = vec2(float(h & 65535u), float(h >> 16)) / 65536.0;
  vec3 c0 = vec3(0.0), cx = vec3(0.0), cy = vec3(0.0), cz = vec3(0.0);
  int n0 = int(uPass.x), ns = int(uPass.y);
  float w = 4.0 * PI / uPass.z, nb = 0.0;
  for (int s = 0; s < 64; s++) {
    if (s >= ns) break;
    vec2 u = r2(float(n0 + s), off);
    float z = 1.0 - 2.0 * u.x, r = sqrt(max(0.0, 1.0 - z * z)), ph = 6.2831853 * u.y;
    vec3 d = vec3(r * cos(ph), z, r * sin(ph));
    bool good, e, bk;
    vec3 L = radiance(p, d, good, e, bk) * w;
    if (bk) nb += 1.0;
    c0 += L * 0.282095; cx += L * 0.488603 * d.x; cy += L * 0.488603 * d.y; cz += L * 0.488603 * d.z;
  }
  o0 = vec4(c0, cx.r); o1 = vec4(cx.g, cx.b, cy.r, cy.g); o2 = vec4(cy.b, cz.r, cz.g, cz.b); o3 = vec4(nb, float(ns), 0.0, 0.0);
}`;
  // fill empty texels from covered neighbours (as in the game's bake)
  const FS_DIL = `
uniform sampler2D uTex; uniform sampler2D uTex2; uniform vec4 uPP;
in vec2 vUV; layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oK;
void main() {
  if (texture(uTex2, vUV).r > 0.5) { oC = texture(uTex, vUV); oK = vec4(1.0); return; }
  vec4 s = vec4(0.0); float w = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y)) * uPP.xy;
    if (texture(uTex2, vUV + o).r > 0.5) { s += texture(uTex, vUV + o); w += 1.0; }
  }
  if (w > 0.0) { oC = s / w; oK = vec4(1.0); } else { oC = vec4(0.0); oK = vec4(0.0); }
}`;
  // G-buffer for the denoiser: position and normal of each texel
  const FS_G = `in vec3 vP; in vec3 vN; flat in float vTwo; layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() { o0 = vec4(vP, 1.0); o1 = vec4(normalize(vN), 1.0); }`;
  // edge-aware a-trous filter in atlas space (position, normal and brightness stop it at edges)
  const FS_DN = `
uniform sampler2D uTex; uniform sampler2D uTex2; uniform sampler2D uSprite; uniform sampler2D uDecal; uniform vec4 uPP; // xy texel, z step, w position sigma
in vec2 vUV; out vec4 oC;
void main() {
  vec4 c = texture(uTex, vUV), P = texture(uTex2, vUV), N = texture(uSprite, vUV);
  if (texture(uDecal, vUV).r < 0.5 || P.w < 0.5) { oC = c; return; }
  float k[3] = float[3](0.375, 0.25, 0.0625);
  float lc = dot(c.rgb, vec3(0.3, 0.5, 0.2));
  vec4 s = vec4(0.0); float ws = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 uv = vUV + vec2(float(x), float(y)) * uPP.xy * uPP.z;
    if (texture(uDecal, uv).r < 0.5) continue;
    vec4 q = texture(uTex, uv), Pq = texture(uTex2, uv), Nq = texture(uSprite, uv);
    if (Pq.w < 0.5) continue;
    vec3 dp = Pq.xyz - P.xyz;
    float dpl = dot(dp, dp), pl = abs(dot(dp, N.xyz));
    float lq = dot(q.rgb, vec3(0.3, 0.5, 0.2));
    float w = k[abs(x)] * k[abs(y)] * exp(-dpl / (uPP.w * uPP.w) - pl * pl / (0.0025 * uPP.w * uPP.w)) * pow(max(dot(N.xyz, Nq.xyz), 0.0), 64.0)
            * exp(-abs(lq - lc) / (0.18 * (lc + lq) + 0.003));
    s += q * w; ws += w;
  }
  oC = ws > 0.0 ? s / ws : c;
}`;

  // refill probes from open neighbours (as BK.fixProbes, with a given mask)
  function fill(out, valid) {
    const [nx, ny, nz] = BK.PROBE.n;
    for (let pass = 0; pass < 8; pass++) {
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

  // ------------------------------------------------ run
  // wait for the GPU (all the targets read here are float)
  const sync = () => { const px = new Float32Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px); };
  const wait = () => new Promise(r => setTimeout(r, 0));
  async function run(o, log = () => { }) {
    const t0 = performance.now(), ctx = __sl.ctx, env = SC.ENV, [W, H] = BK.size;
    const T = gather(ctx), BV = bvh(T);
    log(`triangles ${T.n}, nodes ${BV.count}, atlas ${W}x${H}, ${Math.round(performance.now() - t0)} ms`);
    const tN = dataTex(BV.nodes), tG = dataTex(BV.g), tA = dataTex(BV.a);
    const f32 = (w, h, f = 'nearest') => GFX.tex2D(w, h, { internal: gl.RGBA32F, type: gl.FLOAT, filter: f });
    const pLm = GFX.program('ptLm', VS_LM, FS_LM), pRes = GFX.program('ptRes', VS_FULL, FS_RES, '', false), pPr = GFX.program('ptPr', VS_FULL, FS_PR);
    const pG = GFX.program('ptG', VS_LM, FS_G, '', false), pDn = GFX.program('ptDn', VS_FULL, FS_DN, '', false), pDil = GFX.program('ptDil', VS_FULL, FS_DIL, '', false);
    // rooms and lamps
    const rooms = ctx.rooms.slice(0, 16), rmn = new Float32Array(64), rmx = new Float32Array(64);
    rooms.forEach((r, i) => { rmn.set([...r.mn, 0], i * 4); rmx.set([...r.mx, 0], i * 4); });
    // o.lampReach: lamps light further than in the game's own bake (the hall's high lamps reach the floor)
    const lamps = ctx.lamps.slice(0, 64).map(l => ({ ...l, r: l.r * (o.lampReach || 1) })), lp = new Float32Array(256), lc = new Float32Array(256);
    lamps.forEach((l, i) => { lp.set([...l.p, l.r], i * 4); lc.set([...l.c, l.room], i * 4); });
    const gA = BK.groundAmbient(env);
    for (const pr of [pLm, pPr]) {
      GFX.use(pr);
      gl.uniform4f(pr.u.uGndA, gA[0], gA[1], gA[2], env.gAlb || 0.3);
      if (pr.u.uRmn) { gl.uniform4fv(pr.u.uRmn, rmn); gl.uniform4fv(pr.u.uRmx, rmx); gl.uniform4f(pr.u.uRc, rooms.length, 0, 0, 0); gl.uniform4fv(pr.u.uLp, lp); gl.uniform4fv(pr.u.uLc, lc); gl.uniform4f(pr.u.uLn, lamps.length, 0, 0, 0); }
    }
    GFX.setTex('uTex', tN); GFX.setTex('uTex2', tG); GFX.setTex('uSprite', tA);
    GFX.upload();
    const AM = atlasMesh(ctx);
    gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    // G-buffer
    const gP = f32(W, H), gN = f32(W, H), fGB = GFX.fbo([gP, gN], null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fGB); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    GFX.use(pG); gl.uniform4f(pG.u.uJit, 0, 0, 0, 0); AM.draw();
    // targets
    const aS = f32(W, H), aC = f32(W, H), fAcc = GFX.fbo([aS, aC], null);
    const L0 = f32(W, H, 'linear'), K0 = f32(W, H), L1 = f32(W, H, 'linear'), K1 = f32(W, H);
    const fR0 = GFX.fbo([L0, K0], null), fR1 = GFX.fbo([L1, K1], null);
    const D0 = f32(W, H, 'linear'), fD0 = GFX.fbo([D0], null);
    let prev = BK.lmTex; // the bake's light seeds the first bounce
    const jit = [];
    for (let i = 0; i < 64; i++) jit.push([(((i * 0.7548776662466927) % 1) - 0.5) * 0.9, (((i * 0.5698402909980532) % 1) - 0.5) * 0.9]);
    const bindScene = () => { GFX.setTex('uTex', tN); GFX.setTex('uTex2', tG); GFX.setTex('uSprite', tA); };
    for (let it = 0; it < o.iters; it++) {
      bindScene(); GFX.setTex('uLM', prev);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fAcc); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      const spp = it === o.iters - 1 ? o.spp : o.sppEarly, per = o.per;
      let done = 0, pass = 0, tp = performance.now();
      while (done < spp) {
        const ns = Math.min(per, spp - done), j = jit[pass % jit.length];
        GFX.use(pLm); gl.uniform4f(pLm.u.uJit, j[0] / W, j[1] / H, 0, 0); gl.uniform4f(pLm.u.uPass, done, ns, 0, 0);
        AM.draw();
        sync(); done += ns; pass++;
        if (pass === 1 && it === 0) log(`first pass (${ns} samples a texel): ${Math.round(performance.now() - tp)} ms`);
        if (performance.now() - tp > 3000) { tp = performance.now(); log(`bounce ${it + 1}/${o.iters}: ${done}/${spp} samples, ${Math.round((tp - t0) / 1000)} s`); await wait(); }
      }
      gl.disable(gl.BLEND);
      // resolve, dilate
      gl.bindFramebuffer(gl.FRAMEBUFFER, fR0); gl.viewport(0, 0, W, H);
      GFX.setTex('uTex', aS); GFX.setTex('uTex2', aC); GFX.full(pRes);
      let src = [L0, K0], flip = false;
      for (let d = 0; d < 4; d++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, flip ? fR0 : fR1);
        GFX.setTex('uTex', src[0]); GFX.setTex('uTex2', src[1]);
        GFX.use(pDil); gl.uniform4f(pDil.u.uPP, 1 / W, 1 / H, 0, 0); GFX.full(pDil);
        src = flip ? [L0, K0] : [L1, K1]; flip = !flip;
      }
      // denoise: a-trous passes through D0 and the light target that is free
      const free = src[0] === L0 ? [L1, fR1] : [L0, fR0];
      const posSig = 1.6 / (BK.info.density || 8);
      GFX.setTex('uTex2', gP); GFX.setTex('uSprite', gN); GFX.setTex('uDecal', src[1]);
      let cur = src[0], curF = src[0] === L0 ? fR0 : fR1;
      for (let s = 0; s < o.denoise; s++) {
        const [dt, df] = s % 2 === 0 ? [D0, fD0] : free;
        gl.bindFramebuffer(gl.FRAMEBUFFER, df); gl.viewport(0, 0, W, H);
        GFX.setTex('uTex', cur); GFX.use(pDn); gl.uniform4f(pDn.u.uPP, 1 / W, 1 / H, 1 << s, posSig * (1 << s)); GFX.full(pDn);
        cur = dt; curF = df;
      }
      // keep this bounce in its own texture: the next one reads it while the targets are rewritten
      const keep = f32(W, H, 'linear'), fk = GFX.fbo([keep], null);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, curF); gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fk);
      gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fk);
      if (prev !== BK.lmTex) GFX.delTex(prev);
      prev = keep;
      log(`bounce ${it + 1} done, ${Math.round((performance.now() - t0) / 1000)} s`);
    }
    const cur = prev;
    // light out
    const fOut = GFX.fbo([cur], null), lm = new Float32Array(W * H * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fOut); gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, lm);
    // probes, traced against the final light
    bindScene(); GFX.setTex('uLM', cur);
    const PB = BK.PROBE, pW = PB.n[0] * PB.n[2], pH = PB.n[1];
    const pt = [f32(pW, pH), f32(pW, pH), f32(pW, pH), f32(pW, pH)], fP = GFX.fbo(pt, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fP); gl.viewport(0, 0, pW, pH); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (let done = 0; done < o.probeSpp; done += 64) {
      GFX.use(pPr); gl.uniform4f(pPr.u.uPO, PB.o[0], PB.o[1], PB.o[2], PB.cell); gl.uniform4f(pPr.u.uPN, PB.n[0], PB.n[1], PB.n[2], 0);
      gl.uniform4f(pPr.u.uPass, done, Math.min(64, o.probeSpp - done), o.probeSpp, 0);
      GFX.full(pPr); sync();
    }
    gl.disable(gl.BLEND);
    const [nx, ny, nz] = PB.n, buf = new Float32Array(pW * pH * 4), probes = [0, 1, 2].map(() => new Float32Array(nx * ny * nz * 4));
    for (let a = 0; a < 3; a++) {
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + a); gl.readPixels(0, 0, pW, pH, gl.RGBA, gl.FLOAT, buf);
      for (let j = 0; j < ny; j++) for (let kk = 0; kk < nz; kk++) for (let i = 0; i < nx; i++) {
        const si = (j * pW + kk * nx + i) * 4, di = ((kk * ny + j) * nx + i) * 4;
        for (let c = 0; c < 4; c++) probes[a][di + c] = buf[si + c];
      }
    }
    // probes whose rays meet the insides of shapes are buried: refill them from open neighbours
    gl.readBuffer(gl.COLOR_ATTACHMENT3); gl.readPixels(0, 0, pW, pH, gl.RGBA, gl.FLOAT, buf);
    const valid = new Uint8Array(nx * ny * nz); let buried = 0;
    for (let j = 0; j < ny; j++) for (let kk = 0; kk < nz; kk++) for (let i = 0; i < nx; i++) {
      const si = (j * pW + kk * nx + i) * 4, ok = buf[si] < buf[si + 1] * 0.08;
      valid[(kk * ny + j) * nx + i] = ok ? 1 : 0; if (!ok) buried++;
    }
    gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    BK.lampProbes(probes, lamps, ctx.rooms);
    fill(probes, valid);
    BK.fixProbes(probes);
    log(`${buried} buried probes refilled`);
    log(`probes done, ${Math.round((performance.now() - t0) / 1000)} s`);
    return { W, H, lm, probes, ms: performance.now() - t0 };
  }
  return { run, gather, bvh };
})();
