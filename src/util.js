// ---------- math, random numbers, noise and small helpers ----------
const PI = Math.PI, TAU = PI * 2, DEG = PI / 180;
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
// the window's size, kept from resize events: reading innerWidth / innerHeight after the HUD has changed the page forces the
// browser to lay the page out on the spot, several times a frame (a large share of a phone's frame time)
const VP = { w: typeof innerWidth !== 'undefined' ? innerWidth : 1, h: typeof innerHeight !== 'undefined' ? innerHeight : 1,
  read() { VP.w = innerWidth; VP.h = innerHeight; } };
if (typeof addEventListener !== 'undefined') {
  addEventListener('resize', VP.read); addEventListener('orientationchange', VP.read);
  if (typeof visualViewport !== 'undefined' && visualViewport) visualViewport.addEventListener('resize', VP.read);
}
const lerp = (a, b, t) => a + (b - a) * t;
const invLerp = (a, b, x) => clamp((x - a) / (b - a), 0, 1);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return d; };
const wrapAng = a => angDiff(0, a);
const approach = (x, t, s) => x < t ? Math.min(t, x + s) : Math.max(t, x - s);
const damp = (x, t, rate, dt) => t + (x - t) * Math.exp(-rate * dt);
const dampAng = (x, t, rate, dt) => x + angDiff(x, t) * (1 - Math.exp(-rate * dt));
const easeOut = t => 1 - (1 - t) * (1 - t);
const easeInOut = t => t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
const bump = (t, a, b) => t <= a || t >= b ? 0 : Math.sin(PI * (t - a) / (b - a)); // 0 -> 1 -> 0 between a and b
const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));
const fmtClock = s => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const sign = x => x < 0 ? -1 : 1;

// ------------------------------------------------ random
function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0; let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// seeded helper: f() in [0,1), r(a,b), i(n), pick(arr), s() sign, g() ~gaussian, chance(p)
function RNG(seed) {
  const f = mulberry(seed);
  return {
    f, r: (a, b) => a + (b - a) * f(), i: n => Math.floor(f() * n), pick: a => a[Math.floor(f() * a.length)],
    s: () => f() < 0.5 ? -1 : 1, chance: p => f() < p,
    g: () => { let u = 0; for (let k = 0; k < 4; k++) u += f(); return (u - 2) * 1.732; },
  };
}
const RG = RNG(20261209); // gameplay randomness
function hash3(x, y, s) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
// smooth value noise in [0,1]
function vnoise(x, y, s = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash3(ix, iy, s), b = hash3(ix + 1, iy, s), c = hash3(ix, iy + 1, s), d = hash3(ix + 1, iy + 1, s);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}
function fbm2(x, y, oct = 4, s = 0) {
  let sum = 0, amp = 0.5, n = 0, f = 1;
  for (let k = 0; k < oct; k++) { sum += amp * vnoise(x * f, y * f, s + k * 31); n += amp; amp *= 0.5; f *= 2.03; }
  return sum / n;
}
const wob = (t, s) => vnoise(t, s * 13.7, s) * 2 - 1; // smooth 1D noise in [-1,1]

// ------------------------------------------------ vectors (plain arrays)
const V3 = {
  v: (x = 0, y = 0, z = 0) => [x, y, z],
  set(o, x, y, z) { o[0] = x; o[1] = y; o[2] = z; return o; },
  copy(o, a) { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; },
  add(o, a, b) { o[0] = a[0] + b[0]; o[1] = a[1] + b[1]; o[2] = a[2] + b[2]; return o; },
  sub(o, a, b) { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; return o; },
  scale(o, a, s) { o[0] = a[0] * s; o[1] = a[1] * s; o[2] = a[2] * s; return o; },
  madd(o, a, b, s) { o[0] = a[0] + b[0] * s; o[1] = a[1] + b[1] * s; o[2] = a[2] + b[2] * s; return o; },
  lerp(o, a, b, t) { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; },
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross(o, a, b) { const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0]; o[0] = x; o[1] = y; o[2] = z; return o; },
  len: a => Math.hypot(a[0], a[1], a[2]),
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  dist2: (a, b) => { const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2]; return x * x + y * y + z * z; },
  distXZ: (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]),
  norm(o, a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; o[0] = a[0] / l; o[1] = a[1] / l; o[2] = a[2] / l; return o; },
};

