/** Classic worker (built as IIFE): STEP / IGES / BREP through OpenCascade, loaded from ./occt/ (kept replaceable, LGPL). */
declare function importScripts(...urls: string[]): void;
declare function occtimportjs(o: { locateFile(f: string): string }): Promise<any>;

const scope = self as any;
let kernel: Promise<any> | null = null;

scope.onmessage = async (e: MessageEvent) => {
  const { id, kind, bytes, params } = e.data;
  try {
    kernel ??= (async () => {
      importScripts('./occt/occt-import-js.js');
      return occtimportjs({ locateFile: f => './occt/' + f });
    })();
    let occt: any;
    try { occt = await kernel; }
    catch (err) { kernel = null; throw new Error('The CAD kernel could not be loaded (' + (err as Error).message + ').'); }
    const fn = kind === 'step' ? 'ReadStepFile' : kind === 'iges' ? 'ReadIgesFile' : 'ReadBrepFile';
    scope.postMessage({ id, result: occt[fn](bytes, params) });
  } catch (err) {
    scope.postMessage({ id, error: (err as Error)?.message || String(err) });
  }
};
