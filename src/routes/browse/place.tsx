// Where a list's grid is, said twice and chosen the same way from either: in the header, after the page menu, as
// "/ source ▾ / list ▾" (Trail), and above the cards, after the back arrow, as the front rows' Selects (Heading).
// The source's menu lists every source the front lists (its icon and name) and goes to that source's grid at the list
// kept for its row (data.ts chosenList), else its first; the list's goes to that list and keeps it for the row. A
// source with one list names it, with no menu. Each choice is a new entry in the history, as See all is. A search of the
// source (`q`) is the list's menu's first choice, chosen; the source's menu keeps it, at a source that searches (else
// that source's list), and a list chosen goes back to the list.
import { useNavigate } from 'react-router';
import { Select, type SelectOption } from '@/components/ui/select';
import type { Translate } from '@/lib/i18n';
import { goTo } from '@/lib/links';
import { addressOf, chooseList, chosenList, listName, sourceName, sources } from './data';
import { SourceIcon } from './parts';

type Place = { sources: SelectOption[]; lists: SelectOption[]; listed: string; value: string; toSource: (id: string) => void; toList: (id: string) => void };
// The list menu's search (no list's id). The list menus are new ones for each source and as the search comes and goes
// (`key`): a menu whose options shift under its choice takes the option now at its place for a choice of the person's.
const FOUND = 'browse:found';

// The one model of both: what each menu lists and where each choice goes.
function usePlace(t: Translate, source: string, list: string, q?: string): Place {
  const navigate = useNavigate();
  const listing = sources().filter((s) => s.lists.length);
  const own = listing.find((s) => s.id === source);
  const found = q ? t('browse.found', { q }) : '';
  return {
    sources: listing.map((s) => ({ value: s.id, label: s.name, icon: <SourceIcon source={s.id} /> })),
    lists: [...(q ? [{ value: FOUND, label: found }] : []), ...(own?.lists ?? []).map((l) => ({ value: l.id, label: listName(t, source, l.id) }))],
    listed: q ? found : listName(t, source, list),
    value: q ? FOUND : list,
    toSource: (id) => {
      const to = listing.find((s) => s.id === id);
      if (to && id !== source) goTo(navigate, addressOf({ kind: 'list', source: id, list: chosenList(to), ...(q && to.search ? { q } : {}) }));
    },
    toList: (id) => {
      if (id === FOUND || (id === list && !q)) return;
      chooseList(source, id);
      goTo(navigate, addressOf({ kind: 'list', source, list: id }));
    },
  };
}

// The header's: the page menu's look (a ghost Select at its size), each after a "/" of its own.
export function Trail({ t, source, list, q }: { t: Translate; source: string; list: string; q?: string }) {
  const place = usePlace(t, source, list, q);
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

// Above the cards: the front rows' Selects (their list's look), the source's with its icon; the view's name for a
// reader of the page in its heading.
export function Heading({ t, source, list, q }: { t: Translate; source: string; list: string; q?: string }) {
  const place = usePlace(t, source, list, q);
  return (
    <>
      <h1 className="sr-only">{`${sourceName(source)} · ${place.listed}`}</h1>
      <Select variant="toolbar" size="xs" width="content" className="browse-place-pick browse-source-pick" id="browseSourcePick" aria-label={t('browse.source')}
        options={place.sources} value={source} onValueChange={place.toSource} />
      {place.lists.length > 1
        ? <Select key={`${source}:${place.value === FOUND}`} variant="toolbar" size="xs" className="browse-place-pick" id="browseListPick" aria-label={t('browse.list')}
          options={place.lists} value={place.value} onValueChange={place.toList} />
        : <span className="browse-row-sub browse-place-text">{place.listed}</span>}
    </>
  );
}
