/** TEXT %% codes and MTEXT formatting. Layout needs only a width function, so it runs without a DOM. */
import { TRUE_COLOR } from '../contracts';

export interface Run { s: string; h: number; font: string | null; bold: boolean; italic: boolean; under: boolean; over: boolean; strike: boolean; color: number | null; wf: number; obl: number; /** vertical shift, fraction of h */ dy: number; brk?: boolean; stack?: [string, string, string] }
/** width of s at unit cap height */
export type MeasureFn = (s: string, font: string | null, bold: boolean, italic: boolean) => number;

export const plainCodes = (s: string) => s.replace(/%%(\d{3}|[cdpuo%])/gi, (_, c) => { const k = c.toLowerCase(); return k === 'c' ? '⌀' : k === 'd' ? '°' : k === 'p' ? '±' : k === 'u' || k === 'o' ? '' : k === '%' ? '%' : String.fromCharCode(+c); }).replace(/\\U\+([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

export function parseMText(src: string, height: number): Run[] {
  const out: Run[] = []; type St = Omit<Run, 's'>;
  let st: St = { h: height, font: null, bold: false, italic: false, under: false, over: false, strike: false, color: null, wf: 1, obl: 0, dy: 0 }; const stack: St[] = []; let buf = '';
  const flush = () => { if (buf) { out.push({ ...st, s: plainCodes(buf) }); buf = ''; } };
  const arg = (i: number): [string, number] => { const e = src.indexOf(';', i); return e < 0 ? [src.slice(i), src.length] : [src.slice(i, e), e + 1]; };
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === '{') { flush(); stack.push({ ...st }); i++; continue; }
    if (c === '}') { flush(); if (stack.length) st = stack.pop()!; i++; continue; }
    if (c === '\n') { flush(); out.push({ ...st, s: '', brk: true }); i++; continue; } if (c === '\r') { i++; continue; }
    if (c === '^' && src[i + 1]) { const n = src[i + 1]; if (n === 'J') { flush(); out.push({ ...st, s: '', brk: true }); i += 2; continue; } if (n === 'I') { buf += '    '; i += 2; continue; } if (n === 'M') { i += 2; continue; } if (n === ' ') { buf += '^'; i += 2; continue; } }
    if (c !== '\\' || i + 1 >= src.length) { buf += c; i++; continue; }
    const k = src[i + 1]; i += 2;
    switch (k) {
      case '\\': case '{': case '}': buf += k; break;
      case 'P': case 'X': case 'N': flush(); out.push({ ...st, s: '', brk: true }); break;
      case '~': buf += '\u00a0'; break;
      case 'L': flush(); st = { ...st, under: true }; break; case 'l': flush(); st = { ...st, under: false }; break;
      case 'O': flush(); st = { ...st, over: true }; break; case 'o': flush(); st = { ...st, over: false }; break;
      case 'K': flush(); st = { ...st, strike: true }; break; case 'k': flush(); st = { ...st, strike: false }; break;
      case 'H': { flush(); const [a, n] = arg(i); i = n; const v = parseFloat(a); if (v > 0) st = { ...st, h: /x$/i.test(a) ? st.h * v : v }; break; }
      case 'W': { flush(); const [a, n] = arg(i); i = n; const v = parseFloat(a); if (v > 0) st = { ...st, wf: /x$/i.test(a) ? st.wf * v : v }; break; }
      case 'Q': { flush(); const [a, n] = arg(i); i = n; st = { ...st, obl: (parseFloat(a) || 0) * Math.PI / 180 }; break; }
      case 'T': { const [, n] = arg(i); i = n; break; }
      case 'A': { flush(); const [, n] = arg(i); i = n; break; }
      case 'p': { const [, n] = arg(i); i = n; break; }
      case 'C': { flush(); const [a, n] = arg(i); i = n; const v = parseInt(a); st = { ...st, color: isNaN(v) ? null : v }; break; }
      case 'c': { flush(); const [a, n] = arg(i); i = n; const v = parseInt(a) || 0; st = { ...st, color: TRUE_COLOR | ((v & 255) << 16) | (v & 0xff00) | ((v >> 16) & 255) }; break; }
      case 'f': case 'F': { flush(); const [a, n] = arg(i); i = n; const p = a.split('|'); st = { ...st, font: p[0] || null, bold: p.includes('b1'), italic: p.includes('i1') }; break; }
      case 'S': { flush(); const [a, n] = arg(i); i = n; const m = a.match(/^(.*?)([\^\/#])(.*)$/s); if (m) out.push({ ...st, s: '', stack: [plainCodes(m[1]), m[2], plainCodes(m[3].trimStart())] }); else buf += a; break; }
      case 'U': { const m = src.slice(i).match(/^\+([0-9A-Fa-f]{4})/); if (m) { buf += String.fromCharCode(parseInt(m[1], 16)); i += 5; } else buf += '\\U'; break; }
      case 'M': { const m = src.slice(i).match(/^\+\d[0-9A-Fa-f]{4}/); if (m) { buf += '□'; i += 6; } break; }
      default: buf += '\\' + k;
    }
  }
  flush(); return out;
}
export const mtextPlain = (s: string) => parseMText(s, 1).map(r => r.brk ? '\n' : r.stack ? r.stack[0] + (r.stack[1] === '^' ? ' ' : '/') + r.stack[2] : r.s).join('');
export const mtextEscape = (s: string) => s.replace(/([\\{}])/g, '\\$1').replace(/\r?\n/g, '\\P');

/** Positioned piece in the text's local frame: x right, y up, origin at the attachment point. */
export interface Piece { x: number; y: number; w: number; r: Run; line?: [number, number, number, number] }
export function layoutMText(s: string, height: number, width: number, attach: number, ls: number, measure: MeasureFn): { pieces: Piece[]; box: [number, number, number, number]; approxRtl: boolean } {
  const runs = parseMText(s, height), lines: { items: { r: Run; w: number }[]; w: number; h: number }[] = [{ items: [], w: 0, h: 0 }]; const W = (t: string, r: Run) => measure(t, r.font, r.bold, r.italic) * r.h * r.wf;
  const cur = () => lines[lines.length - 1], put = (r: Run, w: number) => { const l = cur(); l.items.push({ r, w }); l.w += w; l.h = Math.max(l.h, r.h); };
  const rtl = /[\u0590-\u08ff\ufb1d-\ufefc]/;
  for (const r of runs) {
    if (r.brk) { lines.push({ items: [], w: 0, h: 0 }); continue; }
    if (r.stack) { const h = r.h * 0.7, a = { ...r, h, stack: undefined, s: r.stack[0] }, b = { ...r, h, stack: undefined, s: r.stack[2] }; const w = Math.max(W(a.s, a), W(b.s, b)) + r.h * 0.15; put(r, w); continue; }
    if (width <= 0) { put(r, W(r.s, r)); continue; }
    let acc = ''; for (const word of r.s.split(/(?<= )/)) { if (cur().w + W((acc + word).trimEnd(), r) > width * 1.0001 && (acc || cur().items.length)) { if (acc) put({ ...r, s: acc }, W(acc, r)); lines.push({ items: [], w: 0, h: 0 }); acc = word; } else acc += word; } if (acc) put({ ...r, s: acc }, W(acc, r));
  }
  const col = (attach - 1) % 3, row = Math.floor((attach - 1) / 3), step = height * (5 / 3) * (ls || 1); let total = 0; const tops: number[] = [];
  lines.forEach((l, i) => { const h = l.h || height; if (!i) { tops.push(h); total = h; } else { const d = Math.max(step, h * (5 / 3) * (ls || 1)); total += d; tops.push(total); } });
  const y0 = row === 0 ? 0 : row === 1 ? total / 2 : total, pieces: Piece[] = []; let x0 = Infinity, x1 = -Infinity;
  lines.forEach((l, i) => {
    const w = l.w, sx = col === 0 ? 0 : col === 1 ? -w / 2 : -w, by = y0 - tops[i]; x0 = Math.min(x0, sx); x1 = Math.max(x1, sx + w);
    const R = l.items.some(t => rtl.test(t.r.s)), items = R ? [...l.items].reverse() : l.items; let x = R && col === 0 && width > 0 ? 0 : sx;
    for (const t of items) {
      if (t.r.stack) { const r = t.r, h = r.h * 0.7, a = { ...r, h, stack: undefined, s: r.stack![0] }, b = { ...r, h, stack: undefined, s: r.stack![2] }; pieces.push({ x, y: by + r.h * 0.62, w: W(a.s, a), r: a }, { x, y: by - r.h * 0.32, w: W(b.s, b), r: b }); if (r.stack![1] !== '^') pieces.push({ x, y: by, w: 0, r: { ...a, s: '' }, line: [x, by + r.h * 0.5, x + t.w - r.h * 0.1, by + r.h * 0.5] }); }
      else pieces.push({ x, y: by, w: t.w, r: t.r }); x += t.w;
    }
  });
  if (!(x1 > x0)) { x0 = 0; x1 = height; } return { pieces, box: [x0, y0 - total - height * 0.3, x1, y0], approxRtl: false };
}
/** Fallback width for tests and before fonts are ready. */
export const roughMeasure: MeasureFn = s => { let w = 0; for (const c of s) w += /[ilI.,:;'|!]/.test(c) ? 0.42 : c === ' ' ? 0.4 : /[MW@]/.test(c) ? 1.2 : 0.8; return w; };
