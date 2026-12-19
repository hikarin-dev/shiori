// Settings → Translation's Account row: this device linked to a Shiori Translate account
// (app/js/translate-account.js). Not linked: Link account, and Create account (the account service's
// own page). Linking: the code to approve and the page to approve it on, until it is approved, turned
// down, out of time or cancelled; approved, the translation server's address and this device's key go
// into the panel's own fields and are stored as a change of them is. Linked (the stored token is an
// account's key): whose account, Manage account, Unlink.
import { useEffect, useMemo, useRef, useState } from 'react';
import * as platform from '@lib/platform.js';
import { ACCOUNT_SITE, LinkError, createAccountClient, deviceName, isAccountKey } from '@lib/translate-account.js';
import { useDevMode } from '@/lib/dev-mode';
import { Button } from '@/components/ui/button';
import { SettingRow } from '@/components/ui/setting-row';
import { useT } from '@/lib/i18n';
import type { TranslationStore } from '@/lib/translation-store';

// What is kept of the link beside the settings: whose account (shown before the account service
// answers) and the address linking filled in (taken out again by Unlink if still there).
type Kept = { name?: string; serverUrl?: string } | null;
type Show = (text: string, tone?: 'ok' | 'err') => void;

const WHY: Record<string, string> = { expired: 'set.tr_account_expired', denied: 'set.tr_account_denied', wait: 'set.tr_account_wait' };
// The row's buttons, the main one last; in the phone form one under the other, the main one first.
const BUTTONS = 'flex flex-wrap justify-end gap-[8px] @max-[480.02px]/settings-panel:flex-col-reverse @max-[480.02px]/settings-panel:flex-nowrap';
// An action row among the section's fields (when there are any: translate-server.js): ruled off from
// the one under it, as they are from each other.

export function AccountRow({ store, token, show }: { store: TranslationStore; token: string; show: Show }) {
  const t = useT();
  const ROW = useDevMode() ? 'border-b' : undefined;   // a rule under it while the server's fields follow
  const [site, setSite] = useState<string>();
  const [kept, setKept] = useState<Kept>(null);
  const [asking, setAsking] = useState<{ code: string; page: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState<string>();   // the key the account service said is no longer good
  const linking = useRef<AbortController | null>(null);
  const client = useMemo(() => (site ? createAccountClient({ site }) : null), [site]);
  const key = token.trim();
  const linked = isAccountKey(key) && gone !== key;

  const keep = (next: Kept) => { setKept(next); platform.kv.set({ translateAccount: next }); };

  useEffect(() => {
    let live = true;
    void platform.kv.get(['translateAccountSite', 'translateAccount']).then((stored: Record<string, unknown>) => {
      if (!live) return;
      setKept((stored.translateAccount as Kept) ?? null);
      setSite(typeof stored.translateAccountSite === 'string' && stored.translateAccountSite ? stored.translateAccountSite : ACCOUNT_SITE);
    });
    // A link under way ends with the page.
    return () => { live = false; linking.current?.abort(); };
  }, []);

  // Whose key the stored token is, asked as the row shows and whenever the token changes.
  useEffect(() => {
    if (!client || !isAccountKey(key)) return;
    const stop = new AbortController();
    void client.who(key, stop.signal).then((said) => {
      if (stop.signal.aborted) return;
      if (said === null) setGone(key);
      else if (said) setKept((now) => {
        if (now?.name === said.name) return now;
        const next = { ...now, name: said.name };
        platform.kv.set({ translateAccount: next });
        return next;
      });
    });
    return () => stop.abort();
  }, [client, key]);

  async function link() {
    if (!client || linking.current) return;
    const stop = new AbortController();
    linking.current = stop;
    setBusy(true);
    try {
      const request = await client.start(deviceName(platform.helperHost, navigator), stop.signal);
      setAsking({ code: request.code, page: request.page });
      const got = await client.approved(request, stop.signal);
      store.setField('serverUrl', got.serverUrl);
      store.setField('serverToken', got.key);
      store.commit('serverToken');
      keep({ name: got.name, serverUrl: got.serverUrl });
      show(t('set.tr_account_done'), 'ok');
    } catch (error) {
      const why = error instanceof LinkError ? error.code : 'failed';
      if (why !== 'cancelled') show(t(WHY[why] ?? 'set.tr_account_failed'), 'err');
    } finally {
      if (linking.current === stop) linking.current = null;
      setAsking(null);
      setBusy(false);
    }
  }

  function unlink() {
    void client?.unlink(key);
    store.setField('serverToken', '');
    if (kept?.serverUrl && store.get().fields.serverUrl.trim().replace(/\/+$/, '') === kept.serverUrl) store.setField('serverUrl', '');
    store.commit('serverToken');
    keep(null);
    show(t('set.tr_account_undone'), 'ok');
  }

  if (asking) {
    return (
      <SettingRow id="translateAccountRow" data-state="linking" kind="action" className={ROW} label={t('set.tr_account')}
        description={<>{t('set.tr_account_code')} <span id="accountCode" className="font-semibold text-foreground tabular-nums">{asking.code}</span></>}
        control={(
          <div role="group" className={BUTTONS}>
            <Button id="accountCancelBtn" variant="subtle" onClick={() => linking.current?.abort()}>{t('common.cancel')}</Button>
            <Button id="accountOpenBtn" variant="solid" href={asking.page} target="_blank" rel="noopener noreferrer">{t('set.tr_account_open')}</Button>
          </div>
        )} />
    );
  }
  if (linked) {
    return (
      <SettingRow id="translateAccountRow" data-state="linked" kind="action" className={ROW} label={t('set.tr_account')}
        description={<span id="accountName">{kept?.name ? t('set.tr_account_linked', { name: kept.name }) : t('set.tr_account_linked_plain')}</span>}
        control={(
          <div role="group" className={BUTTONS}>
            <Button id="accountUnlinkBtn" variant="subtle" onClick={unlink}>{t('set.tr_account_unlink')}</Button>
            <Button id="accountManageBtn" variant="subtle" href={client?.pages.account} target="_blank" rel="noopener noreferrer">{t('set.tr_account_manage')}</Button>
          </div>
        )} />
    );
  }
  return (
    <SettingRow id="translateAccountRow" data-state="unlinked" kind="action" className={ROW} label={t('set.tr_account')} description={t('set.tr_account_desc')}
      control={(
        <div role="group" className={BUTTONS}>
          <Button id="accountCreateBtn" variant="subtle" href={client?.pages.register} target="_blank" rel="noopener noreferrer">{t('set.tr_account_create')}</Button>
          <Button id="accountLinkBtn" variant="solid" disabled={!client || busy} aria-busy={busy} onClick={() => void link()}>{t('set.tr_account_link')}</Button>
        </div>
      )} />
  );
}
