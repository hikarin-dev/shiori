// app-icons.ts — the sources' icon store (./source-icons.ts) in the app's world, as the pages that show icons make
// it (the library's cards, Browse's rows): the library's records, the helper for its sources, the engine for the
// app's own.
import * as api from '@lib/api.js';
import { builtIn, icon } from '@lib/browse.js';
import { request as helperRequest } from '@lib/ext-bridge.js';
import { siteMap } from '@lib/sites.js';
import { createIconStore } from './source-icons';

export const appIconStore = () => createIconStore({
  all: api.icons.all, get: api.icons.get, put: api.icons.put,
  request: helperRequest as never, sources: () => Object.keys(siteMap() || {}),
  builtIn, icon: icon as never,
});
