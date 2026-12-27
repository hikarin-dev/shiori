// Where the page is within Browse, each thing said once: the source in the header, after the page menu, as
// "/ source ▾" (Trail: over a list's grid and over an item), and the source's list above the cards, in the library's
// toolbar (Toolbar: the list where the library has its sort, then Filters, centred; ./filters.tsx).
// The source's menu lists every source the front lists (its icon and name) and goes to that source's grid at the list
// kept for its row (data.ts chosenList), else its first; over an item its own source is a choice too, going to its
// grid. The list's goes to that list and keeps it for the row, with the filters chosen that apply to that list (its
// own: data.ts kept); a source with one list names it, with no menu. Each choice is a new entry in the history, as
// See all is. While the grid is a search of the source (`q`, or its search's filters or order chosen: `how`; data.ts
// isSearch) the search box says what is searched, so the toolbar names no list: it has the search's order in the
// list's place, and Filters (the box emptied, or the filters reset, goes back to the list). The source's menu keeps
// the words, at a source that searches (else that source's list), its filters and order dropped; over an item, those
// kept from the last search box (kept-search.ts).
import { useLocation, useNavigate } from 'react-router';
import { LegacyTag } from '@/components/legacy-tag';
import { Select } from '@/components/ui/select';
import type { Translate } from '@/lib/i18n';
import { keptSearch } from '@/lib/kept-search';
import { goTo } from '@/lib/links';
import { addressOf, chooseList, isLegacy, isSearch, kept, listName, sourceAddress, sourceName, sources, type How } from './data';
import { FiltersButton, SortPick } from './filters';
import { SourceIcon } from './parts';

// The source's menu over an item: its own source shown (never listed as chosen), so it too is a choice.
const HERE = 'browse:here';

// The header's: the page menu's look (a ghost Select at its size), after a "/" of its own. `list`: the grid it is
// over (none: an item's view, from which every source, its own too, is somewhere to go).
// The source's name, a button of its own (Select's split), goes to its grid; pressed over the grid it reads it again:
// its list with nothing searched, filtered or paged (a new entry where that is somewhere else), asked for anew, and
// the search box emptied of anything typed (`onAgain`). Its own source picked again in the list does the same.
export function Trail({ t, source, list, q, onAgain }: { t: Translate; source: string; list?: string; q?: string; onAgain: () => void }) {
  const navigate = useNavigate();
  const { search } = useLocation();
  const listing = sources().filter((s) => s.lists.length);
  const options = listing.map((s) => ({ value: s.id, label: s.name, icon: <SourceIcon source={s.id} />, tag: isLegacy(s.id) && <LegacyTag /> }));
  const toSource = (id: string) => {
    const to = listing.find((s) => s.id === id);
    if (to && (id !== source || !list)) goTo(navigate, sourceAddress(to, keptSearch() ?? q));
  };
  const afresh = () => {
    if (!list) { toSource(source); return; }
    onAgain();
    const path = addressOf({ kind: 'list', source, list });
    if (`browse${search}` !== path) goTo(navigate, path);
    scrollTo({ top: 0 });
  };
  return (
    <span className="header-trail">
      <span className="brand-sep">/</span>
      <Select variant="ghost" id="browseSourceNav" className="trail-menu" aria-label={t('browse.source')} value={list ? source : HERE} onValueChange={toSource} onReselect={afresh} onPress={afresh}
        options={list ? options : [...options, { value: HERE, label: sourceName(source), icon: <SourceIcon source={source} />, hidden: true }]} />
    </span>
  );
}

// Above the cards, the library's toolbar (its sort's Select, its filter button, centred, 12 apart): the list (a
// search: its order), then Filters. The view's name for a reader of the page in its heading.
export function Toolbar({ t, source, list, q, how }: { t: Translate; source: string; list: string; q?: string; how?: How }) {
  const navigate = useNavigate();
  const own = sources().find((s) => s.id === source);
  const searching = isSearch(source, list, q, how);
  const found = q ? t('browse.found', { q }) : searching ? t('browse.filtered') : '';
  const lists = (own?.lists ?? []).map((l) => ({ value: l.id, label: listName(t, source, l.id) }));
  const listed = searching ? found : listName(t, source, list);
  const toList = (id: string) => {
    if (id === list) return;
    chooseList(source, id);
    const stays = kept(source, id, how);
    goTo(navigate, addressOf({ kind: 'list', source, list: id, ...(stays ? { how: stays } : {}) }));
  };
  return (
    <div className="browse-toolbar">
      <h1 className="sr-only">{`${sourceName(source)} · ${listed}`}</h1>
      {searching ? <SortPick t={t} place={{ source, list, q, how }} />
        : lists.length > 1
          ? <Select key={source} variant="toolbar" size="toolbar" className="browse-list-pick" id="browseListPick" aria-label={t('browse.list')}
            options={lists} value={list} onValueChange={toList} />
          : <span className="browse-list-name" id="browseListPick">{listed}</span>}
      <FiltersButton t={t} place={{ source, list, q, how }} />
    </div>
  );
}
