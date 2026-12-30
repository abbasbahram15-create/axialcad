/** PDF and PNG output, plus the small dialogs the File tools share. */
import { PDFDocument } from 'pdf-lib';
import type { Box } from '../../core/geom';
import { unitOf, UNITS } from '../../core/style';
import { platform } from '../../lib/platform';
import { t } from '../../lib/i18n';
import { btn, busy, field, h, segmented, sheet, toast, toggle } from '../../ui/kit';
import { fmtSize } from '../../ui/format';
import type { Editor } from '../editor';
import { DrawOpts, Painter, viewMat } from '../render';
import { G } from '../gfx';
import { PdfContext, PdfEnv, ColorMode } from '../pdf';

// ---------------------------------------------------------------- dialogs
export interface Act { id: string; label: string; kind?: 'primary' | 'danger'; icon?: string }
/** A sheet with a Cancel/Close button and actions. Resolves null when dismissed. */
export function dialog(title: string, body: Node, actions: Act[] = [], close = t('Cancel'), wide = false): Promise<string | null> {
  return new Promise(res => {
    let out: string | null = null;
    const s = sheet({ title, body, wide, onClose: () => res(out), actions: [btn({ label: close, onClick: () => s.close() }), ...actions.map(a => btn({ label: a.label, icon: a.icon, kind: a.kind, onClick: () => { out = a.id; s.close(); } }))] });
  });
}
export const select = (items: [string, string][], value: string, on: (v: string) => void) => {
  const s = h('select', { class: 'input', value }, ...items.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement; s.onchange = () => on(s.value); return s;
};
export const baseName = (ed: Editor) => ed.meta.name.replace(/\.(dwg|dxf)$/i, '') || 'drawing';
export const notes = (lines: string[]) => lines.length ? h('section', { class: 'ed-rep' }, h('ul', null, ...lines.map(l => h('li', null, l)))) : null;

export async function save(name: string, mime: string, bytes: Uint8Array) {
  try { if (await platform.save(name, mime, bytes)) toast(t('Saved {name}.', { name })); }
  catch (e) { toast((e as Error).message, { kind: 'error' }); }
}
export async function share(name: string, mime: string, bytes: Uint8Array) {
  try { if (await platform.share(name, mime, bytes)) return; }
  catch (e) { toast((e as Error).message, { kind: 'error' }); return; }
  toast(t('This device cannot share that file type, so it is being saved instead. Share it from your files app.'), { kind: 'warn' });
  await save(name, mime, bytes);
}
/** A finished file: say what it holds, then let the user save or share it (both need their own tap). */
export function deliver(title: string, name: string, mime: string, bytes: Uint8Array, body: (Node | null)[] = [], extra: Node[] = []): Promise<void> {
  return new Promise(res => {
    const s = sheet({
      title, onClose: () => res(), body: h('div', { class: 'ed-form' }, h('p', null, h('strong', null, h('bdi', null, name)), h('br'), fmtSize(bytes.length)), ...body.filter(Boolean) as Node[], ...extra),
      actions: [btn({ label: t('Close'), onClick: () => s.close() }), ...(platform.canShare() ? [btn({ label: t('Share'), icon: 'share', onClick: () => share(name, mime, bytes) })] : []), btn({ label: t('Save'), icon: 'download', kind: 'primary', onClick: () => save(name, mime, bytes) })],
    });
  });
}

// ---------------------------------------------------------------- painting a region
/** Paints a space in slices so a large drawing never freezes the interface. */
async function paint(ed: Editor, c: CanvasRenderingContext2D, space: string, M: [number, number, number, number, number, number], W: number, H: number, o: DrawOpts, wb: Box, marks: boolean, progress: (percent: number) => void) {
  const doc = ed.doc, p = new Painter(c, doc, o, W, H), list = doc.search(space, wb).filter(e => doc.shown(e)).sort((a, b) => doc.ord.get(a.id)! - doc.ord.get(b.id)!);
  c.lineCap = 'round'; c.lineJoin = 'round';
  let t0 = performance.now();
  for (let i = 0; i < list.length; i++) {
    const e = list[i]; if (e.t === 'viewport') p.viewport(e, M); p.ent(e, M, null);
    if (performance.now() - t0 > 40) { p.flush(); progress(Math.round(i / list.length * 100)); await new Promise(r => setTimeout(r)); t0 = performance.now(); }
  }
  p.flush();
  if (!marks) return;
  const g = new G(c, M, 3, doc, o, W, H), ms = ed.markups.filter(m => m.space === space), me = ed.measures.filter(m => m.space === space && !m.hidden);
  const a: any = await import('./annotate'), m: any = await import('./measure');
  if (ms.length) a.paintMarkups?.(g, ms);
  if (me.length) m.paintMeasures?.(g, me, ed.fmt);
}

type Area = 'extents' | 'view' | 'window' | 'layout';
const sheets = (ed: Editor) => ed.doc.layouts.filter(l => !l.model && l.paper[0] > 0 && l.paper[1] > 0 && ed.doc.extents(l.name));
/** The space and world box an area choice means. */
async function region(ed: Editor, area: Area, layout: string, border = 0.002): Promise<{ space: string; box: Box }> {
  if (area === 'layout') { const l = sheets(ed).find(x => x.name === layout)!; return { space: l.name, box: { minX: 0, minY: 0, maxX: l.paper[0], maxY: l.paper[1] } }; }
  const space = ed.scene.space;
  if (area === 'view') return { space, box: ed.scene.worldBox() };
  if (area === 'window') {
    for (;;) { const r = await ed.box(t('Drag a window around the area')); if (r.box && r.box.maxX > r.box.minX && r.box.maxY > r.box.minY) return { space, box: r.box }; }
  }
  const b = ed.doc.extents(space); if (!b) throw new Error(t('There is nothing visible to output. Turn a layer on and try again.'));
  const w = b.maxX - b.minX, hh = b.maxY - b.minY, pad = Math.max(w, hh) * border || 1;
  return { space, box: { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad } };
}
const areaItems = (ed: Editor, layout: boolean): [string, string][] => [['extents', t('Whole drawing')], ['view', t('Current view')], ['window', t('A window I draw')], ...(layout && sheets(ed).length ? [['layout', t('Layout sheet')] as [string, string]] : [])];
const hasMarks = (ed: Editor) => ed.markups.length + ed.measures.length > 0;

// ---------------------------------------------------------------- PDF
const PAGES: Record<string, [number, number]> = { A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189], Letter: [215.9, 279.4] };
export interface PdfOpts { page: string; orient: 'auto' | 'portrait' | 'landscape'; area: Area; layout: string; scale: 'fit' | 'ratio'; n: number; unit: number; color: ColorMode; weights: boolean; marks: boolean; title: boolean }
const last: Partial<PdfOpts> = {};

