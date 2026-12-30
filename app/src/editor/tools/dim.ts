/** Dimensions: real DIMENSION entities, generated graphics until the exported file is opened elsewhere. */
import type { DimE, DimKind, Ent, V3 } from '../../contracts';
import { P, add, sub, mul, unit, dist, ang, mid, polar, circle3, nearest, dot, cross } from '../../core/geom';
import { curvesOf, dimValue, lineX } from '../../core/edit';
import { dimFactor, isAngular } from '../../core/dimfmt';
import { t } from '../../lib/i18n';
import { toast } from '../../ui/kit';
import type { Editor, Opt } from '../editor';
import { askNum, textH, v3 } from './common';

export function setupDim(ed: Editor) {
  const T = ed.tools;
  const make = (kind: DimKind, pts: P[], rot = 0, textPos: P | null = null): DimE => { const p: V3[] = pts.map(q => v3(q)), H = ed.defs.dimH ?? textH(ed), st = ed.doc.dimStyle(ed.doc.cur.dimStyle); return { ...ed.newBase(), t: 'dim', kind, pts: p, rot, textPos: textPos && v3(textPos), text: '', value: dimValue({ kind, pts: p, rot }) * (st ? dimFactor(st.fmt, kind, ed.scene.space === 'Model') : 1), style: ed.doc.cur.dimStyle || 'Standard', block: '', th: H, arrow: H * 0.9, prec: ed.defs.dimP ?? (st ? isAngular(kind) && st.fmt.adec >= 0 ? st.fmt.adec : st.prec : 0) }; };
  const put = (d: DimE) => ed.addEnts(t('Dimension'), [d]), ghost = (kind: DimKind, f: (p: P) => { pts: P[]; rot?: number; tp?: P | null }) => (p: P, g: any) => { const q = f(p); g.ents([make(kind, q.pts, q.rot ?? 0, q.tp ?? null)], null, '#35d6ee'); };
  const opts = (): Opt[] => [{ id: 'h', label: t('Height {n}', { n: +(ed.defs.dimH ?? textH(ed)).toPrecision(6) }) }, { id: 'p', label: t('Decimals {n}', { n: ed.defs.dimP ?? ed.doc.dimStyle(ed.doc.cur.dimStyle)?.prec ?? 0 }) }];
  const setting = async (k?: string) => { if (k === 'h') ed.saveDefs({ dimH: await askNum(ed, t('Dimension text height'), t('Height in drawing units'), ed.defs.dimH ?? textH(ed), { len: true, min: 1e-9 }) }); else if (k === 'p') ed.saveDefs({ dimP: Math.min(8, Math.round(await askNum(ed, t('Dimension decimals'), t('Decimals'), ed.defs.dimP ?? 0, { min: 0 }))) }); };
  const first = async (prompt: string): Promise<P> => { for (;;) { const r = await ed.point(prompt, { opts: opts() }); if (r.k) { await setting(r.k); continue; } return r.p!; } };
  T['dim-aligned'] = async () => { for (;;) { const a = await first(t('Aligned dimension: first point')), b = await ed.at(t('Second point'), { base: a, preview: (p, g) => g.line(a, p) }); if (!dist(a, b)) continue; const c = await ed.at(t('Place the dimension line'), { preview: ghost('aligned', p => ({ pts: [a, b, p] })), snap: false, ortho: false }); put(make('aligned', [a, b, c])); } };
  T['dim-linear'] = async () => {
    let force: number | null = null; for (;;) {
      const a = await first(t('Linear dimension: first point')), b = await ed.at(t('Second point'), { base: a, preview: (p, g) => g.line(a, p) }); if (!dist(a, b)) continue; force = null;
      // dragging above or below reads as horizontal, to the side as vertical
      const rot = (p: P) => force ?? (() => { const m = mid(a, b), w = Math.abs(b[0] - a[0]) / 2, hh = Math.abs(b[1] - a[1]) / 2, dx = Math.abs(p[0] - m[0]) - w, dy = Math.abs(p[1] - m[1]) - hh; return dy >= dx ? 0 : Math.PI / 2; })();
      for (;;) { const r = await ed.point(t('Place the dimension line'), { snap: false, ortho: false, preview: ghost('linear', p => ({ pts: [a, b, p], rot: rot(p) })), opts: [{ id: 'x', label: t('Horizontal'), on: force === 0 }, { id: 'y', label: t('Vertical'), on: force === Math.PI / 2 }, { id: 'a', label: t('Angle') }] }); if (r.k === 'x') force = 0; else if (r.k === 'y') force = Math.PI / 2; else if (r.k === 'a') force = await askNum(ed, t('Dimension angle'), t('Angle in degrees'), 0) * Math.PI / 180; else if (r.p) { put(make('linear', [a, b, r.p], rot(r.p))); break; } }
    }
  };
  T['dim-angular'] = async () => {
    for (;;) {
      const r = await ed.pick(t('Angular dimension: pick the first line'), { opts: [{ id: 'v', label: t('Vertex and 2 points') }], filter: e => ['line', 'poly'].includes(e.t) });
      if (r.k === 'v') { const v = await ed.at(t('Vertex')), a = await ed.at(t('First side'), { base: v, preview: (p, g) => g.line(v, p) }), b = await ed.at(t('Second side'), { base: v, preview: (p, g) => g.line(v, p) }), c = await ed.at(t('Place the arc'), { snap: false, ortho: false, preview: ghost('ang3', p => ({ pts: [v, a, b, p] })) }); put(make('ang3', [v, a, b, c])); continue; }
      const seg = (e: Ent, p: P) => { let best: any = null, d = Infinity; for (const c of curvesOf(e)) { const n = nearest(c, p); if (c.k === 'seg' && n.d < d) { d = n.d; best = c; } } return best as { a: P; b: P } | null; }; const s = seg(r.e!, r.p!); if (!s) { toast(t('Pick a straight segment'), { kind: 'warn' }); continue; } ed.sketch = g => g.line(s.a, s.b, { width: 3 });
      const q = await ed.pick(t('Pick the second line'), { filter: e => ['line', 'poly'].includes(e.t) }); ed.sketch = null; const u = seg(q.e!, q.p!); if (!u || !lineX(s.a, s.b, u.a, u.b)) { toast(t('These lines are parallel'), { kind: 'warn' }); continue; }
      const c = await ed.at(t('Place the arc'), { snap: false, ortho: false, preview: ghost('ang2', p => ({ pts: [s.a, s.b, u.a, u.b, p] })) }); put(make('ang2', [s.a, s.b, u.a, u.b, c]));
    }
  };
  /** Circle or arc under the finger, also as a polyline segment. */
  const round = async (prompt: string) => { for (;;) { const r = await ed.pick(prompt, { opts: opts(), filter: e => ['circle', 'arc', 'poly'].includes(e.t) }); if (r.k) { await setting(r.k); continue; } let best: any = null, d = Infinity; for (const c of curvesOf(r.e!)) { const n = nearest(c, r.p!); if (n.d < d) { d = n.d; best = c; } } if (best?.k === 'arc') return best as { c: P; r: number; a0: number; a1: number }; toast(t('Pick a circle or an arc'), { kind: 'warn' }); } };
  T['dim-radius'] = async () => { for (;;) { const c = await round(t('Radius dimension: pick a circle or arc')), f = (p: P) => ({ pts: [c.c, polar(c.c, c.r, ang(c.c, p)), p], tp: p }); const p = await ed.at(t('Place the text'), { snap: false, ortho: false, preview: ghost('radius', f) }); put(make('radius', f(p).pts, 0, p)); } };
  T['dim-diameter'] = async () => { for (;;) { const c = await round(t('Diameter dimension: pick a circle or arc')), f = (p: P) => ({ pts: [polar(c.c, c.r, ang(c.c, p) + Math.PI), polar(c.c, c.r, ang(c.c, p)), p], tp: p }); const p = await ed.at(t('Place the text'), { snap: false, ortho: false, preview: ghost('diameter', f) }); put(make('diameter', f(p).pts, 0, p)); } };
  T['dim-arclen'] = async () => { for (;;) { const c = await round(t('Arc length dimension: pick an arc')); if (c.a1 - c.a0 > Math.PI * 2 - 1e-9) { toast(t('Pick an arc, not a full circle'), { kind: 'warn' }); continue; } const s = polar(c.c, c.r, c.a0), e = polar(c.c, c.r, c.a1), p = await ed.at(t('Place the dimension'), { snap: false, ortho: false, preview: ghost('arclen', q => ({ pts: [c.c, s, e, q] })) }); put(make('arclen', [c.c, s, e, p])); } };
  T['dim-arc3'] = async () => {
    for (;;) { const a = await first(t('Three-point arc: start point')), b = await ed.at(t('Point on the arc'), { base: a, preview: (p, g) => g.line(a, p) }), c = await ed.at(t('End point'), { base: b, preview: (p, g) => g.poly([a, b, p]) }), k = circle3(a, b, c); if (!k) { toast(t('These points lie on one line'), { kind: 'warn' }); continue; }
      const ccw = cross(sub(b, a), sub(c, a)) > 0, s = ccw ? a : c, e = ccw ? c : a, p = await ed.at(t('Place the dimension'), { snap: false, ortho: false, preview: ghost('arclen', q => ({ pts: [k.c, s, e, q] })) }); put(make('arclen', [k.c, s, e, p])); }
  };
  void add; void mul; void unit; void dot;
}
