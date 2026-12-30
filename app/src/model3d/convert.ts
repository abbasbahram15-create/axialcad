/**
 * Import and export of 3D formats. Pure where possible: the CAD kernel (occt) and the DWG/DXF
 * library are passed in as runners, so this module runs in the browser and in Node tests.
 */
import { t } from '../lib/i18n';
import { fail, ConvertError, triangleCount, segmentCount, unitName, type Model, type Part, type RGB } from './model';
import { parseSTL, parseOBJ, parseGLB, parseGLTF, compact, MAX_TRIANGLES, type SideFiles } from './parsers';
import { writeSTL, writeOBJ, writeGLB, writeGLTF, meshOps } from './writers';
import { drawingToModel, satBodies, type DrawingInput } from './drawing';
import type { CadClient, DocData } from '../contracts';

export * from './model';
export { drawingToModel, satBodies, meshOps, writeSTL, writeOBJ, writeGLB, writeGLTF };
export type { SideFiles, DrawingInput };

export interface Format { ext: string[]; name: string; import: 'yes' | 'partial' | 'no'; export: 'yes' | 'partial' | 'no'; note: string }

export const FORMATS: Format[] = [
  { ext: ['stl'], name: 'STL', import: 'yes', export: 'yes', note: 'Triangles only. STL has no unit: you choose the unit it is written in.' },
  { ext: ['obj', 'mtl'], name: 'OBJ', import: 'partial', export: 'yes', note: 'Faces, lines and MTL base colors. Textures and free-form curves are not read. No unit in the file.' },
  { ext: ['gltf', 'glb'], name: 'glTF / GLB', import: 'partial', export: 'yes', note: 'Geometry and base colors; textures and animation ignored. Draco or meshopt compressed files are rejected. Written in meters, Y-up.' },
  { ext: ['step', 'stp'], name: 'STEP', import: 'partial', export: 'no', note: 'Import only. Comes in as a tessellated mesh, not an editable solid.' },
  { ext: ['iges', 'igs'], name: 'IGES', import: 'partial', export: 'no', note: 'Import only. Surfaces come in as a tessellated mesh, not an editable solid.' },
  { ext: ['brep'], name: 'OpenCascade BREP', import: 'partial', export: 'no', note: 'Import only, as a tessellated mesh. The file carries no unit.' },
  { ext: ['fbx'], name: 'FBX', import: 'partial', export: 'no', note: 'Static geometry only: no textures, animation, rigs, cameras or lights.' },
  { ext: ['dxf', 'dwg'], name: 'DXF', import: 'partial', export: 'yes', note: 'Imports meshes, faces and linework (not ACIS solids). Export writes polyface meshes, not solids. DWG files can be imported.' },
  { ext: ['sat'], name: 'ACIS SAT', import: 'no', export: 'partial', note: 'No ACIS modelling. SAT text already stored inside a DWG can be extracted unchanged; that is an extraction, not a conversion.' },
  { ext: ['sab'], name: 'ACIS SAB', import: 'no', export: 'no', note: 'Blocked: binary ACIS needs a commercial SDK (Siemens, Spatial or ODA) that is not part of AxialCad.' },
  { ext: ['x_t', 'x_b', 'xmt_txt', 'xmt_bin'], name: 'Parasolid X_T / X_B', import: 'no', export: 'no', note: 'Blocked: Parasolid needs a commercial SDK (Siemens, Spatial or ODA) that is not part of AxialCad.' },
  { ext: ['jt'], name: 'JT', import: 'no', export: 'no', note: 'Blocked: JT needs a commercial SDK (Siemens, Spatial or ODA) that is not part of AxialCad.' },
];

export const extOf = (name: string) => (name.match(/\.([^./\\]+)$/)?.[1] ?? '').toLowerCase();
export const formatOf = (name: string): Format | undefined => FORMATS.find(f => f.ext.includes(extOf(name)));
export const MODEL_EXTS = FORMATS.filter(f => f.import !== 'no').flatMap(f => f.ext);
export const blockedReason = (name: string): string | null => { const f = formatOf(name); return f && f.import === 'no' ? `${f.name}: ${t(f.note)}` : null; };

