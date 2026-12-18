// ---------- WebGL2 renderer: HDR + MSAA, PBR, sun shadows, sprites, decals, bloom, exposure, helmet-cam lens ----------
const GFX = (() => {
  let gl = null, cv = null;
  const st = { w: 1, h: 1, scale: 1, cssW: 1, cssH: 1, msaa: 4, quality: 2, antitile: false };
  const caps = { cbf: false, fblend: false, aniso: null, maxAniso: 1, maxSamples: 0, ldr: false };
  const stats = { draws: 0, tris: 0 };
  const FR = new Float32Array(SH.FRAME_FLOATS); let ubo = null;
  const P = {};
  const UNIT = { uAlb: 0, uNrm: 1, uLM: 2, uShS: 3, uShD: 4, uPr0: 5, uPr1: 6, uPr2: 7, uNoise: 8, uTex: 9, uBloom: 10, uLum: 11, uSprite: 12, uDecal: 13, uTex2: 14, uTex3: 15, uHDA: 16, uHDN: 17, uHDR: 18, uEnv: 19, uSkyB: 20, uDepth: 21, uAO: 22, uVol: 23, uSSR: 24, uDirt: 25 };
  // Camera image and lighting constants, in one place. Tier 0 = low (any WebGL 2 phone), 1 = medium (capable phones), 2 = high.
  const TUNE = {
    // screen-space ambient occlusion (medium and high): radius in metres, darkening per sample, share applied per tier
    ao: { radius: 0.8, intensity: 1.6, bias: 0.04, strength: [0, 0.75, 0.85] },
    bloom: { clamp: 300, levels: 6 }, // the glow of a lens: a soft, wide halo from everything, strongest around bright light
    adapt: { up: 2.6, down: 1.1 },    // auto exposure: closes quickly in bright light, opens slowly in the dark (per second)
    vmDepth: 0.04,                    // the weapon is drawn into this slice of the depth range, so the world's depth stays readable
    // Body cam (round 5): the picture of a small chest-mounted police camera. Every effect is scaled by post.body (0: the
    // helmet cam as before, 1: full body cam, times the "camera look" setting). Arrays are per tier [low, medium, high].
    cam: {
      barrel: 0.17,                   // the barrel of a small wide lens: rendered at ~116 degrees, centre magnified ~13 %, straight
                                      // lines bow toward the edges (real body cams see 120 to 170 degrees through a fisheye)
      wdr: [0.3, 0.38, 0.42],         // wide dynamic range by tier: each region is partly exposed for its own brightness (as body
                                      // cams do), so a sunlit doorway seen from a dark room keeps its detail and anyone in it
      wdrHelmet: 0.22,                // the same for the helmet cam
      flare: 1.4,                     // stray light with the sun in the frame: veiling glare, a halo and ghosts (cheap plastic optics)
      gainNoise: 0.3,                 // more sensor noise as the exposure is pushed in the dark (per doubling of gain)
      moveBlock: 0.7,                 // the encoder starves on fast turns: compression blocks grow and reach into the mid tones
      corner: [0.75, 0.8, 0.8],       // the image circle: darkening only in the far corners ...
      cornerR: 0.84,                  // ... starting at this share of the corner distance
      key: 0.95,                      // exposure key over the map's look (body cams meter for the scene, skies blow out)
      con: 0.12, sat: 0.05,           // a consumer camera's punchier picture profile (added to the map's look)
      meter: [4.2, 2.4],              // auto exposure speed (per second) closing in bright light / opening in the dark
      clip: 0.1,                      // the sensor's hard shoulder: highlights reach white sooner than film (display gain)
      lift: 0.0035,                   // lifted blacks (linear display light): no true black on a small sensor
      noise: [1.25, 1.25, 1.25],      // sensor noise gain over the helmet cam's (read noise shows in the shadows) ...
      chromaN: 0.75,                  // ... and its colour share (blotchy colour noise in the dark)
      bloom: 0.025,                   // extra lens glow share
      halation: 0.05,                 // warm bleed around blown highlights
      dirt: [0.5, 0.9, 0.9],          // smudges and specks on the cover glass, lit by bright light in the frame
      sharpen: [0, 0.45, 0.55],       // small-sensor sharpening: thin halos along contrast edges (4 taps)
      block: [0, 0.55, 0.7],          // H.264 blocks: detail crushed to flat 8 px blocks in dark, flat areas (4 taps)
      shutter: 1 / 50,                // exposure time (s): motion blur length from the camera's turn
      blurMax: 0.07,                  // longest blur (uv)
      taps: [4, 7, 9],                // blur samples
      readout: 0.018,                 // rolling shutter: time to read the sensor top to bottom (s)
      chroma: 0.0006,                 // lateral colour at the edges
    },
    // light shafts (medium, high): sunlight scattered by dusty air, marched through the sun's shadow map at half size
    vol: { steps: [0, 7, 10], dist: 70, dOut: 0.0005, dIn: 0.02, g: 0.4, strength: 0.75, lamp: 0.0004 }, // lamp: glow of lamps in the air (x3 in rain)
    // reflections from the screen on water and wet ground (medium, high): ray steps and the furthest reach (m)
    ssr: { steps: [0, 14, 20], dist: 60, thick: 0.4 },
  };
  const tex = {}; // named textures bound to fixed units

  // ------------------------------------------------ shaders
  const VIN = `
layout(location = 0) in vec3 aP; layout(location = 1) in vec4 aN; layout(location = 2) in vec4 aT; layout(location = 3) in vec2 aU;
layout(location = 4) in vec2 aL; layout(location = 5) in vec4 aB; layout(location = 6) in vec4 aC;
`;
  const VS_WORLD = VIN + `
out vec3 vP; out vec3 vN; out vec4 vT; out vec2 vU; out vec2 vL; flat out vec2 vB; out vec4 vC;
void main() { vP = aP; vN = aN.xyz; vT = aT; vU = aU; vL = aL; vB = aB.xw; vC = aC; gl_Position = uVP * vec4(aP, 1.0); }`;
  const NMAP = `
vec3 nmap(vec3 n0, vec4 T, vec4 Bn) {
  vec3 n = normalize(n0);
  vec3 t = normalize(T.xyz - n * dot(n, T.xyz) + vec3(1e-6));
  vec3 b = cross(n, t) * (T.w < 0.0 ? -1.0 : 1.0);
  vec2 nxy = Bn.xy * 2.0 - 1.0; vec3 tn = vec3(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.0)));
  return normalize(t * tn.x + b * tn.y + n * tn.z);
}
// rain drops on standing water: rings that grow and fade in a jittered grid (two layers), as a normal offset in xz
vec2 ripples(vec2 p, float t) {
  vec2 acc = vec2(0.0);
  for (int k = 0; k < 2; k++) {
    vec2 q = p * (k == 0 ? 2.6 : 3.7) + float(k) * 7.31, i = floor(q), f = fract(q) - 0.5;
    float h = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
    vec2 d = f - (vec2(h, fract(h * 13.7)) - 0.5) * 0.5;
    float r = length(d), ph = fract(t * 1.3 + h * 7.0), rad = ph * 0.42;
    float ring = exp(-(r - rad) * (r - rad) * 900.0) * (1.0 - ph) * (1.0 - ph);
    acc += d / max(r, 1e-3) * ring * sin((r - rad) * 70.0);
  }
  return acc * 0.9;
}`;
  // HD pack: a listed layer samples a GPU-compressed scan instead of the generated texture.
  // uHD[layer]: x scan layer (-1: generated), y uv scale (generated tile / scan size), w metalness.
  // Gradients come from outside the branch, so neighbouring layers never disturb each other's mip level.
  const HDMAT = `
uniform sampler2DArray uHDA; uniform sampler2DArray uHDN; uniform sampler2DArray uHDR; uniform vec4 uHD[64];
void material(vec2 uv, float lay, out vec4 A, out vec4 Bn) {
  vec4 h = uHD[int(lay + 0.5)];
  vec2 gx = dFdx(uv) * h.y, gy = dFdy(uv) * h.y;
  if (h.x >= 0.0) {
    vec3 t = vec3(uv * h.y, h.x);
    A = vec4(textureGrad(uHDA, t, gx, gy).rgb, 1.0);
    Bn = vec4(textureGrad(uHDN, t, gx, gy).rg, textureGrad(uHDR, t, gx, gy).r, h.w);
  } else {
    vec3 t = vec3(uv, lay);
    A = texture(uAlb, t); Bn = texture(uNrm, t);
  }
}`;
  // Anti-tiling (medium and high): a large, slow noise picks one of eight offsets of the texture for each patch of a
  // surface and blends two neighbouring offsets, so a stain or a rust blot no longer repeats on a visible grid
  // (after Inigo Quilez's "texture repetition" technique 3). Translation only, so the tangent frame stays valid.
  const ANTI = `
void materialAT(vec2 uv, float lay, out vec4 A, out vec4 Bn) {
  vec4 h = uHD[int(lay + 0.5)];
  float k = texture(uNoise, uv * 0.21 + vec2(0.13, 0.71)).b * 1.6 + texture(uNoise, uv * 0.7).r * 0.4;
  float l = k * 8.0, f = fract(l), ia = floor(l), ib = ia + 1.0;
  vec2 oa = sin(vec2(3.0, 7.0) * ia), ob = sin(vec2(3.0, 7.0) * ib);
  vec4 a1, a2, n1, n2;
  if (h.x >= 0.0) {
    // scanned (HD) layer: same idea in the scan's own uv
    vec2 su = uv * h.y, gx = dFdx(uv) * h.y, gy = dFdy(uv) * h.y;
    vec3 ta = vec3(su + oa, h.x), tb = vec3(su + ob, h.x);
    a1 = vec4(textureGrad(uHDA, ta, gx, gy).rgb, 1.0); a2 = vec4(textureGrad(uHDA, tb, gx, gy).rgb, 1.0);
    n1 = vec4(textureGrad(uHDN, ta, gx, gy).rg, textureGrad(uHDR, ta, gx, gy).r, h.w);
    n2 = vec4(textureGrad(uHDN, tb, gx, gy).rg, textureGrad(uHDR, tb, gx, gy).r, h.w);
  } else {
    vec2 gx = dFdx(uv), gy = dFdy(uv);
    a1 = textureGrad(uAlb, vec3(uv + oa, lay), gx, gy); a2 = textureGrad(uAlb, vec3(uv + ob, lay), gx, gy);
    n1 = textureGrad(uNrm, vec3(uv + oa, lay), gx, gy); n2 = textureGrad(uNrm, vec3(uv + ob, lay), gx, gy);
  }
  float m = smoothstep(0.2, 0.8, f - 0.1 * dot(a1.rgb - a2.rgb, vec3(1.0)));
  A = mix(a1, a2, m); Bn = mix(n1, n2, m);
}`;
  const FS_WORLD = `
uniform sampler2DArray uAlb; uniform sampler2DArray uNrm; uniform sampler2D uLM; uniform sampler2D uNoise;
in vec3 vP; in vec3 vN; in vec4 vT; in vec2 vU; in vec2 vL; flat in vec2 vB; in vec4 vC;
out vec4 oC;
` + HDMAT + NMAP + `
#if defined(ANTITILE) && !defined(CUT)
` + ANTI + `
#endif
void main() {
  vec4 A, Bn;
#if defined(ANTITILE) && !defined(CUT)
  materialAT(vU, vB.x, A, Bn);
#else
  material(vU, vB.x, A, Bn);
#endif
#ifdef CUT
  if (A.a < 0.5) discard;
#endif
  vec3 n = normalize(vN);
  vec3 N = nmap(vN, vT, Bn);
  vec2 mq = vP.xz + vP.y * vec2(0.37, -0.21);
  float mv = texture(uNoise, mq * 0.019).r * 0.65 + texture(uNoise, mq * 0.077).g * 0.35;
  vec3 alb = A.rgb * vC.rgb * mix(0.8, 1.15, mv);
  float rough = clamp(Bn.z + (mv - 0.5) * 0.2, 0.04, 1.0), metal = Bn.w;
  float ao = vC.a;
  vec4 lm = texture(uLM, vL);
  float wet = uMisc.y * sat(n.y * 4.0 - 3.0) * sat(lm.a * 2.2 - 0.25);
  float refl = 0.0; // share of the screen-space reflection (written to alpha; water and wet ground only)
  if (wet > 0.001) {
    float pd = smoothstep(0.5, 0.64, texture(uNoise, vP.xz * 0.041).b * 0.72 + texture(uNoise, vP.xz * 0.19).r * 0.28);
    float w = wet * mix(0.62, 1.0, pd);
    alb *= mix(1.0, 0.58, w);
    rough = mix(rough, mix(0.2, 0.025, pd), w);
    N = normalize(mix(N, n, w * (0.35 + 0.65 * pd)));
    metal *= 1.0 - w * pd;
    // rain rings on standing water
    if (uSkyP.w > 0.0) { vec2 rp = ripples(vP.xz, uEye.w) * uSkyP.w * w * (0.3 + 0.7 * pd); N = normalize(N + vec3(rp.x, 0.0, rp.y)); }
    refl = w * mix(0.35, 1.0, pd) * (1.0 - rough * 2.5);
  }
  vec3 V = normalize(uEye.xyz - vP);
  rough = specAA(N, rough);
  vec3 dc = alb * (1.0 - metal), f0 = mix(vec3(0.04), alb, metal);
  float sh = sunShadow(vP, n);
#ifdef DBG_NOSUN
  sh = 0.0;
#endif
  vec3 col = brdfL(N, V, uSun.xyz, dc, f0, rough, uSunC.rgb * sh);
  float bend = 0.78 + 0.22 * dot(N, n);
  col += dc * lm.rgb * ao * bend * (1.0 + uMisc.z);
  float NoV = max(dot(N, V), 1e-3);
  // reflections: sky where the surface sees it; toward the horizon a partly enclosed surface mostly sees its surroundings
  vec3 Rv = reflect(-V, N);
  vec3 env = mix(lm.rgb, envSky(Rv, rough), sat(lm.a * 1.4) * mix(lm.a, 1.0, smoothstep(0.0, 0.5, Rv.y)));
#ifndef DBG_NOSPEC
  col += env * envBRDF(f0, rough, NoV) * sat(lm.a * 1.3 + 0.08) * ao;
#endif
  col += pointLights(vP, N, V, dc, f0, rough);
  col += alb * vB.y * 0.06;
  oC = finalOut(fogApply(col, vP));
  if (refl > 0.0) oC.a = sat(refl * (0.04 + 0.96 * pow(1.0 - NoV, 5.0)) * 1.6);
}`;
  const VS_OBJ = VIN + `
uniform mat4 uM;
#ifdef SKIN
uniform mat4 uBones[24];
#endif
out vec3 vP; out vec3 vN; out vec4 vT; out vec2 vU; flat out vec3 vB; out vec4 vC; out vec3 vO; flat out float vPaint;
out vec4 vWear; // guns-agent hook (round 5): weapon / glove wear channel, see MD.wearOn in models.js
void main() {
#ifdef SKIN
  mat4 M = uBones[int(aB.y)];
#else
  mat4 M = uM;
#endif
  vec4 wp = M * vec4(aP, 1.0); vP = wp.xyz;
  mat3 m3 = mat3(M);
  vN = m3 * aN.xyz; vT = vec4(m3 * aT.xyz, aT.w); vU = aU; vB = vec3(aB.x, aB.w, mod(aB.z, 2.0)); vC = aC;
  vO = aP; vPaint = mod(floor(aB.z * 0.5), 2.0);
  // flag bit 2: the otherwise unused lightmap uv holds x edge wear, y handling (grease); z: channel valid;
  // w (flag bit 3): a painted coating over metal (cerakote), which wears through to metal like anodizing
  vWear = vec4(aL, mod(floor(aB.z * 0.25), 2.0), mod(floor(aB.z * 0.125), 2.0));
  gl_Position = uVP * wp;
}`;
  const FS_OBJ = `
uniform sampler2DArray uAlb; uniform sampler2DArray uNrm;
uniform vec4 uTint; uniform vec4 uTeam; uniform vec4 uParam; // param: x ambient scale, y emissive add, z sun scale, w alpha
uniform vec4 uCamo0; uniform vec4 uCamo1; uniform vec4 uCamo2; // finish: colours a, b, c; w: pattern, scale, metalness
in vec3 vP; in vec3 vN; in vec4 vT; in vec2 vU; flat in vec3 vB; in vec4 vC; in vec3 vO; flat in float vPaint; in vec4 vWear;
out vec4 oC;
` + HDMAT + NMAP + `
float h31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vn3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1, 0, 0)), f.x), mix(h31(i + vec3(0, 1, 0)), h31(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h31(i + vec3(0, 0, 1)), h31(i + vec3(1, 0, 1)), f.x), mix(h31(i + vec3(0, 1, 1)), h31(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
vec3 pick3(float n, float t0, float t1) { return n < t0 ? uCamo0.rgb : n < t1 ? uCamo1.rgb : uCamo2.rgb; }
vec3 camo(vec3 p) {
  float pat = uCamo0.w; vec3 q = p * uCamo1.w;
  if (pat < 1.5) return pick3(vn3(q) * 0.62 + vn3(q * 2.7 + 11.3) * 0.38, 0.44, 0.6);
  if (pat < 2.5) { vec3 c = floor(q * 2.0); return pick3(vn3(c * 0.35) * 0.65 + h31(c + 7.0) * 0.35, 0.45, 0.66); }
  if (pat < 3.5) { float w = q.z * 0.8 + q.y * 0.6 + vn3(q * 0.6) * 2.6, s = abs(fract(w * 0.5) - 0.5), j = vn3(q * 2.1 + 3.7) * 0.1; return s < 0.07 + j ? uCamo1.rgb : s < 0.12 + j ? uCamo2.rgb : uCamo0.rgb; }
  if (pat < 4.5) return uCamo0.rgb;
  if (pat < 5.5) { vec3 r = vec3(q.x * 1.3, q.y * 1.3 + q.z * 0.7, q.z * 0.5); vec3 c = floor(r + vn3(q * 0.5) * 1.4); return pick3(h31(c), 0.5, 0.78); }
  float n = fract(q.z * 0.5 + q.y * 0.8 + vn3(q * 1.4) * 0.6);
  return n < 0.5 ? mix(uCamo0.rgb, uCamo1.rgb, n * 2.0) : mix(uCamo1.rgb, uCamo2.rgb, n * 2.0 - 1.0);
}
void main() {
  vec4 A, Bn;
  material(vU, vB.x, A, Bn);
  if (A.a < 0.4) discard;
  vec3 n = normalize(vN);
  vec3 N = nmap(vN, vT, Bn);
  vec3 alb = A.rgb * vC.rgb * uTint.rgb;
  if (vB.z > 0.5) alb = mix(alb, uTeam.rgb, uTeam.a);
  float rough = Bn.z, metal = Bn.w, ao = vC.a;
  if (vPaint > 0.5 && uCamo0.w > 0.5) { alb = camo(vO) * mix(vec3(1.0), A.rgb * 1.6, 0.3); metal = uCamo2.w; rough = mix(max(rough, 0.5), 0.2, metal); }
  // ---- guns-agent hook (round 5): used surfaces on weapons and gloves (only meshes that set flag bit 2, see models.js).
  // Coatings (anodizing, phosphate, paint) wear through to bright metal on edges and corners, broken up by small-scale
  // noise in object space; polymer, rubber and leather scuff lighter instead. Hands polish and grease what they hold,
  // and dust settles in the recesses (low baked occlusion) and on upward faces.
  if (vWear.z > 0.5) {
    float nz = vn3(vO * 260.0) * 0.6 + vn3(vO * 900.0) * 0.4, nl = vn3(vO * 38.0 + 1.7);
    float e = smoothstep(0.5, 0.82, vWear.x * (0.2 + nz * 1.1));
    // a coating is a thin dielectric layer: dark, with a soft satin sheen, until it wears through (x = 1 means bare metal)
    bool coat = metal > 0.3 || vWear.w > 0.5;
    if (coat) { e = max(e, step(0.99, vWear.x)); metal *= 0.3; rough = max(rough, 0.5 + nl * 0.14); }
    vec3 bare = coat ? vec3(0.42, 0.42, 0.41) : min(alb * 2.0 + 0.01, alb + 0.07);
    alb = mix(alb, bare, e); metal = mix(metal, coat ? 1.0 : metal, e); rough = mix(rough, coat ? 0.36 : rough * 0.85, e);
    float g = vWear.y * (0.45 + 0.55 * vn3(vO * 140.0 + 3.1));
    rough = mix(rough, rough * 0.72, g); alb *= 1.0 - 0.15 * g;
    float d = sat((1.0 - ao) * 1.7 + max(n.y, 0.0) * 0.3 - 0.12) * (0.35 + 0.65 * vn3(vO * 75.0 + 7.7)) * (1.0 - g);
    alb = mix(alb, vec3(0.2, 0.185, 0.16), d * 0.45); rough = mix(rough, 0.92, d * 0.8); metal *= 1.0 - d * 0.6;
  }
  vec3 V = normalize(uEye.xyz - vP);
  rough = specAA(N, rough);
  vec3 dc = alb * (1.0 - metal), f0 = mix(vec3(0.04), alb, metal);
  float sh = sunShadow(vP, n) * uParam.z;
  vec3 col = brdfL(N, V, uSun.xyz, dc, f0, rough, uSunC.rgb * sh);
  vec3 amb = probeIrr(vP, N) * uParam.x;
  col += dc * amb * ao * (1.0 + uMisc.z);
  float pv = probeVis(vP);
  float NoV = max(dot(N, V), 1e-3);
  vec3 Rv = reflect(-V, N);
  vec3 env = mix(amb, envSky(Rv, rough), sat(pv * 1.3) * mix(pv, 1.0, smoothstep(0.0, 0.5, Rv.y)));
  col += env * envBRDF(f0, rough, NoV) * sat(pv * 1.2 + 0.1) * ao;
#ifdef SKIN
  // fabric sheen: woven cloth and webbing scatter light forward at grazing angles (the soft bright rim a uniform shows against
  // the light), which is also what lets a figure read against a darker background at a distance
  float fr = pow(1.0 - NoV, 4.0) * (1.0 - metal);
  col += mix(alb, vec3(0.6), 0.55) * fr * (amb * 0.9 + uSunC.rgb * sh * max(dot(n, uSun.xyz) + 0.35, 0.0) * 0.5) * ao;
#endif
  col += pointLights(vP, N, V, dc, f0, rough);
  col += alb * (vB.y * 0.06 + uParam.y);
  oC = finalOut(fogApply(col, vP));
}`;
  const VS_SHADOW = VIN + `
uniform mat4 uSVP; uniform mat4 uM;
#ifdef SKIN
uniform mat4 uBones[24];
#endif
out vec2 vU; flat out float vLay;
void main() {
#ifdef SKIN
  mat4 M = uBones[int(aB.y)];
#else
  mat4 M = uM;
#endif
  vU = aU; vLay = aB.x;
  gl_Position = uSVP * (M * vec4(aP, 1.0));
}`;
  const FS_SHADOW = `
uniform sampler2DArray uAlb;
in vec2 vU; flat in float vLay;
void main() {
#ifdef CUT
  if (texture(uAlb, vec3(vU, vLay)).a < 0.5) discard;
#endif
}`;
  const VS_FULL = `
out vec2 vQ; out vec2 vUV;
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0; vQ = p; vUV = p * 0.5 + 0.5; gl_Position = vec4(p, 1.0, 1.0); }`;
  const FS_SKY = `
uniform sampler2D uNoise; uniform sampler2D uSkyB;
in vec2 vQ; out vec4 oC;
// the sharp sky picture: RGBE bytes, filtered here (hardware filtering would blend the exponents)
vec3 rgbe(vec4 t) { return t.rgb * 255.0 * exp2(t.a * 255.0 - 136.0); }
vec3 skySharp(vec3 d) {
  ivec2 sz = textureSize(uSkyB, 0);
  vec2 p = envUV(d) * vec2(sz) - 0.5, f = fract(p); ivec2 i = ivec2(floor(p));
  int x0 = (i.x % sz.x + sz.x) % sz.x, x1 = (x0 + 1) % sz.x, y0 = clamp(i.y, 0, sz.y - 1), y1 = clamp(i.y + 1, 0, sz.y - 1);
  vec3 a = rgbe(texelFetch(uSkyB, ivec2(x0, y0), 0)), b = rgbe(texelFetch(uSkyB, ivec2(x1, y0), 0));
  vec3 c = rgbe(texelFetch(uSkyB, ivec2(x0, y1), 0)), e = rgbe(texelFetch(uSkyB, ivec2(x1, y1), 0));
  return mix(mix(a, b, f.x), mix(c, e, f.x), f.y);
}
void main() {
  vec3 vd = vec3(vQ.x / uProj[0][0], vQ.y / uProj[1][1], -1.0);
  vec3 d = normalize(transpose(mat3(uView)) * vd);
  vec3 c;
  if (uSkyP.z > 0.5) {
    c = skySharp(vec3(d.x, max(d.y, 0.0), d.z));
    if (d.y < 0.0) c = mix(c * 0.9, uGnd.rgb, clamp(-d.y * 3.5, 0.0, 1.0));
  // written out rather than calling skyL: with skyL here (which branches into skyAnalytic again) the program fails to link
  // on Windows Direct3D (ANGLE), with an empty log, and the game cannot start in Chrome or Edge there
  } else if (uSkyP.x > 0.5) { c = skyEnv(d, 0.0); if (d.y < 0.0) c = mix(c * 0.9, uGnd.rgb, clamp(-d.y * 3.5, 0.0, 1.0)); }
  else {
  c = skyAnalytic(d);
  if (uSun.w > 0.0 && d.y > 0.0) {
    vec3 q = d * 380.0, id = floor(q);
    float h = fract(sin(dot(id, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    if (h > 0.9955) {
      float b = (h - 0.9955) / 0.0045, tw = 0.75 + 0.25 * sin(uEye.w * (2.0 + b * 3.0) + h * 300.0);
      c += mix(vec3(1.0, 0.85, 0.7), vec3(0.75, 0.85, 1.0), fract(h * 977.0)) * b * b * tw * smoothstep(0.34, 0.05, length(fract(q) - 0.5)) * uSun.w * smoothstep(0.02, 0.3, d.y);
    }
  }
  if (d.y > 0.0) {
    vec2 cp = d.xz / (d.y + 0.1) * 0.55 + uEye.w * vec2(0.0019, 0.0006);
    float n = texture(uNoise, cp * 0.31).b * 0.62 + texture(uNoise, cp * 1.07 + 0.31).r * 0.28 + texture(uNoise, cp * 3.3).g * 0.1;
    float cov = smoothstep(0.55 - uHor.w * 0.3, 0.86, n) * smoothstep(0.02, 0.22, d.y);
    float mu = max(dot(d, uSun.xyz), 0.0);
    vec3 cc = uHor.rgb * 1.08 + uSunC.rgb * (0.1 + 0.6 * pow(mu, 5.0));
    c = mix(c, cc, cov * 0.8);
  }
  }
  float mu = dot(d, uSun.xyz);
  c += uSunC.rgb * 45.0 * smoothstep(0.99965, 0.99988, mu);
  oC = finalOut(c);
}`;
  const FS_WATER = `
uniform sampler2DArray uNrm; uniform sampler2D uLM; uniform vec4 uWater; // x normal layer, yzw deep colour
in vec3 vP; in vec3 vN; in vec4 vT; in vec2 vU; in vec2 vL; flat in vec2 vB; in vec4 vC;
out vec4 oC;
` + NMAP + `
void main() {
  float t = uEye.w;
  vec2 q = vP.xz;
  vec3 a = texture(uNrm, vec3(q * 0.23 + vec2(t * 0.012, t * 0.007), uWater.x)).xyz * 2.0 - 1.0;
  vec3 b = texture(uNrm, vec3(q * 0.61 + vec2(-t * 0.009, t * 0.015), uWater.x)).xyz * 2.0 - 1.0;
  vec3 N = normalize(vec3(a.x + b.x, 5.0, a.y + b.y));
  if (uSkyP.w > 0.0) { vec2 rp = ripples(q, t) * uSkyP.w; N = normalize(N + vec3(rp.x, 0.0, rp.y) * 1.4); }
  vec3 V = normalize(uEye.xyz - vP);
  float NoV = max(dot(N, V), 0.0);
  float F = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
  vec3 R = reflect(-V, N);
  float sh = sunShadow(vP, vec3(0.0, 1.0, 0.0));
  vec4 lm = texture(uLM, vL);
  vec3 refl = mix(lm.rgb * 0.8, envSky(R, 0.06), sat(lm.a * 1.5)) + uSunC.rgb * pow(max(dot(R, uSun.xyz), 0.0), 600.0) * 60.0 * sh;
  vec3 body = uWater.yzw * (lm.rgb + uSunC.rgb * sh * max(uSun.y, 0.0) * 0.35);
  vec3 col = mix(body, refl, F);
  oC = finalOut(fogApply(col, vP));
  oC.a = sat(F * 1.15); // the reflected share: the screen-space pass puts what the screen shows there in its place
}`;
  const VS_SPRITE = `
layout(location = 0) in vec3 aP; layout(location = 1) in vec2 aU; layout(location = 2) in vec4 aC; layout(location = 3) in vec4 aM;
out vec2 vU; out vec4 vC; out vec3 vP; flat out float vAdd; flat out float vMote;
void main() { vU = aU; vC = vec4(aC.rgb * 8.0, aC.a); vP = aP; vAdd = aM.x; vMote = aM.y; gl_Position = uVP * vec4(aP, 1.0); }`;
  const FS_SPRITE = `
uniform sampler2D uSprite;
in vec2 vU; in vec4 vC; in vec3 vP; flat in float vAdd; flat in float vMote;
out vec4 oC;
void main() {
  vec4 s = texture(uSprite, vU);
  float a = s.a * vC.a;
  // dust motes (round 5): only the ones in direct sun show, brightest when looking toward the sun (forward scattering)
  if (vMote > 0.5) {
    vec3 sp = (uShSM * vec4(vP, 1.0)).xyz;
    float vis = (sp.x > 0.0 && sp.x < 1.0 && sp.y > 0.0 && sp.y < 1.0) ? texture(uShS, vec3(sp.xy, sp.z - 0.0015)) : 0.0;
    float mu = max(dot(normalize(vP - uEye.xyz), uSun.xyz), 0.0);
    a *= vis * (0.25 + 2.5 * mu * mu * mu * mu);
    if (a < 0.002) discard;
  }
  vec3 rgb = vC.rgb * a;
  vec3 v = vP - uEye.xyz; float dist = length(v);
  float f = min(1.0 - exp(-uFogC.w * dist * 0.8), uFogP.w);
  rgb = mix(rgb, uFogC.rgb * a * (1.0 - vAdd), f);
  if (uPrN.w > 0.5) rgb = toSRGB(agx(rgb * uGnd.w, 0.55, 1.1));
  oC = vec4(rgb, a * (1.0 - vAdd));
}`;
  const VS_DECAL = `
layout(location = 0) in vec3 aP; layout(location = 1) in vec2 aU; layout(location = 2) in vec4 aC;
out vec2 vU; out vec4 vC; out vec3 vP;
void main() { vU = aU; vC = aC; vP = aP; gl_Position = uVP * vec4(aP, 1.0); }`;
  const FS_DECAL = `
uniform sampler2D uDecal;
in vec2 vU; in vec4 vC; in vec3 vP;
out vec4 oC;
void main() {
  vec4 s = texture(uDecal, vU);
  float a = s.a * vC.a;
  if (a < 0.01) discard;
  vec3 v = vP - uEye.xyz;
  float f = min(1.0 - exp(-uFogC.w * length(v)), uFogP.w);
  oC = vec4(mix(vec3(1.0), s.rgb * vC.rgb, a * (1.0 - f)), 1.0);
}`;
  // ---- post
  const FS_DOWN = `
uniform sampler2D uTex; uniform vec4 uPP; // xy texel of source, z threshold (first pass), w clamp
in vec2 vUV; out vec4 oC;
vec3 s(vec2 o) { return texture(uTex, vUV + o * uPP.xy).rgb; }
void main() {
  vec3 r = s(vec2(0.0)) * 0.125 + (s(vec2(-2.0, 2.0)) + s(vec2(2.0, 2.0)) + s(vec2(-2.0, -2.0)) + s(vec2(2.0, -2.0))) * 0.03125
         + (s(vec2(0.0, 2.0)) + s(vec2(-2.0, 0.0)) + s(vec2(2.0, 0.0)) + s(vec2(0.0, -2.0))) * 0.0625
         + (s(vec2(-1.0, 1.0)) + s(vec2(1.0, 1.0)) + s(vec2(-1.0, -1.0)) + s(vec2(1.0, -1.0))) * 0.125;
#ifdef FIRST
  float l = luma(r); r *= max(l - uPP.z, 0.0) / max(l, 1e-4); r = min(r, vec3(uPP.w));
#endif
  oC = vec4(r, 1.0);
}`;
  const FS_UP = `
uniform sampler2D uTex; uniform vec4 uPP; // xy texel of source, z weight
in vec2 vUV; out vec4 oC;
void main() {
  vec2 t = uPP.xy;
  vec3 r = texture(uTex, vUV).rgb * 4.0
    + (texture(uTex, vUV + vec2(t.x, 0.0)).rgb + texture(uTex, vUV - vec2(t.x, 0.0)).rgb + texture(uTex, vUV + vec2(0.0, t.y)).rgb + texture(uTex, vUV - vec2(0.0, t.y)).rgb) * 2.0
    + texture(uTex, vUV + t).rgb + texture(uTex, vUV - t).rgb + texture(uTex, vUV + vec2(t.x, -t.y)).rgb + texture(uTex, vUV + vec2(-t.x, t.y)).rgb;
  oC = vec4(r / 16.0 * uPP.z, 1.0);
}`;
  const FS_LUM = `
uniform sampler2D uTex;
in vec2 vUV; out vec4 oC;
void main() {
  vec3 c = texture(uTex, vUV).rgb * 0.5 + texture(uTex, vUV + vec2(0.004, 0.006)).rgb * 0.25 + texture(uTex, vUV - vec2(0.005, 0.003)).rgb * 0.25;
  float w = 0.35 + 1.65 * pow(sat(1.0 - length((vUV - 0.5) * vec2(1.4, 1.8))), 1.5);
  oC = vec4(log2(max(luma(c), 1e-4)) * w, w, 0.0, 1.0);
}`;
  const FS_ADAPT = `
uniform sampler2D uLum; uniform sampler2D uTex; uniform vec4 uPP; // x blend toward a brighter scene, y lod, z first frame, w blend toward a darker one
in vec2 vUV; out vec4 oC;
void main() {
  vec2 m = textureLod(uLum, vec2(0.5), uPP.y).rg;
  float cur = m.x / max(m.y, 1e-4);
  float prev = texture(uTex, vec2(0.5)).r;
  oC = vec4(uPP.z > 0.5 ? cur : mix(prev, cur, cur > prev ? uPP.x : uPP.w), 0.0, 0.0, 1.0);
}`;
  // Ambient occlusion from the depth buffer (medium and high), at half resolution: for each pixel, how much of the
  // hemisphere above it nearby geometry hides (after McGuire et al., "The Alchemy screen-space ambient obscurance").
  // Depth below TUNE.vmDepth is the weapon (its own slice of the depth range): it neither receives nor casts.
  const AO_LIB = `
uniform sampler2D uDepth; uniform vec4 uPj; // world projection: x m[0], y m[5], z m[10], w m[14]
float linZ(float d) { return uPj.w / (d * 2.0 - 1.0 + uPj.z); }
vec3 viewPos(vec2 uv, float d) { float z = linZ(d); return vec3((uv * 2.0 - 1.0) * z / uPj.xy, -z); }
`;
  const FS_SSAO = AO_LIB + `
uniform vec4 uPP; // xy depth texel, z radius (m), w intensity
uniform vec4 uP2; // x weapon depth slice, y bias
in vec2 vUV; out vec4 oC;
void main() {
  float d = texture(uDepth, vUV).r;
  if (d < uP2.x || d >= 0.99999) { oC = vec4(1.0); return; }
  vec3 P = viewPos(vUV, d);
  vec2 t = uPP.xy;
  float dl = texture(uDepth, vUV - vec2(t.x, 0.0)).r, dr = texture(uDepth, vUV + vec2(t.x, 0.0)).r;
  float dd = texture(uDepth, vUV - vec2(0.0, t.y)).r, du = texture(uDepth, vUV + vec2(0.0, t.y)).r;
  vec3 px = abs(dl - d) < abs(dr - d) ? P - viewPos(vUV - vec2(t.x, 0.0), dl) : viewPos(vUV + vec2(t.x, 0.0), dr) - P;
  vec3 py = abs(dd - d) < abs(du - d) ? P - viewPos(vUV - vec2(0.0, t.y), dd) : viewPos(vUV + vec2(0.0, t.y), du) - P;
  vec3 N = normalize(cross(px, py));
  float z = -P.z, R = uPP.z;
  vec2 rs = R * 0.5 * uPj.xy / z; // radius in uv
  if (rs.y < t.y * 2.0) { oC = vec4(1.0); return; }
  rs = min(rs, vec2(0.25));
  float a0 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float sum = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = (float(i) + 0.5) / 8.0, a = a0 + float(i) * 2.3999632;
    vec2 uv = vUV + vec2(cos(a), sin(a)) * rs * fi;
    float ds = texture(uDepth, uv).r;
    if (ds < uP2.x) continue;
    vec3 v = viewPos(uv, ds) - P;
    float vv = dot(v, v), vn = dot(v, N);
    sum += max(vn - uP2.y * z * 0.02 - 0.002, 0.0) / (vv + 0.01) * max(1.0 - vv / (R * R), 0.0);
  }
  float ao = max(1.0 - uPP.w * 2.0 * sum / 8.0, 0.0);
  oC = vec4(ao, 0.0, 0.0, 1.0);
}`;
  // depth-aware blur of the occlusion (one axis per pass)
  const FS_AOBLUR = AO_LIB + `
uniform sampler2D uTex; uniform vec4 uPP; // xy step in uv
in vec2 vUV; out vec4 oC;
void main() {
  float z0 = linZ(texture(uDepth, vUV).r), s = 0.0, w = 0.0;
  for (int i = -3; i <= 3; i++) {
    vec2 uv = vUV + uPP.xy * float(i);
    float z = linZ(texture(uDepth, uv).r);
    float k = exp(-float(i * i) * 0.18) * max(1.0 - abs(z - z0) / (0.04 * z0 + 0.05), 0.0);
    s += texture(uTex, uv).r * k; w += k;
  }
  oC = vec4(w > 0.0 ? s / w : 1.0, 0.0, 0.0, 1.0);
}`;
  // Light shafts (medium, high): sunlight scattered by dusty air between the camera and the first surface, marched through
  // the static sun shadow map at half size; the air is dustier indoors (where the probe grid sees little sky). Lamps and
  // flashes add their glow in the air analytically (no shadows), which reads as the halo of a lamp in rain or smoke.
  const FS_VOL = AO_LIB + `
uniform sampler2D uNoise;
uniform vec4 uPP; // x steps, y furthest distance (m), z density outdoors, w density indoors (per m)
uniform vec4 uP2; // x weapon depth slice, y anisotropy, z strength, w lamp glow density
in vec2 vUV; out vec4 oC;
void main() {
  float d = texture(uDepth, vUV).r;
  float z = d < uP2.x ? 0.3 : d >= 0.99999 ? uPP.y : min(linZ(d), uPP.y);
  vec3 vd = vec3((vUV * 2.0 - 1.0) / uPj.xy, -1.0);
  vec3 rd = transpose(mat3(uView)) * vd;
  float tmax = z * length(vd); rd = normalize(rd);
  int n = int(uPP.x);
  float dt = tmax / float(n), jit = texelFetch(uNoise, ivec2(gl_FragCoord.xy) & 255, 0).a;
  float mu = dot(rd, uSun.xyz), g = uP2.y, gg = g * g;
  float ph = 0.75 * (1.0 - gg) / (4.0 * PI * pow(1.0 + gg - 2.0 * g * mu, 1.5)) + 0.25 / (4.0 * PI);
  float acc = 0.0;
  for (int i = 0; i < 16; i++) {
    if (i >= n) break;
    vec3 p = uEye.xyz + rd * ((float(i) + jit) * dt);
    vec3 s = (uShSM * vec4(p, 1.0)).xyz;
    float vis = (s.x > 0.0 && s.x < 1.0 && s.y > 0.0 && s.y < 1.0 && s.z < 1.0) ? texture(uShS, vec3(s.xy, s.z - 0.0012)) : 1.0;
    acc += vis * mix(uPP.w, uPP.z, sat(probeVis(p) * 1.6 - 0.2));
  }
  vec3 L = uSunC.rgb * PI * ph * acc * dt * uP2.z * step(0.0, uSun.y);
  // point lights: in-scattered light along the ray, integral of 1 / (h^2 + s^2) (closed form), cut at the light's radius
  int nl = int(uMisc.x);
  for (int i = 0; i < 8; i++) {
    if (i >= nl) break;
    vec4 lp = uLt[i * 2]; vec3 lc = uLt[i * 2 + 1].rgb;
    vec3 w = lp.xyz - uEye.xyz; float t0 = dot(w, rd), h2 = max(dot(w, w) - t0 * t0, 0.0) + 0.04;
    if (h2 > lp.w * lp.w) continue;
    float h = sqrt(h2), a = atan((min(tmax, t0 + lp.w) - t0) / h) - atan((max(0.0, t0 - lp.w) - t0) / h);
    L += lc * max(a, 0.0) / h * uP2.w;
  }
  oC = vec4(L, 1.0);
}`;
  // depth-aware blur of a half-size colour target (one axis per pass): light shafts
  const FS_VBLUR = AO_LIB + `
uniform sampler2D uTex; uniform vec4 uPP; // xy step in uv
in vec2 vUV; out vec4 oC;
void main() {
  float z0 = linZ(texture(uDepth, vUV).r), w = 0.0; vec3 s = vec3(0.0);
  for (int i = -3; i <= 3; i++) {
    vec2 uv = vUV + uPP.xy * float(i);
    float z = linZ(texture(uDepth, uv).r);
    float k = exp(-float(i * i) * 0.15) * max(1.0 - abs(z - z0) / (0.08 * z0 + 0.1), 0.02);
    s += texture(uTex, uv).rgb * k; w += k;
  }
  oC = vec4(s / w, 1.0);
}`;
  // Reflections from the screen (medium, high) on water and wet ground: the forward pass writes the reflected share to alpha;
  // a ray from each such pixel is marched across the depth buffer (steps that grow with distance, then a binary search).
  // Missed rays keep the sky and baked light the forward pass already reflected.
  const FS_SSR = AO_LIB + `
uniform sampler2D uTex; uniform sampler2D uNoise;
uniform vec4 uPP; // x steps, y furthest distance, z thickness, w weapon depth slice
uniform vec4 uP2; // x first step (m), y step growth
in vec2 vUV; out vec4 oC;
vec2 proj(vec3 v) { return v.xy / -v.z * uPj.xy * 0.5 + 0.5; }
void main() {
  float m = texture(uTex, vUV).a, d = texture(uDepth, vUV).r;
  if (m < 0.004 || d < uPP.w || d >= 0.99999) { oC = vec4(0.0); return; }
  vec3 P = viewPos(vUV, d);
  vec3 wp = transpose(mat3(uView)) * P + uEye.xyz;
  vec2 wob = (texture(uNoise, wp.xz * 0.35 + uEye.w * 0.02).rg - 0.5) * 0.05;
  vec3 N = normalize(mat3(uView) * normalize(vec3(wob.x, 1.0, wob.y)));
  vec3 R = reflect(normalize(P), N);
  float jit = texelFetch(uNoise, ivec2(gl_FragCoord.xy) & 255, 0).a;
  float t = 0.0, st = uP2.x * (0.8 + 0.4 * jit), pt = 0.0, hit = 0.0;
  vec2 huv = vec2(0.0);
  int n = int(uPP.x);
  for (int i = 0; i < 24; i++) {
    if (i >= n) break;
    pt = t; t += st; st *= uP2.y;
    vec3 Q = P + R * t;
    if (Q.z > -0.06) break;
    vec2 uv = proj(Q);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float sd = texture(uDepth, uv).r;
    if (sd < uPP.w || sd >= 0.99999) continue;
    float dz = -Q.z - linZ(sd);
    if (dz > 0.0 && dz < max(uPP.z + t * 0.05, (t - pt) * 1.2)) { // behind the surface by less than a step: crossed it
      float a = pt, b = t;
      for (int j = 0; j < 4; j++) { float c = 0.5 * (a + b); vec3 M = P + R * c; if (-M.z > linZ(texture(uDepth, proj(M)).r)) b = c; else a = c; }
      huv = proj(P + R * b);
      vec2 e = smoothstep(0.0, 0.07, huv) * smoothstep(0.0, 0.07, 1.0 - huv);
      hit = e.x * e.y * (1.0 - smoothstep(0.55, 1.0, b / uPP.y));
      break;
    }
  }
  oC = hit > 0.0 ? vec4(texture(uTex, huv).rgb * hit, hit) : vec4(0.0);
}`;
  // The camera. Helmet cam: slight barrel, lateral colour, vignette, bloom, exposure, white balance, AgX, sensor noise.
  // Body cam adds (all from TUNE.cam, scaled by post.body): rolling shutter, motion blur reprojected from the camera's turn,
  // small-sensor sharpening, H.264 blocks in dark flat areas, halation and cover-glass dirt lit by bright light, a hard
  // highlight shoulder, lifted blacks, colour noise and the image circle in the far corners. Light shafts and screen
  // reflections (medium, high) are composited here too.
  const FS_FINAL = `
uniform sampler2D uTex; uniform sampler2D uBloom; uniform sampler2D uLum; uniform sampler2D uNoise; uniform sampler2D uAO;
uniform sampler2D uDepth; uniform sampler2D uVol; uniform sampler2D uSSR; uniform sampler2D uDirt;
uniform vec4 uP0; // x lens barrel, y chroma, z vignette, w grain
uniform vec4 uP1; // z exposure compensation, w time
uniform vec4 uP2; // x hurt, y white flash, z desaturation, w scope radius
uniform vec4 uP3; // x aspect, y bloom share, z exposure min, w exposure max
uniform vec4 uP4; // rgb white balance, w exposure key (mid grey)
uniform vec4 uP5; // x contrast, y saturation, z ambient occlusion share (0: none), w 1 / bloom levels
uniform mat3 uDR; // camera rotation from this frame's view space to the last frame's
uniform vec4 uC0; // x blur scale (shutter / frame time), y longest blur, z taps, w 1: depth bound (spare the weapon)
uniform vec4 uC1; // xy rolling shutter shift per frame height, z image circle darkening, w its start
uniform vec4 uC2; // x highlight shoulder gain, y black lift, z halation, w cover-glass dirt
uniform vec4 uC3; // x sharpening, y compression blocks, z colour share of the noise, w light shafts on
uniform vec4 uC4; // x screen reflections on, y weapon depth slice, zw texel
uniform vec4 uS0; // scope: xy eye-box shadow offset, z how tight the eye box is (0 settled, 1 just raised or moving), w unused
uniform vec4 uPj; // projection x m[0], y m[5]
uniform vec4 uC5; // x wide dynamic range strength, y camera turn (0 still .. 1 fast), z gain noise per doubling, w -
uniform vec4 uFl; // sun flare: xy the sun in the scene texture's uv, z strength (0 off), w -
in vec2 vUV; out vec4 oC;
vec3 tap(vec2 uv) { return texture(uTex, uv).rgb; }
// a lens ghost: a soft disc with a brighter rim (the aperture's image, reflected between two elements)
float ghost(vec2 p, float r) { float d = length(p); return smoothstep(r, r * 0.72, d) * (0.55 + 0.45 * smoothstep(r * 0.45, r * 0.92, d)); }
void main() {
  float asp = uP3.x;
  vec2 c = (vUV - 0.5) * vec2(asp, 1.0);
  float r2 = dot(c, c), k = uP0.x;
  float rc2 = 0.25 * (asp * asp + 1.0);
  vec2 ci = c * (1.0 + k * r2) / (1.0 + k * rc2);
  vec2 suv = ci / vec2(asp, 1.0) + 0.5;
  // rolling shutter: the sensor is read top to bottom while the camera turns, so lower rows show a later moment
  suv += uC1.xy * (0.5 - vUV.y);
  vec2 ca = ci / vec2(asp, 1.0) * uP0.y * (0.35 + r2);
  vec4 c0 = texture(uTex, suv);
  vec3 col = vec3(texture(uTex, suv + ca).r, c0.g, texture(uTex, suv - ca).b);
  ivec2 fc = ivec2(gl_FragCoord.xy);
  float wn = texelFetch(uNoise, fc & 255, 0).a;
  // motion blur: where the scene point under this pixel was a frame ago (the camera's turn, reprojected through the lens)
  if (uC0.x > 0.0) {
    vec3 pv = uDR * vec3((suv * 2.0 - 1.0) / uPj.xy, -1.0);
    vec2 mv = (suv - (pv.xy / -pv.z * uPj.xy * 0.5 + 0.5)) * uC0.x;
    float ml = length(mv); if (ml > uC0.y) mv *= uC0.y / ml;
    if (uC0.w > 0.5 && texture(uDepth, suv).r < uC4.y) mv *= 0.1;
    if (dot(mv, mv) > 2e-7) {
      int n = int(uC0.z); vec3 acc = col;
      for (int i = 0; i < 10; i++) { if (i >= n) break; acc += tap(suv + mv * ((float(i) + wn) / float(n) - 0.5)); }
      col = acc / float(n + 1);
    }
  }
  // small-sensor sharpening: a bounded unsharp mask on brightness ratios, so bright edges get thin halos, not black rings
  if (uC3.x > 0.0) {
    vec2 tx = uC4.zw;
    float la = luma(tap(suv + vec2(tx.x, 0.0)) + tap(suv - vec2(tx.x, 0.0)) + tap(suv + vec2(0.0, tx.y)) + tap(suv - vec2(0.0, tx.y))) * 0.25, l0 = luma(col);
    col *= clamp(1.0 + uC3.x * 2.0 * (l0 - la) / (l0 + la + 1e-4), 0.55, 1.6);
  }
  // reflections found on screen replace the forward pass's guess on water and wet ground
  if (uC4.x > 0.0 && c0.a > 0.004) { vec4 sr = texture(uSSR, suv); if (sr.a > 0.001) col = mix(col, sr.rgb / sr.a, sr.a * c0.a); }
  if (uC3.w > 0.0) col += texture(uVol, suv).rgb;
  bool ldr = uP3.z < 0.0;
  float l, gainK = 1.0;
  if (!ldr) {
    float avgL = exp2(texture(uLum, vec2(0.5)).r);
    // occlusion darkens light that is not direct sun: pixels well above the frame's mean (sunlit) keep most of theirs
    if (uP5.z > 0.0) {
      float ao = texture(uAO, suv).r, rel = luma(col) / max(avgL, 1e-4);
      col *= mix(1.0, ao, uP5.z * (1.0 - 0.75 * smoothstep(1.2, 4.0, rel)));
    }
    float ex = clamp(uP4.w / max(avgL, 1e-4), uP3.z, uP3.w) * uP1.z;
    // a small sensor in the dark: the camera pushes its gain, and the noise comes up with it
    gainK = clamp(1.0 + uC5.z * log2(max(ex / max(uP3.z, 1e-3), 1.0)), 1.0, 2.4);
    // H.264 in the dark: detail inside an 8 px block is crushed toward the block's mean where the picture is dark and flat
    if (uC3.y > 0.0) {
      vec2 bo = (vec2(fc & ~7) + 4.0 - gl_FragCoord.xy) * uC4.zw;
      vec3 dc = (tap(suv + bo + vec2(-2.0, -2.0) * uC4.zw) + tap(suv + bo + vec2(2.0, -2.0) * uC4.zw) + tap(suv + bo + vec2(-2.0, 2.0) * uC4.zw) + tap(suv + bo + vec2(2.0, 2.0) * uC4.zw)) * 0.25;
      float mo = uC5.y, ld = luma(dc), dark = 1.0 - smoothstep(0.012, 0.07 + 0.12 * mo, ld * ex), fl = 1.0 - smoothstep(0.08 + 0.05 * mo, 0.4 + 0.2 * mo, abs(luma(col) - ld) / (ld + 1e-4));
      float q = exp2(floor(log2(max(ld, 1e-6)) * 5.0 + 0.5) / 5.0) / max(ld, 1e-6);
      col = mix(col, dc * mix(1.0, q, 0.5), uC3.y * dark * fl);
    }
    // bloom: a share of the light spread by the lens (energy is kept, not added)
    vec3 bl = texture(uBloom, suv).rgb * uP5.w;
    col = mix(col, bl, uP3.y);
    // blown highlights bleed warm into their surroundings; smudges on the cover glass catch bright light in the frame
    float hot = smoothstep(2.0, 12.0, luma(bl) / max(avgL, 1e-4));
    col += bl * (vec3(1.0, 0.42, 0.22) * uC2.z * hot + texture(uDirt, vUV).r * uC2.w * (0.15 + hot));
    // the sun in the frame: stray light scattered in the lens veils the whole picture (most near the sun), and reflections
    // between the elements leave ghosts strung on the line from the sun through the centre. Only while the sun itself shows
    // (the sky is behind it in the depth buffer), and in units of the frame's mean, so it reads the same at any exposure.
    if (uFl.z > 0.0) {
      float vis = 0.0;
      for (int i = 0; i < 5; i++) {
        vec2 q = uFl.xy + vec2(i == 1 ? 1.0 : i == 2 ? -1.0 : 0.0, i == 3 ? 1.0 : i == 4 ? -1.0 : 0.0) * 0.008;
        vis += (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0 && texture(uDepth, q).r >= 0.99999) ? 0.2 : 0.0;
      }
      if (vis > 0.0) {
        vec2 a = (suv - 0.5) * vec2(asp, 1.0), sp = (uFl.xy - 0.5) * vec2(asp, 1.0);
        float ds = length(a - sp), E = uFl.z * vis * avgL;
        vec3 fc = vec3(0.07 + 0.4 * exp(-ds * 5.0) + 1.4 * exp(-ds * 28.0)) * vec3(1.0, 0.94, 0.84);
        fc += vec3(0.45, 1.0, 0.6) * ghost(a + sp * 0.3, 0.028) * 0.35;
        fc += vec3(1.0, 0.5, 0.85) * ghost(a + sp * 0.62, 0.055) * 0.16;
        fc += vec3(0.55, 0.75, 1.0) * ghost(a + sp * 1.0, 0.1) * 0.09;
        fc += vec3(1.0, 0.78, 0.4) * ghost(a + sp * 1.35, 0.045) * 0.2;
        fc += vec3(1.0, 0.9, 0.6) * ghost(a - sp * 0.4, 0.02) * 0.25;
        col += fc * E;
      }
    }
    // wide dynamic range: what a region is exposed with leans toward its own brightness (the wide blur is its local mean),
    // so bright windows and doorways come down and dark corners come up, with the soft halos real WDR cameras show
    if (uC5.x > 0.0) col *= clamp(pow(max(luma(bl), 1e-5) / max(avgL, 1e-4), -uC5.x), 0.28, 1.7);
    col *= ex * uP4.rgb;
    col += uP2.y * vec3(1.6, 1.55, 1.5);
    col = agx(col, uP5.x, uP5.y);
    // the sensor's hard shoulder: highlights clip to white (and lose their colour) sooner than film would
    if (uC2.x > 0.0) { col = min(col * (1.0 + uC2.x), vec3(1.0)); float mx = max(col.r, max(col.g, col.b)); col = mix(col, vec3(mx), smoothstep(0.9, 1.0, mx) * 0.6); }
  } else {
    col = mix(col, texture(uBloom, suv).rgb * uP5.w, uP3.y * 0.5);
    col += uP2.y * 0.7;
  }
  l = luma(col);
  col = mix(vec3(l), col, 1.0 - uP2.z);
  float hurt = uP2.x;
  if (hurt > 0.0) {
    float e = smoothstep(0.25, 1.05, length(c / vec2(asp, 1.0)) * 1.55);
    col = mix(col, vec3(l * 0.9), hurt * 0.55);
    col = mix(col, col * vec3(1.0, 0.18, 0.15) + vec3(0.12, 0.0, 0.0), e * hurt);
  }
  // natural lens fall-off toward the corners, and the edge of the image circle in the far corners
  float vr = length(c) / (0.5 * sqrt(asp * asp + 1.0));
  col *= 1.0 - uP0.z * vr * vr * (0.6 + 0.4 * vr * vr);
  float cf = smoothstep(uC1.w, 1.06, vr); col *= 1.0 - uC1.z * cf * cf;
  if (uP2.w > 0.0) {
    // a rifle scope as the eye sees it: the tube's black ring, the lens darkening toward its rim, and the eye-box shadow, a
    // crescent of black that slides in from the side the eye drifts to (sway, turning, walking, recoil) and closes in while
    // the scope is still coming up to the eye
    float R = uP2.w, d = length(c);
    col *= 1.0 - 0.38 * smoothstep(R * 0.62, R, d);
    // a thin bright rim of the eyepiece glass (under the shadow), then the shadow and the tube
    col += vec3(0.05, 0.06, 0.07) * (1.0 - smoothstep(0.0, 0.006, abs(d - R + 0.004))) * (1.0 - uS0.z);
    float Rs = R * (1.0 - 0.3 * uS0.z), ds = length(c - uS0.xy);
    col *= 1.0 - smoothstep(Rs - 0.05 - 0.04 * uS0.z, Rs + 0.012, ds);
    col *= smoothstep(R + 0.004, R - 0.012, d);
  }
  // lifted blacks: a small sensor never reaches true black
  col = col * (1.0 - uC2.y) + uC2.y;
  // sensor noise: shot noise grows with the square root of the signal, so it shows most in the mid and dark tones
  vec2 gq = vUV * vec2(asp, 1.0) * 3.1 + fract(uP1.w * vec2(17.31, 23.73));
  vec4 nz = texture(uNoise, gq), nz2 = texture(uNoise, gq * 1.37 + 0.5);
  float g = nz.a - 0.5;
  vec3 gc = vec3(g) + (vec3(nz2.a, fract(nz2.a * 7.13), fract(nz2.a * 3.71)) - 0.5) * uC3.z;
  col += gc * uP0.w * gainK * (sqrt(max(l, 0.0)) * 0.6 + 0.12) * (1.0 - l * 0.6);
  col = clamp(col, 0.0, 1.0);
#ifdef DBG_AO
  col = texture(uAO, suv).rrr;
#endif
#ifdef DBG_VOL
  col = sqrt(texture(uVol, suv).rgb * exp2(-texture(uLum, vec2(0.5)).r) * 0.5);
#endif
#ifdef DBG_SSR
  col = texture(uSSR, suv).rgb * exp2(-texture(uLum, vec2(0.5)).r) * 0.2 * c0.a;
#endif
  // dither against banding in smooth gradients (skies, fog)
  oC = vec4((ldr ? col : toSRGB(col)) + (wn - 0.5) / 255.0, 1.0);
}`;
  const FS_COPY = `uniform sampler2D uTex; in vec2 vUV; out vec4 oC; void main() { oC = texture(uTex, vUV); }`;

  // ------------------------------------------------ program helpers
  function compile(type, src, name) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s) || '';
      const m = /ERROR: \d+:(\d+)/.exec(log), ln = m ? +m[1] : 0;
      const ctx = ln ? src.split('\n').slice(Math.max(0, ln - 3), ln + 2).join('\n') : '';
      throw new Error(`shader ${name}: ${log}\n${ctx}`);
    }
    return s;
  }
  // chunks that need the frame block are added to every program
  const LIB = SH.frame + SH.common + SH.sky + SH.fog + SH.pbr;
  function program(name, vs, fs, defs = '', lit = true) {
    const pre = SH.head + defs + SH.frame + SH.common;
    const fpre = SH.head + defs + (lit ? LIB + SH.shadow + SH.probe + SH.lights + SH.out : SH.frame + SH.common + SH.sky + SH.out);
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, pre + vs, name + '.vs'));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fpre + fs, name + '.fs'));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link ' + name + ': ' + gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    gl.useProgram(p);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i), nm = info.name.replace(/\[0\]$/, '');
      const loc = gl.getUniformLocation(p, nm); if (!loc) continue;
      u[nm] = loc;
      if (UNIT[nm] !== undefined) gl.uniform1i(loc, UNIT[nm]);
    }
    const bi = gl.getUniformBlockIndex(p, 'Frame');
    if (bi !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, bi, 0);
    const pr = { p, u, name };
    P[name] = pr;
    return pr;
  }
  function use(pr) {
    if (cur !== pr) { gl.useProgram(pr.p); cur = pr; }
    if (pr.hdv !== hdV && pr.u.uHD) { gl.uniform4fv(pr.u.uHD, hdT); pr.hdv = hdV; }
    return pr;
  }
  let cur = null;
  // HD pack material table (see HDMAT), sent to each program the next time it is used after a change
  const hdT = new Float32Array(256); for (let i = 0; i < 64; i++) hdT[i * 4] = -1;
  let hdV = 1;
  function setHD(t) { hdT.set(t); hdV++; }

  // ------------------------------------------------ textures and targets
  function bindUnit(name, unit, t, target = gl.TEXTURE_2D) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, t); tex[name] = { t, unit, target }; }
  function setTex(name, t, target = gl.TEXTURE_2D) { bindUnit(name, UNIT[name], t, target); }
  // delete a texture and point any sampler slot that still names it back at the grey placeholder
  let one = null;
  function delTex(t) {
    if (!t) return;
    for (const n in tex) if (tex[n].t === t) { if (tex[n].target === gl.TEXTURE_2D && n !== 'uShS' && n !== 'uShD') setTex(n, one); else tex[n] = { t: null, unit: tex[n].unit, target: tex[n].target }; }
    gl.deleteTexture(t);
  }
  function tex2D(w, h, o = {}) {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, o.internal || gl.RGBA8, w, h, 0, o.format || gl.RGBA, o.type || gl.UNSIGNED_BYTE, o.data || null);
    const lin = o.filter !== 'nearest';
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, o.mips ? gl.LINEAR_MIPMAP_LINEAR : lin ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, lin ? gl.LINEAR : gl.NEAREST);
    const wrap = o.wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    if (o.mips && o.data) gl.generateMipmap(gl.TEXTURE_2D);
    if (o.aniso && caps.aniso) gl.texParameterf(gl.TEXTURE_2D, caps.aniso.TEXTURE_MAX_ANISOTROPY_EXT, caps.maxAniso);
    gl.bindTexture(gl.TEXTURE_2D, tex.uTex3 ? tex.uTex3.t : null);
    return t;
  }
  function depthTex(w, h) {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return t;
  }
  function fbo(colors, depth) { // colors: [texture...] or [{rb}], depth: texture | renderbuffer | null
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    const bufs = [];
    colors.forEach((c, i) => {
      if (c.rb) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.RENDERBUFFER, c.rb);
      else if (c.layer !== undefined) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, c.t, c.level || 0, c.layer);
      else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, c.t || c, c.level || 0);
      bufs.push(gl.COLOR_ATTACHMENT0 + i);
    });
    if (depth) {
      if (depth.rb) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth.rb);
      else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    }
    gl.drawBuffers(bufs.length ? bufs : [gl.NONE]);
    if (!bufs.length) gl.readBuffer(gl.NONE);
    const s = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (s !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer incomplete 0x' + s.toString(16));
    return f;
  }
  function rb(w, h, fmt, samples) {
    const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r);
    if (samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, fmt, w, h); else gl.renderbufferStorage(gl.RENDERBUFFER, fmt, w, h);
    return { rb: r };
  }

  // ------------------------------------------------ meshes (40-byte vertices, see GEO)
  function mesh(ab, idx, dynamic = false) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, ab, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, true, 40, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.BYTE, true, 40, 16);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 40, 20);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 2, gl.UNSIGNED_SHORT, true, 40, 28);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.UNSIGNED_BYTE, false, 40, 32);
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 4, gl.UNSIGNED_BYTE, true, 40, 36);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, vb, ib, n: idx.length, type: idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, vc: ab.byteLength / 40 };
  }
  function freeMesh(m) { if (!m) return; gl.deleteVertexArray(m.vao); gl.deleteBuffer(m.vb); gl.deleteBuffer(m.ib); }
  function draw(m) { gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, m.type, 0); stats.draws++; stats.tris += m.n / 3; }

  // ------------------------------------------------ init
  let emptyVAO, noiseTex, white = null;
  function init(canvas) {
    cv = canvas;
    gl = cv.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('This game needs WebGL 2, which this browser or device does not provide.');
    caps.cbf = !!gl.getExtension('EXT_color_buffer_float');
    caps.fblend = !!gl.getExtension('EXT_float_blend');
    gl.getExtension('OES_texture_float_linear');
    caps.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (caps.aniso) caps.maxAniso = Math.min(8, gl.getParameter(caps.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
    caps.ldr = !caps.cbf;
    if (caps.cbf) { try { const s = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES); caps.maxSamples = s && s.length ? Math.max(...s) : 0; } catch (e) { caps.maxSamples = 0; } }
    else caps.maxSamples = gl.getParameter(gl.MAX_SAMPLES) || 0;
    FR[119] = caps.ldr ? 1 : 0; FR[103] = 1.25;
    ubo = gl.createBuffer(); gl.bindBuffer(gl.UNIFORM_BUFFER, ubo); gl.bufferData(gl.UNIFORM_BUFFER, FR.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);
    emptyVAO = gl.createVertexArray();
    const dbg = typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('dbg') || '').split(',').filter(Boolean).map(x => '#define DBG_' + x.toUpperCase() + '\n').join('') : '';
    const at = (st.antitile ? '#define ANTITILE\n' : '') + dbg;
    program('world', VS_WORLD, FS_WORLD, at);
    program('worldCut', VS_WORLD, FS_WORLD, at + '#define CUT\n');
    program('obj', VS_OBJ, FS_OBJ);
    program('skin', VS_OBJ, FS_OBJ, '#define SKIN\n');
    program('water', VS_WORLD, FS_WATER);
    program('shadow', VS_SHADOW, FS_SHADOW, '', false);
    program('shadowCut', VS_SHADOW, FS_SHADOW, '#define CUT\n', false);
    program('shadowSkin', VS_SHADOW, FS_SHADOW, '#define SKIN\n', false);
    program('sky', VS_FULL, FS_SKY, '', false);
    program('sprite', VS_SPRITE, FS_SPRITE); // lit: dust motes read the sun's shadow map
    program('decal', VS_DECAL, FS_DECAL, '', false);
    program('down', VS_FULL, FS_DOWN, '', false);
    program('downFirst', VS_FULL, FS_DOWN, '#define FIRST\n', false);
    program('up', VS_FULL, FS_UP, '', false);
    program('lum', VS_FULL, FS_LUM, '', false);
    program('adapt', VS_FULL, FS_ADAPT, '', false);
    program('final', VS_FULL, FS_FINAL, dbg, false); // ?dbg=ao | vol | ssr shows that pass alone
    program('copy', VS_FULL, FS_COPY, '', false);
    program('ssao', VS_FULL, FS_SSAO, '', false);
    program('aoBlur', VS_FULL, FS_AOBLUR, '', false);
    program('vol', VS_FULL, FS_VOL);
    program('vBlur', VS_FULL, FS_VBLUR, '', false);
    program('ssr', VS_FULL, FS_SSR, '', false);
    noiseTex = makeNoise(); setTex('uNoise', noiseTex);
    setTex('uDirt', makeDirt());
    // placeholders so every sampler has something bound until the real data exists
    one = tex2D(1, 1, { data: new Uint8Array([128, 128, 128, 255]) });
    white = tex2D(1, 1, { data: new Uint8Array([255, 255, 255, 255]) });
    for (const n of ['uLM', 'uTex', 'uBloom', 'uLum', 'uSprite', 'uDecal', 'uTex2', 'uEnv', 'uSkyB', 'uDepth', 'uVol', 'uSSR']) setTex(n, one);
    setTex('uAO', white);
    const dt = depthTex(1, 1); setTex('uShS', dt); setTex('uShD', dt);
    const a3 = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + UNIT.uPr0); gl.bindTexture(gl.TEXTURE_3D, a3);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, 1, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array([0.4, 0.4, 0.4, 0]));
    for (const n of ['uPr0', 'uPr1', 'uPr2']) setTex(n, a3, gl.TEXTURE_3D);
    const a2 = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + UNIT.uHDA); gl.bindTexture(gl.TEXTURE_2D_ARRAY, a2);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    for (const n of ['uHDA', 'uHDN', 'uHDR']) setTex(n, a2, gl.TEXTURE_2D_ARRAY);
    initDynamic();
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    return gl;
  }
  // tileable noise: r, g = value-noise fbm at two scales, b = cloud fbm, a = white noise
  function makeNoise() {
    const N = 256, d = new Uint8Array(N * N * 4);
    const tn = (x, y, per, s) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      const h = (a, b) => hash3(((a % per) + per) % per, ((b % per) + per) % per, s);
      return lerp(lerp(h(ix, iy), h(ix + 1, iy), ux), lerp(h(ix, iy + 1), h(ix + 1, iy + 1), ux), uy);
    };
    const fb = (x, y, base, oct, s) => { let v = 0, a = 0.5, n = 0, f = base; for (let k = 0; k < oct; k++) { v += a * tn(x * f, y * f, f, s + k); n += a; a *= 0.5; f *= 2; } return v / n; };
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N, o = (y * N + x) * 4;
      d[o] = clamp((fb(u, v, 4, 5, 11) - 0.5) * 1.6 + 0.5, 0, 1) * 255;
      d[o + 1] = clamp((fb(u, v, 8, 4, 23) - 0.5) * 1.6 + 0.5, 0, 1) * 255;
      d[o + 2] = clamp((fb(u, v, 3, 6, 37) - 0.5) * 1.8 + 0.5, 0, 1) * 255;
      d[o + 3] = hash3(x, y, 99) * 255;
    }
    return tex2D(N, N, { data: d, wrap: 'repeat', mips: true });
  }

  // the body cam's cover glass: a few broad greasy smudges, two fingerprints, dried drops and specks of dust (procedural);
  // it only shows where bright light in the frame lights it up
  function makeDirt() {
    const W = 320, H = 180, f = new Float32Array(W * H), r = RNG(7703).f;
    const blob = (cx, cy, rx, ry, a, ring) => {
      const x0 = Math.max(0, Math.floor(cx - rx * 1.5)), x1 = Math.min(W - 1, Math.ceil(cx + rx * 1.5));
      const y0 = Math.max(0, Math.floor(cy - ry * 1.5)), y1 = Math.min(H - 1, Math.ceil(cy + ry * 1.5));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry, d = Math.sqrt(dx * dx + dy * dy);
        if (d > 1.5) continue;
        let v = Math.exp(-d * d * 2.2) * a;
        if (ring) v *= 0.35 + 0.65 * Math.pow(Math.abs(Math.sin(d * ring)), 3) * (d < 1 ? 1 : 0); // fingerprint ridges
        f[y * W + x] += v;
      }
    };
    for (let i = 0; i < 9; i++) { const rx = 18 + r() * 46; blob(r() * W, r() * H, rx, rx * (0.5 + r() * 0.6), 0.12 + r() * 0.22, 0); }
    for (let i = 0; i < 2; i++) blob(W * (0.12 + r() * 0.76), H * (0.15 + r() * 0.7), 12 + r() * 6, 15 + r() * 6, 0.55, 26 + r() * 8);
    for (let i = 0; i < 26; i++) { const rr = 1.2 + r() * 3.5; blob(r() * W, r() * H, rr, rr, 0.25 + r() * 0.5, 0); }   // dried drops
    for (let i = 0; i < 260; i++) { const rr = 0.4 + r() * 0.8; blob(r() * W, r() * H, rr, rr, 0.3 + r() * 0.7, 0); } // dust
    const d = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) { const v = Math.min(1, f[i]) * 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
    return tex2D(W, H, { data: d });
  }

  // ------------------------------------------------ render targets
  const T = {};
  function resize(cssW, cssH, scale) {
    st.cssW = cssW; st.cssH = cssH; st.scale = scale;
    const w = Math.max(16, Math.round(cssW * scale)), h = Math.max(16, Math.round(cssH * scale));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    if (st.w === w && st.h === h && T.scene) return;
    st.w = w; st.h = h;
    targets();
  }
  function freeTargets() {
    for (const k of Object.keys(T)) {
      const v = T[k];
      if (k.startsWith('f')) gl.deleteFramebuffer(v);
      else if (v && v.rb) gl.deleteRenderbuffer(v.rb);
      else if (Array.isArray(v)) v.forEach(x => { if (x && x.t) { delTex(x.t); gl.deleteFramebuffer(x.f); } });
      else if (v && v.t && v.f) { delTex(v.t); gl.deleteFramebuffer(v.f); }
      else if (v instanceof WebGLTexture) delTex(v);
      delete T[k];
    }
  }
  // graphics tier from the renderer settings: 0 low (no anti-tiling), 1 medium, 2 high (4x MSAA); ?ao=0|1 overrides occlusion
  const urlAO = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('ao') : null;
  function tier() { return !st.antitile ? 0 : st.msaa >= 4 ? 2 : 1; }
  const urlFX = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new Map();
  function volSteps() { return urlFX.get('vol') === '0' ? 0 : TUNE.vol.steps[tier()]; }
  function ssrSteps() { return urlFX.get('ssr') === '0' ? 0 : TUNE.ssr.steps[tier()]; }
  function aoShare() { if (!caps.cbf) return 0; const s = TUNE.ao.strength[tier()]; return urlAO === '0' ? 0 : urlAO === '1' ? (s || 0.75) : s; }
  function targets() {
    freeTargets();
    const w = st.w, h = st.h, hdr = caps.cbf;
    const cfmt = hdr ? gl.RGBA16F : gl.RGBA8, ctype = hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const samples = Math.min(st.msaa, caps.maxSamples);
    T.scene = tex2D(w, h, { internal: cfmt, type: ctype });
    if (samples > 1) {
      T.msC = rb(w, h, cfmt, samples); T.msD = rb(w, h, gl.DEPTH_COMPONENT24, samples);
      T.fMain = fbo([T.msC], T.msD);
      T.fScene = fbo([T.scene], null);
      T.ms = true;
    } else {
      T.dep = rb(w, h, gl.DEPTH_COMPONENT24, 0);
      T.fMain = fbo([T.scene], T.dep); T.fScene = T.fMain; T.ms = false;
    }
    // bloom chain at 1/2 .. 1/64
    T.bloom = [];
    let bw = w, bh = h;
    for (let i = 0; i < 6; i++) {
      bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
      const t = tex2D(bw, bh, { internal: cfmt, type: ctype });
      T.bloom.push({ t, f: fbo([t], null), w: bw, h: bh });
    }
    // ambient occlusion, light shafts and screen reflections read the depth buffer copied to a texture, at half size
    if (aoShare() > 0 || (caps.cbf && (volSteps() || ssrSteps()))) {
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
      T.depT = t; T.fDep = fbo([], t);
      const aw = Math.max(1, w >> 1), ah = Math.max(1, h >> 1);
      if (aoShare() > 0) T.ao = [0, 1].map(() => { const t2 = tex2D(aw, ah); return { t: t2, f: fbo([t2], null), w: aw, h: ah }; });
      const half = () => { const t2 = tex2D(aw, ah, { internal: gl.RGBA16F, type: gl.HALF_FLOAT }); return { t: t2, f: fbo([t2], null), w: aw, h: ah }; };
      if (volSteps()) T.vol = [half(), half()];
      if (ssrSteps()) T.ssr = half();
    }
    if (hdr) {
      T.lum = tex2D(64, 64, { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT, mips: true });
      gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D, T.lum); gl.generateMipmap(gl.TEXTURE_2D);
      T.fLum = fbo([T.lum], null);
      T.ad = [0, 1].map(() => { const t = tex2D(1, 1, { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT }); return { t, f: fbo([t], null) }; });
      T.adI = 0; T.adFirst = true;
    }
  }

  // ------------------------------------------------ camera and frame block
  const V = new Float32Array(16), Pm = new Float32Array(16), VP = new Float32Array(16), PW = new Float32Array(4);
  const cam = { eye: [0, 0, 0], f: [0, 0, -1], r: [1, 0, 0], u: [0, 1, 0], fov: 1.2, asp: 1, near: 0.05, far: 400 };
  const planes = [];
  function setCamera(eye, b, fovY, near = 0.05, far = 420) {
    cam.eye = eye; cam.f = b.f; cam.r = b.r; cam.u = b.u; cam.fov = fovY; cam.asp = st.w / st.h; cam.near = near; cam.far = far;
    M4.persp(Pm, fovY, cam.asp, near, far); M4.view(V, eye, b.r, b.u, b.f); M4.mul(VP, Pm, V);
    const m = VP; planes.length = 0;
    const row = k => [m[k], m[4 + k], m[8 + k], m[12 + k]];
    const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
    for (const [a, s] of [[r0, 1], [r0, -1], [r1, 1], [r1, -1], [r2, 1], [r2, -1]]) {
      const p = [r3[0] + s * a[0], r3[1] + s * a[1], r3[2] + s * a[2], r3[3] + s * a[3]], l = Math.hypot(p[0], p[1], p[2]);
      planes.push([p[0] / l, p[1] / l, p[2] / l, p[3] / l]);
    }
    FR.set(VP, 0); FR.set(V, 16); FR.set(Pm, 32);
    PW[0] = Pm[0]; PW[1] = Pm[5]; PW[2] = Pm[10]; PW[3] = Pm[14];
    FR[80] = eye[0]; FR[81] = eye[1]; FR[82] = eye[2];
  }
  function viewmodelProj(fovY, near = 0.01, far = 4) { M4.persp(Pm, fovY, cam.asp, near, far); M4.mul(VP, Pm, V); FR.set(VP, 0); FR.set(Pm, 32); upload(); }
  function boxVisible(mn, mx) {
    for (const p of planes) {
      const x = p[0] > 0 ? mx[0] : mn[0], y = p[1] > 0 ? mx[1] : mn[1], z = p[2] > 0 ? mx[2] : mn[2];
      if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) return false;
    }
    return true;
  }
  function sphereVisible(x, y, z, r) { for (const p of planes) if (p[0] * x + p[1] * y + p[2] * z + p[3] < -r) return false; return true; }
  // environment constants
  function setEnv(e) {
    FR[84] = e.sun[0]; FR[85] = e.sun[1]; FR[86] = e.sun[2];
    FR.set(e.sunC, 88); FR.set(e.zen, 92); FR.set(e.hor, 96); FR.set(e.gnd, 100);
    FR.set(e.fog, 104); FR[107] = e.fogD; FR.set(e.fogP, 108);
    FR[99] = e.cloud || 0.4; FR[103] = e.ldrExp || 1.25;
    const a = e.atm || [0, 1]; FR[192] = a[0]; FR[193] = a[1];
  }
  // ------------------------------------------------ sky pictures (tools/sky)
  // small copy that lights the scene: levels [{w, h, d: Float32Array rgb}] (mip 0 first), or null for the analytic sky
  let envT = null, skyT = null;
  function setSkyEnv(levels) {
    if (envT) { delTex(envT); envT = null; }
    FR[188] = 0; FR[189] = 0;
    if (!levels) return;
    envT = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D, envT);
    levels.forEach((L, i) => gl.texImage2D(gl.TEXTURE_2D, i, gl.RGB16F, L.w, L.h, 0, gl.RGB, gl.FLOAT, L.d));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, levels.length - 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    setTex('uEnv', envT); FR[188] = 1;
  }
  // the sharp sky: an image holding RGBE bytes (upper hemisphere), or null
  function setSkyBig(img) {
    if (skyT) { delTex(skyT); skyT = null; }
    FR[190] = 0;
    if (!img) return;
    skyT = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D, skyT);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindTexture(gl.TEXTURE_2D, null);
    setTex('uSkyB', skyT); FR[190] = 1;
  }
  function setMSAA(n) { if (st.msaa === n) return; st.msaa = n; if (T.scene) targets(); }
  function setTime(t) { FR[83] = t; }
  // indoors the air between the camera and the walls carries no sky light: fog starts this far from the camera
  function setFogStart(m) { FR[194] = m; }
  // per map: how wet the open ground is (0..1) and how bright the night sky's stars are
  function setWeather(wet, stars, rain = 0) { FR[185] = wet; FR[87] = stars; FR[191] = rain; }
  function setProbeGrid(o, cell, n) { FR[112] = o[0]; FR[113] = o[1]; FR[114] = o[2]; FR[115] = cell; FR[116] = n[0]; FR[117] = n[1]; FR[118] = n[2]; }
  function setMisc(ambBoost, lens) { FR[186] = ambBoost; FR[187] = lens; }
  function setLights(list) {
    const n = Math.min(8, list.length);
    for (let i = 0; i < n; i++) { const l = list[i], o = 120 + i * 8; FR[o] = l.p[0]; FR[o + 1] = l.p[1]; FR[o + 2] = l.p[2]; FR[o + 3] = l.r; FR[o + 4] = l.c[0]; FR[o + 5] = l.c[1]; FR[o + 6] = l.c[2]; FR[o + 7] = l.spec ? 1 : 0; }
    FR[184] = n;
  }
  function upload() { gl.bindBuffer(gl.UNIFORM_BUFFER, ubo); gl.bufferSubData(gl.UNIFORM_BUFFER, 0, FR); }

  // ------------------------------------------------ sun shadows
  const SS = { size: 2048, tex: null, f: null, m: new Float32Array(16), vp: new Float32Array(16), view: new Float32Array(16), zr: [0, 1], b: null };
  const SD = { size: 1024, tex: null, f: null, m: new Float32Array(16), vp: new Float32Array(16), half: 18 };
  const BIAS = new Float32Array([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]);
  function sunBasis(sun) {
    const f = [-sun[0], -sun[1], -sun[2]], up = Math.abs(sun[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0];
    const r = V3.norm([0, 0, 0], V3.cross([0, 0, 0], f, up)), u = V3.cross([0, 0, 0], r, f);
    return { f, r, u };
  }
  // fit the static map to the world box once
  function shadowSetup(sun, mn, mx, size) {
    SS.size = size; SD.size = size >= 2048 ? 1024 : 512;
    const b = sunBasis(sun); SS.b = b;
    M4.view(SS.view, [0, 0, 0], b.r, b.u, b.f);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9; const p = [0, 0, 0];
    for (let i = 0; i < 8; i++) {
      M4.tp(p, SS.view, [i & 1 ? mx[0] : mn[0], i & 2 ? mx[1] : mn[1], i & 4 ? mx[2] : mn[2]]);
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
    }
    SS.zr = [-z1 - 1, -z0 + 1];
    const pr = M4.ortho(new Float32Array(16), x0, x1, y0, y1, SS.zr[0], SS.zr[1]);
    M4.mul(SS.vp, pr, SS.view); M4.mul(SS.m, BIAS, SS.vp);
    if (SS.tex) { gl.deleteTexture(SS.tex); gl.deleteFramebuffer(SS.f); gl.deleteTexture(SD.tex); gl.deleteFramebuffer(SD.f); }
    SS.tex = depthTex(SS.size, SS.size); SS.f = fbo([], SS.tex);
    SD.tex = depthTex(SD.size, SD.size); SD.f = fbo([], SD.tex);
    setTex('uShS', SS.tex); setTex('uShD', SD.tex);
    FR.set(SS.m, 48); FR[91] = 1 / SS.size; FR[95] = 1 / SD.size;
    SS.texel = (x1 - x0) / SS.size;
  }
  let shadowProg = null, shadowVP = null;
  function shadowBegin(which, cx, cy, cz) {
    let S = SS;
    if (which === 'dyn') {
      S = SD;
      const half = SD.half, p = M4.tp([0, 0, 0], SS.view, [cx, cy, cz]);
      const tx = half * 2 / SD.size; p[0] = Math.round(p[0] / tx) * tx; p[1] = Math.round(p[1] / tx) * tx;
      const pr = M4.ortho(new Float32Array(16), p[0] - half, p[0] + half, p[1] - half, p[1] + half, SS.zr[0], SS.zr[1]);
      M4.mul(SD.vp, pr, SS.view); M4.mul(SD.m, BIAS, SD.vp); FR.set(SD.m, 64);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, S.f); gl.viewport(0, 0, S.size, S.size);
    gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.6, 3.0);
    gl.disable(gl.CULL_FACE);
    shadowVP = S.vp; shadowProg = null;
  }
  function shadowUse(kind) {
    const pr = use(P[kind]);
    if (shadowProg !== pr) { gl.uniformMatrix4fv(pr.u.uSVP, false, shadowVP); shadowProg = pr; }
    return pr;
  }
  const IDM = M4.id();
  function shadowMesh(m, M = IDM, cut = false) { const pr = shadowUse(cut ? 'shadowCut' : 'shadow'); gl.uniformMatrix4fv(pr.u.uM, false, M); draw(m); }
  function shadowSkin(m, bones) { const pr = shadowUse('shadowSkin'); gl.uniformMatrix4fv(pr.u.uBones, false, bones); draw(m); }
  function shadowEnd() { gl.disable(gl.POLYGON_OFFSET_FILL); gl.enable(gl.CULL_FACE); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
  function clearDyn() { FR.set(SD.m, 64); }

  // ------------------------------------------------ main pass
  function beginMain() {
    stats.draws = 0; stats.tris = 0;
    gl.depthRange(0, 1);
    upload();
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.fMain); gl.viewport(0, 0, st.w, st.h);
    gl.depthMask(true); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    cur = null;
  }
  // chunks: [{mesh, mn, mx, cut}]
  const visTmp = [];
  function drawWorld(chunks, cutPass = false) {
    visTmp.length = 0;
    for (const c of chunks) if (!!c.cut === cutPass && boxVisible(c.mn, c.mx)) {
      const dx = (c.mn[0] + c.mx[0]) / 2 - cam.eye[0], dz = (c.mn[2] + c.mx[2]) / 2 - cam.eye[2];
      visTmp.push([dx * dx + dz * dz, c]);
    }
    if (!visTmp.length) return;
    visTmp.sort((a, b) => a[0] - b[0]);
    use(P[cutPass ? 'worldCut' : 'world']);
    if (cutPass) gl.disable(gl.CULL_FACE);
    for (const [, c] of visTmp) draw(c.mesh);
    if (cutPass) gl.enable(gl.CULL_FACE);
  }
  function drawWater(m, layer, deep) {
    const pr = use(P.water);
    gl.uniform4f(pr.u.uWater, layer, deep[0], deep[1], deep[2]);
    draw(m);
  }
  const ONE4 = new Float32Array([1, 1, 1, 1]), NOTEAM = new Float32Array([0, 0, 0, 0]), DEFP = new Float32Array([1, 0, 1, 1]);
  function objUniforms(pr, o) {
    gl.uniform4fv(pr.u.uTint, o && o.tint || ONE4);
    gl.uniform4fv(pr.u.uTeam, o && o.team || NOTEAM);
    gl.uniform4fv(pr.u.uParam, o && o.param || DEFP);
    // weapon finish (only surfaces flagged paintable use it)
    const c = o && o.camo;
    if (pr.u.uCamo0) { gl.uniform4fv(pr.u.uCamo0, c ? c[0] : NOTEAM); gl.uniform4fv(pr.u.uCamo1, c ? c[1] : NOTEAM); gl.uniform4fv(pr.u.uCamo2, c ? c[2] : NOTEAM); }
  }
  function drawObj(m, M, o) {
    const pr = use(P.obj);
    gl.uniformMatrix4fv(pr.u.uM, false, M); objUniforms(pr, o);
    if (o && o.noCull) gl.disable(gl.CULL_FACE);
    draw(m);
    if (o && o.noCull) gl.enable(gl.CULL_FACE);
  }
  function drawSkin(m, bones, o) {
    const pr = use(P.skin);
    gl.uniformMatrix4fv(pr.u.uBones, false, bones); objUniforms(pr, o);
    draw(m);
  }
  function drawSky() {
    use(P.sky); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
    gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); stats.draws++;
    gl.depthMask(true); gl.depthFunc(gl.LESS);
  }
  // the weapon gets its own slice at the front of the depth range instead of a cleared depth buffer, so the world's depth
  // survives for ambient occlusion (the world never comes closer than the near plane, far behind this slice)
  function beginViewmodel(fovY) { viewmodelProj(fovY); gl.depthRange(0, TUNE.vmDepth); }

  // ------------------------------------------------ dynamic sprite and decal buffers
  const MAXS = 2400, MAXD = 600;
  let sVAO, sVB, sIB, sF32, sU8, dVAO, dVB, dF32, dU8, dIB;
  function initDynamic() {
    // sprites: pos3 f32, uv2 f32, col4 u8, misc4 u8 = 28 bytes
    const sab = new ArrayBuffer(MAXS * 4 * 28); sF32 = new Float32Array(sab); sU8 = new Uint8Array(sab);
    sVAO = gl.createVertexArray(); gl.bindVertexArray(sVAO);
    sVB = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, sVB); gl.bufferData(gl.ARRAY_BUFFER, sab.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 28, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 28, 20);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, false, 28, 24);
    const ix = new Uint16Array(MAXS * 6); for (let k = 0; k < MAXS; k++) ix.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3], k * 6);
    sIB = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sIB); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    // decals: pos3 f32, uv2 f32, col4 u8 = 24 bytes
    const dab = new ArrayBuffer(MAXD * 4 * 24); dF32 = new Float32Array(dab); dU8 = new Uint8Array(dab);
    dVAO = gl.createVertexArray(); gl.bindVertexArray(dVAO);
    dVB = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, dVB); gl.bufferData(gl.ARRAY_BUFFER, dab.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 24, 20);
    const dx = new Uint16Array(MAXD * 6); for (let k = 0; k < MAXD; k++) dx.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3], k * 6);
    dIB = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, dIB); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, dx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }
  // sprite list entries: {x,y,z, s (half size), rot, u0,v0,u1,v1, r,g,b,a (0..1, rgb may exceed 1 -> clamped scale), add, sx,sy,sz (stretch dir), st (stretch len)}
  let sCount = 0;
  const SPR_SCALE = 8; // colour bytes store value / SPR_SCALE so HDR flashes fit
  function spriteBegin() { sCount = 0; }
  function sprite(s) {
    if (sCount >= MAXS) return;
    const R = cam.r, U = cam.u, F = cam.f;
    let ax, ay, az, bx, by, bz;
    const cx = s.x + (s.ox || 0), cy = s.y + (s.oy || 0), cz = s.z + (s.oz || 0);
    if (s.st) {
      // a streak is a real 3D segment (so it foreshortens when it points away), widened across the line of sight
      const l = Math.hypot(s.sx, s.sy, s.sz) || 1, vx = s.sx / l, vy = s.sy / l, vz = s.sz / l;
      const half = s.st * 0.5 + s.s;
      bx = vx * half; by = vy * half; bz = vz * half;
      const ex = cx - cam.eye[0], ey = cy - cam.eye[1], ez = cz - cam.eye[2];
      let wx = vy * ez - vz * ey, wy = vz * ex - vx * ez, wz = vx * ey - vy * ex;
      const wl = Math.hypot(wx, wy, wz);
      if (wl < 1e-6) { wx = R[0]; wy = R[1]; wz = R[2]; } else { wx /= wl; wy /= wl; wz /= wl; }
      ax = wx * s.s; ay = wy * s.s; az = wz * s.s;
    } else {
      const c = Math.cos(s.rot || 0) * s.s, sn = Math.sin(s.rot || 0) * s.s;
      ax = R[0] * c + U[0] * sn; ay = R[1] * c + U[1] * sn; az = R[2] * c + U[2] * sn;
      bx = U[0] * c - R[0] * sn; by = U[1] * c - R[1] * sn; bz = U[2] * c - R[2] * sn;
    }
    const k = sCount * 4;
    const cr = clamp(s.r / SPR_SCALE, 0, 1) * 255, cg = clamp(s.g / SPR_SCALE, 0, 1) * 255, cb = clamp(s.b / SPR_SCALE, 0, 1) * 255, ca = clamp(s.a, 0, 1) * 255;
    const C = [[-1, -1, s.u0, s.v1], [1, -1, s.u1, s.v1], [1, 1, s.u1, s.v0], [-1, 1, s.u0, s.v0]];
    for (let q = 0; q < 4; q++) {
      const su = C[q][0], sv = C[q][1], o = (k + q) * 7, b = (k + q) * 28;
      sF32[o] = cx + ax * su + bx * sv; sF32[o + 1] = cy + ay * su + by * sv; sF32[o + 2] = cz + az * su + bz * sv;
      sF32[o + 3] = C[q][2]; sF32[o + 4] = C[q][3];
      sU8[b + 20] = cr; sU8[b + 21] = cg; sU8[b + 22] = cb; sU8[b + 23] = ca;
      sU8[b + 24] = s.add ? 1 : 0; sU8[b + 25] = s.mote ? 1 : 0; sU8[b + 26] = 0; sU8[b + 27] = 0;
    }
    sCount++;
  }
  function spriteFlush() {
    if (!sCount) return;
    use(P.sprite);
    gl.bindVertexArray(sVAO); gl.bindBuffer(gl.ARRAY_BUFFER, sVB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, sU8, 0, sCount * 4 * 28);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false); gl.disable(gl.CULL_FACE); // alpha keeps the reflection mask
    gl.drawElements(gl.TRIANGLES, sCount * 6, gl.UNSIGNED_SHORT, 0); stats.draws++;
    gl.depthMask(true); gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE);
    sCount = 0;
  }
  // decals: {p:[x,y,z], n:[nx,ny,nz], t:[tx,ty,tz] (in-plane axis), s, u0,v0,u1,v1, r,g,b,a}
  function drawDecals(list, count) {
    if (!count) return;
    let k = 0;
    for (let i = 0; i < count && k < MAXD; i++) {
      const d = list[i]; if (!d || d.a <= 0.01) continue;
      const n = d.n, t = d.t, bx = n[1] * t[2] - n[2] * t[1], by = n[2] * t[0] - n[0] * t[2], bz = n[0] * t[1] - n[1] * t[0];
      const s = d.s, px = d.p[0] + n[0] * 0.004, py = d.p[1] + n[1] * 0.004, pz = d.p[2] + n[2] * 0.004;
      const C = [[-1, -1, d.u0, d.v1], [1, -1, d.u1, d.v1], [1, 1, d.u1, d.v0], [-1, 1, d.u0, d.v0]];
      for (let q = 0; q < 4; q++) {
        const su = C[q][0] * s, sv = C[q][1] * s * (d.sy || 1), o = (k * 4 + q) * 6, b = (k * 4 + q) * 24;
        dF32[o] = px + t[0] * su + bx * sv; dF32[o + 1] = py + t[1] * su + by * sv; dF32[o + 2] = pz + t[2] * su + bz * sv;
        dF32[o + 3] = C[q][2]; dF32[o + 4] = C[q][3];
        dU8[b + 20] = d.r * 255; dU8[b + 21] = d.g * 255; dU8[b + 22] = d.b * 255; dU8[b + 23] = clamp(d.a, 0, 1) * 255;
      }
      k++;
    }
    if (!k) return;
    use(P.decal);
    gl.bindVertexArray(dVAO); gl.bindBuffer(gl.ARRAY_BUFFER, dVB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, dU8, 0, k * 4 * 24);
    gl.enable(gl.BLEND); gl.blendFunc(gl.DST_COLOR, gl.ZERO); gl.depthMask(false);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -4);
    gl.drawElements(gl.TRIANGLES, k * 6, gl.UNSIGNED_SHORT, 0); stats.draws++;
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true); gl.disable(gl.BLEND);
  }

  // ------------------------------------------------ post processing
  // camera look when the map gives none: exposure key (mid grey), AgX contrast and saturation, white balance, bloom share
  const LOOK0 = { key: 0.17, con: 0.55, sat: 1.08, wb: [1, 1, 1], bloom: 0.04 };
  function full(pr) { use(pr); gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  // post: {lens, chroma, vignette, grain, mbx, mby, expComp, time, hurt, flash, desat, scope, bloom, dt}
  // post: {lens, chroma, vignette, grain, mbx, mby, expComp, time, hurt, flash, desat, scope, bloom, dt, look: {key, con, sat, wb, bloom}}
  function endMain(post) {
    gl.depthRange(0, 1);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    const aoK = T.ao ? aoShare() : 0;
    if (T.depT) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.fMain); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, T.fDep);
      gl.blitFramebuffer(0, 0, st.w, st.h, 0, 0, st.w, st.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    }
    if (T.ms) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.fMain); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, T.fScene);
      gl.blitFramebuffer(0, 0, st.w, st.h, 0, 0, st.w, st.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    }
    setTex('uTex', T.scene);
    // bloom
    const B = T.bloom;
    let src = T.scene, sw = st.w, sh = st.h;
    for (let i = 0; i < B.length; i++) {
      const b = B[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); gl.viewport(0, 0, b.w, b.h);
      setTex('uTex', src);
      const pr = i === 0 ? P.downFirst : P.down; use(pr);
      gl.uniform4f(pr.u.uPP, 1 / sw, 1 / sh, 0, caps.ldr ? 1 : TUNE.bloom.clamp);
      full(pr);
      src = b.t; sw = b.w; sh = b.h;
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = B.length - 1; i > 0; i--) {
      const s = B[i], d = B[i - 1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, d.f); gl.viewport(0, 0, d.w, d.h);
      setTex('uTex', s.t); use(P.up); gl.uniform4f(P.up.u.uPP, 1 / s.w, 1 / s.h, 1, 0); full(P.up);
    }
    gl.disable(gl.BLEND);
    // ambient occlusion at half size, then blurred across and down, keeping depth edges
    if (aoK > 0) {
      const A = T.ao, D = TUNE.ao;
      setTex('uDepth', T.depT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, A[0].f); gl.viewport(0, 0, A[0].w, A[0].h);
      let pr = use(P.ssao);
      gl.uniform4f(pr.u.uPj, PW[0], PW[1], PW[2], PW[3]);
      gl.uniform4f(pr.u.uPP, 1 / st.w, 1 / st.h, D.radius, D.intensity);
      gl.uniform4f(pr.u.uP2, TUNE.vmDepth, D.bias, 0, 0);
      full(pr);
      pr = use(P.aoBlur); gl.uniform4f(pr.u.uPj, PW[0], PW[1], PW[2], PW[3]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, A[1].f); setTex('uTex', A[0].t); gl.uniform4f(pr.u.uPP, 1 / A[0].w, 0, 0, 0); full(pr);
      gl.bindFramebuffer(gl.FRAMEBUFFER, A[0].f); setTex('uTex', A[1].t); gl.uniform4f(pr.u.uPP, 0, 1 / A[0].h, 0, 0); full(pr);
      setTex('uDepth', one);
    }
    const ti = tier(), body = clamp(post.body || 0, 0, 1);
    // light shafts at half size, blurred across and down keeping depth edges
    const volOn = T.vol && TUNE.vol.strength > 0;
    if (volOn) {
      const Vt = TUNE.vol, A = T.vol;
      setTex('uDepth', T.depT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, A[0].f); gl.viewport(0, 0, A[0].w, A[0].h);
      let pr = use(P.vol);
      gl.uniform4f(pr.u.uPj, PW[0], PW[1], PW[2], PW[3]);
      gl.uniform4f(pr.u.uPP, volSteps(), Vt.dist, Vt.dOut * (1 + FR[185] * 2), Vt.dIn);
      gl.uniform4f(pr.u.uP2, TUNE.vmDepth, Vt.g, Vt.strength * (post.volK === undefined ? 1 : post.volK), Vt.lamp * (1 + FR[185] * 2.5));
      full(pr);
      pr = use(P.vBlur); gl.uniform4f(pr.u.uPj, PW[0], PW[1], PW[2], PW[3]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, A[1].f); setTex('uTex', A[0].t); gl.uniform4f(pr.u.uPP, 1 / A[0].w, 0, 0, 0); full(pr);
      gl.bindFramebuffer(gl.FRAMEBUFFER, A[0].f); setTex('uTex', A[1].t); gl.uniform4f(pr.u.uPP, 0, 1 / A[0].h, 0, 0); full(pr);
      setTex('uDepth', one);
    }
    // reflections from the screen at half size
    if (T.ssr) {
      const S = TUNE.ssr, n = ssrSteps();
      // first step and growth so that n steps reach S.dist
      let g = 1.05; for (let i = 0; i < 30; i++) { const sum = 0.1 * (Math.pow(g, n) - 1) / (g - 1); g += sum < S.dist ? 0.02 : -0.01; }
      setTex('uDepth', T.depT); setTex('uTex', T.scene);
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.ssr.f); gl.viewport(0, 0, T.ssr.w, T.ssr.h);
      const pr = use(P.ssr);
      gl.uniform4f(pr.u.uPj, PW[0], PW[1], PW[2], PW[3]);
      gl.uniform4f(pr.u.uPP, n, S.dist, S.thick, TUNE.vmDepth);
      gl.uniform4f(pr.u.uP2, 0.1, g, 0, 0);
      full(pr);
      setTex('uDepth', one);
    }
    // exposure
    let lumT = null;
    if (T.lum) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.fLum); gl.viewport(0, 0, 64, 64);
      setTex('uTex', T.scene); full(P.lum);
      gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D, T.lum); gl.generateMipmap(gl.TEXTURE_2D);
      const prev = T.ad[T.adI], next = T.ad[1 - T.adI];
      gl.bindFramebuffer(gl.FRAMEBUFFER, next.f); gl.viewport(0, 0, 1, 1);
      setTex('uLum', T.lum); setTex('uTex', prev.t);
      const pr = use(P.adapt);
      const C = TUNE.cam, up = lerp(TUNE.adapt.up, C.meter[0], body), dn = lerp(TUNE.adapt.down, C.meter[1], body);
      const dt = post.dt || 0.016, ku = 1 - Math.exp(-dt * up), kd = 1 - Math.exp(-dt * dn);
      gl.uniform4f(pr.u.uPP, ku, 6, T.adFirst ? 1 : 0, kd);
      full(pr);
      T.adFirst = false; T.adI = 1 - T.adI; lumT = next.t;
    }
    // final composite to the canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, st.w, st.h);
    setTex('uTex', T.scene); setTex('uBloom', B[0].t); setTex('uAO', aoK > 0 ? T.ao[0].t : white);
    if (lumT) setTex('uLum', lumT);
    const pr = use(P.final), lk = post.look || LOOK0, wb = lk.wb || LOOK0.wb, C = TUNE.cam, bt = ti;
    if (T.depT) setTex('uDepth', T.depT);
    setTex('uVol', volOn ? T.vol[0].t : one); setTex('uSSR', T.ssr ? T.ssr.t : one);
    gl.uniform4f(pr.u.uP4, wb[0], wb[1], wb[2], (lk.key || LOOK0.key) * lerp(1, C.key, body));
    gl.uniform4f(pr.u.uP5, (lk.con !== undefined ? lk.con : LOOK0.con) + C.con * body, (lk.sat || LOOK0.sat) + C.sat * body, aoK * (lk.ao === undefined ? 1 : lk.ao), 1 / B.length);
    // the lens: the body cam's own barrel; the helmet cam's comes with the frame (post.lens); none through a scope
    const lens = post.scope ? 0 : lerp(post.lens, C.barrel, body);
    st.lensK = lens;
    gl.uniform4f(pr.u.uP0, lens, lerp(post.chroma, post.scope ? post.chroma : C.chroma, body), post.vignette, post.grain * lerp(1, C.noise[bt], body));
    gl.uniform4f(pr.u.uP1, 0, 0, caps.ldr ? 1 : post.expComp, post.time || 0);
    gl.uniform4f(pr.u.uP2, post.hurt || 0, post.flash || 0, post.desat || 0, post.scope || 0);
    if (pr.u.uS0) gl.uniform4f(pr.u.uS0, post.scopeX || 0, post.scopeY || 0, post.scopeT || 0, 0);
    gl.uniform4f(pr.u.uP3, st.w / st.h, (lk.bloom !== undefined ? lk.bloom : post.bloom) + C.bloom * body, caps.ldr ? -1 : (post.expMin || 0.35), caps.ldr ? -1 : (post.expMax || 4.5));
    // camera turn since the last frame (post.prevB: the last frame's basis) -> blur and rolling shutter
    const fdt = Math.max(post.dt || 0.016, 1 / 240), pb = post.prevB, blurK = post.blur === undefined ? 1 : post.blur;
    let blurS = 0, rsx = 0, rsy = 0;
    if (pb && blurK > 0) {
      const a = [cam.r, cam.u, [-cam.f[0], -cam.f[1], -cam.f[2]]], b = [pb.r, pb.u, [-pb.f[0], -pb.f[1], -pb.f[2]]];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) DR[j * 3 + i] = b[i][0] * a[j][0] + b[i][1] * a[j][1] + b[i][2] * a[j][2];
      // the image of the point in the centre a frame ago: its motion per second drives the rolling shutter
      const px = -DR[6], py = -DR[7], pz = -DR[8];
      if (pz < -0.2) {
        const vx = 0.5 - (px / -pz * PW[0] * 0.5 + 0.5), vy = 0.5 - (py / -pz * PW[1] * 0.5 + 0.5), rs = C.readout * body * blurK / fdt;
        rsx = -vx * rs; rsy = -vy * rs;
        blurS = (C.shutter * lerp(0.6, 1, body)) / fdt * blurK;
      }
    } else DR.set(I3);
    gl.uniformMatrix3fv(pr.u.uDR, false, DR);
    gl.uniform4f(pr.u.uPj, PW[0], PW[1], 0, 0);
    gl.uniform4f(pr.u.uC0, blurS, C.blurMax, C.taps[bt], T.depT ? 1 : 0);
    gl.uniform4f(pr.u.uC1, clamp(rsx, -0.03, 0.03), clamp(rsy, -0.03, 0.03), C.corner[bt] * body, C.cornerR);
    gl.uniform4f(pr.u.uC2, C.clip * body, C.lift * body, C.halation * body, C.dirt[bt] * body);
    gl.uniform4f(pr.u.uC3, C.sharpen[bt] * body, caps.ldr ? 0 : C.block[bt] * body * (1 + C.moveBlock * clamp(Math.acos(clamp((DR[0] + DR[4] + DR[8] - 1) / 2, -1, 1)) / fdt / 3, 0, 1)), lerp(0.35, C.chromaN, body), volOn ? 1 : 0);
    gl.uniform4f(pr.u.uC4, T.ssr ? 1 : 0, TUNE.vmDepth, 1 / st.w, 1 / st.h);
    // camera turn speed (from this frame's rotation against the last) for the encoder, and where the sun is in the frame
    const turn = Math.acos(clamp((DR[0] + DR[4] + DR[8] - 1) / 2, -1, 1)) / fdt;
    gl.uniform4f(pr.u.uC5, caps.ldr ? 0 : lerp(C.wdrHelmet, C.wdr[bt], body), clamp(turn / 3, 0, 1) * body, C.gainNoise * body, 0);
    const sx = FR[84], sy = FR[85], sz = FR[86], vz = -(sx * cam.f[0] + sy * cam.f[1] + sz * cam.f[2]);
    let fl = 0, fu = 0, fv = 0;
    if (!caps.ldr && T.depT && !post.scope && vz < -0.2 && sy > 0) {
      const vx = sx * cam.r[0] + sy * cam.r[1] + sz * cam.r[2], vy = sx * cam.u[0] + sy * cam.u[1] + sz * cam.u[2];
      fu = vx / -vz * PW[0] * 0.5 + 0.5; fv = vy / -vz * PW[1] * 0.5 + 0.5;
      fl = C.flare * lerp(0.5, 1, body) * clamp((sy - 0.02) / 0.1, 0, 1);
    }
    gl.uniform4f(pr.u.uFl, fu, fv, fl, 0);
    if (!lumT) setTex('uLum', one);
    full(pr);
    setTex('uDepth', one);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
  }
  const DR = new Float32Array(9), I3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  // Where a point the plain projection puts at (x, y) shows on screen through the lens (the final pass samples the scene at
  // c (1 + k |c|^2) / (1 + k rc^2), c centred and in units of the height; this inverts it). x, y and w, h in any pixel unit.
  function warp(x, y, w, h) {
    const k = st.lensK || 0; if (!k) return [x, y];
    const asp = w / h, px = (x / w - 0.5) * asp, py = 0.5 - y / h, pl = Math.hypot(px, py);
    if (pl < 1e-6) return [x, y];
    const s = pl * (1 + k * 0.25 * (asp * asp + 1));
    let r = s; for (let i = 0; i < 6; i++) r -= (r + k * r * r * r - s) / (1 + 3 * k * r * r);
    const m = r / pl;
    return [(px * m / asp + 0.5) * w, (0.5 - py * m) * h];
  }
  function readExposure() { // average log2 luminance of the last frame (for HUD/debug)
    if (!T.ad) return 0;
    const f = T.ad[1 - T.adI].f; gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    const px = new Float32Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px[0];
  }

  return {
    init, program, use, setHD, compile, tex2D, depthTex, fbo, rb, setTex, mesh, freeMesh, draw, resize, setCamera, viewmodelProj, boxVisible, sphereVisible,
    setEnv, setSkyEnv, setSkyBig, tier, TUNE, setTime, setFogStart, setWeather, setProbeGrid, setMisc, setLights, upload, setMSAA, shadowSetup, shadowBegin, shadowMesh, shadowSkin, shadowEnd, clearDyn,
    delTex, warp, beginMain, drawWorld, drawWater, drawObj, drawSkin, drawSky, beginViewmodel, spriteBegin, sprite, spriteFlush, drawDecals, endMain, full, readExposure,
    st, caps, stats, cam, P, UNIT, FR, SS, SD, T, tex, get gl() { return gl; }, get emptyVAO() { return emptyVAO; },
  };
})();
