// Settings → Extension: two cards, for whatever installs sources here: in the desktop app's window the desktop app
// (@lib/platform.js sourceRepositories), elsewhere a helper that answers for its own over the bridge.
//   - Sources: every source the added repositories have, in one list whichever has it, by name: those installed on top
//     (Update where its repository has a later version, and Uninstall), the rest under them (Install), one uninstalled among them again. One with settings
//     to choose has a gear that opens them (source-settings.tsx). A box above narrows
//     the list as it is typed in, by name or site. A source's version tag says, under the pointer, which repository
//     added it; one whose repository was removed stays among the installed.
//     Installed ones that wait for something the person turns on are greyed, under one line that says it, with its button.
//   - Repositories: a box to paste a repository's address into, and each one added, to be removed.
// It does the work (src/sources/repositories.ts) and answers how things stand; what was installed is
// listed by the engine at once (Settings → Browse, the Browse page). The repositories are asked again as the page is
// first drawn. An update that also reaches other sites asks first, naming them.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { onReady, request } from '@lib/ext-bridge.js';
import { sourceRepositories } from '@lib/platform.js';
import { getLang } from '@lib/i18n.js';
import { EllipsisVertical, Settings2, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { confirmNotice } from '@/lib/gallery-actions';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Section } from './parts';
import { SourceIcon } from './source-icon';
import { SourceSettings, type SourceSetting } from './source-settings';

type Offer = { id: string; name: string; names?: Record<string, string>; adult: boolean; site: string; installed: string | null; version: string; from: string; by: string; update?: true; unavailable?: 'update' | 'here'; settings?: true };
type Repository = { url: string; name: string; failed?: true };
// (Installed ones that wait for something the person turns on, in the words of the helper they wait in, by language:
// said once over them, or at `each`.)
type Words = Record<string, string>;
type Waiting = { ids: string[]; says: Words; does: Words; each?: true };
type State = { repositories: Repository[]; sources: Offer[]; waiting?: Waiting };
type Answer = { ok: true; state: State; settings?: SourceSetting[] } | { ok: false; code: string; hosts?: string[]; /** For 'ask': what the person is asked first, in the helper's words. */ asks?: { title: Words; body: Words; ok: Words } };
type Ask = (action: string, ...args: unknown[]) => Promise<Answer>;
const inWindow = sourceRepositories as unknown as Ask | null;
// (An install fetches a package's files: longer than a word of the bridge's takes.)
const ofHelper: Ask = async (action, ...args) => (await request({ type: 'EXT_REPOSITORIES', action, args } as never, 60_000) as Answer | null) ?? { ok: false, code: 'failed' };

/** What installs sources here, once it is known: null where nothing does. */
export function useRepositories(): { ask: Ask; helper: boolean } | null {
  const [helper, setHelper] = useState(false);
  useEffect(() => {
    if (inWindow) return;
    let live = true;
    const look = () => { void request({ type: 'EXT_REPOSITORIES', action: 'state' } as never, 6000).then((answer) => { if (live && (answer as Answer | null)?.ok) setHelper(true); }); };
    const stop = onReady(look);
    look();
    return () => { live = false; stop(); };
  }, []);
  return useMemo(() => (inWindow ? { ask: inWindow, helper: false } : helper ? { ask: ofHelper, helper: true } : null), [helper]);
}

const PAD = 'px-[20px] @max-[480.02px]/settings-panel:px-[15px]';
const ROW = `flex flex-wrap items-center justify-between gap-x-[12px] gap-y-[8px] border-0 border-t border-solid border-border py-[11px] ${PAD}`;
const nameIn = (source: Offer) => source.names?.[getLang()] ?? source.name;
const folded = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const ERRORS = ['address', 'unreachable', 'no-index', 'already'];

