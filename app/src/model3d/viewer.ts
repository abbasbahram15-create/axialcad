/** The 3D viewer. Renders on demand. Geometry is re-centered; `center` restores model coordinates. */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils';
import { h, icon, sheet, choose, toast } from '../ui/kit';
import { t } from '../lib/i18n';
import { platform } from '../lib/platform';
import { bounds, topology, volume, triangleCount, unitName, type Model, type Part, type LineSet, type Topology } from './model';
import { injectStyle } from './style';
import { exportPanel } from './export-panel';

type Mode = 'wire2d' | 'wire3d' | 'hidden' | 'shaded' | 'realistic';
const BG = 0x0a0d18, VIOLET = 0x8b6cff, CYAN = '#35d6ee';
const EDGE_LIMIT = 600_000;
const FOV = 35;

interface Item {
  name: string; path: string[]; visible: boolean;
  part?: Part; line?: LineSet; topo?: Topology;
  mesh?: any; edges?: any; sil?: any; wire?: any; cut?: any; stencil?: any[]; cap?: any;
}

export interface ViewerOptions {
  title: string;
  onBack(): void;
  sats?: { name: string; text: string }[];
}

const fmt = (x: number) => (Math.abs(x) >= 1e7 ? x.toExponential(4) : String(+x.toFixed(Math.abs(x) >= 1000 ? 2 : Math.abs(x) >= 1 ? 3 : 5)));

