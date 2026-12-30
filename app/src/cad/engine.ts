/**
 * The drawing engine: owns the acad-ts CadDocument (the source of truth), applies journal
 * ops to it and writes verified copies. No DOM or worker globals.
 *
 * Deleting is soft: the object is only taken out of its block's entity set, so it keeps its
 * handle, extended data and dictionaries and undo puts the very same object back.
 */
import * as A from '@node-projects/acad-ts';
import type { BlockD, DocData, Ent, LayerD, LTypeD, Op, ViewD, V3, WriteFormat, WriteResult } from '../contracts';
import { t } from '../lib/i18n';
import { add, decodeU, lookup, sub, toColor, xy } from './common';
import { readDoc, readEntity, spaceBlocks, type ReadCtx, readDimFmt, dimSize } from './read';
import { dimFactor } from '../core/dimfmt';
import { sniff, type CadKind } from './sniff';
import './speedup';
import { completeTableStyles, completeDxf } from './dxffix';
import { Writer } from './write';

type Progress = (msg: string) => void;
interface Rec { obj: any; block: any }
export interface Notes { lost: Record<string, number>; messages: string[] }

// Only versions whose files AutoCAD opens without errors (tests/acadwrite.test.ts). The library also writes R12 to R14, but
// AutoCAD refuses those DXF files, and R13/R14 DWG files change the number of decimals of angles.
const DWG_WRITE = ['AC1015', 'AC1018', 'AC1024', 'AC1027', 'AC1032'];
const DXF_WRITE = ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032'];
const versionName = (v: number): string => (A.ACadVersion as any)[v] ?? 'Unknown';
const hex = (o: any) => 'h' + o.handle.toString(16);

// ------------------------------------------------------------------ input

/** Reads bytes with acad-ts, gathering what the reader reports. Never touches the caller's buffer. */
export function parse(bytes: Uint8Array, kind: CadKind, progress?: Progress): { doc: any; notes: Notes } {
  const notes: Notes = { lost: {}, messages: [] };
  const seen = new Set<string>();
  const onNote = (_s: unknown, ev: any) => {
    const msg = String(ev?.message ?? '');
    const lost = /^Could not read (\S+)/.exec(msg) ?? /^Entity not supported: (\S+)/.exec(msg) ?? /^\[(\S+)\] (?:No subtype|Subclass not found).*discarded/.exec(msg)
      ?? (/^Error while reading an (entity)/.exec(msg)) ?? (/^Exception while reading (\w+)/.exec(msg));
    if (lost) notes.lost[lost[1]] = (notes.lost[lost[1]] ?? 0) + 1;
    const type = ev?.notificationType;
    if ((type === A.NotificationType.Error || type === A.NotificationType.Warning) && notes.messages.length < 50) {
      const key = msg.replace(/[0-9a-f]*\d[0-9a-f]*/gi, '#');
      if (!seen.has(key)) { seen.add(key); notes.messages.push(msg); }
    }
  };
  progress?.(t('Reading the drawing…'));
  const copy = bytes.slice();
  const reader: any = kind === 'dwg' ? new A.DwgReader(copy.buffer as ArrayBuffer, onNote as any) : new A.DxfReader(copy, onNote as any);
  reader.configuration.keepUnknownEntities = true;
  const doc = reader.read();
  reader.dispose();
  if (!doc?.modelSpace || !doc.header || !doc.layers) throw new Error('no model space');
  if (kind !== 'dwg') completeDxf(doc);
  completeTableStyles(doc, kind !== 'dwg' || doc.header.version <= (A.ACadVersion as any).AC1021);
  return { doc, notes };
}

// ------------------------------------------------------------------ comparison

function same(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return !a && !b && (a === false || b === false || (a === undefined && b === undefined));
  if ('length' in a) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  for (const k in a) if (!same(a[k], b[k])) return false;
  for (const k in b) if (!(k in a) && !same(a[k], b[k])) return false;
  return true;
}

