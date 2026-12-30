/** Edit operations on entities. Pure functions: Ent in, Ent[] out. A thrown EditError carries a user-readable reason. */
import type { Ent, EntBase, HatchPath, InsertE, PV, V3, BlockD, TextE, PolyE } from '../contracts';
import { TRUE_COLOR } from '../contracts';
import {
  P, Mat, Curve, Seg, Arc, TAU, add, sub, mul, dot, cross, len, dist, mid, unit, perp, polar, ang, norm, from, xy, compose, apply as ap, applyV, det, translate, rotateM, isSimilar,
  bulgeArc, sweepBulge, at, deriv, intersect, subCurve, transformCurve, curveLen, paramAtLen, nearest, loopCurves, loopArea, reverse, Hit, samples,
} from './geom';
import { fitCtrl, type FitOpts } from './fitspline';

export class EditError extends Error {}
export interface DocLike { block(name: string): BlockD | undefined }
let seq = 0; const stamp = Date.now().toString(36);
export const newId = () => 'n' + stamp + (seq++).toString(36) + Math.floor(Math.random() * 1296).toString(36);
const v3 = (p: ArrayLike<number>, z = 0): V3 => [p[0], p[1], z];
export const baseOf = (e: EntBase): EntBase => { const b: EntBase = { id: newId(), layer: e.layer, color: e.color, lt: e.lt, lts: e.lts, lw: e.lw, space: e.space }; if (e.hidden) b.hidden = true; return b; };
export const clone = <T>(e: T): T => structuredClone(e);

// ------------------------------------------------------------ entity <-> curves
/** Editable edges of an entity, in its own coordinates. */
export function curvesOf(e: Ent): Curve[] {
  switch (e.t) {
    case 'line': return [{ k: 'seg', a: xy(e.a), b: xy(e.b) }];
    case 'circle': return [{ k: 'arc', c: xy(e.c), r: e.r, a0: 0, a1: TAU }];
    case 'arc': { const a0 = norm(e.a0); let a1 = from(a0, e.a1); if (a1 - a0 < 1e-12) a1 = a0 + TAU; return [{ k: 'arc', c: xy(e.c), r: e.r, a0, a1 }]; }
    case 'ellipse': { let a1 = e.a1; while (a1 <= e.a0 + 1e-12) a1 += TAU; return [{ k: 'ell', c: xy(e.c), u: xy(e.maj), v: mul(perp(xy(e.maj)), e.ratio), a0: e.a0, a1: Math.min(a1, e.a0 + TAU) }]; }
    case 'poly': return loopCurves(e.pts, e.closed);
    case 'poly3': return loopCurves(e.pts.map(p => [p[0], p[1], 0]), e.closed);
    case 'spline': {
      if (e.ctrl.length > e.deg && e.knots.length === e.ctrl.length + e.deg + 1) return [{ k: 'nurb', deg: e.deg, ctrl: e.ctrl.map(xy), knots: e.knots, w: e.weights.length === e.ctrl.length ? e.weights : null }];
      const p = e.fit.length > 1 ? fitSpline(e.fit.map(xy), e.closed, { t0: e.tan?.[0], t1: e.tan?.[1], kp: e.kp }) : null; return p ? [p] : loopCurves((e.ctrl.length ? e.ctrl : e.fit).map(p => [p[0], p[1], 0]), false);
    }
    case 'ray': { const d = unit(xy(e.d)), R = 1e7; return [{ k: 'seg', a: e.both ? add(xy(e.p), mul(d, -R)) : xy(e.p), b: add(xy(e.p), mul(d, R)) }]; }
    case 'face': return loopCurves(e.pts.map(p => [p[0], p[1], 0]), true);
    case 'leader': return loopCurves(e.pts.map(p => [p[0], p[1], 0]), false);
    case 'mleader': return e.lines.flatMap(l => loopCurves(l.map(p => [p[0], p[1], 0]), false));
    case 'wipeout': return loopCurves(e.pts.map(p => [p[0], p[1], 0]), true);
    case 'hatch': return e.paths.flatMap(p => loopCurves(p.pts, true));
    case 'image': { const a = xy(e.p), u = mul(xy(e.u), e.w), v = mul(xy(e.v), e.h); return loopCurves([a, add(a, u), add(add(a, u), v), add(a, v)], true); }
    case 'viewport': { const x = e.w / 2, y = e.h / 2; return loopCurves([[e.c[0] - x, e.c[1] - y], [e.c[0] + x, e.c[1] - y], [e.c[0] + x, e.c[1] + y], [e.c[0] - x, e.c[1] + y]], true); }
    case 'mesh': { const r: Curve[] = [], seen = new Set<string>(); for (const f of e.faces) for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length], k = a < b ? a + ',' + b : b + ',' + a; if (seen.has(k)) continue; seen.add(k); r.push({ k: 'seg', a: [e.verts[a * 3], e.verts[a * 3 + 1]], b: [e.verts[b * 3], e.verts[b * 3 + 1]] }); } return r; }
    default: return [];
  }
}
/** The cubic through fit points, the same curve AutoCAD draws. */
export function fitSpline(q: P[], closed: boolean, o: FitOpts = {}): Curve {
  const c = fitCtrl(q, closed, o); if (!c) return { k: 'seg', a: q[0], b: q[q.length - 1] };
  return { k: 'nurb', deg: 3, ctrl: c.ctrl as P[], knots: c.knots, w: null };
}
/** Entity for a curve, carrying over properties from `like`. */
export function toEnt(c: Curve, like: EntBase, z = 0): Ent {
  const b = baseOf(like);
  switch (c.k) {
    case 'seg': return { ...b, t: 'line', a: v3(c.a, z), b: v3(c.b, z) };
    case 'arc': return c.a1 - c.a0 > TAU - 1e-9 ? { ...b, t: 'circle', c: v3(c.c, z), r: c.r } : { ...b, t: 'arc', c: v3(c.c, z), r: c.r, a0: norm(c.a0), a1: norm(c.a1) };
    case 'ell': {
      const cw = cross(c.u, c.v) < 0; let { u, v, a0, a1 } = c; if (cw) { v = mul(v, -1); [a0, a1] = [-a1, -a0]; }
      // principal axes of the conjugate pair
      const th = 0.5 * Math.atan2(2 * dot(u, v), dot(u, u) - dot(v, v)), k = Math.cos(th), s = Math.sin(th);
      let U: P = add(mul(u, k), mul(v, s)), V: P = add(mul(u, -s), mul(v, k)); a0 -= th; a1 -= th;
      if (len(V) > len(U)) { [U, V] = [V, mul(U, -1)]; a0 -= Math.PI / 2; a1 -= Math.PI / 2; }
      const full = a1 - a0 > TAU - 1e-9, s0 = full ? 0 : norm(a0);
      return { ...b, t: 'ellipse', c: v3(c.c, z), maj: v3(U), ratio: len(V) / (len(U) || 1), a0: s0, a1: full ? TAU : s0 + (a1 - a0) };
    }
    case 'nurb': return { ...b, t: 'spline', deg: c.deg, ctrl: c.ctrl.map(p => v3(p, z)), knots: [...c.knots], weights: c.w ? [...c.w] : [], fit: [], closed: false };
  }
}
const zOf = (e: Ent) => e.t === 'poly' ? e.z : e.t === 'line' ? e.a[2] : 'c' in e ? (e as any).c[2] : e.t === 'spline' ? e.ctrl[0]?.[2] ?? 0 : 0;
/** Curves (seg/arc only) back into a polyline. */
export function toPoly(cs: Curve[], closed: boolean, like: EntBase, z = 0, width = 0): PolyE {
  const pts: PV[] = cs.map(c => { const a = at(c, 0); return [a[0], a[1], c.k === 'arc' ? sweepBulge(c.a1 - c.a0) * (c.rev ? -1 : 1) : 0]; });
  if (!closed && cs.length) { const e = at(cs[cs.length - 1], 1); pts.push([e[0], e[1], 0]); }
  return { ...baseOf(like), t: 'poly', pts, closed, z, width };
}

