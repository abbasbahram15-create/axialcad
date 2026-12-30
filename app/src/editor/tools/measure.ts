/** Measurements and quantity takeoff. Raw values are stored in drawing units with the calibration in force. */
import type { Ent, MeasKind, Measure } from '../../contracts';
import { P, add, sub, mul, unit, dist, mid, ang, boxOf, padBox, nearest, loopArea, loopLen, selfCrosses, arc3, flatten, curveLen, type Curve, type Seg, type Arc } from '../../core/geom';
import { curvesOf, lineX, newId } from '../../core/edit';
import { MeasureFmt, UNITS, display, fmtLen, fmtArea, fmtAng, num, parseLen, unitOf } from '../../core/style';
import { lengthOf, outlineOf, ringOf, holeFits, facadeArea, angleBetween, sweepOf, similar, copies, quantities, csv, type Opening, type Ring } from '../../core/takeoff';
import { Editor, type Opt, type PointRes } from '../editor';
import { G } from '../gfx';
import { h, btn, sheet, promptBox, toast, field, segmented } from '../../ui/kit';
import { store } from '../../lib/store';
import { t } from '../../lib/i18n';
import { keeper, toolSet, saveFile, css, dateText } from './annotate';

/** Details some kinds keep beside the contract fields; storage and backups carry them along. */
type M = Measure & { holes?: P[][]; openings?: Opening[]; r?: number; sweep?: number; area?: number };

// ---------------------------------------------------------------- values
/** Paper layouts are in paper units, which calibration and drawing units do not describe. */
const fmtFor = (m: { space: string; cal: number }, f: MeasureFmt): MeasureFmt =>
  m.space !== 'Model' ? { ...f, units: 0, show: 'du', cal: 1 } : { ...f, cal: m.cal, show: !f.units && m.cal !== 1 && f.show === 'du' ? 'm' : f.show };
const basis = (m: { space: string; cal: number }, f: MeasureFmt) => m.space !== 'Model' ? t('paper distance') : m.cal !== 1 ? t('calibrated estimate') : !f.units ? t('no units in file') : t('model units');
const hasUnits = (k: MeasKind) => k !== 'angle' && k !== 'count';
const kindName = (k: MeasKind) => t(({ distance: 'Distance', chain: 'Continuous', batch: 'Batch lengths', area: 'Area', facade: 'Facade', coord: 'Coordinates', arclen: 'Arc length', entity: 'Entity', angle: 'Angle', count: 'Count items' } as const)[k]);
function valueText(m: M, f: MeasureFmt): string {
  const u = fmtFor(m, f);
  switch (m.kind) {
    case 'area': case 'facade': return fmtArea(m.value, u);
    case 'angle': return fmtAng(m.value, 2);
    case 'count': return t('{n} items', { n: num(m.value, 0) });
    case 'coord': { const c = m.space === 'Model' ? { ...u, cal: 1 } : u; return `X ${fmtLen(m.pts[0][0], c)}, Y ${fmtLen(m.pts[0][1], c)}`; }
    case 'entity': return m.value ? fmtLen(m.value, u) : fmtArea(m.area ?? 0, u);
    default: return fmtLen(m.value, u);
  }
}
function canvasText(m: M, f: MeasureFmt): string {
  const u = fmtFor(m, f), lines = [m.label, valueText(m, f)];
  if (m.kind === 'area') lines.push(t('Perimeter {v}', { v: fmtLen(m.perim ?? 0, u) }));
  if (m.kind === 'facade') lines.push(t('Net wall area'));
  if (m.kind === 'arclen') lines.push(`R ${fmtLen(m.r ?? 0, u)} · ${fmtAng(m.sweep ?? 0, 1)}`);
  if (hasUnits(m.kind) && m.kind !== 'coord' && basis(m, f) !== t('model units')) lines.push(basis(m, f));
  return lines.filter(Boolean).join('\n');
}

