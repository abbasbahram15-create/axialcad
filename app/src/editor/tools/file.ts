/** File tray: versions, copies, information, settings and help. PDF/PNG live in print.ts, compare in compare.ts. */
import type { Tx, VersionMeta, WriteFormat } from '../../contracts';
import { UNITS, unitOf, num } from '../../core/style';
import type { SnapSet } from '../../core/snap';
import { store } from '../../lib/store';
import { t } from '../../lib/i18n';
import { btn, busy, choose, confirmBox, field, h, segmented, sheet, toast, toggle } from '../../ui/kit';
import { fmtSize, fold, ltr } from '../../ui/format';
import type { Editor } from '../editor';
import { showReport } from '../index';
import { TRAYS } from '../catalog';
import { setupCompare } from './compare';
import { baseName, deliver, dialog, notes, pdfTool, pngTool, save, select, share } from './print';

const MIME = 'application/octet-stream';
/** Versions the CAD engine can write (mirrors DWG_WRITE / DXF_WRITE in cad/engine.ts). */
const DWG_VERSIONS = ['AC1032', 'AC1027', 'AC1024', 'AC1018', 'AC1015'];
const DXF_VERSIONS = ['AC1032', 'AC1027', 'AC1024', 'AC1021', 'AC1018', 'AC1015'];
const RELEASE: Record<string, string> = { AC1009: 'R11/R12', AC1012: 'R13', AC1014: 'R14', AC1015: 'AutoCAD 2000', AC1018: 'AutoCAD 2004', AC1021: 'AutoCAD 2007', AC1024: 'AutoCAD 2010', AC1027: 'AutoCAD 2013', AC1032: 'AutoCAD 2018' };
const versionName = (v: string) => RELEASE[v] ? `${RELEASE[v]} (${v})` : v;
const when = (ms: number) => { const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const warnP = (text: string) => h('p', { style: 'color: var(--warn)' }, text);

// ---------------------------------------------------------------- versions
async function saveVersion(ed: Editor) {
  const input = h('input', { class: 'input', type: 'text', value: t('Version {date}', { date: when(Date.now()) }), dir: 'auto', autocomplete: 'off' }) as HTMLInputElement;
  const body = h('div', { class: 'ed-form' }, h('p', { class: 'note' }, t('Your edits are already saved on this device automatically. A named version marks this point so you can return to it.')), field(t('Version name'), input));
  if (!await dialog(t('Save version'), body, [{ id: 'save', label: t('Save version'), kind: 'primary' }])) return;
  await ed.settled();
  await store.addVersion(ed.meta.id, input.value.trim() || when(Date.now()), false, ed.doc.txs.slice(0, ed.doc.head));
  toast(t('Version saved.'));
}

/** Replaces the working edits with `txs` and reopens the file, keeping the present state as a version. */
async function restore(ed: Editor, txs: Tx[]) {
  const wait = busy(t('Restoring'));
  try {
    await ed.settled();
    if (ed.doc.head) await store.addVersion(ed.meta.id, t('Before restore'), true, ed.doc.txs.slice(0, ed.doc.head));
    await store.resetJournal(ed.meta.id, txs);
  } finally { wait.done(); }
  ed.nav.openFile(ed.meta.id);
  toast(t('Restored. The state from before is kept in Version history.'));
}

async function history(ed: Editor) {
  for (;;) {
    const versions = await store.versions(ed.meta.id), hasOriginal = !!await store.bytes(ed.meta.id);
    let picked: VersionMeta | 'original' | null = null;
    const item = (id: VersionMeta | 'original', title: string, sub: string) => h('div', { class: 'ed-item' }, h('button', { type: 'button', class: 'ed-item-main', on: { click: () => { picked = id; s.close(); } } }, h('bdi', null, title), h('small', null, sub)));
    const list = h('div', { class: 'ed-list' }, ...versions.map(v => item(v, v.label, `${when(v.at)} · ${t('{n} changes', { n: v.txCount })}${v.auto ? ' · ' + t('automatic') : ''}`)),
      item('original', hasOriginal ? t('Original file') : t('Empty drawing'), t('{n} changes', { n: 0 })));
    let s!: ReturnType<typeof sheet>;
    await new Promise<void>(res => { s = sheet({ title: t('Version history'), body: list, onClose: () => res(), actions: [btn({ label: t('Close'), onClick: () => s.close() })] }); });
    const v = picked as VersionMeta | 'original' | null; if (!v) return;
    if (v === 'original') {
      const body = h('p', null, hasOriginal ? t('Opens the file as it was before any edit. Your current edits are kept as a version first.') : t('Returns to the empty drawing. Your current edits are kept as a version first.'));
      if (await dialog(hasOriginal ? t('Original file') : t('Empty drawing'), body, [{ id: 'restore', label: t('Restore'), kind: 'primary' }])) return restore(ed, []);
      continue;
    }
    const txs = await store.versionTxs(v.id);
    const body = h('div', { class: 'ed-rep' }, h('p', null, h('bdi', null, v.label)), h('p', { class: 'note' }, `${when(v.at)} · ${t('{n} changes', { n: txs.length })}`),
      h('h3', null, t('Latest changes')), txs.length ? h('ul', null, ...txs.slice(-12).reverse().map(x => h('li', null, h('bdi', null, x.label)))) : h('p', null, t('No edits: the same as the original.')));
    const act = await dialog(t('Saved version'), body, [{ id: 'delete', label: t('Delete'), kind: 'danger' }, { id: 'restore', label: t('Restore'), kind: 'primary' }], t('Back'));
    if (act === 'restore') return restore(ed, txs);
    if (act === 'delete' && await confirmBox({ title: t('Delete version'), body: t('Delete this saved version? This cannot be undone. The drawing itself is not changed.'), ok: t('Delete'), danger: true })) await store.removeVersion(v.id);
  }
}

// ---------------------------------------------------------------- copies
async function writeCopy(ed: Editor, format: WriteFormat, version?: string) {
  const wait = busy(t('Writing and checking the copy'));
  try { await ed.settled(); return await ed.cad.write(format, version); }
  finally { wait.done(); }
}

/** Writes a copy, shows what the reopen check found, then offers to save or share it. */
async function copy(ed: Editor, format: WriteFormat, version?: string, extra: Node[] = []) {
  const r = await writeCopy(ed, format, version), rep = ed.data.report, { ents, expected } = r.reopened;
  const problems = ents !== expected || Object.keys(rep.lost).length > 0;
  await deliver(t('Copy is ready'), `${baseName(ed)}-edited.${format === 'dwg' ? 'dwg' : 'dxf'}`, MIME, r.bytes, [
    ents === expected ? h('p', null, t('Reopen check: {n} of {total} objects read back.', { n: ents, total: expected }))
      : warnP(t('Reopen check failed: {n} objects read back, {total} expected. Do not rely on this copy without checking it.', { n: ents, total: expected })),
    Object.keys(rep.lost).length ? warnP(t('Some objects in the original could not be read and may be missing from this copy. Keep the original file.')) : null,
    Object.keys(rep.unsupported).length ? warnP(t('This drawing holds objects this app cannot show. Check them in another CAD program before relying on the copy.')) : null,
    r.warnings.length ? h('section', { class: 'ed-rep' }, h('h3', null, t('Warnings')), h('ul', null, ...r.warnings.map(w => h('li', null, h('bdi', null, w))))) : null,
    !problems && !r.warnings.length ? h('p', { class: 'note' }, t('The original file is unchanged.')) : null,
  ], extra);
}

const originalButton = async (ed: Editor, label: string, send: typeof save) => {
  const bytes = await store.bytes(ed.meta.id);
  return bytes ? btn({ label, onClick: () => send(ed.meta.name, MIME, bytes) }) : null;
};

async function exportCopy(ed: Editor) {
  const src = ed.data.version;
  let format: 'dwg' | 'dxf' = ed.data.format === 'dxf' ? 'dxf' : 'dwg', binary = false, version = '';
  const versionBox = h('div'), dxfBox = h('div');
  const update = () => {
    const list = format === 'dwg' ? DWG_VERSIONS : DXF_VERSIONS;
    if (!list.includes(version)) version = list.includes(src) ? src : src < 'AC1015' ? 'AC1015' : 'AC1032';
    dxfBox.hidden = format !== 'dxf';
    versionBox.replaceChildren(field(t('Version'), select(list.map(v => [v, versionName(v)]), version, v => { version = v; }), ed.data.format !== 'new' && !list.includes(src) ? t('{v} cannot be written in this format, so a newer version is preselected.', { v: versionName(src) }) : undefined));
  };
  dxfBox.append(field(t('DXF encoding'), segmented([{ id: 'ascii', label: t('Text (ASCII)') }, { id: 'binary', label: t('Binary') }], 'ascii', v => { binary = v === 'binary'; })));
  update();
  const original = await originalButton(ed, t('Save the original file'), save);
  const body = h('div', { class: 'ed-form' }, h('p', { class: 'note' }, t('A copy with your edits is written. The original file is never changed.')),
    segmented([{ id: 'dwg', label: 'DWG' }, { id: 'dxf', label: 'DXF' }], format, v => { format = v; update(); }), dxfBox, versionBox, original);
  if (!await dialog(t('Export copy'), body, [{ id: 'go', label: t('Create copy'), kind: 'primary' }])) return;
  await copy(ed, format === 'dxf' && binary ? 'dxfb' : format, version);
}

async function shareTool(ed: Editor) {
  const bytes = await store.bytes(ed.meta.id);
  const what = await choose({ title: t('Share'), items: [
    { id: 'dwg', label: t('DWG copy with your edits'), icon: 'file-dwg' }, { id: 'dxf', label: t('DXF copy with your edits'), icon: 'file-dxf' }, { id: 'pdf', label: t('PDF drawing'), icon: 'pdf' },
    ...(bytes ? [{ id: 'orig', label: t('Original file, without your edits'), icon: 'file' }] : [])] });
  if (what === 'pdf') return pdfTool(ed);
  if (what === 'orig') return share(ed.meta.name, MIME, bytes!);
  if (what) await copy(ed, what as WriteFormat);
}

// ---------------------------------------------------------------- information
function info(ed: Editor) {
  const d = ed.doc, data = ed.data, m = ed.meta, b = d.extents(ed.scene.space), u = unitOf(d.units);
  const counts = new Map<string, number>(); for (const e of d.ents.values()) { const k = ed.typeName(e); counts.set(k, (counts.get(k) ?? 0) + 1); }
  const rows = (list: [string, string | Node | undefined][]) => h('dl', { style: 'display:grid;grid-template-columns:auto 1fr;gap:4px 14px;overflow-wrap:anywhere' }, ...list.filter(r => r[1]).flatMap(([k, v]) => [h('dt', { style: 'color:var(--muted)' }, k), h('dd', null, v!)]));
  const sec = (title: string, ...kids: Node[]) => h('section', { class: 'ed-rep' }, h('h3', null, title), ...kids);
  const rep = data.report, total = (o: Record<string, number>) => Object.values(o).reduce((a, c) => a + c, 0);
  const issues: [string, number][] = [[t('Missing fonts'), ed.missing().length], [t('External references'), rep.xrefs.length], [t('Linked images'), rep.images.length], [t('Preserved, not editable'), total(rep.unsupported)], [t('Not readable'), total(rep.lost)], [t('Reader notes'), rep.messages.length]];
  const found = issues.filter(x => x[1]);
  const body = h('div', null,
    sec(t('File'), rows([
      [t('Name'), h('bdi', null, m.name)], [t('Format'), data.format === 'new' ? t('New drawing') : data.format.toUpperCase()], [t('Version'), ltr(versionName(data.version))],
      [t('Size'), m.size ? ltr(fmtSize(m.size)) : undefined], [t('Created'), ltr(when(m.created))], [t('Modified'), ltr(when(m.modified))],
      [t('Title'), data.info.title], [t('Author'), data.info.author], [t('Subject'), data.info.subject], [t('Comments'), data.info.comments], [t('Last saved by'), data.info.lastSavedBy],
      [t('Original file'), data.format === 'new' ? undefined : t('Kept unchanged')],
    ])),
    sec(t('Drawing'), rows([
      [t('Units'), u ? t(u.name) : t('No units')], [t('Extents'), b ? ltr(`${num(b.maxX - b.minX, 2)} × ${num(b.maxY - b.minY, 2)}${u ? ' ' + u.id : ''}`) : t('Nothing visible')],
      [t('Calibration'), ed.fmt.cal === 1 ? t('Not calibrated') : t('Measurements multiplied by {k}', { k: num(ed.fmt.cal, 6) })],
      [t('Layers'), String(d.layers.size)], [t('Blocks'), String([...d.blocks.values()].filter(x => !x.anon && !x.name.startsWith('*')).length)],
      [t('Layouts'), h('bdi', null, d.layouts.map(l => l.name === 'Model' ? t('Model') : l.name).join(', ') || t('Model'))],
    ])),
    sec(t('Objects ({n})', { n: d.ents.size }), rows([...counts].sort((a, c) => c[1] - a[1]).map(([k, v]) => [k, String(v)]))),
    sec(t('Drawing report'), found.length ? h('div', null, rows(found.map(([k, v]) => [k, String(v)])), btn({ label: t('Details'), onClick: () => showReport(ed) })) : h('p', null, t('Nothing to report.'))));
  const s = sheet({ title: t('File info'), body, wide: true, actions: [btn({ label: t('Close'), kind: 'primary', onClick: () => s.close() })] });
}

// ---------------------------------------------------------------- settings
function settings(ed: Editor) {
  const number = (value: number | undefined, on: (v: number) => void) => {
    const i = h('input', { class: 'input', type: 'text', inputmode: 'decimal', dir: 'ltr', value: value ? String(value) : '' }) as HTMLInputElement;
    i.onchange = () => on(Number(i.value.replace(',', '.'))); return i;
  };
  const measure = () => { ed.saveDefs({ show: ed.fmt.show, prec: ed.fmt.prec }); ed.savePrefs(); ed.sync(); };
  const units = select([['0', t('No units')], ...UNITS.map(u => [String(u.code), t(u.name)] as [string, string])], String(ed.doc.units), v => {
    if (!ed.commit(t('Drawing units'), [{ k: 'hdr', units: Number(v) }])) units.value = String(ed.doc.units);
  });
  const body = h('div', { class: 'ed-form' },
    field(t('Drawing units'), units, t('This labels what one drawing unit means. It does not resize or rescale anything.')),
    field(t('Show measurements in'), select([['du', t('Drawing units')], ...UNITS.map(u => [u.id, t(u.name)] as [string, string])], ed.fmt.show, v => { ed.fmt.show = v; measure(); })),
    field(t('Decimals'), select([0, 1, 2, 3, 4, 5, 6].map(n => [String(n), String(n)]), String(ed.fmt.prec), v => { ed.fmt.prec = Number(v); measure(); })),
    h('div', null, h('span', { class: 'field-label' }, t('Snap to')), ...(Object.keys(ed.snaps) as (keyof SnapSet)[]).map(k => toggle(ed.snapName(k), ed.snaps[k], v => { ed.snaps[k] = v; ed.savePrefs(); }))),
    field(t('Text height for new text'), number(ed.defs.textH, v => ed.saveDefs({ textH: v > 0 ? v : undefined })), t('In drawing units. Leave empty for the automatic height.')),
    field(t('Linetype scale'), number(ed.doc.ltscale, v => { if (v > 0) ed.commit(t('Linetype scale'), [{ k: 'hdr', ltscale: v }]); })),
    toggle(t('Line weights'), ed.scene.opts.lweights, v => { ed.scene.opts.lweights = v; ed.savePrefs(); ed.scene.request(); }),
    field(t('Canvas color'), segmented([{ id: 'midnight', label: t('Midnight') }, { id: 'black', label: t('Black') }, { id: 'paper', label: t('Paper') }], ed.bg, v => { ed.setBg(v); ed.savePrefs(); })));
  const s = sheet({ title: t('Drawing settings'), body, actions: [btn({ label: t('Close'), kind: 'primary', onClick: () => s.close() })] });
}

// ---------------------------------------------------------------- help
const HELP_TOPICS: [string, [string, string][]][] = [
  ['Gestures', [
    ['Pan and zoom', 'Use two fingers to pan and zoom at any time. One finger pans when no tool is running.'],
    ['Select', 'Tap an object to select it.'],
    ['Window selection', 'Press and hold, then drag to draw a selection window.'],
    ['Placing points', 'Press and drag to aim with the crosshair above your finger, then lift to place the point. A quick tap places it directly.'],
  ]],
  ['Typing values', [
    ['Exact point', 'Type 3000,4000 for a point at those coordinates.'],
    ['Relative point', 'Type @500,200 to move from the last point.'],
    ['Distance and angle', 'Type 5000<45 for a distance of 5000 at 45 degrees.'],
    ['Distance', 'Type one number to go that far toward where you are aiming.'],
  ]],
  ['Limits', [
    ['Fonts', 'AutoCAD SHX fonts are replaced with similar fonts, so text can look slightly different.'],
    ['Preserved objects', 'Some special objects cannot be edited here. File info and the drawing report list them.'],
    ['Storage', 'Drawings and versions stay on this device. There is no cloud sync, so export copies of work you cannot lose.'],
  ]],
];
/** One sentence per tool in the trays. */
const HELP: Record<string, string> = {
  fit: 'Shows the whole drawing.', zoomwin: 'Zooms to a box you drag.', fullscreen: 'Hides the bars to give the drawing the whole screen.', viewonly: 'Blocks changes to the drawing until you turn it off.',
  layouts: 'Switches between Model space and the paper layouts.', views: 'Saves the current view under a name and returns to it.', three: 'Shows the drawing in 3D.', overlay: 'Compares this drawing with another one and lists what differs.',
  lweight: 'Turns line weights on or off.', bg: 'Changes the canvas color.', regen: 'Redraws the drawing.',
  line: 'Draws straight segments between points.', pline: 'Draws one connected object of lines and arcs.', rect: 'Draws a rectangle from two corners.', circle: 'Draws a circle by center and radius, two points or three points.',
  arc: 'Draws an arc by three points or by center, start and end.', ellipse: 'Draws an oval from its center and two axes.', spline: 'Draws a smooth curve through points.', point: 'Places a point.', text: 'Places text in the drawing.',
  mleader: 'Draws one or more arrows that point to a text.', sketch: 'Draws a freehand polyline.', smartpen: 'Turns a rough stroke into an exact shape.', cloud: 'Draws a cloud around a change.', hatch: 'Fills a closed area with a pattern or solid color.', divide: 'Places points at equal parts or equal spacing along an object.',
  move: 'Moves the selected objects from one point to another.', copy: 'Places copies of the selected objects.', copyinc: 'Places copies while counting a number in their text up.', rotate: 'Turns objects around a point.', scale: 'Makes objects larger or smaller from a point.',
  mirror: 'Flips objects across a line.', erase: 'Deletes objects from the drawing.', trim: 'Cuts an object back to where it crosses another.', extend: 'Lengthens an object until it meets another.', offset: 'Makes a parallel copy at a set distance.',
  fillet: 'Joins two lines with an arc.', chamfer: 'Joins two lines with a straight cut.', explode: 'Breaks blocks and polylines into their parts.', props: 'Shows and changes layer, color and other properties.', clipcopy: 'Copies the selection to paste it later.', paste: 'Pastes what you copied.',
  'mk-sketch': 'Draws a freehand markup.', 'mk-arrow': 'Draws a markup arrow.', 'mk-line': 'Draws a straight markup line.', 'mk-text': 'Adds a note.', 'mk-cloud': 'Draws a markup cloud.', 'mk-rect': 'Draws a markup box.', 'mk-ellipse': 'Draws a markup oval.', 'mk-leader': 'Adds a note with an arrow.',
  'mk-number': 'Places numbered pins in order.', 'mk-photo': 'Pins a photo to a place.', 'mk-audio': 'Pins a voice recording to a place.', 'mk-video': 'Pins a video to a place.', 'mk-issue': 'Pins an issue with status, priority and due date.', 'mk-list': 'Lists all markups and exports them.',
  'ms-dist': 'Measures the distance between two points.', 'ms-chain': 'Adds up the lengths along a path of points.', 'ms-batch': 'Totals the lengths of several objects.', 'ms-area': 'Measures an area and its perimeter.', 'ms-facade': 'Measures a wall area with its openings taken out.', 'ms-coord': 'Shows the coordinates of a point.',
  'ms-arc': 'Measures the length of an arc.', 'ms-entity': 'Shows the measurements of one object.', 'ms-angle': 'Measures an angle.', 'ms-count': 'Counts matching items.', 'ms-cal': 'Corrects measurements from a length you know.', 'ms-list': 'Lists saved measurements.', 'ms-boq': 'Exports a quantity table as CSV.',
  'dim-aligned': 'Dimensions a length along its own direction.', 'dim-linear': 'Dimensions a horizontal or vertical length.', 'dim-angular': 'Dimensions an angle.', 'dim-radius': 'Dimensions the radius of a circle or arc.', 'dim-diameter': 'Dimensions the diameter of a circle or arc.', 'dim-arclen': 'Dimensions the length of an arc.', 'dim-arc3': 'Dimensions an arc defined by three points.',
  'ly-list': 'Lists every layer with its settings.', 'ly-new': 'Creates a layer.', 'ly-current': 'Sets the layer for new objects from an object you tap.', 'ly-hide': 'Hides the layer of an object you tap.', 'ly-isolate': 'Shows only the layer of an object you tap.', 'ly-prev': 'Returns to the previous layer visibility.', 'ly-allon': 'Shows all layers.', 'ly-lock': 'Locks or unlocks a layer against changes.',
  'find-text': 'Searches the text in the drawing.', 'find-like': 'Finds objects that look like the one you pick.', 'blk-insert': 'Places a block from the drawing.', 'blk-count': 'Counts how often each block is used.',
  save: 'Saves a named version you can return to.', history: 'Restores or deletes saved versions, or returns to the original file.', export: 'Writes a DWG or DXF copy and leaves the original unchanged.', pdf: 'Makes a vector PDF at a page size and scale you choose.', png: 'Makes a picture of the drawing.',
  share: 'Sends a copy or a PDF to another app.', info: 'Shows details about the file and the drawing.', settings: 'Sets units, snaps, text height and canvas color.', help: 'Opens this guide.',
};

function help() {
  const item = (title: string, text: string) => h('div', { class: 'ed-help', style: 'padding:6px 0;border-bottom:1px solid var(--line)' }, h('strong', null, title), h('p', null, text));
  const groups = [...HELP_TOPICS.map(([title, items]) => ({ title: t(title), items: items.map(([a, b]) => item(t(a), t(b))) })),
    ...TRAYS.map(tray => ({ title: t(tray.label), items: tray.tools.map(x => item(t(x.label), t(HELP[x.id]))) }))];
  const sections = groups.map(g => h('section', { class: 'ed-rep' }, h('h3', null, g.title), ...g.items));
  const none = h('p', { class: 'note', hidden: true }, t('No help entry matches. Try another word.'));
  const search = h('input', { class: 'input', type: 'search', placeholder: t('Search help'), 'aria-label': t('Search help'), dir: 'auto' }) as HTMLInputElement;
  search.oninput = () => {
    const q = fold(search.value.trim()); let any = false;
    sections.forEach(sec => { const head = fold(sec.querySelector('h3')!.textContent!).includes(q); let shown = false; sec.querySelectorAll<HTMLElement>('.ed-help').forEach(el => { el.hidden = !head && !fold(el.textContent!).includes(q); shown ||= !el.hidden; }); sec.hidden = !shown; any ||= shown; });
    none.hidden = any;
  };
  const s = sheet({ title: t('Help'), wide: true, body: h('div', null, search, none, ...sections), actions: [btn({ label: t('Close'), kind: 'primary', onClick: () => s.close() })] });
}

export function setupFile(ed: Editor) {
  Object.assign(ed.tools, { save: saveVersion, history, export: exportCopy, pdf: pdfTool, png: pngTool, share: shareTool, info, settings, help });
  // the units can change through undo and redo, so the measuring format follows the drawing
  ed.doc.on(() => { if (ed.fmt.units !== ed.doc.units) { ed.fmt.units = ed.doc.units; ed.sync(); } });
  setupCompare(ed);
}
