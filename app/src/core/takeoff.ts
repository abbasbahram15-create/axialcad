/** Quantity math for the measure and takeoff tools. Pure; everything is in drawing units. */
import type { Ent, HatchE } from '../contracts';
import { P, TAU, dist, len, sub, dot, loopArea, loopLen, flatLoop, flatten, inside, selfCrosses, curveLen, xy } from './geom';
import { curvesOf } from './edit';

export interface Ring { pts: P[]; area: number; perim: number }
export interface Opening { w: number; h: number; n: number }

const LINEAR = new Set(['line', 'arc', 'circle', 'ellipse', 'poly', 'poly3', 'spline']);
/** Length of a line-like object; null for everything else. */
export const lengthOf = (e: Ent): number | null => LINEAR.has(e.t) ? curvesOf(e).reduce((s, c) => s + curveLen(c), 0) : null;
/** Points along an object, fine enough to draw on screen. */
export function outlineOf(e: Ent): P[] {
  const out: P[] = [];
  for (const c of curvesOf(e)) { const r = c.k === 'arc' ? c.r : c.k === 'ell' ? len(c.u) : 0, f = flatten(c, r ? r / 500 : 1e-3); out.push(...(out.length && dist(out[out.length - 1], f[0]) < 1e-9 ? f.slice(1) : f)); }
  return out;
}
const closeGap = (pts: P[]) => pts.length > 3 && dist(pts[0], pts[pts.length - 1]) <= 1e-6 * Math.max(1, dist(pts[0], pts[1]));
const open = (pts: P[]) => closeGap(pts) ? pts.slice(0, -1) : pts;

/** Area and perimeter of a closed object; null when it is not closed. */
export function ringOf(e: Ent): Ring | null {
  if (e.t === 'hatch') { const o = e.paths.find(p => p.outer) ?? e.paths[0]; return o ? { pts: open(flatLoop(o.pts, true, loopLen(o.pts, true) / 2000)), area: hatchArea(e), perim: e.paths.reduce((s, p) => s + loopLen(p.pts, true), 0) } : null; }
  if (lengthOf(e) === null) return null;
  const flat = outlineOf(e), perim = lengthOf(e)!;
  if (e.t === 'circle') return { pts: open(flat), area: Math.PI * e.r * e.r, perim };
  if (e.t === 'ellipse') { const a = Math.hypot(e.maj[0], e.maj[1]), full = curveLen(curvesOf(e)[0]) > 0 && closeGap(flat); return full ? { pts: open(flat), area: Math.PI * a * a * e.ratio, perim } : null; }
  const flagged = (e.t === 'poly' || e.t === 'poly3' || e.t === 'spline') && e.closed;
  if (!flagged && !closeGap(flat)) return null;
  const pts = open(flat);
  if (pts.length < 2) return null;
  if (e.t === 'poly') { const ring = closeGap(e.pts.map(xy)) ? e.pts.slice(0, -1) : e.pts; return { pts, area: Math.abs(loopArea(ring)), perim: loopLen(ring, true) }; }
  return { pts, area: Math.abs(loopArea(pts)), perim: loopLen(pts, true) };
}

/** Filled area of a hatch: loops inside an odd number of other loops are holes. */
export function hatchArea(e: HatchE): number {
  const flat = e.paths.map(p => flatLoop(p.pts, true, loopLen(p.pts, true) / 500));
  return e.paths.reduce((sum, p, i) => sum + Math.abs(loopArea(p.pts)) * (flat.filter((o, j) => j !== i && inside(flat[i][0], o)).length % 2 ? -1 : 1), 0);
}

/** Why a hole cannot be subtracted: it crosses itself, leaves the outline or overlaps another hole. */
export function holeFits(outer: P[], holes: P[][], hole: P[]): boolean {
  // corners on the outline count as inside: nudge each one towards the hole's center
  const c: P = [hole.reduce((s, p) => s + p[0], 0) / hole.length, hole.reduce((s, p) => s + p[1], 0) / hole.length];
  const pts = hole.map(p => [p[0] + (c[0] - p[0]) * 1e-6, p[1] + (c[1] - p[1]) * 1e-6] as P);
  return !selfCrosses(hole) && pts.every(p => inside(p, outer) && !holes.some(h => inside(p, h))) && !holes.some(h => h.some(p => inside(p, pts)));
}

export function facadeArea(length: number, height: number, openings: Opening[]) {
  const gross = length * height, deduct = openings.reduce((s, o) => s + o.w * o.h * o.n, 0);
  return { gross, deduct, net: gross - deduct };
}
/** Angle at v between the rays to p and q, 0..PI. */
export function angleBetween(v: P, p: P, q: P): number {
  const a = sub(p, v), b = sub(q, v), d = len(a) * len(b);
  return d ? Math.acos(Math.max(-1, Math.min(1, dot(a, b) / d))) : 0;
}
export const sweepOf = (a0: number, a1: number) => Math.min(TAU, Math.abs(a1 - a0));

/** Same block name, or same type on the same layer. */
export const similar = (a: Ent, b: Ent) => a.t === 'insert' ? b.t === 'insert' && b.block.toLowerCase() === a.block.toLowerCase() : a.t === b.t && a.layer === b.layer;
export const copies = (e: Ent) => e.t === 'insert' ? Math.max(1, e.cols) * Math.max(1, e.rows) : 1;

export interface Quantity { kind: 'blocks' | 'length' | 'hatch'; name: string; value: number }
/** Block counts by name, line lengths and hatch areas by layer. Contents of blocks are not opened. */
export function quantities(ents: Iterable<Ent>): Quantity[] {
  const by = new Map<string, Quantity>();
  const put = (kind: Quantity['kind'], name: string, v: number) => { const k = kind + '\0' + name.toLowerCase(), q = by.get(k); if (q) q.value += v; else by.set(k, { kind, name, value: v }); };
  for (const e of ents) {
    if (e.t === 'insert') put('blocks', e.block, copies(e));
    else if (e.t === 'hatch') put('hatch', e.layer, hatchArea(e));
    else { const l = lengthOf(e); if (l) put('length', e.layer, l); }
  }
  const order = { blocks: 0, length: 1, hatch: 2 };
  return [...by.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));
}

/** UTF-8 BOM so spreadsheets read Arabic; text that a spreadsheet would run as a formula gets a leading apostrophe. */
export function csv(rows: (string | number)[][]): string {
  const cell = (v: string | number) => { if (typeof v === 'number') return String(v); const s = /^[=+\-@\t\r]/.test(v) ? "'" + v : v; return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
