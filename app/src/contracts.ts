/**
 * AxialCad shared contracts. Every module builds against this file.
 * World units are always the drawing's own units (doubles). Angles are radians, CCW.
 */

// ---------------------------------------------------------------- drawing model
/** WCS point. */
export type V3 = [number, number, number];
/** Polyline vertex: x, y, bulge (bulge applies to the segment that starts here). */
export type PV = [number, number, number];

/** 0 = ByBlock, 256 = ByLayer, 1..255 = ACI, >= TRUE_COLOR = TRUE_COLOR | 0xRRGGBB */
export type ColorNum = number;
export const TRUE_COLOR = 0x1000000;
export const BYLAYER = 256;
export const BYBLOCK = 0;

export interface EntBase {
  /** Stable id. File entities: 'h' + hex handle. New entities: 'n' + unique suffix. */
  id: string;
  layer: string;
  color: ColorNum;
  /** Linetype name; 'ByLayer' / 'ByBlock' / 'Continuous' / ... */
  lt: string;
  /** Linetype scale. */
  lts: number;
  /** 1/100 mm. -1 ByLayer, -2 ByBlock, -3 default. */
  lw: number;
  /** 'Model' or a layout name. Entities inside a block definition use 'Model'. */
  space: string;
  hidden?: boolean;
  /** Geometry lies in a tilted OCS or cannot be edited safely: view, move, delete, relayer only. */
  locked?: boolean;
  /** OCS normal was (0,0,-1). Geometry here is already WCS; the bridge converts back on write. */
  flip?: boolean;
}

export interface LineE extends EntBase { t: 'line'; a: V3; b: V3 }
export interface PointE extends EntBase { t: 'point'; p: V3 }
export interface CircleE extends EntBase { t: 'circle'; c: V3; r: number }
/** CCW from a0 to a1. */
export interface ArcE extends EntBase { t: 'arc'; c: V3; r: number; a0: number; a1: number }
/** maj: major-axis vector from center. ratio: minor/major. a0..a1: parameters, CCW; full = 0..2PI. */
export interface EllipseE extends EntBase { t: 'ellipse'; c: V3; maj: V3; ratio: number; a0: number; a1: number }
export interface PolyE extends EntBase { t: 'poly'; pts: PV[]; closed: boolean; z: number; width: number; /** source was heavy POLYLINE */ heavy?: boolean }
export interface Poly3E extends EntBase { t: 'poly3'; pts: V3[]; closed: boolean }
export interface SplineE extends EntBase { t: 'spline'; deg: number; ctrl: V3[]; knots: number[]; weights: number[]; fit: V3[]; closed: boolean; /** end directions of a fit-point spline; null = natural end */ tan?: [V3 | null, V3 | null]; /** knot spacing of the fit: 0 chord, 1 square root, 2 uniform */ kp?: number }
/** h/v: 0 left/baseline 1 center/bottom 2 right/middle 3 -/top. p = effective insertion (alignment) point. */
export interface TextE extends EntBase { t: 'text'; p: V3; s: string; height: number; rot: number; h: 0 | 1 | 2; v: 0 | 1 | 2 | 3; style: string; wf: number; obl: number; attTag?: string }
/** s keeps raw MTEXT codes. attach 1..9 (TL,TC,TR,ML,MC,MR,BL,BC,BR). */
export interface MTextE extends EntBase { t: 'mtext'; p: V3; s: string; height: number; rot: number; width: number; attach: number; style: string; ls: number }
export interface Attrib { tag: string; text: TextE; invisible?: boolean }
export interface InsertE extends EntBase { t: 'insert'; block: string; p: V3; sx: number; sy: number; sz: number; rot: number; cols: number; rows: number; dx: number; dy: number; attribs: Attrib[]; /** clip boundary in block space, if any */ xref?: boolean }
export interface HatchPath { /** flattened or bulged loop in WCS */ pts: PV[]; outer: boolean }
export interface HatchE extends EntBase { t: 'hatch'; paths: HatchPath[]; pattern: string; solid: boolean; scale: number; angle: number; /** resolved pattern lines: [angle, bx, by, ox, oy, ...dashes] */ lines: number[][] }
export type DimKind = 'linear' | 'aligned' | 'ang2' | 'ang3' | 'radius' | 'diameter' | 'ordinate' | 'arclen';
/**
 * Point meaning by kind:
 *  linear/aligned: [ext1, ext2, dimLinePoint]; linear also uses rot.
 *  ang2: [l1a, l1b, l2a, l2b, arcPoint]; ang3: [vertex, p1, p2, arcPoint]; arclen: [center, start, end, arcPoint] (CCW)
 *  radius: [center, chordPoint, textPoint]; diameter: [farChord, chordPoint, textPoint]
 *  ordinate: [origin, feature, leaderEnd]; rot is the X axis it was made with, yd says that it measures along Y
 */
