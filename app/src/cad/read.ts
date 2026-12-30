/** acad-ts objects -> plain DocData. Never drops an entity: what cannot be mapped becomes t:'other'. */
import * as A from '@node-projects/acad-ts';
import type { Attrib, BlockD, DimE, DimFmt, DimKind, DimStyleD, DocData, DocReport, Ent, EntBase, HatchPath, LayerD, LayoutD, LTypeD, PV, StyleD, TextE, V3, ViewD } from '../contracts';
import { fitCtrl } from '../core/fitspline';
import { dimValue } from '../core/edit';
import { DIM_FMT, dimFactor, isAngular } from '../core/dimfmt';
import { add, colorNum, decodeU, flattenSpline, len, norm, num, ocs, sub, TAU, v3, type Ocs } from './common';

export interface ReadCtx {
  idOf(o: any): string;
}

const ci = (s: string) => s.toLowerCase();
const name = (s: any) => decodeU(s ?? '');
const ltName = (s: any): string => {
  const n = name(s) || 'ByLayer';
  const l = ci(n);
  return l === 'bylayer' ? 'ByLayer' : l === 'byblock' ? 'ByBlock' : l === 'continuous' ? 'Continuous' : n;
};

function base(o: any, space: string, ctx: ReadCtx): EntBase {
  const b: EntBase = {
    id: ctx.idOf(o),
    layer: name(o.layer?.name) || '0',
    color: colorNum(o.color),
    lt: ltName(o.lineType?.name),
    lts: num(o.lineTypeScale ?? 1),
    lw: num(o.lineWeight ?? -1),
    space,
  };
  if (o.isInvisible) b.hidden = true;
  return b;
}

/** flags for an entity whose geometry is stored in its own OCS */
function tiltFlags<T extends EntBase>(e: T, c: Ocs): T {
  if (c.kind === 'down') e.flip = true;
  else if (c.kind === 'tilt') e.locked = true;
  return e;
}

function boxOf(o: any): [number, number, number, number] | null {
  try {
    const b = o.getBoundingBox?.();
    if (!b || !b.min || !b.max) return null;
    const r: [number, number, number, number] = [b.min.x, b.min.y, b.max.x, b.max.y];
    return r.every(Number.isFinite) ? r : null;
  } catch {
    return null;
  }
}

function other(o: any, b: EntBase, kind: string, note: string): Ent {
  const e: Ent = { ...b, t: 'other', kind, note, box: boxOf(o) };
  if (o instanceof A.ModelerGeometry) {
    try {
      const sat = o.getAcisText();
      if (sat) e.sat = sat;
    } catch { /* binary ACIS: preserved, not readable */ }
  }
  return e;
}

export function readText(o: any, space: string, ctx: ReadCtx): TextE {
  const c = ocs(o.normal);
  let h = num(o.horizontalAlignment);
  let v = num(o.verticalAlignment);
  let p: any = o.insertPoint;
  if (h === 3 || h === 5) { h = 0; v = 0; }
  else if (h === 4) { h = 1; v = 2; p = o.alignmentPoint; }
  else if (h !== 0 || v !== 0) p = o.alignmentPoint;
  const rot = num(o.rotation);
  return tiltFlags<TextE>({
    ...base(o, space, ctx), t: 'text',
    p: c.toW(v3(p)),
    s: decodeU(o.value),
    height: num(o.height),
    rot: c.kind === 'down' ? Math.PI - rot : rot,
    h: h as 0 | 1 | 2,
    v: v as 0 | 1 | 2 | 3,
    style: name(o.style?.name) || 'Standard',
    wf: num(o.widthFactor) || 1,
    obl: num(o.obliqueAngle),
  }, c);
}

