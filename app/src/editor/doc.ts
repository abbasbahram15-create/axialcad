/** Live drawing: entities, tables, spatial index, undo/redo. Pure of DOM except through the injected ShapeCtx functions. */
import RBush from 'rbush';
import type { DocData, Ent, BlockD, LayerD, Op, Tx, LTypeD, StyleD, DimStyleD, LayoutD, ViewD, EntBase } from '../contracts';
import { Box, emptyBox, growBox, validBox, grow, Curve, P } from '../core/geom';
import { Shape, ShapeCtx, shapesOf, shapeBox, worldCurves } from '../core/shapes';
import { MeasureFn, roughMeasure } from '../core/text';
import { newId, clone } from '../core/edit';

interface Item extends Box { id: string }
export interface Sink { /** persist + forward to the CAD worker */ commit(tx: Tx, at: number): void; head(head: number, ops: Op[]): void }

export class Doc implements ShapeCtx {
  ents = new Map<string, Ent>(); ord = new Map<string, number>(); blocks = new Map<string, BlockD>(); layers = new Map<string, LayerD>();
  ltypes = new Map<string, LTypeD>(); styles = new Map<string, StyleD>(); dimStyles = new Map<string, DimStyleD>(); layouts: LayoutD[]; views: ViewD[];
  units: number; ltscale: number; cur: DocData['current']; data: DocData;
  txs: Tx[] = []; head = 0; sink: Sink | null = null; rev = 0;
  measure: MeasureFn = roughMeasure; fontMap: (font: string) => string = f => f;
  private trees = new Map<string, RBush<Item>>(); private items = new Map<string, Item>(); private sc = new WeakMap<Ent, Shape[]>(); private bb = new Map<string, Box | null>(); private n = 0; private subs = new Set<(why: 'ents' | 'tables' | 'undo') => void>(); private users: Map<string, Set<string>> | null = null;

  constructor(d: DocData) {
    this.data = d; this.units = d.units; this.ltscale = d.ltscale || 1; this.cur = { ...d.current }; this.layouts = d.layouts; this.views = [...d.views];
    for (const b of d.blocks) this.blocks.set(b.name.toLowerCase(), b); for (const l of d.layers) this.layers.set(l.name.toLowerCase(), l); for (const l of d.ltypes) this.ltypes.set(l.name.toLowerCase(), l); for (const s of d.styles) this.styles.set(s.name.toLowerCase(), s); for (const s of d.dimStyles) this.dimStyles.set(s.name.toLowerCase(), s);
    for (const e of d.ents) { this.ents.set(e.id, e); this.ord.set(e.id, this.n++); }
  }
  /** Call once fonts/measure are set. */
  index() {
    this.trees.clear(); this.items.clear(); this.bb.clear(); this.sc = new WeakMap(); const by = new Map<string, Item[]>();
    for (const e of this.ents.values()) { const b = this.boxOf(e); if (!b) continue; const it = { ...b, id: e.id }; this.items.set(e.id, it); let a = by.get(e.space); if (!a) by.set(e.space, a = []); a.push(it); }
    for (const [s, a] of by) this.trees.set(s, new RBush<Item>(16).load(a)); this.rev++;
  }
  on(f: (why: 'ents' | 'tables' | 'undo') => void) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  private fire(w: 'ents' | 'tables' | 'undo') { this.rev++; for (const f of this.subs) f(w); }

  // ShapeCtx
  block = (n: string) => this.blocks.get(n.toLowerCase()); style = (n: string) => this.styles.get(n.toLowerCase()); dimStyle = (n: string) => this.dimStyles.get(n.toLowerCase());
  layer = (n: string): LayerD => this.layers.get(n.toLowerCase()) ?? { name: n, color: 7, lt: 'Continuous', lw: -3, on: true, frozen: false, locked: false, plot: true };
  fontOf = (style: string, face?: string | null) => { if (face) return this.fontMap(face); const s = this.style(style); return this.fontMap(s ? s.ttf || s.font : ''); };
  shapes(e: Ent): Shape[] { let s = this.sc.get(e); if (!s) this.sc.set(e, s = shapesOf(e, this)); return s; }
  blockBox = (n: string): Box | null => { const k = n.toLowerCase(); if (this.bb.has(k)) return this.bb.get(k)!; this.bb.set(k, null); const b = this.blocks.get(k), r = emptyBox(); if (b) for (const e of b.ents) growBox(r, shapeBox(this.shapes(e), this.blockBox)); const v = validBox(r) ? r : null; this.bb.set(k, v); return v; };
  boxOf(e: Ent): Box | null { if (e.t === 'other') return e.box ? { minX: e.box[0], minY: e.box[1], maxX: e.box[2], maxY: e.box[3] } : null; const b = shapeBox(this.shapes(e), this.blockBox); if (e.t === 'insert') for (const a of e.attribs) if (!a.invisible) growBox(b, shapeBox(this.shapes(a.text), this.blockBox)); return validBox(b) ? b : null; }

