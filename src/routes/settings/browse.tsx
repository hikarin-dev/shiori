// Settings → Browse: the sources the Browse page could list, one card (SourcesSection); how many galleries a list
// shows a page (browsePerPage, which the Browse page reads), whether it is searched as one types (browseLiveSearch) and
// how many pages are kept ready round the one being read (browsePreload); and how long pages read from Browse are kept, with the
// space they take and Clear. The panel is offered where there is a source to list (turned off or not), or such pages
// are kept (useBrowseOffered); elsewhere its nav entry is not there, as System's is outside the desktop app's window.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { GripVertical } from 'lucide-react';
import * as api from '@lib/api.js';
import { all, fetchesPages, watch } from '@lib/browse.js';
import { formatBytes, formatCount } from '@lib/format.js';
import { confirmDialog } from '@lib/notice.js';
import { PRELOADS } from '@lib/settings-prefs.js';
import { sourcesOff, sourcesOrder } from '@lib/source-settings.js';
import { StatusText } from '@/components/ui/alert';
import { LegacyTag } from '@/components/legacy-tag';
import { Button } from '@/components/ui/button';
import { SettingRow } from '@/components/ui/setting-row';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useT } from '@/lib/i18n';
import { beginRowDrag, type RowDrag } from '@/lib/row-drag';
import { rowTops, setDown, slideRows } from '@/lib/row-slide';
import { accounts, useSignedChange, type AccountLine } from '@/lib/source-accounts';
import { PrefSelect, PrefSwitch, perPageOptions } from './library';
import { Section, SectionStatus, useStatus } from './parts';
import { SourceIcon } from './source-icon';

// Every source the page could list ({ id, name, legacy? }: the engine's all()), drawn again whenever they change.
type Listed = { id: string; name: string; legacy?: boolean };
const allSeen = () => JSON.stringify((all as () => Listed[])().map(({ id, name, legacy }) => ({ id, name, legacy })));
function useAllSources(): Listed[] {
  const seen = useSyncExternalStore(watch, allSeen);
  return useMemo(() => JSON.parse(seen) as Listed[], [seen]);
}
const useOff = () => useSyncExternalStore(sourcesOff.watch, sourcesOff.ids) as string[];
const order = sourcesOrder as unknown as { ids(): string[]; set(ids: string[]): void };

// How long they are kept after they were last read (api.temporary.keepFor), the choices.
const DAY = 86_400_000;
const KEEP_FOR: [string, number][] = [['1d', DAY], ['3d', 3 * DAY], ['1w', 7 * DAY], ['1m', 30 * DAY]];
const askToClear = confirmDialog as unknown as (ask: { title: string; body: string; ok: string; danger?: boolean }) => Promise<boolean>;
type Temporary = { keepFor: number; size: number; any: boolean };
const temporary = api.temporary as unknown as { keepFor(): Promise<number>; setKeepFor(ms: number): Promise<number>; size(): Promise<number>; list(): Promise<unknown[]>; clear(): Promise<string[]> };

// Whether any page read from Browse is kept: read as the page shows, and again whenever the library changes.
function useKept() {
  const [any, setAny] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () => { temporary.list().then((list) => { if (live) setAny(list.length > 0); }, () => {}); };
    read();
    const off = api.events.watch(read);
    return () => { live = false; off(); };
  }, []);
  return any;
}

// Whether Settings offers the panel: a source to list, or pages read from Browse kept.
export function useBrowseOffered() {
  const sources = useAllSources();
  const kept = useKept();
  return sources.length > 0 || kept;
}

export function BrowsePanel() {
  return (
    <>
      <SourcesSection />
      <SearchSection />
      <CardsSection />
      <PreloadSection />
      <BrowseSection />
    </>
  );
}

// ── Sources ────────────────────────────────────────────────────────────────────────────────────

