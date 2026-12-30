/** Pure 2D geometry. Lines, circular arcs and their intersections are exact; ellipses and NURBS are refined with Newton iterations. */
export type P = [number, number];
/** Affine: x' = a x + c y + e ; y' = b x + d y + f */
export type Mat = [number, number, number, number, number, number];
export interface Seg { k: 'seg'; a: P; b: P }
/** CCW, a1 > a0, sweep <= 2PI */
export interface Arc { k: 'arc'; c: P; r: number; a0: number; a1: number; /** traversal is CW (bulge < 0) */ rev?: boolean }
/** c + u cos(t) + v sin(t), t from a0 to a1 (a1 > a0) */
export interface Ell { k: 'ell'; c: P; u: P; v: P; a0: number; a1: number }
export interface Nurb { k: 'nurb'; deg: number; ctrl: P[]; knots: number[]; w: number[] | null; /** cached flattening */ fl?: { t: number[]; p: P[] } }
export type Curve = Seg | Arc | Ell | Nurb;
export interface Box { minX: number; minY: number; maxX: number; maxY: number }

export const TAU = Math.PI * 2;
export const EPS = 1e-9;
export const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
export const mul = (a: P, s: number): P => [a[0] * s, a[1] * s];
export const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
export const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];
export const len = (a: P) => Math.hypot(a[0], a[1]);
export const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const mid = (a: P, b: P): P => lerp(a, b, 0.5);
export const unit = (a: P): P => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
export const perp = (a: P): P => [-a[1], a[0]];
export const polar = (c: P, r: number, t: number): P => [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)];
export const ang = (a: P, b: P) => Math.atan2(b[1] - a[1], b[0] - a[0]);
/** into [0, 2PI) */
export const norm = (t: number) => { t %= TAU; return t < 0 ? t + TAU : t; };
/** Angle t moved into [a0, a0 + 2PI), snapping to a0 when a hair below. */
export const from = (a0: number, t: number) => { const d = norm(t - a0); return a0 + (d > TAU - 1e-9 ? 0 : d); };
export const xy = (v: ArrayLike<number>): P => [v[0], v[1]];

