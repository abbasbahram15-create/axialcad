// Drives the annotate and measure tools on the 4000 x 3000 room. Usage: node build.mjs --dev; node tests/e2e/annotate-measure.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { serve, launch, page, open, run, tapW, at, shot, root } from './harness.mjs';

const room = path.join(root, '..', 'tooling', 'room-mm.dwg');
const server = await serve(), browser = await launch();
const p = await page(browser, server.url);
const step = s => console.log('ok', s);
const wait = (ms = 150) => p.waitForTimeout(ms);
const measures = () => p.evaluate(() => window.__ed.measures);
const markups = () => p.evaluate(() => window.__ed.markups);
const last = async f => (await f()).at(-1);
const near = (a, b, e = 1) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
const cancel = async () => { await p.evaluate(() => window.__ed.cancel()); await wait(); };
const start = async id => { await run(p, id); await wait(); };
const chip = async id => { await p.locator(`.ed-cmd [data-opt="${id}"]`).click(); await wait(); };
const done = async () => { await p.locator('.ed-cmd .btn-primary').click(); await wait(); };
const sheetBtn = async name => { await p.locator('.sheet').last().locator('.sheet-body, .sheet-actions').getByRole('button', { name, exact: true }).click(); await wait(); };
const download = async f => { const d = p.waitForEvent('download'); await f(); const file = await (await d).path(); return fs.readFileSync(file); };

// after a reload the app may return straight to the drawing
const reopen = async () => {
  await p.reload(); await p.waitForSelector('.ed, .file', { state: 'attached' }); await wait(500);
  if (!await p.locator('.ed').count()) await p.getByText('room-mm').first().click();
  await p.waitForFunction(() => window.__ed?.markups); await wait(800);
};
await open(p, room);
await p.waitForSelector('.ed');
const [x0, y0, x1, y1] = await p.evaluate(() => { const b = window.__ed.doc.extents('Model'); return [b.minX, b.minY, b.maxX, b.maxY]; });
near(x1 - x0, 4000); near(y1 - y0, 3000);
const P = (u, v) => [x0 + u, y0 + v];
await p.evaluate(() => { const e = window.__ed, b = e.doc.extents('Model'); e.zoomBox(b, 0.16); });
await wait(300);
// toasts float over the canvas and would swallow a tap
const clear = () => p.evaluate(() => document.querySelectorAll('.toast').forEach(x => x.remove()));
const taps = async (...pts) => { await clear(); for (const q of pts) { await tapW(p, q); await wait(60); } };
// the room file declares no units; the second half of the run treats it as millimeters
const millimeters = () => p.evaluate(() => { window.__ed.doc.units = window.__ed.fmt.units = 4; window.__ed.sync(); });

// ---------------------------------------------------------------- measure
await start('ms-dist'); await taps(P(0, 0), P(4000, 3000));
assert.match(await p.locator('.ed-prompt').innerText(), /5,000 units .*no units in file/s); step('unitless file says so');
await cancel(); await p.evaluate(() => window.__ed.undo()); await millimeters();
await start('ms-dist'); await taps(P(0, 0), P(4000, 3000));
near((await last(measures)).value, 5000);
assert.match(await p.locator('.ed-prompt').innerText(), /5 m .*model units/s);
await shot(p, 'am-1-distance'); await cancel(); step('distance 5 m');
await p.evaluate(() => window.__ed.undo()); assert.equal((await measures()).length, 0);
await p.evaluate(() => window.__ed.redo()); assert.equal((await measures()).length, 1); step('undo and redo');

await start('ms-area'); await taps(P(0, 0), P(4000, 0), P(4000, 3000), P(0, 3000)); await done();
let area = await last(measures); near(area.value, 12e6, 10); near(area.perim, 14000);
await chip('hole'); await taps(P(500, 500), P(1500, 500), P(1500, 1500), P(500, 1500)); await done();
area = await last(measures); near(area.value, 11e6, 3e4); assert.equal(area.holes.length, 1);
await shot(p, 'am-2-area'); step('area 12 m2 with hole');
const n = (await measures()).length;
await taps(P(0, 0), P(4000, 3000), P(4000, 0), P(0, 3000)); await done();
assert.equal((await measures()).length, n); assert.match(await p.locator('.toasts').innerText(), /crosses itself/); step('self-crossing rejected');
await cancel();

await start('ms-facade'); await taps(P(0, 0), P(4000, 0)); await done();
const fields = p.locator('.sheet input');
await fields.first().fill('3'); await sheetBtn('Add opening');
await fields.nth(1).fill('1'); await fields.nth(2).fill('1'); await fields.nth(3).fill('2');
await shot(p, 'am-3-facade'); await sheetBtn('Save');
const facade = await last(measures); near(facade.value, 10e6); near(facade.height, 3000); step('facade net 10 m2');
await cancel();