const PROPS = ['id', 'layer', 'color', 'lt', 'lts', 'lw', 'space', 'hidden', 'locked'];
const geomOf = (e: any) => {
  const g = { ...e };
  for (const k of PROPS) delete g[k];
  return g;
};

/** A representative point, used to recognise a plain move. */
function anchor(e: any): V3 | null {
  switch (e.t) {
    case 'line': return e.a;
    case 'point': case 'text': case 'mtext': case 'insert': case 'image': case 'ray': case 'mleader': return e.p;
    case 'circle': case 'arc': case 'ellipse': case 'viewport': return e.c;
    case 'poly': return e.pts[0] ? [e.pts[0][0], e.pts[0][1], e.z] : null;
    case 'poly3': case 'leader': case 'face': case 'dim': return e.pts[0] ?? null;
    case 'spline': return e.ctrl[0] ?? e.fit[0] ?? null;
    case 'hatch': { const p = e.paths[0]?.pts[0]; return p ? [p[0], p[1], 0] : null; }
    case 'mesh': return e.verts.length >= 3 ? [e.verts[0], e.verts[1], e.verts[2]] : null;
    case 'wipeout': return e.pts[0] ? [e.pts[0][0], e.pts[0][1], 0] : null;
    case 'other': return e.box ? [e.box[0], e.box[1], 0] : null;
    default: return null;
  }
}

/** Geometry of `e` moved by d (mirrors what Writer.translate does to the library object). */
function shifted(e: any, d: V3): any {
  const p = (q: V3) => add(q, d);
  const q2 = (q: number[]) => [q[0] + d[0], q[1] + d[1], ...q.slice(2)];
  const r: any = { ...e };
  switch (e.t) {
    case 'line': r.a = p(e.a); r.b = p(e.b); break;
    case 'point': case 'mtext': case 'image': case 'ray': r.p = p(e.p); break;
    case 'text': r.p = p(e.p); break;
    case 'insert': r.p = p(e.p); r.attribs = e.attribs.map((a: any) => ({ ...a, text: shifted(a.text, d) })); break;
    case 'circle': case 'arc': case 'ellipse': case 'viewport': r.c = p(e.c); break;
    case 'poly': r.pts = e.pts.map(q2); r.z = e.z + d[2]; break;
    case 'poly3': case 'leader': case 'face': r.pts = e.pts.map(p); break;
    case 'dim': r.pts = e.pts.map(p); r.textPos = e.textPos ? p(e.textPos) : null; break;
    case 'spline': r.ctrl = e.ctrl.map(p); r.fit = e.fit.map(p); break;
    case 'hatch':
      r.paths = e.paths.map((h: any) => ({ ...h, pts: h.pts.map(q2) }));
      r.lines = e.lines.map((l: number[]) => [l[0], l[1] + d[0], l[2] + d[1], ...l.slice(3)]);
      break;
    case 'mleader': r.p = p(e.p); r.landing = e.landing ? p(e.landing) : null; r.lines = e.lines.map((l: V3[]) => l.map(p)); break;
    case 'mesh': r.verts = Array.from(e.verts as number[], (v, i) => v + d[i % 3]); break;
    case 'wipeout': r.pts = e.pts.map(q2); break;
    case 'other': r.box = e.box ? [e.box[0] + d[0], e.box[1] + d[1], e.box[2] + d[0], e.box[3] + d[1]] : null; break;
  }
  return r;
}

/** Translation turning `a` into `b`, or null when more than the position changed. */
function moveOf(a: any, b: any): V3 | null {
  const p = anchor(a);
  const q = anchor(b);
  if (!p || !q) return null;
  const d = sub(q, p);
  const close = (x: any, y: any): boolean => {
    if (typeof x === 'number') return typeof y === 'number' && Math.abs(x - y) <= 1e-8 * Math.max(1, Math.abs(x));
    if (!x || typeof x !== 'object') return same(x, y);
    if (!y || typeof y !== 'object') return false;
    if ('length' in x) {
      if (x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) if (!close(x[i], y[i])) return false;
      return true;
    }
    return Object.keys({ ...x, ...y }).every(k => close(x[k], y[k]));
  };
  const want = geomOf(b);
  const moved = geomOf(shifted(a, d));
  // measured values and pattern origins follow the shape; editors may or may not move the latter
  delete want.value; delete moved.value;
  if (a.t === 'hatch' && !close(moved.lines, want.lines) && same(a.lines, b.lines)) moved.lines = want.lines;
  return close(moved, want) ? d : null;
}

