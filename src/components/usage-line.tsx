// UsageLine — one line at the bottom of the window while a translation runs: the pages the account
// may still translate and when they start again ("42 pages left this hour · resets in 23:10"). Nothing
// for an account with no limits. It stands where the app's toast does and gives way to it, lets the
// pointer through, and comes and goes by its colours (StatusPill). A countdown is no news for a
// screen reader, so it isn't a live region.
import { useRef, useSyncExternalStore } from 'react';
import { fullestWindow, usageLine } from '@lib/translate-usage.js';
import { StatusPill, ToastRegion } from '@/components/ui/toast';
import { useT } from '@/lib/i18n';
import { getToast, subscribe } from '@/lib/notice-store';
import { useSecondsSince, useUsage, usageFormat } from '@/lib/usage';

export function UsageLine() {
  const t = useT();
  const { usage, at, translating } = useUsage();
  const toast = useSyncExternalStore(subscribe, getToast);
  const shown = translating && !toast && !!usage?.windows.length;
  const ago = useSecondsSince(at, shown, fullestWindow(usage)?.resets_in ?? null);
  // (Its last words are kept while its colours go.)
  const said = useRef('');
  if (shown) said.current = usageLine(usage, usageFormat(t), ago);
  if (!said.current) return null;
  return (
    <ToastRegion id="usageLine" role={undefined} aria-live={undefined} aria-hidden={!shown || undefined}>
      <StatusPill shown={shown} className="pointer-events-none! text-center tabular-nums">{said.current}</StatusPill>
    </ToastRegion>
  );
}
