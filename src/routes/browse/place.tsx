// Where a list's grid is, said twice and chosen the same way from either: in the header, after the page menu, as
// "/ source ▾ / list ▾" (Trail), and above the cards, after the back arrow, as the front rows' Selects (Heading).
// The source's menu lists every source the front lists (its icon and name) and goes to that source's grid at the list
// kept for its row (data.ts chosenList), else its first; the list's goes to that list and keeps it for the row. A
// source with one list names it, with no menu. Each choice is a new entry in the history, as See all is.
import { useNavigate } from 'react-router';
import { Select, type SelectOption } from '@/components/ui/select';
import type { Translate } from '@/lib/i18n';
import { goTo } from '@/lib/links';
import { addressOf, chooseList, chosenList, listName, sourceName, sources } from './data';
import { SourceIcon } from './parts';

type Place = { sources: SelectOption[]; lists: SelectOption[]; listed: string; toSource: (id: string) => void; toList: (id: string) => void };

// The one model of both: what each menu lists and where each choice goes.
function usePlace(t: Translate, source: string, list: string): Place {
  const navigate = useNavigate();
  const listing = sources().filter((s) => s.lists.length);
  const own = listing.find((s) => s.id === source);
  return {
    sources: listing.map((s) => ({ value: s.id, label: s.name, icon: <SourceIcon source={s.id} /> })),
    lists: (own?.lists ?? []).map((l) => ({ value: l.id, label: listName(t, source, l.id) })),
    listed: listName(t, source, list),
    toSource: (id) => {
      const to = listing.find((s) => s.id === id);
      if (to && id !== source) goTo(navigate, addressOf({ kind: 'list', source: id, list: chosenList(to) }));
    },
    toList: (id) => {
      if (id === list) return;
      chooseList(source, id);
      goTo(navigate, addressOf({ kind: 'list', source, list: id }));
    },
  };
}

// The header's: the page menu's look (a ghost Select at its size), each after a "/" of its own.
export function Trail({ t, source, list }: { t: Translate; source: string; list: string }) {
  const place = usePlace(t, source, list);
  return (
    <span className="header-trail">
      <span className="brand-sep">/</span>
      <Select variant="ghost" id="browseSourceNav" className="trail-menu" aria-label={t('browse.source')} options={place.sources} value={source} onValueChange={place.toSource} />
      <span className="brand-sep">/</span>
      {place.lists.length > 1
        ? <Select variant="ghost" id="browseListNav" className="trail-menu" aria-label={t('browse.list')} options={place.lists} value={list} onValueChange={place.toList} />
        : <span className="trail-text" id="browseListNav">{place.listed}</span>}
    </span>
  );
}

// Above the cards: the front rows' Selects (their list's look), the source's with its icon; the view's name for a
// reader of the page in its heading.
export function Heading({ t, source, list }: { t: Translate; source: string; list: string }) {
  const place = usePlace(t, source, list);
  return (
    <>
      <h1 className="sr-only">{`${sourceName(source)} · ${place.listed}`}</h1>
      <Select variant="toolbar" size="xs" width="content" className="browse-place-pick browse-source-pick" id="browseSourcePick" aria-label={t('browse.source')}
        options={place.sources} value={source} onValueChange={place.toSource} />
      {place.lists.length > 1
        ? <Select variant="toolbar" size="xs" className="browse-place-pick" id="browseListPick" aria-label={t('browse.list')}
          options={place.lists} value={list} onValueChange={place.toList} />
        : <span className="browse-row-sub browse-place-text">{place.listed}</span>}
    </>
  );
}
