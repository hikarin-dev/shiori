// An item of a source (browse?source=…&item=…), as the engine's item() gives it: its cover, title, the
// source's name, its tags, and its chapters in the source's order, a locked one marked. A single work (no
// chapters) shows the same less the list, with Read and Download. Laid out as the overview's hero (./browse.css).
// The item is known by its own ref from then on: answered under another than the address's, the address takes it in
// place (no new entry; its view drawn from the same answer, ./data.ts useItem).
//
// A chapter's row (a single work's Read) opens it in the reader: the gallery the library has for it, or one made
// temporary for it (@lib/browse-read.js open: a request or two to the source), the row showing it is busy meanwhile
// and the engine's line if it fails. A single work's Download starts the app's own download job for that gallery
// (services.js CACHE_ALL_PAGES), made first as Read makes it; it is the library's from then on. A chapter the library
// holds as its own with pages is marked In library (the library's lookup, @lib/api.js galleries.findSource; a series'
// empty chapters are the library's too), and one it holds at all opens the library's copy. A locked chapter is not pressable.
//
// A series' Download (First chapter, Latest chapter or All chapters, as the overview's asks) and a chapter row's own Download (an icon at the row's
// end) make those chapters the library's, joined in its series, and start the app's own download job for each that
// lacks pages (@lib/browse-series.js download). A row follows its chapter's job as the overview's rows do (their store,
// ../overview/jobs.ts): its line while it runs or has just ended, its Download a Stop meanwhile; a chapter the library
// holds whole has no Download (its place kept, so the rows' ends line up).
//
// Where the source answers that it wants the person signed in (the item, a chapter, a download) and this window can
// sign in to it (the desktop app's), Sign in stands beside the line: the source's sign-in window; once it is closed,
// the item is read again and what failed tried again.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Download, Lock } from 'lucide-react';
import * as platform from '@lib/platform.js';
import { open } from '@lib/browse-read.js';
import { download as downloadChapters } from '@lib/browse-series.js';
import { formatBytes, formatCount } from '@lib/format.js';
import { StopIcon } from '@/components/stop-icon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { Tag } from '@/components/ui/tag';
import { Eyebrow } from '@/components/ui/text';
import { askSeriesDownload, intent, rpc } from '@/lib/gallery-actions';
import type { Translate } from '@/lib/i18n';
import { jobView } from '@/lib/job-view';
import { goTo } from '@/lib/links';
import { cn } from '@/lib/utils';
import { createChapterJobs, isEnded, type ChapterJobs } from '../overview/jobs';
import { accounts, useSignedChange } from '@/lib/source-accounts';
import { addressOf, codeOf, failureLine, sourceName, sources, useHeld, useItem, type Chapter, type Held, type Item } from './data';
import { Back, CoverBox, Failure } from './parts';

type Act = 'read' | 'download';
type Opening = { ref: string | null; what?: Act; failed: { ref: string; what: Act; chapter?: Chapter; error: unknown } | null };
const opener = open as unknown as (source: string, item: Item, chapter?: Chapter) => Promise<string>;
const downloader = downloadChapters as unknown as (source: string, item: Item, chapters?: Chapter[]) => Promise<number>;

// Opening a chapter (or the work itself: its own ref) in the reader, or downloading the work, a chapter or the whole
// series (its own ref), one at a time.
function useOpen(source: string, item: Item | undefined, held: Map<string, Held> | undefined) {
  const navigate = useNavigate();
  const [state, setState] = useState<Opening>({ ref: null, failed: null });
  const act = (what: Act) => async (ref: string, chapter?: Chapter) => {
    if (!item || state.ref != null) return;
    setState({ ref, what, failed: null });
    try {
      if (what === 'download' && item.chapters) await downloader(source, item, chapter ? [chapter] : undefined);
      else {
        const gid = held?.get(ref)?.gid ?? await opener(source, item, chapter);
        if (what === 'read') goTo(navigate, `reader?g=${encodeURIComponent(gid)}`);
        else await rpc({ type: 'CACHE_ALL_PAGES', galleryId: gid, source });
      }
    } catch (error) {
      setState({ ref: null, failed: { ref, what, chapter, error } });
      return;
    }
    setState({ ref: null, failed: null });
  };
  const read = act('read'), download = act('download');
  // What failed, tried again (once a sign-in window has closed).
  const retry = () => { const f = state.failed; if (f) (f.what === 'read' ? read : download)(f.ref, f.chapter); };
  return { ...state, read, download, retry };
}

// Sign in, beside a line saying the source wants it, where this window can sign in and the source's site has accounts:
// the source's sign-in window (@/lib/source-accounts); once it is closed, what the page read of the source is read again
// and `onClosed` (what failed, tried again).
const signsIn = (source: string, error: unknown) => accounts.offered && codeOf(error) === 'sign-in' && !!sources().find((s) => s.id === source)?.signIn;
function SignIn({ t, source, onClosed }: { t: Translate; source: string; onClosed?: () => void }) {
  const [busy, setBusy] = useState(false);
  const changed = useSignedChange();
  return (
    <Button variant="quiet" size="compact" coarse="40" className="browse-sign-in shrink-0" data-action="sign-in" disabled={busy} aria-busy={busy || undefined}
      onClick={async () => {
        setBusy(true);
        try { await accounts.signIn(source); } catch { /* the line stays */ }
        setBusy(false);
        changed(source);
        onClosed?.();
      }}>{t('browse.sign_in')}</Button>
  );
}

