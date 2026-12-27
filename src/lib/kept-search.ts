// kept-search.ts — what the search box holds, kept as the person goes from page to page: the library, Browse and a
// source each open searching for it (the page menu, the phone's list of places, the source's menu, the links to Browse
// and to the sources ask here for where they go). Each search box says what it holds as it changes (search-field.tsx),
// so opening the library with none (the logo, the site's own address) or choosing the page already showing, which
// empties its box, forgets it. Held for this window alone, and not past a load of the page.
//
// Settings → Library → Top bar → Keep search turns it off: kept under a key of its own ('0' off; anything else, nothing
// stored included, on), which backups carry (backup-core.js PORTABLE_DASH_SETTINGS).
import { useSyncExternalStore } from 'react';

const KEY = 'shiori-keep-search';
let held = '';
// (Storage may be refused: a private window. Then it is on, and a choice lasts while the page does.)
let refused = true;
const listeners = new Set<() => void>();
const tell = () => { for (const listener of [...listeners]) listener(); };

const on = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return refused; } };
function turn(next: boolean) {
  refused = next;
  try { localStorage.setItem(KEY, next ? '1' : '0'); } catch { /* not kept */ }
  tell();
}

function subscribe(listener: () => void) {
  const elsewhere = (e: StorageEvent) => { if (e.key === KEY || e.key === null) listener(); };
  listeners.add(listener);
  addEventListener('storage', elsewhere);
  return () => { listeners.delete(listener); removeEventListener('storage', elsewhere); };
}

// What a search box holds now.
export function holdSearch(query: string) {
  if (query === held) return;
  held = query;
  tell();
}

// What the last search box held; null with the setting off.
export const keptSearch = () => (on() ? held : null);
export const useKeptSearch = () => useSyncExternalStore(subscribe, keptSearch);
export const useKeepSearch = () => [useSyncExternalStore(subscribe, on), turn] as const;

// The library's or Browse's address ('' or 'browse'), searching for what is kept.
export const searching = (path: '' | 'browse', kept: string | null) => (kept ? `${path}?q=${encodeURIComponent(kept)}` : path);