// ------------------------------------------------------------------ engine

export class CadEngine {
  doc: any = null;
  format: DocData['format'] = 'new';
  version = 'AC1032';
  private notes: Notes = { lost: {}, messages: [] };
  private index = new Map<string, Rec>();
  private trash = new Map<string, Rec>();
  private trashBlocks = new Map<string, any>();
  private ids = new WeakMap<object, string>();
  private rank = new WeakMap<object, number>();
  private nextRank = 0;
  private unsorted = new Set<any>();
  private writer!: Writer;
  private ctx: ReadCtx = { idOf: (o: any) => this.ids.get(o) ?? hex(o) };

  private adopt(doc: any): void {
    this.doc = doc;
    this.index.clear();
    this.trash.clear();
    this.trashBlocks.clear();
    this.ids = new WeakMap();
    this.rank = new WeakMap();
    this.nextRank = 0;
    this.unsorted.clear();
    this.writer = new Writer(doc);
    for (const br of doc.blockRecords) for (const o of br.entities) {
      this.rank.set(o, this.nextRank++);
      this.index.set(hex(o), { obj: o, block: br });
    }
  }

  open(bytes: Uint8Array, name: string, onProgress?: Progress): DocData {
    const kind = sniff(bytes, name);
    let parsed: { doc: any; notes: Notes };
    try {
      parsed = parse(bytes, kind, onProgress);
    } catch (err) {
      throw new Error(t('"{name}" could not be read. It may be damaged or use an unsupported version. ({reason})', { name, reason: (err as Error)?.message || String(err) }));
    }
    this.format = kind;
    this.version = versionName(parsed.doc.header.version);
    this.notes = parsed.notes;
    this.adopt(parsed.doc);
    onProgress?.(t('Preparing the drawing…'));
    return this.data(onProgress);
  }

  blank(units: number): DocData {
    const doc: any = new A.CadDocument(A.ACadVersion.AC1032);
    doc.updateCollections(true, true);
    doc.header.insUnits = units;
    doc.header.measurementUnits = units === 1 || units === 2 ? 0 : 1;
    doc.header.lastSavedBy = 'AxialCad';
    doc.header.showModelSpace = true; // open on the model, not on an empty sheet
    doc.header.splineType = 6;
    for (const br of doc.blockRecords) { br.canScale = false; br.isExplodable = true; }
    this.format = 'new';
    this.version = 'AC1032';
    this.notes = { lost: {}, messages: [] };
    this.adopt(doc);
    return this.data();
  }

  data(onProgress?: Progress): DocData {
    this.sort();
    return readDoc(this.doc, this.ctx, { format: this.format, version: this.version, lost: this.notes.lost, messages: this.notes.messages },
      onProgress && (n => onProgress(t('Preparing the drawing… {n} objects', { n }))));
  }

  /** Restores the original draw order in blocks where something was put back. */
  private sort(): void {
    for (const br of this.unsorted) {
      const set: Set<any> = br.entities._entries;
      const all = [...set].sort((a, b) => (this.rank.get(a) ?? 0) - (this.rank.get(b) ?? 0));
      set.clear();
      for (const o of all) set.add(o);
    }
    this.unsorted.clear();
  }

  // ---------------------------------------------------------------- ops
  apply(ops: Op[]): void {
    if (!this.doc) throw new Error(t('No drawing is open.'));
    for (const op of ops) this.one(op);
  }

