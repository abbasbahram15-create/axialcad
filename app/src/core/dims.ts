/** Generated graphics for dimensions, leaders and multileaders. */
import type { DimE, DimFmt, V3 } from '../contracts';
import { P, Curve, TAU, add, sub, mul, dot, cross, len, dist, unit, perp, mid, polar, ang, norm, from, xy } from './geom';
import { ang2, angleAt, lineX, dimValue, ordDir } from './edit';
import { mtextPlain } from './text';
import { DIM_FMT, dimLabel } from './dimfmt';

export interface DimGfx { curves: Curve[]; fills: P[][]; /** s and below are MTEXT; below hangs under the dimension line */ text: { p: P; s: string; h: number; rot: number; below?: string } | null }
const seg = (a: P, b: P): Curve => ({ k: 'seg', a, b });
export const arrowHead = (tip: P, dir: P, size: number): P[] => { const u = unit(dir), n = perp(u), b = add(tip, mul(u, -size)); return [tip, add(b, mul(n, size / 6)), add(b, mul(n, -size / 6))]; };
/** Label as MTEXT, with the style's settings and this dimension's own on top. */
export const dimMText = (d: DimE, style: DimFmt = DIM_FMT, value = dimValue(d)): string => dimLabel(d, value, { ...style, ...d.fmt }, d.th || 1, d.space === 'Model');
/** The same label as one plain line. */
export const dimText = (d: DimE, style: DimFmt = DIM_FMT, value = dimValue(d)): string => mtextPlain(dimMText(d, style, value).replace(/\\X/g, '\\P')).replace(/\s*\n\s*/g, ' ');
const readable = (r: number) => { r = norm(r); return r > Math.PI / 2 + 1e-6 && r <= Math.PI * 1.5 + 1e-6 ? r - Math.PI : r; };