// ------------------------------------------------------------ transform
export const insertM = (e: InsertE, base: ArrayLike<number> = [0, 0], col = 0, row = 0): Mat => {
  const k = Math.cos(e.rot), s = Math.sin(e.rot), ox = col * e.dx, oy = row * e.dy;
  const L: Mat = [k * e.sx, s * e.sx, -s * e.sy, k * e.sy, e.p[0] + k * ox - s * oy, e.p[1] + s * ox + k * oy];
  return compose(L, translate(-base[0], -base[1]));
};
export function transformEnt(e0: Ent, m: Mat, dz = 0): Ent {
  const e = clone(e0), sim = isSimilar(m), s = Math.hypot(m[0], m[1]), rot = Math.atan2(m[1], m[0]), flip = det(m) < 0;
  const T = (p: V3): V3 => { const q = ap(m, p); return [q[0], q[1], p[2] + dz]; }, D = (p: V3): V3 => { const q = applyV(m, p); return [q[0], q[1], p[2]]; };
  const A = (a: number) => { const q = applyV(m, [Math.cos(a), Math.sin(a)]); return Math.atan2(q[1], q[0]); };
  const pv = (p: PV): PV => { const q = ap(m, p); return [q[0], q[1], flip ? -p[2] : p[2]]; };
  const txt = (x: TextE) => {
    x.p = T(x.p); x.height *= s;
    if (flip) { // stay readable, like MIRRTEXT 0
      const r = A(x.rot); x.rot = norm(r + Math.PI); if (x.h === 0) x.h = 2; else if (x.h === 2) x.h = 0;
      if (Math.cos(x.rot) < -1e-9) { x.rot = norm(x.rot + Math.PI); x.h = x.h === 0 ? 2 : x.h === 2 ? 0 : 1; x.v = x.v === 3 ? 1 : x.v === 2 ? 2 : 3; }
    } else x.rot = norm(x.rot + rot);
  };
  if (!sim && !['line', 'point', 'poly3', 'spline', 'face', 'mesh', 'wipeout', 'leader', 'circle', 'arc', 'ellipse', 'ray'].includes(e.t) && !(e.t === 'poly' && e.pts.every(p => !p[2]))) throw new EditError('This object can only be scaled uniformly');
  switch (e.t) {
    case 'line': e.a = T(e.a); e.b = T(e.b); break;
    case 'point': e.p = T(e.p); break;
    case 'circle': case 'arc': {
      if (!sim) { const r = toEnt(transformCurve(curvesOf(e)[0], m), e, e.c[2] + dz); r.id = e.id; return r; }
      if (e.t === 'arc') { const a = A(e.a0), b = A(e.a1); if (flip) { e.a0 = norm(b); e.a1 = norm(a); } else { e.a0 = norm(a); e.a1 = norm(b); } }
      e.c = T(e.c); e.r *= s; break;
    }
    case 'ellipse': { const r = toEnt(transformCurve(curvesOf(e)[0], m), e, e.c[2] + dz); r.id = e.id; if (r.t === 'ellipse') r.maj[2] = e.maj[2]; return { ...r, ...(e.locked ? { locked: true } : {}) } as Ent; }
    case 'poly': e.pts = e.pts.map(pv); e.width *= s; e.z += dz; break;
    case 'poly3': e.pts = e.pts.map(T); break;
    case 'spline': e.ctrl = e.ctrl.map(T); e.fit = sim ? e.fit.map(T) : []; /* an uneven scale no longer follows from the fit points */
      if (!sim) { delete e.tan; delete e.kp; if (!e.ctrl.length) throw new EditError('This object can only be scaled uniformly'); } else if (e.tan) e.tan = e.tan.map(q => q && v3(unit(applyV(m, q)), q[2])) as [V3 | null, V3 | null]; break;
    case 'text': txt(e); break;
    case 'mtext': {
      e.p = T(e.p); e.height *= s; e.width *= s;
      // Inline absolute heights scale with the text
      if (Math.abs(s - 1) > 1e-12) e.s = e.s.replace(/\\H([\d.]+);/g, (_, h) => `\\H${+(+h * s).toPrecision(8)};`);
      if (flip) { let r = A(e.rot); const col = (e.attach - 1) % 3, row = Math.floor((e.attach - 1) / 3); r = norm(r + Math.PI); let c = 2 - col, w = row; if (Math.cos(r) < -1e-9) { r = norm(r + Math.PI); c = 2 - c; w = 2 - w; } e.rot = r; e.attach = w * 3 + c + 1; } else e.rot = norm(e.rot + rot);
      break;
    }
    case 'insert': {
      const sx = Math.sign(e.sx) || 1; const xa = applyV(m, [Math.cos(e.rot) * sx, Math.sin(e.rot) * sx]);
      e.p = T(e.p); e.rot = norm(Math.atan2(xa[1] * sx, xa[0] * sx)); e.sx *= s; e.sy *= flip ? -s : s; e.sz *= s; e.dx *= s; e.dy *= flip ? -s : s;
      for (const a of e.attribs) txt(a.text); break;
    }
    case 'hatch': {
      e.paths = e.paths.map(p => ({ ...p, pts: p.pts.map(pv) })); e.scale *= s; e.angle = norm(e.angle + rot);
      e.lines = e.lines.map(l => { const b = ap(m, [l[1], l[2]]), o = applyV(m, [l[3], l[4]]); return [A(l[0]), b[0], b[1], o[0], o[1], ...l.slice(5).map(d => d * s)]; }); break;
    }
    case 'dim': {
      e.pts = e.pts.map(T); if (e.kind === 'arclen' && flip) [e.pts[1], e.pts[2]] = [e.pts[2], e.pts[1]];
      if (e.textPos) e.textPos = T(e.textPos); e.rot = norm(A(e.rot)); e.th *= s; e.arrow *= s; if (!/^ang/.test(e.kind)) e.value *= s; e.block = ''; break;
    }
    case 'leader': e.pts = e.pts.map(T); e.arrow *= s; break;
    case 'mleader': e.lines = e.lines.map(l => l.map(T)); if (e.landing) e.landing = T(e.landing); e.p = T(e.p); e.height *= s; e.arrow *= s; if (!flip) e.rot = norm(e.rot + rot); break;
    case 'face': e.pts = e.pts.map(T); break;
    case 'mesh': { const v = Array.from(e.verts); for (let i = 0; i < v.length; i += 3) { const q = ap(m, [v[i], v[i + 1]]); v[i] = q[0]; v[i + 1] = q[1]; v[i + 2] = v[i + 2] * (sim ? s : 1) + dz; } e.verts = v; break; }
    case 'image': e.p = T(e.p); e.u = D(e.u); e.v = D(e.v); break;
    case 'wipeout': e.pts = e.pts.map(p => ap(m, p)); break;
    case 'ray': e.p = T(e.p); e.d = v3(unit(applyV(m, e.d))); break;
    case 'viewport': if (Math.abs(rot) > 1e-9 || flip) throw new EditError('Viewports can be moved and scaled, not rotated'); e.c = T(e.c); e.w *= s; e.h *= s; break;
    case 'other': throw new EditError('This object is kept in the file but cannot be edited here');
  }
  return e;
}
/** Can the entity be transformed at all? */
export const canTransform = (e: Ent) => e.t !== 'other' && !(e.locked && !['line', 'point', 'poly3', 'mesh', 'face', 'insert'].includes(e.t));

