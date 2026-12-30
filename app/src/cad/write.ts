/** Applies plain Ent geometry and properties onto acad-ts objects (create and update). */
import * as A from '@node-projects/acad-ts';
import type { DimE, DimFmt, Ent, EntBase, InsertE, TextE, V3 } from '../contracts';
import { t } from '../lib/i18n';
import { add, len, lookup, norm, ocs, sub, TAU, toColor, xy, xyz, v3 } from './common';
import { dimGraphics, type DimLook } from './dimgen';
import { readDimFmt, readDimStyle } from './read';
import { followsFit } from '../core/fitspline';
import { isAngular } from '../core/dimfmt';
import { dimValue, ordDir } from '../core/edit';

const UP = new A.XYZ(0, 0, 1);
const flipX = (p: V3): V3 => [-p[0] + 0, p[1], -p[2] + 0];
const toO = (p: V3, flip?: boolean): V3 => (flip ? flipX(p) : p);
const normal = (flip?: boolean) => (flip ? new A.XYZ(0, 0, -1) : new A.XYZ(UP.x, UP.y, UP.z));

const FMT_CODE: Record<keyof DimFmt, number> = {
  lfac: 144, rnd: 45, zin: 78, dec: 271, lunit: 277, post: 3, dsep: 278, tol: 71, lim: 72, tp: 47, tm: 48, tdec: 272, tzin: 284, aunit: 275, adec: 179, azin: 79,
  alt: 170, altf: 143, altd: 171, altu: 273, altz: 285, altrnd: 148, apost: 4, alttd: 274, alttz: 286, frac: 276, tfac: 146, arcsym: 90,
};
/**
 * A dimension's own settings live in its ACAD extended data as "DSTYLE" { code value ... }.
 * The library writes them under another name (ACAD_DSTYLE) that AutoCAD ignores, so they are written here.
 */
const DSTYLE = (o: any): { rest: any[]; pairs: Map<number, any>; stray: any } => {
  const pairs = new Map<number, any>(), rest: any[] = []; let stray: any = null;
  const take = (r: any[], from: number, to: number) => { for (let i = from; i + 1 < to; i += 2) if (r[i] instanceof A.ExtendedDataInteger16) pairs.set(Number(r[i].value), r[i + 1]); };
  for (const [app, data] of o.extendedData) {
    const r = data.records;
    if (app.name.toUpperCase() === 'ACAD_DSTYLE') { stray = app; take(r, 0, r.length); continue; }
    if (app.name.toUpperCase() !== 'ACAD') continue;
    for (let i = 0; i < r.length; i++) {
      if (r[i] instanceof A.ExtendedDataString && r[i].value === 'DSTYLE' && r[i + 1] instanceof A.ExtendedDataControlString) {
        let j = i + 2; while (j < r.length && !(r[j] instanceof A.ExtendedDataControlString)) j++;
        take(r, i + 2, j); i = j;
      } else rest.push(r[i]);
    }
  }
  return { rest, pairs, stray };
};
const dimOverrides = (o: any): Map<number, unknown> => new Map([...DSTYLE(o).pairs].map(([k, v]) => [k, v.value ?? v.rawValue]));
function setDimOverrides(o: any, set: Map<number, number | string>): void {
  const { rest, pairs, stray } = DSTYLE(o);
  for (const [k, v] of set) pairs.set(k, typeof v === 'string' ? new A.ExtendedDataString(v) : (k >= 40 && k < 60) || (k >= 140 && k < 150) ? new A.ExtendedDataReal(v) : new A.ExtendedDataInteger16(v));
  const recs = [...rest, new A.ExtendedDataString('DSTYLE'), new A.ExtendedDataControlString(false), ...[...pairs].sort((a, b) => a[0] - b[0]).flatMap(([k, v]) => [new A.ExtendedDataInteger16(k), v]), new A.ExtendedDataControlString(true)];
  if (stray) { const keep = [...o.extendedData].filter(([app]: any) => app !== stray); o.extendedData.clear(); for (const [app, data] of keep) o.extendedData.set(app, data); }
  for (const [app] of o.extendedData) if (app.name.toUpperCase() === 'ACAD') { o.extendedData.set(app, new A.ExtendedData(recs)); return; }
  o.extendedData.addByName('ACAD', new A.ExtendedData(recs));
}

export class Writer {
  /** dimension blocks generated here, which may be refilled in place */
  private ownBlocks = new WeakSet<object>();
  private blockSeq = 1;
  constructor(private doc: any) {}

