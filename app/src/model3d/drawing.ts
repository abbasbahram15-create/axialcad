/** DWG/DXF model-space entities -> 3D lines and meshes (grouped by layer and color). Pure. */
import { t } from '../lib/i18n';
import { bulgeArc, flatten } from '../core/geom';
import { TRUE_COLOR, BYBLOCK, BYLAYER, type Ent, type BlockD, type LayerD, type V3 } from '../contracts';
import { INSUNITS_MM, type Model, type RGB } from './model';
import { compact, triangulate, MAX_TRIANGLES } from './parsers';

export interface DrawingInput { ents: Ent[]; blocks: BlockD[]; layers: LayerD[]; units: number; name: string }

const FIXED: RGB[] = [[1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1], [1, 0, 1], [0.91, 0.92, 0.97], [0.5, 0.5, 0.5], [0.75, 0.75, 0.75]];
const GRAYS = [0.2, 0.36, 0.52, 0.68, 0.84, 0.95];
/** AutoCAD Color Index -> sRGB. 7 is drawn light because the canvas is dark. */
export function aciRgb(i: number): RGB {
  if (i >= TRUE_COLOR) return [((i >> 16) & 255) / 255, ((i >> 8) & 255) / 255, (i & 255) / 255];
  if (i >= 1 && i <= 9) return FIXED[i - 1]!;
  if (i >= 250 && i <= 255) return [GRAYS[i - 250]!, GRAYS[i - 250]!, GRAYS[i - 250]!];
  if (i < 10 || i > 249) return FIXED[6]!;
  const h = Math.floor((i - 10) / 10) * 15 / 60, d = i % 10;
  const val = [1, 0.65, 0.5, 0.3, 0.15][d >> 1]!, sat = d % 2 ? 0.5 : 1;
  const f = (n: number) => { const k = (n + h) % 6; return val - val * sat * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}

/** row-major 3x4 affine */
type M = number[];
const ID: M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const mul = (a: M, b: M): M => {
  const o: M = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o.push(a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]! + (c === 3 ? a[r * 4 + 3]! : 0));
  return o;
};
const tx = (m: M, x: number, y: number, z: number): V3 => [m[0]! * x + m[1]! * y + m[2]! * z + m[3]!, m[4]! * x + m[5]! * y + m[6]! * z + m[7]!, m[8]! * x + m[9]! * y + m[10]! * z + m[11]!];

const TAU = Math.PI * 2;
const sweep = (a0: number, a1: number) => { let s = (a1 - a0) % TAU; if (s <= 1e-12) s += TAU; return s; };

function splinePoints(deg: number, ctrl: V3[], knots: number[], weights: number[]): V3[] {
  const n = ctrl.length - 1;
  if (deg < 1 || n < deg || knots.length < n + deg + 2) return [];
  const lo = knots[deg]!, hi = knots[n + 1]!;
  const steps = Math.min(4000, Math.max(16, (ctrl.length - deg) * 16));
  const out: V3[] = [];
  for (let s = 0; s <= steps; s++) {
    const u = lo + (hi - lo) * s / steps;
    let k = deg; while (k < n && knots[k + 1]! <= u) k++;
    const d: number[][] = [];
    for (let j = 0; j <= deg; j++) { const q = ctrl[k - deg + j]!, w = weights[k - deg + j] ?? 1; d.push([q[0] * w, q[1] * w, q[2] * w, w]); }
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
      const i = k - deg + j, den = knots[i + deg - r + 1]! - knots[i]!, a = den ? (u - knots[i]!) / den : 0;
      d[j] = d[j]!.map((x, c) => d[j - 1]![c]! * (1 - a) + x * a);
    }
    const h = d[deg]!;
    out.push([h[0]! / h[3]!, h[1]! / h[3]!, h[2]! / h[3]!]);
  }
  return out;
}