export function dimGfx(d: DimE, style: DimFmt = DIM_FMT): DimGfx {
  const p = d.pts.map(xy), g: DimGfx = { curves: [], fills: [], text: null }, h = d.th || 1, A = d.arrow || h, exo = h * 0.35, exe = h * 0.6, [s, below] = (d.kind === 'arclen' && !d.text && (d.fmt?.arcsym ?? style.arcsym) < 2 ? '⌒' : '').concat(dimMText(d, style)).split('\\X'), tw = mtextPlain(s).length * h * 0.72;
  const place = (def: P, rot: number) => { g.text = { p: d.textPos ? xy(d.textPos) : def, s, h, rot }; };
  const ext = (o: P, e: P) => { const v = sub(e, o), l = len(v); if (l < exo) return; const u = mul(v, 1 / l); g.curves.push(seg(add(o, mul(u, exo)), add(e, mul(u, exe)))); };
  const line = (a: P, b: P) => { // arrows go outside when the space is too tight
    const L = dist(a, b), u = unit(sub(b, a)); if (L > A * 2.4) { g.curves.push(seg(a, b)); g.fills.push(arrowHead(a, mul(u, -1), A), arrowHead(b, u, A)); }
    else { g.curves.push(seg(add(a, mul(u, -A * 2)), a), seg(b, add(b, mul(u, A * 2))), seg(a, b)); g.fills.push(arrowHead(a, u, A), arrowHead(b, mul(u, -1), A)); }
  };
  const arcDim = (c: P, r: number, a0: number, sw: number) => {
    const a1 = a0 + sw, wide = r * sw > A * 2.4, da = Math.min(0.5, A / r); g.curves.push({ k: 'arc', c, r, a0, a1 }); const tan = (a: number, k: number): P => mul(perp([Math.cos(a), Math.sin(a)]), k);
    if (wide) g.fills.push(arrowHead(polar(c, r, a0), tan(a0 + da / 2, -1), A), arrowHead(polar(c, r, a1), tan(a1 - da / 2, 1), A));
    else { g.curves.push({ k: 'arc', c, r, a0: a0 - da * 2, a1: a0 }, { k: 'arc', c, r, a0: a1, a1: a1 + da * 2 }); g.fills.push(arrowHead(polar(c, r, a0), tan(a0 - da / 2, 1), A), arrowHead(polar(c, r, a1), tan(a1 + da / 2, -1), A)); }
    const m = a0 + sw / 2, rot = readable(m - Math.PI / 2); place(polar(c, r + h * 0.9 * (Math.abs(norm(rot - (m - Math.PI / 2))) < 1e-6 || Math.abs(norm(rot - (m - Math.PI / 2)) - TAU) < 1e-6 ? 1 : -1) * 1, m), rot);
  };
  switch (d.kind) {
    case 'linear': case 'aligned': {
      const u: P = d.kind === 'aligned' ? unit(sub(p[1], p[0])) : [Math.cos(d.rot), Math.sin(d.rot)], n = perp(u), off = (q: P): P => add(q, mul(n, dot(sub(p[2], q), n))), a = off(p[0]), b = off(p[1]);
      ext(p[0], a); ext(p[1], b); line(a, b); const rot = readable(Math.atan2(u[1], u[0])), up: P = [-Math.sin(rot), Math.cos(rot)], L = dist(a, b), m = add(mid(a, b), mul(up, h * 0.9)); place(L < tw && !d.textPos ? add(m, mul(up, h * 0.4)) : m, rot); break;
    }
    case 'radius': case 'diameter': {
      const dir = unit(sub(p[1], p[0])), t = d.textPos ? xy(d.textPos) : p[2] ? xy(p[2]) : add(p[1], mul(dir, A * 2 + tw / 2)), out = dist(p[0], t) > dist(p[0], p[1]), L = dist(p[0], p[1]);
      if (d.kind === 'diameter') { g.curves.push(seg(p[0], p[1])); g.fills.push(arrowHead(p[0], mul(dir, -1), A)); g.fills.push(arrowHead(p[1], dir, A)); }
      else { g.curves.push(seg(L > A * 3 || !out ? p[0] : add(p[1], mul(dir, -A)), p[1])); g.fills.push(arrowHead(p[1], out ? mul(dir, -1) : dir, A)); }
      if (out) { const e: P = add(p[1], mul(dir, Math.max(0, dot(sub(t, p[1]), dir)))); const s1 = t[0] >= p[1][0] ? 1 : -1, k: P = [t[0] - s1 * (tw / 2 + h * 0.3), t[1]]; void e; g.curves.push(seg(p[1], k)); }
      g.text = { p: t, s, h, rot: out ? 0 : readable(Math.atan2(dir[1], dir[0])) }; if (!out) g.text.p = add(t, mul([-Math.sin(g.text.rot), Math.cos(g.text.rot)], h * 0.9)); break;
    }
    case 'ang3': { const r = dist(p[0], p[3]), a = angleAt(p[0], p[1], p[2], p[3]); for (const q of [p[1], p[2]]) { const e = polar(p[0], r, ang(p[0], q)); if (dist(p[0], q) < r) ext(q, e); } arcDim(p[0], r, a.a0, a.sweep); break; }
    case 'ang2': { const v = lineX(p[0], p[1], p[2], p[3]); if (!v) break; const r = dist(v, p[4]), a = ang2(p, v); for (const t of [a.a0, a.a0 + a.sweep]) { const u: P = [Math.cos(t), Math.sin(t)]; const far = Math.max(...p.slice(0, 4).filter(q => Math.abs(cross(u, sub(q, v))) < 1e-6 * (1 + dist(q, v))).map(q => dot(sub(q, v), u)), 0); if (far < r) ext(polar(v, far, t), polar(v, r, t)); } arcDim(v, r, a.a0, a.sweep); break; }
    case 'arclen': { const a = norm(ang(p[0], p[1])), b = from(a, ang(p[0], p[2])), r = p[3] ? dist(p[0], p[3]) : dist(p[0], p[1]) + h * 3; ext(p[1], polar(p[0], r, a)); ext(p[2], polar(p[0], r, b)); arcDim(p[0], r, a, b - a); break; }
    case 'ordinate': { g.curves.push(seg(p[1], p[2])); const a = ordDir(d) + Math.PI / 2, u: P = [Math.cos(a), Math.sin(a)]; place(add(p[2], mul(u, (dot(sub(p[2], p[1]), u) < 0 ? -1 : 1) * (tw / 2 + h * 0.3))), readable(a)); break; }
  }
  if (g.text && below) g.text.below = below; return g;
}
export function leaderGfx(pts: V3[], arrow: number, has: boolean): { curves: Curve[]; fills: P[][] } {
  const q = pts.map(xy), curves = q.slice(1).map((p, i) => seg(q[i], p)); return { curves, fills: has && q.length > 1 && arrow > 0 ? [arrowHead(q[0], sub(q[0], q[1]), arrow)] : [] };
}