export interface DimE extends EntBase { t: 'dim'; kind: DimKind; pts: V3[]; rot: number; /** ordinate: measures along Y */ yd?: boolean; textPos: V3 | null; /** '' = measured, '<>' substitutes the measurement */ text: string; value: number; style: string; /** anonymous block with ready-made graphics, if the file supplied one */ block: string; /** size overrides for generated graphics */ th: number; arrow: number; prec: number; /** label settings of this dimension that differ from its style */ fmt?: Partial<DimFmt> }
export interface LeaderE extends EntBase { t: 'leader'; pts: V3[]; arrow: number; hasArrow: boolean; spline?: boolean }
export interface MLeaderE extends EntBase { t: 'mleader'; lines: V3[][]; landing: V3 | null; p: V3; s: string; height: number; arrow: number; attach: number; rot: number; block?: string }
/** 2D SOLID / TRACE / 3DFACE. For solids, points are already in drawing order (not DXF bow-tie order). */
export interface FaceE extends EntBase { t: 'face'; pts: V3[]; kind: 'solid' | 'face3d'; hiddenEdges: number }
/** Polyface / polygon mesh / MESH / tessellated geometry. */
export interface MeshE extends EntBase { t: 'mesh'; verts: Float64Array | number[]; faces: number[][]; src: string }
export interface ImageE extends EntBase { t: 'image'; p: V3; u: V3; v: V3; w: number; h: number; path: string }
export interface WipeoutE extends EntBase { t: 'wipeout'; pts: [number, number][] }
export interface RayE extends EntBase { t: 'ray'; p: V3; d: V3; both: boolean }
export interface ViewportE extends EntBase { t: 'viewport'; c: V3; w: number; h: number; /** model-space view center */ vc: V3; vh: number; twist: number; frozen: string[]; on: boolean }
/** Present in the file and preserved on export, but not drawn. */
export interface OtherE extends EntBase { t: 'other'; kind: string; note: string; box: [number, number, number, number] | null; /** raw ACIS SAT text when readable */ sat?: string }

export type Ent = LineE | PointE | CircleE | ArcE | EllipseE | PolyE | Poly3E | SplineE | TextE | MTextE | InsertE
  | HatchE | DimE | LeaderE | MLeaderE | FaceE | MeshE | ImageE | WipeoutE | RayE | ViewportE | OtherE;
export type EntType = Ent['t'];

export interface LayerD { name: string; color: ColorNum; lt: string; lw: number; on: boolean; frozen: boolean; locked: boolean; plot: boolean }
export interface LTypeD { name: string; desc: string; /** +dash, -gap, 0 dot; drawing units */ dashes: number[] }
export interface StyleD { name: string; font: string; bigFont: string; ttf: string; wf: number; height: number; obl: number }
export interface DimStyleD { name: string; th: number; arrow: number; prec: number; scale: number; lfac: number; exo: number; exe: number; gap: number; fmt: DimFmt }
/** Everything that decides how a measurement is written; names follow the DIM* variables. */
export interface DimFmt { lfac: number; rnd: number; zin: number; dec: number; lunit: number; post: string; dsep: string; tol: boolean; lim: boolean; tp: number; tm: number; tdec: number; tzin: number; aunit: number; adec: number; azin: number; alt: boolean; altf: number; altd: number; altu: number; altz: number; altrnd: number; apost: string; alttd: number; alttz: number; frac: number; tfac: number; arcsym: number }
export interface BlockD { name: string; base: V3; ents: Ent[]; anon: boolean; xref: string | null; desc: string }
export interface LayoutD { name: string; model: boolean; order: number; paper: [number, number]; ext: [number, number, number, number] | null }
export interface ViewD { name: string; c: V3; h: number; w: number; twist: number; paper: boolean }

