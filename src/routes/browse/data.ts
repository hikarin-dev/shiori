// What the Browse page reads, and its addresses. Every answer is the engine's (app/js/browse.js), read
// through the app's query cache: a view come back to (Back, a reload of an answer the engine still keeps) is
// drawn from what was read, in its first frame, with no placeholders seen again. Answers stay five minutes,
// as the engine keeps a list's or a search's; nothing is retried here (the engine retries what it should).
//
// The page's state is its address, one of:
//   browse                         the search box and a row per source (showing the list chosen for it)
//   browse?q=…                     a search of every source that searches
//   browse?source=…&list=…         one list, as a grid that loads its next parts
//   browse?source=…&list=…&q=…     a search of that source alone, as a grid the same (the list the one it returns to)
//     …&f.<id>=…&sort=…            that search with the source's filters (a many-of's each its own f.<id>) and an order
//                                  of its search chosen; with no q, the list with its own filters, or, with any
//                                  the list hasn't, a filtered browse (its search of nothing): whereOf
//     …&page=n                     either grid's page n, where the grid is in pages (none: its first)
//   browse?source=…&item=…         an item: its title, cover, tags and chapters
// (a source's id, a list's kind and an item's ref are the engine's, opaque here, encoded in the address; an item's
// address takes the item's own ref, in place, where the engine answers another than it was asked by: ./item.tsx).
import { useSyncExternalStore } from 'react';
import { useInfiniteQuery, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as api from '@lib/api.js';
import * as browse from '@lib/browse.js';
import type { Translate } from '@/lib/i18n';
import { versionView, type MemberFields } from '@/lib/versions';

// A filter (of the search, `on` 'search', or of the lists `on` names) and the search's order as the source declares
// them (app/js/browse.js filtersOf and sortsOf); a name null, the page's own word for it (./filters.tsx).
export type Way = 'all' | 'any';
type Option = { id: string; name: string | null; hint?: string };
export type Filter = { id: string; name: string | null; kind: 'one' | 'many' | 'toggle' | 'text' | 'number' | 'date' | 'range' | 'words' | 'tags'; on: string[];
  options?: Option[]; default: string | string[] | boolean | null; look?: 'segments' | 'search'; columns?: number; of?: 'number' | 'year' | 'date'; min?: number; max?: number;
  groups?: { id: string; name: string | null; options: Option[] }[]; exclude?: boolean; match?: Way[]; matchOut?: Way[] };
// (`detailsApart`: its lists' and searches' details come by an ask of their own: usePartDetails. `tags`: the kinds of tag
// its search takes, in the library's types: app/js/browse.js tagsOf. `languages`: its series may be in several, each a version.)
export type Source = { id: string; name: string; lists: { id: string; name: string | null }[]; search: boolean; signIn: boolean;
  filters: Filter[]; layout?: string[][]; sorts: { id: string; name: string | null }[]; tags: string[]; detailsApart?: boolean | 'each'; languages?: boolean; legacy?: boolean };
// `details`: what an answer says of an item beyond its title (app/js/sources/README.md), in the library's terms: its
// page count, its tags, its title in Japanese, when it was posted (Unix seconds). A list's or a search's shown on a
// grid; an item's on its view, as the overview shows a gallery's.
export type Tagged = { type: string; name: string };
export type Details = { numPages?: number; numChapters?: number; tags?: Tagged[]; japanese?: string; posted?: number };
export type Entry = { ref: string; title: string; cover?: string | null; details?: Details };
export type Part = { items: Entry[]; next: unknown };
export type Chapter = { ref: string; title: string; locked?: boolean; length?: number; thumbs?: boolean } & MemberFields;
// `thumbs`: the source gives its pages' thumbnails (a single work's, or a chapter's: thumbs(ref, next)).
export type Item = { ref: string; title: string; cover?: string | null; tags?: string[]; details?: Details; length?: number; thumbs?: boolean;
  direction?: string; chapters?: Chapter[]; languages?: string[]; language?: string; others?: Other[] };
// Another version of a single work, a work of its own at the source.
export type Other = { ref: string; title?: string; language?: string };
// A page's thumbnail: its picture (a cover's value), or the part of a larger one (a sheet of several) it is.
export type Thumb = { page: number; picture: string | { picture: string; x: number; y: number; w: number; h: number } };

// The engine's calls as its contract gives them (app/js/sources/README.md; browse.js, a plain module, says no types).
export const engine = browse as unknown as {
  listed(): Source[];
  watch(cb: () => void): () => void;
  list(id: string, kind: string, next?: unknown, details?: boolean | string, how?: How): Promise<Part>;
  search(id: string, query: string, next?: unknown, details?: boolean | string, how?: How): Promise<Part>;
  refresh(id: string | null): Promise<void>;
  item(id: string, ref: string, how?: { language?: string }): Promise<Item>;
  shortId(source: string, ref: string): string;
  thumbs(id: string, ref: string, next?: unknown): Promise<{ items: Thumb[]; next: unknown }>;
  cover(id: string, value: string): Promise<{ bytes: ArrayBuffer; type: string }>;
  link(id: string, ref: string): Promise<string | null>;
  reads(address: string): Promise<{ source: string; ref: string } | null>;
};

// The id a card shows for an item, as the library's card shows a gallery's: its source's own short one for its ref
// (the engine's shortId: a built-in source's; a helper's ref is its site's short id already, shown as it is).
export const idOf = (source: string, entry: Entry) => engine.shortId(source, entry.ref);

// The filters and order a source's search is asked with: filters' values by id (each as the address has it, a list of
// strings), and the order's id. Empty where none is chosen.
export type How = { filters?: Record<string, string[]>; sort?: string };
export const choosing = (how?: How) => !!how && (Object.keys(how.filters ?? {}).length > 0 || !!how.sort);

// Where a list's grid's filters apply: the source's search while the grid has words, where its list has no filters of
// its own, or where one chosen is the search's and not the list's (a filtered browse: the search of nothing); else that
// list.
const sourceOf = (id: string) => sources().find((s) => s.id === id);
const applying = (source: string, where: string) => (sourceOf(source)?.filters ?? []).filter((f) => f.on.includes(where));
export function whereOf(source: string, list: string, q?: string, how?: How): string {
  const beyond = applying(source, 'search').some((f) => how?.filters?.[f.id] && !f.on.includes(list));
  return q || beyond || !applying(source, list).length ? 'search' : list;
}
// The filters a grid offers: those that apply there, and on a list the search's others too, so none is hidden for the
// list having some; but where the list has one the search hasn't, its own alone, as the two can't be chosen together.
export function offered(source: string, list: string, q?: string): Filter[] {
  const where = whereOf(source, list, q), here = applying(source, where);
  return here.every((f) => f.on.includes('search')) ? applying(source, 'search') : here;
}
// Whether the grid is the source's search: its words, or filters or an order chosen that are the search's.
export const isSearch = (source: string, list: string, q?: string, how?: How) => !!q || (choosing(how) && whereOf(source, list, q, how) === 'search');
// What stays of `how` where it is taken (`where`, as whereOf says): the filters that apply there, the order where that
// is the search; undefined where nothing does.
export function kept(source: string, where: string, how?: How): How | undefined {
  const filters = applying(source, where);
  const values = Object.entries(how?.filters ?? {}).filter(([id]) => filters.some((f) => f.id === id));
  const out: How = { ...(values.length ? { filters: Object.fromEntries(values) } : {}), ...(how?.sort && where === 'search' ? { sort: how.sort } : {}) };
  return choosing(out) ? out : undefined;
}

export type View =
  | { kind: 'front' }
  | { kind: 'search'; q: string }
  | { kind: 'list'; source: string; list: string; q?: string; how?: How; page?: number }
  | { kind: 'item'; source: string; ref: string };

export function viewOf(search: string): View {
  const query = new URLSearchParams(search);
  const source = query.get('source'), list = query.get('list'), ref = query.get('item'), q = query.get('q')?.trim();
  const page = Math.trunc(Number(query.get('page')));
  if (source && ref != null) return { kind: 'item', source, ref };
  if (source && list) {
    const filters: Record<string, string[]> = {};
    for (const [key, value] of query) if (key.startsWith('f.') && key.length > 2) (filters[key.slice(2)] ??= []).push(value);
    const how: How = { ...(Object.keys(filters).length ? { filters } : {}), ...(query.get('sort') ? { sort: query.get('sort')! } : {}) };
    return { kind: 'list', source, list, ...(q ? { q } : {}), ...(choosing(how) ? { how } : {}), ...(page > 1 ? { page } : {}) };
  }
  if (q) return { kind: 'search', q };
  return { kind: 'front' };
}

// A view's address, from the site's root.
export function addressOf(view: View): string {
  const query: [string, string][] | null = view.kind === 'search' ? [['q', view.q]]
    : view.kind === 'list' ? [['source', view.source], ['list', view.list], ...(view.q ? [['q', view.q]] as [string, string][] : []),
      ...Object.entries(view.how?.filters ?? {}).flatMap(([id, values]) => values.map((v) => [`f.${id}`, v] as [string, string])),
      ...(view.how?.sort ? [['sort', view.how.sort]] as [string, string][] : []),
      ...(view.page && view.page > 1 ? [['page', String(view.page)]] as [string, string][] : [])]
    : view.kind === 'item' ? [['source', view.source], ['item', view.ref]]
    : null;
  return query ? `browse?${new URLSearchParams(query)}` : 'browse';
}

// Every source the page lists (the app's own, then a helper's: the engine's listed()); a view drawn with
// useSourcesSeen is drawn again whenever they change (a helper's word coming in, or another).
export const sources = (): Source[] => engine.listed();
export const useSourcesSeen = () => useSyncExternalStore(engine.watch, () => JSON.stringify(sources()));
// (Not an installed source: src/components/legacy-tag.tsx.)
export const isLegacy = (id: string) => !!sources().find((s) => s.id === id)?.legacy;
export const sourceName = (id: string) => sources().find((s) => s.id === id)?.name ?? '';

// Where a source is gone to: its grid at the list chosen for it, searching for `q` where it searches.
export const sourceAddress = (source: Source, q?: string | null) =>
  addressOf({ kind: 'list', source: source.id, list: chosenList(source), ...(q && source.search ? { q } : {}) });

// The search box's keys for the kinds of tag `of` take (app/js/search-field.js: `female` for tag:female), each once.
export const tagKeys = (of: Source[]) => [...new Set(of.flatMap((s) => s.tags.map((type) => type.replace(/^tag:/, ''))))];
// Where a search of `q` in source `id` alone goes: its search's grid (the list chosen for it, which the grid returns
// to), or, a source with no list, the search of every source.
export function searchIn(id: string, q: string): View {
  const source = sourceOf(id);
  return source?.lists.length ? { kind: 'list', source: id, list: chosenList(source), q } : { kind: 'search', q };
}

// A source's list's name: the one the source gives it, else the page's own word for its kind (kindName).
export function listName(t: Translate, source: string, kind: string) {
  const given = sources().find((s) => s.id === source)?.lists.find((l) => l.id === kind)?.name;
  return given || kindName(t, kind);
}
// The page's own word for a kind of list or order ('popular', 'latest', …), else the kind itself.
export function kindName(t: Translate, kind: string) {
  const key = `browse.list.${kind}`, said = t(key);
  return said !== key ? said : kind.charAt(0).toUpperCase() + kind.slice(1);
}

// The list chosen for each source's row on the front (its id by the source's), kept in this browser across visits.
const CHOSEN_KEY = 'shiori-browse-lists';
const chosenAll = (): Record<string, string> => {
  try { return JSON.parse(localStorage.getItem(CHOSEN_KEY) || '{}') ?? {}; } catch { return {}; }
};
export const chosenList = (source: Source) => {
  const kept = chosenAll()[source.id];
  return source.lists.some((l) => l.id === kept) ? kept : source.lists[0]?.id ?? '';
};
export const chooseList = (source: string, list: string) => {
  try { localStorage.setItem(CHOSEN_KEY, JSON.stringify({ ...chosenAll(), [source]: list })); } catch { /* not kept */ }
};

// The line a failure shows, by the engine's code; and whether trying again may help.
const CODES = ['unavailable', 'throttled', 'not-found', 'sign-in', 'check', 'changed'];
export const codeOf = (error: unknown) => {
  const code = (error as { code?: string } | null)?.code ?? '';
  return CODES.includes(code) ? code : 'changed';
};
export const failureLine = (t: Translate, error: unknown) => t(`browse.err.${codeOf(error)}`);
export const retries = (error: unknown) => ['unavailable', 'throttled'].includes(codeOf(error));

const KEPT = 5 * 60_000;

// The lists and searches of source `source` (none: of every one) asked for anew, not answered from what was kept: the
// ones showing start over, from their first part.
const LISTS = ['list', 'all', 'found', 'details', 'search'];
export async function askAgain(client: QueryClient, source?: string) {
  await engine.refresh(source ?? null);
  await client.resetQueries({ predicate: ({ queryKey: [of, kind, id] }) => of === 'browse' && LISTS.includes(kind as string) && (!source || id === source) });
}

// A list's first part (a row of the front page).
export const useListPart = (source: string, list: string, enabled = true) =>
  useQuery<Part>({ queryKey: ['browse', 'list', source, list], queryFn: () => engine.list(source, list), staleTime: KEPT, gcTime: KEPT, enabled });

// A grid's part (See all): the source's list, or its search (isSearch: with `q`, or filters or an order of the search
// chosen in `how`, of nothing where there is no `q`); `details`: asked told that its items' details show, or for
// one card's, by its ref.
const partOf = (source: string, list: string, q: string | undefined, how: How | undefined, next: unknown, details: boolean | string) =>
  (isSearch(source, list, q, how) ? engine.search(source, q ?? '', next, details, how) : engine.list(source, list, next, details, how));
const partKey = (source: string, list: string, q?: string, how?: How) =>
  [...(isSearch(source, list, q, how) ? ['found', source, q ?? ''] : ['all', source, list]), ...(choosing(how) ? [how] : [])];

// A whole list, part after part (See all): its first part is the one the engine already keeps for the row (a search's,
// the one a search of every source showed). Its cards wait for nothing but this: a built-in source's answer carries
// its details; a helper's come apart (usePartDetails).
export const useListAll = (source: string, list: string, q?: string, how?: How) =>
  useInfiniteQuery({
    queryKey: ['browse', ...partKey(source, list, q, how)],
    queryFn: ({ pageParam }) => partOf(source, list, q, how, pageParam, false),
    initialPageParam: null as unknown,
    getNextPageParam: (last: Part) => last.next ?? undefined,
    staleTime: KEPT, gcTime: KEPT,
  });

// `ask` once fewer than FEW of source `source`'s are under way, in the order asked; never where `signal` has said by then
// that nothing waits for it any more.
const FEW = 3;
const lines = new Map<string, { busy: number; waiting: (() => void)[] }>();
async function inTurn<T>(source: string, signal: AbortSignal, ask: () => Promise<T>): Promise<T> {
  const line = lines.get(source) ?? { busy: 0, waiting: [] };
  lines.set(source, line);
  if (line.busy >= FEW) await new Promise<void>((go) => { line.waiting.push(go); });
  else line.busy++;
  // (One that ends hands its place to the next; so does one no longer wanted, at once.)
  try { signal.throwIfAborted(); return await ask(); } finally { const next = line.waiting.shift(); if (next) next(); else line.busy--; }
}

// The details of a grid's parts read so far (`cursors`: each part's, useListAll's pageParams), where the source's
// come apart from its cards (Source.detailsApart): each part asked again, told its details show, and what comes kept
// by item. `of(entry)`: the entry with its details, once they are in, added to those its card's answer already
// carried (a source may give the ones it has for nothing there: a chapter count); `pending`: some are still to come.
// One that fails leaves its part's cards as they are.
// Where a card's cost the source a request each ('each'), they are asked for a card at a time, in the cards' order, and
// each shows as it comes: a few under way at once (the source's own pace spaces them), the rest waiting here, so those of
// a grid that has been left are never asked for.
export const usePartDetails = (source: string, list: string, q: string | undefined, how: How | undefined, cursors: unknown[], parts: Part[]) => {
  const apart = sources().find((s) => s.id === source)?.detailsApart ?? false;
  const wanted: { cursor: unknown; ref?: string }[] = apart === 'each' ? parts.flatMap((part, i) => part.items.map(({ ref }) => ({ cursor: cursors[i], ref })))
    : apart ? cursors.map((cursor) => ({ cursor })) : [];
  const answers = useQueries({
    queries: wanted.map(({ cursor, ref }) => ({
      queryKey: ['browse', 'details', ...partKey(source, list, q, how), cursor, ...(ref != null ? [ref] : [])],
      queryFn: ({ signal }: { signal: AbortSignal }) => (ref == null ? partOf(source, list, q, how, cursor, true)
        : inTurn(source, signal, () => partOf(source, list, q, how, cursor, ref))),
      staleTime: KEPT, gcTime: KEPT,
    })),
  });
  const known = new Map<string, Details>();
  for (const a of answers) for (const item of a.data?.items ?? []) if (item.details) known.set(item.ref, item.details);
  return { apart: !!apart, pending: answers.some((a) => a.isPending), of: (entry: Entry): Entry => (!known.has(entry.ref) ? entry : { ...entry, details: { ...entry.details, ...known.get(entry.ref) } }) };
};

// The first part of every searching source's answer to `q`, each as it comes.
export const useSearches = (q: string) => {
  const searching = sources().filter((s) => s.search);
  const answers = useQueries({
    queries: searching.map((s) => ({
      queryKey: ['browse', 'search', s.id, q], queryFn: () => engine.search(s.id, q), staleTime: KEPT, gcTime: KEPT,
    })),
  });
  return searching.map((source, i) => ({ source, answer: answers[i] }));
};

// An item; answered under another ref (its own), kept under that one too, so its view at that address asks nothing.
// Its query, for useItem and for one read at a press (a grid card's Download: ./download.ts).
export const itemQuery = (client: QueryClient, source: string, ref: string) => ({
  queryKey: ['browse', 'item', source, ref],
  queryFn: async (): Promise<Item> => {
    const item = await engine.item(source, ref);
    if (item.ref !== ref) client.setQueryData(['browse', 'item', source, item.ref], item);
    return item;
  },
  staleTime: KEPT, gcTime: KEPT,
});
export const useItem = (source: string, ref: string) => useQuery<Item>(itemQuery(useQueryClient(), source, ref));

// A series' versions, the one of them shown (`choice`, a key; none: the first) and its chapters (@/lib/versions). The
// source's other languages are listed empty until asked for (loadLanguage).
export function versionOf(item: Item, choice: string | null = null) {
  const members = (item.chapters ?? []).map((c) => ({ ...c, id: c.ref }));
  return versionView(members, (item.languages ?? []).map((language) => ({ language })), choice);
}
// The version picked of an item, kept as long as what was read of it: Back finds it as it was left.
const choiceKey = (source: string, ref: string) => ['browse', 'version', source, ref];
export function useVersion(source: string, ref: string) {
  const client = useQueryClient();
  const { data } = useQuery<string | null>({ queryKey: choiceKey(source, ref), queryFn: () => null, staleTime: Infinity, gcTime: KEPT });
  return [data ?? null, (key: string) => { client.setQueryData(choiceKey(source, ref), key); }] as const;
}
export const chosenVersion = (client: QueryClient, source: string, ref: string) => client.getQueryData<string | null>(choiceKey(source, ref)) ?? null;
// The item with its chapters in `language` read too, into what its view and its card's Download read.
export async function loadLanguage(client: QueryClient, source: string, ref: string, language: string) {
  const { joinedItem } = await import('@lib/browse-series.js') as unknown as { joinedItem(item: Item, more: Item): Item };
  const more = await engine.item(source, ref, { language });
  return client.setQueryData<Item>(itemQuery(client, source, ref).queryKey, (was) => (was ? joinedItem(was, more) : was));
}

// The address of an item's own page at its source (engine.link), or null where the source gives none; asked while
// `on` (a grid card's id: once the card nears the window).
export const useLink = (source: string, ref: string | undefined, on = true) =>
  useQuery<string | null>({
    queryKey: ['browse', 'link', source, ref],
    queryFn: () => engine.link(source, ref!).catch(() => null),
    enabled: !!ref && on, staleTime: KEPT, gcTime: KEPT,
  });

// Which of a source's refs the library already has a gallery for (its own, or a temporary one: `temp`), whether it
// holds any page (`pages`: a series' empty chapters are the library's with none) and every page (`whole`): the library's answer, read again whenever a view shows it and on any change of the
// library (./recent.tsx useLibraryChanges).
export type Held = { ref: string; gid: string; temp: boolean; pages: boolean; whole: boolean; translated: boolean };
type Shown = { numPages?: number; count?: number; translated?: boolean } | null;
const library = api as unknown as { galleries: {
  findSource(refs: string[], source: string): Promise<Omit<Held, 'pages' | 'whole' | 'translated'>[]>; byIds(gids: string[]): Promise<Shown[]>;
} };
// (`heldOf`: the same answer read once, at a press: a grid card's Download.)
export const heldOf = async (source: string, refs: string[]) => {
  if (!refs.length) return new Map<string, Held>();
  const found = await library.galleries.findSource(refs, source);
  const shown = await library.galleries.byIds(found.map((h) => h.gid));
  return new Map<string, Held>(found.map((h, i) => [h.ref, { ...h, translated: !!shown[i]?.translated, pages: (shown[i]?.count ?? 0) > 0, whole: (shown[i]?.numPages ?? 0) > 0 && (shown[i]?.count ?? 0) >= shown[i]!.numPages! }]));
};
export const useHeld = (source: string, refs: string[] | null) =>
  useQuery<Map<string, Held>>({ queryKey: ['browse', 'held', source, refs], queryFn: () => heldOf(source, refs!), enabled: !!refs?.length, staleTime: 0 });
// Whether the library lacks an item or a chapter: holds none of it as its own, or not every page.
export const lacks = (held: Map<string, Held> | undefined, ref: string) => { const h = held?.get(ref); return !h || h.temp || !h.whole; };
