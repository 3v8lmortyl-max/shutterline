// ---------- GPU material synthesis: tileable PBR layers, sprite and decal atlases, painted signs ----------
const TG = (() => {
  // name, tile (metres per repeat), normal strength, recipe (GLSL body writing Mat m from uv in [0,1))
  const LIB = `
struct Mat { vec3 alb; float h; float r; float m; float ao; float op; };
uint ih(uint x) { x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u; return x; }
float hf(ivec2 p, int s) { uint h = ih(uint(p.x) + ih(uint(p.y) + ih(uint(s) + 0x9e3779b9u))); return float(h >> 8u) / 16777216.0; }
float hf1(float x, int s) { return hf(ivec2(int(x) + 4096, 7), s); }
ivec2 wrapi(ivec2 c, ivec2 per) { return (c + per * 64) % per; }
float vn(vec2 p, ivec2 per, int s) {
  vec2 i = floor(p), f = p - i; ivec2 c = ivec2(i); vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hf(wrapi(c, per), s), b = hf(wrapi(c + ivec2(1, 0), per), s), d = hf(wrapi(c + ivec2(0, 1), per), s), e = hf(wrapi(c + ivec2(1, 1), per), s);
  return mix(mix(a, b, u.x), mix(d, e, u.x), u.y);
}
vec2 g2(ivec2 c, int s) { float a = hf(c, s) * 6.2831853; return vec2(cos(a), sin(a)); }
float gn(vec2 p, ivec2 per, int s) {
  vec2 i = floor(p), f = p - i; ivec2 c = ivec2(i); vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(g2(wrapi(c, per), s), f), b = dot(g2(wrapi(c + ivec2(1, 0), per), s), f - vec2(1.0, 0.0));
  float d = dot(g2(wrapi(c + ivec2(0, 1), per), s), f - vec2(0.0, 1.0)), e = dot(g2(wrapi(c + ivec2(1, 1), per), s), f - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(d, e, u.x), u.y) * 1.414;
}
// fractal noise, tileable on [0,1) when f0 is a whole number per axis; result roughly in [-0.6, 0.6]
float fbm(vec2 uv, vec2 f0, int oct, int s, float gain) {
  float sum = 0.0, amp = 1.0, n = 0.0; vec2 f = f0;
  for (int i = 0; i < 10; i++) { if (i >= oct) break; sum += amp * gn(uv * f, ivec2(f), s + i * 17); n += amp; amp *= gain; f *= 2.0; }
  return sum / n;
}
float fbv(vec2 uv, vec2 f0, int oct, int s) { // value-noise fbm in [0,1]
  float sum = 0.0, amp = 1.0, n = 0.0; vec2 f = f0;
  for (int i = 0; i < 10; i++) { if (i >= oct) break; sum += amp * vn(uv * f, ivec2(f), s + i * 13); n += amp; amp *= 0.5; f *= 2.0; }
  return sum / n;
}
// cellular noise: x = F1, y = F2, z = cell id
vec3 vor(vec2 uv, vec2 n, int s, float jit) {
  vec2 p = uv * n; vec2 i = floor(p), f = p - i; ivec2 per = ivec2(n);
  float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 c = wrapi(ivec2(i) + ivec2(x, y), per);
    vec2 o = vec2(hf(c, s), hf(c, s + 101)) * jit + (1.0 - jit) * 0.5;
    vec2 r = vec2(float(x), float(y)) + o - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = hf(c, s + 202); } else if (d < d2) d2 = d;
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
float lineD(float x, float n) { return abs(fract(x * n + 0.5) - 0.5) / n; } // distance to the nearest of n lines across [0,1)
float edgeD(vec2 uv) { return min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)); }
float sq(float x) { return x * x; }
vec3 lum3(vec3 c, float k) { return c * k; }
`;
  // recipes ------------------------------------------------------------------
  const R = {};
  R.concrete = `
  float n1 = fbm(uv, vec2(3.0), 6, 1, 0.55), n2 = fbm(uv, vec2(22.0), 4, 2, 0.5), n3 = gn(uv * 180.0, ivec2(180), 3);
  vec3 ag = vor(uv, vec2(96.0), 4, 1.0);
  float spk = smoothstep(0.22, 0.06, ag.x) * step(0.55, ag.z);
  float stain = smoothstep(0.05, 0.35, fbm(uv + 0.37, vec2(4.0), 5, 5, 0.6));
  vec3 base = vec3(0.36, 0.35, 0.33) * (1.0 + n1 * 0.32 + n2 * 0.12);
  base = mix(base, vec3(0.46, 0.45, 0.42), spk * 0.6);
  base = mix(base, base * vec3(0.78, 0.74, 0.68), stain * 0.55);
  vec2 w = uv + vec2(fbm(uv, vec2(5.0), 3, 7, 0.5), fbm(uv, vec2(5.0), 3, 8, 0.5)) * 0.05;
  vec3 cr = vor(w, vec2(5.0), 8, 1.0);
  float crack = smoothstep(0.03, 0.0, cr.y - cr.x) * smoothstep(0.0, 0.25, fbm(uv, vec2(3.0), 3, 9, 0.5) + 0.08);
  float joint = smoothstep(0.0045, 0.0015, edgeD(uv));
  m.alb = base * (1.0 - crack * 0.5) * (1.0 - joint * 0.55);
  m.h = 0.5 + n2 * 0.1 + n3 * 0.05 - crack * 0.3 - joint * 0.4 + spk * 0.04;
  m.r = clamp(0.84 + n1 * 0.08 - stain * 0.12, 0.45, 0.97);
  m.ao = 1.0 - crack * 0.35 - joint * 0.45;`;
  R.concreteWall = `
  float n1 = fbm(uv, vec2(4.0), 6, 11, 0.55), n2 = fbm(uv, vec2(26.0), 4, 12, 0.5);
  float pores = smoothstep(0.08, 0.02, vor(uv, vec2(70.0), 13, 1.0).x) * step(0.7, hf(ivec2(uv * 70.0), 14));
  float seam = min(lineD(uv.x, 2.0), lineD(uv.y, 4.0));
  float sm = smoothstep(0.004, 0.0015, seam);
  vec2 tq = fract(uv * vec2(4.0, 4.0)) - vec2(0.5, 0.5);
  float tie = smoothstep(0.018, 0.012, length(tq * vec2(0.75, 0.75)));
  float streak = smoothstep(0.0, 0.5, fbm(uv, vec2(36.0, 2.0), 4, 15, 0.5) + 0.12);
  float efflo = smoothstep(0.15, 0.45, fbm(uv + 0.2, vec2(3.0), 5, 16, 0.6)) * 0.5;
  vec3 base = vec3(0.40, 0.39, 0.37) * (1.0 + n1 * 0.28 + n2 * 0.1);
  base = mix(base, base * vec3(0.72, 0.70, 0.66), streak * 0.5);
  base = mix(base, vec3(0.62, 0.62, 0.6), efflo * (0.4 + streak * 0.3));
  m.alb = base * (1.0 - sm * 0.35) * (1.0 - tie * 0.7) * (1.0 - pores * 0.3);
  m.h = 0.55 + n2 * 0.12 - sm * 0.25 - tie * 0.5 - pores * 0.15;
  m.r = 0.88 - efflo * 0.1;
  m.ao = 1.0 - tie * 0.6 - sm * 0.3;`;
  R.asphalt = `
  float n1 = fbm(uv, vec2(3.0), 5, 21, 0.55);
  vec3 st = vor(uv, vec2(150.0), 22, 1.0);
  float stone = smoothstep(0.42, 0.22, st.x);
  vec3 base = vec3(0.062, 0.062, 0.064) * (1.0 + n1 * 0.4);
  base = mix(base, vec3(0.16, 0.155, 0.15) * (0.6 + st.z * 0.8), stone * 0.75);
  float wear = smoothstep(0.0, 0.4, fbm(uv + 0.5, vec2(2.0), 4, 23, 0.6) + 0.1);
  base = mix(base, base * 1.6 + 0.02, wear * 0.45);
  vec2 w = uv + vec2(fbm(uv, vec2(6.0), 3, 24, 0.5), fbm(uv, vec2(6.0), 3, 25, 0.5)) * 0.06;
  vec3 cr = vor(w, vec2(4.0), 26, 1.0);
  float crack = smoothstep(0.022, 0.0, cr.y - cr.x) * smoothstep(-0.05, 0.2, fbm(uv, vec2(2.0), 3, 27, 0.5));
  float oil = smoothstep(0.25, 0.45, fbm(uv + 0.11, vec2(5.0), 4, 28, 0.55)) * 0.6;
  m.alb = base * (1.0 - crack * 0.7) * (1.0 - oil * 0.45);
  m.h = 0.45 + stone * 0.3 * st.z - crack * 0.4;
  m.r = clamp(0.9 - oil * 0.35 - wear * 0.05, 0.3, 0.97);
  m.ao = 1.0 - crack * 0.5 - (1.0 - stone) * 0.15;`;
  R.brick = `
  vec2 g = uv * vec2(8.0, 24.0);
  float row = floor(g.y);
  g.x += mod(row, 2.0) * 0.5;
  vec2 id = floor(g), f = fract(g);
  ivec2 bi = ivec2(int(mod(id.x, 8.0)), int(mod(id.y, 24.0)));
  float hb = hf(bi, 31), hb2 = hf(bi, 32);
  float jit = fbm(uv, vec2(40.0), 3, 33, 0.5) * 0.004;
  float e = min(min(f.x, 1.0 - f.x) * 0.24, min(f.y, 1.0 - f.y) * 0.08) + jit;
  float mortar = smoothstep(0.0072, 0.0052, e);
  float tex = fbm(uv, vec2(24.0), 4, 34, 0.55);
  vec3 bc = mix(vec3(0.30, 0.105, 0.06), vec3(0.42, 0.19, 0.11), hb) * (0.8 + 0.35 * hb2);
  bc = mix(bc, vec3(0.16, 0.08, 0.06), step(0.9, hb2) * 0.6);
  bc *= 1.0 + tex * 0.35;
  float chip = smoothstep(0.1, 0.25, fbm(uv, vec2(18.0), 4, 35, 0.6)) * smoothstep(0.03, 0.0, e - 0.006);
  vec3 mc = vec3(0.44, 0.42, 0.39) * (0.85 + fbm(uv, vec2(60.0), 3, 36, 0.5) * 0.3);
  float grime = smoothstep(-0.1, 0.4, fbm(uv, vec2(2.0, 3.0), 4, 37, 0.6));
  m.alb = mix(bc, mc, mortar) * (1.0 - chip * 0.25) * mix(1.0, 0.72, grime * 0.6);
  m.h = mix(0.62 + tex * 0.08 - chip * 0.2, 0.3, mortar);
  m.r = mix(0.86, 0.93, mortar);
  m.ao = mix(1.0, 0.55, mortar);`;
  R.plaster = `
  float n1 = fbm(uv, vec2(3.0), 5, 41, 0.55), n2 = fbm(uv, vec2(40.0), 3, 42, 0.5);
  float chips = smoothstep(0.2, 0.24, fbm(uv + 0.13, vec2(5.0), 6, 43, 0.62));
  float grime = smoothstep(-0.2, 0.5, fbm(uv, vec2(3.0, 6.0), 5, 44, 0.6));
  vec3 cr = vor(uv + fbm(uv, vec2(8.0), 3, 45, 0.5) * 0.04, vec2(6.0), 46, 1.0);
  float crack = smoothstep(0.012, 0.0, cr.y - cr.x) * step(0.55, hf(ivec2(int(cr.z * 97.0), 3), 47));
  vec3 paint = vec3(0.70, 0.70, 0.66) * (1.0 + n1 * 0.08 + n2 * 0.04);
  vec3 bare = vec3(0.42, 0.40, 0.37) * (1.0 + n2 * 0.2);
  m.alb = mix(paint, bare, chips) * mix(1.0, 0.75, grime * 0.5) * (1.0 - crack * 0.5);
  m.h = 0.6 + n2 * 0.03 - chips * 0.12 - crack * 0.2;
  m.r = mix(0.72, 0.9, chips);
  m.ao = 1.0 - crack * 0.4 - chips * 0.1;`;
  R.corrugated = `
  float x = uv.x * 16.0;
  float prof = smoothstep(0.1, 0.4, abs(fract(x) - 0.5) * 2.0);
  float bolts = smoothstep(0.035, 0.02, length(vec2((fract(x) - 0.5) / 16.0, (fract(uv.y * 2.0 + 0.04) - 0.5) / 2.0) * vec2(1.0, 1.0)));
  float rustM = smoothstep(0.05, 0.4, fbm(uv, vec2(24.0, 2.0), 5, 51, 0.6) + fbm(uv, vec2(3.0), 3, 52, 0.5) * 0.8);
  float streak = smoothstep(0.0, 0.6, fbm(uv, vec2(48.0, 3.0), 3, 53, 0.5));
  vec3 paint = vec3(0.56, 0.58, 0.56) * (1.0 + fbm(uv, vec2(8.0), 4, 54, 0.5) * 0.12);
  vec3 rust = mix(vec3(0.20, 0.075, 0.03), vec3(0.32, 0.14, 0.06), streak);
  m.alb = mix(paint, rust, rustM * 0.8) * (1.0 - streak * 0.18);
  m.h = prof * 0.7 + 0.15 + bolts * 0.15 - rustM * 0.03;
  m.r = mix(0.5, 0.9, rustM);
  m.m = mix(0.2, 0.05, rustM);
  m.ao = 0.75 + prof * 0.25;`;
  R.rust = `
  float n1 = fbm(uv, vec2(4.0), 6, 61, 0.6), n2 = fbm(uv, vec2(30.0), 4, 62, 0.55);
  vec3 pit = vor(uv, vec2(60.0), 63, 1.0);
  float pits = smoothstep(0.25, 0.05, pit.x) * step(0.6, pit.z);
  float paint = smoothstep(0.15, 0.2, fbm(uv + 0.31, vec2(5.0), 5, 64, 0.6));
  vec3 rc = mix(vec3(0.17, 0.06, 0.025), vec3(0.36, 0.16, 0.06), n1 * 1.2 + 0.5) * (1.0 + n2 * 0.3);
  vec3 pc = vec3(0.22, 0.28, 0.30) * (1.0 + n2 * 0.15);
  m.alb = mix(rc, pc, paint) * (1.0 - pits * 0.4);
  m.h = 0.5 + n2 * 0.15 + paint * 0.12 - pits * 0.2;
  m.r = mix(0.92, 0.6, paint);
  m.m = mix(0.25, 0.1, paint);
  m.ao = 1.0 - pits * 0.3;`;
  R.paint = `
  float n1 = fbm(uv, vec2(4.0), 5, 71, 0.55), n2 = fbm(uv, vec2(36.0), 3, 72, 0.5);
  float chip = smoothstep(0.31, 0.34, fbm(uv + 0.2, vec2(6.0), 6, 73, 0.62));
  float scr = smoothstep(0.003, 0.0, abs(fbm(uv, vec2(2.0, 60.0), 3, 74, 0.5))) * smoothstep(0.1, 0.3, fbm(uv, vec2(3.0), 3, 75, 0.5));
  float dirt = smoothstep(-0.1, 0.45, fbm(uv, vec2(3.0, 5.0), 5, 76, 0.6));
  vec3 pc = vec3(0.62, 0.62, 0.60) * (1.0 + n1 * 0.08);
  vec3 mc = vec3(0.30, 0.29, 0.28);
  float bare = max(chip, scr * 0.8);
  m.alb = mix(pc, mc, bare) * mix(1.0, 0.68, dirt * 0.55);
  m.h = 0.6 + n2 * 0.02 - chip * 0.1 - scr * 0.05;
  m.r = mix(0.48 + dirt * 0.25, 0.42, bare);
  m.m = bare * 0.9;
  m.ao = 1.0 - chip * 0.15;`;
  R.grate = `
  float bx = lineD(uv.x, 24.0), by = lineD(uv.y, 8.0);
  float bar = smoothstep(0.0033, 0.0026, bx);
  float cross = smoothstep(0.0028, 0.0018, by + sin(uv.x * 6.2831853 * 72.0) * 0.0004);
  float n = fbm(uv, vec2(10.0), 3, 81, 0.5);
  m.op = max(bar, cross);
  m.alb = vec3(0.42, 0.42, 0.40) * (1.0 + n * 0.2) * mix(1.0, 0.8, cross * (1.0 - bar));
  m.h = bar * 0.9 + cross * (1.0 - bar) * 0.65;
  m.r = 0.5 + n * 0.2; m.m = 0.85;
  m.ao = 1.0 - cross * (1.0 - bar) * 0.25;`;
  R.tread = `
  vec2 p = uv * 10.0; vec2 c = floor(p); vec2 f = fract(p) - 0.5;
  float flip = mod(c.x + c.y, 2.0);
  vec2 q = flip > 0.5 ? vec2(f.x + f.y, f.x - f.y) : vec2(f.x - f.y, f.x + f.y);
  q *= 0.7071;
  float d = length(vec2(q.x / 0.3, q.y / 0.065));
  float b = smoothstep(1.0, 0.65, d);
  float n = fbm(uv, vec2(6.0), 5, 91, 0.6), dirt = smoothstep(0.0, 0.45, fbm(uv + 0.3, vec2(4.0), 4, 92, 0.6));
  vec3 base = vec3(0.36, 0.36, 0.35) * (1.0 + n * 0.25);
  m.alb = mix(base * mix(1.0, 0.55, dirt), base * 1.25, b * 0.8);
  m.h = 0.3 + b * 0.55;
  m.r = mix(0.55 + dirt * 0.3, 0.32, b);
  m.m = mix(0.75, 0.95, b) * (1.0 - dirt * 0.4);
  m.ao = 0.85 + b * 0.15;`;
  R.galv = `
  vec3 c = vor(uv, vec2(18.0), 101, 1.0);
  float n = fbm(uv, vec2(5.0), 5, 102, 0.55), wr = smoothstep(0.18, 0.4, fbm(uv + 0.6, vec2(4.0), 5, 103, 0.6));
  vec3 base = vec3(0.56, 0.57, 0.56) * (0.9 + c.z * 0.18) * (1.0 + n * 0.1);
  m.alb = mix(base, vec3(0.7, 0.7, 0.66), wr * 0.6);
  m.h = 0.5 + n * 0.04 + c.z * 0.02;
  m.r = mix(0.36 + c.z * 0.12, 0.75, wr);
  m.m = mix(0.95, 0.4, wr);`;
  R.wood = `
  float bv = uv.y * 10.0; float bi = floor(bv), bf = fract(bv);
  float hb = hf(ivec2(int(mod(bi, 10.0)), 3), 111);
  float gap = smoothstep(0.06, 0.0, min(bf, 1.0 - bf));
  float jx = fract(uv.x + hb * 0.7);
  float butt = smoothstep(0.004, 0.0, min(jx, 1.0 - jx)) * step(0.4, hb);
  float g = fbm(vec2(uv.x + hb, uv.y), vec2(2.0, 70.0), 5, 112, 0.55);
  float rings = 0.5 + 0.5 * sin((bf * 3.0 + g * 6.0 + hb * 9.0) * 6.2831853);
  float weather = smoothstep(-0.2, 0.4, fbm(uv, vec2(3.0, 8.0), 4, 113, 0.6));
  vec3 wc = mix(vec3(0.30, 0.20, 0.12), vec3(0.42, 0.30, 0.18), rings * 0.6 + hb * 0.4);
  wc = mix(wc, vec3(0.36, 0.34, 0.31), weather * 0.6);
  float nail = smoothstep(0.012, 0.006, length(vec2((fract(uv.x * 2.0 + hb) - 0.5) * 0.5, (bf - 0.5) * 0.1)));
  m.alb = wc * (1.0 - gap * 0.8) * (1.0 - butt * 0.7) * (1.0 - nail * 0.6);
  m.h = 0.55 + g * 0.12 + rings * 0.04 - gap * 0.5 - butt * 0.3;
  m.r = 0.8 + weather * 0.1;
  m.ao = 1.0 - gap * 0.7;`;
  R.plywood = `
  vec2 w = uv + vec2(fbm(uv, vec2(2.0, 3.0), 4, 121, 0.55) * 0.12, 0.0);
  float g = fbm(w, vec2(1.0, 9.0), 5, 122, 0.55);
  float bands = 0.5 + 0.5 * sin((w.y * 9.0 + g * 5.0) * 6.2831853);
  float knot = smoothstep(0.08, 0.02, vor(uv, vec2(3.0), 123, 1.0).x) * step(0.75, vor(uv, vec2(3.0), 123, 1.0).z);
  float weather = smoothstep(-0.1, 0.5, fbm(uv, vec2(3.0), 4, 124, 0.6));
  vec3 c = mix(vec3(0.46, 0.33, 0.19), vec3(0.58, 0.45, 0.28), bands);
  c = mix(c, vec3(0.30, 0.20, 0.11), knot);
  c = mix(c, vec3(0.4, 0.37, 0.32), weather * 0.45);
  m.alb = c; m.h = 0.5 + g * 0.08 + bands * 0.02 - knot * 0.05; m.r = 0.78 + weather * 0.1;`;
  R.salt = `
  float n1 = fbm(uv, vec2(3.0), 6, 131, 0.6), n2 = fbm(uv, vec2(20.0), 4, 132, 0.55);
  vec3 cr = vor(uv, vec2(70.0), 133, 1.0);
  float facet = cr.y - cr.x;
  float dirt = smoothstep(0.05, 0.45, fbm(uv + 0.5, vec2(3.0), 5, 134, 0.6));
  vec3 c = vec3(0.80, 0.80, 0.77) * (0.92 + cr.z * 0.1);
  c = mix(c, vec3(0.55, 0.52, 0.47), dirt * 0.55);
  m.alb = c * (1.0 + n2 * 0.06);
  m.h = 0.5 + n1 * 0.35 + n2 * 0.12 + facet * 0.12;
  m.r = mix(0.62, 0.28, step(0.82, cr.z)) + dirt * 0.15;
  m.ao = 0.9 + facet * 0.1;`;
  R.gravel = `
  vec2 w = uv + vec2(fbm(uv, vec2(8.0), 2, 141, 0.5)) * 0.02;
  vec3 c = vor(w, vec2(22.0), 142, 1.0);
  float st = smoothstep(0.62, 0.25, c.x);
  vec3 sc = mix(vec3(0.24, 0.22, 0.2), vec3(0.42, 0.38, 0.33), c.z) * (0.75 + hf(ivec2(int(c.z * 999.0), 1), 143) * 0.5);
  vec3 soil = vec3(0.17, 0.14, 0.11) * (1.0 + fbm(uv, vec2(40.0), 3, 144, 0.5) * 0.4);
  vec3 fines = vor(uv, vec2(90.0), 145, 1.0);
  m.alb = mix(soil, sc, st) * (1.0 - smoothstep(0.3, 0.1, fines.x) * 0.15);
  m.h = st * (1.0 - c.x * c.x) * 0.8 + 0.1;
  m.r = 0.86; m.ao = 0.6 + st * 0.4;`;
  R.water = `
  float h = fbm(uv, vec2(5.0), 5, 151, 0.55) * 0.6 + fbm(uv, vec2(17.0), 3, 152, 0.5) * 0.25;
  m.alb = vec3(0.05, 0.07, 0.07); m.h = 0.5 + h; m.r = 0.05;`;
  R.tile = `
  vec2 g = uv * 4.0; vec2 id = floor(g), f = fract(g);
  ivec2 ti = ivec2(int(mod(id.x, 4.0)), int(mod(id.y, 4.0)));
  float h1 = hf(ti, 161);
  float grout = smoothstep(0.03, 0.018, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
  float n = fbm(uv, vec2(16.0), 4, 162, 0.5);
  float cracked = step(0.88, h1) * smoothstep(0.02, 0.0, abs(f.x - f.y * 0.7 - 0.15 + n * 0.1));
  float dirt = smoothstep(0.0, 0.45, fbm(uv, vec2(3.0), 4, 163, 0.6));
  vec3 tc = vec3(0.66, 0.68, 0.66) * (0.94 + h1 * 0.08) * (1.0 + n * 0.04);
  vec3 gc = vec3(0.30, 0.29, 0.27) * (1.0 + n * 0.2);
  m.alb = mix(tc * mix(1.0, 0.8, dirt * 0.4), gc, grout) * (1.0 - cracked * 0.6);
  m.h = mix(0.7, 0.4, grout) - cracked * 0.2;
  m.r = mix(0.16 + dirt * 0.3, 0.9, grout);
  m.ao = 1.0 - grout * 0.35;`;
  R.container = `
  float x = uv.x * 8.0;
  float p = abs(fract(x) - 0.5) * 2.0;
  float prof = smoothstep(0.32, 0.42, p) - smoothstep(0.88, 0.98, p) * 0.0;
  prof = smoothstep(0.3, 0.42, p);
  float dent = fbm(uv, vec2(3.0), 4, 171, 0.55);
  float rustM = smoothstep(0.18, 0.4, fbm(uv, vec2(5.0, 9.0), 5, 172, 0.62) + dent * 0.3);
  float streak = smoothstep(0.1, 0.6, fbm(uv, vec2(40.0, 2.0), 4, 173, 0.5));
  vec3 paint = vec3(0.64, 0.64, 0.62) * (1.0 + fbm(uv, vec2(12.0), 3, 174, 0.5) * 0.08);
  vec3 rust = mix(vec3(0.19, 0.07, 0.03), vec3(0.3, 0.13, 0.05), streak);
  m.alb = mix(paint * (1.0 - streak * 0.25), rust, rustM * 0.85);
  m.h = prof * 0.75 + 0.1 + dent * 0.08;
  m.r = mix(0.52, 0.9, rustM); m.m = 0.1;
  m.ao = 0.78 + prof * 0.22;`;
  R.rubber = `
  float n = fbm(uv, vec2(12.0), 4, 181, 0.5);
  m.alb = vec3(0.035, 0.035, 0.037) * (1.0 + n * 0.3); m.h = 0.5 + n * 0.1; m.r = 0.86 + n * 0.08;`;
  R.glass = `
  float sm = smoothstep(-0.1, 0.4, fbm(uv, vec2(3.0), 5, 191, 0.6));
  m.alb = vec3(0.02, 0.022, 0.024); m.h = 0.5; m.r = 0.05 + sm * 0.25; m.m = 0.0;`;
  R.camoBlue = `
  vec2 w = uv + vec2(fbm(uv, vec2(3.0), 3, 201, 0.5), fbm(uv, vec2(3.0), 3, 202, 0.5)) * 0.08;
  float a = fbm(w, vec2(2.0), 4, 203, 0.55), b = fbm(w + 0.3, vec2(3.0), 4, 204, 0.55), c = fbm(w + 0.7, vec2(4.0), 3, 205, 0.55);
  vec3 col = vec3(0.065, 0.075, 0.10);
  col = mix(col, vec3(0.15, 0.17, 0.21), step(0.08, a));
  col = mix(col, vec3(0.035, 0.038, 0.045), step(0.14, b));
  col = mix(col, vec3(0.25, 0.26, 0.28), step(0.2, c));
  float tw = 0.5 + 0.5 * sin((uv.x + uv.y) * 6.2831853 * 140.0);
  m.alb = col * (0.92 + tw * 0.12); m.h = 0.5 + tw * 0.1 + fbm(uv, vec2(9.0), 3, 206, 0.5) * 0.15; m.r = 0.86;`;
  R.camoTan = `
  vec2 w = uv + vec2(fbm(uv, vec2(3.0), 3, 211, 0.5), fbm(uv, vec2(3.0), 3, 212, 0.5)) * 0.08;
  float a = fbm(w, vec2(2.0), 4, 213, 0.55), b = fbm(w + 0.3, vec2(3.0), 4, 214, 0.55), c = fbm(w + 0.7, vec2(4.0), 3, 215, 0.55);
  vec3 col = vec3(0.30, 0.25, 0.17);
  col = mix(col, vec3(0.20, 0.16, 0.10), step(0.08, a));
  col = mix(col, vec3(0.23, 0.22, 0.14), step(0.13, b));
  col = mix(col, vec3(0.42, 0.37, 0.27), step(0.2, c));
  float tw = 0.5 + 0.5 * sin((uv.x + uv.y) * 6.2831853 * 140.0);
  m.alb = col * (0.92 + tw * 0.12); m.h = 0.5 + tw * 0.1 + fbm(uv, vec2(9.0), 3, 216, 0.5) * 0.15; m.r = 0.86;`;
  R.webbing = `
  float row = fract(uv.y * 12.0);
  float strap = smoothstep(0.08, 0.16, row) * smoothstep(0.92, 0.84, row);
  float stitch = step(0.5, fract(uv.x * 60.0)) * (smoothstep(0.02, 0.0, abs(row - 0.2)) + smoothstep(0.02, 0.0, abs(row - 0.8)));
  float bar = smoothstep(0.012, 0.0, lineD(uv.x, 8.0)) * strap;
  float weave = 0.5 + 0.5 * sin(uv.x * 6.2831853 * 400.0) * sin(uv.y * 6.2831853 * 400.0);
  vec3 c = vec3(0.30, 0.30, 0.28) * (0.85 + weave * 0.15);
  m.alb = c * mix(0.55, 1.0, strap) * (1.0 - stitch * 0.2) * (1.0 - bar * 0.3);
  m.h = 0.3 + strap * 0.5 + weave * 0.05 + stitch * 0.05 - bar * 0.2;
  m.r = 0.82; m.ao = 0.6 + strap * 0.4;`;
  R.helmet = `
  float n = fbm(uv, vec2(30.0), 4, 221, 0.5), sc = smoothstep(0.22, 0.26, fbm(uv, vec2(6.0), 5, 222, 0.6));
  m.alb = vec3(0.42, 0.42, 0.41) * (1.0 + n * 0.1) * (1.0 - sc * 0.15); m.h = 0.5 + n * 0.2 - sc * 0.1; m.r = 0.68 - sc * 0.1;`;
  R.leather = `
  vec3 c = vor(uv, vec2(14.0, 30.0), 231, 1.0);
  float crease = smoothstep(0.05, 0.0, c.y - c.x);
  float n = fbm(uv, vec2(20.0), 4, 232, 0.5);
  m.alb = vec3(0.06, 0.055, 0.05) * (1.0 + n * 0.3) * (1.0 - crease * 0.3); m.h = 0.6 - crease * 0.3 + n * 0.1; m.r = 0.55 + crease * 0.2;`;
  R.gunmetal = `
  float n = fbm(uv, vec2(40.0), 4, 241, 0.5), w = smoothstep(0.2, 0.35, fbm(uv, vec2(5.0), 5, 242, 0.6));
  m.alb = mix(vec3(0.05, 0.05, 0.052), vec3(0.24, 0.24, 0.25), w * 0.5) * (1.0 + n * 0.15);
  m.h = 0.5 + n * 0.08; m.r = mix(0.46, 0.3, w) + n * 0.05; m.m = mix(0.75, 0.95, w);`;
  R.polymer = `
  vec3 c = vor(uv, vec2(60.0), 251, 1.0);
  float st = smoothstep(0.5, 0.15, c.x);
  float n = fbm(uv, vec2(10.0), 3, 252, 0.5);
  m.alb = vec3(0.04, 0.04, 0.042) * (1.0 + n * 0.25 + st * 0.15); m.h = 0.4 + st * 0.25; m.r = 0.62 - st * 0.08;`;
  R.anodized = `
  float n = fbm(uv, vec2(24.0), 4, 261, 0.5);
  float scr = smoothstep(0.004, 0.0, abs(fbm(uv, vec2(1.0, 40.0), 3, 262, 0.5) - 0.1)) * 0.5;
  m.alb = mix(vec3(0.055, 0.055, 0.058), vec3(0.35, 0.35, 0.36), scr) * (1.0 + n * 0.12); m.h = 0.5 + n * 0.05; m.r = 0.38 + n * 0.08; m.m = 0.65 + scr * 0.3;`;
  R.lamp = `
  float band = 0.5 + 0.5 * sin(uv.x * 6.2831853 * 24.0);
  m.alb = vec3(0.95, 0.95, 0.92) * (0.9 + band * 0.1); m.h = 0.5 + band * 0.05; m.r = 0.3;`;
  R.cardboard = `
  float flute = 0.5 + 0.5 * sin(uv.y * 6.2831853 * 90.0);
  float n = fbm(uv, vec2(6.0), 5, 271, 0.55);
  float tape = smoothstep(0.08, 0.075, abs(uv.x - 0.5));
  float wet = smoothstep(0.2, 0.45, fbm(uv, vec2(3.0), 4, 272, 0.6));
  vec3 c = vec3(0.36, 0.24, 0.13) * (1.0 + n * 0.2);
  c = mix(c, vec3(0.48, 0.38, 0.24), tape * 0.85);
  m.alb = c * (1.0 - wet * 0.3); m.h = 0.5 + flute * 0.03 + tape * 0.05; m.r = mix(0.84, 0.45, tape);`;
  R.tarp = `
  float wv = 0.5 + 0.25 * (sin(uv.x * 6.2831853 * 160.0) + sin(uv.y * 6.2831853 * 160.0));
  float folds = fbm(uv, vec2(3.0, 5.0), 5, 281, 0.6);
  float dirt = smoothstep(0.0, 0.5, fbm(uv + 0.4, vec2(3.0), 4, 282, 0.6));
  m.alb = vec3(0.55, 0.55, 0.55) * (0.9 + wv * 0.1) * mix(1.0, 0.65, dirt * 0.6);
  m.h = 0.5 + folds * 0.6 + wv * 0.03; m.r = 0.62 + dirt * 0.2;`;
  R.bag = `
  float wv = 0.5 + 0.25 * (sin(uv.x * 6.2831853 * 120.0) + sin(uv.y * 6.2831853 * 120.0 + 1.5));
  float dirt = smoothstep(-0.05, 0.5, fbm(uv, vec2(3.0, 4.0), 5, 291, 0.6));
  float seam = smoothstep(0.01, 0.0, lineD(uv.x, 2.0));
  m.alb = vec3(0.74, 0.73, 0.69) * (0.9 + wv * 0.12) * mix(1.0, 0.6, dirt * 0.6) * (1.0 - seam * 0.2);
  m.h = 0.5 + wv * 0.08 + fbm(uv, vec2(4.0), 4, 292, 0.6) * 0.3 + seam * 0.1; m.r = 0.72;`;
  R.sandbag = `
  float wv = 0.5 + 0.25 * (sin(uv.x * 6.2831853 * 90.0) + sin(uv.y * 6.2831853 * 90.0));
  float n = fbm(uv, vec2(4.0), 5, 301, 0.6);
  float dirt = smoothstep(0.0, 0.5, fbm(uv + 0.2, vec2(3.0), 4, 302, 0.6));
  m.alb = vec3(0.26, 0.24, 0.16) * (0.85 + wv * 0.2) * (1.0 + n * 0.2) * mix(1.0, 0.7, dirt * 0.5);
  m.h = 0.5 + wv * 0.1 + n * 0.25; m.r = 0.9;`;
  R.chain = `
  float a = lineD(uv.x + uv.y, 12.0), b = lineD(uv.x - uv.y, 12.0);
  float wire = max(smoothstep(0.0042, 0.0026, a), smoothstep(0.0042, 0.0026, b));
  float n = fbm(uv, vec2(6.0), 3, 311, 0.5);
  m.op = wire; m.alb = vec3(0.5, 0.51, 0.5) * (1.0 + n * 0.2); m.h = wire; m.r = 0.45; m.m = 0.9;`;
  R.dirt = `
  float n1 = fbm(uv, vec2(3.0), 6, 321, 0.6), n2 = fbm(uv, vec2(24.0), 4, 322, 0.5);
  vec3 p = vor(uv, vec2(40.0), 323, 1.0);
  float peb = smoothstep(0.3, 0.12, p.x) * step(0.7, p.z);
  vec3 c = mix(vec3(0.27, 0.22, 0.16), vec3(0.38, 0.33, 0.25), n1 + 0.5) * (1.0 + n2 * 0.2);
  c = mix(c, vec3(0.32, 0.31, 0.29) * (0.7 + p.z * 0.4), peb);
  vec3 cr = vor(uv, vec2(7.0), 324, 1.0);
  float crack = smoothstep(0.02, 0.0, cr.y - cr.x) * smoothstep(0.0, 0.3, n1 + 0.1);
  m.alb = c * (1.0 - crack * 0.4); m.h = 0.5 + n1 * 0.3 + n2 * 0.1 + peb * 0.2 - crack * 0.2; m.r = 0.93;`;
  R.fabric = `
  float tw = 0.5 + 0.5 * sin((uv.x + uv.y) * 6.2831853 * 120.0);
  float n = fbm(uv, vec2(6.0), 4, 331, 0.55);
  m.alb = vec3(0.30, 0.30, 0.30) * (0.9 + tw * 0.1) * (1.0 + n * 0.15); m.h = 0.5 + tw * 0.1 + n * 0.2; m.r = 0.88;`;
  R.plate = `
  vec2 g = fract(uv * 2.0);
  float seam = smoothstep(0.012, 0.004, min(min(g.x, 1.0 - g.x), min(g.y, 1.0 - g.y)));
  vec2 rq = fract(uv * vec2(2.0, 2.0) * 12.0) - 0.5;
  float nearSeam = smoothstep(0.05, 0.03, min(min(g.x, 1.0 - g.x), min(g.y, 1.0 - g.y)));
  float rivet = smoothstep(0.32, 0.2, length(rq)) * nearSeam;
  float rustM = smoothstep(0.1, 0.4, fbm(uv, vec2(3.0, 6.0), 5, 341, 0.6) + seam * 0.3);
  float streak = smoothstep(0.0, 0.6, fbm(uv, vec2(30.0, 2.0), 4, 342, 0.5));
  vec3 paint = vec3(0.6, 0.6, 0.58) * (1.0 + fbm(uv, vec2(8.0), 3, 343, 0.5) * 0.1);
  vec3 rust = mix(vec3(0.18, 0.07, 0.03), vec3(0.3, 0.13, 0.05), streak);
  m.alb = mix(paint * (1.0 - streak * 0.25), rust, rustM * 0.7) * (1.0 - seam * 0.4);
  m.h = 0.5 + rivet * 0.3 - seam * 0.3; m.r = mix(0.5, 0.88, rustM); m.m = 0.15; m.ao = 1.0 - seam * 0.4;`;
  R.weeds = `
  float acc = 0.0, hgt = 0.0;
  for (int i = 0; i < 26; i++) {
    float fi = float(i);
    float x0 = hf(ivec2(i, 1), 351), hh = 0.35 + hf(ivec2(i, 2), 352) * 0.6, lean = (hf(ivec2(i, 3), 353) - 0.5) * 0.25;
    float t = uv.y / hh;
    if (t < 1.0) {
      float x = x0 + lean * t * t;
      float w = 0.012 * (1.0 - t);
      float d = abs(fract(uv.x - x + 0.5) - 0.5);
      float b = smoothstep(w, w * 0.4, d);
      if (b > acc) { acc = b; hgt = t; }
    }
  }
  m.op = acc;
  m.alb = mix(vec3(0.12, 0.13, 0.05), vec3(0.34, 0.32, 0.16), hgt);
  m.h = 0.5 + acc * 0.2; m.r = 0.8; m.ao = 0.55 + hgt * 0.45;`;
  R.plain = `m.alb = vec3(0.7); m.h = 0.5; m.r = 0.6;`;
  // railway track bed: ballast with creosoted timber sleepers across it (u runs along the rails; rails are geometry)
  R.track = `
  vec2 w = uv + vec2(fbm(uv, vec2(8.0), 2, 401, 0.5)) * 0.01;
  vec3 c = vor(w, vec2(40.0), 402, 1.0);
  float st = smoothstep(0.66, 0.22, c.x);
  vec3 sc = mix(vec3(0.17, 0.16, 0.15), vec3(0.29, 0.27, 0.25), c.z) * (0.8 + hf(ivec2(int(c.z * 999.0), 1), 403) * 0.4);
  vec3 bal = mix(vec3(0.1, 0.09, 0.08), sc, st);
  float su = fract(uv.x * 5.0), si = floor(uv.x * 5.0), hs = hf(ivec2(int(si), 5), 404);
  float edge = 0.405 + (hs - 0.5) * 0.02;
  float sl = smoothstep(0.195, 0.185, abs(su - 0.5)) * smoothstep(edge + 0.004, edge, abs(uv.y - 0.5));
  float g = fbm(vec2(uv.x * 5.0 + hs, uv.y * 2.0), vec2(3.0, 40.0), 4, 405, 0.55);
  vec3 wc = mix(vec3(0.15, 0.1, 0.065), vec3(0.24, 0.17, 0.11), hs) * (0.75 + g * 0.5);
  float split = smoothstep(0.006, 0.0, abs(fract(uv.y * 3.0 + hs) - 0.5) - 0.0) * step(0.6, hs) * 0.5;
  float rl = abs(abs(uv.y - 0.5) - 0.225);
  float plate = smoothstep(0.17, 0.16, abs(su - 0.5)) * smoothstep(0.035, 0.03, rl);
  vec3 col = mix(bal, wc * (1.0 - split), sl);
  col = mix(col, vec3(0.13, 0.1, 0.085), plate * sl);
  col = mix(col, vec3(0.22, 0.11, 0.055), smoothstep(0.06, 0.0, rl) * (1.0 - sl) * 0.55);
  m.alb = col;
  m.h = mix(st * (1.0 - c.x * c.x) * 0.55 + 0.1, 0.72 + g * 0.06 - split * 0.1, sl) + plate * sl * 0.12;
  m.r = mix(0.88, 0.82, sl); m.ao = mix(0.5 + st * 0.4, 1.0, sl);`;
  // distant buildings at night: dark walls, a grid of windows of which some are lit (made to be drawn emissive)
  R.facade = `
  vec2 g = uv * vec2(8.0, 4.0); vec2 id = floor(g), f = fract(g);
  float h = hf(ivec2(int(mod(id.x, 8.0)), int(mod(id.y, 4.0))), 411), h2 = hf(ivec2(int(mod(id.x, 8.0)), int(mod(id.y, 4.0))), 413);
  float win = smoothstep(0.3, 0.27, abs(f.x - 0.5)) * smoothstep(0.24, 0.21, abs(f.y - 0.55));
  float blind = step(0.5, h2) * smoothstep(0.3, 0.6, f.y) * 0.6;
  vec3 lit = mix(vec3(1.0, 0.72, 0.4), vec3(0.7, 0.82, 1.0), step(0.86, h)) * (0.5 + 0.5 * h2) * (1.0 - blind);
  vec3 wcol = mix(vec3(0.012, 0.014, 0.018), lit, step(0.7, h));
  vec3 wall = vec3(0.016, 0.015, 0.014) * (0.8 + fbm(uv, vec2(6.0), 3, 412, 0.5) * 0.4);
  m.alb = mix(wall, wcol, win);
  m.h = 0.5 - win * 0.25; m.r = mix(0.92, 0.15, win); m.ao = 1.0;`;

  // name: [recipe, tile metres, normal strength]
  const DEF = [
    ['concrete', 4, 1.6], ['concreteWall', 3, 2.0], ['asphalt', 4, 2.0], ['brick', 1.92, 3.0], ['plaster', 2.5, 1.2],
    ['corrugated', 2, 5.0], ['rust', 2, 2.0], ['paint', 1.5, 1.2], ['grate', 0.8, 3.0], ['tread', 0.6, 3.0],
    ['galv', 1.5, 0.8], ['wood', 1.2, 2.2], ['plywood', 2.4, 1.0], ['salt', 2.5, 3.5], ['gravel', 1.5, 3.0],
    ['water', 4, 1.5], ['tile', 1.2, 1.5], ['container', 2.24, 6.0], ['rubber', 0.5, 1.0], ['glass', 1.5, 0.3],
    ['camoBlue', 0.6, 1.2], ['camoTan', 0.6, 1.2], ['webbing', 0.3, 2.0], ['helmet', 0.4, 0.8], ['leather', 0.3, 1.5],
    ['gunmetal', 0.4, 0.7], ['polymer', 0.3, 1.0], ['anodized', 0.4, 0.5], ['lamp', 1, 0.3], ['cardboard', 1, 1.0],
    ['tarp', 1.5, 2.5], ['bag', 0.5, 1.8], ['sandbag', 0.6, 2.0], ['chain', 0.6, 2.0], ['dirt', 3, 2.0],
    ['fabric', 0.5, 1.2], ['plate', 2, 2.0], ['weeds', 1, 1.0], ['plain', 1, 0.5], ['track', 3.2, 2.6], ['facade', 12, 0.5],
  ];
  const SIGNS = ['signWorks', 'signPond', 'signBay1', 'signBay2', 'signHall', 'signSmoke', 'signExit', 'signHazard', 'signCode', 'signBlue', 'signRed',
    'signFerrous', 'signShed', 'signCrewW', 'signCrewE', 'signSiding', 'signFuel', 'signBox'];
  const L = {}, TILE = {}, LIST = [];
  DEF.forEach(([n, tile, ns], i) => { L[n] = i; TILE[n] = tile; LIST.push({ n, tile, ns }); });
  SIGNS.forEach((n, i) => { L[n] = DEF.length + i; TILE[n] = 1; LIST.push({ n, tile: 1, ns: 0.4, sign: true }); });
  const COUNT = LIST.length;
  // vertex layer numbers past the generated ones, up to the 64 the HD table holds: atlas pages of the scanned props (scan.js)
  const SPARE = []; for (let i = COUNT; i < 64; i++) SPARE.push(i);

  const FS_GEN = body => `
uniform vec4 uTG;
in vec2 vUV;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
${LIB}
void main() {
  vec2 uv = vUV;
  Mat m = Mat(vec3(0.5), 0.5, 0.8, 0.0, 1.0, 1.0);
  ${body}
  o0 = vec4(max(m.alb, vec3(0.0)), clamp(m.op, 0.0, 1.0));
  o1 = vec4(clamp(m.h, 0.0, 1.0), clamp(m.r, 0.03, 1.0), clamp(m.m, 0.0, 1.0), clamp(m.ao, 0.0, 1.0));
}`;
  const FS_PACK = `
uniform sampler2D uTex; uniform sampler2D uTex2; uniform vec4 uNS; // x normal strength, y texel
in vec2 vUV;
layout(location = 0) out vec4 oA;
layout(location = 1) out vec4 oB;
float H(vec2 o) { return texture(uTex2, fract(vUV + o * uNS.y)).r; }
void main() {
  float tl = H(vec2(-1.0, 1.0)), t = H(vec2(0.0, 1.0)), tr = H(vec2(1.0, 1.0));
  float l = H(vec2(-1.0, 0.0)), r = H(vec2(1.0, 0.0));
  float bl = H(vec2(-1.0, -1.0)), b = H(vec2(0.0, -1.0)), br = H(vec2(1.0, -1.0));
  float dx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
  float dy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
  vec3 n = normalize(vec3(-dx * uNS.x, -dy * uNS.x, 1.0));
  vec4 a = texture(uTex, vUV), m = texture(uTex2, vUV);
  oA = vec4(a.rgb * m.a, a.a);
  oB = vec4(n.xy * 0.5 + 0.5, m.g, m.b);
}`;
  const VS = `out vec2 vUV; void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0; vUV = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

  let size = 512, A = null, B = null;
  // build every layer; progress(k/COUNT) between batches
  async function generate(sz, progress) {
    const gl = GFX.gl; size = sz;
    const levels = Math.floor(Math.log2(sz)) + 1;
    A = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + GFX.UNIT.uAlb); gl.bindTexture(gl.TEXTURE_2D_ARRAY, A);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.SRGB8_ALPHA8, sz, sz, COUNT);
    B = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + GFX.UNIT.uNrm); gl.bindTexture(gl.TEXTURE_2D_ARRAY, B);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, sz, sz, COUNT);
    const hdr = GFX.caps.cbf;
    const t0 = GFX.tex2D(sz, sz, { internal: hdr ? gl.RGBA16F : gl.RGBA8, type: hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, wrap: 'repeat' });
    const t1 = GFX.tex2D(sz, sz, { internal: hdr ? gl.RGBA16F : gl.RGBA8, type: hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, wrap: 'repeat' });
    const fGen = GFX.fbo([t0, t1], null);
    const pack = GFX.program('tgPack', VS, FS_PACK, '', false);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    const fOut = gl.createFramebuffer();
    for (let i = 0; i < COUNT; i++) {
      const it = LIST[i];
      if (it.sign) continue;
      const pr = GFX.program('tg_' + it.n, VS, FS_GEN(R[it.n]), '', false);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fGen); gl.viewport(0, 0, sz, sz);
      GFX.full(pr);
      gl.deleteProgram(pr.p); delete GFX.P['tg_' + it.n];
      gl.bindFramebuffer(gl.FRAMEBUFFER, fOut);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, A, 0, i);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, B, 0, i);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      GFX.setTex('uTex', t0); GFX.setTex('uTex2', t1);
      GFX.use(pack); gl.uniform4f(pack.u.uNS, it.ns * sz / 512 * 0.9, 1 / sz, 0, 0);
      GFX.full(pack);
      if (i % 4 === 3 && progress) { progress(i / COUNT); await nextFrame(); }
    }
    signs();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fOut); gl.deleteFramebuffer(fGen); GFX.delTex(t0); GFX.delTex(t1);
    gl.activeTexture(gl.TEXTURE0 + GFX.UNIT.uAlb); gl.bindTexture(gl.TEXTURE_2D_ARRAY, A); gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    params(gl.TEXTURE_2D_ARRAY);
    gl.activeTexture(gl.TEXTURE0 + GFX.UNIT.uNrm); gl.bindTexture(gl.TEXTURE_2D_ARRAY, B); gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    params(gl.TEXTURE_2D_ARRAY);
    GFX.tex.uAlb = { t: A, unit: GFX.UNIT.uAlb, target: gl.TEXTURE_2D_ARRAY }; GFX.tex.uNrm = { t: B, unit: GFX.UNIT.uNrm, target: gl.TEXTURE_2D_ARRAY };
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
    sprites(); decals();
  }
  function params(target) {
    const gl = GFX.gl;
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.REPEAT);
    if (GFX.caps.aniso) gl.texParameterf(target, GFX.caps.aniso.TEXTURE_MAX_ANISOTROPY_EXT, GFX.caps.maxAniso);
  }

  // ------------------------------------------------ painted signs (Canvas 2D -> array layers)
  function signs() {
    const gl = GFX.gl, sz = size;
    const c = document.createElement('canvas'); c.width = c.height = sz;
    const g = c.getContext('2d');
    const S = sz / 512;
    const plate = (bg, fg, lines, opt = {}) => {
      g.fillStyle = bg; g.fillRect(0, 0, sz, sz);
      g.strokeStyle = fg; g.lineWidth = 10 * S; g.strokeRect(16 * S, 16 * S, sz - 32 * S, sz - 32 * S);
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      const n = lines.length;
      lines.forEach((ln, i) => {
        const [txt, px, w] = ln;
        g.font = `${w || 800} ${px * S}px "Arial Narrow", "Roboto Condensed", Arial, sans-serif`;
        g.fillText(txt, sz / 2, sz * (0.5 + (i - (n - 1) / 2) * (opt.gap || 0.2)));
      });
      // weathering: speckles and streaks
      const r = mulberry(lines.length * 77 + bg.length);
      for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(60,50,40,${r() * 0.12})`; const x = r() * sz, y = r() * sz, s = (1 + r() * 4) * S; g.fillRect(x, y, s, s); }
      for (let k = 0; k < 40; k++) { g.fillStyle = `rgba(70,45,25,${r() * 0.1})`; const x = r() * sz; g.fillRect(x, r() * sz * 0.3, (2 + r() * 6) * S, sz * (0.2 + r() * 0.6)); }
      if (opt.stripes) {
        g.save(); g.beginPath(); g.rect(0, sz * 0.82, sz, sz * 0.18); g.clip();
        for (let x = -sz; x < sz * 2; x += 60 * S) { g.fillStyle = '#e9b21a'; g.beginPath(); g.moveTo(x, sz); g.lineTo(x + 30 * S, sz); g.lineTo(x + 30 * S + sz * 0.18, sz * 0.82); g.lineTo(x + sz * 0.18, sz * 0.82); g.fill(); }
        g.restore();
      }
    };
    const draws = {
      signWorks: () => plate('#d9d4c6', '#20384f', [['HALVARD', 92], ['SALT WORKS', 70], ['DEPOT 3 · EST. 1961', 34, 600]], { gap: 0.2 }),
      signPond: () => plate('#f2ece0', '#b3261e', [['DANGER', 96], ['BRINE PONDS', 54], ['NO SWIMMING', 46, 700]], { gap: 0.2 }),
      signBay1: () => plate('#22303c', '#efe9dc', [['BAY', 90], ['1', 210]], { gap: 0.32 }),
      signBay2: () => plate('#22303c', '#efe9dc', [['BAY', 90], ['2', 210]], { gap: 0.32 }),
      signHall: () => plate('#1f5c8a', '#f3f1ea', [['WASH HALL', 70], ['HEARING', 54, 700], ['PROTECTION', 54, 700], ['REQUIRED', 54, 700]], { gap: 0.16 }),
      signSmoke: () => {
        plate('#f3f0e8', '#b3261e', [['', 10], ['NO SMOKING', 58]], { gap: 0.5 });
        g.strokeStyle = '#b3261e'; g.lineWidth = 26 * S; g.beginPath(); g.arc(sz / 2, sz * 0.38, sz * 0.2, 0, TAU); g.stroke();
        g.fillStyle = '#222'; g.fillRect(sz * 0.36, sz * 0.36, sz * 0.26, sz * 0.05);
        g.beginPath(); g.moveTo(sz * 0.36, sz * 0.24); g.lineTo(sz * 0.64, sz * 0.52); g.stroke();
      },
      signExit: () => plate('#1b7a3c', '#f2f7f0', [['EXIT', 150], ['→', 150]], { gap: 0.36 }),
      signHazard: () => plate('#e9b21a', '#151515', [['CAUTION', 84], ['MOVING', 60, 700], ['MACHINERY', 60, 700]], { gap: 0.2, stripes: true }),
      signCode: () => plate('#cfc8b8', '#2a2a2a', [['HSCU 402117', 64], ['22G1', 54, 700], ['MAX GROSS 30480 KG', 30, 600]], { gap: 0.22 }),
      signBlue: () => plate('#1d4f8f', '#eef3fb', [['WEST', 80], ['GARAGE', 80]], { gap: 0.26 }),
      signRed: () => plate('#8f2b22', '#fbeeee', [['EAST', 80], ['GARAGE', 80]], { gap: 0.26 }),
      signFerrous: () => plate('#1d2a33', '#e8e2d2', [['FERROUS', 96], ['SIDINGS', 76], ['GOODS YARD · No 4', 34, 600]], { gap: 0.21 }),
      signShed: () => plate('#5e1d18', '#f2ead8', [['ENGINE', 96], ['SHED', 96], ['KEEP CLEAR OF ROADS', 30, 600]], { gap: 0.24 }),
      signCrewW: () => plate('#1d4f8f', '#eef3fb', [['WEST', 84], ['CREW ROOM', 60]], { gap: 0.26 }),
      signCrewE: () => plate('#8f2b22', '#fbeeee', [['EAST', 84], ['CREW ROOM', 60]], { gap: 0.26 }),
      signSiding: () => plate('#f2ece0', '#1a1a1a', [['SIDING', 72], ['7', 220]], { gap: 0.34 }),
      signFuel: () => plate('#e9b21a', '#151515', [['DIESEL', 88], ['NO NAKED', 52, 700], ['FLAMES', 52, 700]], { gap: 0.2, stripes: true }),
      signBox: () => plate('#efe9dc', '#1b3550', [['SIGNAL BOX', 66], ['FERROUS', 56, 700], ['JUNCTION', 56, 700]], { gap: 0.2 }),
    };
    gl.activeTexture(gl.TEXTURE0 + GFX.UNIT.uAlb); gl.bindTexture(gl.TEXTURE_2D_ARRAY, A);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    const flat = new Uint8Array(sz * sz * 4);
    for (let y = 0; y < sz; y++) for (let x = 0; x < sz; x++) { const o = (y * sz + x) * 4; flat[o] = 128; flat[o + 1] = 128; flat[o + 2] = 150; flat[o + 3] = 0; }
    for (const n of SIGNS) {
      g.clearRect(0, 0, sz, sz); draws[n]();
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, L[n], sz, sz, 1, gl.RGBA, gl.UNSIGNED_BYTE, c);
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.activeTexture(gl.TEXTURE0 + GFX.UNIT.uNrm); gl.bindTexture(gl.TEXTURE_2D_ARRAY, B);
    for (const n of SIGNS) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, L[n], sz, sz, 1, gl.RGBA, gl.UNSIGNED_BYTE, flat);
  }

  // ------------------------------------------------ sprite atlas: 4x4 cells of 128 px
  const FS_SPR = `
uniform vec4 uTG;
in vec2 vUV; out vec4 oC;
${LIB}
void main() {
  vec2 cell = floor(vUV * 4.0); vec2 uv = fract(vUV * 4.0); int id = int(cell.y) * 4 + int(cell.x);
  vec2 p = uv * 2.0 - 1.0; float r = length(p);
  float a = 0.0, v = 1.0;
  if (id < 4) { // smoke puffs
    float n = fbv(uv + float(id) * 0.17, vec2(4.0), 5, 400 + id * 7);
    float n2 = fbv(uv, vec2(9.0), 3, 410 + id);
    a = smoothstep(1.0, 0.25, r + (n - 0.5) * 0.9) * (0.55 + n2 * 0.6);
    v = 0.75 + n * 0.45;
  } else if (id == 4) { a = exp(-p.x * p.x * 40.0) * smoothstep(1.0, 0.2, abs(p.y)); v = 1.0; }
  else if (id == 5) { a = exp(-r * r * 5.0); }
  else if (id < 9) { // muzzle flashes
    float ang = atan(p.y, p.x); float k = float(id - 6);
    float petals = 0.55 + 0.45 * pow(abs(cos(ang * (2.5 + k) + k)), 3.0);
    float n = fbv(uv, vec2(6.0), 4, 430 + id);
    a = smoothstep(petals, 0.0, r * (0.9 + n * 0.4)) ;
    a = max(a, exp(-r * r * 9.0));
    v = 1.0;
  } else if (id == 9) { // debris chips
    vec3 c = vor(uv, vec2(5.0), 440, 1.0);
    a = smoothstep(0.32, 0.22, c.x) * step(0.45, c.z) * smoothstep(1.0, 0.7, r); v = 0.6 + c.z * 0.4;
  } else if (id == 10) { // droplets
    vec3 c = vor(uv, vec2(7.0), 450, 1.0);
    a = smoothstep(0.2, 0.1, c.x) * smoothstep(1.0, 0.5, r) + exp(-r * r * 6.0) * 0.3; v = 1.0;
  } else if (id == 11) { // dust
    float n = fbv(uv, vec2(3.0), 5, 460);
    a = smoothstep(1.0, 0.0, r + (n - 0.5) * 0.6) * 0.6; v = 0.9 + n * 0.2;
  } else if (id == 12) { // mist
    float n = fbv(uv, vec2(5.0), 4, 470);
    vec3 c = vor(uv, vec2(9.0), 471, 1.0);
    a = smoothstep(1.0, 0.2, r + (n - 0.5) * 0.7) * (0.5 + smoothstep(0.3, 0.1, c.x) * 0.5); v = 1.0;
  } else if (id == 13) { a = smoothstep(0.08, 0.0, abs(r - 0.82)) * 0.8; }
  else if (id == 14) { // fire ball
    float n = fbv(uv, vec2(5.0), 5, 480);
    a = smoothstep(1.0, 0.1, r + (n - 0.5) * 0.8); v = 0.7 + n * 0.6;
  } else { a = smoothstep(1.0, 0.8, r); }
  oC = vec4(vec3(v) * a, a);
}`;
  // uv rect of sprite cell k
  const SPR = k => { const x = k % 4, y = Math.floor(k / 4); return [x / 4 + 0.002, y / 4 + 0.002, (x + 1) / 4 - 0.002, (y + 1) / 4 - 0.002]; };
  function sprites() {
    const gl = GFX.gl, N = 512;
    const t = GFX.tex2D(N, N, { mips: false });
    const f = GFX.fbo([t], null);
    const pr = GFX.program('tgSprite', VS, FS_SPR, '', false);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, N, N); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    GFX.full(pr);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f); gl.deleteProgram(pr.p);
    gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    GFX.setTex('uSprite', t); gl.enable(gl.DEPTH_TEST);
  }
  // ------------------------------------------------ decal atlas (multiply): 4x4 cells
  const FS_DEC = `
in vec2 vUV; out vec4 oC;
${LIB}
void main() {
  vec2 cell = floor(vUV * 4.0); vec2 uv = fract(vUV * 4.0); int id = int(cell.y) * 4 + int(cell.x);
  vec2 p = uv * 2.0 - 1.0; float r = length(p); float ang = atan(p.y, p.x);
  vec3 c = vec3(1.0); float a = 0.0;
  if (id < 2) { // bullet hole in concrete
    float n = fbv(uv, vec2(6.0), 4, 500 + id);
    float chip = smoothstep(0.75, 0.3, r + (n - 0.5) * 0.5);
    float hole = smoothstep(0.24, 0.14, r + (n - 0.5) * 0.12);
    float rays = smoothstep(0.92, 1.0, abs(sin(ang * 5.0 + n * 6.0))) * smoothstep(0.95, 0.3, r);
    c = mix(vec3(0.82, 0.8, 0.77), vec3(0.06), hole); c = mix(c, vec3(0.55), rays * (1.0 - hole) * 0.7);
    a = max(chip * 0.85, rays * 0.6);
  } else if (id == 2) { // metal
    float hole = smoothstep(0.2, 0.12, r);
    float ring = smoothstep(0.42, 0.22, r);
    c = mix(vec3(0.55, 0.52, 0.5), vec3(0.03), hole); a = ring;
  } else if (id == 3) { // wood
    float n = fbv(uv * vec2(1.0, 0.3), vec2(8.0, 3.0), 3, 503);
    float hole = smoothstep(0.22, 0.12, length(p * vec2(1.0, 0.8)));
    float spl = smoothstep(0.85, 0.2, length(p * vec2(2.4, 0.7))) * (0.5 + n * 0.5);
    c = mix(vec3(0.62, 0.48, 0.35), vec3(0.08, 0.05, 0.03), hole); a = max(hole, spl * 0.7);
  } else if (id == 4) { // scorch
    float n = fbv(uv, vec2(4.0), 5, 504);
    a = smoothstep(1.0, 0.1, r + (n - 0.5) * 0.7);
    c = mix(vec3(0.55, 0.5, 0.46), vec3(0.06, 0.05, 0.05), smoothstep(0.9, 0.2, r + (n - 0.5) * 0.5));
  } else if (id == 5) { // blood
    float n = fbv(uv, vec2(5.0), 5, 505);
    vec3 v = vor(uv, vec2(6.0), 506, 1.0);
    a = smoothstep(0.75, 0.35, r + (n - 0.5) * 0.6) + smoothstep(0.16, 0.08, v.x) * step(0.6, v.z) * smoothstep(1.0, 0.5, r);
    c = vec3(0.32, 0.05, 0.04);
  } else if (id == 6) { // grime
    float n = fbv(uv, vec2(3.0), 6, 507);
    a = smoothstep(1.0, 0.2, r + (n - 0.5) * 1.0) * 0.8; c = vec3(0.55, 0.5, 0.42);
  } else if (id == 7) { // oil
    float n = fbv(uv, vec2(3.0), 5, 508);
    a = smoothstep(0.95, 0.4, r + (n - 0.5) * 0.8); c = vec3(0.25, 0.24, 0.23);
  } else if (id == 8) { // crack
    vec3 v = vor(uv + fbv(uv, vec2(4.0), 3, 509) * 0.1, vec2(3.0), 510, 1.0);
    a = smoothstep(0.03, 0.0, v.y - v.x) * smoothstep(1.0, 0.3, r); c = vec3(0.15);
  } else if (id == 9) { // tyre marks
    float n = fbv(uv, vec2(2.0, 8.0), 4, 511);
    a = (smoothstep(0.25, 0.2, abs(p.x + 0.45)) + smoothstep(0.25, 0.2, abs(p.x - 0.45))) * (0.4 + n * 0.5); c = vec3(0.3);
  } else if (id == 10) { // paint stripe (yellow)
    a = smoothstep(0.62, 0.55, abs(p.x)) * (0.75 + fbv(uv, vec2(6.0), 4, 512) * 0.3); c = vec3(1.0, 0.82, 0.25);
  } else if (id == 11) { // footprints / scuff
    float n = fbv(uv, vec2(5.0), 4, 513); a = smoothstep(0.9, 0.3, r + (n - 0.5)) * 0.5; c = vec3(0.6, 0.57, 0.52);
  } else if (id == 12) { // exit wound splash (small dark)
    float n = fbv(uv, vec2(7.0), 4, 514); a = smoothstep(0.5, 0.2, r + (n - 0.5) * 0.4); c = vec3(0.25, 0.05, 0.04);
  } else if (id == 13) { // water stain ring
    float n = fbv(uv, vec2(4.0), 4, 515); a = smoothstep(0.1, 0.0, abs(r - 0.7 + (n - 0.5) * 0.2)) * 0.6 + smoothstep(0.75, 0.0, r) * 0.25; c = vec3(0.7, 0.68, 0.64);
  } else if (id == 14) { // salt crust (whitish cannot be multiplied: use soft grey edge)
    float n = fbv(uv, vec2(5.0), 4, 516); a = smoothstep(0.9, 0.3, r + (n - 0.5)) * 0.4; c = vec3(0.8, 0.78, 0.74);
  } else if (id == 15) { // run-off streaks down a wall from a fixing, sill or gutter (top of the decal = uv.y 0)
    float x = uv.x * 11.0, cx = floor(x), fx = fract(x);
    float w = hf1(cx, 517), L = 0.25 + 0.75 * hf1(cx, 518);
    float line = smoothstep(0.5, 0.15, abs(fx - 0.5 - (w - 0.5) * 0.3)) * step(0.3, w);
    float n = fbv(uv * vec2(1.0, 0.5), vec2(11.0, 4.0), 4, 519);
    float run = line * smoothstep(L, L * 0.25, uv.y + (n - 0.5) * 0.25) * (0.55 + 0.45 * w);
    float wash = smoothstep(0.55, 0.0, uv.y + (n - 0.5) * 0.35) * 0.45;
    a = clamp(max(run, wash) * smoothstep(1.0, 0.75, abs(p.x)), 0.0, 1.0); c = vec3(0.62, 0.55, 0.48) * (0.85 + n * 0.3);
  } else { a = 0.0; }
  oC = vec4(c, clamp(a, 0.0, 1.0));
}`;
  function decals() {
    const gl = GFX.gl, N = 512;
    const t = GFX.tex2D(N, N, { mips: false });
    const f = GFX.fbo([t], null);
    const pr = GFX.program('tgDecal', VS, FS_DEC, '', false);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, N, N); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    GFX.full(pr);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f); gl.deleteProgram(pr.p);
    gl.activeTexture(gl.TEXTURE0 + 15); gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    GFX.setTex('uDecal', t); gl.enable(gl.DEPTH_TEST);
  }
  // sprite and decal cell ids
  const S = { smoke: [0, 1, 2, 3], spark: 4, glow: 5, flash: [6, 7, 8], chips: 9, drops: 10, dust: 11, mist: 12, ring: 13, fire: 14, dot: 15 };
  const D = { holeC: [0, 1], holeM: 2, holeW: 3, scorch: 4, blood: 5, grime: 6, oil: 7, crack: 8, tyre: 9, stripe: 10, scuff: 11, splash: 12, stain: 13, salt: 14, streak: 15 };
  return { generate, L, TILE, LIST, COUNT, SPARE, SPR, S, D, get size() { return size; } };
})();
