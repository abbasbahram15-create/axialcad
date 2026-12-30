/** Opens a drawing: original bytes + replayed journal -> live Doc -> Editor. */
import type { FileMeta } from '../contracts';
import type { Nav } from '../ui/nav';
import { store } from '../lib/store';
import { createCadClient } from '../cad/client';
import { t } from '../lib/i18n';
import { toast, btn, sheet, h } from '../ui/kit';
import { Doc } from './doc';
import { Editor, cssFont, measureText, resetFonts } from './editor';
import { setupView } from './tools/view';
import { setupDraw } from './tools/draw';
import { setupModify } from './tools/modify';
import { setupDim } from './tools/dim';
import { setupLayer } from './tools/layer';
import { setupFind } from './tools/find';
import { setupAnnotate } from './tools/annotate';
import { setupMeasure } from './tools/measure';
import { setupFile } from './tools/file';

/** One window at a time per drawing: two would overwrite each other's saved edits. Returns the release function. */
async function claim(id: string): Promise<() => void> {
  if (!navigator.locks) return () => {};
  return new Promise((ok, no) => {
    // a reload may still be letting go of its own lock, so wait a moment before giving up
    navigator.locks.request('axialcad:' + id, { signal: AbortSignal.timeout(2500) }, () => new Promise<void>(release => ok(release)))
      .catch(() => no(new Error(t('This drawing is open in another window. Close it there, then open it here.'))));
  });
}

export async function openEditor(host: HTMLElement, meta: FileMeta, nav: Nav): Promise<void> {
  const cad = createCadClient(); let gone = false, ed: Editor | null = null, free = () => {};
  host.addEventListener('axial:close', () => { gone = true; if (ed) { const e = ed; e.close(); e.settled().finally(() => free()); } else { cad.dispose(); free(); } }, { once: true });
  free = await claim(meta.id); if (gone) { free(); return; }
  const bytes = await store.bytes(meta.id), data = bytes ? await cad.open(bytes, meta.name) : await cad.blank(meta.units || 4); if (gone) return;
  const doc = new Doc(data), fonts = new Map<string, string>();
  doc.fontMap = f => { let v = fonts.get(f); if (v === undefined) fonts.set(f, v = cssFont(f)); return v; }; resetFonts(); doc.measure = measureText;
  const j = await store.journal(meta.id); let bad = false;
  if (j.head) { doc.replay(j.txs, j.head); try { await cad.apply(j.txs.slice(0, j.head).flatMap(x => x.ops)); } catch { bad = true; } }
  else if (j.txs.length) doc.txs = j.txs.slice();
  if (gone) return;
  doc.index(); ed = new Editor(host, meta, doc, cad, nav, data);
  for (const f of [setupView, setupDraw, setupModify, setupDim, setupLayer, setupFind, setupMeasure, setupAnnotate, setupFile]) f(ed);
  await ed.start(); (window as any).__ed = ed;
  if (bad) toast(t('Some saved changes could not be replayed for export. Check an exported copy before you rely on it.'), { kind: 'error', ms: 0 });
  report(ed);
  if (!doc.units && doc.ents.size && ed.fmt.cal === 1) toast(t('This file does not say its units. Set them to get lengths and areas in meters.'), { ms: 9000, action: { label: t('Set units'), run: () => ed!.run('settings') } });
}

/** Say plainly what this file needs that is not here. Never silent. */
function report(ed: Editor) {
  const r = ed.data.report, miss = ed.missing(), lost = Object.keys(r.lost).length;
  const n = miss.length + lost + Object.keys(r.unsupported).length + r.xrefs.length + r.images.length + r.messages.length;
  ed.meta.missing = miss.length + r.xrefs.length + r.images.length; if (!n) return;
  toast(lost ? t('Some objects in this file could not be read.') : t('This drawing needs items that are not on this device.'), { kind: 'warn', ms: 9000, action: { label: t('Details'), run: () => showReport(ed) } });
}
export function showReport(ed: Editor) {
  const r = ed.data.report, cnt = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${k} × ${v}`);
  const sec = (title: string, note: string, items: string[]) => items.length ? h('section', { class: 'ed-rep' }, h('h3', null, title), h('p', { class: 'note' }, note), h('ul', null, ...items.map(i => h('li', null, h('bdi', null, i))))) : null;
  const s = sheet({ title: t('Drawing report'), wide: true, actions: [btn({ label: t('Close'), kind: 'primary', onClick: () => s.close() })], body: h('div', null,
    sec(t('Missing fonts'), t('Shown with a similar font. Add the font in Settings to see the original.'), ed.missing()),
    sec(t('External references'), t('Linked drawings are not inside this file. Their positions are marked.'), r.xrefs.map(q => `${q.name} (${q.path})`)),
    sec(t('Linked images'), t('The pictures are separate files. Their frames are shown.'), r.images),
    sec(t('Preserved, not editable'), t('These stay in the file and in exported copies, but are not drawn or edited here.'), cnt(r.unsupported)),
    sec(t('Not readable'), t('These may be missing from exported copies. Keep the original file.'), cnt(r.lost)),
    sec(t('Reader notes'), t('Messages from the file reader.'), r.messages)) });
}
