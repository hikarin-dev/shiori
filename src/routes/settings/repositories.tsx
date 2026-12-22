// Settings → Browse → Repositories, in the desktop app's window only (@lib/platform.js sourceRepositories): a box to
// paste a repository's address into, then each repository added, its sources a row each: Install, or Update where the
// repository has a later version, and Remove. The desktop app does the work (its source-library/repositories.ts) and
// answers how things stand; what was installed is listed by the engine at once (the Sources card, Browse). The
// repositories are asked again as the panel is first drawn. An update that also reaches other sites asks first, naming
// them. Sources whose repository was removed stand in a list of their own, to be removed.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { sourceRepositories } from '@lib/platform.js';
import { getLang } from '@lib/i18n.js';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { confirmNotice } from '@/lib/gallery-actions';
import { useT } from '@/lib/i18n';
import { Section } from './parts';

type Offer = { id: string; name: string; names?: Record<string, string>; adult: boolean; version: number; installed: number | null; site: string; elsewhere?: true; unavailable?: true };
type Repository = { url: string; name: string; failed?: true; sources: Offer[] };
type State = { repositories: Repository[]; others: Offer[] };
type Answer = { ok: true; state: State } | { ok: false; code: string; hosts?: string[] };
const ask = sourceRepositories as unknown as ((action: string, ...args: unknown[]) => Promise<Answer>) | null;
export const repositoriesOffered = !!ask;

const PAD = 'px-[20px] @max-[480.02px]/settings-panel:px-[15px]';
const nameIn = (source: Offer) => source.names?.[getLang()] ?? source.name;
const ERRORS = ['address', 'unreachable', 'no-index', 'already'];