export interface DocReport {
  missingFonts: string[];
  xrefs: { name: string; path: string }[];
  images: string[];
  /** kind -> count of entities preserved but not drawn or edited */
  unsupported: Record<string, number>;
  /** entities the reader itself could not parse; may NOT survive export */
  lost: Record<string, number>;
  messages: string[];
}
export interface DocData {
  format: 'dwg' | 'dxf' | 'new';
  /** e.g. AC1032 */
  version: string;
  /** $INSUNITS: 0 none,1 in,2 ft,4 mm,5 cm,6 m */
  units: number;
  measurement: number;
  ltscale: number;
  ents: Ent[];
  blocks: BlockD[];
  layers: LayerD[];
  ltypes: LTypeD[];
  styles: StyleD[];
  dimStyles: DimStyleD[];
  layouts: LayoutD[];
  views: ViewD[];
  current: { layer: string; color: ColorNum; lt: string; style: string; dimStyle: string };
  info: Record<string, string>;
  report: DocReport;
}

// ---------------------------------------------------------------- edits
/** Ops are plain JSON: the journal in storage is a list of Tx. Replaying them on the original bytes rebuilds the drawing. */
export type Op =
  | { k: 'add'; e: Ent }
  /** Re-adding a deleted id must restore the ORIGINAL library object, then apply e. */
  | { k: 'del'; id: string }
  /** Full replacement; id and t unchanged. */
  | { k: 'set'; id: string; e: Ent }
  | { k: 'layer+'; l: LayerD }
  | { k: 'layer='; name: string; l: LayerD }
  | { k: 'layer-'; name: string }
  | { k: 'block+'; b: BlockD }
  | { k: 'block-'; name: string }
  | { k: 'lt+'; lt: LTypeD }
  | { k: 'hdr'; units?: number; ltscale?: number; curLayer?: string }
  | { k: 'view+'; v: ViewD }
  | { k: 'view-'; name: string };
export interface Tx { label: string; at: number; ops: Op[]; inv: Op[] }

// ---------------------------------------------------------------- CAD worker (src/cad/worker.ts, src/cad/client.ts)
export type WriteFormat = 'dwg' | 'dxf' | 'dxfb';
export interface WriteResult { bytes: Uint8Array; warnings: string[]; reopened: { ents: number; expected: number } }
export interface CadClient {
  /** Never transfers or mutates the caller's buffer. Rejects with a readable Error for malformed files. */
  open(bytes: Uint8Array, name: string, onProgress?: (msg: string) => void): Promise<DocData>;
  blank(units: number): Promise<DocData>;
  apply(ops: Op[]): Promise<void>;
  /** Writes a copy, then re-reads it to verify. version e.g. 'AC1032'; omit to keep source version. */
  write(format: WriteFormat, version?: string): Promise<WriteResult>;
  dispose(): void;
}

