// Library theme (light / dark / system). The editor and 3D viewer are always midnight.
export type Theme = 'system' | 'light' | 'dark';
const KEY = 'axial.theme';
const dark = matchMedia('(prefers-color-scheme: dark)');
let forced = false;

export function theme(): Theme {
  try {
    const s = localStorage.getItem(KEY);
    if (s === 'light' || s === 'dark') return s;
  } catch { /* storage blocked */ }
  return 'system';
}

export function applyTheme(): void {
  const c = theme();
  const resolved = forced || c === 'dark' || (c === 'system' && dark.matches) ? 'dark' : 'light';
  document.documentElement.dataset.theme = resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', forced ? '#0a0d18' : resolved === 'dark' ? '#121629' : '#ffffff');
  try { (window as any).AxialNative?.setBars(resolved === 'light'); } catch { /* the bars keep their color */ }
}

export function setTheme(v: Theme): void {
  try { localStorage.setItem(KEY, v); } catch { /* storage blocked */ }
  applyTheme();
}

export function forceDark(on: boolean): void {
  forced = on;
  applyTheme();
}

dark.addEventListener('change', applyTheme);
applyTheme();
