// APK build without Gradle.
//   node build.mjs --keystore <path> --alias <name> --passfile <path>    signed: dist/AxialCad-<version>.apk
//   node build.mjs                                                      aligned unsigned APK only
// A web build without a sign-in is only packaged with --suffix no-login, so it cannot be mistaken for the real app.
// Options: --suffix <text> (added to the version name)  --web <dir> (default ../dist/web)  --out <dir> (default ../dist)  --toolchain <dir>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.join(here, '..');

const args = {};
const known = ['keystore', 'alias', 'passfile', 'web', 'out', 'toolchain', 'suffix'];
for (let i = 2; i < process.argv.length; i += 2) {
  const k = process.argv[i].replace(/^--/, '');
  if (!known.includes(k) || process.argv[i + 1] === undefined) fail(`bad argument: ${process.argv[i]}`);
  args[k] = process.argv[i + 1];
}
const signing = args.keystore || args.alias || args.passfile;
if (signing) for (const k of ['keystore', 'alias', 'passfile']) if (!args[k]) fail(`signing needs --${k}`);
if (signing) for (const k of ['keystore', 'passfile']) if (!fs.existsSync(args[k])) fail(`--${k}: no such file`);

const B = args.toolchain || process.env.AXIAL_ANDROID_TOOLCHAIN ||
  'C:\\Users\\pc\\Documents\\Codex\\2026-12-14\\you-are-a-app-developer-and\\work\\build-brand\\android';
const jdk = path.join(B, 'java', 'jdk-17.0.21.1+2', 'bin');
const tools = path.join(B, 'tools', 'android-16');
const androidJar = path.join(B, 'sdk', 'android-36', 'android.jar');
const run = (exe, a) => {
  try { return execFileSync(exe, a, { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { fail(`${path.basename(exe)} failed\n${e.stdout || ''}${e.stderr || e.message}`); }
};
function fail(msg) { console.error(msg); process.exit(1); }
const java = (...a) => run(path.join(jdk, 'java.exe'), a);

const version = JSON.parse(fs.readFileSync(path.join(app, 'version.json'), 'utf8'));
if (args.suffix) version.name += '-' + args.suffix;
if (!/^[\w.+-]+$/.test(version.name) || !Number.isInteger(version.code)) fail('bad version.json');
const web = path.resolve(args.web || path.join(app, 'dist', 'web'));
const outDir = path.resolve(args.out || path.join(app, 'dist'));
if (!fs.existsSync(path.join(web, 'index.html'))) fail(`no web build at ${web} (run "node build.mjs" in ${app} first)`);

/** The web build decides whether this package has a sign-in, and with it the one network permission. */
const signIn = fs.existsSync(path.join(web, 'signin.html'));
if (signIn && !fs.readFileSync(path.join(web, 'index.html'), 'utf8').includes(' https://www.googleapis.com/oauth2/v3/certs;')) fail('this web build signs in somewhere other than Google (a test build)');

if (!signIn && args.suffix !== 'no-login') fail('this web build has no sign-in: add --suffix no-login to package it for a test');
if (signIn && args.suffix === 'no-login') fail('this web build has a sign-in');

const work = path.join(here, 'build');
fs.rmSync(work, { recursive: true, force: true });
for (const d of ['classes', 'dex']) fs.mkdirSync(path.join(work, d), { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

// ---- icons
run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'icons.ps1'),
  '-Src', path.join(app, 'public', 'icons'), '-Out', path.join(here, 'res')]);

// ---- manifest: generate the "open with" / "share to" filters
const EXT = ['dwg', 'dxf', 'step', 'stp', 'igs', 'iges', 'stl', 'obj', 'glb', 'gltf', 'fbx', 'axbackup'];
const CAD_TYPES = [
  'application/acad', 'application/x-acad', 'application/autocad_dwg', 'application/x-autocad', 'application/dwg',
  'application/x-dwg', 'image/vnd.dwg', 'image/x-dwg', 'drawing/dwg', 'drawing/x-dwg', 'image/vnd.dxf', 'image/x-dxf',
  'application/dxf', 'application/x-dxf', 'application/step', 'application/x-step', 'application/iges', 'application/sla',
  'application/vnd.ms-pki.stl', 'application/x-tgif', 'application/vnd.axialume.axbackup', 'model/*',
  'application/octet-stream',
];
const types = list => list.map(t => `<data android:mimeType="${t}" />`).join('');
const patterns = EXT.flatMap(e => [e, e.toUpperCase()]).flatMap(e =>
  // pathPattern's ".*" is not greedy, so each extra dot in a file name needs its own pattern.
  [0, 1, 2, 3].map(n => `<data android:pathPattern=".*${'\\\\..*'.repeat(n)}\\\\.${e}" />`)).join('');
const view = body => `<intent-filter><action android:name="android.intent.action.VIEW" />` +
  `<category android:name="android.intent.category.DEFAULT" />${body}</intent-filter>\n`;
const schemes = '<data android:scheme="content" /><data android:scheme="file" />';
const filters =
  view(schemes + types(CAD_TYPES)) +
  view(schemes + '<data android:host="*" />' + types(['*/*']) + patterns) +
  view(schemes + '<data android:host="*" />' + patterns) +
  ['SEND', 'SEND_MULTIPLE'].map(a => `<intent-filter><action android:name="android.intent.action.${a}" />` +
    `<category android:name="android.intent.category.DEFAULT" />${types([...CAD_TYPES, 'application/zip'])}</intent-filter>\n`).join('');
const back = !signIn ? '' : '<intent-filter><action android:name="android.intent.action.VIEW" /><category android:name="android.intent.category.DEFAULT" />' +
  '<category android:name="android.intent.category.BROWSABLE" /><data android:scheme="axialcad" android:host="signin" /></intent-filter>\n';
const manifest = path.join(work, 'AndroidManifest.xml');
fs.writeFileSync(manifest, fs.readFileSync(path.join(here, 'AndroidManifest.xml'), 'utf8').replace('<!--FILTERS-->', filters + back)
  .replace('<!--NETWORK-->', signIn ? '<uses-permission android:name="android.permission.INTERNET" />' : ''));

// ---- resources
const compiled = path.join(work, 'res.zip');
const linked = path.join(work, 'res.apk');
run(path.join(tools, 'aapt2.exe'), ['compile', '--dir', path.join(here, 'res'), '-o', compiled]);
run(path.join(tools, 'aapt2.exe'), ['link', '-I', androidJar, '--manifest', manifest, '-o', linked, compiled,
  '--min-sdk-version', '26', '--target-sdk-version', '36',
  '--version-code', String(version.code), '--version-name', version.name]);

// ---- code
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]).sort();
run(path.join(jdk, 'javac.exe'), ['-source', '11', '-target', '11', '-Xlint:-options', '-encoding', 'UTF-8', '-g:none',
  '-classpath', androidJar, '-d', path.join(work, 'classes'), ...walk(path.join(here, 'java'))]);