// ------------------------------------------------------------ grips
export function gripsOf(e: Ent): P[] {
  switch (e.t) {
    case 'line': return [xy(e.a), xy(e.b), mid(xy(e.a), xy(e.b))];
    case 'circle': return [xy(e.c), ...[0, 1, 2, 3].map(q => polar(xy(e.c), e.r, q * Math.PI / 2))];
    case 'arc': { const c = curvesOf(e)[0]; return [at(c, 0), at(c, 1), at(c, 0.5), xy(e.c)]; }
    case 'poly': return e.pts.map(xy); case 'poly3': case 'leader': case 'face': return e.pts.map(xy);
    case 'spline': return (e.fit.length ? e.fit : e.ctrl).map(xy);
    case 'ellipse': { const c = curvesOf(e)[0] as any; return [xy(e.c), add(c.c, c.u), sub(c.c, c.u), add(c.c, c.v), sub(c.c, c.v)]; }
    case 'dim': return [...e.pts.map(xy), ...(e.textPos ? [xy(e.textPos)] : [])];
    case 'mleader': return [xy(e.p), ...e.lines.map(l => xy(l[0]))];
    case 'text': case 'mtext': case 'insert': case 'point': case 'image': case 'ray': return [xy(e.p)];
    case 'wipeout': return e.pts.map(p => [...p] as P); case 'viewport': return [xy(e.c)];
    case 'hatch': return []; default: return [];
  }
}
export function moveGrip(e0: Ent, i: number, p: P): Ent {
  const e = clone(e0), g = gripsOf(e)[i], d = sub(p, g), shift = () => transformEnt(e, translate(d[0], d[1])), set = (v: V3): V3 => [p[0], p[1], v[2]];
  switch (e.t) {
    case 'line': if (i === 2) return shift(); if (i === 0) e.a = set(e.a); else e.b = set(e.b); return e;
    case 'circle': if (i === 0) return shift(); e.r = Math.max(1e-9, dist(e.c, p)); return e;
    case 'arc': { if (i === 3) return shift(); const c = curvesOf(e)[0]; const q = [at(c, 0), at(c, 0.5), at(c, 1)]; q[i === 0 ? 0 : i === 1 ? 2 : 1] = p; const o = circle3Arc(q[0], q[1], q[2]); if (!o) return e; e.c = [o.c[0], o.c[1], e.c[2]]; e.r = o.r; e.a0 = norm(o.a0); e.a1 = norm(o.a1); return e; }
    case 'poly': e.pts[i] = [p[0], p[1], e.pts[i][2]]; return e;
    case 'poly3': case 'leader': case 'face': e.pts[i] = set(e.pts[i]); return e;
    case 'spline': if (e.fit.length) { e.fit[i] = set(e.fit[i]); const c = fitCtrl(e.fit, e.closed, { t0: e.tan?.[0], t1: e.tan?.[1], kp: e.kp }); if (c) { e.deg = 3; e.ctrl = c.ctrl as V3[]; e.knots = c.knots; e.weights = []; } } else e.ctrl[i] = set(e.ctrl[i]); return e;
    case 'ellipse': { if (i === 0) return shift(); const c = curvesOf(e)[0] as any; if (i < 3) { const u = mul(sub(p, c.c), i === 1 ? 1 : -1), minor = len(c.v); e.maj = [u[0], u[1], e.maj[2]]; e.ratio = Math.min(1, minor / (len(u) || 1)); } else e.ratio = Math.min(1, Math.max(1e-6, dist(p, c.c) / len(c.u))); return e; }
    // an arc-length dimension belongs to its arc: its ends slide along it, its centre takes the whole dimension with it
    case 'dim': { if (e.kind === 'arclen' && i === 0) return shift(); if (e.kind === 'arclen' && i < 3) { const c = xy(e.pts[0]), u = sub(p, c), r = dist(c, xy(e.pts[i])); if (len(u) < 1e-9) return e; p = [c[0] + u[0] / len(u) * r, c[1] + u[1] / len(u) * r]; } if (i < e.pts.length) { e.pts[i] = set(e.pts[i]); if (e.kind === 'diameter' && i < 2) { /* free ends */ } } else e.textPos = v3(p); const was = dimValue(e0 as typeof e); e.block = ''; e.value = dimValue(e) * (was > 1e-12 ? e.value / was : 1); return e; }
    case 'mleader': if (i === 0) { e.p = set(e.p); if (e.landing) e.landing = transformEnt({ ...e, t: 'point', p: e.landing } as any, translate(d[0], d[1])) && [e.landing[0] + d[0], e.landing[1] + d[1], e.landing[2]]; for (const l of e.lines) { const k = l.length - 1; if (k > 0) l[k] = [l[k][0] + d[0], l[k][1] + d[1], l[k][2]]; } } else e.lines[i - 1][0] = set(e.lines[i - 1][0]); return e;
    case 'wipeout': e.pts[i] = [p[0], p[1]]; return e;
    default: return shift();
  }
}
const circle3Arc = (a: P, b: P, c: P) => { const u = sub(b, a), v = sub(c, a), d = 2 * cross(u, v); if (Math.abs(d) < 1e-12) return null; const x = (v[1] * dot(u, u) - u[1] * dot(v, v)) / d, y = (u[0] * dot(v, v) - v[0] * dot(u, u)) / d, o: P = [a[0] + x, a[1] + y]; const s = ang(o, a), e = ang(o, c), m = ang(o, b); return from(s, m) <= from(s, e) ? { c: o, r: Math.hypot(x, y), a0: s, a1: e } : { c: o, r: Math.hypot(x, y), a0: e, a1: s }; };

