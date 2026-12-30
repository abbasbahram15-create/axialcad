/** One of every entity type AxialCad can write, in a new millimeter drawing. */
import type { Ent, Op } from '../src/contracts';
import { CadEngine } from '../src/cad/engine';

export const HALF = Math.PI / 2;

export const base = (id: string) => ({ id, layer: 'WALLS', color: 1, lt: 'ByLayer', lts: 1, lw: -1, space: 'Model' });
export const text = (id: string) => ({ ...base(id), t: 'text' as const, p: [1, 2, 0] as [number, number, number], s: 'héllo Ω غرفة', height: 2.5, rot: 0.3, h: 1 as const, v: 2 as const, style: 'Standard', wf: 0.9, obl: 0 });
export const dim = (id: string, kind: any, pts: any[], extra: object = {}) => ({ ...base(id), t: 'dim' as const, kind, pts, rot: 0, textPos: null, text: '', value: 0, style: 'Standard', block: '', th: 2.5, arrow: 2.5, prec: 2, ...extra });

/** one of every writable entity type */
export const samples: Ent[] = [
  { ...base('n1'), t: 'line', a: [0, 0, 0], b: [4000, 3000, 0] },
  { ...base('n2'), t: 'point', p: [1, 2, 3] },
  { ...base('n3'), t: 'circle', c: [10, 20, 0], r: 5 },
  { ...base('n4'), t: 'arc', c: [10, 20, 0], r: 5, a0: 0.5, a1: 2.5 },
  { ...base('n5'), t: 'ellipse', c: [1, 1, 0], maj: [10, 0, 0], ratio: 0.5, a0: 0.25, a1: 3 },
  { ...base('n6'), t: 'poly', pts: [[0, 0, 0.5], [5, 0, 0], [5, 5, -0.25]], closed: true, z: 2, width: 0 },
  { ...base('n7'), t: 'poly', pts: [[0, 0, 0], [5, 0, 1], [5, 5, 0]], closed: false, z: 0, width: 0.5, heavy: true },
  { ...base('n8'), t: 'poly3', pts: [[0, 0, 0], [1, 2, 3], [4, 5, 6]], closed: false },
  { ...base('n9'), t: 'spline', deg: 3, ctrl: [[0, 0, 0], [1, 2, 0], [3, 2, 0], [4, 0, 0]], knots: [0, 0, 0, 0, 1, 1, 1, 1], weights: [], fit: [], closed: false },
  text('n10'),
  { ...base('n11'), t: 'mtext', p: [3, 4, 0], s: '{\\H2x;Room} 1\\Pline two é', height: 3, rot: 0.5, width: 40, attach: 5, style: 'Standard', ls: 1 },
  { ...base('n12'), t: 'insert', block: 'B1', p: [100, 100, 0], sx: 2, sy: 2, sz: 1, rot: HALF, cols: 1, rows: 1, dx: 0, dy: 0, attribs: [{ tag: 'NAME', text: { ...text('a1'), s: 'door', h: 0, v: 0 } }] },
  { ...base('n13'), t: 'hatch', paths: [{ pts: [[0, 0, 0], [5, 0, 0.5], [5, 5, 0]], outer: true }], pattern: 'SOLID', solid: true, scale: 1, angle: 0, lines: [] },
  { ...base('n14'), t: 'hatch', paths: [{ pts: [[0, 0, 0], [8, 0, 0], [8, 8, 0]], outer: true }], pattern: 'ANSI31', solid: false, scale: 2, angle: 0.5, lines: [[0.75, 0, 0, -0.5, 0.5]] },
  dim('n15', 'linear', [[0, 0, 0], [10, 5, 0], [5, 12, 0]]),
  dim('n16', 'aligned', [[0, 0, 0], [3, 4, 0], [0, 6, 0]], { text: 'W <>' }),
  dim('n17', 'ang2', [[0, 0, 0], [10, 0, 0], [0, 0, 0], [0, 10, 0], [6, 6, 0]]),
  dim('n18', 'ang3', [[0, 0, 0], [10, 0, 0], [0, 10, 0], [5, 5, 0]]),
  dim('n19', 'radius', [[0, 0, 0], [3, 0, 0], [6, 0, 0]]),
  dim('n20', 'diameter', [[-3, 0, 0], [3, 0, 0], [6, 1, 0]]),
  dim('n21', 'ordinate', [[0, 0, 0], [3, 4, 0], [3, 9, 0]], { yd: false }),
  dim('n22', 'arclen', [[0, 0, 0], [10, 0, 0], [0, 10, 0], [8, 8, 0]]),
  { ...base('n23'), t: 'leader', pts: [[0, 0, 0], [5, 5, 0], [9, 5, 0]], arrow: 0.18, hasArrow: true },
  { ...base('n24'), t: 'mleader', lines: [[[0, 0, 0], [5, 5, 0], [8, 5, 0]]], landing: [8, 5, 0], p: [10, 5, 0], s: 'note', height: 2, arrow: 2, attach: 1, rot: 0 },
  { ...base('n25'), t: 'face', kind: 'solid', pts: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]], hiddenEdges: 0 },
  { ...base('n26'), t: 'face', kind: 'face3d', pts: [[0, 0, 0], [2, 0, 1], [2, 2, 2]], hiddenEdges: 1 },
  { ...base('n27'), t: 'mesh', verts: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1], faces: [[0, 1, 2], [0, 1, 3]], src: 'mesh' },
  { ...base('n28'), t: 'image', p: [1, 1, 0], u: [0.1, 0, 0], v: [0, 0.1, 0], w: 100, h: 50, path: 'site.png' },
  { ...base('n29'), t: 'wipeout', pts: [[0, 0], [4, 0], [2, 3]] },
  { ...base('n30'), t: 'ray', p: [1, 1, 0], d: [1, 0, 0], both: false },
  { ...base('n31'), t: 'ray', p: [1, 1, 0], d: [0, 1, 0], both: true },
  { ...base('n32'), t: 'viewport', c: [100, 100, 0], w: 200, h: 100, vc: [50, 60, 0], vh: 500, twist: 0, frozen: [], on: true, space: 'Layout1' },
  // mirrored (normal 0,0,-1) geometry given in WCS
  { ...base('n33'), t: 'arc', c: [10, 20, 0], r: 5, a0: 0.5, a1: 2.5, flip: true },
  { ...base('n34'), t: 'poly', pts: [[0, 0, 0.5], [5, 0, 0], [5, 5, 0]], closed: true, z: 0, width: 0, flip: true },
  { ...base('n35'), t: 'circle', c: [7, 8, 0], r: 2, flip: true },
  { ...base('n36'), t: 'ellipse', c: [1, 1, 0], maj: [10, 0, 0], ratio: 0.5, a0: 0.25, a1: 3, flip: true },
];

export const setup: Op[] = [
  { k: 'layer+', l: { name: 'WALLS', color: 3, lt: 'Continuous', lw: 25, on: true, frozen: false, locked: false, plot: true } },
  { k: 'block+', b: { name: 'B1', base: [0, 0, 0], anon: false, xref: null, desc: 'test', ents: [{ ...base('b1'), layer: '0', t: 'circle', c: [0, 0, 0], r: 1 }] } },
];
export const build = () => {
  const engine = new CadEngine();
  engine.blank(4);
  engine.apply([...setup, ...samples.map((e): Op => ({ k: 'add', e }))]);
  return engine;
};
