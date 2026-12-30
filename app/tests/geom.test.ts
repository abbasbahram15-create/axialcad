import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/core/geom';
import * as E from '../src/core/edit';
import type { Ent, PolyE } from '../src/contracts';

const B = { layer: '0', color: 256, lt: 'ByLayer', lts: 1, lw: -1, space: 'Model' };
let n = 0; const id = () => 't' + n++;
const line = (ax: number, ay: number, bx: number, by: number): Ent => ({ ...B, id: id(), t: 'line', a: [ax, ay, 0], b: [bx, by, 0] });
const circle = (x: number, y: number, r: number): Ent => ({ ...B, id: id(), t: 'circle', c: [x, y, 0], r });
const arc = (x: number, y: number, r: number, a0: number, a1: number): Ent => ({ ...B, id: id(), t: 'arc', c: [x, y, 0], r, a0, a1 });
const poly = (pts: number[][], closed = false): PolyE => ({ ...B, id: id(), t: 'poly', pts: pts.map(p => [p[0], p[1], p[2] || 0]), closed, z: 0, width: 0 });
const near = (a: number, b: number, e = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} != ${b}`);
const nearP = (a: ArrayLike<number>, b: ArrayLike<number>, e = 1e-6) => { near(a[0], b[0], e, 'x'); near(a[1], b[1], e, 'y'); };
const L = (e: Ent) => E.curvesOf(e).reduce((s, c) => s + G.curveLen(c), 0);
const PI = Math.PI;

test('room: 5 m diagonal, 12 m2', () => { near(G.dist([0, 0], [4000, 3000]), 5000); near(G.loopArea([[0, 0], [4000, 0], [4000, 3000], [0, 3000]]) / 1e6, 12); });
test('bulged area and length: 100x50 stadium', () => {
  const p = [[0, 0, 0], [100, 0, 1], [100, 50, 0], [0, 50, 1]]; near(G.loopArea(p), 5000 + PI * 625); near(G.loopLen(p, true), 200 + PI * 50);
  near(G.loopArea([...p].reverse().map((q, i, a) => [q[0], q[1], -(a[(i + 1) % 4][2])])), -(5000 + PI * 625));
});
test('bulge arc direction', () => { const c = G.bulgeArc([0, 0], [10, 0], 1) as G.Arc; nearP(G.at(c, 0), [0, 0]); nearP(G.at(c, 1), [10, 0]); nearP(G.at(c, 0.5), [5, -5]); const d = G.bulgeArc([0, 0], [10, 0], -1); nearP(G.at(d, 0), [0, 0]); nearP(G.at(d, 0.5), [5, 5]); });
test('intersections', () => {
  const s = (a: G.P, b: G.P): G.Seg => ({ k: 'seg', a, b }), c = (x: number, y: number, r: number): G.Arc => ({ k: 'arc', c: [x, y], r, a0: 0, a1: G.TAU });
  nearP(G.intersect(s([0, 0], [10, 10]), s([0, 10], [10, 0]))[0].p, [5, 5]); assert.equal(G.intersect(s([0, 0], [1, 0]), s([0, 1], [1, 1])).length, 0);
  const h = G.intersect(s([-10, 3], [10, 3]), c(0, 0, 5)); assert.equal(h.length, 2); nearP(h[0].p, [-4, 3]); assert.equal(G.intersect(s([-10, 5], [10, 5]), c(0, 0, 5)).length, 1);
  assert.equal(G.intersect(c(0, 0, 5), c(8, 0, 5)).length, 2); assert.equal(G.intersect(c(0, 0, 5), c(10, 0, 5)).length, 1); assert.equal(G.intersect(c(0, 0, 5), c(1, 0, 1)).length, 0);
  const el: G.Ell = { k: 'ell', c: [0, 0], u: [10, 0], v: [0, 5], a0: 0, a1: G.TAU }; const q = G.intersect(el, s([6, -10], [6, 10])); assert.equal(q.length, 2); near(Math.abs(q[0].p[1]), 4, 1e-9);
});
test('large coordinates keep precision', () => { const o = 4e5; const h = G.intersect({ k: 'seg', a: [o, o], b: [o + 10, o + 10] }, { k: 'seg', a: [o, o + 10], b: [o + 10, o] }); nearP(h[0].p, [o + 5, o + 5], 1e-7); });
test('spline: split halves equal the whole; length', () => {
  const c = E.fitSpline([[0, 0], [10, 8], [20, -3], [35, 6]], false), a = G.subCurve(c, 0, 0.37), b = G.subCurve(c, 0.37, 1);
  nearP(G.at(a, 1), G.at(c, 0.37), 1e-9); nearP(G.at(b, 0), G.at(c, 0.37), 1e-9); near(G.curveLen(a) + G.curveLen(b), G.curveLen(c), 1e-4);
  const m = G.subCurve(c, 0.2, 0.8); nearP(G.at(m, 0.5), G.at(c, 0.5), 1e-9); const r = G.reverse(c); nearP(G.at(r, 0.25), G.at(c, 0.75), 1e-9);
});
test('transform: rotate, scale, mirror', () => {
  const a = arc(10, 0, 5, 0, PI / 2), M = G.mirrorM([0, 0], [0, 1]), m = E.transformEnt(a, M); assert.equal(m.t, 'arc'); if (m.t === 'arc') { nearP(m.c, [-10, 0]); near(m.a0, PI / 2); near(m.a1, PI); }
  const p = poly([[0, 0, 1], [10, 0]]), q = E.transformEnt(p, M); nearP(G.at(E.curvesOf(q)[0], 0.5), [-5, -5]);
  const r = E.transformEnt(line(1, 0, 2, 0), G.rotateM(PI / 2)); if (r.t === 'line') { nearP(r.a, [0, 1]); nearP(r.b, [0, 2]); }
  const e = E.transformEnt(circle(0, 0, 10), [2, 0, 0, 1, 0, 0]); assert.equal(e.t, 'ellipse'); if (e.t === 'ellipse') near(e.ratio, 0.5);
});
test('mirrored block insert equals mirrored contents', () => {
  const ins: any = { ...B, id: 'i', t: 'insert', block: 'D', p: [5, 7, 0], sx: 2, sy: 2, sz: 1, rot: 0.6, cols: 1, rows: 1, dx: 0, dy: 0, attribs: [] };
  for (const sx of [2, -2]) { ins.sx = sx; const M = G.mirrorM([1, 1], [4, 2]), want = G.apply(M, G.apply(E.insertM(ins), [3, 1])), got = G.apply(E.insertM(E.transformEnt(ins, M) as any), [3, 1]); nearP(got, want, 1e-9); }
});
test('mirrored text stays readable and in place', () => { const t: any = { ...B, id: 't', t: 'text', p: [10, 0, 0], s: 'A', height: 2, rot: 0, h: 0, v: 0, style: 'S', wf: 1, obl: 0 }; const m: any = E.transformEnt(t, G.mirrorM([0, 0], [0, 1])); nearP(m.p, [-10, 0]); near(Math.cos(m.rot), 1); assert.equal(m.h, 2); assert.equal(m.v, 0); });
test('trim line, circle, polyline', () => {
  const t = E.trimEnt(line(0, 0, 10, 0), [line(3, -1, 3, 1), line(7, -1, 7, 1)], [5, 0]); assert.equal(t.length, 2); near(L(t[0]) + L(t[1]), 6);
  const c = E.trimEnt(circle(0, 0, 5), [line(0, -9, 0, 9)], [5, 0]); assert.equal(c.length, 1); assert.equal(c[0].t, 'arc'); near(L(c[0]), 5 * PI); near(G.at(E.curvesOf(c[0])[0], 0.5)[0], -5);
  const p = E.trimEnt(poly([[0, 0], [10, 0], [10, 10], [0, 10]], true), [line(5, -1, 5, 11)], [10, 5]); assert.equal(p.length, 1); near(L(p[0]), 20); assert.ok((p[0] as PolyE).pts.every(q => q[0] <= 5 + 1e-9));
  const o = E.trimEnt(poly([[0, 0], [10, 0], [10, 10]]), [line(4, -1, 4, 1), line(9, 5, 11, 5)], [10, 0]); assert.equal(o.length, 2); near(L(o[0]) + L(o[1]), 9);
  assert.throws(() => E.trimEnt(line(0, 0, 1, 0), [line(5, 5, 6, 6)], [0, 0]), E.EditError);
});
test('extend line, arc, polyline', () => {
  near(L(E.extendEnt(line(0, 0, 5, 0), [line(9, -3, 9, 3)], [4, 0])), 9); near(L(E.extendEnt(line(5, 0, 0, 0), [line(9, -3, 9, 3)], [4, 0])), 9);
  near(L(E.extendEnt(arc(0, 0, 5, 0, PI / 2), [line(-9, 0, 9, 0)], [0, 5])), 5 * PI); near(L(E.extendEnt(arc(0, 0, 5, 0, PI / 2), [line(0, 0, 0, -9)], [5, 0])), 5 * PI);
  near(L(E.extendEnt(poly([[0, 0], [5, 0], [5, 5]]), [line(0, 12, 9, 12)], [5, 5])), 17);
});
test('offset: rectangle in and out, L-shape collapse, arcs', () => {
  const R = poly([[0, 0], [10, 0], [10, 6], [0, 6]], true); const i = E.offsetEnt(R, 1, [5, 3]); assert.equal(i.length, 1); near(G.loopArea((i[0] as PolyE).pts), 32); const o = E.offsetEnt(R, 1, [20, 3]); near(Math.abs(G.loopArea((o[0] as PolyE).pts)), 96);
  const cw = poly([[0, 6], [10, 6], [10, 0], [0, 0]], true); near(Math.abs(G.loopArea((E.offsetEnt(cw, 1, [5, 3])[0] as PolyE).pts)), 32);
  assert.throws(() => E.offsetEnt(R, 4, [5, 3]), E.EditError);
  const ell = poly([[0, 0], [10, 0], [10, 10], [8, 10], [8, 2], [0, 2]], true); near(Math.abs(G.loopArea((E.offsetEnt(ell, 0.5, [9, 1])[0] as PolyE).pts)), 9 * 1 + 1 * 8, 1e-6);
  const dumb = poly([[0, 0], [10, 0], [10, 4], [20, 4], [20, 0], [30, 0], [30, 10], [20, 10], [20, 6], [10, 6], [10, 10], [0, 10]], true); const two = E.offsetEnt(dumb, 1.5, [5, 5]); assert.equal(two.length, 2); for (const t of two) near(Math.abs(G.loopArea((t as PolyE).pts)), 49, 1e-6);
  const st = poly([[0, 0, 0], [100, 0, 1], [100, 50, 0], [0, 50, 1]], true); near(Math.abs(G.loopArea((E.offsetEnt(st, 5, [50, 25])[0] as PolyE).pts)), 4000 + PI * 400);
  const open = E.offsetEnt(poly([[0, 0], [10, 0], [10, 10]]), 2, [5, 5]); near(L(open[0]), 16);
  assert.equal((E.offsetEnt(circle(0, 0, 5), 2, [1, 0])[0] as any).r, 3);
});
test('fillet and chamfer', () => {
  const a = line(0, 0, 10, 0), b = line(0, 0, 0, 10), f = E.filletEnts(a, [8, 0], b, [0, 8], 2); near(L(f.a), 8); near(L(f.b), 8); near(L(f.arc!), PI); nearP((f.arc as any).c, [2, 2]);
  const z = E.filletEnts(line(2, 0, 10, 0), [8, 0], line(0, 3, 0, 10), [0, 8], 0); near(L(z.a), 10); near(L(z.b), 10);
  const x = E.filletEnts(line(-10, 0, 10, 0), [8, 0], line(0, -10, 0, 10), [0, -8], 1); nearP((x.arc as any).c, [1, -1]); near(L(x.a), 9);
  const pr = E.filletEnts(line(0, 0, 10, 0), [9, 0], line(0, 4, 10, 4), [9, 4], 1); near(L(pr.arc!), 2 * PI);
  assert.throws(() => E.filletEnts(a, [8, 0], b, [0, 8], 50), E.EditError);
  const c = E.chamferEnts(a, [8, 0], b, [0, 8], 3, 4); near(L(c.line!), 5); near(L(c.a), 7); near(L(c.b), 6);
  const la = E.filletEnts(line(-10, 0, 10, 0), [-9, 0], arc(0, 0, 5, 0, PI), [0, 5], 1); assert.ok(la.arc); const ar: any = la.arc; near(Math.abs(ar.c[1]), 1);
  const pc = E.polyCorners(poly([[0, 0], [10, 0], [10, 10], [0, 10]], true), 2, 'fillet'); near(Math.abs(G.loopArea(pc.pts)), 100 - (4 - PI) * 4);
});
test('divide, bump, dimension values', () => {
  const d = E.dividePts(line(0, 0, 10, 0), { n: 4 }); assert.deepEqual(d.map(p => p[0]), [2.5, 5, 7.5]); assert.equal(E.dividePts(circle(0, 0, 1), { n: 6 }).length, 6); assert.equal(E.dividePts(line(0, 0, 10, 0), { step: 3 }).length, 3);
  assert.equal(E.bump('D-009', 1), 'D-010'); assert.equal(E.bump('Room 12B', 1), 'Room 13B'); assert.equal(E.bump('none', 1), 'none');
  near(E.dimValue({ kind: 'linear', rot: PI / 2, pts: [[0, 0, 0], [4000, 3000, 0], [0, 0, 0]] }), 3000); near(E.dimValue({ kind: 'ang3', rot: 0, pts: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [-1, -1, 0]] }), 1.5 * PI);
  near(E.dimValue({ kind: 'ang2', rot: 0, pts: [[0, 0, 0], [1, 0, 0], [0, 0, 0], [1, 1, 0], [-1, 0.2, 0]] }), 0.75 * PI);
});
test('grips keep constraints', () => { const a = E.moveGrip(arc(0, 0, 5, 0, PI), 2, [0, 8]) as any; const c = E.curvesOf(a)[0]; nearP(G.at(c, 0), [5, 0]); nearP(G.at(c, 1), [-5, 0]); nearP(G.at(c, 0.5), [0, 8], 1e-6); });
test('random offsets always keep their distance', () => {
  let s = 7; const R = () => (s = (s * 16807) % 2147483647) / 2147483647; let made = 0;
  for (let k = 0; k < 60; k++) { const m = 5 + Math.floor(R() * 5), pts: number[][] = []; for (let i = 0; i < m; i++) { const r = 40 + R() * 60; pts.push([Math.cos(i / m * G.TAU) * r, Math.sin(i / m * G.TAU) * r, R() < 0.3 ? 0.3 : 0]); }
    const p = poly(pts, true), src = E.curvesOf(p); for (const side of [[0, 0], [900, 0]] as G.P[]) { let o: Ent[]; try { o = E.offsetEnt(p, 5, side); } catch { continue; } made++; for (const e of o) for (const c of E.curvesOf(e)) for (const t of [0.1, 0.5, 0.9]) { const q = G.at(c, t), d = Math.min(...src.map(x => G.nearest(x, q).d)); assert.ok(d > 5 - 1e-3 && d < 21, 'k' + k + ' ' + d); } } }
  assert.ok(made > 100, 'made ' + made);
});
