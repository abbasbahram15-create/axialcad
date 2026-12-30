/**
 * Editor runtime: canvas host, gestures, precision aiming, selection, numeric entry, and the async API that tools use.
 *
 * A tool is `async (ed) => {...}`. It awaits `ed.point`, `ed.pick`, `ed.select`, `ed.stroke` or `ed.box`; when the user cancels or
 * starts another tool those promises reject with `Cancel`, which ends the tool. Drawing changes go through `ed.commit`.
 */
import type { CadClient, DocData, Ent, FileMeta, Markup, Measure, Op, Tx } from '../contracts';
import { P, Box, Mat, apply, invert, dist, add, sub, mul, unit, ang, nearest, padBox, boxHit, boxIn, boxOf, inside, flatLoop, validBox } from '../core/geom';
import { worldCurves } from '../core/shapes';
import { snap, orthoTo, niceStep, Snap, SnapSet, DEFAULT_SNAPS } from '../core/snap';
import { EditError, gripsOf, moveGrip } from '../core/edit';
import { MeasureFmt, fmtLen, fmtAng, num, parseLen, toLatin, unitOf, display } from '../core/style';
import { Doc, boxAround } from './doc';
import { Scene, View, capRatio, measureText, renderTo, resetFonts, viewMat } from './render';
import { G, C } from './gfx';
import { TRAYS, ToolDef } from './catalog';
import { store } from '../lib/store';
import { platform } from '../lib/platform';
import { t, onLang, dir } from '../lib/i18n';
import { h, icon, btn, toast, closeAll } from '../ui/kit';
import type { Nav } from '../ui/nav';

export class Cancel extends Error { constructor() { super('cancel'); } }
export interface Opt { id: string; label: string; icon?: string; on?: boolean }
export interface PointRes { p?: P; /** a single typed number, when `num` was set */ n?: number; /** option id, or 'done' */ k?: string; snap?: Snap | null }
export interface AskOpts {
  /** previous point: enables ortho, perpendicular snap, relative and distance entry */
  base?: P | null; opts?: Opt[]; /** label of the finishing button; adds { k: 'done' } */ done?: string;
  /** a lone typed number is returned as `n` instead of a distance */ num?: boolean;
  preview?: (p: P, g: G) => void; /** more snap targets, e.g. points of the object being drawn */ extra?: P[];
  snap?: boolean; ortho?: boolean; filter?: (e: Ent) => boolean; hint?: string;
}
type Mode = 'point' | 'pick' | 'select' | 'stroke' | 'box';
interface Req { mode: Mode; prompt: string; o: AskOpts; res: (v: any) => void; rej: (e: Error) => void }
export type Tool = (ed: Editor) => Promise<void> | void;
type Gesture =
  | { k: 'none' } | { k: 'pan'; w: P; moved: boolean } | { k: 'pinch'; w: P; d: number; s: number }
  | { k: 'aim'; at: P; t: number; live: boolean } | { k: 'click' } | { k: 'press'; at: P; touch: boolean; timer: number }
  | { k: 'win'; a: P; b: P } | { k: 'grip'; e: Ent; i: number; touch: boolean; at: P; moved: boolean } | { k: 'stroke'; pts: P[] };
export interface Over { paint(g: G): void; /** Return true when the tap was used. */ tap?(w: P, r: number): boolean }

