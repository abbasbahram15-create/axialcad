import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../src/core/takeoff';
import type { Ent, HatchE, PV } from '../src/contracts';
import type { P } from '../src/core/geom';

const B = { layer: 'A', color: 256, lt: 'ByLayer', lts: 1, lw: -1, space: 'Model' };
let n = 0; const id = () => 't' + n++;
const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
const poly = (pts: number[][], closed: boolean): Ent => ({ ...B, id: id(), t: 'poly', pts: pts.map(p => [p[0], p[1], p[2] || 0] as PV), closed, z: 0, width: 0 });
const loop = (pts: number[][]) => ({ pts: pts.map(p => [p[0], p[1], 0] as PV), outer: false });
const room = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];

test('closed room: 12 m2 and 14 m', () => { const r = T.ringOf(poly(room, true))!; near(r.area, 12e6); near(r.perim, 14000); });
test('open polyline with coincident ends counts as closed, open one does not', () => {
  near(T.ringOf(poly([...room, [0, 0]], false))!.area, 12e6); assert.equal(T.ringOf(poly(room, false)), null);
});
test('circle area and perimeter are exact', () => { const r = T.ringOf({ ...B, id: id(), t: 'circle', c: [0, 0, 0], r: 10 })!; near(r.area, Math.PI * 100); near(r.perim, Math.PI * 20); });
test('hatch with a hole and an island', () => {
  const h: HatchE = { ...B, id: id(), t: 'hatch', pattern: 'SOLID', solid: true, scale: 1, angle: 0, lines: [], paths: [loop([[0, 0], [10, 0], [10, 10], [0, 10]]), loop([[2, 2], [8, 2], [8, 8], [2, 8]]), loop([[4, 4], [6, 4], [6, 6], [4, 6]])] };
  near(T.hatchArea(h), 100 - 36 + 4);
});
test('holes must stay inside and apart', () => {
  const o = room as P[], a: P[] = [[100, 100], [600, 100], [600, 600], [100, 600]];
  assert.ok(T.holeFits(o, [], a));
  assert.ok(T.holeFits(o, [], [[0, 0], [500, 0], [500, 500], [0, 500]]), 'touching the outline is allowed');
  assert.ok(!T.holeFits(o, [a], [[300, 300], [900, 300], [900, 900], [300, 900]]), 'overlap');
  assert.ok(!T.holeFits(o, [], [[3900, 100], [4500, 100], [4500, 600]]), 'outside');
});
test('facade deducts openings', () => { const f = T.facadeArea(5000, 3000, [{ w: 1000, h: 1000, n: 2 }]); near(f.gross, 15e6); near(f.net, 13e6); });
test('angle', () => near(T.angleBetween([0, 0], [1, 0], [0, 5]), Math.PI / 2));
test('quantities group blocks, lengths and hatches', () => {
  const ins: Ent = { ...B, id: id(), t: 'insert', block: 'Door', p: [0, 0, 0], sx: 1, sy: 1, sz: 1, rot: 0, cols: 2, rows: 3, dx: 1, dy: 1, attribs: [] };
  const line: Ent = { ...B, id: id(), t: 'line', a: [0, 0, 0], b: [3, 4, 0] };
  assert.deepEqual(T.quantities([line, ins, line]).map(q => [q.kind, q.name, q.value]), [['blocks', 'Door', 6], ['length', 'A', 10]]);
  assert.ok(T.similar(ins, { ...ins, block: 'DOOR' })); assert.ok(!T.similar(line, ins));
});
test('csv: BOM, quoting, formula guard, numbers untouched', () => {
  const s = T.csv([['=1+1', 'a,b', -2, '@x', 'say "hi"', 'غرفة']]);
  assert.equal(s, '\ufeff\'=1+1,"a,b",-2,\'@x,"say ""hi""",غرفة\r\n');
});
