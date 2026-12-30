// The English text is the key; a missing translation falls back to it. Digits stay Latin.
import { ar } from './lang/ar';
import { ckb } from './lang/ckb';

export type Lang = 'en' | 'ar' | 'ckb';
const DICT: Record<Lang, Record<string, string>> = { en: {}, ar, ckb };
const KEY = 'axial.lang';
const listeners = new Set<(l: Lang) => void>();

function initial(): Lang {
  if (typeof document === 'undefined' && typeof self !== 'undefined' && (self.name === 'ar' || self.name === 'ckb')) return self.name; // worker
  try {
    const s = localStorage.getItem(KEY);
    if (s === 'en' || s === 'ar' || s === 'ckb') return s;
    const n = navigator.language.toLowerCase();
    if (n.startsWith('ckb') || n.startsWith('ku-iq')) return 'ckb';
    if (n.startsWith('ar')) return 'ar';
  } catch { /* no storage or navigator (tests) */ }
  return 'en';
}
let cur: Lang = initial();

export const lang = (): Lang => cur;
export const dir = (): 'ltr' | 'rtl' => (cur === 'en' ? 'ltr' : 'rtl');

export function t(key: string, vars?: Record<string, string | number>): string {
  const s = DICT[cur][key] ?? key;
  if (!vars) return s;
  // Isolate inserted names so a Latin file name does not reorder an Arabic sentence.
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (cur !== 'en' && typeof vars[k] === 'string' ? `\u2068${vars[k]}\u2069` : String(vars[k])) : m));
}

function apply() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = cur;
  document.documentElement.dir = dir();
}
apply();

export function setLang(l: Lang): void {
  if (l === cur) return;
  cur = l;
  try { localStorage.setItem(KEY, l); } catch { /* private mode */ }
  apply();
  listeners.forEach(f => f(l));
}

/** Returns a function that removes the listener. */
export function onLang(cb: (l: Lang) => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