// ---------------------------------------------------------------- painting
const INK = '#0a9bb5';
const center = (pts: P[]): P => mul(pts.reduce(add, [0, 0] as P), 1 / pts.length);
const halfway = (pts: P[]): P => {
  let left = pts.reduce((s, p, i) => s + (i ? dist(pts[i - 1], p) : 0), 0) / 2;
  for (let i = 1; i < pts.length; i++) { const d = dist(pts[i - 1], pts[i]); if (d >= left && d > 0) return add(pts[i - 1], mul(sub(pts[i], pts[i - 1]), left / d)); left -= d; }
  return pts[0];
};
function shade(g: G, rings: P[][]) {
  const c = g.c; c.save(); c.beginPath();
  for (const r of rings) { r.forEach((p, i) => { const [x, y] = g.px(p); if (i) c.lineTo(x * g.dpr, y * g.dpr); else c.moveTo(x * g.dpr, y * g.dpr); }); c.closePath(); }
  c.fillStyle = 'rgba(10,155,181,.16)'; c.fill('evenodd'); c.restore();
}
/** Label boxes already painted in this pass; a label that would cover one moves down below it. */
let boxes: [number, number, number, number][] = [];
function clear([x, y]: P, s: string): number {
  const rows = s.split('\n'), w = Math.max(...rows.map(r => r.length)) * 7 + 14, hh = rows.length * 17 + 10; let dy = 0;
  for (let i = 0; i < 12; i++) { const hit = boxes.find(b => Math.abs(b[0] - x) < (b[2] + w) / 2 && Math.abs(b[1] - y - dy) < (b[3] + hh) / 2); if (!hit) break; dy = hit[1] - y + (hit[3] + hh) / 2 + 2; }
  boxes.push([x, y + dy, w, hh]); return dy;
}
function paintOne(g: G, m: M, f: MeasureFmt) {
  const o = { color: INK, width: 1.8 }, pts = m.pts, tag = (p: P, s = canvasText(m, f)) => g.label(p, s, { center: true, border: INK, dy: clear(g.px(p), s) });
  const ends = (ps: P[]) => ps.forEach(p => g.square(p, 2.5, { ...o, fill: INK }));
  switch (m.kind) {
    case 'area': shade(g, [pts, ...m.holes ?? []]); g.poly(pts, true, o); for (const r of m.holes ?? []) g.poly(r, true, { ...o, dash: [5, 4] }); tag(center(pts)); break;
    case 'chain': g.poly(pts, false, o); ends(pts); for (let i = 1; i < pts.length - 1 || (i === 1 && pts.length === 2); i++) tag(mid(pts[i - 1], pts[i]), fmtLen(dist(pts[i - 1], pts[i]), fmtFor(m, f))); tag(pts[pts.length - 1]); break;
    case 'facade': g.poly(pts, false, { ...o, width: 4 }); ends(pts); tag(halfway(pts)); break;
    case 'coord': g.circle(pts[0], 4, o); g.label(pts[0], canvasText(m, f), { dx: 10, dy: -14, border: INK }); break;
    case 'angle': {
      const [v, a, b] = pts, r = 24 * g.unit, a0 = ang(v, a); let sw = ang(v, b) - a0; sw = Math.atan2(Math.sin(sw), Math.cos(sw));
      g.line(v, a, o); g.line(v, b, o); g.poly(Array.from({ length: 25 }, (_, i) => add(v, mul([Math.cos(a0 + sw * i / 24), Math.sin(a0 + sw * i / 24)], r))), false, o);
      tag(add(v, mul([Math.cos(a0 + sw / 2), Math.sin(a0 + sw / 2)], r * 2))); break;
    }
    case 'count': for (const p of pts) g.circle(p, 9, o); if (pts.length) g.label(pts[0], canvasText(m, f), { dx: 14, dy: -14, border: INK }); break;
    case 'entity': g.poly(pts, false, { ...o, dash: [7, 4] }); tag(halfway(pts)); break;
    default: g.poly(pts, false, o); ends([pts[0], pts[pts.length - 1]]); tag(halfway(pts));
  }
}
export function paintMeasures(g: G, ms: Measure[], fmt: MeasureFmt) { boxes = []; for (const m of ms) if (!m.hidden && m.pts.length) paintOne(g, m, fmt); }

