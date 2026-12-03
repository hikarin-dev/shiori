// Settings → Storage, after Browse: the built-in sources whose sites have accounts, one row each (the source's name;
// Sign in, or "Signed in as {name}" / "Signed in" with Sign out), only where this window can sign in to them (the
// desktop app's window: @lib/browse-accounts.js). Sign in opens the site's own sign-in page in a window of the desktop
// app; once that is closed the site is asked who is signed in. As the section shows, only the sources kept as signed in
// are asked again (none of the others). Drawn as the panel's other action rows.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SettingRow } from '@/components/ui/setting-row';
import { useT } from '@/lib/i18n';
import { accounts, useSignedChange, type AccountLine } from '@/lib/source-accounts';
import { Section } from './parts';

export function AccountsSection() {
  const t = useT();
  const [lines, setLines] = useState<AccountLine[] | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const changed = useSignedChange();
  useEffect(() => {
    if (!accounts.offered) return undefined;
    let live = true;
    const read = () => accounts.list().then((l) => { if (live) setLines(l); }, () => {});
    read();
    accounts.refresh().catch(() => {}).finally(read);
    const off = accounts.watch(read);
    return () => { live = false; off(); };
  }, []);
  if (!lines?.length) return null;
  const act = (id: string, run: () => Promise<unknown>) => async () => {
    setBusy((b) => new Set(b).add(id));
    try { await run(); } catch { /* the line stays as it was */ } finally {
      setBusy((b) => { const next = new Set(b); next.delete(id); return next; });
      changed(id);
    }
  };
  return (
    <Section id="browseAccounts" title={t('set.browse_accounts')}>
      {lines.map(({ id, name, account }) => (
        <SettingRow key={id} kind="action" data-source={id} label={name}
          description={account ? (account.name ? t('browse.signed_in_as', { name: account.name }) : t('browse.signed_in')) : undefined}
          control={account
            ? <Button variant="solid" data-action="sign-out" aria-label={t('browse.sign_out_of', { source: name })} disabled={busy.has(id)}
                aria-busy={busy.has(id) || undefined} onClick={act(id, () => accounts.signOut(id))}>{t('browse.sign_out')}</Button>
            : <Button variant="solid" data-action="sign-in" aria-label={t('browse.sign_in_to', { source: name })} disabled={busy.has(id)}
                aria-busy={busy.has(id) || undefined} onClick={act(id, () => accounts.signIn(id))}>{t('browse.sign_in')}</Button>} />
      ))}
    </Section>
  );
}
