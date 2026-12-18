// ---------- shared GLSL: frame block, noise, sky, fog, PBR, shadows, probes, tone mapping ----------
const SH = (() => {
  const head = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler3D;
precision highp sampler2DShadow;
`;
  // std140 block; every member is a vec4 or mat4 so the JS layout is a flat float array (offsets in floats below)
  const frame = `
layout(std140) uniform Frame {
  mat4 uVP;     // 0
  mat4 uView;   // 16
  mat4 uProj;   // 32
  mat4 uShSM;   // 48  static sun shadow: world -> [0,1]^3
  mat4 uShDM;   // 64  dynamic sun shadow around the camera
  vec4 uEye;    // 80  xyz eye, w time
  vec4 uSun;    // 84  xyz direction toward the sun, w star field brightness
  vec4 uSunC;   // 88  rgb sun (irradiance / pi), w static shadow texel (uv)
  vec4 uZen;    // 92  rgb zenith radiance, w dynamic shadow texel (uv)
  vec4 uHor;    // 96  rgb horizon radiance, w cloud cover
  vec4 uGnd;    // 100 rgb below-horizon radiance, w exposure (LDR path)
  vec4 uFogC;   // 104 rgb fog, w density
  vec4 uFogP;   // 108 x base height, y height falloff, z sun scatter, w max opacity
  vec4 uPrO;    // 112 probe grid origin, w cell size
  vec4 uPrN;    // 116 probe grid size, w = 1 when rendering without float targets (tone map in place)
  vec4 uLt[16]; // 120 eight point lights: (pos, radius) then (rgb, 0)
  vec4 uMisc;   // 184 x light count, y wetness, z ambient boost, w bodycam lens amount
  vec4 uSkyP;   // 188 x 1: the map's sky picture lights the scene (uEnv), y: env lod bias, z 1: the sharp sky is loaded (uSkyB), w: rain (rings on wet ground)
  vec4 uAtm;    // 192 x: how much fog takes the sky's colour at the horizon (0..1), y: that colour's scale, z: fog-free distance (indoors), w: -
};
`;
  const FRAME_FLOATS = 196;
  const common = `
const float PI = 3.14159265;
float sat(float x) { return clamp(x, 0.0, 1.0); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 aces(vec3 x) {
  const mat3 mi = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 mo = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  vec3 v = mi * x; vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(mo * (a / b), 0.0, 1.0);
}
// AgX (Troy Sobotka's display transform; polynomial fit after Benjamin Wrensch): a camera-like curve with a long toe and
// shoulder that also bleaches very bright colours toward white, as film and sensors do. con: an S-curve around mid grey
// (0: AgX's own soft look, 0.5 to 0.8: the contrast of a camera's picture profile), satu: colour. Returns linear display light.
vec3 agx(vec3 x, float con, float satu) {
  const mat3 m = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 mi = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  const float lo = -12.47393, hi = 4.026069;
  vec3 v = clamp((log2(max(m * x, vec3(1e-10))) - lo) / (hi - lo), 0.0, 1.0);
  vec3 v2 = v * v, v4 = v2 * v2;
  v = 15.5 * v4 * v2 - 40.14 * v4 * v + 31.96 * v4 - 6.868 * v2 * v + 0.4298 * v2 + 0.1191 * v - 0.00232;
  v = clamp(v, 0.0, 1.0);
  v = clamp(v + con * (v - 0.5) * v * (1.0 - v) * 4.0, 0.0, 1.0);
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  v = l + satu * (v - l);
  return pow(clamp(mi * v, 0.0, 1.0), vec3(2.2));
}
vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
`;
  // Sky: a picture of a real sky (Poly Haven HDRI, tools/sky) when the map has one, or the analytic gradient.
  // uEnv is a small copy of the upper hemisphere with mip levels: it lights the map (bake, reflections, fog colour).
  // Mapping: u = azimuth (atan(x, -z)) / 2 pi + 0.5, v = 0 at the zenith, 1 at the horizon.
  const sky = `
uniform sampler2D uEnv;
vec2 envUV(vec3 d) { return vec2(atan(d.x, -d.z) * 0.15915494 + 0.5, 1.0 - asin(clamp(d.y, 0.0, 1.0)) * 0.63661977); }
vec3 skyEnv(vec3 d, float lod) { return textureLod(uEnv, envUV(d), lod + uSkyP.y).rgb; }
vec3 skyAnalytic(vec3 d) {
  float y = d.y;
  float hz = pow(1.0 - clamp(y, 0.0, 1.0), 5.0);
  vec3 c = mix(uZen.rgb, uHor.rgb, hz);
  float mu = max(dot(d, uSun.xyz), 0.0);
  c += uSunC.rgb * (0.05 * pow(mu, 5.0) + 0.35 * pow(mu, 48.0)) * 0.4;
  if (y < 0.0) c = mix(uHor.rgb * 0.9, uGnd.rgb, clamp(-y * 3.5, 0.0, 1.0));
  return c;
}
// sky radiance without the sun's disc (the sun is a separate light); lod blurs the picture
vec3 skyL(vec3 d, float lod) {
  if (uSkyP.x < 0.5) return skyAnalytic(d);
  vec3 c = skyEnv(d, lod);
  if (d.y < 0.0) c = mix(c * 0.9, uGnd.rgb, clamp(-d.y * 3.5, 0.0, 1.0));
  return c;
}
// for light gathering (bake, probes, path tracing): blurred to the scale of the gather directions
vec3 skyRad(vec3 d) { return skyL(d, 2.5); }
`;
  const fog = `
// height fog with aerial perspective: distant things fade toward the colour of the sky's horizon in their direction
vec3 fogApply(vec3 col, vec3 p) {
  vec3 v = p - uEye.xyz; float dist = length(v);
  float k = uFogP.y, h0 = uEye.y - uFogP.x, dy = v.y;
  float hf = abs(k * dy) > 1e-3 ? (1.0 - exp(-k * dy)) / (k * dy) : 1.0;
  float amt = uFogC.w * exp(-k * h0) * max(dist - uAtm.z, 0.0) * hf;
  float f = min(1.0 - exp(-amt), uFogP.w);
  vec3 dir = v / max(dist, 1e-3);
  float sa = pow(max(dot(dir, uSun.xyz), 0.0), 8.0);
  vec3 fc = uFogC.rgb;
  if (uAtm.x > 0.0 && uSkyP.x > 0.5) fc = mix(fc, skyEnv(normalize(vec3(dir.x, 0.04 + max(dir.y, 0.0) * 0.6, dir.z)), 2.5) * uAtm.y, uAtm.x);
  return mix(col, fc + uSunC.rgb * sa * uFogP.z, f);
}
`;
  const pbr = `
float D_GGX(float NoH, float a) { float a2 = a * a; float d = NoH * NoH * (a2 - 1.0) + 1.0; return a2 / (PI * d * d + 1e-7); }
float V_Smith(float NoV, float NoL, float a) {
  float a2 = a * a;
  float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2), gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}
// specular anti-aliasing: where the normal changes faster than a pixel can show, widen the highlight instead of letting it
// sparkle (Kaplanyan and Hoffman's normal-variance filter, as in Filament)
float specAA(vec3 N, float rough) {
  vec3 du = dFdx(N), dv = dFdy(N);
  float a = rough * rough + min(0.5 * (dot(du, du) + dot(dv, dv)), 0.18);
  return sqrt(min(a, 1.0));
}
vec3 F_Schlick(vec3 f0, float VoH) { float f = pow(1.0 - VoH, 5.0); return f0 + (1.0 - f0) * f; }
// direct light, lc = irradiance / pi
vec3 brdfL(vec3 N, vec3 V, vec3 L, vec3 dc, vec3 f0, float rough, vec3 lc) {
  float NoL = dot(N, L); if (NoL <= 0.0) return vec3(0.0);
  vec3 H = normalize(L + V); float NoV = max(dot(N, V), 1e-3), NoH = max(dot(N, H), 0.0), VoH = max(dot(V, H), 0.0);
  float a = max(rough * rough, 0.002);
  vec3 F = F_Schlick(f0, VoH);
  vec3 spec = D_GGX(NoH, a) * V_Smith(NoV, NoL, a) * F * PI;
  return (dc * (1.0 - F) + spec) * lc * NoL;
}
vec3 envBRDF(vec3 f0, float rough, float NoV) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022), c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = rough * c0 + c1; float a004 = min(r.x * r.x, exp2(-9.28 * NoV)) * r.x + r.y;
  vec2 AB = vec2(-1.04, 1.04) * a004 + r.zw; return f0 * AB.x + AB.y;
}
// sky seen in a reflection: the picture's mip levels stand in for the blur of rough surfaces
vec3 envSky(vec3 R, float rough) {
  vec3 r = R; r.y = max(r.y, -0.2); r = normalize(r);
  if (uSkyP.x > 0.5) return skyL(r, rough * 6.0);
  vec3 avg = mix(uZen.rgb, uHor.rgb, 0.55) * 0.95;
  return mix(skyAnalytic(r), avg, rough * rough);
}
`;
  const shadow = `
