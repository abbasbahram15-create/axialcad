/**
 * Ready-made graphics for a dimension's anonymous block, so other CAD programs show it.
 * The library's own updateBlock() draws no arrows or extension lines, so it is not used.
 */
import * as A from '@node-projects/acad-ts';
import type { DimE, DimFmt, V3 } from '../contracts';
import { dimLabel } from '../core/dimfmt';
import { ordDir } from '../core/edit';
import { add, cross, dot, len, mul, norm, sub, TAU, unit, xyz } from './common';

export interface DimLook { th: number; arrow: number; exo: number; exe: number; gap: number; fmt: DimFmt }
export interface DimGraphics { ents: any[]; textMid: V3 }

const perp = (d: V3): V3 => [-d[1], d[0], 0];
const along = (p: V3, d: V3, k: number): V3 => add(p, mul(d, k));
const angleOf = (d: V3) => Math.atan2(d[1], d[0]);
const polar = (c: V3, r: number, a: number): V3 => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]];

/** Symbols as escapes, which every file version and code page can hold. */
const escaped = (s: string) => s.replace(/⌀/g, '\\U+2205').replace(/°/g, '\\U+00B0').replace(/±/g, '\\U+00B1');

export function dimGraphics(e: DimE, measurement: number, look: DimLook): DimGraphics {
  const ents: any[] = [];
  const { th, arrow, exo, exe, gap } = look;
  const style = (o: any) => { o.color = A.Color.byBlock; ents.push(o); return o; };
  const line = (a: V3, b: V3) => { if (len(sub(b, a)) > 1e-12) style(new A.Line(xyz(a), xyz(b))); };
  /** filled arrowhead with its tip at p, pointing along d */
  const head = (p: V3, d: V3) => {
    if (!(arrow > 0)) return;
    const u = unit(d);
    const back = along(p, u, -arrow);
    const side = perp(u);
    const b = along(back, side, arrow / 6);
    style(new A.Solid(xyz(p), xyz(b), xyz(along(back, side, -arrow / 6)), xyz(along(back, side, -arrow / 6))));
  };
  const arcBetween = (c: V3, r: number, a0: number, sweep: number) => {
    if (!(r > 0)) return;
    style(new A.Arc(xyz(c), r, norm(a0), norm(a0 + sweep)));
    head(polar(c, r, a0), [Math.sin(a0), -Math.cos(a0), 0]);
    head(polar(c, r, a0 + sweep), [-Math.sin(a0 + sweep), Math.cos(a0 + sweep), 0]);
  };
  let textMid: V3 = [0, 0, 0];
  let textRot = 0;
  const readable = (a: number) => {
    const n = norm(a);
    return n > Math.PI / 2 + 1e-9 && n <= (3 * Math.PI) / 2 + 1e-9 ? norm(n + Math.PI) : n;
  };
  const p = e.pts;
  const ext = (from: V3, to: V3) => {
    const d = sub(to, from);
    if (len(d) <= exo) return;
    const u = unit(d);
    line(along(from, u, exo), along(to, u, exe));
  };

  if (e.kind === 'linear' || e.kind === 'aligned') {
    const [e1, e2, dl] = p;
    let d: V3 = e.kind === 'linear' ? [Math.cos(e.rot), Math.sin(e.rot), 0] : unit(sub(e2, e1));
    d = [d[0], d[1], 0];
    const q1 = along(dl, d, dot(sub(e1, dl), d));
    const q2 = along(dl, d, dot(sub(e2, dl), d));
    ext(e1, [q1[0], q1[1], e1[2]]);
    ext(e2, [q2[0], q2[1], e2[2]]);
    line(q1, q2);
    const u = unit(len(sub(q2, q1)) > 0 ? sub(q2, q1) : d);
    head(q1, mul(u, -1));
    head(q2, u);
    textRot = readable(angleOf(u));
    const up: V3 = [-Math.sin(textRot), Math.cos(textRot), 0];
    textMid = along(mul(add(q1, q2), 0.5), up, gap + th / 2);
  } else if (e.kind === 'radius' || e.kind === 'diameter') {
    const [c, chord, text] = p;
    line(c, chord);
    const d = sub(chord, c);
    head(chord, d);
    if (e.kind === 'diameter') head(c, mul(d, -1));
    textMid = text ?? along(chord, unit(d), th * 2);
    if (len(sub(textMid, chord)) > th && dot(sub(textMid, chord), d) > 0) line(chord, textMid);
    textRot = readable(angleOf(d));
  } else if (e.kind === 'ordinate') {
    const [, feature, end] = p;
    const d = sub(end, feature);
    if (len(d) > exo) line(along(feature, unit(d), exo), end);
    const a = ordDir(e) + Math.PI / 2, u: V3 = [Math.cos(a), Math.sin(a), 0], w = dimLabel(e, measurement, look.fmt, th || 2.5, e.space === 'Model').replace(/\\S[^;]*;/g, '00').length;
    textRot = readable(a);
    textMid = along(end, u, (dot(d, u) < 0 ? -1 : 1) * th * (w * 0.36 + 0.3));
  } else {
    let c: V3, at: V3, a0: number, sweep: number;
    if (e.kind === 'arclen') {
      c = p[0];
      at = p[3];
      a0 = angleOf(sub(p[1], c));
      sweep = norm(angleOf(sub(p[2], c)) - a0) || TAU;
    } else {
      let r1: V3, r2: V3;
      if (e.kind === 'ang3') {
        c = p[0]; r1 = p[1]; r2 = p[2]; at = p[3];
      } else {
        const d1 = sub(p[1], p[0]);
        const d2 = sub(p[3], p[2]);
        const den = cross(d1, d2)[2];
        const t = den ? cross(sub(p[2], p[0]), d2)[2] / den : 0;
        c = along(p[0], d1, t);
        at = p[4];
        const far = (a: V3, b: V3) => (len(sub(a, c)) > len(sub(b, c)) ? a : b);
        r1 = far(p[0], p[1]);
        r2 = far(p[2], p[3]);
      }
      // choose the sector (between the two rays or their opposites) that contains the arc point
      const x = angleOf(sub(at, c));
      const rays = [angleOf(sub(r1, c)), angleOf(sub(r2, c))];
      if (e.kind === 'ang2') rays.push(rays[0] + Math.PI, rays[1] + Math.PI);
      if (e.kind === 'ang2') {
        a0 = rays.reduce((best, r) => (norm(x - r) < norm(x - best) ? r : best), rays[0]);
        sweep = Math.min(...rays.map(r => norm(r - a0)).filter(v => v > 1e-9), TAU);
      } else {
        a0 = rays[0];
        sweep = norm(rays[1] - rays[0]) || TAU;
        if (norm(x - a0) > sweep) { a0 = rays[1]; sweep = TAU - sweep; }
      }
    }
    const r = len(sub(at, c));
    ext(p[1], polar(c, r, angleOf(sub(p[1], c))));
    ext(p[2], polar(c, r, angleOf(sub(p[2], c))));
    arcBetween(c, r, a0, sweep);
    const mid = a0 + sweep / 2;
    textRot = readable(mid - Math.PI / 2);
    textMid = polar(c, r + gap + th / 2, mid);
  }

  if (e.textPos) textMid = e.textPos;
  const h = th > 0 ? th : 2.5;
  const [above, below] = escaped(dimLabel(e, measurement, look.fmt, h, e.space === 'Model')).split('\\X');
  const down: V3 = [Math.sin(textRot), -Math.cos(textRot), 0];
  [above, below].forEach((s, i) => {
    if (!s) return;
    const t = new A.MText('\\A1;' + s);
    t.insertPoint = xyz(i ? along(textMid, down, 2 * gap + h) : textMid);
    t.height = h;
    t.attachmentPoint = 5 as any;
    t.rotation = textRot;
    style(t);
  });
  if (e.kind === 'arclen' && !e.text && look.fmt.arcsym < 2 && above) { // the small arc in front of the number
    const w = above.replace(/\\S[^;]*;/g, '00').length * h * 0.45 + h, a: V3 = [Math.cos(textRot), Math.sin(textRot), 0];
    const c = along(along(textMid, a, -w), down, h * 0.4);
    style(new A.Arc(xyz(c), h * 0.45, norm(textRot), norm(textRot + Math.PI)));
  }
  return { ents, textMid };
}
