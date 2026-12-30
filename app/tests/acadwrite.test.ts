/**
 * Files written by AxialCad, opened in the installed AutoCAD: audited, measured, and with every dimension drawn again by AutoCAD.
 * Skipped where AutoCAD is not installed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CadEngine } from '../src/cad/engine';
import { curvesOf, fitSpline, moveGrip, newId, transformEnt } from '../src/core/edit';
import { curveLen, loopArea, translate, scaleM, rotateM, mirrorM, xy } from '../src/core/geom';
import { hatchArea, lengthOf } from '../src/core/takeoff';
import { dimMText } from '../src/core/dims';
import { build, samples, base } from './samples';
import type { DimE, DocData, Ent, Op, V3 } from '../src/contracts';

const root = 'C:/Program Files/Autodesk', skip = fs.existsSync(root) && fs.readdirSync(root).some(d => fs.existsSync(`${root}/${d}/accoreconsole.exe`)) ? false : 'AutoCAD is not installed';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'axial-write-')), fwd = (p: string) => p.replace(/\\/g, '/');
interface Row { type: string; h: string; len: number; area: number; value: number; text: string; th: number; at: number[] }
const rows = (f: string): Row[] => fs.readFileSync(f, 'latin1').split(/\r?\n/).map(l => l.split('\t')).filter(c => c.length > 9).map(c => ({ type: c[0], h: c[1], len: Number(c[4] || NaN), area: Number(c[5] || NaN), value: Number(c[6] || NaN), text: c[7], th: Number(c[9] || NaN), at: (c[10] || '').split(',').map(Number) }));
const plain = (s: string) => s.replace(/^\\A1;/, '').replace(/\\X\\A1;|\\A1;/g, '\\X').replace(/\\U\+([0-9A-F]{4})/g, (_, x) => String.fromCharCode(parseInt(x, 16))).replace(/%%c/gi, '∅').replace(/⌀/g, '∅');
const near = (a: number, b: number, what: string, rel = 1e-8) => assert.ok(Math.abs(a - b) <= Math.max(1, Math.abs(b)) * rel, `${what}: AutoCAD ${a}, AxialCad ${b}`);

/** AutoCAD's view of a file: errors found by AUDIT, objects as saved, objects after AutoCAD redrew the dimensions. */
function acad(name: string, bytes: Uint8Array): { errors: number; log: string; before: Row[]; after: Row[] } {
  const f = path.join(tmp, name), a = f + '.a.tsv', b = f + '.b.tsv', scr = f + '.scr', log = f + '.log'; fs.writeFileSync(f, bytes);
  fs.writeFileSync(scr, [fs.readFileSync('acad/dump.lsp', 'latin1'), '_.AUDIT', '_N', `(ax-dump "${fwd(a)}")`, '(ax-redraw)', `(ax-dump "${fwd(b)}")`, '_.QUIT', '_Y', ''].join('\n'), 'latin1');
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'acad\\core.ps1', '-Script', scr, '-Drawing', f, '-Log', log]);
  const text = fs.readFileSync(log, 'utf8'), m = /Total errors found (\d+)/.exec(text); assert.ok(m, 'AutoCAD did not open the file:\n' + text.slice(-1500)); return { errors: Number(m![1]), log: text, before: rows(a), after: rows(b) };
}
const lengthNow = (e: Ent) => lengthOf(e) ?? curvesOf(e).reduce((s, c) => s + curveLen(c), 0);
function compare(d: DocData, r: ReturnType<typeof acad>, ents: Ent[] = d.ents, redraw = true): string[] {
  const bad: string[] = [], a = new Map(r.before.map(x => [x.h.toLowerCase(), x])), b = new Map(r.after.map(x => [x.h.toLowerCase(), x]));
  const check = (what: string, x: number, y: number, rel: number) => { if (!(Math.abs(x - y) <= Math.max(1, Math.abs(y)) * rel)) bad.push(`${what}: AutoCAD ${x}, AxialCad ${y}`); };
  for (const e of ents) {
    if (e.space !== 'Model') continue; const id = e.id.slice(1), x = a.get(id), y = b.get(id), who = `${id} ${e.t}${e.t === 'dim' ? ' ' + e.kind : ''}`; if (!x) { bad.push(`${who} is missing in AutoCAD`); continue; }
    if (['line', 'circle', 'arc', 'ellipse', 'poly', 'spline', 'poly3'].includes(e.t)) check(who + ' length', x.len, e.t === 'poly3' ? e.pts.slice(1).reduce((s, p, i) => s + Math.hypot(...p.map((v, k) => v - e.pts[i][k])), 0) : lengthNow(e), e.t === 'spline' ? 5e-5 : 1e-8);
    if (e.t === 'poly' && e.closed) check(who + ' area', x.area, Math.abs(loopArea(e.pts)), 1e-8); if (e.t === 'hatch') check(who + ' area', x.area, hatchArea(e) as number, 1e-6);
    if (e.t !== 'dim') continue; const st = d.dimStyles.find(s => s.name === e.style)!.fmt, own = plain(dimMText(e, st));
    if (x.value) check(who + ' value', x.value, e.value, 1e-9); if (plain(x.text) !== own) bad.push(`${who} label in the file: ${plain(x.text)} | on screen: ${own}`);
    if (!redraw) continue; if (plain(y!.text) !== own) bad.push(`${who} label redrawn by AutoCAD: ${plain(y!.text)} | AxialCad: ${own}`); if (own && x.th) check(who + ' text height after redraw', y!.th, x.th, 1e-6);
  }
  return bad;
}
/** Labels moved by the redraw: proof that AutoCAD really drew them again. */
const redrawn = (r: ReturnType<typeof acad>) => { const b = new Map(r.after.map(x => [x.h, x])); return r.before.filter(x => /DIMENSION/.test(x.type) && x.at.some((v, i) => Math.abs(v - (b.get(x.h)!.at[i] ?? 0)) > 1e-9)).length; };
const report = (bad: string[], r: { errors: number; log: string }) => { assert.equal(bad.length, 0, `${bad.length} differences\n` + bad.slice(0, 40).join('\n')); assert.equal(r.errors, 0, 'AUDIT:\n' + r.log.slice(r.log.indexOf('AUDIT'), r.log.indexOf('Total errors') + 60)); };
const reopen = (bytes: Uint8Array) => new CadEngine().open(bytes, 'x.dwg');