/** Width of the finger-to-crosshair gap in CSS px. */
const LIFT = 74;
const SHX = '"Bahnschrift Light", "Roboto Condensed", "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", sans-serif';
const KNOWN: Record<string, string> = { arial: 'Arial', arialbd: 'Arial', ariali: 'Arial', arialn: 'Arial Narrow', times: 'Times New Roman', timesbd: 'Times New Roman', cour: 'Courier New', calibri: 'Calibri', calibrib: 'Calibri', tahoma: 'Tahoma', verdana: 'Verdana', segoeui: 'Segoe UI', trebuc: 'Trebuchet MS', georgia: 'Georgia', comic: 'Comic Sans MS' };
/** CSS font-family list for a CAD font name. */
export function cssFont(name: string): string {
  const base = name.replace(/^.*[\\/]/, ''), k = base.replace(/\.(ttf|otf|ttc|shx)$/i, ''); if (!k) return SHX;
  const own = [...document.fonts].find(f => f.family.replace(/["']/g, '').toLowerCase() === k.toLowerCase()); if (own) return `"${own.family.replace(/["']/g, '')}", ${SHX}`;
  return /\.shx$/i.test(base) || !/\.(ttf|otf|ttc)$/i.test(base) && /^(txt|simplex|romans|romand|isocp|monotxt|complex|gothic)/i.test(k) ? SHX : `"${(KNOWN[k.toLowerCase()] ?? k).replace(/"/g, '')}", ${SHX}`;
}
export const lineTools = new Set<string>();

export class Editor {
  readonly root = h('div', { class: 'ed', 'data-mode': 'idle' }); readonly scene: Scene; readonly over = h('canvas', { class: 'ed-over', tabindex: '0' }) as HTMLCanvasElement;
  private base = h('canvas', { class: 'ed-scene' }) as HTMLCanvasElement; readonly viewEl = h('div', { class: 'ed-view' });
  private cmd = h('div', { class: 'ed-cmd', hidden: true }); private tray = h('div', { class: 'ed-tray', hidden: true }); private cats = h('div', { class: 'ed-cats' }); private quick = h('div', { class: 'ed-quick' });
  private entry = h('input', { class: 'ed-entry', type: 'text', inputmode: 'none', autocomplete: 'off', spellcheck: 'false', dir: 'ltr' }) as HTMLInputElement; private padOpen = false; private undoB!: HTMLButtonElement; private redoB!: HTMLButtonElement; private saveEl = h('span', { class: 'ed-save' }); private chip = h('button', { class: 'ed-chip', type: 'button' });
  sel = new Set<string>(); prevSel: string[] = []; markups: Markup[] = []; measures: Measure[] = []; overs: Over[] = [];
  tools: Record<string, Tool> = {}; toggled: Record<string, () => boolean> = {};
  /** static graphics of the running tool */ sketch: ((g: G) => void) | null = null;
  snapOn = true; ortho = false; gridOn = false; viewOnly = false; snaps: SnapSet = { ...DEFAULT_SNAPS }; fmt: MeasureFmt; defs: Record<string, any> = {};
  private req: Req | null = null; private active: { id: string } | null = null; lastTool = ''; private winNext = false;
  private ptr = new Map<number, { q: P; type: string }>(); private ges: Gesture = { k: 'none' }; private penDown = false; private cur: { q: P; p: P; snap: Snap | null; touch: boolean } | null = null; private lock: number | null = null; private grip: { e: Ent; g: P } | null = null;
  private W = 1; private H = 1; private hist: { u(): void; r(): void }[] = []; private fut: { u(): void; r(): void }[] = []; private inHist = false; private q: Promise<void> = Promise.resolve(); private pending = 0; private saveBad = false; private off: (() => void)[] = []; private openTray: string | null = null; closed = false; private sessionStart = 0; private raf = 0;

  constructor(public host: HTMLElement, public meta: FileMeta, public doc: Doc, public cad: CadClient, public nav: Nav, public data: DocData) {
    this.scene = new Scene(this.base, doc); this.scene.onFrame = () => this.paint(); this.fmt = { units: doc.units, show: 'm', prec: 3, cal: 1 }; this.sessionStart = doc.head;
    doc.sink = { commit: (tx, at) => this.persist(() => store.appendTx(meta.id, at, tx), tx.ops), head: (n, ops) => this.persist(() => store.setHead(meta.id, n), ops) };
    this.off.push(doc.on(() => { for (const id of this.sel) if (!doc.ents.has(id)) this.sel.delete(id); this.scene.request(); this.sync(); }));
  }

  // ---------------------------------------------------------------- lifecycle
  async start() {
    const id = this.meta.id; const [prefs, view, defs, cal, marks, meas] = await Promise.all([store.kv<any>('ed.prefs', {}), store.kv<any>('view:' + id, null), store.kv<any>('defs:' + id, {}), store.kv<number>('cal:' + id, 1), store.markups(id), store.measures(id)]);
    this.defs = defs; this.markups = marks; this.measures = meas; this.snapOn = prefs.snapOn ?? true; this.ortho = !!prefs.ortho; this.gridOn = !!prefs.gridOn; this.snaps = { ...DEFAULT_SNAPS, ...prefs.snaps }; this.fmt = { units: this.doc.units, show: defs.show ?? prefs.show ?? 'm', prec: defs.prec ?? prefs.prec ?? 3, cal }; this.scene.opts.lweights = !!prefs.lweights; this.setBg(prefs.bg ?? 'midnight', false);
    this.build(); this.host.replaceChildren(this.root); this.resize(); const ro = new ResizeObserver(() => this.resize()); ro.observe(this.viewEl); const cr = new ResizeObserver(() => this.root.style.setProperty('--cmd-h', this.cmd.offsetHeight + 'px')); cr.observe(this.cmd); this.off.push(() => { ro.disconnect(); cr.disconnect(); });
    if (view && this.doc.layouts.some(l => l.name === view.space)) this.scene.space = view.space; else if (this.doc.layouts.length && !this.doc.extents('Model')) { const l = this.doc.layouts.find(x => !x.model && this.doc.extents(x.name)); if (l) this.scene.space = l.name; }
    if (view && isFinite(view.x + view.y + view.s) && view.s > 0) { this.scene.view = { x: view.x, y: view.y, s: view.s }; this.scene.request(); } else this.fit();
    const key = (e: KeyboardEvent) => this.key(e); addEventListener('keydown', key); this.off.push(() => removeEventListener('keydown', key)); const vis = () => { if (document.hidden) this.saveSession(); }; document.addEventListener('visibilitychange', vis); this.off.push(() => document.removeEventListener('visibilitychange', vis));
    this.off.push(onLang(() => this.build())); platform.onBack(() => !this.closed && this.host.isConnected && this.back()); this.sync();
  }
  /** Back closes the innermost thing first. */
  /** Closes a full-size view on top of the drawing (3D). */ modal: (() => void) | null = null;
  back(): boolean { if (this.modal) { const f = this.modal; this.modal = null; f(); return true; } if (this.openTray) { this.showTray(null); return true; } if (this.active || this.req) { this.cancel(); return true; } if (this.sel.size) { this.select([]); return true; } if (this.viewOnly) { this.setViewOnly(false); return true; } return false; }
  close() { if (this.closed) return; this.closed = true; this.cancel(); this.scene.stop(); cancelAnimationFrame(this.raf); this.off.forEach(f => f()); this.off = []; this.saveSession(true); this.q.finally(() => this.cad.dispose()); }
  private saveSession(leaving = false) {
    const v = this.scene.view, id = this.meta.id; store.setKv('view:' + id, { ...v, space: this.scene.space }).catch(() => {}); if (this.pending) this.q.catch(() => {});
    if (leaving || this.doc.head !== this.sessionStart) this.thumb().then(thumb => store.update(id, { thumb, missing: this.missing().length, units: this.doc.units, version: this.meta.version || this.data.version })).then(() => { if (leaving) this.nav.refresh(); }).catch(() => {});
    if (leaving && this.doc.head > this.sessionStart) { const txs = this.doc.txs.slice(0, this.doc.head); store.addVersion(id, t('Autosave'), true, txs).then(() => store.versions(id)).then(vs => Promise.all(vs.filter(x => x.auto).slice(10).map(x => store.removeVersion(x.id)))).catch(() => {}); }
  }
  missing(): string[] { return this.data.report.missingFonts.filter(f => { const k = f.replace(/^.*[\\/]/, '').replace(/\.\w+$/, '').toLowerCase(); return ![...document.fonts].some(x => x.family.replace(/["']/g, '').toLowerCase() === k); }); }
  async thumb(): Promise<string | null> { const b = this.doc.extents('Model') ?? this.doc.extents(this.scene.space); if (!b) return null; const c = document.createElement('canvas'); c.width = 360; c.height = 270; const space = this.doc.extents('Model') ? 'Model' : this.scene.space, s = Math.min(332 / ((b.maxX - b.minX) || 1), 242 / ((b.maxY - b.minY) || 1)); renderTo(c.getContext('2d')!, this.doc, space, viewMat({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, s }, 360, 270), 360, 270, { bg: '#0a0d18', dark: true, lweights: false, dpr: 1.3 }, b); return c.toDataURL('image/webp', 0.8); }
  private persist(save: () => Promise<void>, ops: Op[]) {
    this.pending++; this.saveState(); this.q = this.q.then(save).then(() => { this.saveBad = false; }, e => { this.saveBad = true; toast(t('This change could not be saved on the device: {reason}. Free some space, then export a copy.', { reason: e?.message || String(e) }), { kind: 'error', ms: 0 }); }).then(() => this.cad.apply(ops)).catch(e => { if (!this.closed) toast(t('The export engine did not accept a change: {reason}', { reason: e?.message || String(e) }), { kind: 'error' }); }).then(() => { this.pending--; this.saveState(); });
    this.meta.modified = Date.now(); store.update(this.meta.id, { modified: this.meta.modified }).catch(() => {});
  }
  /** Resolves when every edit so far is stored and mirrored in the CAD worker. */
  settled() { return this.q; }
  private saveState() { this.saveEl.textContent = this.saveBad ? t('Not saved') : this.pending ? t('Saving') : t('Saved on device'); this.saveEl.dataset.bad = String(this.saveBad); }
  savePrefs() { store.setKv('ed.prefs', { snapOn: this.snapOn, ortho: this.ortho, gridOn: this.gridOn, snaps: this.snaps, show: this.fmt.show, prec: this.fmt.prec, lweights: this.scene.opts.lweights, bg: this.defs.bg ?? this.bg }).catch(() => {}); }
  saveDefs(p: Record<string, any> = {}) { Object.assign(this.defs, p); store.setKv('defs:' + this.meta.id, this.defs).catch(() => {}); }
  bg = 'midnight'; setBg(id: string, draw = true) { this.bg = id; const o = this.scene.opts; o.bg = id === 'paper' ? '#ffffff' : id === 'black' ? '#000000' : '#0a0d18'; o.dark = id !== 'paper'; this.root.dataset.bg = id; if (draw) this.scene.request(); }

  // ---------------------------------------------------------------- shell
  private build() {
    this.undoB = btn({ icon: 'undo', title: t('Undo'), kind: 'ghost', onClick: () => this.undo() }); this.redoB = btn({ icon: 'redo', title: t('Redo'), kind: 'ghost', onClick: () => this.redo() });
    const title = h('button', { class: 'ed-title', type: 'button', title: t('File info'), on: { click: () => this.run('info') } }, h('bdi', { class: 'ed-name' }, this.meta.name), this.saveEl);
    const top = h('header', { class: 'ed-top' }, btn({ icon: 'back', title: t('Back to library'), kind: 'ghost', onClick: () => this.nav.back() }), title, this.undoB, this.redoB, btn({ icon: 'layer', title: t('All layers'), kind: 'ghost', onClick: () => this.run('ly-list') }));
    this.cats.replaceChildren(...TRAYS.map(x => { const b = btn({ icon: x.icon, label: t(x.label), kind: 'tool', onClick: () => this.showTray(this.openTray === x.id ? null : x.id) }); b.dataset.tray = x.id; b.setAttribute('aria-expanded', 'false'); return b; })); this.cats.setAttribute('role', 'toolbar'); this.cats.setAttribute('aria-label', t('Tool groups'));
    const q = (id: string, ic: string, label: string, f: () => void) => { const b = btn({ icon: ic, title: label, kind: 'tool', onClick: f }); b.dataset.q = id; return b; };
    const sn = q('snap', 'snap', t('Object snap'), () => { this.snapOn = !this.snapOn; this.savePrefs(); this.sync(); toast(this.snapOn ? t('Object snap on') : t('Object snap off'), { ms: 1200 }); });
    this.quick.replaceChildren(q('fit', 'fit', t('Fit'), () => this.fit()), sn, q('ortho', 'ortho', t('Ortho'), () => { this.ortho = !this.ortho; this.savePrefs(); this.sync(); toast(this.ortho ? t('Ortho on') : t('Ortho off'), { ms: 1200 }); }), q('grid', 'gridsnap', t('Grid'), () => { this.gridOn = !this.gridOn; this.savePrefs(); this.scene.request(); this.sync(); toast(this.gridOn ? t('Grid on') : t('Grid off'), { ms: 1200 }); }));
    this.chip.onclick = () => this.run('layouts'); this.viewEl.replaceChildren(this.base, this.over, this.quick, this.chip, this.tray, this.cmd); this.root.replaceChildren(top, this.viewEl, this.cats);
    const o = this.over; o.setAttribute('aria-label', t('Drawing canvas')); o.onpointerdown = e => this.down(e); o.onpointermove = e => this.move(e); o.onpointerup = e => this.up(e); o.onpointercancel = e => this.up(e, true); o.onpointerleave = () => { if (this.cur && !this.cur.touch && !this.ptr.size) { this.cur = null; this.paintSoon(); } }; o.oncontextmenu = e => e.preventDefault(); o.ontouchend = e => { if (e.cancelable) e.preventDefault(); }; // no late click on a sheet that opens under the finger
    o.onwheel = e => { e.preventDefault(); const r = o.getBoundingClientRect(); this.zoomAt([e.clientX - r.left, e.clientY - r.top], Math.exp(-(e.deltaMode ? e.deltaY * 30 : e.deltaY) * (e.ctrlKey ? 0.01 : 0.0016))); };
    this.entry.setAttribute('aria-label', t('Exact value')); this.entry.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.submit(); } else if (e.key === 'Escape') { e.stopPropagation(); this.entry.value = ''; this.togglePad(false); this.over.focus({ preventScroll: true }); } };
    this.scene.extra = (c, M) => { if (this.gridOn) this.drawGrid(c, M); }; this.showTray(this.openTray); this.sync(); this.saveState();
  }
  setViewOnly(on: boolean) { this.viewOnly = on; if (on) { this.cancel(); this.select([]); } this.showTray(null); this.sync(); toast(on ? t('View only: editing tools are hidden') : t('Editing is on'), { ms: 1800 }); }
  private showTray(id: string | null) {
    this.openTray = id; const d = TRAYS.find(x => x.id === id); this.tray.hidden = !d; for (const b of this.cats.children as any) { const on = b.dataset.tray === id; b.classList.toggle('active', on); b.setAttribute('aria-expanded', String(on)); } if (!d) return;
    const list = d.tools.filter((x: ToolDef) => !(this.viewOnly && x.edit)); this.tray.setAttribute('role', 'group'); this.tray.setAttribute('aria-label', t(d.label));
    this.tray.replaceChildren(h('div', { class: 'ed-tray-head' }, h('strong', null, t(d.label)), btn({ icon: 'chev-down', title: t('Collapse'), kind: 'ghost', onClick: () => this.showTray(null) })), list.length ? h('div', { class: 'ed-tools' }, ...list.map(x => { const b = btn({ icon: x.icon, label: t(x.label), kind: 'tool', onClick: () => { this.showTray(null); this.run(x.id); } }); b.dataset.tool = x.id; if (this.toggled[x.id]) b.setAttribute('aria-pressed', String(this.toggled[x.id]())); return b; })) : h('p', { class: 'note' }, t('Editing tools are hidden in view-only mode.')));
  }
  /** Refresh every control that mirrors state. */
  sync() {
    this.fmt.units = this.doc.units; if (!this.undoB) return; this.undoB.disabled = !(this.hist.length || this.doc.head) || this.viewOnly; this.redoB.disabled = !(this.fut.length || this.doc.head < this.doc.txs.length) || this.viewOnly;
    for (const b of this.quick.children as any) { const v = { snap: this.snapOn, ortho: this.ortho, grid: this.gridOn, fit: null }[b.dataset.q as string]; if (v !== null) b.setAttribute('aria-pressed', String(!!v)); }
    const d = display(this.fmt); this.chip.replaceChildren(h('bdi', null, this.scene.space === 'Model' ? t('Model') : this.scene.space), h('span', null, (unitOf(this.doc.units)?.id ?? t('No units')) + (this.fmt.cal !== 1 ? ' · ' + t('calibrated') : '')), ...(this.viewOnly ? [icon('viewonly', 16)] : [])); void d; this.root.dataset.mode = this.req?.mode ?? 'idle'; this.bar(); this.paintSoon();
  }

  // ---------------------------------------------------------------- command bar
  private bar() {
    const r = this.req, c = this.cmd; const chips = (os: Opt[]) => h('div', { class: 'ed-chips' }, ...os.map(o => { const b = btn({ icon: o.icon, label: o.label, onClick: () => this.answer(o.id) }); b.dataset.opt = o.id; if (o.on !== undefined) b.setAttribute('aria-pressed', String(o.on)); return b; }));
    if (r) {
      const typed = r.mode === 'point'; const kids: Node[] = [h('div', { class: 'ed-row' }, btn({ icon: 'close', title: t('Cancel'), kind: 'ghost', onClick: () => this.cancel() }), h('div', { class: 'ed-prompt', role: 'status' }, r.prompt, r.o.hint ? h('small', null, r.o.hint) : null, this.lock !== null ? h('small', null, t('Distance {d}: aim the direction', { d: num(this.lock, 6) })) : null),
        ...(typed ? [btn({ icon: 'keyboard', title: t('Type a value'), kind: 'ghost', onClick: () => this.togglePad() })] : []), ...(r.o.done || r.mode === 'select' ? [btn({ icon: 'check', label: r.mode === 'select' ? `${t('Done')} ${this.sel.size || ''}`.trim() : r.o.done!, kind: 'primary', onClick: () => this.answer('done') })] : []))];
      const os = [...(r.o.opts ?? []), ...(r.mode === 'select' ? [{ id: '~win', label: t('Window'), icon: 'window', on: this.winNext }, { id: '~all', label: t('All') }, ...(this.prevSel.length ? [{ id: '~prev', label: t('Previous') }] : [])] : [])]; if (os.length) kids.push(chips(os));
      if (typed && this.padOpen) kids.push(this.pad()); c.hidden = false; const keep = document.activeElement === this.entry; c.replaceChildren(...kids); if (keep || this.padOpen && typed) this.entry.focus({ preventScroll: true });
    } else if (this.sel.size && !this.active) {
      const A = (id: string, label: string, ic = id) => { const b = btn({ icon: ic, label: t(label), kind: 'tool', onClick: () => this.run(id) }); b.dataset.act = id; return b; };
      c.hidden = false; c.replaceChildren(h('div', { class: 'ed-row' }, btn({ icon: 'close', title: t('Clear selection'), kind: 'ghost', onClick: () => this.select([]) }), h('div', { class: 'ed-prompt', role: 'status' }, this.selText()), btn({ icon: 'window', title: t('Window'), kind: 'ghost', onClick: () => { this.winNext = true; toast(t('Drag a window. Left to right takes whole objects, right to left also takes crossed ones.'), { ms: 3000 }); } })),
        h('div', { class: 'ed-acts' }, ...(this.viewOnly ? [] : [A('move', 'Move'), A('copy', 'Copy'), A('rotate', 'Rotate'), A('scale', 'Scale'), A('mirror', 'Mirror'), A('erase', 'Erase')]), A('props', 'Properties'), A('ms-entity', 'Measure', 'measure'), A('ly-hide', 'Hide layer'), A('ly-isolate', 'Isolate layer'), A('clipcopy', 'Copy to clipboard'), A('find-like', 'Find similar graphics')));
    } else { c.hidden = true; c.replaceChildren(); }
    this.root.classList.toggle('has-cmd', !c.hidden); this.root.classList.toggle('has-pad', !!r && r.mode === 'point' && this.padOpen);
  }
  typeName(e: Ent): string { return t(({ line: 'Line', point: 'Point', circle: 'Circle', arc: 'Arc', ellipse: 'Ellipse', poly: 'Polyline', poly3: '3D polyline', spline: 'Spline', text: 'Text', mtext: 'Text', insert: 'Block', hatch: 'Hatch', dim: 'Dimension', leader: 'Leader', mleader: 'Multileader', face: 'Face', mesh: 'Mesh', image: 'Image', wipeout: 'Wipeout', ray: 'Construction line', viewport: 'Viewport', other: 'Preserved object' } as Record<string, string>)[e.t]); }
  private selText() { const es = this.selected(); return es.length === 1 ? `${this.typeName(es[0])}${es[0].t === 'insert' ? ' · ' + es[0].block : ''} · ${es[0].layer}` : t('{n} selected', { n: this.sel.size }); }
  private togglePad(on = !this.padOpen) { this.padOpen = on; this.bar(); }
  private pad() {
    const k = (s: string, f: () => void, cls = '') => h('button', { type: 'button', class: 'btn ' + cls, on: { pointerdown: (e: Event) => e.preventDefault(), click: () => { f(); this.entry.focus({ preventScroll: true }); } } }, s), ins = (s: string) => () => { const e = this.entry, a = e.selectionStart ?? e.value.length, b = e.selectionEnd ?? a; e.setRangeText(s, a, b, 'end'); }; const u = unitOf(this.doc.units)?.id ?? '';
    return h('div', { class: 'ed-pad', dir: 'ltr' }, h('div', { class: 'ed-entry-row' }, this.entry, h('span', { class: 'ed-unit' }, u), k('⌫', () => { const e = this.entry, a = e.selectionStart ?? 0, b = e.selectionEnd ?? a; if (a !== b) e.setRangeText('', a, b, 'end'); else if (a > 0) e.setRangeText('', a - 1, a, 'end'); }, 'pad-del')),
      h('div', { class: 'ed-keys' }, ...['1', '2', '3', '@', '4', '5', '6', '<', '7', '8', '9', ',', '-', '0', '.'].map(s => k(s, ins(s)))), h('button', { type: 'button', class: 'btn btn-primary pad-ok', on: { click: () => this.submit() } }, t('Enter')),
      h('small', { class: 'ed-pad-help', dir: dir() }, this.req?.o.num ? t('Type a value, or x,y for a point') : this.req?.o.base ? t('Distance, @dx,dy, distance<angle, or x,y') : t('Type x,y')));
  }
  /** Typed coordinates, distances and values. */
  submit() {
    const s = toLatin(this.entry.value).trim(), r = this.req; if (!r || r.mode !== 'point') return; if (!s) { if (r.o.done) this.answer('done'); return; } const u = this.doc.units, b = r.o.base ?? null, bad = (m: string) => { toast(m, { kind: 'warn' }); this.entry.select(); }; const ok = (v: PointRes) => { this.entry.value = ''; this.finish(v); };
    if (s.includes('<')) { const m = s.replace(/^@/, '').split('<'), d = parseLen(m[0], u), a = parseFloat(m[1]); if (d === null || !isFinite(a)) return bad(t('Use distance<angle, for example 5000<45')); const o = b ?? [0, 0] as P; return ok({ p: add(o as P, [d * Math.cos(a * Math.PI / 180), d * Math.sin(a * Math.PI / 180)]) }); }
    if (s.includes(',')) { const rel = s.startsWith('@'), m = s.replace(/^@/, '').split(',').map(x => parseLen(x, u)); if (m.length < 2 || m.slice(0, 2).some(x => x === null)) return bad(t('Use x,y, for example 3000,4000')); const q: P = [m[0]!, m[1]!]; if (rel && !b) return bad(t('A relative value needs a first point')); return ok({ p: rel ? add(b!, q) : q }); }
    const n = parseLen(s, u); if (n === null) return bad(t('Type a number, x,y, @dx,dy or distance<angle')); if (r.o.num) return ok({ n }); if (!b) return bad(t('Use x,y, for example 3000,4000'));
    if (this.cur && !this.cur.touch && dist(this.cur.p, b) > 0) return ok({ p: add(b, mul(unit(sub(this.cur.p, b)), n)) }); this.lock = n; this.entry.value = ''; this.togglePad(false);
  }

  // ---------------------------------------------------------------- tool API
  private ask<T>(mode: Mode, prompt: string, o: AskOpts): Promise<T> { if (this.req) { const r = this.req; this.req = null; r.rej(new Cancel()); } this.lock = null; if (o.snap === false && !o.num) this.padOpen = false; return new Promise<T>((res, rej) => { this.req = { mode, prompt, o, res, rej }; if (this.cur?.touch) this.cur = null; else if (this.cur && mode === 'point') this.cur = this.resolve(this.cur.q, false); this.sync(); }); }
  private finish(v: any) { const r = this.req; if (!r) return; this.req = null; this.lock = null; if (this.cur?.touch) this.cur = null; r.res(v); queueMicrotask(() => queueMicrotask(() => { if (!this.req) this.sync(); })); }
  point(prompt: string, o: AskOpts = {}): Promise<PointRes> { return this.ask('point', prompt, o); }
  /** Like `point`, but finishing or an option also cancels: always a real point. */
  async at(prompt: string, o: AskOpts = {}): Promise<P> { const r = await this.point(prompt, o); if (!r.p) throw new Cancel(); return r.p; }
  /** One entity under the finger. */
  pick(prompt: string, o: AskOpts = {}): Promise<{ e?: Ent; p?: P; k?: string }> { return this.ask('pick', prompt, o); }
  /** Uses the current selection when there is one, otherwise asks for one. */
  async pickSet(prompt: string, filter?: (e: Ent) => boolean): Promise<Ent[]> {
    let es = this.selected().filter(e => !filter || filter(e)); while (!es.length) { await this.ask<any>('select', prompt, { filter }); es = this.selected().filter(e => !filter || filter(e)); if (!es.length) toast(t('Select at least one object'), { kind: 'warn' }); } this.prevSel = es.map(e => e.id); return es;
  }
  stroke(prompt: string, o: AskOpts = {}): Promise<{ pts?: P[]; k?: string }> { return this.ask('stroke', prompt, o); }
  box(prompt: string, o: AskOpts = {}): Promise<{ box?: Box; k?: string }> { return this.ask('box', prompt, o); }
  private answer(id: string) { const r = this.req; if (!r) return; if (id === '~win') { this.winNext = !this.winNext; this.sync(); return; } if (id === '~all') { this.select(this.doc.spaceEnts(this.scene.space).filter(e => this.doc.editable(e) && (!r.o.filter || r.o.filter(e)))); return; } if (id === '~prev') { this.select(this.prevSel.map(i => this.doc.ents.get(i)!).filter(Boolean)); return; } if (r.mode === 'point' && id === 'done' && this.entry.value.trim() && this.padOpen) { this.submit(); return; } this.finish({ k: id }); }
  async run(id: string) {
    const f = this.tools[id]; if (!f) { toast(t('This tool is not available.'), { kind: 'warn' }); return; } this.cancel(); if (!this.toggled[id]) closeAll(); const me = this.active = { id }; if (!/^(fit|layouts|save|info|history|undo)$/.test(id)) this.lastTool = id; this.sync();
    try { await f(this); } catch (e) { if (!(e instanceof Cancel)) this.fail(e); } finally { if (this.active === me) { this.active = null; this.sketch = null; this.req = null; this.padOpen = false; this.sync(); } }
  }
  get tool() { return this.active?.id ?? null; }
  cancel() { this.active = null; this.padOpen = false; this.sketch = null; this.winNext = false; this.entry.value = ''; this.lock = null; const r = this.req; this.req = null; r?.rej(new Cancel()); this.sync(); }
  /** Shows what went wrong in words; returns false so tools can `continue`. */
  fail(e: unknown): false { const m = (e as Error)?.message || String(e); if (e instanceof Cancel) throw e; if (m.startsWith('LOCKED:')) toast(t('Layer {name} is locked. Unlock it to edit.', { name: m.slice(7) }), { kind: 'warn' }); else toast(e instanceof EditError ? t(m) : m, { kind: e instanceof EditError ? 'warn' : 'error' }); if (!(e instanceof EditError) && !m.startsWith('LOCKED:')) console.error(e); return false; }
  attempt(f: () => void): boolean { try { f(); return true; } catch (e) { return this.fail(e); } }
  commit(label: string, ops: Op[]): boolean { if (this.viewOnly) { toast(t('View only is on. Turn it off to edit.'), { kind: 'warn' }); return false; } return this.attempt(() => { if (this.doc.commit(label, ops)) this.act(() => this.doc.undo(), () => this.doc.redo()); }); }
  addEnts(label: string, es: Ent[]) { const l = es.find(e => this.doc.layer(e.layer).locked); if (l) return this.fail(new Error('LOCKED:' + l.layer)); if (es.length && !this.doc.shown(es[0])) toast(t('The current layer is hidden, so the new object will not show.'), { kind: 'warn' }); return this.commit(label, es.map(e => ({ k: 'add', e }))); }
  /** Registers an undo step for changes outside the drawing itself (markups, measurements). */
  act(u: () => void, r: () => void) { if (this.inHist) return; this.hist.push({ u, r }); this.fut = []; this.sync(); }
  undo() { if (this.active || this.req) this.cancel(); this.step(this.hist, this.fut, 'u', () => this.doc.undo()); }
  redo() { if (this.active || this.req) this.cancel(); this.step(this.fut, this.hist, 'r', () => this.doc.redo()); }
  /** Undo inside a running tool, without ending it. */
  stepBack() { this.step(this.hist, this.fut, 'u', () => this.doc.undo()); }
  private step(a: { u(): void; r(): void }[], b: { u(): void; r(): void }[], k: 'u' | 'r', rest: () => unknown) { this.inHist = true; try { const x = a.pop(); if (x) { x[k](); b.push(x); } else rest(); } finally { this.inHist = false; } this.sync(); }
  /** Properties for a new entity on the current layer and space. */
  newBase() { return this.doc.base({ space: this.scene.space }); }

  // ---------------------------------------------------------------- selection
  selected(): Ent[] { const r: Ent[] = []; for (const id of this.sel) { const e = this.doc.ents.get(id); if (e) r.push(e); } return r; }
  select(es: Ent[]) { this.sel = new Set(es.map(e => e.id)); this.sync(); }
  hit(w: P, r: number, filter?: (e: Ent) => boolean): Ent | null {
    let best: Ent | null = null, bd = Infinity; const B = boxAround(w, r), keep = (q: Box) => boxHit(q, B);
    for (const e of this.doc.search(this.scene.space, B)) {
      if (!this.doc.shown(e) || (filter && !filter(e))) continue; let d = Infinity; if (e.t === 'point') d = dist(e.p, w); else for (const c of worldCurves(e, this.doc, keep)) d = Math.min(d, nearest(c, w).d);
      if (d > r) { const b = this.doc.itemBox(e.id)!; const small = (b.maxX - b.minX) * (b.maxY - b.minY) < (r * 14) ** 2; if (['text', 'mtext', 'mleader', 'dim', 'image', 'wipeout', 'face', 'mesh', 'other'].includes(e.t) || (e.t === 'insert' && small)) d = r * 0.9; else if (e.t === 'hatch' && e.paths.reduce((n, p) => n + (inside(w, flatLoop(p.pts, true, r / 4)) ? 1 : 0), 0) % 2) d = r * 0.97; else continue; }
      if (d < bd - 1e-12 || (Math.abs(d - bd) < 1e-12 && this.doc.ord.get(e.id)! > this.doc.ord.get(best!.id)!)) { bd = d; best = e; }
    }
    return bd <= r ? best : null;
  }
  private inWindow(a: P, b: P, filter?: (e: Ent) => boolean): Ent[] { const p = this.world(a), q = this.world(b), B = boxOf([p, q]), whole = b[0] >= a[0]; return this.doc.search(this.scene.space, B).filter(e => this.doc.shown(e) && (!filter || filter(e)) && (boxIn(B, this.doc.itemBox(e.id)!) || (!whole && (worldCurves(e, this.doc, k => boxHit(k, B)).some(c => { for (let i = 0; i <= 24; i++) { const s = nearest(c, [B.minX + (B.maxX - B.minX) * (i % 5) / 4, B.minY + (B.maxY - B.minY) * Math.floor(i / 5) / 4]).p; if (s[0] >= B.minX && s[0] <= B.maxX && s[1] >= B.minY && s[1] <= B.maxY) return true; } return false; }) || ['text', 'mtext', 'hatch'].includes(e.t))))); }

  // ---------------------------------------------------------------- view
  get view(): View { return this.scene.view; }
  world(q: P): P { const v = this.view; return [v.x + (q[0] - this.W / 2) / v.s, v.y - (q[1] - this.H / 2) / v.s]; }
  screen(p: P): P { const v = this.view; return [this.W / 2 + (p[0] - v.x) * v.s, this.H / 2 - (p[1] - v.y) * v.s]; }
  get size(): [number, number] { return [this.W, this.H]; }
  private resize() { const r = this.viewEl.getBoundingClientRect(); if (!r.width || !r.height) return; this.W = r.width; this.H = r.height; const d = Math.min(3, devicePixelRatio || 1); this.scene.resize(r.width, r.height, d); this.over.width = this.scene.canvas.width; this.over.height = this.scene.canvas.height; this.scene.request(); }
  zoomBox(b: Box, pad = 0.06) {
    // keep the drawing clear of the quick buttons (a row in portrait, a column on wide screens) and of an open command bar
    const wide = innerWidth >= 700, side = wide ? 62 : 0, foot = (wide ? 0 : 62) + (this.cmd.hidden ? 0 : this.cmd.offsetHeight);
    const w = Math.max(b.maxX - b.minX, 1e-6), hh = Math.max(b.maxY - b.minY, 1e-6), s = Math.min(Math.max(this.W - side, 80) / w, Math.max(this.H - foot, 80) / hh) * (1 - pad * 2), k = isFinite(s) && s > 0 ? s : 1;
    this.scene.view = { x: (b.minX + b.maxX) / 2 + (document.documentElement.dir === 'rtl' ? -side : side) / 2 / k, y: (b.minY + b.maxY) / 2 - foot / 2 / k, s: isFinite(s) && s > 0 ? Math.min(s, 1e7) : 1 }; this.scene.request(); }
  fit() { const l = this.doc.layouts.find(x => x.name === this.scene.space); const e = this.doc.extents(this.scene.space); let b = e; if (l && !l.model && l.paper[0] > 0) { const p = { minX: 0, minY: 0, maxX: l.paper[0], maxY: l.paper[1] }; b = e ? { minX: Math.min(0, e.minX), minY: Math.min(0, e.minY), maxX: Math.max(p.maxX, e.maxX), maxY: Math.max(p.maxY, e.maxY) } : p; } if (validBox(b)) this.zoomBox(b.maxX - b.minX + b.maxY - b.minY > 0 ? b : padBox(b, 1)); else { const m = unitOf(this.doc.units)?.m ?? 0.001; this.zoomBox({ minX: 0, minY: 0, maxX: 10 / m, maxY: 10 / m }); } }
  /** Bring an entity or point into view without zooming out. */
  show(b: Box) { const w = b.maxX - b.minX, hh = b.maxY - b.minY, d = Math.max(w, hh, 24 / this.view.s); this.zoomBox(padBox(b, d * 1.2)); }
  setSpace(name: string) { if (name === this.scene.space) return; this.cancel(); this.select([]); this.scene.space = name; this.scene.resize(this.W, this.H, this.scene.opts.dpr); this.fit(); this.sync(); }
  private zoomAt(q: P, k: number) { const w = this.world(q), v = this.view, s = Math.min(1e7, Math.max(1e-9, v.s * k)); this.scene.view = { s, x: w[0] - (q[0] - this.W / 2) / s, y: w[1] + (q[1] - this.H / 2) / s }; this.scene.request(true); }
  gridStep() { return niceStep(14 / this.view.s); }
  private drawGrid(c: CanvasRenderingContext2D, M: Mat) { const g = this.gridStep(), I = invert(M), a = apply(I, [0, c.canvas.height]), b = apply(I, [c.canvas.width, 0]); c.save(); c.globalCompositeOperation = 'destination-over'; c.restore(); c.save(); c.globalAlpha = this.scene.opts.dark ? 0.16 : 0.22; c.setLineDash([]); for (const [st, w] of [[g, 0.5], [g * 5, 1]] as const) { c.strokeStyle = '#98a0c0'; c.lineWidth = w * this.scene.opts.dpr; c.beginPath(); for (let x = Math.ceil(a[0] / st) * st; x <= b[0]; x += st) { const p = apply(M, [x, 0])[0]; c.moveTo(p, 0); c.lineTo(p, c.canvas.height); } for (let y = Math.ceil(a[1] / st) * st; y <= b[1]; y += st) { const p = apply(M, [0, y])[1]; c.moveTo(0, p); c.lineTo(c.canvas.width, p); } c.stroke(); } c.restore(); }

  // ---------------------------------------------------------------- pointer input
  private loc(e: PointerEvent): P { const r = this.over.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  private resolve(q: P, touch: boolean, skip?: Set<string>, base = this.req?.o.base ?? null) {
    const w = this.world(q), o = this.req?.o ?? {}, r = (touch ? 22 : 13) / this.view.s; let s: Snap | null = null;
    if (this.snapOn && o.snap !== false) { s = snap(this.doc.curvesNear(this.scene.space, boxAround(w, r)), w, r, this.snaps, base, skip); for (const x of o.extra ?? []) { const d = dist(x, w); if (d <= r && (!s || d < dist(s.p, w))) s = { kind: 'end', p: x }; } }
    let p = s ? s.p : this.ortho && base && o.ortho !== false ? orthoTo(base, w) : w; if (!s && this.gridOn) { const g = this.gridStep(); p = this.ortho && base ? add(base, mul(unit(sub(p, base)), Math.round(dist(p, base) / g) * g)) : [Math.round(w[0] / g) * g, Math.round(w[1] / g) * g]; }
    if (this.lock !== null && base && dist(p, base) > 0) { p = add(base, mul(unit(sub(p, base)), this.lock)); s = null; } return { q, p, snap: s, touch };
  }
  private touches() { let n = 0; for (const p of this.ptr.values()) if (p.type === 'touch') n++; return n; }
  private drop() { if (this.ges.k === 'press') clearTimeout(this.ges.timer); if (this.cur?.touch) this.cur = null; this.grip = null; this.ges = { k: 'none' }; }
  private down(e: PointerEvent) {
    e.preventDefault(); this.over.focus({ preventScroll: true }); const touch = e.pointerType === 'touch', q = this.loc(e); if (touch && this.penDown) return; if (e.pointerType === 'pen') this.penDown = true; try { this.over.setPointerCapture(e.pointerId); } catch { /* synthetic events */ } this.ptr.set(e.pointerId, { q, type: e.pointerType }); if (this.openTray) this.showTray(null);
    if (this.touches() === 2) { this.drop(); const [a, b] = [...this.ptr.values()].map(x => x.q); this.ges = { k: 'pinch', w: this.world([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), d: Math.max(8, dist(a, b)), s: this.view.s }; this.paintSoon(); return; } if (this.ptr.size > 1) return;
    if (!touch && (e.button === 1 || e.button === 2)) { this.ges = { k: 'pan', w: this.world(q), moved: false }; return; } const r = this.req;
    if (r?.mode === 'point') { if (touch) this.ges = { k: 'aim', at: q, t: performance.now(), live: false }; else { this.cur = this.resolve(q, false); this.ges = { k: 'click' }; this.paintSoon(); } if (touch) { const g = this.ges; setTimeout(() => { if (this.ges === g && g.k === 'aim' && !g.live) { g.live = true; this.aim(this.ptr.get(e.pointerId)?.q ?? q); } }, 170); } return; }
    if (r?.mode === 'stroke') { this.ges = { k: 'stroke', pts: [this.world(q)] }; return; } if (r?.mode === 'box' || this.winNext) { this.ges = { k: 'win', a: q, b: q }; return; }
    if (!r && !this.active && !this.viewOnly && this.sel.size && this.sel.size <= 40) { const R = touch ? 24 : 10; let best: { e: Ent; i: number } | null = null, bd = R; for (const x of this.selected()) if (this.doc.editable(x) && !x.locked) gripsOf(x).forEach((g, i) => { const d = dist(this.screen(g), q); if (d < bd) { bd = d; best = { e: x, i }; } }); if (best) { this.ges = { k: 'grip', ...(best as { e: Ent; i: number }), touch, at: q, moved: false }; return; } }
    const g: Gesture = { k: 'press', at: q, touch, timer: 0 }; g.timer = window.setTimeout(() => { if (this.ges === g && (touch || e.pointerType === 'pen') && (!r || r.mode === 'select')) { this.ges = { k: 'win', a: q, b: q }; navigator.vibrate?.(12); this.paintSoon(); } }, 420); this.ges = g;
  }
  private aim(q: P) { this.cur = this.resolve([q[0], q[1] - LIFT], true); this.paintSoon(); }
  private move(e: PointerEvent) {
    const q = this.loc(e), known = this.ptr.get(e.pointerId); if (!known) { if (e.pointerType !== 'touch' && this.req?.mode === 'point') { this.cur = this.resolve(q, false); this.paintSoon(); } return; } known.q = q; const g = this.ges;
    switch (g.k) {
      case 'pinch': { const [a, b] = [...this.ptr.values()].map(x => x.q); if (!b) return; const c: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], s = Math.min(1e7, Math.max(1e-9, g.s * dist(a, b) / g.d)); this.scene.view = { s, x: g.w[0] - (c[0] - this.W / 2) / s, y: g.w[1] + (c[1] - this.H / 2) / s }; this.scene.request(true); break; }
      case 'pan': { const s = this.view.s; g.moved = true; this.scene.view = { s, x: g.w[0] - (q[0] - this.W / 2) / s, y: g.w[1] + (q[1] - this.H / 2) / s }; this.scene.request(true); break; }
      case 'aim': if (!g.live && dist(q, g.at) > 9) g.live = true; if (g.live) this.aim(q); break;
      case 'click': this.cur = this.resolve(q, false); this.paintSoon(); break;
      case 'press': if (dist(q, g.at) > (g.touch ? 9 : 4)) { clearTimeout(g.timer); this.ges = g.touch ? { k: 'pan', w: this.world(g.at), moved: true } : { k: 'win', a: g.at, b: q }; if (this.ges.k === 'pan') this.move(e); else this.paintSoon(); } break;
      case 'win': g.b = q; this.paintSoon(); break;
      case 'stroke': { const evs = (e as any).getCoalescedEvents?.() ?? [e]; for (const x of evs.length ? evs : [e]) { const w = this.world(this.loc(x)); if (dist(w, g.pts[g.pts.length - 1]) > 1.2 / this.view.s) g.pts.push(w); } this.paintSoon(); break; }
      case 'grip': { if (!g.moved && dist(q, g.at) < (g.touch ? 9 : 3)) break; g.moved = true; const old = gripsOf(g.e)[g.i], c = this.resolve(g.touch ? [q[0], q[1] - LIFT] : q, g.touch, new Set([g.e.id]), old); this.cur = c; try { this.grip = { e: moveGrip(g.e, g.i, c.p), g: old }; } catch { this.grip = null; } this.paintSoon(); break; }
    }
  }
  private up(e: PointerEvent, cancelled = false) {
    if (e.pointerType === 'pen') this.penDown = false; if (!this.ptr.delete(e.pointerId)) return; const g = this.ges, q = this.loc(e), r = this.req, touch = e.pointerType === 'touch'; if (g.k === 'pinch') { this.ges = { k: 'none' }; this.scene.request(); return; } if (this.ptr.size) return; this.ges = { k: 'none' }; if (g.k === 'press') clearTimeout(g.timer); if (cancelled) { this.grip = null; if (this.cur?.touch) this.cur = null; this.paintSoon(); return; }
    switch (g.k) {
      case 'pan': this.scene.request(); break;
      case 'aim': { if (!r) break; const c = g.live ? this.resolve([q[0], q[1] - LIFT], true) : this.resolve(q, true); this.finish({ p: c.p, snap: c.snap }); break; }
      case 'click': if (r && this.cur) this.finish({ p: this.cur.p, snap: this.cur.snap }); break;
      case 'press': this.tap(q, touch, e.shiftKey); break;
      case 'win': { this.winNext = false; if (dist(g.a, g.b) < 6) { this.paintSoon(); if (!r) this.sync(); break; } if (r?.mode === 'box') { this.finish({ box: boxOf([this.world(g.a), this.world(g.b)]) }); break; } const es = this.inWindow(g.a, g.b, r?.o.filter); for (const x of es) if (!r || this.doc.editable(x)) this.sel.add(x.id); this.sync(); break; }
      case 'stroke': if (r) this.finish({ pts: g.pts }); break;
      case 'grip': { const n = this.grip; this.grip = null; if (touch) this.cur = null; if (n) this.commit(t('Edit grip'), [{ k: 'set', id: n.e.id, e: n.e }]); else this.tap(q, touch, false); this.paintSoon(); break; }
    }
  }
  private tap(q: P, touch: boolean, _shift: boolean) {
    const w = this.world(q), rad = (touch ? 20 : 8) / this.view.s, r = this.req; if (r?.mode === 'pick') { const e = this.hit(w, rad, r.o.filter); if (e) this.finish({ e, p: w }); else toast(t('Nothing there. Tap closer to an object.'), { ms: 1400 }); return; }
    if (!r) for (const o of this.overs) if (o.tap?.(w, rad)) return; if (r && r.mode !== 'select') return; const e = this.hit(w, rad, r?.o.filter); if (!e) { if (!r && this.sel.size) this.select([]); return; } if (r && !this.doc.editable(e)) { toast(t('Layer {name} is locked. Unlock it to edit.', { name: e.layer }), { kind: 'warn' }); return; } if (this.sel.has(e.id)) this.sel.delete(e.id); else this.sel.add(e.id); this.sync();
  }
  private key(e: KeyboardEvent) {
    const el = e.target as HTMLElement; if (document.querySelector('.sheet-modal') || (this.modal && e.key !== 'Escape') || (el !== this.entry && /^(input|textarea|select)$/i.test(el.tagName))) return; const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); } else if (mod && k === 'y') { e.preventDefault(); this.redo(); } else if (mod && k === 'c' && this.sel.size) { e.preventDefault(); this.run('clipcopy'); } else if (mod && k === 'v') { e.preventDefault(); this.run('paste'); } else if (mod && k === 'a') { e.preventDefault(); this.select(this.doc.spaceEnts(this.scene.space).filter(x => this.doc.shown(x))); } else if (mod || e.altKey) return;
    else if (e.key === 'Escape') { if (!this.back()) closeAll(); } else if (e.key === 'Enter' && el === this.over) { if (this.req) { if (this.req.mode === 'select' || this.req.o.done) this.answer('done'); } else if (this.lastTool) this.run(this.lastTool); } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel.size && !this.req && el !== this.entry) this.run('erase');
    else if (this.req?.mode === 'point' && el !== this.entry && /^[-\d.@٠-٩۰-۹]$/.test(e.key)) { e.preventDefault(); this.padOpen = true; this.bar(); this.entry.value += e.key; }
  }

  // ---------------------------------------------------------------- overlay
  paintSoon() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }
  gfx(): G { return new G(this.over.getContext('2d')!, this.scene.mat, this.scene.opts.dpr, this.doc, this.scene.opts, this.over.width, this.over.height); }
  private paint() {
    if (this.closed) return; const c = this.over.getContext('2d')!, W = this.over.width, H = this.over.height, d = this.scene.opts.dpr, g = this.gfx(); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, H);
    for (const o of this.overs) o.paint(g); if (this.sel.size) { const vis = this.scene.worldBox(); g.ents((function* (es: Ent[], doc: Doc) { for (const e of es) { const b = doc.itemBox(e.id); if (b && boxHit(b, vis)) yield e; } })(this.selected().filter(e => !this.grip || e.id !== this.grip.e.id), this.doc), null, C.sel, 16); if (this.sel.size <= 40 && !this.req && !this.active && !this.viewOnly) for (const e of this.selected()) if (!e.locked) for (const p of gripsOf(e)) g.square(p, 4, { color: C.sel, fill: '#0a0d18', width: 1.6 }); }
    this.sketch?.(g); if (this.grip) g.ents([this.grip.e], null, C.cur); const cur = this.cur, r = this.req;
    if (cur && r?.mode === 'point') { try { r.o.preview?.(cur.p, g); } catch { /* preview of impossible geometry: draw nothing */ } } const G0 = this.ges;
    if (G0.k === 'win') { const a = G0.a, b = G0.b, whole = b[0] >= a[0] || r?.mode === 'box'; c.save(); c.setTransform(d, 0, 0, d, 0, 0); c.strokeStyle = whole ? C.cur : C.ghost; c.fillStyle = whole ? 'rgba(53,214,238,.12)' : 'rgba(139,108,255,.14)'; c.lineWidth = 1.5; if (!whole) c.setLineDash([6, 4]); c.beginPath(); c.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]); c.fill(); c.stroke(); c.restore(); }
    if (G0.k === 'stroke') g.poly(G0.pts, false, { color: C.cur, width: 2 }); if (cur && (r?.mode === 'point' || this.grip)) this.crosshair(c, g, cur, this.grip ? this.grip.g : r?.o.base ?? null);
  }
  private crosshair(c: CanvasRenderingContext2D, g: G, cur: NonNullable<Editor['cur']>, base: P | null) {
    const d = g.dpr, q = g.px(cur.p), W = this.W, H = this.H; c.save(); c.setTransform(d, 0, 0, d, 0, 0); c.strokeStyle = C.cur; c.lineWidth = 1; c.globalAlpha = 0.75; c.beginPath(); c.moveTo(0, q[1]); c.lineTo(q[0] - 6, q[1]); c.moveTo(q[0] + 6, q[1]); c.lineTo(W, q[1]); c.moveTo(q[0], 0); c.lineTo(q[0], q[1] - 6); c.moveTo(q[0], q[1] + 6); c.lineTo(q[0], H); c.stroke(); c.globalAlpha = 1; if (cur.snap) this.mark(c, q, cur.snap.kind); else { c.beginPath(); c.arc(q[0], q[1], 1.6, 0, 7); c.fillStyle = C.cur; c.fill(); } c.restore(); if (base && dist(base, cur.p) > 0) g.line(base, cur.p, { color: C.cur, width: 1, dash: [3, 4], alpha: 0.7 });
    const du: MeasureFmt = { ...this.fmt, show: 'du', cal: 1, prec: 3 }, dm = base ? dist(base, cur.p) : 0; const text = (cur.snap ? this.snapName(cur.snap.kind) + '\n' : '') + (base && dm > 0 ? `${fmtLen(dm, du)}  ${fmtAng((ang(base, cur.p) + Math.PI * 2) % (Math.PI * 2), 2)}` : `${num(cur.p[0], 3)}, ${num(cur.p[1], 3)}`);
    if (!cur.touch) { g.tag(q[0] + 16, q[1] + 26, text, { color: cur.snap ? C.cur : C.text }); return; }
    // loupe: magnified copy of the canvas around the crosshair, away from the finger
    const R = Math.min(62, H / 5), Z = 2.6, left = q[0] > W / 2, L: P = [left ? R + 12 : W - R - 12, R + 12], src = (R * 2 / Z) * d; c.save(); c.setTransform(d, 0, 0, d, 0, 0); c.beginPath(); c.arc(L[0], L[1], R, 0, 7); c.save(); c.clip(); c.fillStyle = this.scene.opts.bg; c.fillRect(L[0] - R, L[1] - R, R * 2, R * 2); c.imageSmoothingEnabled = true; for (const im of [this.scene.canvas, this.over]) c.drawImage(im, q[0] * d - src / 2, q[1] * d - src / 2, src, src, L[0] - R, L[1] - R, R * 2, R * 2); c.restore(); c.strokeStyle = cur.snap ? C.cur : '#98a0c0'; c.lineWidth = 2; c.stroke(); c.restore(); g.tag(L[0], L[1] + R + (cur.snap ? 26 : 18), text, { center: true, color: cur.snap ? C.cur : C.text });
  }
  snapName(k: string) { return t(({ end: 'Endpoint', mid: 'Midpoint', cen: 'Center', int: 'Intersection', per: 'Perpendicular', near: 'Nearest', quad: 'Quadrant', node: 'Node', grid: 'Grid' } as Record<string, string>)[k]); }
  private mark(c: CanvasRenderingContext2D, q: P, k: string) { const s = 8; c.strokeStyle = C.cur; c.lineWidth = 2; c.beginPath(); if (k === 'end') c.rect(q[0] - s, q[1] - s, 2 * s, 2 * s); else if (k === 'mid') { c.moveTo(q[0] - s, q[1] + s * 0.8); c.lineTo(q[0] + s, q[1] + s * 0.8); c.lineTo(q[0], q[1] - s); c.closePath(); } else if (k === 'cen') c.arc(q[0], q[1], s, 0, 7); else if (k === 'int') { c.moveTo(q[0] - s, q[1] - s); c.lineTo(q[0] + s, q[1] + s); c.moveTo(q[0] + s, q[1] - s); c.lineTo(q[0] - s, q[1] + s); } else if (k === 'per') { c.moveTo(q[0] - s, q[1] - s); c.lineTo(q[0] - s, q[1] + s); c.lineTo(q[0] + s, q[1] + s); c.moveTo(q[0] - s, q[1]); c.lineTo(q[0], q[1]); c.lineTo(q[0], q[1] + s); } else if (k === 'quad' || k === 'node') { c.moveTo(q[0], q[1] - s); c.lineTo(q[0] + s, q[1]); c.lineTo(q[0], q[1] + s); c.lineTo(q[0] - s, q[1]); c.closePath(); } else { c.moveTo(q[0] - s, q[1] - s); c.lineTo(q[0] + s, q[1] - s); c.lineTo(q[0] - s, q[1] + s); c.lineTo(q[0] + s, q[1] + s); c.closePath(); } c.stroke(); }
}
export { capRatio, measureText, resetFonts };
