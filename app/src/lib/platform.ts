// Web and Android (window.AxialNative) file access behind one interface.
import type { PickedFile, Platform } from '../contracts';
import { toast, closeTop } from '../ui/kit';
import { t } from './i18n';

interface AxialNative {
  saveBegin(name: string, mime: string): string;
  saveChunk(token: string, base64: string): void;
  saveEnd(token: string, mode: 'save' | 'share'): void;
  openFiles(accept: string, multiple: boolean): void;
  exitApp(): void;
  signIn(url: string): boolean;
}

const CHUNK = 512 * 1024;
const w = typeof window === 'undefined' ? ({} as any) : (window as any);
const bridge: AxialNative | undefined = w.AxialNative;

const openCbs: ((f: PickedFile) => void)[] = [];
const waiting: PickedFile[] = [];
function deliver(f: PickedFile) {
  if (openCbs.length) openCbs.forEach(cb => cb(f));
  else waiting.push(f);
}

const backCbs: (() => boolean)[] = [];
let signInCb: ((answer: string, keys: string) => void) | null = null, signInWaiting: [string, string] | null = null;

// ---------------------------------------------------------------- native
function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[]);
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

interface Incoming { name: string; size: number; parts: Uint8Array[]; got: number; state: 'open' | 'ok' | 'failed'; error: string }
const incoming = new Map<string, Incoming>();
const saves = new Map<string, (r: 'ok' | 'failed' | 'cancelled') => void>();
let picking: { ids: string[] | null; resolve: (f: PickedFile[]) => void; reject: (e: Error) => void } | null = null;

function toFile(f: Incoming): PickedFile {
  const bytes = new Uint8Array(f.got);
  let at = 0;
  for (const p of f.parts) { bytes.set(p, at); at += p.length; }
  return { name: f.name, bytes };
}
const failure = (f: Incoming) => t('Could not read {name}: {reason}. Try opening it again.', { name: f.name, reason: f.error || t('the transfer was incomplete') });

/** Hands finished files that no picker is waiting for to the open handlers. */
function flushLoose(keep: Set<string>) {
  for (const [id, f] of incoming) {
    if (keep.has(id) || f.state === 'open') continue;
    incoming.delete(id);
    if (f.state === 'ok') deliver(toFile(f));
    else toast(failure(f), { kind: 'error' });
  }
}
function settlePick() {
  const p = picking;
  if (!p?.ids || p.ids.some(id => incoming.get(id)?.state === 'open')) return;
  picking = null;
  const files: PickedFile[] = [], failed: string[] = [];
  for (const id of p.ids) {
    const f = incoming.get(id);
    incoming.delete(id);
    if (!f) failed.push(t('A chosen file did not arrive. Try opening it again.'));
    else if (f.state === 'ok') files.push(toFile(f));
    else failed.push(failure(f));
  }
  if (!files.length && failed.length) p.reject(new Error(failed[0]));
  else { failed.forEach(m => toast(m, { kind: 'error' })); p.resolve(files); }
  flushLoose(new Set());
}

w.__axial = {
  saveDone(token: string, ok: boolean, failed?: boolean) { saves.get(token)?.(ok ? 'ok' : failed ? 'failed' : 'cancelled'); saves.delete(token); },
  openBegin(id: string, name: string, size: number) { incoming.set(id, { name, size, parts: [], got: 0, state: 'open', error: '' }); },
  openChunk(id: string, data: string) {
    const f = incoming.get(id);
    if (!f) return;
    const p = unb64(data);
    f.parts.push(p);
    f.got += p.length;
  },
  openEnd(id: string, ok: boolean, error: string) {
    const f = incoming.get(id);
    if (!f) return;
    f.state = ok && (!(f.size > 0) || f.got === f.size) ? 'ok' : 'failed';
    f.error = error || '';
    if (picking) settlePick(); else flushLoose(new Set());
  },
  pickDone(ids: string[]) {
    if (!picking) return;
    picking.ids = Array.from(ids ?? []);
    settlePick();
  },
  signedIn(answer: string, keys: string) { if (signInCb) signInCb(answer, keys); else signInWaiting = [answer, keys]; },
  back(): boolean {
    if (document.querySelector('.busy') || closeTop()) return true; // never leave mid-operation
    for (let i = backCbs.length - 1; i >= 0; i--) if (backCbs[i]()) return true;
    return false;
  },
};