  private one(op: Op): void {
    switch (op.k) {
      case 'add': return this.addEnt(op.e, this.spaceBlock(op.e.space));
      case 'del': {
        const rec = this.find(op.id);
        rec.block.entities._entries.delete(rec.obj);
        this.index.delete(op.id);
        this.trash.set(op.id, rec);
        return;
      }
      case 'set': return this.update(op.id, this.find(op.id), op.e);
      case 'layer+': return this.setLayer(lookup(this.doc.layers, op.l.name) ?? this.writer.layer(op.l.name), op.l);
      case 'layer=': {
        const layer = lookup(this.doc.layers, op.name);
        if (!layer) throw new Error(t('The layer "{name}" does not exist.', { name: op.name }));
        if (op.l.name !== op.name) layer.name = op.l.name;
        return this.setLayer(layer, op.l);
      }
      case 'layer-': this.doc.layers.remove(op.name); return;
      case 'block+': return this.addBlock(op.b);
      case 'block-': return this.removeBlock(op.name);
      case 'lt+': return this.addLineType(op.lt);
      case 'hdr': {
        const h = this.doc.header;
        if (op.units !== undefined) h.insUnits = op.units;
        if (op.ltscale !== undefined) h.lineTypeScale = op.ltscale;
        if (op.curLayer !== undefined) {
          this.writer.layer(op.curLayer);
          h.currentLayerName = op.curLayer;
        }
        return;
      }
      case 'view+': return this.addView(op.v);
      case 'view-': this.doc.views.remove(op.name); return;
      default: throw new Error(t('Unknown edit: {kind}', { kind: (op as any).k }));
    }
  }

  private find(id: string): Rec {
    const rec = this.index.get(id);
    if (!rec) throw new Error(t('The object to edit was not found ({id}).', { id }));
    return rec;
  }

  private spaceBlock(space: string): any {
    if (space === 'Model') return this.doc.modelSpace;
    const found = spaceBlocks(this.doc).find(s => s.space === space);
    if (!found) throw new Error(t('The layout "{name}" does not exist.', { name: space }));
    return found.record;
  }

  private spaceName(block: any): string {
    return spaceBlocks(this.doc).find(s => s.record === block)?.space ?? 'Model';
  }

  private addEnt(e: Ent, block: any): void {
    const gone = this.trash.get(e.id);
    if (gone) {
      this.trash.delete(e.id);
      gone.block.entities._entries.add(gone.obj);
      this.unsorted.add(gone.block);
      this.index.set(e.id, gone);
      return this.update(e.id, gone, e);
    }
    const live = this.index.get(e.id);
    if (live) return this.update(e.id, live, e);

    const w = this.writer;
    const obj = w.create(e);
    w.props(obj, e, null);
    w.geometry(obj, e, null);
    block.entities.add(obj);
    w.wireChildren(obj);
    if (e.t === 'dim') w.finishDim(obj, e, null);
    this.ids.set(obj, e.id);
    this.rank.set(obj, this.nextRank++);
    this.index.set(e.id, { obj, block });
  }

  private update(id: string, rec: Rec, e: Ent): void {
    const { obj } = rec;
    const space = this.spaceName(rec.block);
    const old: any = readEntity(obj, space, this.ctx);
    old.id = id;
    if (same(old, e)) return;
    if (old.t !== e.t) throw new Error(t('An object cannot change its type.'));
    const w = this.writer;
    if (old.space !== e.space) {
      const target = this.spaceBlock(e.space);
      rec.block.entities._entries.delete(obj);
      target.entities._entries.add(obj);
      obj.owner = target;
      rec.block = target;
    }
    w.props(obj, e, old);
    if (same(geomOf(old), geomOf(e))) return;
    const d = moveOf(old, e);
    if (d) {
      w.translate(obj, d);
      // the picture of a dimension has to move with it
      if (e.t === 'dim') w.finishDim(obj, e, old);
      return;
    }
    if (old.locked || e.t === 'other') throw new Error(t('This object can only be moved, deleted or put on another layer.'));
    w.geometry(obj, e, old);
    w.wireChildren(obj);
    if (e.t === 'dim') w.finishDim(obj, e, old);
  }

