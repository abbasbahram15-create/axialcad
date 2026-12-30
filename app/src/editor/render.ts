/** Canvas renderer. All math stays in doubles until the last step, so large site coordinates don't jitter. */
import type { Ent, LayerD, ViewportE } from '../contracts';
import { BYLAYER, BYBLOCK } from '../contracts';
import { Mat, P, Box, Curve, apply, compose, invert, scaleOf, det, translate, rotateM, boxHit, isSimilar, at, TAU } from '../core/geom';
import { Shape, hatchSegs, TextLine } from '../core/shapes';
import { css } from '../core/style';
import type { Doc } from './doc';

export interface View { x: number; y: number; /** px per unit */ s: number }
export interface Inh { color: number; lt: string; lw: number; layer: string }
export interface DrawOpts { bg: string; dark: boolean; lweights: boolean; tint?: (e: Ent) => string | null; mono?: string; images?: (path: string) => CanvasImageSource | null; dpr: number; frozen?: string[]; /** plot: hide non-plot layers */ plot?: boolean; minText?: number; lwScale?: number }
export const viewMat = (v: View, w: number, h: number): Mat => [v.s, 0, 0, -v.s, w / 2 - v.x * v.s, h / 2 + v.y * v.s];

/** Cap height as a share of font size, for sizing CAD text. */
const capCache = new Map<string, number>();
export function capRatio(font: string): number { let r = capCache.get(font); if (r) return r; const c = measureCtx(); c.font = `100px ${font}`; const m = c.measureText('H'); r = (m.actualBoundingBoxAscent || 72) / 100; if (!(r > 0.3 && r < 1.2)) r = 0.72; capCache.set(font, r); return r; }
let mctx: CanvasRenderingContext2D | null = null; const measureCtx = () => mctx ??= document.createElement('canvas').getContext('2d')!;
const wCache = new Map<string, number>();
/** Advance width at unit cap height. */
export function measureText(s: string, font: string | null, bold: boolean, italic: boolean): number { const f = font || 'sans-serif', k = (bold ? 'b' : '') + (italic ? 'i' : '') + f + '\u0001' + s; let w = wCache.get(k); if (w === undefined) { const c = measureCtx(); c.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}100px ${f}`; w = c.measureText(s).width / 100 / capRatio(f); if (wCache.size > 40000) wCache.clear(); wCache.set(k, w); } return w; }
export const resetFonts = () => { capCache.clear(); wCache.clear(); };

export class Painter {
  private style = ''; private open = false; private segs = 0; private view!: Box;
  constructor(public c: CanvasRenderingContext2D, private doc: Doc, private o: DrawOpts, private W: number, private H: number) { this.view = { minX: 0, minY: 0, maxX: W, maxY: H }; }
  flush() { if (this.open) { this.c.stroke(); this.open = false; this.segs = 0; } }
  private resolve(e: Ent, inh: Inh | null) {
    const layer = e.layer === '0' && inh ? inh.layer : e.layer, l: LayerD = this.doc.layer(layer);
    const color = e.color === BYLAYER ? l.color : e.color === BYBLOCK ? inh ? inh.color : 7 : e.color, lk = e.lt.toLowerCase(), lt = lk === 'bylayer' ? l.lt : lk === 'byblock' ? inh?.lt ?? 'Continuous' : e.lt, lw = e.lw === -1 ? l.lw : e.lw === -2 ? inh?.lw ?? -3 : e.lw;
    return { color, lt, lw, layer };
  }
  private pen(color: string, wpx: number, dash: number[] | null) { const k = color + '|' + wpx.toFixed(1) + '|' + (dash ? dash.join(',') : ''); if (k !== this.style || this.segs > 4000) { this.flush(); if (k !== this.style) { this.c.strokeStyle = color; this.c.lineWidth = wpx; this.c.setLineDash(dash ?? []); this.style = k; } } if (!this.open) { this.c.beginPath(); this.open = true; } }
  private trace(cs: Curve[], M: Mat, join: boolean, start = true) {
    const c = this.c, s = scaleOf(M); let px = NaN, py = NaN; const V = this.view, pad = 64;
    for (let i = 0; i < cs.length; i++) {
      const k = cs[i]; let a: P;
      if (k.k === 'seg') {
        a = apply(M, k.a); let b = apply(M, k.b); const clip = Math.abs(a[0]) + Math.abs(a[1]) + Math.abs(b[0]) + Math.abs(b[1]) > 60000; if (clip) { const q = clipSeg(a, b, { minX: V.minX - 200, minY: V.minY - 200, maxX: V.maxX + 200, maxY: V.maxY + 200 }); if (!q) { px = NaN; continue; } a = q[0]; b = q[1]; }
        else if ((a[0] < -pad && b[0] < -pad) || (a[1] < -pad && b[1] < -pad) || (a[0] > V.maxX + pad && b[0] > V.maxX + pad) || (a[1] > V.maxY + pad && b[1] > V.maxY + pad)) { if (start) { px = NaN; continue; } }
        if (!(join && Math.abs(a[0] - px) < 0.01 && Math.abs(a[1] - py) < 0.01) && (start || i === 0)) c.moveTo(a[0], a[1]); else if (!start && i) c.lineTo(a[0], a[1]); c.lineTo(b[0], b[1]); px = b[0]; py = b[1]; this.segs++; continue;
      }
      const r = k.k === 'arc' ? k.r * s : k.k === 'ell' ? Math.max(Math.hypot(k.u[0], k.u[1]), Math.hypot(k.v[0], k.v[1])) * s : 0;
      let n: number, t0 = 0, t1 = 1; if (k.k === 'nurb') { const fl = (k.fl ?? (at(k, 0), null)); n = fl ? fl.t.length - 1 : Math.min(6000, Math.max(16, (k.ctrl.length - k.deg) * 24)); }
      else { const sw = k.a1 - k.a0; n = Math.min(4000, Math.max(sw > 3 ? 8 : 2, Math.ceil(sw / (r > 0.3 ? 2 * Math.acos(Math.max(0, 1 - 0.15 / Math.max(r, 0.3))) : 2)))); if (r > 20000 && start) { [t0, t1] = visibleRange(k, M, V); if (t1 <= t0) { px = NaN; continue; } n = 512; } }
      for (let j = 0; j <= n; j++) { const q = apply(M, at(k, t0 + (t1 - t0) * j / n)); if (!j) { if (!(join && Math.abs(q[0] - px) < 0.01 && Math.abs(q[1] - py) < 0.01)) { if (start || i === 0) c.moveTo(q[0], q[1]); else c.lineTo(q[0], q[1]); } } else c.lineTo(q[0], q[1]); px = q[0]; py = q[1]; }
      this.segs += n;
    }
  }
  private text(t: TextLine[], M: Mat, color: string) {
    this.flush(); const c = this.c; c.textBaseline = 'alphabetic';
    for (const l of t) {
      const m = compose(M, l.m), up = Math.hypot(m[2], m[3]) * l.h; if (!l.s.trim()) continue; const min = this.o.minText ?? 2.4;
      if (up < min) { if (up < 0.7) continue; const a = apply(m, [0, l.h * 0.5]), b = apply(m, [l.w, l.h * 0.5]); c.save(); c.setLineDash([]); c.globalAlpha *= 0.45; c.strokeStyle = l.color !== null ? css(l.color, this.o.dark) : color; c.lineWidth = Math.max(0.6, up * 0.6); c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); c.restore(); this.style = ''; continue; }
      const cap = capRatio(l.font), fs = l.h / cap, k = 100, z = fs / k, o = Math.tan(l.obl || 0); // draw at 100px and scale: avoids tiny or huge font sizes
      c.save(); c.transform(m[0] * z * l.wf, m[1] * z * l.wf, -(m[2] + m[0] * o) * z, -(m[3] + m[1] * o) * z, m[4], m[5]); c.font = `${l.italic ? 'italic ' : ''}${l.bold ? 'bold ' : ''}${k}px ${l.font}`; c.fillStyle = l.color !== null && !this.o.mono ? css(l.color, this.o.dark) : color; c.textAlign = 'left'; c.direction = /^[^A-Za-z\u0590-\u08ff]*[\u0590-\u08ff]/.test(l.s) ? 'rtl' : 'ltr'; if (c.direction === 'rtl') { c.textAlign = 'left'; } c.fillText(l.s, 0, 0); c.restore();
    }
  }
  /** M maps entity space to canvas px. `z` is px per drawing unit of the outermost space (for linetypes). */
  ent(e: Ent, M: Mat, inh: Inh | null, depth = 0, override: string | null = null, z = scaleOf(M)) {
    const st = this.resolve(e, inh); if (depth) { const l = this.doc.layer(st.layer); if (!l.on || l.frozen || e.hidden) return; if (this.o.frozen?.some(f => f.toLowerCase() === st.layer.toLowerCase())) return; } if (this.o.plot && !this.doc.layer(st.layer).plot) return;
    const color = override ?? this.o.mono ?? css(st.color, this.o.dark), dpr = this.o.dpr; const wmm = st.lw > 0 ? st.lw / 100 : st.lw === 0 ? 0 : 0.25; const w = this.o.lweights ? Math.max(1 * dpr, wmm * 3.78 * dpr * (this.o.lwScale ?? 1)) : 1 * dpr;
    for (const s of this.doc.shapes(e)) this.shape(s, e, M, st, color, w, depth, override, z);
  }
  private dash(lt: string, e: Ent, z: number): number[] | null { const k = lt.toLowerCase(); if (k === 'continuous' || !k) return null; const d = this.doc.ltypes.get(k)?.dashes; if (!d || !d.length) return null; const f = this.doc.ltscale * (e.lts || 1) * z, tot = d.reduce((a, b) => a + Math.abs(b), 0) * f; if (tot < 5 * this.o.dpr || tot > 1e5) return null; const r: number[] = []; for (const x of d) { const v = Math.abs(x) * f; if (x === 0) r.push(1.5 * this.o.dpr); else if ((r.length % 2 === 0) === (x > 0)) r.push(v); else if (r.length) r[r.length - 1] += v; else { r.push(0.01, v); } } if (r.length % 2) r.push(0.01); return r; }
  private shape(s: Shape, e: Ent, M: Mat, st: Inh, color: string, w: number, depth: number, ov: string | null, z: number) {
    const c = this.c;
    switch (s.k) {
      case 'path': this.pen(color, w, s.solid ? null : this.dash(st.lt, e, z)); this.trace(s.c, M, s.join); break;
      case 'wide': { this.flush(); c.save(); c.setLineDash([]); c.strokeStyle = color; c.lineJoin = 'miter'; c.lineWidth = Math.max(w, s.w * scaleOf(M)); c.beginPath(); s.pts.forEach((p, i) => { const q = apply(M, p); if (i) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]); }); if ('closed' in e && (e as any).closed) c.closePath(); c.stroke(); c.restore(); this.style = ''; break; }
      case 'fill': this.flush(); c.fillStyle = color; c.beginPath(); for (const l of s.loops) { this.trace(l, M, true, false); c.closePath(); } if (e.t === 'hatch' && !ov) { c.globalAlpha = 0.85; c.fill('evenodd'); c.globalAlpha = 1; } else c.fill('evenodd'); break;
      case 'hatch': {
        if (!s.segs) s.segs = hatchSegs(s.loops, s.lines); let gap = Infinity; for (const l of s.lines) { const n = Math.abs(-Math.sin(l[0]) * l[3] + Math.cos(l[0]) * l[4]); if (n) gap = Math.min(gap, n); }
        if (s.segs === 'dense' || gap * scaleOf(M) < 2.2 * this.o.dpr) { this.flush(); c.fillStyle = color; c.beginPath(); for (const l of s.loops) { this.trace(l, M, true, false); c.closePath(); } c.globalAlpha = 0.28; c.fill('evenodd'); c.globalAlpha = 1; break; }
        this.pen(color, Math.min(w, 1 * this.o.dpr), null); const g = s.segs, V = this.view; for (let i = 0; i < g.length; i += 4) { const x0 = M[0] * g[i] + M[2] * g[i + 1] + M[4], y0 = M[1] * g[i] + M[3] * g[i + 1] + M[5], x1 = M[0] * g[i + 2] + M[2] * g[i + 3] + M[4], y1 = M[1] * g[i + 2] + M[3] * g[i + 3] + M[5]; if ((x0 < 0 && x1 < 0) || (y0 < 0 && y1 < 0) || (x0 > V.maxX && x1 > V.maxX) || (y0 > V.maxY && y1 > V.maxY)) continue; c.moveTo(x0, y0); c.lineTo(x1, y1); if (++this.segs > 8000) { this.pen(color, Math.min(w, 1 * this.o.dpr), null); } } break;
      }
      case 'text': this.text(s.t, M, color); break;
      case 'dot': { const p = apply(M, s.p), r = 2.5 * this.o.dpr; this.pen(color, w, null); c.moveTo(p[0] - r, p[1]); c.lineTo(p[0] + r, p[1]); c.moveTo(p[0], p[1] - r); c.lineTo(p[0], p[1] + r); break; }
      case 'mask': this.flush(); c.fillStyle = this.o.bg; c.beginPath(); s.pts.forEach((p, i) => { const q = apply(M, p); if (i) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]); }); c.fill(); break;
      case 'img': { const im = this.o.images?.(s.path); const q = s.pts.map(p => apply(M, p)); if (im) { this.flush(); const iw = (im as any).width, ih = (im as any).height; c.save(); c.transform((q[1][0] - q[0][0]) / iw, (q[1][1] - q[0][1]) / iw, (q[0][0] - q[3][0]) / ih, (q[0][1] - q[3][1]) / ih, q[3][0], q[3][1]); c.drawImage(im, 0, 0); c.restore(); this.style = ''; } else { this.pen(color, w, [6 * this.o.dpr, 4 * this.o.dpr]); for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [0, 2], [1, 3]]) { c.moveTo(q[a][0], q[a][1]); c.lineTo(q[b][0], q[b][1]); } } break; }
      case 'ins': {
        const b = this.doc.block(s.block); if (depth > 12) break; if (!b || (!b.ents.length && b.xref !== null)) { if (b?.xref !== null || !b) { const p = apply(M, s.base), r = 7 * this.o.dpr; this.pen('#ffb454', w, null); c.moveTo(p[0] - r, p[1] - r); c.lineTo(p[0] + r, p[1] + r); c.moveTo(p[0] - r, p[1] + r); c.lineTo(p[0] + r, p[1] - r); } break; }
        const bb = this.doc.blockBox(s.block); for (const m of s.mats) { const N = compose(M, m); if (bb) { const q = [apply(N, [bb.minX, bb.minY]), apply(N, [bb.maxX, bb.minY]), apply(N, [bb.maxX, bb.maxY]), apply(N, [bb.minX, bb.maxY])]; const x0 = Math.min(q[0][0], q[1][0], q[2][0], q[3][0]), x1 = Math.max(q[0][0], q[1][0], q[2][0], q[3][0]), y0 = Math.min(q[0][1], q[1][1], q[2][1], q[3][1]), y1 = Math.max(q[0][1], q[1][1], q[2][1], q[3][1]); if (x1 < 0 || y1 < 0 || x0 > this.view.maxX || y0 > this.view.maxY) continue; if (x1 - x0 < 2 && y1 - y0 < 2) { this.flush(); c.fillStyle = color; c.fillRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)); continue; } }
          for (const x of b.ents) { if (x.t === 'text' && x.attTag) continue; this.ent(x, N, st, depth + 1, ov, z); } }
        for (const a of s.attribs) this.ent(a, M, st, depth + 1, ov, z); break;
      }
      case 'vp': break;
    }
  }
  /** Model space seen through a paper-space viewport. */
  viewport(v: ViewportE, M: Mat) {
    this.flush(); if (!v.on || !(v.vh > 0)) return; const c = this.c, k = v.h / v.vh, N = compose(M, compose(translate(v.c[0], v.c[1]), compose([k, 0, 0, k, 0, 0], compose(rotateM(v.twist), translate(-v.vc[0], -v.vc[1])))));
    const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => apply(M, [v.c[0] + x * v.w / 2, v.c[1] + y * v.h / 2])); c.save(); c.beginPath(); q.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.closePath(); c.clip();
    const I = invert(N), w = q.map(p => apply(I, p)), b: Box = { minX: Math.min(...w.map(p => p[0])), minY: Math.min(...w.map(p => p[1])), maxX: Math.max(...w.map(p => p[0])), maxY: Math.max(...w.map(p => p[1])) }; const old = this.o.frozen; this.o.frozen = v.frozen;
    const es = this.doc.search('Model', b).filter(e => this.doc.shown(e, v.frozen)).sort((a, d) => this.doc.ord.get(a.id)! - this.doc.ord.get(d.id)!); this.style = ''; for (const e of es) this.ent(e, N, null); this.flush(); this.o.frozen = old; c.restore(); this.style = '';
  }
}
function clipSeg(a: P, b: P, v: Box): [P, P] | null { let t0 = 0, t1 = 1; const dx = b[0] - a[0], dy = b[1] - a[1]; for (const [p, q] of [[-dx, a[0] - v.minX], [dx, v.maxX - a[0]], [-dy, a[1] - v.minY], [dy, v.maxY - a[1]]]) { if (p === 0) { if (q < 0) return null; } else { const r = q / p; if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; } } } return [[a[0] + dx * t0, a[1] + dy * t0], [a[0] + dx * t1, a[1] + dy * t1]]; }
/** Parameter window of a huge arc that can be on screen. */
function visibleRange(k: Curve, M: Mat, V: Box): [number, number] {
  const N = 2048; let a = -1, b = -1, prev = apply(M, at(k, 0)); const hit = (p: P, q: P) => !!clipSeg(p, q, { minX: V.minX - 400, minY: V.minY - 400, maxX: V.maxX + 400, maxY: V.maxY + 400 });
  for (let i = 1; i <= N; i++) { const q = apply(M, at(k, i / N)); if (hit(prev, q)) { if (a < 0) a = i - 1; b = i; } prev = q; } return a < 0 ? [0, 0] : [a / N, b / N];
}

/** Draws in slices so a big plan never blocks input; the last finished frame is reused while panning and zooming. */
export class Scene {
  private back = document.createElement('canvas'); private done = document.createElement('canvas'); private doneView: View | null = null; private job = 0; private raf = 0; busy = false; onFrame: () => void = () => {}; stats = { ents: 0, ms: 0 };
  constructor(public canvas: HTMLCanvasElement, public doc: Doc) {}
  opts: DrawOpts = { bg: '#0a0d18', dark: true, lweights: false, dpr: 1 };
  view: View = { x: 0, y: 0, s: 1 }; space = 'Model'; extra: ((c: CanvasRenderingContext2D, M: Mat) => void) | null = null;
  resize(w: number, h: number, dpr: number) { this.opts.dpr = dpr; for (const c of [this.canvas, this.back, this.done]) { c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr)); } this.doneView = null; }
  get mat(): Mat { return viewMat({ ...this.view, s: this.view.s * this.opts.dpr }, this.canvas.width, this.canvas.height); }
  worldBox(pad = 0): Box { const I = invert(this.mat), a = apply(I, [-pad, this.canvas.height + pad]), b = apply(I, [this.canvas.width + pad, -pad]); return { minX: a[0], minY: a[1], maxX: b[0], maxY: b[1] }; }
  /** Immediate cheap frame from the last finished picture. */
  private blit() { const c = this.canvas.getContext('2d')!; c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = this.opts.bg; c.fillRect(0, 0, this.canvas.width, this.canvas.height); const d = this.doneView; if (d) { const k = this.view.s / d.s, W = this.canvas.width, H = this.canvas.height, q = this.view.s * this.opts.dpr; c.setTransform(k, 0, 0, k, W / 2 - k * W / 2 + (d.x - this.view.x) * q, H / 2 - k * H / 2 - (d.y - this.view.y) * q); c.drawImage(this.done, 0, 0); c.setTransform(1, 0, 0, 1, 0, 0); } }
  /** moving: gesture in progress; keep blitting and only refine once it settles. */
  request(moving = false) { const id = ++this.job; cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(() => { if (id !== this.job) return; if (moving) { this.blit(); this.onFrame(); this.raf = requestAnimationFrame(() => id === this.job && this.start(id)); } else this.start(id); }); }
  private start(id: number) {
    const c = this.back.getContext('2d')!, W = this.back.width, H = this.back.height, M = this.mat, t0 = performance.now(), v = { ...this.view }; c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.setLineDash([]); c.lineCap = 'round'; c.lineJoin = 'round'; c.fillStyle = this.opts.bg; c.fillRect(0, 0, W, H);
    const lay = this.doc.layouts.find(l => l.name === this.space); if (lay && !lay.model && lay.paper[0] > 0) { const a = apply(M, [0, lay.paper[1]]), b = apply(M, [lay.paper[0], 0]); c.fillStyle = this.opts.dark ? '#141a2e' : '#ffffff'; c.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); c.strokeStyle = this.opts.dark ? '#2a3050' : '#c9cbe0'; c.lineWidth = this.opts.dpr; c.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); }
    const wb = this.worldBox(4), px = 1 / (this.view.s * this.opts.dpr), list = this.doc.search(this.space, wb).filter(e => this.doc.shown(e)); const ord = this.doc.ord; list.sort((a, b) => ord.get(a.id)! - ord.get(b.id)!); const P0 = new Painter(c, this.doc, this.opts, W, H); let i = 0; this.busy = true;
    const step = () => {
      if (id !== this.job) return; const t = performance.now();
      while (i < list.length) {
        const e = list[i++], b = this.doc.itemBox(e.id); const tint = this.opts.tint?.(e) ?? null;
        if (b && e.t !== 'point' && b.maxX - b.minX < px * 1.2 && b.maxY - b.minY < px * 1.2) { const q = apply(M, [b.minX, b.minY]); P0.flush(); c.fillStyle = tint ?? css(e.color === BYLAYER ? this.doc.layer(e.layer).color : e.color, this.opts.dark); c.fillRect(q[0], q[1], this.opts.dpr, this.opts.dpr); continue; }
        if (e.t === 'viewport') { P0.viewport(e, M); } P0.ent(e, M, null, 0, tint);
        if ((i & 63) === 0 && performance.now() - t > 14) { P0.flush(); if (!this.doneView) { this.canvas.getContext('2d')!.drawImage(this.back, 0, 0); this.onFrame(); } this.raf = requestAnimationFrame(step); return; }
      }
      P0.flush(); this.extra?.(c, M); this.busy = false; this.stats = { ents: list.length, ms: performance.now() - t0 }; const d = this.done.getContext('2d')!; d.setTransform(1, 0, 0, 1, 0, 0); d.drawImage(this.back, 0, 0); this.doneView = v; this.blit(); this.onFrame();
    }; step();
  }
  stop() { this.job++; cancelAnimationFrame(this.raf); }
}
/** One-shot synchronous render (thumbnail, PNG, PDF raster). */
export function renderTo(c: CanvasRenderingContext2D, doc: Doc, space: string, M: Mat, W: number, H: number, o: DrawOpts, wb: Box) { c.fillStyle = o.bg; c.fillRect(0, 0, W, H); c.lineCap = 'round'; c.lineJoin = 'round'; const p = new Painter(c, doc, o, W, H); for (const e of doc.search(space, wb).filter(e => doc.shown(e)).sort((a, b) => doc.ord.get(a.id)! - doc.ord.get(b.id)!)) { if (e.t === 'viewport') p.viewport(e, M); p.ent(e, M, null, 0, o.tint?.(e) ?? null); } p.flush(); }
void det; void isSimilar; void boxHit; void TAU;