// ------------------------------------------------------------ matrices
export const I: Mat = [1, 0, 0, 1, 0, 0];
/** m after n: apply n first. */
export const compose = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const apply = (m: Mat, p: ArrayLike<number>): P => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
export const applyV = (m: Mat, p: ArrayLike<number>): P => [m[0] * p[0] + m[2] * p[1], m[1] * p[0] + m[3] * p[1]];
export const det = (m: Mat) => m[0] * m[3] - m[1] * m[2];
export const invert = (m: Mat): Mat => {
  const d = det(m) || 1e-300;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
export const translate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
export const rotateM = (t: number, c: P = [0, 0]): Mat => { const s = Math.sin(t), k = Math.cos(t); return [k, s, -s, k, c[0] - k * c[0] + s * c[1], c[1] - s * c[0] - k * c[1]]; };
export const scaleM = (s: number, c: P = [0, 0], sy = s): Mat => [s, 0, 0, sy, c[0] * (1 - s), c[1] * (1 - sy)];
export const mirrorM = (a: P, b: P): Mat => {
  const d = unit(sub(b, a)), c2 = d[0] * d[0] - d[1] * d[1], s2 = 2 * d[0] * d[1];
  return [c2, s2, s2, -c2, a[0] - c2 * a[0] - s2 * a[1], a[1] - s2 * a[0] + c2 * a[1]];
};
export const isSimilar = (m: Mat) => { const x = Math.hypot(m[0], m[1]), y = Math.hypot(m[2], m[3]); return Math.abs(x - y) <= 1e-9 * Math.max(x, y, 1e-30) && Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-9 * Math.max(x * y, 1e-30); };
export const scaleOf = (m: Mat) => Math.sqrt(Math.abs(det(m)));

// ------------------------------------------------------------ boxes
export const emptyBox = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
export const grow = (b: Box, x: number, y: number) => { if (x < b.minX) b.minX = x; if (y < b.minY) b.minY = y; if (x > b.maxX) b.maxX = x; if (y > b.maxY) b.maxY = y; };
export const growBox = (b: Box, o: Box) => { if (o.minX <= o.maxX) { grow(b, o.minX, o.minY); grow(b, o.maxX, o.maxY); } };
export const validBox = (b: Box | null): b is Box => !!b && b.minX <= b.maxX && b.minY <= b.maxY && isFinite(b.minX + b.maxX + b.minY + b.maxY);
export const boxHit = (a: Box, b: Box) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
export const boxIn = (outer: Box, i: Box) => i.minX >= outer.minX && i.maxX <= outer.maxX && i.minY >= outer.minY && i.maxY <= outer.maxY;
export const boxOf = (pts: ArrayLike<number>[]): Box => { const b = emptyBox(); for (const p of pts) grow(b, p[0], p[1]); return b; };
export const padBox = (b: Box, d: number): Box => ({ minX: b.minX - d, minY: b.minY - d, maxX: b.maxX + d, maxY: b.maxY + d });

// ------------------------------------------------------------ constructors
export function bulgeArc(a: P, b: P, bulge: number): Seg | Arc {
  const d = dist(a, b);
  if (Math.abs(bulge) < 1e-10 || d < 1e-300) return { k: 'seg', a, b };
  const th = 4 * Math.atan(Math.abs(bulge)), r = d * (1 + bulge * bulge) / (4 * Math.abs(bulge));
  const m = mid(a, b), n = perp(unit(sub(b, a))), h = d / 2 * (1 - bulge * bulge) / (2 * bulge);
  const c: P = [m[0] + n[0] * h, m[1] + n[1] * h];
  if (bulge > 0) { const a0 = norm(ang(c, a)); return { k: 'arc', c, r, a0, a1: a0 + th }; }
  const a0 = norm(ang(c, b));
  return { k: 'arc', c, r, a0, a1: a0 + th, rev: true };
}
/** Bulge that reproduces a sweep. */
export const sweepBulge = (sweep: number) => Math.tan(sweep / 4);
export function circle3(a: P, b: P, c: P): { c: P; r: number } | null {
  const u = sub(b, a), v = sub(c, a), d = 2 * cross(u, v);
  if (Math.abs(d) < 1e-12 * Math.max(dot(u, u), dot(v, v), 1e-300)) return null;
  const x = (v[1] * dot(u, u) - u[1] * dot(v, v)) / d, y = (u[0] * dot(v, v) - v[0] * dot(u, u)) / d;
  return { c: [a[0] + x, a[1] + y], r: Math.hypot(x, y) };
}
/** Arc through a, b, c in that order. */
export function arc3(a: P, b: P, c: P): Arc | null {
  const o = circle3(a, b, c); if (!o) return null;
  const s = ang(o.c, a), m = from(s, ang(o.c, b)), e = from(s, ang(o.c, c));
  if (m < e) return { k: 'arc', c: o.c, r: o.r, a0: norm(s), a1: norm(s) + (e - s) };
  const s2 = norm(ang(o.c, c)); return { k: 'arc', c: o.c, r: o.r, a0: s2, a1: from(s2, ang(o.c, a)), rev: true };
}

// ------------------------------------------------------------ evaluation
export function at(c: Curve, t: number): P {
  switch (c.k) {
    case 'seg': return lerp(c.a, c.b, t);
    case 'arc': return polar(c.c, c.r, c.rev ? c.a1 + (c.a0 - c.a1) * t : c.a0 + (c.a1 - c.a0) * t);
    case 'ell': { const s = c.a0 + (c.a1 - c.a0) * t, k = Math.cos(s), n = Math.sin(s); return [c.c[0] + c.u[0] * k + c.v[0] * n, c.c[1] + c.u[1] * k + c.v[1] * n]; }
    case 'nurb': return nurbAt(c, t);
  }
}
export function deriv(c: Curve, t: number): P {
  if (c.k === 'seg') return sub(c.b, c.a);
  if (c.k === 'arc') { const sw = c.rev ? c.a0 - c.a1 : c.a1 - c.a0, s = (c.rev ? c.a1 : c.a0) + sw * t; return [-c.r * Math.sin(s) * sw, c.r * Math.cos(s) * sw]; }
  if (c.k === 'ell') { const sw = c.a1 - c.a0, s = c.a0 + sw * t, k = Math.cos(s), n = Math.sin(s); return [(-c.u[0] * n + c.v[0] * k) * sw, (-c.u[1] * n + c.v[1] * k) * sw]; }
  const h = 1e-5, a = Math.max(0, t - h), b = Math.min(1, t + h); return mul(sub(at(c, b), at(c, a)), 1 / (b - a));
}
function nurbAt(c: Nurb, t: number): P {
  const { deg: p, ctrl, knots: U } = c, n = ctrl.length - 1;
  const lo = U[p], hi = U[n + 1], u = Math.min(hi, Math.max(lo, lo + (hi - lo) * t));
  let k = p; { let a = p, b = n; while (a < b) { const m = (a + b + 1) >> 1; if (U[m] <= u) a = m; else b = m - 1; } k = a; }
  const d: [number, number, number][] = [];
  for (let j = 0; j <= p; j++) { const q = ctrl[k - p + j], w = c.w ? c.w[k - p + j] ?? 1 : 1; d.push([q[0] * w, q[1] * w, w]); }
  for (let r = 1; r <= p; r++) for (let j = p; j >= r; j--) {
    const i = k - p + j, den = U[i + p - r + 1] - U[i], a = den ? (u - U[i]) / den : 0;
    const x = d[j], y = d[j - 1]; d[j] = [y[0] + (x[0] - y[0]) * a, y[1] + (x[1] - y[1]) * a, y[2] + (x[2] - y[2]) * a];
  }
  return [d[p][0] / d[p][2], d[p][1] / d[p][2]];
}
/** Parameters + points approximating a curve; ell and nurb only need this. */
export function samples(c: Curve): { t: number[]; p: P[] } {
  if (c.k === 'nurb' && c.fl) return c.fl;
  const n = c.k === 'seg' ? 1 : c.k === 'arc' ? Math.max(4, Math.ceil((c.a1 - c.a0) / TAU * 128)) : c.k === 'ell' ? Math.max(8, Math.ceil((c.a1 - c.a0) / TAU * 180)) : Math.min(6000, Math.max(16, (c.ctrl.length - c.deg) * 24));
  const t: number[] = [], p: P[] = [];
  for (let i = 0; i <= n; i++) { t.push(i / n); p.push(at(c, i / n)); }
  const r = { t, p }; if (c.k === 'nurb') c.fl = r; return r;
}
/** Points with chord error <= tol (capped). Includes both ends. */
export function flatten(c: Curve, tol: number): P[] {
  if (c.k === 'seg') return [c.a, c.b];
  if (c.k === 'nurb') return samples(c).p;
  const r = c.k === 'arc' ? c.r : Math.max(len(c.u), len(c.v)), sw = c.a1 - c.a0;
  const step = r > tol ? 2 * Math.acos(1 - tol / r) : Math.PI / 2;
  const n = Math.min(20000, Math.max(sw > 3 ? 8 : 2, Math.ceil(sw / step))), out: P[] = [];
  for (let i = 0; i <= n; i++) out.push(at(c, i / n));
  return out;
}
export function curveLen(c: Curve, t0 = 0, t1 = 1): number {
  if (c.k === 'seg') return dist(c.a, c.b) * (t1 - t0);
  if (c.k === 'arc') return c.r * (c.a1 - c.a0) * (t1 - t0);
  if (c.k === 'nurb') { // speed may jump at knots, so integrate span by span
    const lo = c.knots[c.deg], hi = c.knots[c.ctrl.length], ks = [...new Set(c.knots.map(k => (k - lo) / (hi - lo)))].filter(k => k > t0 + 1e-9 && k < t1 - 1e-9), cut = [t0, ...ks, t1];
    if (cut.length > 2) { let q = 0; for (let i = 0; i + 1 < cut.length; i++) q += spanLen(c, cut[i] + 1e-12, cut[i + 1] - 1e-12, 6); return q; }
    return spanLen(c, t0, t1, 16);
  }
  return spanLen(c, t0, t1, 32);
}
// Gauss-Legendre 5
const GX = [0, 0.5384693101056831, -0.5384693101056831, 0.906179845938664, -0.906179845938664], GW = [0.5688888888888889, 0.47862867049936647, 0.47862867049936647, 0.23692688505618908, 0.23692688505618908];
function spanLen(c: Curve, t0: number, t1: number, n: number): number {
  const sum = (n: number) => { let s = 0; const h = (t1 - t0) / n; for (let i = 0; i < n; i++) { const m = t0 + (i + 0.5) * h; for (let j = 0; j < 5; j++) s += GW[j] * len(deriv(c, m + GX[j] * h / 2)); } return s * h / 2; };
  // halve the steps until the length no longer changes: tight bends need more than gentle ones
  let a = sum(n); for (let k = n * 2; k <= 2048; k *= 2) { const b = sum(k); if (Math.abs(b - a) <= Math.abs(b) * 1e-11) return b; a = b; } return a;
}
/** Parameter at arc length s from the start. */
export function paramAtLen(c: Curve, s: number): number {
  if (c.k === 'seg' || c.k === 'arc') { const L = curveLen(c); return L ? s / L : 0; }
  let a = 0, b = 1; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (curveLen(c, 0, m) < s) a = m; else b = m; } return (a + b) / 2;
}
export function curveBox(c: Curve, b: Box = emptyBox()): Box {
  if (c.k === 'seg') { grow(b, c.a[0], c.a[1]); grow(b, c.b[0], c.b[1]); return b; }
  if (c.k === 'arc') {
    const s = polar(c.c, c.r, c.a0), e = polar(c.c, c.r, c.a1); grow(b, s[0], s[1]); grow(b, e[0], e[1]);
    for (let q = 0; q < 4; q++) { const t = from(c.a0, q * Math.PI / 2); if (t <= c.a1) { const p = polar(c.c, c.r, t); grow(b, p[0], p[1]); } }
    return b;
  }
  for (const p of samples(c).p) grow(b, p[0], p[1]); return b;
}
export function nearest(c: Curve, p: P): { t: number; p: P; d: number } {
  let t: number;
  if (c.k === 'seg') { const d = sub(c.b, c.a), l = dot(d, d); t = l ? Math.min(1, Math.max(0, dot(sub(p, c.a), d) / l)) : 0; }
  else if (c.k === 'arc') {
    const s = from(c.a0, ang(c.c, p)), sw = c.a1 - c.a0;
    if (s <= c.a1) t = (s - c.a0) / sw; else t = dist(p, polar(c.c, c.r, c.a0)) < dist(p, polar(c.c, c.r, c.a1)) ? 0 : 1;
    if (c.rev) t = 1 - t;
  } else {
    const s = samples(c); let best = Infinity; t = 0;
    for (let i = 0; i + 1 < s.p.length; i++) { const a = s.p[i], d = sub(s.p[i + 1], a), l = dot(d, d), u = l ? Math.min(1, Math.max(0, dot(sub(p, a), d) / l)) : 0, q = dist(p, [a[0] + d[0] * u, a[1] + d[1] * u]); if (q < best) { best = q; t = s.t[i] + (s.t[i + 1] - s.t[i]) * u; } }
    let lo = Math.max(0, t - 1 / s.t.length), hi = Math.min(1, t + 1 / s.t.length);
    for (let i = 0; i < 50; i++) { const a = lo + (hi - lo) * 0.382, b = lo + (hi - lo) * 0.618; if (dist(at(c, a), p) < dist(at(c, b), p)) hi = b; else lo = a; }
    t = (lo + hi) / 2;
  }
  const q = at(c, t); return { t, p: q, d: dist(p, q) };
}
export const reverse = (c: Curve): Curve => c.k === 'seg' ? { k: 'seg', a: c.b, b: c.a } : c.k === 'arc' ? { ...c, rev: !c.rev } : c.k === 'ell'
  ? { k: 'ell', c: c.c, u: c.u, v: mul(c.v, -1), a0: -c.a1, a1: -c.a0 }
  : { k: 'nurb', deg: c.deg, ctrl: [...c.ctrl].reverse(), w: c.w ? [...c.w].reverse() : null, knots: c.knots.map(k => c.knots[0] + c.knots[c.knots.length - 1] - k).reverse() };