  private setLayer(layer: any, l: LayerD): void {
    layer.color = toColor(l.color);
    layer.lineType = this.writer.lineType(l.lt);
    layer.lineWeight = l.lw;
    layer.isOn = l.on;
    layer.flags = (layer.flags & ~5) | (l.frozen ? 1 : 0) | (l.locked ? 4 : 0);
    layer.plotFlag = l.plot;
  }

  private addBlock(b: BlockD): void {
    const key = b.name.toUpperCase();
    let br = lookup(this.doc.blockRecords, b.name);
    if (!br && this.trashBlocks.has(key)) {
      br = this.trashBlocks.get(key);
      this.trashBlocks.delete(key);
      this.doc.blockRecords.entries.set(key, br);
    }
    if (!br) {
      br = new A.BlockRecord(b.name);
      this.doc.blockRecords.add(br);
      // as AutoCAD makes them: canScale means "uniform scale only"
      br.canScale = false; br.isExplodable = true; br.units = this.doc.header.insUnits;
      if (b.anon) br.isAnonymous = true;
    }
    br.blockEntity.basePoint = new A.XYZ(b.base[0], b.base[1], b.base[2]);
    br.blockEntity.comments = b.desc;
    const wanted = new Set(b.ents.map(e => e.id));
    for (const o of [...br.entities]) {
      const id = this.ctx.idOf(o);
      if (!wanted.has(id)) this.one({ k: 'del', id });
    }
    for (const e of b.ents) this.addEnt({ ...e, space: 'Model' }, br);
  }

  private removeBlock(name: string): void {
    const br = lookup(this.doc.blockRecords, name);
    if (!br) return;
    for (const other of this.doc.blockRecords) {
      if (other === br) continue;
      for (const o of other.entities) {
        if (o instanceof A.Insert && o.block === br) throw new Error(t('The block "{name}" is still used.', { name }));
      }
    }
    const key = name.toUpperCase();
    this.doc.blockRecords.entries.delete(key);
    this.trashBlocks.set(key, br);
  }

  private addLineType(lt: LTypeD): void {
    if (lookup(this.doc.lineTypes, lt.name)) return;
    const line = new A.LineType(lt.name);
    line.description = lt.desc;
    for (const d of lt.dashes) {
      const s = new A.LineTypeSegment();
      s.length = d;
      line.addSegment(s);
    }
    this.doc.lineTypes.add(line);
  }

  private addView(v: ViewD): void {
    let view = lookup(this.doc.views, v.name);
    if (!view) {
      view = new A.View(v.name);
      this.doc.views.add(view);
    }
    view.center = xy(v.c[0], v.c[1]);
    view.height = v.h;
    view.width = v.w;
    view.angle = v.twist;
    view.flags = (view.flags & ~1) | (v.paper ? 1 : 0);
  }

