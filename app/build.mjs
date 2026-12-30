// Web build. Usage: node build.mjs [--dev] [--signin <file>] [--no-signin] [--out <dir>]
// signin.json holds the Google client ID, the public address of the web app and the email addresses that may sign in.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const nm = path.join(here, '..', 'tooling', 'node_modules');
const esbuild = createRequire(path.join(nm, 'x.js'))('esbuild');
const dev = process.argv.includes('--dev');
const opt = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const out = path.resolve(here, opt('--out') ?? path.join('dist', 'web'));
const version = JSON.parse(fs.readFileSync(path.join(here, 'version.json'), 'utf8')).name;

/** Settings for src/lib/auth.ts. Only a test build for localhost may name another identity provider. */
function signIn() {
  if (process.argv.includes('--no-signin')) return null;
  const c = JSON.parse(fs.readFileSync(path.resolve(here, opt('--signin') ?? 'signin.json'), 'utf8')), stop = m => { console.error('sign-in settings: ' + m); process.exit(1); };
  const test = /^http:\/\/localhost:\d+\/$/.test(c.site ?? '');
  if (!/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(c.clientId ?? '')) stop('clientId is missing or is not a Google web client ID');
  if (!test && !/^https:\/\/[a-z0-9.-]+(:\d+)?\/([\w./-]*\/)?$/.test(c.site ?? '')) stop('site must be the https address of the web app and end in "/"');
  if (!Array.isArray(c.allow) || c.allow.some(e => typeof e !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(e))) stop('allow must be a list of email addresses');
  if (!c.allow.length) stop('allow is empty: list the email addresses that may sign in');
  if (!test && (c.auth || c.keys || c.iss)) stop('auth, keys and iss are for local tests only');
  return {
    client: c.clientId, site: c.site, allow: c.allow.map(e => crypto.createHash('sha256').update(e.trim().toLowerCase()).digest('hex')).sort(),
    auth: c.auth ?? 'https://accounts.google.com/o/oauth2/v2/auth', keys: c.keys ?? 'https://www.googleapis.com/oauth2/v3/certs', iss: c.iss ?? ['https://accounts.google.com', 'accounts.google.com'],
  };
}
const auth = signIn();
if (!out.startsWith(path.join(here, 'dist') + path.sep)) { console.error('--out must be inside dist'); process.exit(1); }
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const common = {
  bundle: true, minify: !dev, sourcemap: false, target: ['es2022'], nodePaths: [nm], legalComments: 'none', logLevel: 'info',
  define: { __VERSION__: JSON.stringify(version), __SIGNIN__: JSON.stringify(auth) }, external: ['fs', 'path', 'crypto', 'node:*'], alias: { rbush: path.join(nm, 'rbush', 'index.js') }, loader: { '.svg': 'text' },
};
await esbuild.build({ ...common, entryPoints: { app: path.join(here, 'src/main.ts') }, outdir: out, format: 'esm', splitting: true, chunkNames: 'c-[hash]' });
await esbuild.build({ ...common, entryPoints: { 'cad-worker': path.join(here, 'src/cad/worker.ts') }, outdir: out, format: 'iife', keepNames: true });
await esbuild.build({ ...common, entryPoints: { 'occt-worker': path.join(here, 'src/model3d/occt-worker.ts') }, outdir: out, format: 'iife' });
fs.cpSync(path.join(here, 'public'), out, { recursive: true });
{
  const f = path.join(out, 'index.html'), s = fs.readFileSync(f, 'utf8'); if (!s.includes(' __KEYS__;')) throw new Error('no place for the key address in index.html');
  fs.writeFileSync(f, s.replace(' __KEYS__;', auth ? ' ' + auth.keys + ';' : ';'));
  if (!auth) for (const x of ['signin.html', 'signin.css', 'signin.js']) fs.rmSync(path.join(out, x));
}

// OpenCascade stays a separate, replaceable file (LGPL-2.1)
const occ = path.join(nm, 'occt-import-js', 'dist');
fs.mkdirSync(path.join(out, 'occt'), { recursive: true });
for (const f of ['occt-import-js.js', 'occt-import-js.wasm', 'license.occt-import-js.txt', 'license.occt.txt']) fs.copyFileSync(path.join(occ, f), path.join(out, 'occt', f));

const pk = ['@node-projects/acad-ts', 'three', 'pdf-lib', '@pdf-lib/fontkit', 'fflate', 'rbush', 'quickselect', 'polygon-clipping', 'robust-predicates', 'splaytree', 'pako', 'tslib', 'occt-import-js'];
let notices = '';
for (const p of pk) {
  const d = path.join(nm, p);
  if (!fs.existsSync(d)) continue;
  const l = fs.readdirSync(d).find(f => /^licen[sc]e/i.test(f));
  const v = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8'));
  notices += `==== ${p} ${v.version} (${v.license})\n\n${l ? fs.readFileSync(path.join(d, l), 'utf8') : 'License: ' + v.license}\n\n`;
}
fs.writeFileSync(path.join(out, 'licenses.txt'), notices);

// Service worker precache list. The revision is a content hash, so identical input gives identical output.
const files = [];
const walk = d => { for (const f of fs.readdirSync(d).sort()) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else files.push(path.relative(out, p).replaceAll('\\', '/')); } };
walk(out);
const pre = files.filter(f => f !== 'sw.js');
const h = crypto.createHash('sha256');
for (const f of pre) { h.update(f); h.update(fs.readFileSync(path.join(out, f))); }
const sw = path.join(out, 'sw.js');
if (fs.existsSync(sw)) fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace('__REV__', h.digest('hex').slice(0, 16)).replace("'__FILES__'", JSON.stringify(pre)));
console.log('web build ok', version, auth ? 'sign-in ' + auth.site + ' ' + auth.allow.length + ' approved accounts' : 'WITHOUT SIGN-IN', files.length, 'files', (files.reduce((s, f) => s + fs.statSync(path.join(out, f)).size, 0) / 1e6).toFixed(1) + ' MB');
