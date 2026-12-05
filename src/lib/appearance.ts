// appearance.ts — the look the person chose in Settings → Appearance: a theme, and for a theme that has
// both, dark or light. Kept under two keys of their own, as the header's pin is, and shown as
// html[data-theme] and html[data-mode], which the stylesheet answers (src/styles/themes.css), with the
// tab's icon. start.js sets the same before the first paint (a test holds its copy to this: it reads the
// keys the same way); this sets them when the choice changes, here or in another tab.
//
// Classic is the app's first look and has no attribute: with nothing chosen, the page is as it was.
// It is dark only, so the mode kept is not shown while it is on.
//
// An accent (temporary, while the themes' brand colour is being picked): one of a few colours in place
// of a theme's own, kept under a third key and shown as html[data-accent]. The colours themselves are
// the stylesheet's (--brand, themes.css): this only names the choice, and reads the colour back for the
// one thing no stylesheet reaches, the tab's icon.
import { useSyncExternalStore } from 'react';

export const THEMES = ['classic', 'marshmallow', 'mochi'] as const;
export type Theme = (typeof THEMES)[number];
export type Mode = 'dark' | 'light';
// ('' is the theme's own.)
export const ACCENTS = ['', 'lightcoral', 'palevioletred', 'crimson', 'classic'] as const;
export type Accent = (typeof ACCENTS)[number];
export type Appearance = { theme: Theme; mode: Mode; accent: Accent };

export const THEME_KEY = 'shiori-theme';
export const MODE_KEY = 'shiori-mode';
export const ACCENT_KEY = 'shiori-accent';
// The tab's icon as index.html has it, and the themes' (one for both).
const ICON = 'icons/icon32.png';
const THEME_ICON = 'icons/theme.svg';
// The colour of its tile, as the file has it: what a chosen accent takes the place of.
const THEME_ICON_TILE = '#ff5c85';

// (Storage may be refused: a private window. Then it is Classic, and a choice lasts while the page shows.)
function read(): Appearance {
  let theme: string | null = null, mode: string | null = null, accent: string | null = null;
  try { theme = localStorage.getItem(THEME_KEY); mode = localStorage.getItem(MODE_KEY); accent = localStorage.getItem(ACCENT_KEY); } catch { /* not kept */ }
  return {
    theme: theme === 'marshmallow' || theme === 'mochi' ? theme : 'classic', mode: mode === 'light' ? 'light' : 'dark',
    accent: (ACCENTS as readonly string[]).includes(accent ?? '') ? accent as Accent : '',
  };
}

// The tab's icon: the app's own under Classic, the themes' under a theme, its tile in the accent chosen
// (the file read and its tile's colour replaced by the stylesheet's --brand; the file as it is until then).
let iconAsked = 0;
function showIcon({ theme, accent }: Appearance) {
  const link = document.querySelector('link[rel="icon"]');
  const asked = ++iconAsked;
  link?.setAttribute('href', theme === 'classic' ? ICON : THEME_ICON);
  const brand = theme !== 'classic' && accent ? getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() : '';
  if (!link || !brand) return;
  fetch(THEME_ICON).then((r) => (r.ok ? r.text() : Promise.reject(new Error('no icon')))).then((svg) => {
    if (asked === iconAsked) link.setAttribute('href', `data:image/svg+xml,${encodeURIComponent(svg.replace(THEME_ICON_TILE, brand))}`);
  }).catch(() => { /* the themes' own icon stays */ });
}

function show(look: Appearance) {
  const { theme, mode, accent } = look;
  const { dataset } = document.documentElement;
  if (theme === 'classic') { delete dataset.theme; delete dataset.mode; }
  else { dataset.theme = theme; dataset.mode = mode; }
  if (theme === 'classic' || !accent) delete dataset.accent; else dataset.accent = accent;
  showIcon(look);
}

let current = read();
// (start.js has set the attributes; the icon in a chosen accent is this module's.)
if (current.accent) showIcon(current);
const listeners = new Set<() => void>();
const changed = (next: Appearance) => {
  if (next.theme === current.theme && next.mode === current.mode && next.accent === current.accent) return;
  current = next;
  show(current);
  for (const listener of listeners) listener();
};
// Another tab's choice is followed.
addEventListener('storage', (e) => { if (e.key === THEME_KEY || e.key === MODE_KEY || e.key === ACCENT_KEY || e.key === null) changed(read()); });

export function setAppearance(next: Partial<Appearance>) {
  const now = { ...current, ...next };
  try { localStorage.setItem(THEME_KEY, now.theme); localStorage.setItem(MODE_KEY, now.mode); localStorage.setItem(ACCENT_KEY, now.accent); } catch { /* not kept */ }
  changed(now);
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useAppearance = () => useSyncExternalStore(subscribe, () => current);
