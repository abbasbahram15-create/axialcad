// Recent, Favorites, Drawings (folders) and Trash.
import type { FileMeta, FolderMeta } from '../contracts';
import { store } from '../lib/store';
import { platform } from '../lib/platform';
import { t } from '../lib/i18n';
import { h, icon, btn, choose, confirmBox, promptBox, sheet } from './kit';
import { fold, fmtDate, fmtSize, unitName, ltr } from './format';
import * as act from './actions';
import type { Nav } from './nav';

export type View = 'recent' | 'favorites' | 'drawings' | 'trash';
export interface LibraryCtx extends Nav { openFolder(id: string | null): void; openTrash(): void }

type Sort = 'name' | 'date' | 'size' | 'type';
type Filter = 'all' | 'dwg' | 'dxf' | 'model' | 'new';

const pref = <T extends string>(k: string, d: T): T => { try { return (localStorage.getItem(k) as T) || d; } catch { return d; } };
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

// Kept across re-renders of the same screen.
const ui = {
  sort: pref<Sort>('axial.sort', 'date'), mode: pref<'grid' | 'list'>('axial.mode', 'grid'),
  filter: 'all' as Filter, query: '', selecting: false, selected: new Set<string>(), screen: '',
};

/** Leaves search or selection; true when there was something to leave. Used by the back button. */
export function libraryBack(rerender: () => void): boolean {
  if (!ui.selecting && !ui.query) return false;
  ui.selecting = false; ui.selected.clear(); ui.query = '';
  rerender();
  return true;
}

const FILTERS: [Filter, string][] = [['all', 'All types'], ['dwg', 'DWG'], ['dxf', 'DXF'], ['model', '3D models'], ['new', 'New drawings']];
const SORTS: [Sort, string][] = [['name', 'Name'], ['date', 'Date modified'], ['size', 'Size'], ['type', 'Type']];
const matches = (f: FileMeta, k: Filter) => k === 'all' || (k === 'model' ? f.kind === 'model' : k === 'new' ? !f.ext : f.ext === k);

function sortFiles(a: FileMeta[], view: View): FileMeta[] {
  const byName = (x: FileMeta, y: FileMeta) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' });
  if (view === 'recent') return a.sort((x, y) => y.opened - x.opened);
  return a.sort(ui.sort === 'name' ? byName : ui.sort === 'size' ? (x, y) => y.size - x.size || byName(x, y)
    : ui.sort === 'type' ? (x, y) => x.ext.localeCompare(y.ext) || byName(x, y) : (x, y) => y.modified - x.modified);
}

/** Long names truncate before the extension, in either direction. */
function fileName(name: string, ext: string): HTMLElement {
  const has = !!ext && name.toLowerCase().endsWith('.' + ext);
  return h('span', { class: 'fname', title: name },
    h('span', { class: 'fname-in', dir: 'auto' },
      h('span', { class: 'fname-base' }, has ? name.slice(0, -ext.length - 1) : name),
      has ? h('span', { class: 'fname-ext', dir: 'ltr' }, name.slice(-ext.length - 1)) : null));
}

function thumb(f: FileMeta): HTMLElement {
  const img = f.thumb?.startsWith('data:image/') ? h('img', { src: f.thumb, alt: '', loading: 'lazy', decoding: 'async' }) : null;
  return h('span', { class: img ? 'thumb has-img' : 'thumb' },
    img ?? icon(f.kind === 'model' ? 'file-3d' : f.ext === 'dxf' ? 'file-dxf' : f.ext === 'dwg' ? 'file-dwg' : 'drawings', 34),
    h('span', { class: 'badge' }, ltr(f.ext ? f.ext.toUpperCase() : t('New'))));
}

function longPress(el: HTMLElement, fire: () => void) {
  let timer = 0, x = 0, y = 0, fired = false;
  const stop = () => clearTimeout(timer);
  el.addEventListener('pointerdown', e => {
    fired = false; x = e.clientX; y = e.clientY; stop();
    if (e.button === 0) timer = window.setTimeout(() => { fired = true; fire(); }, 500);
  });
  el.addEventListener('pointermove', e => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) stop(); });
  el.addEventListener('pointerup', stop);
  el.addEventListener('pointercancel', stop);
  el.addEventListener('contextmenu', e => { e.preventDefault(); stop(); if (!fired) { fired = true; fire(); } });
  el.addEventListener('click', e => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); fired = false; } }, true);
}