/** Sub-curve between parameters t0 < t1. NURBS: exact, by knot insertion. */
export function subCurve(c: Curve, t0: number, t1: number): Curve {
  switch (c.k) {
    case 'seg': return { k: 'seg', a: at(c, t0), b: at(c, t1) };
    case 'arc': { const sw = c.a1 - c.a0; return c.rev ? { ...c, a0: c.a0 + sw * (1 - t1), a1: c.a0 + sw * (1 - t0) } : { ...c, a0: c.a0 + sw * t0, a1: c.a0 + sw * t1 }; }
    case 'ell': { const sw = c.a1 - c.a0; return { ...c, a0: c.a0 + sw * t0, a1: c.a0 + sw * t1 }; }
    case 'nurb': return nurbSub(c, t0, t1);
  }
}
function nurbSub(c: Nurb, t0: number, t1: number): Nurb {
  const p = c.deg, lo = c.knots[p], hi = c.knots[c.ctrl.length];
  let U = [...c.knots], H = c.ctrl.map((q, i) => { const w = c.w?.[i] ?? 1; return [q[0] * w, q[1] * w, w]; });
  const insert = (u: number) => {
    let mult = U.filter(k => Math.abs(k - u) < 1e-12).length;
    for (; mult < p; mult++) {
      let k = -1; for (let i = 0; i < U.length - 1; i++) if (U[i] <= u + 1e-12 && u < U[i + 1] - 1e-12) k = i; if (k < 0) return;
      const Q: number[][] = [];
      for (let i = 0; i <= H.length; i++) {
        if (i <= k - p) Q.push(H[i]); else if (i > k) Q.push(H[i - 1]);
        else { const a = (u - U[i]) / ((U[i + p] - U[i]) || 1); Q.push(H[i].map((x, j) => H[i - 1][j] * (1 - a) + x * a)); }
      }
      H = Q; U = [...U.slice(0, k + 1), u, ...U.slice(k + 1)];
    }
  };
  const a = lo + (hi - lo) * t0, b = lo + (hi - lo) * t1;
  if (t0 > 1e-12) insert(a); if (t1 < 1 - 1e-12) insert(b);
  // after insertion the control point just before the first copy of a knot lies on the curve
  const i0 = t0 > 1e-12 ? U.findIndex(k => Math.abs(k - a) < 1e-12) - 1 : 0;
  const last = t1 < 1 - 1e-12 ? U.findIndex(k => Math.abs(k - b) < 1e-12) - 1 : H.length - 1;
  const pts = H.slice(i0, last + 1), inner = U.filter(k => k > a + 1e-12 && k < b - 1e-12);
  const K = [...Array(p + 1).fill(a), ...inner, ...Array(p + 1).fill(b)];
  return { k: 'nurb', deg: p, knots: K, ctrl: pts.map(q => [q[0] / q[2], q[1] / q[2]] as P), w: c.w ? pts.map(q => q[2]) : null };
}
export function transformCurve(c: Curve, m: Mat): Curve {
  if (c.k === 'seg') return { k: 'seg', a: apply(m, c.a), b: apply(m, c.b) };
  if (c.k === 'nurb') return { k: 'nurb', deg: c.deg, knots: c.knots, w: c.w, ctrl: c.ctrl.map(p => apply(m, p)) };
  if (c.k === 'arc' && isSimilar(m)) {
    const o = apply(m, c.c), r = c.r * Math.hypot(m[0], m[1]), rot = Math.atan2(m[1], m[0]), sw = c.a1 - c.a0;
    if (det(m) > 0) { const a0 = norm(c.a0 + rot); return { ...c, c: o, r, a0, a1: a0 + sw }; }
    const a0 = norm(rot - c.a1); return { ...c, c: o, r, a0, a1: a0 + sw, rev: !c.rev };
  }
  if (c.k === 'arc') return { k: 'ell', c: apply(m, c.c), u: applyV(m, [c.r, 0]), v: applyV(m, [0, c.r]), a0: c.a0, a1: c.a1 };
  return { ...c, c: apply(m, c.c), u: applyV(m, c.u), v: applyV(m, c.v) };
}

