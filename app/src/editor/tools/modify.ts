/** Editing tools: transforms, trimming, corners, properties and the clipboard shared by all drawings. */
import type { BlockD, Ent, LTypeD, LayerD, Op } from '../../contracts';
import { P, Mat, translate, rotateM, scaleM, mirrorM, compose, dist, ang, sub, nearest, curveLen, loopArea, xy, boxOf, growBox, emptyBox, validBox, Box } from '../../core/geom';
import { EditError, bump, canTransform, chamferEnts, clone, curvesOf, explode, extendEnt, filletEnts, newId, offsetEnt, polyCorners, transformEnt, trimEnt } from '../../core/edit';
import { mtextEscape, mtextPlain } from '../../core/text';
import { LWS, colorName, fmtArea, fmtLen, num, unitOf } from '../../core/style';
import { t } from '../../lib/i18n';
import { store } from '../../lib/store';
import { btn, choose, h, promptBox, sheet, toast } from '../../ui/kit';
import { Editor, Opt } from '../editor';
import { askNum, askText, edges, pickColor, swatchCss } from './common';

export interface Clip { units: number; name: string; at: number; ents: Ent[]; blocks: BlockD[]; layers: LayerD[]; ltypes: LTypeD[]; base: P }
/** Swap an entity for its replacements, keeping the id on the first of the same type. */
export function replaceOps(e: Ent, parts: Ent[]): Op[] { const i = parts.findIndex(x => x.t === e.t); return i < 0 ? [{ k: 'del', id: e.id }, ...parts.map(x => ({ k: 'add', e: x } as Op))] : parts.map((x, j) => j === i ? { k: 'set', id: e.id, e: { ...x, id: e.id } } as Op : { k: 'add', e: x } as Op); }
/** Applies a matrix to many entities, skipping (and counting) what cannot take it. */
export function transformAll(es: Ent[], m: Mat, copy: boolean): { ops: Op[]; skipped: number } { const ops: Op[] = []; let skipped = 0, why: unknown = null; for (const e of es) { try { if (!canTransform(e)) throw new EditError('This object is kept in the file but cannot be edited here'); const n = transformEnt(e, m); if (copy) ops.push({ k: 'add', e: { ...n, id: newId() } }); else ops.push(...replaceOps(e, [n])); } catch (x) { if (!(x instanceof EditError)) throw x; why = x; skipped++; } } if (!ops.length && why) throw why; return { ops, skipped }; }
const boxEnts = (ed: Editor, es: Ent[]): Box => { const b = emptyBox(); for (const e of es) { const q = ed.doc.itemBox(e.id) ?? ed.doc.boxOf(e); if (q) growBox(b, q); } return validBox(b) ? b : { minX: 0, minY: 0, maxX: 0, maxY: 0 }; };

