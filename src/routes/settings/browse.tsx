// Settings → Browse: the sources the Browse page could list, each with a switch (off: not listed there, nor asked
// anything by it: app/js/sources-off.js, which the engine follows), by the names and icons the page shows them by;
// how many galleries a list shows a page (browsePerPage, which the Browse page reads); how long pages read from Browse
// are kept, with the space they take and Clear; and the sources' sign-ins (in the desktop app's window:
// ./accounts.tsx). The panel is offered where there is a source to list (turned off or not), or such pages are kept
// (useBrowseOffered); elsewhere its nav entry is not there, as System's is outside the desktop app's window.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as api from '@lib/api.js';
import { all, watch } from '@lib/browse.js';
import { formatBytes, formatCount } from '@lib/format.js';
import { confirmDialog } from '@lib/notice.js';
import { sourcesOff } from '@lib/sources-off.js';
import { StatusText } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { SettingRow } from '@/components/ui/setting-row';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { appIconStore } from '@/lib/app-icons';
import { useT } from '@/lib/i18n';
import type { IconStore } from '@/lib/source-icons';
import { AccountsSection } from './accounts';
import { PrefSelect } from './library';
import { Section, SectionStatus, useStatus } from './parts';

// Every source the page could list ({ id, name }: the engine's all()), drawn again whenever they change.
type Listed = { id: string; name: string };
const allSeen = () => JSON.stringify((all as () => Listed[])().map(({ id, name }) => ({ id, name })));
function useAllSources(): Listed[] {
  const seen = useSyncExternalStore(watch, allSeen);
  return useMemo(() => JSON.parse(seen) as Listed[], [seen]);
}
const useOff = () => useSyncExternalStore(sourcesOff.watch, sourcesOff.ids) as string[];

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
      <CardsSection />
      <BrowseSection />
      <AccountsSection />
    </>
  );
}

// ── Sources ────────────────────────────────────────────────────────────────────────────────────

// The sources' icons, as the Browse page shows them (one store while the app runs, its kept icons read once).
let icons: IconStore | null = null;
const iconStore = () => {
  if (!icons) { icons = appIconStore(); icons.hydrate(); }
  return icons;
};

// A source's icon at the Browse page's 16px, in a box held from the first frame (a quiet ground until one is kept).
function SourceIcon({ source }: { source: string }) {
  const store = iconStore();
  const src = useSyncExternalStore(store.subscribe, () => store.get(source));
  useEffect(() => { if (!src) store.want(source); }, [source, src, store]);
  return (
    <span data-slot="source-icon" className="size-[16px] flex-none rounded-4 empty:bg-muted" aria-hidden="true">
      {src && <img alt="" draggable={false} src={src} className="block size-full object-contain" />}
    </span>
  );
}

// A switch for each source, on unless turned off.
function SourcesSection() {
  const t = useT();
  const sources = useAllSources();
  const off = useOff();
  const [status, show] = useStatus();
  if (!sources.length) return null;
  return (
    <Section id="browseSources" title={t('set.browse_sources')}>
      {sources.map(({ id, name }) => (
        <SettingRow key={id} kind="switch" data-source={id} label={<span className="flex min-w-0 items-center gap-[8px]"><SourceIcon source={id} />{name}</span>}
          control={<Switch checked={!off.includes(id)} onCheckedChange={(on) => { sourcesOff.set(id, !on); show(t('common.saved')); }} />} />
      ))}
      <SectionStatus id="browseSourcesStatus" status={status} />
    </Section>
  );
}

// ── Gallery cards ─────────────────────────────────────────────────────────────────────────────

// Galleries a page: a number of them, or Continuous (the choices of the library's own, Settings → Library).
const perPageOptions = (t: (key: string) => string) => [
  ...['25', '50', '75', '100'].map((n) => ({ value: n, label: formatCount(n) as string })),
  { value: 'continuous', label: t('set.per_page_continuous') },
];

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