/** Page size and print scale in millimeters of paper per drawing unit. */
export function layoutPage(o: Pick<PdfOpts, 'page' | 'orient' | 'area' | 'scale' | 'n' | 'unit' | 'title'>, box: Box) {
  const w = box.maxX - box.minX, hh = box.maxY - box.minY, [a, b] = PAGES[o.page], wide = o.orient === 'auto' ? w > hh : o.orient === 'landscape';
  const pw = wide ? b : a, ph = wide ? a : b, margin = o.area === 'layout' ? 0 : 10, foot = o.title && o.area !== 'layout' ? 7 : 0;
  const aw = pw - margin * 2, ah = ph - margin * 2 - foot;
  // paper-space units are millimeters; model units come from the drawing or the user's choice
  const mm = o.area === 'layout' ? 1 : (unitOf(o.unit)?.m ?? 0.001) * 1000;
  const k = o.scale === 'fit' ? Math.min(aw / w, ah / hh) : mm / o.n;
  return { pw, ph, margin, foot, aw, ah, k, need: [w * k, hh * k] as [number, number], fits: w * k <= aw + 0.5 && hh * k <= ah + 0.5, ratio: mm / k };
}

const measure = document.createElement('canvas').getContext('2d')!;
const png = (c: HTMLCanvasElement) => Uint8Array.from(atob(c.toDataURL('image/png').split(',')[1]), x => x.charCodeAt(0));
const env: PdfEnv = {
  measure(s, font) { measure.font = font; const m = measure.measureText('H'); return { width: measure.measureText(s).width, cap: m.actualBoundingBoxAscent || parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? '10') * 0.72 }; },
  raster(s, font, color, dir) {
    const c = document.createElement('canvas'), x = c.getContext('2d')!; x.font = font; x.direction = dir; x.textAlign = 'left';
    const m = x.measureText(s), pad = 3, asc = Math.ceil(Math.max(m.actualBoundingBoxAscent, m.fontBoundingBoxAscent || 0)), desc = Math.ceil(Math.max(m.actualBoundingBoxDescent, m.fontBoundingBoxDescent || 0)), left = Math.ceil(Math.max(0, m.actualBoundingBoxLeft));
    c.width = Math.min(8192, Math.ceil(Math.max(m.width, m.actualBoundingBoxRight)) + left + pad * 2); c.height = asc + desc + pad * 2;
    x.font = font; x.direction = dir; x.textAlign = 'left'; x.fillStyle = color; x.fillText(s, left + pad, asc + pad);
    return { png: png(c), x: -left - pad, y: -asc - pad, w: c.width, h: c.height };
  },
  image(src: any) { const c = document.createElement('canvas'); c.width = src.naturalWidth || src.width; c.height = src.naturalHeight || src.height; c.getContext('2d')!.drawImage(src, 0, 0); return { png: png(c), w: c.width, h: c.height }; },
};
const day = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const sig = (v: number) => String(Number(v.toPrecision(v >= 100 ? 4 : 3)));

