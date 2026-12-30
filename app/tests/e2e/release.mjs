// The brief's reference drawing from start to finish: units, 5 m, 12 m2, a site note, PDF, PNG, DXF and DWG copies. Files go to argv[2] for independent checks.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict';
import { serve, launch, page, open, run, type, tapW, at, fixture, shot, root } from './harness.mjs';
const out = process.argv[2] ?? path.join(os.tmpdir(), 'axial-release'); fs.mkdirSync(out, { recursive: true });
const S = await serve(), B = await launch(), p = await page(B, S.url), room = path.join(root, '..', 'tooling', 'room-mm.dwg'), before = fs.readFileSync(room);
const E = (f, a) => p.evaluate(f, a), title = s => p.locator('.sheet-title', { hasText: s }).waitFor({ timeout: 60000 }), closeSheets = async () => { while (await p.locator('.sheet-head button').count()) { await p.locator('.sheet-head button').last().click(); await p.waitForTimeout(60); } };
const press = n => p.locator('.sheet-actions button', { hasText: n }).last().click();
async function saved(name) { const [d] = await Promise.all([p.waitForEvent('download'), press('Save')]); const f = path.join(out, name); await d.saveAs(f); await closeSheets(); return fs.readFileSync(f); }
try {
  await open(p, room); assert.match(await p.locator('.toast').last().innerText(), /does not say its units/); console.log('ok   unitless file asks for units');
  await p.locator('.toast button', { hasText: 'Set units' }).click(); await title('Drawing settings'); await p.locator('.sheet select').first().selectOption('4'); await closeSheets(); assert.deepEqual(await E(() => [window.__ed.doc.units, window.__ed.fmt.units]), [4, 4]);
  await run(p, 'ms-dist'); await tapW(p, [0, 0]); await tapW(p, [4000, 3000]); await p.waitForTimeout(150); await E(() => window.__ed.cancel());
  await run(p, 'ms-area'); for (const q of [[0, 0], [4000, 0], [4000, 3000], [0, 3000]]) { await tapW(p, q); await p.waitForTimeout(60); } await p.locator('.ed-cmd .btn-primary').first().click(); await p.waitForTimeout(200); await E(() => window.__ed.cancel());
  const ms = await E(() => window.__ed.measures.map(m => ({ kind: m.kind, value: m.value, area: m.area, pts: m.pts.length }))); console.log('     ' + JSON.stringify(ms)); await shot(p, 'room-measured');
  await run(p, 'ms-list'); await p.waitForTimeout(300); const list = await p.locator('.sheet').last().innerText(); await shot(p, 'room-results'); assert.match(list, /5(\.0+)? m\b/); assert.match(list, /12(\.0+)? m²/); console.log('ok   room-mm.dwg measures 5 m and 12 m²'); await closeSheets(); await E(() => window.__ed.cancel());
  await run(p, 'mk-rect'); const a = await at(p, [500, 500]), b = await at(p, [1500, 1200]); await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move(...b, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(150); await E(() => window.__ed.cancel()); assert.equal(await E(() => window.__ed.markups.length), 1);
  await run(p, 'png'); await title('PNG'); await press('Create PNG'); await title('PNG is ready'); await saved('room.png');
  await run(p, 'pdf'); await title('PDF'); await press('Create PDF'); await title('PDF is ready'); await saved('room.pdf'); console.log('ok   PNG and PDF');
  await run(p, 'pdf'); await title('PDF'); await p.locator('.sheet .seg', { hasText: 'Scale 1:N' }).click(); await p.locator('.sheet input[inputmode=decimal]').fill('50'); await press('Create PDF'); await title('PDF is ready'); await saved('room-1-50.pdf');
  await run(p, 'circle'); await type(p, '1000,2000'); await type(p, '250');
  for (const f of ['DXF', 'DWG']) { await run(p, 'export'); await title('Export copy'); await p.locator('.sheet .seg', { hasText: f }).click(); await press('Create copy'); await title('Copy is ready'); await saved('room-edited.' + f.toLowerCase()); } console.log('ok   DXF and DWG copies from a DWG source');
  assert.ok(before.equals(fs.readFileSync(room)));
  await run(p, 'share'); await title('Share'); { const [d] = await Promise.all([p.waitForEvent('download'), p.locator('.menu-item', { hasText: 'Original file' }).click()]); const f = path.join(out, 'original.dwg'); await d.saveAs(f); assert.ok(before.equals(fs.readFileSync(f))); console.log('ok   the original is still byte for byte the same'); }
  const p2 = await page(B, S.url); await open(p2, path.join(out, 'room-edited.dwg')); assert.equal(await p2.evaluate(() => window.__ed.doc.ents.size), 6); assert.equal(await p2.evaluate(() => window.__ed.doc.units), 4); console.log('ok   the DWG copy reopens with the edit and its units');
  assert.deepEqual(p.errors, []); console.log('all passed');
} catch (e) { await shot(p, 'fail-release').catch(() => {}); console.log(p.errors.join('\n')); throw e; } finally { await B.close(); S.close(); }
