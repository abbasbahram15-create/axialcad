// What the library does with files: import, export, share, move, trash.
import { zipSync } from 'fflate';
import type { FileMeta, FolderMeta, PickedFile } from '../contracts';
import { store, extOf, CAD_EXTS, MODEL_EXTS } from '../lib/store';
import { platform } from '../lib/platform';
import { t } from '../lib/i18n';
import { busy, choose, confirmBox, promptBox, toast } from './kit';
import { loadFonts } from './fonts';
import type { Nav } from './nav';

export const say = (e: unknown) => toast((e as Error)?.message || String(e), { kind: 'error' });
/** Runs a UI action and shows its error instead of losing it. */
export const guard = <A extends unknown[]>(fn: (...a: A) => unknown) => (...a: A): void => { Promise.resolve().then(() => fn(...a)).catch(say); };

export const today = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

export async function restoreBackup(bytes: Uint8Array, name: string, nav: Nav): Promise<void> {
  if (!await confirmBox({ title: t('Import backup'), body: t('Add everything in {name} to this device? Nothing already here is overwritten; files that clash are imported as copies.', { name }), ok: t('Import backup') })) return;
  const b = busy(t('Importing backup'));
  try {
    const n = await store.importBackup(bytes);
    await loadFonts();
    toast(t('Imported {n} files from the backup.', { n }));
    nav.refresh();
  } finally { b.done(); }
}

export async function importFiles(picked: PickedFile[], folder: string | null, nav: Nav): Promise<void> {
  const added: FileMeta[] = [];
  let rejected = 0;
  for (const f of picked) {
    const ext = extOf(f.name);
    if (ext === 'axbackup') { await restoreBackup(f.bytes, f.name, nav); continue; }
    if (!CAD_EXTS.includes(ext) && !MODEL_EXTS.includes(ext)) {
      rejected++;
      toast(t('{name} is not a supported type. Open a DWG, DXF, STEP, IGES, BREP, STL, OBJ, glTF, GLB, FBX or AxialCad backup file.', { name: f.name }), { kind: 'error' });
      continue;
    }
    if (!f.bytes.byteLength) { rejected++; toast(t('{name} is empty. Copy the file again and retry.', { name: f.name }), { kind: 'error' }); continue; }
    added.push(await store.create(f.name, f.bytes, { folder }));
  }
  if (added.length === 1 && !rejected && picked.length === 1) { nav.openFile(added[0].id); return; }
  if (added.length) { toast(t('Added {n} files.', { n: added.length })); nav.refresh(); }
}

export async function openPicker(folder: string | null, nav: Nav): Promise<void> {
  // Android MIME types for CAD files are unreliable: accept everything and check the extension.
  const picked = await platform.pick('', true);
  if (picked.length) await importFiles(picked, folder, nav);
}

export async function newDrawing(folder: string | null, nav: Nav): Promise<void> {
  const u = await choose({
    title: t('New drawing: choose units'), items: [
      { id: '4', label: t('Millimeters'), note: 'mm', on: true }, { id: '5', label: t('Centimeters'), note: 'cm' }, { id: '6', label: t('Meters'), note: 'm' },
      { id: '1', label: t('Inches'), note: 'in' }, { id: '2', label: t('Feet'), note: 'ft' },
    ],
  });
  if (!u) return;
  const names = new Set((await store.list()).map(f => f.name));
  let n = 1;
  while (names.has(t('Drawing {n}', { n }))) n++;
  const m = await store.create(t('Drawing {n}', { n }), null, { units: Number(u), folder, ext: '', kind: 'cad' });
  nav.openFile(m.id);
}

export function folderPath(folders: FolderMeta[], id: string | null): FolderMeta[] {
  const out: FolderMeta[] = [];
  for (let f = folders.find(x => x.id === id); f && !out.includes(f); f = folders.find(x => x.id === f!.parent)) out.unshift(f);
  return out;
}

export async function newFolder(parent: string | null): Promise<FolderMeta | null> {
  const name = (await promptBox({ title: t('New folder'), label: t('Folder name'), ok: t('Create folder') }))?.trim();
  if (!name) return null;
  const f = { id: crypto.randomUUID(), name, parent };
  await store.putFolder(f);
  return f;
}

