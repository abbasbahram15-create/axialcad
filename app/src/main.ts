// App shell: routing, theme, service worker and hand-off to the editor and 3D viewer.
import './ui/base.css';
import './editor/editor.css';
import { store } from './lib/store';
import { platform } from './lib/platform';
import { t, onLang } from './lib/i18n';
import { h, icon, btn, closeAll, toast } from './ui/kit';
import { forceDark } from './ui/theme';
import { loadFonts } from './ui/fonts';
import { guard, importFiles, say } from './ui/actions';
import { renderLibrary, libraryBack, type LibraryCtx } from './ui/library';
import { CONFIG, ACCOUNT, current } from './lib/auth';
import { gate } from './ui/signin';
import { renderSettings, renderFonts, renderAbout, type SettingsCtx } from './ui/settings';

const app = document.getElementById('app')!;
type Tab = 'recent' | 'favorites' | 'drawings' | 'convert' | 'settings';
const TABS: [Tab, string, string][] = [
  ['recent', 'Recent', 'recent'], ['favorites', 'Favorites', 'star'], ['drawings', 'Drawings', 'drawings'],
  ['convert', 'Convert', 'convert'], ['settings', 'Settings', 'gear'],
];

// ---------------------------------------------------------------- routing
const depth = (): number => (history.state as { depth?: number } | null)?.depth ?? 0;
function go(hash: string, replace = false) {
  if (location.hash === hash) { route(); return; }
  if (replace) history.replaceState({ depth: depth() }, '', hash);
  else history.pushState({ depth: depth() + 1 }, '', hash);
  route();
}

const nav: LibraryCtx & SettingsCtx = {
  back: () => (depth() > 0 ? history.back() : go('#/recent', true)),
  openFile: id => go('#/open/' + encodeURIComponent(id)),
  refresh: () => { if (!doc) route(); },
  openFolder: id => go(id ? '#/drawings/' + encodeURIComponent(id) : '#/drawings'),
  openTrash: () => go('#/trash'),
  openFonts: () => go('#/fonts'),
  openAbout: () => go('#/about'),
};

/** The open editor or viewer, if any. */
let doc: HTMLElement | null = null;
let content: HTMLElement | null = null;
let tabs: HTMLElement[] = [];
let turn = 0;

function shell(): HTMLElement {
  if (content?.isConnected) return content;
  tabs = TABS.map(([id, label, ic]) => h('button', { type: 'button', class: 'tab', 'data-tab': id, on: { click: () => go('#/' + id, true) } }, icon(ic, 22), h('span', null, t(label))));
  content = h('main', { class: 'content' });
  app.replaceChildren(h('div', { class: 'shell' }, content, h('nav', { class: 'tabs', 'aria-label': t('Main') }, ...tabs)));
  return content;
}

function closeDoc() {
  if (!doc) return;
  // Lets the editor or viewer release its worker, listeners and GPU memory.
  doc.dispatchEvent(new CustomEvent('axial:close'));
  doc.remove();
  doc = null;
  closeAll();
  // Notices about this file, and their buttons, end with it. Errors stay until read.
  document.querySelectorAll('.toast:not(.toast-error)').forEach(e => e.remove());
  forceDark(false);
}

async function openDoc(id: string, mine: number) {
  const meta = await store.get(id);
  if (mine !== turn) return;
  if (!meta) { toast(t('That file is no longer in the library.'), { kind: 'warn' }); go('#/recent', true); return; }
  closeDoc();
  content = null;
  forceDark(true);
  const host = h('div', { class: 'doc-host' });
  doc = host;
  const loading = h('div', { class: 'doc-message', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, t('Opening {name}', { name: meta.name })));
  app.replaceChildren(host, loading);
  try {
    await store.update(id, { opened: Date.now() });
    const open = meta.kind === 'model' ? (await import('./model3d/index')).openModel : (await import('./editor/index')).openEditor;
    if (mine !== turn) return;
    await open(host, { ...meta, opened: Date.now() }, nav);
    loading.remove();
  } catch (e) {
    if (mine !== turn) return;
    loading.remove();
    host.replaceChildren(h('div', { class: 'doc-message', role: 'alert' },
      icon('warn', 32),
      h('h1', null, t('This file could not be opened')),
      h('p', null, h('bdi', null, meta.name)),
      h('p', { class: 'note' }, h('bdi', null, (e as Error)?.message || String(e))),
      h('p', null, t('The original file is unchanged. Go back and try another copy of the file.')),
      btn({ label: t('Back to library'), kind: 'primary', onClick: () => nav.back() })));
  }
}

