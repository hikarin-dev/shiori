// phone-bar.tsx — the phone's navigation, in the common header's place at 600px or less (the owner, 2026-12-25; its
// look and motion: styles/phone-bar.css; where it stands, the bottom or the top: Settings → Appearance). Five items,
// each its icon alone:
//   the logo     the library; pressed there, its top with the search emptied;
//   where it is  the icon of the page or the source showing. Pressed, the pages and the sources in a list (PlaceMenu);
//   search       the magnifier, whose ring opens into the page's own search box (the HeaderSlot `search`), or, on a page
//                with none, the library's, which goes there with the words; a dot while a search is on;
//   Import       its choice of files or a folder;
//   Settings.
// The one that shows is pressed again to read it again from its top, as the header's page name is.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import { BookOpen, Compass, File as FileIcon, Folder, LayoutGrid, Library, ListChecks, Search, Settings, Upload } from 'lucide-react';
import { browsable, watchBrowsable } from '@lib/browsable.js';
import { searchQuery } from '@lib/search-field.js';
import { useImportPickers } from './components/import-pickers';
import { Menu, MenuContent, MenuItem, MenuScroll, MenuSeparator, MenuTrigger } from './components/ui/menu';
import { SearchField } from './components/ui/search-field';
import { useAppearance } from './lib/appearance';
import { useT, type Translate } from './lib/i18n';
import { searching, useKeptSearch } from './lib/kept-search';
import { goTo } from './lib/links';
import { askAgain, sourceAddress, sourceName, sources, useSourcesSeen, viewOf } from './routes/browse/data';
import { SourceIcon } from './routes/settings/source-icon';

// Each page's icon and name. (The /components page has the library's.)
const PAGES: Record<string, { icon: ReactNode; label: string }> = {
  library: { icon: <Library />, label: 'nav.library' },
  overview: { icon: <BookOpen />, label: 'nav.overview' },
  browse: { icon: <Compass />, label: 'nav.browse' },
  tasks: { icon: <ListChecks />, label: 'tasks.title' },
  settings: { icon: <Settings />, label: 'nav.settings' },
  components: { icon: <LayoutGrid />, label: 'nav.library' },
};
const SOURCE = 'source:';
const iconOf = (place: string) => (place.startsWith(SOURCE) ? <SourceIcon source={place.slice(SOURCE.length)} /> : PAGES[place]?.icon);
const nameOf = (t: Translate, place: string) => (place.startsWith(SOURCE) ? sourceName(place.slice(SOURCE.length)) : t(PAGES[place]?.label ?? 'nav.library'));

// How the sources are listed (the owner, 2026-12-25): as rows while there are few; more, as a grid of their icons; and
// more than its rows show, that grid scrolls in a box of its own.
const LIST_MOST = 5, GRID_MOST = 12;

// The icon of the place showing: as it changes, the one before leaves upward and the new one comes from under it.
function Here({ place }: { place: string }) {
  const [shown, setShown] = useState<{ now: string; was: string | null }>({ now: place, was: null });
  if (shown.now !== place) setShown({ now: place, was: shown.now });
  return (
    <span className="phone-here" aria-hidden="true">
      {shown.was !== null && <span key={`out ${shown.was}`} className="out">{iconOf(shown.was)}</span>}
      <span key={shown.now} className={shown.was !== null ? 'in' : undefined}>{iconOf(shown.now)}</span>
    </span>
  );
}

