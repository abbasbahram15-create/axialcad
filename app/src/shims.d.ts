declare module 'three' { const x: any; export = x; }
declare module 'three/examples/jsm/*';
declare module 'rbush' {
  export default class RBush<T = any> {
    constructor(n?: number);
    load(a: T[]): this; insert(a: T): this; remove(a: T, eq?: (a: T, b: T) => boolean): this;
    search(b: { minX: number; minY: number; maxX: number; maxY: number }): T[]; clear(): this; all(): T[];
  }
}
declare module 'occt-import-js';
declare module '*.css';
declare module '*.svg' { const s: string; export default s; }
declare const __VERSION__: string;