  // ---------------------------------------------------------------- tables
  layer(name: string): any {
    return lookup(this.doc.layers, name || '0') ?? this.doc.layers.tryAdd(new A.Layer(name));
  }
  lineType(name: string): any {
    return lookup(this.doc.lineTypes, name || 'ByLayer') ?? this.doc.lineTypes.tryAdd(new A.LineType(name));
  }
  textStyle(name: string): any {
    return lookup(this.doc.textStyles, name || 'Standard') ?? this.doc.textStyles.tryAdd(new A.TextStyle(name || 'Standard'));
  }
  dimStyle(name: string): any {
    return lookup(this.doc.dimensionStyles, name || 'Standard') ?? this.doc.dimensionStyles.tryAdd(new A.DimensionStyle(name || 'Standard'));
  }
  /** The drawing's standard multileader style, made if the drawing has none: AutoCAD rejects a multileader without one. */
  private leaderStyle(): any {
    const { dictionary } = this.doc._updateCollectionDict('ACAD_MLEADERSTYLE', true);
    const found = [...dictionary].filter((x: any) => x instanceof A.MultiLeaderStyle) as any[];
    const have = found.find(x => /^standard$/i.test(x.name)) ?? found[0]; if (have) return have;
    const st: any = new A.MultiLeaderStyle('Standard'); dictionary.tryAdd(st);
    st.textStyle = this.textStyle('Standard'); st.leaderLineType = this.lineType('ByBlock'); return st;
  }
  block(name: string): any {
    const b = lookup(this.doc.blockRecords, name);
    if (!b) throw new Error(t('The block "{name}" does not exist in this drawing.', { name }));
    return b;
  }

  // ---------------------------------------------------------------- properties
  /** Sets only the properties that differ from `old` (all of them for a new entity). */
  props(o: any, e: EntBase, old: EntBase | null): void {
    if (!old || old.layer !== e.layer) o.layer = this.layer(e.layer);
    if (!old || old.color !== e.color) o.color = toColor(e.color);
    if (!old || old.lt !== e.lt) o.lineType = this.lineType(e.lt);
    if (!old || old.lts !== e.lts) o.lineTypeScale = e.lts;
    if (!old || old.lw !== e.lw) o.lineWeight = e.lw;
    if (!old || !!old.hidden !== !!e.hidden) o.isInvisible = !!e.hidden;
  }

  // ---------------------------------------------------------------- creation
  /** A detached library object of the right class for the entity. */
  create(e: Ent): any {
    switch (e.t) {
      case 'line': return new A.Line();
      case 'point': return new A.Point();
      case 'circle': return new A.Circle();
      case 'arc': return new A.Arc();
      case 'ellipse': return new A.Ellipse();
      case 'poly': return e.heavy ? new A.Polyline2D() : new A.LwPolyline();
      case 'poly3': return new A.Polyline3D();
      case 'spline': return new A.Spline();
      case 'text': return e.attTag !== undefined ? new A.AttributeDefinition() : new A.TextEntity();
      case 'mtext': return new A.MText();
      case 'insert': return new A.Insert();
      case 'hatch': return new A.Hatch();
      case 'leader': return new A.Leader();
      case 'mleader': return new A.MultiLeader();
      case 'face': return e.kind === 'solid' ? new A.Solid() : new A.Face3D();
      case 'mesh': return new A.Mesh();
      case 'image': return new A.RasterImage();
      case 'wipeout': return new A.Wipeout();
      case 'ray': return e.both ? new A.XLine() : new A.Ray();
      case 'viewport': return new A.Viewport();
      case 'dim':
        switch (e.kind) {
          case 'linear': return new A.DimensionLinear();
          case 'aligned': return new A.DimensionAligned();
          case 'ang2': return new A.DimensionAngular2Line();
          case 'ang3': return new A.DimensionAngular3Pt();
          case 'arclen': return new A.DimensionArc();
          case 'radius': return new A.DimensionRadius();
          case 'diameter': return new A.DimensionDiameter();
          case 'ordinate': return new A.DimensionOrdinate();
        }
    }
    throw new Error(t('This kind of object cannot be created: {kind}', { kind: (e as any).kind ?? (e as any).t }));
  }