export function drawingToModel(doc: DrawingInput): Model {
  const layers = new Map(doc.layers.map(l => [l.name, l]));
  const blocks = new Map(doc.blocks.map(b => [b.name, b]));
  const lines = new Map<string, { layer: string; color: RGB; pos: number[] }>();
  const meshes = new Map<string, { layer: string; color: RGB; pos: number[]; idx: number[] }>();
  const skipped: Record<string, number> = {};
  let hiddenCount = 0, budget = 3_000_000, truncated = false;
  const skip = (k: string) => { skipped[k] = (skipped[k] ?? 0) + 1; };

  interface Ctx { m: M; layer: string; color: number; depth: number }
  const walk = (ents: Ent[], ctx: Ctx, stack: Set<string>, top: boolean) => {
    for (const e of ents) {
      if (budget <= 0) { truncated = true; return; }
      if (top && e.space !== 'Model') continue;
      const layer = e.layer === '0' && !top ? ctx.layer : e.layer;
      const L = layers.get(layer);
      if (e.hidden || (L && (!L.on || L.frozen))) { hiddenCount++; continue; }
      const colorNum = e.color === BYBLOCK ? ctx.color : e.color === BYLAYER ? layers.get(layer)?.color ?? 7 : e.color;
      const color = aciRgb(colorNum), key = layer + '\u0000' + color.join(',');
      const m = ctx.m;
      const path = (pts: V3[], closed = false) => {
        if (pts.length < 2) return;
        let l = lines.get(key); if (!l) lines.set(key, l = { layer, color, pos: [] });
        const w = pts.map(p => tx(m, p[0], p[1], p[2] || 0));
        for (let i = 1; i < w.length; i++) l.pos.push(...w[i - 1]!, ...w[i]!);
        if (closed && w.length > 2) l.pos.push(...w[w.length - 1]!, ...w[0]!);
        budget -= w.length;
      };
      const mesh = (verts: ArrayLike<number>, faces: number[][]) => {
        let g = meshes.get(key); if (!g) meshes.set(key, g = { layer, color, pos: [], idx: [] });
        const base = g.pos.length / 3, n = Math.floor(verts.length / 3);
        for (let i = 0; i < n; i++) g.pos.push(...tx(m, verts[i * 3]!, verts[i * 3 + 1]!, verts[i * 3 + 2]!));
        const flipped = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[1]! * (m[4]! * m[10]! - m[6]! * m[8]!) + m[2]! * (m[4]! * m[9]! - m[5]! * m[8]!) < 0;
        for (const f of faces) {
          const ids = f.filter((v, i) => v >= 0 && v < n && v !== f[(i + 1) % f.length]);
          if (ids.length < 3) continue;
          if (flipped) ids.reverse();
          triangulate(verts, ids, scratch);
          for (const v of scratch) g.idx.push(base + v);
          budget -= scratch.length / 3;
          scratch.length = 0;
        }
      };
      const arc = (c: V3, r: number, a0: number, sw: number) => {
        const n = Math.max(2, Math.ceil(sw / TAU * 96));
        path(Array.from({ length: n + 1 }, (_, i) => { const a = a0 + sw * i / n; return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]] as V3; }));
      };
      switch (e.t) {
        case 'line': path([e.a, e.b]); break;
        case 'circle': arc(e.c, e.r, 0, TAU); break;
        case 'arc': arc(e.c, e.r, e.a0, sweep(e.a0, e.a1)); break;
        case 'ellipse': {
          // minor axis: major rotated 90 degrees in the XY plane (contract stores no normal)
          const len = Math.hypot(e.maj[0], e.maj[1], e.maj[2]), xy = Math.hypot(e.maj[0], e.maj[1]) || 1;
          const u = e.maj, v = [-e.maj[1] / xy * len * e.ratio, e.maj[0] / xy * len * e.ratio, 0];
          const sw = sweep(e.a0, e.a1), n = Math.max(8, Math.ceil(sw / TAU * 128));
          path(Array.from({ length: n + 1 }, (_, i) => { const t = e.a0 + sw * i / n, c = Math.cos(t), s = Math.sin(t); return [e.c[0] + u[0] * c + v[0]! * s, e.c[1] + u[1] * c + v[1]! * s, e.c[2] + u[2] * c] as V3; }));
          break;
        }
        case 'poly': {
          const out: V3[] = [], n = e.closed ? e.pts.length : e.pts.length - 1;
          const radius = (a: number[], b: number[]) => Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
          if (e.pts.length) out.push([e.pts[0]![0], e.pts[0]![1], e.z]);
          for (let i = 0; i < n; i++) {
            const a = e.pts[i]!, b = e.pts[(i + 1) % e.pts.length]!;
            const c = bulgeArc([a[0], a[1]], [b[0], b[1]], a[2]);
            const pts = c.k === 'arc' ? flatten(c, Math.max(radius(a, b), c.r) * 5e-4) : [[a[0], a[1]], [b[0], b[1]]];
            for (let j = 1; j < pts.length; j++) out.push([pts[j]![0]!, pts[j]![1]!, e.z]);
          }
          path(out);
          break;
        }
        case 'poly3': path(e.pts, e.closed); break;
        case 'spline': {
          const pts = splinePoints(e.deg, e.ctrl, e.knots, e.weights);
          if (pts.length) path(pts);
          else if (e.fit.length > 1) { path(e.fit, e.closed); skip('spline drawn as straight segments'); }
          else skip('spline');
          break;
        }
        case 'face': {
          if (e.pts.length < 3) break;
          mesh(e.pts.flat(), [e.pts.map((_, i) => i)]);
          break;
        }
        case 'mesh': mesh(e.verts, e.faces); break;
        case 'ray': skip('ray / construction line'); break;
        case 'leader': path(e.pts); break;
        case 'mleader': for (const l of e.lines) path(l); if (e.s) skip('text'); break;
        case 'hatch': for (const p of e.paths) path(p.pts.map(q => [q[0], q[1], 0] as V3), true); skip('hatch fill (outline only)'); break;
        case 'wipeout': path(e.pts.map(q => [q[0], q[1], 0] as V3), true); break;
        case 'insert': case 'dim': {
          const name = e.t === 'insert' ? e.block : e.block;
          const b = name ? blocks.get(name) : undefined;
          if (!b) {
            if (e.t === 'dim') { path(e.pts); skip('dimension without graphics (definition points only)'); }
            else skip('insert of a missing block');
            break;
          }
          if (stack.has(name) || ctx.depth > 16) { skip('recursive block'); break; }
          stack.add(name);
          const inner = { layer, color: colorNum, depth: ctx.depth + 1 };
          if (e.t === 'dim') walk(b.ents, { ...inner, m }, stack, false);
          else {
            const c = Math.cos(e.rot), s = Math.sin(e.rot);
            for (let col = 0; col < Math.max(1, e.cols); col++) for (let row = 0; row < Math.max(1, e.rows); row++) {
              const ox = col * e.dx, oy = row * e.dy;
              const place: M = [c * e.sx, -s * e.sy, 0, e.p[0] + c * ox - s * oy, s * e.sx, c * e.sy, 0, e.p[1] + s * ox + c * oy, 0, 0, e.sz, e.p[2]];
              const toBase: M = [1, 0, 0, -b.base[0], 0, 1, 0, -b.base[1], 0, 0, 1, -b.base[2]];
              walk(b.ents, { ...inner, m: mul(m, mul(place, toBase)) }, stack, false);
              if (budget <= 0) break;
            }
            for (const a of e.attribs) if (!a.invisible) skip('text');
          }
          stack.delete(name);
          break;
        }
        case 'text': case 'mtext': skip('text'); break;
        case 'point': skip('point'); break;
        case 'image': skip('image'); break;
        case 'viewport': break;
        case 'other': skip(e.sat ? '3D solid / ACIS body (not tessellated; SAT can be extracted)' : e.kind); break;
      }
    }
  };
  const scratch: number[] = [];
  walk(doc.ents, { m: ID, layer: '0', color: 7, depth: 0 }, new Set(), true);

  const warnings: string[] = [];
  for (const [k, n] of Object.entries(skipped)) warnings.push(t('Not shown in 3D: {a} × {b}.', { a: n, b: k }));
  if (hiddenCount) warnings.push(t('{a} entities on hidden or frozen layers are not included.', { a: hiddenCount }));
  if (truncated || [...meshes.values()].reduce((s, g) => s + g.idx.length / 3, 0) > MAX_TRIANGLES) warnings.push('The drawing is too large: only part of it is shown.');
  return {
    name: doc.name, format: 'Drawing', warnings, mmPerUnit: INSUNITS_MM[doc.units] ?? null,
    parts: [...meshes.values()].filter(g => g.idx.length).map(g => compact({ name: g.layer, group: [g.layer], positions: g.pos, indices: g.idx, color: g.color })),
    lines: [...lines.values()].map(l => ({ name: l.layer, group: [l.layer], positions: Float64Array.from(l.pos), color: l.color })),
  };
}

/** ACIS SAT text carried by entities of this drawing, model space and blocks. */
export function satBodies(ents: Ent[], blocks: BlockD[] = []): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  const scan = (list: Ent[]) => { for (const e of list) if (e.t === 'other' && e.sat) out.push({ name: `${e.kind || 'body'}-${e.id}.sat`.replace(/[^\w.\-]+/g, '_'), text: e.sat }); };
  scan(ents);
  for (const b of blocks) scan(b.ents);
  return out;
}