function PlaceMenu({ t, place, page, bar, side }: { t: Translate; place: string; page: string; bar: HTMLElement | null; side: 'top' | 'bottom' }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const canBrowse = useSyncExternalStore(watchBrowsable, browsable);
  useSourcesSeen();
  const listed = canBrowse ? sources().filter((s) => s.lists.length) : [];
  const grid = listed.length > LIST_MOST;
  const { pathname, search } = useLocation();
  const kept = useKeptSearch();
  // Another place, gone to with the search kept (`path`; from a source's item, its own source too); the place showing,
  // chosen, read again from its start (`start`) and its top.
  const onItem = page === 'browse' && viewOf(search).kind === 'item';
  const go = (to: string, path: string, start: string) => {
    if (to !== place || onItem) { goTo(navigate, path); return; }
    if (to === 'browse') askAgain(client).catch(() => {});
    else if (to.startsWith(SOURCE)) askAgain(client, to.slice(SOURCE.length)).catch(() => {});
    else client.invalidateQueries({ refetchType: 'active' }).catch(() => {});
    if (`${pathname.replace(/^\//, '')}${search}` !== start) goTo(navigate, start);
    scrollTo({ top: 0 });
  };
  const item = (to: string, path: string, start = path, form: 'touch' | 'nested' | 'tile' = 'touch') => (
    <MenuItem key={to} form={form} icon={iconOf(to)} aria-current={to === place ? 'page' : undefined} onClick={() => go(to, path, start)}>{nameOf(t, to)}</MenuItem>
  );
  const rows = listed.map((s) => item(SOURCE + s.id, sourceAddress(s, kept), sourceAddress(s), grid ? 'tile' : 'nested'));
  return (
    <Menu>
      <MenuTrigger id="phoneHere" className="phone-item" aria-label={`${nameOf(t, place)}. ${t('nav.go_to')}`}><Here place={place} /></MenuTrigger>
      <MenuContent id="phonePlaces" variant={grid ? 'touch-wide' : 'touch'} side={side} align="start" anchor={bar}>
        {item('library', searching('', kept), '')}
        {page === 'overview' && item('overview', `overview${search}`)}
        {canBrowse && item('browse', searching('browse', kept), 'browse')}
        {grid ? <><MenuSeparator /><MenuScroll id="phoneSources" scrolls={listed.length > GRID_MOST}>{rows}</MenuScroll><MenuSeparator /></> : rows}
        {item('tasks', 'tasks')}
        {item('settings', 'settings')}
      </MenuContent>
    </Menu>
  );
}

// The search of a page with none of its own: the library's, holding the search kept (kept-search.ts), its words taken
// there.
function LibrarySearch({ t }: { t: Translate }) {
  const navigate = useNavigate();
  const kept = useKeptSearch();
  const search = () => { const q = searchQuery().trim(); if (q) goTo(navigate, `?q=${encodeURIComponent(q)}`); };
  return <SearchField placeholder={t('lib.search_ph')} clearLabel={t('lib.clear_search')} query={kept ?? ''} onEnter={search} />;
}

// The search: its button, and the ring that opens from the magnifier into the box. `open` is null until it first was.
function usePhoneSearch(place: string) {
  const [open, setOpen] = useState<boolean | null>(null);
  const ring = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const turn = (on: boolean) => {
    const el = ring.current;
    if (!el || on === !!open) return;
    // Turned back half way, it goes on from where it is (phone-bar.css).
    el.removeAttribute('style');
    const [left, right] = [...el.querySelectorAll('.phone-ring.out:not(.m)')];
    if (left.getAnimations().some((a) => a.playState === 'running')) {
      const box = el.getBoundingClientRect(), l = left.getBoundingClientRect(), r = right.getBoundingClientRect();
      const reach = (r.left - l.left) / 2;
      const from = { x: `${reach}px`, c: `${(l.left + r.right - box.left - box.right) / 2}px`, y: `${(l.top + l.bottom - box.top - box.bottom) / 2}px`, w: l.width, h: l.height, m: (2 * reach) / (box.width - 48) };
      for (const [name, at] of Object.entries(from)) el.style.setProperty(`--from-${name}`, String(at));
    }
    flushSync(() => setOpen(on));
    const box = el.querySelector<HTMLElement>('.header-search');
    if (!on) { if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); return; }
    // (In the press itself, or a phone shows no keyboard. The caret after what is there.)
    box?.focus({ preventScroll: true });
    if (box?.isContentEditable) { const at = getSelection(); at?.selectAllChildren(box); at?.collapseToEnd(); }
  };
  const close = useRef(() => {});
  close.current = () => turn(false);
  // Gone to another place, it is closed.
  const was = useRef(place);
  useEffect(() => { if (was.current !== place) { was.current = place; close.current(); } }, [place]);
  // Open: a press outside it (its suggestions are its own), Enter and Escape close it; Enter on a suggestion only takes
  // that, and Escape closes those first (search-field.tsx). A phone's keyboard that covers the page, rather than
  // making it shorter (Safari's), lifts the bar.
  useEffect(() => {
    const el = ring.current, view = window.visualViewport;
    if (!open || !el) return;
    const stop = new AbortController();
    const on = { signal: stop.signal };
    let picking = false;
    addEventListener('keydown', (e) => { picking = e.target instanceof Element && e.target.hasAttribute('aria-activedescendant'); }, { ...on, capture: true });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && !picking && !(e.target as Element).closest('button')) setTimeout(() => close.current());
    }, on);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) { close.current(); button.current?.focus({ preventScroll: true }); }
    }, on);
    document.addEventListener('pointerdown', (e) => {
      if (e.target instanceof Element && !el.contains(e.target) && !e.target.closest('[role="listbox"]')) close.current();
    }, on);
    const lift = () => {
      const covered = view && view.scale < 1.01 ? Math.max(0, innerHeight - view.height - view.offsetTop) : 0;
      document.documentElement.style.setProperty('--kb', `${covered}px`);
    };
    view?.addEventListener('resize', lift, on);
    view?.addEventListener('scroll', lift, on);
    return () => { stop.abort(); document.documentElement.style.removeProperty('--kb'); };
  }, [open]);
  // The button at its end does what Enter does.
  const enter = () => {
    const box = ring.current?.querySelector('.header-search');
    if (!box?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))) return;
    close.current();
  };
  return { open, ring, button, turn, enter };
}