// The sources' sign-ins, where this window can sign in to them (the desktop app's window: @lib/browse-accounts.js):
// a line per source whose site has accounts. As the card shows, only the sources kept as signed in are asked again;
// Sign in opens the site's own sign-in page in a window of the desktop app, and once that is closed the site is asked
// who is signed in. `busy`: the sources whose Sign in or Sign out is under way.
function useAccounts() {
  const [lines, setLines] = useState<AccountLine[]>([]);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const changed = useSignedChange();
  useEffect(() => {
    if (!accounts.offered) return undefined;
    let live = true;
    const read = () => accounts.list().then((l) => { if (live) setLines(l); }, () => {});
    read();
    accounts.refresh().catch(() => {}).finally(read);
    // (Read again as the sources change too: one installed on this very page.)
    const offs = [accounts.watch(read), watch(read)];
    return () => { live = false; offs.forEach((off) => off()); };
  }, []);
  const act = (id: string, run: () => Promise<unknown>) => async () => {
    setBusy((b) => new Set(b).add(id));
    try { await run(); } catch { /* the line stays as it was */ } finally {
      setBusy((b) => { const next = new Set(b); next.delete(id); return next; });
      changed(id);
    }
  };
  return { lines, busy, act };
}

// The sources' order with `id` moved to place `to` of `shown` (the ids as listed); the ones placed before and not
// listed now (a helper's, while it isn't there) keep their places after them.
function reordered(shown: string[], id: string, to: number) {
  const next = shown.filter((x) => x !== id);
  next.splice(to, 0, id);
  return [...next, ...order.ids().filter((x) => !next.includes(x))];
}