// ------------------------------------------------ column-major 4x4 matrices
const M4 = {
  id(o = new Float32Array(16)) { o.fill(0); o[0] = o[5] = o[10] = o[15] = 1; return o; },
  copy(o, a) { o.set(a); return o; },
  persp(o, fovy, asp, n, f) {
    const t = 1 / Math.tan(fovy / 2); o.fill(0);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o;
  },
  ortho(o, l, r, b, t, n, f) {
    o.fill(0); o[0] = 2 / (r - l); o[5] = 2 / (t - b); o[10] = -2 / (f - n);
    o[12] = -(r + l) / (r - l); o[13] = -(t + b) / (t - b); o[14] = -(f + n) / (f - n); o[15] = 1; return o;
  },
  mul(o, a, b) {
    const r = M4._t;
    for (let c = 0; c < 4; c++) for (let w = 0; w < 4; w++) {
      r[c * 4 + w] = a[w] * b[c * 4] + a[4 + w] * b[c * 4 + 1] + a[8 + w] * b[c * 4 + 2] + a[12 + w] * b[c * 4 + 3];
    }
    o.set(r); return o;
  },
  // camera basis (right, up, forward) and eye -> view matrix
  view(o, e, r, u, f) {
    o[0] = r[0]; o[4] = r[1]; o[8] = r[2]; o[12] = -(r[0] * e[0] + r[1] * e[1] + r[2] * e[2]);
    o[1] = u[0]; o[5] = u[1]; o[9] = u[2]; o[13] = -(u[0] * e[0] + u[1] * e[1] + u[2] * e[2]);
    o[2] = -f[0]; o[6] = -f[1]; o[10] = -f[2]; o[14] = (f[0] * e[0] + f[1] * e[1] + f[2] * e[2]);
    o[3] = 0; o[7] = 0; o[11] = 0; o[15] = 1; return o;
  },
  // object basis (columns right, up, back = -forward) at p
  basis(o, r, u, f, p) {
    o[0] = r[0]; o[1] = r[1]; o[2] = r[2]; o[3] = 0;
    o[4] = u[0]; o[5] = u[1]; o[6] = u[2]; o[7] = 0;
    o[8] = -f[0]; o[9] = -f[1]; o[10] = -f[2]; o[11] = 0;
    o[12] = p[0]; o[13] = p[1]; o[14] = p[2]; o[15] = 1; return o;
  },
  // T * Ry(yaw) * Rx(pitch) * Rz(roll) * S
  trs(o, x, y, z, yaw = 0, pitch = 0, roll = 0, sx = 1, sy = sx, sz = sx) {
    const cy = Math.cos(yaw), sy_ = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    const r00 = cy * cr + sy_ * sp * sr, r01 = -cy * sr + sy_ * sp * cr, r02 = sy_ * cp;
    const r10 = cp * sr, r11 = cp * cr, r12 = -sp;
    const r20 = -sy_ * cr + cy * sp * sr, r21 = sy_ * sr + cy * sp * cr, r22 = cy * cp;
    o[0] = r00 * sx; o[1] = r10 * sx; o[2] = r20 * sx; o[3] = 0;
    o[4] = r01 * sy; o[5] = r11 * sy; o[6] = r21 * sy; o[7] = 0;
    o[8] = r02 * sz; o[9] = r12 * sz; o[10] = r22 * sz; o[11] = 0;
    o[12] = x; o[13] = y; o[14] = z; o[15] = 1; return o;
  },
  fromQuat(o, q, p) {
    const [x, y, z, w] = q, x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    o[0] = 1 - (yy + zz); o[1] = xy + wz; o[2] = xz - wy; o[3] = 0;
    o[4] = xy - wz; o[5] = 1 - (xx + zz); o[6] = yz + wx; o[7] = 0;
    o[8] = xz + wy; o[9] = yz - wx; o[10] = 1 - (xx + yy); o[11] = 0;
    o[12] = p ? p[0] : 0; o[13] = p ? p[1] : 0; o[14] = p ? p[2] : 0; o[15] = 1; return o;
  },
  invert(o, m) {
    const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3], a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
    const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11], a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
    const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
    const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
    const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) return M4.id(o);
    det = 1 / det;
    o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return o;
  },
  tp(o, m, p) { // transform point
    const x = p[0], y = p[1], z = p[2];
    o[0] = m[0] * x + m[4] * y + m[8] * z + m[12]; o[1] = m[1] * x + m[5] * y + m[9] * z + m[13]; o[2] = m[2] * x + m[6] * y + m[10] * z + m[14]; return o;
  },
  tv(o, m, v) { // transform direction
    const x = v[0], y = v[1], z = v[2];
    o[0] = m[0] * x + m[4] * y + m[8] * z; o[1] = m[1] * x + m[5] * y + m[9] * z; o[2] = m[2] * x + m[6] * y + m[10] * z; return o;
  },
  translate(o, m, x, y, z) { // o = m * T(x,y,z)
    if (o !== m) o.set(m);
    o[12] = m[0] * x + m[4] * y + m[8] * z + m[12]; o[13] = m[1] * x + m[5] * y + m[9] * z + m[13]; o[14] = m[2] * x + m[6] * y + m[10] * z + m[14]; return o;
  },
  _t: new Float32Array(16),
};
const tmpM = () => new Float32Array(16);