// The jobs of the item's galleries (a chapter's download), as the overview keeps its rows'; the library's marks read
// again as one ends.
function useChapterJobs() {
  const client = useQueryClient();
  const [jobs] = useState(() => createChapterJobs({ jobs: platform.jobs as never, now: Date.now,
    reread: () => { client.invalidateQueries({ queryKey: ['browse', 'held'] }).catch(() => {}); } }));
  useEffect(() => { jobs.start(); return () => jobs.stop(); }, [jobs]);
  return jobs;
}
const NO_JOB = () => () => {};
function useJob(jobs: ChapterJobs, gid: string | undefined) {
  const follow = useCallback((cb: () => void) => (gid ? jobs.subscribe(gid, cb) : NO_JOB()), [jobs, gid]);
  return useSyncExternalStore(follow, () => (gid ? jobs.get(gid) : null));
}
const formats = (t: Translate) => ({ t, count: (n: number) => formatCount(n), bytes: (n: number) => formatBytes(n) });

function InLibrary({ t }: { t: Translate }) {
  return <Badge variant="quiet" size="xs" className="browse-held">{t('browse.in_library')}</Badge>;
}

function ChapterRow({ t, source, chapter, held, jobs, busy, downloading, idle, failed, onRead, onDownload, onRetry }: {
  t: Translate; source: string; chapter: Chapter; held?: Held; jobs: ChapterJobs; busy: boolean; downloading: boolean; idle: boolean; failed: unknown;
  onRead: () => void; onDownload: () => void; onRetry: () => void;
}) {
  const owned = !!held && !held.temp && held.pages;
  const job = useJob(jobs, held?.gid);
  const shown = job?.kind === 'download' ? job : null;
  const running = !!shown && !isEnded(shown);
  const line = shown ? jobView(shown, formats(t))?.label : null;
  const words = <span className="min-w-0 flex-1 truncate text-13 leading-[1.25]">{chapter.title}</span>;
  if (chapter.locked) {
    return (
      <li data-ref={chapter.ref} data-locked="">
        <Card variant="row" className="flex min-h-[38px] items-center gap-[10px] px-[12px] py-[8px] text-muted-dim">
          {words}
          <Lock className="size-[14px] shrink-0" role="img" aria-label={t('browse.locked')} data-tip={t('browse.locked')} />
        </Card>
      </li>
    );
  }
  const tip = running ? t('card.tip_stop_dl') : t('browse.download');
  return (
    <li data-ref={chapter.ref} data-held={owned ? '' : undefined}>
      <Card variant="row" hover className="flex items-center">
        <button type="button" className="browse-chapter flex min-h-[38px] min-w-0 flex-1 items-center pointer-coarse:min-h-[44px] gap-[10px] py-[8px] pl-[12px] pr-[6px]"
          disabled={busy || downloading} aria-busy={busy || undefined} onClick={onRead}>
          {words}
          {line && <span className="browse-job shrink-0 text-12 text-muted-foreground tabular-nums">{line}</span>}
          {failed != null && <span className="browse-failure shrink-0 text-12 text-muted-foreground" role="status">{failureLine(t, failed)}</span>}
          {owned && <InLibrary t={t} />}
          {busy && <Spinner size="sm" className="shrink-0" />}
        </button>
        {failed != null && signsIn(source, failed) && <SignIn t={t} source={source} onClosed={onRetry} />}
        {/* Its Download (its Stop while its download runs); a chapter held whole keeps the button's place. */}
        <Button variant="ghost" tone="warning" rest="tone" size="icon" coarse="44"
          className={cn('browse-chapter-download mr-[5px] shrink-0 pointer-coarse:mr-0', running && 'cancelling', !running && owned && held!.whole && 'invisible')}
          aria-label={tip} data-tip={tip} disabled={!running && (!idle || (owned && held!.whole))} aria-busy={downloading || undefined}
          onClick={() => (running ? intent.stopDownload(held!.gid).catch(() => {}) : onDownload())}>
          {running ? <StopIcon className="size-[13px]" /> : downloading ? <Spinner size="sm" /> : <Download />}
        </Button>
      </Card>
    </li>
  );
}

