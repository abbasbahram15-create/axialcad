import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { DocData, Ent, Op, WriteFormat } from '../src/contracts';
import { CadEngine } from '../src/cad/engine';

const FIX = process.env.FIXTURES!;
const ROOT = path.resolve(FIX, '..', '..', '..');
const PY = path.join(ROOT, 'tooling', '.qa', 'Scripts', 'python.exe');
const load = (p: string) => new Uint8Array(fs.readFileSync(p));
const open = (bytes: Uint8Array, name: string) => {
  const engine = new CadEngine();
  return { engine, data: engine.open(bytes, name) };
};
import { HALF, base, text, dim, samples, setup, build } from './samples';

const IGNORE = new Set(['id', 'block', 'value', 'arrow', 'src']);
function close(want: any, got: any, at: string, ent?: any): void {
  if (typeof want === 'number') {
    assert.ok(typeof got === 'number' && Math.abs(want - got) <= 1e-6 * Math.max(1, Math.abs(want)), `${at}: expected ${want}, got ${got}`);
  } else if (want && typeof want === 'object') {
    assert.ok(got && typeof got === 'object', `${at}: missing (${JSON.stringify(want)})`);
    if ('length' in want) {
      assert.equal(got.length, want.length, `${at}: length ${JSON.stringify(got)}`);
      for (let i = 0; i < want.length; i++) close(want[i], got[i], `${at}[${i}]`);
    } else {
      for (const k of Object.keys(want)) {
        if (IGNORE.has(k) && !(k === 'block' && want.t === 'insert')) continue;
        if (want.t === 'mesh' && k === 'src') continue;
        close(want[k], got[k], `${at}.${k}`);
      }
    }
  } else assert.equal(got, want, at);
}

test('room-mm.dwg: four walls and a 5000 diagonal', () => {
  const { data } = open(load(path.join(ROOT, 'tooling', 'room-mm.dwg')), 'room-mm.dwg');
  const lines = data.ents.filter(e => e.t === 'line') as Extract<Ent, { t: 'line' }>[];
  assert.equal(data.format, 'dwg');
  assert.equal(lines.length, 5);
  const lengths = lines.map(l => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1])).sort((a, b) => a - b);
  close([3000, 3000, 4000, 4000, 5000], lengths, 'lengths');
});

const targets: [WriteFormat, string][] = [['dwg', 'AC1032'], ['dwg', 'AC1015'], ['dxf', 'AC1032']];
for (const [format, version] of targets) {
  test(`every writable type round-trips through ${format} ${version}`, async t => {
    const out = build().write(format, version);
    const { data } = open(out.bytes, `x.${format}`);
    if (out.warnings.length) t.diagnostic(`warnings: ${out.warnings.join(' | ')}`);
    assert.equal(data.version, version);
    assert.equal(data.layers.find(l => l.name === 'WALLS')?.color, 3);
    assert.equal(data.blocks.find(b => b.name === 'B1')?.ents.length, 1);
    const queue = new Map<string, Ent[]>();
    for (const e of data.ents) (queue.get(e.t) ?? queue.set(e.t, []).get(e.t)!).push(e);
    // DXF cannot hold these two; they are replaced by look-alikes and a warning says so
    const replaced = format === 'dwg' ? [] : ['n22', 'n24'];
    if (format !== 'dwg') {
      assert.ok(out.warnings.some(w => /arc length/.test(w)) && out.warnings.some(w => /multileaders/.test(w)), out.warnings.join());
      assert.ok(data.ents.some(e => e.t === 'mtext' && e.s === 'note'), 'multileader text kept');
    }
    for (const want of samples.filter(e => !replaced.includes(e.id))) {
      await t.test(`${want.id} ${want.t}${'kind' in want ? ' ' + want.kind : ''}`, () => {
        const got = queue.get(want.t)?.shift();
        assert.ok(got, `no ${want.t} left in the reopened file (${data.ents.map(e => e.t).join()})`);
        // radius/diameter text point and dimension pictures are checked separately
        close(want, got, want.t);
        if (got.t === 'dim') {
          const blk = data.blocks.find(b => b.name === got.block);
          assert.ok(blk && blk.ents.length >= 2, `dimension picture block "${got.block}"`);
          assert.ok(got.value > 0, 'measured value');
        }
      });
    }
  });
}

