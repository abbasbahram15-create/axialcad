// Lists every interface string and checks the Arabic and Sorani dictionaries. `--missing` prints JSON of what lacks a translation.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(d, e.name)) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []);
const keys = new Map(), dynamic = [], add = (k, f) => { if (/[A-Za-z]/.test(k) && !keys.has(k)) keys.set(k, path.relative(app, f)); };
/** Reads the string literal that starts at i; returns [value, index after it]. */
const str = (s, i) => { const q = s[i]; let j = i + 1; while (s[j] !== q) j += s[j] === '\\' ? 2 : 1; const raw = s.slice(i, j + 1); return [q === '`' ? (raw.includes('${') ? null : raw.slice(1, -1)) : (0, eval)(raw), j + 1]; };
/** Literals of a call's first argument, without the ones that are only compared against. */
const firstArg = (s, i) => { const out = []; let d = 0, j = i; for (; j < s.length; ) { const c = s[j]; if (c === "'" || c === '"' || c === '`') { const [v, n] = str(s, j), before = s.slice(Math.max(0, j - 5), j), after = s.slice(n, n + 5); if (v !== null && !/[=!]==?\s*$/.test(before) && !/^\s*(===|!==|:\s*')/.test(after.slice(0, 5)) || (v !== null && /[?:]\s*$/.test(before))) out.push(v); j = n; continue; } if ('([{'.includes(c)) d++; if (')]}'.includes(c)) { if (!d) break; d--; } if (c === ',' && !d) break; j++; } return [out, s.slice(i, j)]; };
for (const f of files(path.join(app, 'src'))) {
  if (/[\\/]lang[\\/]/.test(f)) continue; const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/(?<![\w.$'])(?:t|tr|new EditError)\(/g)) { const at = m.index + m[0].length; if (/^\s*(key|k)\s*:/.test(s.slice(at, at + 12)) || s.slice(m.index - 9, m.index).includes('function ')) continue; const [l, src] = firstArg(s, at); l.forEach(k => add(k, f)); if (!l.length) dynamic.push(path.relative(app, f) + ': ' + src.slice(0, 70)); }
  const all = (re) => { for (const m of s.matchAll(re)) { const l = m[0]; for (let i = 0; i < l.length; i++) if (l[i] === "'" || l[i] === '"') { const [v, n] = str(l, i); if (l[n] !== ':' && v.length > 1 && !/^[a-z-]+$/.test(v)) add(v, f); i = n - 1; } } };
  if (/tools[\\/]file\.ts$/.test(f)) all(/const HELP_TOPICS[\s\S]*?function help/g);
  if (/model3d/.test(f)) all(/(?<=(?:note: |fail\(|warnings\.push\(|lost\.push\(|const lost = \[|const warnings = \[))(?:'(?:\\.|[^'\\])*'(?:, )?)+/g);
  if (/style\.ts$/.test(f)) all(/(?<= name: )'[A-Z][^']+'(?=, m:)/g);
  if (/library\.ts$/.test(f)) all(/const (FILTERS|SORTS)[^\n]*/g);
  if (/format\.ts$/.test(f)) all(/1: 'Inches'[^\n]*/g);
  if (/catalog\.ts$/.test(f)) { for (const m of s.matchAll(/T\('[^']+', '([^']+)'/g)) add(m[1], f); for (const m of s.matchAll(/label: '([^']+)'/g)) add(m[1], f); }
}
const dict = l => { const s = fs.readFileSync(path.join(app, 'src', 'lib', 'lang', l + '.ts'), 'utf8'), m = new Map(); for (const line of s.split(/\r?\n/)) { const i = line.search(/\S/); if (!/['"]/.test(line[i] ?? '')) continue; const [k, n] = str(line, i), r = line.slice(n).search(/['"`]/); if (r >= 0 && k !== null) m.set(k, str(line, n + r)[0]); } return m; };
const D = { ar: dict('ar'), ckb: dict('ckb') }, vars = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join();
const missing = [...keys.keys()].filter(k => !D.ar.has(k) || !D.ckb.has(k)), wrong = Object.entries(D).flatMap(([l, d]) => [...d].filter(([k, v]) => vars(k) !== vars(v)).map(([k]) => `${l}: ${k}`));
if (process.argv[2] === '--missing') console.log(JSON.stringify(missing, null, 1)); else if (process.argv[2] === '--dynamic') console.log(dynamic.join('\n'));
else { console.log(`${keys.size} strings, ${missing.length} without translation, ${wrong.length} with different placeholders`); missing.slice(0, 10).forEach(k => console.log('  missing: ' + k)); wrong.forEach(k => console.log('  ' + k)); process.exitCode = missing.length || wrong.length ? 1 : 0; }
