// The preferences the Browse page follows, read as the library reads its own (src/routes/library/prefs.ts): a grid's
// detailed cards show the tags as the library's cards do (the app's own language's flag left off, the category shown,
// as Settings → Library says), a grid card's quick actions show as the library's do, and a grid is in pages of so
// many cards or continuous (browsePerPage). Read before the page is first drawn; followed across tabs and Settings
// while it shows.
import { useSyncExternalStore } from 'react';
import * as platform from '@lib/platform.js';
import { SETTINGS_PREFS } from '@lib/settings-prefs.js';
import { createPrefs, type Pref } from '@/lib/prefs';

const S = SETTINGS_PREFS as unknown as Record<string, Pref>;
const TABLE: Record<string, Pref> = {
  libHideAppLangFlag: S.libHideAppLangFlag,
  libShowCategoryTag: S.libShowCategoryTag,
  libQuickActionsMode: S.libQuickActionsMode,   // a grid card's quick actions: 'hover' | 'always' | 'hidden'
  browseLiveSearch: S.browseLiveSearch,   // searched as it is typed in
  chapterOrder: S.chapterOrder,   // which way a series' chapters are listed, one choice with the overview's
  browsePerPage: S.browsePerPage,   // '25' | '50' | '75' | '100' | 'continuous'
};

export const prefs = createPrefs(platform.kv, TABLE);
await prefs.load();

export type BrowsePref = keyof typeof TABLE;
export function usePref<T>(key: BrowsePref): T {
  return useSyncExternalStore(prefs.subscribe, () => prefs.get(key)) as T;
}
