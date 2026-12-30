// IndexedDB storage. Every operation that touches more than one record runs in one transaction.
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { FileMeta, FolderMeta, Markup, Measure, Store, Tx, VersionMeta } from '../contracts';
import { t } from './i18n';

export const MODEL_EXTS = ['stl', 'obj', 'glb', 'gltf', 'fbx', 'step', 'stp', 'igs', 'iges', 'brep'];
export const CAD_EXTS = ['dwg', 'dxf'];
export const extOf = (name: string): string => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1).toLowerCase() : ''; };

const DB = 'axialcad';
const STORES: Record<string, { key: string | string[]; byFile?: boolean }> = {
  files: { key: 'id' }, bytes: { key: 'id' }, folders: { key: 'id' },
  txs: { key: ['file', 'i'] }, heads: { key: 'file' },
  versions: { key: 'id', byFile: true }, vtxs: { key: 'id' },
  markups: { key: 'id', byFile: true }, measures: { key: 'id', byFile: true },
  blobs: { key: 'id' }, fonts: { key: 'name' }, kv: { key: 'key' },
};
const ALL = Object.keys(STORES);

export const uid = (): string => {
  const a = crypto.getRandomValues(new Uint8Array(12));
  return Date.now().toString(36) + '-' + Array.from(a, x => (x % 36).toString(36)).join('');
};

let dbp: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  return (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      for (const [name, d] of Object.entries(STORES)) {
        const s = r.result.createObjectStore(name, { keyPath: d.key });
        if (d.byFile) s.createIndex('file', 'file');
      }
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => { r.result.close(); dbp = null; };
      r.result.onclose = () => { dbp = null; };
      resolve(r.result);
    };
    r.onerror = () => { dbp = null; reject(readable(r.error)); };
  }));
}

function readable(e: unknown): Error {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'QuotaExceededError') return new Error(t('Storage is full, so nothing was saved. Free space on this device or empty the Trash, then try again.'));
  if (name === 'InvalidStateError' || name === 'SecurityError' || name === 'UnknownError') return new Error(t('This browser is not allowing storage. Leave private browsing, or free some space, then reopen the app.'));
  return e instanceof Error ? e : new Error(t('Storage failed: {reason}', { reason: (e as { message?: string } | null)?.message ?? String(e) }));
}

const req = <T>(r: IDBRequest<T>): Promise<T> => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

type S = (name: string) => IDBObjectStore;
/** fn may await IDB requests only; anything else would let the transaction commit early. */
async function run<T>(stores: string[], mode: IDBTransactionMode, fn: (s: S) => Promise<T> | T): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    let out: T, failure: unknown = null;
    let tx: IDBTransaction;
    try { tx = db.transaction(stores, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); }
    catch (e) { reject(readable(e)); return; }
    tx.oncomplete = () => resolve(out);
    tx.onabort = () => reject(readable(tx.error ?? failure));
    Promise.resolve()
      .then(() => fn(n => tx.objectStore(n)))
      .then(v => { out = v; }, e => {
        failure = e;
        try { tx.abort(); } catch { /* already aborted: onabort reports it */ }
      });
  });
}

let persisted = false;
function persistOnce() {
  if (persisted) return;
  persisted = true;
  try { navigator.storage?.persist?.().catch(() => { }); } catch { /* unsupported */ }
}

const byFile = <T>(s: S, store: string, file: string) => req(s(store).index('file').getAll(file)) as Promise<T[]>;
const txRange = (file: string, from = 0) => IDBKeyRange.bound([file, from], [file, Number.MAX_SAFE_INTEGER]);
const get = <T>(store: string, key: IDBValidKey) => run([store], 'readonly', s => req(s(store).get(key)) as Promise<T | undefined>);
const all = <T>(store: string) => run([store], 'readonly', s => req(s(store).getAll()) as Promise<T[]>);
const put = (store: string, v: unknown) => run([store], 'readwrite', s => { s(store).put(v); });

async function touch(s: S, id: string, at = Date.now()) {
  const m = await req(s('files').get(id)) as FileMeta | undefined;
  if (!m) throw new Error(t('That file is no longer in the library.'));
  m.modified = at;
  s('files').put(m);
}