java('-cp', path.join(tools, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', '26',
  '--lib', androidJar, '--output', path.join(work, 'dex'), ...walk(path.join(work, 'classes')));

// ---- assemble: our own zip writer, so entry order, timestamps and compression are fixed
const STORE = /(\.(wasm|png|jpe?g|webp|gif|woff2?|mp3|mp4|zip|gz)|^resources\.arsc)$/i;

function readZip(file) {
  const b = fs.readFileSync(file);
  const end = b.lastIndexOf(Buffer.from('504b0506', 'hex'));
  let p = b.readUInt32LE(end + 16);
  const out = [];
  for (let i = b.readUInt16LE(end + 10); i > 0; i--) {
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), local = b.readUInt32LE(p + 42);
    const nl = b.readUInt16LE(p + 28);
    const name = b.toString('utf8', p + 46, p + 46 + nl);
    const at = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(at, at + size);
    out.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : raw });
    p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}

function writeZip(file, entries) {
  entries.sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)));
  const parts = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const store = STORE.test(e.name);
    const body = store ? e.data : zlib.deflateRawSync(e.data, { level: 9 });
    const crc = zlib.crc32(e.data);
    // fields shared by the local and central headers: version, flags (UTF-8), method, time, date 1981-01-01
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x800, 2);
    common.writeUInt16LE(store ? 0 : 8, 4);
    common.writeUInt16LE(0, 6);
    common.writeUInt16LE(0x0221, 8);
    common.writeUInt32LE(crc, 10);
    common.writeUInt32LE(body.length, 14);
    common.writeUInt32LE(e.data.length, 18);
    common.writeUInt16LE(name.length, 22);
    const lh = Buffer.concat([Buffer.from('504b0304', 'hex'), common, name]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    common.copy(ch, 6);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    parts.push(lh, body);
    offset += lh.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...parts, cd, end]));
}

const entries = readZip(linked);
for (const f of walk(path.join(work, 'dex'))) entries.push({ name: path.basename(f), data: fs.readFileSync(f) });
for (const f of walk(web)) {
  entries.push({ name: 'assets/www/' + path.relative(web, f).replaceAll('\\', '/'), data: fs.readFileSync(f) });
}
const packed = path.join(work, 'unaligned.apk');
writeZip(packed, entries);

const base = `AxialCad-${version.name}`;
const unsigned = path.join(signing ? work : outDir, `${base}-unsigned.apk`);
const zipalign = path.join(tools, 'zipalign.exe');
run(zipalign, ['-f', '-p', '4', packed, unsigned]);
run(zipalign, ['-c', '-p', '4', unsigned]);

// ---- product promises, checked on the built package
const aapt2 = path.join(tools, 'aapt2.exe');
const permissions = [...run(aapt2, ['dump', 'permissions', unsigned]).matchAll(/uses-permission: name='([^']+)'/g)].map(m => m[1]).sort();
if (permissions.join() !== `android.permission.CAMERA,${signIn ? 'android.permission.INTERNET,' : ''}android.permission.MODIFY_AUDIO_SETTINGS,android.permission.RECORD_AUDIO`) fail('unexpected permissions: ' + permissions);
if (/android:debuggable\([^)]*\)=true/.test(run(aapt2, ['dump', 'xmltree', unsigned, '--file', 'AndroidManifest.xml']))) fail('APK is debuggable');

const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
console.log(`version ${version.name} (${version.code}), permissions: ${permissions.join(', ')}`);
console.log('unsigned sha256', sha(unsigned));

if (!signing) {
  console.log('aligned unsigned APK:', unsigned);
} else {
  const apk = path.join(outDir, `${base}.apk`);
  const signer = path.join(tools, 'lib', 'apksigner.jar');
  // The password is only ever read from the file, by apksigner. The key password is the keystore password.
  java('-jar', signer, 'sign', '--ks', path.resolve(args.keystore), '--ks-key-alias', args.alias,
    '--ks-pass', 'file:' + path.resolve(args.passfile), '--min-sdk-version', '26',
    '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true',
    '--v4-signing-enabled', 'false', '--out', apk, unsigned);
  console.log(java('-jar', signer, 'verify', '--verbose', '--print-certs', apk).split(/\r?\n/)
    .filter(l => /^(Verifies|Verified using|Signer)/.test(l)).join('\n'));
  run(zipalign, ['-c', '-p', '4', apk]);
  console.log('signed APK:', apk, (fs.statSync(apk).size / 1e6).toFixed(1) + ' MB', '\nsha256', sha(apk));
}