// ------------------------------------------------------------------ OpenCascade
export type OcctKind = 'step' | 'iges' | 'brep';
export interface OcctNode { name: string; meshes: number[]; children: OcctNode[] }
export interface OcctResult {
  success: boolean; root: OcctNode;
  meshes: { name: string; color?: number[]; brep_faces?: { first: number; last: number; color: number[] | null }[]; attributes: { position: { array: ArrayLike<number> } }; index: { array: ArrayLike<number> } }[];
}
export type OcctRunner = (kind: OcctKind, bytes: Uint8Array) => Promise<OcctResult>;
export const OCCT_PARAMS = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.5 };

export function fromOcct(r: OcctResult, name: string, kind: OcctKind): Model {
  if (!r?.success || !r.meshes?.length) fail(t('The {a} file could not be read: it is damaged or contains no surfaces.', { a: kind.toUpperCase() }));
  const parts: Part[] = [];
  let tris = 0;
  const walk = (n: OcctNode, path: string[]) => {
    const here = n.name ? [...path, n.name] : path;
    for (const mi of n.meshes ?? []) {
      const m = r.meshes[mi]!;
      const pos = m.attributes.position.array, idx = m.index.array;
      if (!idx.length) continue;
      if ((tris += idx.length / 3) > MAX_TRIANGLES) fail('This model is too large for this device.');
      // split by face color so per-face coloring survives
      const base = (m.color as RGB | undefined) ?? null;
      const groups = new Map<string, { color: RGB | null; idx: number[] }>();
      const faces = m.brep_faces?.length ? m.brep_faces : [{ first: 0, last: idx.length / 3 - 1, color: null }];
      for (const f of faces) {
        const color = (f.color as RGB | null) ?? base, key = color ? color.join(',') : '';
        let g = groups.get(key); if (!g) groups.set(key, g = { color, idx: [] });
        for (let i = f.first * 3; i < (f.last + 1) * 3; i++) g.idx.push(idx[i]!);
      }
      for (const g of groups.values()) if (g.idx.length) parts.push(compact({ name: m.name || n.name || name, group: here, positions: pos, indices: g.idx, color: g.color }));
    }
    for (const c of n.children ?? []) walk(c, here);
  };
  walk(r.root, []);
  if (!parts.length) fail(t('The {a} file contains no surfaces that can be tessellated.', { a: kind.toUpperCase() }));
  for (const p of parts) for (const v of p.positions) if (!Number.isFinite(v)) fail('The file produced invalid coordinates.');
  const warnings = ['Surfaces were converted to triangles. This is a mesh, not an editable solid.'];
  if (kind === 'brep') warnings.push('BREP files carry no unit.');
  return { name, format: kind.toUpperCase(), parts, lines: [], mmPerUnit: kind === 'brep' ? null : 1, warnings };
}

/** Cheap structural check so truncated files fail cleanly instead of loading partially. */
export function checkCad(kind: OcctKind, bytes: Uint8Array): void {
  const dec = new TextDecoder('latin1');
  const head = dec.decode(bytes.subarray(0, 512)), tail = dec.decode(bytes.subarray(Math.max(0, bytes.length - 512)));
  if (kind === 'step' && (!/^\s*(\/\*[\s\S]*?\*\/\s*)?ISO-10303-21/.test(head) || !/END-ISO-10303-21\s*;\s*$/.test(tail))) fail('Not a complete STEP file: it is damaged or truncated.');
  if (kind === 'iges' && !/T\s*0*\d+\s*$/.test(tail.split(/\r?\n/).filter(l => l.trim()).pop() ?? '')) fail('Not a complete IGES file: it is damaged or truncated.');
  if (kind === 'brep' && (!/CASCADE Topology|DBRep_DrawableShape/.test(head) || !/\n\s*[+-]\d+\s+-?\d+\s*(\n\s*0\s*)?\s*$/.test(tail))) fail('Not a complete BREP file: it is damaged or truncated.');
}