  // ---------------------------------------------------------------- write
  write(format: WriteFormat, version?: string): WriteResult {
    if (!this.doc) throw new Error(t('No drawing is open.'));
    const warnings: string[] = [];
    const supported = format === 'dwg' ? DWG_WRITE : DXF_WRITE;
    let target = version ?? this.version;
    if (!supported.includes(target)) {
      if (version) throw new Error(t('Saving as {version} is not supported.', { version }));
      const to = target < 'AC1015' ? 'AC1015' : 'AC1032';
      warnings.push(t('This drawing is {from}, which cannot be written. It was saved as {to}.', { from: target, to }));
      target = to;
    }
    this.sort();
    const h = this.doc.header;
    const before = h.version;

    // Objects of unknown classes cannot be written by the library; leave them out and say so.
    const held: { set: Set<any>; all: any[] }[] = [];
    const skipped: Record<string, number> = {};
    for (const br of this.doc.blockRecords) {
      const set: Set<any> = br.entities._entries;
      let all: any[] | null = null;
      for (const o of set) {
        if (!(o instanceof A.UnknownEntity)) continue;
        all ??= [...set];
        const n = (o as any).dxfClass?.dxfName ?? 'UNKNOWN';
        skipped[n] = (skipped[n] ?? 0) + 1;
      }
      if (!all) continue;
      held.push({ set, all });
      set.clear();
      for (const o of all) if (!(o instanceof A.UnknownEntity)) set.add(o);
    }
    for (const [kind, n] of Object.entries(skipped)) warnings.push(t('{n} objects of type {kind} could not be written and are missing from the saved copy.', { n, kind }));

    // Library gaps: arc length dimensions cannot be written to DXF, and multileaders lose their
    // text and points there. Save ordinary objects that look the same instead.
    const standIns: [any, any][] = [];
    if (format !== 'dwg') {
      let dims = 0;
      let leaders = 0;
      for (const br of this.doc.blockRecords) {
        const swap = [...br.entities].filter((o: any) => (o instanceof A.DimensionArc && o.block) || o instanceof A.MultiLeader);
        if (!swap.length) continue;
        const set: Set<any> = br.entities._entries;
        held.push({ set, all: [...set] });
        for (const o of swap as any[]) {
          const parts: any[] = [];
          if (o instanceof A.MultiLeader) {
            leaders++;
            const m: any = readEntity(o, 'Model', this.ctx);
            for (const line of m.lines ?? []) {
              if (line.length < 2) continue;
              const leader = new A.Leader();
              leader.vertices = line.map((q: V3) => new A.XYZ(q[0], q[1], q[2]));
              leader.arrowHeadEnabled = true;
              leader.style = this.writer.dimStyle(this.doc.header.currentDimensionStyleName);
              parts.push(leader);
            }
            const at = m.p ? new A.XYZ(m.p[0], m.p[1], m.p[2]) : null;
            if (at && m.block) {
              const symbol = new A.Insert(this.writer.block(m.block));
              symbol.insertPoint = at;
              parts.push(symbol);
            } else if (at && m.s) {
              const label = new A.MText();
              label.alignmentPoint = new A.XYZ(1, 0, 0);
              label.insertPoint = at;
              label.value = m.s;
              label.height = m.height || 2.5;
              parts.push(label);
            }
            // nothing readable to stand in for it: leave the original in place
            if (!parts.length) continue;
          } else {
            dims++;
            parts.push(new A.Insert(o.block));
          }
          set.delete(o);
          for (const part of parts) {
            part.layer = o.layer;
            br.entities.add(part);
            standIns.push([br, part]);
          }
        }
      }
      if (dims) warnings.push(t('{n} arc length dimensions cannot be stored in DXF; they were saved as drawings of the dimension.', { n: dims }));
      if (leaders) warnings.push(t('{n} multileaders cannot be stored in DXF; they were saved as separate leader lines and text.', { n: leaders }));
    }

    // Library gap: some settings make AutoCAD refuse the whole file in formats that did not have them: visual styles
    // (how 3D views are shaded) in DWG before 2007. AutoCAD's own bookkeeping for preview pictures does the same in DXF; it holds no drawing data.
    const omit = format !== 'dwg' ? ['acdsdecomposedata'] : target < 'AC1021' ? ['acad_visualstyle'] : [];
    const root: Map<string, any> | undefined = this.doc.rootDictionary?._entries;
    const rootAll = root ? [...root] : [];
    const lostSettings = format === 'dwg' && omit.some(key => [...(root?.get(key) ?? [])].length);
    for (const key of omit) root?.delete(key);

    // AutoCAD stores a dimension's measurement with its scale factor applied; the library writes the bare size, and a wrong one in turned coordinate systems.
    const sized: any[] = [];
    for (const br of this.doc.blockRecords) for (const o of br.entities) {
      if (!(o instanceof A.Dimension) || o instanceof A.DimensionArc) continue;
      try {
        const kind = o instanceof A.DimensionAngular2Line || o instanceof A.DimensionAngular3Pt ? 'ang3' : 'aligned', k = dimFactor(readDimFmt(o.getActiveDimensionStyle()), kind, !/^\*paper/i.test(br.name));
        const size = dimSize(o); if (Number.isFinite(size)) { Object.defineProperty(o, 'measurement', { value: size * k, configurable: true }); sized.push(o); }
      } catch { /* degenerate definition points */ }
    }
    const expected = inventory(this.doc);
    const notes = new Map<string, number>();
    const onNote = (_s: unknown, ev: any) => {
      const type = ev?.notificationType;
      if (type === A.NotificationType.None) return;
      const msg = String(ev?.message ?? '');
      notes.set(msg, (notes.get(msg) ?? 0) + 1);
    };
    let bytes: Uint8Array;
    try {
      h.version = (A.ACadVersion as any)[target];
      bytes = format === 'dwg'
        ? new Uint8Array(A.DwgWriter.writeToBuffer(this.doc, undefined, onNote as any) as any)
        : writeDxf(this.doc, format === 'dxfb', target < 'AC1021', onNote);
    } catch (err) {
      throw new Error(t('The drawing could not be saved. ({reason})', { reason: (err as Error)?.message || String(err) }));
    } finally {
      h.version = before;
      for (const o of sized) delete o.measurement;
      if (root) { root.clear(); for (const [key, o] of rootAll) root.set(key, o); }
      for (const [br, picture] of standIns) br.entities.remove(picture);
      for (const { set, all } of held.reverse()) {
        set.clear();
        for (const o of all) set.add(o);
      }
    }

    const settings = [...notes.keys()].filter(m => /^Object not implemented/.test(m));
    if (settings.length || lostSettings) warnings.push(t('Some display settings (such as visual styles) cannot be stored in this format.'));
    for (const m of settings) notes.delete(m);
    for (const [msg, n] of [...notes].slice(0, 12)) warnings.push(n > 1 ? `${msg} (×${n})` : msg);
    for (const [kind, n] of Object.entries(this.notes.lost)) {
      warnings.push(t('{n} objects of type {kind} could not be read from the original file and may be missing.', { n, kind }));
    }

    let got: Inventory;
    try {
      got = inventory(parse(bytes, format === 'dwg' ? 'dwg' : 'dxf').doc);
    } catch (err) {
      throw new Error(t('The saved copy could not be read back, so it was discarded. ({reason})', { reason: (err as Error)?.message || String(err) }));
    }
    for (const [kind, n] of Object.entries(expected.types)) {
      const m = got.types[kind] ?? 0;
      if (m < n) warnings.push(t('{n} of {total} {kind} objects did not survive saving as {version}.', { n: n - m, total: n, kind, version: target }));
    }
    for (const [kind, m] of Object.entries(got.types)) {
      const n = expected.types[kind] ?? 0;
      if (m > n) warnings.push(t('The saved copy has {n} more {kind} objects (converted from another type).', { n: m - n, kind }));
    }
    let changed = 0;
    for (const [text, n] of expected.texts) changed += Math.max(0, n - (got.texts.get(text) ?? 0));
    if (changed) warnings.push(t('{n} pieces of text did not survive saving unchanged.', { n: changed }));
    return { bytes, warnings, reopened: { ents: got.total, expected: expected.total } };
  }
}