export function RepositoryCards({ ask, helper }: { ask: Ask; helper: boolean }) {
  const t = useT();
  const [state, setState] = useState<State | null>(null);
  const [address, setAddress] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState<{ at: string; line: string } | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const take = (answer: Answer) => { if (live.current && answer.ok) setState(answer.state); return answer; };
    ask('state').then(take).then((answer) => { if (answer.ok && answer.state.repositories.length) return ask('refresh').then(take); return null; }).catch(() => {});
    // (A helper's may change by a hand elsewhere, what the browser lets it run: it says so where it is told, and is asked
    // as the person comes back to this tab.)
    const again = () => { if (helper && document.visibilityState === 'visible') ask('state').then(take).catch(() => {}); };
    const stop = onReady(again);
    document.addEventListener('visibilitychange', again);
    return () => { live.current = false; stop(); document.removeEventListener('visibilitychange', again); };
  }, [ask, helper]);

  // One ask at a time, `at` the row it is of (its button busy meanwhile, and its line where it fails). Whether it was done.
  const run = useCallback(async (at: string, line: string, ...args: [string, ...unknown[]]): Promise<Answer> => {
    setBusy(at);
    setFailed(null);
    const answer = await ask(...args).catch((): Answer => ({ ok: false, code: 'failed' }));
    if (live.current) {
      setBusy('');
      if (answer.ok) setState(answer.state);
      // (Asked something on the way, the person said no: nothing failed.)
      else if (!['hosts', 'declined', 'ask'].includes(answer.code)) setFailed({ at, line: ERRORS.includes(answer.code) && at === 'add' ? t(`repo.err.${answer.code}`) : line });
    }
    return answer;
  }, [t, ask]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!address.trim() || busy) return;
    if (!await confirmNotice({ title: t('repo.add_title'), body: t(helper ? 'repo.add_body_open' : 'repo.add_body'), detail: address.trim(), ok: t('repo.add') })) return;
    if ((await run('add', t('repo.err.unreachable'), 'add', address)).ok) setAddress('');
  };
  const removeRepository = async ({ url, name }: Repository) => {
    if (await confirmNotice({ title: t('repo.remove_title'), body: t('repo.remove_body'), detail: name, ok: t('browse.remove') })) await run(url, t('repo.err.failed'), 'remove', url);
  };
  const install = async (source: Offer, accepted?: string[]) => {
    const answer = await run(source.id, t('repo.err.failed'), 'install', source.from, source.id, accepted);
    if (answer.ok) return;
    if (answer.asks) {
      const { title, body, ok } = answer.asks;
      // (It installs it once the person has allowed what it opens.)
      if (await confirmNotice({ title: inWords(title), body: inWords(body), ok: inWords(ok), warning: true })) await run(source.id, t('repo.err.failed'), 'allow', source.from, source.id, accepted);
      return;
    }
    if (answer.code !== 'hosts') return;
    const hosts = answer.hosts ?? [];
    if (await confirmNotice({ title: t('repo.hosts_title', { source: nameIn(source) }), body: t('repo.hosts_body'), detail: hosts.join(', '), ok: t('repo.update') })) await install(source, hosts);
  };
  const uninstall = async (source: Offer) => {
    if (await confirmNotice({ title: t('repo.uninstall_title', { source: nameIn(source) }), body: t(helper ? 'repo.uninstall_body_open' : 'repo.uninstall_body'), ok: t('repo.uninstall'), danger: true })) await run(source.id, t('repo.err.failed'), 'uninstall', source.id);
  };

  // The settings of a source, as the host has them now: what the open dialog shows.
  const [tuning, setTuning] = useState<{ source: Offer; settings: SourceSetting[] } | null>(null);
  const tune = async (source: Offer) => {
    const answer = await run(source.id, t('repo.err.failed'), 'settings', source.id);
    if (live.current && answer.ok && answer.settings?.length) setTuning({ source, settings: answer.settings });
  };

  // By name, each with the words the box above finds it by.
  const lang = getLang();
  const sorted = useMemo(() => (state?.sources ?? []).map((source) => ({ source, words: folded([nameIn(source), source.name, source.site, source.id].join(' ')) }))
    .sort((a, b) => nameIn(a.source).localeCompare(nameIn(b.source), lang)), [state, lang]);
  const wanted = folded(query.trim());
  const found = sorted.filter(({ words }) => words.includes(wanted)).map(({ source }) => source);
  const groups = [{ key: 'installed', sources: found.filter((s) => s.installed !== null) }, { key: 'available', sources: found.filter((s) => s.installed === null) }].filter((g) => g.sources.length);

  const waiting = state?.waiting, inWords = (words: Words) => words[lang] ?? words.en;
  const allow = ({ does }: Waiting, at: string, name?: string) => <Button variant="solid" size="sm" coarse="40" className="ml-auto flex-none" data-action="allow" aria-label={name && `${inWords(does)}: ${name}`} disabled={!!busy} onClick={() => run(at, t('repo.err.failed'), 'allow')}>{inWords(does)}</Button>;
  const line = (at: string) => failed?.at === at && <span role="alert" className="text-11.5 leading-[1.6] text-destructive">{failed.line}</span>;
  const row = (s: Offer) => {
    const name = nameIn(s), here = s.installed !== null, waits = here && !!waiting?.ids.includes(s.id);
    return (
      <div key={s.id} role="listitem" data-offer={s.id} data-waits={waits || undefined} className={ROW}>
        <div className="grid min-w-0 flex-[1_1_150px] gap-[2px]">
          <span className={cn('flex min-w-0 items-center gap-[8px] text-12 leading-[1.45] font-semibold text-foreground', waits && 'opacity-45 grayscale')}>
            <SourceIcon source={s.id} />
            <span className="flex min-w-0 flex-wrap items-center gap-x-[6px] gap-y-[2px] [overflow-wrap:anywhere]">
              {name}
              {s.adult && <Badge variant="quiet" size="xs">18+</Badge>}
              <Badge variant="quiet" size="xs" data-slot="version" className="cursor-default" data-tip={t('repo.added_by', { repository: s.by })}>{`v.${s.installed ?? s.version}`}</Badge>
            </span>
          </span>
          <span className={cn('min-w-0 pl-[24px] text-11 leading-[1.5] text-muted-foreground [overflow-wrap:anywhere]', waits && 'opacity-45 grayscale')}>{s.unavailable ? t(helper ? 'repo.unavailable_open' : s.unavailable === 'update' ? 'repo.unavailable' : 'repo.only_extension') : s.site}</span>
          {waits && waiting?.each && <span data-slot="source-waiting" className="min-w-0 pl-[24px] text-11.5 leading-[1.6] text-warning">{inWords(waiting.says)}</span>}
          {line(s.id)}
        </div>
        <div className="ml-auto flex flex-none items-center gap-[8px]">
          {waits && waiting?.each && allow(waiting, s.id, name)}
          {(here ? s.update : !s.unavailable) && (
            <Button variant={here ? 'solid' : 'subtle'} size="sm" coarse="40" data-action={here ? 'update' : 'install'} data-tip={here ? `v.${s.version}` : undefined}
              aria-label={`${t(here ? 'repo.update' : 'repo.install')}: ${name}`} disabled={!!busy} aria-busy={busy === s.id || undefined}
              onClick={() => install(s)}>{t(here ? 'repo.update' : 'repo.install')}</Button>
          )}
          {here && (
            <Menu>
              <MenuTrigger render={<Button variant="ghost" size="icon" coarse="40" data-action="more" data-tip={t('lf.more')} aria-label={`${t('lf.more')}: ${name}`} disabled={!!busy} />}><EllipsisVertical aria-hidden /></MenuTrigger>
              <MenuContent align="end" className="min-w-[150px]">
                {s.settings && <><MenuItem data-action="settings" icon={<Settings2 />} onClick={() => tune(s)}>{t('nav.settings')}</MenuItem><MenuSeparator /></>}
                <MenuItem danger data-action="uninstall" icon={<Trash2 />} onClick={() => uninstall(s)}>{t('repo.uninstall')}</MenuItem>
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {tuning && <SourceSettings source={nameIn(tuning.source)} settings={tuning.settings} onClose={() => setTuning(null)}
        save={async (values) => (await ask('set', tuning.source.id, values).catch(() => null))?.ok ?? false} />}
      <Section id="repositorySources" title={t('set.browse_sources')}>
        {sorted.length > 0 && (
          <div className={`pt-[14px] pb-[14px] ${PAD}`}>
            <Input id="sourceSearch" type="text" inputMode="search" autoComplete="off" spellCheck={false} aria-label={t('repo.search')} placeholder={t('repo.search')}
              value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        )}
        {groups.map(({ key, sources }) => (
          <div key={key} data-group={key}>
            <h3 id={`sources-${key}`} className={`m-0 border-0 border-t border-solid border-border bg-surface-subtle py-[7px] text-11 leading-[1.5] font-semibold text-muted-foreground ${PAD}`}>{t(`repo.${key}`)}</h3>
            {key === 'installed' && waiting && !waiting.each && (
              <div data-slot="sources-waiting" className={ROW}>
                <p className="m-0 min-w-0 flex-[1_1_150px] text-11.5 leading-[1.6] text-warning">{inWords(waiting.says)}</p>
                {allow(waiting, 'waiting')}
              </div>
            )}
            <div role="list" aria-labelledby={`sources-${key}`}>{sources.map(row)}</div>
          </div>
        ))}
        {!!state && !groups.length && (
          <p role="status" className={`m-0 py-[14px] text-11.5 leading-[1.6] text-muted-foreground ${sorted.length ? 'border-0 border-t border-solid border-border' : ''} ${PAD}`}>{t(sorted.length ? 'browse.no_results' : 'repo.none')}</p>
        )}
      </Section>
      <Section id="repositories" title={t('repo.title')}>
        <form onSubmit={add} className={`grid gap-[8px] pt-[14px] pb-[16px] ${PAD}`}>
          <label htmlFor="repositoryAddress" className="text-11.5 leading-[1.6] text-muted-foreground">{t('repo.desc')}</label>
          <div className="flex gap-[8px]">
            <Input id="repositoryAddress" type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://" className="flex-1" value={address}
              onChange={(e) => { setAddress(e.target.value); setFailed(null); }} />
            <Button type="submit" variant="solid" id="repositoryAdd" disabled={!address.trim() || !!busy} aria-busy={busy === 'add' || undefined}>{t('repo.add')}</Button>
          </div>
          {line('add')}
        </form>
        {!!state?.repositories.length && (
          <div role="list" aria-label={t('repo.title')}>
            {state.repositories.map((r) => (
              <div key={r.url} role="listitem" data-repository={r.url} className={ROW}>
                <div className="grid min-w-0 flex-1 gap-[2px]">
                  <span className="text-12 leading-[1.45] font-semibold text-foreground [overflow-wrap:anywhere]">{r.name}</span>
                  {r.failed && <span className="text-11 leading-[1.5] text-muted-foreground">{t('repo.err.unreachable')}</span>}
                  {line(r.url)}
                </div>
                <Button variant="subtle" size="sm" coarse="40" className="flex-none" data-action="remove-repository" aria-label={`${t('browse.remove')}: ${r.name}`} disabled={!!busy}
                  onClick={() => removeRepository(r)}>{t('browse.remove')}</Button>
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}
