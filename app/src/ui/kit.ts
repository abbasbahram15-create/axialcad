// Small DOM UI kit. Styles are in base.css. All text passed in must already be translated.
import { ICONS } from './icons';
import { t } from '../lib/i18n';

type Kid = Node | string | null | undefined | false;

export function h(tag: string, attrs?: Record<string, any> | null, ...kids: Kid[]): HTMLElement {
  const el = document.createElement(tag);
  let value: unknown;
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined) continue;
    if (k === 'class') el.className = String(v || '');
    else if (k === 'style') {
      if (typeof v === 'string') el.setAttribute('style', v);
      else for (const [p, x] of Object.entries(v as Record<string, string>)) p.startsWith('-') ? el.style.setProperty(p, x) : ((el.style as any)[p] = x);
    } else if (k === 'on') {
      for (const [ev, fn] of Object.entries(v as Record<string, EventListener>)) el.addEventListener(ev, fn);
    } else if (k === 'value') value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'indeterminate') (el as any)[k] = !!v;
    else if (k.startsWith('aria-') || k.startsWith('data-')) el.setAttribute(k, String(v));
    else if (v !== false) el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) el.append(c);
  if (value !== undefined) (el as any).value = value; // after children, so <select> works
  return el;
}

const MIRROR = new Set(['back', 'chev-end']);

export function icon(name: string, size = 20): SVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const a: Record<string, string> = {
    viewBox: '0 0 24 24', width: String(size), height: String(size), fill: 'none', stroke: 'currentColor',
    'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false',
    class: MIRROR.has(name) ? 'icon icon-mirror' : 'icon',
  };
  for (const k in a) s.setAttribute(k, a[k]);
  s.innerHTML = ICONS[name] ?? '';
  return s;
}

export function btn(o: { icon?: string; label?: string; title?: string; kind?: 'primary' | 'ghost' | 'danger' | 'tool'; onClick: () => void }): HTMLButtonElement {
  const b = h('button', {
    type: 'button',
    class: `btn${o.kind ? ' btn-' + o.kind : ''}${o.icon && !o.label ? ' btn-icon' : ''}`,
    title: o.title,
    'aria-label': o.label ? undefined : o.title,
    on: { click: () => o.onClick() },
  }, o.icon ? icon(o.icon, o.kind === 'tool' ? 24 : 20) : null, o.label ? h('span', null, o.label) : null) as HTMLButtonElement;
  return b;
}

// ---------------------------------------------------------------- sheets
interface Layer { el: HTMLElement; close(): void; modal: boolean; restore: HTMLElement | null }
const stack: Layer[] = [];
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Closes the topmost sheet or dialog. Used by Esc and the Android back button. */
export function closeTop(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}
export function closeAll(): void { while (closeTop()) { /* each close pops one */ } }

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', e => {
    const top = stack[stack.length - 1];
    if (!top) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTop(); return; }
    if (e.key !== 'Tab' || !top.modal) return;
    const f = [...top.el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(x => x.offsetParent !== null);
    if (!f.length) { e.preventDefault(); return; }
    const first = f[0], last = f[f.length - 1], a = document.activeElement;
    if (!top.el.contains(a)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && (a === first || a === top.el)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
  }, true);
}

