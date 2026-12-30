/** Entry points of the 3D module. three.js and the converters are loaded on first use. */
import { h, btn, busy, toast } from '../ui/kit';
import { t } from '../lib/i18n';
import { store } from '../lib/store';
import { platform } from '../lib/platform';
import type { Nav } from '../ui/nav';
import type { Ent, BlockD, LayerD, FileMeta } from '../contracts';
import type { SideFiles } from './convert';

export type { Format } from './convert';

function message(host: HTMLElement, nav: Nav, text: string, extra: (Node | null)[] = []) {
  host.replaceChildren(h('div', { class: 'm3d', style: { blockSize: '100%', background: '#0a0d18', color: '#e9ecf8', display: 'flex' } },
    h('div', { class: 'm3d-msg', style: { margin: 'auto', padding: '24px', textAlign: 'center' } },
      h('p', { dir: 'auto', role: 'alert' }, text), ...extra,
      btn({ label: t('Back'), icon: 'back', onClick: () => nav.back() }))));
}

export async function openModel(host: HTMLElement, meta: FileMeta, nav: Nav): Promise<void> {
  // the app shows its own progress while this runs, and Back stays usable
  const side: SideFiles = new Map();
  const marker = h('div', null);
  host.replaceChildren(marker);
  try {
    const [{ loadBytes, drawingSats }, { createViewer }, { satPanel }] = await Promise.all([import('./runtime'), import('./viewer'), import('./export-panel')]);
    const bytes = await store.bytes(meta.id);
    if (!bytes) { message(host, nav, t('The file contents are missing.')); return; }
    const load = async () => {
      try {
        const { model, sats } = await loadBytes(meta.name, bytes, side);
        // the user may have left while the file was being read
        if (!host.firstChild?.isConnected) return;
        host.replaceChildren();
        createViewer(host, model, { title: meta.name, sats, onBack: () => nav.back() });
      } catch (e) {
        const sats = await drawingSats(meta.name, bytes);
        const pickSide = /\.gltf$/i.test(meta.name) ? btn({ label: t('Choose side files'), onClick: async () => {
          try {
            for (const f of await platform.pick('', true)) side.set(f.name, f.bytes);
          } catch (err) { toast((err as Error).message, { kind: 'error' }); return; }
          const again = busy(t('Reading {name}…', { name: meta.name }));
          try { await load(); } finally { again.done(); }
        } }) : null;
        message(host, nav, (e as Error).message, [pickSide, sats.length ? satPanel(sats, () => nav.refresh()) : null]);
      }
    };
    await load();
  } catch (e) {
    message(host, nav, (e as Error).message);
  }
}

/** 3D view of the current drawing's model space, including unsaved edits. */
export async function openDrawing3D(host: HTMLElement, doc: { ents: Ent[]; blocks: BlockD[]; layers: LayerD[]; units: number; name: string }, nav: Nav): Promise<void> {
  const b = busy(t('Building the 3D view…'));
  try {
    const [{ drawingToModel, satBodies }, { createViewer }, { satPanel }] = await Promise.all([import('./drawing'), import('./viewer'), import('./export-panel')]);
    await new Promise(r => setTimeout(r, 30));
    const model = drawingToModel(doc), sats = satBodies(doc.ents, doc.blocks);
    host.replaceChildren();
    if (!model.parts.length && !model.lines.length) {
      message(host, nav, [t('There is nothing in model space that can be shown in 3D.'), ...model.warnings.map(w => t(w))].join(' '), [sats.length ? satPanel(sats) : null]);
      return;
    }
    createViewer(host, model, { title: doc.name, sats, onBack: () => nav.back() });
  } catch (e) {
    message(host, nav, (e as Error).message);
  } finally { b.done(); }
}

export async function openConvertCenter(host: HTMLElement, nav: Nav): Promise<void> {
  const { openCenter } = await import('./center');
  openCenter(host, nav);
}
