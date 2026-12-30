/** Entity -> drawable shapes, plus bounding boxes. Curves stay parametric; the renderer flattens them for the current zoom. */
import type { Ent, BlockD, StyleD, DimStyleD } from '../contracts';
import { P, Mat, Curve, Box, emptyBox, grow, growBox, curveBox, transformCurve, apply, xy, compose, rotateM, translate, add, mul, sub, loopCurves, flatten, TAU, len, validBox, cross, dot } from './geom';
import { curvesOf, insertM } from './edit';
import { layoutMText, plainCodes, MeasureFn, Piece, Run, mtextPlain } from './text';
import { dimGfx, leaderGfx } from './dims';

export interface TextLine { s: string; /** baseline-left in world */ m: Mat; h: number; wf: number; obl: number; font: string; bold: boolean; italic: boolean; w: number; color: number | null; deco?: number }
export type Shape =
  | { k: 'path'; c: Curve[]; /** consecutive curves join */ join: boolean; lw?: number; solid?: boolean }
  | { k: 'wide'; pts: P[]; w: number }
  | { k: 'fill'; loops: Curve[][] }
  | { k: 'hatch'; loops: Curve[][]; lines: number[][]; segs?: Float64Array | 'dense' }
  | { k: 'text'; t: TextLine[]; box: P[] }
  | { k: 'dot'; p: P }
  | { k: 'mask'; pts: P[] }
  | { k: 'img'; pts: P[]; path: string }
  | { k: 'ins'; block: string; mats: Mat[]; base: P; attribs: Ent[] }
  | { k: 'vp' };
export interface ShapeCtx { block(n: string): BlockD | undefined; style(n: string): StyleD | undefined; dimStyle(n: string): DimStyleD | undefined; measure: MeasureFn; fontOf(style: string, face?: string | null): string }

const segc = (pts: ArrayLike<number>[], closed: boolean) => loopCurves(pts.map(p => [p[0], p[1], 0]), closed);
function pieces(ps: Piece[], M: Mat, cx: ShapeCtx, style: string, obl = 0): { t: TextLine[]; lines: Curve[] } {
  const t: TextLine[] = [], lines: Curve[] = [];
  for (const q of ps) {
    if (q.line) { lines.push({ k: 'seg', a: apply(M, [q.line[0], q.line[1]]), b: apply(M, [q.line[2], q.line[3]]) }); continue; } const r = q.r; if (!r.s) continue;
    t.push({ s: r.s, m: compose(M, translate(q.x, q.y)), h: r.h, wf: r.wf, obl: r.obl + obl, font: cx.fontOf(style, r.font), bold: r.bold, italic: r.italic, w: q.w, color: r.color });
    const d = (y: number) => lines.push({ k: 'seg', a: apply(M, [q.x, q.y + y]), b: apply(M, [q.x + q.w, q.y + y]) }); if (r.under) d(-r.h * 0.18); if (r.over) d(r.h * 1.2); if (r.strike) d(r.h * 0.5);
  }
  return { t, lines };
}
const boxPts = (M: Mat, b: [number, number, number, number]): P[] => [apply(M, [b[0], b[1]]), apply(M, [b[2], b[1]]), apply(M, [b[2], b[3]]), apply(M, [b[0], b[3]])];