/** Flattened/bulged loop of one hatch boundary path, in the hatch OCS. */
function hatchLoop(path: any): PV[] {
  const out: PV[] = [];
  const near = (a: PV, b: PV) => Math.abs(a[0] - b[0]) <= 1e-7 * (1 + Math.abs(a[0])) && Math.abs(a[1] - b[1]) <= 1e-7 * (1 + Math.abs(a[1]));
  const push = (pts: PV[]) => {
    for (let i = 0; i < pts.length; i++) {
      if (i === 0 && out.length && near(out[out.length - 1], pts[0])) out[out.length - 1] = pts[0];
      else out.push(pts[i]);
    }
  };
  for (const e of path.edges) {
    if (e instanceof A.HatchBoundaryPathPolyline) {
      push(e.vertices.map((p: any): PV => [num(p.x), num(p.y), num(p.z)]));
    } else if (e instanceof A.HatchBoundaryPathLine) {
      push([[num(e.start.x), num(e.start.y), 0], [num(e.end.x), num(e.end.y), 0]]);
    } else if (e instanceof A.HatchBoundaryPathArc) {
      // Clockwise edges store mirrored angles (DXF convention).
      const ccw = e.counterClockWise;
      const s = ccw ? e.startAngle : -e.startAngle;
      let sweep = ccw ? norm(e.endAngle - e.startAngle) : -norm(e.endAngle - e.startAngle);
      if (Math.abs(sweep) < 1e-9) sweep = ccw ? TAU : -TAU;
      const at = (a: number, bulge: number): PV => [e.center.x + e.radius * Math.cos(a), e.center.y + e.radius * Math.sin(a), bulge];
      const parts = Math.abs(sweep) > Math.PI + 1e-9 ? 2 : 1;
      const bulge = Math.tan(sweep / parts / 4);
      const pts: PV[] = [];
      for (let i = 0; i < parts; i++) pts.push(at(s + (sweep * i) / parts, bulge));
      pts.push(at(s + sweep, 0));
      push(pts);
    } else if (e instanceof A.HatchBoundaryPathEllipse) {
      const ccw = e.counterClockWise;
      const r = e.minorToMajorRatio || 1;
      const toParam = (a: number) => Math.atan2(Math.sin(a) / r, Math.cos(a));
      let sweep = norm(e.endAngle - e.startAngle);
      if (sweep < 1e-9) sweep = TAU;
      let p0 = toParam(ccw ? e.startAngle : -e.startAngle);
      let ps = sweep >= TAU - 1e-9 ? TAU : norm(toParam(e.startAngle + sweep) - toParam(e.startAngle));
      if (!ccw) ps = -ps;
      const mx = e.majorAxisEndPoint.x;
      const my = e.majorAxisEndPoint.y;
      const n = Math.max(8, Math.ceil((Math.abs(ps) / TAU) * 180));
      const pts: PV[] = [];
      for (let i = 0; i <= n; i++) {
        const t = p0 + (ps * i) / n;
        pts.push([e.center.x + mx * Math.cos(t) - my * r * Math.sin(t), e.center.y + my * Math.cos(t) + mx * r * Math.sin(t), 0]);
      }
      push(pts);
    } else if (e instanceof A.HatchBoundaryPathSpline) {
      const ctrl = e.controlPoints.map((p: any): V3 => [p.x, p.y, 0]);
      const weights = e.controlPoints.map((p: any) => (e.isRational && p.z ? p.z : 1));
      const fit = e.fitPoints.map((p: any): V3 => [p.x, p.y, 0]);
      push(flattenSpline(e.degree, e.knots, ctrl, weights, fit).map((p): PV => [p[0], p[1], 0]));
    }
  }
  if (out.length > 1 && near(out[out.length - 1], out[0])) out.pop();
  return out;
}

function readHatch(o: A.Hatch, space: string, ctx: ReadCtx): Ent {
  const c = ocs(o.normal);
  const z = num(o.elevation);
  const paths: HatchPath[] = o.paths.map((p: any) => {
    let pts = hatchLoop(p);
    if (c.kind === 'down') pts = pts.map((q): PV => [-q[0] + 0, q[1], -q[2] + 0]);
    else if (c.kind === 'tilt') {
      // Bulges do not survive projection: tessellate as chords in WCS.
      pts = pts.map((q): PV => {
        const w = c.toW([q[0], q[1], z]);
        return [w[0], w[1], 0];
      });
    }
    return { pts, outer: (num(p.flags) & (1 | 16)) !== 0 };
  });
  const flip = c.kind === 'down';
  const lines = o.isSolid ? [] : (o.pattern?.lines ?? []).map((l: any) => {
    const a = num(l.angle);
    return [flip ? Math.PI - a : a, num(flip ? -l.basePoint.x : l.basePoint.x), num(l.basePoint.y), num(flip ? -l.offset.x : l.offset.x), num(l.offset.y), ...l.dashLengths.map(num)];
  });
  const angle = num(o.patternAngle);
  return tiltFlags({
    ...base(o, space, ctx), t: 'hatch' as const, paths,
    pattern: name(o.pattern?.name) || 'SOLID',
    solid: !!o.isSolid,
    scale: num(o.patternScale) || 1,
    angle: flip ? Math.PI - angle : angle,
    lines,
  }, c);
}