// ---------------------------------------------------------------- tools
export function setupMeasure(ed: Editor) {
  const tool = toolSet(ed);
  const change = keeper<Measure>(ed, () => ed.measures, v => { ed.measures = v; }, m => store.putMeasure(m), id => store.delMeasure(id));
  const calNow = () => ed.scene.space === 'Model' ? ed.fmt.cal : 1;
  const now = () => ({ space: ed.scene.space, cal: calNow() });
  const U = () => fmtFor(now(), ed.fmt);
  const make = (kind: MeasKind, pts: P[], value: number, more: Partial<M> = {}): M => ({ id: newId(), file: ed.meta.id, ...now(), kind, pts, value, label: '', hidden: false, at: Date.now(), ...more });
  const save = <T extends M>(m: T): T => { change([], [m]); return m; };
  // isolates keep "5 m" in order inside right-to-left text
  const note = (value: string) => `\u2066${value}\u2069 · ${basis(now(), ed.fmt)}`;
  css('ms-css', `.ms-total{font-weight:600;margin-bottom:8px}.ms-open{display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:6px;align-items:end}.ms-open .field-label{font-size:12px}
.boq-row{border-bottom:1px solid var(--line);padding:4px 0}.boq-row>label{display:flex;gap:12px;align-items:center;min-height:48px;overflow-wrap:anywhere}.boq-row>label input{flex:none;width:22px;height:22px}.boq-row small{display:block;color:var(--muted)}
.boq-fields{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:0 0 8px}.boq-fields>:first-child{grid-column:1/-1}`);

  /** Points until the finishing button, or a chip that is not handled here. */
  async function collect(first: string, next: string, o: { min: number; done: string; closed?: boolean; chips?: Opt[]; live?: (pts: P[]) => string; hint?: string }): Promise<{ pts: P[]; k?: string }> {
    const pts: P[] = [];
    for (;;) {
      const last = pts[pts.length - 1];
      const r: PointRes = await ed.point(pts.length ? next : first, {
        base: last ?? null, hint: pts.length ? o.live?.(pts) : o.hint, done: pts.length >= o.min ? o.done : undefined, extra: pts.slice(0, 1),
        opts: pts.length ? [{ id: 'undo', label: t('Undo point'), icon: 'undo' }] : o.chips,
        preview: (p, g) => {
          const all = [...pts, p]; if (!pts.length) return;
          g.poly(all, false, { color: INK }); if (o.closed && all.length > 2) { shade(g, [all]); g.line(p, pts[0], { color: INK, dash: [4, 4] }); }
          if (o.live) g.label(o.closed ? center(all) : mid(last, p), o.live(all), { center: true });
        },
      });
      if (r.p) { if (!last || dist(last, r.p) > 0) pts.push(r.p); }
      else if (r.k === 'undo') pts.pop();
      else if (r.k === 'done') return { pts };
      else return { pts, k: r.k };
    }
  }
  const pathLen = (pts: P[]) => pts.reduce((s, p, i) => s + (i ? dist(pts[i - 1], p) : 0), 0);

  // ---------------------------------------------------------------- lengths
  const spread = (a: P, b: P) => `${fmtLen(dist(a, b), U())} · dx ${fmtLen(Math.abs(b[0] - a[0]), U())} · dy ${fmtLen(Math.abs(b[1] - a[1]), U())} · ${fmtAng((ang(a, b) + Math.PI * 2) % (Math.PI * 2), 2)}`;
  tool('ms-dist', async () => {
    let last = '';
    for (;;) {
      const a = await ed.at(t('First point'), { hint: last || basis(now(), ed.fmt) });
      const b = await ed.at(t('Second point'), { base: a, hint: basis(now(), ed.fmt), preview: (p, g) => { g.line(a, p, { color: INK }); g.label(mid(a, p), spread(a, p).replaceAll(' · ', '\n'), { center: true }); } });
      if (dist(a, b) <= 0) continue;
      save(make('distance', [a, b], dist(a, b)));
      last = note(spread(a, b));
    }
  });
  tool('ms-chain', async () => {
    const live = (pts: P[]) => note(t('Segment {s}, total {total}', { s: pts.length > 1 ? fmtLen(dist(pts[pts.length - 2], pts[pts.length - 1]), U()) : fmtLen(0, U()), total: fmtLen(pathLen(pts), U()) }));
    let hint = basis(now(), ed.fmt);
    for (;;) {
      const { pts } = await collect(t('First point'), t('Next point'), { min: 2, done: t('Finish'), live, hint });
      save(make('chain', pts, pathLen(pts)));
      hint = note(t('Last total: {v}', { v: fmtLen(pathLen(pts), U()) }));
    }
  });
  tool('ms-batch', async alive => {
    const es = await ed.pickSet(t('Select the lines to measure, then press Done'), e => lengthOf(e) !== null);
    alive();
    const ms = es.map(e => make('batch', outlineOf(e), lengthOf(e)!, { group: e.layer }));
    change([], ms); ed.select([]);
    const by = new Map<string, number[]>(); for (const m of ms) { const a = by.get(m.group!) ?? []; a.push(m.value); by.set(m.group!, a); }
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    const s = sheet({
      title: t('Batch lengths'), actions: [btn({ label: t('Close'), kind: 'primary', onClick: () => s.close() })], body: h('div', null,
        h('p', { class: 'ms-total' }, t('{n} objects, total {total}', { n: ms.length, total: fmtLen(sum(ms.map(m => m.value)), U()) })),
        h('p', { class: 'note' }, basis(now(), ed.fmt)),
        ...[...by].map(([layer, a]) => h('section', { class: 'ed-rep' }, h('h3', null, h('bdi', null, layer), ' · ', h('bdi', { dir: 'ltr' }, fmtLen(sum(a), U()))),
          h('ul', null, ...a.map(v => h('li', { dir: 'ltr' }, fmtLen(v, U()))))))),
    });
  });
  tool('ms-arc', async () => {
    const arcIn = (e: Ent, p: P): Arc | null => { let best: Curve | null = null, d = Infinity; for (const c of curvesOf(e)) { const n = nearest(c, p).d; if (n < d) { d = n; best = c; } } return best?.k === 'arc' ? best : null; };
    const keep = (c: Arc) => { const sw = sweepOf(c.a0, c.a1); return save(make('arclen', flatten(c, c.r / 500), curveLen(c), { r: c.r, sweep: sw })); };
    let hint = basis(now(), ed.fmt);
    for (;;) {
      let c: Arc | null = null;
      const first = await ed.point(t('Start of the arc'), { hint, opts: [{ id: 'obj', label: t('Pick arc or circle') }] });
      if (first.k) {
        const r = await ed.pick(t('Tap an arc or circle'), { opts: [{ id: 'pts', label: t('Use three points') }] });
        if (!r.e) continue;
        c = arcIn(r.e, r.p!); if (!c) { toast(t('That part is straight. Tap an arc, a circle or a curved part of a polyline.'), { kind: 'warn' }); continue; }
      } else {
        const a = first.p!, b = await ed.at(t('A point on the arc'), { base: a, ortho: false });
        const end = await ed.at(t('End of the arc'), { base: b, ortho: false, preview: (p, g) => { const x = arc3(a, b, p); if (x) { g.curves([x], { color: INK }); g.label(p, `${fmtLen(curveLen(x), U())}\nR ${fmtLen(x.r, U())}`, { dy: -34 }); } } });
        c = arc3(a, b, end); if (!c) { toast(t('The three points are in one line. Pick a point on the curve.'), { kind: 'warn' }); continue; }
      }
      const m = keep(c); hint = note(`${fmtLen(m.value, U())} · R ${fmtLen(m.r!, U())} · ${fmtAng(m.sweep!, 1)}`);
    }
  });

  // ---------------------------------------------------------------- areas
  const ringFrom = async (): Promise<Ring | null> => {
    const r = await ed.pick(t('Tap a closed object'), { opts: [{ id: 'pts', label: t('Use points') }] });
    if (!r.e) return null;
    const ring = ringOf(r.e);
    if (!ring) toast(t('That object is not closed. Pick a closed polyline, circle, ellipse or hatch.'), { kind: 'warn' });
    else if (r.e.t !== 'hatch' && selfCrosses(ring.pts)) toast(t('The outline crosses itself, so the area cannot be trusted. Draw the corners in order around the shape.'), { kind: 'warn' });
    else return ring;
    return null;
  };
  const areaChips = (): Opt => ({ id: 'obj', label: t('Pick closed object') });
  const liveArea = (pts: P[]) => pts.length > 2 ? note(fmtArea(Math.abs(loopArea(pts)), U())) : basis(now(), ed.fmt);
  async function hole(m: M): Promise<M> {
    const r = await collect(t('First corner of the hole'), t('Next corner of the hole'), { min: 3, done: t('Finish'), closed: true, chips: [areaChips()], live: liveArea });
    let pts = r.pts, area = 0;
    if (r.k === 'obj') { const ring = await ringFrom(); if (!ring) return m; ({ pts, area } = ring); }
    else area = Math.abs(loopArea(pts));
    if (!holeFits(m.pts, m.holes ?? [], pts) || area >= m.value) { toast(t('The hole must lie inside the area without crossing it or another hole. Draw it again.'), { kind: 'warn' }); return m; }
    const n: M = { ...m, holes: [...m.holes ?? [], pts], value: m.value - area };
    change([m], [n]); return n;
  }
  tool('ms-area', async alive => {
    let last: M | null = null;
    for (;;) {
      const chips = [areaChips(), ...(last ? [{ id: 'hole', label: t('Subtract hole'), icon: 'minus' }] : [])];
      const r = await collect(t('First corner of the area'), t('Next corner'), { min: 3, done: t('Finish'), closed: true, chips, live: liveArea, hint: last ? note(t('Area {a}, perimeter {p}', { a: fmtArea(last.value, U()), p: fmtLen(last.perim!, U()) })) : basis(now(), ed.fmt) });
      // undo may have removed or changed it
      const cur: M | undefined = last ? ed.measures.find(x => x.id === last!.id) : undefined;
      if (r.k === 'hole') { if (cur) last = await hole(cur); else last = null; alive(); continue; }
      if (r.k === 'obj') { const ring = await ringFrom(); if (ring) last = save(make('area', ring.pts, ring.area, { perim: ring.perim })); continue; }
      if (selfCrosses(r.pts) || !loopArea(r.pts)) { toast(t('The outline crosses itself, so the area cannot be trusted. Draw the corners in order around the shape.'), { kind: 'warn' }); continue; }
      last = save(make('area', r.pts, Math.abs(loopArea(r.pts)), { perim: loopLen(r.pts, true) }));
    }
  });

  // ---------------------------------------------------------------- facade
  interface Row { w: string; h: string; n: string }
  /** Heights and openings are typed in the display unit. */
  const typed = (s: string) => { const f = U(), v = parseLen(s, UNITS.find(u => u.id === display(f).label)?.code ?? 0); return v === null || v < 0 ? null : v / display(f).k; };
  const facadeForm = (length: number, state: { height: string; rows: Row[] }) => new Promise<'pick' | { height: number; openings: Opening[] } | null>(done => {
    let out: 'pick' | { height: number; openings: Opening[] } | null = null;
    const u = display(U()).label, sum = h('p', { class: 'ms-total', role: 'status' }), rows = h('div', { class: 'ed-form' });
    const read = () => {
      const height = typed(state.height), openings: Opening[] = [];
      for (const r of state.rows) { if (!r.w && !r.h) continue; const w = typed(r.w), hh = typed(r.h), n = parseLen(r.n || '1'); if (w === null || hh === null || n === null || n < 0) return null; openings.push({ w, h: hh, n }); }
      return height ? { height, openings, ...facadeArea(length, height, openings) } : null;
    };
    const live = () => { const v = read(); sum.textContent = v ? t('Gross {g}, net {n}', { g: fmtArea(v.gross, U()), n: fmtArea(v.net, U()) }) : t('Enter the wall height.'); };
    const input = (value: string, set: (v: string) => void) => h('input', { class: 'input', inputmode: 'decimal', dir: 'ltr', value, on: { input: (e: Event) => { set((e.target as HTMLInputElement).value); live(); } } });
    const draw = () => rows.replaceChildren(...state.rows.map((r, i) => h('div', { class: 'ms-open' }, field(t('Width'), input(r.w, v => { r.w = v; })), field(t('Height'), input(r.h, v => { r.h = v; })), field(t('Count'), input(r.n, v => { r.n = v; })),
      btn({ icon: 'trash', title: t('Delete'), kind: 'ghost', onClick: () => { state.rows.splice(i, 1); draw(); live(); } }))));
    const s = sheet({
      title: t('Facade'), onClose: () => done(out),
      body: h('div', { class: 'ed-form' }, h('p', { class: 'note' }, t('Base length {v}', { v: fmtLen(length, U()) }), ' · ', basis(now(), ed.fmt)),
        field(t('Wall height ({unit})', { unit: u }), input(state.height, v => { state.height = v; })),
        btn({ icon: 'target', label: t('Pick height on drawing'), onClick: () => { out = 'pick'; s.close(); } }),
        h('strong', null, t('Openings to deduct')), rows,
        btn({ icon: 'plus', label: t('Add opening'), onClick: () => { state.rows.push({ w: '', h: '', n: '1' }); draw(); } }), sum),
      actions: [btn({ label: t('Save'), kind: 'primary', onClick: () => {
        const v = read(); if (!v) { toast(t('Enter the height and each opening as positive numbers.'), { kind: 'warn' }); return; }
        if (v.net < 0) { toast(t('The openings are larger than the wall. Check their sizes and counts.'), { kind: 'warn' }); return; }
        out = v; s.close();
      } })],
    });
    draw(); live();
  });
  tool('ms-facade', async alive => {
    for (;;) {
      const { pts } = await collect(t('First point of the wall base'), t('Next point of the wall base'), { min: 2, done: t('Finish base'), live: p => note(fmtLen(pathLen(p), U())), hint: basis(now(), ed.fmt) });
      const length = pathLen(pts), state = { height: '', rows: [] as Row[] };
      ed.sketch = g => g.poly(pts, false, { color: INK, width: 4 });
      for (;;) {
        const r = await facadeForm(length, state); alive();
        if (!r) break;
        if (r !== 'pick') { const { net } = facadeArea(length, r.height, r.openings); save(make('facade', pts, net, { height: r.height, perim: length, openings: r.openings })); break; }
        const a = await ed.at(t('Bottom of the wall height')), b = await ed.at(t('Top of the wall height'), { base: a });
        state.height = String(+(dist(a, b) * display(U()).k).toFixed(4));
      }
      ed.sketch = null;
    }
  });

  // ---------------------------------------------------------------- points, angles, objects
  tool('ms-coord', async () => {
    let hint = '';
    for (;;) { const p = await ed.at(t('Tap a point'), { hint }); hint = valueText(save(make('coord', [p], 0)), ed.fmt); }
  });
  const segNear = (e: Ent, p: P): Seg | null => { let best: Curve | null = null, d = Infinity; for (const c of curvesOf(e)) { const n = nearest(c, p).d; if (n < d) { d = n; best = c; } } return best?.k === 'seg' ? best : null; };
  async function twoLines(): Promise<P[] | null> {
    const side: { s: Seg; q: P }[] = [];
    while (side.length < 2) {
      const r = await ed.pick(side.length ? t('Tap the second line') : t('Tap the first line'), { opts: [{ id: 'pts', label: t('Use three points') }] });
      if (!r.e) return null;
      const s = segNear(r.e, r.p!);
      if (!s) toast(t('Tap a straight line.'), { kind: 'warn' }); else side.push({ s, q: nearest(s, r.p!).p });
    }
    const [a, b] = side, v = lineX(a.s.a, a.s.b, b.s.a, b.s.b);
    if (!v) { toast(t('These lines are parallel. Pick two lines that meet.'), { kind: 'warn' }); return null; }
    const arm = ({ s, q }: { s: Seg; q: P }) => dist(q, v) > 1e-9 ? q : dist(s.a, v) > dist(s.b, v) ? s.a : s.b;
    return [v, arm(a), arm(b)];
  }
  tool('ms-angle', async () => {
    let hint = '';
    for (;;) {
      const r = await ed.point(t('Tap the corner of the angle'), { hint, opts: [{ id: 'lines', label: t('Use two lines') }] });
      let pts: P[] | null;
      if (r.k) pts = await twoLines();
      else {
        const v = r.p!, a = await ed.at(t('A point on the first side'), { base: v });
        const b = await ed.at(t('A point on the second side'), { base: v, ortho: false, preview: (p, g) => { g.line(v, a, { color: INK }); g.line(v, p, { color: INK }); g.label(p, fmtAng(angleBetween(v, a, p), 2), { dy: -34 }); } });
        pts = dist(v, a) && dist(v, b) ? [v, a, b] : null;
      }
      if (pts) hint = fmtAng(save(make('angle', pts, angleBetween(pts[0], pts[1], pts[2]))).value, 2);
    }
  });
  const describe = (e: Ent): M | null => {
    const length = lengthOf(e), ring = ringOf(e);
    if (length === null && !ring) return null;
    const r = e.t === 'circle' || e.t === 'arc' ? e.r : undefined, pts = ring ? [...ring.pts, ring.pts[0]] : outlineOf(e);
    return make('entity', pts, length ?? 0, { area: ring?.area, perim: ring?.perim, r, label: `${ed.typeName(e)} · ${e.layer}` });
  };
  const entitySheet = (ms: M[]) => new Promise<void>(done => {
    const s = sheet({
      title: t('Entity'), onClose: done, actions: [btn({ label: t('Close'), kind: 'primary', onClick: () => s.close() })],
      body: h('div', null, h('p', { class: 'note' }, basis(now(), ed.fmt)), ...ms.map(m => h('section', { class: 'ed-rep' }, h('h3', { dir: 'auto' }, m.label),
        h('dl', { class: 'details' }, ...([[t('Length'), m.value ? fmtLen(m.value, U()) : ''], [t('Area'), m.area !== undefined ? fmtArea(m.area, U()) : ''], [t('Perimeter'), m.perim !== undefined ? fmtLen(m.perim, U()) : ''], [t('Radius'), m.r !== undefined ? fmtLen(m.r, U()) : '']] as const)
          .flatMap(([k, v]) => v ? [h('dt', null, k), h('dd', { dir: 'ltr' }, v)] : []))))),
    });
  });
  const nothing = () => toast(t('This object has no length or area. Pick a line, arc, polyline, circle or hatch.'), { kind: 'warn' });
  tool('ms-entity', async alive => {
    const chosen = ed.selected();
    for (;;) {
      const es = chosen.length ? chosen : [(await ed.pick(t('Tap an object'))).e!];
      const ms = es.map(describe).filter((m): m is M => !!m);
      if (ms.length) { change([], ms); await entitySheet(ms); alive(); } else nothing();
      if (chosen.length) return;
    }
  });
  tool('ms-count', async () => {
    let hint = '';
    for (;;) {
      const { e } = await ed.pick(t('Tap an object to count all like it'), { hint });
      const same = ed.doc.spaceEnts(ed.scene.space).filter(x => ed.doc.shown(x) && similar(e!, x));
      const n = same.reduce((s, x) => s + copies(x), 0), name = e!.t === 'insert' ? e!.block : `${ed.typeName(e!)} · ${e!.layer}`;
      const at = same.map(x => { const b = ed.doc.itemBox(x.id); return x.t === 'insert' ? [x.p[0], x.p[1]] as P : b ? mid([b.minX, b.minY], [b.maxX, b.maxY]) : null; }).filter((p): p is P => !!p);
      save(make('count', at, n, { label: name }));
      hint = t('{n} items: {name}', { n, name });
      toast(hint);
    }
  });

  // ---------------------------------------------------------------- calibration
  const setCal = (v: number) => {
    const put = (c: number) => { ed.fmt.cal = c; store.setKv('cal:' + ed.meta.id, c).catch(e => toast(String(e?.message || e), { kind: 'error' })); ed.sync(); };
    const old = ed.fmt.cal; put(v); ed.act(() => put(old), () => put(v));
  };
  const calSheet = (measured: number) => new Promise<void>(done => {
    const units = ['mm', 'cm', 'm', 'in', 'ft']; let u = units.includes(ed.fmt.show) ? ed.fmt.show : 'm';
    const input = h('input', { class: 'input', inputmode: 'decimal', dir: 'ltr', autofocus: true }) as HTMLInputElement;
    const src = unitOf(ed.doc.units);
    const s = sheet({
      title: t('Calibrate'), onClose: done,
      body: h('div', { class: 'ed-form' }, h('p', { class: 'note' }, t('This changes measurements only, not the drawing. Earlier results keep the scale they were measured with.')),
        h('p', null, t('The drawing gives this as {v}.', { v: fmtLen(measured, { ...ed.fmt, cal: 1 }) })),
        field(t('True length'), input), segmented(units.map(id => ({ id, label: id })), u, v => { u = v; })),
      actions: [btn({ label: t('Save'), kind: 'primary', onClick: () => {
        const v = parseLen(input.value); if (!v || v <= 0) { toast(t('Type the true length as a number above zero.'), { kind: 'warn' }); input.focus(); return; }
        const meters = v * UNITS.find(x => x.id === u)!.m;
        setCal((src ? meters / src.m : meters) / measured);
        toast(t('Calibrated. New measurements are calibrated estimates.')); s.close();
      } })],
    });
  });
  tool('ms-cal', async alive => {
    if (ed.scene.space !== 'Model') { toast(t('Calibrate in Model space. Paper layouts show paper distance.'), { kind: 'warn' }); return; }
    for (;;) {
      const opts = [{ id: 'line', label: t('Pick a line') }, ...(ed.fmt.cal !== 1 ? [{ id: 'reset', label: t('Reset calibration') }] : [])];
      const r = await ed.point(t('First point of a known length'), { opts, hint: ed.fmt.cal !== 1 ? t('Calibrated: factor {k}', { k: num(ed.fmt.cal, 6) }) : t('Changes measurements only, not the drawing') });
      let d = 0;
      if (r.k === 'reset') { setCal(1); toast(t('Calibration removed')); continue; }
      else if (r.k) {
        const x = await ed.pick(t('Tap the known line'), { opts: [{ id: 'pts', label: t('Use points') }] });
        if (!x.e) continue;
        const s = segNear(x.e, x.p!); if (!s) { toast(t('Tap a straight line.'), { kind: 'warn' }); continue; }
        d = dist(s.a, s.b);
      } else d = dist(r.p!, await ed.at(t('Second point of the known length'), { base: r.p, preview: (p, g) => g.line(r.p!, p, { color: INK }) }));
      if (!(d > 0)) continue;
      await calSheet(d); alive(); return;
    }
  });

  // ---------------------------------------------------------------- results
  const newest = () => [...ed.measures].sort((a, b) => b.at - a.at) as M[];
  const spaceName = (s: string) => s === 'Model' ? t('Model') : s;
  const rounded = (v: number) => +v.toFixed(ed.fmt.prec);
  /** A stored measurement as number + unit, in the display unit. */
  function quantity(m: M): { v: number; unit: string } {
    const d = display(fmtFor(m, ed.fmt)), isArea = m.kind === 'area' || m.kind === 'facade' || (m.kind === 'entity' && !m.value);
    if (m.kind === 'count') return { v: m.value, unit: t('no.') };
    if (m.kind === 'angle') return { v: rounded(m.value * 180 / Math.PI), unit: '°' };
    if (m.kind === 'coord') return { v: 0, unit: '' };
    return isArea ? { v: rounded((m.kind === 'entity' ? m.area ?? 0 : m.value) * d.k * d.k), unit: d.label + '²' } : { v: rounded(m.value * d.k), unit: d.label };
  }
  const resultsCsv = () => csv([[t('Label'), t('Kind'), t('Value'), t('Unit'), t('Group'), t('Basis'), t('Space'), t('Date')],
    ...newest().map(m => { const q = quantity(m); return [m.label, kindName(m.kind), m.kind === 'coord' ? valueText(m, ed.fmt) : q.v, q.unit, m.group ?? '', hasUnits(m.kind) ? basis(m, ed.fmt) : '', spaceName(m.space), new Date(m.at).toISOString()]; })]);
  const rename = async (m: M) => {
    const label = await promptBox({ title: t('Rename'), label: t('Label'), value: m.label }); if (label === null) return;
    const group = await promptBox({ title: t('Group'), label: t('Group'), value: m.group ?? '' }); if (group === null) return;
    change([m], [{ ...m, label: label.trim(), group: group.trim() } as M]);
  };
  tool('ms-list', () => {
    const list = h('div', { class: 'ed-list' }), info = h('div');
    const draw = () => {
      const ms = newest(), kinds = [...new Set(ms.map(m => m.kind))];
      const total = (k: MeasKind) => {
        const of = ms.filter(m => m.kind === k), sum = new Map<string, number>();
        if (k !== 'coord' && k !== 'angle') for (const m of of) { const q = quantity(m); sum.set(q.unit, (sum.get(q.unit) ?? 0) + q.v); }
        return h('div', null, `${kindName(k)}: ${of.length}`, ...[...sum].flatMap(([u, v]) => [' · ', h('bdi', { dir: 'ltr' }, `${num(v, ed.fmt.prec)} ${u}`)]));
      };
      info.replaceChildren(h('p', { class: 'ms-total' }, ms.length ? t('{n} results', { n: ms.length }) : t('No measurements yet. Take one from the Measure tools.')), h('div', { class: 'note' }, ...kinds.map(total)));
      list.replaceChildren(...ms.map(m => h('div', { class: 'ed-item' + (m.hidden ? ' off' : '') },
        h('button', { type: 'button', class: 'ed-item-main', on: { click: () => { s.close(); ed.setSpace(m.space); if (m.pts.length) { const b = boxOf(m.pts); ed.show(padBox(b, 0)); } } } },
          h('bdi', { dir: 'ltr' }, valueText(m, ed.fmt)), h('small', { dir: 'auto' }, [m.label || kindName(m.kind), m.group, hasUnits(m.kind) ? basis(m, ed.fmt) : '', dateText(m.at)].filter(Boolean).join(' · '))),
        btn({ icon: m.hidden ? 'eye-off' : 'eye', title: m.hidden ? t('Show') : t('Hide'), kind: 'ghost', onClick: () => { change([m], [{ ...m, hidden: !m.hidden }]); draw(); } }),
        btn({ icon: 'edit', title: t('Rename'), kind: 'ghost', onClick: async () => { await rename(m); draw(); } }),
        btn({ icon: 'trash', title: t('Delete'), kind: 'ghost', onClick: () => { change([m], []); draw(); } }))));
    };
    const s = sheet({
      title: t('Results'), wide: true, body: h('div', null, info, list),
      actions: [btn({ label: t('Clear all'), icon: 'trash', onClick: () => {
        if (!ed.measures.length) return;
        change([...ed.measures], []); draw(); toast(t('All results cleared'), { action: { label: t('Undo'), run: () => { ed.stepBack(); draw(); } } });
      } }), btn({ label: t('Export CSV'), icon: 'download', kind: 'primary', onClick: () => saveFile(ed, '-measurements.csv', 'text/csv', new TextEncoder().encode(resultsCsv())) })],
    });
    draw();
  });

  // ---------------------------------------------------------------- takeoff
  interface Item { key: string; name: string; source: string; qty: number; unit: string; basis: string; group: string }
  function takeoffItems(): Item[] {
    const out: Item[] = [];
    for (const m of newest().reverse()) {
      if (m.hidden || m.kind === 'coord' || m.kind === 'angle') continue;
      const q = quantity(m);
      out.push({ key: m.id, name: m.label || kindName(m.kind), source: t('Measurement'), qty: q.v, unit: q.unit, basis: m.kind === 'count' ? t('count') : basis(m, ed.fmt), group: m.group ?? '' });
    }
    const d = display(U()), why = basis(now(), ed.fmt);
    for (const q of quantities(ed.doc.spaceEnts(ed.scene.space).filter(e => ed.doc.shown(e)))) {
      const row = q.kind === 'blocks' ? { source: t('Block count'), qty: q.value, unit: t('no.'), basis: t('count') }
        : q.kind === 'length' ? { source: t('Layer length'), qty: rounded(q.value * d.k), unit: d.label, basis: why }
          : { source: t('Hatch area'), qty: rounded(q.value * d.k * d.k), unit: d.label + '²', basis: why };
      out.push({ key: q.kind + ':' + q.name, name: q.name, group: '', ...row });
    }
    return out;
  }
  tool('ms-boq', () => {
    type Pick = { on: boolean; desc: string; unit: string; group: string };
    const items = takeoffItems(), saved: Record<string, Pick> = { ...ed.defs.boq };
    const chosen = () => items.filter(i => saved[i.key]?.on);
    const keep = () => ed.saveDefs({ boq: saved });
    const go = btn({ label: t('Export CSV'), icon: 'download', kind: 'primary', onClick: () => {
      const rows = chosen().map((i, n) => [n + 1, saved[i.key].desc, saved[i.key].group, i.qty, saved[i.key].unit, i.basis, `${i.source}: ${i.name}`]);
      saveFile(ed, '-takeoff.csv', 'text/csv', new TextEncoder().encode(csv([[t('Item'), t('Description'), t('Group'), t('Quantity'), t('Unit'), t('Basis'), t('Source')], ...rows])));
    } });
    const count = h('p', { class: 'ms-total', role: 'status' });
    const tally = () => { const n = chosen().length; go.disabled = !n; count.textContent = t('{n} rows ticked', { n }); };
    const row = (i: Item) => {
      const p = saved[i.key] ??= { on: false, desc: i.name, unit: i.unit, group: i.group };
      const fields = h('div', { class: 'boq-fields', hidden: !p.on }, ...([['desc', t('Description')], ['unit', t('Unit')], ['group', t('Group')]] as const).map(([k, label]) =>
        field(label, h('input', { class: 'input', dir: 'auto', value: p[k], on: { input: (e: Event) => { p[k] = (e.target as HTMLInputElement).value; keep(); } } }))));
      const box = h('input', { type: 'checkbox', checked: p.on, on: { change: (e: Event) => { p.on = (e.target as HTMLInputElement).checked; fields.hidden = !p.on; keep(); tally(); } } });
      return h('div', { class: 'boq-row' }, h('label', null, box, h('span', null, h('bdi', null, i.name), h('small', null, `${i.source} · `, h('bdi', { dir: 'ltr' }, `${num(i.qty, ed.fmt.prec)} ${i.unit}`), ` · ${i.basis}`))), fields);
    };
    sheet({
      title: t('Takeoff CSV'), wide: true, actions: [go],
      body: h('div', null, h('p', { class: 'note' }, t('Tick the rows to export. Drawing quantities cover visible objects in this space; objects inside blocks are not measured.')), count,
        items.length ? h('div', null, ...items.map(row)) : h('p', { class: 'note' }, t('There is nothing to take off yet. Measure something first.'))),
    });
    tally();
  });

  ed.overs.push({ paint: g => paintMeasures(g, ed.measures.filter(m => m.space === ed.scene.space), ed.fmt) });
}