  // ---------------------------------------------------------------- geometry
  geometry(o: any, e: Ent, old: Ent | null): void {
    switch (e.t) {
      case 'line': o.startPoint = xyz(e.a); o.endPoint = xyz(e.b); return;
      case 'point': o.location = xyz(e.p); return;
      case 'circle':
        o.normal = normal(e.flip); o.center = xyz(toO(e.c, e.flip)); o.radius = e.r; return;
      case 'arc':
        o.normal = normal(e.flip); o.center = xyz(toO(e.c, e.flip)); o.radius = e.r;
        o.startAngle = e.flip ? norm(Math.PI - e.a1) : e.a0;
        o.endAngle = e.flip ? norm(Math.PI - e.a0) : e.a1;
        return;
      case 'ellipse': {
        o.normal = normal(e.flip); o.center = xyz(e.c); o.majorAxisEndPoint = xyz(e.maj); o.radiusRatio = e.ratio;
        const full = Math.abs(e.a1 - e.a0 - TAU) < 1e-9;
        o.startParameter = full ? 0 : e.flip ? norm(-e.a1) : e.a0;
        o.endParameter = full ? TAU : e.flip ? norm(-e.a0) : e.a1;
        return;
      }
      case 'poly': return this.poly(o, e, old);
      case 'poly3': {
        this.requireClass(o, A.Polyline3D);
        this.vertices(o, e.pts.length, () => new A.Vertex3D(), (v, i) => { v.location = xyz(e.pts[i]); });
        o.isClosed = e.closed;
        return;
      }
      case 'spline': {
        o.degree = e.deg;
        o.controlPoints = e.ctrl.map(xyz);
        o.knots = e.knots.slice();
        o.weights = e.weights.slice();
        o.fitPoints = e.fit.map(xyz);
        o.startTangent = xyz(e.tan?.[0] ?? [0, 0, 0]);
        o.endTangent = xyz(e.tan?.[1] ?? [0, 0, 0]);
        // DWG keeps either the fit points or the control points: only a curve that follows from its fit points may be stored that way
        o.knotParametrization = followsFit(e) ? e.kp ?? 0 : 15;
        o.isClosed = e.closed;
        if (e.weights.some(w => w !== e.weights[0])) o.flags = o.flags | 4;
        return;
      }
      case 'text': return this.text(o, e, old as TextE | null);
      case 'mtext': {
        o.normal = normal(e.flip);
        o.insertPoint = xyz(e.p); o.value = e.s; o.height = e.height; o.rectangleWidth = e.width;
        o.attachmentPoint = e.attach; o.style = this.textStyle(e.style); o.lineSpacing = e.ls;
        if (!old || (old as any).rot !== e.rot) o.rotation = e.rot;
        return;
      }
      case 'insert': return this.insert(o, e, old as InsertE | null);
      case 'hatch': {
        o.normal = normal(e.flip);
        const f = e.flip ? -1 : 1;
        o.paths.length = 0;
        for (const p of e.paths) {
          const edge = new A.HatchBoundaryPathPolyline();
          edge.vertices = p.pts.map(q => new A.XYZ(f * q[0] + 0, q[1], f * q[2] + 0));
          edge.isClosed = true;
          const path = new A.HatchBoundaryPath();
          path.edges.push(edge);
          path.flags = (2 | (p.outer ? 1 : 0)) as any;
          o.paths.push(path);
        }
        o.isAssociative = false;
        o.isSolid = e.solid;
        const pattern = new A.HatchPattern(e.solid ? 'SOLID' : e.pattern || 'USER');
        o.pattern = pattern;
        o.patternType = 1;
        if (!e.solid) {
          // set angle and scale first: those setters transform whatever lines the pattern already has
          o.patternScale = e.scale || 1;
          o.patternAngle = e.flip ? Math.PI - e.angle : e.angle;
          pattern.lines = e.lines.map(l => {
            const line = new A.HatchPatternLine();
            line.angle = e.flip ? Math.PI - l[0] : l[0];
            line.basePoint = xy(f * l[1] + 0, l[2]);
            line.offset = xy(f * l[3] + 0, l[4]);
            line.dashLengths = l.slice(5);
            return line;
          });
        }
        return;
      }
      case 'dim': return this.dimPoints(o, e);
      case 'leader': {
        if (e.pts.length < 2) throw new Error(t('A leader needs at least two points.'));
        o.vertices = e.pts.map(xyz);
        o.arrowHeadEnabled = e.hasArrow;
        o.pathType = e.spline ? 1 : 0;
        if (!old) { o.creationType = 3; o.style = this.dimStyle(this.doc.header.currentDimensionStyleName); }
        return;
      }
      case 'mleader': return this.mleader(o, e, old as any);
      case 'face': {
        if (e.kind === 'solid') {
          this.requireClass(o, A.Solid);
          o.normal = normal(e.flip);
          const q = e.pts.map(p => toO(p, e.flip));
          const c = q.length > 3 ? [q[0], q[1], q[3], q[2]] : [q[0], q[1], q[2], q[2]];
          [o.firstCorner, o.secondCorner, o.thirdCorner, o.fourthCorner] = c.map(xyz);
        } else {
          this.requireClass(o, A.Face3D);
          const q = e.pts;
          [o.firstCorner, o.secondCorner, o.thirdCorner, o.fourthCorner] = [q[0], q[1], q[2], q[3] ?? q[2]].map(xyz);
          o.flags = e.hiddenEdges;
        }
        return;
      }
      case 'mesh': {
        const n = e.verts.length / 3;
        const pt = (i: number) => new A.XYZ(e.verts[i * 3], e.verts[i * 3 + 1], e.verts[i * 3 + 2]);
        if (o instanceof A.Mesh) {
          o.vertices = Array.from({ length: n }, (_v, i) => pt(i));
          o.faces = e.faces.map(f => f.slice());
          if (old) o.edges = [];
          else o.version = 2;
          return;
        }
        const same = old && (old as any).verts.length === e.verts.length && JSON.stringify((old as any).faces) === JSON.stringify(e.faces);
        if (!same) throw new Error(t('Only the point positions of this mesh can be changed.'));
        [...o.vertices].forEach((v: any, i: number) => { v.location = pt(i); });
        return;
      }
      case 'image': {
        o.insertPoint = xyz(e.p); o.uVector = xyz(e.u); o.vVector = xyz(e.v); o.size = xy(e.w, e.h);
        if (!old) {
          o.flags = 7;
          o.clipType = 1;
          o.clipBoundaryVertices = [xy(-0.5, -0.5), xy(e.w - 0.5, e.h - 0.5)];
        }
        if (!old || (old as any).path !== e.path) o.definition = this.imageDef(e.path, e.w, e.h);
        return;
      }
      case 'wipeout': {
        const xs = e.pts.map(p => p[0]);
        const ys = e.pts.map(p => p[1]);
        const x = Math.min(...xs);
        const y = Math.min(...ys);
        const w = Math.max(...xs) - x || 1;
        const h = Math.max(...ys) - y || 1;
        o.insertPoint = new A.XYZ(x, y, old ? o.insertPoint.z : 0);
        o.uVector = new A.XYZ(w, 0, 0);
        o.vVector = new A.XYZ(0, h, 0);
        o.size = xy(1, 1);
        o.flags = 7;
        o.clippingState = true;
        o.clipType = 2;
        const verts = e.pts.map(p => xy((p[0] - x) / w - 0.5, 0.5 - (p[1] - y) / h));
        verts.push(xy(verts[0].x, verts[0].y));
        o.clipBoundaryVertices = verts;
        return;
      }
      case 'ray': {
        if (e.both) { this.requireClass(o, A.XLine); o.firstPoint = xyz(e.p); }
        else { this.requireClass(o, A.Ray); o.startPoint = xyz(e.p); }
        o.direction = xyz(e.d);
        return;
      }
      case 'viewport': {
        o.center = xyz(e.c); o.width = e.w; o.height = e.h;
        const target = v3(o.viewTarget);
        o.viewCenter = xy(e.vc[0] - target[0], e.vc[1] - target[1]);
        o.viewHeight = e.vh; o.twistAngle = e.twist;
        o.frozenLayers = e.frozen.map(n => this.layer(n));
        o.status = e.on ? o.status & ~131072 : o.status | 131072;
        return;
      }
      default:
        throw new Error(t('This object cannot be edited.'));
    }
  }