// Every source the page could list, one row each, in the order the Browse page lists them: its grip, its icon and
// name (and who is signed in, where it has accounts), Sign in or Sign out where its site has accounts and this window
// can sign in, then its switch (off: not listed on Browse, nor asked anything by it: app/js/source-settings.js, which
// the engine follows), every row's switch in one column. A row is sorted by dragging its grip (a finger's drag too,
// the grip taking it: elsewhere a finger scrolls the page), the rows it passes sliding by `top` (@/lib/row-drag.ts,
// as the overview's chapters), or by the arrow keys on its grip, its new place said to a screen reader; the order is
// kept at once (sourcesOrder) and followed wherever sources are listed, here, on Browse and in other tabs.
function SourcesSection() {
  const t = useT();
  const sources = useAllSources();
  const off = useOff();
  const { lines, busy, act } = useAccounts();
  const [status, show] = useStatus();
  const [said, say] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<RowDrag | null>(null);
  useEffect(() => () => drag.current?.cancel(), []);
  if (!sources.length) return null;
  const shown = sources.map((s) => s.id);
  const nameOf = (id: string) => sources.find((s) => s.id === id)?.name ?? '';
  // The order kept and drawn in this frame, each row sliding from where it showed.
  const place = (ids: string[], moved: string) => {
    const rows = list.current!;
    const tops = rowTops(rows);
    flushSync(() => order.set(ids));
    rows.removeAttribute('data-sorting');
    for (const row of rows.children as HTMLCollectionOf<HTMLElement>) row.style.top = '';
    slideRows(rows, tops);
    setDown(rows);
    const at = ids.filter((id) => shown.includes(id)).indexOf(moved);
    say(t('set.browse_source_moved', { source: nameOf(moved), place: at + 1, count: shown.length }));
    show(t('common.saved'));
  };
  const grab = (id: string) => (e: PointerEvent<HTMLButtonElement>) => {
    const grip = e.currentTarget, row = grip.closest<HTMLElement>('[data-source]');
    if (e.button !== 0 || drag.current || !row) return;
    e.preventDefault();
    drag.current = beginRowDrag({ pointerId: e.pointerId, clientY: e.clientY, pageY: e.clientY + scrollY }, grip, row, {
      idOf: (r) => r.dataset.source ?? '',
      bodyClass: 'row-dragging',
      onDrop: (ids) => { place(reordered(ids, id, ids.indexOf(id)), id); return true; },
      onEnd: () => { drag.current = null; },
    });
  };
  const step = (id: string) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const to = shown.indexOf(id) + by;
    if (to < 0 || to >= shown.length) return;
    place(reordered(shown, id, to), id);
    list.current?.querySelector<HTMLElement>(`[data-source="${CSS.escape(id)}"] [data-slot="source-grip"]`)?.focus();
  };
  return (
    <Section id="browseSources" title={t('set.browse_sources')}>
      <div ref={list} role="list" data-slot="source-rows" className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto]">
        {sources.map(({ id, name, legacy }) => {
          const line = lines.find((l) => l.id === id);
          const account = line?.account;
          return (
            <div key={id} role="listitem" data-source={id}
              className={'relative col-span-full grid grid-cols-subgrid items-center gap-x-[14px] border-0 border-solid border-border bg-card py-[13px] pr-[20px] pl-[12px] [&+&]:border-t '
                + '@max-[480.02px]/settings-panel:gap-x-[10px] @max-[480.02px]/settings-panel:pr-[15px] @max-[480.02px]/settings-panel:pl-[8px] '
                + 'in-data-sorting:not-data-dragging:transition-[top] in-data-sorting:not-data-dragging:duration-200 in-data-sorting:not-data-dragging:ease-[cubic-bezier(.2,.8,.2,1)] '
                + 'data-dragging:z-[5] data-dragging:bg-secondary data-dragging:shadow-lift'}>
              <Button variant="ghost" size="icon" coarse="40" data-slot="source-grip" data-tip={t('ov.drag_reorder')}
                aria-label={t('set.browse_source_move', { source: name })} onPointerDown={grab(id)} onKeyDown={step(id)}
                className="cursor-grab touch-none text-muted-dim hover:text-foreground in-data-dragging:text-foreground">
                <GripVertical aria-hidden strokeWidth={2} className="size-[14px]" />
              </Button>
              <div className="flex min-w-0 flex-col gap-[3px]">
                <span id={`browseSource-${id}-name`} className="flex min-w-0 items-center gap-[8px] text-12 leading-[1.45] font-semibold text-foreground [overflow-wrap:anywhere]">
                  <SourceIcon source={id} />{legacy ? <span className="min-w-0">{name} <LegacyTag /></span> : name}
                </span>
                {account && (
                  <span data-slot="account" className="min-w-0 text-11.5 leading-[1.6] text-muted-foreground [overflow-wrap:anywhere]">
                    {account.name ? t('browse.signed_in_as', { name: account.name }) : t('browse.signed_in')}
                  </span>
                )}
              </div>
              {/* (On a phone's narrow panel under the name, so the name keeps its width.) */}
              <div data-slot="sign-in" className="flex justify-end @max-[480.02px]/settings-panel:col-span-2 @max-[480.02px]/settings-panel:col-start-2 @max-[480.02px]/settings-panel:row-start-2 @max-[480.02px]/settings-panel:justify-start @max-[480.02px]/settings-panel:empty:hidden">
                {line && (account
                  ? <Button variant="solid" data-action="sign-out" aria-label={t('browse.sign_out_of', { source: name })} disabled={busy.has(id)}
                      aria-busy={busy.has(id) || undefined} onClick={act(id, () => accounts.signOut(id))}>{t('browse.sign_out')}</Button>
                  : <Button variant="solid" data-action="sign-in" aria-label={t('browse.sign_in_to', { source: name })} disabled={busy.has(id)}
                      aria-busy={busy.has(id) || undefined} onClick={act(id, () => accounts.signIn(id))}>{t('browse.sign_in')}</Button>)}
              </div>
              <Switch className="col-start-4 row-start-1" checked={!off.includes(id)} aria-labelledby={`browseSource-${id}-name`}
                onCheckedChange={(on) => { sourcesOff.set(id, !on); show(t('common.saved')); }} />
            </div>
          );
        })}
      </div>
      <span role="status" className="sr-only" data-slot="source-moved">{said}</span>
      <SectionStatus id="browseSourcesStatus" status={status} />
    </Section>
  );
}

