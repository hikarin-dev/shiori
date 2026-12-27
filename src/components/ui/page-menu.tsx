// PageMenu — the header's page name, "/ Library | ▾", in two pieces (Select's split): the name, which goes to
// that page's start, and the chevron, a quiet menu of the app's pages, the one showing chosen. Choosing
// another goes there, by a change of route (src/lib/links.ts, goTo). The name pressed on the page's own start
// reads the page again: `onAgain`, what the page does for it (the library, Browse: the search box emptied, the
// listing asked for anew), else every reading the page shows; and back to its top.
// A gallery's overview is offered where the address names a gallery, the reader only in the reader,
// as app/js/page-nav.js does in the reader's own top bar; Browse where there is something to browse
// (browsable.js), and always on Browse itself.
//
// Select's ghost look at xs (26px, 6px in, 13px, as wide as the page's name and the chevron's piece), 5px into the "/"'s gap (styles/frame.css: the header's forms place it). With a pointer its list is the app's; under a
// coarse pointer the system's picker (T15). It shows the page it stands for whatever was chosen
// (the address decides), so a page left by the back/forward cache comes back showing its own name.
// `away`: the page shows something below its own start (Browse's grid or item): its entry is then a choice too,
// going to its start (the box shows the name by a hidden option standing for where it is).
// The library or Browse gone to from another page, or Browse from one of its sources, opens on the search kept
// (kept-search.ts); chosen where it shows, on none.
import { useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import { Select } from './select';
import { keptSearch, searching } from '@/lib/kept-search';
import { goTo } from '@/lib/links';
import { useT } from '@/lib/i18n';
import { browsable, watchBrowsable } from '@lib/browsable.js';

export type Page = 'library' | 'overview' | 'reader' | 'settings' | 'tasks' | 'browse';

// Each page, its name, and its address from the site's root given the address showing.
const PAGES: { id: Page; label: string; path: (query: URLSearchParams, search: string) => string }[] = [
  { id: 'library', label: 'nav.library', path: () => '' },
  { id: 'overview', label: 'nav.overview', path: (query) => `overview?g=${encodeURIComponent(query.get('g') ?? '')}` },
  { id: 'reader', label: 'nav.reader', path: (_, search) => `reader${search}` },
  { id: 'settings', label: 'nav.settings', path: () => 'settings' },
  { id: 'tasks', label: 'tasks.title', path: () => 'tasks' },
  { id: 'browse', label: 'nav.browse', path: () => 'browse' },
];

const HERE = 'here';   // (where a page `away` from its start is: shown, never listed)

type Props = { page: Page; id?: string; away?: boolean; onAgain?: () => void } & { [data: `data-${string}`]: string | undefined };

function PageMenu({ page, id = 'pageNav', away = false, onAgain, ...data }: Props) {
  const client = useQueryClient();
  const t = useT();
  const navigate = useNavigate();
  const { search } = useLocation();
  const query = new URLSearchParams(search);
  const canBrowse = useSyncExternalStore(watchBrowsable, browsable);
  const offered = PAGES.filter((p) => p.id === page || (p.id === 'overview' ? !!query.get('g') : p.id === 'browse' ? canBrowse : p.id !== 'reader'));
  const go = (to: (typeof PAGES)[number]) => {
    const path = to.path(query, search);
    const hop = to.id !== page || query.has('source');
    goTo(navigate, hop && (path === '' || path === 'browse') ? searching(path, keptSearch()) : path);
  };
  const press = () => {
    if (away) { go(PAGES.find((p) => p.id === page)!); return; }
    if (onAgain) onAgain(); else client.invalidateQueries({ refetchType: 'active' }).catch(() => {});
    scrollTo({ top: 0 });
  };
  return (
    <Select
      variant="ghost"
      id={id}
      data-page={page}
      className="brand-page page-nav"
      aria-label={t('nav.go_to')}
      options={[
        ...offered.map((p) => ({ value: p.id, label: t(p.label), ...(away && p.id === page ? { className: 'font-semibold text-foreground' } : {}) })),
        ...(away ? [{ value: HERE, label: t(PAGES.find((p) => p.id === page)!.label), hidden: true }] : []),
      ]}
      value={away ? HERE : page}
      onPress={press}
      onValueChange={(value) => {
        const next = PAGES.find((p) => p.id === value);
        if (next && (next.id !== page || away)) go(next);
      }}
      {...data}
    />
  );
}

export { PageMenu };
