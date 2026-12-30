import test from 'node:test';
import assert from 'node:assert/strict';
import { findLike } from '../src/core/match';
import { transformEnt, newId } from '../src/core/edit';
import { translate, rotateM, compose, mirrorM } from '../src/core/geom';
import type { Ent } from '../src/contracts';
const B = (id: string) => ({ id, layer: '0', color: 256, lt: 'ByLayer', lts: 1, lw: -1, space: 'Model' });
// a door: leaf, swing and jamb; asymmetric on purpose
const door: Ent[] = [{ ...B('a'), t: 'line', a: [0, 0, 0], b: [0, 900, 0] }, { ...B('b'), t: 'arc', c: [0, 0, 0], r: 900, a0: 0, a1: Math.PI / 2 }, { ...B('c'), t: 'line', a: [900, 0, 0], b: [900, -100, 0] }];
const put = (m: any) => door.map(e => ({ ...transformEnt(e, m), id: newId() }));
test('finds exact, turned and mirrored repeats and nothing else', () => {
  const noise: Ent[] = Array.from({ length: 400 }, (_, i) => ({ ...B('x' + i), t: 'line', a: [i * 37, i * 11, 0], b: [i * 37, i * 11 + 900, 0] }));
  const partial = put(translate(20000, 9000)).slice(0, 2);
  const pool = [...door, ...put(translate(5000, 0)), ...put(compose(translate(-4000, 7000), rotateM(Math.PI / 2))), ...put(mirrorM([-2000, 0], [-2000, 1])), ...partial, ...noise];
  assert.equal(findLike(door, pool, false, 1).length, 2); const all = findLike(door, pool, true, 1); assert.equal(all.length, 4); assert.deepEqual(new Set(all[0].ids), new Set(['a', 'b', 'c'])); assert.ok(all.every(m => m.ids.length === 3));
});
test('text and blocks must match by content', () => {
  const T = (id: string, s: string, x: number): Ent => ({ ...B(id), t: 'text', p: [x, 0, 0], s, height: 2, rot: 0, h: 0, v: 0, style: 'Standard', wf: 1, obl: 0 }); assert.equal(findLike([T('1', 'D1', 0)], [T('1', 'D1', 0), T('2', 'D1', 50), T('3', 'D2', 90)], true, 0.01).length, 2);
});
test('60k lines stay fast', () => { const pool: Ent[] = Array.from({ length: 60000 }, (_, i) => ({ ...B('n' + i), t: 'line', a: [(i % 300) * 10, Math.floor(i / 300) * 10, 0], b: [(i % 300) * 10 + 7, Math.floor(i / 300) * 10, 0] })); const t0 = performance.now(); assert.equal(findLike(pool.slice(0, 2), pool, true, 0.01).length > 1000, true); assert.ok(performance.now() - t0 < 4000); });