// ------------------------------------------------------------ intersections
export interface Hit { p: P; ta: number; tb: number }
const segT = (s: Seg, p: P) => { const d = sub(s.b, s.a), l = dot(d, d); return l ? dot(sub(p, s.a), d) / l : 0; };
/** Parameter of a point known to lie on the full circle. May fall outside 0..1. */
export const arcT = (a: Arc, p: P) => {
  const sw = a.a1 - a.a0; let d = norm(ang(a.c, p) - a.a0);
  if (d > sw) { const over = d - sw, under = TAU - d; if (under < over) d = -under; }
  const t = sw ? d / sw : 0; return a.rev ? 1 - t : t;
};
/**
 * Intersections of a and b. With extA/extB lines count as infinite and arcs as full circles.
 * Parameters outside 0..1 are only returned for extended curves.
 */
export function intersect(a: Curve, b: Curve, extA = false, extB = false): Hit[] {
  const out: Hit[] = []; const tol = 1e-9;
  const push = (p: P, ta: number, tb: number) => {
    const la = a.k === 'seg' ? dist(a.a, a.b) : a.k === 'arc' ? a.r * (a.a1 - a.a0) : 1, lb = b.k === 'seg' ? dist(b.a, b.b) : b.k === 'arc' ? b.r * (b.a1 - b.a0) : 1;
    const ea = Math.max(tol, tol * 1e2 / (la || 1)), eb = Math.max(tol, tol * 1e2 / (lb || 1));
    if (!extA && (ta < -ea || ta > 1 + ea)) return; if (!extB && (tb < -eb || tb > 1 + eb)) return;
    if (!isFinite(p[0] + p[1])) return;
    out.push({ p, ta, tb });
  };
  if (a.k === 'seg' && b.k === 'seg') {
    const r = sub(a.b, a.a), s = sub(b.b, b.a), d = cross(r, s);
    if (Math.abs(d) <= 1e-12 * len(r) * len(s)) return out;
    const q = sub(b.a, a.a), t = cross(q, s) / d, u = cross(q, r) / d; push(lerp(a.a, a.b, t), t, u);
  } else if (a.k === 'seg' && b.k === 'arc') {
    const d = sub(a.b, a.a), L = len(d); if (!L) return out; const u = mul(d, 1 / L), f = sub(b.c, a.a), m = dot(f, u), h = Math.abs(cross(u, f));
    const e = b.r * b.r - h * h, slack = 1e-9 * Math.max(1, b.r) * b.r;
    if (e < -slack) return out;
    const q = Math.sqrt(Math.max(0, e));
    for (const s of q * q <= slack ? [m] : [m - q, m + q]) { const p: P = [a.a[0] + u[0] * s, a.a[1] + u[1] * s]; push(p, s / L, arcT(b, p)); }
  } else if (a.k === 'arc' && b.k === 'seg') { for (const h of intersect(b, a, extB, extA)) out.push({ p: h.p, ta: h.tb, tb: h.ta }); }
  else if (a.k === 'arc' && b.k === 'arc') {
    const d = dist(a.c, b.c), slack = 1e-9 * Math.max(a.r, b.r, 1);
    if (d < 1e-12 || d > a.r + b.r + slack || d < Math.abs(a.r - b.r) - slack) return out;
    const x = (d * d + a.r * a.r - b.r * b.r) / (2 * d), e = a.r * a.r - x * x, y = Math.sqrt(Math.max(0, e)), u = unit(sub(b.c, a.c)), n = perp(u);
    for (const s of y <= slack ? [0] : [y, -y]) { const p: P = [a.c[0] + u[0] * x + n[0] * s, a.c[1] + u[1] * x + n[1] * s]; push(p, arcT(a, p), arcT(b, p)); }
  } else {
    // at least one free-form curve: polyline crossings, then Newton
    const A = extSamples(a, extA), B = extSamples(b, extB);
    const cells = B.p.length > 40 ? chunk(B.p) : null;
    for (let i = 0; i + 1 < A.p.length; i++) {
      const p = A.p[i], q = A.p[i + 1], bx = { minX: Math.min(p[0], q[0]), maxX: Math.max(p[0], q[0]), minY: Math.min(p[1], q[1]), maxY: Math.max(p[1], q[1]) };
      const ranges = cells ? cells.filter(c => boxHit(c.b, bx)) : [{ i: 0, j: B.p.length - 1 }];
      for (const r0 of ranges) for (let j = r0.i; j < r0.j; j++) {
        const r = B.p[j], s = B.p[j + 1];
        if (Math.max(r[0], s[0]) < bx.minX || Math.min(r[0], s[0]) > bx.maxX || Math.max(r[1], s[1]) < bx.minY || Math.min(r[1], s[1]) > bx.maxY) continue;
        const u = sub(q, p), v = sub(s, r), d = cross(u, v); if (Math.abs(d) < 1e-300) continue;
        const w = sub(r, p), t1 = cross(w, v) / d, t2 = cross(w, u) / d; if (t1 < -1e-6 || t1 > 1 + 1e-6 || t2 < -1e-6 || t2 > 1 + 1e-6) continue;
        let ta = A.t[i] + (A.t[i + 1] - A.t[i]) * t1, tb = B.t[j] + (B.t[j + 1] - B.t[j]) * t2;
        for (let k = 0; k < 12; k++) {
          const F = sub(at(a, ta), at(b, tb)), da = deriv(a, ta), db = deriv(b, tb), D = -da[0] * db[1] + da[1] * db[0]; if (Math.abs(D) < 1e-300) break;
          const x = (-F[0] * -db[1] - -F[1] * -db[0]) / D, y = (da[0] * -F[1] - da[1] * -F[0]) / D; ta += x; tb += y; if (Math.abs(x) + Math.abs(y) < 1e-14) break;
        }
        const pt = at(a, ta); if (!out.some(h => Math.abs(h.ta - ta) < 1e-7)) push(pt, ta, tb);
      }
    }
  }
  return out;
}
const chunk = (p: P[]) => { const r: { i: number; j: number; b: Box }[] = []; for (let i = 0; i < p.length - 1; i += 16) { const j = Math.min(p.length - 1, i + 16); r.push({ i, j, b: boxOf(p.slice(i, j + 1)) }); } return r; };
function extSamples(c: Curve, ext: boolean) {
  if (!ext || c.k === 'nurb' || c.k === 'ell') return samples(c);
  if (c.k === 'seg') { const n = 1e5; return { t: [-n, 0, 1, n], p: [at(c, -n), c.a, c.b, at(c, n)] }; }
  const full = TAU / (c.a1 - c.a0), t: number[] = [], p: P[] = []; for (let i = 0; i <= 128; i++) { t.push(full * i / 128); p.push(at(c, full * i / 128)); } return { t, p };
}