export async function makePdf(ed: Editor, o: PdfOpts, space: string, box: Box, progress: (p: number) => void = () => {}): Promise<Uint8Array> {
  const L = layoutPage(o, box), PT = 72 / 25.4, U = PT * 4; // canvas pixel = a quarter point
  const pdf = await PDFDocument.create(); pdf.setTitle(baseName(ed)); pdf.setCreator('AxialCad');
  const page = pdf.addPage([L.pw * PT, L.ph * PT]), W = L.pw * U, H = L.ph * U;
  const ctx = await PdfContext.on(pdf, page, env, o.color), c = ctx as unknown as CanvasRenderingContext2D;
  const s = L.k * U, cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2, px = W / 2, py = (L.margin + L.ah / 2) * U;
  const M = viewMat({ x: cx - (px - W / 2) / s, y: cy + (py - H / 2) / s, s }, W, H);
  // a view or window shows only that area; a whole drawing may use the margins' inside, as text can reach past its measured extents
  const exact = o.area === 'view' || o.area === 'window';
  const hw = (exact ? Math.min(L.need[0], L.aw) : L.aw) / 2 * U, hh = (exact ? Math.min(L.need[1], L.ah) : L.ah) / 2 * U;
  c.save(); c.beginPath(); c.rect(px - hw, py - hh, hw * 2, hh * 2); c.clip();
  const opts: DrawOpts = { bg: '#ffffff', dark: false, lweights: o.weights, dpr: o.weights ? 3 : 1.5, plot: true, minText: 0, images: ed.scene.opts.images };
  await paint(ed, c, space, M, W, H, opts, { minX: cx - hw / s, minY: cy - hh / s, maxX: cx + hw / s, maxY: cy + hh / s }, o.marks, progress);
  c.restore();
  if (o.title) {
    const y = (L.ph - (o.area === 'layout' ? 3 : L.margin - 1)) * U;
    c.fillStyle = '#000000'; c.font = `${3 * U}px system-ui, "Noto Sans Arabic", sans-serif`; c.textBaseline = 'alphabetic'; c.direction = 'ltr';
    const scale = o.scale === 'fit' ? t('Scale: fit to page (about 1:{n})', { n: sig(L.ratio) }) : t('Scale 1:{n}', { n: o.n });
    c.textAlign = 'left'; c.fillText(ed.meta.name, 10 * U, y); c.textAlign = 'center'; c.fillText(scale, W / 2, y); c.textAlign = 'right'; c.fillText(day(), W - 10 * U, y);
  }
  await ctx.finish();
  return pdf.save();
}

