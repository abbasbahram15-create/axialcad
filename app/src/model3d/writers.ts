/** STL / OBJ / glTF / GLB writers and the mesh -> CAD entity mapping. Pure. */
import { fail, unitName, bounds, type Model, type RGB } from './model';
import { TRUE_COLOR, BYLAYER, type MeshE, type Op } from '../contracts';

const enc = new TextEncoder();
const needTris = (m: Model) => { if (!m.parts.some(p => p.indices.length)) fail('This model has no surfaces to export.'); };

/** `scale` = target units per source unit. */
export function writeSTL(m: Model, scale: number, unit: string): Uint8Array {
  needTris(m);
  const n = m.parts.reduce((s, p) => s + p.indices.length / 3, 0);
  const out = new Uint8Array(84 + n * 50), v = new DataView(out.buffer);
  out.set(enc.encode(`AxialCad binary STL units=${unit} Z-up`).subarray(0, 80));
  v.setUint32(80, n, true);
  let o = 84;
  for (const p of m.parts) {
    const P = p.positions, I = p.indices;
    for (let i = 0; i < I.length; i += 3) {
      const t = [0, 1, 2].map(k => { const a = I[i + k]! * 3; return [Math.fround(P[a]! * scale), Math.fround(P[a + 1]! * scale), Math.fround(P[a + 2]! * scale)]; });
      const [a, b, c] = t as [number[], number[], number[]];
      const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!, wx = c[0]! - a[0]!, wy = c[1]! - a[1]!, wz = c[2]! - a[2]!;
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.hypot(nx, ny, nz) || 1;
      for (const x of [nx / l, ny / l, nz / l, ...a, ...b, ...c]) { v.setFloat32(o, x, true); o += 4; }
      o += 2;
    }
  }
  return out;
}

const clean = (s: string) => s.replace(/[\s#]+/g, '_').slice(0, 80) || 'part';

export function writeOBJ(m: Model, scale: number, unit: string): Uint8Array {
  if (!m.parts.length && !m.lines.length) fail('This model has nothing to export.');
  const out: string[] = [`# AxialCad OBJ export`, `# units: ${unit} (OBJ has no unit field), Z-up`];
  const num = (x: number) => String(+(x * scale).toPrecision(12));
  let base = 1;
  for (const p of m.parts) {
    out.push(`o ${clean(p.name)}`);
    for (let i = 0; i < p.positions.length; i += 3) out.push(`v ${num(p.positions[i]!)} ${num(p.positions[i + 1]!)} ${num(p.positions[i + 2]!)}`);
    for (let i = 0; i < p.indices.length; i += 3) out.push(`f ${p.indices[i]! + base} ${p.indices[i + 1]! + base} ${p.indices[i + 2]! + base}`);
    base += p.positions.length / 3;
  }
  for (const l of m.lines) {
    out.push(`o ${clean(l.name)}`);
    for (let i = 0; i < l.positions.length; i += 3) out.push(`v ${num(l.positions[i]!)} ${num(l.positions[i + 1]!)} ${num(l.positions[i + 2]!)}`);
    for (let i = 0; i < l.positions.length / 3; i += 2) out.push(`l ${base + i} ${base + i + 1}`);
    base += l.positions.length / 3;
  }
  return enc.encode(out.join('\n') + '\n');
}

const toLinear = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;

/**
 * glTF 2.0 in meters, Y-up. Vertex data is float32 about the model center; the center offset is a node
 * translation (double precision JSON), so large site coordinates do not jitter.
 */
function buildGltf(m: Model, mmPerUnit: number): { json: any; bin: Uint8Array } {
  const b = bounds(m); if (!b) fail('This model has nothing to export.');
  const s = mmPerUnit / 1000;
  const c = [0, 1, 2].map(k => (b!.min[k]! + b!.max[k]!) / 2);
  const chunks: Uint8Array[] = [];
  let length = 0;
  const json: any = {
    asset: { version: '2.0', generator: 'AxialCad', extras: { sourceUnit: unitName(mmPerUnit), metresPerSourceUnit: s } },
    scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ name: m.name || 'model', translation: [c[0]! * s, c[2]! * s, -c[1]! * s], children: [] as number[] }],
    meshes: [], accessors: [], bufferViews: [], buffers: [], materials: [],
  };
  const view = (data: ArrayBufferView, target: number) => {
    const u = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    json.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: u.length, target });
    chunks.push(u); length += u.length;
    return json.bufferViews.length - 1;
  };
  const materials = new Map<string, number>();
  const material = (rgb: RGB | null) => {
    const col = rgb ?? [0.72, 0.74, 0.8];
    const key = col.join(',');
    let i = materials.get(key);
    if (i === undefined) {
      i = json.materials.push({ pbrMetallicRoughness: { baseColorFactor: [...col.map(toLinear), 1], metallicFactor: 0, roughnessFactor: 0.6 }, doubleSided: true }) - 1;
      materials.set(key, i);
    }
    return i;
  };
  const add = (name: string, positions: Float64Array, indices: Uint32Array | null, color: RGB | null, mode: number) => {
    const count = positions.length / 3;
    const f = new Float32Array(count * 3), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
      f[i * 3] = (positions[i * 3]! - c[0]!) * s;
      f[i * 3 + 1] = (positions[i * 3 + 2]! - c[2]!) * s;
      f[i * 3 + 2] = -(positions[i * 3 + 1]! - c[1]!) * s;
      for (let k = 0; k < 3; k++) { const x = f[i * 3 + k]!; if (x < min[k]!) min[k] = x; if (x > max[k]!) max[k] = x; }
    }
    const pa = json.accessors.push({ bufferView: view(f, 34962), componentType: 5126, count, type: 'VEC3', min, max }) - 1;
    const prim: any = { attributes: { POSITION: pa }, material: material(color), mode };
    if (indices) prim.indices = json.accessors.push({ bufferView: view(indices, 34963), componentType: 5125, count: indices.length, type: 'SCALAR' }) - 1;
    const mesh = json.meshes.push({ name, primitives: [prim] }) - 1;
    json.nodes[0].children.push(json.nodes.push({ name, mesh }) - 1);
  };
  for (const p of m.parts) if (p.indices.length) add(p.name, p.positions, p.indices, p.color, 4);
  for (const l of m.lines) if (l.positions.length) add(l.name, l.positions, null, l.color, 1);
  const bin = new Uint8Array(length);
  let o = 0;
  for (const u of chunks) { bin.set(u, o); o += u.length; }
  json.buffers.push({ byteLength: length });
  return { json, bin };
}

