// Where a list's grid is, said twice and chosen the same way from either: in the header, after the page menu, as
// "/ source ▾ / list ▾" (Trail), and above the cards, after the back arrow, as the front rows' Selects (Heading).
// The source's menu lists every source the front lists (its icon and name) and goes to that source's grid at the list
// kept for its row (data.ts chosenList), else its first; the list's goes to that list and keeps it for the row. A
// source with one list names it, with no menu. Each choice is a new entry in the history, as See all is. A search of the
// source (`q`, or its search's filters or order chosen: `how`, ./filters.tsx; data.ts isSearch) is the list's menu's
// first choice, chosen (named by its words, else as filtered); the source's menu keeps the words, at a source that
// searches (else that source's list), its filters and order dropped; a list chosen goes back to the list, keeping the
// filters chosen that apply to that list (its own: data.ts kept). Above the cards, after them, the source's search's
// order while it is a search, and its Filters (./filters.tsx).
import { useNavigate } from 'react-router';
import { Select, type SelectOption } from '@/components/ui/select';
import type { Translate } from '@/lib/i18n';
import { goTo } from '@/lib/links';
import { addressOf, chooseList, chosenList, isSearch, kept, listName, sourceName, sources, type How } from './data';
import { FiltersButton, SortPick } from './filters';
import { SourceIcon } from './parts';

type Place = { sources: SelectOption[]; lists: SelectOption[]; listed: string; value: string; toSource: (id: string) => void; toList: (id: string) => void };
// The list menu's search (no list's id). The list menus are new ones for each source and as the search comes and goes
// (`key`): a menu whose options shift under its choice takes the option now at its place for a choice of the person's.
const FOUND = 'browse:found';

// The one model of both: what each menu lists and where each choice goes.
function usePlace(t: Translate, source: string, list: string, q?: string, how?: How): Place {
  const navigate = useNavigate();
  const listing = sources().filter((s) => s.lists.length);
  const own = listing.find((s) => s.id === source);
  const searching = isSearch(source, list, q, how);
  const found = q ? t('browse.found', { q }) : searching ? t('browse.filtered') : '';
  return {
    sources: listing.map((s) => ({ value: s.id, label: s.name, icon: <SourceIcon source={s.id} /> })),
    lists: [...(searching ? [{ value: FOUND, label: found }] : []), ...(own?.lists ?? []).map((l) => ({ value: l.id, label: listName(t, source, l.id) }))],
    listed: searching ? found : listName(t, source, list),
    value: searching ? FOUND : list,
    toSource: (id) => {
      const to = listing.find((s) => s.id === id);
      if (to && id !== source) goTo(navigate, addressOf({ kind: 'list', source: id, list: chosenList(to), ...(q && to.search ? { q } : {}) }));
    },
    toList: (id) => {
      if (id === FOUND || (id === list && !searching)) return;
      chooseList(source, id);
      const stays = kept(source, id, how);
      goTo(navigate, addressOf({ kind: 'list', source, list: id, ...(stays ? { how: stays } : {}) }));
    },
  };
}

// The header's: the page menu's look (a ghost Select at its size), each after a "/" of its own.
export function Trail({ t, source, list, q, how }: { t: Translate; source: string; list: string; q?: string; how?: How }) {
  const place = usePlace(t, source, list, q, how);
  return (
    <span className="header-trail">
      <span className="brand-sep">/</span>
      <Select variant="ghost" id="browseSourceNav" className="trail-menu" aria-label={t('browse.source')} options={place.sources} value={source} onValueChange={place.toSource} />
      <span className="brand-sep">/</span>
      {place.lists.length > 1
        ? <Select key={`${source}:${place.value === FOUND}`} variant="ghost" id="browseListNav" className="trail-menu" aria-label={t('browse.list')} options={place.lists} value={place.value} onValueChange={place.toList} />
        : <span className="trail-text" id="browseListNav">{place.listed}</span>}
    </span>
  );
}

// Above the cards: the library's toolbar's Selects (its sort's size), the source's with its icon; the view's name for
// a reader of the page in its heading.
export function Heading({ t, source, list, q, how }: { t: Translate; source: string; list: string; q?: string; how?: How }) {
  const place = usePlace(t, source, list, q, how);
  return (
    <>
      <h1 className="sr-only">{`${sourceName(source)} · ${place.listed}`}</h1>
      <Select variant="toolbar" size="toolbar" width="content" className="browse-place-pick browse-source-pick" id="browseSourcePick" aria-label={t('browse.source')}
        options={place.sources} value={source} onValueChange={place.toSource} />
      {place.lists.length > 1
        ? <Select key={`${source}:${place.value === FOUND}`} variant="toolbar" size="toolbar" className="browse-place-pick" id="browseListPick" aria-label={t('browse.list')}
          options={place.lists} value={place.value} onValueChange={place.toList} />
        : <span className="browse-row-sub browse-place-text">{place.listed}</span>}
      <span className="browse-heading-tools">
        {isSearch(source, list, q, how) && <SortPick t={t} place={{ source, list, q, how }} />}
        <FiltersButton t={t} place={{ source, list, q, how }} />
      </span>
    </>
  );
}
