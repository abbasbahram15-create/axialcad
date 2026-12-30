import type { Ent, V3 } from '../../contracts';
import type { P, Curve } from '../../core/geom';
import { niceStep } from '../../core/snap';
import { parseLen, num, PATTERNS, aci, hex, fromHex, colorName } from '../../core/style';
import { TRUE_COLOR } from '../../contracts';
import { worldCurves } from '../../core/shapes';
import { toEnt } from '../../core/edit';
import { t } from '../../lib/i18n';
import { promptBox, toast, sheet, h, btn } from '../../ui/kit';
import { Cancel, Editor } from '../editor';

export const v3 = (p: P, z = 0): V3 => [p[0], p[1], z];
/** A typed number. Lengths accept units ("3m") and convert to drawing units. Closing the box cancels the tool. */
export async function askNum(ed: Editor, title: string, label: string, value: number, o: { len?: boolean; min?: number } = {}): Promise<number> {
  for (let s = num(value, 6).replace(/,/g, ''); ;) { const r = await promptBox({ title, label, value: s, ok: t('OK') }); if (r === null) throw new Cancel(); const n = parseLen(r, o.len ? ed.doc.units : 0); if (n !== null && n >= (o.min ?? -Infinity)) return n; toast(o.min !== undefined && n !== null ? t('Type a value of at least {n}', { n: o.min }) : t('Type a number'), { kind: 'warn' }); s = r; }
}
export async function askText(title: string, label: string, value = '', multiline = true): Promise<string> { const r = await promptBox({ title, label, value, multiline, ok: t('OK') }); if (r === null || !r.trim()) throw new Cancel(); return r; }
/** Text height that is readable at the current zoom until the user sets one. */
export const textH = (ed: Editor): number => ed.defs.textH ?? (ed.scene.space === 'Model' ? niceStep(11 / ed.view.s) : 2.5);
export const patternNames = Object.keys(PATTERNS);
export const patternScale = (ed: Editor): number => ed.defs.hatchScale ?? niceStep(10 / 3.175 / ed.view.s);
/** Everything visible that can act as an edge, including the contents of blocks. */
export function edges(ed: Editor, es: Ent[]): Ent[] { const out: Ent[] = []; for (const e of es) { if (!ed.doc.shown(e) || ['text', 'mtext', 'dim', 'leader', 'mleader', 'viewport', 'other', 'image', 'point'].includes(e.t)) continue; if (e.t === 'insert') { for (const c of worldCurves(e, ed.doc, () => true, null, 0, [], 3000)) out.push(toEnt(c, e)); } else out.push(e); if (out.length > 6000) break; } return out; }
export const visibleCurves = (ed: Editor): Curve[] => { const r: Curve[] = [], b = ed.scene.worldBox(); for (const e of ed.doc.search(ed.scene.space, b)) if (ed.doc.shown(e) && !['text', 'mtext', 'dim', 'leader', 'mleader', 'hatch', 'viewport', 'point', 'image', 'wipeout'].includes(e.t)) for (const c of worldCurves(e, ed.doc, () => true, null, 0, [], 3000)) r.push(c); return r; };

const HUES = [10, 30, 40, 50, 70, 90, 110, 130, 140, 150, 170, 200, 210, 230, 250, 252, 253, 254];
/** ByLayer / ByBlock / index / true color. Resolves null when closed. */
export function pickColor(value: number, by = true): Promise<number | null> {
  return new Promise(res => {
    let out: number | null = null; const sw = (c: number) => { const b = h('button', { type: 'button', class: 'ed-swatch', title: colorName(c), on: { click: () => { out = c; s.close(); } } }, h('i', { style: { background: hex(aci(c)) } })); b.setAttribute('aria-pressed', String(c === value)); return b; };
    const inp = h('input', { type: 'color', class: 'input', value: value >= TRUE_COLOR ? hex(value & 0xffffff) : '#8b6cff', 'aria-label': t('Custom color') }) as HTMLInputElement;
    const s = sheet({ title: t('Color'), onClose: () => res(out), body: h('div', { class: 'ed-form' }, by ? h('div', { class: 'ed-row' }, btn({ label: t('By layer'), onClick: () => { out = 256; s.close(); } }), btn({ label: t('By block'), onClick: () => { out = 0; s.close(); } })) : null, h('div', { class: 'ed-colors' }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9, ...HUES].map(sw)), h('div', { class: 'ed-row' }, inp, btn({ label: t('Use custom color'), onClick: () => { out = fromHex(inp.value); s.close(); } }))) });
  });
}
export const swatchCss = (c: number) => c >= TRUE_COLOR ? hex(c & 0xffffff) : hex(aci(c === 256 || c === 0 ? 7 : c));