// ------------------------------------------------------------------ import
export interface ImportOptions {
  side?: SideFiles;
  occt?: OcctRunner;
  /** parse DWG / DXF bytes */
  openDrawing?: (bytes: Uint8Array, name: string) => Promise<DocData>;
}

export async function importModel(fileName: string, bytes: Uint8Array, o: ImportOptions = {}): Promise<Model> {
  const ext = extOf(fileName), name = fileName.replace(/\.[^.]+$/, '');
  const blocked = blockedReason(fileName);
  if (blocked) fail(blocked);
  if (!bytes.length) fail('The file is empty.');
  try {
    switch (ext) {
      case 'stl': return parseSTL(bytes, name);
      case 'obj': return parseOBJ(bytes, name, o.side);
      case 'glb': return parseGLB(bytes, name, o.side);
      case 'gltf': return parseGLTF(bytes, name, o.side);
      case 'fbx': return (await import('./fbx')).parseFBX(bytes, name);
      case 'step': case 'stp': case 'iges': case 'igs': case 'brep': {
        const kind: OcctKind = ext === 'brep' ? 'brep' : ext[0] === 's' ? 'step' : 'iges';
        checkCad(kind, bytes);
        if (!o.occt) fail('The CAD kernel is not available.');
        return fromOcct(await o.occt!(kind, bytes), name, kind);
      }
      case 'dwg': case 'dxf': {
        if (!o.openDrawing) fail('The drawing reader is not available.');
        const doc = await o.openDrawing!(bytes, fileName);
        const m = drawingToModel({ ents: doc.ents, blocks: doc.blocks, layers: doc.layers, units: doc.units, name });
        if (!m.parts.length && !m.lines.length) fail(['The drawing has no model-space geometry that can be shown in 3D.', ...m.warnings].join(' '));
        m.format = ext.toUpperCase();
        return m;
      }
      case 'mtl': return fail('An MTL file only holds materials. Open the .obj file and pick the .mtl with it.');
      default: return fail(t('Unsupported file type: .{a}', { a: ext || '?' }));
    }
  } catch (e) {
    if (e instanceof ConvertError) throw e;
    if (ext === 'dwg' || ext === 'dxf') throw e;
    throw new ConvertError(t('The file could not be read ({a}).', { a: (e as Error)?.message || 'damaged data' }));
  }
}

// ------------------------------------------------------------------ export
export type ExportId = 'stl' | 'obj' | 'gltf' | 'glb' | 'dxf';
export const EXPORTS: { id: ExportId; name: string; mime: string; fixedUnit: string | null }[] = [
  { id: 'stl', name: 'STL (binary)', mime: 'model/stl', fixedUnit: null },
  { id: 'obj', name: 'OBJ', mime: 'model/obj', fixedUnit: null },
  { id: 'glb', name: 'GLB', mime: 'model/gltf-binary', fixedUnit: 'm' },
  { id: 'gltf', name: 'glTF', mime: 'model/gltf+json', fixedUnit: 'm' },
  { id: 'dxf', name: 'DXF (polyface mesh)', mime: 'application/dxf', fixedUnit: null },
];
export type UnitId = 'mm' | 'cm' | 'm' | 'in' | 'ft';
export const UNITS: Record<UnitId, { mm: number; insunits: number }> = { mm: { mm: 1, insunits: 4 }, cm: { mm: 10, insunits: 5 }, m: { mm: 1000, insunits: 6 }, in: { mm: 25.4, insunits: 1 }, ft: { mm: 304.8, insunits: 2 } };
export const unitIdOf = (mm: number | null): UnitId | null => (Object.keys(UNITS) as UnitId[]).find(k => mm !== null && Math.abs(UNITS[k].mm - mm) < 1e-9 * mm) ?? null;

