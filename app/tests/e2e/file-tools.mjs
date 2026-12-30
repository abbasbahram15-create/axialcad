// File tools in the real app: versions, export, PDF, PNG, info, settings, help, compare. Run after `node app/build.mjs --dev`.
// Usage: node app/tests/e2e/file-tools.mjs [outDir]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { serve, launch, page, open, run, tapW, fixture, shot as capture } from './harness.mjs';

// sheets slide in, so wait before looking
const shot = async (p, name) => { await p.waitForTimeout(450); await capture(p, name); };

const out = process.argv[2] ?? path.join(os.tmpdir(), 'axial-file-tools');
fs.mkdirSync(out, { recursive: true });
const server = await serve(), browser = await launch(), p = await page(browser, server.url);
const press = (name) => p.locator('.sheet-actions button', { hasText: name }).last().click();
const title = (s) => p.locator('.sheet-title', { hasText: s }).waitFor({ timeout: 90000 });
const count = () => p.evaluate(() => window.__ed.doc.ents.size);
const closeSheets = async () => { while (await p.locator('.sheet-head button').count()) await p.locator('.sheet-head button').last().click(); };
async function saved(label = 'Save') {
  const [d] = await Promise.all([p.waitForEvent('download'), press(label)]);
  const file = path.join(out, d.suggestedFilename()); await d.saveAs(file); return { file, name: d.suggestedFilename(), bytes: fs.readFileSync(file) };
}
const addLine = (x) => p.evaluate(x => { const ed = window.__ed; ed.addEnts('Line', [{ ...ed.newBase(), t: 'line', a: [x, 0, 0], b: [x + 900, 700, 0] }]); }, x);
const reopened = () => p.waitForFunction(() => window.__ed && !window.__ed.old && document.querySelector('.ed'), null, { timeout: 60000 }).then(() => p.waitForTimeout(600));

