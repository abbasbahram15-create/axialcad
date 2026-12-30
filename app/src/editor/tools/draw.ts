/** Drawing tools. Each one stays active for repeated use until cancelled. */
import type { Ent, PV, PolyE } from '../../contracts';
import { P, add, sub, dist, ang, cross, unit, mul, perp, mid, arc3, circle3, simplify, TAU, norm, from, Curve, loopCurves, polar, dot, selfCrosses } from '../../core/geom';
import { dividePts, fitSpline, hatchFrom, makeCloud, toEnt, curvesOf, EditError } from '../../core/edit';
import { mtextEscape } from '../../core/text';
import { patternLines } from '../../core/style';
import { regionAt, loopVerts } from '../../core/region';
import { recognize } from '../../core/recognize';
import { t } from '../../lib/i18n';
import { choose, toast } from '../../ui/kit';
import { Cancel, Editor, Opt } from '../editor';
import type { G } from '../gfx';
import { askNum, askText, textH, v3, patternNames, patternScale, visibleCurves } from './common';

const U = (): Opt => ({ id: 'undo', label: t('Undo'), icon: 'undo' });
/** Bulge of the arc that leaves `a` along direction `d` and ends at `b`. */
const tangentBulge = (a: P, d: P, b: P) => { const c = sub(b, a), th = Math.atan2(cross(d, c), dot(d, c)); return Math.abs(Math.abs(th) - Math.PI) < 1e-6 ? 0 : Math.tan(th / 2); };
const endDir = (p: PV[]): P => { const n = p.length; if (n < 2) return [1, 0]; const c = loopCurves(p.slice(n - 2), false)[0]; if (c.k === 'seg') return unit(sub(c.b, c.a)); const e: P = [p[n - 1][0], p[n - 1][1]], r = sub(e, c.c); return unit(mul(perp(r), c.rev ? -1 : 1)); };