// ------------------------------------------------ quaternions [x, y, z, w]
const Q = {
  id: () => [0, 0, 0, 1],
  axis(o, x, y, z, a) { const s = Math.sin(a / 2); o[0] = x * s; o[1] = y * s; o[2] = z * s; o[3] = Math.cos(a / 2); return o; },
  mul(o, a, b) {
    const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
    o[0] = aw * bx + ax * bw + ay * bz - az * by; o[1] = aw * by - ax * bz + ay * bw + az * bx;
    o[2] = aw * bz + ax * by - ay * bx + az * bw; o[3] = aw * bw - ax * bx - ay * by - az * bz; return o;
  },
  norm(o, a) { const l = Math.hypot(a[0], a[1], a[2], a[3]) || 1; o[0] = a[0] / l; o[1] = a[1] / l; o[2] = a[2] / l; o[3] = a[3] / l; return o; },
  // yaw (y), pitch (x), roll (z) in the same order as M4.trs
  ypr(o, yaw, pitch, roll) {
    const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2), cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
    // qy * qx
    const x1 = cy * sp, y1 = sy * cp, z1 = -sy * sp, w1 = cy * cp;
    // * qz
    o[0] = x1 * cr + y1 * sr; o[1] = y1 * cr - x1 * sr; o[2] = w1 * sr + z1 * cr; o[3] = w1 * cr - z1 * sr; return o;
  },
  slerp(o, a, b, t) {
    let bx = b[0], by = b[1], bz = b[2], bw = b[3], c = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if (c < 0) { c = -c; bx = -bx; by = -by; bz = -bz; bw = -bw; }
    let k0 = 1 - t, k1 = t;
    if (c < 0.9995) { const th = Math.acos(c), s = Math.sin(th); k0 = Math.sin((1 - t) * th) / s; k1 = Math.sin(t * th) / s; }
    o[0] = a[0] * k0 + bx * k1; o[1] = a[1] * k0 + by * k1; o[2] = a[2] * k0 + bz * k1; o[3] = a[3] * k0 + bw * k1;
    return Q.norm(o, o);
  },
  rot(o, q, v) {
    const [qx, qy, qz, qw] = q, x = v[0], y = v[1], z = v[2];
    const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
    o[0] = ix * qw + iw * -qx + iy * -qz - iz * -qy; o[1] = iy * qw + iw * -qy + iz * -qx - ix * -qz; o[2] = iz * qw + iw * -qz + ix * -qy - iy * -qx; return o;
  },
};

// camera basis from yaw/pitch/roll (yaw 0 looks toward -z)
function camBasis(yaw, pitch, roll = 0) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  const f = [-sy * cp, sp, -cy * cp];
  let r = [cy, 0, -sy];
  let u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  if (roll) {
    const c = Math.cos(roll), s = Math.sin(roll);
    const r2 = [r[0] * c + u[0] * s, r[1] * c + u[1] * s, r[2] * c + u[2] * s];
    u = [u[0] * c - r[0] * s, u[1] * c - r[1] * s, u[2] * c - r[2] * s]; r = r2;
  }
  return { f, r, u };
}
const dirFromYP = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
const yawTo = (dx, dz) => Math.atan2(-dx, -dz); // yaw that looks along (dx, dz)

// Fibonacci sphere directions (uniform)
function fibSphere(n, jitter = 0) {
  const out = [], ga = PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * ga + jitter;
    out.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  return out;
}

// tiny binary heap keyed by a Float32Array of costs (for A*)
class Heap {
  constructor(cap) { this.a = new Int32Array(cap); this.n = 0; }
  clear() { this.n = 0; }
  push(i, key) {
    const a = this.a; let k = this.n++;
    while (k > 0) { const p = (k - 1) >> 1; if (key(a[p]) <= key(i)) break; a[k] = a[p]; k = p; }
    a[k] = i;
  }
  pop(key) {
    const a = this.a, top = a[0], last = a[--this.n]; let k = 0;
    const n = this.n, kl = key(last);
    for (; ;) {
      let c = 2 * k + 1; if (c >= n) break;
      if (c + 1 < n && key(a[c + 1]) < key(a[c])) c++;
      if (key(a[c]) >= kl) break;
      a[k] = a[c]; k = c;
    }
    if (n > 0) a[k] = last;
    return top;
  }
}

// ------------------------------------------------ event bus (simulation -> effects, audio, HUD)
// A listener registered with show = true only draws or sounds something. While hold is set (the killcam owns the screen) emit() skips those,
// and show() hands a replayed event to them alone, so the match logic never sees it.
const EV = (() => {
  const L = {};
  const E = {
    hold: false,
    on(t, f, show) { if (show) f.show = true; (L[t] || (L[t] = [])).push(f); return f; },
    off(t, f) { const a = L[t]; if (a) { const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); } },
    emit(t, d) { const a = L[t]; if (a) for (let i = 0; i < a.length; i++) { const f = a[i]; if (!(E.hold && f.show)) f(d); } },
    show(t, d) { const a = L[t]; if (a) for (let i = 0; i < a.length; i++) if (a[i].show) a[i](d); },
    clear() { for (const k in L) delete L[k]; },
  };
  return E;
})();
