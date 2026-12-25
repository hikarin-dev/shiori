// appearance.ts — the look the person chose in Settings → Appearance: a theme, dark or light, an accent,
// the navigation bar's style, the border style, the cards' covers and where a phone's bar stands. Each is kept under a key of its own, as the header's
// pin is, and shown as html[data-<choice>] (data-theme, data-mode, data-accent, data-nav, data-border, data-cover, data-dock),
// which the stylesheet answers (src/styles/themes.css), with the tab's icon. start.js sets the same
// before the first paint (a test holds its copy to this: it reads the keys the same way); this sets
// them when a choice changes, here or in another tab.
import { useSyncExternalStore } from 'react';

// Each choice's values; the first is the one shown while nothing the app has is kept.
export const THEMES = ['classic', 'marshmallow', 'mochi'] as const;
export const MODES = ['dark', 'light'] as const;
export const ACCENTS = ['default', 'pink', 'crimson'] as const;
export const NAVS = ['full', 'floating'] as const;
export const BORDERS = ['solid', 'shadow'] as const;
export const COVERS = ['full', 'inset'] as const;
export const DOCKS = ['bottom', 'top'] as const;
export type Theme = (typeof THEMES)[number];
export type Mode = (typeof MODES)[number];
export type Accent = (typeof ACCENTS)[number];
export type Nav = (typeof NAVS)[number];
export type Border = (typeof BORDERS)[number];
export type Cover = (typeof COVERS)[number];
export type Dock = (typeof DOCKS)[number];
export type Appearance = { theme: Theme; mode: Mode; accent: Accent; nav: Nav; border: Border; cover: Cover; dock: Dock };

const CHOICES: { [C in keyof Appearance]: { key: string; values: readonly Appearance[C][] } } = {
  theme: { key: 'shiori-theme', values: THEMES },
  mode: { key: 'shiori-mode', values: MODES },
  accent: { key: 'shiori-accent', values: ACCENTS },
  nav: { key: 'shiori-nav', values: NAVS },
  border: { key: 'shiori-border', values: BORDERS },
  cover: { key: 'shiori-cover', values: COVERS },
  dock: { key: 'shiori-dock', values: DOCKS },
};
const NAMES = Object.keys(CHOICES) as (keyof Appearance)[];
const KEYS = NAMES.map((name) => CHOICES[name].key);

// The tab's icon, every theme's (index.html names it), and the colour of its tile as the file has it:
// the default accent's, which another accent takes the place of.
const ICON = 'icons/shiori-logo.svg';
const ICON_TILE = '#ed2754';

// (Storage may be refused: a private window. Then it is the first of each, and a choice lasts while the page shows.)
function read(): Appearance {
  const look: Record<string, string> = {};
  for (const name of NAMES) {
    const { key, values } = CHOICES[name];
    let kept: string | null = null;
    try { kept = localStorage.getItem(key); } catch { /* not kept */ }
    look[name] = (values as readonly string[]).includes(kept ?? '') ? kept! : values[0];
  }
  return look as Appearance;
}

// The tab's icon, its tile in the accent chosen (the file read and its tile's colour replaced by the
// stylesheet's --brand; the file as it is until then, and for the default accent, which it is in).
// The same icon is the app's own on a card that Safe Mode hides the source of (useSiteIcon).
let iconAsked = 0;
let siteIcon = ICON;
function setSiteIcon(link: Element | null, href: string) {
  link?.setAttribute('href', href);
  if (href === siteIcon) return;
  siteIcon = href;
  for (const listener of listeners) listener();
}
function showIcon({ accent }: Appearance) {
  const link = document.querySelector('link[rel="icon"]');
  const asked = ++iconAsked;
  setSiteIcon(link, ICON);
  const brand = accent === ACCENTS[0] ? '' : getComputedStyle(document.documentElement).getPropertyValue('--brand').trim();
  if (!brand) return;
  fetch(ICON).then((r) => (r.ok ? r.text() : Promise.reject(new Error('no icon')))).then((svg) => {
    if (asked === iconAsked) setSiteIcon(link, `data:image/svg+xml,${encodeURIComponent(svg.replace(ICON_TILE, brand))}`);
  }).catch(() => { /* the file's own tile stays */ });
}

const listeners = new Set<() => void>();
let current = read();
// (start.js has set the attributes; the icon in another accent is this module's.)
if (current.accent !== ACCENTS[0]) showIcon(current);
const changed = (next: Appearance) => {
  if (NAMES.every((name) => next[name] === current[name])) return;
  const accent = next.accent !== current.accent;
  current = next;
  const { dataset } = document.documentElement;
  // (Only the choices that changed are written: each one written restyles the whole page.)
  for (const name of NAMES) if (dataset[name] !== current[name]) dataset[name] = current[name];
  // (Only a new accent asks for the stylesheet's colour: that read waits for the page's styles.)
  if (accent) showIcon(current);
  for (const listener of listeners) listener();
};
// Another tab's choice is followed.
addEventListener('storage', (e) => { if (e.key === null || KEYS.includes(e.key)) changed(read()); });

export function setAppearance(next: Partial<Appearance>) {
  const now = { ...current, ...next };
  try { for (const name of NAMES) localStorage.setItem(CHOICES[name].key, now[name]); } catch { /* not kept */ }
  changed(now);
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useAppearance = () => useSyncExternalStore(subscribe, () => current);
// The tab's icon as the look chosen draws it (an address an <img> takes).
export const useSiteIcon = () => useSyncExternalStore(subscribe, () => siteIcon);