  private requireClass(o: any, cls: any): void {
    if (!(o instanceof cls)) throw new Error(t('This object cannot be changed into that shape.'));
  }

  /** Resizes a SeqendCollection keeping the existing vertex objects (and their data). */
  private vertices(o: any, n: number, make: () => any, set: (v: any, i: number) => void): void {
    const list = o.vertices;
    while (list.length > n) list.pop();
    for (let i = 0; i < n; i++) {
      if (i >= list.length) list.push(make());
      set(list[i], i);
      // a vertex carries its own layer and color, which have to be those of the polyline
      list[i].layer = o.layer; list[i].color = o.color; list[i].lineType = o.lineType;
    }
  }

  private poly(o: any, e: Extract<Ent, { t: 'poly' }>, old: Ent | null): void {
    const f = e.flip ? -1 : 1;
    const widthChanged = !old || (old as any).width !== e.width;
    o.normal = normal(e.flip);
    o.elevation = f * e.z + 0;
    if (o instanceof A.LwPolyline) {
      const prev = o.vertices;
      o.vertices = e.pts.map((p, i) => {
        const v = prev[i] ?? new A.LwPolylineVertex();
        v.location = xy(f * p[0] + 0, p[1]);
        v.bulge = f * p[2] + 0;
        if (widthChanged) { v.startWidth = 0; v.endWidth = 0; }
        return v;
      });
      if (widthChanged) o.constantWidth = e.width;
    } else {
      this.requireClass(o, A.Polyline2D);
      this.vertices(o, e.pts.length, () => new A.Vertex2D(), (v, i) => {
        v.location = new A.XYZ(f * e.pts[i][0] + 0, e.pts[i][1], 0);
        v.bulge = f * e.pts[i][2] + 0;
        v.flags = 0;
        if (widthChanged) { v.startWidth = e.width; v.endWidth = e.width; }
      });
      if (widthChanged) { o.startWidth = e.width; o.endWidth = e.width; }
    }
    o.isClosed = e.closed;
  }

