import test from 'node:test';
import assert from 'node:assert/strict';
import { regionAt, loopVerts } from '../src/core/region';
import { recognize } from '../src/core/recognize';
import { Curve, P, loopArea, TAU } from '../src/core/geom';

const seg = (a: P, b: P): Curve => ({ k: 'seg', a, b });
const area = (l: Curve[]) => Math.abs(loopArea(loopVerts(l, 0.01)));
const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);

const room = [seg([0, 0], [4000, 0]), seg([4000, 0], [4000, 3000]), seg([4000, 3000], [0, 3000]), seg([0, 3000], [0, 0])];
test('room from four loose lines is 12 m2', () => near(area(regionAt(room, [2000, 1500], 0.01)), 12e6));
test('the diagonal splits the room in two', () => { const c = [...room, seg([0, 0], [4000, 3000])]; near(area(regionAt(c, [3000, 1000], 0.01)), 6e6); near(area(regionAt(c, [1000, 2000], 0.01)), 6e6); });
test('crossing lines, dangling ends and a circle around the outside', () => {
  const c: Curve[] = [seg([-10, 0], [20, 0]), seg([-10, 10], [20, 10]), seg([0, -10], [0, 20]), seg([10, -10], [10, 20]), seg([10, 5], [15, 5]), { k: 'arc', c: [5, 5], r: 60, a0: 0, a1: TAU }];
  near(area(regionAt(c, [5, 5], 1e-6)), 100);
});
test('circle alone, and a half disc', () => {
  const circle: Curve = { k: 'arc', c: [0, 0], r: 10, a0: 0, a1: TAU }; near(area(regionAt([circle], [1, 1], 1e-6)), Math.PI * 100, 1e-6); near(area(regionAt([circle, seg([-20, 0], [20, 0])], [0, 3], 1e-6)), Math.PI * 50, 1e-6);
});
test('small gaps within tolerance close; real gaps say so', () => {
  const g = (d: number) => [seg([0, 0], [10, 0]), seg([10 + d, 0], [10, 10]), seg([10, 10], [0, 10]), seg([0, 10], [0, 0])];
  near(area(regionAt(g(0.005), [5, 5], 0.01)), 100, 0.1); assert.throws(() => regionAt(g(2), [5, 5], 0.01), /No closed boundary/); assert.throws(() => regionAt(room, [9000, 9000], 0.01), /No closed boundary/);
});

const wob = (p: P, i: number, k: number): P => [p[0] + Math.sin(i * 2.3) * k, p[1] + Math.cos(i * 1.7) * k];
const path = (v: P[], n = 30, k = 1): P[] => v.slice(1).flatMap((b, i) => Array.from({ length: n }, (_, j) => wob([v[i][0] + (b[0] - v[i][0]) * j / n, v[i][1] + (b[1] - v[i][1]) * j / n], i * n + j, k)));
test('smart pen: line snaps to horizontal, sloped line stays sloped', () => {
  const l = recognize(path([[0, 0], [200, 6]]))!; assert.equal(l.k, 'line'); if (l.k === 'line') near(l.a[1], l.b[1], 1e-9); const s = recognize(path([[0, 0], [200, 120]]))!; assert.equal(s.k, 'line'); if (s.k === 'line') assert.ok(Math.abs(s.b[1] - s.a[1]) > 100);
});
test('smart pen: circle, ellipse, rectangle, triangle, arc, zigzag', () => {
  const round = (a: number, b: number, t = TAU, k = 1) => Array.from({ length: 80 }, (_, i) => wob([a * Math.cos(t * i / 79), b * Math.sin(t * i / 79)], i, k));
  const c = recognize(round(100, 100))!; assert.equal(c.k, 'circle'); if (c.k === 'circle') near(c.r, 100, 2); const e = recognize(round(160, 80))!; assert.equal(e.k, 'ellipse'); if (e.k === 'ellipse') near(e.ratio, 0.5, 0.05);
  const r = recognize(path([[0, 0], [200, 4], [203, 120], [2, 118], [0, 0]]))!; assert.equal(r.k, 'rect'); if (r.k === 'rect') { near(r.pts[0][1], r.pts[1][1], 1e-6); near(Math.abs(loopArea(r.pts.map(p => [p[0], p[1], 0]))), 200 * 117, 1800); }
  assert.equal(recognize(path([[0, 0], [200, 0], [100, 170], [0, 0]]))!.k, 'polygon'); assert.equal(recognize(round(100, 100, Math.PI))!.k, 'arc'); const z = recognize(path([[0, 0], [100, 80], [200, 0], [300, 80]]))!; assert.equal(z.k, 'pline'); if (z.k === 'pline') assert.equal(z.pts.length, 4);
});
