// Bundles each *.test.ts / *.test.mjs with esbuild and runs it under node --test. Usage: node tests/run.mjs [filter]
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const nm = path.join(here, '..', '..', 'tooling', 'node_modules');
const esbuild = createRequire(path.join(nm, 'x.js'))('esbuild');
const filter = process.argv[2] || '';
const tests = fs.readdirSync(here).filter(f => /\.test\.(ts|mjs)$/.test(f) && f.includes(filter));
const out = path.join(here, '.out', filter || 'all');
fs.rmSync(out, { recursive: true, force: true });
await esbuild.build({
  entryPoints: tests.map(t => path.join(here, t)), outdir: out, bundle: true, platform: 'node', format: 'esm',
  outExtension: { '.js': '.mjs' }, nodePaths: [nm], keepNames: true, logLevel: 'warning',
  define: { __VERSION__: '"test"', 'process.env.FIXTURES': JSON.stringify(path.join(here, 'fixtures')) }, loader: { '.svg': 'text' },
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" },
});
const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...tests.map(t => path.join(out, t.replace(/\.(ts|mjs)$/, '.mjs')))], { stdio: 'inherit', cwd: here });
process.exit(r.status ?? 1);
