/** FBX through three's FBXLoader, geometry only. Textures are never loaded. */
import { t } from '../lib/i18n';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader';
import { fail, type Model, type Part, type LineSet, type RGB } from './model';
import { compact } from './parsers';

export function parseFBX(bytes: Uint8Array, name: string): Model {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  const binary = head.startsWith('Kaydara FBX Binary');
  if (!binary && !/FBXHeaderExtension|FBXVersion/.test(head)) fail('Not an FBX file.');
  if (!binary) {
    const s = new TextDecoder('latin1').decode(bytes);
    let depth = 0;
    for (const line of s.split('\n')) if (!/^\s*;/.test(line)) for (const c of line.replace(/"[^"]*"/g, '')) depth += c === '{' ? 1 : c === '}' ? -1 : 0;
    if (depth !== 0) fail('Damaged or truncated FBX file.');
  } else {
    // a binary FBX ends with a fixed 16-byte magic
    const magic = [0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b];
    if (!magic.every((b, i) => bytes[bytes.length - 16 + i] === b)) fail('Damaged or truncated FBX file.');
  }
  const g = globalThis as any;
  const hadWindow = 'window' in g;
  if (!hadWindow) g.window = { innerWidth: 1, innerHeight: 1, URL: g.URL };
  const load = THREE.TextureLoader.prototype.load;
  let textures = 0;
  THREE.TextureLoader.prototype.load = function () { textures++; return new THREE.Texture(); };
  const warn = console.warn;
  const unsupported = new Set<string>();
  console.warn = (...a: unknown[]) => { unsupported.add(String(a[0]).replace(/^(THREE\.)?FBXLoader:\s*/, '')); };
  let root: any;
  try {
    root = new FBXLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  } catch (e) {
    fail(t('The FBX file could not be read: {a}', { a: (e as Error)?.message?.replace(/^THREE\.FBXLoader:\s*/, '') || 'damaged data' }));
  } finally {
    THREE.TextureLoader.prototype.load = load;
    console.warn = warn;
    if (!hadWindow) delete g.window;
  }
  root.updateMatrixWorld(true);
  const parts: Part[] = [], lines: LineSet[] = [];
  let cameras = 0, lights = 0, skins = 0;
  const v = new THREE.Vector3();
  root.traverse((o: any) => {
    if (o.isCamera) cameras++;
    if (o.isLight) lights++;
    if (o.isSkinnedMesh) skins++;
    if (!o.isMesh && !o.isLine) return;
    const geo = o.geometry, at = geo.getAttribute('position');
    if (!at) return;
    const P = new Float64Array(at.count * 3);
    for (let i = 0; i < at.count; i++) {
      v.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld);
      if (!Number.isFinite(v.x + v.y + v.z)) fail('Damaged FBX: a coordinate is not a number.');
      // three is Y-up; AxialCad is Z-up
      P[i * 3] = v.x; P[i * 3 + 1] = -v.z; P[i * 3 + 2] = v.y;
    }
    const idx: number[] = geo.index ? Array.from(geo.index.array as ArrayLike<number>) : Array.from({ length: at.count }, (_, i) => i);
    const group: string[] = [];
    for (let p = o.parent; p && p !== root; p = p.parent) group.unshift(p.name || 'group');
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const rgb = (mat: any): RGB | null => mat?.color ? mat.color.getHex().toString(16).padStart(6, '0').match(/../g)!.map((h: string) => parseInt(h, 16) / 255) as RGB : null;
    if (o.isLine) {
      const seg: number[] = [];
      for (let i = 0; i + 1 < idx.length; i += o.isLineSegments ? 2 : 1) for (const j of [idx[i]!, idx[i + 1]!]) seg.push(P[j * 3]!, P[j * 3 + 1]!, P[j * 3 + 2]!);
      lines.push({ name: o.name || name, group, positions: Float64Array.from(seg), color: rgb(mats[0]) });
      return;
    }
    const ranges = mats.length > 1 && geo.groups.length ? geo.groups : [{ start: 0, count: idx.length, materialIndex: 0 }];
    const mirrored = o.matrixWorld.determinant() < 0;
    for (const r of ranges) {
      const ids = idx.slice(r.start, r.start + r.count);
      ids.length -= ids.length % 3;
      if (mirrored) for (let i = 0; i < ids.length; i += 3) [ids[i + 1], ids[i + 2]] = [ids[i + 2]!, ids[i + 1]!];
      if (ids.length) parts.push(compact({ name: o.name || name, group, positions: P, indices: ids, color: rgb(mats[r.materialIndex]) }));
    }
  });
  if (!parts.length && !lines.length) fail('The FBX file contains no mesh geometry.');
  const warnings: string[] = [];
  if (textures) warnings.push('Textures are not loaded.');
  if (root.animations?.length) warnings.push('Animations are ignored.');
  if (skins) warnings.push('Skinned meshes are shown in their bind pose.');
  if (cameras || lights) warnings.push(t('Ignored {a} camera(s) and {b} light(s).', { a: cameras, b: lights }));
  for (const u of [...unsupported].slice(0, 5)) warnings.push(`FBX: ${u}`);
  // UnitScaleFactor is centimeters per file unit
  const usf = root.userData?.unitScaleFactor;
  return { name, format: 'FBX', parts, lines, mmPerUnit: typeof usf === 'number' && usf > 0 ? usf * 10 : null, warnings };
}