export function writeGLB(m: Model, mmPerUnit: number): Uint8Array {
  const { json, bin } = buildGltf(m, mmPerUnit);
  let head = enc.encode(JSON.stringify(json));
  const jl = (head.length + 3) & ~3, bl = (bin.length + 3) & ~3;
  const out = new Uint8Array(12 + 8 + jl + 8 + bl), v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, out.length, true);
  v.setUint32(12, jl, true); v.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jl); out.set(head, 20);
  v.setUint32(20 + jl, bl, true); v.setUint32(24 + jl, 0x004e4942, true);
  out.set(bin, 28 + jl);
  return out;
}

export function writeGLTF(m: Model, mmPerUnit: number): Uint8Array {
  const { json, bin } = buildGltf(m, mmPerUnit);
  let s = '';
  for (let i = 0; i < bin.length; i += 0x8000) s += String.fromCharCode.apply(null, bin.subarray(i, i + 0x8000) as any);
  json.buffers[0].uri = 'data:application/octet-stream;base64,' + btoa(s);
  return enc.encode(JSON.stringify(json));
}

// ------------------------------------------------------------------ mesh -> CAD entities
const layerName = (s: string) => s.replace(/[<>\/\\":;?*|=,`\u0000-\u001f]+/g, '_').trim().slice(0, 200) || 'Mesh';
const trueColor = (c: RGB) => TRUE_COLOR | (Math.round(c[0] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[2] * 255);
/** Polyface meshes index vertices with 16 bits. */
const CHUNK_FACES = 10000;

/** Ops that build the mesh in a blank drawing: one layer per part, meshes split into polyface-safe chunks. */
export function meshOps(m: Model, scale: number, idPrefix = 'n3d'): { ops: Op[]; faces: number } {
  needTris(m);
  const ops: Op[] = [];
  const layers = new Set<string>();
  let n = 0, faces = 0;
  for (const p of m.parts) {
    const layer = layerName(p.group.length ? p.group[0]! : p.name);
    if (!layers.has(layer) && layer !== '0') {
      layers.add(layer);
      ops.push({ k: 'layer+', l: { name: layer, color: 7, lt: 'Continuous', lw: -3, on: true, frozen: false, locked: false, plot: true } });
    }
    for (let start = 0; start < p.indices.length; start += CHUNK_FACES * 3) {
      const map = new Map<number, number>(), verts: number[] = [], f: number[][] = [];
      for (let i = start; i < Math.min(p.indices.length, start + CHUNK_FACES * 3); i += 3) {
        f.push([0, 1, 2].map(k => {
          const v = p.indices[i + k]!;
          let j = map.get(v);
          if (j === undefined) { j = map.size; map.set(v, j); verts.push(p.positions[v * 3]! * scale, p.positions[v * 3 + 1]! * scale, p.positions[v * 3 + 2]! * scale); }
          return j;
        }));
      }
      faces += f.length;
      const e: MeshE = { t: 'mesh', id: `${idPrefix}${n++}`, layer, color: p.color ? trueColor(p.color) : BYLAYER, lt: 'ByLayer', lts: 1, lw: -1, space: 'Model', verts, faces: f, src: 'convert' };
      ops.push({ k: 'add', e });
    }
  }
  return { ops, faces };
}