export function setupDraw(ed: Editor) {
  const T = ed.tools, z = 0;
  T.line = async () => {
    const pts: P[] = [await ed.at(t('Line: first point'))];
    for (;;) {
      const a = pts[pts.length - 1], r = await ed.point(t('Next point'), { base: a, extra: [pts[0]], done: t('Done'), opts: [...(pts.length > 1 ? [U()] : []), ...(pts.length > 2 ? [{ id: 'close', label: t('Close') }] : [])], preview: (p, g) => g.line(a, p) });
      if (r.k === 'undo') { ed.stepBack(); pts.pop(); continue; } const b = r.k === 'close' ? pts[0] : r.p; if (!b) return; if (dist(a, b) > 0) { if (!ed.addEnts(t('Line'), [{ ...ed.newBase(), t: 'line', a: v3(a), b: v3(b) }])) return; pts.push(b); } if (r.k) return;
    }
  };
  T.pline = async () => {
    const f = await ed.at(t('Polyline: first point')), pts: PV[] = [[f[0], f[1], 0]]; let arc = false, width = 0, closed = false; const last = (): P => [pts[pts.length - 1][0], pts[pts.length - 1][1]];
    const make = (): PolyE => ({ ...ed.newBase(), t: 'poly', pts, closed, z, width }); ed.sketch = g => g.curves(loopCurves(pts, false));
    const seg = (b: P) => { const n = pts.map(p => [...p] as PV); n[n.length - 1][2] = arc ? tangentBulge(last(), endDir(pts), b) : 0; n.push([b[0], b[1], 0]); return n; };
    try {
      for (;;) {
        const r = await ed.point(arc ? t('Arc end point') : t('Next point'), { base: last(), extra: pts.map(p => [p[0], p[1]]), done: t('Done'), opts: [{ id: 'arc', label: arc ? t('Line') : t('Arc'), icon: arc ? 'line' : 'arc' }, ...(pts.length > 1 ? [U()] : []), ...(pts.length > 2 ? [{ id: 'close', label: t('Close') }] : []), { id: 'width', label: t('Width') }], preview: (p, g) => g.curves(loopCurves(seg(p).slice(-2), false)) });
        if (r.k === 'arc') arc = !arc; else if (r.k === 'undo') { pts.pop(); pts[pts.length - 1][2] = 0; } else if (r.k === 'width') width = await askNum(ed, t('Polyline width'), t('Width'), width, { len: true, min: 0 }); else if (r.k === 'close') { if (arc) pts.splice(0, pts.length, ...seg([pts[0][0], pts[0][1]]).slice(0, -1)); closed = true; break; } else if (r.p) { if (dist(r.p, last()) > 0) pts.splice(0, pts.length, ...seg(r.p)); } else break;
      }
    } finally { ed.sketch = null; if (pts.length > 1 && !ed.closed) ed.addEnts(t('Polyline'), [make()]); } // leaving the tool keeps what was drawn
  };
  const ring = (a: P, b: P): PV[] => [[a[0], a[1], 0], [b[0], a[1], 0], [b[0], b[1], 0], [a[0], b[1], 0]];
  T.rect = async () => { for (;;) { const a = await ed.at(t('Rectangle: first corner')), b = await ed.at(t('Opposite corner'), { base: a, ortho: false, hint: t('Or type @width,height'), preview: (p, g) => g.poly(ring(a, p).map(q => [q[0], q[1]]), true) }); if (a[0] === b[0] || a[1] === b[1]) { toast(t('A rectangle needs width and height'), { kind: 'warn' }); continue; } ed.addEnts(t('Rectangle'), [{ ...ed.newBase(), t: 'poly', pts: ring(a, b), closed: true, z, width: 0 }]); } };
  const circ = (c: P, r: number): Ent => ({ ...ed.newBase(), t: 'circle', c: v3(c), r }); const ringG = (g: G, c: P, r: number) => g.curves([{ k: 'arc', c, r, a0: 0, a1: TAU }]);
  T.circle = async () => {
    let mode = 'cr'; const opts = (): Opt[] => [{ id: 'cr', label: t('Center, radius'), on: mode === 'cr' }, { id: '2p', label: t('2 points'), on: mode === '2p' }, { id: '3p', label: t('3 points'), on: mode === '3p' }];
    for (;;) {
      const r = await ed.point(mode === 'cr' ? t('Circle: center') : t('Circle: first point'), { opts: opts() }); if (r.k) { mode = r.k; continue; } const a = r.p!;
      if (mode === 'cr') { let d = false, q: number | undefined; while (q === undefined) { const s = await ed.point(d ? t('Diameter') : t('Radius'), { base: a, num: true, opts: [{ id: 'd', label: t('Diameter'), on: d }], preview: (p, g) => { ringG(g, a, dist(a, p) / (d ? 2 : 1)); } }); if (s.k) { d = !d; continue; } q = s.n !== undefined ? s.n / (d ? 2 : 1) : dist(a, s.p!) / (d ? 2 : 1); } if (q > 0) ed.addEnts(t('Circle'), [circ(a, q)]); else toast(t('The radius must be greater than zero'), { kind: 'warn' }); continue; }
      const b = await ed.at(t('Second point'), { base: a, preview: (p, g) => mode === '2p' ? ringG(g, mid(a, p), dist(a, p) / 2) : g.line(a, p) }); if (mode === '2p') { if (dist(a, b) > 0) ed.addEnts(t('Circle'), [circ(mid(a, b), dist(a, b) / 2)]); continue; }
      const c = await ed.at(t('Third point'), { base: b, preview: (p, g) => { const k = circle3(a, b, p); if (k) ringG(g, k.c, k.r); } }), k = circle3(a, b, c); if (k) ed.addEnts(t('Circle'), [circ(k.c, k.r)]); else toast(t('These points lie on one line'), { kind: 'warn' });
    }
  };
  T.arc = async () => {
    let mode = '3p'; for (;;) {
      const r = await ed.point(mode === '3p' ? t('Arc: start point') : t('Arc: center'), { opts: [{ id: '3p', label: t('3 points'), on: mode === '3p' }, { id: 'cse', label: t('Center, start, end'), on: mode === 'cse' }] }); if (r.k) { mode = r.k; continue; } const a = r.p!;
      if (mode === '3p') { const b = await ed.at(t('Point on the arc'), { base: a, preview: (p, g) => g.line(a, p) }), c = await ed.at(t('End point'), { base: b, preview: (p, g) => { const k = arc3(a, b, p); if (k) g.curves([k]); } }), k = arc3(a, b, c); if (k) ed.addEnts(t('Arc'), [toEnt(k, ed.newBase())]); else toast(t('These points lie on one line'), { kind: 'warn' }); continue; }
      const s = await ed.at(t('Start point'), { base: a, preview: (p, g) => g.line(a, p) }), R = dist(a, s), a0 = norm(ang(a, s)); if (!R) continue; const mk = (p: P): Curve => ({ k: 'arc', c: a, r: R, a0, a1: from(a0, ang(a, p)) }); const q = await ed.point(t('End direction, counter-clockwise, or type the angle'), { base: a, num: true, preview: (p, g) => g.curves([mk(p)]) }); const c = q.n !== undefined ? mk(polar(a, R, a0 + q.n * Math.PI / 180)) : mk(q.p!); if (c.k === 'arc' && c.a1 > c.a0) ed.addEnts(t('Arc'), [toEnt(c, ed.newBase())]);
    }
  };
  T.ellipse = async () => { for (;;) { const c = await ed.at(t('Ellipse: center')), a = await ed.at(t('End of the first axis'), { base: c, preview: (p, g) => g.line(c, p) }), u = sub(a, c), L = Math.hypot(...u); if (!L) continue; const mk = (d: number): Curve => ({ k: 'ell', c, u, v: mul(perp(unit(u)), d), a0: 0, a1: TAU }), side = (p: P) => Math.abs(cross(unit(u), sub(p, c))); const r = await ed.point(t('Half length of the other axis'), { base: c, num: true, ortho: false, preview: (p, g) => g.curves([mk(side(p))]) }), d = r.n ?? side(r.p!); if (d > 0) ed.addEnts(t('Ellipse'), [toEnt(mk(d), ed.newBase())]); } };
  T.spline = async () => {
    const q: P[] = [await ed.at(t('Spline: first point'))]; let closed = false; ed.sketch = g => { if (q.length > 1) g.curves([fitSpline(q, false)], { alpha: 0.6 }); };
    for (;;) { const r = await ed.point(t('Next point'), { base: q[q.length - 1], extra: [q[0]], done: t('Done'), opts: [...(q.length > 1 ? [U()] : []), ...(q.length > 2 ? [{ id: 'close', label: t('Close') }] : [])], preview: (p, g) => g.curves([fitSpline([...q, p], false)]) }); if (r.k === 'undo') q.pop(); else if (r.p) { if (dist(r.p, q[q.length - 1]) > 0) q.push(r.p); } else { closed = r.k === 'close'; break; } }
    if (q.length < 2) return; const c = fitSpline(q, closed); if (c.k === 'nurb') ed.addEnts(t('Spline'), [{ ...ed.newBase(), t: 'spline', deg: 3, ctrl: c.ctrl.map(p => v3(p)), knots: c.knots, weights: [], fit: q.map(p => v3(p)), closed }]);
  };
  T.point = async () => { for (;;) { const p = await ed.at(t('Point: position')); ed.addEnts(t('Point'), [{ ...ed.newBase(), t: 'point', p: v3(p) }]); } };
  T.text = async () => {
    let rot = 0; for (;;) {
      const r = await ed.point(t('Text: position'), { opts: [{ id: 'h', label: t('Height {n}', { n: +textH(ed).toPrecision(6) }) }, { id: 'r', label: t('Rotation {n}°', { n: rot }) }], preview: (p, g) => { const H = textH(ed), a = rot * Math.PI / 180, u: P = [Math.cos(a), Math.sin(a)]; g.poly([p, add(p, mul(u, H * 4)), add(add(p, mul(u, H * 4)), mul(perp(u), H)), add(p, mul(perp(u), H))], true, { width: 1 }); } });
      if (r.k === 'h') { ed.saveDefs({ textH: await askNum(ed, t('Text height'), t('Height in drawing units'), textH(ed), { len: true, min: 1e-9 }) }); continue; } if (r.k === 'r') { rot = await askNum(ed, t('Rotation'), t('Angle in degrees'), rot); continue; }
      const s = await askText(t('Text'), t('Text')), p = v3(r.p!), H = textH(ed), a = rot * Math.PI / 180, style = ed.doc.cur.style || 'Standard'; const lines = s.replace(/\r/g, '');
      ed.addEnts(t('Text'), [lines.includes('\n') ? { ...ed.newBase(), t: 'mtext', p, s: mtextEscape(lines), height: H, rot: a, width: 0, attach: 1, style, ls: 1 } : { ...ed.newBase(), t: 'text', p, s: lines, height: H, rot: a, h: 0, v: 0, style, wf: ed.doc.style(style)?.wf || 1, obl: 0 }]);
    }
  };
  T.mleader = async () => {
    for (;;) {
      const lines: P[][] = [[await ed.at(t('Multileader: arrow point'))]]; let land: P | null = null;
      while (!land) { const f = lines[0][0]; const r = await ed.point(t('Text position'), { base: f, opts: [{ id: 'more', label: t('Another arrow') }], preview: (p, g) => { for (const l of lines) g.line(l[0], p); } }); if (r.k) lines.push([await ed.at(t('Next arrow point'), { base: f })]); else land = r.p!; }
      const s = await askText(t('Multileader'), t('Text')), H = textH(ed), right = land[0] >= lines[0][0][0], knee = add(land, [right ? H : -H, 0]); ed.addEnts(t('Multileader'), [{ ...ed.newBase(), t: 'mleader', lines: lines.map(l => [v3(l[0]), v3(land!)]), landing: v3(knee), p: v3(add(knee, [right ? H * 0.4 : -H * 0.4, 0])), s: mtextEscape(s), height: H, arrow: H, attach: right ? 4 : 6, rot: 0 }]);
    }
  };
  T.sketch = async () => { for (;;) { const r = await ed.stroke(t('Sketch: draw freely'), { hint: t('Two fingers still pan and zoom') }), p = simplify(r.pts ?? [], 1 / ed.view.s); if (p.length > 1) ed.addEnts(t('Sketch'), [{ ...ed.newBase(), t: 'poly', pts: p.map(q => [q[0], q[1], 0]), closed: false, z, width: 0 }]); } };
  T.smartpen = async () => {
    for (;;) {
      const r = await ed.stroke(t('Smart pen: draw a line, box, circle, oval, arc or polygon'), { hint: t('The stroke becomes an exact shape') }), g = r.pts && recognize(r.pts); if (!g) continue; const b = ed.newBase(), poly = (pts: P[], closed: boolean): Ent => ({ ...b, t: 'poly', pts: pts.map(p => [p[0], p[1], 0]), closed, z, width: 0 }); let e: Ent | null = null;
      switch (g.k) { case 'line': e = { ...b, t: 'line', a: v3(g.a), b: v3(g.b) }; break; case 'circle': e = { ...b, t: 'circle', c: v3(g.c), r: g.r }; break; case 'ellipse': e = { ...b, t: 'ellipse', c: v3(g.c), maj: v3(g.u), ratio: g.ratio, a0: 0, a1: TAU }; break; case 'arc': { const k = arc3(g.a, g.m, g.b); e = k ? toEnt(k, b) : null; break; } case 'rect': case 'polygon': e = poly(g.pts, true); break; case 'pline': e = poly(g.pts, false); }
      if (e && ed.addEnts(t('Smart pen'), [e])) toast(ed.typeName(e), { ms: 1100 });
    }
  };
  T.cloud = async () => {
    let free = false, size = 0; for (;;) {
      const o: Opt[] = [{ id: 'free', label: t('Freehand'), on: free }, { id: 'arc', label: t('Arc size') }], arcOf = () => size || 26 / ed.view.s; let pts: P[] | null = null; let k: string | undefined;
      if (free) { const r = await ed.stroke(t('Revision cloud: draw around the change'), { opts: o }); k = r.k; if (r.pts) pts = simplify(r.pts, 3 / ed.view.s); } else { const r = await ed.point(t('Revision cloud: first corner'), { opts: o }); k = r.k; if (r.p) { const a = r.p, b = await ed.at(t('Opposite corner'), { base: a, ortho: false, preview: (p, g) => { const c = makeCloud(ring(a, p).map(q => [q[0], q[1]]), arcOf(), ed.newBase()); g.curves(curvesOf(c)); } }); pts = ring(a, b).map(q => [q[0], q[1]]); } }
      if (k === 'free') { free = !free; continue; } if (k === 'arc') { size = await askNum(ed, t('Arc size'), t('Arc length in drawing units'), arcOf(), { len: true, min: 1e-9 }); continue; } if (pts && pts.length > 2) ed.addEnts(t('Revision cloud'), [makeCloud(pts, arcOf(), ed.newBase())]);
    }
  };
  T.hatch = async () => {
    let pat: string = ed.defs.hatch ?? 'ANSI31', scale = patternScale(ed), angle: number = ed.defs.hatchAng ?? 0, mode = 'in'; const loops: PV[][] = []; ed.sketch = g => { for (const l of loops) g.curves(loopCurves(l, true), { width: 2 }); };
    const make = (ls: PV[][]) => hatchFrom(ls, pat, pat === 'SOLID', scale, angle * Math.PI / 180, pat === 'SOLID' ? [] : patternLines(pat, scale, angle * Math.PI / 180), ed.newBase());
    for (;;) {
      const o: Opt[] = [{ id: 'in', label: t('Tap inside'), on: mode === 'in' }, { id: 'obj', label: t('Closed objects'), on: mode === 'obj' }, { id: 'pat', label: pat === 'SOLID' ? t('Solid') : pat }, ...(pat === 'SOLID' ? [] : [{ id: 'scale', label: t('Scale {n}', { n: +scale.toPrecision(4) }) }, { id: 'ang', label: t('Angle {n}°', { n: angle }) }])];
      const r: { p?: P; e?: Ent; k?: string } = mode === 'in' ? await ed.point(t('Hatch: tap inside a closed area'), { snap: false, ortho: false, opts: o }) : await ed.pick(t('Hatch: pick outlines, inner ones become holes'), { opts: o, done: loops.length ? t('Done') : undefined, filter: e => ['poly', 'circle', 'ellipse', 'spline'].includes(e.t) });
      if (r.k === 'in' || r.k === 'obj') { mode = r.k; loops.length = 0; continue; } if (r.k === 'pat') { const c = await choose({ title: t('Hatch pattern'), items: ['SOLID', ...patternNames].map(id => ({ id, label: id === 'SOLID' ? t('Solid') : id, on: id === pat })) }); if (c) ed.saveDefs({ hatch: pat = c }); continue; }
      if (r.k === 'scale') { ed.saveDefs({ hatchScale: scale = await askNum(ed, t('Hatch scale'), t('Scale'), scale, { min: 1e-9 }) }); continue; } if (r.k === 'ang') { ed.saveDefs({ hatchAng: angle = await askNum(ed, t('Hatch angle'), t('Angle in degrees'), angle) }); continue; }
      if (r.k === 'done') { ed.addEnts(t('Hatch'), [make(loops)]); loops.length = 0; continue; }
      ed.attempt(() => { const tol = 0.4 / ed.view.s; if (mode === 'in') { ed.addEnts(t('Hatch'), [make([loopVerts(regionAt(visibleCurves(ed), r.p!, tol), tol)])]); return; } const e = r.e!, cs = curvesOf(e); if ((e.t === 'poly' && !e.closed) || (e.t !== 'poly' && dist(ends(cs)[0], ends(cs)[1]) > tol)) throw new EditError('That outline is open. Close it first'); const l = e.t === 'poly' ? e.pts : loopVerts(cs, tol); if (selfCrosses(l)) throw new EditError('That outline crosses itself'); loops.push(l); });
    }
  };
  const ends = (cs: Curve[]): [P, P] => { const f = loopVerts([cs[0]], 1)[0], c = cs[cs.length - 1]; const g = c.k === 'seg' ? c.b : c.k === 'arc' ? polar(c.c, c.r, c.a1) : c.k === 'ell' ? add(c.c, add(mul(c.u, Math.cos(c.a1)), mul(c.v, Math.sin(c.a1)))) : c.ctrl[c.ctrl.length - 1]; return [[f[0], f[1]], g]; };
  T.divide = async () => {
    let n: number = ed.defs.divN ?? 4, step: number = ed.defs.divS ?? 0; for (;;) { const r = await ed.pick(step ? t('Divide: pick an object, one point every {n}', { n: +step.toPrecision(6) }) : t('Divide: pick an object to split into {n} parts', { n }), { opts: [{ id: 'n', label: t('Number of parts') }, { id: 's', label: t('Spacing') }] }); if (r.k === 'n') { n = Math.round(await askNum(ed, t('Divide'), t('Number of parts'), n, { min: 2 })); step = 0; ed.saveDefs({ divN: n, divS: 0 }); continue; } if (r.k === 's') { step = await askNum(ed, t('Divide'), t('Spacing in drawing units'), step || 1000, { len: true, min: 1e-9 }); ed.saveDefs({ divS: step }); continue; } if (!r.e) throw new Cancel(); ed.attempt(() => { const ps = dividePts(r.e!, step ? { step } : { n }); if (ed.addEnts(t('Divide'), ps.map(p => ({ ...ed.newBase(), t: 'point', p: v3(p) })))) toast(t('Added {n} points', { n: ps.length }), { ms: 1600 }); }); }
  };
}
