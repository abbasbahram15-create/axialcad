/** Smart pen: turns a rough stroke into the exact shape it most likely means. */
import { P, TAU, add, sub, mul, dot, dist, ang, unit, mid, simplify, circle3, arc3, boxOf, polar, norm, cross } from './geom';

export type Guess =
  | { k: 'line'; a: P; b: P } | { k: 'circle'; c: P; r: number } | { k: 'ellipse'; c: P; u: P; ratio: number }
  | { k: 'rect'; pts: P[] } | { k: 'polygon'; pts: P[] } | { k: 'arc'; a: P; m: P; b: P } | { k: 'pline'; pts: P[] };

/** Least-squares circle (Kasa). */
function fitCircle(p: P[]): { c: P; r: number; err: number } | null {
  const o = p.reduce((s, q) => add(s, q), [0, 0] as P).map(v => v / p.length) as P; let xx = 0, xy = 0, yy = 0, xz = 0, yz = 0;
  for (const q of p) { const x = q[0] - o[0], y = q[1] - o[1], z = x * x + y * y; xx += x * x; xy += x * y; yy += y * y; xz += x * z; yz += y * z; }
  const d = 2 * (xx * yy - xy * xy); if (Math.abs(d) < 1e-30) return null; const a = (xz * yy - yz * xy) / d, b = (yz * xx - xz * xy) / d, c: P = [o[0] + a, o[1] + b];
  const r = p.reduce((s, q) => s + dist(q, c), 0) / p.length; return { c, r, err: Math.max(...p.map(q => Math.abs(dist(q, c) - r))) / r };
}
/** Even spacing, so slow parts of a stroke do not weigh more. */
function even(p: P[], n: number): P[] { const L = [0]; for (let i = 1; i < p.length; i++) L.push(L[i - 1] + dist(p[i], p[i - 1])); const r: P[] = [], tot = L[L.length - 1]; let k = 1; for (let i = 0; i < n; i++) { const s = tot * i / (n - 1); while (k < p.length - 1 && L[k] < s) k++; const q = (s - L[k - 1]) / ((L[k] - L[k - 1]) || 1); r.push(add(p[k - 1], mul(sub(p[k], p[k - 1]), Math.min(1, Math.max(0, q))))); } return r; }
const offLine = (p: P, a: P, b: P) => Math.abs(cross(unit(sub(b, a)), sub(p, a)));