test('edit, move, delete and undo-delete on a reopened file', () => {
  const bytes = build().write('dwg', 'AC1032').bytes;
  const { engine, data } = open(bytes, 'x.dwg');
  const before = JSON.stringify(data.ents);
  const line = data.ents.find(e => e.t === 'line')!;
  const hatch = data.ents.find(e => e.t === 'hatch')!;
  const insert = data.ents.find(e => e.t === 'insert')!;
  const poly = data.ents.find(e => e.t === 'poly')!;
  assert.ok(line.t === 'line' && insert.t === 'insert' && poly.t === 'poly' && hatch.t === 'hatch');
  engine.apply([
    { k: 'set', id: line.id, e: { ...line, b: [1, 1, 0], color: 5, layer: 'NEW' } },
    { k: 'set', id: poly.id, e: { ...poly, pts: [[0, 0, 0], [9, 0, 0]], closed: false } },
    { k: 'set', id: insert.id, e: { ...insert, p: [200, 100, 0], attribs: insert.attribs.map(a => ({ ...a, text: { ...a.text, p: [a.text.p[0] + 100, a.text.p[1], 0] } })) } },
    { k: 'del', id: hatch.id },
  ]);
  let now = engine.data();
  assert.equal(now.ents.find(e => e.id === hatch.id), undefined);
  const movedInsert = now.ents.find(e => e.id === insert.id);
  assert.ok(movedInsert?.t === 'insert' && movedInsert.attribs[0].text.s === 'door');
  const reread = open(engine.write('dwg').bytes, 'y.dwg').data;
  const l2 = reread.ents.find(e => e.t === 'line')!;
  assert.ok(l2.t === 'line');
  close([1, 1, 0], l2.b, 'edited end');
  assert.equal(l2.layer, 'NEW');
  assert.equal(reread.ents.filter(e => e.t === 'hatch').length, 1);

  engine.apply([
    { k: 'add', e: hatch },
    { k: 'set', id: line.id, e: line },
    { k: 'set', id: poly.id, e: poly },
    { k: 'set', id: insert.id, e: insert },
  ]);
  now = engine.data();
  assert.equal(JSON.stringify(now.ents), before, 'undo restores the same entities in the same order');
});

test('journal replay gives the same drawing', () => {
  const bytes = build().write('dwg', 'AC1032').bytes;
  const copy = bytes.slice();
  const first = open(bytes, 'x.dwg').data;
  const line = first.ents.find(e => e.t === 'line') as Extract<Ent, { t: 'line' }>;
  const ops: Op[] = [
    { k: 'add', e: { ...line, id: 'n100', a: [5, 5, 0] } },
    { k: 'add', e: dim('n101', 'linear', [[0, 0, 0], [10, 0, 0], [0, 4, 0]]) },
    { k: 'del', id: line.id },
    { k: 'add', e: line },
    { k: 'hdr', units: 6, ltscale: 2, curLayer: 'WALLS' },
    { k: 'lt+', lt: { name: 'DASHY', desc: 'd', dashes: [5, -2] } },
    { k: 'view+', v: { name: 'V1', c: [1, 2, 0], h: 10, w: 20, twist: 0, paper: false } },
  ];
  const run = () => {
    const { engine } = open(bytes, 'x.dwg');
    engine.apply(ops);
    return engine.data();
  };
  const a = run();
  assert.deepEqual(run(), a);
  assert.deepEqual(bytes, copy, 'input bytes untouched');
  assert.equal(a.units, 6);
  assert.equal(a.current.layer, 'WALLS');
  assert.equal(a.views[0]?.name, 'V1');
});

test('moving an entity inside a tilted or mirrored plane keeps it intact', () => {
  const { engine, data } = open(build().write('dxf', 'AC1032').bytes, 'x.dxf');
  const arc = data.ents.filter(e => e.t === 'arc').find(e => e.flip)!;
  assert.ok(arc.t === 'arc');
  engine.apply([{ k: 'set', id: arc.id, e: { ...arc, c: [arc.c[0] + 5, arc.c[1] + 6, arc.c[2]] } }]);
  const got = engine.data().ents.find(e => e.id === arc.id);
  close({ ...arc, c: [arc.c[0] + 5, arc.c[1] + 6, 0] }, got, 'moved mirrored arc');
});

test('every version on offer reads back complete, or says what was lost', () => {
  for (const [format, version] of [['dwg', 'AC1015'], ['dwg', 'AC1018'], ['dwg', 'AC1024'], ['dwg', 'AC1027'], ['dwg', 'AC1032'], ['dxf', 'AC1015'], ['dxf', 'AC1018'], ['dxf', 'AC1021'], ['dxf', 'AC1032'], ['dxfb', 'AC1015'], ['dxfb', 'AC1032']] as [WriteFormat, string][]) {
    const r = build().write(format, version);
    assert.ok(r.reopened.ents === r.reopened.expected || r.warnings.some(w => /did not survive|could not|converted/i.test(w)), `${format} ${version}: ${r.reopened.ents} of ${r.reopened.expected}, ${r.warnings.join(' | ')}`);
  }
});