let ids = 0;
function layer(o: { title: string; body: Node; actions?: Node[]; onClose?: () => void; wide?: boolean; modal?: boolean; dialog?: boolean }) {
  const modal = o.modal !== false;
  const titleId = 'sheet-title-' + ++ids;
  let closed = false;
  const me: Layer = { el: null as any, close: () => close(), modal, restore: document.activeElement as HTMLElement | null };
  const head = h('div', { class: 'sheet-head' },
    h('h2', { id: titleId, class: 'sheet-title' }, o.title),
    btn({ icon: 'close', title: t('Close'), kind: 'ghost', onClick: () => close() }));
  const grip = h('div', { class: 'sheet-grip', 'aria-hidden': 'true' });
  const panel = h('div', {
    class: `sheet${o.wide ? ' sheet-wide' : ''}${o.dialog ? ' sheet-dialog' : ''}`,
    role: 'dialog', 'aria-modal': modal ? 'true' : 'false', 'aria-labelledby': titleId, tabindex: '-1',
  }, grip, head, h('div', { class: 'sheet-body' }, o.body),
    o.actions?.length ? h('div', { class: 'sheet-actions' }, ...o.actions) : null);
  const root = h('div', { class: `sheet-root${modal ? ' sheet-modal' : ''}${o.dialog ? ' sheet-root-dialog' : ''}` },
    modal ? h('div', { class: 'sheet-backdrop', on: { click: () => close() } }) : null, panel);
  me.el = panel;

  // Drag down to dismiss (bottom-sheet layout only).
  let y0 = 0, dy = 0, pid = -1;
  const down = (e: PointerEvent) => {
    if (!matchMedia('(max-width: 699px)').matches || (e.target as Element).closest('button')) return;
    pid = e.pointerId; y0 = e.clientY; dy = 0;
    (e.currentTarget as Element).setPointerCapture(pid);
    panel.style.transition = 'none';
  };
  const move = (e: PointerEvent) => { if (e.pointerId === pid) { dy = Math.max(0, e.clientY - y0); panel.style.transform = `translateY(${dy}px)`; } };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== pid) return;
    pid = -1; panel.style.transition = '';
    if (dy > 90) close(); else panel.style.transform = '';
  };
  for (const n of [grip, head]) {
    n.addEventListener('pointerdown', down); n.addEventListener('pointermove', move);
    n.addEventListener('pointerup', up); n.addEventListener('pointercancel', up);
  }

  function close() {
    if (closed) return;
    closed = true;
    const i = stack.indexOf(me);
    if (i >= 0) stack.splice(i, 1);
    const hadFocus = root.contains(document.activeElement);
    root.remove();
    if (hadFocus || document.activeElement === document.body) me.restore?.focus?.();
    o.onClose?.();
  }

  document.body.append(root);
  stack.push(me);
  const auto = panel.querySelector<HTMLElement>('[autofocus]');
  (auto ?? panel).focus({ preventScroll: true });
  return { close, el: panel };
}

export function sheet(o: { title: string; body: Node; actions?: Node[]; onClose?: () => void; wide?: boolean; modal?: boolean }): { close(): void; el: HTMLElement } {
  return layer(o);
}

export function confirmBox(o: { title: string; body: string; ok: string; danger?: boolean }): Promise<boolean> {
  return new Promise(resolve => {
    let result = false;
    const ok = btn({ label: o.ok, kind: o.danger ? 'danger' : 'primary', onClick: () => { result = true; s.close(); } });
    const s = layer({
      title: o.title, dialog: true, body: h('p', { class: 'sheet-text' }, o.body),
      actions: [btn({ label: t('Cancel'), onClick: () => s.close() }), ok], onClose: () => resolve(result),
    });
  });
}

export function promptBox(o: { title: string; label: string; value?: string; multiline?: boolean; type?: 'text' | 'number'; ok?: string }): Promise<string | null> {
  return new Promise(resolve => {
    let result: string | null = null;
    // type=text with a decimal keypad for numbers: a number input silently empties "1,5".
    const input = h(o.multiline ? 'textarea' : 'input', {
      class: 'input', value: o.value ?? '', autofocus: true, dir: o.type === 'number' ? 'ltr' : 'auto',
      type: o.multiline ? undefined : 'text', rows: o.multiline ? 4 : undefined,
      inputmode: o.type === 'number' ? 'decimal' : undefined, enterkeyhint: o.multiline ? undefined : 'done', autocomplete: 'off',
    }) as HTMLInputElement;
    const done = () => { result = input.value; s.close(); };
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !o.multiline && !e.isComposing) { e.preventDefault(); done(); } });
    const s = layer({
      title: o.title, dialog: true, body: field(o.label, input),
      actions: [btn({ label: t('Cancel'), onClick: () => s.close() }), btn({ label: o.ok ?? t('Save'), kind: 'primary', onClick: done })],
      onClose: () => resolve(result),
    });
    input.select();
  });
}