// ---------------------------------------------------------------- storage (src/lib/store.ts)
export interface FileMeta {
  id: string; name: string; ext: string; size: number;
  created: number; modified: number; opened: number;
  fav: boolean; folder: string | null; trashed: number | null;
  version: string; units: number;
  /** data URL or null */
  thumb: string | null;
  missing: number;
  /** 'cad' = 2D editor, 'model' = 3D viewer */
  kind: 'cad' | 'model';
}
export interface FolderMeta { id: string; name: string; parent: string | null }
export interface VersionMeta { id: string; file: string; label: string; at: number; auto: boolean; txCount: number }
export type MarkKind = 'sketch' | 'arrow' | 'text' | 'cloud' | 'rect' | 'ellipse' | 'line' | 'leader' | 'number' | 'audio' | 'photo' | 'video' | 'issue';
export interface Markup {
  id: string; file: string; space: string; kind: MarkKind;
  /** world coordinates */
  pts: [number, number][];
  text: string; color: string; /** px */ width: number; /** world height for text */ size: number;
  num?: number; blob?: string; mime?: string; dur?: number;
  issue?: { status: 'open' | 'progress' | 'closed'; priority: 'low' | 'med' | 'high'; assignee: string; due: string };
  at: number; mod: number;
}
export type MeasKind = 'distance' | 'chain' | 'batch' | 'area' | 'facade' | 'coord' | 'arclen' | 'entity' | 'angle' | 'count';
export interface Measure {
  id: string; file: string; space: string; kind: MeasKind;
  pts: [number, number][];
  /** raw value in drawing units (len, area, rad, or count) */
  value: number; perim?: number; label: string; hidden: boolean; at: number;
  /** scale factor in force when measured; 1 = pure model units */
  cal: number; group?: string; height?: number;
}
export interface Store {
  init(): Promise<void>;
  list(): Promise<FileMeta[]>;
  get(id: string): Promise<FileMeta | undefined>;
  create(name: string, bytes: Uint8Array | null, extra?: Partial<FileMeta>): Promise<FileMeta>;
  update(id: string, patch: Partial<FileMeta>): Promise<void>;
  /** Original bytes, never modified. null for drawings started blank. */
  bytes(id: string): Promise<Uint8Array | null>;
  duplicate(id: string): Promise<FileMeta>;
  /** Permanent. */
  remove(id: string): Promise<void>;
  folders(): Promise<FolderMeta[]>;
  putFolder(f: FolderMeta): Promise<void>;
  removeFolder(id: string): Promise<void>;
  /** journal */
  journal(id: string): Promise<{ txs: Tx[]; head: number }>;
  /** Truncates everything at or after index `at`, then appends tx there and sets head = at+1. Atomic. */
  appendTx(id: string, at: number, tx: Tx): Promise<void>;
  setHead(id: string, head: number): Promise<void>;
  resetJournal(id: string, txs: Tx[]): Promise<void>;
  versions(id: string): Promise<VersionMeta[]>;
  addVersion(id: string, label: string, auto: boolean, txs: Tx[]): Promise<VersionMeta>;
  versionTxs(versionId: string): Promise<Tx[]>;
  removeVersion(versionId: string): Promise<void>;
  markups(file: string): Promise<Markup[]>;
  putMarkup(m: Markup): Promise<void>;
  delMarkup(id: string): Promise<void>;
  measures(file: string): Promise<Measure[]>;
  putMeasure(m: Measure): Promise<void>;
  delMeasure(id: string): Promise<void>;
  putBlob(b: Blob): Promise<string>;
  getBlob(id: string): Promise<Blob | undefined>;
  fonts(): Promise<{ name: string; blob: string; size: number }[]>;
  addFont(name: string, b: Blob): Promise<void>;
  removeFont(name: string): Promise<void>;
  kv<T>(key: string, def: T): Promise<T>;
  setKv(key: string, v: unknown): Promise<void>;
  /** One portable .axbackup (zip): everything, or the given files. */
  exportBackup(ids?: string[]): Promise<Uint8Array>;
  /** Never overwrites: id collisions import as copies. */
  importBackup(bytes: Uint8Array): Promise<number>;
}

// ---------------------------------------------------------------- platform (src/lib/platform.ts)
export interface PickedFile { name: string; bytes: Uint8Array }
export interface Platform {
  native: boolean;
  pick(accept: string, multiple: boolean): Promise<PickedFile[]>;
  /** Save-as through the OS. Resolves false when the user cancels. */
  save(name: string, mime: string, bytes: Uint8Array): Promise<boolean>;
  /** false when sharing files is unavailable. */
  share(name: string, mime: string, bytes: Uint8Array): Promise<boolean>;
  canShare(): boolean;
  /** Files opened from another app (Android intent, PWA launchQueue / share target). */
  onOpen(cb: (f: PickedFile) => void): void;
  /** Android back button. Return true if handled. */
  onBack(cb: () => boolean): void;
  /** Android: opens Google's sign-in page in the browser. false when no browser could be opened. */
  signIn(url: string): boolean;
  /** Android: Google's answer and Google's public keys, both unchecked. */
  onSignIn(cb: (answer: string, keys: string) => void): void;
}
