/** Main-thread handle to the CAD worker. */
import type { CadClient, DocData, WriteResult } from '../contracts';
import { lang, t } from '../lib/i18n';
import { sniff } from './sniff';
import type { CadReply, CadRequest } from './worker';

interface Pending { resolve(v: any): void; reject(e: Error): void; progress?: (msg: string) => void }
type Body = CadRequest extends infer R ? (R extends CadRequest ? Omit<R, 'id'> : never) : never;

export function createCadClient(): CadClient {
  let worker: Worker | null = null;
  let seq = 0;
  let disposed = false;
  const pending = new Map<number, Pending>();

  const failAll = (message: string) => {
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
  };
  const crash = () => {
    worker?.terminate();
    worker = null;
    failAll(t('The drawing engine stopped unexpectedly (the drawing may be too large for this device). Open the drawing again.'));
  };
  const spawn = (): Worker => {
    const w = new Worker(new URL('./cad-worker.js', document.baseURI), { name: lang() }); // the name tells the worker which language to answer in
    w.onmessage = (e: MessageEvent<CadReply>) => {
      const m = e.data;
      const p = pending.get(m.id);
      if (!p) return;
      if ('progress' in m) { p.progress?.(m.progress); return; }
      pending.delete(m.id);
      if (m.ok) p.resolve(m.result);
      else p.reject(new Error(m.error));
    };
    w.onerror = crash;
    w.onmessageerror = crash;
    return w;
  };

  /** `fresh` requests (open, blank) may start a new worker; others need the drawing that lived in the old one. */
  function call<T>(body: Body, fresh: boolean, transfer: ArrayBuffer[] = [], progress?: (msg: string) => void): Promise<T> {
    if (disposed) return Promise.reject(new Error(t('The drawing engine has been closed.')));
    if (!worker) {
      if (!fresh) return Promise.reject(new Error(t('No drawing is open.')));
      try { worker = spawn(); } catch (err) { return Promise.reject(new Error(t('The drawing engine could not start. ({reason})', { reason: (err as Error).message }))); }
    }
    const id = ++seq;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve, reject, progress });
      try {
        worker!.postMessage({ ...body, id }, transfer);
      } catch (err) {
        pending.delete(id);
        reject(err as Error);
      }
    });
  }

  return {
    open(bytes, name, onProgress) {
      try { sniff(bytes, name); } catch (err) { return Promise.reject(err as Error); }
      const copy = bytes.slice();
      return call<DocData>({ cmd: 'open', bytes: copy, name }, true, [copy.buffer as ArrayBuffer], onProgress);
    },
    blank: units => call<DocData>({ cmd: 'blank', units }, true),
    apply: ops => call<void>({ cmd: 'apply', ops }, false),
    write: (format, version) => call<WriteResult>({ cmd: 'write', format, version }, false),
    dispose() {
      disposed = true;
      worker?.terminate();
      worker = null;
      failAll(t('The drawing engine has been closed.'));
    },
  };
}