/** World direction an ordinate dimension measures along; its leader runs across it. Without a stored type, the leader decides. */
export const ordDir = (d: { pts: V3[]; rot: number; yd?: boolean }): number => { const l = sub(xy(d.pts[2]), xy(d.pts[1])), c = Math.cos(d.rot), s = Math.sin(d.rot); return d.rot + (d.yd ?? Math.abs(l[0] * c + l[1] * s) > Math.abs(l[1] * c - l[0] * s) ? Math.PI / 2 : 0); };
export function dimValue(d: { kind: string; pts: V3[]; rot: number; yd?: boolean }): number {
  const p = d.pts.map(xy);
  switch (d.kind) {
    case 'linear': return Math.abs(dot(sub(p[1], p[0]), [Math.cos(d.rot), Math.sin(d.rot)]));
    case 'aligned': return dist(p[0], p[1]);
    case 'radius': case 'diameter': return dist(p[0], p[1]);
    case 'arclen': { const a = ang(p[0], p[1]); return dist(p[0], p[1]) * (from(a, ang(p[0], p[2])) - a); }
    case 'ang3': return angleAt(p[0], p[1], p[2], p[3]).sweep;
    case 'ang2': { const v = lineX(p[0], p[1], p[2], p[3]); if (!v) return 0; return ang2(p, v).sweep; }
    case 'ordinate': { const a = ordDir(d); return Math.abs(dot(sub(p[1], p[0]), [Math.cos(a), Math.sin(a)])); }
  }
  return 0;
}
export const lineX = (a: P, b: P, c: P, d: P): P | null => intersect({ k: 'seg', a, b }, { k: 'seg', a: c, b: d }, true, true)[0]?.p ?? null;
/** CCW sweep of the angle at v between directions to p and q that contains `on`. */
export function angleAt(v: P, p: P, q: P, on: P) { const a = norm(ang(v, p)), b = from(a, ang(v, q)), m = from(a, ang(v, on)); return m <= b ? { a0: a, sweep: b - a } : { a0: norm(b), sweep: TAU - (b - a) }; }
/** The one of the four sectors of two crossing lines that contains the arc point. */
export function ang2(p: P[], v: P) {
  const d1 = ang(p[0], p[1]), d2 = ang(p[2], p[3]), on = ang(v, p[4]); const dirs = [d1, d1 + Math.PI, d2, d2 + Math.PI].map(norm).sort((a, b) => a - b);
  for (let i = 0; i < 4; i++) { const a = dirs[i], b = i < 3 ? dirs[i + 1] : dirs[0] + TAU; const m = from(a, on); if (m <= b) return { a0: a, sweep: b - a }; } return { a0: dirs[0], sweep: dirs[1] - dirs[0] };
}

// ------------------------------------------------------------ trim / extend
/** Closed parameter helper: is the curve a full loop? */
const isLoop = (c: Curve) => (c.k === 'arc' || c.k === 'ell') && c.a1 - c.a0 > TAU - 1e-9;
function cutParams(c: Curve, cutters: Curve[], skipEnds = true): number[] {
  const r: number[] = []; for (const k of cutters) for (const h of intersect(c, k)) if (!skipEnds || isLoop(c) || (h.ta > 1e-7 && h.ta < 1 - 1e-7)) r.push(Math.min(1, Math.max(0, h.ta)));
  r.sort((a, b) => a - b); return r.filter((t, i) => !i || t - r[i - 1] > 1e-9);
}
/** Removes the part of `e` under the pick point, up to the nearest cutters. */
export function trimEnt(e: Ent, cutters: Ent[], pick: P): Ent[] {
  if (e.locked) throw new EditError('This object is tilted in 3D and cannot be trimmed here');
  if (!['line', 'arc', 'circle', 'ellipse', 'poly', 'spline', 'ray'].includes(e.t)) throw new EditError('Pick a line, arc, circle, ellipse, polyline or spline');
  const cs = curvesOf(e), ks = cutters.filter(k => k.id !== e.id).flatMap(curvesOf); const z = zOf(e);
  if (e.t !== 'poly') {
    const c = cs[0], cuts = cutParams(c, ks); const t = nearest(c, pick).t;
    if (isLoop(c)) {
      if (cuts.length < 2) throw new EditError('Nothing to trim against: a closed curve needs two crossings');
      let lo = [...cuts].reverse().find(x => x <= t), hi = cuts.find(x => x > t); if (lo === undefined) lo = cuts[cuts.length - 1] - 1; if (hi === undefined) hi = cuts[0] + 1;
      const k = c as Arc, sw = TAU; const keep = { ...k, a0: norm(k.a0 + sw * hi), a1: 0 }; keep.a1 = keep.a0 + sw * (1 - (hi - lo)); return [toEnt(keep, e, z)];
    }
    if (!cuts.length) throw new EditError('Nothing crosses this object here');
    const lo = [...cuts].reverse().find(x => x <= t) ?? 0, hi = cuts.find(x => x > t) ?? 1, out: Ent[] = [];
    if (lo > 1e-9) out.push(e.t === 'ray' && !e.both ? toEnt(subCurve(c, 0, lo), e, z) : toEnt(subCurve(c, 0, lo), e, z)); if (hi < 1 - 1e-9) out.push(toEnt(subCurve(c, hi, 1), e, z));
    if (e.t === 'ray') return out.map(o => { if (o.t !== 'line') return o; const far = Math.max(dist(o.a, e.p), dist(o.b, e.p)) > 9e6; if (!far) return o; const a = dist(o.a, e.p) < dist(o.b, e.p) ? o.a : o.b, b = a === o.a ? o.b : o.a; return { ...baseOf(e), t: 'ray', p: a, d: v3(unit(sub(xy(b), xy(a)))), both: false } as Ent; });
    return out;
  }
  // polyline: global parameter = segment index + t
  const self = cs.length > 2 ? cs : []; let pi = 0, best = Infinity, pt = 0; cs.forEach((c, i) => { const n = nearest(c, pick); if (n.d < best) { best = n.d; pi = i; pt = n.t; } });
  const cuts: number[] = []; cs.forEach((c, i) => { for (const t of cutParams(c, ks, false)) cuts.push(i + t); });
  void self; const N = cs.length, at0 = pi + pt; const u = [...new Set(cuts.map(c => +c.toFixed(9)))].filter(c => e.closed || (c > 1e-7 && c < N - 1e-7)).sort((a, b) => a - b);
  const piece = (a: number, b: number): Curve[] => { const r: Curve[] = []; let g = a; while (g < b - 1e-9) { const i = Math.floor(g + 1e-9), nx = Math.min(b, i + 1), c = cs[((i % N) + N) % N]; r.push(subCurve(c, Math.max(0, g - i), Math.min(1, nx - i))); g = nx; } return r.filter(c => curveLen(c) > 1e-9); };
  if (e.closed) {
    if (u.length < 2) throw new EditError('Nothing to trim against: a closed curve needs two crossings');
    let lo = [...u].reverse().find(x => x <= at0), hi = u.find(x => x > at0); if (lo === undefined) lo = u[u.length - 1] - N; if (hi === undefined) hi = u[0] + N;
    return [toPoly(piece(hi, lo + N), false, e, e.z, e.width)];
  }
  if (!u.length) throw new EditError('Nothing crosses this object here');
  const lo = [...u].reverse().find(x => x <= at0) ?? 0, hi = u.find(x => x > at0) ?? N;
  return [[0, lo], [hi, N]].map(([a, b]) => piece(a, b)).filter(p => p.length).map(p => toPoly(p, false, e, e.z, e.width));
}
/** Lengthens the end of `e` nearest the pick to the first boundary it meets. */
export function extendEnt(e: Ent, bounds: Ent[], pick: P): Ent {
  if (e.locked || !['line', 'arc', 'poly', 'ellipse'].includes(e.t) || (e.t === 'poly' && e.closed)) throw new EditError('Pick near the open end of a line, arc or polyline');
  const cs = curvesOf(e), ks = bounds.filter(k => k.id !== e.id).flatMap(curvesOf);
  const first = dist(pick, at(cs[0], 0)) < dist(pick, at(cs[cs.length - 1], 1)), c0 = first ? cs[0] : cs[cs.length - 1], c = first ? reverse(c0) : c0;
  let best: Hit | null = null; const lim = c.k === 'seg' ? Infinity : TAU / ((c as Arc).a1 - (c as Arc).a0);
  if (c.k === 'nurb') throw new EditError('Splines cannot be extended');
  for (const k of ks) for (const h0 of c.k === 'ell' ? intersect({ ...c, a1: c.a0 + TAU }, k).map(h => ({ ...h, ta: h.ta * lim })) : intersect(c, k, true, false)) {
    const h = { ...h0 }; if (c.k === 'arc' && h.ta < 0) h.ta += lim; if (h.ta > 1 + 1e-7 && h.ta < lim - 1e-9 && (!best || h.ta < best.ta)) best = h;
  }
  if (!best) throw new EditError('No boundary lies ahead of that end');
  const grown: Curve = c.k === 'seg' ? { k: 'seg', a: c.a, b: best.p } : subCurveExt(c as any, best.ta), r = first ? reverse(grown) : grown;
  if (e.t === 'poly') { const n = [...cs]; n[first ? 0 : n.length - 1] = r; return { ...toPoly(n, false, e, e.z, e.width), id: e.id }; }
  const o = toEnt(r, e, zOf(e)); o.id = e.id; if (o.t === 'line' && e.t === 'line') { const k = dist(e.a, e.b) || 1, dz = (e.b[2] - e.a[2]) / k; o.a[2] = first ? e.a[2] - dz * dist(o.a, e.a) : e.a[2]; o.b[2] = first ? e.b[2] : e.b[2] + dz * dist(o.b, e.b); }
  return o;
}
const subCurveExt = (c: any, t: number): Curve => { const sw = c.a1 - c.a0; return c.rev ? { ...c, a0: c.a1 - sw * t } : { ...c, a1: c.a0 + sw * t }; };

