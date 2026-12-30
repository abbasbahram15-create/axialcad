/** Output chooser used by the conversion center and the viewer: states units, size and losses before writing. */
import { h, btn, toast, busy } from '../ui/kit';
import { t } from '../lib/i18n';
import { platform } from '../lib/platform';
import { store } from '../lib/store';
import { createCadClient } from '../cad/client';
import { EXPORTS, UNITS, FORMATS, planExport, exportModel, unitIdOf, type ExportId, type ExportFile, type UnitId, type Model } from './convert';
import { injectStyle } from './style';

/** choices that exist only to explain why they cannot be written */
const BLOCKED = ['STEP', 'IGES', 'FBX', 'ACIS SAB', 'ACIS SAT', 'Parasolid X_T / X_B', 'JT'];

function outputButtons(make: () => Promise<ExportFile>, onAdded?: () => void): HTMLElement {
  const notes = h('div', { class: 'm3x-warn', role: 'status', hidden: true });
  const run = (deliver: (f: ExportFile) => Promise<string | null>) => async () => {
    const b = busy(t('Converting…'));
    let file: ExportFile;
    // let the spinner paint before the synchronous work
    try { await new Promise(r => setTimeout(r, 30)); file = await make(); }
    catch (e) { toast((e as Error).message, { kind: 'error' }); return; }
    finally { b.done(); }
    try {
      const msg = await deliver(file);
      if (msg === null) return;
      notes.hidden = false;
      notes.replaceChildren(h('strong', { dir: 'auto' }, msg), h('ul', null, ...file.warnings.map(w => h('li', { dir: 'auto' }, w))));
      toast(msg);
    } catch (e) { toast((e as Error).message, { kind: 'error' }); }
  };
  const row = h('div', { class: 'm3x-row' },
    btn({ label: t('Save'), icon: 'download', kind: 'primary', onClick: run(async f => await platform.save(f.name, f.mime, f.bytes) ? t('Saved {name}', { name: f.name }) : null) }),
    platform.canShare() ? btn({ label: t('Share'), icon: 'share', onClick: run(async f => {
      if (await platform.share(f.name, f.mime, f.bytes)) return t('Shared {name}', { name: f.name });
      toast(t('Sharing this file type is not available. Use Save instead.'), { kind: 'warn' });
      return null;
    }) }) : null,
    btn({ label: t('Add to library'), icon: 'convert', onClick: run(async f => {
      await store.create(f.name, f.bytes);
      onAdded?.();
      return t('Added {name} to the library', { name: f.name });
    }) }));
  return h('div', { class: 'm3x' }, row, notes);
}

export function satPanel(sats: { name: string; text: string }[], onAdded?: () => void): HTMLElement {
  return h('div', { class: 'm3x' },
    h('h3', null, t('ACIS SAT bodies stored in the drawing')),
    h('p', null, t('The SAT text is copied out unchanged. This is an extraction, not a conversion.')),
    ...sats.slice(0, 20).map(s => h('div', { class: 'm3x' }, h('bdi', null, s.name),
      outputButtons(async () => ({ name: s.name, mime: 'application/octet-stream', bytes: new TextEncoder().encode(s.text), warnings: [] }), onAdded))),
    sats.length > 20 ? h('p', null, t('{n} more bodies are not listed.', { n: sats.length - 20 })) : null);
}

export function exportPanel(model: Model, sats: { name: string; text: string }[], onAdded?: () => void): HTMLElement {
  injectStyle();
  let id: ExportId | string = 'stl';
  let sourceUnit: UnitId = 'mm';
  let unit: UnitId = unitIdOf(model.mmPerUnit) ?? 'mm';
  const body = h('div', { class: 'm3x' });
  const select = <T extends string>(label: string, value: T, options: [T, string][], on: (v: T) => void) => {
    const s = h('select', { value }, ...options.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
    s.addEventListener('change', () => { on(s.value as T); render(); });
    return h('label', { class: 'm3x' }, h('span', null, label), s);
  };
  const unitOptions = (Object.keys(UNITS) as UnitId[]).map(u => [u, u] as [UnitId, string]);
  function render() {
    const formats: [string, string][] = [...EXPORTS.map(e => [e.id, e.name] as [string, string]), ...BLOCKED.map(b => [b, `${b} (${t('not available')})`] as [string, string])];
    const nodes: HTMLElement[] = [select('' + t('Output format'), id, formats, v => { id = v; })];
    const spec = EXPORTS.find(e => e.id === id);
    if (!spec) {
      const f = FORMATS.find(x => x.name === id || (id === 'ACIS SAB' && x.ext.includes('sab')) || (id === 'ACIS SAT' && x.ext.includes('sat')));
      nodes.push(h('div', { class: 'm3x-warn', role: 'alert' }, h('strong', null, t('AxialCad cannot write {name}.', { name: id })), h('p', { dir: 'auto' }, t(f?.note ?? ''))));
    } else {
      if (model.mmPerUnit === null) nodes.push(select(t('The source file has no unit. One source unit is:'), sourceUnit, unitOptions, v => { sourceUnit = v; }));
      if (!spec.fixedUnit) nodes.push(select(t('Write numbers in'), unit, unitOptions, v => { unit = v; }));
      const o = { sourceUnit, unit, cad: createCadClient };
      const plan = planExport(model, spec.id, o);
      nodes.push(h('dl', null,
        h('dt', null, t('Input units')), h('dd', null, plan.assumed ? t('{unit} (chosen by you)', { unit: plan.inputUnit }) : plan.inputUnit),
        h('dt', null, t('Output units')), h('dd', null, spec.fixedUnit ? t('meters (fixed by glTF), Y-up') : plan.outputUnit),
        h('dt', null, t('Triangles')), h('dd', null, plan.triangles.toLocaleString('en'))),
      h('div', { class: 'm3x-warn' }, h('span', null, t('Not carried over:')), h('ul', null, ...plan.lost.map(x => h('li', null, t(x))))),
      outputButtons(() => exportModel(model, spec.id, o), onAdded));
    }
    if (sats.length) nodes.push(satPanel(sats, onAdded));
    body.replaceChildren(...nodes);
  }
  render();
  return body;
}