// ------------------------------------------------------------ polygons
/** Signed area enclosed by a bulged loop (implicitly closed). CCW positive. */
export function loopArea(pts: ArrayLike<number>[]): number {
  if (pts.length < 2) return 0;
  const ox = pts[0][0], oy = pts[0][1]; let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length]; s += ((a[0] - ox) * (b[1] - oy) - (b[0] - ox) * (a[1] - oy)) / 2;
    const g = a[2] || 0; if (Math.abs(g) > 1e-10) { const th = 4 * Math.atan(g), d = dist(a, b), r = d * (1 + g * g) / (4 * Math.abs(g)); s += r * r * (th - Math.sin(th)) / 2; }
  }
  return s;
}
export function loopLen(pts: ArrayLike<number>[], closed: boolean): number {
  let s = 0; const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) s += curveLen(bulgeArc(xy(pts[i]), xy(pts[(i + 1) % pts.length]), pts[i][2] || 0)); return s;
}
export function inside(p: P, poly: ArrayLike<number>[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; }
  return c;
}
/** Curves of a bulged polyline. */
export function loopCurves(pts: ArrayLike<number>[], closed: boolean): (Seg | Arc)[] {
  const r: (Seg | Arc)[] = [], n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) { const a = xy(pts[i]), b = xy(pts[(i + 1) % pts.length]); if (dist(a, b) > 1e-12) r.push(bulgeArc(a, b, pts[i][2] || 0)); }
  return r;
}
export const flatLoop = (pts: ArrayLike<number>[], closed: boolean, tol: number): P[] => { const out: P[] = pts.length ? [xy(pts[0])] : []; for (const c of loopCurves(pts, closed)) out.push(...flatten(c, tol).slice(1)); return out; };
/** Self-crossing test for a flat polygon; used to flag unreliable areas. */
export function selfCrosses(p: ArrayLike<number>[]): boolean {
  const n = p.length; if (n > 2000) return false;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const h = intersect({ k: 'seg', a: xy(p[i]), b: xy(p[i + 1]) }, { k: 'seg', a: xy(p[j]), b: xy(p[(j + 1) % n]) }); if (h.some(x => x.ta > 1e-9 && x.ta < 1 - 1e-9 && x.tb > 1e-9 && x.tb < 1 - 1e-9)) return true;
  }
  return false;
}
export function simplify(p: P[], tol: number): P[] {
  if (p.length < 3) return p; const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1; const st: [number, number][] = [[0, p.length - 1]];
  while (st.length) { const [i, j] = st.pop()!; let m = 0, k = -1; const s: Seg = { k: 'seg', a: p[i], b: p[j] }; for (let q = i + 1; q < j; q++) { const d = nearest(s, p[q]).d; if (d > m) { m = d; k = q; } } if (m > tol) { keep[k] = 1; st.push([i, k], [k, j]); } }
  return p.filter((_, i) => keep[i]);
}
export { segT };