await start('ms-chain'); await taps(P(0, 0), P(4000, 0), P(4000, 3000)); await done(); near((await last(measures)).value, 7000); await cancel();
await start('ms-coord'); await taps(P(4000, 3000)); assert.equal((await last(measures)).kind, 'coord'); await cancel();
await start('ms-angle'); await taps(P(0, 0), P(4000, 0), P(0, 3000)); near((await last(measures)).value, Math.PI / 2, 1e-3); await cancel();
await start('ms-arc'); await taps(P(1000, 1000), P(2000, 2000), P(3000, 1000)); near((await last(measures)).value, Math.PI * 1000, 30); await cancel();
step('chain, coordinates, angle, arc');
await start('ms-entity'); await taps(P(2000, 0)); await p.locator('.sheet').waitFor(); await shot(p, 'am-4-entity'); await sheetBtn('Close'); assert.equal((await last(measures)).kind, 'entity'); await cancel();
await start('ms-count'); await taps(P(2000, 0)); assert.ok((await last(measures)).value >= 1); await cancel();
await p.evaluate(() => window.__ed.select([...window.__ed.doc.ents.values()].filter(e => e.t === 'line' || e.t === 'poly')));
await start('ms-batch'); await p.locator('.sheet').waitFor(); await sheetBtn('Close'); assert.ok((await measures()).some(m => m.kind === 'batch'));
step('entity, count, batch');

await p.evaluate(() => { for (const m of window.__ed.measures) m.hidden = true; });
await start('ms-cal'); await taps(P(0, 0), P(4000, 0));
await p.locator('.sheet input').fill('8'); await sheetBtn('Save');
near(await p.evaluate(() => window.__ed.fmt.cal), 2, 1e-9);
await start('ms-dist'); await taps(P(0, 0), P(4000, 3000)); assert.equal((await last(measures)).cal, 2); near((await last(measures)).value, 5000);
assert.match(await p.locator('.ed-prompt').innerText(), /10 m .*calibrated estimate/s); await cancel();
await start('ms-cal'); await chip('reset'); near(await p.evaluate(() => window.__ed.fmt.cal), 1, 1e-9); await cancel(); step('calibration and reset');

await start('ms-list'); await p.locator('.sheet').waitFor(); await shot(p, 'am-5-results');
const results = (await download(() => sheetBtn('Export CSV'))).toString('utf8');
assert.ok(results.startsWith('\ufeff') && results.includes('calibrated estimate') && /,11,m.,/.test(results), results);
await p.keyboard.press('Escape'); step('results CSV');
await start('ms-boq'); const boxes = p.locator('.boq-row input[type=checkbox]');
await boxes.first().check(); await boxes.last().check(); await shot(p, 'am-6-takeoff');
const boq = (await download(() => sheetBtn('Export CSV'))).toString('utf8');
assert.match(boq, /^\ufeffItem,Description,Group,Quantity,Unit,Basis,Source\r\n1,/);
await p.keyboard.press('Escape'); step('takeoff CSV');

// ---------------------------------------------------------------- annotate
const cdp = await p.context().newCDPSession(p);
const drag = async (...pts) => {
  const q = []; for (const w of pts) q.push(await at(p, w));
  const touch = (type, c) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: c ? [{ x: c[0], y: c[1] }] : [] });
  await touch('touchStart', q[0]);
  for (let i = 1; i < q.length; i++) for (let k = 1; k <= 8; k++) await touch('touchMove', [q[i - 1][0] + (q[i][0] - q[i - 1][0]) * k / 8, q[i - 1][1] + (q[i][1] - q[i - 1][1]) * k / 8]);
  await touch('touchEnd'); await wait();
};
const count = async k => (await markups()).filter(m => m.kind === k).length;
await start('mk-sketch'); await drag(P(300, 2700), P(700, 2400), P(1100, 2700), P(1500, 2400)); assert.equal(await count('sketch'), 1); await cancel();
await start('mk-rect'); await chip('mk-style'); await p.locator('.sheet [data-color="#2f8cff"]').click(); await sheetBtn('Done'); await drag(P(2300, 2100), P(3600, 2700)); assert.equal((await last(markups)).color, '#2f8cff'); await cancel();
await start('mk-cloud'); await drag(P(200, 150), P(1400, 900)); await cancel();
await start('mk-ellipse'); await drag(P(1700, 200), P(2700, 800)); await cancel();
await start('mk-arrow'); await taps(P(2000, 1200), P(3200, 1900)); await cancel();
await start('mk-line'); await taps(P(3000, 200), P(3800, 800)); await cancel();
await start('mk-text'); await taps(P(300, 2200)); await p.locator('.sheet textarea').fill('Check this wall\nمراجعة الجدار'); await sheetBtn('Save'); await cancel();
await start('mk-leader'); await taps(P(4000, 1500), P(2700, 1500)); await p.locator('.sheet textarea').fill('=Damp patch'); await sheetBtn('Save'); await cancel();
await start('mk-number'); await taps(P(600, 1400), P(1000, 1400)); assert.deepEqual((await markups()).filter(m => m.kind === 'number').map(m => m.num), [1, 2]);
await chip('next'); await p.locator('.sheet input').fill('10'); await sheetBtn('Save'); await taps(P(1400, 1400), P(1800, 1400)); assert.equal((await last(markups)).num, 11); await cancel();
step('drawing markups and numbering');

