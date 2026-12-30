/**
 * The cubic spline through fit points, exactly as AutoCAD builds it: C2, interpolating, clamped cubic B-spline.
 * DWG files often store only the fit points, so any other curve would draw and measure differently from AutoCAD.
 */
export interface FitOpts { /** end directions; null = natural end (no curvature) */ t0?: number[] | null; t1?: number[] | null; /** 0 chord, 1 square root of chord, 2 uniform */ kp?: number }
const len = (v: number[]) => Math.hypot(...v), comb = (a: number[], b: number[], ka: number, kb: number) => a.map((x, i) => x * ka + b[i] * kb), same = (a: number[], b: number[]) => a.every((x, i) => x === b[i]);

/** Solve a tridiagonal system with vector right-hand sides. */
function tri(lo: number[], di: number[], up: number[], rhs: number[][]): number[][] {
  const n = di.length, c = up.slice(), d = rhs.map(r => r.slice()); let b = di[0]; c[0] /= b; d[0] = d[0].map(x => x / b);
  for (let i = 1; i < n; i++) { b = di[i] - lo[i] * c[i - 1]; c[i] = up[i] / b; d[i] = d[i].map((x, j) => (x - lo[i] * d[i - 1][j]) / b); }
  for (let i = n - 2; i >= 0; i--) d[i] = d[i].map((x, j) => x - c[i] * d[i + 1][j]); return d;
}
export function fitCtrl(pts: number[][], closed = false, o: FitOpts = {}): { ctrl: number[][]; knots: number[] } | null {
  let q = pts.filter((p, i) => !i || !same(p, pts[i - 1])); if (closed && q.length > 2 && !same(q[0], q[q.length - 1])) q = [...q, q[0]];
  const n = q.length; if (n < 2) return null;
  const h = q.slice(1).map((p, i) => { const l = len(comb(p, q[i], 1, -1)); return o.kp === 2 ? 1 : o.kp === 1 ? Math.sqrt(l) : l; }), s = h.map((l, i) => comb(q[i + 1], q[i], 1 / l, -1 / l));
  const dir = (t: number[] | null | undefined) => t && len(t) > 1e-12 ? t.slice(0, q[0].length).concat(Array(Math.max(0, q[0].length - t.length)).fill(0)).map(x => x / len(t)) : null, a = dir(o.t0), b = dir(o.t1);
  let m: number[][];
  if (closed && !a && !b && n > 3) { // periodic: same slope and curvature where the ends meet (Sherman-Morrison)
    const N = n - 1, lo: number[] = [], di: number[] = [], up: number[] = [], r: number[][] = [];
    for (let i = 0; i < N; i++) { const p = (i + N - 1) % N; lo.push(h[i]); di.push(2 * (h[p] + h[i])); up.push(h[p]); r.push(comb(s[p], s[i], 3 * h[i], 3 * h[p])); }
    const g = -di[0], u = Array.from({ length: N }, () => [0]); u[0] = [g]; u[N - 1] = [up[N - 1]]; const vN = lo[0] / g, d2 = di.slice(); d2[0] -= g; d2[N - 1] -= up[N - 1] * vN;
    const y = tri(lo, d2, up, r), z = tri(lo, d2, up, u), den = 1 + z[0][0] + vN * z[N - 1][0]; m = y.map((v, i) => comb(v, comb(y[0], y[N - 1], 1, vN), 1, -z[i][0] / den)); m.push(m[0]);
  } else {
    const lo = [0], di = [a ? 1 : 2], up = [a ? 0 : 1], r = [a ?? s[0].map(x => 3 * x)];
    for (let i = 1; i < n - 1; i++) { lo.push(h[i]); di.push(2 * (h[i - 1] + h[i])); up.push(h[i - 1]); r.push(comb(s[i - 1], s[i], 3 * h[i], 3 * h[i - 1])); }
    lo.push(b ? 0 : 1); di.push(b ? 1 : 2); up.push(0); r.push(b ?? s[n - 2].map(x => 3 * x)); m = tri(lo, di, up, r);
  }
  const t = [0]; for (const l of h) t.push(t[t.length - 1] + l);
  const c1 = (i: number) => comb(q[i], m[i], 1, h[i] / 3), c2 = (i: number) => comb(q[i + 1], m[i + 1], 1, -h[i] / 3), ctrl = [q[0], c1(0)];
  for (let i = 0; i < n - 2; i++) { const k = (t[i + 2] - t[i]) / h[i]; ctrl.push(comb(c1(i), c2(i), 1 - k, k)); }
  ctrl.push(c2(n - 2), q[n - 1]); return { ctrl, knots: [0, 0, 0, ...t, t[n - 1], t[n - 1], t[n - 1]] };
}
/** Is this the curve that follows from its fit points alone? If not, a file must carry the control points instead. */
export function followsFit(e: { deg: number; ctrl: number[][]; knots: number[]; weights: number[]; fit: number[][]; closed: boolean; tan?: [number[] | null, number[] | null]; kp?: number }): boolean {
  if (!e.ctrl.length) return true; const c = e.deg === 3 && e.fit.length > 1 && e.weights.every(w => w === e.weights[0]) ? fitCtrl(e.fit, e.closed, { t0: e.tan?.[0], t1: e.tan?.[1], kp: e.kp }) : null; if (!c || c.ctrl.length !== e.ctrl.length) return false;
  let size = 0; for (const p of e.fit) size = Math.max(size, len(comb(p, e.fit[0], 1, -1))); return c.ctrl.every((p, i) => len(comb(p, e.ctrl[i], 1, -1)) <= size * 1e-7);
}
