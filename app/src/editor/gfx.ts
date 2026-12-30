/** Overlay drawing helper: previews, selection, labels. Coordinates are world; sizes are CSS pixels. */
import type { Ent } from '../contracts';
import { P, Mat, Curve, apply, compose, flatten, scaleOf } from '../core/geom';
import { Painter, DrawOpts } from './render';
import type { Doc } from './doc';

export const C = { sel: '#ae9aff', cur: '#35d6ee', ghost: '#8b6cff', warn: '#f0b44c', text: '#e9ecf8', panel: 'rgba(18,22,41,.92)', line: '#2a3050' };
export interface Stroke { color?: string; width?: number; dash?: number[]; fill?: string; alpha?: number }

export class G {
  constructor(public c: CanvasRenderingContext2D, public M: Mat, public dpr: number, private doc: Doc, private opts: DrawOpts, private W: number, private H: number) {}
  /** World to CSS pixels. */
  px(p: P): P { const q = apply(this.M, p); return [q[0] / this.dpr, q[1] / this.dpr]; }
  /** World units per CSS pixel. */
  get unit() { return this.dpr / scaleOf(this.M); }
  private begin(o: Stroke) { const c = this.c, d = this.dpr; c.save(); c.globalAlpha = o.alpha ?? 1; c.strokeStyle = o.color ?? C.cur; c.lineWidth = (o.width ?? 1.5) * d; c.setLineDash((o.dash ?? []).map(x => x * d)); c.lineJoin = 'round'; c.lineCap = 'round'; c.beginPath(); }
  private end(o: Stroke) { const c = this.c; if (o.fill) { c.fillStyle = o.fill; c.fill('evenodd'); } if (o.width !== 0) c.stroke(); c.restore(); }
  poly(pts: P[], closed = false, o: Stroke = {}) { if (!pts.length) return; this.begin(o); pts.forEach((p, i) => { const q = apply(this.M, p); if (i) this.c.lineTo(q[0], q[1]); else this.c.moveTo(q[0], q[1]); }); if (closed) this.c.closePath(); this.end(o); }
  line(a: P, b: P, o: Stroke = {}) { this.poly([a, b], false, o); }
  curves(cs: Curve[], o: Stroke = {}) { this.begin(o); let last: P | null = null; for (const k of cs) { const f = flatten(k, 0.3 * this.unit); f.forEach((p, i) => { const q = apply(this.M, p); if (i || (last && Math.hypot(last[0] - q[0], last[1] - q[1]) < 0.5)) this.c.lineTo(q[0], q[1]); else this.c.moveTo(q[0], q[1]); last = q; }); } this.end(o); }
  circle(p: P, rpx: number, o: Stroke = {}) { const q = apply(this.M, p); this.begin(o); this.c.arc(q[0], q[1], rpx * this.dpr, 0, 7); this.end(o); }
  square(p: P, h: number, o: Stroke = {}) { const q = apply(this.M, p), s = h * this.dpr; this.begin(o); this.c.rect(q[0] - s, q[1] - s, s * 2, s * 2); this.end(o); }
  /** Entities as they really look, in one color, optionally moved by `m`. Stops after a time budget so previews stay live. */
  ents(es: Iterable<Ent>, m: Mat | null = null, color: string | null = C.ghost, budget = 10) {
    const p = new Painter(this.c, this.doc, { ...this.opts, lweights: false, dpr: this.dpr * 1.6 }, this.W, this.H), M = m ? compose(this.M, m) : this.M, t0 = performance.now(); this.c.save(); this.c.lineCap = 'round'; let i = 0;
    for (const e of es) { if (e.t === 'viewport') p.viewport(e, M); p.ent(e, M, null, 0, color); if ((++i & 31) === 0 && performance.now() - t0 > budget) break; } p.flush(); this.c.restore();
  }
  /** Small readable tag at a world point. */
  label(p: P, s: string, o: { color?: string; bg?: string; dx?: number; dy?: number; center?: boolean; border?: string } = {}) { const q = this.px(p); this.tag(q[0] + (o.dx ?? 0), q[1] + (o.dy ?? 0), s, o); }
  tag(x: number, y: number, s: string, o: { color?: string; bg?: string; center?: boolean; border?: string } = {}) {
    const c = this.c; c.save(); c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.font = '500 12.5px system-ui, "Noto Sans Arabic", sans-serif'; c.direction = /[\u0590-\u08ff]/.test(s) ? 'rtl' : 'ltr'; c.textAlign = 'center'; c.textBaseline = 'middle';
    const ls = s.split('\n'), w = Math.max(...ls.map(l => c.measureText(l).width)) + 14, h = ls.length * 17 + 6; let cx = o.center ? x : x + w / 2, cy = y; const W = this.W / this.dpr, H = this.H / this.dpr; if (cx > -w && cx < W + w && cy > -h && cy < H + h) { cx = Math.min(W - w / 2 - 4, Math.max(w / 2 + 4, cx)); cy = Math.min(H - h / 2 - 4, Math.max(h / 2 + 4, cy)); }
    c.fillStyle = o.bg ?? C.panel; c.beginPath(); c.roundRect(cx - w / 2, cy - h / 2, w, h, 4); c.fill(); if (o.border) { c.strokeStyle = o.border; c.lineWidth = 1; c.stroke(); } c.fillStyle = o.color ?? C.text; ls.forEach((l, i) => c.fillText(l, cx, cy - h / 2 + 11.5 + i * 17)); c.restore();
  }
}
