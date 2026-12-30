/** Object snap. Works on world curves so it also reaches inside blocks. */
import type { Ent } from '../contracts';
import { P, Curve, Box, TAU, at, dist, nearest, intersect, polar, from, boxHit, curveBox, sub, dot, xy, unit, add, mul, ang, norm } from './geom';

export type SnapKind = 'end' | 'mid' | 'cen' | 'int' | 'per' | 'near' | 'quad' | 'node' | 'grid';
export interface Snap { kind: SnapKind; p: P; e?: Ent }
export type SnapSet = Record<Exclude<SnapKind, 'grid'>, boolean>;
export const DEFAULT_SNAPS: SnapSet = { end: true, mid: true, cen: true, int: true, per: true, near: false, quad: false, node: true };
// Lower wins at similar distance: exact points beat "nearest"
const RANK: Record<SnapKind, number> = { int: 0, end: 0, node: 0, cen: 0.18, mid: 0.12, quad: 0.15, per: 0.25, near: 0.8, grid: 1 };

export function snap(items: { e: Ent; c: Curve[] }[], p: P, r: number, on: SnapSet, base: P | null, skip?: Set<string>): Snap | null {
  let best: Snap | null = null, bs = Infinity; const tryP = (kind: SnapKind, q: P, e?: Ent, reach = r) => { const d = dist(p, q); if (d > reach) return; const s = d / r + RANK[kind]; if (s < bs - 1e-12) { bs = s; best = { kind, p: q, e }; } };
  const box: Box = { minX: p[0] - r, minY: p[1] - r, maxX: p[0] + r, maxY: p[1] + r }, near: { c: Curve; e: Ent }[] = [];
  for (const { e, c } of items) {
    if (skip?.has(e.id)) continue;
    if (on.node) { if (e.t === 'point' || e.t === 'text' || e.t === 'mtext' || e.t === 'insert') tryP('node', xy(e.p), e); }
    for (const k of c) {
      const n = nearest(k, p), close = n.d <= r;
      if ((k.k === 'arc' || k.k === 'ell') && on.cen && (close || dist(k.c, p) <= r)) { tryP('cen', k.c, e); if (close && dist(k.c, p) > r) { const s = n.d / r + 0.9; if (s < bs) { bs = s; best = { kind: 'cen', p: k.c, e }; } } }
      if (!close) continue; near.push({ c: k, e }); const full = (k.k === 'arc' || k.k === 'ell') && k.a1 - k.a0 > TAU - 1e-9;
      if (on.end && !full) { tryP('end', at(k, 0), e); tryP('end', at(k, 1), e); }
      if (on.mid && !full) tryP('mid', at(k, 0.5), e);
      if (on.quad && k.k === 'arc') for (let q = 0; q < 4; q++) { const t = from(k.a0, q * Math.PI / 2); if (t <= k.a1) tryP('quad', polar(k.c, k.r, t), e); }
      if (on.per && base) { const f = foot(k, base, p); if (f) tryP('per', f, e); }
      if (on.near) tryP('near', n.p, e);
    }
  }
  if (on.int && near.length > 1) { const m = near.slice(0, 40); for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) if (boxHit(curveBox(m[i].c), box) && boxHit(curveBox(m[j].c), box)) for (const h of intersect(m[i].c, m[j].c)) tryP('int', h.p, m[i].e); }
  return best;
}
/** Foot of the perpendicular from `b`, choosing the one nearest the cursor. */
function foot(c: Curve, b: P, cur: P): P | null {
  if (c.k === 'seg') { const d = sub(c.b, c.a), l = dot(d, d); if (!l) return null; const t = dot(sub(b, c.a), d) / l; return t < -1e-9 || t > 1 + 1e-9 ? null : at(c, t); }
  if (c.k === 'arc') { if (dist(b, c.c) < 1e-12) return null; const u = unit(sub(b, c.c)), q = [add(c.c, mul(u, c.r)), add(c.c, mul(u, -c.r))].filter(x => from(c.a0, norm(ang(c.c, x))) <= c.a1 + 1e-9); return q.sort((x, y) => dist(x, cur) - dist(y, cur))[0] ?? null; }
  return null;
}
export const orthoTo = (base: P, p: P, step = Math.PI / 2): P => { const a = Math.round(ang(base, p) / step) * step, d = dot(sub(p, base), [Math.cos(a), Math.sin(a)]); return [base[0] + Math.cos(a) * d, base[1] + Math.sin(a) * d]; };
export const niceStep = (min: number) => { const e = Math.pow(10, Math.floor(Math.log10(min))), m = min / e; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e; };
