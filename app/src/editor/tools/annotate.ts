/** Markups: sketches, notes, pins and media that live in the app beside the drawing, not inside it. */
import { zipSync } from 'fflate';
import { TRUE_COLOR, type Ent, type EntBase, type MarkKind, type Markup, type Op, type V3 } from '../../contracts';
import { P, add, sub, mul, unit, perp, dist, mid, boxOf, padBox, nearest, flatLoop, simplify } from '../../core/geom';
import { makeCloud, newId } from '../../core/edit';
import { mtextEscape } from '../../core/text';
import { csv } from '../../core/takeoff';
import { Editor, Cancel, type Opt } from '../editor';
import { G } from '../gfx';
import { h, btn, sheet, promptBox, confirmBox, toast, field, segmented } from '../../ui/kit';
import { store } from '../../lib/store';
import { platform } from '../../lib/platform';
import { t, lang } from '../../lib/i18n';

// ---------------------------------------------------------------- shared with measure.ts
const why = (e: unknown) => (e as Error)?.message || String(e);
/** Undoable replace of items kept outside the drawing: `from` leaves, `to` arrives. */
export function keeper<T extends { id: string }>(ed: Editor, get: () => T[], set: (v: T[]) => void, put: (x: T) => Promise<void>, del: (id: string) => Promise<void>) {
  const failed = (e: unknown) => toast(t('This could not be saved on the device: {reason}. Free some space and try again.', { reason: why(e) }), { kind: 'error' });
  const swap = (from: T[], to: T[]) => {
    const gone = new Set([...from, ...to].map(x => x.id)), stay = new Set(to.map(x => x.id));
    set([...get().filter(x => !gone.has(x.id)), ...to]);
    for (const x of from) if (!stay.has(x.id)) del(x.id).catch(failed);
    for (const x of to) put(x).catch(failed);
    ed.paintSoon();
  };
  return (from: T[], to: T[]) => { swap(from, to); ed.act(() => swap(to, from), () => swap(from, to)); };
}
/** Registers a tool. `alive()` must be called after awaiting anything that is not an editor request. */
export function toolSet(ed: Editor) {
  let gen = 0;
  return (id: string, f: (alive: () => void) => Promise<void> | void) => {
    ed.tools[id] = async () => { const me = ++gen; await f(() => { if (me !== gen || ed.tool !== id) throw new Cancel(); }); };
  };
}
export async function saveFile(ed: Editor, suffix: string, mime: string, bytes: Uint8Array) {
  const name = ed.meta.name.replace(/\.\w+$/, '') + suffix;
  try { if (await platform.save(name, mime, bytes)) toast(t('Saved {name}', { name })); }
  catch (e) { toast(why(e), { kind: 'error' }); }
}
export function css(id: string, text: string) { if (!document.getElementById(id)) document.head.append(h('style', { id }, text)); }
export const dateText = (at: number) => new Date(at).toLocaleString(lang() === 'en' ? 'en-GB' : lang() + '-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });

// ---------------------------------------------------------------- painting
const COLORS = ['#f0424d', '#f5761a', '#1fa15c', '#2f8cff', '#9a5cf0', '#e0409a'];
const WIDTHS = [2, 4, 7];
const PINS = new Set<MarkKind>(['number', 'photo', 'audio', 'video', 'issue']);
const DRAWABLE = new Set<MarkKind>(['sketch', 'arrow', 'line', 'text', 'cloud', 'rect', 'ellipse', 'leader']);
const FONT = 'system-ui, "Noto Sans Arabic", sans-serif';
const RTL = /[\u0590-\u08ff]/;
const thumbs = new Map<string, ImageBitmap | null>();
let repaint = () => {};

const kindName = (k: MarkKind) => t(({ sketch: 'Freehand', arrow: 'Arrow', line: 'Straight line', text: 'Note', cloud: 'Cloud', rect: 'Box', ellipse: 'Oval', leader: 'Callout', number: 'Numbering', photo: 'Photo', audio: 'Voice note', video: 'Video', issue: 'Issue pin' } as const)[k]);
const statusName = (s: string) => t(({ open: 'Open', progress: 'In progress', closed: 'Closed' } as Record<string, string>)[s]);
const priorityName = (s: string) => t(({ low: 'Low', med: 'Medium', high: 'High' } as Record<string, string>)[s]);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const corners = ([a, b]: P[]): P[] => [a, [b[0], a[1]], b, [a[0], b[1]]];
const oval = ([a, b]: P[]): P[] => Array.from({ length: 72 }, (_, i) => { const c = mid(a, b), x = i / 72 * Math.PI * 2; return [c[0] + (b[0] - a[0]) / 2 * Math.cos(x), c[1] + (b[1] - a[1]) / 2 * Math.sin(x)] as P; });
const BASE: EntBase = { id: '', layer: '0', color: 256, lt: 'ByLayer', lts: 1, lw: -1, space: 'Model' };
const cloud = (m: Markup, tol: number) => flatLoop(makeCloud(corners(m.pts), m.size, BASE).pts, true, tol);

let ruler: CanvasRenderingContext2D | null = null;
/** World width and height of a note. */
function textSize(m: Markup): P {
  ruler ??= document.createElement('canvas').getContext('2d')!; ruler.font = `500 100px ${FONT}`;
  const ls = m.text.split('\n'); return [Math.max(...ls.map(l => ruler!.measureText(l).width)) * m.size / 100, ls.length * m.size * 1.3];
}
function screenDraw(g: G, f: (c: CanvasRenderingContext2D) => void) { const c = g.c; c.save(); c.setTransform(g.dpr, 0, 0, g.dpr, 0, 0); c.lineCap = c.lineJoin = 'round'; f(c); c.restore(); }
function text(g: G, m: Markup, at: P) {
  const size = m.size / g.unit, [x, y] = g.px(at), rtl = RTL.test(m.text);
  if (size < 3) { g.line(at, add(at, [textSize(m)[0], 0]), { color: m.color, width: 2 }); return; }
  screenDraw(g, c => {
    c.font = `500 ${size}px ${FONT}`; c.fillStyle = m.color; c.textBaseline = 'top'; c.direction = rtl ? 'rtl' : 'ltr'; c.textAlign = rtl ? 'right' : 'left';
    const w = textSize(m)[0] / g.unit; m.text.split('\n').forEach((l, i) => c.fillText(l, rtl ? x + w : x, y + i * size * 1.3 + size * 0.1));
  });
}
function head(g: G, tip: P, back: P, m: Markup) {
  const s = (9 + m.width * 2.5) * g.unit, u = unit(sub(tip, back)), b = add(tip, mul(u, -s)), n = mul(perp(u), s * 0.45);
  g.poly([tip, add(b, n), sub(b, n)], true, { color: m.color, fill: m.color, width: 1 });
}
function thumb(id: string): ImageBitmap | null {
  const have = thumbs.get(id); if (have !== undefined) return have;
  thumbs.set(id, null);
  store.getBlob(id).then(async b => { if (b) { thumbs.set(id, await createImageBitmap(b, { resizeWidth: 160 })); repaint(); } }).catch(() => {});
  return null;
}
function pin(g: G, m: Markup) {
  const [x, y] = g.px(m.pts[0]), bm = m.kind === 'photo' && m.blob ? thumb(m.blob) : null;
  screenDraw(g, c => {
    if (m.issue?.status === 'closed') c.globalAlpha = 0.6;
    if (bm) { const k = 56 / Math.max(bm.width, bm.height), w = bm.width * k, hh = bm.height * k; c.fillStyle = m.color; c.fillRect(x - w / 2 - 2, y - 20 - hh - 2, w + 4, hh + 4); c.drawImage(bm, x - w / 2, y - 20 - hh, w, hh); }
    c.beginPath(); c.arc(x, y, 13, 0, 7); c.fillStyle = m.color; c.fill(); c.strokeStyle = c.fillStyle = '#fff'; c.lineWidth = 1.6; c.stroke(); c.beginPath();
    const mark = m.kind === 'number' ? String(m.num) : m.kind === 'issue' ? ({ open: '!', progress: '…', closed: '✓' })[m.issue?.status ?? 'open'] : '';
    if (mark) { c.font = `700 ${mark.length > 2 ? 11 : 14}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(mark, x, y + 0.5); }
    else if (m.kind === 'photo') { c.roundRect(x - 7, y - 4, 14, 10, 2); c.moveTo(x - 3, y - 4); c.lineTo(x - 2, y - 7); c.lineTo(x + 2, y - 7); c.lineTo(x + 3, y - 4); c.moveTo(x + 2.5, y + 1); c.arc(x, y + 1, 2.5, 0, 7); c.stroke(); }
    else if (m.kind === 'video') { c.moveTo(x - 4, y - 6); c.lineTo(x + 6, y); c.lineTo(x - 4, y + 6); c.closePath(); c.fill(); }
    else { c.roundRect(x - 2.5, y - 8, 5, 10, 2.5); c.moveTo(x - 5.5, y); c.arc(x, y, 5.5, Math.PI, 0, true); c.moveTo(x, y + 5.5); c.lineTo(x, y + 8); c.stroke(); }
  });
  const caption = m.kind === 'audio' && m.dur ? clock(m.dur) : m.kind === 'issue' ? m.text.split('\n')[0].slice(0, 24) : '';
  if (caption) g.tag(x, y + 25, caption, { center: true });
}
function paintOne(g: G, m: Markup) {
  const o = { color: m.color, width: m.width }, [a, b] = m.pts;
  switch (m.kind) {
    case 'sketch': g.poly(m.pts, false, o); break;
    case 'line': g.line(a, b, o); break;
    case 'arrow': g.line(a, b, o); head(g, b, a, m); break;
    case 'text': text(g, m, a); break;
    case 'cloud': g.poly(cloud(m, g.unit / 2), true, o); break;
    case 'rect': g.poly(corners(m.pts), true, o); break;
    case 'ellipse': g.poly(oval(m.pts), true, o); break;
    case 'leader': { const [w, hh] = textSize(m), at: P = [b[0] < a[0] ? b[0] - w : b[0], b[1] + hh]; g.poly([a, b], false, o); g.line([at[0], b[1]], [at[0] + w, b[1]], o); head(g, a, b, m); text(g, m, at); break; }
    default: pin(g, m);
  }
}
export function paintMarkups(g: G, ms: Markup[]) { for (const m of ms) paintOne(g, m); }

/** Distance from a tapped point to a markup; 0 inside notes and pins. */
function reach(m: Markup, w: P, px: number): number {
  const within = (a: P, size: P) => { const b = boxOf([a, add(a, size)]); return w[0] >= b.minX && w[0] <= b.maxX && w[1] >= b.minY && w[1] <= b.maxY; };
  if (PINS.has(m.kind)) return Math.max(0, dist(w, m.pts[0]) - 14 * px);
  if (m.kind === 'text') { const [tw, th] = textSize(m); return within(m.pts[0], [tw, -th]) ? 0 : Infinity; }
  if (m.kind === 'leader') { const [tw, th] = textSize(m), [a, b] = m.pts; if (within(b, [b[0] < a[0] ? -tw : tw, th])) return 0; }
  const closed = m.kind === 'rect' || m.kind === 'ellipse' || m.kind === 'cloud';
  const pts = m.kind === 'rect' ? corners(m.pts) : m.kind === 'ellipse' ? oval(m.pts) : m.kind === 'cloud' ? cloud(m, px) : m.pts;
  let d = Infinity; for (let i = 0; i + 1 < pts.length + (closed ? 1 : 0); i++) d = Math.min(d, nearest({ k: 'seg', a: pts[i], b: pts[(i + 1) % pts.length] }, w).d);
  return d;
}

// ---------------------------------------------------------------- media
function pickMedia(accept: string, camera: boolean): Promise<File | null> {
  const input = h('input', { type: 'file', accept, capture: camera ? 'environment' : null, hidden: true, 'data-picker': '' }) as HTMLInputElement;
  return new Promise(done => {
    const end = () => { done(input.files?.[0] ?? null); input.remove(); };
    input.addEventListener('change', end); input.addEventListener('cancel', end);
    document.body.append(input); input.click();
  });
}
/** JPEG no larger than 2048 px on the long side; null (with a message) when the picture cannot be read. */
async function shrink(file: File): Promise<Blob | null> {
  try {
    const bm = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 2048 / Math.max(bm.width, bm.height));
    const c = h('canvas', { width: Math.round(bm.width * k), height: Math.round(bm.height * k) }) as HTMLCanvasElement;
    c.getContext('2d')!.drawImage(bm, 0, 0, c.width, c.height);
    return await new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('encode')), 'image/jpeg', 0.85));
  } catch { toast(t('This picture could not be read. Choose a JPEG or PNG file.'), { kind: 'error' }); return null; }
}
async function putBlob(b: Blob): Promise<string | null> {
  try { return await store.putBlob(b); }
  catch (e) { toast(t('This could not be saved on the device: {reason}. Free some space and try again.', { reason: why(e) }), { kind: 'error' }); return null; }
}
/** Records until Stop; closing the sheet discards. */
async function record(): Promise<{ blob: Blob; dur: number } | null> {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast(t('Voice notes cannot be recorded on this device.'), { kind: 'error' }); return null; }
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) {
    const n = (e as Error).name;
    toast(n === 'NotAllowedError' || n === 'SecurityError' ? t('Microphone access is blocked. Allow the microphone for AxialCad in the browser or phone app settings, then try again.')
      : n === 'NotFoundError' ? t('No microphone was found. Connect one, then try again.') : t('The microphone did not start. Close other apps that are using it, then try again.'), { kind: 'error' });
    return null;
  }
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find(x => MediaRecorder.isTypeSupported(x));
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined), parts: Blob[] = [], start = performance.now();
  rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  return new Promise(done => {
    let keep = false;
    const time = h('p', { class: 'mk-rec', role: 'timer', dir: 'ltr' }, '0:00'), tick = setInterval(() => { time.textContent = clock((performance.now() - start) / 1000); }, 250);
    rec.onstop = () => { stream.getTracks().forEach(x => x.stop()); done(keep ? { blob: new Blob(parts, { type: rec.mimeType || mime || 'audio/webm' }), dur: (performance.now() - start) / 1000 } : null); };
    const s = sheet({ title: t('Recording'), body: time, actions: [btn({ icon: 'stop', label: t('Stop and save'), kind: 'primary', onClick: () => { keep = true; s.close(); } })], onClose: () => { clearInterval(tick); rec.stop(); } });
    rec.start();
  });
}

// ---------------------------------------------------------------- tools
export function setupAnnotate(ed: Editor) {
  const tool = toolSet(ed);
  const change = keeper<Markup>(ed, () => ed.markups, v => { ed.markups = v; }, m => store.putMarkup(m), id => store.delMarkup(id));
  const color = () => (ed.defs.mkColor as string) ?? COLORS[0], width = () => (ed.defs.mkWidth as number) ?? WIDTHS[1];
  const here = () => ed.markups.filter(m => m.space === ed.scene.space);
  const make = (kind: MarkKind, pts: P[], more: Partial<Markup> = {}): Markup => { const at = Date.now(); return { id: newId(), file: ed.meta.id, space: ed.scene.space, kind, pts, text: '', color: color(), width: width(), size: (kind === 'cloud' ? 22 : 16) / ed.view.s, at, mod: at, ...more }; };
  const create = (m: Markup) => change([], [m]);
  const edit = (m: Markup, patch: Partial<Markup>) => { const n = { ...m, ...patch, mod: Date.now() }; change([m], [n]); return n; };
  css('mk-css', `.ed-chips [data-opt="mk-style"]::before{content:'';width:18px;height:18px;border-radius:50%;background:var(--mk-color,${COLORS[0]})}
.mk-media{display:block;width:100%;max-height:46vh;margin-bottom:12px;border-radius:var(--radius)}.mk-rec{font-size:44px;text-align:center;padding:12px 0}
.mk-text{white-space:pre-wrap;overflow-wrap:anywhere;margin-bottom:12px}.ed-item>.btn{flex:none}.mk-filters{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px}.mk-filters input{grid-column:1/-1}.sheet .ed-chips{padding:0}`);
  repaint = () => ed.paintSoon();

  // ---------------------------------------------------------------- color and thickness
  const swatches = (current: string, pick: (c: string) => void) => {
    const names = [t('Red'), t('Orange'), t('Green'), t('Blue'), t('Violet'), t('Pink')];
    const list: HTMLElement[] = COLORS.map((c, i) => h('button', { type: 'button', class: 'ed-swatch', 'aria-label': names[i], 'aria-pressed': String(c === current), 'data-color': c, on: { click: () => { list.forEach((b, j) => b.setAttribute('aria-pressed', String(i === j))); pick(c); } } }, h('i', { style: { background: c } })));
    return h('div', { class: 'ed-colors' }, ...list);
  };
  const setColor = (c: string) => { ed.saveDefs({ mkColor: c }); ed.root.style.setProperty('--mk-color', c); };
  const styleSheet = () => new Promise<void>(done => {
    const s = sheet({ title: t('Color and thickness'), onClose: done, actions: [btn({ label: t('Done'), kind: 'primary', onClick: () => s.close() })], body: h('div', { class: 'ed-form' }, swatches(color(), setColor),
      segmented([{ id: '2', label: t('Thin') }, { id: '4', label: t('Medium') }, { id: '7', label: t('Thick') }], String(width()), v => ed.saveDefs({ mkWidth: +v }))) });
  });
  const styleChip = (): Opt => { ed.root.style.setProperty('--mk-color', color()); return { id: 'mk-style', label: t('Color and thickness') }; };
  /** A point, with the style chip and any extra chips handled along the way. */
  const place = async (alive: () => void, prompt: string, extra: () => Opt[] = () => [], chip: (id: string) => Promise<void> | void = () => {}): Promise<P> => {
    for (;;) {
      const r = await ed.point(prompt, { opts: [styleChip(), ...extra()] });
      if (r.p) return r.p;
      if (r.k === 'mk-style') await styleSheet(); else await chip(r.k!);
      alive();
    }
  };

  // ---------------------------------------------------------------- drawing tools
  tool('mk-sketch', async alive => {
    for (;;) {
      const r = await ed.stroke(t('Draw with one finger'), { opts: [styleChip()] });
      if (r.k) { await styleSheet(); alive(); continue; }
      if (r.pts && r.pts.length > 1) create(make('sketch', simplify(r.pts, 0.8 / ed.view.s)));
    }
  });
  for (const [id, kind] of [['mk-arrow', 'arrow'], ['mk-line', 'line']] as const) tool(id, async alive => {
    for (;;) {
      const a = await place(alive, kind === 'arrow' ? t('Start of the arrow') : t('First point'));
      const b = await ed.at(kind === 'arrow' ? t('Where the arrow points') : t('Second point'), { base: a, preview: (p, g) => paintOne(g, make(kind, [a, p])) });
      if (dist(a, b) > 0) create(make(kind, [a, b]));
    }
  });
  for (const [id, kind] of [['mk-cloud', 'cloud'], ['mk-rect', 'rect'], ['mk-ellipse', 'ellipse']] as const) tool(id, async alive => {
    for (;;) {
      const r = await ed.box(t('Drag from corner to corner'), { opts: [styleChip()] });
      if (r.k) { await styleSheet(); alive(); continue; }
      const b = r.box!; if (b.maxX > b.minX && b.maxY > b.minY) create(make(kind, [[b.minX, b.minY], [b.maxX, b.maxY]]));
    }
  });
  tool('mk-text', async alive => {
    for (;;) {
      const p = await place(alive, t('Tap where the note goes'));
      const s = await promptBox({ title: t('Note'), label: t('Text'), multiline: true }); alive();
      if (s?.trim()) create(make('text', [p], { text: s.trim() }));
    }
  });
  tool('mk-leader', async alive => {
    for (;;) {
      const tip = await place(alive, t('Tap what the callout points at'));
      const pos = await ed.at(t('Tap where the text goes'), { base: tip, ortho: false, preview: (p, g) => g.line(tip, p, { color: color(), width: width() }) });
      const s = await promptBox({ title: t('Callout'), label: t('Text'), multiline: true }); alive();
      if (s?.trim()) create(make('leader', [tip, pos], { text: s.trim() }));
    }
  });
  let chosen: number | null = null;
  const nextNumber = () => chosen ?? ([...ed.markups].filter(m => m.kind === 'number').sort((a, b) => a.at - b.at || (a.num ?? 0) - (b.num ?? 0)).pop()?.num ?? 0) + 1;
  tool('mk-number', async alive => {
    for (;;) {
      const p = await place(alive, t('Tap to place number {n}', { n: nextNumber() }), () => [{ id: 'next', label: t('Next number: {n}', { n: nextNumber() }) }], async () => {
        const s = await promptBox({ title: t('Next number'), label: t('Number'), value: String(nextNumber()), type: 'number' });
        const n = parseInt(s ?? '', 10); if (n >= 0) chosen = n;
      });
      const num = nextNumber(); chosen = null; create(make('number', [p], { num }));
    }
  });

  // ---------------------------------------------------------------- media pins
  const sourceChips = (): Opt[] => [{ id: 'cam', label: t('Camera'), icon: 'camera', on: ed.defs.mkSrc !== 'file' }, { id: 'file', label: t('Choose file'), icon: 'upload', on: ed.defs.mkSrc === 'file' }];
  const setSource = (id: string) => ed.saveDefs({ mkSrc: id });
  const attachPhoto = async (camera: boolean): Promise<{ blob: string; mime: string } | null> => {
    const f = await pickMedia('image/*', camera), small = f && await shrink(f), id = small && await putBlob(small);
    return id ? { blob: id, mime: 'image/jpeg' } : null;
  };
  tool('mk-photo', async alive => {
    for (;;) {
      const p = await place(alive, t('Tap where the photo belongs'), sourceChips, setSource);
      const photo = await attachPhoto(ed.defs.mkSrc !== 'file'); alive();
      if (photo) create(make('photo', [p], photo));
    }
  });
  tool('mk-video', async alive => {
    for (;;) {
      const p = await place(alive, t('Tap where the video belongs'), sourceChips, setSource);
      const f = await pickMedia('video/*', ed.defs.mkSrc !== 'file'); alive();
      if (!f) continue;
      if (f.size > 200e6 && !await confirmBox({ title: t('Large video'), body: t('This video is {size} MB. Large videos fill the device storage quickly.', { size: String(Math.round(f.size / 1e6)) }), ok: t('Keep it') })) { alive(); continue; }
      const blob = await putBlob(f); alive();
      if (blob) create(make('video', [p], { blob, mime: f.type || 'video/mp4' }));
    }
  });
  tool('mk-audio', async alive => {
    for (;;) {
      const p = await place(alive, t('Tap where the voice note belongs'));
      const a = await record(); alive();
      const blob = a && await putBlob(a.blob);
      if (a && blob) create(make('audio', [p], { blob, mime: a.blob.type, dur: a.dur }));
    }
  });

  // ---------------------------------------------------------------- issues
  type IssueData = Pick<Markup, 'text' | 'issue' | 'blob' | 'mime'>;
  const issueForm = (m?: Markup) => new Promise<IssueData | null>(done => {
    const [title0 = '', ...rest] = (m?.text ?? '').split('\n');
    const d = { status: 'open', priority: 'med', assignee: '', due: '', ...m?.issue } as NonNullable<Markup['issue']>;
    let photo = m?.blob ? { blob: m.blob, mime: m.mime! } : null, out: IssueData | null = null;
    const title = h('input', { class: 'input', dir: 'auto', value: title0, autofocus: !m }) as HTMLInputElement;
    const desc = h('textarea', { class: 'input', dir: 'auto', rows: 3, value: rest.join('\n') }) as HTMLTextAreaElement;
    const who = h('input', { class: 'input', dir: 'auto', value: d.assignee }) as HTMLInputElement;
    const due = h('input', { class: 'input', type: 'date', value: d.due }) as HTMLInputElement;
    const has = h('small', { class: 'field-hint' }, photo ? t('Photo attached') : '');
    const shoot = (camera: boolean) => async () => { const p = await attachPhoto(camera); if (p) { photo = p; has.textContent = t('Photo attached'); } };
    const s = sheet({
      title: t('Issue'), onClose: () => done(out),
      body: h('div', { class: 'ed-form' }, field(t('Title'), title), field(t('Description'), desc),
        segmented((['open', 'progress', 'closed'] as const).map(id => ({ id, label: statusName(id) })), d.status, v => { d.status = v; }),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('Priority')), segmented((['low', 'med', 'high'] as const).map(id => ({ id, label: priorityName(id) })), d.priority, v => { d.priority = v; })),
        field(t('Assignee'), who), field(t('Due date'), due),
        h('div', { class: 'ed-chips' }, btn({ icon: 'camera', label: t('Camera'), onClick: shoot(true) }), btn({ icon: 'upload', label: t('Choose file'), onClick: shoot(false) })), has),
      actions: [btn({ label: t('Save'), kind: 'primary', onClick: () => {
        const head = title.value.trim(); if (!head) { toast(t('Give the issue a title, then save.'), { kind: 'warn' }); title.focus(); return; }
        out = { text: desc.value.trim() ? head + '\n' + desc.value.trim() : head, issue: { ...d, assignee: who.value.trim(), due: due.value }, ...photo }; s.close();
      } })],
    });
  });
  tool('mk-issue', async alive => {
    for (;;) {
      const p = await place(alive, t('Tap where the issue is'));
      const data = await issueForm(); alive();
      if (data) create(make('issue', [p], data));
    }
  });

  // ---------------------------------------------------------------- one markup
  const title = (m: Markup) => m.kind === 'number' ? `${kindName(m.kind)} ${m.num}` : kindName(m.kind);
  const goTo = (m: Markup) => {
    ed.setSpace(m.space);
    const b = boxOf(m.pts);
    if (Math.max(b.maxX - b.minX, b.maxY - b.minY) * ed.view.s < 60) { const c = mid([b.minX, b.minY], [b.maxX, b.maxY]); ed.scene.view = { ...ed.view, x: c[0], y: c[1] }; ed.scene.request(); }
    else ed.show(padBox(b, 0));
    ed.paintSoon();
  };
  const remove = (m: Markup) => { change([m], []); toast(t('Markup deleted'), { action: { label: t('Undo'), run: () => ed.stepBack() } }); };
  let moving: Markup | null = null;
  tool('mk-move', async () => {
    const m = moving; if (!m) return;
    const to = (p: P): P[] => m.pts.map(q => add(q, sub(p, m.pts[0])));
    const p = await ed.at(t('Tap the new position'), { preview: (p, g) => paintOne(g, { ...m, pts: to(p) }) });
    edit(m, { pts: to(p) });
  });
  const addToDrawing = (m: Markup) => {
    const name = 'AXIAL-MARKUP', ops: Op[] = [];
    if (ed.doc.layer(name).locked) { toast(t('Layer {name} is locked. Unlock it to edit.', { name }), { kind: 'warn' }); return; }
    if (!ed.doc.layers.has(name.toLowerCase())) ops.push({ k: 'layer+', l: { name, color: 7, lt: 'Continuous', lw: -3, on: true, frozen: false, locked: false, plot: true } });
    const base = () => ed.doc.base({ layer: name, space: m.space, color: TRUE_COLOR | parseInt(m.color.slice(1), 16), lt: 'ByLayer' });
    const v = (p: P): V3 => [p[0], p[1], 0];
    const poly = (pts: P[], closed: boolean): Ent => ({ ...base(), t: 'poly', pts: pts.map(p => [p[0], p[1], 0]), closed, z: 0, width: 0 });
    const note = (p: P, attach: number): Ent => ({ ...base(), t: 'mtext', p: v(p), s: mtextEscape(m.text), height: m.size * 0.72, rot: 0, width: 0, attach, style: ed.doc.cur.style, ls: 1 });
    const leader = (tip: P, back: P): Ent => ({ ...base(), t: 'leader', pts: [v(tip), v(back)], arrow: m.size * 0.8, hasArrow: true });
    const [a, b] = m.pts, es: Ent[] = [];
    if (m.kind === 'sketch') es.push(poly(m.pts, false));
    else if (m.kind === 'line') es.push({ ...base(), t: 'line', a: v(a), b: v(b) });
    else if (m.kind === 'arrow') es.push(leader(b, a));
    else if (m.kind === 'text') es.push(note(a, 1));
    else if (m.kind === 'leader') es.push(leader(a, b), note(b, b[0] < a[0] ? 9 : 7));
    else if (m.kind === 'rect') es.push(poly(corners(m.pts), true));
    else if (m.kind === 'cloud') es.push(makeCloud(corners(m.pts), m.size, base()));
    else if (m.kind === 'ellipse') {
      const rx = Math.abs(b[0] - a[0]) / 2, ry = Math.abs(b[1] - a[1]) / 2, wide = rx >= ry;
      es.push({ ...base(), t: 'ellipse', c: v(mid(a, b)), maj: wide ? [rx, 0, 0] : [0, ry, 0], ratio: wide ? ry / rx : rx / ry, a0: 0, a1: Math.PI * 2 });
    }
    if (ed.commit(t('Add markup to drawing'), [...ops, ...es.map(e => ({ k: 'add' as const, e }))])) toast(t('Added to the drawing on layer AXIAL-MARKUP. The markup is still listed; delete it if you no longer need it.'), { ms: 6000 });
  };
  const open = async (id: string) => {
    let m = ed.markups.find(x => x.id === id); if (!m) return;
    const blob = m.blob ? await store.getBlob(m.blob) : undefined, url = blob ? URL.createObjectURL(blob) : '';
    const media = !m.blob ? null : !blob ? h('p', { class: 'note' }, t('The attached file is no longer on this device.'))
      : m.mime?.startsWith('audio') ? h('audio', { class: 'mk-media', controls: true, src: url })
      : m.mime?.startsWith('video') ? h('video', { class: 'mk-media', controls: true, playsinline: true, src: url }) : h('img', { class: 'mk-media', src: url, alt: kindName(m.kind) });
    const i = m.issue, row = (k: string, v: string) => v ? [h('dt', null, k), h('dd', { dir: 'auto' }, v)] : [];
    const body = h('div', null, media,
      m.text ? h('p', { class: 'mk-text', dir: 'auto' }, m.text) : null,
      h('dl', { class: 'details' }, ...(i ? [...row(t('Status'), statusName(i.status)), ...row(t('Priority'), priorityName(i.priority)), ...row(t('Assignee'), i.assignee), ...row(t('Due date'), i.due)] : []), ...row(t('Created'), dateText(m.at))),
      swatches(m.color, c => { m = edit(m!, { color: c }); }),
      h('p', { class: 'note' }, DRAWABLE.has(m.kind) ? t('Markups stay in the app unless you add them to the drawing.') : t('This markup stays in the app. It is not saved inside the drawing file.')));
    const act = (label: string, ic: string, f: () => void, kind?: 'danger') => btn({ label, icon: ic, kind, onClick: () => { s.close(); f(); } });
    const rewrite = async () => {
      const cur = m!;
      if (cur.kind === 'issue') { const data = await issueForm(cur); if (data) edit(cur, data); return; }
      const isNum = cur.kind === 'number';
      const v = await promptBox({ title: title(cur), label: isNum ? t('Number') : t('Text'), value: isNum ? String(cur.num) : cur.text, multiline: !isNum, type: isNum ? 'number' : 'text' });
      if (v === null) return;
      if (isNum) { const n = parseInt(v, 10); if (n >= 0) edit(cur, { num: n }); }
      else if (v.trim() || !['text', 'leader'].includes(cur.kind)) edit(cur, { text: v.trim() });
    };
    const s = sheet({
      title: title(m), body, onClose: () => { if (url) URL.revokeObjectURL(url); },
      actions: [act(t('Edit'), 'edit', rewrite), act(t('Move'), 'move', () => { moving = m!; ed.setSpace(m!.space); ed.run('mk-move'); }), act(t('Go to'), 'target', () => goTo(m!)),
        ...(DRAWABLE.has(m.kind) ? [act(t('Add to drawing'), 'plus', () => addToDrawing(m!))] : []), act(t('Delete'), 'trash', () => remove(m!), 'danger')],
    });
  };

  // ---------------------------------------------------------------- list and export
  const table = (ms: Markup[], files: Map<string, string>) => csv([
    [t('No.'), t('Kind'), t('Text'), t('Number'), t('Space'), 'X', 'Y', t('Color'), t('Status'), t('Priority'), t('Assignee'), t('Due date'), t('Created'), t('File')],
    ...ms.map((m, i) => [i + 1, kindName(m.kind), m.text, m.num ?? '', m.space, m.pts[0][0], m.pts[0][1], m.color, m.issue ? statusName(m.issue.status) : '', m.issue ? priorityName(m.issue.priority) : '', m.issue?.assignee ?? '', m.issue?.due ?? '', new Date(m.at).toISOString(), files.get(m.id) ?? '']),
  ]);
  const sorted = () => [...ed.markups].sort((a, b) => a.at - b.at);
  const exportZip = async () => {
    const ms = sorted(), files = new Map<string, string>(), zip: Record<string, [Uint8Array, { level: 0 }]> = {}, lost: number[] = [];
    for (const [i, m] of ms.entries()) {
      if (!m.blob) continue;
      const b = await store.getBlob(m.blob); if (!b) { lost.push(i + 1); continue; }
      const ext = /jpeg/.test(b.type) ? 'jpg' : /quicktime/.test(b.type) ? 'mov' : /audio\/mp4/.test(b.type) ? 'm4a' : (b.type.split(/[/;]/)[1] || 'bin');
      const name = `media/${i + 1}-${m.kind}.${ext}`; files.set(m.id, name); zip[name] = [new Uint8Array(await b.arrayBuffer()), { level: 0 }];
    }
    zip['annotations.csv'] = [new TextEncoder().encode(table(ms, files)), { level: 0 }];
    if (lost.length) toast(t('Media missing on this device for rows: {rows}', { rows: lost.join(', ') }), { kind: 'warn' });
    await saveFile(ed, '-annotations.zip', 'application/zip', zipSync(zip));
  };
  tool('mk-list', () => {
    let q = '', kind = '', status = '';
    const list = h('div', { class: 'ed-list' }), info = h('p', { class: 'note' });
    const draw = () => {
      const ms = sorted().reverse().filter(m => (!kind || m.kind === kind) && (!status || m.issue?.status === status) && `${title(m)} ${m.text} ${m.issue?.assignee ?? ''}`.toLowerCase().includes(q));
      info.textContent = ms.length ? t('{n} markups', { n: ms.length }) : ed.markups.length ? t('Nothing matches. Clear the search or filters.') : t('No markups yet. Add one from the Annotate tools.');
      list.replaceChildren(...ms.map(m => h('div', { class: 'ed-item' },
        h('button', { type: 'button', class: 'ed-item-main', on: { click: () => { s.close(); goTo(m); } } }, h('span', { dir: 'auto' }, m.text.split('\n')[0] || title(m)),
          h('small', null, [(m.text.split('\n')[0] || title(m)) === title(m) ? '' : title(m), m.issue ? statusName(m.issue.status) : '', m.space === 'Model' ? t('Model') : m.space, dateText(m.at)].filter(Boolean).join(' · '))),
        h('span', { style: { width: '12px', height: '12px', borderRadius: '50%', background: m.color } }),
        btn({ icon: 'info-c', title: t('Details'), kind: 'ghost', onClick: () => { s.close(); open(m.id); } }))));
    };
    const select = (label: string, all: string, items: [string, string][], set: (v: string) => void) => h('select', { class: 'input', 'aria-label': label, on: { change: (e: Event) => { set((e.target as HTMLSelectElement).value); draw(); } } }, h('option', { value: '' }, all), ...items.map(([v, l]) => h('option', { value: v }, l)));
    const s = sheet({
      title: t('Annotation list'), wide: true,
      body: h('div', null, h('div', { class: 'mk-filters' },
        h('input', { class: 'input', type: 'search', dir: 'auto', placeholder: t('Search'), 'aria-label': t('Search'), on: { input: (e: Event) => { q = (e.target as HTMLInputElement).value.trim().toLowerCase(); draw(); } } }),
        select(t('Kind'), t('All kinds'), [...new Set(ed.markups.map(m => m.kind))].map(k => [k, kindName(k)]), v => { kind = v; }),
        select(t('Status'), t('Any status'), ['open', 'progress', 'closed'].map(k => [k, statusName(k)]), v => { status = v; })), info, list),
      actions: [btn({ label: t('Export CSV'), icon: 'download', onClick: () => saveFile(ed, '-annotations.csv', 'text/csv', new TextEncoder().encode(table(sorted(), new Map()))) }),
        btn({ label: t('Export with media (ZIP)'), icon: 'download', kind: 'primary', onClick: () => exportZip().catch(e => toast(why(e), { kind: 'error' })) })],
    });
    draw();
  });

  ed.overs.push({
    paint: g => { paintMarkups(g, here()); },
    tap: (w, r) => {
      const px = 1 / ed.view.s; let best: Markup | null = null, bd = r;
      for (const m of here()) { const d = reach(m, w, px); if (d <= bd) { bd = d; best = m; } }
      if (best) open(best.id);
      return !!best;
    },
  });
}
