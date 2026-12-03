// Settings → Browse: how long pages read from Browse are kept, with the space they take and Clear, and the sources'
// sign-ins (in the desktop app's window: ./accounts.tsx). The panel is offered where there is something to browse, or
// such pages are kept (useBrowseOffered); elsewhere its nav entry is not there.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as api from '@lib/api.js';
import { browsable, watchBrowsable } from '@lib/browsable.js';
import { formatBytes } from '@lib/format.js';
import { confirmDialog } from '@lib/notice.js';
import { StatusText } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { SettingRow } from '@/components/ui/setting-row';
import { Select } from '@/components/ui/select';
import { useT } from '@/lib/i18n';
import { AccountsSection } from './accounts';
import { Section, useStatus } from './parts';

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

// Whether Settings offers the panel: something to browse, or pages read from Browse kept.
export function useBrowseOffered() {
  const canBrowse = useSyncExternalStore(watchBrowsable, browsable);
  const kept = useKept();
  return canBrowse === true || kept;
}

export function BrowsePanel() {
  return (
    <>
      <BrowseSection />
      <AccountsSection />
    </>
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
    <Section id="browseSection" title={t('nav.browse')}>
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