// ------------------------------------------------------------------ output

interface Inventory { total: number; types: Record<string, number>; texts: Map<string, number> }

function inventory(doc: any): Inventory {
  const inv: Inventory = { total: 0, types: {}, texts: new Map() };
  const text = (s: any) => {
    const v = decodeU(s).replace(/\r?\n/g, '\\P');
    if (v) inv.texts.set(v, (inv.texts.get(v) ?? 0) + 1);
  };
  for (const br of doc.blockRecords) {
    for (const o of br.entities) {
      const kind = o.constructor.name;
      inv.types[kind] = (inv.types[kind] ?? 0) + 1;
      inv.total++;
      if (o instanceof A.TextEntity || o instanceof A.MText) text((o as any).value);
      else if (o instanceof A.MultiLeader) text(o.contextData?.textLabel);
      else if (o instanceof A.Insert) for (const a of o.attributes) text((a as any).value);
    }
  }
  return inv;
}

/** Streams DXF into growing chunks, so drawings of any size are written without truncation. */
function writeDxf(doc: any, binary: boolean, escape: boolean, onNote: (s: unknown, ev: any) => void): Uint8Array {
  const chunks: Uint8Array[] = [];
  const enc = new TextEncoder();
  let pending: string[] = [];
  let chars = 0;
  let size = 0;
  const push = (b: Uint8Array) => { chunks.push(b); size += b.length; };
  const flush = () => {
    if (!pending.length) return;
    let s = pending.join('');
    // Before AC1021 the file is in a code page: characters outside ASCII go as \U+XXXX.
    if (escape) s = codes(s);
    push(enc.encode(s));
    pending = [];
    chars = 0;
  };
  const codes = (s: string) => s.replace(/[^\x00-\x7f]/g, c => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
  const sink = {
    write(v: string | Uint8Array) {
      if (typeof v === 'string') {
        pending.push(v);
        chars += v.length;
        if (chars > 1 << 20) flush();
      } else {
        flush();
        push(v.slice());
      }
    },
    flush() {},
    close() {},
  };
  const writer: any = new A.DxfWriter(sink as any, doc, binary);
  writer.onNotification = onNote;
  // Library bug: the viewport UCS points (codes 110-112) are written as single values, which makes
  // the file unreadable elsewhere. Write them as points.
  const create = writer._createStreamWriter.bind(writer);
  writer._createStreamWriter = () => {
    create();
    const out = writer._writer;
    const write = out.write.bind(out);
    if (binary) {
      // Library bugs in binary files: ^ and control characters are spelled as in text files, though binary files hold them as they are, and characters outside
      // the code page were lost before AC1021.
      const writeValue = out.writeValue.bind(out);
      out.writeValue = (code: number, value: any) => {
        if (typeof value === 'string') { value = value.replace(/\^([ JMI])/g, (_m: string, c: string) => ({ ' ': '^', J: '\n', M: '\r', I: '\t' } as any)[c]); if (escape) value = codes(value); }
        return writeValue(code, value);
      };
    }
    // Library bug: attributes get a second "AcDbText" marker, after which other software cannot
    // find their tag. Hold each such marker back until the next value shows whether it belongs.
    let held: [number, any, unknown] | null = null;
    let seenText = false;
    // Library bug: linear dimensions get their "AcDbAlignedDimension" part twice, which AutoCAD rejects.
    let seenAligned = false, skipping = false, kind = '';
    out.write = (code: number, value: any, map?: unknown) => {
      if (held) {
        const marker = held;
        held = null;
        // Library bug: the angle of a linear dimension has to come before this marker, or AutoCAD rejects the whole file.
        if (marker[1] === 'AcDbRotatedDimension' && code === 50) { write(code, value, map); return write(...marker); }
        if (!(code === 100 && typeof value === 'string' && value.startsWith('AcDbAttribute'))) write(...marker);
      }
      if (code === 0) { seenText = seenAligned = false; kind = value; }
      // Library bug: masks are marked as pictures, which AutoCAD rejects.
      if (kind === 'WIPEOUT' && code === 100 && value === 'AcDbRasterImage') value = 'AcDbWipeout';
      if (code === 0 || code === 100) skipping = false;
      // Library bug: these angles are written in radians, but DXF holds degrees.
      if (kind === 'DIMENSION' && (code === 51 || code === 53)) value *= 180 / Math.PI;
      if (skipping) return;
      if (code === 100 && value === 'AcDbAlignedDimension') { if (seenAligned) { skipping = true; return; } seenAligned = true; }
      if (code === 100 && value === 'AcDbRotatedDimension') { held = [code, value, map]; return; }
      if (code === 100 && value === 'AcDbText') {
        if (seenText) { held = [code, value, map]; return; }
        seenText = true;
      }
      if (code >= 110 && code <= 112 && value?.dimension === 3) return out.writeVector(code, value, map);
      return write(code, value, map);
    };
  };
  writer.write();
  flush();
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
