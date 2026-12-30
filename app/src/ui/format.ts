// Display formatting. Digits stay Latin in every language.
import { t } from '../lib/i18n';
import { h } from './kit';

/** Numbers, units and dates read left to right inside Arabic and Kurdish text. */
export const ltr = (s: string): HTMLElement => h('bdi', { dir: 'ltr' }, s);

export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}

export function fmtDate(ms: number): string {
  const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0');
  return d.toDateString() === new Date().toDateString()
    ? `${p(d.getHours())}:${p(d.getMinutes())}`
    : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function unitName(u: number): string {
  const k = ({ 1: 'Inches', 2: 'Feet', 4: 'Millimeters', 5: 'Centimeters', 6: 'Meters' } as Record<number, string>)[u];
  return k ? t(k) : t('No units');
}

/** Folds case, Latin accents and the Arabic/Kurdish spelling variants people type interchangeably. */
export function fold(s: string): string {
  return s.normalize('NFKD').toLowerCase()
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640\u200c-\u200f]/g, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627') // alef forms
    .replace(/[\u064a\u0649\u06cc\u06ce\u0626]/g, '\u06cc') // yeh forms
    .replace(/[\u0643\u06a9]/g, '\u06a9') // kaf
    .replace(/[\u0629\u0647\u06be\u06d5]/g, '\u0647') // heh, teh marbuta, ae
    .replace(/[\u0624\u06c6]/g, '\u0648')
    .replace(/\u0695/g, '\u0631').replace(/\u06b5/g, '\u0644')
    .replace(/[\u0660-\u0669]/g, c => String(c.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, c => String(c.charCodeAt(0) - 0x6f0));
}