uniform sampler2DShadow uShS;
uniform sampler2DShadow uShD;
float pcf4(sampler2DShadow m, vec3 c, float tx) {
  float o = tx * 0.75;
  return 0.25 * (texture(m, vec3(c.xy + vec2(-o, -o), c.z)) + texture(m, vec3(c.xy + vec2(o, -o), c.z)) +
                 texture(m, vec3(c.xy + vec2(-o, o), c.z)) + texture(m, vec3(c.xy + vec2(o, o), c.z)));
}
float sunShadow(vec3 p, vec3 n) {
  float nl = dot(n, uSun.xyz);
  if (nl < -0.05) return 0.0;
  vec3 q = p + n * (0.025 + 0.05 * (1.0 - abs(nl)));
  vec3 s = (uShSM * vec4(q, 1.0)).xyz;
  float v = 1.0;
  if (s.x > 0.0 && s.x < 1.0 && s.y > 0.0 && s.y < 1.0 && s.z < 1.0) v = pcf4(uShS, s - vec3(0.0, 0.0, 0.0006), uSunC.w);
  vec3 d = (uShDM * vec4(q, 1.0)).xyz;
  if (d.x > 0.01 && d.x < 0.99 && d.y > 0.01 && d.y < 0.99 && d.z < 1.0) v = min(v, pcf4(uShD, d - vec3(0.0, 0.0, 0.0008), uZen.w));
  return v;
}
`;
  const probe = `
