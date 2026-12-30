/** Finds the closed boundary around a point in a set of loose curves (four separate lines, walls with arcs, ...). */
import type { PV } from '../contracts';
import { P, Curve, Seg, Arc, at, deriv, intersect, subCurve, reverse, curveLen, dist, inside, flatten, loopArea, sweepBulge, norm } from './geom';
import { EditError } from './edit';

interface Edge { c: Curve; a: number; b: number; used?: boolean }

/** Splits all curves where they meet, so that loops can be walked piece by piece. */
function split(curves: Curve[], tol: number): { edges: Edge[]; nodes: P[] } {
  const nodes: P[] = [], grid = new Map<string, number[]>(), cell = tol * 4;
  const node = (p: P): number => { const x = Math.floor(p[0] / cell), y = Math.floor(p[1] / cell); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const n of grid.get(`${x + i},${y + j}`) ?? []) if (dist(nodes[n], p) <= tol) return n; nodes.push(p); const k = `${x},${y}`; grid.set(k, [...(grid.get(k) ?? []), nodes.length - 1]); return nodes.length - 1; };
  const box = curves.map(c => { const f = c.k === 'seg' ? [c.a, c.b] : flatten(c, tol * 10); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of f) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } const g = tol * 11; return [x0 - g, y0 - g, x1 + g, y1 + g]; });
  const cuts = curves.map(() => [0, 1]), edges: Edge[] = [], seen = new Set<string>();
  for (let i = 0; i < curves.length; i++) for (let j = i + 1; j < curves.length; j++) {
    const p = box[i], q = box[j]; if (p[0] > q[2] || p[2] < q[0] || p[1] > q[3] || p[3] < q[1]) continue;
    for (const h of intersect(curves[i], curves[j])) { cuts[i].push(h.ta); cuts[j].push(h.tb); }
    // ends that almost touch
    for (const [u, v] of [[i, j], [j, i]] as const) for (const t of [0, 1]) { const e = at(curves[u], t); const c = curves[v]; if (c.k !== 'seg') continue; const dx = c.b[0] - c.a[0], dy = c.b[1] - c.a[1], l = dx * dx + dy * dy; if (!l) continue; const s = ((e[0] - c.a[0]) * dx + (e[1] - c.a[1]) * dy) / l; if (s > 0 && s < 1 && dist(e, at(c, s)) <= tol) cuts[v].push(s); }
  }
  curves.forEach((c, i) => { const ts = [...new Set(cuts[i].map(t => Math.min(1, Math.max(0, t))))].sort((a, b) => a - b); if ((c.k === 'arc' || c.k === 'ell') && ts.length === 2 && dist(at(c, 0), at(c, 1)) <= tol) ts.splice(1, 0, 0.5);
    for (let k = 0; k + 1 < ts.length; k++) { if (ts[k + 1] - ts[k] < 1e-12) continue; const s = subCurve(c, ts[k], ts[k + 1]); if (curveLen(s) <= tol) continue; const a = node(at(s, 0)), b = node(at(s, 1)); if (a === b && s.k === 'seg') continue; const m = at(s, 0.5), key = `${Math.min(a, b)}|${Math.max(a, b)}|${Math.round(m[0] / tol / 4)},${Math.round(m[1] / tol / 4)}`; if (seen.has(key)) continue; seen.add(key); edges.push({ c: s, a, b }); } });
  return { edges, nodes };
}

/** Smallest loop around p, counter-clockwise. Throws a readable EditError when the area is open. */
export function regionAt(curves: Curve[], p: P, tol: number): Curve[] {
  if (curves.length > 4000) throw new EditError('Too many objects around that point. Zoom in and try again');
  const { edges, nodes } = split(curves, tol), out: number[][] = nodes.map(() => []); void out;
  // half edges: 2i = forward, 2i+1 = backward
  const dir = (h: number): { c: Curve; a: number; b: number } => { const e = edges[h >> 1]; return h & 1 ? { c: reverse(e.c), a: e.b, b: e.a } : e; };
  const star: { h: number; t: number }[][] = nodes.map(() => []); edges.forEach((_, i) => { for (const h of [2 * i, 2 * i + 1]) { const d = dir(h), v = heading(d.c); star[d.a].push({ h, t: v }); } });
  // dead ends can never be part of a loop
  const deg = star.map(s => s.length), dead = new Set<number>(), q = deg.flatMap((n, i) => n === 1 ? [i] : []); while (q.length) { const n = q.pop()!; for (const { h } of star[n]) { const i = h >> 1; if (dead.has(i)) continue; dead.add(i); const o = edges[i].a === n ? edges[i].b : edges[i].a; if (--deg[o] === 1) q.push(o); deg[n]--; } }
  for (const s of star) { for (let i = s.length - 1; i >= 0; i--) if (dead.has(s[i].h >> 1)) s.splice(i, 1); s.sort((a, b) => a.t - b.t); }
  const poly = (c: Curve) => c.k === 'seg' ? [c.a, c.b] : flatten(c, tol), hits: { x: number; h: number }[] = [];
  edges.forEach((e, i) => { if (dead.has(i)) return; const f = poly(e.c); for (let k = 0; k + 1 < f.length; k++) { const a = f[k], b = f[k + 1]; if ((a[1] > p[1]) === (b[1] > p[1])) continue; const x = a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]); if (x > p[0]) hits.push({ x, h: b[1] > a[1] ? 2 * i : 2 * i + 1 }); } });
  hits.sort((a, b) => a.x - b.x);
  for (const { h: start } of hits) {
    const loop: Curve[] = []; let h = start, ok = false; for (let n = 0; n <= edges.length * 2; n++) { const d = dir(h); loop.push(d.c); const s = star[d.b], back = s.findIndex(x => x.h === (h ^ 1)); if (back < 0) break; h = s[(back - 1 + s.length) % s.length].h; if (h === start) { ok = true; break; } }
    if (!ok) continue; const ring = loop.flatMap(c => poly(c).slice(0, -1)); if (loopArea(ring.map(r => [r[0], r[1], 0])) > 0 && inside(p, ring)) return loop;
  }
  throw new EditError('No closed boundary around that point. Check for gaps, or pick a closed object');
}
/** Direction in which a curve leaves its start; curved edges look a little ahead so tangent neighbours sort correctly. */
function heading(c: Curve): number { if (c.k === 'seg') return norm(Math.atan2(c.b[1] - c.a[1], c.b[0] - c.a[0])); const a = at(c, 0), b = at(c, 0.02); const d = dist(a, b) > 1e-12 ? [b[0] - a[0], b[1] - a[1]] : deriv(c, 0); return norm(Math.atan2(d[1], d[0])); }

/** Loop as polyline vertices; ellipse and spline parts are flattened to `tol`. */
export function loopVerts(loop: Curve[], tol: number): PV[] {
  const r: PV[] = []; for (const c of loop) { if (c.k === 'seg' || c.k === 'arc') { const s = c as Seg | Arc, a = at(s, 0); r.push([a[0], a[1], s.k === 'arc' ? sweepBulge(s.a1 - s.a0) * (s.rev ? -1 : 1) : 0]); } else for (const p of flatten(c, tol).slice(0, -1)) r.push([p[0], p[1], 0]); } return r;
}
