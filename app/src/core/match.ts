/** Graphic lookup: finds groups of entities that repeat a sample anywhere in the drawing, also turned or mirrored in 90 degree steps. */
import type { Ent } from '../contracts';
import { P, Box, Mat, at, boxOf, dist, rotateM, compose, translate, xy } from './geom';
import { curvesOf, transformEnt, canTransform } from './edit';

/** Points that pin down where an entity is, independent of its drawing direction. */
function keys(e: Ent): P[] {
  switch (e.t) {
    case 'text': case 'mtext': case 'point': case 'insert': case 'mleader': return [xy(e.p)];
    case 'circle': return [xy(e.c), [e.c[0] + e.r, e.c[1]]]; case 'other': case 'viewport': return [];
    default: return curvesOf(e).slice(0, 200).flatMap(c => [at(c, 0), at(c, 0.5), at(c, 1)]);
  }
}
const feature = (e: Ent): string => e.t === 'text' || e.t === 'mtext' || e.t === 'mleader' ? e.t + e.s : e.t === 'insert' ? 'i' + e.block.toLowerCase() : e.t === 'poly' ? 'p' + e.pts.length + e.closed : e.t;
interface K { e: Ent; k: P[]; b: Box; f: string }
const info = (e: Ent): K | null => { const k = keys(e); return k.length ? { e, k, b: boxOf(k), f: feature(e) } : null; };
const sameAt = (a: K, b: K, dx: number, dy: number, tol: number) => a.f === b.f && a.k.length === b.k.length && a.k.every(p => b.k.some(q => Math.abs(p[0] + dx - q[0]) <= tol && Math.abs(p[1] + dy - q[1]) <= tol));

export interface Match { ids: string[]; box: Box }
/** `turned` also looks for the 8 quarter turns and mirror images. Text must match exactly. The sample itself is the first match. */
export function findLike(sample: Ent[], pool: Ent[], turned: boolean, tol: number, max = 5000): Match[] {
  const all = pool.map(info).filter((x): x is K => !!x), by = new Map<string, K[]>(); for (const x of all) { const a = by.get(x.f); if (a) a.push(x); else by.set(x.f, [x]); }
  // buckets by lower-left corner make "is there one exactly here" cheap
  const cell = tol * 8, grid = new Map<string, K[]>(), key = (f: string, x: number, y: number) => `${f}|${x}|${y}`; for (const x of all) { const k = key(x.f, Math.floor(x.b.minX / cell), Math.floor(x.b.minY / cell)), a = grid.get(k); if (a) a.push(x); else grid.set(k, [x]); }
  const here = (s: K, dx: number, dy: number) => { const gx = Math.floor((s.b.minX + dx) / cell), gy = Math.floor((s.b.minY + dy) / cell); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const c of grid.get(key(s.f, gx + i, gy + j)) ?? []) if (sameAt(s, c, dx, dy, tol)) return c; return null; };
  const out: Match[] = [], used = new Set<string>(), base = sample.filter(canTransform); if (!base.length) return out; const mats: Mat[] = []; for (const m of turned ? [1, -1] : [1]) for (const q of turned ? [0, 1, 2, 3] : [0]) mats.push(compose(rotateM(q * Math.PI / 2), [m, 0, 0, 1, 0, 0]));
  for (const M of mats) {
    const S = base.map(e => info(M[0] === 1 && M[3] === 1 ? e : transformEnt(e, M))).filter((x): x is K => !!x); if (!S.length) return out; const size = (k: K) => [k.b.maxX - k.b.minX, k.b.maxY - k.b.minY], like = (s: K) => { const [w, h] = size(s); return (by.get(s.f) ?? []).filter(c => { const [a, b] = size(c); return Math.abs(a - w) <= 2 * tol && Math.abs(b - h) <= 2 * tol; }); };
    // start from the rarest member
    let anchor = S[0], cand = like(S[0]); for (const s of S.slice(1)) { if (cand.length < 2) break; const c = like(s); if (c.length < cand.length) { cand = c; anchor = s; } }
    for (const c of cand) { if (out.length >= max) return out; if (used.has(c.e.id)) continue; const dx = c.b.minX - anchor.b.minX, dy = c.b.minY - anchor.b.minY; if (!sameAt(anchor, c, dx, dy, tol)) continue; const hit: K[] = []; for (const s of S) { const h = here(s, dx, dy); if (!h || used.has(h.e.id) || hit.includes(h)) break; hit.push(h); } if (hit.length < S.length) continue; hit.forEach(h => used.add(h.e.id)); out.push({ ids: hit.map(h => h.e.id), box: boxOf(hit.flatMap(h => h.k)) }); }
  }
  const own = new Set(sample.map(e => e.id)); return out.sort((a, b) => +own.has(b.ids[0]) - +own.has(a.ids[0]));
}
void translate; void dist;
