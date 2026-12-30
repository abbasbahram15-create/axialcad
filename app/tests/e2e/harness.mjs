// Browser test helpers: static server for the test build + Playwright with the installed Chrome.
// The test build is the release code with tests/signin.json:  node build.mjs --signin tests/signin.json --out dist/test-web
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const web = path.join(root, 'dist', process.env.AXIAL_WEB ?? 'test-web');
// ---- a signed-in test account: tokens signed by a key made for this run
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'tests', 'signin.json'), 'utf8')), rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
export const KEY = { priv: rsa.privateKey, jwk: { ...rsa.publicKey.export({ format: 'jwk' }), kid: 't1', alg: 'RS256', use: 'sig' } };
export function idToken(claims, key = KEY.priv) {
  const b = v => Buffer.from(JSON.stringify(v)).toString('base64url'), now = Math.floor(Date.now() / 1000), d = b({ alg: 'RS256', kid: 't1' }) + '.' + b({ iss: cfg.iss[0], aud: cfg.clientId, azp: cfg.clientId, sub: '42', email_verified: true, name: 'Test Owner', iat: now, exp: now + 3600, ...claims });
  return d + '.' + crypto.sign('sha256', Buffer.from(d), key).toString('base64url');
}
/** Put this in localStorage as axial.account to start signed in. */
export const ACCOUNT = JSON.stringify({ token: idToken({ email: 'owner@example.com' }), key: KEY.jwk });
const req = createRequire(path.join(root, '..', 'tooling', 'node_modules', 'x.js'));
const { chromium } = req('playwright');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };

export async function serve(port = 0) {
  const s = http.createServer((q, r) => {
    const f = path.normalize(path.join(web, decodeURIComponent(new URL(q.url, 'http://x').pathname)));
    const p = f.startsWith(web) ? (fs.existsSync(f) && fs.statSync(f).isDirectory() ? path.join(f, 'index.html') : f) : '';
    if (!p || !fs.existsSync(p)) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': MIME[path.extname(p)] ?? 'application/octet-stream', 'cache-control': 'no-store' }); fs.createReadStream(p).pipe(r);
  });
  await new Promise(ok => s.listen(port, port ? 'localhost' : '127.0.0.1', ok));
  return { url: `http://localhost:${s.address().port}/`, close: () => s.close() };
}
export const SIZES = { phone: [390, 844], landscape: [844, 390], small: [360, 640], tablet: [820, 1180], ipad: [1180, 820] };
export async function launch() { return chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader'] }); }
export async function page(browser, url, { size = 'phone', lang = 'en', touch = true, theme = 'dark' } = {}) {
  const [width, height] = SIZES[size], cx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch, isMobile: touch, serviceWorkers: 'block', acceptDownloads: true });
  await cx.addInitScript(([l, th, acc]) => { localStorage.setItem('axial.account', acc); localStorage.setItem('axial.lang', localStorage.getItem('axial.lang') ?? l); localStorage.setItem('axial.theme', th); delete window.showSaveFilePicker; delete window.showOpenFilePicker; }, [lang, theme, ACCOUNT]);
  const p = await cx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push('pageerror ' + e.message)); p.on('console', m => { if (m.type() === 'error') p.errors.push('console ' + m.text()); });
  await p.goto(url); await p.waitForSelector('.shell');
  // service workers are blocked here, which the app reports; that notice is not under test
  await p.locator('.toast .btn-icon').first().click({ timeout: 1500 }).catch(() => {}); return p;
}
/** Import through the app's own file input, then wait for the editor (or viewer, or error) to show. */
export async function open(p, file) {
  const chooser = p.waitForEvent('filechooser'); await p.locator('.screen-bar .btn:not(.btn-primary), .screen .btn:not(.btn-primary):not(.btn-icon)').first().click().catch(() => {}); const c = await Promise.race([chooser, new Promise((_, no) => setTimeout(() => no(new Error('no file chooser')), 5000))]);
  await c.setFiles(file); await p.waitForSelector('.ed, .m3d, [role=alert]', { timeout: 60000 }); await p.waitForTimeout(400);
}
/** World point to page pixels. */
export const at = (p, w) => p.evaluate(w => { const e = window.__ed, q = e.screen(w), r = e.over.getBoundingClientRect(); return [q[0] + r.left, q[1] + r.top]; }, w);
/** Quick tap on a world point with a real touch. */
export async function tapW(p, w) { const [x, y] = await at(p, w); await p.touchscreen.tap(x, y); await p.waitForTimeout(40); }
export const run = (p, id) => p.evaluate(id => { window.__ed.run(id); }, id);
/** Type into the numeric entry and press Enter. */
export async function type(p, s) { if (!await p.locator('.ed-entry').isVisible().catch(() => false)) await p.locator('.ed-cmd button:has(.icon)').nth(1).click(); await p.locator('.ed-entry').fill(s); await p.locator('.ed-entry').press('Enter'); await p.waitForTimeout(40); }
export const ents = p => p.evaluate(() => [...window.__ed.doc.ents.values()].map(e => JSON.parse(JSON.stringify(e))));
export const fixture = f => path.join(root, 'tests', 'fixtures', f);
export const shots = path.join(root, 'dist', 'screens');
export async function shot(p, name) { fs.mkdirSync(shots, { recursive: true }); await p.waitForTimeout(280); await p.screenshot({ path: path.join(shots, name + '.png') }); }
