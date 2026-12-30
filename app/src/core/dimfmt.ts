/**
 * The text of a dimension, by AutoCAD's rules: one source for the screen and for exported files.
 * Checked label by label against AutoCAD itself (tests/acad, tests/autocad.test.ts).
 * Results are MTEXT strings, so fractions and tolerances stay stacked.
 */
import type { DimFmt, DimKind } from '../contracts';

export const DIM_FMT: DimFmt = {
  lfac: 1, rnd: 0, zin: 8, dec: 2, lunit: 2, post: '', dsep: '.', tol: false, lim: false, tp: 0, tm: 0, tdec: 2, tzin: 8, aunit: 0, adec: 0, azin: 0,
  alt: false, altf: 1 / 25.4, altd: 3, altu: 2, altz: 0, altrnd: 0, apost: '', alttd: 3, alttz: 0, frac: 0, tfac: 1, arcsym: 0,
};
export const isAngular = (k: DimKind) => k === 'ang2' || k === 'ang3';
/** DIMLFAC: a negative factor counts in layouts only. Angles are never scaled. */
export const dimFactor = (f: { lfac: number }, kind: DimKind, model = true) => isAngular(kind) ? 1 : f.lfac < 0 ? (model ? 1 : -f.lfac) : f.lfac || 1;

