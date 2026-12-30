/** Own STL / OBJ / MTL / glTF / GLB readers. Pure; every malformed input ends in a ConvertError. */
import { t, t as tr } from '../lib/i18n';
import { fail, ConvertError, type Model, type Part, type LineSet, type RGB } from './model';

export type SideFiles = Map<string, Uint8Array>;
export const MAX_TRIANGLES = 4_000_000;
const tooBig = () => fail(t('This model has more than {a} triangles, too large for this device.', { a: MAX_TRIANGLES.toLocaleString('en') }));

export const baseName = (p: string) => p.replace(/\\/g, '/').split('/').pop()!.toLowerCase();
export const sideFile = (side: SideFiles | undefined, ref: string): Uint8Array | undefined => {
  if (!side) return undefined;
  let want = ref; try { want = decodeURIComponent(ref); } catch { /* keep raw */ }
  want = baseName(want);
  for (const [k, v] of side) if (baseName(k) === want) return v;
  return undefined;
};
const text = (b: Uint8Array) => new TextDecoder().decode(b);

function soup(name: string, pos: number[], color: RGB | null = null, group: string[] = []): Part {
  const idx = new Uint32Array(pos.length / 3);
  for (let i = 0; i < idx.length; i++) idx[i] = i;
  return { name, group, positions: Float64Array.from(pos), indices: idx, color };
}

// ------------------------------------------------------------------ STL
export function parseSTL(b: Uint8Array, name: string): Model {
  const warnings: string[] = [];
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = b.length >= 84 ? view.getUint32(80, true) : -1;
  const solid = /^\s*solid/i.test(text(b.subarray(0, 256)));
  const exact = n >= 0 && b.length === 84 + n * 50;
  const ascii = !exact && solid && !b.subarray(0, 4096).includes(0);
  const pos: number[] = [];
  if (ascii) {
    const s = text(b);
    if (!/endsolid[^\n]*\s*$/i.test(s)) fail('Truncated ASCII STL: the closing "endsolid" line is missing.');
    const tok = s.split(/\s+/).filter(Boolean);
    let inSolid = false, verts = -1;
    for (let i = 0; i < tok.length; i++) {
      const w = tok[i]!.toLowerCase();
      if (w === 'solid' || w === 'endsolid') {
        if (verts >= 0) fail('Damaged ASCII STL: a facet is not closed.');
        inSolid = w === 'solid';
        // the rest of the line is a free-text name
        while (i + 1 < tok.length && !/^(facet|endsolid|solid)$/i.test(tok[i + 1]!)) i++;
      } else if (w === 'facet') {
        if (!inSolid || verts >= 0) fail('Damaged ASCII STL: unexpected facet.');
        verts = 0;
      } else if (w === 'vertex') {
        if (verts < 0) fail('Damaged ASCII STL: vertex outside a facet.');
        for (let k = 0; k < 3; k++) { const v = Number(tok[++i]); if (!Number.isFinite(v)) fail('Damaged ASCII STL: a coordinate is not a number.'); pos.push(v); }
        verts++;
      } else if (w === 'endfacet') {
        if (verts !== 3) fail('Damaged ASCII STL: a facet does not have 3 vertices.');
        verts = -1;
        if (pos.length / 9 > MAX_TRIANGLES) tooBig();
      } else if (w === 'normal') i += 3;
      else if (w !== 'outer' && w !== 'loop' && w !== 'endloop') fail(t('Damaged ASCII STL: unexpected "{a}".', { a: tok[i]!.slice(0, 20) }));
    }
    if (verts >= 0) fail('Truncated ASCII STL.');
  } else {
    if (n < 0) fail('Not an STL file: too short.');
    if (b.length < 84 + n * 50) fail(t('Truncated or damaged STL: the header promises {a} triangles but the file is too short.', { a: n }));
    if (n > MAX_TRIANGLES) tooBig();
    if (b.length > 84 + n * 50) warnings.push(t('{a} extra bytes after the last STL triangle were ignored.', { a: b.length - 84 - n * 50 }));
    for (let t = 0; t < n; t++) {
      for (let v = 0; v < 9; v++) {
        const x = view.getFloat32(84 + t * 50 + 12 + v * 4, true);
        if (!Number.isFinite(x)) fail('Damaged STL: a coordinate is not a finite number.');
        pos.push(x);
      }
    }
  }
  if (!pos.length) fail('The STL file contains no triangles.');
  return { name, format: ascii ? 'STL (ASCII)' : 'STL (binary)', parts: [soup(name, pos)], lines: [], mmPerUnit: null, warnings };
}