for (const v of ['AC1015', 'AC1018', 'AC1024', 'AC1027', 'AC1032']) test(`every kind of object written as ${v} measures the same in AutoCAD`, { skip }, () => {
  const e = build(), q: V3[] = [[0, 0, 0], [1000, 900, 0], [2500, 0, 0], [3000, 1500, 0]], fit = (pts: V3[], closed: boolean, id: string): Ent => { const c = fitSpline(pts.map(xy), closed) as any; return { ...base(id), t: 'spline', deg: 3, ctrl: c.ctrl.map((p: number[]) => [p[0], p[1], 0]), knots: c.knots, weights: [], fit: pts, closed }; };
  e.apply([{ k: 'add', e: fit(q, false, 'n101') }, { k: 'add', e: fit(q, true, 'n102') }, { k: 'add', e: { ...base('n103'), t: 'circle', c: [1e6, 2e6, 0], r: 12.345 } }]);
  e.apply([{ k: 'del', id: 'n32' }]); // a lone viewport: AxialCad has no tool that makes one, and AutoCAD takes the first of a sheet for the sheet itself
  assert.ok(samples.length > 30); const out = e.write('dwg', v), d = reopen(out.bytes); const r = acad(`all-${v}.dwg`, out.bytes); report(compare(d, r), r);
});

for (const v of ['AC1015', 'AC1027', 'AC1032']) test(`every kind of object written as DXF ${v} measures the same in AutoCAD`, { skip }, () => {
  const e = build(); e.apply([{ k: 'del', id: 'n32' }]); const out = e.write('dxf', v), d = new CadEngine().open(out.bytes, 'x.dxf'), r = acad(`all-${v}.dxf`, out.bytes); report(compare(d, r), r);
});

// drawings made by AutoCAD hold much more than AxialCad draws itself (styles, dictionaries, settings), all of which has to be valid in every format
for (const src of ['ref.dwg', 'ref2000.dwg', 'splines.dwg', 'ucs.dwg', 'formats.dwg', 'ref.dxf', 'splines.dxf', 'ucs.dxf', 'formats.dxf']) test(`${src}, made by AutoCAD, saved in every format opens there without errors and measures the same`, { skip }, () => {
  const all: string[] = [], bytes = new Uint8Array(fs.readFileSync('acad/fixtures/' + src)), drawn = new CadEngine().open(bytes, src).ents.filter(x => x.space === 'Model');
  for (const [k, v] of [['dwg', 'AC1015'], ['dwg', 'AC1018'], ['dwg', 'AC1024'], ['dwg', 'AC1027'], ['dwg', 'AC1032'], ['dxfb', 'AC1015'], ['dxfb', 'AC1032'], ['dxf', 'AC1015'], ['dxf', 'AC1018'], ['dxf', 'AC1021'], ['dxf', 'AC1024'], ['dxf', 'AC1027'], ['dxf', 'AC1032']] as const) {
    const e = new CadEngine(); e.open(bytes, src); const out = e.write(k, v), ext = k.slice(0, 3), now = new CadEngine().open(out.bytes, 'x.' + ext), name = `${src.replace('.', '-')}-${k}-${v}.${ext}`; let r: ReturnType<typeof acad>;
    if (now.ents.filter(x => x.space === 'Model').length !== drawn.length) all.push(name + ': objects missing');
    try { r = acad(name, out.bytes); } catch (x) { all.push(`${name}: ${(x as Error).message.slice(0, 80)}`); continue; }
    if (r.errors) all.push(`${name}: ${r.errors} audit errors`); all.push(...compare(now, r).slice(0, 8).map(b => name + ': ' + b));
    const was = new Map(drawn.map(x => [x.id, x])); for (const x of now.ents) { const y = was.get(x.id); if (x.t === 'dim' && y?.t === 'dim' && Math.abs(x.value - y.value) > 1e-9 * Math.max(1, y.value)) all.push(`${name}: ${x.id} ${x.kind} was ${y.value}, saved as ${x.value}`); }
  }
  assert.equal(all.length, 0, all.length + ' problems\n' + all.slice(0, 40).join('\n'));
});