export interface ExportOptions {
  /** what one source unit is, when the file does not say */
  sourceUnit?: UnitId;
  /** unit to write (ignored for glTF/GLB, which are always meters) */
  unit?: UnitId;
  cad?: () => CadClient;
}
export interface ExportPlan {
  sourceMm: number; assumed: boolean; inputUnit: string; outputUnit: string; scale: number;
  triangles: number; segments: number; lost: string[];
}

export function planExport(m: Model, id: ExportId, o: ExportOptions = {}): ExportPlan {
  const assumed = m.mmPerUnit === null;
  const sourceMm = m.mmPerUnit ?? UNITS[o.sourceUnit ?? 'mm'].mm;
  const fixed = EXPORTS.find(e => e.id === id)!.fixedUnit as UnitId | null;
  const out: UnitId | null = fixed ?? o.unit ?? unitIdOf(sourceMm);
  const outId = out ?? 'mm';
  const lost = ['Exact B-rep surfaces (only triangles are written)', 'Textures, smoothing normals and material settings', 'Edit history'];
  if (id === 'stl') { lost.push('Colors, part names and layers'); if (m.lines.length) lost.push(t('Linework ({a} segments)', { a: segmentCount(m) })); }
  if (id === 'obj') lost.push('Colors and the part tree (part names are kept)');
  if (id === 'glb' || id === 'gltf') lost.push('Layers and the nested part tree (one node per part)', 'Vertex precision is 32-bit');
  if (id === 'dxf') { lost.push('Part tree (one layer per top-level group)'); if (m.lines.length) lost.push(t('Linework ({a} segments)', { a: segmentCount(m) })); }
  return { sourceMm, assumed, inputUnit: unitName(sourceMm), outputUnit: unitName(UNITS[outId].mm), scale: sourceMm / UNITS[outId].mm, triangles: triangleCount(m), segments: segmentCount(m), lost };
}

export interface ExportFile { name: string; mime: string; bytes: Uint8Array; warnings: string[] }

export async function exportModel(m: Model, id: ExportId, o: ExportOptions = {}): Promise<ExportFile> {
  const p = planExport(m, id, o);
  const spec = EXPORTS.find(e => e.id === id)!;
  const name = `${(m.name || 'model').replace(/[\\/:*?"<>|]+/g, '_')}.${id}`;
  const outMm = p.sourceMm / p.scale;
  const warnings: string[] = [];
  if (p.assumed) warnings.push(t('The source has no unit; it was read as {a}.', { a: p.inputUnit }));
  let bytes: Uint8Array;
  if (id === 'stl') { bytes = writeSTL(m, p.scale, p.outputUnit); warnings.push(t('STL has no unit field. The numbers are in {a}.', { a: p.outputUnit })); }
  else if (id === 'obj') { bytes = writeOBJ(m, p.scale, p.outputUnit); warnings.push(t('OBJ has no unit field. The numbers are in {a}.', { a: p.outputUnit })); }
  else if (id === 'glb' || id === 'gltf') { bytes = (id === 'glb' ? writeGLB : writeGLTF)(m, p.sourceMm); warnings.push(t('Written in meters (1 source {a} = {b} m), Y-up.', { a: p.inputUnit, b: +(p.sourceMm / 1000).toPrecision(9) })); }
  else {
    if (!o.cad) fail('The DXF writer is not available.');
    const { ops, faces } = meshOps(m, p.scale);
    const cad = o.cad!();
    try {
      const insunits = unitIdOf(outMm) ? UNITS[unitIdOf(outMm)!].insunits : 0;
      await cad.blank(insunits);
      await cad.apply([{ k: 'hdr', units: insunits }, ...ops]);
      const r = await cad.write('dxf');
      bytes = r.bytes;
      warnings.push(...r.warnings, t('{a} faces written as polyface meshes, unit {b}.', { a: faces, b: p.outputUnit }));
      if (r.reopened.ents !== r.reopened.expected) warnings.push(t('Check: reopening the file found {a} of {b} entities.', { a: r.reopened.ents, b: r.reopened.expected }));
    } finally { cad.dispose(); }
  }
  return { name, mime: spec.mime, bytes: bytes!, warnings };
}