export function choose<T extends string>(o: { title: string; items: { id: T; label: string; icon?: string; note?: string; on?: boolean }[] }): Promise<T | null> {
  return new Promise(resolve => {
    let result: T | null = null;
    const list = h('div', { class: 'menu' }, ...o.items.map(it => h('button', {
      type: 'button', class: `menu-item${it.on ? ' on' : ''}`, 'aria-pressed': it.on === undefined ? undefined : String(it.on),
      autofocus: it.on || undefined, on: { click: () => { result = it.id; s.close(); } },
    },
      it.icon ? icon(it.icon) : null,
      h('span', { class: 'menu-text' }, h('span', null, it.label), it.note ? h('small', null, it.note) : null),
      it.on ? icon('check') : null)));
    const s = layer({ title: o.title, body: list, dialog: true, onClose: () => resolve(result) });
  });
}

// ---------------------------------------------------------------- toast
let toasts: HTMLElement | null = null;
export function toast(msg: string, o: { kind?: 'info' | 'warn' | 'error'; action?: { label: string; run: () => void }; ms?: number } = {}): void {
  if (!toasts?.isConnected) { toasts = h('div', { class: 'toasts' }); document.body.append(toasts); }
  const kind = o.kind ?? 'info';
  const el = h('div', { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    kind !== 'info' ? icon('warn') : null, h('span', { class: 'toast-msg' }, msg));
  const kill = () => el.remove();
  if (o.action) el.append(btn({ label: o.action.label, kind: 'ghost', onClick: () => { kill(); o.action!.run(); } }));
  el.append(btn({ icon: 'close', title: t('Dismiss'), kind: 'ghost', onClick: kill }));
  while (toasts.children.length >= 3) toasts.firstElementChild!.remove();
  toasts.append(el);
  const ms = o.ms ?? (o.action ? 10000 : kind === 'info' ? 4000 : 8000);
  if (ms > 0 && Number.isFinite(ms)) setTimeout(kill, ms);
}

// ---------------------------------------------------------------- controls
export function segmented<T extends string>(items: { id: T; label: string; icon?: string }[], value: T, on: (v: T) => void): HTMLElement {
  const buttons: HTMLElement[] = items.map(it => h('button', {
    type: 'button', class: 'seg', 'aria-pressed': String(it.id === value),
    on: {
      click: () => {
        buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(items[i].id === it.id)));
        if (it.id !== value) { value = it.id; on(it.id); }
      },
    },
  }, it.icon ? icon(it.icon) : null, h('span', null, it.label)));
  return h('div', { class: 'segmented', role: 'group' }, ...buttons);
}

export function field(label: string, input: HTMLElement, hint?: string): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint ? h('small', { class: 'field-hint' }, hint) : null);
}

export function toggle(label: string, on: boolean, cb: (v: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', role: 'switch', checked: on }) as HTMLInputElement;
  input.addEventListener('change', () => cb(input.checked));
  return h('label', { class: 'toggle' }, h('span', null, label), input);
}

export function busy(msg: string): { set(msg: string): void; done(): void } {
  const text = h('span', null, msg);
  const restore = document.activeElement as HTMLElement | null;
  const el = h('div', { class: 'busy', tabindex: '-1' }, h('div', { class: 'busy-box', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), text));
  document.body.append(el);
  el.focus();
  return {
    set: m => { text.textContent = m; },
    done: () => { if (el.isConnected) { el.remove(); restore?.focus?.(); } },
  };
}