function details(f: FileMeta, folders: FolderMeta[]) {
  const row = (k: string, v: string | Node) => [h('dt', null, k), h('dd', null, v)];
  sheet({
    title: t('File details'),
    body: h('dl', { class: 'details' },
      ...row(t('File name'), h('bdi', null, f.name)),
      ...row(t('Type'), f.ext ? ltr(f.ext.toUpperCase()) : t('New drawing')),
      ...row(t('Size'), ltr(fmtSize(f.size))),
      ...row(t('Folder'), h('bdi', null, act.folderPath(folders, f.folder).map(x => x.name).join(' / ') || t('Drawings (top level)'))),
      ...row(t('Added'), ltr(fmtDate(f.created))),
      ...row(t('Modified'), ltr(fmtDate(f.modified))),
      ...(f.version ? row(t('File version'), ltr(f.version)) : []),
      ...(f.kind === 'cad' ? row(t('Units'), unitName(f.units)) : []),
      ...(f.missing ? row(t('Missing fonts or references'), ltr(String(f.missing))) : [])),
  });
}

async function fileMenu(f: FileMeta, folders: FolderMeta[], nav: LibraryCtx) {
  const trashed = f.trashed !== null;
  const r = await choose({
    title: f.name, items: trashed
      ? [{ id: 'restore', label: t('Restore'), icon: 'restore' }, { id: 'details', label: t('File details'), icon: 'info-c' }, { id: 'delete', label: t('Delete permanently'), icon: 'trash' }]
      : [
        { id: 'open', label: t('Open'), icon: 'open' },
        { id: 'fav', label: f.fav ? t('Remove from favorites') : t('Add to favorites'), icon: f.fav ? 'star-on' : 'star' },
        { id: 'rename', label: t('Rename'), icon: 'edit' },
        { id: 'move', label: t('Move to folder'), icon: 'folder' },
        { id: 'dup', label: t('Duplicate'), icon: 'duplicate' },
        { id: 'share', label: t('Share original'), icon: 'share' },
        { id: 'export', label: t('Export original'), icon: 'download' },
        { id: 'details', label: t('File details'), icon: 'info-c' },
        { id: 'trash', label: t('Move to Trash'), icon: 'trash' },
      ],
  });
  if (r === 'open') nav.openFile(f.id);
  else if (r === 'details') details(f, folders);
  else if (r === 'delete') await act.deleteForever([f], nav);
  else if (r === 'trash') await act.trashFiles([f.id], nav);
  else if (r === 'share' || r === 'export') await act.sendOriginals(r === 'share' ? 'share' : 'save', [f]);
  else if (r) {
    if (r === 'fav') await store.update(f.id, { fav: !f.fav });
    else if (r === 'restore') await store.update(f.id, { trashed: null });
    else if (r === 'dup') await store.duplicate(f.id);
    else if (r === 'rename') await act.renameFile(f);
    else if (r === 'move') { const to = await act.pickFolder(); if (to === undefined) return; await store.update(f.id, { folder: to }); }
    nav.refresh();
  }
}

async function folderMenu(f: FolderMeta, nav: LibraryCtx) {
  const r = await choose({ title: f.name, items: [{ id: 'rename', label: t('Rename'), icon: 'edit' }, { id: 'move', label: t('Move to folder'), icon: 'folder' }, { id: 'delete', label: t('Delete folder'), icon: 'trash' }] });
  if (r === 'rename') {
    const name = (await promptBox({ title: t('Rename folder'), label: t('Folder name'), value: f.name, ok: t('Rename') }))?.trim();
    if (!name) return;
    await store.putFolder({ ...f, name });
  } else if (r === 'move') {
    const to = await act.pickFolder(f.id);
    if (to === undefined) return;
    await store.putFolder({ ...f, parent: to });
  } else if (r === 'delete') {
    if (!await confirmBox({ title: t('Delete folder'), body: t('Delete the folder {name}? The files and folders inside move up one level. No file is deleted.', { name: f.name }), ok: t('Delete folder'), danger: true })) return;
    await store.removeFolder(f.id);
  } else return;
  nav.refresh();
}