/** Kind and defining points in world coordinates; angles are stored in the object's own coordinate system. */
function dimShape(o: A.Dimension): { kind: DimKind; pts: V3[]; rot: number; yd?: boolean; textPos: V3 } | null {
  const d: any = o, c = ocs(o.normal), down = c.kind === 'down', world = (a: number) => down ? norm(Math.PI - a) : a;
  let kind: DimKind;
  let pts: V3[];
  const textPos: V3 = c.toW(v3(d.textMiddlePoint));
  let rot = 0;
  let yd: boolean | undefined;
  if (d instanceof A.DimensionLinear) { kind = 'linear'; pts = [v3(d.firstPoint), v3(d.secondPoint), v3(d.definitionPoint)]; rot = world(num(d.rotation)); }
  else if (d instanceof A.DimensionAligned) { kind = 'aligned'; pts = [v3(d.firstPoint), v3(d.secondPoint), v3(d.definitionPoint)]; }
  else if (d instanceof A.DimensionAngular2Line) { kind = 'ang2'; pts = [v3(d.firstPoint), v3(d.secondPoint), v3(d.angleVertex), v3(d.definitionPoint), v3(d.dimensionArc)]; }
  else if (d instanceof A.DimensionAngular3Pt) { kind = 'ang3'; pts = [v3(d.angleVertex), v3(d.firstPoint), v3(d.secondPoint), v3(d.definitionPoint)]; }
  else if (d instanceof A.DimensionArc) { kind = 'arclen'; pts = [v3(d.center), v3(d.firstPoint), v3(d.secondPoint), v3(d.definitionPoint)]; if (down) [pts[1], pts[2]] = [pts[2], pts[1]]; /* counter-clockwise seen from above */ }
  else if (d instanceof A.DimensionRadius) { kind = 'radius'; pts = [v3(d.definitionPoint), v3(d.angleVertex), textPos]; }
  else if (d instanceof A.DimensionDiameter) { kind = 'diameter'; pts = [v3(d.definitionPoint), v3(d.angleVertex), textPos]; }
  else if (d instanceof A.DimensionOrdinate) { kind = 'ordinate'; pts = [v3(d.definitionPoint), v3(d.featureLocation), v3(d.leaderEndpoint)]; rot = norm(world(-num(d.horizontalDirection))); yd = !d.isOrdinateTypeX; }
  else return null;
  return { kind, pts, rot, textPos, ...(yd === undefined ? {} : { yd }) };
}
/** Raw size of a dimension. The library turns ordinate and linear dimensions of a turned or flipped coordinate system the wrong way. */
export function dimSize(o: A.Dimension): number {
  const s = dimShape(o);
  return s && !isAngular(s.kind) && ocs(o.normal).kind !== 'tilt' ? dimValue(s) : num(o.measurement);
}

function readDim(o: A.Dimension, space: string, ctx: ReadCtx): Ent {
  const shape = dimShape(o);
  if (!shape) return other(o, base(o, space, ctx), 'DIMENSION', 'Unknown dimension type');
  const { kind, pts, rot, textPos, yd } = shape;
  let st: any = null;
  try { st = o.getActiveDimensionStyle(); } catch { st = o.style; }
  const scale = num(st?.scaleFactor) || 1;
  let value = 0;
  try { value = dimSize(o); } catch { /* degenerate definition points */ }
  const own = readDimFmt(st), sty = readDimFmt(o.style), ang = isAngular(kind);
  value *= dimFactor(own, kind, space === 'Model');
  const e: DimE = {
    ...base(o, space, ctx), t: 'dim', kind, pts, rot, ...(yd === undefined ? {} : { yd }),
    textPos: o.isTextUserDefinedLocation ? textPos : null,
    text: decodeU(o.text),
    value,
    style: name(o.style?.name) || 'Standard',
    block: name(o.block?.name),
    th: num(st?.textHeight) * scale,
    arrow: num(st?.arrowSize) * scale,
    prec: ang && own.adec >= 0 ? own.adec : own.dec,
  };
  const diff = Object.fromEntries(Object.entries(own).filter(([k, v]) => k !== 'dec' && k !== 'adec' && v !== (sty as any)[k])) as Partial<DimFmt>;
  if (Object.keys(diff).length) e.fmt = diff;
  return tiltFlags(e, ocs(o.normal));
}

function readMLeader(o: any, space: string, ctx: ReadCtx): Ent {
  const c = o.contextData;
  const lines: V3[][] = [];
  let landing: V3 | null = null;
  for (const root of c?.leaderRoots ?? []) {
    const conn = v3(root.connectionPoint);
    if (!landing) landing = conn;
    for (const l of root.lines) lines.push([...l.points.map(v3), conn]);
  }
  const e: Ent = {
    ...base(o, space, ctx), t: 'mleader', lines, landing,
    p: v3(c?.textLocation),
    s: decodeU(c?.textLabel),
    height: num(c?.textHeight),
    arrow: num(c?.arrowheadSize),
    attach: num(c?.textAttachmentPoint),
    rot: num(c?.textRotation),
  };
  const blk = c?.blockContent ?? o.blockContentId;
  if (blk?.name) e.block = name(blk.name);
  return e;
}

