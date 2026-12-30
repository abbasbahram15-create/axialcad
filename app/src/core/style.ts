/** Colors, line weights, units, number formatting, hatch pattern definitions. */
import { TRUE_COLOR } from '../contracts';
import { applyV, rotateM } from './geom';

// ---------------------------------------------------------------- colors
const FIX = [0, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0xffffff, 0x808080, 0xc0c0c0];
const GREY = [0x333333, 0x5b5b5b, 0x848484, 0xadadad, 0xd6d6d6, 0xffffff];
/** AutoCAD color index as 0xRRGGBB. */
export function aci(i: number): number {
  if (i >= 250) return GREY[Math.min(5, i - 250)]; if (i < 10) return FIX[Math.max(0, i)];
  const hue = (Math.floor(i / 10) - 1) * 15, v = [255, 165, 127, 76, 38][Math.floor((i % 10) / 2)], s = i % 2 ? 0.5 : 1;
  const f = (n: number) => { const k = (n + hue / 60) % 6; return Math.round(v - v * s * Math.max(0, Math.min(k, 4 - k, 1))); };
  return (f(5) << 16) | (f(3) << 8) | f(1);
}
export const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
/** CSS color for a resolved color number. Index 7 flips with the background. */
export function css(c: number, dark: boolean): string {
  if (c >= TRUE_COLOR) return hex(c & 0xffffff); if (c === 7 || c === 256 || c === 0) return dark ? '#ffffff' : '#000000';
  const v = aci(c); if (dark && v === 0) return '#ffffff'; return hex(v);
}
export const fromHex = (h: string) => TRUE_COLOR | parseInt(h.replace('#', ''), 16);
export const colorName = (c: number) => c === 256 ? 'ByLayer' : c === 0 ? 'ByBlock' : c >= TRUE_COLOR ? hex(c & 0xffffff).toUpperCase() : 'ACI ' + c;
export const LWS = [-1, 0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];

// ---------------------------------------------------------------- units
export interface UnitDef { code: number; id: string; name: string; m: number }
export const UNITS: UnitDef[] = [
  { code: 4, id: 'mm', name: 'Millimeters', m: 0.001 }, { code: 5, id: 'cm', name: 'Centimeters', m: 0.01 }, { code: 6, id: 'm', name: 'Meters', m: 1 }, { code: 14, id: 'dm', name: 'Decimeters', m: 0.1 }, { code: 7, id: 'km', name: 'Kilometers', m: 1000 },
  { code: 1, id: 'in', name: 'Inches', m: 0.0254 }, { code: 2, id: 'ft', name: 'Feet', m: 0.3048 }, { code: 10, id: 'yd', name: 'Yards', m: 0.9144 }, { code: 21, id: 'ftUS', name: 'US survey feet', m: 1200 / 3937 }];
