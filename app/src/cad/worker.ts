/** Web Worker hosting one CadEngine (built to cad-worker.js). */
import type { Op, WriteFormat } from '../contracts';
import { CadEngine } from './engine';

export type CadRequest =
  | { id: number; cmd: 'open'; bytes: Uint8Array; name: string }
  | { id: number; cmd: 'blank'; units: number }
  | { id: number; cmd: 'apply'; ops: Op[] }
  | { id: number; cmd: 'write'; format: WriteFormat; version?: string };
export type CadReply =
  | { id: number; progress: string }
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

const scope = self as unknown as { onmessage: ((e: { data: CadRequest }) => void) | null; postMessage(m: CadReply, transfer?: ArrayBuffer[]): void };
let engine = new CadEngine();

scope.onmessage = ({ data: req }) => {
  try {
    const progress = (msg: string) => scope.postMessage({ id: req.id, progress: msg });
    let result: unknown;
    const transfer: ArrayBuffer[] = [];
    switch (req.cmd) {
      case 'open': {
        // a fresh engine, so a failed open leaves the previous drawing untouched
        const next = new CadEngine();
        result = next.open(req.bytes, req.name, progress);
        engine = next;
        break;
      }
      case 'blank':
        engine = new CadEngine();
        result = engine.blank(req.units);
        break;
      case 'apply':
        engine.apply(req.ops);
        break;
      case 'write': {
        const out = engine.write(req.format, req.version);
        transfer.push(out.bytes.buffer as ArrayBuffer);
        result = out;
        break;
      }
    }
    scope.postMessage({ id: req.id, ok: true, result }, transfer);
  } catch (err) {
    scope.postMessage({ id: req.id, ok: false, error: (err as Error)?.message || String(err) });
  }
};
