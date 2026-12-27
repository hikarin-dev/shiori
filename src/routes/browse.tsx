// browse.tsx — the Browse page (/browse): the sources the app can read (app/js/browse.js), looked through
// without storing anything. Under the common header as "/ Browse" (its entry going to the front from anywhere
// below it), with the Settings button at the right as the other pages have it, and before it, over the cards (not an
// item), the library's Safe Mode (src/lib/safe-mode.ts; one choice for both pages; ./browse/parts.tsx SafeWords and
// browse.css: the cards' words and covers as the library's). Its state is its address
// (./browse/data.ts): the front (a row per source showing a list of it, each asking for its list only as it
// comes near the window, with See all where the list has more than the row shows), a search (a row per source that
// found something, each shown as its answer comes, in the order they came; a pasted address of a source's item opens
// that item), one list as a grid that shows more as its end comes near (the search box searching that source alone, as
// a grid the same, with the source's filters and its search's order where it has them: ./browse/filters.tsx), and an
// item (./browse/item.tsx). Back, Forward
// and a reload go between them; a card, See all and a search push an entry, an item's back arrow goes back.
//
// Laid out as the library is, each thing said once: the header holds where the page is (the page menu, then over a
// grid or an item its source's menu: ./browse/place.tsx Trail) and the search box, where the library's is; a grid
// has the library's toolbar above its cards (the list where the library's sort is, the filter button: Toolbar).
// Where nothing can be browsed (no source this window can reach, none a helper adds) it says so and nothing more;
// while a helper's first word is awaited with nothing known, it shows nothing yet.
//
// Above the front's rows, what was read from a source and not kept (./browse/recent.tsx); an item's chapters open
// in the reader (./browse/item.tsx). Opening the page asks the library once, silently, to sweep the temporary
// galleries that have expired; the front's rows wait for that and the row's first read, so nothing moves under them.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, type NavigateFunction } from 'react-router';
import { Settings } from 'lucide-react';
import * as api from '@lib/api.js';
import { browsable, watchBrowsable } from '@lib/browsable.js';
import { appendSearchToken, searchQuery } from '@lib/search-field.js';
import { HeaderSlot } from '@/components/header-slot';
import { SafeButton } from '@/components/safe-button';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchField } from '@/components/ui/search-field';
import { PageMenu } from '@/components/ui/page-menu';
import { Pagination } from '@/components/ui/pagination';
import { Select } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useGridKeys } from '@/lib/grid-keys';
import { useT, type Translate } from '@/lib/i18n';
import { useKeptSearch } from '@/lib/kept-search';
import { goTo } from '@/lib/links';
import { useSafeMode } from '@/lib/safe-mode';
import { useTitle } from '@/lib/title';
import { addressOf, askAgain, chooseList, chosenList, engine, kept, whereOf, listName, sourceAddress, sourceName, sources, tagKeys, useListAll, usePartDetails, useSourcesSeen, useListPart, useSearches, viewOf, type How, type Source, type View } from './browse/data';
import { ItemView } from './browse/item';
import { RecentRow, useLibraryChanges, useRecent } from './browse/recent';
import { Failure, Grid, Row, RUN_CARDS, SafeWords, SourceIcon, TagSearch, useNear, useRunDrag, type TagSearchOf } from './browse/parts';
import { Toolbar, Trail } from './browse/place';
import { prefs, usePref } from './browse/prefs';

// What the search box searches for (`text`, the address's being `q`): a pasted address that a source reads as one of
// its items' pages opens that item's view (the engine's reads, which asks no source anything); anything else is searched
// (a new entry), an empty box going to the front. Over a grid (`scope`: its source and the list it shows or returns to)
// that source alone, as a grid of its own, an empty box going back to the list; the filters and order chosen
// (`scope.how`) kept where they apply (./browse/data.ts kept: words, the search's; none, the list's own, else the
// search's: an empty box with them is the source's filtered browse).
type Scope = { source: string; list: string; how?: How };
// `replace`: in place of the address showing (a search typed on: ./browse.tsx SearchBox).
async function searchFor(navigate: NavigateFunction, text: string, q: string, scope?: Scope, replace = false) {
  const query = text.trim();
  if (query === q) return;
  const read = query ? await engine.reads(query) : null;
  const how = scope && kept(scope.source, whereOf(scope.source, scope.list, query, scope.how), scope.how);
  const to = addressOf(read ? { kind: 'item', source: read.source, ref: read.ref }
    : scope ? { kind: 'list', source: scope.source, list: scope.list, ...(query ? { q: query } : {}), ...(how ? { how } : {}) }
    : query ? { kind: 'search', q: query } : { kind: 'front' });
  if (replace && !read) navigate(`/${to}`, { replace: true }); else goTo(navigate, to);
}

