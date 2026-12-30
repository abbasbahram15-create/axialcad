// Writes an AutoCAD script that dimensions known lengths and angles with many style settings, so every label comes from AutoCAD.
// usage: node formats.mjs <out.scr> <dump.lsp> <out.dwg> <out.tsv>
import fs from 'node:fs';
const [, , out, dump, dwg, tsv] = process.argv;
const base = { DIMLFAC: 1, DIMRND: 0, DIMZIN: 8, DIMDEC: 2, DIMLUNIT: 2, DIMPOST: '.', DIMDSEP: '.', DIMTOL: 0, DIMLIM: 0, DIMTP: 0, DIMTM: 0, DIMTDEC: 2, DIMTZIN: 8, DIMAUNIT: 0, DIMADEC: 2, DIMAZIN: 0, DIMALT: 0, DIMALTF: 0.03937007874, DIMALTD: 3, DIMALTU: 2, DIMALTZ: 0, DIMALTRND: 0, DIMAPOST: '.', DIMALTTD: 3, DIMALTTZ: 0, DIMFRAC: 0, DIMARCSYM: 0, DIMTFAC: 1 };
const lens = [1234.5678, 0.125, 2.5, 0.0449, 1000, 12, 7.999, 0.5], few = [1234.5678, 0.125, 12], out1 = [], L = (v, vals = few) => vals.forEach(x => out1.push(['len', x, v])), A = (v, vals = [36.8698976, 90, 45.5, 0.75]) => vals.forEach(x => out1.push(['ang', x, v]));
for (const DIMZIN of [0, 4, 8, 12]) for (const DIMDEC of [0, 2, 4]) L({ DIMZIN, DIMDEC }, lens);
for (const DIMZIN of [0, 8]) L({ DIMLUNIT: 1, DIMDEC: 3, DIMZIN });
for (const DIMZIN of [0, 1, 2, 3, 8, 12]) for (const DIMDEC of [0, 2]) L({ DIMLUNIT: 3, DIMZIN, DIMDEC }, [1234.5678, 0.125, 12, 7.999]);
for (const DIMZIN of [0, 1, 2, 3]) for (const DIMDEC of [0, 3, 6]) L({ DIMLUNIT: 4, DIMZIN, DIMDEC }, [1234.5678, 0.125, 12, 11.999, 0.5]);
for (const DIMFRAC of [0, 1, 2]) for (const DIMLUNIT of [4, 5]) L({ DIMLUNIT, DIMFRAC, DIMDEC: 4, DIMZIN: 0 }, [1234.5678, 0.125, 12.5]);
for (const DIMDEC of [0, 2, 8]) L({ DIMLUNIT: 5, DIMDEC }, [1234.5678, 0.125, 12, 0.0449]);
for (const DIMRND of [0.25, 5, 0.1, 0.333]) L({ DIMRND }, [1234.5678, 0.125, 12, 7.5]);
for (const DIMPOST of ['<> m', 'L=<>', 'pre <> suf', ' mm', '<>\\Xbelow']) L({ DIMPOST }, [1234.5678]);
L({ DIMDSEP: ',', DIMZIN: 0 }); L({ DIMLFAC: 0.001, DIMDEC: 3, DIMZIN: 0 }); L({ DIMLFAC: -2 }, [1234.5678]); L({ DIMLFAC: 0.1, DIMRND: 0.5 }, [1234.5678]);
for (const [DIMTP, DIMTM] of [[0.5, 0.25], [0.5, 0.5], [0, 0.25], [-0.1, 0.3], [0, 0]]) for (const DIMTZIN of [0, 8]) L({ DIMTOL: 1, DIMTP, DIMTM, DIMTZIN }, [1234.5678]);
for (const DIMTDEC of [0, 4]) { L({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25, DIMTDEC, DIMTZIN: 0 }, [1234.5678]); L({ DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25, DIMTDEC, DIMTZIN: 0 }, [1234.5678]); }
L({ DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25, DIMDEC: 3 }, [1234.5678, 0.125]); L({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.5, DIMPOST: 'a<>b' }, [1234.5678]); L({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25, DIMPOST: 'a<>b' }, [1234.5678]); L({ DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25, DIMPOST: 'a<>b' }, [1234.5678]);
L({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25, DIMLUNIT: 4, DIMDEC: 4, DIMTDEC: 4, DIMTZIN: 0, DIMZIN: 0 }, [1234.5678]); L({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25, DIMDSEP: ',' }, [1234.5678]); L({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25, DIMTFAC: 0.5 }, [1234.5678]);
L({ DIMALT: 1 }); for (const DIMALTZ of [0, 8]) for (const DIMALTU of [2, 4, 5, 6, 8]) L({ DIMALT: 1, DIMALTU, DIMALTZ, DIMALTD: 4 }, [1234.5678]);
L({ DIMALT: 1, DIMAPOST: '<> in', DIMALTRND: 0.5 }, [1234.5678]); L({ DIMALT: 1, DIMPOST: '<> mm', DIMAPOST: ' in' }, [1234.5678]); L({ DIMALT: 1, DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25 }, [1234.5678]);
for (const v of [{}, { DIMPOST: '<> m' }, { DIMPOST: 'X<>' }, { DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25 }, { DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.5 }, { DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25 }, { DIMALT: 1 }, { DIMLUNIT: 4, DIMDEC: 4 }, { DIMZIN: 0, DIMDEC: 3, DIMDSEP: ',' }]) { out1.push(['rad', 1234.5678, v]); out1.push(['dia', 1234.5678, v]); }
for (const v of [{}, { DIMARCSYM: 1 }, { DIMARCSYM: 2 }, { DIMPOST: 'X<>Y' }, { DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25 }]) out1.push(['arc', 1000, v]);
for (const DIMAUNIT of [0, 1, 2, 3]) for (const DIMADEC of [0, 1, 2, 3, 4, 6]) A({ DIMAUNIT, DIMADEC });
for (const DIMAZIN of [1, 2, 3]) for (const DIMAUNIT of [0, 1, 2, 3]) A({ DIMAUNIT, DIMADEC: 4, DIMAZIN }); A({ DIMADEC: -1, DIMDEC: 3 });
for (const v of [{ DIMPOST: '<> x' }, { DIMDSEP: ',' }, { DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25 }, { DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.5 }, { DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25 }, { DIMALT: 1 }, { DIMRND: 5 }]) A(v, [36.8698976]);
L({}, [2.675, 1.005, 0.345, 0.235, 0.045]); for (const t of ['W <> TYP', '[]', '<> []', ' ', 'A\\PB <>', '<>\\X[]']) out1.push(['txt', t, { DIMALT: 1 }]), out1.push(['txt', t, { DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25, DIMPOST: 'a<>b' }]);
L({ DIMZIN: 4 }, [0.0001]); L({ DIMZIN: 8 }, [0.0001]); L({ DIMZIN: 12 }, [0.0001]); L({ DIMDEC: 4 }, [1234567.891]); L({ DIMLUNIT: 3, DIMZIN: 0 }, [1234567.891]); L({ DIMLUNIT: 4, DIMDEC: 4, DIMZIN: 0 }, [1234567.891]); L({ DIMLUNIT: 6, DIMDEC: 3 }, [1234.5678]);
for (const v of [{ DIMPOST: ' mm' }, { DIMALT: 1, DIMAPOST: 'a[]b' }, { DIMALT: 1, DIMAPOST: ' in' }, { DIMPOST: ' mm', DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25 }]) out1.push(['rad', 1234.5678, v], ['dia', 1234.5678, v], ['len', 1234.5678, v], ['ang', 36.8698976, v]);
for (const [DIMZIN, DIMTZIN] of [[0, 8], [8, 0], [0, 0], [12, 4]]) L({ DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25, DIMZIN, DIMTZIN, DIMTDEC: 3 }, [1234.5, 0.125]);
for (const [DIMTP, DIMTM] of [[0.5, 0.5], [1.5, 0.5], [0.25, 2.5]]) L({ DIMTOL: 1, DIMTP, DIMTM, DIMTDEC: 0 }, [1234.5678]);
L({ DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25, DIMRND: 5 }, [1234.5678]); L({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25, DIMRND: 0.2 }, [1234.5678]);
for (const DIMLUNIT of [1, 3, 5]) for (const DIMFRAC of [0, 2]) L({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25, DIMLUNIT, DIMFRAC }, [1234.5678]);
for (const DIMLUNIT of [3, 4, 5]) L({ DIMLIM: 1, DIMTP: 14.5, DIMTM: 0.25, DIMLUNIT, DIMDEC: 4, DIMTDEC: 4, DIMTZIN: 0, DIMZIN: 0 }, [1234.5678]);
L({ DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25, DIMTFAC: 0.5 }, [1234.5678]); L({ DIMLUNIT: 4, DIMDEC: 4, DIMTFAC: 0.5 }, [1234.5678]); L({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.5, DIMTFAC: 0.5 }, [1234.5678]);
for (const DIMZIN of [5, 6, 7, 9, 10, 11, 13]) for (const DIMLUNIT of [3, 4]) L({ DIMZIN, DIMLUNIT, DIMDEC: 2 }, [0.25, 12, 18.5]);
for (const v of [{ DIMFRAC: 1, DIMALTU: 4 }, { DIMFRAC: 2, DIMALTU: 4 }, { DIMALTU: 7 }, { DIMALTU: 1 }, { DIMALTU: 3 }, { DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.5 }, { DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25 }, { DIMTOL: 1, DIMTP: 5, DIMTM: 2.5, DIMALTTZ: 8 }, { DIMRND: 5 }, { DIMLFAC: 2 }, { DIMDSEP: ',' }]) L({ DIMALT: 1, DIMALTD: 4, ...v }, [1234.5678]);
for (const DIMAUNIT of [1, 2, 3]) for (const DIMADEC of [2, 4]) A({ DIMAUNIT, DIMADEC, DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25 }, [36.8698976]);
A({ DIMAUNIT: 1, DIMADEC: 6, DIMDSEP: ',' }, [36.8698976]); A({ DIMAUNIT: 1, DIMADEC: 4 }, [29.9999999]); A({ DIMAUNIT: 1, DIMADEC: 6, DIMAZIN: 3 }, [45.5]);
L({ DIMRND: 0.25, DIMDEC: 4 }, [0.125, 0.375, 0.625, 0.875, 1.125, 2.625]); L({ DIMRND: 10 }, [5, 15, 25, 35]); L({ DIMLUNIT: 6, DIMDEC: 2, DIMZIN: 0 }, [1234567.891, 0.5]); L({ DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25, DIMPOST: ' mm' }, [1234.5678]); L({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.5, DIMPOST: ' mm' }, [1234.5678]); L({ DIMALT: 1, DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.25, DIMAPOST: ' in' }, [1234.5678]);
A({ DIMAUNIT: 2, DIMLIM: 1, DIMTP: 0.5, DIMTM: 0.25 }, [36.8698976]); A({ DIMTOL: 1, DIMTP: 0.5, DIMTM: 0.5, DIMTFAC: 0.5 }, [36.8698976]); L({ DIMLUNIT: 4, DIMDEC: 4, DIMTFAC: 0.5, DIMALT: 1, DIMALTU: 4, DIMALTD: 4 }, [1234.5678]);
const q = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"', n = v => typeof v === 'string' ? q(v) : Number.isInteger(v) ? String(v) : v < 0 ? '-' + String(-v) : String(v), REAL = /LFAC|RND|TP|TM$|ALTF|TFAC/;
const s = [fs.readFileSync(dump, 'latin1'), '(setvar "CMDECHO" 0) (setvar "OSMODE" 0) (setvar "INSUNITS" 4) (setvar "DIMASSOC" 1) (setvar "DIMTXT" 100.0) (setvar "DIMASZ" 80.0) (setvar "DIMTAD" 1)'];
let y = 0; for (const [k, x, v] of out1) {
  y += 3000; const set = Object.entries({ ...base, ...v }).map(([a, b]) => `(setvar "${a}" ${REAL.test(a) ? Number(b).toFixed(12) : n(b)})`).join(' '), P = (a, b) => `(list ${a.toFixed(10)} ${b.toFixed(10)} 0.0)`, r = x / 2;
  s.push(`(progn ${set} ${k === 'len' ? `(command "_.DIMALIGNED" ${P(0, y)} ${P(x, y)} ${P(x / 2, y + 300)})`
    : k === 'txt' ? `(command "_.DIMALIGNED" ${P(0, y)} ${P(1234.5678, y)} "_T" ${q(x)} ${P(600, y + 300)})`
      : k === 'ang' ? `(command "_.DIMANGULAR" "" ${P(0, y)} ${P(1000, y)} ${P(1000 * Math.cos(x * Math.PI / 180), y + 1000 * Math.sin(x * Math.PI / 180))} ${P(1500 * Math.cos(x * Math.PI / 360), y + 1500 * Math.sin(x * Math.PI / 360))})`
        : k === 'arc' ? `(command "_.ARC" "_C" ${P(0, y)} ${P(x, y)} ${P(0, y + x)}) (command "_.DIMARC" (list (entlast) ${P(x * Math.SQRT1_2, y + x * Math.SQRT1_2)}) ${P(x, y + x)})`
          : `(command "_.CIRCLE" ${P(0, y)} ${(k === 'rad' ? x : r).toFixed(10)}) (command "_.${k === 'rad' ? 'DIMRADIUS' : 'DIMDIAMETER'}" (list (entlast) ${P(k === 'rad' ? x : r, y)}) ${P(x + 300, y + 200)})`} (princ))`);
}
const f = p => p.replace(/\\/g, '/');
s.push(`(ax-dump "${f(tsv)}")`, '(setvar "FILEDIA" 0)', `(command "_.SAVEAS" "2018" "${f(dwg)}")`, '_.QUIT', '_Y', '');
fs.writeFileSync(out, s.join('\n'), 'latin1'); console.log(out1.length + ' dimensions');
