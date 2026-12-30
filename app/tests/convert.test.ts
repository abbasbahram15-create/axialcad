import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  importModel, exportModel, planExport, fromOcct, bounds, volume, triangleCount, drawingToModel, satBodies, meshOps, FORMATS, OCCT_PARAMS,
  type Model, type OcctRunner,
} from '../src/model3d/convert';
import type { CadClient, Ent, Op } from '../src/contracts';

const nm = path.resolve(process.cwd(), '../../tooling/node_modules');
const files = path.join(nm, 'occt-import-js/test/testfiles');
const load = (f: string) => new Uint8Array(fs.readFileSync(path.join(files, f)));
const enc = new TextEncoder();

let kernel: any;
const occt: OcctRunner = async (kind, bytes) => {
  kernel ??= await createRequire(path.join(nm, 'x.js'))('occt-import-js')();
  return kernel[kind === 'step' ? 'ReadStepFile' : kind === 'iges' ? 'ReadIgesFile' : 'ReadBrepFile'](bytes, OCCT_PARAMS);
};
const imp = (name: string, bytes: Uint8Array, side?: Map<string, Uint8Array>) => importModel(name, bytes, { occt, side });

/** physical size in millimeters */
const sizeMm = (m: Model) => { const b = bounds(m)!; return b.max.map((v, i) => (v - b.min[i]!) * (m.mmPerUnit ?? 1)); };
const near = (a: number[], b: number[], tol = 1e-3) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) <= tol * Math.max(1, Math.abs(b[i]!)), `${a} != ${b}`));
const volMm = (m: Model) => Math.abs(volume(m)) * (m.mmPerUnit ?? 1) ** 3;

test('STEP, IGES and STL cube fixtures: size and volume', async () => {
  for (const f of ['cube-10x10mm/Cube 10x10.stp', 'cube-10x10mm/Cube 10x10.igs', 'cube-10x10mm/Cube 10x10.stl']) {
    const m = await imp(f, load(f));
    near(sizeMm(m), [10, 10, 10]);
    near([volMm(m)], [1000]);
    assert.equal(triangleCount(m), 12, f);
  }
});

test('STEP in mm, m and inch gives the same physical size', async () => {
  const sizes = [];
  for (const u of ['mm', 'm', 'in']) {
    const m = await imp(`cube-${u}.step`, load(`cube-units/cube-${u}.step`));
    assert.equal(m.mmPerUnit, 1);
    sizes.push(sizeMm(m));
    near([volMm(m)], [sizeMm(m).reduce((a, b) => a * b, 1)]);
  }
  near(sizes[1]!, sizes[0]!); near(sizes[2]!, sizes[0]!);
});

test('STEP assembly as1-oc-214: known envelope, parts and tree', async () => {
  const m = await imp('as1-oc-214.stp', load('cax-if/as1-oc-214.stp'));
  // AS1 reference assembly: 180 x 150 plate assembly
  const s = sizeMm(m).sort((a, b) => a - b);
  assert.ok(s[2]! > 150 && s[2]! < 250, `size ${s}`);
  assert.ok(m.parts.length >= 10);
  assert.ok(m.parts.some(p => p.group.length >= 2), 'assembly tree kept');
  assert.ok(volMm(m) > 1e4 && volMm(m) < s[0]! * s[1]! * s[2]!);
  assert.match(m.warnings.join(' '), /not an editable solid/);
});

test('BREP fixture imports with unknown unit', async () => {
  const m = await imp('as1.brep', load('cax-if-brep/as1_pe_203.brep'));
  assert.equal(m.mmPerUnit, null);
  assert.ok(triangleCount(m) > 100);
});

