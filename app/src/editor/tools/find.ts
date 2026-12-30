/** Search tools: text, repeated graphics, block library and counts. */
import type { Ent, InsertE, Op } from '../../contracts';
import { P, Box, boxOf, translate } from '../../core/geom';
import { EditError, baseOf, clone, newId, transformEnt } from '../../core/edit';
import { entText } from '../../core/shapes';
import { findLike, Match } from '../../core/match';
import { toLatin } from '../../core/style';
import { t } from '../../lib/i18n';
import { platform } from '../../lib/platform';
import { btn, h, promptBox, segmented, sheet, toast, toggle } from '../../ui/kit';
import { Editor, Opt } from '../editor';
import { G } from '../gfx';
import { viewMat } from '../render';
import { askNum } from './common';

/** Text cells that could be read as formulas are quoted. */
export const csv = (rows: (string | number)[][]) => '\ufeff' + rows.map(r => r.map(c => { if (typeof c === 'number') return String(c); const s = /^[=+\-@\t\r]/.test(c) ? "'" + c : c; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';
/** Ignores case, Arabic diacritics and letter variants, so searches match what people type. */
export const fold = (s: string) => toLatin(s).normalize('NFKC').toLowerCase().replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/[ىی]/g, 'ي').replace(/ک/g, 'ك').replace(/ة/g, 'ه');

export function setupFind(ed: Editor) {
  const T = ed.tools; let hits: Box[] = [];
  ed.overs.push({ paint: g => { for (const b of hits) { const p = 5 * g.unit; g.poly([[b.minX - p, b.minY - p], [b.maxX + p, b.minY - p], [b.maxX + p, b.maxY + p], [b.minX - p, b.maxY + p]], true, { color: '#f0b44c', width: 2 }); } } });
  const mark = (b: Box[]) => { hits = b; ed.paintSoon(); };

  T['find-text'] = () => {
    interface Hit { text: string; note: string; box: Box; space: string; id?: string } let last: Hit[] = [];
    const q = h('input', { class: 'input', type: 'search', placeholder: t('Text to find'), 'aria-label': t('Text to find') }) as HTMLInputElement, list = h('div', { class: 'ed-list' }), sum = h('p', { class: 'note', role: 'status' });
    const search = () => {
      const f = fold(q.value.trim()); last = []; list.replaceChildren(); if (!f) { sum.textContent = t('Searches drawing text, block attributes, dimensions and your annotations in every layout.'); return; }
      for (const e of ed.doc.ents.values()) { const s = e.t === 'dim' ? e.text : e.t === 'insert' ? [e.attribs.map(a => a.text.s).join(' '), inner(e.block)].join(' ') : entText(e); if (!s || !fold(s).includes(f)) continue; const box = ed.doc.itemBox(e.id) ?? ed.doc.boxOf(e); if (box) last.push({ text: s.replace(/\s+/g, ' ').trim(), note: `${ed.typeName(e)} · ${e.layer}${ed.doc.shown(e) ? '' : ' · ' + t('Hidden')}`, box, space: e.space, id: e.id }); }
      for (const m of ed.markups) if (m.text && fold(m.text).includes(f) && m.pts.length) last.push({ text: m.text, note: t('Annotation'), box: boxOf(m.pts), space: m.space });
      sum.textContent = last.length ? t('{n} found', { n: last.length }) : t('Nothing found'); list.replaceChildren(...last.slice(0, 300).map(x => h('div', { class: 'ed-item' }, h('button', { class: 'ed-item-main', type: 'button', on: { click: () => { s.close(); ed.setSpace(x.space); const e = x.id && ed.doc.ents.get(x.id); if (e && ed.doc.shown(e)) ed.select([e]); else mark([x.box]); ed.show(x.box); if (last.length > 1) next(last, last.indexOf(x)); } } }, h('bdi', null, x.text.slice(0, 140)), h('small', null, `${x.space === 'Model' ? t('Model') : x.space} · ${x.note}`)))));
    };
    const s = sheet({ title: t('Find text'), body: h('div', { class: 'ed-form' }, q, sum, list) }); let tm = 0; q.oninput = () => { clearTimeout(tm); tm = window.setTimeout(search, 160); }; search(); mark([]); setTimeout(() => q.focus(), 60);
    const next = (all: Hit[], i: number) => stepper(all.length, i, k => { const x = all[k]; ed.setSpace(x.space); const e = x.id && ed.doc.ents.get(x.id); if (e && ed.doc.shown(e)) ed.select([e]); else { ed.select([]); mark([x.box]); } ed.show(x.box); });
  };
  /** Text drawn inside a block definition. */
  const cache = new Map<string, string>(), inner = (name: string, d = 0): string => { const k = name.toLowerCase(), c = cache.get(k); if (c !== undefined) return c; cache.set(k, ''); const s = d > 8 ? '' : (ed.doc.block(name)?.ents ?? []).map(e => e.t === 'insert' ? inner(e.block, d + 1) : e.t === 'text' && e.attTag ? '' : entText(e)).filter(Boolean).join(' '); cache.set(k, s); return s; };
  /** Previous and next through results, using the command bar. */
  const stepper = async (n: number, i: number, go: (i: number) => void) => { T['~step'] = async () => { try { for (;;) { const r = await ed.box(t('Result {i} of {n}', { i: i + 1, n }), { opts: [{ id: 'prev', label: t('Previous') }, { id: 'next', label: t('Next') }] }); if (r.k) { i = (i + (r.k === 'next' ? 1 : n - 1)) % n; go(i); } else if (r.box) ed.zoomBox(r.box, 0); } } finally { mark([]); } }; await ed.run('~step'); };

  T['find-like'] = async () => {
    const src = await ed.pickSet(t('Find similar: select a sample graphic')); let turned = true, layer = false, res: Match[] = []; if (src.length > 200) throw new EditError('Choose a smaller sample, up to 200 objects');
    const sum = h('p', { class: 'note', role: 'status' }), list = h('div', { class: 'ed-list' }), go = () => {
      const pool = ed.doc.spaceEnts(ed.scene.space).filter(e => ed.doc.shown(e) && (!layer || src.some(s => s.layer === e.layer))), b = boxOf(src.map(e => ed.doc.itemBox(e.id)).filter(Boolean).flatMap(q => [[q!.minX, q!.minY], [q!.maxX, q!.maxY]] as P[])), size = Math.hypot(b.maxX - b.minX, b.maxY - b.minY); res = findLike(src, pool, turned, Math.max(size * 0.002, 1e-7)); mark(res.map(m => m.box));
      sum.textContent = res.length > 1 ? t('{n} places match, counting the sample', { n: res.length }) : t('No other place matches this sample'); list.replaceChildren(...res.slice(0, 200).map((m, i) => h('div', { class: 'ed-item' }, h('button', { class: 'ed-item-main', type: 'button', on: { click: () => { s.close(); pickM(i); stepper(res.length, i, pickM); } } }, t('Match {n}', { n: i + 1 }), h('small', null, `${((m.box.minX + m.box.maxX) / 2).toFixed(1)}, ${((m.box.minY + m.box.maxY) / 2).toFixed(1)}`)))));
    }; const pickM = (i: number) => { mark(res.map(m => m.box)); ed.select(res[i].ids.map(id => ed.doc.ents.get(id)!).filter(Boolean)); ed.show(res[i].box); };
    const s = sheet({ title: t('Find similar graphics'), body: h('div', { class: 'ed-form' }, toggle(t('Also turned or mirrored'), turned, v => { turned = v; go(); }), toggle(t('Same layer only'), layer, v => { layer = v; go(); }), sum, list), actions: [btn({ label: t('Select all'), kind: 'primary', onClick: () => { s.close(); mark([]); ed.select(res.flatMap(m => m.ids).map(id => ed.doc.ents.get(id)!).filter(Boolean)); toast(t('{n} places selected', { n: res.length }), { ms: 1800 }); } })], onClose: () => { if (ed.tool !== '~step') mark([]); } }); go();
  };

  // ---------------------------------------------------------------- blocks
  const usable = () => [...ed.doc.blocks.values()].filter(b => !b.anon && !b.xref && !/^[*_]/.test(b.name) && b.ents.length).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const insertOf = (name: string, p: P, s = 1, rot = 0): InsertE => ({ ...ed.newBase(), t: 'insert', block: name, p: [p[0], p[1], 0], sx: s, sy: s, sz: s, rot, cols: 1, rows: 1, dx: 0, dy: 0, attribs: [] });
  const thumb = (name: string) => { const c = h('canvas', { width: '208', height: '156' }) as HTMLCanvasElement, x = c.getContext('2d')!, o = ed.scene.opts; x.fillStyle = o.bg; x.fillRect(0, 0, 208, 156); const b = ed.doc.blockBox(name), base = ed.doc.block(name)!.base; if (b) { const s = Math.min(180 / ((b.maxX - b.minX) || 1e-9), 130 / ((b.maxY - b.minY) || 1e-9)), g = new G(x, viewMat({ x: (b.minX + b.maxX) / 2 - base[0], y: (b.minY + b.maxY) / 2 - base[1], s }, 208, 156), 1, ed.doc, o, 208, 156); try { g.ents([insertOf(name, [0, 0])], null, null, 40); } catch { /* an odd block still lists by name */ } } return c; };
  T['blk-insert'] = async () => {
    const chosen = ed.sel.size ? ed.selected() : []; const name = await new Promise<string | null>(res => {
      let out: string | null = null; const grid = h('div', { class: 'ed-blocks' }), q = h('input', { class: 'input', type: 'search', placeholder: t('Search blocks'), 'aria-label': t('Search blocks') }) as HTMLInputElement, draw = () => { const f = fold(q.value.trim()), bs = usable().filter(b => fold(b.name).includes(f)); grid.replaceChildren(...bs.slice(0, 120).map(b => h('button', { type: 'button', class: 'ed-block', on: { click: () => { out = b.name; s.close(); } } }, thumb(b.name), h('bdi', null, b.name), h('small', null, t('Objects: {n}', { n: b.ents.length }))))); if (!bs.length) grid.replaceChildren(h('p', { class: 'note' }, ed.doc.blocks.size ? t('No block matches') : t('This drawing has no blocks. Select objects and choose Make block to create one.'))); };
      q.oninput = draw; const s = sheet({ title: t('Insert block'), wide: true, onClose: () => res(out), body: h('div', { class: 'ed-form' }, q, grid), actions: [btn({ icon: 'plus', label: t('Make block'), onClick: () => { out = '\u0001'; s.close(); } })] }); draw();
    });
    if (!name) return; if (name === '\u0001') return makeBlock(chosen); let s = 1, rot = 0; const def = ed.doc.block(name)!, tags = def.ents.filter(e => e.t === 'text' && e.attTag) as (Ent & { t: 'text' })[];
    for (;;) {
      const opts: Opt[] = [{ id: 's', label: t('Scale {n}', { n: s }) }, { id: 'r', label: t('Rotation {n}°', { n: rot }) }], r = await ed.point(t('Insert {name}: tap the position', { name }), { opts, preview: (p, g) => g.ents([insertOf(name, p, s, rot * Math.PI / 180)]) }); if (r.k === 's') { const v = await askNum(ed, t('Block scale'), t('Scale'), s); if (v) s = v; continue; } if (r.k === 'r') { rot = await askNum(ed, t('Rotation'), t('Angle in degrees'), rot); continue; }
      const e = insertOf(name, r.p!, s, rot * Math.PI / 180); let stop = false; for (const a of tags) { const v = await promptBox({ title: name, label: a.attTag!, value: a.s }); if (v === null) { stop = true; break; } const k = clone(a); k.id = newId(); k.s = v; k.space = e.space; delete k.attTag; const m = translate(-def.base[0], -def.base[1]), c = Math.cos(e.rot) * s, n = Math.sin(e.rot) * s; e.attribs.push({ tag: a.attTag!, text: transformEnt(transformEnt(k, m), [c, n, -n, c, e.p[0], e.p[1]]) as any }); } if (!stop) ed.addEnts(t('Insert block'), [e]);
    }
  };
  const makeBlock = async (es: Ent[]) => {
    if (!es.length) es = await ed.pickSet(t('Make block: select objects'), e => ed.doc.editable(e)); if (es.some(e => e.t === 'other' || e.t === 'viewport')) throw new EditError('Preserved objects and viewports cannot go into a block'); const p = await ed.at(t('Insertion point of the block')); let v = '';
    for (;;) { const r = await promptBox({ title: t('Make block'), label: t('Name'), value: v || t('Block {n}', { n: usable().length + 1 }) }); if (r === null) return; v = r.trim(); if (!v || /[<>/\\":;?*|=`]/.test(v)) toast(t('Type a name without < > / \\ " : ; ? * | = `'), { kind: 'warn' }); else if (ed.doc.block(v)) toast(t('That name is already used. Choose another.'), { kind: 'warn' }); else break; }
    const ref = insertOf(v, p), ops: Op[] = [{ k: 'block+', b: { name: v, base: [p[0], p[1], 0], anon: false, xref: null, desc: '', ents: es.map(e => ({ ...clone(e), ...baseOf(e), space: 'Model' } as Ent)) } }, ...es.map(e => ({ k: 'del', id: e.id } as Op)), { k: 'add', e: { ...ref, layer: es[0].layer, color: 256, lt: 'ByLayer', lw: -1 } }]; if (ed.commit(t('Make block'), ops)) { ed.select([]); toast(t('Block {name} was made from {n} objects', { name: v, n: es.length }), { ms: 2200 }); }
  };

  T['blk-count'] = () => {
    let nested = false; const list = h('div', { class: 'ed-list' }), sum = h('p', { class: 'note', role: 'status' }); const count = () => {
      const m = new Map<string, { n: number; ids: string[]; layers: Set<string> }>(), add = (name: string, k: number, id: string | null, layer: string) => { if (/^\*/.test(name) && !ed.doc.block(name)) return; const a = m.get(name) ?? { n: 0, ids: [], layers: new Set<string>() }; a.n += k; if (id) a.ids.push(id); a.layers.add(layer); m.set(name, a); }, inside = (name: string, k: number, d: number) => { if (d > 12) return; for (const e of ed.doc.block(name)?.ents ?? []) if (e.t === 'insert') { const c = k * Math.max(1, e.cols) * Math.max(1, e.rows); add(e.block, c, null, e.layer); inside(e.block, c, d + 1); } };
      for (const e of ed.doc.spaceEnts(ed.scene.space)) if (e.t === 'insert' && ed.doc.shown(e)) { const c = Math.max(1, e.cols) * Math.max(1, e.rows); add(e.block, c, e.id, e.layer); if (nested) inside(e.block, c, 1); } return [...m].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));
    };
    const draw = () => { const r = count(); sum.textContent = r.length ? t('{n} blocks of {m} kinds on visible layers', { n: r.reduce((a, x) => a + x[1].n, 0), m: r.length }) : t('No blocks on visible layers here'); list.replaceChildren(...r.map(([name, x]) => h('div', { class: 'ed-item' }, h('button', { class: 'ed-item-main', type: 'button', on: { click: () => { if (!x.ids.length) { toast(t('This block appears only inside other blocks'), { ms: 2000 }); return; } s.close(); ed.select(x.ids.map(i => ed.doc.ents.get(i)!)); ed.show(x.ids.map(i => ed.doc.itemBox(i)!).filter(Boolean).reduce((a, b) => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }))); } } }, h('bdi', null, name), h('small', null, [...x.layers].slice(0, 4).join(', '))), h('span', { class: 'ed-val' }, h('strong', null, String(x.n)))))); };
    const s = sheet({ title: t('Count blocks'), body: h('div', { class: 'ed-form' }, segmented([{ id: 'top', label: t('Placed') }, { id: 'all', label: t('Including nested') }], 'top', v => { nested = v === 'all'; draw(); }), sum, list), actions: [btn({ icon: 'download', label: t('Export CSV'), onClick: async () => { const rows = count(); await platform.save(`${ed.meta.name.replace(/\.\w+$/, '')}-blocks.csv`, 'text/csv', new TextEncoder().encode(csv([[t('Block'), t('Count'), t('Layers')], ...rows.map(([n, x]) => [n, x.n, [...x.layers].join('; ')])]))); } })] }); draw();
  };
}