// ------------------------------------------------------------ offset
/** Parallel copy at distance d on the side of `side`. */
export function offsetEnt(e: Ent, d: number, side: P): Ent[] {
  if (!(d > 0)) throw new EditError('Enter a distance greater than zero'); if (e.locked) throw new EditError('This object is tilted in 3D and cannot be offset here');
  const cs = curvesOf(e), z = zOf(e);
  if (e.t === 'line' || e.t === 'ray') { const c = cs[0] as Seg, n = perp(unit(sub(c.b, c.a))), s = cross(sub(c.b, c.a), sub(side, c.a)) >= 0 ? d : -d; return [{ ...transformEnt(e, translate(n[0] * s, n[1] * s)), id: newId() } as Ent]; }
  if (e.t === 'circle' || e.t === 'arc') { const r = e.r + (dist(side, e.c) > e.r ? d : -d); if (r <= 1e-9) throw new EditError('The offset is larger than the radius'); return [{ ...clone(e), id: newId(), r }]; }
  if (e.t === 'poly') {
    let near = cs[0], b = Infinity; for (const c of cs) { const n = nearest(c, side); if (n.d < b) { b = n.d; near = c; } }
    const n = nearest(near, side), t = deriv(near, n.t); let s = cross(t, sub(side, n.p)) >= 0 ? 1 : -1;
    if (e.closed) { const area = loopArea(e.pts); const ins = insideLoop(e.pts, side); s = (area > 0) === ins ? 1 : -1; }
    const r = offsetChain(cs as (Seg | Arc)[], e.closed, d * s); if (!r.length) throw new EditError('Nothing is left at that offset distance');
    return r.map(q => toPoly(q, e.closed, e, e.z, e.width));
  }
  if (e.t === 'ellipse' || e.t === 'spline') {
    // the true offset is not an ellipse/NURBS: sample normals and refit
    const c = cs[0], n = nearest(c, side), s = cross(deriv(c, n.t), sub(side, n.p)) >= 0 ? d : -d, loop = isLoop(c) || e.t === 'spline' && dist(at(c, 0), at(c, 1)) < 1e-9; const N = 72, q: P[] = [];
    for (let i = 0; i < N + (loop ? 0 : 1); i++) { const t = i / N; q.push(add(at(c, t), mul(perp(unit(deriv(c, t))), s))); }
    if (loop) { let bad = 0; for (let i = 0; i < N; i++) if (dot(sub(q[(i + 1) % N], q[i]), deriv(c, (i + 0.5) / N)) <= 0) bad++; if (bad) throw new EditError('That distance is tighter than the curve allows'); }
    const f = fitSpline(q, loop) as any; return [{ ...baseOf(e), t: 'spline', deg: 3, ctrl: f.ctrl.map((p: P) => v3(p, z)), knots: f.knots, weights: [], fit: [], closed: false }];
  }
  throw new EditError('Pick a line, arc, circle, ellipse, polyline or spline');
}
const insideLoop = (pts: PV[], p: P) => { let c = false; for (const k of loopCurves(pts, true)) { const q = k.k === 'seg' ? [k.a, k.b] : samples(k).p; for (let i = 0; i + 1 < q.length; i++) { const a = q[i], b = q[i + 1]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } } return c; };
/** d > 0 offsets to the left of travel. Returns zero or more chains, with collapsed parts removed. */
export function offsetChain(cs: (Seg | Arc)[], closed: boolean, d: number): (Seg | Arc)[][] {
  const off = (c: Seg | Arc): Seg | Arc | null => {
    if (c.k === 'seg') { const n = mul(perp(unit(sub(c.b, c.a))), d); return { k: 'seg', a: add(c.a, n), b: add(c.b, n) }; }
    const r = c.r + (c.rev ? d : -d); return r > 1e-9 ? { ...c, r } : null;
  };
  // join neighbours: meet at the extended intersection, else round the corner about the original vertex
  const raw: { c: Seg | Arc; v: P }[] = []; cs.forEach(c => { const o = off(c); if (o) raw.push({ c: o, v: at(c, 1) }); }); if (!raw.length) return [];
  const out: (Seg | Arc)[] = [], n = raw.length, joinAt: (P | null)[] = [], round: (Arc | null)[] = [];
  for (let i = 0; i < n; i++) {
    joinAt.push(null); round.push(null); if (!closed && i === n - 1) continue;
    const a = raw[i], b = raw[(i + 1) % n], e = at(a.c, 1), s = at(b.c, 0); if (dist(e, s) < 1e-9 * Math.max(1, Math.abs(d))) { joinAt[i] = e; continue; }
    const ta = deriv(a.c, 1), tb = deriv(b.c, 0), convex = cross(ta, tb) * d < 0; let hit: P | null = null, q = Infinity;
    for (const h of intersect(a.c, b.c, true, true)) { const k = dist(h.p, a.v); if (k < q) { q = k; hit = h.p; } }
    if (hit && (!convex || q <= Math.abs(d) * 4 + 1e-9) && !(convex && (a.c.k === 'arc' || b.c.k === 'arc'))) joinAt[i] = hit;
    else { const v = a.v, a0 = norm(ang(v, e)), a1 = from(a0, ang(v, s)); round[i] = d < 0 ? { k: 'arc', c: v, r: Math.abs(d), a0, a1 } : { k: 'arc', c: v, r: Math.abs(d), a0: norm(ang(v, s)), a1: from(norm(ang(v, s)), ang(v, e)), rev: true }; }
  }
  for (let i = 0; i < n; i++) {
    const c = raw[i].c, s = joinAt[(i - 1 + n) % n], e = joinAt[i], a = (closed || i > 0) && s ? s : at(c, 0), b = (closed || i < n - 1) && e ? e : at(c, 1);
    if (c.k === 'seg') out.push({ k: 'seg', a, b }); else { const x = ang(c.c, a), y = ang(c.c, b); out.push(c.rev ? { ...c, a0: norm(y), a1: from(norm(y), x) } : { ...c, a0: norm(x), a1: from(norm(x), y) }); }
    if (round[i]) out.push(round[i]!);
  }
  return cleanOffset(out, cs, closed, Math.abs(d));
}
/** Splits at self-intersections and keeps only pieces that stay a full offset distance from the source. */
function cleanOffset(o: (Seg | Arc)[], src: (Seg | Arc)[], closed: boolean, d: number): (Seg | Arc)[][] {
  const pcs: (Seg | Arc)[] = [], tol = Math.max(1e-7, d * 1e-6);
  for (let i = 0; i < o.length; i++) {
    const ts = [0, 1]; for (let j = 0; j < o.length; j++) if (j !== i) for (const h of intersect(o[i], o[j])) if (h.ta > 1e-9 && h.ta < 1 - 1e-9) ts.push(h.ta);
    // overlapping collinear or concentric neighbours never "intersect": split at their ends too
    for (let j = 0; j < o.length; j++) if (j !== i) for (const u of [0, 1]) { const q = nearest(o[i], at(o[j], u)); if (q.d < tol && q.t > 1e-9 && q.t < 1 - 1e-9) ts.push(q.t); }
    ts.sort((a, b) => a - b); for (let k = 0; k + 1 < ts.length; k++) if (ts[k + 1] - ts[k] > 1e-10) pcs.push(subCurve(o[i], ts[k], ts[k + 1]) as Seg | Arc);
  }
  const good = pcs.filter(c => curveLen(c) > 1e-9 && [0.5, 0.2, 0.8].every(t => { const p = at(c, t); return src.every(s => nearest(s, p).d >= d - tol * 10); }));
  const uniq = good.filter((c, i) => !good.some((k, j) => j < i && dist(at(k, 0.5), at(c, 0.5)) < tol && dist(at(k, 0), at(c, 0)) < tol * 10));
  const chains: (Seg | Arc)[][] = [], left = [...uniq], eq = (a: P, b: P) => dist(a, b) < tol * 20;
  while (left.length) {
    const ch = [left.shift()!]; for (let grew = true; grew;) { grew = false; const e = at(ch[ch.length - 1], 1); let k = left.findIndex(c => eq(at(c, 0), e)); if (k >= 0) { ch.push(left.splice(k, 1)[0]); grew = true; continue; } if (!closed) { const s = at(ch[0], 0); k = left.findIndex(c => eq(at(c, 1), s)); if (k >= 0) { ch.unshift(left.splice(k, 1)[0]); grew = true; } } }
    if (closed && !eq(at(ch[0], 0), at(ch[ch.length - 1], 1))) continue; chains.push(mergeSegs(ch, closed));
  }
  return chains;
}
const mergeSegs = (c: (Seg | Arc)[], closed: boolean) => { const r: (Seg | Arc)[] = []; for (const x of c) { const l = r[r.length - 1]; if (l && canMerge(l, x)) r[r.length - 1] = merge(l, x); else r.push(x); } if (closed && r.length > 2 && canMerge(r[r.length - 1], r[0])) { r[0] = merge(r.pop()!, r[0]); } return r; };
const canMerge = (a: Seg | Arc, b: Seg | Arc) => a.k === 'seg' && b.k === 'seg' ? Math.abs(cross(unit(sub(a.b, a.a)), unit(sub(b.b, b.a)))) < 1e-9 && dot(sub(a.b, a.a), sub(b.b, b.a)) > 0 : a.k === 'arc' && b.k === 'arc' ? dist(a.c, b.c) < 1e-9 && Math.abs(a.r - b.r) < 1e-9 && !!a.rev === !!b.rev && a.a1 - a.a0 + b.a1 - b.a0 < TAU - 1e-6 : false;
const merge = (a: any, b: any): Seg | Arc => a.k === 'seg' ? { k: 'seg', a: a.a, b: b.b } : a.rev ? { ...a, a0: a.a1 - (a.a1 - a.a0) - (b.a1 - b.a0) } : { ...a, a1: a.a1 + (b.a1 - b.a0) };