  text(o: any, e: TextE, old: TextE | null): void {
    o.normal = normal(e.flip);
    const p = xyz(toO(e.p, e.flip));
    if (!old || old.h !== e.h || old.v !== e.v) {
      o.horizontalAlignment = e.h;
      o.verticalAlignment = e.v;
      o.insertPoint = p;
      o.alignmentPoint = p;
    } else if (len(sub(old.p, e.p)) > 0 || !!old.flip !== !!e.flip) {
      const d = sub(toO(e.p, e.flip), toO(old.p, e.flip));
      const shift = (q: any) => xyz(add(v3(q), d));
      if (e.h === 0 && e.v === 0) { o.alignmentPoint = shift(o.alignmentPoint); o.insertPoint = p; }
      else { o.insertPoint = shift(o.insertPoint); o.alignmentPoint = p; }
    }
    if (!old || old.s !== e.s) {
      o.value = e.s;
      if (o.mText) o.mText.value = e.s;
    }
    o.height = e.height;
    o.rotation = e.flip ? Math.PI - e.rot : e.rot;
    if (!old || old.style !== e.style) o.style = this.textStyle(e.style);
    o.widthFactor = e.wf;
    o.obliqueAngle = e.obl;
    if (e.attTag !== undefined && o instanceof A.AttributeBase) (o as any).tag = e.attTag;
  }

  private insert(o: any, e: InsertE, old: InsertE | null): void {
    const f = e.flip ? -1 : 1;
    o.normal = normal(e.flip);
    if (!old || old.block !== e.block) o.block = this.block(e.block);
    o.insertPoint = xyz(toO(e.p, e.flip));
    o.xScale = f * e.sx; o.yScale = e.sy; o.zScale = f * e.sz;
    o.rotation = f * e.rot + 0;
    o.columnCount = e.cols; o.rowCount = e.rows; o.columnSpacing = f * e.dx + 0; o.rowSpacing = e.dy;
    const existing = [...o.attributes];
    const used = new Set<any>();
    const next = e.attribs.map(a => {
      let at = existing.find(x => !used.has(x) && x.tag === a.tag);
      const before = at ? (old?.attribs.find(x => x.tag === a.tag)?.text ?? null) : null;
      if (!at) { at = new A.AttributeEntity(); at.tag = a.tag; this.props(at, a.text, null); }
      else this.props(at, a.text, before);
      used.add(at);
      this.text(at, { ...a.text, attTag: undefined }, before);
      at.flags = a.invisible ? at.flags | 1 : at.flags & ~1;
      return at;
    });
    while (o.attributes.length) o.attributes.pop();
    for (const at of next) o.attributes.push(at);
  }