/** Ordered WCS point list of a light or 2D heavy polyline, as a 'poly' (or a locked 'poly3' when tilted). */
function readPoly(o: any, verts: { x: number; y: number; b: number }[], closed: boolean, width: number, heavy: boolean, space: string, ctx: ReadCtx): Ent {
  const c = ocs(o.normal);
  const z = num(o.elevation);
  if (c.kind === 'tilt') {
    const pts: V3[] = [];
    const n = verts.length;
    for (let i = 0; i < n; i++) {
      const a = verts[i];
      pts.push(c.toW([a.x, a.y, z]));
      if (a.b && (i < n - 1 || closed)) {
        const q = verts[(i + 1) % n];
        const sweep = 4 * Math.atan(a.b);
        const dx = q.x - a.x;
        const dy = q.y - a.y;
        const k = 1 / (2 * Math.tan(sweep / 2));
        const cx = (a.x + q.x) / 2 - dy * k;
        const cy = (a.y + q.y) / 2 + dx * k;
        const r = Math.hypot(a.x - cx, a.y - cy);
        const s = Math.atan2(a.y - cy, a.x - cx);
        const m = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 32)));
        for (let j = 1; j < m; j++) pts.push(c.toW([cx + r * Math.cos(s + (sweep * j) / m), cy + r * Math.sin(s + (sweep * j) / m), z]));
      }
    }
    return { ...base(o, space, ctx), t: 'poly3', pts, closed, locked: true };
  }
  const down = c.kind === 'down';
  const e: Ent = {
    ...base(o, space, ctx), t: 'poly',
    pts: verts.map((p): PV => (down ? [-p.x + 0, p.y, -p.b + 0] : [p.x, p.y, p.b])),
    closed, z: down ? -z + 0 : z, width,
  };
  if (heavy) e.heavy = true;
  return tiltFlags(e, c);
}

function meshEnt(o: any, space: string, ctx: ReadCtx, verts: any[], faces: number[][], src: string): Ent {
  const flat = new Array<number>(verts.length * 3);
  for (let i = 0; i < verts.length; i++) {
    const p = verts[i].location ?? verts[i];
    flat[i * 3] = num(p.x);
    flat[i * 3 + 1] = num(p.y);
    flat[i * 3 + 2] = num(p.z);
  }
  return { ...base(o, space, ctx), t: 'mesh', verts: flat, faces, src };
}

export function readEntity(o: any, space: string, ctx: ReadCtx): Ent {
  try {
    return mapEntity(o, space, ctx);
  } catch (err) {
    let b: EntBase;
    try { b = base(o, space, ctx); } catch { b = { id: ctx.idOf(o), layer: '0', color: 256, lt: 'ByLayer', lts: 1, lw: -1, space }; }
    return other(o, b, o.objectName || o.constructor.name, `Could not interpret: ${(err as Error).message}`);
  }
}