// ------------------------------------------------------------ fillet / chamfer
/** Rounds the corner of two objects. Returns replacements for each and the new arc (null when r = 0). */
export function filletEnts(e1: Ent, p1: P, e2: Ent, p2: P, r: number): { a: Ent; b: Ent; arc: Ent | null } {
  if (e1.id === e2.id) throw new EditError('Pick two different objects, or use a polyline corner');
  const ok = (e: Ent) => (e.t === 'line' || e.t === 'arc' || (e.t === 'poly' && !e.closed)) && !e.locked; if (!ok(e1) || !ok(e2)) throw new EditError('Fillet works on lines, arcs and open polylines');
  const s1 = pickSeg(e1, p1), s2 = pickSeg(e2, p2), f = filletCurves(s1.c, p1, s2.c, p2, r);
  return { a: putSeg(e1, s1, f.a), b: putSeg(e2, s2, f.b), arc: f.arc ? toEnt(f.arc, e1, zOf(e1)) : null };
}
const pickSeg = (e: Ent, p: P) => { const cs = curvesOf(e); let i = 0, b = Infinity; cs.forEach((c, k) => { const n = nearest(c, p); if (n.d < b) { b = n.d; i = k; } }); if (e.t === 'poly' && i > 0 && i < cs.length - 1) throw new EditError('Pick the end segment of the polyline'); return { cs, i, c: cs[i] as Seg | Arc }; };
const putSeg = (e: Ent, s: { cs: Curve[]; i: number }, c: Curve): Ent => { if (e.t === 'poly') { const n = [...s.cs]; n[s.i] = c; return { ...toPoly(n, false, e, e.z, e.width), id: e.id }; } const o = toEnt(c, e, zOf(e)); o.id = e.id; return o; };
function filletCurves(a: Seg | Arc, p1: P, b: Seg | Arc, p2: P, r: number): { a: Curve; b: Curve; arc: Arc | null } {
  const X = intersect(a, b, true, true);
  const cut = (c: Seg | Arc, pick: P, tp: P, corner: P | null): Curve => {
    if (c.k === 'seg') { const d = sub(c.b, c.a), o = corner ?? tp, keepB = dot(sub(pick, o), d) > 0; return keepB ? { k: 'seg', a: tp, b: c.b } : { k: 'seg', a: c.a, b: tp }; }
    const t = arcParam(c, tp), k = nearest(c, pick).t; return k > t ? subCurve(c, t, 1) : t > 1 ? subCurveExt(c, t) : subCurve(c, 0, t);
  };
  if (r <= 0) { if (!X.length) throw new EditError('These objects never meet'); const h = X.reduce((m, h) => dist(h.p, p1) + dist(h.p, p2) < dist(m.p, p1) + dist(m.p, p2) ? h : m); return { a: cut(a, p1, h.p, h.p), b: cut(b, p2, h.p, h.p), arc: null }; }
  // the center lies on offsets of both curves; try all sides, keep the one nearest the picks
  const side = (c: Seg | Arc): (Seg | Arc)[] => c.k === 'seg' ? [1, -1].map(s => { const n = mul(perp(unit(sub(c.b, c.a))), r * s); return { k: 'seg', a: add(c.a, n), b: add(c.b, n) } as Seg; }) : [c.r + r, c.r - r].filter(q => q > 1e-9).map(q => ({ ...c, r: q }));
  const foot = (c: Seg | Arc, o: P): P => c.k === 'seg' ? nearestInf(c, o) : add(c.c, mul(unit(sub(o, c.c)), c.r * (dist(o, c.c) < 1e-12 ? 0 : 1)));
  let best: { o: P; a: P; b: P } | null = null, q = Infinity;
  for (const x of side(a)) for (const y of side(b)) for (const h of intersect(x, y, true, true)) {
    const ta = foot(a, h.p), tb = foot(b, h.p), k = dist(ta, p1) + dist(tb, p2); if (Math.abs(dist(ta, h.p) - r) > 1e-6 * r || Math.abs(dist(tb, h.p) - r) > 1e-6 * r) continue;
    // for line pairs the center must be in the sector of the picks
    if (a.k === 'seg' && b.k === 'seg' && X.length) { const v = X[0].p; if (dot(sub(ta, v), sub(projInf(a, p1), v)) < 0 || dot(sub(tb, v), sub(projInf(b, p2), v)) < 0) continue; }
    if (k < q) { q = k; best = { o: h.p, a: ta, b: tb }; }
  }
  if (!best && a.k === 'seg' && b.k === 'seg' && !X.length) { // parallel lines: half circle
    const w = dist(p1, projInf(b, p1)) / 2, u = unit(sub(a.b, a.a)); const ea = dot(sub(a.b, p1), u) > dot(sub(p1, a.a), u) ? a.a : a.b, eb = projInf(b, ea), o = mid(ea, eb); void w; best = { o, a: ea, b: eb }; r = dist(o, ea);
  }
  if (!best) throw new EditError('The radius is too large for these objects');
  const corner = a.k === 'seg' && b.k === 'seg' && X.length ? X[0].p : null, s = norm(ang(best.o, best.a)), e = norm(ang(best.o, best.b)), ccw = from(s, e) - s;
  const len1 = (c: Seg | Arc, t: P) => c.k === 'arc' || corner === null ? true : (() => { const far = dot(sub(c.a, corner), sub(t, corner)) > 0 ? Math.max(dist(c.a, corner), dot(sub(c.b, corner), sub(t, corner)) > 0 ? dist(c.b, corner) : 0) : dist(c.b, corner); return dist(t, corner) <= far + 1e-9; })();
  if (!len1(a, best.a) || !len1(b, best.b)) throw new EditError('The radius is too large for these objects');
  const arc: Arc = ccw <= Math.PI + 1e-9 ? { k: 'arc', c: best.o, r, a0: s, a1: s + ccw } : { k: 'arc', c: best.o, r, a0: e, a1: e + (TAU - ccw) };
  return { a: cut(a, p1, best.a, corner), b: cut(b, p2, best.b, corner), arc };
}
const nearestInf = (c: Seg, p: P): P => { const d = sub(c.b, c.a), l = dot(d, d) || 1; return add(c.a, mul(d, dot(sub(p, c.a), d) / l)); };
const projInf = nearestInf;
const arcParam = (c: Arc, p: P) => { const sw = c.a1 - c.a0; let t = norm(ang(c.c, p) - c.a0); if (t > sw && TAU - t < t - sw) t -= TAU; t /= sw; return c.rev ? 1 - t : t; };
export function chamferEnts(e1: Ent, p1: P, e2: Ent, p2: P, d1: number, d2: number): { a: Ent; b: Ent; line: Ent | null } {
  const ok = (e: Ent) => (e.t === 'line' || (e.t === 'poly' && !e.closed)) && !e.locked; if (!ok(e1) || !ok(e2) || e1.id === e2.id) throw new EditError('Chamfer works on two lines or open polylines');
  const s1 = pickSeg(e1, p1), s2 = pickSeg(e2, p2); if (s1.c.k !== 'seg' || s2.c.k !== 'seg') throw new EditError('Chamfer needs straight segments');
  const v = lineX(s1.c.a, s1.c.b, s2.c.a, s2.c.b); if (!v) throw new EditError('These lines are parallel');
  const go = (c: Seg, p: P, d: number) => { const keepB = dot(sub(projInf(c, p), v), sub(c.b, c.a)) > 0, far = keepB ? c.b : c.a, u = unit(sub(far, v)); if (d > dist(far, v) - 1e-9) throw new EditError('The chamfer distance is longer than the line'); const t = add(v, mul(u, d)); return { t, c: (keepB ? { k: 'seg', a: t, b: c.b } : { k: 'seg', a: c.a, b: t }) as Seg }; };
  const a = go(s1.c, p1, d1), b = go(s2.c, p2, d2);
  return { a: putSeg(e1, s1, a.c), b: putSeg(e2, s2, b.c), line: d1 || d2 ? { ...baseOf(e1), t: 'line', a: v3(a.t, zOf(e1)), b: v3(b.t, zOf(e1)) } : null };
}
/** Rounds or bevels every (or one) corner of a polyline. */
export function polyCorners(e: PolyE, r: number, mode: 'fillet' | 'chamfer', only?: number): PolyE {
  const n = e.pts.length, pts: PV[] = []; let done = 0;
  for (let i = 0; i < n; i++) {
    const p = e.pts[i], a = e.pts[(i - 1 + n) % n], b = e.pts[(i + 1) % n]; const edge = !e.closed && (i === 0 || i === n - 1);
    if (edge || (only !== undefined && only !== i) || p[2] || a[2]) { pts.push([...p] as PV); continue; }
    const u = unit(sub(xy(a), xy(p))), w = unit(sub(xy(b), xy(p))), th = Math.acos(Math.max(-1, Math.min(1, dot(u, w)))); if (th < 1e-6 || Math.PI - th < 1e-6) { pts.push([...p] as PV); continue; }
    const t = mode === 'fillet' ? r / Math.tan(th / 2) : r, la = dist(a, p), lb = dist(b, p), share = only === undefined; if (t > la * (share ? 0.5 : 1) + 1e-9 || t > lb * (share ? 0.5 : 1) + 1e-9) { if (only !== undefined) throw new EditError('The radius is too large for this corner'); pts.push([...p] as PV); continue; }
    const q1 = add(xy(p), mul(u, t)), q2 = add(xy(p), mul(w, t)), bul = mode === 'fillet' ? Math.tan((Math.PI - th) / 4) * (cross(u, w) < 0 ? 1 : -1) : 0; pts.push([q1[0], q1[1], bul], [q2[0], q2[1], 0]); done++;
  }
  if (!done) throw new EditError('No corner is large enough for that size'); return { ...clone(e), pts };
}

