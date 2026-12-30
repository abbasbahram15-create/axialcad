// Settings, Fonts and About screens.
import { store } from '../lib/store';
import { CONFIG, current, signOut } from '../lib/auth';
import { platform } from '../lib/platform';
import { t, lang, setLang, type Lang } from '../lib/i18n';
import { h, icon, btn, busy, confirmBox, segmented, sheet, toast } from './kit';
import { theme, setTheme } from './theme';
import { addFonts, familyOf, removeFont } from './fonts';
import { fmtSize, ltr } from './format';
import { guard, restoreBackup, today } from './actions';
import type { Nav } from './nav';

export interface SettingsCtx extends Nav { openFonts(): void; openAbout(): void }

const section = (title: string, ...kids: (Node | null)[]) => h('section', { class: 'group' }, h('h2', null, title), ...kids);
const row = (ic: string, label: string, note: string | Node | null, onClick: () => void) =>
  h('button', { type: 'button', class: 'row', on: { click: onClick } },
    icon(ic), h('span', { class: 'row-text' }, h('span', null, label), note ? h('small', null, note) : null), icon('chev-end', 16));

function screen(host: HTMLElement, name: string, title: string, back: (() => void) | null, ...body: (Node | null)[]) {
  host.dataset.screen = name;
  host.replaceChildren(h('div', { class: 'screen screen-page' },
    h('header', { class: 'screen-head' }, back ? btn({ icon: 'back', title: t('Back'), kind: 'ghost', onClick: back }) : null, h('h1', null, title)),
    h('div', { class: 'screen-scroll' }, h('div', { class: 'page' }, ...body))));
}

async function exportBackup() {
  const b = busy(t('Preparing backup'));
  let bytes: Uint8Array;
  try { bytes = await store.exportBackup(); } finally { b.done(); }
  if (await platform.save(`axialcad-backup-${today()}.axbackup`, 'application/octet-stream', bytes)) {
    toast(t('Backup exported. Keep a copy somewhere other than this device.'));
  }
}

async function importBackup(nav: Nav) {
  const [f] = await platform.pick('', false);
  if (f) await restoreBackup(f.bytes, f.name, nav);
}

async function leave() {
  if (!await confirmBox({ title: t('Sign out'), body: t('Your drawings stay on this device, and anyone who signs in here can open them. Signing in again needs the internet.'), ok: t('Sign out') })) return;
  signOut();
  location.reload();
}

export async function renderSettings(host: HTMLElement, nav: SettingsCtx): Promise<void> {
  const files = await store.list();
  const used = files.reduce((s, f) => s + f.size, 0);
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  const persisted = platform.native ? true : await navigator.storage?.persisted?.().catch(() => false);
  const fonts = await store.fonts();
  const who = CONFIG && await current(CONFIG);

  const stat = (k: string, v: Node) => [h('dt', null, k), h('dd', null, v)];
  screen(host, 'settings', t('Settings'), null,
    section(t('Appearance'),
      h('div', { class: 'setting' }, h('span', { class: 'field-label' }, t('Library theme')),
        segmented([{ id: 'system', label: t('System') }, { id: 'light', label: t('Light'), icon: 'sun' }, { id: 'dark', label: t('Dark'), icon: 'moon' }], theme(), setTheme),
        h('small', { class: 'field-hint' }, t('The drawing editor always uses the midnight canvas.'))),
      h('div', { class: 'setting' }, h('span', { class: 'field-label' }, t('Language')),
        segmented<Lang>([{ id: 'en', label: 'English' }, { id: 'ar', label: 'العربية' }, { id: 'ckb', label: 'کوردی' }], lang(), setLang))),
    who ? section(t('Account'),
      h('dl', { class: 'details' }, h('dt', null, t('Signed in as')), h('dd', null, who.name ? h('bdi', null, who.name) : null, who.name ? h('br') : null, ltr(who.email))),
      row('lock', t('Sign out'), null, guard(leave))) : null,
    section(t('Backup'),
      h('p', { class: 'note' }, t('There is no cloud. Your work exists only on this device. To move it to another device, or to keep it safe, export a backup file and import it there.')),
      row('download', t('Export backup'), t('All files, edits, versions, annotations and fonts'), guard(exportBackup)),
      row('upload', t('Import backup'), t('Adds to what is here. Nothing is overwritten.'), guard(() => importBackup(nav)))),
    section(t('Fonts'), row('fonts', t('Manage fonts'), t('Fonts added: {n}', { n: fonts.length }), () => nav.openFonts())),
    section(t('Storage'),
      h('dl', { class: 'details' },
        ...stat(t('Opened files'), ltr(fmtSize(used))),
        ...(est?.usage !== undefined ? stat(t('Total used by AxialCad'), ltr(fmtSize(est.usage))) : []),
        ...(est?.quota ? stat(t('Available to AxialCad'), ltr(fmtSize(Math.max(0, est.quota - (est.usage ?? 0))))) : [])),
      platform.native ? null : h('p', { class: 'note' }, persisted
        ? t('The browser will not delete your files to free space. Clearing this site’s data still removes them.')
        : t('The browser may delete stored files if the device runs low on space. Install the app and export backups regularly.'))),
    section(t('About'), row('info-c', t('About AxialCad'), ltr(__VERSION__), () => nav.openAbout())));
}

