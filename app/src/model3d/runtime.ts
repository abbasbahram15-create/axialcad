/** Browser-side runners: the OpenCascade worker and the DWG/DXF worker. */
import { createCadClient } from '../cad/client';
import { t } from '../lib/i18n';
import { OCCT_PARAMS, ConvertError, importModel, extOf, type Model, type OcctRunner, type SideFiles } from './convert';
import { satBodies } from './drawing';

const runOcct: OcctRunner = (kind, bytes) => new Promise((resolve, reject) => {
  // one worker per file: the wasm heap is returned afterwards and a crash cannot poison the next import
  const w = new Worker('./occt-worker.js');
  const done = () => { clearTimeout(timer); w.terminate(); };
  const timer = setTimeout(() => { done(); reject(new ConvertError(t('The file took too long to read and was stopped.'))); }, 180_000);
  w.onmessage = e => { done(); e.data.error ? reject(new ConvertError(t('The file could not be read ({reason}).', { reason: e.data.error }))) : resolve(e.data.result); };
  w.onerror = e => { done(); reject(new ConvertError(t('The file could not be read ({reason}).', { reason: e.message || 'worker stopped' }))); };
  w.postMessage({ id: 1, kind, bytes, params: OCCT_PARAMS });
});

export interface Loaded { model: Model; sats: { name: string; text: string }[] }

export async function loadBytes(name: string, bytes: Uint8Array, side?: SideFiles): Promise<Loaded> {
  let sats: Loaded['sats'] = [];
  const model = await importModel(name, bytes, {
    side, occt: runOcct,
    openDrawing: async (b, n) => {
      const cad = createCadClient();
      try {
        const doc = await cad.open(b, n);
        sats = satBodies(doc.ents, doc.blocks);
        return doc;
      } finally { cad.dispose(); }
    },
  });
  return { model, sats };
}

/** A drawing that holds only ACIS bodies cannot be tessellated but its SAT text can still be extracted. */
export async function drawingSats(name: string, bytes: Uint8Array): Promise<Loaded['sats']> {
  if (!['dwg', 'dxf'].includes(extOf(name))) return [];
  const cad = createCadClient();
  try { const d = await cad.open(bytes, name); return satBodies(d.ents, d.blocks); }
  catch { return []; }
  finally { cad.dispose(); }
}