// ── Search ───────────────────────────────────────────────────────────────────────────────────

function SearchSection() {
  const t = useT();
  const sources = useAllSources();
  const [status, show] = useStatus();
  if (!sources.length) return null;
  return (
    <Section id="browseSearching" title={t('set.browse_search')}>
      <PrefSwitch pref="browseLiveSearch" label={t('set.browse_live')} description={t('set.browse_live_desc')} saved={() => show(t('common.saved'))} />
      <SectionStatus id="browseSearchingStatus" status={status} />
    </Section>
  );
}

// ── Reader: the pages kept ready, where the app fetches them (@lib/browse.js fetchesPages) ─────

function PreloadSection() {
  const t = useT();
  const fetches = useSyncExternalStore(watch, fetchesPages);
  const [status, show] = useStatus();
  if (!fetches) return null;
  const options = PRELOADS.map((n: string) => ({ value: n, label: n === 'all' ? t('set.browse_preload_all') : formatCount(Number(n)) as string }));
  return (
    <Section id="browseReading" title={t('set.nav_reader')}>
      <PrefSelect pref="browsePreload" label={t('set.browse_preload')} description={t('set.browse_preload_desc')} options={options} saved={() => show(t('common.saved'))} />
      <SectionStatus id="browseReadingStatus" status={status} />
    </Section>
  );
}

// ── Gallery cards ─────────────────────────────────────────────────────────────────────────────

function CardsSection() {
  const t = useT();
  const sources = useAllSources();
  const [status, show] = useStatus();
  if (!sources.length) return null;
  return (
    <Section id="browseCards" title={t('set.lib_cards')}>
      <PrefSelect pref="browsePerPage" label={t('set.per_page')} description={t('set.per_page_desc')} options={perPageOptions(t)} saved={() => show(t('common.saved'))} />
      <SectionStatus id="browseCardsStatus" status={status} />
    </Section>
  );
}

// ── Pages read from Browse ─────────────────────────────────────────────────────────────────────

function BrowseSection() {
  const t = useT();
  const [state, setState] = useState<Temporary | null>(null);
  const [status, show] = useStatus();
  const reread = useRef(() => {});
  // Read as the panel is drawn, and again whenever the library changes (one made, kept, removed or swept).
  useEffect(() => {
    let live = true;
    const read = reread.current = () => {
      Promise.all([temporary.keepFor(), temporary.size(), temporary.list()])
        .then(([keepFor, size, list]) => { if (live) setState({ keepFor, size, any: list.length > 0 }); }, () => {});
    };
    read();
    const off = api.events.watch(read);
    return () => { live = false; off(); };
  }, []);
  if (!state) return null;
  const options = KEEP_FOR.map(([key, ms]) => ({ value: String(ms), label: t(`set.browse_keep_${key}`) }));
  return (
    <Section id="browseSection" title={t('set.nav_storage')}>
      <SettingRow label={t('set.browse_keep')} description={<span id="browseSize">{t('set.browse_size', { size: formatBytes(state.size) })}</span>}
        control={(
          <Select id="browseKeepFor" data-value={String(state.keepFor)} options={options} value={String(state.keepFor)}
            onValueChange={async (v) => { await temporary.setKeepFor(Number(v)); reread.current(); }} />
        )} />
      <SettingRow kind="footer" className="actions-row">
        <StatusText id="browseStatus" tone={status.tone} shown={status.shown}>{status.text}</StatusText>
        <Button id="browseClearBtn" variant="danger" disabled={!state.any} onClick={async () => {
          if (!(await askToClear({ title: t('dlg.browse_clear_title'), body: t('dlg.browse_clear_body'), ok: t('set.browse_clear'), danger: true }))) return;
          await temporary.clear().catch(() => {});
          reread.current();
          show(t('set.browse_cleared'));
        }}>{t('set.browse_clear')}</Button>
      </SettingRow>
    </Section>
  );
}
