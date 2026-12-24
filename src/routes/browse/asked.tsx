// What a source's site wants of the person themselves, as a button beside the line that says so, where this window can
// show them the site (the desktop app's: @/lib/source-accounts): Sign in, where its site has accounts; or Open site,
// the page that asks them something first (an age page, a warning), which nothing here answers for them: in the desktop
// app's window, or, for a source a helper runs in this browser, in a tab beside this one. Once that window is closed,
// or this page is come back to, what the page read of the source is read again, and `onClosed` (what failed, tried again).
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Translate } from '@/lib/i18n';
import { accounts, passCheck, useSignedChange } from '@/lib/source-accounts';
import { codeOf, sources } from './data';

// Opens `page` in a tab, and settles once the person is back on this one.
const besides = (page: string) => new Promise<void>((resolve) => {
  const back = new AbortController(), done = () => { if (document.visibilityState === 'visible') { back.abort(); resolve(); } };
  window.open(page, '_blank', 'noopener');
  window.addEventListener('focus', done, back);
  document.addEventListener('visibilitychange', done, back);
});

// The button's look-up name and words, and what opens the window; null where nothing is asked, or it can't be shown.
function wants(source: string, error: unknown): { action: string; words: string; open: () => Promise<unknown> } | null {
  const code = error == null ? '' : codeOf(error);
  if (code === 'sign-in' && accounts.offered && sources().find((s) => s.id === source)?.signIn) {
    return { action: 'sign-in', words: 'browse.sign_in', open: () => accounts.signIn(source) };
  }
  const { page, inBrowser } = (error ?? {}) as { page?: string; inBrowser?: boolean };
  if (code === 'check' && page && passCheck) return { action: 'open-site', words: 'browse.open_site', open: () => passCheck!(source, page) };
  if (code === 'check' && page && inBrowser) return { action: 'open-site', words: 'browse.open_site', open: () => besides(page) };
  return null;
}

export function Asked({ t, source, error, onClosed }: { t: Translate; source: string; error: unknown; onClosed?: () => void }) {
  const [busy, setBusy] = useState(false);
  const changed = useSignedChange();
  const asked = wants(source, error);
  if (!asked) return null;
  return (
    <Button variant="quiet" size="compact" coarse="40" className="browse-asked shrink-0" data-action={asked.action} disabled={busy} aria-busy={busy || undefined}
      onClick={async () => {
        setBusy(true);
        try { await asked.open(); } catch { /* the line stays */ }
        setBusy(false);
        changed(source);
        onClosed?.();
      }}>{t(asked.words)}</Button>
  );
}