async function nativeSend(mode: 'save' | 'share', name: string, mime: string, bytes: Uint8Array): Promise<boolean> {
  const token = bridge!.saveBegin(name, mime);
  if (!token) throw new Error(t('Android refused to create {name}. Check free space and try again.', { name }));
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bridge!.saveChunk(token, b64(bytes.subarray(i, i + CHUNK)));
    await new Promise(r => setTimeout(r)); // keep the interface responsive
  }
  const done = new Promise<'ok' | 'failed' | 'cancelled'>(resolve => saves.set(token, resolve));
  bridge!.saveEnd(token, mode);
  const r = await done;
  if (r === 'failed') throw new Error(t('Android could not write {name}, so nothing was saved. Check free space or choose another folder.', { name }));
  return r === 'ok';
}

// ---------------------------------------------------------------- web
function webPick(accept: string, multiple: boolean): Promise<PickedFile[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (accept) input.accept = accept;
    input.multiple = multiple;
    input.hidden = true;
    input.dataset.picker = '';
    const finish = () => input.remove();
    input.addEventListener('change', async () => {
      try {
        const out: PickedFile[] = [];
        for (const f of Array.from(input.files ?? [])) out.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
        resolve(out);
      } catch {
        reject(new Error(t('The file could not be read. Copy it to this device and try again.')));
      }
      finish();
    });
    input.addEventListener('cancel', () => { resolve([]); finish(); });
    document.body.append(input);
    input.click();
  });
}

const asFile = (name: string, mime: string, bytes: Uint8Array) => new File([bytes as BlobPart], name, { type: mime || 'application/octet-stream' });

function download(name: string, mime: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(asFile(name, mime, bytes));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const platform: Platform = {
  native: !!bridge,

  pick(accept, multiple) {
    if (!bridge) return webPick(accept, multiple);
    picking?.resolve([]);
    return new Promise((resolve, reject) => {
      picking = { ids: null, resolve, reject };
      bridge.openFiles(accept, multiple);
    });
  },

  async save(name, mime, bytes) {
    if (bridge) return nativeSend('save', name, mime, bytes);
    if (w.showSaveFilePicker) {
      try {
        const handle = await w.showSaveFilePicker({ suggestedName: name });
        const out = await handle.createWritable();
        await out.write(bytes);
        await out.close();
        return true;
      } catch (e) {
        const n = (e as Error).name;
        if (n === 'AbortError') return false;
        // No user gesture left, or the picker is blocked: fall back to a normal download.
        if (n !== 'SecurityError' && n !== 'NotAllowedError') throw new Error(t('Could not save {name}: {reason}. Choose another location and try again.', { name, reason: (e as Error).message }));
      }
    }
    download(name, mime, bytes);
    return true;
  },

  async share(name, mime, bytes) {
    if (bridge) return nativeSend('share', name, mime, bytes);
    const data = { files: [asFile(name, mime, bytes)] };
    if (!navigator.share || !navigator.canShare?.(data)) return false;
    try { await navigator.share(data); return true; }
    catch (e) { return (e as Error).name === 'AbortError'; } // cancelled by the user is not "unavailable"
  },

  canShare() {
    if (bridge) return true;
    try { return !!navigator.share && !!navigator.canShare?.({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] }); }
    catch { return false; }
  },

  onOpen(cb) {
    openCbs.push(cb);
    waiting.splice(0).forEach(cb);
  },

  onBack(cb) { backCbs.push(cb); },

  signIn(url) { return !!bridge?.signIn(url); },

  onSignIn(cb) {
    signInCb = cb;
    if (signInWaiting) { const [a, k] = signInWaiting; signInWaiting = null; cb(a, k); }
  },
};

// Installed PWA: files opened from the file manager.
w.launchQueue?.setConsumer(async (params: { files?: { getFile(): Promise<File> }[] }) => {
  for (const handle of params.files ?? []) {
    try {
      const f = await handle.getFile();
      deliver({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    } catch {
      toast(t('The file could not be read. Copy it to this device and try again.'), { kind: 'error' });
    }
  }
});
