/**
 * The part of CanvasRenderingContext2D that Painter and G use, written as PDF page operators.
 * Coordinates are canvas pixels (y down). WinAnsi text stays real text; other text is shaped by a canvas and placed as an image.
 */
import { PDFDocument, PDFFont, PDFName, PDFPage, StandardFonts } from 'pdf-lib';

type M6 = [number, number, number, number, number, number];
export interface TextPic { png: Uint8Array; /** box around the left baseline point, in picture pixels */ x: number; y: number; w: number; h: number }
export interface PdfEnv {
  /** Advance width and height of a capital H for a CSS font shorthand. */
  measure(text: string, font: string): { width: number; cap: number };
  raster(text: string, font: string, color: string, dir: 'ltr' | 'rtl'): TextPic;
  image?(source: unknown): { png: Uint8Array; w: number; h: number };
}
export type ColorMode = 'color' | 'gray' | 'mono';

const WINANSI = /^[\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/;
const f = (n: number) => String(Math.round(n * 100) / 100);
const f6 = (n: number) => String(Math.round(n * 1e6) / 1e6);
const mul = (m: M6, n: M6): M6 => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

export function parseColor(s: string, mode: ColorMode = 'color'): [number, number, number, number] {
  let c: number[];
  if (s[0] === '#') { const h = s.length < 6 ? [...s.slice(1)].map(x => x + x).join('') : s.slice(1); c = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); if (h.length === 8) c.push(parseInt(h.slice(6), 16) / 255); }
  else c = (s.match(/[\d.]+/g) ?? []).map(Number);
  let [r = 0, g = 0, b = 0] = c; const a = c[3] ?? 1;
  if (mode !== 'color') { const l = 0.299 * r + 0.587 * g + 0.114 * b; r = g = b = mode === 'gray' ? l : l > 240 ? 255 : 0; }
  return [r / 255, g / 255, b / 255, a];
}

interface State { m: M6; lineWidth: number; strokeStyle: string; fillStyle: string; globalAlpha: number; lineCap: string; lineJoin: string; font: string; textAlign: string; textBaseline: string; direction: string; dash: number[] }

export class PdfContext implements State {
  m: M6 = [1, 0, 0, 1, 0, 0]; lineWidth = 1; strokeStyle = '#000000'; fillStyle = '#000000'; globalAlpha = 1; lineCap = 'butt'; lineJoin = 'miter'; font = '10px sans-serif'; textAlign = 'start'; textBaseline = 'alphabetic'; direction = 'ltr'; dash: number[] = [];
  imageSmoothingEnabled = true; globalCompositeOperation = 'source-over';
  private stack: State[] = []; private path: string[] = []; private cur = false; private start: [number, number] = [0, 0]; private last: [number, number] = [0, 0];
  private out: string[] = []; private chars = 0; private chunks: Uint8Array[] = [];
  private alphas = new Set<number>(); private used = new Set<number>(); private images = new Map<string, { name: string; png: Uint8Array; pic: TextPic }>();

  private constructor(private pdf: PDFDocument, private page: PDFPage, private fonts: PDFFont[], private env: PdfEnv, private mode: ColorMode, /** points per canvas pixel */ private k: number) {
    this.emit(`q ${f6(k)} 0 0 ${f6(-k)} 0 ${f(page.getHeight())} cm`);
  }
  static async on(pdf: PDFDocument, page: PDFPage, env: PdfEnv, mode: ColorMode = 'color', k = 0.25) {
    const fonts = await Promise.all([StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique].map(n => pdf.embedFont(n)));
    return new PdfContext(pdf, page, fonts, env, mode, k);
  }