export const unitOf = (code: number): UnitDef | null => UNITS.find(u => u.code === code) ?? null;
export interface MeasureFmt { /** drawing unit code; 0 = unitless */ units: number; /** display unit id, or 'du' for raw drawing units */ show: string; prec: number; /** calibration factor; 1 = none */ cal: number }
const NF = new Map<number, Intl.NumberFormat>();
export const num = (v: number, p: number) => { let f = NF.get(p); if (!f) NF.set(p, f = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: p })); const r = f.format(v); return r === '-0' ? '0' : r; };
/** Factor from drawing units to the display unit, and its label. Falls back to raw "units" when the drawing has none. */
export function display(f: MeasureFmt): { k: number; label: string } {
  const src = unitOf(f.units), dst = UNITS.find(u => u.id === f.show);
  // a calibrated drawing's factor already yields meters when the file has no units
  if (!dst || f.show === 'du') return { k: f.cal, label: src ? src.id : 'units' };
  if (!src) return f.cal === 1 ? { k: 1, label: 'units' } : { k: f.cal / dst.m, label: dst.id };
  return { k: f.cal * src.m / dst.m, label: dst.id };
}
export const fmtLen = (v: number, f: MeasureFmt) => { const d = display(f); return num(v * d.k, f.prec) + ' ' + d.label; };
export const fmtArea = (v: number, f: MeasureFmt) => { const d = display(f); return num(v * d.k * d.k, f.prec) + ' ' + d.label + '²'; };
export const fmtAng = (rad: number, p: number) => num(rad * 180 / Math.PI, p) + '°';
/** "3000", "3 000,5", "1/2", "12'6\"", "5m" are understood; result in drawing units. */
export function parseLen(s: string, units = 0): number | null {
  s = toLatin(s).trim().toLowerCase(); if (!s) return null;
  const ft = s.match(/^(-?)(?:(\d+(?:\.\d+)?)')?\s*-?\s*(?:(\d+(?:\.\d+)?)?(?:\s*(\d+)\/(\d+))?")?$/); const u = unitOf(units);
  if (ft && (ft[2] || ft[3] || ft[4])) { const inches = (+(ft[2] || 0)) * 12 + (+(ft[3] || 0)) + (ft[5] ? +ft[4] / +ft[5] : 0); return (ft[1] ? -1 : 1) * (u ? inches * 0.0254 / u.m : inches); }
  const m = s.replace(/\s+/g, '').match(/^([-+]?[\d.]+(?:e[-+]?\d+)?)(?:\/([\d.]+))?([a-z]*)$/); if (!m) return null; let v = +m[1]; if (m[2]) v /= +m[2]; if (!isFinite(v)) return null;
  if (m[3]) { const q = UNITS.find(x => x.id.toLowerCase() === m[3]); if (!q) return null; if (u) v *= q.m / u.m; } return v;
}
/** Arabic and Persian digits and separators to Latin. */
export const toLatin = (s: string) => s.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0)).replace(/٫/g, '.').replace(/[٬،]/g, ',');

// ---------------------------------------------------------------- hatch patterns
/** Local definition: angle(deg), base x,y, offset along/perp, dashes. Millimeter based. */
type PL = [number, number, number, number, number, ...number[]];
export const PATTERNS: Record<string, PL[]> = {
  ANSI31: [[45, 0, 0, 0, 3.175]], ANSI37: [[45, 0, 0, 0, 3.175], [135, 0, 0, 0, 3.175]],
  LINE: [[0, 0, 0, 0, 3.175]], NET: [[0, 0, 0, 0, 3.175], [90, 0, 0, 0, 3.175]],
  BRICK: [[0, 0, 0, 0, 6.35], [90, 0, 0, 0, 12.7, 6.35, -6.35], [90, 6.35, 0, 0, 12.7, -6.35, 6.35]],
  DASH: [[0, 0, 0, 3.175, 3.175, 3.175, -3.175]], DOTS: [[0, 0, 0, 0.794, 1.588, 0, -1.588]],
  EARTH: [[0, 0, 0, 6.35, 6.35, 6.35, -6.35], [0, 0, 2.381, 6.35, 6.35, 6.35, -6.35], [0, 0, 4.763, 6.35, 6.35, 6.35, -6.35], [90, 0.794, 5.556, 6.35, 6.35, 6.35, -6.35], [90, 3.175, 5.556, 6.35, 6.35, 6.35, -6.35], [90, 5.556, 5.556, 6.35, 6.35, 6.35, -6.35]],
};
/** Contract form: [angle, bx, by, ox, oy, ...dashes] with base and offset in world axes. */
export function patternLines(name: string, scale: number, angle: number): number[][] {
  return (PATTERNS[name] ?? PATTERNS.ANSI31).map(l => {
    const a = l[0] * Math.PI / 180, b = applyV(rotateM(angle), [l[1] * scale, l[2] * scale]), o = applyV(rotateM(angle + a), [l[3] * scale, l[4] * scale]);
    return [a + angle, b[0], b[1], o[0], o[1], ...l.slice(5).map(d => d * scale)];
  });
}