test('Arabic, Kurdish and special characters survive in every version', () => {
  const text = 'ژووری نووستن مخطط ∅80 m² 5^2 a^ b';
  for (const [format, version] of [['dwg', 'AC1015'], ['dwg', 'AC1018'], ['dwg', 'AC1032'], ['dxf', 'AC1015'], ['dxf', 'AC1018'], ['dxf', 'AC1032'], ['dxfb', 'AC1015'], ['dxfb', 'AC1018'], ['dxfb', 'AC1032']] as [WriteFormat, string][]) {
    const engine = build(), one = engine.data().ents.find(e => e.t === 'text')!; assert.ok(one.t === 'text');
    engine.apply([{ k: 'set', id: one.id, e: { ...one, s: text } }]); const out = engine.write(format, version);
    assert.ok(open(out.bytes, 'x').data.ents.some(e => e.t === 'text' && e.s === text), `${format} ${version}: ${out.warnings.join(' | ')}`);
  }
});

test('versions before AutoCAD 2000 are not written; such a drawing is saved as 2000 with a warning', () => {
  for (const [format, version] of [['dxf', 'AC1009'], ['dxf', 'AC1014'], ['dwg', 'AC1014'], ['dwg', 'AC1012']] as [WriteFormat, string][]) assert.throws(() => build().write(format, version), /not supported/);
  const { engine } = open(load(path.join(FIX, 'r12.dxf')), 'r12.dxf'), out = engine.write('dxf');
  assert.match(new TextDecoder().decode(out.bytes.slice(0, 2000)), /AC1015/);
  assert.ok(out.warnings.some(w => /AC1009.*AC1015/.test(w)), out.warnings.join('\n'));
});

test('malformed input is rejected with a message', () => {
  const room = load(path.join(ROOT, 'tooling', 'room-mm.dwg'));
  const dxf = load(path.join(FIX, 'plan-mm.dxf'));
  let seed = 7;
  const random = Uint8Array.from({ length: 5000 }, () => (seed = (seed * 48271) % 2147483647) & 255);
  const cases: [string, Uint8Array][] = [
    ['empty', new Uint8Array(0)],
    ['random', random],
    ['random-dwg', Uint8Array.from([...new TextEncoder().encode('AC1032'), ...random])],
    ['text', new TextEncoder().encode('just some notes\nnot a drawing\n')],
    ['cut-dxf', dxf.slice(0, dxf.length >> 1)],
    ...[64, 600, room.length >> 2, room.length >> 1, (room.length * 3) >> 2].map((n): [string, Uint8Array] => [`cut-dwg-${n}`, room.slice(0, n)]),
  ];
  for (const f of fs.readdirSync(path.join(FIX, 'malformed'))) {
    if (!/badgroup|nan-coords/.test(f)) cases.push([f, load(path.join(FIX, 'malformed', f))]);
  }
  for (const [name, bytes] of cases) {
    assert.throws(() => open(bytes, name), (e: Error) => e instanceof Error && e.message.length > 10, name);
  }
  for (const f of ['badgroup.dxf', 'nan-coords.dxf']) {
    try {
      const { data } = open(load(path.join(FIX, 'malformed', f)), f);
      JSON.stringify(data);
    } catch (e) {
      assert.ok((e as Error).message.length > 10);
    }
  }
});

test('fixtures open, save as DWG and DXF, and reopen', t => {
  for (const f of fs.readdirSync(FIX).filter(n => /\.(dxf|dwg)$/i.test(n) && n !== 'big.dxf')) {
    const { engine, data } = open(load(path.join(FIX, f)), f);
    assert.ok(data.ents.length + data.blocks.length > 0, f);
    const summary = [`${f}: ${data.ents.length} ents, other=${JSON.stringify(data.report.unsupported)}, lost=${JSON.stringify(data.report.lost)}`];
    for (const format of ['dwg', 'dxf'] as WriteFormat[]) {
      const out = engine.write(format);
      open(out.bytes, `${f}.${format}`);
      summary.push(`${format} ${out.reopened.ents}/${out.reopened.expected} ${out.warnings.join(' | ').slice(0, 400)}`);
    }
    t.diagnostic(summary.join(' ;; '));
  }
});

