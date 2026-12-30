/** Compare revision: match this drawing with another by rounded geometry and show what differs. */
import type { Ent, FileMeta, V3 } from '../../contracts';
import { P, Mat, Box, compose, translate, emptyBox, growBox, boxHit, at } from '../../core/geom';
import { worldCurves } from '../../core/shapes';
import { createCadClient } from '../../cad/client';
import { store } from '../../lib/store';
import { platform } from '../../lib/platform';
import { t, onLang } from '../../lib/i18n';
import { btn, busy, choose, h, toast } from '../../ui/kit';
import { Editor, cssFont, measureText } from '../editor';
import { Doc } from '../doc';
import { Painter } from '../render';
import { dialog } from './print';

const ADDED = '#2ee6c2', REMOVED = '#ff6b6b', SAME = '#6b7290';

const hash = (s: string) => { let n = 2166136261; for (let i = 0; i < s.length; i++) n = Math.imul(n ^ s.charCodeAt(i), 16777619); return (n >>> 0).toString(36) + '.' + s.length; };

/** Geometry signature without ids, layers or colors. `step` is the rounding grid; dx, dy shift the entity first. */
export function signer(doc: Doc, step: number) {
  const blocks = new Map<string, string>();
  const n = (v: number) => Math.round(v / step) || 0, a = (v: number) => Math.round(v * 1e6) || 0;
  const block = (name: string): string => {
    const k = name.toLowerCase(); let s = blocks.get(k); if (s !== undefined) return s;
    blocks.set(k, ''); s = hash((doc.block(name)?.ents ?? []).map(e => sig(e)).sort().join(';')); blocks.set(k, s); return s;
  };
  function sig(e: Ent, dx = 0, dy = 0): string {
    const p = (v: V3 | number[]) => [n(v[0] + dx), n(v[1] + dy), n(v[2] ?? 0)], v = (q: V3) => q.map(n), pts = (l: number[][]) => l.map(q => [n(q[0] + dx), n(q[1] + dy), a(q[2] ?? 0)]);
    let g: unknown[];
    switch (e.t) {
      case 'line': g = [p(e.a), p(e.b)].sort(); break;
      case 'point': g = [p(e.p)]; break;
      case 'circle': g = [p(e.c), n(e.r)]; break;
      case 'arc': g = [p(e.c), n(e.r), a(e.a0), a(e.a1)]; break;
      case 'ellipse': g = [p(e.c), v(e.maj), a(e.ratio), a(e.a0), a(e.a1)]; break;
      case 'poly': g = [pts(e.pts), e.closed, n(e.z), n(e.width)]; break;
      case 'poly3': g = [e.pts.map(p), e.closed]; break;
      case 'spline': g = [e.deg, e.ctrl.map(p), e.fit.map(p), e.weights.map(a), e.closed]; break;
      case 'text': g = [p(e.p), e.s, n(e.height), a(e.rot), e.h, e.v]; break;
      case 'mtext': g = [p(e.p), e.s, n(e.height), a(e.rot), n(e.width), e.attach]; break;
      case 'insert': g = [block(e.block), p(e.p), a(e.sx), a(e.sy), a(e.rot), e.cols, e.rows, n(e.dx), n(e.dy), e.attribs.map(x => sig(x.text, dx, dy))]; break;
      case 'hatch': g = [e.paths.map(q => pts(q.pts)), e.solid, e.pattern, a(e.scale), a(e.angle)]; break;
      case 'dim': g = [e.kind, e.pts.map(p), e.text, e.textPos && p(e.textPos)]; break;
      case 'leader': g = [e.pts.map(p)]; break;
      case 'mleader': g = [e.lines.map(l => l.map(p)), p(e.p), e.s, n(e.height)]; break;
      case 'face': g = [e.pts.map(p)]; break;
      case 'mesh': g = [Array.from(e.verts as number[], (x, i) => n(x + (i % 3 === 0 ? dx : i % 3 === 1 ? dy : 0))), e.faces]; break;
      case 'image': g = [p(e.p), v(e.u), v(e.v), n(e.w), n(e.h)]; break;
      case 'wipeout': g = [pts(e.pts)]; break;
      case 'ray': g = [p(e.p), v(e.d), e.both]; break;
      case 'viewport': g = [p(e.c), n(e.w), n(e.h), v(e.vc), n(e.vh)]; break;
      case 'other': g = [e.kind, e.box && [n(e.box[0] + dx), n(e.box[1] + dy), n(e.box[2] + dx), n(e.box[3] + dy)]]; break;
    }
    return e.t + JSON.stringify(g);
  }
  return sig;
}