// ------------------------------------------------------------------ OBJ / MTL
export function parseMTL(b: Uint8Array): Map<string, RGB> {
  const out = new Map<string, RGB>();
  let cur = '';
  for (const line of text(b).split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    if (t[0] === 'newmtl') cur = t.slice(1).join(' ');
    else if (t[0] === 'Kd' && cur) { const c = t.slice(1, 4).map(Number); if (c.length === 3 && c.every(Number.isFinite)) out.set(cur, c as RGB); }
  }
  return out;
}

const OBJ_IGNORED = new Set(['vt', 'vn', 's', 'mg', 'vp', 'p', 'cstype', 'deg', 'bmat', 'step', 'curv', 'curv2', 'surf', 'parm', 'trim', 'hole', 'scrv', 'sp', 'end', 'con', 'bevel', 'c_interp', 'd_interp', 'lod', 'shadow_obj', 'trace_obj', 'ctech', 'stech', 'usemap', 'maplib']);

export function parseOBJ(b: Uint8Array, name: string, side?: SideFiles): Model {
  if (b.subarray(0, 8192).includes(0)) fail('Not an OBJ file: it contains binary data.');
  const src = text(b).replace(/\\\r?\n/g, ' ');
  const V: number[] = [], warnings: string[] = [];
  const mtl = new Map<string, RGB>(), missing = new Set<string>(), mtlFiles: string[] = [];
  let group = name, material = '', unknown = 0, freeform = 0, points = 0;
  const parts = new Map<string, { group: string; mat: string; idx: number[] }>();
  const lines = new Map<string, number[]>();
  let tris = 0, ln = 0;
  const vert = (tok: string) => {
    const s = tok.split('/')[0]!;
    let i = Number(s);
    if (!Number.isInteger(i) || i === 0) fail(t('Damaged OBJ: bad vertex reference on line {a}.', { a: ln }));
    i = i < 0 ? V.length / 3 + i : i - 1;
    if (i < 0 || i >= V.length / 3) fail(t('Damaged or truncated OBJ: line {a} refers to a vertex that does not exist.', { a: ln }));
    return i;
  };
  for (const raw of src.split(/\r?\n|\r/)) {
    ln++;
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const t = line.split(/\s+/);
    const k = t[0]!;
    if (k === 'v') {
      const x = Number(t[1]), y = Number(t[2]), z = Number(t[3]);
      if (t.length < 4 || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) fail(tr('Damaged or truncated OBJ: bad vertex on line {a}.', { a: ln }));
      V.push(x, y, z);
    } else if (k === 'f') {
      if (t.length < 4) fail(tr('Damaged or truncated OBJ: face with fewer than 3 vertices on line {a}.', { a: ln }));
      const ids = t.slice(1).map(vert);
      const key = group + '\u0000' + material;
      let p = parts.get(key);
      if (!p) parts.set(key, p = { group, mat: material, idx: [] });
      triangulate(V, ids, p.idx);
      if ((tris += ids.length - 2) > MAX_TRIANGLES) tooBig();
    } else if (k === 'l') {
      const ids = t.slice(1).map(vert);
      let l = lines.get(group); if (!l) lines.set(group, l = []);
      for (let i = 1; i < ids.length; i++) for (const id of [ids[i - 1]!, ids[i]!]) l.push(V[id * 3]!, V[id * 3 + 1]!, V[id * 3 + 2]!);
    } else if (k === 'o' || k === 'g') group = t.slice(1).join(' ') || name;
    else if (k === 'usemtl') material = t.slice(1).join(' ');
    else if (k === 'mtllib') mtlFiles.push(line.slice(6).trim());
    else if (k === 'p') points++;
    else if (k === 'curv' || k === 'curv2' || k === 'surf') freeform++;
    else if (!OBJ_IGNORED.has(k)) unknown++;
  }
  if (!parts.size && !lines.size) fail('The OBJ file contains no faces or lines.');
  if (unknown > V.length / 3 + tris) fail('Not an OBJ file: most lines are not OBJ statements.');
  for (const f of mtlFiles) {
    const data = sideFile(side, f);
    if (data) for (const [k, v] of parseMTL(data)) mtl.set(k, v);
    else missing.add(f);
  }
  if (missing.size) warnings.push(t('Material file not supplied ({a}); default color used.', { a: [...missing].join(', ') }));
  if (unknown) warnings.push(t('{a} unrecognised OBJ lines were skipped.', { a: unknown }));
  if (freeform) warnings.push(t('{a} free-form curve/surface statements are not supported and were skipped.', { a: freeform }));
  if (points) warnings.push(t('{a} point statements were skipped.', { a: points }));
  const out: Part[] = [...parts.values()].map(p => compact({ name: p.mat ? `${p.group} (${p.mat})` : p.group, group: [], positions: V as any, indices: p.idx as any, color: mtl.get(p.mat) ?? null }));
  const ls: LineSet[] = [...lines].map(([g, pos]) => ({ name: g, group: [], positions: Float64Array.from(pos), color: null }));
  return { name, format: 'OBJ', parts: out, lines: ls, mmPerUnit: null, warnings };
}