test('all label settings, copied to new dimensions, read the same and stay the same when AutoCAD redraws them', { skip }, () => {
  const e = new CadEngine(), d = e.open(new Uint8Array(fs.readFileSync('acad/fixtures/formats.dwg')), 'f.dwg'), dims = d.ents.filter(x => x.t === 'dim') as DimE[];
  e.apply(dims.map((x): Op => ({ k: 'add', e: { ...transformEnt(x, translate(50000, 0)), id: newId() } as Ent }))); const out = e.write('dwg', 'AC1032'), now = reopen(out.bytes); assert.equal(now.ents.filter(x => x.t === 'dim').length, dims.length * 2);
  const r = acad('formats.dwg', out.bytes); report(compare(now, r), r); assert.ok(redrawn(r) > 300, `only ${redrawn(r)} dimensions were redrawn`);
});

test('dimensions dragged, turned and scaled in AxialCad stay right in AutoCAD', { skip }, () => {
  const e = new CadEngine(), d = e.open(new Uint8Array(fs.readFileSync('acad/fixtures/ref.dwg')), 'r.dwg'), ops: Op[] = [];
  d.ents.forEach((x, i) => {
    if (x.t === 'dim') ops.push({ k: 'set', id: x.id, e: i % 3 === 0 ? moveGrip(x, 1, [x.pts[1][0] + 111.25, x.pts[1][1] + 57.5]) : i % 3 === 1 ? transformEnt(x, rotateM(0.4)) : transformEnt(x, scaleM(1.5)) });
    else if (x.t !== 'insert') ops.push({ k: 'set', id: x.id, e: transformEnt(x, i % 2 ? rotateM(0.7) : scaleM(2.5)) });
  });
  e.apply(ops); const out = e.write('dwg', 'AC1032'), now = reopen(out.bytes), r = acad('edited.dwg', out.bytes); report(compare(now, r), r);
});

for (const [fmt, v] of [['dwg', 'AC1032'], ['dwg', 'AC1015'], ['dxf', 'AC1032']] as const) test(`dimensions of turned and flipped coordinate systems, edited and written as ${fmt} ${v}`, { skip }, () => {
  const src = new Uint8Array(fs.readFileSync('acad/fixtures/ucs.dwg')), edits: [string, (x: DimE) => Ent, boolean][] = [
    ['moved', x => transformEnt(x, translate(50, -20)), true], ['turned', x => transformEnt(x, rotateM(0.7)), true], ['mirrored', x => transformEnt(x, mirrorM([0, 0], [3, 1])), true], ['doubled', x => transformEnt(x, scaleM(2)), false],
    ['dragged', x => moveGrip(x, 1, [x.pts[1][0] + 11.25, x.pts[1][1] + 7.5]), false], ['copied', x => ({ ...transformEnt(x, rotateM(-0.4)), id: newId() }), true]];
  for (const [what, f, same] of edits) {
    const e = new CadEngine(), d = e.open(src, 'u.dwg'), dims = d.ents.filter(x => x.t === 'dim') as DimE[], done = dims.map(x => f(x) as DimE);
    if (same) dims.forEach((x, i) => near(done[i].value, x.value, `${what} ${x.kind} ${x.id}`)), dims.forEach((x, i) => assert.equal(dimMText(done[i]), dimMText(x), `${what} ${x.kind} ${x.id}`));
    e.apply(done.map((x, i): Op => what === 'copied' ? { k: 'add', e: x } : { k: 'set', id: dims[i].id, e: x })); const out = e.write(fmt, v), now = new CadEngine().open(out.bytes, 'x.' + fmt), r = acad(`ucs-${what}-${v}.${fmt}`, out.bytes);
    const bad = compare(now, r); report(bad.map(b => what + ': ' + b), r); assert.ok(redrawn(r) > 20, `${what}: only ${redrawn(r)} redrawn`);
  }
});

test('a whole drawing mirrored and moved far from the origin stays right in AutoCAD', { skip }, () => {
  const e = new CadEngine(), d = e.open(new Uint8Array(fs.readFileSync('acad/fixtures/ref.dwg')), 'r.dwg');
  e.apply(d.ents.map((x): Op => ({ k: 'set', id: x.id, e: transformEnt(transformEnt(x, mirrorM([0, 0], [3, 1])), translate(4.5e5, 4.1e6)) }))); const out = e.write('dwg', 'AC1032'), now = reopen(out.bytes), r = acad('mirrored.dwg', out.bytes); report(compare(now, r), r);
});