let routed = '';
/** Set once somebody is signed in. No screen of the app is drawn before that. */
let unlocked = false;
function route() {
  if (!unlocked) return;
  const mine = ++turn;
  const [, name = 'recent', rawArg] = location.hash.split('/');
  const arg = rawArg ? decodeURIComponent(rawArg) : null;
  if (location.hash !== routed) { closeAll(); routed = location.hash; }
  if (name === 'open' && arg) { openDoc(arg, mine).catch(say); return; }
  closeDoc();
  const host = shell();
  const tab: Tab = name === 'fonts' || name === 'about' ? 'settings' : name === 'trash' ? 'drawings' : (TABS.find(x => x[0] === name)?.[0] ?? 'recent');
  tabs.forEach(b => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));

  if (name === 'convert') {
    host.dataset.screen = 'convert';
    const box = h('div', { class: 'screen-scroll convert-host' });
    host.replaceChildren(h('div', { class: 'screen screen-page' }, h('header', { class: 'screen-head' }, h('h1', null, t('Convert'))), box));
    import('./model3d/index').then(m => (box.isConnected ? m.openConvertCenter(box, nav) : undefined)).catch(say);
  } else if (name === 'settings') renderSettings(host, nav).catch(say);
  else if (name === 'fonts') renderFonts(host, nav).catch(say);
  else if (name === 'about') renderAbout(host, nav);
  else {
    const view = name === 'favorites' || name === 'drawings' || name === 'trash' ? name : 'recent';
    renderLibrary(host, view, view === 'drawings' ? arg : null, nav).catch(say);
  }
}

addEventListener('popstate', route);
addEventListener('hashchange', () => { if (location.hash !== routed) route(); });
onLang(() => { content = null; if (!doc) route(); });

// Android back: sheets close first (platform), then the editor's own handler, then this.
platform.onBack(() => {
  if (!unlocked) return false;
  if (!doc && libraryBack(() => route())) return true;
  if (depth() > 0) { history.back(); return true; }
  if (location.hash && location.hash !== '#/recent') { go('#/recent', true); return true; }
  return false;
});

// ---------------------------------------------------------------- offline support
function offline() {
  if (platform.native || !('serviceWorker' in navigator) || !isSecureContext) return;
  const sw = navigator.serviceWorker;
  let reloading = false;
  const offer = (w: ServiceWorker) => toast(t('A new version is ready.'), {
    ms: 0, action: {
      label: t('Reload'), run: () => {
        sw.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
        w.postMessage('skipWaiting');
      },
    },
  });
  sw.register('./sw.js').then(reg => {
    if (reg.waiting && sw.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && sw.controller) offer(w); });
    });
  }).catch(() => toast(t('Offline mode could not be set up. The app still works while this page is open.'), { kind: 'warn' }));
}

// ---------------------------------------------------------------- start
async function start() {
  offline();
  if (CONFIG) {
    await gate(app, CONFIG);
    // Signed out, or changed, in another window. A page the browser had put to sleep hears of it when it is shown again.
    const recheck = async () => { if (!await current(CONFIG!)) location.reload(); };
    addEventListener('storage', e => { if (e.key === ACCOUNT || e.key === null) void recheck(); });
    addEventListener('pageshow', e => { if (e.persisted) void recheck(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void recheck(); });
  }
  unlocked = true;
  try { await store.init(); }
  catch (e) {
    app.replaceChildren(h('div', { class: 'doc-message', role: 'alert' }, icon('warn', 32), h('h1', null, t('Storage is not available')), h('p', null, (e as Error).message),
      btn({ label: t('Try again'), kind: 'primary', onClick: () => location.reload() })));
    return;
  }
  if (location.hash.startsWith('#/open/')) {
    const target = location.hash;
    history.replaceState({ depth: 0 }, '', '#/recent');
    history.pushState({ depth: 1 }, '', target); // so Back leads to the library after a reload
  } else if (!location.hash) history.replaceState({ depth: 0 }, '', '#/recent');
  route();
  loadFonts().catch(say);
  platform.onOpen(f => guard(importFiles)([f], null, nav));
}
start();
