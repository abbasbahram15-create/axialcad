// The installed web app without a network: first visit online, then offline for everything, including a cold start and 3D conversion.
import assert from 'node:assert/strict'; import path from 'node:path'; import fs from 'node:fs';
import { serve, launch, fixture, root, ACCOUNT } from './harness.mjs';
const S = await serve(), B = await launch(), cx = await B.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), errors = [], outside = [];
await cx.addInitScript(a => localStorage.setItem('axial.account', a), ACCOUNT); let p = await cx.newPage(); const watch = q => { q.on('pageerror', e => errors.push(e.message)); q.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); q.on('request', r => { const u = new URL(r.url()); if (/^http/.test(u.protocol) && u.origin !== new URL(S.url).origin) outside.push(r.url()); }); }; watch(p);
await p.goto(S.url); await p.waitForSelector('.shell'); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForFunction(async () => { const k = await caches.keys(); return k.length === 1 && (await (await caches.open(k[0])).keys()).length > 20; }, null, { timeout: 60000 });
await p.waitForTimeout(500); S.close(); await cx.setOffline(true); await p.close(); p = await cx.newPage(); watch(p);
await p.goto(S.url); await p.waitForSelector('.shell', { timeout: 15000 }); console.log('ok   cold start offline');
const pick = async f => { const [c] = await Promise.all([p.waitForEvent('filechooser'), p.locator('button', { hasText: 'Open file' }).first().click()]); await c.setFiles(f); };
await pick(path.join(root, '..', 'tooling', 'room-mm.dwg')); await p.waitForSelector('.ed', { timeout: 20000 }); await p.waitForTimeout(500); assert.equal(await p.evaluate(() => window.__ed.doc.ents.size), 5);
const w = await p.evaluate(async () => { const r = await window.__ed.cad.write('dwg'); return r.reopened; }); assert.equal(w.ents, w.expected); console.log('ok   DWG opens and is written offline');
await p.evaluate(() => window.__ed.nav.back()); await p.waitForSelector('.shell');
const step = path.join(root, '..', 'tooling', 'node_modules', 'occt-import-js', 'test', 'testfiles', 'cax-if', 'as1-oc-214', 'as1-oc-214.stp');
if (step) { await pick(step); await p.waitForSelector('.m3d canvas', { timeout: 60000 }); await p.waitForTimeout(800); console.log('ok   STEP opens offline: ' + path.basename(step)); }
assert.deepEqual(outside, []); assert.deepEqual(errors, []); console.log('all passed; no request left the app'); await B.close();