export interface Diff { same: Set<string>; added: Ent[]; removed: Ent[] }
/** Model space of both drawings; `d` moves the other one onto this one. */
export function diff(cur: Doc, other: Doc, d: P): Diff {
  const b = cur.extents('Model') ?? other.extents('Model'), step = Math.max(1e-6, b ? Math.max(b.maxX - b.minX, b.maxY - b.minY) * 1e-7 : 0);
  const a = signer(cur, step), o = signer(other, step), left = new Map<string, Ent[]>();
  for (const e of other.spaceEnts('Model')) if (other.shown(e)) { const k = o(e, d[0], d[1]); const l = left.get(k); if (l) l.push(e); else left.set(k, [e]); }
  const same = new Set<string>(), added: Ent[] = [];
  for (const e of cur.spaceEnts('Model')) { if (!cur.shown(e)) continue; if (left.get(a(e))?.pop()) same.add(e.id); else added.push(e); }
  return { same, added, removed: [...left.values()].flat() };
}

export interface Region { box: Box; added: number; removed: number }
/** Groups changed objects that lie near each other. */
export function regions(items: { box: Box; removed: boolean }[]): Region[] {
  if (!items.length) return [];
  const all = emptyBox(); for (const i of items) growBox(all, i.box);
  const cell = Math.max(all.maxX - all.minX, all.maxY - all.minY) / 24 || 1, parent = new Map<number, number>();
  const root = (k: number): number => { let r = parent.get(k); if (r === undefined) { parent.set(k, k); return k; } while (r !== k) { k = r; r = parent.get(k)!; } return r; };
  const join = (a: number, b: number) => { parent.set(root(a), root(b)); };
  const col = (x: number) => Math.floor((x - all.minX) / cell), row = (y: number) => Math.floor((y - all.minY) / cell), key = (x: number, y: number) => x * 100 + y;
  const first = items.map(i => { const k = key(col(i.box.minX), row(i.box.minY)); for (let x = col(i.box.minX); x <= col(i.box.maxX); x++) for (let y = row(i.box.minY); y <= row(i.box.maxY); y++) { root(key(x, y)); join(key(x, y), k); } return k; });
  for (const k of parent.keys()) for (const d of [1, 100, 101, 99]) if (parent.has(k + d)) join(k, k + d);
  const out = new Map<number, Region>();
  items.forEach((i, n) => { const r = root(first[n]); let g = out.get(r); if (!g) out.set(r, g = { box: emptyBox(), added: 0, removed: 0 }); growBox(g.box, i.box); if (i.removed) g.removed++; else g.added++; });
  return [...out.values()].sort((a, b) => b.box.maxY - a.box.maxY || a.box.minX - b.box.minX);
}

/** Reads another drawing (with its saved edits) into a separate Doc; the engine is closed again at once. */
async function load(source: { meta: FileMeta } | { name: string; bytes: Uint8Array }): Promise<Doc> {
  const cad = createCadClient();
  try {
    const meta = 'meta' in source ? source.meta : null;
    const bytes = meta ? await store.bytes(meta.id) : (source as { bytes: Uint8Array }).bytes;
    const doc = new Doc(bytes ? await cad.open(bytes, meta?.name ?? (source as { name: string }).name) : await cad.blank(meta?.units || 4));
    doc.fontMap = cssFont; doc.measure = measureText;
    if (meta) { const j = await store.journal(meta.id); doc.replay(j.txs, j.head); }
    doc.index(); return doc;
  } finally { cad.dispose(); }
}

