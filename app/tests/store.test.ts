// The store needs IndexedDB, so this test bundles it and runs it in the installed Chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const app = path.join(process.env.FIXTURES!, '..', '..');
const nm = path.join(app, '..', 'tooling', 'node_modules');
const need = createRequire(path.join(nm, 'x.js'));

test('store: files, journal, versions, folders, backup', { timeout: 120_000 }, async () => {
  const built = await need('esbuild').build({
    stdin: { contents: "import { store } from './src/lib/store'; window.store = store;", resolveDir: app, loader: 'ts' },
    bundle: true, write: false, format: 'iife', nodePaths: [nm],
  });
  const browser = await need('playwright').chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    await page.route('http://localhost/**', (r: any) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>t</title>' }));
    await page.goto('http://localhost/');
    // run.mjs bundles with keepNames, which leaves __name calls in the function sent to the page.
    await page.addScriptTag({ content: 'window.__name = f => f;' + built.outputFiles[0].text });
    const r = await page.evaluate(async () => {
      const s = (window as any).store;
      await s.init();
      const tx = (label: string) => ({ label, at: 1, ops: [{ k: 'add', e: { t: 'mesh', verts: new Float64Array([1, 2, NaN]) } }], inv: [] });
      const throws = async (p: Promise<unknown>) => p.then(() => '', (e: Error) => e.message);
      const out: Record<string, unknown> = {};

      const source = new Uint8Array([9, 1, 2, 3, 4, 9]).subarray(1, 5);
      await s.putFolder({ id: 'f1', name: 'Site', parent: null });
      await s.putFolder({ id: 'f2', name: 'Level 1', parent: 'f1' });
      const a = await s.create('plan.DWG', source, { folder: 'f2' });
      source[0] = 77;
      out.meta = [a.ext, a.kind, a.size];
      out.bytes = Array.from(await s.bytes(a.id));
      const model = await s.create('part.step', new Uint8Array([1]));
      out.model = model.kind;

      await s.appendTx(a.id, 0, tx('one'));
      await s.appendTx(a.id, 1, tx('two'));
      await s.appendTx(a.id, 2, tx('three'));
      await s.setHead(a.id, 1);
      await s.appendTx(a.id, 1, tx('branch'));
      const j = await s.journal(a.id);
      out.journal = [j.head, j.txs.map((t: any) => t.label)];
      out.gap = !!(await throws(s.appendTx(a.id, 9, tx('gap'))));
      out.orphan = !!(await throws(s.appendTx('nope', 0, tx('x'))));
      out.orphanRolledBack = (await s.journal('nope')).txs.length;
      // A value that cannot be cloned fails mid-transaction: the truncation before it must roll back too.
      out.bad = !!(await throws(s.appendTx(a.id, 0, { label: 'bad', fn: () => 1 })));
      out.afterBad = (await s.journal(a.id)).txs.length;

      await s.addVersion(a.id, 'v1', false, [tx('one')]);
      const blob = await s.putBlob(new Blob(['note'], { type: 'audio/webm' }));
      await s.putMarkup({ id: 'm1', file: a.id, kind: 'audio', blob, pts: [] });
      await s.putMeasure({ id: 'd1', file: a.id, value: 5 });
      await s.addFont('My.ttf', new Blob([new Uint8Array([0, 1])]));
      await s.setKv('k', { n: 1 });

      const copy = await s.duplicate(a.id);
      const cm = (await s.markups(copy.id))[0];
      out.copy = [copy.name, (await s.journal(copy.id)).txs.length, (await s.versions(copy.id)).length, cm.id !== 'm1', cm.blob !== blob, await (await s.getBlob(cm.blob)).text()];
      await s.remove(copy.id);
      out.removed = [await s.get(copy.id) === undefined, (await s.journal(copy.id)).txs.length, (await s.markups(copy.id)).length, await s.getBlob(cm.blob) === undefined, !!(await s.getBlob(blob))];

      const zip = await s.exportBackup();
      // Import over the same data: nothing is overwritten.
      out.imported = await s.importBackup(zip);
      const list = await s.list();
      out.afterImport = [list.length, new Set(list.map((f: any) => f.id)).size, (await s.folders()).length, (await s.fonts()).length];
      const dup = list.find((f: any) => f.id !== a.id && f.name === 'plan.DWG');
      const dj = await s.journal(dup.id);
      const v = dj.txs[0].ops[0].e.verts;
      out.restored = [dj.head, v instanceof Float64Array, Number.isNaN(v[2]), Array.from(await s.bytes(dup.id)), (await s.versions(dup.id)).length, (await s.measures(dup.id)).length, (await s.markups(dup.id)).length];
      out.broken = await throws(s.importBackup(new Uint8Array([1, 2, 3])));
      out.stillSame = (await s.list()).length;

      await s.removeFolder('f1'); // contents move up, nothing is deleted
      const f = await s.folders();
      out.folderUp = [f.length, f[0].parent, (await s.get(a.id)).folder];

      // A clean database gets the same ids back from a partial export.
      const part = await s.exportBackup([a.id]);
      for (const x of await s.list()) await s.remove(x.id);
      await s.removeFolder('f2');
      out.partial = [await s.importBackup(part), (await s.get(a.id))?.folder, (await s.folders()).map((x: any) => x.name), await s.kv('k', null)];
      return out;
    });

    assert.deepEqual(r.meta, ['dwg', 'cad', 4]);
    assert.deepEqual(r.bytes, [1, 2, 3, 4], 'stored bytes are a private copy');
    assert.equal(r.model, 'model');
    assert.deepEqual(r.journal, [2, ['one', 'branch']]);
    assert.ok(r.gap && r.orphan && r.bad);
    assert.equal(r.orphanRolledBack, 0);
    assert.equal(r.afterBad, 2);
    assert.deepEqual(r.copy, ['plan copy.DWG', 2, 1, true, true, 'note']);
    assert.deepEqual(r.removed, [true, 0, 0, true, true]);
    assert.equal(r.imported, 2);
    assert.deepEqual(r.afterImport, [4, 4, 2, 1]);
    assert.deepEqual(r.restored, [2, true, true, [1, 2, 3, 4], 1, 1, 1]);
    assert.match(r.broken as string, /Nothing was imported/);
    assert.equal(r.stillSame, 4);
    assert.deepEqual(r.folderUp, [1, null, 'f2']);
    assert.deepEqual(r.partial, [1, 'f2', ['Level 1'], { n: 1 }]);
  } finally {
    await browser.close();
  }
});