/** Units of 10^-d or 1/den, halves upward, forgiving binary noise (1.005 -> 1.01) like AutoCAD. */
const whole = (v: number, k: number) => { const x = v * k; return Math.floor(x + 0.5 + 1e-9 + Math.abs(x) * 4e-16) + 0; };
/** DIMRND: an exact half goes to the even multiple. */
const nearest = (x: number) => { const n = Math.floor(x), r = x - n; return Math.abs(r - 0.5) < 1e-9 ? n + (n & 1) : Math.round(x); };
function decimal(v: number, d: number, noLead: boolean, noTrail: boolean, sep: string): string {
  const k = 10 ** d, n = whole(v, k), neg = n < 0; let s = (Math.abs(n) / k).toFixed(d);
  if (noTrail && d) s = s.replace(/\.?0+$/, ''); if (noLead && /^0\./.test(s)) s = s.slice(1);
  return (neg ? '-' : '') + (sep === '.' ? s : s.replace('.', sep));
}
interface Num { unit: number; dec: number; zin: number; sep: string; /** 0 stacked, 1 diagonal, 2 inline */ frac: number; /** height of stacked fractions */ fh: number }
const stack = (n: number, d: number, w: number | null, { frac, fh }: Num) => frac === 2 ? `${w === null ? '' : w + ' '}${n}/${d}` : `${w ?? ''}{\\H${fh}x;\\S${n}${frac ? '#' : '/'}${d};}`;
function linear(v0: number, o: Num): string {
  const neg = v0 < 0, v = Math.abs(v0), sign = neg ? '-' : '', lead = !!(o.zin & 4), trail = !!(o.zin & 8), d = Math.max(0, Math.min(8, o.dec));
  if (o.unit === 1) { const [m, e] = v.toExponential(d).split('e'); return sign + m.replace('.', o.sep) + 'E' + e[0] + e.slice(1).padStart(2, '0'); }
  if (o.unit === 6) return decimal(v0, d, false, trail, '.').replace(/^(-?)(\d+)/, (_, s, i) => s + i.replace(/\B(?=(\d{3})+$)/g, ',')); // Windows format
  if (o.unit === 2 || o.unit > 6) return decimal(v0, d, lead, trail, o.sep);
  if (o.unit === 5) { const den = 2 ** d, n = whole(v, den), w = Math.floor(n / den), r = n % den; if (!r) return sign + w; let a = r, b = den; while (a % 2 === 0) { a /= 2; b /= 2; } return sign + stack(a, b, w || null, o); }
  // feet and inches
  const k = o.unit === 3 ? 10 ** d : 2 ** d, n = whole(v, k), ft = Math.floor(n / (12 * k)), r = n - ft * 12 * k, z = o.zin & 3;
  const showFt = ft > 0 || z === 1 || z === 2; if (showFt && !r && (z === 0 || z === 2)) return `${sign}${ft}'`;
  let inch: string; if (o.unit === 3) inch = decimal(r / k, d, lead, trail, o.sep); else { const w = Math.floor(r / k); let a = r % k, b = k; while (a && a % 2 === 0) { a /= 2; b /= 2; } inch = a ? stack(a, b, w || showFt ? w : null, o) : String(w); }
  return `${sign}${showFt ? ft + "'-" : ''}${inch}"`;
}
/** Angle in the style's own unit (degrees, gradians, radians) -> text. */
function angle(a: number, f: DimFmt): string {
  const d = Math.max(0, Math.min(8, f.adec < 0 ? f.dec : f.adec));
  if (f.aunit === 1) {
    const s = a < 0 ? '-' : '', v = Math.abs(a); if (!d) return `${s}${whole(v, 1)}°`;
    if (d < 3) { const n = whole(v, 60); return `${s}${Math.floor(n / 60)}°${n % 60}'`; }
    const p = Math.max(0, d - 4), k = 10 ** p, n = whole(v, 3600 * k), sec = n % (60 * k), m = Math.floor(n / (60 * k)); return `${s}${Math.floor(m / 60)}°${m % 60}'${(sec / k).toFixed(p)}"`;
  }
  return decimal(a, d, !!(f.azin & 1), !!(f.azin & 2), f.dsep) + (f.aunit === 2 ? 'g' : f.aunit === 3 ? 'r' : '°');
}
const inUnit = (rad: number, aunit: number) => aunit === 3 ? rad : aunit === 2 ? rad * 200 / Math.PI : rad * 180 / Math.PI;
/** Slashes inside a stack must not be read as its separator. */
const inStack = (s: string) => s.replace(/([/#])/g, '\\$1');
/** Value with tolerance or limits. A suffix given without '<>' is repeated on each number, as AutoCAD does. */
function withTol(v: number, main: (v: number) => string, tol: (v: number) => string, f: DimFmt, k: number, h: number, suf: string): string {
  if (!f.tol && !f.lim) return main(v) + suf;
  const small = (s: string) => f.tfac === 1 || !(f.tfac > 0) ? s : `{\\H${+(h * f.tfac).toPrecision(8)};${s}}`, up = f.tp * k, low = f.tm * k, part = (x: number) => inStack(tol(x) + suf);
  if (f.lim) return small(`\\S${part(v + up)}^${part(v - low)};`);
  if (f.tp === f.tm) return main(v) + suf + small('±' + tol(up) + suf);
  const sg = (x: number, plus: string, minus: string) => (x < 0 ? minus : plus) + part(Math.abs(x));
  return main(v) + suf + small(`\\S${sg(up, '+', '-')}^${sg(low, '-', '+')};`);
}
/** DIMPOST / DIMAPOST: text around the mark, or a bare suffix. */
const around = (post: string, mark: string) => { if (!post || post === '.') return { pre: null, suf: '', end: '' }; const i = post.indexOf(mark); return i < 0 ? { pre: null, suf: post, end: '' } : { pre: post.slice(0, i), suf: '', end: post.slice(i + 2) }; };
/** The measured value alone, with prefix, suffix, tolerances and alternate units. `v` is the raw size (radians for angles). */
export function measuredLabel(kind: DimKind, v: number, f: DimFmt, h: number, model = true, alt = f.alt): { main: string; alt: string } {
  const p = around(f.post, '<>');
  if (isAngular(kind)) { const a = (x: number) => angle(x, f); return { main: (p.pre ?? '') + withTol(inUnit(v, f.aunit), a, a, f, 1, h, p.suf) + p.end, alt: '' }; }
  const sym = kind === 'radius' ? 'R' : kind === 'diameter' ? '⌀' : '', round = (x: number, r: number) => r > 0 ? r * nearest(x / r) : x, size = v * dimFactor(f, kind, model);
  const n = (unit: number, dec: number, zin: number, frac: number) => (x: number) => linear(x, { unit, dec, zin, sep: f.dsep, frac, fh: f.tfac > 0 ? f.tfac : 1 });
  const main = (p.pre ?? sym) + withTol(round(size, f.rnd), n(f.lunit, f.dec, f.zin, f.frac), n(f.lunit, f.tdec, f.tzin, 2), f, 1, h, p.suf) + p.end; if (!alt) return { main, alt: '' };
  const u = f.altu === 6 ? 4 : f.altu === 7 ? 5 : f.altu === 8 ? 2 : f.altu, fr = f.altu === 6 || f.altu === 7 ? 2 : f.frac ? 1 : 0, q = around(f.apost, '[]');
  const b = (q.pre ?? sym) + withTol(round(size * f.altf, f.altrnd), n(u, f.altd, f.altz, fr), n(u, f.alttd, f.alttz, 2), f, f.altf, h, q.suf) + q.end, tall = /\\S[^;]*\^/.test(b), br = (c: string) => tall ? `{\\o\\l\\H${+(h * 2.4).toPrecision(8)};${c}}` : c;
  return { main, alt: ` ${br('[')}${b}${br(']')}` };
}
/** Full label. `text` is what was typed: '' = measured, '<>' the measurement, '[]' the alternate units, ' ' nothing. '\X' separates the part below the line. */
export function dimLabel(d: { kind: DimKind; text: string; prec: number }, v: number, style: DimFmt, h: number, model = true): string {
  if (/^ +$/.test(d.text)) return ''; if (d.text && !d.text.includes('<>')) return d.text;
  const m = measuredLabel(d.kind, v, isAngular(d.kind) ? { ...style, adec: d.prec } : { ...style, dec: d.prec }, h, model, style.alt || d.text.includes('[]')); if (!d.text) return m.main + m.alt;
  const own = d.text.includes('[]'); return d.text.split('<>').join(own ? m.main : m.main + m.alt).split('[]').join(m.alt).replace(/\\X +/g, '\\X');
}