  private dimPoints(o: any, e: DimE): void {
    const p = e.pts.map(xyz);
    const need = e.kind === 'ang2' ? 5 : e.kind === 'ang3' || e.kind === 'arclen' ? 4 : 3;
    if (e.kind === 'radius' || e.kind === 'diameter' ? p.length < 2 : p.length < need) throw new Error(t('The dimension is missing points.'));
    const own = (a: number) => e.flip ? norm(Math.PI - a) : a; // angles are stored in the object's own coordinate system
    o.normal = normal(e.flip);
    switch (e.kind) {
      case 'linear': o.firstPoint = p[0]; o.secondPoint = p[1]; o.definitionPoint = p[2]; o.rotation = own(e.rot); break;
      case 'aligned': o.firstPoint = p[0]; o.secondPoint = p[1]; o.definitionPoint = p[2]; break;
      case 'ang2': o.firstPoint = p[0]; o.secondPoint = p[1]; o.angleVertex = p[2]; o.definitionPoint = p[3]; o.dimensionArc = p[4]; break;
      case 'ang3': o.angleVertex = p[0]; o.firstPoint = p[1]; o.secondPoint = p[2]; o.definitionPoint = p[3]; break;
      case 'arclen': {
        const [a, b] = e.flip ? [2, 1] : [1, 2];
        o.center = p[0]; o.firstPoint = p[a]; o.secondPoint = p[b]; o.definitionPoint = p[3];
        o.startAngle = norm(own(Math.atan2(e.pts[a][1] - e.pts[0][1], e.pts[a][0] - e.pts[0][0])));
        o.endAngle = norm(own(Math.atan2(e.pts[b][1] - e.pts[0][1], e.pts[b][0] - e.pts[0][0])));
        break;
      }
      case 'radius':
      case 'diameter': o.definitionPoint = p[0]; o.angleVertex = p[1]; break;
      case 'ordinate':
        o.definitionPoint = p[0]; o.featureLocation = p[1]; o.leaderEndpoint = p[2];
        o.isOrdinateTypeX = !(e.yd ?? Math.abs(ordDir(e) - e.rot) > 1);
        o.horizontalDirection = norm(-own(e.rot));
        break;
    }
    o.text = e.text;
  }

  /** Style, text position and picture block. Call after the dimension belongs to the document. */
  finishDim(o: any, e: DimE, old: DimE | null): void {
    if (!old || old.style !== e.style) o.style = this.dimStyle(e.style);
    const st = readDimStyle(o.style);
    const before = dimOverrides(o);
    const scale = Number(before.get(40)) || st.scale || 1;
    const ang = isAngular(e.kind);
    const set = new Map<number, number | string>();
    const styPrec = ang && st.fmt.adec >= 0 ? st.fmt.adec : st.fmt.dec;
    const prev = old ?? { th: st.th * scale, arrow: st.arrow * scale, prec: styPrec };
    if (e.th !== prev.th && e.th > 0) set.set(140, e.th / scale);
    if (e.arrow !== prev.arrow && e.arrow > 0) set.set(41, e.arrow / scale);
    if (e.prec !== prev.prec) set.set(ang ? 179 : 271, e.prec);
    if (!old) {
      for (const [k, v] of Object.entries(e.fmt ?? {})) set.set(FMT_CODE[k as keyof DimFmt], typeof v === 'boolean' ? +v : k === 'dsep' ? String(v).charCodeAt(0) : v as number | string);
      // Same proportions as on screen when the style was made for another text size, so AutoCAD redraws it the same way
      if (e.th > 0 && Math.abs(e.th - st.th * scale) > e.th * 1e-6) {
        set.set(42, (e.th * 0.35) / scale); set.set(44, (e.th * 0.6) / scale); set.set(147, (e.th * 0.4) / scale); set.set(77, 1); set.set(73, 0); set.set(74, 0);
      }
    }
    if (set.size) setDimOverrides(o, set);
    const textPos = e.textPos ?? (e.kind === 'radius' || e.kind === 'diameter' ? e.pts[2] : null);
    const s = o.getActiveDimensionStyle();
    const look: DimLook = {
      th: (s.textHeight || 2.5) * scale, arrow: s.arrowSize * scale, exo: s.extensionLineOffset * scale,
      exe: s.extensionLineExtension * scale, gap: Math.abs(s.dimensionLineGap) * scale, fmt: readDimFmt(s),
    };
    const g = dimGraphics({ ...e, textPos }, dimValue(e), look);
    o.textMiddlePoint = xyz(toO(g.textMid, e.flip));
    o.isTextUserDefinedLocation = !!e.textPos;
    o.attachmentPoint = 5;
    let br = o.block;
    if (br && this.ownBlocks.has(br)) {
      for (const x of [...br.entities]) br.entities.remove(x);
      for (const x of g.ents) br.entities.add(x);
    } else {
      let name = `*D${this.blockSeq}`;
      while (lookup(this.doc.blockRecords, name)) name = `*D${++this.blockSeq}`;
      br = new A.BlockRecord(name);
      br.isAnonymous = true;
      br.canScale = false; br.isExplodable = true; br.units = this.doc.header.insUnits;
      for (const x of g.ents) br.entities.add(x);
      this.doc.blockRecords.add(br);
      this.ownBlocks.add(br);
      o.block = br;
    }
  }