  search(space: string, b: Box): Ent[] { const t = this.trees.get(space); if (!t) return []; const r: Ent[] = []; for (const i of t.search(b)) { const e = this.ents.get(i.id); if (e) r.push(e); } return r; }
  itemBox(id: string): Box | undefined { return this.items.get(id); }
  /** layer on, thawed, entity not hidden */
  shown(e: Ent, frozen?: string[]) { if (e.hidden) return false; const l = this.layer(e.layer); return l.on && !l.frozen && !(frozen && frozen.some(f => f.toLowerCase() === e.layer.toLowerCase())); }
  editable(e: Ent) { return this.shown(e) && !this.layer(e.layer).locked; }
  spaceEnts(space: string): Ent[] { return [...this.ents.values()].filter(e => e.space === space); }
  /** Box of what is visible. Ignores construction lines and a tiny share of far outliers so Fit stays useful. */
  extents(space: string): Box | null {
    const bs: Box[] = []; for (const e of this.ents.values()) if (e.space === space && e.t !== 'ray' && this.shown(e)) { const i = this.items.get(e.id); if (i) bs.push(i); } if (!bs.length) return null;
    const all = emptyBox(); for (const b of bs) growBox(all, b); if (bs.length < 50) return all;
    const q = (f: (b: Box) => number, p: number) => { const a = Float64Array.from(bs, f).sort(); return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * a.length)))]; }; const x0 = q(b => b.minX, 0.01), x1 = q(b => b.maxX, 0.99), y0 = q(b => b.minY, 0.01), y1 = q(b => b.maxY, 0.99), w = Math.max(x1 - x0, y1 - y0) || 1;
    const core = emptyBox(); for (const b of bs) if (b.minX > x0 - w * 3 && b.maxX < x1 + w * 3 && b.minY > y0 - w * 3 && b.maxY < y1 + w * 3) growBox(core, b); return validBox(core) ? core : all;
  }
  curvesNear(space: string, b: Box, cap = 60): { e: Ent; c: Curve[] }[] {
    const keep = (q: Box) => q.minX <= b.maxX && q.maxX >= b.minX && q.minY <= b.maxY && q.maxY >= b.minY, r: { e: Ent; c: Curve[] }[] = []; let k = 0;
    for (const e of this.search(space, b)) { if (!this.shown(e)) continue; r.push({ e, c: worldCurves(e, this, keep) }); if (++k > cap) break; } return r;
  }

  // ---------------------------------------------------------------- edits
  base(patch: Partial<EntBase> = {}): EntBase { return { id: newId(), layer: this.cur.layer, color: this.cur.color, lt: this.cur.lt, lts: 1, lw: -1, space: 'Model', ...patch }; }
  private apply1(o: Op): Op | null {
    const reindex = (e: Ent | null, id: string) => { const old = this.items.get(id); if (old) { for (const t of this.trees.values()) t.remove(old, (a, b) => a.id === b.id); this.items.delete(id); } if (e) { const b = this.boxOf(e); if (b) { const it = { ...b, id }; this.items.set(id, it); let t = this.trees.get(e.space); if (!t) this.trees.set(e.space, t = new RBush<Item>(16)); t.insert(it); } } };
    switch (o.k) {
      case 'add': this.ents.set(o.e.id, o.e); if (!this.ord.has(o.e.id)) this.ord.set(o.e.id, this.n++); reindex(o.e, o.e.id); return { k: 'del', id: o.e.id };
      case 'del': { const e = this.ents.get(o.id); if (!e) return null; this.ents.delete(o.id); reindex(null, o.id); return { k: 'add', e }; }
      case 'set': { const e = this.ents.get(o.id); if (!e) return null; this.ents.set(o.id, o.e); reindex(o.e, o.id); return { k: 'set', id: o.id, e }; }
      case 'layer+': this.layers.set(o.l.name.toLowerCase(), o.l); return { k: 'layer-', name: o.l.name };
      case 'layer-': { const l = this.layers.get(o.name.toLowerCase()); this.layers.delete(o.name.toLowerCase()); return l ? { k: 'layer+', l } : null; }
      case 'layer=': { const l = this.layers.get(o.name.toLowerCase()); if (!l) return null; this.layers.delete(o.name.toLowerCase()); this.layers.set(o.l.name.toLowerCase(), o.l); if (o.l.name !== l.name) { for (const [id, e] of this.ents) if (e.layer === l.name) this.ents.set(id, { ...e, layer: o.l.name }); for (const [k, b] of this.blocks) if (b.ents.some(e => e.layer === l.name)) this.blocks.set(k, { ...b, ents: b.ents.map(e => e.layer === l.name ? { ...e, layer: o.l.name } : e) }); if (this.cur.layer === l.name) this.cur.layer = o.l.name; } return { k: 'layer=', name: o.l.name, l }; }
      case 'block+': this.blocks.set(o.b.name.toLowerCase(), o.b); this.bb.clear(); return { k: 'block-', name: o.b.name };
      case 'block-': { const b = this.blocks.get(o.name.toLowerCase()); this.blocks.delete(o.name.toLowerCase()); this.bb.clear(); return b ? { k: 'block+', b } : null; }
      case 'lt+': { const had = this.ltypes.has(o.lt.name.toLowerCase()); if (!had) this.ltypes.set(o.lt.name.toLowerCase(), o.lt); return null; }
      case 'hdr': { const inv: Op = { k: 'hdr' }; if (o.units !== undefined) { (inv as any).units = this.units; this.units = o.units; } if (o.ltscale !== undefined) { (inv as any).ltscale = this.ltscale; this.ltscale = o.ltscale; } if (o.curLayer !== undefined) { (inv as any).curLayer = this.cur.layer; this.cur.layer = o.curLayer; } return inv; }
      case 'view+': { const old = this.views.find(v => v.name === o.v.name); this.views = [...this.views.filter(v => v.name !== o.v.name), o.v]; return old ? { k: 'view+', v: old } : { k: 'view-', name: o.v.name }; }
      case 'view-': { const v = this.views.find(x => x.name === o.name); this.views = this.views.filter(x => x.name !== o.name); return v ? { k: 'view+', v } : null; }
    }
  }
  private run(ops: Op[]): Op[] { const inv: Op[] = []; for (const o of ops) { const i = this.apply1(o); if (i) inv.unshift(i); } return inv; }
  private why(ops: Op[]) { return ops.some(o => o.k === 'add' || o.k === 'del' || o.k === 'set') ? 'ents' as const : 'tables' as const; }
  /** One undo step. Entities on locked layers are refused here so no tool can bypass the lock. */
  commit(label: string, ops: Op[]): boolean {
    if (!ops.length) return false; for (const o of ops) if (o.k === 'set' || o.k === 'del') { const e = this.ents.get(o.id); if (e && this.layer(e.layer).locked) throw new Error('LOCKED:' + e.layer); }
    const safe = clone(ops), inv = this.run(safe), tx: Tx = { label, at: Date.now(), ops: safe, inv }; this.txs.length = this.head; this.txs.push(tx); const at = this.head++; this.sink?.commit(tx, at); this.fire(this.why(ops)); return true;
  }
  undo(): string | null { if (!this.head) return null; const tx = this.txs[--this.head]; this.run(tx.inv); this.sink?.head(this.head, tx.inv); this.fire('undo'); return tx.label; }
  redo(): string | null { if (this.head >= this.txs.length) return null; const tx = this.txs[this.head++]; this.run(tx.ops); this.sink?.head(this.head, tx.ops); this.fire('undo'); return tx.label; }
  /** Rebuild from the journal after opening the original bytes; recomputes inverses. */
  replay(txs: Tx[], head: number) { this.txs = []; this.head = 0; for (const t of txs.slice(0, head)) { const inv = this.run(t.ops); this.txs.push({ ...t, inv }); this.head++; } for (const t of txs.slice(head)) this.txs.push(t); }
  /** Changed since the original bytes? */
  get dirty() { return this.head > 0; }
  uses(name: string) { if (!this.users) this.users = new Map(); let n = 0; const k = name.toLowerCase(); for (const e of this.ents.values()) if (e.layer.toLowerCase() === k) n++; for (const b of this.blocks.values()) for (const e of b.ents) if (e.layer.toLowerCase() === k) n++; return n; }
}
export const boxAround = (p: P, r: number): Box => { const b = emptyBox(); grow(b, p[0] - r, p[1] - r); grow(b, p[0] + r, p[1] + r); return b; };