uniform sampler3D uPr0;
uniform sampler3D uPr1;
uniform sampler3D uPr2;
vec3 probeIrr(vec3 p, vec3 n) {
  vec3 tc = ((p - uPrO.xyz) / uPrO.w + 0.5) / uPrN.xyz;
  vec4 a = texture(uPr0, tc), b = texture(uPr1, tc), c = texture(uPr2, tc);
  vec3 L1x = vec3(a.a, b.r, b.g), L1y = vec3(b.b, b.a, c.r), L1z = c.gba;
  return max(a.rgb * 0.282095 + 0.325735 * (L1x * n.x + L1y * n.y + L1z * n.z), vec3(0.0));
}
float probeVis(vec3 p) { // rough sky openness from the probe's L0 term
  vec3 tc = ((p - uPrO.xyz) / uPrO.w + 0.5) / uPrN.xyz;
  return sat(luma(texture(uPr0, tc).rgb) * 0.282095 / max(luma(mix(uZen.rgb, uHor.rgb, 0.5)), 1e-3));
}
`;
  const lights = `
vec3 pointLights(vec3 P, vec3 N, vec3 V, vec3 dc, vec3 f0, float rough) {
  vec3 acc = vec3(0.0); int n = int(uMisc.x);
  for (int i = 0; i < 8; i++) {
    if (i >= n) break;
    vec4 lp = uLt[i * 2]; vec4 lc = uLt[i * 2 + 1];
    vec3 d = lp.xyz - P; float dd = dot(d, d), r2 = lp.w * lp.w;
    if (dd > r2) continue;
    float at = 1.0 - dd / r2; at = at * at / (1.0 + dd * 1.5);
    if (lc.w > 0.5) { acc += brdfL(N, V, d * inversesqrt(dd + 1e-4), vec3(0.0), f0, max(rough, 0.05), lc.rgb * at); continue; }
    acc += brdfL(N, V, d * inversesqrt(dd + 1e-4), dc, f0, max(rough, 0.25), lc.rgb * at);
  }
  return acc;
}
`;
  // final in-shader tone map when float render targets are missing (uPrN.w = 1)
  const out = `
vec4 finalOut(vec3 c) {
  if (uPrN.w > 0.5) c = toSRGB(agx(c * uGnd.w, 0.55, 1.1));
  return vec4(c, 0.0); // alpha: the share a screen-space reflection replaces (0 except on water and wet ground)
}
`;
  return { head, frame, FRAME_FLOATS, common, sky, fog, pbr, shadow, probe, lights, out };
})();