export function shapesOf(e: Ent, cx: ShapeCtx): Shape[] {
  switch (e.t) {
    case 'line': case 'circle': case 'arc': case 'ellipse': case 'spline': case 'poly3': case 'ray': return [{ k: 'path', c: curvesOf(e), join: true }];
    case 'poly': return e.width > 0 ? [{ k: 'wide', pts: curvesOf(e).flatMap((c, i) => { const f = flatten(c, c.k === 'arc' ? c.r * 0.002 : 1); return i ? f.slice(1) : f; }), w: e.width }] : [{ k: 'path', c: curvesOf(e), join: true }];
    case 'point': return [{ k: 'dot', p: xy(e.p) }];
    case 'text': {
      const s = plainCodes(e.s), st = cx.style(e.style), font = cx.fontOf(e.style), w = cx.measure(s, font, false, false) * e.height * (e.wf || 1), x = e.h === 0 ? 0 : e.h === 1 ? -w / 2 : -w, y = e.v === 0 ? 0 : e.v === 1 ? e.height * 0.25 : e.v === 2 ? -e.height / 2 : -e.height; void st;
      const M = compose(translate(e.p[0], e.p[1]), rotateM(e.rot)); return [{ k: 'text', t: [{ s, m: compose(M, translate(x, y)), h: e.height, wf: e.wf || 1, obl: e.obl, font, bold: false, italic: false, w, color: null }], box: boxPts(M, [x, y - e.height * 0.25, x + w, y + e.height * 1.05]) }];
    }
    case 'mtext': return mtextShapes(e.s, e.height, e.width, e.attach, e.ls, xy(e.p), e.rot, e.style, cx);
    case 'insert': { const b = cx.block(e.block), mats: Mat[] = []; for (let c = 0; c < Math.max(1, e.cols); c++) for (let r = 0; r < Math.max(1, e.rows); r++) mats.push(insertM(e, b?.base ?? [0, 0], c, r)); return [{ k: 'ins', block: e.block, mats, base: xy(e.p), attribs: e.attribs.filter(a => !a.invisible).map(a => a.text) }]; }
    case 'hatch': { const loops = e.paths.map(p => loopCurves(p.pts, true)).filter(l => l.length); return e.solid ? [{ k: 'fill', loops }] : [{ k: 'hatch', loops, lines: e.lines }]; }
    case 'dim': {
      const b = e.block ? cx.block(e.block) : undefined; if (b && b.ents.length) return [{ k: 'ins', block: e.block, mats: [[1, 0, 0, 1, 0, 0]], base: xy(e.pts[0]), attribs: [] }];
      const ds = cx.dimStyle(e.style), g = dimGfx(e, ds?.fmt), out: Shape[] = [{ k: 'path', c: g.curves, join: false, solid: true }, { k: 'fill', loops: g.fills.map(f => segc(f, true)) }];
      const x = g.text; if (x?.s) out.push(...mtextShapes(x.s, x.h, 0, 5, 1, x.p, x.rot, 'Standard', cx)); if (x?.below) out.push(...mtextShapes(x.below, x.h, 0, 5, 1, add(x.p, mul([-Math.sin(x.rot), Math.cos(x.rot)], x.h * -1.8)), x.rot, 'Standard', cx)); return out;
    }
    case 'leader': { const g = leaderGfx(e.pts, e.arrow, e.hasArrow); return [{ k: 'path', c: g.curves, join: true }, { k: 'fill', loops: g.fills.map(f => segc(f, true)) }]; }
    case 'mleader': { const out: Shape[] = []; for (const l of e.lines) { const g = leaderGfx(l, e.arrow, true); out.push({ k: 'path', c: g.curves, join: true }, { k: 'fill', loops: g.fills.map(f => segc(f, true)) }); } if (e.landing && e.lines[0]?.length) { const q = xy(e.lines[0][e.lines[0].length - 1]); if (len(sub(q, xy(e.landing))) > 1e-9) out.push({ k: 'path', c: [{ k: 'seg', a: q, b: xy(e.landing) }], join: true }); } if (e.s) out.push(...mtextShapes(e.s, e.height, 0, e.attach, 1, xy(e.p), e.rot, 'Standard', cx)); return out; }
    case 'face': return e.kind === 'solid' ? [{ k: 'fill', loops: [segc(e.pts, true)] }] : [{ k: 'path', c: segc(e.pts, true).filter((_, i) => !(e.hiddenEdges & (1 << i))), join: false }];
    case 'mesh': return [{ k: 'path', c: curvesOf(e), join: false }];
    case 'image': { const a = xy(e.p), u = mul(xy(e.u), e.w), v = mul(xy(e.v), e.h); return [{ k: 'img', pts: [a, add(a, u), add(add(a, u), v), add(a, v)], path: e.path }]; }
    case 'wipeout': return [{ k: 'mask', pts: e.pts.map(p => [p[0], p[1]] as P) }];
    case 'viewport': return [{ k: 'vp' }, { k: 'path', c: curvesOf(e), join: true }];
    case 'other': return [];
  }
}
function mtextShapes(s: string, h: number, width: number, attach: number, ls: number, p: P, rot: number, style: string, cx: ShapeCtx): Shape[] {
  const M = compose(translate(p[0], p[1]), rotateM(rot)), l = layoutMText(s, h, width, attach, ls, (t, f, b, i) => cx.measure(t, cx.fontOf(style, f), b, i)), g = pieces(l.pieces, M, cx, style), out: Shape[] = [{ k: 'text', t: g.t, box: boxPts(M, l.box) }]; if (g.lines.length) out.push({ k: 'path', c: g.lines, join: false, solid: true }); return out;
}
export function shapeBox(sh: Shape[], blockBox: (n: string) => Box | null): Box {
  const b = emptyBox();
  for (const s of sh) switch (s.k) {
    case 'path': for (const c of s.c) { if (c.k === 'seg' && len(sub(c.a, c.b)) > 9e6) { const q = len(c.a) < len(c.b) ? c.a : c.b; grow(b, q[0], q[1]); } curveBox(c, b); } break;
    case 'wide': for (const p of s.pts) { grow(b, p[0] - s.w / 2, p[1] - s.w / 2); grow(b, p[0] + s.w / 2, p[1] + s.w / 2); } break;
    case 'fill': case 'hatch': for (const l of s.loops) for (const c of l) curveBox(c, b); break;
    case 'text': for (const p of s.box) grow(b, p[0], p[1]); break; case 'dot': grow(b, s.p[0], s.p[1]); break; case 'mask': case 'img': for (const p of s.pts) grow(b, p[0], p[1]); break;
    case 'ins': { const q = blockBox(s.block); if (validBox(q)) for (const m of s.mats) for (const p of [[q.minX, q.minY], [q.maxX, q.minY], [q.maxX, q.maxY], [q.minX, q.maxY]]) { const r = apply(m, p); grow(b, r[0], r[1]); } else grow(b, s.base[0], s.base[1]); break; }
  }
  return b;
}
/** Pattern hatch strokes as [x0,y0,x1,y1,...]. 'dense' when it would exceed the cap. */
export function hatchSegs(loops: Curve[][], lines: number[][], cap = 120000): Float64Array | 'dense' {
  const flat = loops.map(l => l.flatMap(c => flatten(c, c.k === 'arc' ? c.r * 0.002 : c.k === 'ell' ? len(c.u) * 0.002 : 1).slice(1))), out: number[] = [];
  for (const L of lines) {
    const [a, bx, by, ox, oy, ...dash] = L, d: P = [Math.cos(a), Math.sin(a)], n: P = [-d[1], d[0]], sp = dot([ox, oy], n), along = dot([ox, oy], d); if (Math.abs(sp) < 1e-12) continue;
    const R = flat.map(p => p.map(q => [dot(sub(q, [bx, by]), d), dot(sub(q, [bx, by]), n)] as P)); let lo = Infinity, hi = -Infinity; for (const p of R) for (const q of p) { if (q[1] < lo) lo = q[1]; if (q[1] > hi) hi = q[1]; } if (!(hi > lo)) continue;
    let k0 = Math.ceil(Math.min(lo / sp, hi / sp)), k1 = Math.floor(Math.max(lo / sp, hi / sp)); if (k1 - k0 > cap / 4) return 'dense'; const plen = dash.reduce((s, x) => s + Math.abs(x), 0);
    const rows = new Map<number, number[]>(); for (const p of R) for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length], y0 = Math.min(u[1], v[1]), y1 = Math.max(u[1], v[1]); if (y1 === y0) continue; const a0 = Math.ceil(Math.min(y0 / sp, y1 / sp)), a1 = Math.floor(Math.max(y0 / sp, y1 / sp)); for (let k = a0; k <= a1; k++) { const y = k * sp; if (y < y0 || y >= y1) continue; const x = u[0] + (v[0] - u[0]) * (y - u[1]) / (v[1] - u[1]); const r = rows.get(k); if (r) r.push(x); else rows.set(k, [x]); } }
    const emit = (x0: number, x1: number, y: number) => out.push(bx + d[0] * x0 + n[0] * y, by + d[1] * x0 + n[1] * y, bx + d[0] * x1 + n[0] * y, by + d[1] * x1 + n[1] * y);
    for (const [k, xs] of rows) {
      xs.sort((p, q) => p - q); const y = k * sp;
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const x0 = xs[i], x1 = xs[i + 1]; if (plen <= 0) { emit(x0, x1, y); continue; } if ((x1 - x0) / plen * dash.length > cap) return 'dense';
        const ph = k * along; let q = Math.floor((x0 - ph) / plen) * plen + ph; while (q < x1) { for (const s of dash) { const e = q + Math.abs(s); if (s >= 0) { const c0 = Math.max(q, x0), c1 = Math.min(s === 0 ? q + plen * 0.02 : e, x1); if (c1 > c0) emit(c0, c1, y); } q = e; } if (out.length > cap * 4) return 'dense'; }
      }
      if (out.length > cap * 4) return 'dense';
    }
  }
  return new Float64Array(out);
}
/** World-space edges for snapping and measuring, descending into blocks; keeps only what passes `keep`. */
export function worldCurves(e: Ent, cx: ShapeCtx, keep: (b: Box) => boolean, M: Mat | null = null, depth = 0, out: Curve[] = [], cap = 4000): Curve[] {
  if (depth > 6 || out.length > cap) return out;
  if (e.t === 'insert' || (e.t === 'dim' && e.block)) { const b = cx.block(e.block); if (!b) return out; const ms = e.t === 'insert' ? (shapesOf(e, cx)[0] as any).mats as Mat[] : [[1, 0, 0, 1, 0, 0] as Mat]; for (const m of ms) for (const x of b.ents) worldCurves(x, cx, keep, M ? compose(M, m) : m, depth + 1, out, cap); return out; }
  if (e.t === 'hatch' && depth) return out;
  for (const c0 of e.t === 'dim' ? dimGfx(e, cx.dimStyle(e.style)?.fmt).curves : curvesOf(e)) { const c = M ? transformCurve(c0, M) : c0; if (keep(curveBox(c))) out.push(c); if (out.length > cap) break; } return out;
}
export const entText = (e: Ent): string => e.t === 'text' ? plainCodes(e.s) : e.t === 'mtext' || e.t === 'mleader' ? mtextPlain(e.s) : e.t === 'insert' ? e.attribs.map(a => plainCodes(a.text.s)).join(' ') : e.t === 'dim' ? e.text : '';
export { cross, TAU }; export type { Run };