test('round trip STL -> GLB -> OBJ -> STL keeps triangles, size and volume', async () => {
  const src = await imp('cube.stl', load('cube-10x10mm/Cube 10x10.stl'));
  const glb = await exportModel(src, 'glb', { sourceUnit: 'mm' });
  const a = await imp('cube.glb', glb.bytes);
  assert.equal(a.mmPerUnit, 1000);
  const obj = await exportModel(a, 'obj', { unit: 'in' });
  assert.match(new TextDecoder().decode(obj.bytes), /units: in/);
  const b = await imp('cube.obj', obj.bytes);
  const stl = await exportModel(b, 'stl', { sourceUnit: 'in', unit: 'mm' });
  const c = await imp('cube.stl', stl.bytes);
  for (const m of [a, b, c]) assert.equal(triangleCount(m), triangleCount(src));
  near(sizeMm(a), [10, 10, 10]);
  near(sizeMm(c), [10, 10, 10]);
  near([volMm(c)], [1000]);
  assert.ok(volume(c) > 0, 'winding kept');
});

test('STEP assembly survives GLB and glTF with meter units', async () => {
  const src = await imp('as1.stp', load('cax-if/as1-oc-214.stp'));
  for (const id of ['glb', 'gltf'] as const) {
    const out = await exportModel(src, id);
    const back = await imp('x.' + id, out.bytes);
    assert.equal(triangleCount(back), triangleCount(src));
    near(sizeMm(back), sizeMm(src));
    near([volMm(back)], [volMm(src)]);
    assert.match(out.warnings.join(' '), /meters/);
  }
});

test('large coordinates survive GLB (node translation in doubles)', async () => {
  const src = await imp('cube.stp', load('cube-10x10mm/Cube 10x10.stp'));
  for (const p of src.parts) for (let i = 0; i < p.positions.length; i += 3) { p.positions[i]! += 512345678.25; p.positions[i + 1]! += 4649123.5; }
  const back = await imp('x.glb', (await exportModel(src, 'glb')).bytes);
  near(sizeMm(back), [10, 10, 10], 1e-5);
  assert.ok(Math.abs(bounds(back)!.min[0] * 1000 - bounds(src)!.min[0]) < 0.01);
});

test('OBJ with MTL, negative indices, polygons and lines', async () => {
  const obj = 'mtllib a.mtl\nv 0 0 0\nv 2 0 0\nv 2 2 0\nv 1 1 0\nv 0 2 0\nusemtl red\nf -5 -4 -3 -2 -1\nl 1 3\n';
  const m = await imp('a.obj', enc.encode(obj), new Map([['a.mtl', enc.encode('newmtl red\nKd 1 0 0\n')]]));
  assert.deepEqual(m.parts[0]!.color, [1, 0, 0]);
  assert.equal(triangleCount(m), 3);
  const p = m.parts[0]!;
  let area = 0;
  for (let i = 0; i < p.indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => p.indices[i + k]! * 3) as [number, number, number];
    const P = p.positions;
    area += ((P[b]! - P[a]!) * (P[c + 1]! - P[a + 1]!) - (P[b + 1]! - P[a + 1]!) * (P[c]! - P[a]!)) / 2;
  }
  near([area], [3]);
  assert.equal(m.lines[0]!.positions.length, 6);
  const bare = await imp('a.obj', enc.encode(obj));
  assert.match(bare.warnings.join(' '), /not supplied/);
});

const asciiStl = 'solid t\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 1 0 0\n   vertex 0 1 0\n  endloop\n endfacet\nendsolid t\n';
test('ASCII STL, and glTF with a side .bin file', async () => {
  const s = await imp('t.stl', enc.encode(asciiStl));
  assert.equal(s.format, 'STL (ASCII)');
  assert.equal(triangleCount(s), 1);
  const g = JSON.parse(new TextDecoder().decode((await exportModel(s, 'gltf')).bytes));
  const bin = new Uint8Array(Buffer.from(g.buffers[0].uri.split(',')[1], 'base64'));
  g.buffers[0].uri = 'mesh.bin';
  const json = enc.encode(JSON.stringify(g));
  await assert.rejects(imp('t.gltf', json), /mesh\.bin/);
  assert.equal(triangleCount(await imp('t.gltf', json, new Map([['mesh.bin', bin]]))), 1);
  g.extensionsRequired = ['KHR_draco_mesh_compression'];
  await assert.rejects(imp('t.gltf', enc.encode(JSON.stringify(g))), /Draco/);
  g.extensionsRequired = ['EXT_meshopt_compression'];
  await assert.rejects(imp('t.gltf', enc.encode(JSON.stringify(g))), /meshopt/);
});