export function setupCompare(ed: Editor) {
  let state: { other: Doc; name: string; d: P; diff: Diff; show: { added: boolean; removed: boolean; same: boolean }; added: Set<string> } | null = null;
  let panel: HTMLElement | null = null, mark: Box | null = null, timer = 0, off: (() => void)[] = [];
  ed.toggled.overlay = () => !!state;

  const paintRemoved = (c: CanvasRenderingContext2D, M: Mat) => {
    const s = state; if (!s || !s.show.removed || ed.scene.space !== 'Model') return;
    const dpr = ed.scene.opts.dpr, v = ed.scene.worldBox(), vis = { minX: v.minX - s.d[0], minY: v.minY - s.d[1], maxX: v.maxX - s.d[0], maxY: v.maxY - s.d[1] };
    const p = new Painter(c, s.other, { ...ed.scene.opts, tint: undefined }, c.canvas.width, c.canvas.height), N = compose(M, translate(s.d[0], s.d[1])), dash = c.setLineDash;
    // removed objects are always dashed, so they read without color
    c.save(); c.setLineDash = () => dash.call(c, [7 * dpr, 4 * dpr]);
    for (const e of s.diff.removed) { const b = s.other.itemBox(e.id); if (b && boxHit(b, vis)) p.ent(e, N, null, 0, REMOVED); }
    p.flush(); delete (c as any).setLineDash; c.restore();
  };
  const hook = () => {
    ed.scene.opts.tint = e => !state || ed.scene.space !== 'Model' ? null : state.added.has(e.id) || !state.diff.same.has(e.id) ? (state.show.added ? ADDED : 'rgba(0,0,0,0)') : state.show.same ? SAME : 'rgba(0,0,0,0)';
    const prev = ed.scene.extra; ed.scene.extra = (c, M) => { prev?.(c, M); paintRemoved(c, M); };
  };
  const compare = () => { const s = state!; s.diff = diff(ed.doc, s.other, s.d); s.added = new Set(s.diff.added.map(e => e.id)); mark = null; render(); ed.scene.request(); };
  const changed = () => {
    const s = state!;
    return regions([...s.diff.added.map(e => ({ box: ed.doc.itemBox(e.id)!, removed: false })), ...s.diff.removed.map(e => { const b = s.other.itemBox(e.id); return { box: b && { minX: b.minX + s.d[0], minY: b.minY + s.d[1], maxX: b.maxX + s.d[0], maxY: b.maxY + s.d[1] }, removed: true }; })].filter(i => i.box) as { box: Box; removed: boolean }[]);
  };

  const key = (kind: 'added' | 'removed' | 'same', label: string, color: string) => {
    const s = state!, b = btn({ label, onClick: () => { s.show[kind] = !s.show[kind]; render(); ed.scene.request(); } });
    b.setAttribute('aria-pressed', String(s.show[kind])); b.prepend(h('i', { 'aria-hidden': 'true', style: `flex:none;width:18px;border-top:3px ${kind === 'removed' ? 'dashed' : 'solid'} ${color}` }));
    b.style.cssText = 'padding:0 8px;font-size:12.5px;gap:6px'; return b;
  };
  function render() {
    panel?.remove(); panel = null; const s = state; if (!s) return;
    const row = (...k: Node[]) => h('div', { style: 'display:flex;flex-wrap:wrap;gap:4px' }, ...k);
    const small = (label: string, onClick: () => void) => { const b = btn({ label, kind: 'ghost', onClick }); b.style.cssText = 'padding:0 10px;font-size:13px'; return b; };
    panel = h('div', { class: 'ed-compare', style: 'position:absolute;top:8px;inset-inline:8px;max-width:560px;display:grid;gap:4px;padding:6px;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-l)' },
      h('small', { style: 'color:var(--muted);overflow-wrap:anywhere;padding:0 4px' }, t('Comparing with {name}', { name: s.name })),
      row(key('added', t('Only here ({n})', { n: s.diff.added.length }), ADDED), key('removed', t('Only in other ({n})', { n: s.diff.removed.length }), REMOVED), key('same', t('Same ({n})', { n: s.diff.same.size }), SAME)),
      row(small(t('Changes'), () => { listChanges(); }), small(t('Align'), () => { ed.run('overlay-align'); }), ...(s.d[0] || s.d[1] ? [small(t('Reset alignment'), () => { s.d = [0, 0]; compare(); })] : []), small(t('End compare'), clear)));
    ed.viewEl.append(panel);
  }
  async function listChanges() {
    const rs = changed();
    if (!rs.length) { toast(t('No differences were found in the visible objects.')); return; }
    const list = h('div', { class: 'ed-list' });
    rs.slice(0, 200).forEach((r, i) => list.append(h('div', { class: 'ed-item' }, h('button', {
      type: 'button', class: 'ed-item-main', on: { click: () => { mark = r.box; ed.show(r.box); list.closest('.sheet-root')?.querySelector<HTMLButtonElement>('.sheet-head button')?.click(); } },
    }, t('Change {n}', { n: i + 1 }), h('small', null, t('{a} only here, {b} only in other', { a: r.added, b: r.removed }))))));
    await dialog(t('Changes ({n})', { n: rs.length }), list, [], t('Close'));
  }
  function clear() {
    if (!state) return;
    state = null; mark = null; clearTimeout(timer); off.forEach(f => f()); off = []; ed.scene.opts.tint = undefined; ed.overs = ed.overs.filter(o => o !== over); panel?.remove(); panel = null; ed.scene.request(); ed.paintSoon();
  }
  const over = { paint: (g: Parameters<Editor['overs'][number]['paint']>[0]) => { if (mark && ed.scene.space === 'Model') { const u = g.unit * 8; g.poly([[mark.minX - u, mark.minY - u], [mark.maxX + u, mark.minY - u], [mark.maxX + u, mark.maxY + u], [mark.minX - u, mark.maxY + u]], true, { color: '#f0b44c', width: 2, dash: [8, 5] }); } } };

  ed.tools['overlay-align'] = async () => {
    const s = state; if (!s) return;
    s.show.removed = true; render(); ed.scene.request();
    const a = await ed.at(t('Pick a point in this drawing'));
    const ends: P[] = [];
    for (const e of s.diff.removed) { if (ends.length > 20000) break; for (const c of worldCurves(e, s.other, () => true)) for (const u of [0, 1]) { const p = at(c, u); ends.push([p[0] + s.d[0], p[1] + s.d[1]]); } }
    const b = await ed.at(t('Pick the same point in the other drawing (dashed)'), { extra: ends, ortho: false });
    s.d = [s.d[0] + a[0] - b[0], s.d[1] + a[1] - b[1]]; compare();
  };

  ed.tools.overlay = async () => {
    if (state) { clear(); toast(t('Compare is off.')); return; }
    const files = (await store.list()).filter(f => f.kind === 'cad' && !f.trashed && f.id !== ed.meta.id).sort((a, b) => b.opened - a.opened);
    const id = await choose({ title: t('Compare with'), items: [{ id: 'pick', label: t('A file from this device'), icon: 'open' }, ...files.map(f => ({ id: f.id, label: f.name, icon: 'drawings' }))] });
    if (!id) return;
    let source: Parameters<typeof load>[0], name: string;
    if (id === 'pick') { const [f] = await platform.pick('', false); if (!f) return; if (!/\.(dwg|dxf)$/i.test(f.name)) { toast(t('Choose a DWG or DXF file.'), { kind: 'warn' }); return; } source = f; name = f.name; }
    else { const meta = files.find(f => f.id === id)!; source = { meta }; name = meta.name; }
    ed.setSpace('Model');
    const wait = busy(t('Comparing drawings'));
    try {
      const other = await load(source);
      if (ed.closed) return;
      state = { other, name, d: [0, 0], diff: { same: new Set(), added: [], removed: [] }, added: new Set(), show: { added: true, removed: true, same: true } };
      hook(); ed.overs.push(over);
      off = [ed.doc.on(() => { clearTimeout(timer); timer = window.setTimeout(() => state && !ed.closed && compare(), 300); }), onLang(() => queueMicrotask(() => { if (ed.closed) clear(); else if (state) { hook(); render(); } }))];
      compare();
    } catch (e) { toast(t('The other drawing could not be opened. ({reason}) Try another copy of it.', { reason: (e as Error).message }), { kind: 'error' }); }
    finally { wait.done(); }
  };
}