  private mleader(o: any, e: Extract<Ent, { t: 'mleader' }>, old: Extract<Ent, { t: 'mleader' }> | null): void {
    const c = o.contextData;
    if (!old || JSON.stringify(old.lines) !== JSON.stringify(e.lines) || JSON.stringify(old.landing) !== JSON.stringify(e.landing)) {
      const roots: any[] = [];
      const byEnd = new Map<string, any>();
      e.lines.forEach((line, i) => {
        if (line.length < 2) return;
        const end = line[line.length - 1];
        const key = end.join();
        let root = byEnd.get(key);
        if (!root) {
          root = new A.LeaderRoot();
          root.connectionPoint = xyz(end);
          const to = e.landing && len(sub(e.landing, end)) > 0 ? sub(e.landing, end) : sub(e.p, end);
          root.direction = new A.XYZ(to[0] < 0 ? -1 : 1, 0, 0);
          root.contentValid = true;
          root.leaderIndex = roots.length;
          byEnd.set(key, root);
          roots.push(root);
        }
        const l = new A.LeaderLine();
        l.points = line.slice(0, -1).map(xyz);
        l.index = i;
        root.lines.push(l);
      });
      c.leaderRoots = roots;
    }
    c.textLocation = xyz(e.p);
    c.contentBasePoint = xyz(e.p);
    if (!old) c.basePoint = xyz(e.p);
    c.textLabel = e.s;
    c.hasTextContents = !e.block;
    c.textHeight = e.height;
    c.arrowheadSize = e.arrow;
    c.textAttachmentPoint = e.attach;
    c.textRotation = e.rot;
    o.arrowheadSize = e.arrow;
    if (!old) {
      o.contentType = e.block ? 1 : 2;
      c.scaleFactor = 1;
      o.textStyle = this.textStyle('Standard');
      o.style = this.leaderStyle();
      o.leaderLineType = this.lineType('ByBlock');
      c.textStyle = this.textStyle('Standard');
    }
    if (e.block && (!old || old.block !== e.block)) {
      c.blockContent = this.block(e.block);
      c.hasContentsBlock = true;
    }
  }

  imageDef(path: string, w: number, h: number): any {
    if (!this.doc.imageDefinitions) {
      // the library never creates this collection for a new drawing
      if (!this.doc.rootDictionary) this.doc.updateCollections(true, true);
      const root = this.doc.rootDictionary;
      root.tryAdd(new A.CadDictionary('ACAD_IMAGE_DICT'));
      this.doc.imageDefinitions = new A.ImageDefinitionCollection(root.getEntry('ACAD_IMAGE_DICT'));
    }
    const all = this.doc.imageDefinitions;
    let i = 1;
    for (const d of all) {
      if (d.fileName === path) return d;
      i++;
    }
    let name = `IMAGE${i}`;
    while (all.tryGet(name)) name = `IMAGE${++i}`;
    const def = new A.ImageDefinition(name);
    def.fileName = path;
    def.size = xy(w, h);
    def.defaultSize = xy(1, 1);
    def.isLoaded = true;
    all.add(def);
    return def;
  }

  /** Registers vertices and attributes with the document; the library leaves them with handle 0 otherwise. */
  wireChildren(o: any): void {
    const list = o instanceof A.Insert ? o.attributes : o instanceof A.Polyline ? (o as any).vertices : null;
    if (!list) return;
    for (const c of list) {
      c.owner = o;
      if (c.document == null) this.doc._addCadObject(c);
    }
  }