function mapEntity(o: any, space: string, ctx: ReadCtx): Ent {
  if (o instanceof A.Line) return { ...base(o, space, ctx), t: 'line', a: v3(o.startPoint), b: v3(o.endPoint) };
  if (o instanceof A.Circle) {
    const c = ocs(o.normal);
    const center = c.toW(v3(o.center));
    const arc = o instanceof A.Arc ? o : null;
    if (c.kind === 'tilt') {
      const s = arc ? arc.startAngle : 0;
      const sweep = arc ? norm(arc.endAngle - arc.startAngle) || TAU : TAU;
      const n = Math.max(8, Math.ceil((sweep / TAU) * 128));
      const pts: V3[] = [];
      const oc = v3(o.center);
      for (let i = 0; i <= (arc ? n : n - 1); i++) {
        const a = s + (sweep * i) / n;
        pts.push(c.toW([oc[0] + o.radius * Math.cos(a), oc[1] + o.radius * Math.sin(a), oc[2]]));
      }
      return { ...base(o, space, ctx), t: 'poly3', pts, closed: !arc, locked: true };
    }
    if (!arc) return tiltFlags({ ...base(o, space, ctx), t: 'circle', c: center, r: num(o.radius) }, c);
    const down = c.kind === 'down';
    return tiltFlags({
      ...base(o, space, ctx), t: 'arc', c: center, r: num(o.radius),
      a0: down ? norm(Math.PI - arc.endAngle) : num(arc.startAngle),
      a1: down ? norm(Math.PI - arc.startAngle) : num(arc.endAngle),
    }, c);
  }
  if (o instanceof A.Ellipse) {
    const down = ocs(o.normal).kind === 'down';
    const s = num(o.startParameter);
    const t = num(o.endParameter);
    const full = Math.abs(Math.abs(t - s) - TAU) < 1e-9 || Math.abs(t - s) < 1e-12;
    const e: Ent = {
      ...base(o, space, ctx), t: 'ellipse', c: v3(o.center), maj: v3(o.majorAxisEndPoint), ratio: num(o.radiusRatio),
      a0: full ? 0 : down ? norm(-t) : s,
      a1: full ? TAU : down ? norm(-s) : t,
    };
    if (down) e.flip = true;
    else if (ocs(o.normal).kind === 'tilt') e.locked = true;
    return e;
  }
  if (o instanceof A.LwPolyline) {
    const verts = o.vertices.map((v: any) => ({ x: num(v.location.x), y: num(v.location.y), b: num(v.bulge) }));
    const w = num(o.constantWidth) || num(o.vertices[0]?.startWidth);
    return readPoly(o, verts, o.isClosed, w, false, space, ctx);
  }
  if (o instanceof A.PolyfaceMesh) {
    const faces = o.faces.map((f: any) => [f.index1, f.index2, f.index3, f.index4].filter((i: number) => i !== 0).map((i: number) => Math.abs(i) - 1));
    return meshEnt(o, space, ctx, [...o.vertices], faces, 'polyface');
  }
  if (o instanceof A.PolygonMesh) {
    const m = o.mVertexCount;
    const n = o.nVertexCount;
    const faces: number[][] = [];
    const closedM = (num(o.flags) & 1) !== 0;
    const closedN = (num(o.flags) & 32) !== 0;
    const verts = [...o.vertices];
    for (let i = 0; i < (closedM ? m : m - 1); i++) {
      for (let j = 0; j < (closedN ? n : n - 1); j++) {
        const a = i * n + j;
        const b = i * n + ((j + 1) % n);
        const c = ((i + 1) % m) * n + ((j + 1) % n);
        const d = ((i + 1) % m) * n + j;
        if (Math.max(a, b, c, d) < verts.length) faces.push([a, b, c, d]);
      }
    }
    return meshEnt(o, space, ctx, verts, faces, 'polygon');
  }
  if (o instanceof A.Polyline3D) {
    return { ...base(o, space, ctx), t: 'poly3', pts: [...o.vertices].map((v: any) => v3(v.location)), closed: o.isClosed };
  }
  if (o instanceof A.Polyline2D) {
    // vertex flag 16 = spline frame control point, not part of the drawn curve
    const verts = [...o.vertices].filter((v: any) => !(num(v.flags) & 16)).map((v: any) => ({ x: num(v.location.x), y: num(v.location.y), b: num(v.bulge) }));
    return readPoly(o, verts, o.isClosed, num(o.startWidth), true, space, ctx);
  }
  if (o instanceof A.Spline) {
    const fit = o.fitPoints.map(v3);
    const dir = (t: any): V3 | null => { const d = t ? v3(t) : null; return d && len(d) > 1e-12 ? d : null; };
    const tan: [V3 | null, V3 | null] = [dir(o.startTangent), dir(o.endTangent)];
    const kp = num(o.knotParametrization);
    // Many DWG splines store fit points only: work out the curve the way AutoCAD does, and give it to every exporter too.
    if (!o.controlPoints.length && fit.length > 1) {
      const c = fitCtrl(fit, !!o.isClosed, { t0: tan[0], t1: tan[1], kp });
      if (c) { o.degree = 3; o.controlPoints = c.ctrl.map(p => new A.XYZ(p[0], p[1], p[2])); o.knots = c.knots; }
    }
    const e: Ent = {
      ...base(o, space, ctx), t: 'spline', deg: num(o.degree), ctrl: o.controlPoints.map(v3), knots: o.knots.map(num),
      weights: o.weights.map(num), fit, closed: !!o.isClosed,
    };
    if (fit.length && (tan[0] || tan[1])) e.tan = tan;
    if (fit.length && (kp === 1 || kp === 2)) e.kp = kp;
    return e;
  }
  if (o instanceof A.AttributeBase) {
    const e = readText(o, space, ctx);
    e.attTag = decodeU((o as any).tag);
    return e;
  }
  if (o instanceof A.TextEntity) return readText(o, space, ctx);
  if (o instanceof A.MText) {
    const c = ocs(o.normal);
    const e: Ent = {
      ...base(o, space, ctx), t: 'mtext', p: v3(o.insertPoint), s: decodeU(o.value), height: num(o.height), rot: num(o.rotation),
      width: num(o.rectangleWidth), attach: num(o.attachmentPoint) || 1, style: name(o.style?.name) || 'Standard', ls: num(o.lineSpacing) || 1,
    };
    return tiltFlags(e, c);
  }
  if (o instanceof A.Insert) {
    const c = ocs(o.normal);
    const down = c.kind === 'down';
    const attribs: Attrib[] = [];
    for (const a of o.attributes ?? []) {
      const at: Attrib = { tag: decodeU((a as any).tag), text: readText(a, space, ctx) };
      if ((num((a as any).flags) & 1) !== 0) at.invisible = true;
      attribs.push(at);
    }
    const sx = num(o.xScale);
    const rot = num(o.rotation);
    const dx = num(o.columnSpacing);
    const e: Ent = {
      ...base(o, space, ctx), t: 'insert', block: name(o.block?.name),
      p: c.toW(v3(o.insertPoint)),
      sx: down ? -sx + 0 : sx, sy: num(o.yScale), sz: down ? -num(o.zScale) + 0 : num(o.zScale),
      rot: down ? -rot + 0 : rot,
      cols: num(o.columnCount) || 1, rows: num(o.rowCount) || 1, dx: down ? -dx + 0 : dx, dy: num(o.rowSpacing),
      attribs,
    };
    if (o.block?.blockEntity?.xRefPath) e.xref = true;
    // A table is drawn from its anonymous block but its cells cannot be edited here.
    if (o instanceof A.TableEntity) e.locked = true;
    return tiltFlags(e, c);
  }
  if (o instanceof A.Hatch) return readHatch(o, space, ctx);
  if (o instanceof A.Dimension) return readDim(o, space, ctx);
  if (o instanceof A.Leader) {
    let arrow = 0;
    try { arrow = num(o.style.arrowSize) * (num(o.style.scaleFactor) || 1); } catch { /* no style */ }
    const e: Ent = { ...base(o, space, ctx), t: 'leader', pts: o.vertices.map(v3), arrow, hasArrow: !!o.arrowHeadEnabled };
    if (num(o.pathType) === 1) e.spline = true;
    return e;
  }
  if (o instanceof A.MultiLeader) return readMLeader(o, space, ctx);
  if (o instanceof A.Solid) {
    const c = ocs(o.normal);
    const q = [o.firstCorner, o.secondCorner, o.thirdCorner, o.fourthCorner].map(p => c.toW(v3(p)));
    const tri = len(sub(q[2], q[3])) === 0;
    return tiltFlags({ ...base(o, space, ctx), t: 'face', kind: 'solid', pts: tri ? [q[0], q[1], q[2]] : [q[0], q[1], q[3], q[2]], hiddenEdges: 0 }, c);
  }
  if (o instanceof A.Face3D) {
    const q = [o.firstCorner, o.secondCorner, o.thirdCorner, o.fourthCorner].map(v3);
    if (len(sub(q[2], q[3])) === 0) q.pop();
    return { ...base(o, space, ctx), t: 'face', kind: 'face3d', pts: q, hiddenEdges: num(o.flags) };
  }
  if (o instanceof A.Mesh) return meshEnt(o, space, ctx, o.vertices, o.faces.map((f: number[]) => f.slice()), 'mesh');
  if (o instanceof A.RasterImage) {
    return { ...base(o, space, ctx), t: 'image', p: v3(o.insertPoint), u: v3(o.uVector), v: v3(o.vVector), w: num(o.size.x), h: num(o.size.y), path: decodeU(o.definition?.fileName) };
  }
  if (o instanceof A.Wipeout) {
    const at = (x: number, y: number): [number, number] => {
      const i = o.insertPoint;
      const a = x + 0.5;
      const b = num(o.size.y) - (y + 0.5);
      return [num(i.x + o.uVector.x * a + o.vVector.x * b), num(i.y + o.uVector.y * a + o.vVector.y * b)];
    };
    let c: any[] = o.clipBoundaryVertices;
    if (c.length === 2) c = [c[0], { x: c[1].x, y: c[0].y }, c[1], { x: c[0].x, y: c[1].y }];
    const pts = c.map(p => at(p.x, p.y));
    if (pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    return { ...base(o, space, ctx), t: 'wipeout', pts };
  }
  if (o instanceof A.Ray) return { ...base(o, space, ctx), t: 'ray', p: v3(o.startPoint), d: v3(o.direction), both: false };
  if (o instanceof A.XLine) return { ...base(o, space, ctx), t: 'ray', p: v3(o.firstPoint), d: v3(o.direction), both: true };
  if (o instanceof A.Point) return { ...base(o, space, ctx), t: 'point', p: v3(o.location) };
  if (o instanceof A.Viewport) {
    const vc = add(v3(o.viewTarget), [num(o.viewCenter?.x), num(o.viewCenter?.y), 0]);
    return {
      ...base(o, space, ctx), t: 'viewport', c: v3(o.center), w: num(o.width), h: num(o.height), vc, vh: num(o.viewHeight),
      twist: num(o.twistAngle), frozen: (o.frozenLayers ?? []).map((l: any) => name(l.name)), on: (num(o.status) & 131072) === 0,
    };
  }
  const kind = o.dxfClass?.dxfName || o.objectName || o.constructor.name;
  let note = 'Preserved in the file; not drawn or edited';
  if (o instanceof A.ModelerGeometry) note = '3D solid data is preserved; it is not drawn or edited';
  else if (o instanceof A.ProxyEntity) note = 'Custom object from another application (proxy)';
  else if (o instanceof A.Ole2Frame) note = 'Embedded OLE object';
  return other(o, base(o, space, ctx), String(kind), note);
}

// ------------------------------------------------------------------ tables

export function readLayer(l: any): LayerD {
  return {
    name: name(l.name), color: colorNum(l.color), lt: ltName(l.lineType?.name), lw: num(l.lineWeight),
    on: !!l.isOn, frozen: (num(l.flags) & 1) !== 0, locked: (num(l.flags) & 4) !== 0, plot: !!l.plotFlag,
  };
}

function readLType(l: any): LTypeD {
  return {
    name: ltName(l.name), desc: decodeU(l.description),
    dashes: [...(l.segments ?? [])].map((s: any) => num(s.length)),
  };
}

/** TrueType family recorded in the style's extended data, if any. */
function xdataFont(s: any): string {
  try {
    for (const [, data] of s.extendedData.getExtendedDataByName()) {
      for (const r of data.records) if (typeof r.value === 'string' && r.value) return decodeU(r.value);
    }
  } catch { /* none */ }
  return '';
}

function readStyle(s: any): StyleD {
  const file = decodeU(s.filename);
  const isTtf = /\.(ttf|ttc|otf)$/i.test(file);
  return {
    name: name(s.name), font: file, bigFont: decodeU(s.bigFontFilename),
    ttf: isTtf ? file : xdataFont(s),
    wf: num(s.width) || 1, height: num(s.height), obl: num(s.obliqueAngle),
  };
}

export function readDimStyle(s: any): DimStyleD {
  return {
    name: name(s.name), th: num(s.textHeight), arrow: num(s.arrowSize), prec: num(s.decimalPlaces), scale: num(s.scaleFactor) || 1,
    lfac: num(s.linearScaleFactor) || 1, exo: num(s.extensionLineOffset), exe: num(s.extensionLineExtension),
    gap: num(s.dimensionLineGap), fmt: readDimFmt(s),
  };
}

/** The label settings of a dimension style (or of a style with a dimension's overrides applied). */
export function readDimFmt(s: any): DimFmt {
  if (!s) return DIM_FMT;
  const raw = s.decimalSeparator, sep = Number(raw) >= 32 ? String.fromCharCode(Number(raw)) : raw; // a dimension's own setting arrives as a character code
  return {
    lfac: num(s.linearScaleFactor) || 1, rnd: num(s.rounding), zin: num(s.zeroHandling), dec: num(s.decimalPlaces), lunit: num(s.linearUnitFormat) || 2,
    post: decodeU(s.postFix), dsep: sep && sep.charCodeAt(0) ? sep : '.', tol: !!s.generateTolerances, lim: !!s.limitsGeneration, tp: num(s.plusTolerance), tm: num(s.minusTolerance),
    tdec: num(s.toleranceDecimalPlaces), tzin: num(s.toleranceZeroHandling), aunit: num(s.angularUnit), adec: num(s.angularDecimalPlaces), azin: num(s.angularZeroHandling),
    alt: !!s.alternateUnitDimensioning, altf: num(s.alternateUnitScaleFactor) || 25.4, altd: num(s.alternateUnitDecimalPlaces), altu: num(s.alternateUnitFormat) || 2, altz: num(s.alternateUnitZeroHandling),
    altrnd: num(s.alternateUnitRounding), apost: decodeU(s.alternateDimensioningSuffix), alttd: num(s.alternateUnitToleranceDecimalPlaces), alttz: num(s.alternateUnitToleranceZeroHandling),
    frac: num(s.fractionFormat), tfac: num(s.toleranceScaleFactor) || 1, arcsym: num(s.arcLengthSymbolPosition),
  };
}

export interface SpaceBlock { record: any; space: string }

/** Block records that hold model or paper space, with the layout name each one is shown as. */
export function spaceBlocks(doc: any): SpaceBlock[] {
  const out: SpaceBlock[] = [];
  let paper = 0;
  for (const br of doc.blockRecords) {
    const u = br.name.toUpperCase();
    if (u === '*MODEL_SPACE') out.push({ record: br, space: 'Model' });
    else if (u.startsWith('*PAPER_SPACE')) {
      const layoutName = name(br.layout?.name) || (paper ? `Layout${paper + 1}` : 'Layout1');
      paper++;
      out.push({ record: br, space: layoutName });
    }
  }
  out.sort((a, b) => (a.space === 'Model' ? -1 : b.space === 'Model' ? 1 : 0));
  return out;
}

function readLayouts(doc: any, spaces: SpaceBlock[]): LayoutD[] {
  const out: LayoutD[] = [];
  for (const s of spaces) {
    const l = s.record.layout;
    if (s.space !== 'Model' && !l && s.record.entities.count === 0) continue;
    let ext: LayoutD['ext'] = null;
    if (l?.minExtents && l?.maxExtents) {
      const r: [number, number, number, number] = [l.minExtents.x, l.minExtents.y, l.maxExtents.x, l.maxExtents.y];
      if (r.every(n => Number.isFinite(n) && Math.abs(n) < 1e19) && r[2] > r[0] && r[3] > r[1]) ext = r;
    }
    out.push({ name: s.space, model: s.space === 'Model', order: l ? num(l.tabOrder) : s.space === 'Model' ? 0 : out.length, paper: [num(l?.paperWidth), num(l?.paperHeight)], ext });
  }
  return out.sort((a, b) => a.order - b.order);
}

export const emptyReport = (): DocReport => ({ missingFonts: [], xrefs: [], images: [], unsupported: {}, lost: {}, messages: [] });

export interface ReadMeta {
  format: DocData['format'];
  version: string;
  lost: Record<string, number>;
  messages: string[];
}

export function readDoc(doc: any, ctx: ReadCtx, meta: ReadMeta, progress?: (n: number) => void): DocData {
  const report = emptyReport();
  report.lost = { ...meta.lost };
  report.messages = meta.messages.slice();
  const images = new Set<string>();
  let done = 0;
  const readList = (list: any, space: string): Ent[] => {
    const out: Ent[] = [];
    for (const o of list) {
      const e = readEntity(o, space, ctx);
      if (e.t === 'other') report.unsupported[e.kind] = (report.unsupported[e.kind] ?? 0) + 1;
      else if (e.t === 'image' && e.path) images.add(e.path);
      out.push(e);
      if (progress && ++done % 20000 === 0) progress(done);
    }
    return out;
  };

  const spaces = spaceBlocks(doc);
  const ents: Ent[] = [];
  for (const s of spaces) for (const e of readList(s.record.entities, s.space)) ents.push(e);

  const spaceSet = new Set(spaces.map(s => s.record));
  const blocks: BlockD[] = [];
  for (const br of doc.blockRecords) {
    if (spaceSet.has(br)) continue;
    const be = br.blockEntity;
    const path = decodeU(be?.xRefPath);
    const isXref = !!path || (num(be?.flags) & 4) !== 0;
    if (isXref) report.xrefs.push({ name: name(br.name), path });
    blocks.push({
      name: name(br.name), base: v3(be?.basePoint), ents: readList(br.entities, 'Model'),
      anon: !!br.isAnonymous || br.name.startsWith('*'), xref: isXref ? path : null, desc: decodeU(be?.comments),
    });
  }

  const styles: StyleD[] = [...(doc.textStyles ?? [])].map(readStyle);
  const fonts = new Map<string, string>();
  for (const s of styles) {
    for (const f of [s.font, s.bigFont, s.ttf]) {
      if (!f) continue;
      const full = /\.[a-z0-9]{2,4}$/i.test(f) || f === s.ttf ? f : `${f}.shx`;
      fonts.set(ci(full), full);
    }
  }
  report.missingFonts = [...fonts.values()];
  report.images = [...images];

  const h = doc.header;
  const views: ViewD[] = [...(doc.views ?? [])].map((v: any) => ({
    name: name(v.name), c: [num(v.center?.x), num(v.center?.y), 0] as V3, h: num(v.height), w: num(v.width), twist: num(v.angle), paper: (num(v.flags) & 1) !== 0,
  }));
  const info: Record<string, string> = {};
  const put = (k: string, v: any) => { if (v) info[k] = decodeU(String(v)); };
  put('codePage', h.codePage);
  put('lastSavedBy', h.lastSavedBy);
  put('title', doc.summaryInfo?.title);
  put('author', doc.summaryInfo?.author);
  put('subject', doc.summaryInfo?.subject);
  put('comments', doc.summaryInfo?.comments);

  return {
    format: meta.format,
    version: meta.version,
    units: num(h.insUnits),
    measurement: num(h.measurementUnits),
    ltscale: num(h.lineTypeScale) || 1,
    ents,
    blocks,
    layers: [...(doc.layers ?? [])].map(readLayer),
    ltypes: [...(doc.lineTypes ?? [])].map(readLType),
    styles,
    dimStyles: [...(doc.dimensionStyles ?? [])].map(readDimStyle),
    layouts: readLayouts(doc, spaces),
    views,
    current: {
      layer: name(h.currentLayerName) || '0', color: colorNum(h.currentEntityColor), lt: ltName(h.currentLineTypeName),
      style: name(h.currentTextStyleName) || 'Standard', dimStyle: name(h.currentDimensionStyleName) || 'Standard',
    },
    info,
    report,
  };
}