export function RepositoriesSection() {
  const t = useT();
  const [state, setState] = useState<State | null>(null);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState<{ at: string; line: string } | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const take = (answer: Answer) => { if (live.current && answer.ok) setState(answer.state); return answer; };
    ask!('state').then(take).then((answer) => { if (answer.ok && answer.state.repositories.length) return ask!('refresh').then(take); return null; }).catch(() => {});
    return () => { live.current = false; };
  }, []);

  // One ask at a time, `at` the row it is of (its button busy meanwhile, and its line where it fails). Whether it was done.
  const run = useCallback(async (at: string, line: string, ...args: [string, ...unknown[]]): Promise<Answer> => {
    setBusy(at);
    setFailed(null);
    const answer = await ask!(...args).catch((): Answer => ({ ok: false, code: 'failed' }));
    if (live.current) {
      setBusy('');
      if (answer.ok) setState(answer.state);
      else if (answer.code !== 'hosts') setFailed({ at, line: ERRORS.includes(answer.code) && at === 'add' ? t(`repo.err.${answer.code}`) : line });
    }
    return answer;
  }, [t]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!address.trim() || busy) return;
    if (!await confirmNotice({ title: t('repo.add_title'), body: t('repo.add_body'), detail: address.trim(), ok: t('repo.add') })) return;
    if ((await run('add', t('repo.err.unreachable'), 'add', address)).ok) setAddress('');
  };
  const removeRepository = async ({ url, name }: Repository) => {
    if (await confirmNotice({ title: t('repo.remove_title'), body: t('repo.remove_body'), detail: name, ok: t('browse.remove') })) await run(url, t('repo.err.failed'), 'remove', url);
  };
  const install = async (url: string, source: Offer, accepted?: string[]) => {
    const answer = await run(`${url} ${source.id}`, t('repo.err.failed'), 'install', url, source.id, accepted);
    if (answer.ok || answer.code !== 'hosts') return;
    const hosts = answer.hosts ?? [];
    if (await confirmNotice({ title: t('repo.hosts_title', { source: nameIn(source) }), body: t('repo.hosts_body'), detail: hosts.join(', '), ok: t('repo.update') })) await install(url, source, hosts);
  };
  const removeSource = async (at: string, source: Offer) => {
    if (await confirmNotice({ title: t('repo.uninstall_title', { source: nameIn(source) }), body: t('repo.uninstall_body'), ok: t('browse.remove'), danger: true })) await run(at, t('repo.err.failed'), 'uninstall', source.id);
  };

  const line = (at: string) => failed?.at === at && <span role="alert" className="text-11.5 leading-[1.6] text-destructive">{failed.line}</span>;
  const rows = (url: string, sources: Offer[]) => sources.map((s) => {
    const at = `${url} ${s.id}`, name = nameIn(s), here = s.installed != null;
    return (
      <div key={s.id} role="listitem" data-offer={s.id} className="flex flex-wrap items-center justify-between gap-x-[12px] gap-y-[8px] border-0 border-t border-solid border-border py-[10px] pr-[10px] pl-[12px]">
        <div className="grid min-w-0 flex-1 gap-[2px]">
          <span className="flex min-w-0 flex-wrap items-center gap-x-[8px] gap-y-[4px] text-12 leading-[1.45] font-semibold text-foreground [overflow-wrap:anywhere]">
            {name}{s.adult && <Badge variant="quiet" size="xs">18+</Badge>}
          </span>
          <span className="min-w-0 text-11 leading-[1.5] text-muted-foreground [overflow-wrap:anywhere]">
            {s.unavailable && !here ? t('repo.unavailable') : `${s.site} · ${t('repo.version', { n: s.installed ?? s.version })}`}
          </span>
          {line(at)}
        </div>
        <div className="flex flex-none gap-[8px]">
          {s.elsewhere ? <span className="text-11 text-muted-foreground">{t('repo.installed')}</span> : (
            <>
              {!s.unavailable && (!here || s.version > s.installed!) && (
                <Button variant={here ? 'solid' : 'subtle'} size="sm" coarse="40" data-action={here ? 'update' : 'install'} aria-label={`${t(here ? 'repo.update' : 'repo.install')}: ${name}`}
                  disabled={!!busy} aria-busy={busy === at || undefined} onClick={() => install(url, s)}>{t(here ? 'repo.update' : 'repo.install')}</Button>
              )}
              {here && <Button variant="subtle" size="sm" coarse="40" data-action="uninstall" aria-label={`${t('browse.remove')}: ${name}`} disabled={!!busy}
                onClick={() => removeSource(at, s)}>{t('browse.remove')}</Button>}
            </>
          )}
        </div>
      </div>
    );
  });

  return (
    <Section id="browseRepositories" title={t('repo.title')}>
      <form onSubmit={add} className={`grid gap-[8px] pt-[14px] pb-[16px] ${PAD}`}>
        <label htmlFor="repositoryAddress" className="text-11.5 leading-[1.6] text-muted-foreground">{t('repo.desc')}</label>
        <div className="flex gap-[8px]">
          <Input id="repositoryAddress" type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://" className="flex-1" value={address}
            onChange={(e) => { setAddress(e.target.value); setFailed(null); }} />
          <Button type="submit" variant="solid" id="repositoryAdd" disabled={!address.trim() || !!busy} aria-busy={busy === 'add' || undefined}>{t('repo.add')}</Button>
        </div>
        {line('add')}
      </form>
      {!!state && (state.repositories.length > 0 || state.others.length > 0) && (
        <div className={`grid gap-[10px] pb-[18px] ${PAD}`}>
          {state.repositories.map((r) => (
            <Card key={r.url} variant="inset" data-repository={r.url}>
              <div className="flex items-center justify-between gap-[12px] py-[10px] pr-[10px] pl-[12px]">
                <div className="grid min-w-0 gap-[2px]">
                  <span className="text-12.5 leading-[1.4] font-semibold text-foreground [overflow-wrap:anywhere]">{r.name}</span>
                  {r.failed && <span className="text-11 leading-[1.5] text-muted-foreground">{t('repo.err.unreachable')}</span>}
                  {!r.sources.length && <span className="text-11 leading-[1.5] text-muted-foreground">{t('repo.empty')}</span>}
                  {line(r.url)}
                </div>
                <Button variant="subtle" size="sm" coarse="40" className="flex-none" data-action="remove-repository" aria-label={`${t('browse.remove')}: ${r.name}`} disabled={!!busy}
                  onClick={() => removeRepository(r)}>{t('browse.remove')}</Button>
              </div>
              <div role="list" aria-label={r.name}>{rows(r.url, r.sources)}</div>
            </Card>
          ))}
          {state.others.length > 0 && (
            <Card variant="inset" data-repository="">
              <div className="py-[10px] pr-[10px] pl-[12px] text-12.5 leading-[1.4] font-semibold text-foreground">{t('repo.others')}</div>
              <div role="list" aria-label={t('repo.others')}>{rows('', state.others)}</div>
            </Card>
          )}
        </div>
      )}
    </Section>
  );
}
