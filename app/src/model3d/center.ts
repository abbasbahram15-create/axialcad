/** Conversion center: pick, detect, summarise, choose an output. */
import { h, btn, choose, toast, busy, closeTop } from '../ui/kit';
import { t } from '../lib/i18n';
import { platform } from '../lib/platform';
import { store } from '../lib/store';
import type { Nav } from '../ui/nav';
import type { PickedFile } from '../contracts';
import { FORMATS, MODEL_EXTS, extOf, formatOf, blockedReason, bounds, triangleCount, segmentCount, unitName, type SideFiles, type Model } from './convert';
import { loadBytes, drawingSats } from './runtime';
import { exportPanel, satPanel } from './export-panel';
import { createViewer } from './viewer';
import { injectStyle } from './style';

export function openCenter(host: HTMLElement, nav: Nav): void {
  injectStyle();
  const col = h('div', { class: 'm3c-col' });
  const result = h('div', { class: 'm3x', 'aria-live': 'polite' });
  // inside the app's Convert tab the screen already has a header
  const embedded = host.previousElementSibling?.tagName === 'HEADER';
  const root = h('div', { class: 'm3c' },
    embedded ? null : h('header', { class: 'm3c-head' }, btn({ icon: 'back', title: t('Back'), kind: 'ghost', onClick: () => nav.back() }), h('h1', null, t('Conversion center'))),
    h('div', { class: 'm3c-scroll' }, col));

  // the 3D view of a converted file covers the whole window; it goes away with this screen or the back button
  let overlay: { close(): void } | null = null;
  platform.onBack(() => { if (!overlay) return false; if (!closeTop()) overlay.close(); return true; });
  function showViewer(model: Model, title: string, sats: { name: string; text: string }[]) {
    overlay?.close();
    const box = h('div', { style: { position: 'fixed', inset: '0', zIndex: '20' } });
    document.body.append(box);
    const viewer = createViewer(box, model, { title, sats, onBack: () => close() });
    const watch = new MutationObserver(() => { if (!root.isConnected) close(); });
    watch.observe(document.body, { childList: true, subtree: true });
    function close() { watch.disconnect(); viewer.dispose(); box.remove(); overlay = null; }
    overlay = { close };
  }
  const onAdded = () => nav.refresh();
  const warnList = (list: string[]) => list.length ? h('div', { class: 'm3x-warn' }, h('ul', null, ...list.map(w => h('li', { dir: 'auto' }, t(w))))) : null;

  async function analyse(name: string, bytes: Uint8Array, side?: SideFiles, extra: string[] = []) {
    const b = busy(t('Reading {name}…', { name }));
    result.replaceChildren();
    const title = h('h2', { dir: 'auto' }, name);
    try {
      const blocked = blockedReason(name);
      if (blocked) {
        // SAT/SAB/X_T/JT: explain, produce nothing
        result.append(title, h('div', { class: 'm3x-warn', role: 'alert' }, h('p', { dir: 'auto' }, t(blocked))));
        return;
      }
      const { model, sats } = await loadBytes(name, bytes, side);
      const box = bounds(model);
      const unit = model.mmPerUnit === null ? t('unknown unit') : unitName(model.mmPerUnit);
      const size = box ? box.max.map((v, i) => +(v - box.min[i]!).toPrecision(6)).join(' × ') : '—';
      const view = btn({ label: t('Open in 3D viewer'), icon: 'cube', onClick: () => showViewer(model, name, sats) });

      result.append(title,
        h('dl', null,
          h('dt', null, t('Detected')), h('dd', null, model.format),
          h('dt', null, t('Units')), h('dd', null, unit),
          h('dt', null, t('Size X × Y × Z')), h('dd', null, h('bdi', null, size)),
          h('dt', null, t('Triangles')), h('dd', null, triangleCount(model).toLocaleString('en')),
          h('dt', null, t('Parts')), h('dd', null, String(model.parts.length)),
          h('dt', null, t('Line segments')), h('dd', null, segmentCount(model).toLocaleString('en'))),
        ...[warnList([...extra, ...model.warnings])].filter(Boolean) as HTMLElement[],
        h('div', { class: 'm3x-row' }, view),
        h('h3', null, t('Convert to')),
        exportPanel(model, sats, onAdded));
    } catch (e) {
      const sats = await drawingSats(name, bytes);
      result.append(title, h('div', { class: 'm3x-warn', role: 'alert' }, h('p', { dir: 'auto' }, (e as Error).message)));
      if (sats.length) result.append(satPanel(sats, onAdded));
    } finally { b.done(); }
  }

  async function fromDevice() {
    let files: PickedFile[];
    try { files = await platform.pick('', true); }
    catch (e) { toast((e as Error).message, { kind: 'error' }); return; }
    if (!files.length) return;
    const main = files.find(f => extOf(f.name) !== 'mtl' && formatOf(f.name)) ?? files[0]!;
    await analyse(main.name, main.bytes, new Map(files.filter(f => f !== main).map(f => [f.name, f.bytes])));
  }

  async function fromLibrary() {
    const all = (await store.list()).filter(f => f.trashed === null && [...MODEL_EXTS, 'sat', 'sab', 'x_t', 'x_b', 'jt'].includes(extOf(f.name)));
    if (!all.length) { toast(t('There are no convertible files in the library.')); return; }
    all.sort((a, b) => b.opened - a.opened);
    const id = await choose({ title: t('Choose a file'), items: all.slice(0, 200).map(f => ({ id: f.id, label: f.name })) });
    if (!id) return;
    const meta = all.find(f => f.id === id)!;
    const bytes = await store.bytes(id);
    if (!bytes) { toast(t('This drawing was started blank and has no file to convert. Open it and use its 3D view.'), { kind: 'warn' }); return; }
    const edited = (await store.journal(id)).head > 0;
    await analyse(meta.name, bytes, undefined, edited ? [t('This converts the original file. Edits made in AxialCad are not included; open the drawing and use its 3D view to convert them.')] : []);
  }

  col.append(
    h('p', null, t('Everything is converted on this device. The original file is never changed.')),
    h('div', { class: 'm3x m3x-row' },
      btn({ label: t('From library'), icon: 'layer', kind: 'primary', onClick: () => void fromLibrary() }),
      btn({ label: t('From device'), icon: 'download', onClick: () => void fromDevice() })),
    h('small', null, t('For OBJ or glTF, select the side files (.mtl, .bin) together with the model.')),
    result,
    h('details', { class: 'm3x' }, h('summary', { style: { minBlockSize: '44px', lineHeight: '44px', cursor: 'pointer' } }, t('Supported formats')),
      h('table', null,
        h('thead', null, h('tr', null, h('th', null, t('Format')), h('th', null, t('Import')), h('th', null, t('Export')), h('th', null, t('Notes')))),
        h('tbody', null, ...FORMATS.map(f => h('tr', null, h('td', null, f.name), h('td', null, t(f.import)), h('td', null, t(f.export)), h('td', { dir: 'auto' }, t(f.note))))))));
  host.replaceChildren(root);
}