export async function pdfTool(ed: Editor) {
  const layouts = sheets(ed), onLayout = layouts.some(l => l.name === ed.scene.space);
  const o: PdfOpts = { page: 'A4', orient: 'auto', scale: 'fit', n: 100, unit: unitOf(ed.doc.units) ? ed.doc.units : 4, color: 'color', weights: true, title: true, ...last, area: onLayout ? 'layout' : last.area && last.area !== 'layout' ? last.area : 'extents', layout: onLayout ? ed.scene.space : layouts[0]?.name ?? '', marks: hasMarks(ed) && (last.marks ?? true) };
  if (ed.doc.units) o.unit = ed.doc.units;
  const note = h('p', { class: 'note', role: 'status' }), layoutBox = h('div'), unitBox = h('div'), nBox = h('div');
  const update = () => {
    layoutBox.hidden = o.area !== 'layout'; nBox.hidden = o.scale !== 'ratio'; unitBox.hidden = o.scale !== 'ratio' || o.area === 'layout' || !!unitOf(ed.doc.units);
    let msg = '';
    const box = o.area === 'view' ? ed.scene.worldBox() : o.area === 'extents' ? ed.doc.extents(ed.scene.space) : o.area === 'layout' ? (l => l && { minX: 0, minY: 0, maxX: l.paper[0], maxY: l.paper[1] })(layouts.find(l => l.name === o.layout)) : null;
    if (o.scale === 'ratio' && !(o.n > 0)) msg = t('Enter a scale number greater than zero.');
    else if (o.scale === 'ratio' && box) { const L = layoutPage(o, box); if (!L.fits) msg = t('At 1:{n} this needs {w} × {h} mm, but the page has room for {pw} × {ph} mm. The rest will be cut off.', { n: o.n, w: Math.ceil(L.need[0]), h: Math.ceil(L.need[1]), pw: Math.floor(L.aw), ph: Math.floor(L.ah) }); }
    note.textContent = msg; note.hidden = !msg; note.style.color = 'var(--warn)';
  };
  const n = h('input', { class: 'input', type: 'text', inputmode: 'decimal', value: String(o.n), dir: 'ltr' }) as HTMLInputElement;
  n.oninput = () => { o.n = Number(n.value.replace(',', '.')); update(); };
  layoutBox.append(field(t('Layout'), select(layouts.map(l => [l.name, l.name]), o.layout, v => { o.layout = v; update(); })));
  nBox.append(field(t('Scale 1:N, enter N'), n));
  unitBox.append(field(t('This drawing has no units. One drawing unit is one:'), select(UNITS.map(u => [String(u.code), t(u.name)]), String(o.unit), v => { o.unit = Number(v); update(); })));
  const body = h('div', { class: 'ed-form' },
    field(t('Page size'), select(Object.keys(PAGES).map(k => [k, k]), o.page, v => { o.page = v; update(); })),
    segmented([{ id: 'auto', label: t('Auto') }, { id: 'portrait', label: t('Portrait') }, { id: 'landscape', label: t('Landscape') }], o.orient, v => { o.orient = v; update(); }),
    field(t('Area'), select(areaItems(ed, true), o.area, v => { o.area = v as Area; update(); })), layoutBox,
    segmented([{ id: 'fit', label: t('Fit to page') }, { id: 'ratio', label: t('Scale 1:N') }], o.scale, v => { o.scale = v; update(); }), nBox, unitBox, note,
    segmented([{ id: 'color', label: t('Color') }, { id: 'mono', label: t('Black and white') }, { id: 'gray', label: t('Grayscale') }], o.color, v => { o.color = v; }),
    h('div', null, toggle(t('Line weights'), o.weights, v => { o.weights = v; }), hasMarks(ed) ? toggle(t('Markups and measurements'), o.marks, v => { o.marks = v; }) : null, toggle(t('Title line (name, scale, date)'), o.title, v => { o.title = v; update(); })));
  update();
  for (;;) {
    if (!await dialog(t('PDF'), body, [{ id: 'go', label: t('Create PDF'), kind: 'primary' }])) return;
    if (o.scale === 'fit' || o.n > 0) break;
    toast(t('Enter a scale number greater than zero.'), { kind: 'warn' });
  }
  Object.assign(last, o);
  const r = await region(ed, o.area, o.layout), L = layoutPage(o, r.box);
  const b = busy(t('Creating PDF'));
  let bytes: Uint8Array;
  try { bytes = await makePdf(ed, o, r.space, r.box, p => b.set(t('Creating PDF: {p}%', { p }))); }
  finally { b.done(); }
  await deliver(t('PDF is ready'), baseName(ed) + '.pdf', 'application/pdf', bytes, [
    h('p', null, `${o.page} · ${Math.round(L.pw)} × ${Math.round(L.ph)} mm`),
    L.fits ? null : h('p', { style: 'color: var(--warn)' }, t('The area did not fit at this scale, so its edges are cut off. Use a bigger page, a larger N or Fit to page.')),
  ]);
}

