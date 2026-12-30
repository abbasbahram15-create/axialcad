// The sign-in gate in a real browser, with a stand-in for Google on localhost: nobody gets past it, and those who may, do.
import http from 'node:http'; import assert from 'node:assert/strict'; import path from 'node:path'; import crypto from 'node:crypto';
import { serve, launch, shot, SIZES, root, idToken, KEY } from './harness.mjs';
const S = await serve(8917), B = await launch(), room = path.join(root, '..', 'tooling', 'room-mm.dwg');
let who = { email: 'owner@example.com' }, keys = { keys: [KEY.jwk] }, keysUp = true, seen = null, reply = null;
const idp = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://localhost:8918');
  if (u.pathname === '/certs') { r.writeHead(keysUp ? 200 : 503, { 'access-control-allow-origin': '*', 'content-type': 'application/json' }); r.end(JSON.stringify(keys)); return; }
  seen = Object.fromEntries(u.searchParams); const f = new URLSearchParams({ state: seen.state, ...(reply ?? { id_token: idToken({ ...who, nonce: seen.nonce }) }) });
  r.writeHead(302, { location: seen.redirect_uri + '#' + f }); r.end();
}).listen(8918);
let n = 0, failed = 0; const T = async (name, f) => { try { await f(); n++; console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n' + (e.stack ?? e).toString().split('\n').slice(0, 6).join('\n')); } };
async function fresh({ lang = 'en', size = 'phone', sw = 'block', theme = 'dark', native = false } = {}) {
  const [width, height] = SIZES[size], cx = await B.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: sw });
  await cx.addInitScript(([l, th, nat]) => { if (!location.port.startsWith('8917')) return; localStorage.setItem('axial.lang', localStorage.getItem('axial.lang') ?? l); localStorage.setItem('axial.theme', th); if (nat) window.AxialNative = { signIn: u => { window.opened = u; return !window.noBrowser; }, exitApp() {}, openFiles() {}, setBars() {} }; }, [lang, theme, native]);
  const p = await cx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); return p;
}
const button = p => p.locator('.btn-google'), locked = async p => { await button(p).waitFor(); assert.equal(await p.locator('.shell, .screen, .tabs, .ed, .m3d').count(), 0); }, inside = p => p.waitForSelector('.shell', { timeout: 15000 }), error = async (p, re) => { const e = p.locator('.signin-error'); await e.waitFor(); assert.match(await e.innerText(), re); await locked(p); };
const signIn = async p => { await button(p).click(); await inside(p); };

