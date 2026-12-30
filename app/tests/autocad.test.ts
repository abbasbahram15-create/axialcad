/** AxialCad's lengths, areas, measurements and dimension labels against AutoCAD's own (tests/acad/fixtures, made by tests/acad/make.ps1). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadEngine } from '../src/cad/engine';
import { lengthOf, hatchArea } from '../src/core/takeoff';
import { dimMText } from '../src/core/dims';
import { dimValue, curvesOf, moveGrip, transformEnt } from '../src/core/edit';
import { curveLen, loopArea, translate, scaleM, xy } from '../src/core/geom';
import { dimFactor, isAngular } from '../src/core/dimfmt';
import type { DimE, DocData, Ent } from '../src/contracts';

const D = 'acad/fixtures/';
interface Row { type: string; h: string; len: number; area: number; value: number; text: string }
const truth = (f: string): Row[] => fs.readFileSync(D + f, 'latin1').split(/\r?\n/).map(l => l.split('\t')).filter(c => c.length > 7).map(c => ({ type: c[0], h: c[1], len: Number(c[4] || NaN), area: Number(c[5] || NaN), value: Number(c[6] || NaN), text: c[7] }));
const open = (f: string): DocData => new CadEngine().open(new Uint8Array(fs.readFileSync(D + f)), f);
/** AutoCAD spells symbols in more than one way; spacing around symbols is not touched. */
const same = (s: string) => s.replace(/^\\A1;/, '').replace(/\\X\\A1;|\\A1;/g, '\\X').replace(/\\U\+([0-9A-F]{4})/g, (_, x) => String.fromCharCode(parseInt(x, 16))).replace(/%%c/gi, '∅').replace(/⌀/g, '∅');
const near = (a: number, b: number, what: string, rel = 1e-9) => assert.ok(Math.abs(a - b) <= Math.max(1, Math.abs(b)) * rel, `${what}: AxialCad ${a}, AutoCAD ${b}`);
const styleOf = (d: DocData, e: DimE) => d.dimStyles.find(s => s.name === e.style)!.fmt;
const lengthNow = (e: Ent) => lengthOf(e) ?? curvesOf(e).reduce((s, c) => s + curveLen(c), 0);

for (const f of ['ref.dwg', 'ref2000.dwg', 'splines.dwg', 'ref.dxf', 'splines.dxf']) test(`${f}: lengths and areas equal AutoCAD's`, () => {
  const d = open(f), by = new Map(d.ents.map(e => [e.id, e])); let n = 0;
  for (const r of truth(f.replace('2000', '').replace(/dwg|dxf/, 'tsv'))) {
    const e = by.get('h' + r.h.toLowerCase()); assert.ok(e, `${r.type} ${r.h} is missing`); if (/DIMENSION|INSERT/.test(r.type)) continue; n++;
    if (r.type === 'HATCH') { near(hatchArea(e as any) as number, r.area, 'hatch area'); continue; }
    near(lengthNow(e), r.len, `${r.type} ${r.h} length`, r.type === 'SPLINE' ? 5e-5 : 1e-8 /* AutoCAD only estimates a spline's length; its control points are compared below */); if (e.t === 'poly') near(Math.abs(loopArea(e.pts)), r.area, `${r.type} ${r.h} area`);
  }
  assert.ok(n >= 6);
});

for (const [f, tsv] of [['ref.dwg', 'ref.tsv'], ['ref2000.dwg', 'ref.tsv'], ['formats.dwg', 'formats.tsv'], ['ucs.dwg', 'ucs.tsv'], ['ref.dxf', 'ref.tsv'], ['formats.dxf', 'formats.tsv'], ['ucs.dxf', 'ucs.tsv']]) test(`${f}: every dimension reads and labels like AutoCAD`, () => {
  const d = open(f), by = new Map(d.ents.map(e => [e.id, e])), bad: string[] = []; let n = 0;
  for (const r of truth(tsv)) {
    if (!/DIMENSION/.test(r.type)) continue; const e = by.get('h' + r.h.toLowerCase()) as DimE; assert.equal(e?.t, 'dim', r.h); n++;
    // the arc-length record keeps its value in the block only
    if (r.value) { near(e.value, r.value, `${e.kind} ${r.h} value`); near(dimValue(e) * dimFactor({ ...styleOf(d, e), ...e.fmt }, e.kind), r.value, `${e.kind} ${r.h} measured again`); }
    const own = same(dimMText(e, styleOf(d, e))), acad = same(r.text); if (own !== acad) bad.push(`${r.h} ${e.kind} ${dimValue(e)} "${e.text}" ${JSON.stringify(e.fmt ?? {})}\n    AutoCAD  ${acad}\n    AxialCad ${own}`);
  }
  assert.ok(n >= 25); assert.equal(bad.length, 0, `${bad.length} of ${n} labels differ\n` + bad.slice(0, 40).join('\n'));
});

// read from the entities with (entget) in AutoCAD 2027
const CTRL: [string, number[][]][] = [
  ['265', [[2000, 5000], [2303.957484, 5519.464250], [2995.386252, 6701.118086], [4706.797361, 4154.007697], [4906.628580, 5752.910432], [5000, 6500]]],
  ['266', [[2000, 5000], [2000, 4528.59547921], [3124.1760856, 7392.30381849], [4890.45955797, 3587.55055615], [4472.95372331, 6500], [5000, 6500]]],
  ['268', [[2000, 5000], [2000, 4528.59547921], [2528.59547921, 6000], [3000, 6000]]],
  ['26a', [[-49.09244032, 337.77174591], [-102.01835619, 701.91903393], [621.45203357, 1419.11611138], [3095.75818058, 27.18600922], [709.12637215, -4922.56962455], [5007.41943163, -1356.28454384], [4992.94032446, 1389.2521893], [7001.4659354, 692.89405436]]],
  ['267', [[2070.476720, 5466.106484], [3172.649714, 6793.631445], [4511.496719, 3886.070059], [5877.104587, 8560.175951], [1832.849783, 3894.531409]]],
];
test("splines through points get AutoCAD's control points", () => {
  const d = open('splines.dwg');
  for (const [h, want] of CTRL) { const e = d.ents.find(x => x.id === 'h' + h) as any; assert.equal(e?.t, 'spline'); want.forEach(q => assert.ok(e.ctrl.some((p: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 2e-6), h + ': no control point at ' + q + ' in ' + JSON.stringify(e.ctrl))); }
});

test('a dimension keeps its factor when it is dragged, moved or scaled', () => {
  const d = open('ref.dwg');
  for (const e of d.ents) if (e.t === 'dim' && !isAngular(e.kind)) {
    const k = dimFactor({ ...styleOf(d, e), ...e.fmt }, e.kind), at = 1, p = xy(e.pts[at]);
    for (const [what, q] of [['dragged', moveGrip(e, at, [p[0] + 111, p[1] + 57])], ['moved', transformEnt(e, translate(500, -20))], ['scaled', transformEnt(e, scaleM(3))]] as [string, DimE][]) near(q.value, dimValue(q) * k, `${e.kind} ${e.style} ${what}`);
  }
});