/** Keep only the vertices a part uses. */
export function compact(p: { name: string; group: string[]; positions: ArrayLike<number>; indices: ArrayLike<number>; color: RGB | null }): Part {
  const map = new Map<number, number>(), pos: number[] = [];
  const idx = new Uint32Array(p.indices.length);
  for (let i = 0; i < p.indices.length; i++) {
    const v = p.indices[i]!;
    let j = map.get(v);
    if (j === undefined) { j = map.size; map.set(v, j); pos.push(p.positions[v * 3]!, p.positions[v * 3 + 1]!, p.positions[v * 3 + 2]!); }
    idx[i] = j;
  }
  return { name: p.name, group: p.group, positions: Float64Array.from(pos), indices: idx, color: p.color };
}

/** Ear-clip a planar polygon given as vertex ids; appends triangles to `out`. */
export function triangulate(V: ArrayLike<number>, ids: number[], out: number[]): void {
  if (ids.length === 3) { out.push(ids[0]!, ids[1]!, ids[2]!); return; }
  // Newell normal, then drop the dominant axis
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < ids.length; i++) {
    const a = ids[i]! * 3, b = ids[(i + 1) % ids.length]! * 3;
    nx += (V[a + 1]! - V[b + 1]!) * (V[a + 2]! + V[b + 2]!);
    ny += (V[a + 2]! - V[b + 2]!) * (V[a]! + V[b]!);
    nz += (V[a]! - V[b]!) * (V[a + 1]! + V[b + 1]!);
  }
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  const [u, v, sign] = ax >= ay && ax >= az ? [1, 2, Math.sign(nx)] : ay >= az ? [2, 0, Math.sign(ny)] : [0, 1, Math.sign(nz)];
  const P = (id: number) => [V[id * 3 + u!]!, V[id * 3 + v!]!] as const;
  const cross = (a: number, b: number, c: number) => { const [p, q, r] = [P(a), P(b), P(c)]; return ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) * sign!; };
  const rest = ids.slice();
  let guard = rest.length * rest.length;
  while (rest.length > 3 && guard-- > 0) {
    let cut = -1;
    for (let i = 0; i < rest.length && cut < 0; i++) {
      const a = rest[(i + rest.length - 1) % rest.length]!, b = rest[i]!, c = rest[(i + 1) % rest.length]!;
      if (cross(a, b, c) <= 0) continue;
      if (rest.some(p => p !== a && p !== b && p !== c && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0)) continue;
      cut = i;
    }
    if (cut < 0) break;
    out.push(rest[(cut + rest.length - 1) % rest.length]!, rest[cut]!, rest[(cut + 1) % rest.length]!);
    rest.splice(cut, 1);
  }
  for (let i = 2; i < rest.length; i++) out.push(rest[0]!, rest[i - 1]!, rest[i]!);
}