// The search box: the library's own (SearchField: its finished filters as blocks, a list of the filters and the
// library's tags under it), in the header where the library's is (its place and size: styles/frame.css .search-wrap),
// holding what the address searches for. Its filters are the kinds of tag the searches it asks take (app/js/browse.js
// tagsOf: over a grid, its source's; else those of every source that searches); none, it takes words alone. Enter
// searches (searchFor), and so does its X, cleared. A source that doesn't search has the box, disabled, saying so.
// With Settings' "Search as you type" (browseLiveSearch) what is typed is searched once the typing rests LIVE_MS (a
// source is asked for each, at its own pace; not within a filter still being typed): the first such search is a new
// entry, those after it take its place, so Back leaves the search whole. The box keeps what is typed as it was typed.
const LIVE_MS = 400;
function SearchBox({ t, q, scope }: { t: Translate; q: string; scope?: Scope }) {
  const navigate = useNavigate();
  const own = scope && sources().find((s) => s.id === scope.source);
  const off = !!scope && !own?.search;
  const said = !scope ? t('browse.search_ph') : off ? t('browse.search_none', { source: own?.name ?? '' }) : t('browse.search_in', { source: own!.name });
  const keys = tagKeys(scope ? (own ? [own] : []) : sources().filter((s) => s.search));
  const live = usePref<boolean>('browseLiveSearch');
  // What the box holds as typed over the search `over` (the address's then, or the one it last went to by itself, `went`):
  // while the address holds that one, the box is left as it is.
  const typed = useRef<string | null>(null), over = useRef(q), went = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mine = typed.current !== null && over.current === q;
  // (Nothing typed before is searched once the page has gone elsewhere.)
  useEffect(() => () => clearTimeout(timer.current), [scope?.source, scope?.list]);
  useEffect(() => { if (over.current !== q) { clearTimeout(timer.current); typed.current = went.current = null; } }, [q]);
  const go = (text: string) => { clearTimeout(timer.current); typed.current = went.current = null; if (!off) searchFor(navigate, text, q, scope); };
  const typing = useRef((_text: string) => {});
  typing.current = (text) => {
    const next = text.trim();
    if (off || next === q) return;
    const on = went.current !== null && went.current === q;
    over.current = went.current = next;
    searchFor(navigate, text, q, scope, on);
  };
  const type = (text: string) => {
    clearTimeout(timer.current);
    if (!live) return;
    typed.current = text;
    over.current = q;
    if ((text.split('"').length - 1) % 2 === 0) timer.current = setTimeout(() => typing.current(text), LIVE_MS);
  };
  return (
    <SearchField id="browseSearch" placeholder={said} clearLabel={t('lib.clear_search')} query={mine ? typed.current! : q} keys={keys} disabled={off}
      onEnter={() => go(searchQuery())} onQueryChange={(text, how) => { if (how === 'cleared') go(''); else if (how === 'typed') type(text); }} />
  );
}

// A source's row of the front page: the list chosen for it (data.ts chosenList; a source with more than one has them in
// a menu beside its name, drawn as the header's page menu is: as wide as the list chosen, its list standing off it;
// one with one names it), its first part asked for once the row comes near the window (one
// already read is shown at once), at most RUN_CARDS of it; See all, opening that list, where it has more than that, by
// a cursor or whole. Another list chosen keeps the run's height while it loads (its stand-ins).
function SourceRow({ t, source }: { t: Translate; source: Source }) {
  const [near, setNear] = useState(false);
  const [list, setList] = useState(() => chosenList(source));
  const { data, error, refetch } = useListPart(source.id, list, near);
  const more = !!data && (data.next != null || data.items.length > RUN_CARDS);
  const pick = source.lists.length > 1 && (
    <Select variant="ghost" className="browse-row-pick" aria-label={source.name} value={list}
      options={source.lists.map((l) => ({ value: l.id, label: listName(t, source.id, l.id) }))}
      onValueChange={(v) => { chooseList(source.id, v); setList(v); }} />
  );
  return (
    <Row t={t} source={source.id} heading={source.name} sub={listName(t, source.id, list)} pick={pick || undefined} rowId={`${source.id}:${list}`}
      entries={data?.items.slice(0, RUN_CARDS) ?? null} error={error} onRetry={() => refetch()} onNear={() => setNear(true)}
      link={addressOf({ kind: 'list', source: source.id, list })} more={more ? addressOf({ kind: 'list', source: source.id, list }) : undefined} />
  );
}