// ------------------------------------------------------------ explode / divide
export function explode(e: Ent, doc: DocLike): Ent[] {
  switch (e.t) {
    case 'poly': return curvesOf(e).map(c => toEnt(c, e, e.z));
    case 'poly3': return e.pts.slice(0, e.closed ? undefined : -1).map((p, i) => ({ ...baseOf(e), t: 'line', a: p, b: e.pts[(i + 1) % e.pts.length] } as Ent));
    case 'insert': {
      const b = doc.block(e.block); if (!b || e.xref) throw new EditError('This reference has no contents to explode'); const out: Ent[] = [];
      if (Math.abs(Math.abs(e.sx) - Math.abs(e.sy)) > 1e-9 * Math.abs(e.sx) && b.ents.some(x => !['line', 'circle', 'arc', 'ellipse', 'point', 'poly3', 'spline', 'face', 'poly'].includes(x.t) || (x.t === 'poly' && x.pts.some(p => p[2])))) throw new EditError('This block is scaled unevenly and holds text or arcs that would distort');
      for (let c = 0; c < Math.max(1, e.cols); c++) for (let r = 0; r < Math.max(1, e.rows); r++) for (const x of b.ents) { if (x.t === 'text' && x.attTag) continue; if (x.t === 'other') throw new EditError('This block holds objects that cannot be exploded without losing them'); const n = transformEnt(x, insertM(e, b.base, c, r), e.p[2]); n.id = newId(); n.space = e.space; if (n.layer === '0') n.layer = e.layer; if (n.color === 0) n.color = e.color; if (n.lt === 'ByBlock') n.lt = e.lt; if (n.lw === -2) n.lw = e.lw; out.push(n); }
      for (const a of e.attribs) if (!a.invisible) out.push({ ...a.text, ...baseOf(e), t: 'text', layer: a.text.layer, color: a.text.color, attTag: undefined } as Ent); return out;
    }
    case 'dim': { const b = e.block ? doc.block(e.block) : undefined; if (!b) throw new EditError('Save and reopen this dimension before exploding it'); return b.ents.filter(x => x.t !== 'other').map(x => ({ ...clone(x), id: newId(), space: e.space, layer: x.layer === '0' ? e.layer : x.layer })); }
    case 'mleader': return [...e.lines.flatMap(l => l.slice(1).map((p, i) => ({ ...baseOf(e), t: 'line', a: l[i], b: p } as Ent))), { ...baseOf(e), t: 'mtext', p: e.p, s: e.s, height: e.height, rot: e.rot, width: 0, attach: e.attach, style: 'Standard', ls: 1 } as Ent];
    case 'mesh': return e.faces.filter(f => f.length === 3 || f.length === 4).map(f => ({ ...baseOf(e), t: 'face', kind: 'face3d', hiddenEdges: 0, pts: f.map(i => [e.verts[i * 3], e.verts[i * 3 + 1], e.verts[i * 3 + 2]] as V3) } as Ent));
    default: throw new EditError('This object has nothing to explode');
  }
}
/** Points that split an entity into n equal parts (or every `step`). */
export function dividePts(e: Ent, o: { n?: number; step?: number }): P[] {
  const cs = curvesOf(e); if (!cs.length || e.t === 'hatch' || e.t === 'mesh') throw new EditError('Pick a line, arc, circle, polyline or spline');
  const L = cs.map(c => curveLen(c)), tot = L.reduce((a, b) => a + b, 0), closed = e.t === 'circle' || (e.t === 'poly' && e.closed) || (e.t === 'ellipse' && isLoop(cs[0]));
  const step = o.step ?? tot / Math.max(1, o.n ?? 1); if (!(step > 0) || tot / step > 10000) throw new EditError('That would create more than 10,000 points'); const out: P[] = [];
  for (let i = closed ? 0 : 1; i * step < tot - tot * 1e-9; i++) { let s = i * step, k = 0; while (k < cs.length - 1 && s > L[k]) { s -= L[k]; k++; } out.push(at(cs[k], paramAtLen(cs[k], s))); }
  return out;
}