// ------------------------------------------------------------------ glTF / GLB
const COMP: Record<number, [number, string, number]> = {
  5120: [1, 'getInt8', 127], 5121: [1, 'getUint8', 255], 5122: [2, 'getInt16', 32767],
  5123: [2, 'getUint16', 65535], 5125: [4, 'getUint32', 4294967295], 5126: [4, 'getFloat32', 1],
};
const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

const dataUri = (uri: string): Uint8Array => {
  const i = uri.indexOf(',');
  if (i < 0 || !/;base64$/i.test(uri.slice(0, i))) fail('Unsupported data URI in glTF.');
  const s = atob(uri.slice(i + 1));
  const out = new Uint8Array(s.length);
  for (let k = 0; k < s.length; k++) out[k] = s.charCodeAt(k);
  return out;
};

export function parseGLB(b: Uint8Array, name: string, side?: SideFiles): Model {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 20 || v.getUint32(0, true) !== 0x46546c67) fail('Not a GLB file.');
  if (v.getUint32(4, true) !== 2) fail('Only glTF 2.0 is supported.');
  const total = v.getUint32(8, true);
  if (total > b.length || total < 20) fail('Truncated GLB: the file is shorter than its header says.');
  let json: Uint8Array | null = null, bin: Uint8Array | undefined;
  for (let o = 12; o + 8 <= total;) {
    const len = v.getUint32(o, true), type = v.getUint32(o + 4, true);
    if (o + 8 + len > total) fail('Truncated or damaged GLB chunk.');
    const chunk = b.subarray(o + 8, o + 8 + len);
    if (type === 0x4e4f534a && !json) json = chunk;
    else if (type === 0x004e4942 && !bin) bin = chunk;
    o += 8 + len;
  }
  if (!json) fail('Damaged GLB: no JSON chunk.');
  return parseGLTF(json!, name, side, bin, 'GLB');
}

export function parseGLTF(bytes: Uint8Array, name: string, side?: SideFiles, bin?: Uint8Array, format = 'glTF'): Model {
  try { return gltf(bytes, name, side, bin, format); }
  catch (e) {
    if (e instanceof ConvertError) throw e;
    return fail('Damaged glTF file (invalid structure).');
  }
}