const fbxText = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
GlobalSettings:  {
\tVersion: 1000
\tProperties70:  {
\t\tP: "UnitScaleFactor", "double", "Number", "",1
\t}
}
Objects:  {
\tGeometry: 1000, "Geometry::", "Mesh" {
\t\tVertices: *12 {
\t\t\ta: 0,0,0,10,0,0,10,10,0,0,10,0
\t\t}
\t\tPolygonVertexIndex: *4 {
\t\t\ta: 0,1,2,-4
\t\t}
\t}
\tModel: 2000, "Model::Quad", "Mesh" {
\t\tVersion: 232
\t}
}
Connections:  {
\tC: "OO",2000,0
\tC: "OO",1000,2000
}
`;
test('FBX (ASCII) geometry, centimeter unit, Y-up converted to Z-up', async () => {
  const m = await imp('q.fbx', enc.encode(fbxText));
  assert.equal(triangleCount(m), 2);
  assert.equal(m.mmPerUnit, 10);
  near(sizeMm(m), [100, 0, 100]);
});

test('truncated and garbage input rejects cleanly for every format', async () => {
  const cube = await imp('c.stl', load('cube-10x10mm/Cube 10x10.stl'));
  const good: [string, Uint8Array][] = [
    ['stl', load('cube-10x10mm/Cube 10x10.stl')],
    ['stl', enc.encode(asciiStl)],
    ['obj', enc.encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n')],
    ['glb', (await exportModel(cube, 'glb')).bytes],
    ['gltf', (await exportModel(cube, 'gltf')).bytes],
    ['fbx', enc.encode(fbxText)],
    ['stp', load('cube-10x10mm/Cube 10x10.stp')],
    ['igs', load('cube-10x10mm/Cube 10x10.igs')],
    ['brep', load('cax-if-brep/as1_pe_203.brep')],
  ];
  const rand = new Uint8Array(4000);
  for (let i = 0, x = 12345; i < rand.length; i++) { x = (x * 1103515245 + 12345) % 2147483648; rand[i] = x >> 16; }
  for (const [ext, bytes] of good) {
    const bad: [string, Uint8Array][] = [['empty', new Uint8Array(0)], ['random', rand], ['text', enc.encode('hello, this is not a model\n')], ['half', bytes.subarray(0, bytes.length >> 1)]];
    for (const [label, b] of bad) {
      // cut ".obj" in the middle of its last statement
      const data = ext === 'obj' && label === 'half' ? bytes.subarray(0, bytes.length - 4) : b;
      await assert.rejects(imp('f.' + ext, data), (e: Error) => e.name !== 'AssertionError' && e.message.length > 5, `${ext} ${label} was accepted`);
    }
  }
  await assert.rejects(imp('f.abc', rand), /Unsupported/);
});

test('blocked formats explain why, and the matrix is honest', async () => {
  for (const ext of ['jt', 'sab', 'x_t', 'sat']) await assert.rejects(imp('f.' + ext, rand1()), /ACIS|commercial/);
  const by = (e: string) => FORMATS.find(f => f.ext.includes(e))!;
  for (const e of ['step', 'igs']) { assert.equal(by(e).export, 'no'); assert.match(by(e).note, /not an editable solid/); }
  assert.equal(by('fbx').export, 'no');
});
const rand1 = () => new Uint8Array([1, 2, 3]);

const base = { layer: 'A', color: 256, lt: 'ByLayer', lts: 1, lw: -1, space: 'Model' };
const layer = (name: string, color: number, on = true) => ({ name, color, lt: 'Continuous', lw: -3, on, frozen: false, locked: false, plot: true });

test('drawing entities: inserts with scale, rotation and arrays; layer colors; SAT', () => {
  const ents: Ent[] = [
    { ...base, id: 'h1', t: 'insert', block: 'B', p: [100, 0, 0], sx: 2, sy: 2, sz: 2, rot: Math.PI / 2, cols: 2, rows: 1, dx: 30, dy: 0, attribs: [] },
    { ...base, id: 'h2', t: 'other', kind: '3DSOLID', note: '', box: null, sat: '700 0 1 0\nEnd-of-ACIS-data\n' },
    { ...base, id: 'h3', layer: 'off', t: 'line', a: [0, 0, 0], b: [999, 999, 0] },
    { ...base, id: 'h4', space: 'Layout1', t: 'line', a: [0, 0, 0], b: [999, 999, 0] },
  ];
  const blocks = [{ name: 'B', base: [1, 1, 0] as [number, number, number], anon: false, xref: null, desc: '', ents: [
    { ...base, id: 'b1', layer: '0', color: 0, t: 'face', kind: 'face3d', hiddenEdges: 0, pts: [[1, 1, 0], [11, 1, 0], [11, 6, 0], [1, 6, 0]] } as Ent,
    { ...base, id: 'b2', t: 'line', a: [1, 1, 0], b: [1, 1, 5] } as Ent,
  ] }];
  const m = drawingToModel({ name: 'd', units: 6, ents, blocks, layers: [layer('A', 1), layer('off', 3, false)] });
  assert.equal(m.mmPerUnit, 1000);
  assert.equal(triangleCount(m), 4);
  const b = bounds(m)!;
  // 10x5 face scaled 2 and rotated 90 degrees: x 90..100, y 0..20; second column offset 30 along rotated x (= +y); line rises to z 10
  near(b.min, [90, 0, 0]); near(b.max, [100, 50, 10]);
  assert.deepEqual(m.parts[0]!.color, [1, 0, 0]);
  assert.match(m.warnings.join(' '), /ACIS/);
  assert.equal(satBodies(ents, blocks)[0]!.text, '700 0 1 0\nEnd-of-ACIS-data\n');
});

test('bulged polyline and circle keep true extents', () => {
  const m = drawingToModel({ name: 'd', units: 4, blocks: [], layers: [layer('A', 2)], ents: [
    { ...base, id: 'h1', t: 'poly', pts: [[0, 0, 1], [10, 0, 0]], closed: false, z: 3, width: 0 },
  ] });
  const b = bounds(m)!;
  near(b.min, [0, -5, 3]); near(b.max, [10, 0, 3]);
});

test('DXF export: units and ops handed to the CAD writer', async () => {
  const m = await imp('cube.stp', load('cube-10x10mm/Cube 10x10.stp'));
  let ops: Op[] = [], units = -1, disposed = false;
  const cad = (): CadClient => ({
    open: async () => { throw new Error('unused'); },
    blank: async u => { units = u; return {} as any; },
    apply: async o => { ops = o; },
    write: async () => ({ bytes: enc.encode('dxf'), warnings: [], reopened: { ents: 1, expected: 1 } }),
    dispose: () => { disposed = true; },
  });
  const plan = planExport(m, 'dxf', { unit: 'cm' });
  assert.equal(plan.scale, 0.1); assert.equal(plan.triangles, 12); assert.ok(plan.lost.length);
  await exportModel(m, 'dxf', { unit: 'cm', cad });
  assert.equal(units, 5); assert.ok(disposed);
  const adds = ops.filter(o => o.k === 'add');
  assert.equal(adds.reduce((s, o) => s + (o as any).e.faces.length, 0), 12);
  const back = drawingToModel({ name: 'x', units: 5, ents: adds.map(o => (o as any).e), blocks: [], layers: [] });
  near(sizeMm(back), [10, 10, 10]); near([volMm(back)], [1000]);
  assert.equal(meshOps(m, 1).faces, 12);
});
