/** Identifies CAD input. Kept free of the CAD library so the main thread can use it too. */
import { t } from '../lib/i18n';

export type CadKind = 'dwg' | 'dxf';

/** Identifies the input by its first bytes and rejects anything that is not a complete CAD file. */
export function sniff(bytes: Uint8Array, name: string): CadKind {
  const bad = () => new Error(t('"{name}" is not a DWG or DXF drawing.', { name }));
  if (!bytes || bytes.length === 0) throw new Error(t('"{name}" is empty.', { name }));
  const head = String.fromCharCode(...bytes.subarray(0, 22));
  if (/^AC10\d\d/.test(head) || /^AC1\.\d/.test(head)) {
    if (bytes.length < 512) throw new Error(t('"{name}" is damaged or incomplete.', { name }));
    return 'dwg';
  }
  const tail = String.fromCharCode(...bytes.subarray(Math.max(0, bytes.length - 2048)));
  if (head === 'AutoCAD Binary DXF\r\n\x1a\0') {
    if (!/EOF\0?[\s\0\x1a]*$/.test(tail)) throw new Error(t('"{name}" is damaged or incomplete.', { name }));
    return 'dxf';
  }
  const start = String.fromCharCode(...bytes.subarray(0, 8192)).replace(/^\xef\xbb\xbf/, '');
  if (!/^\s*(999\r?\n[^\n]*\n\s*)*0\r?\n\s*SECTION\r?\n/.test(start)) throw bad();
  if (!/\n[ \t]*0[ \t]*\r?\n[ \t]*EOF[ \t\r\n\0\x1a]*$/.test(tail)) throw new Error(t('"{name}" is damaged or incomplete.', { name }));
  return 'dxf';
}