test('100k-scale drawing opens in seconds', t => {
  const file = path.join(FIX, 'big.dxf');
  if (!fs.existsSync(file)) return t.skip('no big fixture');
  let at = Date.now();
  const { engine, data } = open(load(file), 'big.dxf');
  t.diagnostic(`big.dxf: ${data.ents.length} entities, open ${Date.now() - at} ms`);
  const many: Op[] = Array.from({ length: 100_000 }, (_v, i) => ({ k: 'add', e: { ...base('n' + i), t: 'line', a: [i, 0, 0], b: [i, 1, 0] } }));
  at = Date.now();
  engine.apply(many);
  t.diagnostic(`add 100k lines ${Date.now() - at} ms`);
  at = Date.now();
  const out = engine.write('dwg', 'AC1032');
  t.diagnostic(`write+verify dwg ${out.reopened.ents} entities ${Date.now() - at} ms, ${out.bytes.length} bytes`);
  at = Date.now();
  const re = open(out.bytes, 'big.dwg').data;
  const ms = Date.now() - at;
  t.diagnostic(`open ${re.ents.length} from dwg ${ms} ms`);
  assert.equal(re.ents.length, data.ents.length + 100_000);
  assert.ok(ms < 30_000);
});

test('ezdxf reads our DXF without audit errors', t => {
  if (!fs.existsSync(PY)) return t.skip('no python');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axcad-'));
  const script = path.resolve(FIX, '..', 'cad_ezdxf.py');
  try {
    const check = (engine: CadEngine, name: string, version = 'AC1032') => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, engine.write('dxf', version).bytes);
      const r = JSON.parse(execFileSync(PY, ['-I', script, file], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }));
      t.diagnostic(`${name}: ${JSON.stringify(r.counts)} fixes=${r.fixes.length} ${r.fixes.slice(0, 4).join(' | ')}`);
      assert.deepEqual(r.errors, [], name);
      return r;
    };
    const r = check(build(), 'all.dxf');
    close([[0, 0, 0], [4000, 3000, 0]], r.lines[0], 'line');
    close([10, 20, 0], r.circles[0][0], 'circle');
    close([10, 20, 0], r.arcs[0][0], 'arc center');
    // mirrored arc: WCS end points must match the angles given in the drawing model
    const mirrored = r.arcs.find((a: any) => a[4][2] < 0);
    close([10, 20, 0], mirrored[0], 'mirrored center');
    const ends = [mirrored[5], mirrored[6]].map((p: number[]) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).sort();
    const want = [0.5, 2.5].map(a => `${(10 + 5 * Math.cos(a)).toFixed(5)},${(20 + 5 * Math.sin(a)).toFixed(5)}`).sort();
    assert.deepEqual(ends, want);
    assert.ok(r.texts.includes('héllo Ω غرفة'), r.texts.join());
    assert.ok(r.dimblocks.every((d: any) => d[1] >= 2), JSON.stringify(r.dimblocks));
    check(open(load(path.join(ROOT, 'tooling', 'room-mm.dwg')), 'room-mm.dwg').engine, 'room.dxf');
    check(open(load(path.join(FIX, 'plan-mm.dxf')), 'plan-mm.dxf').engine, 'plan.dxf');
    check(build(), 'all2000.dxf', 'AC1015');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('client and worker: open, apply, write, readable errors, crash rejects', async () => {
  const g = globalThis as any;
  const scope: any = { postMessage: null, onmessage: null };
  g.self = scope;
  await import('../src/cad/worker');
  let live: any;
  class FakeWorker {
    onmessage: any = null;
    onerror: any = null;
    onmessageerror: any = null;
    hang = false;
    constructor() { live = this; scope.postMessage = (m: any) => queueMicrotask(() => this.onmessage({ data: structuredClone(m) })); }
    postMessage(m: any, transfer: ArrayBuffer[]) {
      const data = structuredClone(m, { transfer });
      if (!this.hang) queueMicrotask(() => scope.onmessage({ data }));
    }
    terminate() {}
  }
  g.Worker = FakeWorker;
  g.document = { baseURI: 'file:///app/index.html' };
  const { createCadClient } = await import('../src/cad/client');
  const client = createCadClient();
  const bytes = load(path.join(ROOT, 'tooling', 'room-mm.dwg'));
  const length = bytes.length;
  const steps: string[] = [];
  const data: DocData = await client.open(bytes, 'room-mm.dwg', m => steps.push(m));
  assert.equal(data.ents.length, 5);
  assert.equal(bytes.length, length, 'caller buffer is not transferred');
  assert.ok(steps.length > 0);
  await client.apply([{ k: 'del', id: data.ents[0].id }]);
  assert.equal((await client.write('dxf')).reopened.ents, 4);
  await assert.rejects(client.apply([{ k: 'del', id: 'nope' }]), /not found/);
  await assert.rejects(client.open(new TextEncoder().encode('hello'), 'a.txt'), /not a DWG or DXF/);
  live.hang = true;
  const waiting = client.write('dwg');
  live.onerror({});
  await assert.rejects(waiting, /stopped unexpectedly/);
  await assert.rejects(client.apply([]), /No drawing/);
  client.dispose();
});