export async function renderFonts(host: HTMLElement, nav: Nav): Promise<void> {
  const fonts = (await store.fonts()).sort((a, b) => a.name.localeCompare(b.name));
  screen(host, 'fonts', t('Fonts'), () => nav.back(),
    h('p', { class: 'note' }, t('Add the TTF or OTF fonts your drawings use. SHX fonts are not supported.')),
    btn({ icon: 'plus', label: t('Add fonts'), kind: 'primary', onClick: guard(async () => { const n = await addFonts(); if (n) { toast(t('Fonts added: {n}', { n })); nav.refresh(); } }) }),
    fonts.length ? h('ul', { class: 'font-list' }, ...fonts.map(f => h('li', null,
      h('span', { class: 'row-text' },
        h('bdi', { class: 'ellipsis' }, f.name),
        h('small', null, ltr(fmtSize(f.size))),
        h('span', { class: 'font-sample', style: { fontFamily: `"${familyOf(f.name).replace(/["\\]/g, '')}"` }, dir: 'auto' }, 'AaBb 123 Ø ± · مخطط · نەخشە')),
      btn({
        icon: 'trash', title: t('Remove {name}', { name: f.name }), kind: 'ghost', onClick: guard(async () => {
          if (!await confirmBox({ title: t('Remove font'), body: t('Remove {name}? Drawings that use it will show a substitute font.', { name: f.name }), ok: t('Remove font'), danger: true })) return;
          await removeFont(f.name);
          nav.refresh();
        }),
      }))))
      : h('div', { class: 'empty' }, icon('fonts', 40), h('h2', null, t('No fonts added')), h('p', null, t('Drawings use the device fonts until you add your own.'))));
}

async function showLicenses() {
  const pre = h('pre', { class: 'licenses', dir: 'ltr', tabindex: '0' }, t('Loading'));
  sheet({ title: t('Open-source licenses'), body: pre, wide: true });
  try {
    const r = await fetch('./licenses.txt');
    if (!r.ok) throw new Error(String(r.status));
    pre.textContent = await r.text();
  } catch { pre.textContent = t('The license list could not be loaded. Reinstall the app to restore it.'); }
}

export function renderAbout(host: HTMLElement, nav: Nav): void {
  screen(host, 'about', t('About AxialCad'), () => nav.back(),
    h('p', null, t('AxialCad views, annotates, measures and edits DWG and DXF drawings and converts 3D models on your device. It works offline, and your drawings never leave the device unless you share them.')),
    h('dl', { class: 'details' }, h('dt', null, t('Version')), h('dd', null, ltr(__VERSION__)), h('dt', null, t('Publisher')), h('dd', null, ltr('Axialume Studio'))),
    h('p', { class: 'note' }, t('DWG is a format of Autodesk, Inc. AxialCad is not made or endorsed by Autodesk. Keep your original files and check exported drawings before relying on them.')),
    row('file', t('Open-source licenses'), null, guard(showLicenses)));
}