  // ---------------------------------------------------------------- output
  private emit(s: string) { this.out.push(s); this.chars += s.length + 1; if (this.chars > 1 << 20) this.pack(); }
  private pack() { if (!this.out.length) return; this.chunks.push(new TextEncoder().encode(this.out.join('\n') + '\n')); this.out = []; this.chars = 0; }
  /** Writes the content stream and resources into the page. */
  async finish() {
    this.emit('Q'); this.pack();
    // the platform's compressor works off the main thread, so a large page does not freeze the interface
    const zipped = await new Response(new Blob(this.chunks as BlobPart[]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
    this.chunks = []; const cx = this.pdf.context;
    this.page.node.addContentStream(cx.register(cx.stream(new Uint8Array(zipped), { Filter: 'FlateDecode' })));
    for (const i of this.used) this.page.node.setFontDictionary(PDFName.of('AxF' + i), this.fonts[i].ref);
    for (const a of this.alphas) this.page.node.setExtGState(PDFName.of('AxG' + a), cx.obj({ Type: 'ExtGState', ca: a / 100, CA: a / 100 }));
    for (const im of this.images.values()) this.page.node.setXObject(PDFName.of(im.name), (await this.pdf.embedPng(im.png)).ref);
  }

  // ---------------------------------------------------------------- state
  private snapshot(): State { const { m, lineWidth, strokeStyle, fillStyle, globalAlpha, lineCap, lineJoin, font, textAlign, textBaseline, direction, dash } = this; return { m, lineWidth, strokeStyle, fillStyle, globalAlpha, lineCap, lineJoin, font, textAlign, textBaseline, direction, dash }; }
  save() { this.stack.push(this.snapshot()); this.emit('q'); }
  restore() { const s = this.stack.pop(); if (!s) return; Object.assign(this, s); this.emit('Q'); }
  transform(a: number, b: number, c: number, d: number, e: number, g: number) { this.m = mul(this.m, [a, b, c, d, e, g]); }
  setTransform(a: number, b: number, c: number, d: number, e: number, g: number) { this.m = [a, b, c, d, e, g]; }
  translate(x: number, y: number) { this.transform(1, 0, 0, 1, x, y); }
  scale(x: number, y: number) { this.transform(x, 0, 0, y, 0, 0); }
  rotate(a: number) { this.transform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0); }
  setLineDash(d: number[]) { this.dash = d.slice(); }
  private get zoom() { return Math.sqrt(Math.abs(this.m[0] * this.m[3] - this.m[1] * this.m[2])); }

  // ---------------------------------------------------------------- path
  private pt(x: number, y: number) { const m = this.m; return `${f(m[0] * x + m[2] * y + m[4])} ${f(m[1] * x + m[3] * y + m[5])}`; }
  beginPath() { this.path = []; this.cur = false; }
  moveTo(x: number, y: number) { if (!isFinite(x + y)) return; this.path.push(this.pt(x, y) + ' m'); this.cur = true; this.start = this.last = [x, y]; }
  lineTo(x: number, y: number) { if (!isFinite(x + y)) return; if (!this.cur) return this.moveTo(x, y); this.path.push(this.pt(x, y) + ' l'); this.last = [x, y]; }
  bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number) { if (!isFinite(a + b + c + d + x + y)) return; if (!this.cur) this.moveTo(a, b); this.path.push(`${this.pt(a, b)} ${this.pt(c, d)} ${this.pt(x, y)} c`); this.last = [x, y]; }
  quadraticCurveTo(a: number, b: number, x: number, y: number) { const [px, py] = this.cur ? this.last : [a, b]; this.bezierCurveTo(px + (a - px) * 2 / 3, py + (b - py) * 2 / 3, x + (a - x) * 2 / 3, y + (b - y) * 2 / 3, x, y); }
  closePath() { if (this.cur) { this.path.push('h'); this.last = this.start; } }
  rect(x: number, y: number, w: number, h: number) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); }
  roundRect(x: number, y: number, w: number, h: number, r: number | number[] = 0) { const q = Math.min(Array.isArray(r) ? r[0] : r, w / 2, h / 2), H = Math.PI / 2; this.moveTo(x + q, y); this.arc(x + w - q, y + q, q, -H, 0); this.arc(x + w - q, y + h - q, q, 0, H); this.arc(x + q, y + h - q, q, H, 2 * H); this.arc(x + q, y + q, q, 2 * H, 3 * H); this.closePath(); }
  arc(x: number, y: number, r: number, a0: number, a1: number, ccw = false) { this.ellipse(x, y, r, r, 0, a0, a1, ccw); }
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw = false) {
    const T = Math.PI * 2; let sw = ccw ? a0 - a1 : a1 - a0; sw = sw >= T ? T : ((sw % T) + T) % T; if (ccw) sw = -sw;
    const n = Math.max(1, Math.ceil(Math.abs(sw) / (Math.PI / 2))), d = sw / n, h = 4 / 3 * Math.tan(d / 4), cr = Math.cos(rot), sr = Math.sin(rot);
    const P = (u: number, v: number): [number, number] => [x + u * rx * cr - v * ry * sr, y + u * rx * sr + v * ry * cr];
    this.lineTo(...P(Math.cos(a0), Math.sin(a0)));
    for (let i = 0; i < n; i++) { const a = a0 + i * d, b = a + d; this.bezierCurveTo(...P(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)), ...P(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)), ...P(Math.cos(b), Math.sin(b))); }
  }

  // ---------------------------------------------------------------- painting
  private alpha(a: number): string { if (a >= 0.995) return ''; const n = Math.max(0, Math.round(a * 100)); this.alphas.add(n); return `/AxG${n} gs `; }
  private wrap(a: number, body: string) { const g = this.alpha(a * this.globalAlpha); this.emit(g ? `q ${g}${body} Q` : body); }
  private rgb(style: string): [string, number] { const c = parseColor(style, this.mode); return [`${f(c[0])} ${f(c[1])} ${f(c[2])}`, c[3]]; }
  stroke() {
    if (!this.path.length) return; const [c, a] = this.rgb(this.strokeStyle), z = this.zoom, cap = this.lineCap === 'round' ? 1 : this.lineCap === 'square' ? 2 : 0, join = this.lineJoin === 'round' ? 1 : this.lineJoin === 'bevel' ? 2 : 0;
    this.wrap(a, `${c} RG ${f(this.lineWidth * z)} w ${cap} J ${join} j [${this.dash.map(x => f(x * z)).join(' ')}] 0 d\n${this.path.join('\n')}\nS`);
  }
  fill(rule?: string) { if (!this.path.length) return; const [c, a] = this.rgb(this.fillStyle); this.wrap(a, `${c} rg\n${this.path.join('\n')}\n${rule === 'evenodd' ? 'f*' : 'f'}`); }
  clip() { this.emit((this.path.length ? this.path.join('\n') : '0 0 0 0 re') + '\nW n'); }
  private quick(x: number, y: number, w: number, h: number, op: () => void) { const p = this.path, c = this.cur; this.beginPath(); this.rect(x, y, w, h); op(); this.path = p; this.cur = c; }
  fillRect(x: number, y: number, w: number, h: number) { this.quick(x, y, w, h, () => this.fill()); }
  strokeRect(x: number, y: number, w: number, h: number) { this.quick(x, y, w, h, () => this.stroke()); }

  // ---------------------------------------------------------------- text and pictures
  measureText(s: string) { return { width: this.env.measure(s, this.font).width }; }
  fillText(s: string, x: number, y: number) {
    if (!s || !isFinite(x + y)) return; const { width, cap } = this.env.measure(s, this.font), al = this.textAlign, rtl = this.direction === 'rtl';
    const x0 = x - (al === 'center' ? width / 2 : al === 'right' || (al === 'end' && !rtl) || (al === 'start' && rtl) ? width : 0), y0 = y + (this.textBaseline === 'middle' ? cap / 2 : this.textBaseline === 'top' ? cap : 0);
    const [c, a] = this.rgb(this.fillStyle), m = `${this.m.map(f6).join(' ')} cm`, size = parseFloat(/([\d.]+)px/.exec(this.font)?.[1] ?? '10');
    if (WINANSI.test(s)) {
      const i = (/\bbold\b|(^|\s)[6-9]00\s/.test(this.font) ? 1 : 0) + (/\bitalic\b/.test(this.font) ? 2 : 0), font = this.fonts[i], hs = cap / 0.718, natural = font.widthOfTextAtSize(s, hs);
      if (!(natural > 0) || !(width > 0)) return; this.used.add(i);
      this.emit(`q ${this.alpha(a * this.globalAlpha)}${m} BT /AxF${i} ${f6(hs)} Tf ${f6(width / natural * 100)} Tz ${c} rg 1 0 0 -1 ${f6(x0)} ${f6(y0)} Tm ${font.encodeText(s)} Tj ET Q`);
      return;
    }
    // at least 300 dpi at the size it has on paper
    const px = Math.round(Math.min(600, Math.max(32, size * this.zoom * this.k * 300 / 72 * 1.25))), rfont = this.font.replace(/[\d.]+px/, px + 'px'), color = `rgb(${parseColor(this.fillStyle, this.mode).slice(0, 3).map(v => Math.round(v * 255)).join(',')})`, key = [s, rfont, color, this.direction].join('\u0001');
    let im = this.images.get(key); if (!im) { const pic = this.env.raster(s, rfont, color, rtl ? 'rtl' : 'ltr'); this.images.set(key, im = { name: 'AxI' + this.images.size, png: pic.png, pic }); }
    const q = size / px, p = im.pic; this.place(im.name, x0 + p.x * q, y0 + p.y * q, p.w * q, p.h * q, a);
  }
  private place(name: string, x: number, y: number, w: number, h: number, a: number) { this.emit(`q ${this.alpha(a * this.globalAlpha)}${this.m.map(f6).join(' ')} cm ${f6(w)} 0 0 ${f6(-h)} ${f6(x)} ${f6(y + h)} cm /${name} Do Q`); }
  drawImage(src: any, x: number, y: number, w?: number, h?: number) {
    if (!this.env.image) return; const pic = this.env.image(src), name = 'AxI' + this.images.size; this.images.set(name, { name, png: pic.png, pic: { png: pic.png, x: 0, y: 0, w: pic.w, h: pic.h } }); this.place(name, x, y, w ?? pic.w, h ?? pic.h, 1);
  }
}