/** undefined = cancelled, null = top level. */
export async function pickFolder(exclude?: string): Promise<string | null | undefined> {
  const folders = await store.folders();
  const items = folders
    .filter(f => !exclude || !folderPath(folders, f.id).some(p => p.id === exclude))
    .map(f => ({ id: 'f:' + f.id, label: folderPath(folders, f.id).map(p => p.name).join(' / '), icon: 'folder' }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const r = await choose({ title: t('Move to folder'), items: [{ id: 'root', label: t('Drawings (top level)'), icon: 'drawings' }, ...items, { id: 'new', label: t('New folder'), icon: 'folder-add' }] });
  if (r === null) return undefined;
  if (r === 'root') return null;
  if (r === 'new') return (await newFolder(null))?.id;
  return r.slice(2);
}

export async function renameFile(m: FileMeta): Promise<void> {
  const suffix = m.ext && m.name.toLowerCase().endsWith('.' + m.ext) ? m.name.slice(-m.ext.length - 1) : '';
  const v = (await promptBox({ title: t('Rename file'), label: t('File name'), value: m.name.slice(0, m.name.length - suffix.length), ok: t('Rename') }))?.trim();
  if (v) await store.update(m.id, { name: v + suffix });
}

async function hasEdits(ids: string[]): Promise<boolean> {
  for (const id of ids) if ((await store.journal(id)).head > 0) return true;
  return false;
}

/** Original bytes of the chosen files: one file as itself, several as one zip. */
async function originals(files: FileMeta[]): Promise<{ name: string; bytes: Uint8Array } | null> {
  const parts: [FileMeta, Uint8Array][] = [];
  for (const m of files) { const b = await store.bytes(m.id); if (b) parts.push([m, b]); }
  if (!parts.length) {
    toast(t('Drawings started here have no original file. Open the drawing and use Export copy.'), { kind: 'warn' });
    return null;
  }
  if (parts.length < files.length) toast(t('{n} new drawings have no original file and were left out.', { n: files.length - parts.length }), { kind: 'warn' });
  if (parts.length === 1) return { name: parts[0][0].name, bytes: parts[0][1] };
  const entries: Record<string, Uint8Array> = {};
  for (const [m, b] of parts) {
    let name = m.name.replace(/[\\/]/g, '_');
    for (let i = 2; name in entries; i++) name = `${i} ${m.name.replace(/[\\/]/g, '_')}`;
    entries[name] = b;
  }
  return { name: `axialcad-originals-${today()}.zip`, bytes: zipSync(entries, { level: 4 }) };
}

export async function sendOriginals(mode: 'save' | 'share', files: FileMeta[]): Promise<void> {
  if (await hasEdits(files.map(f => f.id))) {
    const ok = await confirmBox({
      title: mode === 'share' ? t('Share original files') : t('Export original files'),
      body: t('This sends the original file exactly as it was opened, without the edits made in AxialCad. To include edits, open the drawing and use Export copy.'),
      ok: mode === 'share' ? t('Share original') : t('Export original'),
    });
    if (!ok) return;
  }
  const out = await originals(files);
  if (!out) return;
  const mime = 'application/octet-stream';
  if (mode === 'save') { if (await platform.save(out.name, mime, out.bytes)) toast(t('Exported {name}.', { name: out.name })); return; }
  if (!await platform.share(out.name, mime, out.bytes)) {
    toast(t('This device cannot share that file type. Export it, then share it from your files app.'), {
      kind: 'warn', action: { label: t('Export'), run: guard(async () => { await platform.save(out.name, mime, out.bytes); }) },
    });
  }
}

export async function trashFiles(ids: string[], nav: Nav): Promise<void> {
  for (const id of ids) await store.update(id, { trashed: Date.now() });
  nav.refresh();
  toast(t('Moved {n} files to Trash.', { n: ids.length }), {
    action: { label: t('Undo'), run: guard(async () => { for (const id of ids) await store.update(id, { trashed: null }); nav.refresh(); }) },
  });
}

export async function deleteForever(files: FileMeta[], nav: Nav): Promise<void> {
  if (!files.length) return;
  const body = files.length === 1
    ? t('Delete {name} with its edits, versions and annotations? This cannot be undone.', { name: files[0].name })
    : t('Delete {n} files with their edits, versions and annotations? This cannot be undone.', { n: files.length });
  if (!await confirmBox({ title: t('Delete permanently'), body, ok: t('Delete permanently'), danger: true })) return;
  for (const f of files) await store.remove(f.id);
  nav.refresh();
}
