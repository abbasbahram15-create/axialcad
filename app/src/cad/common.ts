/** Math, color and string helpers shared by the CAD reader and writer. */
import { Color, XY, XYZ } from '@node-projects/acad-ts';
import { BYBLOCK, BYLAYER, TRUE_COLOR, type ColorNum, type V3 } from '../contracts';

export const TAU = Math.PI * 2;

export const xyz = (v: V3): XYZ => new XYZ(v[0], v[1], v[2]);
export const xy = (x: number, y: number): XY => new XY(x, y);
export const v3 = (p: any): V3 => [num(p?.x), num(p?.y), num(p?.z)];
/** -0 becomes 0 and non-finite values become 0 so DocData stays plain JSON. */
export const num = (n: any): number => (typeof n === 'number' && Number.isFinite(n) ? n + 0 : 0);
export const norm = (a: number): number => {
  const r = a % TAU;
  return r < 0 ? r + TAU : r + 0;
};
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: V3): V3 => {
  const l = len(a);
  return l > 0 ? mul(a, 1 / l) : [1, 0, 0];
};

export type Tilt = 'up' | 'down' | 'tilt';
/** Object coordinate system of an entity normal (DXF arbitrary axis algorithm). */
export interface Ocs {
  kind: Tilt;
  n: V3;
  toW(p: V3): V3;
  toO(p: V3): V3;
}
export function ocs(normal: any): Ocs {
  let n: V3 = normal ? v3(normal) : [0, 0, 1];
  n = len(n) > 0 ? unit(n) : [0, 0, 1];
  const flat = Math.abs(n[0]) < 1e-9 && Math.abs(n[1]) < 1e-9;
  const kind: Tilt = flat ? (n[2] > 0 ? 'up' : 'down') : 'tilt';
  if (kind === 'up') return { kind, n: [0, 0, 1], toW: p => [p[0], p[1], p[2]], toO: p => [p[0], p[1], p[2]] };
  if (kind === 'down') {
    const m = (p: V3): V3 => [-p[0] + 0, p[1], -p[2] + 0];
    return { kind, n: [0, 0, -1], toW: m, toO: m };
  }
  const ax = unit(cross(Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64 ? [0, 1, 0] : [0, 0, 1], n));
  const ay = unit(cross(n, ax));
  return {
    kind, n,
    toW: p => [ax[0] * p[0] + ay[0] * p[1] + n[0] * p[2], ax[1] * p[0] + ay[1] * p[1] + n[1] * p[2], ax[2] * p[0] + ay[2] * p[1] + n[2] * p[2]],
    toO: p => [dot(p, ax), dot(p, ay), dot(p, n)],
  };
}

export function colorNum(c: any): ColorNum {
  if (!c) return BYLAYER;
  if (c.isByLayer) return BYLAYER;
  if (c.isByBlock) return BYBLOCK;
  if (c.isTrueColor) return TRUE_COLOR | (c.trueColor & 0xffffff);
  const i = c.index;
  return i >= 0 && i <= 256 ? i : BYLAYER;
}
export function toColor(n: ColorNum): Color {
  if (n >= TRUE_COLOR) return Color.fromTrueColor(n & 0xffffff);
  if (n === BYLAYER) return Color.byLayer;
  if (n === BYBLOCK) return Color.byBlock;
  return new Color(Math.min(255, Math.max(1, n | 0)));
}

/** AutoCAD writes characters outside the file code page as \U+XXXX. */
export function decodeU(s: any): string {
  if (typeof s !== 'string') return '';
  return s.indexOf('\\U+') < 0 ? s : s.replace(/\\U\+([0-9a-fA-F]{4})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
}

/** Table lookup that never throws. */
export const lookup = (table: any, name: string): any => (name ? table?.tryGetValue(name) ?? null : null);

/** Point on a (rational) B-spline at parameter u. */
export function splinePoint(deg: number, knots: number[], ctrl: V3[], weights: number[], u: number): V3 {
  const n = ctrl.length - 1;
  let k = deg;
  while (k < n && knots[k + 1] <= u) k++;
  const d: number[][] = [];
  for (let j = 0; j <= deg; j++) {
    const i = k - deg + j;
    const w = weights[i] || 1;
    d.push([ctrl[i][0] * w, ctrl[i][1] * w, ctrl[i][2] * w, w]);
  }
  for (let r = 1; r <= deg; r++) {
    for (let j = deg; j >= r; j--) {
      const i = k - deg + j;
      const den = knots[i + deg - r + 1] - knots[i];
      const a = den === 0 ? 0 : (u - knots[i]) / den;
      for (let c = 0; c < 4; c++) d[j][c] = (1 - a) * d[j - 1][c] + a * d[j][c];
    }
  }
  const h = d[deg];
  const w = h[3] || 1;
  return [h[0] / w, h[1] / w, h[2] / w];
}

/** Sample a spline finely; falls back to its fit or control points when the knot data is unusable. */
export function flattenSpline(deg: number, knots: number[], ctrl: V3[], weights: number[], fit: V3[], perSpan = 24): V3[] {
  if (deg < 1 || ctrl.length <= deg || knots.length < ctrl.length + deg + 1) return fit.length ? fit : ctrl;
  const out: V3[] = [];
  const end = ctrl.length;
  for (let s = deg; s < end; s++) {
    const a = knots[s];
    const b = knots[s + 1];
    if (!(b > a)) continue;
    for (let i = out.length ? 1 : 0; i <= perSpan; i++) out.push(splinePoint(deg, knots, ctrl, weights, a + ((b - a) * i) / perSpan));
  }
  return out;
}