try {
  await open(p, fixture('plan-mm.dxf'));
  const original = await count();

  // versions
  await addLine(0);
  await run(p, 'save'); await title('Save version'); await p.locator('.sheet .input').fill('One line'); await press('Save version');
  await addLine(2000);
  await run(p, 'history'); await title('Version history');
  await shot(p, 'file-history');
  await p.locator('.ed-item-main', { hasText: 'One line' }).click(); await title('Saved version');
  await p.evaluate(() => { window.__ed.old = true; });
  await press('Restore'); await reopened();
  assert.equal(await count(), original + 1, 'restore brings back the saved version');
  await run(p, 'history'); await title('Version history');
  assert.ok(await p.locator('.ed-item-main', { hasText: 'Before restore' }).count(), 'state before restore is kept');
  await p.locator('.ed-item-main', { hasText: 'Original file' }).click(); await title('Original file');
  await p.evaluate(() => { window.__ed.old = true; });
  await press('Restore'); await reopened();
  assert.equal(await count(), original, 'original has no changes');
  console.log('ok versions');

  // export
  await addLine(0);
  for (const [format, ext] of [['DXF', 'dxf'], ['DWG', 'dwg']]) {
    await run(p, 'export'); await title('Export copy');
    await p.locator('.sheet .seg', { hasText: format }).click();
    if (format === 'DXF') await shot(p, 'file-export');
    await press('Create copy'); await title('Copy is ready');
    const text = await p.locator('.sheet-body').innerText();
    await shot(p, 'file-export-' + ext);
    const f = await saved();
    console.log('export', f.name, f.bytes.length, JSON.stringify(text.replace(/\n+/g, ' | ')));
    assert.equal(f.name, `plan-mm-edited.${ext}`);
    await closeSheets();
  }

  // PDF: defaults, then a window at a scale that does not fit
  await run(p, 'pdf'); await title('PDF');
  await shot(p, 'file-pdf-options');
  await press('Create PDF'); await title('PDF is ready');
  let f = await saved(); assert.equal(f.bytes.subarray(0, 4).toString(), '%PDF'); console.log('pdf', f.name, f.bytes.length);
  fs.copyFileSync(f.file, path.join(out, 'plan.pdf'));
  await closeSheets();
  await run(p, 'pdf'); await title('PDF');
  await p.locator('.sheet .seg', { hasText: 'Scale 1:N' }).click();
  await p.locator('.sheet input[inputmode=decimal]').fill('5');
  const warn = await p.locator('.sheet .note[role=status]').innerText(); assert.match(warn, /cut off/); console.log('scale note:', warn);
  await shot(p, 'file-pdf-scale');
  await closeSheets();

  // PNG
  await run(p, 'png'); await title('PNG');
  await p.locator('.sheet .seg', { hasText: '2048' }).click();
  await press('Create PNG'); await title('PNG is ready');
  f = await saved(); const w = f.bytes.readUInt32BE(16), h = f.bytes.readUInt32BE(20);
  assert.equal(Math.max(w, h), 2048); console.log('png', w, h, f.bytes.length);
  await closeSheets();

  // info, settings, help
  await run(p, 'info'); await title('File info'); await shot(p, 'file-info'); await closeSheets();
  await run(p, 'settings'); await title('Drawing settings');
  await p.locator('.sheet select').first().selectOption('6');
  assert.deepEqual(await p.evaluate(() => [window.__ed.doc.units, window.__ed.fmt.units]), [6, 6]);
  await shot(p, 'file-settings'); await closeSheets();
  await p.evaluate(() => window.__ed.undo());
  assert.deepEqual(await p.evaluate(() => [window.__ed.doc.units, window.__ed.fmt.units]), [4, 4]);
  await run(p, 'help'); await title('Help');
  await p.locator('.sheet input[type=search]').fill('crosshair');
  assert.equal(await p.locator('.sheet .ed-help:visible').count(), 1);
  await shot(p, 'file-help'); await closeSheets();
  console.log('ok info, settings, help');

  // compare: move and erase something, then compare with the untouched fixture
  const changes = await p.evaluate(() => {
    const ed = window.__ed, lines = [...ed.doc.ents.values()].filter(e => e.t === 'line' && e.space === 'Model');
    ed.commit('change', [{ k: 'del', id: lines[0].id }]);
    ed.addEnts('Circle', [{ ...ed.newBase(), t: 'circle', c: [1500, 1500, 0], r: 400 }]);
    return lines.length;
  });
  assert.ok(changes > 0);
  await run(p, 'overlay'); await title('Compare with');
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.menu-item', { hasText: 'A file from this device' }).click()]);
  await chooser.setFiles(fixture('plan-mm.dxf'));
  await p.locator('.ed-compare').waitFor({ timeout: 60000 }); await p.waitForTimeout(600);
  const legend = await p.locator('.ed-compare').innerText(); console.log('compare:', JSON.stringify(legend.replace(/\n+/g, ' | ')));
  assert.match(legend, /Only here \(2\)/); assert.match(legend, /Only in other \(1\)/);
  await shot(p, 'file-compare');
  await p.locator('.ed-compare button', { hasText: 'Changes' }).click(); await title('Changes');
  await p.locator('.ed-item-main').first().click(); await p.waitForTimeout(500);
  assert.equal(await p.locator('.sheet').count(), 0);
  await shot(p, 'file-compare-zoom');
  const small = await p.evaluate(() => [...document.querySelectorAll('.ed-compare button')].filter(b => b.getBoundingClientRect().height < 43.5).length);
  assert.equal(small, 0, 'legend touch targets');
  // align: two taps on snap points 1000 units apart move the other drawing by exactly that
  await p.evaluate(() => window.__ed.fit()); await p.waitForTimeout(500);
  await p.locator('.ed-compare button', { hasText: 'Align' }).click(); await p.waitForTimeout(200);
  await tapW(p, [5000, 0]); await p.waitForTimeout(200); await tapW(p, [4000, 0]);
  await p.locator('.ed-compare button', { hasText: 'Reset alignment' }).waitFor();
  console.log('aligned:', JSON.stringify((await p.locator('.ed-compare').innerText()).replace(/\n+/g, ' | ')));
  await p.locator('.ed-compare button', { hasText: 'Reset alignment' }).click();
  assert.match(await p.locator('.ed-compare').innerText(), /Same \(18\)/);
  await p.locator('.ed-compare button', { hasText: 'End compare' }).click();
  assert.equal(await p.locator('.ed-compare').count(), 0);
  assert.equal(await p.evaluate(() => window.__ed.scene.opts.tint ?? null), null);
  console.log('ok compare');

  // share falls back to saving where the browser cannot share
  await run(p, 'share'); await title('Share');
  const [d] = await Promise.all([p.waitForEvent('download').catch(() => null), p.locator('.menu-item', { hasText: 'Original file' }).click()]);
  console.log('share original:', d?.suggestedFilename() ?? 'native share');

  // a large drawing: the interface keeps running while the PDF is made
  const big = await page(browser, server.url);
  await open(big, fixture('big.dxf'));
  await run(big, 'pdf'); await big.locator('.sheet-title', { hasText: 'PDF' }).waitFor();
  await big.evaluate(() => { window.gaps = 0; let last = performance.now(); const tick = () => { const now = performance.now(); window.gaps = Math.max(window.gaps, now - last); last = now; setTimeout(tick, 16); }; tick(); });
  const t0 = Date.now();
  await big.locator('.sheet-actions button', { hasText: 'Create PDF' }).click();
  await big.locator('.sheet-title', { hasText: 'PDF is ready' }).waitFor({ timeout: 180000 });
  const ms = Date.now() - t0, gap = await big.evaluate(() => Math.round(window.gaps));
  const [bd] = await Promise.all([big.waitForEvent('download'), big.locator('.sheet-actions button', { hasText: 'Save' }).click()]);
  await bd.saveAs(path.join(out, 'big.pdf'));
  console.log('big pdf', fs.statSync(path.join(out, 'big.pdf')).size, 'bytes,', ms, 'ms, longest stall', gap, 'ms');

  // text in scripts Helvetica cannot write
  const ar = await page(browser, server.url);
  await open(ar, fixture('arabic.dxf'));
  await run(ar, 'pdf'); await ar.locator('.sheet-title', { hasText: 'PDF' }).waitFor();
  await ar.locator('.sheet-actions button', { hasText: 'Create PDF' }).click();
  await ar.locator('.sheet-title', { hasText: 'PDF is ready' }).waitFor({ timeout: 60000 });
  const [ad] = await Promise.all([ar.waitForEvent('download'), ar.locator('.sheet-actions button', { hasText: 'Save' }).click()]);
  await ad.saveAs(path.join(out, 'arabic.pdf'));
  console.log('arabic pdf', fs.statSync(path.join(out, 'arabic.pdf')).size);

  const errors = [p, big, ar].flatMap(x => x.errors);
  console.log(errors.length ? 'page errors:\n' + errors.join('\n') : 'no page errors');
} catch (e) {
  await shot(p, 'file-failure'); console.log(p.errors.join('\n')); throw e;
} finally {
  await browser.close(); server.close();
}