await T('signed out, no address, key or back button reaches the app', async () => {
  const p = await fresh(); await p.goto(S.url); await locked(p); await shot(p, 'signin');
  for (const h of ['#/recent', '#/settings', '#/drawings', '#/convert', '#/open/abc', '#/about', '#/trash']) { await p.goto(S.url + h); await p.reload(); await locked(p); await p.evaluate(x => { location.hash = x; }, '#/fonts'); await p.waitForTimeout(60); await locked(p); }
  await p.evaluate(() => { history.pushState({ depth: 3 }, '', '#/drawings'); dispatchEvent(new PopStateEvent('popstate')); history.back(); }); await p.waitForTimeout(150); await locked(p); assert.equal(await p.evaluate(() => window.__axial.back()), false);
  await p.locator('.seg', { hasText: 'العربية' }).click(); await locked(p); assert.equal(await p.evaluate(() => document.documentElement.dir), 'rtl'); await p.locator('.seg', { hasText: 'English' }).click(); await locked(p); assert.deepEqual(p.errors, []);
});
await T('a made-up account record does not open it', async () => {
  const p = await fresh(); await p.goto(S.url); const evil = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  for (const v of ['true', '{"email":"owner@example.com"}', JSON.stringify({ token: idToken({ email: 'owner@example.com' }, evil.privateKey), key: KEY.jwk }), JSON.stringify({ token: idToken({ email: 'stranger@example.com' }), key: KEY.jwk }), JSON.stringify({ token: idToken({ email: 'owner@example.com', aud: 'other' }), key: KEY.jwk })]) { await p.evaluate(v => localStorage.setItem('axial.account', v), v); await p.reload(); await locked(p); }
});
await T('signing in opens the app, once and for later starts', async () => {
  const p = await fresh(); await p.goto(S.url); await signIn(p); assert.equal(seen.response_type, 'id_token'); assert.equal(seen.redirect_uri, S.url + 'signin.html'); assert.equal(p.url().includes('id_token'), false);
  await p.reload(); await inside(p); await p.goto(S.url + '#/settings'); await p.reload(); await p.locator('.details', { hasText: 'owner@example.com' }).waitFor(); await shot(p, 'signin-settings');
  // signing out in one window closes the other
  const q = await p.context().newPage(); await q.goto(S.url); await inside(q); await p.locator('.row', { hasText: 'Sign out' }).click(); await shot(p, 'signin-out'); await p.locator('.sheet .btn-primary').click(); await locked(p); await locked(q); await p.reload(); await locked(p); assert.deepEqual(p.errors, []);
});
await T('drawings are still there after signing out and in again', async () => {
  const p = await fresh(); await p.goto(S.url); await signIn(p); const [c] = await Promise.all([p.waitForEvent('filechooser'), p.locator('button', { hasText: 'Open file' }).first().click()]); await c.setFiles(room); await p.waitForSelector('.ed', { timeout: 20000 });
  const at = p.url(); await p.evaluate(() => localStorage.removeItem('axial.account')); await p.reload(); await locked(p); assert.equal(await p.evaluate(() => window.__ed === undefined), true); await signIn(p); await p.goto(at); await p.waitForSelector('.ed', { timeout: 20000 });
});
await T('people who are not on the list are told so', async () => { const p = await fresh(); who = { email: 'stranger@example.com' }; await p.goto(S.url); await button(p).click(); await error(p, /stranger@example\.com cannot use AxialCad/); await shot(p, 'signin-refused'); who = { email: 'SITE.engineer@example.com', name: 'هێمن' }; await signIn(p); who = { email: 'owner@example.com' }; });
await T('cancelled, forged, replayed and unreachable answers leave it closed', async () => {
  const p = await fresh(); await p.goto(S.url); reply = { error: 'access_denied' }; await button(p).click(); await error(p, /cancelled/);
  reply = { id_token: idToken({ email: 'owner@example.com', nonce: 'old' }) }; await button(p).click(); await error(p, /could not be verified/); reply = {}; await button(p).click(); await error(p, /could not be verified/); reply = null;
  keysUp = false; await button(p).click(); await error(p, /could not be reached/); keysUp = true; const good = keys; keys = { keys: [{ ...KEY.jwk, kid: 'new' }] }; await button(p).click(); await error(p, /could not be verified/); keys = good;
  await p.goto(S.url + 'signin.html#' + new URLSearchParams({ state: 'w.en.123', id_token: idToken({ email: 'owner@example.com' }) })); await error(p, /not started here/); await signIn(p); assert.deepEqual(p.errors, []);
});
await T('offline: refused before the first sign-in, open afterwards', async () => {
  const p = await fresh({ sw: 'allow' }); await p.goto(S.url); await locked(p); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(1500); const cx = p.context(); await cx.setOffline(true); await p.reload(); await locked(p); await button(p).click(); await error(p, /internet connection/);
  await cx.setOffline(false); await p.reload(); await locked(p); await signIn(p); await cx.setOffline(true); await p.reload(); await inside(p); await cx.close();
});
await T('Android: the browser is used, and only the right answer opens the app', async () => {
  const p = await fresh({ native: true }); await p.goto(S.url); await locked(p); await p.evaluate(() => { window.noBrowser = true; }); await button(p).click(); await error(p, /No browser/); await p.evaluate(() => { window.noBrowser = false; });
  await button(p).click(); await p.locator('.signin-wait', { hasText: 'come back here' }).waitFor(); const u = new URL(await p.evaluate(() => window.opened)), q = Object.fromEntries(u.searchParams); assert.match(q.state, /^a\.en\./); const K = JSON.stringify(keys), hand = (o, k = K) => p.evaluate(([a, k]) => window.__axial.signedIn(a, k), [new URLSearchParams({ state: q.state, id_token: idToken({ email: 'owner@example.com', nonce: q.nonce }), ...o }).toString(), k]);
  await hand({ state: 'a.en.1' }); await error(p, /not started here/); await hand({}, ''); await error(p, /could not be reached/);
  // a file opened from another app waits behind the gate
  await p.evaluate(() => { window.__axial.openBegin('f', 'x.dxf', 1); window.__axial.openChunk('f', btoa('x')); window.__axial.openEnd('f', true, ''); }); await locked(p);
  await button(p).click(); const w = new URL(await p.evaluate(() => window.opened)).searchParams; Object.assign(q, { state: w.get('state'), nonce: w.get('nonce') }); await hand({}); await p.waitForSelector('.ed, .doc-message', { timeout: 15000 }); assert.equal(await p.locator('.signin').count(), 0); assert.match(await p.evaluate(() => location.hash), /^#\/open\//); assert.deepEqual(p.errors, []);
});
await T('the return page hands over to the Android app by package name', async () => {
  const p = await fresh(); await p.goto(S.url + 'signin.html#state=a.ckb.1&id_token=x.y%2Bz', { waitUntil: 'commit' }); const a = p.locator('#open'); await a.waitFor(); const href = await a.getAttribute('href'); assert.match(href, /^intent:\/\/signin\?r=/); assert.match(href, /#Intent;scheme=axialcad;package=com\.axialume\.axialcad;end$/);
  assert.equal(new URLSearchParams(decodeURIComponent(href.slice(18, href.indexOf('#')))).get('id_token'), 'x.y+z'); assert.equal(await p.evaluate(() => location.hash + document.documentElement.dir), 'rtl'); await shot(p, 'signin-return'); await p.goto(S.url + 'signin.html?x'); assert.match(await p.locator('#text').innerText(), /no sign-in in progress/);
});
for (const [lang, size, theme] of [['ar', 'small', 'light'], ['ckb', 'landscape', 'dark'], ['en', 'ipad', 'light']]) await T(`screen fits: ${lang} ${size}`, async () => { const p = await fresh({ lang, size, theme }); await p.goto(S.url); await locked(p); assert.equal(await p.evaluate(() => { const e = document.querySelector('.signin'); return e.scrollWidth <= e.clientWidth && document.documentElement.scrollWidth <= innerWidth; }), true); await shot(p, `signin-${lang}-${size}`); });
console.log(failed ? `${failed} FAILED` : `all ${n} passed`); await B.close(); S.close(); idp.close(); process.exitCode = failed ? 1 : 0;