// ---------------------------------------------------------------- JSON that keeps typed arrays and non-finite numbers
const enc = (v: unknown) => strToU8(JSON.stringify(v, (_k, x) =>
  x instanceof Float64Array ? { $f64: Array.from(x, n => (Number.isFinite(n) ? n : String(n))) }
    : typeof x === 'number' && !Number.isFinite(x) ? { $num: String(x) } : x));
const dec = <T>(b: Uint8Array): T => JSON.parse(strFromU8(b), (_k, x) => {
  if (x && typeof x === 'object') {
    if (Array.isArray(x.$f64)) return Float64Array.from(x.$f64, Number);
    if (typeof x.$num === 'string') return Number(x.$num);
  }
  return x;
}) as T;

interface Manifest {
  app: 'axialcad'; format: 1; at: number;
  files: FileMeta[]; folders: FolderMeta[]; versions: VersionMeta[]; markups: Markup[]; measures: Measure[];
  fonts: { name: string; blob: string; size: number }[];
  blobs: Record<string, string>;
  kv: { key: string; v: unknown }[];
}

const badBackup = (why: string) => new Error(t('This backup cannot be read ({reason}). Nothing was imported.', { reason: why }));

export const store: Store = {
  async init() { await open(); },

  list: () => all<FileMeta>('files'),
  get: id => get<FileMeta>('files', id),

  async create(name, bytes, extra) {
    const now = Date.now();
    const ext = extra?.ext ?? extOf(name);
    const meta: FileMeta = {
      name, ext, size: bytes?.byteLength ?? 0, created: now, modified: now, opened: now,
      fav: false, folder: null, trashed: null, version: '', units: 4, thumb: null, missing: 0,
      kind: MODEL_EXTS.includes(ext) ? 'model' : 'cad',
      ...extra,
      id: uid(),
    };
    persistOnce();
    const copy = bytes ? bytes.slice() : null; // own the buffer: callers may transfer theirs
    await run(['files', 'bytes'], 'readwrite', s => {
      s('files').put(meta);
      if (copy) s('bytes').put({ id: meta.id, bytes: copy });
    });
    return meta;
  },

  update: (id, patch) => run(['files'], 'readwrite', async s => {
    const m = await req(s('files').get(id)) as FileMeta | undefined;
    if (!m) throw new Error(t('That file is no longer in the library.'));
    s('files').put({ ...m, ...patch, id });
  }),

  async bytes(id) {
    return (await get<{ bytes: Uint8Array }>('bytes', id))?.bytes ?? null;
  },

  async duplicate(id) {
    persistOnce();
    return run(ALL, 'readwrite', async s => {
      const m = await req(s('files').get(id)) as FileMeta | undefined;
      if (!m) throw new Error(t('That file is no longer in the library.'));
      const now = Date.now(), nid = uid();
      const dot = m.ext && m.name.toLowerCase().endsWith('.' + m.ext) ? m.name.length - m.ext.length - 1 : m.name.length;
      const meta: FileMeta = { ...m, id: nid, name: `${m.name.slice(0, dot)} ${t('copy')}${m.name.slice(dot)}`, created: now, modified: now, opened: now, trashed: null };
      s('files').put(meta);
      const b = await req(s('bytes').get(id));
      if (b) s('bytes').put({ ...b, id: nid });
      for (const r of await req(s('txs').getAll(txRange(id)))) s('txs').put({ ...r, file: nid });
      const head = await req(s('heads').get(id));
      if (head) s('heads').put({ ...head, file: nid });
      for (const v of await byFile<VersionMeta>(s, 'versions', id)) {
        const vid = uid();
        const vt = await req(s('vtxs').get(v.id));
        s('versions').put({ ...v, id: vid, file: nid });
        s('vtxs').put({ id: vid, txs: vt?.txs ?? [] });
      }
      for (const k of await byFile<Markup>(s, 'markups', id)) {
        let blob = k.blob;
        if (blob) {
          const rec = await req(s('blobs').get(blob));
          if (rec) { blob = uid(); s('blobs').put({ ...rec, id: blob }); }
        }
        s('markups').put({ ...k, id: uid(), file: nid, ...(blob ? { blob } : {}) });
      }
      for (const k of await byFile<Measure>(s, 'measures', id)) s('measures').put({ ...k, id: uid(), file: nid });
      return meta;
    });
  },

  remove: id => run(ALL, 'readwrite', async s => {
    s('files').delete(id);
    s('bytes').delete(id);
    s('txs').delete(txRange(id));
    s('heads').delete(id);
    for (const v of await byFile<VersionMeta>(s, 'versions', id)) { s('versions').delete(v.id); s('vtxs').delete(v.id); }
    for (const k of await byFile<Markup>(s, 'markups', id)) { s('markups').delete(k.id); if (k.blob) s('blobs').delete(k.blob); }
    for (const k of await byFile<Measure>(s, 'measures', id)) s('measures').delete(k.id);
  }),

  folders: () => all<FolderMeta>('folders'),
  putFolder: f => put('folders', f),
  /** Contents move up to the parent folder; no file is deleted. */
  removeFolder: id => run(['folders', 'files'], 'readwrite', async s => {
    const f = await req(s('folders').get(id)) as FolderMeta | undefined;
    if (!f) return;
    for (const c of await req(s('folders').getAll()) as FolderMeta[]) if (c.parent === id) s('folders').put({ ...c, parent: f.parent });
    for (const m of await req(s('files').getAll()) as FileMeta[]) if (m.folder === id) s('files').put({ ...m, folder: f.parent });
    s('folders').delete(id);
  }),

  journal: id => run(['txs', 'heads'], 'readonly', async s => {
    const rows = await req(s('txs').getAll(txRange(id))) as { tx: Tx }[];
    const head = await req(s('heads').get(id)) as { head: number } | undefined;
    return { txs: rows.map(r => r.tx), head: head?.head ?? rows.length };
  }),

  async appendTx(id, at, tx) {
    persistOnce();
    await run(['txs', 'heads', 'files'], 'readwrite', async s => {
      const n = await req(s('txs').count(txRange(id)));
      if (!Number.isInteger(at) || at < 0 || at > n) throw new Error(`journal position ${at} is outside 0..${n}`);
      s('txs').delete(txRange(id, at));
      s('txs').put({ file: id, i: at, tx });
      s('heads').put({ file: id, head: at + 1 });
      await touch(s, id);
    });
  },

  setHead: (id, head) => run(['txs', 'heads', 'files'], 'readwrite', async s => {
    const n = await req(s('txs').count(txRange(id)));
    if (!Number.isInteger(head) || head < 0 || head > n) throw new Error(`journal head ${head} is outside 0..${n}`);
    s('heads').put({ file: id, head });
    await touch(s, id);
  }),

  async resetJournal(id, txs) {
    persistOnce();
    await run(['txs', 'heads', 'files'], 'readwrite', async s => {
      s('txs').delete(txRange(id));
      txs.forEach((tx, i) => s('txs').put({ file: id, i, tx }));
      s('heads').put({ file: id, head: txs.length });
      await touch(s, id);
    });
  },

  /** Newest first. */
  async versions(id) {
    const v = await run(['versions'], 'readonly', s => byFile<VersionMeta>(s, 'versions', id));
    return v.sort((a, b) => b.at - a.at);
  },
  async addVersion(id, label, auto, txs) {
    persistOnce();
    const v: VersionMeta = { id: uid(), file: id, label, at: Date.now(), auto, txCount: txs.length };
    await run(['versions', 'vtxs'], 'readwrite', s => { s('versions').put(v); s('vtxs').put({ id: v.id, txs }); });
    return v;
  },
  async versionTxs(vid) {
    const r = await get<{ txs: Tx[] }>('vtxs', vid);
    if (!r) throw new Error(t('That saved version no longer exists.'));
    return r.txs;
  },
  removeVersion: vid => run(['versions', 'vtxs'], 'readwrite', s => { s('versions').delete(vid); s('vtxs').delete(vid); }),

  markups: file => run(['markups'], 'readonly', s => byFile<Markup>(s, 'markups', file)),
  async putMarkup(m) { persistOnce(); await put('markups', m); },
  // The blob stays: the editor's undo may put the same markup back.
  delMarkup: id => run(['markups'], 'readwrite', s => { s('markups').delete(id); }),
  measures: file => run(['measures'], 'readonly', s => byFile<Measure>(s, 'measures', file)),
  async putMeasure(m) { persistOnce(); await put('measures', m); },
  delMeasure: id => run(['measures'], 'readwrite', s => { s('measures').delete(id); }),

  async putBlob(b) {
    persistOnce();
    const id = uid();
    await put('blobs', { id, blob: b });
    return id;
  },
  async getBlob(id) { return (await get<{ blob: Blob }>('blobs', id))?.blob; },

  fonts: () => all<{ name: string; blob: string; size: number }>('fonts'),
  async addFont(name, b) {
    persistOnce();
    await run(['fonts', 'blobs'], 'readwrite', async s => {
      const old = await req(s('fonts').get(name)) as { blob: string } | undefined;
      if (old) s('blobs').delete(old.blob);
      const id = uid();
      s('blobs').put({ id, blob: b });
      s('fonts').put({ name, blob: id, size: b.size });
    });
  },
  removeFont: name => run(['fonts', 'blobs'], 'readwrite', async s => {
    const f = await req(s('fonts').get(name)) as { blob: string } | undefined;
    if (f) { s('blobs').delete(f.blob); s('fonts').delete(name); }
  }),

  async kv<T>(key: string, def: T): Promise<T> {
    const r = await get<{ v: T }>('kv', key);
    return r ? r.v : def;
  },
  setKv: (key, v) => put('kv', { key, v }),

  async exportBackup(ids) {
    // One read transaction gives a consistent snapshot.
    const snap = await run(ALL, 'readonly', async s => {
      const g = <T>(n: string) => req(s(n).getAll()) as Promise<T[]>;
      const files = (await g<FileMeta>('files')).filter(f => !ids || ids.includes(f.id));
      const has = new Set(files.map(f => f.id));
      const allFolders = await g<FolderMeta>('folders');
      let folders = allFolders;
      if (ids) {
        const need = new Set<string>();
        for (const f of files) for (let p = f.folder; p && !need.has(p); p = allFolders.find(x => x.id === p)?.parent ?? null) need.add(p);
        folders = allFolders.filter(f => need.has(f.id));
      }
      const versions = (await g<VersionMeta>('versions')).filter(v => has.has(v.file));
      const markups = (await g<Markup>('markups')).filter(v => has.has(v.file));
      const measures = (await g<Measure>('measures')).filter(v => has.has(v.file));
      const fonts = await g<{ name: string; blob: string; size: number }>('fonts');
      const out: Record<string, Uint8Array> = {};
      for (const f of files) {
        const b = await req(s('bytes').get(f.id));
        if (b) out['bytes/' + f.id] = b.bytes;
        const rows = await req(s('txs').getAll(txRange(f.id))) as { tx: Tx }[];
        const head = await req(s('heads').get(f.id));
        if (rows.length) out['journal/' + f.id] = enc({ head: head?.head ?? rows.length, txs: rows.map(r => r.tx) });
      }
      for (const v of versions) out['version/' + v.id] = enc((await req(s('vtxs').get(v.id)))?.txs ?? []);
      // Whole library: every blob, including any the editor keeps without a markup. Selection: referenced ones.
      const wanted = ids ? new Set([...markups.map(m => m.blob), ...fonts.map(f => f.blob)].filter(Boolean) as string[]) : null;
      const blobs = (await g<{ id: string; blob: Blob }>('blobs')).filter(b => !wanted || wanted.has(b.id));
      const kv = ids ? [] : await g<{ key: string; v: unknown }>('kv');
      return { out, blobs, man: { app: 'axialcad', format: 1, at: Date.now(), files, folders, versions, markups, measures, fonts, blobs: {}, kv } as Manifest };
    });
    for (const b of snap.blobs) {
      snap.man.blobs[b.id] = b.blob.type;
      snap.out['blob/' + b.id] = new Uint8Array(await b.blob.arrayBuffer());
    }
    snap.out['manifest.json'] = enc(snap.man);
    return zipSync(snap.out, { level: 4 });
  },

  async importBackup(bytes) {
    let zip: Record<string, Uint8Array>, man: Manifest;
    try { zip = unzipSync(bytes); } catch { throw badBackup(t('the archive is damaged')); }
    if (!zip['manifest.json']) throw badBackup(t('it is not an AxialCad backup'));
    try { man = dec<Manifest>(zip['manifest.json']); } catch { throw badBackup(t('the index is damaged')); }
    if (man.app !== 'axialcad') throw badBackup(t('it is not an AxialCad backup'));
    if (man.format !== 1) throw badBackup(t('it was made by a newer version of the app'));

    // Everything is parsed before the write starts, so a damaged entry imports nothing.
    const data = new Map<string, { bytes: Uint8Array | null; journal: { head: number; txs: Tx[] } | null }>();
    const vtx = new Map<string, Tx[]>();
    const blobs = new Map<string, Blob>();
    try {
      for (const f of man.files) {
        const b = zip['bytes/' + f.id] ?? null;
        if (!b && f.size > 0) throw new Error(f.name);
        if (b && b.byteLength !== f.size) throw new Error(f.name);
        data.set(f.id, { bytes: b ? b.slice() : null, journal: zip['journal/' + f.id] ? dec(zip['journal/' + f.id]) : null });
      }
      for (const v of man.versions) { const z = zip['version/' + v.id]; if (!z) throw new Error(v.label); vtx.set(v.id, dec<Tx[]>(z)); }
      for (const [id, mime] of Object.entries(man.blobs)) { const z = zip['blob/' + id]; if (!z) throw new Error(id); blobs.set(id, new Blob([z.slice()], { type: mime })); }
    } catch (e) { throw badBackup(t('part of it is missing or damaged: {name}', { name: (e as Error).message })); }

    persistOnce();
    await run(ALL, 'readwrite', async s => {
      const keys = async (n: string) => new Set((await req(s(n).getAllKeys())) as string[]);
      const [fileIds, verIds, markIds, measIds, blobIds, fontNames, kvKeys] = [
        await keys('files'), await keys('versions'), await keys('markups'), await keys('measures'), await keys('blobs'), await keys('fonts'), await keys('kv')];
      const have = new Map((await req(s('folders').getAll()) as FolderMeta[]).map(f => [f.id, f]));
      const fresh = (id: string, taken: Set<string>) => (taken.has(id) ? uid() : id);

      // Folder ids: reuse an identical folder, otherwise take a new id on collision.
      const folderMap = new Map<string, string>();
      for (const f of man.folders) {
        const x = have.get(f.id);
        folderMap.set(f.id, x && (x.name !== f.name || x.parent !== f.parent) ? uid() : f.id);
      }
      for (const f of man.folders) {
        const id = folderMap.get(f.id)!;
        if (!have.has(id)) s('folders').put({ id, name: f.name, parent: f.parent ? folderMap.get(f.parent) ?? null : null });
      }

      // Blobs belonging to fonts that already exist are left out.
      const skipBlobs = new Set(man.fonts.filter(f => fontNames.has(f.name)).map(f => f.blob));
      const blobMap = new Map<string, string>();
      for (const [id, blob] of blobs) {
        if (skipBlobs.has(id)) continue;
        const n = fresh(id, blobIds);
        blobMap.set(id, n);
        s('blobs').put({ id: n, blob });
      }
      for (const f of man.fonts) if (!fontNames.has(f.name) && blobMap.has(f.blob)) s('fonts').put({ ...f, blob: blobMap.get(f.blob)! });

      const fileMap = new Map<string, string>();
      for (const f of man.files) {
        const id = fresh(f.id, fileIds);
        fileMap.set(f.id, id);
        s('files').put({ ...f, id, folder: f.folder ? folderMap.get(f.folder) ?? null : null });
        const d = data.get(f.id)!;
        if (d.bytes) s('bytes').put({ id, bytes: d.bytes });
        if (d.journal) {
          d.journal.txs.forEach((tx, i) => s('txs').put({ file: id, i, tx }));
          s('heads').put({ file: id, head: d.journal.head });
        }
      }
      for (const v of man.versions) {
        const file = fileMap.get(v.file);
        if (!file) continue;
        const id = fresh(v.id, verIds);
        s('versions').put({ ...v, id, file });
        s('vtxs').put({ id, txs: vtx.get(v.id)! });
      }
      for (const m of man.markups) {
        const file = fileMap.get(m.file);
        if (file) s('markups').put({ ...m, id: fresh(m.id, markIds), file, ...(m.blob ? { blob: blobMap.get(m.blob) ?? m.blob } : {}) });
      }
      for (const m of man.measures) {
        const file = fileMap.get(m.file);
        if (file) s('measures').put({ ...m, id: fresh(m.id, measIds), file });
      }
      for (const e of man.kv) if (!kvKeys.has(e.key)) s('kv').put(e);
    });
    return man.files.length;
  },
};