// Every source at the front's top, its icon over its name: a way to its grid (the list its row shows) with no scrolling
// down to it. None for one source alone: its row is right there.
function Shortcuts({ t, listing }: { t: Translate; listing: Source[] }) {
  const kept = useKeptSearch();   // (what is typed above them and not searched)
  if (listing.length < 2) return null;
  return (
    <nav className="browse-shortcuts" aria-label={t('set.browse_sources')}>
      {listing.map((s) => (
        <a key={s.id} className="browse-shortcut" href={sourceAddress(s, kept)} draggable={false}>
          <SourceIcon source={s.id} /><span>{s.name}</span>
        </a>
      ))}
    </nav>
  );
}

function Front({ t, swept }: { t: Translate; swept: Promise<unknown> }) {
  const recent = useRecent(swept);
  if (recent.isPending) return null;
  const listing = sources().filter((s) => s.lists.length);
  return (
    <>
      <Shortcuts t={t} listing={listing} />
      <RecentRow t={t} list={recent.data ?? []} />
      {listing.map((s) => <SourceRow key={s.id} t={t} source={s} />)}
    </>
  );
}

// A search: a row for each source that found something, in the order the answers came; a source that found
// nothing or failed is left out; once all have answered and none found anything, one line says so. A row's source
// leads to its search's grid (that source searched alone), and See all too where it found more than the row shows.
function Results({ t, q }: { t: Translate; q: string }) {
  const answers = useSearches(q);
  const found = answers.filter(({ answer }) => answer.data?.items.length)
    .sort((a, b) => a.answer.dataUpdatedAt - b.answer.dataUpdatedAt);
  const waiting = answers.some(({ answer }) => answer.isPending);
  return (
    <div data-searched={q}>
      {found.map(({ source, answer }) => {
        const grid = source.lists.length ? addressOf({ kind: 'list', source: source.id, list: chosenList(source), q }) : undefined;
        const more = answer.data!.next != null || answer.data!.items.length > RUN_CARDS;
        return <Row key={source.id} t={t} source={source.id} heading={source.name} rowId={source.id} entries={answer.data!.items} link={grid} more={more ? grid : undefined} />;
      })}
      {waiting
        ? <div className="flex justify-center py-[24px]"><Spinner size="sm" /></div>
        : !found.length && <EmptyState id="browseNone">{t('browse.no_results')}</EmptyState>}
    </div>
  );
}

// Below a list's last part: asks for the next once it comes within 800px of the window's bottom. One for each
// part (keyed by the parts read), so each asks once.
function Ahead({ onNear }: { onNear: () => void }) {
  const self = useRef<HTMLDivElement>(null);
  const near = useNear(self, null, '0px 0px 800px');
  useEffect(() => { if (near) onNear(); }, [near]);   // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={self} />;
}

