/**
 * Neutral mesh model shared by the importers, exporters and the viewer. Pure: no DOM, no three.
 * Coordinates are Z-up, in the source file's own unit; `mmPerUnit` says how big that unit is (null = the file does not say).
 */
import { t } from '../lib/i18n';
export type RGB = [number, number, number];

export interface Part {
  name: string;
  /** Object tree path, outermost first (assembly nodes or layer). */
  group: string[];
  positions: Float64Array;
  indices: Uint32Array;
  /** sRGB 0..1 */
  color: RGB | null;
}
export interface LineSet {
  name: string;
  group: string[];
  /** xyz pairs: every two points are one segment */
  positions: Float64Array;
  color: RGB | null;
}
export interface Model {
  name: string;
  format: string;
  parts: Part[];
  lines: LineSet[];
  mmPerUnit: number | null;
  warnings: string[];
}

export class ConvertError extends Error {}
export const fail = (msg: string): never => { throw new ConvertError(t(msg)); };

/** $INSUNITS -> millimeters */
export const INSUNITS_MM: Record<number, number> = { 1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1e6, 8: 2.54e-5, 9: 0.0254, 10: 914.4, 11: 1e-7, 12: 1e-6, 13: 0.001, 14: 100 };

export function unitName(mm: number | null): string {
  if (mm === null) return 'unknown unit';
  const hit = ([[1, 'mm'], [10, 'cm'], [1000, 'm'], [25.4, 'in'], [304.8, 'ft'], [914.4, 'yd'], [0.001, 'µm'], [100, 'dm'], [1e6, 'km']] as [number, string][]).find(u => Math.abs(u[0] - mm) < u[0] * 1e-9);
  return hit ? hit[1] : `${+mm.toPrecision(6)} mm`;
}

export function triangleCount(m: Model): number { return m.parts.reduce((s, p) => s + p.indices.length / 3, 0); }
export function segmentCount(m: Model): number { return m.lines.reduce((s, l) => s + l.positions.length / 6, 0); }

export type Box = { min: [number, number, number]; max: [number, number, number] };
export function bounds(m: { parts: Part[]; lines: LineSet[] }): Box | null {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const add = (a: ArrayLike<number>, i: number) => { for (let k = 0; k < 3; k++) { const v = a[i + k]!; if (v < min[k]!) min[k] = v; if (v > max[k]!) max[k] = v; } };
  for (const p of m.parts) for (let i = 0; i < p.indices.length; i++) add(p.positions, p.indices[i]! * 3);
  for (const l of m.lines) for (let i = 0; i < l.positions.length; i += 3) add(l.positions, i);
  return min[0] <= max[0] ? { min, max } : null;
}

/** Signed volume by the divergence theorem, about the bbox center. Only meaningful for closed, consistently wound meshes. */
export function volume(m: Model): number {
  const b = bounds(m); if (!b) return 0;
  const c = [0, 1, 2].map(k => (b.min[k]! + b.max[k]!) / 2) as [number, number, number];
  let v = 0;
  for (const p of m.parts) {
    const P = p.positions, I = p.indices;
    for (let i = 0; i < I.length; i += 3) {
      const a = I[i]! * 3, d = I[i + 1]! * 3, e = I[i + 2]! * 3;
      const ax = P[a]! - c[0], ay = P[a + 1]! - c[1], az = P[a + 2]! - c[2];
      const bx = P[d]! - c[0], by = P[d + 1]! - c[1], bz = P[d + 2]! - c[2];
      const cx = P[e]! - c[0], cy = P[e + 1]! - c[1], cz = P[e + 2]! - c[2];
      v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    }
  }
  return v;
}

export interface Topology {
  /** pairs of welded-vertex positions (xyz xyz) for feature and boundary edges */
  sharp: number[];
  /** smooth interior edges: [ax ay az bx by bz n1x n1y n1z n2x n2y n2z] per edge (silhouette candidates) */
  smooth: number[];
  /** every edge used by exactly two triangles */
  closed: boolean;
}

/** Weld coincident vertices and classify edges. `crease` in degrees. */
export function topology(p: Part, crease = 25): Topology {
  const P = p.positions, I = p.indices;
  let ext = 0;
  for (let i = 0; i < P.length; i++) { const a = Math.abs(P[i]! - P[i % 3]!); if (a > ext) ext = a; }
  const q = (ext || 1) * 1e-7;
  const ids = new Map<string, number>(), rep: number[] = [];
  const weld = new Int32Array(P.length / 3);
  for (let v = 0; v < weld.length; v++) {
    const k = `${Math.round((P[v * 3]! - P[0]!) / q)},${Math.round((P[v * 3 + 1]! - P[1]!) / q)},${Math.round((P[v * 3 + 2]! - P[2]!) / q)}`;
    let id = ids.get(k);
    if (id === undefined) { id = rep.length; ids.set(k, id); rep.push(v); }
    weld[v] = id;
  }
  const normals: number[] = [];
  const edges = new Map<number, { a: number; b: number; t: number[] }>();
  const n = rep.length;
  for (let t = 0; t * 3 < I.length; t++) {
    const v = [I[t * 3]!, I[t * 3 + 1]!, I[t * 3 + 2]!];
    const [a, b, c] = v.map(i => i * 3) as [number, number, number];
    const ux = P[b]! - P[a]!, uy = P[b + 1]! - P[a + 1]!, uz = P[b + 2]! - P[a + 2]!;
    const vx = P[c]! - P[a]!, vy = P[c + 1]! - P[a + 1]!, vz = P[c + 2]! - P[a + 2]!;
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const l = Math.hypot(x, y, z);
    if (l > 0) { x /= l; y /= l; z /= l; }
    normals.push(x, y, z);
    const w = v.map(i => weld[i]!);
    if (w[0] === w[1] || w[1] === w[2] || w[0] === w[2]) continue;
    for (let e = 0; e < 3; e++) {
      const s = w[e]!, d = w[(e + 1) % 3]!;
      const key = Math.min(s, d) * n + Math.max(s, d);
      let E = edges.get(key);
      if (!E) edges.set(key, E = { a: s, b: d, t: [] });
      E.t.push(t);
    }
  }
  const cos = Math.cos(crease * Math.PI / 180);
  const out: Topology = { sharp: [], smooth: [], closed: edges.size > 0 };
  const pos = (id: number) => { const v = rep[id]! * 3; return [P[v]!, P[v + 1]!, P[v + 2]!]; };
  for (const E of edges.values()) {
    if (E.t.length !== 2) { out.closed = false; out.sharp.push(...pos(E.a), ...pos(E.b)); continue; }
    const i = E.t[0]! * 3, j = E.t[1]! * 3;
    const d = normals[i]! * normals[j]! + normals[i + 1]! * normals[j + 1]! + normals[i + 2]! * normals[j + 2]!;
    if (d < cos) out.sharp.push(...pos(E.a), ...pos(E.b));
    // coplanar neighbours can never form a silhouette
    else if (d < 0.99999) out.smooth.push(...pos(E.a), ...pos(E.b), normals[i]!, normals[i + 1]!, normals[i + 2]!, normals[j]!, normals[j + 1]!, normals[j + 2]!);
  }
  return out;
}