// ---------------------------------------------------------------- PNG
/** Largest picture the common phone browsers can still encode. */
const MAX_AREA = 32e6;
export async function pngTool(ed: Editor) {
  const o = { area: 'extents' as Area, size: 4096, bg: 'canvas', marks: hasMarks(ed) };
  const body = h('div', { class: 'ed-form' },
    field(t('Area'), select(areaItems(ed, false), o.area, v => { o.area = v as Area; })),
    field(t('Longest side in pixels'), segmented([{ id: '2048', label: '2048' }, { id: '4096', label: '4096' }, { id: '8192', label: '8192' }], String(o.size), v => { o.size = Number(v); })),
    field(t('Background'), segmented([{ id: 'canvas', label: t('Canvas color') }, { id: 'white', label: t('White') }, { id: 'clear', label: t('Transparent') }], o.bg, v => { o.bg = v; })),
    hasMarks(ed) ? toggle(t('Markups and measurements'), o.marks, v => { o.marks = v; }) : null);
  if (!await dialog(t('PNG'), body, [{ id: 'go', label: t('Create PNG'), kind: 'primary' }])) return;
  const r = await region(ed, o.area, '', 0.02), bw = r.box.maxX - r.box.minX, bh = r.box.maxY - r.box.minY;
  let k = o.size / Math.max(bw, bh); k *= Math.min(1, Math.sqrt(MAX_AREA / (bw * k * bh * k)));
  const W = Math.max(1, Math.round(bw * k)), H = Math.max(1, Math.round(bh * k)), c = document.createElement('canvas'); c.width = W; c.height = H;
  const b = busy(t('Creating PNG'));
  let bytes: Uint8Array;
  try {
    const x = c.getContext('2d'); if (!x) throw new Error(t('This device cannot make a picture that large. Choose a smaller size.'));
    const dark = o.bg === 'canvas' && ed.scene.opts.dark, bg = o.bg === 'canvas' ? ed.scene.opts.bg : o.bg === 'white' ? '#ffffff' : 'rgba(0,0,0,0)';
    const opts: DrawOpts = { ...ed.scene.opts, tint: undefined, bg, dark, dpr: Math.max(1, Math.max(W, H) / 1600) };
    x.fillStyle = bg; x.fillRect(0, 0, W, H);
    await paint(ed, x, r.space, viewMat({ x: (r.box.minX + r.box.maxX) / 2, y: (r.box.minY + r.box.maxY) / 2, s: k }, W, H), W, H, opts, r.box, o.marks, p => b.set(t('Creating PNG: {p}%', { p })));
    const blob = await new Promise<Blob | null>(res => c.toBlob(res, 'image/png'));
    if (!blob) throw new Error(t('This device cannot make a picture that large. Choose a smaller size.'));
    bytes = new Uint8Array(await blob.arrayBuffer());
  } finally { b.done(); c.width = c.height = 1; }
  await deliver(t('PNG is ready'), baseName(ed) + '.png', 'image/png', bytes, [h('p', null, h('bdi', { dir: 'ltr' }, `${W} × ${H} px`)),
    Math.max(W, H) < o.size - 1 ? h('p', { class: 'note' }, t('Reduced to the largest size this device can make reliably.')) : null]);
}