// One list, whole: GRID_STEP cards more each time its end comes near, of what was read, then the next part asked for
// (a list that came whole is shown in steps, asking nothing more). With `q`, the source's search for it, the same way;
// one that found nothing says so; with filters or an order chosen (`how`), that search with them (of nothing, without q).
//
// In pages (browsePerPage: N cards a page, ./browse/prefs.ts): page `page` (the address's) shows its N cards, asking for
// the parts it needs one after another and no more (a list that came whole pages with nothing asked); stand-ins hold
// its places while they come, so nothing moves. Its buttons go back and on, and to any page read so far or the next
// (none further: its cards aren't known yet); each a new entry, at the page's top. A page past the list's end is its
// last. The setting changed while the grid shows lays it out again from what was read: the page holding the first card
// of the one shown (continuous: its start).
const GRID_STEP = 60;
function Whole({ t, source, list, q, how, page = 1 }: { t: Translate; source: string; list: string; q?: string; how?: How; page?: number }) {
  const navigate = useNavigate();
  const per = usePref<string>('browsePerPage');
  const size = per === 'continuous' ? 0 : Number(per);
  const { data, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError, isPending } = useListAll(source, list, q, how);
  const [shown, setShown] = useState(GRID_STEP);
  const details = usePartDetails(source, list, q, how, data?.pageParams ?? [], data?.pages ?? []);
  const parts = data?.pages.length ?? 0;
  const entries = (data?.pages.flatMap((p) => p.items) ?? []).map(details.of);
  const held = shown < entries.length;
  // (Their lines kept in every card while some are still to come, so the ones that come move nothing.)
  const detailed = entries.some((e) => e.details) || details.pending || (details.apart && isPending);
  const whole = !!data && !hasNextPage;
  const from = size ? (page - 1) * size : 0;
  const pages = !size ? 0 : whole ? Math.max(1, Math.ceil(entries.length / size)) : Math.max(page, Math.floor(entries.length / size) + 1);
  const toPage = (to: number, replace = false) => {
    const path = `/${addressOf({ kind: 'list', source, list, q, how, page: to })}`;
    if (replace) navigate(path, { replace: true }); else { navigate(path); scrollTo({ top: 0 }); }
  };
  // The parts this page needs, one after another (none while a changed setting's page is still to be gone to).
  const laid = useRef(size);
  const relaying = laid.current !== size && page > 1;
  const needed = size > 0 && !relaying && entries.length < from + size && hasNextPage && !isFetchingNextPage && !isFetchNextPageError;
  useEffect(() => { if (needed) fetchNextPage(); }, [needed, entries.length]);   // eslint-disable-line react-hooks/exhaustive-deps
  // The library's keys: W and S scroll, the arrows and A/D turn the page (Shift: the first, or the last there is a button to).
  useGridKeys({ page, pages, continuous: !size }, (to) => toPage(to));
  useEffect(() => { if (size && whole && page > pages) toPage(pages, true); });
  useEffect(() => {
    const before = laid.current;
    laid.current = size;
    if (before !== size && page > 1) toPage(size && before ? Math.floor(((page - 1) * before) / size) + 1 : 1, true);
  }, [size]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cards = size ? entries.slice(from, from + size) : entries.slice(0, shown);
  const holding = isPending ? size || 12 : size && !whole ? size - cards.length : 0;
  return (
    <>
      <Toolbar t={t} source={source} list={list} q={q} how={how} />
      {error && !data
        ? <Failure t={t} source={source} error={error} onRetry={() => refetch()} />
        : whole && !entries.length ? <EmptyState id="browseNone">{t('browse.no_results')}</EmptyState>
        : (
          <Grid source={source} entries={cards} holding={holding} detailed={detailed}>
            {size ? (
              <div className="browse-pager">
                {isFetchNextPageError && <Failure t={t} source={source} error={error} onRetry={() => fetchNextPage()} className="justify-center" />}
                <Pagination page={page} count={pages} onPage={(n) => toPage(n)} />
              </div>
            ) : (
              <div className="browse-more">
                {isFetchingNextPage ? <div className="flex justify-center"><Spinner size="sm" /></div>
                  : error ? <Failure t={t} source={source} error={error} onRetry={() => fetchNextPage()} className="justify-center" />
                  : (held || hasNextPage) && <Ahead key={`${parts}:${shown}`} onNear={() => (held ? setShown((n) => n + GRID_STEP) : fetchNextPage())} />}
              </div>
            )}
          </Grid>
        )}
    </>
  );
}

function Shown({ t, view, swept }: { t: Translate; view: View; swept: Promise<unknown> }) {
  if (view.kind === 'item') return <ItemView t={t} source={view.source} itemRef={view.ref} />;
  if (view.kind === 'list') {
    return <Whole key={`${view.source}:${view.list}:${view.q ?? ''}:${JSON.stringify(view.how ?? {})}`} t={t} source={view.source} list={view.list} q={view.q} how={view.how} page={view.page} />;
  }
  return view.kind === 'search' ? <Results key={view.q} t={t} q={view.q} /> : <Front t={t} swept={swept} />;
}

export default function Browse() {
  useTitle('Browse');
  const t = useT();
  const navigate = useNavigate();
  const { search } = useLocation();
  const view = viewOf(search);
  const [swept] = useState(() => (api.temporary.sweep() as Promise<unknown>).catch(() => null));
  useLibraryChanges();
  const canBrowse = useSyncExternalStore(watchBrowsable, browsable);
  const seen = useSourcesSeen();
  useRunDrag();
  const { safe, toggle: toggleSafe, scrambler } = useSafeMode();
  // The search box drawn anew, empty of anything typed, and the listing asked for anew, when the name of the page or of
  // the source showing is pressed (PageMenu, ./browse/place.tsx).
  const [boxDrawn, drawBoxAgain] = useState(0);
  const client = useQueryClient();
  const again = (source?: string) => { drawBoxAgain((n) => n + 1); askAgain(client, source).catch(() => {}); };
  // Other tabs' and Settings' changes of its preferences followed while the page shows.
  useEffect(() => { prefs.start(); return () => prefs.stop(); }, []);
  // Over a grid, a card's tag of a kind its source's search takes added to the box and searched (./browse/parts.tsx
  // TagSearch), as a library card's is added to the library's: once, where the box holds it already.
  const scope = view.kind === 'list' ? { source: view.source, list: view.list, how: view.how } : undefined;
  const scoped = JSON.stringify([scope, view.kind === 'list' ? view.q ?? '' : '']);
  const tagSearch = useMemo<TagSearchOf | null>(() => {
    if (!scope) return null;
    const takes = sources().find((s) => s.id === scope.source)?.tags ?? [];
    return {
      takes: (type) => takes.includes(type),
      add: (token) => {
        if (!` ${searchQuery()} `.includes(` ${token} `)) appendSearchToken(token);
        searchFor(navigate, searchQuery(), view.kind === 'list' ? view.q ?? '' : '', scope);
      },
    };
  }, [scoped, seen]);   // eslint-disable-line react-hooks/exhaustive-deps
  const box = canBrowse && view.kind !== 'item' && <SearchBox key={boxDrawn} t={t} q={view.kind === 'front' ? '' : view.q ?? ''} scope={scope} />;
  return (
    <>
      <HeaderSlot side="left">
        <span className="brand-sep">/</span><PageMenu page="browse" away={view.kind !== 'front'} onAgain={() => again()} />
        {canBrowse && (view.kind === 'list' || view.kind === 'item') && (
          <Trail t={t} source={view.source} list={view.kind === 'list' ? view.list : undefined} q={view.kind === 'list' ? view.q : undefined}
            onAgain={() => again(view.source)} />
        )}
        {/* (The same box from the front to a grid and as a grid's address changes: one place in the header.) */}
        {box}
      </HeaderSlot>
      {/* On a phone: the search in its bar, the page's or the source's name over the page. */}
      <HeaderSlot side="search">{box}</HeaderSlot>
      <HeaderSlot side="head">{view.kind !== 'item' && <span className="phone-title">{view.kind === 'list' ? sourceName(view.source) : t('nav.browse')}</span>}</HeaderSlot>
      <HeaderSlot side="right">
        {canBrowse && view.kind !== 'item' && <SafeButton t={t} safe={safe} onSafe={toggleSafe} />}
        <Button id="settingsBtn" variant="ghost" size="icon" coarse="40" className="btn-settings" aria-label={t('nav.settings')} data-tip={t('nav.settings')}
          onClick={() => goTo(navigate, 'settings')}>
          <Settings className="size-[16px]" />
        </Button>
      </HeaderSlot>
      <main className="browse-page" data-view={view.kind} data-card-modes={safe ? 'safe' : undefined}>
        <SafeWords.Provider value={safe ? scrambler : null}>
          <TagSearch.Provider value={tagSearch}>
            {canBrowse ? <Shown t={t} view={view} swept={swept} /> : canBrowse === false && <EmptyState id="browseEmpty">{t('browse.empty')}</EmptyState>}
          </TagSearch.Provider>
        </SafeWords.Provider>
      </main>
    </>
  );
}