// `page`: the page showing (routes.ts). `searchRef`: where a page's own search box goes (HeaderSlot).
export default function PhoneBar({ page, searchRef }: { page: string; searchRef: Ref<HTMLDivElement> }) {
  const t = useT();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const view = page === 'browse' ? viewOf(search) : null;
  const place = view && 'source' in view ? SOURCE + view.source : page;
  const [bar, setBar] = useState<HTMLElement | null>(null);
  // (Its lists open away from the edge it stands at.)
  const side = useAppearance().dock === 'top' ? 'bottom' : 'top';
  const { open, ring, button, turn, enter } = usePhoneSearch(view?.kind === 'item' ? `${place} ${view.ref}` : place);
  const { pickFiles, pickFolder, inputs } = useImportPickers({ onPicked: () => { if (page !== 'library' && page !== 'tasks') goTo(navigate, ''); } });
  const own = page === 'library' || (!!view && view.kind !== 'item');
  const away = !!open;
  return (
    <div className="phone-dock">
      <nav className="phone-bar" ref={setBar} aria-label={t('nav.menu')} data-search={open === null ? undefined : open ? 'open' : 'shut'}>
        <a className="brand-wrap phone-item" href="./" aria-label="Shiori" inert={away} onClick={() => { if (page === 'library') scrollTo({ top: 0 }); }}><div className="brand-icon"><img alt="" src="icons/shiori-logo.svg" /></div></a>
        <span className="contents" inert={away}><PlaceMenu t={t} place={place} page={page} bar={bar} side={side} /></span>
        <button ref={button} type="button" id="phoneSearch" className="phone-item" aria-label={t('set.browse_search')} aria-expanded={away} inert={away} onClick={() => turn(true)}><i className="phone-dot" /></button>
        <span className="contents" inert={away}>
          <Menu>
            <MenuTrigger id="phoneImport" className="phone-item" aria-label={t('nav.import')}><Upload /></MenuTrigger>
            <MenuContent variant="touch" side={side} align="end" anchor={bar} className="import-menu">
              <MenuItem form="touch" icon={<FileIcon />} onClick={pickFiles}>{t('lib.import_files')}</MenuItem>
              <MenuItem form="touch" icon={<Folder />} onClick={pickFolder}>{t('lib.import_folder')}</MenuItem>
            </MenuContent>
          </Menu>
        </span>
        <button type="button" id="phoneSettings" className="phone-item" aria-label={t('nav.settings')} aria-current={page === 'settings' ? 'page' : undefined} inert={away}
          onClick={() => (page === 'settings' ? scrollTo({ top: 0 }) : goTo(navigate, 'settings'))}><Settings /></button>
        <div className="phone-find" ref={ring}>
          <i className="phone-find-handle" />
          {['out', 'in'].map((part) => ['l', 'm', 'r'].map((at) => <i key={part + at} className={`phone-ring ${part} ${at}`} />))}
          <div className="phone-find-clip">
            <div className="contents" ref={searchRef} />
            {!own && <LibrarySearch key={pathname} t={t} />}
            <button type="button" id="phoneGo" className="phone-go" aria-label={t('set.browse_search')} onClick={enter}><Search /></button>
          </div>
          <i className="phone-find-line" />
        </div>
      </nav>
      {inputs}
    </div>
  );
}
