// User fonts: kept in storage, registered in document.fonts under the file name without its extension.
import { store } from '../lib/store';
import { platform } from '../lib/platform';
import { t } from '../lib/i18n';
import { toast } from './kit';

const faces = new Map<string, FontFace>();
export const familyOf = (name: string) => name.replace(/\.(ttf|otf)$/i, '');

async function register(name: string, blob: Blob): Promise<void> {
  const face = new FontFace(familyOf(name), await blob.arrayBuffer());
  await face.load();
  const old = faces.get(name);
  if (old) document.fonts.delete(old);
  document.fonts.add(face);
  faces.set(name, face);
}

export async function loadFonts(): Promise<void> {
  for (const f of await store.fonts()) {
    try {
      const blob = await store.getBlob(f.blob);
      if (blob) await register(f.name, blob);
    } catch {
      toast(t('The font {name} could not be loaded. Remove it and add it again.', { name: f.name }), { kind: 'warn' });
    }
  }
}

/** Returns how many fonts were added. */
export async function addFonts(): Promise<number> {
  // No accept filter: font MIME types are unreliable on Android.
  const picked = await platform.pick('', true);
  let n = 0;
  for (const f of picked) {
    if (!/\.(ttf|otf)$/i.test(f.name)) {
      toast(t('{name} is not a TTF or OTF font. Choose a .ttf or .otf file.', { name: f.name }), { kind: 'error' });
      continue;
    }
    const blob = new Blob([f.bytes as BlobPart], { type: 'font/' + f.name.slice(-3).toLowerCase() });
    try { await register(f.name, blob); } // validates before anything is stored
    catch {
      toast(t('{name} is damaged or not a font. Choose another file.', { name: f.name }), { kind: 'error' });
      continue;
    }
    await store.addFont(f.name, blob);
    n++;
  }
  return n;
}

export async function removeFont(name: string): Promise<void> {
  await store.removeFont(name);
  const face = faces.get(name);
  if (face) document.fonts.delete(face);
  faces.delete(name);
}