function gltf(bytes: Uint8Array, name: string, side: SideFiles | undefined, bin: Uint8Array | undefined, format: string): Model {
  let g: any;
  try { g = JSON.parse(text(bytes)); } catch { return fail('Damaged or truncated glTF: the JSON cannot be read.'); }
  if (!g?.asset?.version?.startsWith?.('2')) fail('Not a glTF 2.0 file.');
  const req: string[] = g.extensionsRequired ?? [], used: string[] = g.extensionsUsed ?? [];
  if (req.includes('KHR_draco_mesh_compression')) fail('This glTF uses Draco compression, which AxialCad cannot decode offline. Re-export it without compression.');
  if (req.includes('EXT_meshopt_compression') || req.includes('KHR_meshopt_compression')) fail('This glTF uses meshopt compression, which AxialCad cannot decode. Re-export it without compression.');
  const unsupported = req.filter(e => !['KHR_mesh_quantization', 'KHR_materials_unlit', 'KHR_texture_transform', 'KHR_texture_basisu', 'EXT_texture_webp'].includes(e) && !e.startsWith('KHR_materials_'));
  if (unsupported.length) fail(t('This glTF requires unsupported extensions: {a}.', { a: unsupported.join(', ') }));
  const warnings: string[] = [];
  if (g.textures?.length || used.includes('KHR_texture_basisu')) warnings.push('Textures are not loaded (geometry and base colors only).');
  if (g.skins?.length) warnings.push('Skinning is not applied; meshes are shown in their rest pose.');
  if (g.animations?.length) warnings.push('Animations are ignored.');

  const buffers: Uint8Array[] = [], missing: string[] = [];
  (g.buffers ?? []).forEach((bf: any, i: number) => {
    let d: Uint8Array | undefined;
    if (bf.uri === undefined) d = i === 0 ? bin : undefined;
    else if (bf.uri.startsWith('data:')) d = dataUri(bf.uri);
    else { d = sideFile(side, bf.uri); if (!d) { missing.push(bf.uri); return; } }
    if (!d || d.length < bf.byteLength) fail('Truncated glTF: a data buffer is shorter than declared.');
    buffers[i] = d!;
  });
  if (missing.length) fail(t('This glTF needs side files that were not supplied: {a}. Pick them together with the .gltf file.', { a: missing.join(', ') }));

  const read = (ai: number): { data: Float64Array; width: number; count: number } => {
    const a = g.accessors[ai];
    const width = WIDTH[a.type]!, [size, get, max] = COMP[a.componentType]!;
    const count: number = a.count;
    if (!(count >= 0) || count > MAX_TRIANGLES * 3) tooBig();
    const data = new Float64Array(count * width);
    const fill = (viewIndex: number, offset: number, n: number, w: number, csize: number, getter: string, scale: number, put: (i: number, v: number) => void) => {
      const bv = g.bufferViews[viewIndex];
      const buf = buffers[bv.buffer]!;
      const stride = bv.byteStride || csize * w;
      const start = (bv.byteOffset ?? 0) + offset;
      if (n && (offset + (n - 1) * stride + csize * w > bv.byteLength || (bv.byteOffset ?? 0) + bv.byteLength > buf.length)) fail('Damaged or truncated glTF: data runs past the end of its buffer.');
      const dv: any = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      for (let i = 0; i < n; i++) for (let c = 0; c < w; c++) {
        const x = dv[getter](start + i * stride + c * csize, true);
        put(i * w + c, scale === 1 ? x : Math.max(x / scale, -1));
      }
    };
    const norm = a.normalized ? max : 1;
    if (a.bufferView !== undefined) fill(a.bufferView, a.byteOffset ?? 0, count, width, size, get, norm, (i, v) => { data[i] = v; });
    if (a.sparse) {
      const s = a.sparse, ind = new Float64Array(s.count);
      const [is, ig] = COMP[s.indices.componentType]!;
      fill(s.indices.bufferView, s.indices.byteOffset ?? 0, s.count, 1, is, ig, 1, (i, v) => { ind[i] = v; });
      fill(s.values.bufferView, s.values.byteOffset ?? 0, s.count, width, size, get, norm, (i, v) => { data[ind[Math.floor(i / width)]! * width + (i % width)] = v; });
    }
    return { data, width, count };
  };

  const colorOf = (mi: number | undefined): RGB | null => {
    const f = mi === undefined ? undefined : g.materials?.[mi]?.pbrMetallicRoughness?.baseColorFactor;
    // glTF factors are linear; the viewer works in sRGB
    return f ? (f.slice(0, 3).map((c: number) => c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) as RGB) : null;
  };

  const parts: Part[] = [], lines: LineSet[] = [];
  let points = 0, tris = 0;
  const mul = (a: number[], b: number[]) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!; o[c * 4 + r] = s; } return o as number[]; };
  const local = (n: any): number[] => {
    if (n.matrix) return n.matrix;
    const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = n.scale ?? [1, 1, 1], [tx, ty, tz] = n.translation ?? [0, 0, 0];
    return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
  };
  const seen = new Set<number>();
  const visit = (ni: number, parent: number[], path: string[]) => {
    const n = g.nodes[ni];
    if (seen.has(ni) || path.length > 64) fail('Damaged glTF: the node tree loops.');
    seen.add(ni);
    const m = mul(parent, local(n));
    const nodeName = n.name || (n.mesh !== undefined && g.meshes[n.mesh].name) || `node ${ni}`;
    if (n.mesh !== undefined) {
      const mesh = g.meshes[n.mesh];
      const det = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);
      mesh.primitives.forEach((prim: any, pi: number) => {
        if (prim.extensions?.KHR_draco_mesh_compression && g.accessors[prim.attributes.POSITION].bufferView === undefined) fail('This glTF uses Draco compression, which AxialCad cannot decode offline.');
        const pos = read(prim.attributes.POSITION);
        const P = new Float64Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          const x = pos.data[i * 3]!, y = pos.data[i * 3 + 1]!, z = pos.data[i * 3 + 2]!;
          const wx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, wy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, wz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
          if (!Number.isFinite(wx + wy + wz)) fail('Damaged glTF: a coordinate is not a finite number.');
          // glTF is Y-up; AxialCad is Z-up
          P[i * 3] = wx; P[i * 3 + 1] = -wz; P[i * 3 + 2] = wy;
        }
        let idx: ArrayLike<number>;
        if (prim.indices !== undefined) idx = read(prim.indices).data;
        else { const a = new Uint32Array(pos.count); for (let i = 0; i < a.length; i++) a[i] = i; idx = a; }
        for (let i = 0; i < idx.length; i++) if (idx[i]! >= pos.count) fail('Damaged glTF: an index points past the vertices.');
        const mode = prim.mode ?? 4;
        const label = mesh.primitives.length > 1 ? `${nodeName} #${pi + 1}` : nodeName;
        const color = colorOf(prim.material);
        if (mode >= 4) {
          const out: number[] = [];
          const push = (a: number, b: number, c: number) => det < 0 ? out.push(a, c, b) : out.push(a, b, c);
          if (mode === 4) for (let i = 0; i + 2 < idx.length; i += 3) push(idx[i]!, idx[i + 1]!, idx[i + 2]!);
          else if (mode === 5) for (let i = 0; i + 2 < idx.length; i++) push(idx[i + (i & 1)]!, idx[i + 1 - (i & 1)]!, idx[i + 2]!);
          else for (let i = 1; i + 1 < idx.length; i++) push(idx[0]!, idx[i]!, idx[i + 1]!);
          if ((tris += out.length / 3) > MAX_TRIANGLES) tooBig();
          if (out.length) parts.push(compact({ name: label, group: path, positions: P, indices: out, color }));
        } else if (mode >= 1) {
          const seg: number[] = [];
          const add = (a: number, b: number) => seg.push(P[a * 3]!, P[a * 3 + 1]!, P[a * 3 + 2]!, P[b * 3]!, P[b * 3 + 1]!, P[b * 3 + 2]!);
          if (mode === 1) for (let i = 0; i + 1 < idx.length; i += 2) add(idx[i]!, idx[i + 1]!);
          else { for (let i = 1; i < idx.length; i++) add(idx[i - 1]!, idx[i]!); if (mode === 2 && idx.length > 2) add(idx[idx.length - 1]!, idx[0]!); }
          lines.push({ name: label, group: path, positions: Float64Array.from(seg), color });
        } else points++;
      });
    }
    for (const c of n.children ?? []) visit(c, m, [...path, nodeName]);
  };
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  let roots: number[] = g.scenes?.[g.scene ?? 0]?.nodes;
  if (!roots) { const child = new Set((g.nodes ?? []).flatMap((n: any) => n.children ?? [])); roots = (g.nodes ?? []).map((_: any, i: number) => i).filter((i: number) => !child.has(i)); }
  for (const r of roots) visit(r, I, []);
  if (points) warnings.push(t('{a} point clouds are not shown or converted.', { a: points }));
  if (!parts.length && !lines.length) fail('The glTF file contains no geometry.');
  return { name, format, parts, lines, mmPerUnit: 1000, warnings };
}