const png = Buffer.from(await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 3000; c.height = 2000; const g = c.getContext('2d'); g.fillStyle = '#397'; g.fillRect(0, 0, 3000, 2000); g.fillStyle = '#fc3'; g.fillRect(500, 500, 900, 900); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
const choose = async (f, name, mimeType, buffer) => { const c = p.waitForEvent('filechooser'); await f(); await (await c).setFiles({ name, mimeType, buffer }); await wait(700); };
await start('mk-photo'); await chip('file'); await choose(() => taps(P(2000, 2300)), 'a.png', 'image/png', png);
await p.waitForFunction(() => window.__ed.markups.some(m => m.kind === 'photo')); const photo = await last(markups); assert.equal(photo.kind, 'photo');
assert.ok(photo.blob); await cancel();
await start('mk-video'); await choose(() => taps(P(3200, 2400)), 'v.mp4', 'video/mp4', Buffer.from('not really a video')); assert.equal((await last(markups)).kind, 'video'); await cancel();
await start('mk-audio'); await taps(P(3600, 1100)); await p.locator('.mk-rec').waitFor(); await wait(1300); await shot(p, 'am-7-recording'); await sheetBtn('Stop and save');
const audio = await last(markups); assert.equal(audio.kind, 'audio'); assert.ok(audio.dur > 1); await cancel();
await start('mk-issue'); await taps(P(900, 1900)); await p.locator('.sheet input').first().fill('Cracked tile'); await p.locator('.sheet textarea').fill('Near the door'); await shot(p, 'am-8-issue'); await sheetBtn('Save');
assert.equal((await last(markups)).issue.status, 'open'); await cancel();
step('photo, video, voice note, issue');
await wait(400); await shot(p, 'am-9-markups');

await clear(); await tapW(p, P(3600, 1100)); await p.locator('.sheet audio').waitFor(); await shot(p, 'am-10-detail'); await p.keyboard.press('Escape'); await wait();
await clear(); await tapW(p, P(3000, 2100)); await p.locator('.sheet').waitFor();
await sheetBtn('Add to drawing');
assert.ok(await p.evaluate(() => [...window.__ed.doc.ents.values()].some(e => e.layer === 'AXIAL-MARKUP' && e.t === 'poly')));
step('tap opens a markup; add to drawing');
for (const kind of ['sketch', 'arrow', 'line', 'text', 'cloud', 'ellipse', 'leader']) {
  const m = (await markups()).find(x => x.kind === kind), [a, b] = m.pts;
  const w = kind === 'sketch' ? a : kind === 'text' ? [a[0] + 80, a[1] - 60] : kind === 'ellipse' ? [(a[0] + b[0]) / 2, a[1]] : kind === 'cloud' ? [a[0], (a[1] + b[1]) / 2] : kind === 'leader' ? [(a[0] + b[0]) / 2, a[1]] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  await clear(); await tapW(p, w); await p.locator('.sheet').waitFor({ timeout: 3000 }).catch(() => { throw new Error('tap missed ' + kind); }); await sheetBtn('Add to drawing');
}
await p.evaluate(() => window.__ed.settled());
assert.equal(await p.locator('.toast-error').count(), 0, await p.locator('.toasts').innerText());
step('every drawable kind converts');

await start('mk-list'); await p.locator('.sheet').waitFor(); await shot(p, 'am-11-list');
const zip = await download(() => sheetBtn('Export with media (ZIP)'));
assert.equal(zip.subarray(0, 2).toString(), 'PK'); assert.ok(zip.includes('annotations.csv') && zip.includes('-photo.jpg') && zip.includes('-audio.'));
const notes = (await download(() => sheetBtn('Export CSV'))).toString('utf8'); assert.ok(notes.includes("'=Damp patch"));
await p.locator('.sheet input[type=search]').fill('cracked'); assert.equal(await p.locator('.sheet .ed-item').count(), 1);
await p.keyboard.press('Escape'); step('list, search, CSV and ZIP');

const total = [(await markups()).length, (await measures()).length];
await p.evaluate(() => window.__ed.settled()); await reopen();
assert.deepEqual([(await markups()).length, (await measures()).length], total); step('reload keeps everything');
await millimeters();

// ---------------------------------------------------------------- Arabic
await p.evaluate(() => localStorage.setItem('axial.lang', 'ar')); await reopen();
await millimeters(); await start('ms-dist'); await taps(P(0, 0), P(4000, 3000)); await shot(p, 'am-ar-1'); await cancel();
await start('mk-list'); await shot(p, 'am-ar-2-list'); await p.keyboard.press('Escape');
await start('ms-boq'); await p.locator('.boq-row input[type=checkbox]').first().check(); await shot(p, 'am-ar-3-takeoff'); await p.keyboard.press('Escape');
await start('ms-list'); await shot(p, 'am-ar-4-results'); await p.keyboard.press('Escape');

assert.deepEqual(p.errors, []);
console.log('all passed');
await browser.close(); server.close();
