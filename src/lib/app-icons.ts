// app-icons.ts — the sources' icon store (./source-icons.ts) in the app's world, as the pages that show icons take
// it (the library's cards, Browse's rows): the library's records, the helper for its sources, the engine for the
// app's own. One for the page's life, so a page shown again draws the icons it had from its first frame (a store
// made anew had none until it had read them: every card's icon came a frame late, after a placeholder).
import * as api from '@lib/api.js';
import { builtIn, icon } from '@lib/browse.js';
import { request as helperRequest } from '@lib/ext-bridge.js';
import { sourceRepositories } from '@lib/platform.js';
import { siteMap } from '@lib/sites.js';
import { createIconStore, type IconStore } from './source-icons';

let store: IconStore | null = null;
export const appIconStore = () => (store ??= createIconStore({
  all: api.icons.all, get: api.icons.get, put: api.icons.put,
  request: helperRequest as never, sources: () => Object.keys(siteMap() || {}),
  builtIn, icon: icon as never,
  offered: sourceRepositories ? (source) => sourceRepositories('icon', source) as Promise<string | null> : null,
}));