  // ---------------------------------------------------------------- move
  /** Pure translation: keeps every other detail of the original object. */
  translate(o: any, d: V3): void {
    const c = ocs(o.normal);
    const local = c.toO(d);
    const w = (q: any) => xyz(add(v3(q), d));
    const l = (q: any) => xyz(add(v3(q), local));
    const w2 = (q: any) => xy(q.x + d[0], q.y + d[1]);
    const l2 = (q: any) => xy(q.x + local[0], q.y + local[1]);
    if (o instanceof A.Line) { o.startPoint = w(o.startPoint); o.endPoint = w(o.endPoint); }
    else if (o instanceof A.Circle) o.center = l(o.center);
    else if (o instanceof A.Ellipse) o.center = w(o.center);
    else if (o instanceof A.LwPolyline) {
      for (const v of o.vertices) v.location = l2(v.location);
      o.elevation += local[2];
    } else if (o instanceof A.Polyline2D) {
      for (const v of o.vertices as any) v.location = l(v.location);
      o.elevation += local[2];
    } else if (o instanceof A.Polyline) {
      for (const v of (o as any).vertices) v.location = w(v.location);
    } else if (o instanceof A.Spline) {
      o.controlPoints = o.controlPoints.map(w);
      o.fitPoints = o.fitPoints.map(w);
    } else if (o instanceof A.TextEntity) {
      o.insertPoint = l(o.insertPoint);
      o.alignmentPoint = l(o.alignmentPoint);
    } else if (o instanceof A.MText) o.insertPoint = w(o.insertPoint);
    else if (o instanceof A.Insert) {
      o.insertPoint = l(o.insertPoint);
      for (const a of o.attributes) this.translate(a, d);
    } else if (o instanceof A.Hatch) {
      for (const p of o.paths) for (const e of p.edges as any[]) {
        if (e.vertices) e.vertices = e.vertices.map((q: any) => new A.XYZ(q.x + local[0], q.y + local[1], q.z));
        else if (e.controlPoints) {
          e.controlPoints = e.controlPoints.map((q: any) => new A.XYZ(q.x + local[0], q.y + local[1], q.z));
          e.fitPoints = e.fitPoints.map(l2);
        } else if (e.center) e.center = l2(e.center);
        else { e.start = l2(e.start); e.end = l2(e.end); }
      }
      o.elevation += local[2];
      for (const line of o.pattern?.lines ?? []) line.basePoint = l2(line.basePoint);
      o.seedPoints = o.seedPoints.map(l2);
    } else if (o instanceof A.Dimension) {
      const x: any = o;
      for (const k of ['definitionPoint', 'firstPoint', 'secondPoint', 'angleVertex', 'dimensionArc', 'featureLocation', 'leaderEndpoint', 'leaderPoint1', 'leaderPoint2']) {
        if (x[k]) x[k] = w(x[k]);
      }
      // center is a stored point on arc-length dimensions but computed on two-line angular ones
      if (o instanceof A.DimensionArc) o.center = w(o.center);
      o.textMiddlePoint = l(o.textMiddlePoint);
    } else if (o instanceof A.Leader) o.vertices = o.vertices.map(w);
    else if (o instanceof A.MultiLeader) {
      const x: any = o.contextData;
      x.textLocation = w(x.textLocation);
      x.contentBasePoint = w(x.contentBasePoint);
      x.basePoint = w(x.basePoint);
      if (x.blockContentLocation) x.blockContentLocation = w(x.blockContentLocation);
      for (const root of x.leaderRoots) {
        root.connectionPoint = w(root.connectionPoint);
        for (const line of root.lines) line.points = line.points.map(w);
      }
    } else if (o instanceof A.Solid) {
      o.firstCorner = l(o.firstCorner); o.secondCorner = l(o.secondCorner); o.thirdCorner = l(o.thirdCorner); o.fourthCorner = l(o.fourthCorner);
    } else if (o instanceof A.Face3D) {
      o.firstCorner = w(o.firstCorner); o.secondCorner = w(o.secondCorner); o.thirdCorner = w(o.thirdCorner); o.fourthCorner = w(o.fourthCorner);
    } else if (o instanceof A.Mesh) o.vertices = o.vertices.map(w);
    else if (o instanceof A.CadWipeoutBase) o.insertPoint = w(o.insertPoint);
    else if (o instanceof A.Ray) o.startPoint = w(o.startPoint);
    else if (o instanceof A.XLine) o.firstPoint = w(o.firstPoint);
    else if (o instanceof A.Point) o.location = w(o.location);
    else if (o instanceof A.Viewport) o.center = w(o.center);
    else throw new Error(t('This object cannot be moved.'));
  }
}