export async function renderLibrary(host: HTMLElement, view: View, folder: string | null, nav: LibraryCtx): Promise<void> {
  const screen = `${view}/${folder ?? ''}`;
  if (ui.screen !== screen) { ui.screen = screen; ui.query = ''; ui.selecting = false; ui.selected.clear(); }
  const [files, folders] = await Promise.all([store.list(), store.folders()]);
  if (ui.screen !== screen) return; // navigated away while loading
  const here = folders.find(f => f.id === folder) ?? null;
  if (folder && !here) { nav.openFolder(null); return; }

  const inView = files.filter(f => (view === 'trash' ? f.trashed !== null : f.trashed === null) && (view !== 'favorites' || f.fav));
  const title = view === 'recent' ? t('Recent') : view === 'favorites' ? t('Favorites') : view === 'trash' ? t('Trash') : here?.name ?? t('Drawings');
  let shown: FileMeta[] = [];

  const head = h('header', { class: 'screen-head' });
  const scroll = h('div', { class: 'screen-scroll' });
  const bar = h('div', { class: 'screen-bar' });
  const search = h('input', { class: 'input search-input', type: 'search', placeholder: t('Search files'), 'aria-label': t('Search files'), value: ui.query, dir: 'auto', enterkeyhint: 'search' }) as HTMLInputElement;
  search.addEventListener('input', () => { ui.query = search.value; draw(); });

  const setSelecting = (on: boolean, id?: string) => {
    ui.selecting = on;
    if (!on) ui.selected.clear();
    if (id) ui.selected.add(id);
    drawChrome(); draw();
  };
  const toggleSel = (id: string) => {
    ui.selected.has(id) ? ui.selected.delete(id) : ui.selected.add(id);
    drawChrome();
    const el = scroll.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    el?.classList.toggle('selected', ui.selected.has(id));
    el?.querySelector('.file-main')?.setAttribute('aria-pressed', String(ui.selected.has(id)));
  };

  const tools = h('div', { class: 'screen-tools' });
  function drawTools() {
    const sortBtn = view === 'recent' ? null : btn({
      icon: 'sort', title: t('Sort'), onClick: act.guard(async () => {
        const r = await choose({ title: t('Sort by'), items: SORTS.map(([id, l]) => ({ id, label: t(l), on: ui.sort === id })) });
        if (r) { ui.sort = r; keep('axial.sort', r); draw(); }
      }),
    });
    const filterBtn = btn({
      icon: 'filter', title: t('Filter by type'), onClick: act.guard(async () => {
        const r = await choose({ title: t('Filter by type'), items: FILTERS.map(([id, l]) => ({ id, label: t(l), on: ui.filter === id })) });
        if (r) { ui.filter = r; drawTools(); draw(); }
      }),
    });
    if (ui.filter !== 'all') filterBtn.classList.add('active');
    const modeBtn = btn({
      icon: ui.mode === 'grid' ? 'list' : 'grid', title: ui.mode === 'grid' ? t('Show as list') : t('Show as grid'),
      onClick: () => { ui.mode = ui.mode === 'grid' ? 'list' : 'grid'; keep('axial.mode', ui.mode); drawTools(); draw(); },
    });
    tools.replaceChildren(h('div', { class: 'search' }, icon('search', 18), search), ...[sortBtn, filterBtn, modeBtn].filter((x): x is HTMLButtonElement => !!x));
  }

  function drawChrome() {
    const chosen = () => inView.filter(f => ui.selected.has(f.id));
    const done = () => { ui.selecting = false; ui.selected.clear(); };
    if (ui.selecting) {
      const n = ui.selected.size;
      head.replaceChildren(
        btn({ icon: 'close', title: t('Stop selecting'), kind: 'ghost', onClick: () => setSelecting(false) }),
        h('h1', { 'aria-live': 'polite' }, t('{n} selected', { n })),
        h('div', { class: 'head-actions' }, btn({
          label: t('Select all'), kind: 'ghost', onClick: () => { shown.forEach(f => ui.selected.add(f.id)); drawChrome(); draw(); },
        })));
      const item = (ic: string, label: string, run: (f: FileMeta[]) => Promise<unknown>) => {
        const b = btn({ icon: ic, label, kind: 'tool', onClick: act.guard(async () => { if (ui.selected.size) await run(chosen()); }) });
        b.disabled = !n;
        return b;
      };
      const after = () => { done(); nav.refresh(); };
      bar.className = 'screen-bar selection-bar';
      bar.replaceChildren(...(view === 'trash' ? [
        item('restore', t('Restore'), async a => { for (const f of a) await store.update(f.id, { trashed: null }); after(); }),
        item('trash', t('Delete'), async a => { await act.deleteForever(a, { ...nav, refresh: after }); }),
      ] : [
        item('folder', t('Move'), async a => { const to = await act.pickFolder(); if (to === undefined) return; for (const f of a) await store.update(f.id, { folder: to }); after(); }),
        item('star', t('Favorite'), async a => { const on = !a.every(f => f.fav); for (const f of a) await store.update(f.id, { fav: on }); after(); }),
        item('duplicate', t('Duplicate'), async a => { for (const f of a) await store.duplicate(f.id); after(); }),
        item('share', t('Share'), a => act.sendOriginals('share', a)),
        item('download', t('Export'), a => act.sendOriginals('save', a)),
        item('trash', t('Trash'), async a => { done(); await act.trashFiles(a.map(f => f.id), nav); }),
      ]));
      return;
    }
    const sub = view === 'trash' || !!here;
    head.replaceChildren(...[
      sub ? btn({ icon: 'back', title: t('Back'), kind: 'ghost', onClick: () => nav.back() }) : null,
      h('h1', null, h('bdi', null, title)),
      h('div', { class: 'head-actions' },
        view === 'drawings' ? btn({ icon: 'folder-add', title: t('New folder'), kind: 'ghost', onClick: act.guard(async () => { if (await act.newFolder(folder)) nav.refresh(); }) }) : null,
        view === 'drawings' && !here ? btn({ icon: 'trash', title: t('Open Trash'), kind: 'ghost', onClick: () => nav.openTrash() }) : null,
        inView.length ? btn({ icon: 'select', title: t('Select files'), kind: 'ghost', onClick: () => setSelecting(true) }) : null,
        view === 'trash' && inView.length ? btn({ label: t('Empty Trash'), kind: 'danger', onClick: act.guard(() => act.deleteForever(inView, nav)) }) : null),
    ].filter((x): x is HTMLElement => !!x));
    bar.className = 'screen-bar';
    bar.replaceChildren(...(view === 'trash' ? [] : [
      btn({ icon: 'open', label: t('Open file'), onClick: act.guard(() => act.openPicker(folder, nav)) }),
      btn({ icon: 'plus', label: t('New drawing'), kind: 'primary', onClick: act.guard(() => act.newDrawing(folder, nav)) }),
    ]));
  }

  function fileItem(f: FileMeta, showFolder: boolean): HTMLElement {
    const sel = ui.selected.has(f.id);
    const where = showFolder ? act.folderPath(folders, f.folder).map(x => x.name).join(' / ') : '';
    const main = h('button', {
      type: 'button', class: 'file-main', 'aria-pressed': ui.selecting ? String(sel) : undefined,
      on: { click: () => (ui.selecting ? toggleSel(f.id) : view === 'trash' ? act.guard(fileMenu)(f, folders, nav) : nav.openFile(f.id)) },
    },
      thumb(f),
      h('span', { class: 'file-info' },
        fileName(f.name, f.ext),
        h('span', { class: 'file-meta' },
          f.fav && view !== 'favorites' ? h('span', { class: 'fav-mark', title: t('Favorite') }, icon('star-on', 14)) : null,
          f.missing ? h('span', { class: 'warn-mark', title: t('Missing fonts or references') }, icon('warn', 14)) : null,
          ltr(fmtDate(view === 'recent' ? f.opened : f.modified)),
          f.size ? ltr(fmtSize(f.size)) : null,
          where ? h('bdi', { class: 'where' }, where) : null)));
    if (!ui.selecting) longPress(main, () => setSelecting(true, f.id));
    return h('li', { class: `file${sel ? ' selected' : ''}`, 'data-id': f.id },
      main,
      ui.selecting ? h('span', { class: 'check', 'aria-hidden': 'true' }, icon('check', 16))
        : btn({ icon: 'more', title: t('Actions for {name}', { name: f.name }), kind: 'ghost', onClick: act.guard(() => fileMenu(f, folders, nav)) }));
  }

  const empty = (ic: string, heading: string, text: string) => h('div', { class: 'empty' }, icon(ic, 40), h('h2', null, heading), h('p', null, text));

  function draw() {
    const q = fold(ui.query.trim());
    let list = inView.filter(f => matches(f, ui.filter));
    if (q) list = list.filter(f => fold(f.name).includes(q));
    else if (view === 'drawings') list = list.filter(f => (f.folder ?? null) === folder || (!folder && f.folder !== null && !folders.some(x => x.id === f.folder)));
    shown = sortFiles(list, view);

    const sub = view === 'drawings' && !ui.selecting
      ? folders.filter(f => (q ? fold(f.name).includes(q) : (f.parent ?? null) === folder)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      : [];
    const parts: Node[] = [];
    if (here && !q) {
      const path = act.folderPath(folders, folder);
      parts.push(h('nav', { class: 'crumbs', 'aria-label': t('Folder path') },
        h('button', { type: 'button', on: { click: () => nav.openFolder(null) } }, t('Drawings')),
        ...path.flatMap(p => [icon('chev-end', 14), h('button', { type: 'button', 'aria-current': p.id === folder ? 'page' : undefined, on: { click: () => nav.openFolder(p.id) } }, h('bdi', null, p.name))])));
    }
    if (ui.filter !== 'all') {
      parts.push(h('button', { type: 'button', class: 'chip', on: { click: () => { ui.filter = 'all'; drawTools(); draw(); } } },
        t('Showing: {type}', { type: t(FILTERS.find(x => x[0] === ui.filter)![1]) }), icon('close', 14), h('span', { class: 'sr-only' }, t('Clear filter'))));
    }
    if (sub.length) {
      parts.push(h('ul', { class: 'folders' }, ...sub.map(f => {
        const n = inView.filter(x => x.folder === f.id).length + folders.filter(x => x.parent === f.id).length;
        return h('li', { class: 'folder' },
          h('button', { type: 'button', class: 'folder-main', on: { click: () => nav.openFolder(f.id) } },
            icon('folder', 24), h('span', { class: 'folder-text' }, h('bdi', { class: 'folder-name' }, f.name), h('small', null, t('Items: {n}', { n })))),
          btn({ icon: 'more', title: t('Actions for {name}', { name: f.name }), kind: 'ghost', onClick: act.guard(() => folderMenu(f, nav)) }));
      })));
    }
    if (shown.length) parts.push(h('ul', { class: `files ${ui.mode}` }, ...shown.map(f => fileItem(f, view === 'drawings' ? !!q : false))));
    else if (!sub.length) {
      if (q || ui.filter !== 'all') parts.push(empty('search', t('No matching files'), t('Try a shorter search, or clear the type filter.')));
      else if (view === 'recent') parts.push(empty('recent', t('No drawings yet'), t('Open a DWG, DXF or 3D file from this device, or start a new drawing. Files stay on this device.')));
      else if (view === 'favorites') parts.push(empty('star', t('No favorites yet'), t('Open the actions menu on any file and choose Add to favorites.')));
      else if (view === 'trash') parts.push(empty('trash', t('Trash is empty'), t('Files you move to Trash wait here until you delete them permanently.')));
      else if (here) parts.push(empty('folder', t('This folder is empty'), t('Open a file or start a drawing to add it here, or move files in from their actions menu.')));
      else parts.push(empty('drawings', t('No drawings yet'), t('Open a DWG, DXF or 3D file from this device, or start a new drawing. Files stay on this device.')));
    }
    if (view === 'trash' && shown.length) parts.unshift(h('p', { class: 'note' }, t('Files in Trash still use storage. Delete them permanently to free it.')));
    scroll.replaceChildren(...parts);
  }

  drawChrome(); drawTools(); draw();
  const top = host.dataset.screen === screen ? host.querySelector('.screen-scroll')?.scrollTop ?? 0 : 0;
  host.dataset.screen = screen;
  host.replaceChildren(h('div', { class: 'screen screen-files' }, head, tools, scroll, bar));
  scroll.scrollTop = top;
  if (!platform.native) document.title = 'AxialCad';
}