export function setupModify(ed: Editor) {
  const T = ed.tools, can = (e: Ent) => ed.doc.editable(e);
  const apply = (label: string, es: Ent[], m: Mat, copy = false) => ed.attempt(() => { const r = transformAll(es, m, copy); if (ed.commit(label, r.ops) && r.skipped) toast(t('{n} objects cannot be changed this way and stayed as they were', { n: r.skipped }), { kind: 'warn', ms: 4000 }); });
  /** Transform tools leave the moved objects selected so another action can follow. */
  const keep = (es: Ent[]) => ed.select(es.map(e => ed.doc.ents.get(e.id)!).filter(Boolean));
  T.move = async () => { const es = await ed.pickSet(t('Move: select objects'), can), a = await ed.at(t('Base point')), b = await ed.at(t('Move to'), { base: a, preview: (p, g) => g.ents(es, translate(p[0] - a[0], p[1] - a[1])) }); apply(t('Move'), es, translate(b[0] - a[0], b[1] - a[1])); keep(es); };
  T.copy = async () => { const es = await ed.pickSet(t('Copy: select objects')), a = await ed.at(t('Base point')); let n = 0; for (;;) { const r = await ed.point(n ? t('Next copy') : t('Copy to'), { base: a, done: n ? t('Done') : undefined, opts: n ? [{ id: 'undo', label: t('Undo'), icon: 'undo' }] : [], preview: (p, g) => g.ents(es, translate(p[0] - a[0], p[1] - a[1])) }); if (r.k === 'undo') { ed.stepBack(); n--; continue; } if (!r.p) return; if (apply(t('Copy'), es, translate(r.p[0] - a[0], r.p[1] - a[1]), true)) n++; } };
  T.copyinc = async () => {
    const es = await ed.pickSet(t('Incremental copy: select objects')), a = await ed.at(t('Base point')); let n: number = ed.defs.incN ?? 3, step: number = ed.defs.incT ?? 1, fit = false; const shift = (p: P, i: number) => { const k = fit ? i / n : i; return translate((p[0] - a[0]) * k, (p[1] - a[1]) * k); };
    for (;;) {
      const r = await ed.point(fit ? t('Position of the last copy') : t('Position of the first copy'), { base: a, opts: [{ id: 'n', label: t('Copies {n}', { n }) }, { id: 't', label: t('Number step {n}', { n: step }) }, { id: 'fit', label: t('Fit between'), on: fit }], hint: t('Numbers in the text go up by the step with every copy'), preview: (p, g) => { for (let i = 1; i <= Math.min(n, 60); i++) g.ents(es, shift(p, i), undefined, 3); } });
      if (r.k === 'n') { ed.saveDefs({ incN: n = Math.min(500, Math.round(await askNum(ed, t('Incremental copy'), t('Number of copies'), n, { min: 1 }))) }); continue; } if (r.k === 't') { ed.saveDefs({ incT: step = Math.round(await askNum(ed, t('Incremental copy'), t('Add to numbers in text'), step)) }); continue; } if (r.k === 'fit') { fit = !fit; continue; }
      ed.attempt(() => { const ops: Op[] = []; for (let i = 1; i <= n; i++) for (const o of transformAll(es, shift(r.p!, i), true).ops) if (o.k === 'add') ops.push({ k: 'add', e: bumpEnt(o.e, step * i) }); if (ed.commit(t('Incremental copy'), ops)) toast(t('Made {n} copies', { n }), { ms: 1600 }); }); return;
    }
  };
  const bumpEnt = (e: Ent, by: number): Ent => { if (!by) return e; if (e.t === 'text' || e.t === 'mleader') return { ...e, s: bump(e.s, by) }; if (e.t === 'mtext') return { ...e, s: /[\\{]/.test(e.s) ? mtextEscape(bump(mtextPlain(e.s), by)) : bump(e.s, by) }; if (e.t === 'insert') return { ...e, attribs: e.attribs.map(a => ({ ...a, text: { ...a.text, s: bump(a.text.s, by) } })) }; return e; };
  const about = (b: P, m: Mat): Mat => compose(translate(b[0], b[1]), compose(m, translate(-b[0], -b[1])));
  T.rotate = async () => {
    const es = await ed.pickSet(t('Rotate: select objects'), can), b = await ed.at(t('Center of rotation')); let copy = false, ref = 0; const M = (a: number) => about(b, rotateM(a - ref));
    for (;;) { const r = await ed.point(t('Angle: type degrees or aim'), { base: b, num: true, opts: [{ id: 'copy', label: t('Keep original'), on: copy }, { id: 'ref', label: t('From a reference') }], preview: (p, g) => g.ents(es, M(ang(b, p))) }); if (r.k === 'copy') { copy = !copy; continue; } if (r.k === 'ref') { const q = await ed.at(t('Point on the current direction'), { base: b, preview: (p, g) => g.line(b, p) }); ref = ang(b, q); continue; } apply(t('Rotate'), es, M(r.n !== undefined ? r.n * Math.PI / 180 + ref : ang(b, r.p!)), copy); if (!copy) keep(es); return; }
  };
  T.scale = async () => {
    const es = await ed.pickSet(t('Scale: select objects'), can), b = await ed.at(t('Fixed point')); let copy = false;
    for (;;) {
      const r = await ed.point(t('Type the factor, or tap a reference point'), { base: b, num: true, ortho: false, opts: [{ id: 'copy', label: t('Keep original'), on: copy }] }); if (r.k) { copy = !copy; continue; } let k = r.n;
      if (k === undefined) { const L = dist(b, r.p!); if (!L) continue; const q = await ed.point(t('New length: type it or aim'), { base: b, num: true, hint: t('Reference length {n}', { n: num(L, 4) }), preview: (p, g) => { const f = dist(b, p) / L; if (f > 0) g.ents(es, about(b, scaleM(f))); } }); k = (q.n ?? dist(b, q.p!)) / L; }
      if (!(k > 0) || !isFinite(k)) { toast(t('The factor must be greater than zero'), { kind: 'warn' }); continue; } apply(t('Scale'), es, about(b, scaleM(k)), copy); if (!copy) keep(es); return;
    }
  };
  T.mirror = async () => { const es = await ed.pickSet(t('Mirror: select objects'), can); let copy = true, a: P | null = null; for (;;) { const r = await ed.point(a ? t('Second point of the mirror line') : t('First point of the mirror line'), { base: a, opts: [{ id: 'copy', label: t('Keep original'), on: copy }], preview: (p, g) => { if (a && dist(a, p) > 0) { g.line(a, p); g.ents(es, mirrorM(a, p)); } } }); if (r.k) { copy = !copy; continue; } if (!a) { a = r.p!; continue; } if (!dist(a, r.p!)) continue; apply(t('Mirror'), es, mirrorM(a, r.p!), copy); if (!copy) keep(es); return; } };
  T.erase = async () => { const es = await ed.pickSet(t('Erase: select objects'), can); if (ed.commit(t('Erase'), es.map(e => ({ k: 'del', id: e.id })))) toast(t('Erased {n}', { n: es.length }), { action: { label: t('Undo'), run: () => ed.undo() }, ms: 3000 }); };

  const trimming = (start: 'trim' | 'extend') => async () => {
    let mode = start, cut: Ent[] | null = null; const S = ed.scene.space;
    for (;;) {
      const r = await ed.pick(mode === 'trim' ? t('Trim: tap the part to remove') : t('Extend: tap near the end to lengthen'), { hint: cut ? t('{n} edges chosen', { n: cut.length }) : t('Every visible object works as an edge'), opts: [{ id: 'trim', label: t('Trim'), on: mode === 'trim' }, { id: 'extend', label: t('Extend'), on: mode === 'extend' }, { id: 'cut', label: t('Choose edges') }, { id: 'undo', label: t('Undo'), icon: 'undo' }], filter: e => can(e) && ['line', 'arc', 'circle', 'ellipse', 'poly', 'spline', 'ray'].includes(e.t) });
      if (r.k === 'undo') { ed.stepBack(); continue; } if (r.k === 'cut') { ed.select([]); cut = await ed.pickSet(t('Select the edges')); ed.select([]); continue; } if (r.k) { mode = r.k as typeof mode; continue; }
      const e = r.e!, box = ed.scene.worldBox(), own = ed.doc.itemBox(e.id); if (own) growBox(box, own); const E = edges(ed, cut ? cut.map(x => ed.doc.ents.get(x.id)!).filter(Boolean) : ed.doc.search(S, box));
      ed.attempt(() => { ed.commit(mode === 'trim' ? t('Trim') : t('Extend'), mode === 'trim' ? replaceOps(e, trimEnt(e, E, r.p!)) : [{ k: 'set', id: e.id, e: extendEnt(e, E, r.p!) }]); });
    }
  };
  T.trim = trimming('trim'); T.extend = trimming('extend');
  T.offset = async () => {
    let d: number = ed.defs.offset ?? await askNum(ed, t('Offset'), t('Distance'), unitOf(ed.doc.units)?.id === 'm' ? 0.1 : 100, { len: true, min: 1e-9 }), thru = false; ed.saveDefs({ offset: d });
    for (;;) {
      const r = await ed.pick(t('Offset: pick an object'), { opts: [{ id: 'd', label: t('Distance {n}', { n: +d.toPrecision(7) }) }, { id: 'thru', label: t('Through a point'), on: thru }], filter: e => ed.doc.shown(e) && ['line', 'arc', 'circle', 'ellipse', 'poly', 'spline', 'ray'].includes(e.t) });
      if (r.k === 'd') { ed.saveDefs({ offset: d = await askNum(ed, t('Offset'), t('Distance'), d, { len: true, min: 1e-9 }) }); thru = false; continue; } if (r.k) { thru = !thru; continue; }
      const e = r.e!, cs = curvesOf(e), D = (p: P) => thru ? Math.min(...cs.map(c => nearest(c, p).d)) : d; ed.sketch = g => g.ents([e], null, '#ae9aff'); const s = await ed.at(thru ? t('Point the copy passes through') : t('Tap the side for the copy'), { snap: thru, ortho: false, preview: (p, g) => g.ents(offsetEnt(e, D(p), p)) }); ed.sketch = null; ed.attempt(() => { ed.commit(t('Offset'), offsetEnt(e, D(s), s).map(x => ({ k: 'add', e: { ...x, id: newId() } }))); });
    }
  };
  /** Which corner of a polyline lies between two picks on neighbouring segments? */
  const cornerOf = (e: Ent & { t: 'poly' }, p: P, q: P): number => { const cs = curvesOf(e), at = (x: P) => cs.reduce((m, c, i) => nearest(c, x).d < nearest(cs[m], x).d ? i : m, 0), a = at(p), b = at(q), n = cs.length; if (b === a + 1) return b; if (a === b + 1) return a; if (e.closed && Math.abs(a - b) === n - 1) return 0; throw new EditError('Pick two neighbouring sides of the polyline'); };
  const corners = (kind: 'fillet' | 'chamfer') => async () => {
    const F = kind === 'fillet', name = F ? t('Fillet') : t('Chamfer'); let r1: number = ed.defs[F ? 'filR' : 'chA'] ?? 0, r2: number = ed.defs.chB ?? r1; const types = F ? ['line', 'arc', 'poly'] : ['line', 'poly']; const opts = (): Opt[] => F ? [{ id: 'r', label: t('Radius {n}', { n: +r1.toPrecision(7) }) }, { id: 'all', label: t('Whole polyline') }] : [{ id: 'r', label: t('Distances {a} × {b}', { a: +r1.toPrecision(7), b: +r2.toPrecision(7) }) }, { id: 'all', label: t('Whole polyline') }];
    const ask = async () => { r1 = await askNum(ed, name, F ? t('Radius') : t('First distance'), r1, { len: true, min: 0 }); if (F) ed.saveDefs({ filR: r1 }); else { r2 = await askNum(ed, name, t('Second distance'), r2 || r1, { len: true, min: 0 }); ed.saveDefs({ chA: r1, chB: r2 }); } };
    if (ed.defs[F ? 'filR' : 'chA'] === undefined) await ask();
    for (;;) {
      const a = await ed.pick(F ? t('Fillet: pick the first line') : t('Chamfer: pick the first line'), { opts: opts(), filter: e => can(e) && types.includes(e.t) }); if (a.k === 'r') { await ask(); continue; }
      if (a.k === 'all') { const p = await ed.pick(t('Pick a polyline'), { filter: e => can(e) && e.t === 'poly' }); ed.attempt(() => { ed.commit(name, [{ k: 'set', id: p.e!.id, e: polyCorners(p.e as any, r1, kind) }]); }); continue; }
      const e1 = a.e!; ed.sketch = g => g.ents([e1], null, '#ae9aff'); const b = await ed.pick(t('Pick the second line'), { opts: opts(), filter: e => can(e) && types.includes(e.t) }); ed.sketch = null; if (b.k === 'r') { await ask(); continue; } if (!b.e) continue; const e2 = b.e;
      ed.attempt(() => { if (e1.id === e2.id) { if (e1.t !== 'poly') throw new EditError('Pick two different objects, or use a polyline corner'); if (!r1) throw new EditError('Set a size greater than zero for a polyline corner'); if (!F && r1 !== r2) throw new EditError('A polyline corner needs two equal distances'); ed.commit(name, [{ k: 'set', id: e1.id, e: polyCorners(e1, r1, kind, cornerOf(e1, a.p!, b.p!)) }]); return; } const f = F ? filletEnts(e1, a.p!, e2, b.p!, r1) : chamferEnts(e1, a.p!, e2, b.p!, r1, r2), x = 'arc' in f ? f.arc : f.line; ed.commit(name, [{ k: 'set', id: e1.id, e: f.a }, { k: 'set', id: e2.id, e: f.b }, ...(x ? [{ k: 'add', e: x } as Op] : [])]); });
    }
  };
  T.fillet = corners('fillet'); T.chamfer = corners('chamfer');
  T.explode = async () => { const es = await ed.pickSet(t('Explode: select blocks, polylines or dimensions'), can); ed.attempt(() => { const ops: Op[] = []; let bad = 0, why: unknown; for (const e of es) try { const p = explode(e, ed.doc); ops.push({ k: 'del', id: e.id }, ...p.map(x => ({ k: 'add', e: { ...x, id: newId(), space: e.space } } as Op))); } catch (x) { if (!(x instanceof EditError)) throw x; bad++; why = x; } if (!ops.length) throw why; if (ed.commit(t('Explode'), ops)) { ed.select([]); toast(bad ? t('Exploded {n}. {m} could not be exploded.', { n: es.length - bad, m: bad }) : t('Exploded {n}', { n: es.length }), { ms: 2600 }); } }); };

  // ---------------------------------------------------------------- properties
  T.props = async () => { const es = ed.sel.size ? ed.selected() : [(await ed.pick(t('Properties: pick an object'))).e!]; openProps(ed, es.map(e => e.id)); };

  // ---------------------------------------------------------------- clipboard
  T.clipcopy = async () => {
    const all = await ed.pickSet(t('Copy to clipboard: select objects')), es = all.filter(e => canTransform(e) && e.t !== 'viewport' && !(e.t === 'insert' && e.xref)); if (!es.length) throw new EditError('These objects cannot be copied to another drawing'); const blocks = new Map<string, BlockD>(), names = new Set<string>(), lts = new Set<string>();
    const walk = (e: Ent) => { names.add(e.layer); lts.add(e.lt); if (e.t === 'insert' || (e.t === 'dim' && e.block)) { const b = ed.doc.block(e.block); if (b && !blocks.has(b.name)) { blocks.set(b.name, b); b.ents.forEach(walk); } } }; es.forEach(walk); const B = boxEnts(ed, es); const layers = [...names].map(n => ed.doc.layer(n)); layers.forEach(l => lts.add(l.lt));
    await store.setKv('clip', { units: ed.doc.units, name: ed.meta.name, at: Date.now(), ents: es.map(clone), blocks: [...blocks.values()].map(clone), layers, ltypes: [...lts].map(n => ed.doc.ltypes.get(n.toLowerCase())).filter(Boolean), base: [B.minX, B.minY] } as Clip); toast(all.length > es.length ? t('Copied {n} objects. {m} cannot be copied. Use Paste here or in another drawing.', { n: es.length, m: all.length - es.length }) : t('Copied {n} objects. Use Paste here or in another drawing.', { n: es.length }), { ms: 3500 });
  };
  T.paste = async () => {
    const c = await store.kv<Clip | null>('clip', null); if (!c) throw new EditError('The clipboard is empty. Select objects and choose Copy to clipboard first'); const a = unitOf(c.units), b = unitOf(ed.doc.units), ratio = a && b ? a.m / b.m : 1; let conv = ratio !== 1; const pl = plan(ed, c), B = c.ents.reduce((r, e) => { const q = ed.doc.boxOf(e); if (q) growBox(r, q); return r; }, emptyBox());
    const M = (p: P): Mat => about2(p, c.base, conv ? ratio : 1);
    for (;;) {
      const r = await ed.point(t('Paste: tap the position'), { hint: ratio !== 1 ? (conv ? t('Converted from {a} to {b}', { a: a!.id, b: b!.id }) : t('Kept as raw numbers, not converted')) : t('From {name}', { name: c.name }), opts: [{ id: 'same', label: t('Same coordinates') }, ...(ratio !== 1 ? [{ id: 'conv', label: t('Convert units'), on: conv }] : [])], preview: (p, g) => { const m = M(p); g.ents(c.ents, m); if (validBox(B)) g.poly(([[B.minX, B.minY], [B.maxX, B.minY], [B.maxX, B.maxY], [B.minX, B.maxY]] as P[]).map(q => [m[0] * q[0] + m[4], m[3] * q[1] + m[5]]), true, { dash: [4, 4], width: 1 }); } });
      if (r.k === 'conv') { conv = !conv; continue; } const m = r.k === 'same' ? (conv ? scaleM(ratio) : translate(0, 0)) : M(r.p!);
      ed.attempt(() => { const ents = c.ents.map(e => { const n = transformEnt(e, m); n.id = newId(); n.space = ed.scene.space; return pl.fix(n); }); if (ed.commit(t('Paste'), [...pl.ops, ...ents.map(e => ({ k: 'add', e } as Op))])) { ed.select(ents.map(e => ed.doc.ents.get(e.id)!)); toast([t('Pasted {n} objects', { n: ents.length }), ...pl.notes].join('\n'), { ms: pl.notes.length ? 6000 : 1800 }); } }); return;
    }
  };
}
const about2 = (p: P, base: P, k: number): Mat => [k, 0, 0, k, p[0] - base[0] * k, p[1] - base[1] * k];
/** Tables the target drawing needs before the pasted objects fit in. Same-name blocks with other contents get a new name. */
export function plan(ed: Editor, c: Clip): { ops: Op[]; fix(e: Ent): Ent; notes: string[] } {
  const ops: Op[] = [], notes: string[] = [], ren = new Map<string, string>(), sig = (b: BlockD) => JSON.stringify([b.base, b.ents.map(e => ({ ...e, id: '' }))]); let styles = false;
  for (const l of c.ltypes) if (!ed.doc.ltypes.has(l.name.toLowerCase())) ops.push({ k: 'lt+', lt: l }); for (const l of c.layers) if (!ed.doc.layers.has(l.name.toLowerCase())) ops.push({ k: 'layer+', l: { ...l, on: true, frozen: false, locked: false } });
  const fresh: BlockD[] = []; for (const b of c.blocks) { if (b.anon && b.name.startsWith('*D')) continue; const has = ed.doc.block(b.name); if (!has) { fresh.push(b); continue; } if (sig(has) === sig(b)) continue; let i = 2; while (ed.doc.block(`${b.name}-${i}`)) i++; ren.set(b.name.toLowerCase(), `${b.name.replace(/^\*/, '')}-${i}`); fresh.push(b); notes.push(t('Block {name} already exists with other contents and was pasted as {new}', { name: b.name, new: `${b.name}-${i}` })); }
  const fix = (e: Ent): Ent => { if (e.t === 'insert') return { ...e, block: ren.get(e.block.toLowerCase()) ?? e.block }; if (e.t === 'dim') return { ...e, block: '', style: ed.doc.dimStyle(e.style) ? e.style : ed.doc.cur.dimStyle || 'Standard' }; if ((e.t === 'text' || e.t === 'mtext') && !ed.doc.style(e.style)) { styles = true; return { ...e, style: ed.doc.cur.style || 'Standard' }; } return e; };
  // inner blocks first, so every reference resolves when it is added
  const done = new Set<string>(), add = (b: BlockD) => { if (done.has(b.name)) return; done.add(b.name); for (const e of b.ents) if (e.t === 'insert') { const q = fresh.find(x => x.name.toLowerCase() === e.block.toLowerCase()); if (q) add(q); } ops.push({ k: 'block+', b: { ...b, name: ren.get(b.name.toLowerCase()) ?? b.name, ents: b.ents.map(e => ({ ...fix(e), id: newId() })) } }); }; fresh.forEach(add); c.ents.forEach(fix); if (styles) notes.push(t('Some text styles do not exist here. The current text style is used instead.')); return { ops, fix, notes };
}

/** Editable property sheet for one or many entities. */
export function openProps(ed: Editor, ids: string[]) {
  const body = h('div', { class: 'ed-list' }), ro = ed.viewOnly, get = () => ids.map(i => ed.doc.ents.get(i)!).filter(Boolean);
  const put = (label: string, f: (e: any) => Partial<any> | null) => { ed.commit(label, get().flatMap(e => { const p = f(e); return p ? [{ k: 'set', id: e.id, e: { ...e, ...p } } as Op] : []; })); draw(); };
  const row = (label: string, val: string | Node, edit?: () => void) => h('div', { class: 'ed-item' }, edit && !ro ? h('button', { class: 'ed-item-main', type: 'button', on: { click: edit } }, label) : h('span', { class: 'ed-item-main' }, label), h('span', { class: 'ed-val' }, val));
  const same = (f: (e: any) => any) => { const es = get(), v = f(es[0]); return es.every(e => f(e) === v) ? v : null; }, many = () => t('Various');
  const n = (label: string, v: number, set: (v: number) => void, len = true, min?: number) => row(label, num(v, 6), () => { askNum(ed, label, label, v, { len, min }).then(set, () => {}); });
  const draw = () => {
    const es = get(), e = es[0]; if (!e) { s.close(); return; } const one = es.length === 1, R: Node[] = [], F = ed.fmt; R.push(row(t('Type'), one ? ed.typeName(e) : t('{n} objects', { n: es.length })));
    R.push(row(t('Layer'), h('bdi', null, same(x => x.layer) ?? many()), async () => { const l = await choose({ title: t('Layer'), items: [...ed.doc.layers.values()].sort((a, b) => a.name.localeCompare(b.name)).map(x => ({ id: x.name, label: x.name, note: x.locked ? t('Locked') : undefined, on: x.name === e.layer })) }); if (l) put(t('Change layer'), x => x.layer === l ? null : { layer: l }); }));
    const c = same(x => x.color); R.push(row(t('Color'), c === null ? many() : h('span', { class: 'ed-row' }, h('i', { style: { display: 'inline-block', width: '18px', height: '18px', borderRadius: '4px', background: swatchCss(c === 256 ? ed.doc.layer(e.layer).color : c) } }), c === 256 ? t('By layer') : c === 0 ? t('By block') : colorName(c)), async () => { const v = await pickColor(c ?? 256); if (v !== null) put(t('Change color'), () => ({ color: v })); }));
    const by = (s: string) => /^bylayer$/i.test(s) ? t('By layer') : /^byblock$/i.test(s) ? t('By block') : s, lt = same(x => x.lt); R.push(row(t('Line style'), lt === null ? many() : by(lt), async () => { const v = await choose({ title: t('Line style'), items: ['ByLayer', 'ByBlock', 'Continuous', ...[...ed.doc.ltypes.values()].map(x => x.name).filter(x => !/^(bylayer|byblock|continuous)$/i.test(x)), ...Object.keys(EXTRA_LT).filter(x => !ed.doc.ltypes.has(x.toLowerCase()))].map(id => ({ id, label: id === 'ByLayer' ? t('By layer') : id === 'ByBlock' ? t('By block') : id, on: id === same(x => x.lt) })) }); if (v) { if (EXTRA_LT[v] && !ed.doc.ltypes.has(v.toLowerCase())) ed.commit(t('Line style'), [{ k: 'lt+', lt: scaledLt(ed, v) }]); put(t('Change line style'), () => ({ lt: v })); } }));
    R.push(row(t('Line style scale'), String(same(x => x.lts) ?? many()), () => { askNum(ed, t('Line style scale'), t('Scale'), same(x => x.lts) ?? 1, { min: 1e-9 }).then(v => put(t('Line style scale'), () => ({ lts: v })), () => {}); }));
    const lw = (v: number) => v === -1 ? t('By layer') : v === -2 ? t('By block') : v === -3 ? t('Default') : (v / 100).toFixed(2) + ' mm', w = same(x => x.lw); R.push(row(t('Line weight'), w === null ? many() : lw(w), async () => { const v = await choose({ title: t('Line weight'), items: LWS.map(x => ({ id: String(x), label: lw(x), on: x === w })) }); if (v) put(t('Line weight'), () => ({ lw: +v })); }));
    if (one && !e.locked) geometry(e, R); if (one) { const cs = ['text', 'mtext', 'insert', 'hatch', 'dim', 'other', 'viewport', 'image', 'mesh'].includes(e.t) ? [] : curvesOf(e), L = cs.reduce((a, k) => a + curveLen(k), 0); if (L > 0 && e.t !== 'ray') R.push(row(e.t === 'poly' && e.closed || e.t === 'circle' ? t('Perimeter') : t('Length'), fmtLen(L, F))); const A = e.t === 'circle' ? Math.PI * e.r * e.r : e.t === 'poly' && e.closed ? Math.abs(loopArea(e.pts)) : e.t === 'hatch' ? Math.abs(e.paths.reduce((a, p, i) => a + Math.abs(loopArea(p.pts)) * (i ? -1 : 1), 0)) : 0; if (A) R.push(row(t('Area'), fmtArea(A, F))); }
    if (es.some(x => x.locked || x.t === 'other')) R.push(h('p', { class: 'note' }, t('Some of these objects are preserved from the file and allow only limited edits.'))); body.replaceChildren(...R);
  };
  const geometry = (e: Ent, R: Node[]) => {
    const S = t('Change properties'), id = (p: any) => put(S, () => p), pt = (label: string, p: number[]) => row(label, `${num(p[0], 4)}, ${num(p[1], 4)}`), deg = (label: string, k: string, v: number) => n(label, v * 180 / Math.PI, x => id({ [k]: x * Math.PI / 180 }), false);
    switch (e.t) {
      case 'line': R.push(pt(t('Start'), e.a), pt(t('End'), e.b), row(t('Angle'), num(((ang(xy(e.a), xy(e.b)) * 180 / Math.PI) + 360) % 360, 3) + '°')); break;
      case 'circle': case 'arc': R.push(pt(t('Center'), e.c), n(t('Radius'), e.r, v => id({ r: v }), true, 1e-9)); break; case 'point': R.push(pt(t('Position'), e.p)); break;
      case 'poly': R.push(row(t('Points'), String(e.pts.length)), row(t('Closed'), e.closed ? t('Yes') : t('No'), () => id({ closed: !e.closed })), n(t('Width'), e.width, v => id({ width: v }), true, 0)); break;
      case 'text': case 'mtext': case 'mleader': R.push(row(t('Text'), h('bdi', null, e.t === 'text' ? e.s : mtextPlain(e.s)), async () => { const v = await askText(t('Text'), t('Text'), e.t === 'text' ? e.s : mtextPlain(e.s), e.t !== 'text').catch(() => null); if (v !== null) id({ s: e.t === 'text' ? v.replace(/\n/g, ' ') : mtextEscape(v) }); }), n(t('Height'), e.height, v => id({ height: v }), true, 1e-9), deg(t('Rotation'), 'rot', e.rot)); if (e.t !== 'text' && /\\[A-Za-z]|[{}]/.test(e.s)) R.push(h('p', { class: 'note' }, t('Editing this text removes its inner formatting.'))); break;
      case 'insert': R.push(row(t('Block'), h('bdi', null, e.block)), pt(t('Position'), e.p), row(t('Scale'), [e.sx, e.sy].map(v => num(v, 4)).join(' × ')), deg(t('Rotation'), 'rot', e.rot), ...e.attribs.map((a, i) => row(a.tag, h('bdi', null, a.text.s), async () => { const v = await promptBox({ title: a.tag, label: t('Value'), value: a.text.s }); if (v !== null) id({ attribs: e.attribs.map((x, j) => j === i ? { ...x, text: { ...x.text, s: v } } : x) }); }))); break;
      case 'dim': R.push(row(t('Text'), e.text || t('Measured value'), async () => { const v = await promptBox({ title: t('Dimension text'), label: t('Leave empty for the measured value. <> stands for it.'), value: e.text }); if (v !== null) id({ text: v, block: '' }); }), n(t('Text height'), e.th, v => id({ th: v, arrow: v * 0.9, block: '' }), true, 1e-9), n(t('Decimals'), Math.max(0, e.prec), v => id({ prec: Math.min(8, Math.round(v)), block: '' }), false, 0)); break;
      case 'hatch': R.push(row(t('Pattern'), e.solid ? t('Solid') : e.pattern), row(t('Scale'), num(e.scale, 4))); break;
      case 'other': R.push(row(t('Kind'), e.kind), row(t('Note'), e.note)); break;
    }
  };
  const s = sheet({ title: t('Properties'), body }); draw(); void sub; void boxOf;
}
/** Common line styles that a drawing may lack, in millimeters. */
export const EXTRA_LT: Record<string, { d: string; dashes: number[] }> = { DASHED: { d: 'Dashed __ __ __', dashes: [12.7, -6.35] }, HIDDEN: { d: 'Hidden _ _ _', dashes: [6.35, -3.175] }, CENTER: { d: 'Center ____ _ ____', dashes: [31.75, -6.35, 6.35, -6.35] }, DASHDOT: { d: 'Dash dot __ . __', dashes: [12.7, -6.35, 0, -6.35] }, DOT: { d: 'Dot . . . .', dashes: [0, -6.35] }, PHANTOM: { d: 'Phantom ____ _ _ ____', dashes: [31.75, -6.35, 6.35, -6.35, 6.35, -6.35] } };
export const scaledLt = (ed: Editor, name: string): LTypeD => { const k = ed.doc.units === 1 || ed.doc.units === 2 || (!ed.doc.units && ed.doc.data.measurement === 0) ? 1 / 25.4 : 1; return { name, desc: EXTRA_LT[name].d, dashes: EXTRA_LT[name].dashes.map(v => +(v * k).toFixed(6)) }; };