export function createViewer(host: HTMLElement, model: Model, opts: ViewerOptions): { dispose(): void } {
  injectStyle();
  const root = h('div', { class: 'm3d', 'data-theme': 'dark' });
  host.append(root);
  if (!root.clientHeight) root.style.blockSize = '100dvh';

  let renderer: any;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' }); }
  catch {
    root.append(h('div', { class: 'm3d-msg' }, h('p', null, t('3D view is not available: this device does not provide WebGL.')),
      h('button', { type: 'button', class: 'm3d-b', on: { click: () => opts.onBack() } }, t('Back'))));
    return { dispose: () => root.remove() };
  }

  const box = bounds(model) ?? { min: [-1, -1, -1], max: [1, 1, 1] };
  const center = [0, 1, 2].map(k => (box.min[k]! + box.max[k]!) / 2);
  const size = [0, 1, 2].map(k => box.max[k]! - box.min[k]!);
  const R = Math.hypot(size[0]!, size[1]!, size[2]!) / 2 || 1;
  const unit = model.mmPerUnit === null ? t('units') : unitName(model.mmPerUnit);
  const tris = triangleCount(model);
  const heavy = tris > EDGE_LIMIT;

  renderer.setClearColor(BG, 1);
  renderer.localClippingEnabled = true;
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = false;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const persp = new THREE.PerspectiveCamera(FOV, 1, R / 1000, R * 100);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -R * 10, R * 10);
  const hemi = new THREE.HemisphereLight(0xdfe4ff, 0x30303c, 1.6);
  hemi.position.set(0, 0, 1);
  const head = new THREE.DirectionalLight(0xffffff, 1.6);
  const sun = new THREE.DirectionalLight(0xfff4e6, 1.8);
  sun.position.set(R * 1.5, -R * 2, R * 3);
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 5;
  sun.shadow.bias = -0.0005;
  Object.assign(sun.shadow.camera, { left: -R * 2, right: R * 2, top: R * 2, bottom: -R * 2, near: R * 0.1, far: R * 10 });
  scene.add(hemi, head, head.target, sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(R * 8, R * 8), new THREE.ShadowMaterial({ opacity: 0.45 }));
  ground.position.z = box.min[2]! - center[2]! - R * 0.002;
  ground.receiveShadow = true;
  ground.visible = false;
  scene.add(ground);

  // ---------------------------------------------------------------- objects
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  const noClip: any[] = [], clip = [plane];
  const materials = new Set<any>();
  const mat = <T>(m: T): T => { materials.add(m); return m; };
  let envTexture: any = null;

  const rel = (a: ArrayLike<number>): Float32Array => {
    const out = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = a[i]! - center[i % 3]!;
    return out;
  };
  const geom = (pos: Float32Array) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); return g; };
  /** display only: near-black file colors are lifted so they can be seen on the midnight canvas (exports keep them) */
  const rgbOf = (c: [number, number, number] | null, d: [number, number, number]) => {
    const rgb = c ?? d, lift = Math.max(0, 0.3 - Math.max(...rgb));
    return new THREE.Color().setRGB(rgb[0] + lift * 0.9, rgb[1] + lift * 0.95, rgb[2] + lift * 1.2, THREE.SRGBColorSpace);
  };

  const items: Item[] = [];
  for (const part of model.parts) {
    const g = geom(rel(part.positions));
    g.setIndex(new THREE.BufferAttribute(part.indices, 1));
    const smooth = toCreasedNormals(g, Math.PI / 5);
    g.dispose();
    const mesh = new THREE.Mesh(smooth);
    mesh.renderOrder = 100000;
    scene.add(mesh);
    items.push({ name: part.name, path: part.group, visible: true, part, mesh });
  }
  for (const line of model.lines) {
    const l = new THREE.LineSegments(geom(rel(line.positions)), mat(new THREE.LineBasicMaterial({ color: rgbOf(line.color, [0.8, 0.83, 0.95]) })));
    l.renderOrder = 100001;
    scene.add(l);
    items.push({ name: line.name, path: line.group, visible: true, line, edges: l });
  }

  /** Feature edges, computed on first use. */
  function topo(it: Item): Topology | null {
    if (!it.part || heavy) return null;
    if (!it.topo) {
      it.topo = topology(it.part);
      const s = it.topo.sharp;
      it.edges = new THREE.LineSegments(geom(rel(s)), mat(new THREE.LineBasicMaterial()));
      it.sil = new THREE.LineSegments(geom(new Float32Array(it.topo.smooth.length / 12 * 6)), mat(new THREE.LineBasicMaterial()));
      it.sil.frustumCulled = false;
      it.edges.renderOrder = it.sil.renderOrder = 100001;
      scene.add(it.edges, it.sil);
    }
    return it.topo;
  }

  // ---------------------------------------------------------------- camera
  const target = new THREE.Vector3();
  let az = -Math.PI / 4, el = Math.atan(1 / Math.SQRT2), dist = R * 4;
  let usePersp = true, mode: Mode = 'shaded', panTool = false, measuring = false;
  let width = 1, height = 1;
  const cam = () => (usePersp && mode !== 'wire2d' ? persp : ortho);
  const basis = () => {
    const ce = Math.cos(el), se = Math.sin(el), ca = Math.cos(az), sa = Math.sin(az);
    const back = new THREE.Vector3(ce * ca, ce * sa, se);
    const up = new THREE.Vector3(-se * ca, -se * sa, ce);
    const right = new THREE.Vector3().crossVectors(up, back);
    return { back, up, right };
  };
  const halfH = () => dist * Math.tan(FOV * Math.PI / 360);
  function placeCamera() {
    const c = cam(), { back, up } = basis();
    c.position.copy(target).addScaledVector(back, dist);
    c.up.copy(up);
    c.lookAt(target);
    const aspect = width / height;
    if (c === persp) {
      persp.aspect = aspect;
      persp.near = Math.max(dist - R * 6, dist / 500);
      persp.far = dist + R * 12;
    } else {
      const hh = halfH();
      Object.assign(ortho, { left: -hh * aspect, right: hh * aspect, top: hh, bottom: -hh, near: dist - R * 12, far: dist + R * 12 });
    }
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }

  function visibleBox() {
    const b = new THREE.Box3();
    for (const it of items) {
      if (!it.visible) continue;
      const o = it.mesh ?? it.edges;
      o.geometry.computeBoundingBox();
      b.union(o.geometry.boundingBox);
    }
    if (b.isEmpty()) b.set(new THREE.Vector3(-R, -R, -R), new THREE.Vector3(R, R, R));
    return b;
  }
  function fit() {
    const b = visibleBox();
    b.getCenter(target);
    const { back, up, right } = basis();
    const tanY = Math.tan(FOV * Math.PI / 360), aspect = width / height;
    let d = 0, hx = 0, hy = 0;
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).sub(target);
      const x = Math.abs(p.dot(right)), y = Math.abs(p.dot(up)), z = p.dot(back);
      hx = Math.max(hx, x); hy = Math.max(hy, y);
      d = Math.max(d, z + y / tanY, z + x / (tanY * aspect));
    }
    dist = (cam() === persp ? d : Math.max(hy, hx / aspect) / tanY) * 1.12 || R * 4;
    invalidate();
  }

  // ---------------------------------------------------------------- appearance
  function applyMode() {
    for (const m of materials) m.dispose();
    materials.clear();
    const realistic = mode === 'realistic', wire = mode === 'wire2d' || mode === 'wire3d';
    if (realistic && !envTexture) {
      const pm = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment();
      envTexture = pm.fromScene(room, 0.04);
      pm.dispose();
      room.traverse((o: any) => { o.geometry?.dispose(); o.material?.dispose(); });
    }
    scene.environment = realistic ? envTexture.texture : null;
    scene.environmentIntensity = 0.75;
    renderer.toneMapping = realistic ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    renderer.shadowMap.enabled = realistic;
    sun.castShadow = realistic;
    hemi.visible = head.visible = mode === 'shaded';
    sun.visible = realistic;
    ground.visible = realistic && !section.on;
    const cp = section.on ? clip : noClip;
    const base = { clippingPlanes: cp };
    for (const it of items) {
      if (it.line) {
        it.edges.material = mat(new THREE.LineBasicMaterial({ ...base, color: rgbOf(it.line.color, [0.8, 0.83, 0.95]), depthTest: mode !== 'wire3d', toneMapped: false }));
        it.edges.visible = it.visible;
        continue;
      }
      const color = rgbOf(it.part!.color, [0.62, 0.66, 0.78]);
      const poly = { side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, ...base };
      it.mesh.material = mat(mode === 'hidden' ? new THREE.MeshBasicMaterial({ ...poly, color: BG })
        : realistic ? new THREE.MeshStandardMaterial({ ...poly, color, metalness: 0.35, roughness: 0.38 })
          : mode === 'shaded' ? new THREE.MeshLambertMaterial({ ...poly, color })
            : new THREE.MeshBasicMaterial({ ...poly, color, wireframe: true }));
      it.mesh.visible = it.visible && (!wire || heavy);
      it.mesh.castShadow = it.mesh.receiveShadow = realistic;
      if (mode !== 'realistic') topo(it);
      const edgeColor = mode === 'shaded' ? new THREE.Color(0x10142a) : mode === 'hidden' ? new THREE.Color(0xe9ecf8) : rgbOf(it.part!.color, [0.8, 0.83, 0.95]);
      for (const o of [it.edges, it.sil]) {
        if (!o) continue;
        o.material = mat(new THREE.LineBasicMaterial({ ...base, color: edgeColor, depthTest: mode !== 'wire3d', toneMapped: false }));
        o.visible = it.visible && !realistic && (o === it.edges || mode !== 'shaded');
      }
    }
    buildSection();
    invalidate();
  }

  const silKey = { v: '' };
  function updateSilhouettes() {
    if (mode !== 'hidden' && mode !== 'wire3d' && mode !== 'wire2d') return;
    const c = cam(), isP = c === persp;
    const key = `${az},${el},${isP ? `${dist},${target.x},${target.y},${target.z}` : ''},${mode}`;
    if (key === silKey.v) return;
    silKey.v = key;
    const { back } = basis(), eye = c.position;
    for (const it of items) {
      if (!it.sil?.visible) continue;
      const s = it.topo!.smooth, attr = it.sil.geometry.getAttribute('position'), out = attr.array as Float32Array;
      let n = 0;
      for (let i = 0; i < s.length; i += 12) {
        const x = s[i]! - center[0]!, y = s[i + 1]! - center[1]!, z = s[i + 2]! - center[2]!;
        const vx = isP ? eye.x - x : back.x, vy = isP ? eye.y - y : back.y, vz = isP ? eye.z - z : back.z;
        const a = s[i + 6]! * vx + s[i + 7]! * vy + s[i + 8]! * vz;
        const b = s[i + 9]! * vx + s[i + 10]! * vy + s[i + 11]! * vz;
        if ((a > 0) === (b > 0)) continue;
        out[n++] = x; out[n++] = y; out[n++] = z;
        out[n++] = s[i + 3]! - center[0]!; out[n++] = s[i + 4]! - center[1]!; out[n++] = s[i + 5]! - center[2]!;
      }
      attr.needsUpdate = true;
      it.sil.geometry.setDrawRange(0, n / 3);
    }
  }

  // ---------------------------------------------------------------- section
  const section = { on: false, axis: 2, at: 0.5, flip: false };
  const axisRange = () => { const b = visibleBox(), k = 'xyz'[section.axis] as 'x' | 'y' | 'z'; return [b.min[k], b.max[k]] as [number, number]; };
  const sectionPos = () => { const [a, b] = axisRange(); const pad = (b - a) * 0.002; return a - pad + (b - a + pad * 2) * section.at; };

  function dropSection() {
    for (const it of items) {
      for (const o of [...(it.stencil ?? []), it.cap, it.cut]) {
        if (!o) continue;
        scene.remove(o);
        if (o === it.cap || o === it.cut) o.geometry.dispose();
        o.material.dispose();
      }
      it.stencil = it.cap = it.cut = undefined;
    }
  }
  function buildSection() {
    dropSection();
    if (!section.on) return;
    const s = sectionPos(), axis = section.axis;
    const normal = new THREE.Vector3();
    normal.setComponent(axis, section.flip ? 1 : -1);
    plane.set(normal, section.flip ? -s : s);
    const solidView = mode === 'shaded' || mode === 'realistic' || mode === 'hidden';
    let order = 0;
    for (const it of items) {
      if (!it.part || !it.visible) continue;
      // cut outline: plane / triangle intersection
      const P = it.part.positions, I = it.part.indices, level = s + center[axis]!, seg: number[] = [];
      for (let i = 0; i < I.length; i += 3) {
        const pts: number[] = [];
        for (let e = 0; e < 3; e++) {
          const a = I[i + e]! * 3, b = I[i + (e + 1) % 3]! * 3, da = P[a + axis]! - level, db = P[b + axis]! - level;
          if ((da < 0) === (db < 0)) continue;
          const u = da / (da - db);
          for (let k = 0; k < 3; k++) pts.push(P[a + k]! + (P[b + k]! - P[a + k]!) * u - center[k]!);
        }
        if (pts.length === 6) seg.push(...pts);
      }
      it.cut = new THREE.LineSegments(geom(Float32Array.from(seg)), new THREE.LineBasicMaterial({ color: VIOLET, depthTest: mode !== 'wire3d', toneMapped: false }));
      it.cut.renderOrder = 100002;
      scene.add(it.cut);
      // cap: stencil parity, only for closed meshes
      if (!solidView || !seg.length || !(it.topo ?? (it.topo = topology(it.part))).closed || order > 600) continue;
      const stencil = (side: any, op: any) => {
        const m = new THREE.Mesh(it.mesh.geometry, new THREE.MeshBasicMaterial({
          side, clippingPlanes: clip, colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true,
          stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op,
        }));
        m.renderOrder = order;
        scene.add(m);
        return m;
      };
      it.stencil = [stencil(THREE.BackSide, THREE.IncrementWrapStencilOp), stencil(THREE.FrontSide, THREE.DecrementWrapStencilOp)];
      const color = rgbOf(it.part.color, [0.62, 0.66, 0.78]).multiplyScalar(0.55);
      const q = new THREE.PlaneGeometry(R * 4, R * 4);
      if (axis === 0) q.rotateY(Math.PI / 2); else if (axis === 1) q.rotateX(Math.PI / 2);
      it.cap = new THREE.Mesh(q, new THREE.MeshBasicMaterial({
        color: mode === 'hidden' ? new THREE.Color(0x1a1f36) : color, side: THREE.DoubleSide, toneMapped: false,
        stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
      }));
      it.cap.position.setComponent(axis, s);
      it.cap.renderOrder = order + 1;
      it.cap.onAfterRender = () => renderer.clearStencil();
      scene.add(it.cap);
      order += 2;
    }
  }

  // ---------------------------------------------------------------- render
  let raf = 0, disposed = false;
  function invalidate() { if (!raf && !disposed) raf = requestAnimationFrame(render); }
  function draw() {
    placeCamera();
    updateSilhouettes();
    const { back, up, right } = basis();
    head.position.copy(target).addScaledVector(back, R * 3).addScaledVector(up, R * 1.5).addScaledVector(right, R);
    head.target.position.copy(target);
    renderer.render(scene, cam());
  }
  function render() { raf = 0; if (disposed) return; draw(); drawOverlay(); }

  // ---------------------------------------------------------------- measure
  let picks: any[] = [];
  const svgNS = 'http://www.w3.org/2000/svg';
  const over = document.createElementNS(svgNS, 'svg');
  over.setAttribute('class', 'm3d-over');
  const read = h('div', { class: 'm3d-read', 'aria-live': 'polite' });

  const project = (p: any) => { const v = p.clone().project(cam()); return { x: (v.x + 1) / 2 * width, y: (1 - v.y) / 2 * height, z: v.z }; };
  function drawOverlay() {
    over.replaceChildren();
    const pts = picks.map(project);
    const add = (tag: string, a: Record<string, string | number>) => { const e = document.createElementNS(svgNS, tag); for (const k in a) e.setAttribute(k, String(a[k])); over.append(e); };
    if (pts.length === 2) add('line', { x1: pts[0]!.x, y1: pts[0]!.y, x2: pts[1]!.x, y2: pts[1]!.y, stroke: CYAN, 'stroke-width': 2 });
    for (const p of pts) add('circle', { cx: p.x, cy: p.y, r: 6, fill: 'none', stroke: CYAN, 'stroke-width': 2 });
  }
  const world = (p: any) => [p.x + center[0]!, p.y + center[1]!, p.z + center[2]!];
  function readout() {
    read.replaceChildren();
    if (!measuring) return;
    const xyz = (p: any) => world(p).map((v, i) => `${'XYZ'[i]} ${fmt(v)}`).join('  ');
    const card = h('div', null);
    if (picks.length === 2) {
      const d = picks[1].clone().sub(picks[0]);
      card.append(h('b', null, h('bdi', null, `${fmt(d.length())} ${unit}`)),
        h('small', { dir: 'ltr' }, `ΔX ${fmt(Math.abs(d.x))}  ΔY ${fmt(Math.abs(d.y))}  ΔZ ${fmt(Math.abs(d.z))}`));
    } else if (picks.length === 1) card.append(h('span', null, t('Tap the second point')), h('small', { dir: 'ltr' }, xyz(picks[0])));
    else card.append(t('Tap the first point'));
    read.append(card);
  }

  function pick(x: number, y: number) {
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(x / width * 2 - 1, 1 - y / height * 2);
    ray.setFromCamera(ndc, cam());
    ray.params.Line.threshold = halfH() / height * 10;
    const meshes = items.filter(i => i.visible && i.part).map(i => i.mesh), lines = items.filter(i => i.visible && i.line).map(i => i.edges);
    const kept = (p: any) => !section.on || plane.distanceToPoint(p) >= -R * 1e-5;
    const shown = meshes.map(m => m.visible);
    meshes.forEach(m => { m.visible = true; });
    const hit = ray.intersectObjects([...meshes, ...lines], false).find((i: any) => kept(i.point));
    meshes.forEach((m, i) => { m.visible = shown[i]!; });
    const snapPx = 18;
    let best: any = null, bestD = snapPx, bestZ = Infinity;
    const v = new THREE.Vector3();
    const consider = (pos: any, i: number) => {
      v.fromBufferAttribute(pos, i);
      if (!kept(v)) return;
      const s = project(v), d = Math.hypot(s.x - x, s.y - y);
      if (d < bestD - 2 || (d < bestD + 2 && d < snapPx && s.z < bestZ)) { best = v.clone(); bestD = Math.min(d, bestD); bestZ = s.z; }
    };
    if (hit) {
      const pos = hit.object.geometry.getAttribute('position');
      const ids = hit.face ? [hit.face.a, hit.face.b, hit.face.c] : [hit.index, hit.index + 1];
      for (const i of ids) consider(pos, i);
      return best ?? hit.point.clone();
    }
    // a tap just outside a silhouette corner misses every face: snap to the nearest vertex on screen
    let budget = 600_000;
    for (const o of [...meshes, ...lines]) {
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count && budget-- > 0; i++) consider(pos, i);
    }
    return best;
  }
  function tap(x: number, y: number) {
    if (!measuring) return;
    const p = pick(x, y);
    if (!p) return;
    picks = picks.length === 1 ? [picks[0], p] : [p];
    readout();
    invalidate();
  }

  // ---------------------------------------------------------------- input
  const stage = h('div', { class: 'm3d-stage', dir: 'ltr', tabindex: '0', 'aria-label': t('3D view') });
  stage.append(renderer.domElement, over, read);
  const ptr = new Map<number, { x: number; y: number }>();
  let downAt = 0, travel = 0, multi = false, panButton = false;
  const local = (e: PointerEvent | WheelEvent) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function pan(dx: number, dy: number) {
    const { up, right } = basis(), k = 2 * halfH() / height;
    target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
  }
  function zoomAt(f: number, x: number, y: number) {
    const next = Math.min(R * 200, Math.max(R * 0.002, dist * f));
    const k = 2 * halfH() / height * (1 - next / dist);
    const { up, right } = basis();
    target.addScaledVector(right, (x - width / 2) * k).addScaledVector(up, (height / 2 - y) * k);
    dist = next;
  }
  stage.addEventListener('pointerdown', (e: PointerEvent) => {
    stage.setPointerCapture(e.pointerId);
    if (!ptr.size) { downAt = performance.now(); travel = 0; multi = false; panButton = e.button === 1 || e.button === 2 || e.shiftKey; }
    else multi = true;
    ptr.set(e.pointerId, local(e));
  });
  stage.addEventListener('pointermove', (e: PointerEvent) => {
    const old = ptr.get(e.pointerId);
    if (!old) return;
    const p = local(e);
    if (ptr.size === 1) {
      travel += Math.hypot(p.x - old.x, p.y - old.y);
      if (travel > 6) {
        if (panButton || panTool || mode === 'wire2d') pan(p.x - old.x, p.y - old.y);
        else { az -= (p.x - old.x) * 0.008; el = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, el + (p.y - old.y) * 0.008)); }
        invalidate();
      }
    } else if (ptr.size === 2) {
      const other = [...ptr].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(old.x - other.x, old.y - other.y), d1 = Math.hypot(p.x - other.x, p.y - other.y);
      pan((p.x - old.x) / 2, (p.y - old.y) / 2);
      if (d0 > 8 && d1 > 8) zoomAt(d0 / d1, (p.x + other.x) / 2, (p.y + other.y) / 2);
      invalidate();
    }
    ptr.set(e.pointerId, p);
  });
  const release = (e: PointerEvent) => {
    const p = ptr.get(e.pointerId);
    if (!ptr.delete(e.pointerId)) return;
    if (!ptr.size && !multi && e.type === 'pointerup' && travel <= 8 && performance.now() - downAt < 600 && p && !panButton) tap(p.x, p.y);
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener('contextmenu', e => e.preventDefault());
  stage.addEventListener('wheel', (e: WheelEvent) => { e.preventDefault(); const p = local(e); zoomAt(Math.exp(e.deltaY * 0.0012), p.x, p.y); invalidate(); }, { passive: false });
  stage.addEventListener('keydown', (e: KeyboardEvent) => {
    const step = 0.1;
    if (e.key === 'ArrowLeft') az -= step; else if (e.key === 'ArrowRight') az += step;
    else if (e.key === 'ArrowUp') el = Math.min(Math.PI / 2, el + step); else if (e.key === 'ArrowDown') el = Math.max(-Math.PI / 2, el - step);
    else if (e.key === '+' || e.key === '=') dist *= 0.85; else if (e.key === '-') dist *= 1.18; else if (e.key === 'f') { fit(); return; } else return;
    e.preventDefault(); invalidate();
  });

  // ---------------------------------------------------------------- chrome
  const sheets = new Set<{ close(): void }>();
  const openSheet = (o: { title: string; body: Node; modal?: boolean }) => {
    const s = sheet({ ...o, onClose: () => sheets.delete(s) });
    s.el.setAttribute('data-theme', 'dark');
    sheets.add(s);
    return s;
  };
  const button = (name: string, label: string, onClick: () => void, pressed?: boolean, showLabel = true) =>
    h('button', { type: 'button', class: 'm3d-b', 'aria-label': label, title: label, 'aria-pressed': pressed === undefined ? undefined : String(pressed), on: { click: onClick } },
      icon(name, 22), showLabel ? h('span', null, label) : null);

  const MODES: { id: Mode; label: string; icon: string }[] = [
    { id: 'wire2d', label: t('2D wireframe'), icon: 'wire' },
    { id: 'wire3d', label: t('3D wireframe'), icon: 'wire' },
    { id: 'hidden', label: t('Hidden line'), icon: 'hidden-line' },
    { id: 'shaded', label: t('Shaded'), icon: 'shaded' },
    { id: 'realistic', label: t('Realistic'), icon: 'realistic' },
  ];
  const setView = (a: number, e: number) => { az = a; el = e; fit(); };
  function setMode(m: Mode) {
    const was = mode;
    mode = m;
    silKey.v = '';
    if (heavy && (m === 'wire3d' || m === 'hidden')) toast(t('This model is very large: feature edges are not computed.'), { kind: 'warn' });
    applyMode();
    if (m === 'wire2d') setView(-Math.PI / 2, Math.PI / 2);
    else if (was === 'wire2d') setView(-Math.PI / 4, Math.atan(1 / Math.SQRT2));
    buildTools();
  }

  const tools = h('div', { class: 'm3d-tools', role: 'toolbar', 'aria-label': t('3D tools') });
  function buildTools() {
    const cur = MODES.find(m => m.id === mode)!;
    tools.replaceChildren(
      button(cur.icon, t('Style'), async () => { const m = await choose<Mode>({ title: t('Visual style'), items: MODES.map(x => ({ ...x, on: x.id === mode })) }); if (m && !disposed) setMode(m); }),
      button('cube', t('Views'), async () => {
        const v = await choose<'top' | 'front' | 'right' | 'iso' | 'projection'>({ title: t('Views'), items: [
          { id: 'top', label: t('Top') }, { id: 'front', label: t('Front') }, { id: 'right', label: t('Right') }, { id: 'iso', label: t('Isometric') },
          { id: 'projection', label: usePersp ? t('Switch to orthographic') : t('Switch to perspective') }] });
        if (!v || disposed) return;
        if (v === 'projection') { usePersp = !usePersp; silKey.v = ''; fit(); return; }
        if (mode === 'wire2d' && v !== 'top') setMode('wire3d');
        if (v === 'top') setView(-Math.PI / 2, Math.PI / 2);
        else if (v === 'front') setView(-Math.PI / 2, 0);
        else if (v === 'right') setView(0, 0);
        else setView(-Math.PI / 4, Math.atan(1 / Math.SQRT2));
      }),
      button(panTool || mode === 'wire2d' ? 'pan' : 'orbit', panTool || mode === 'wire2d' ? t('Pan') : t('Orbit'), () => { panTool = !panTool; buildTools(); }, panTool),
      button('fit', t('Fit'), () => fit()),
      button('section', t('Section'), () => { section.on = !section.on; if (section.on) faceCut(); sectionBar.hidden = !section.on; applyMode(); syncSection(); buildTools(); }, section.on),
      button('measure', t('Measure'), () => { measuring = !measuring; picks = []; readout(); invalidate(); buildTools(); }, measuring),
      button('layer', t('Objects'), () => treeSheet()),
    );
  }

  // section bar
  const slider = h('input', { type: 'range', min: '0', max: '1000', step: '1', value: '500', 'aria-label': t('Section position') }) as HTMLInputElement;
  const out = h('output', { dir: 'ltr' });
  const axisButtons = [0, 1, 2].map(k => h('button', { type: 'button', class: 'm3d-b', 'aria-pressed': String(k === section.axis), on: { click: () => { section.axis = k; faceCut(); syncSection(); buildSection(); invalidate(); } } }, 'XYZ'[k]!));
  const sectionBar = h('div', { class: 'm3d-section', hidden: true, role: 'group', 'aria-label': t('Section plane') }, ...axisButtons,
    h('button', { type: 'button', class: 'm3d-b', on: { click: () => { section.flip = !section.flip; buildSection(); invalidate(); } } }, t('Flip')), slider, out);
  /** remove the half that faces the viewer, so the cut surface is what you see */
  function faceCut() { section.flip = basis().back.getComponent(section.axis) < -0.01; }
  function syncSection() {
    axisButtons.forEach((b, k) => b.setAttribute('aria-pressed', String(k === section.axis)));
    out.textContent = `${'XYZ'[section.axis]} = ${fmt(sectionPos() + center[section.axis]!)}`;
  }
  let cutRaf = 0;
  slider.addEventListener('input', () => {
    section.at = Number(slider.value) / 1000;
    syncSection();
    if (!cutRaf) cutRaf = requestAnimationFrame(() => { cutRaf = 0; if (!disposed) { buildSection(); invalidate(); } });
  });

  function setVisible(list: Item[], on: boolean) { for (const it of list) it.visible = on; applyMode(); }
  function treeSheet() {
    interface Node { name: string; items: Item[]; kids: Map<string, Node>; depth: number }
    const top: Node = { name: '', items: [], kids: new Map(), depth: -1 };
    for (const it of items) {
      let n = top;
      n.items.push(it);
      const path = it.path[it.path.length - 1] === it.name ? it.path : [...it.path, it.name];
      for (const seg of path) {
        let k = n.kids.get(seg);
        if (!k) n.kids.set(seg, k = { name: seg, items: [], kids: new Map(), depth: n.depth + 1 });
        n = k;
        n.items.push(it);
      }
    }
    const boxes: { el: HTMLInputElement; node: Node }[] = [];
    const sync = () => { for (const b of boxes) { const n = b.node.items.filter(i => i.visible).length; b.el.checked = n > 0; b.el.indeterminate = n > 0 && n < b.node.items.length; } };
    const list = h('div', { class: 'm3x-tree' });
    let rows = 0;
    const walk = (n: Node) => {
      for (const k of n.kids.values()) {
        if (++rows > 800) return;
        const input = h('input', { type: 'checkbox' }) as HTMLInputElement;
        input.addEventListener('change', () => { setVisible(k.items, input.checked); sync(); });
        boxes.push({ el: input, node: k });
        list.append(h('div', { class: 'm3x-node', style: { paddingInlineStart: `${k.depth * 18}px` } }, h('label', null, input, h('bdi', null, k.name || t('Unnamed'))),
          h('button', { type: 'button', class: 'btn', on: { click: () => { setVisible(items, false); setVisible(k.items, true); sync(); fit(); } } }, t('Isolate'))));
        walk(k);
      }
    };
    walk(top);
    const all = h('button', { type: 'button', class: 'btn', on: { click: () => { setVisible(items, true); sync(); fit(); } } }, t('Show all'));
    openSheet({ title: t('Objects'), modal: false, body: h('div', { class: 'm3x' }, h('div', { class: 'm3x-row' }, all), rows > 800 ? h('p', null, t('Only the first 800 rows are listed.')) : null, list) });
    sync();
  }

  function infoSheet() {
    const closed = model.parts.length > 0 && !heavy && items.filter(i => i.part).every(i => (i.topo ?? (i.topo = topology(i.part!))).closed);
    const rows: [string, string][] = [
      [t('Format'), model.format],
      [t('Size X × Y × Z'), `${size.map(fmt).join(' × ')} ${unit}`],
      [t('Triangles'), triangleCount(model).toLocaleString('en')],
      [t('Parts'), String(model.parts.length)],
    ];
    if (closed) rows.push([t('Mesh volume'), `${fmt(Math.abs(volume(model)))} ${unit}³`]);
    openSheet({ title: t('Model information'), body: h('div', { class: 'm3x' },
      h('dl', null, ...rows.flatMap(([a, b]) => [h('dt', null, a), h('dd', null, h('bdi', null, b))])),
      model.warnings.length ? h('div', { class: 'm3x-warn' }, h('ul', null, ...model.warnings.map(w => h('li', { dir: 'auto' }, t(w))))) : null) });
  }

  async function snapshot() {
    draw();
    // same task as the draw: the buffer is still intact
    const c = document.createElement('canvas');
    c.width = renderer.domElement.width; c.height = renderer.domElement.height;
    const g = c.getContext('2d')!;
    g.drawImage(renderer.domElement, 0, 0);
    const k = c.width / width;
    const pts = picks.map(project);
    g.strokeStyle = CYAN; g.fillStyle = CYAN; g.lineWidth = 2 * k;
    for (const p of pts) { g.beginPath(); g.arc(p.x * k, p.y * k, 6 * k, 0, Math.PI * 2); g.stroke(); }
    if (pts.length === 2) {
      g.beginPath(); g.moveTo(pts[0]!.x * k, pts[0]!.y * k); g.lineTo(pts[1]!.x * k, pts[1]!.y * k); g.stroke();
      g.font = `${14 * k}px system-ui,sans-serif`;
      g.fillText(`${fmt(picks[1].distanceTo(picks[0]))} ${unit}`, (pts[0]!.x + pts[1]!.x) / 2 * k + 8 * k, (pts[0]!.y + pts[1]!.y) / 2 * k - 8 * k);
    }
    const blob: Blob | null = await new Promise(r => c.toBlob(r, 'image/png'));
    if (!blob) { toast(t('The snapshot could not be created.'), { kind: 'error' }); return; }
    try {
      if (await platform.save(`${model.name || 'model'}.png`, 'image/png', new Uint8Array(await blob.arrayBuffer()))) toast(t('Snapshot saved.'));
    } catch (e) { toast((e as Error).message, { kind: 'error' }); }
  }

  const bar = h('div', { class: 'm3d-top' },
    button('back', t('Back'), () => { dispose(); opts.onBack(); }, undefined, false),
    h('h1', { class: 'm3d-title', dir: 'auto' }, opts.title),
    button(model.warnings.length ? 'warn' : 'info-c', t('Model information'), infoSheet, undefined, false),
    button('download', t('Save PNG snapshot'), () => void snapshot(), undefined, false),
    button('convert', t('Export'), () => openSheet({ title: t('Export'), body: exportPanel(model, opts.sats ?? []) }), undefined, false));
  root.append(bar, h('div', { class: 'm3d-body' }, h('div', { class: 'm3d-main' }, stage, sectionBar), tools));

  renderer.domElement.addEventListener('webglcontextlost', (e: Event) => { e.preventDefault(); if (!disposed) toast(t('The 3D view was reset by the device.'), { kind: 'warn' }); });
  renderer.domElement.addEventListener('webglcontextrestored', () => invalidate());
  let fitted = false;
  const ro = new ResizeObserver(() => {
    const w = stage.clientWidth, ht = stage.clientHeight;
    if (!w || !ht) return;
    width = w; height = ht;
    renderer.setSize(w, ht, false);
    if (!fitted) { fitted = true; fit(); }
    // setSize clears the canvas, so draw in the same frame
    render();
  });
  ro.observe(stage);
  // the app may replace the screen without using our back button
  const mo = new MutationObserver(() => { if (!root.isConnected) dispose(); });
  mo.observe(document.body, { childList: true, subtree: true });

  buildTools();
  applyMode();
  if (model.warnings.length) toast(t(model.warnings[0]!), { kind: 'warn', ms: 3500 });

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    cancelAnimationFrame(cutRaf);
    ro.disconnect();
    mo.disconnect();
    for (const s of [...sheets]) s.close();
    dropSection();
    for (const it of items) for (const o of [it.mesh, it.edges, it.sil]) o?.geometry.dispose();
    for (const m of materials) m.dispose();
    ground.geometry.dispose();
    ground.material.dispose();
    sun.shadow.map?.dispose();
    envTexture?.dispose();
    scene.clear();
    renderer.dispose();
    renderer.forceContextLoss();
    root.remove();
  }
  return { dispose };
}
