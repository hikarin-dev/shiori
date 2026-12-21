// What the library page reads, through the app's one query cache (T4, src/lib/library-query.ts): a page
// of galleries for what the page asks (its sort, its page and how many a page holds, its search, its
// filter, whether series are merged), and the header's totals.
//
// A page is read from the library as 1.3's applyFilters read it: store.getPage, the database sorting
// and paging it alone when nothing narrows it, the search's predicate otherwise; one past the end falls
// back to the last (and is kept under that page's key too, so the page that follows finds it). Its
// galleries go into the cache under their own keys (lib/gallery.ts's), where the library's change feed
// keeps each up to date, so a card is drawn from its gallery's entry: one gallery changing changes one
// entry. A gallery's entry already newer than the page's read is left as it is, and an edit the page
// made that the library did not hold when the read started is laid over what it read.
//
// Continuous reads its steps from one order instead (store.orderedIds: the ids the list shows, sorted
// in the DB by key alone, read once for what is asked and again only once the library has changed),
// each step hydrating its own window of it: a step deep in a long list reads its own galleries, not
// every one before it as a page past them does.
//
// A newer ask supersedes an older one by its key: the page shows the data of what it asks now (the
// last page shown stays while the next is read, as 1.3's grid did), whatever order reads land in.
import type { QueryClient } from '@tanstack/react-query';
import * as api from '@lib/api.js';
import * as store from '@lib/store.js';
import { LANG_NAME_TO_CODE } from '@lib/gallery-model.js';
import { SEARCH_TYPES } from '@lib/search-field.js';
import { galleryKey, readMark, withEdits } from '@/lib/library-query';
import { libraryMatch, type LibFilter, type SearchRules } from '@/lib/library-search';

export const RULES: SearchRules = { searchTypes: SEARCH_TYPES, langNameToCode: LANG_NAME_TO_CODE };

// What the page asks for. `size`: the galleries a page holds; `filter` is the filter's canonical form
// (prefs' libFilter).
export type PageAsk = { sort: string; page: number; size: number; query: string; filter: string; merge: boolean };
export type PageData = { page: number; total: number; ids: string[] };

export const PAGES = ['library-page'] as const;
export const pageKey = (ask: PageAsk) => ['library-page', ask] as const;
export const pageCount = (total: number, size: number) => Math.max(1, Math.ceil(total / size));

type Entity = { id: string | number; [field: string]: unknown };
type Match = ((g: never) => boolean) | null;
const getPage = store.getPage as unknown as (opts: { sort: string; page: number; pageSize: number; match: Match; merge: boolean }) => Promise<{ items: Entity[]; total: number }>;
const orderedIds = store.orderedIds as unknown as (opts: { sort: string; match: Match; merge: boolean }) => Promise<string[]>;
const byIds = store.byIds as unknown as (ids: string[]) => Promise<Entity[]>;
const matchOf = (ask: PageAsk) => libraryMatch(ask.query, JSON.parse(ask.filter) as LibFilter, RULES) as Match;

// The galleries read, each into its own entry (unless that entry is already newer than the read).
function keep(client: QueryClient, items: Entity[], started: number, mark: ReturnType<typeof readMark>) {
  for (const g of items) {
    const key = galleryKey(String(g.id));
    if ((client.getQueryState(key)?.dataUpdatedAt ?? 0) > started) continue;
    client.setQueryData(key, withEdits(String(g.id), g, mark), { updatedAt: started });
  }
}

export async function readPage(client: QueryClient, ask: PageAsk, ready: Promise<unknown>): Promise<PageData> {
  await ready;
  const match = matchOf(ask);
  let page = ask.page;
  for (;;) {
    const started = Date.now(), mark = readMark();
    const { items, total } = await getPage({ sort: ask.sort, page, pageSize: ask.size, match, merge: ask.merge });
    const last = pageCount(total, ask.size);
    if (page > last) { page = last; continue; }
    keep(client, items, started, mark);
    const data: PageData = { page, total, ids: items.map((g) => String(g.id)) };
    if (page !== ask.page) client.setQueryData(pageKey({ ...ask, page }), data);
    return data;
  }
}

// Continuous: a step (`page`, of `size`) read from the order of what is asked. The order is kept under
// the pages' key, so what reads the pages again reads it again too (once, for every step at once).
const orderKey = (ask: PageAsk) => ['library-page', 'order', { sort: ask.sort, query: ask.query, filter: ask.filter, merge: ask.merge }] as const;
export async function readStep(client: QueryClient, ask: PageAsk, ready: Promise<unknown>): Promise<PageData> {
  await ready;
  const ids = await client.fetchQuery({ queryKey: orderKey(ask), queryFn: () => orderedIds({ sort: ask.sort, match: matchOf(ask), merge: ask.merge }), staleTime: Infinity });
  const started = Date.now(), mark = readMark();
  const items = await byIds(ids.slice((ask.page - 1) * ask.size, ask.page * ask.size));
  keep(client, items, started, mark);
  return { page: ask.page, total: ids.length, ids: items.map((g) => String(g.id)) };
}

// The header's totals: every gallery's stats, and how many cards the library makes (a series one
// while merged, every chapter otherwise).
export type Totals = { stats: { totalImages: number; totalSize: number; totalOrig?: number; totalThumbs?: number; galleries: Record<string, { count?: number; medianPage?: unknown }> }; topLevel: number };
export const TOTALS = ['library-totals'] as const;
export const totalsKey = (merge: boolean) => ['library-totals', merge] as const;
export async function readTotals(merge: boolean): Promise<Totals> {
  const [stats, topLevel] = await Promise.all([api.galleries.stats(), api.galleries.count({ merge })]);
  return { stats: stats as Totals['stats'], topLevel: topLevel as number };
}