/** `snapAngle` straightens lines within this many radians of horizontal or vertical. */
export function recognize(raw: P[], snapAngle = 0.12): Guess | null {
  if (raw.length < 2) return null; const b = boxOf(raw), size = Math.hypot(b.maxX - b.minX, b.maxY - b.minY); if (!(size > 0)) return null;
  const p = even(raw, 64), a = p[0], z = p[63], path = p.slice(1).reduce((s, q, i) => s + dist(q, p[i]), 0), closed = dist(a, z) < path * 0.16 && path > size * 1.5;
  const flat = (q: P, r: P): [P, P] => { const t = ang(q, r), n = Math.round(t / (Math.PI / 2)) * Math.PI / 2; if (Math.abs(t - n) > snapAngle) return [q, r]; return [q, add(q, mul([Math.cos(n), Math.sin(n)], dist(q, r)))].map(v => [v[0], v[1]]) as [P, P]; };
  if (!closed) {
    if (Math.max(...p.map(q => offLine(q, a, z))) < dist(a, z) * 0.06) { const [u, v] = flat(a, z); return { k: 'line', a: u, b: v }; }
    const s = simplify(p, size * 0.045), f = fitCircle(p);
    if (f && f.err < 0.07 && f.r < size * 6 && s.length > 2 && arc3(a, p[32], z)) { const e = (q: P) => polar(f.c, f.r, ang(f.c, q)); return { k: 'arc', a: e(a), m: e(p[32]), b: e(z) }; }
    return { k: 'pline', pts: s };
  }
  // corners decide between round and angular shapes
  const ring = [...p.slice(0, 63)], far = ring.reduce((m, q, i) => dist(q, ring[0]) > dist(ring[m], ring[0]) ? i : m, 0), rot = [...ring.slice(far), ...ring.slice(0, far), ring[far]], s0 = simplify(rot, size * 0.055).slice(0, -1);
  const corners = s0.filter((q, i) => { const u = s0[(i - 1 + s0.length) % s0.length], v = s0[(i + 1) % s0.length]; const c = dot(unit(sub(u, q)), unit(sub(v, q))); return c > -0.95; });
  const circ = fitCircle(ring); if (circ && circ.err < 0.1) return { k: 'circle', c: circ.c, r: circ.r };
  if (corners.length === 4) {
    const e = corners.map((q, i) => sub(corners[(i + 1) % 4], q)), sq = [0, 1, 2, 3].every(i => Math.abs(dot(unit(e[i]), unit(e[(i + 1) % 4]))) < 0.3); const edge = Math.max(...ring.map(q => Math.min(...corners.map((c, i) => segDist(q, c, corners[(i + 1) % 4]))))) < size * 0.06;
    if (sq && edge) { let t = 0; const w0 = (dist(corners[0], corners[1]) + dist(corners[2], corners[3])) / 2, h0 = (dist(corners[1], corners[2]) + dist(corners[3], corners[0])) / 2; for (let i = 0; i < 4; i++) { let v = ang([0, 0], e[i]) - i * Math.PI / 2 * Math.sign(cross(e[0], e[1])); const base = ang([0, 0], e[0]); v = base + Math.atan2(Math.sin(v - base), Math.cos(v - base)); t += v / 4; } const n = Math.round(t / (Math.PI / 2)) * Math.PI / 2; if (Math.abs(t - n) <= snapAngle) t = n; const c = mid(mid(corners[0], corners[2]), mid(corners[1], corners[3])), u: P = mul([Math.cos(t), Math.sin(t)], w0 / 2), v: P = mul([-Math.sin(t), Math.cos(t)], h0 / 2); return { k: 'rect', pts: [sub(sub(c, u), v), sub(add(c, u), v), add(add(c, u), v), add(sub(c, u), v)] }; }
  }
  const el = fitEllipse(ring); if (el && el.err < 0.1) return { k: 'ellipse', c: el.c, u: el.u, ratio: el.ratio };
  if (corners.length >= 3) return { k: 'polygon', pts: corners }; return circ ? { k: 'circle', c: circ.c, r: circ.r } : null;
}
const segDist = (p: P, a: P, b: P) => { const d = sub(b, a), l = dot(d, d) || 1, t = Math.min(1, Math.max(0, dot(sub(p, a), d) / l)); return dist(p, add(a, mul(d, t))); };
/** Axes from the principal directions of the outline. */
function fitEllipse(p: P[]): { c: P; u: P; ratio: number; err: number } | null {
  const c = p.reduce((s, q) => add(s, q), [0, 0] as P).map(v => v / p.length) as P; let xx = 0, xy = 0, yy = 0; for (const q of p) { const d = sub(q, c); xx += d[0] * d[0]; xy += d[0] * d[1]; yy += d[1] * d[1]; } let t = 0.5 * Math.atan2(2 * xy, xx - yy); const n = Math.round(t / (Math.PI / 2)) * Math.PI / 2; if (Math.abs(t - n) < 0.14) t = n;
  const e: P = [Math.cos(t), Math.sin(t)], f: P = [-e[1], e[0]], A = Math.max(...p.map(q => Math.abs(dot(sub(q, c), e)))), B = Math.max(...p.map(q => Math.abs(dot(sub(q, c), f)))); if (!(A > 0 && B > 0)) return null; const err = Math.max(...p.map(q => Math.abs(Math.hypot(dot(sub(q, c), e) / A, dot(sub(q, c), f) / B) - 1))); return A >= B ? { c, u: mul(e, A), ratio: B / A, err } : { c, u: mul(f, B), ratio: A / B, err };
}
void circle3; void norm; void TAU;