export function ItemView({ t, source, itemRef }: { t: Translate; source: string; itemRef: string }) {
  const navigate = useNavigate();
  const { data: item, error, refetch } = useItem(source, itemRef);
  useEffect(() => {
    if (item && item.ref !== itemRef) navigate(`/${addressOf({ kind: 'item', source, ref: item.ref })}`, { replace: true });
  }, [item, itemRef, source, navigate]);
  const refs = item ? (item.chapters ? item.chapters.filter((c) => !c.locked).map((c) => c.ref) : [item.ref]) : null;
  const { data: held } = useHeld(source, refs);
  const opening = useOpen(source, item, held);
  const jobs = useChapterJobs();
  const failedOf = (ref: string) => (opening.failed?.ref === ref ? opening.failed.error : null);
  // A series' Download, asked as the overview's (askSeriesDownload): its first chapter not locked, its latest, or all
  // (every chapter not locked that the library doesn't hold whole); First and Latest as that row's Download.
  const unlocked = item?.chapters?.filter((c) => !c.locked) ?? [];
  const wanting = (c: Chapter | undefined) => !!c && !(held?.get(c.ref) && !held.get(c.ref)!.temp && held.get(c.ref)!.whole);
  const wanted = unlocked.filter(wanting);
  const downloadSeries = async () => {
    if (!item || opening.ref != null || !wanted.length) return;
    const first = unlocked[0], latest = unlocked[unlocked.length - 1];
    const picked = await askSeriesDownload({ first: wanting(first), latest: wanting(latest), all: wanted.length, detail: item.title });
    if (picked === 'all') await opening.download(item.ref);
    else if (picked) { const c = picked === 'first' ? first : latest; await opening.download(c.ref, c); }
  };
  return (
    <div className="browse-item" data-item={item?.ref ?? itemRef}>
      <Back t={t} />
      <section className="browse-hero">
        <div className="browse-cover"><CoverBox source={source} value={item?.cover} wanted /></div>
        <div className="browse-info">
          {error ? (
            <div className="flex flex-wrap items-center gap-[10px]">
              <Failure t={t} error={error} onRetry={() => refetch()} />
              {signsIn(source, error) && <SignIn t={t} source={source} />}
            </div>
          ) : item && (
              <>
                <h1 className="m-0 text-20 leading-[1.2] font-bold [overflow-wrap:anywhere] text-foreground">{item.title}</h1>
                <div className="text-12 text-muted-foreground">{sourceName(source)}</div>
                {!!item.tags?.length && (
                  <div className="flex flex-wrap gap-[5px]">{item.tags.map((tag) => <Tag key={tag} size="md">{tag}</Tag>)}</div>
                )}
                {item.chapters && (
                  <div className="flex flex-wrap items-center gap-[10px]">
                    <Button id="browseDownload" variant="secondary" size="md" coarse="44" disabled={opening.ref != null || !wanted.length}
                      aria-busy={opening.ref === item.ref || undefined} onClick={downloadSeries}>
                      <Download />
                      {t('browse.download')}
                      {opening.ref === item.ref && <Spinner size="sm" />}
                    </Button>
                    {failedOf(item.ref) != null && <span className="browse-failure text-12 text-muted-foreground" role="status">{failureLine(t, failedOf(item.ref))}</span>}
                    {signsIn(source, failedOf(item.ref)) && <SignIn t={t} source={source} onClosed={opening.retry} />}
                  </div>
                )}
                {!item.chapters && (
                  <div className="flex flex-wrap items-center gap-[10px]">
                    <Button id="browseRead" variant="solid" size="md" coarse="44" disabled={opening.ref != null} aria-busy={opening.what === 'read' || undefined}
                      onClick={() => opening.read(item.ref)}>
                      {t('browse.read')}
                      {opening.what === 'read' && <Spinner size="sm" />}
                    </Button>
                    <Button id="browseDownload" variant="secondary" size="md" coarse="44" disabled={opening.ref != null} aria-busy={opening.what === 'download' || undefined}
                      onClick={() => opening.download(item.ref)}>
                      <Download />
                      {t('browse.download')}
                      {opening.what === 'download' && <Spinner size="sm" />}
                    </Button>
                    {held?.get(item.ref) && !held.get(item.ref)!.temp && held.get(item.ref)!.pages && <InLibrary t={t} />}
                    {failedOf(item.ref) != null && <span className="browse-failure text-12 text-muted-foreground" role="status">{failureLine(t, failedOf(item.ref))}</span>}
                    {signsIn(source, failedOf(item.ref)) && <SignIn t={t} source={source} onClosed={opening.retry} />}
                  </div>
                )}
              </>
            )}
        </div>
      </section>
      {item?.chapters && (
        <>
          <Eyebrow as="h2" size="md" className="m-0 mb-[12px] flex items-baseline gap-[8px]">
            {t('browse.chapters')}
            <span className="font-normal tracking-normal text-muted-dim tabular-nums">{formatCount(item.chapters.length)}</span>
          </Eyebrow>
          <ol className="m-0 flex list-none flex-col gap-[6px] p-0">
            {item.chapters.map((c, i) => (
              <ChapterRow key={`${i}:${c.ref}`} t={t} source={source} chapter={c} held={held?.get(c.ref)} jobs={jobs} busy={opening.ref === c.ref && opening.what === 'read'}
                downloading={opening.ref === c.ref && opening.what === 'download'} idle={opening.ref == null} failed={failedOf(c.ref)}
                onRead={() => opening.read(c.ref, c)} onDownload={() => opening.download(c.ref, c)} onRetry={opening.retry} />
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