// ------------------------------------------------------------ misc
export const rgbOf = (c: number) => c >= TRUE_COLOR ? c & 0xffffff : -1;
export const makeCloud = (pts: P[], arc: number, like: EntBase): PolyE => {
  // equal chords along the boundary, bulging outwards
  const ring = pts.map(p => [p[0], p[1], 0] as PV), ccw = loopArea(ring) > 0, q: PV[] = [], cs = loopCurves(ring, true), tot = cs.reduce((a, c) => a + curveLen(c), 0), n = Math.max(6, Math.min(400, Math.round(tot / arc))), st = tot / n;
  for (let i = 0; i < n; i++) { let s = i * st, k = 0; while (k < cs.length - 1 && s > curveLen(cs[k])) { s -= curveLen(cs[k]); k++; } const p = at(cs[k], paramAtLen(cs[k], s)); q.push([p[0], p[1], ccw ? 0.5 : -0.5]); }
  return { ...baseOf(like), t: 'poly', pts: q, closed: true, z: 0, width: 0 };
};
export const hatchFrom = (loops: PV[][], pattern: string, solid: boolean, scale: number, angle: number, lines: number[][], like: EntBase): Ent => ({ ...baseOf(like), t: 'hatch', paths: loops.map((pts, i) => ({ pts, outer: i === 0 } as HatchPath)), pattern, solid, scale, angle, lines });
/** Incremental copy: bumps the last number in a string, keeping leading zeros. */
export const bump = (s: string, by: number) => s.replace(/(\d+)(?!.*\d)/, d => { const n = Math.max(0, +d + by); return String(n).padStart(d.length, '0'); });
export { rotateM };
