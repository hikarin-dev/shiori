// An item of a source (browse?source=…&item=…), as the engine's item() gives it, drawn as the overview draws a
// gallery, with the overview's own pieces (../overview/gallery.css: the page's column, the hero, the cover blurred
// behind the page; the title's box; the buttons; ../overview/details.tsx: the details line and the tags' table), in
// the overview's order: the title (its title in Japanese under it), the buttons, the details (the category, rating,
// pages, In library where the library holds it, as the overview says Translated; when it was posted), the tags (from
// its `details` in the library's terms, or its tags as plain tags; one its source's search takes, a link to that
// search of it); then its chapters in the source's order, a locked
// one marked. The buttons are the overview's: Read from start (a series': its first chapter not locked), Download,
// and Source, which opens its page at the source in a new tab. A single work (no chapters) shows the same less the
// list, and its pages' thumbnails where its source gives them (./thumbs.tsx: a tile pressed reads from that page).
// Its source is named in the header (./place.tsx Trail), nowhere else.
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
// ../overview/jobs.ts): its bar over its line (JobBar: the overview rows' own) while it runs or has just ended, its
// Download a Stop meanwhile; a chapter the library holds whole has no Download (its place kept, so the rows' ends line
// up). A single work's download shows the same bar right after its buttons (after Source), its Download its Stop
// meanwhile (as wide either way, so nothing beside it moves).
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
import { getLang } from '@lib/i18n.js';
import { StopIcon } from '@/components/stop-icon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { InlineEdit } from '@/components/ui/inline-edit';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { Eyebrow } from '@/components/ui/text';
import { askSeriesDownload, intent, rpc } from '@/lib/gallery-actions';
import type { Translate } from '@/lib/i18n';
import { jobView, type JobNews, type JobView } from '@/lib/job-view';
import { goTo } from '@/lib/links';
import { tagToken } from '@/lib/library-search';
import { cn } from '@/lib/utils';
import { MetaLine, TagTable } from '../overview/details';
import { DownloadIcon, OpenIcon, ReadIcon } from '../overview/icons';
import { createChapterJobs, isEnded, type ChapterJobs } from '../overview/jobs';
import { altTitle, relTime, stampOf, tagRows, type MetaItem } from '../overview/view';
import { accounts, useSignedChange } from '@/lib/source-accounts';
import { addressOf, codeOf, failureLine, searchIn, sourceName, sources, useHeld, useItem, useLink, type Chapter, type Held, type Item, type Tagged } from './data';
import { heldCover, useCover } from './covers';
import { Failure } from './parts';
import { Thumbs } from './thumbs';

type Act = 'read' | 'download';
// (`made`: the gallery a download was started for, by its ref, known here before the library's lookup has it.)
type Opening = { ref: string | null; what?: Act; failed: { ref: string; what: Act; chapter?: Chapter; error: unknown } | null; made: Record<string, string> };
const opener = open as unknown as (source: string, item: Item, chapter?: Chapter, given?: { cover: Promise<Blob | null> | null }) => Promise<string>;
const downloader = downloadChapters as unknown as (source: string, item: Item, chapters?: Chapter[]) => Promise<number>;

// Opening a chapter (or the work itself: its own ref) in the reader (at page `page`, where one is said), or downloading
// the work, a chapter or the whole series (its own ref), one at a time.
function useOpen(source: string, item: Item | undefined, held: Map<string, Held> | undefined) {
  const navigate = useNavigate();
  const [state, setState] = useState<Opening>({ ref: null, failed: null, made: {} });
  const act = (what: Act) => async (ref: string, chapter?: Chapter, page?: number) => {
    if (!item || state.ref != null) return;
    setState((was) => ({ ...was, ref, what, failed: null }));
    try {
      if (what === 'download' && item.chapters) await downloader(source, item, chapter ? [chapter] : undefined);
      else {
        // (the cover the page shows, not asked for again)
        const gid = held?.get(ref)?.gid ?? await opener(source, item, chapter, { cover: heldCover(source, item.cover) });
        if (what === 'read') goTo(navigate, `reader?g=${encodeURIComponent(gid)}${page ? `&page=${page}` : ''}`);
        else {
          setState((was) => ({ ...was, made: { ...was.made, [ref]: gid } }));
          await rpc({ type: 'CACHE_ALL_PAGES', galleryId: gid, source });
        }
      }
    } catch (error) {
      setState((was) => ({ ...was, ref: null, what: undefined, failed: { ref, what, chapter, error } }));
      return;
    }
    setState((was) => ({ ...was, ref: null, what: undefined, failed: null }));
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
// A gallery's download as it is shown: its latest news while it runs or has just ended (the store's 4 s), and whether it runs.
function downloadOf(t: Translate, job: JobNews | null | undefined): { view: JobView | null; running: boolean } {
  const shown = job?.kind === 'download' ? job : null;
  return { view: shown ? jobView(shown, formats(t)) : null, running: !!shown && !isEnded(shown) };
}
// A job's state as the overview's rows show one: its bar (no figure yet: the travelling block; the success colour once
// done) over its line (browse.css .browse-job-bar: a width of its own, so the line's words changing move nothing).
function JobBar({ view, className }: { view: JobView; className?: string }) {
  return (
    <span className={cn('browse-job-bar', className)}>
      <Progress value={view.pct ?? null} done={view.done} aria-label={view.label || undefined} className="prog-track"
        indicatorClassName={cn('prog-fill', view.done && 'done')} />
      <span className="browse-job tabular-nums">{view.label}</span>
    </span>
  );
}

// The item's tags in the library's terms: its details', else its tags as plain tags.
const tagsOf = (item: Item): Tagged[] => item.details?.tags ?? (item.tags ?? []).map((name) => ({ type: 'tag', name }));
// The details line as the overview's (../overview/view.ts heroMeta, the same items, words and tips): the category and
// rating, the page count, and In library (`inLibrary`: the library holds it with pages) where the overview says
// Translated, in its look; when it was posted on a line of its own. Nothing to edit or press.
function detailsLine(t: Translate, item: Item, tags: Tagged[], inLibrary: boolean): MetaItem[][] {
  const names = (type: string) => tags.filter((tg) => tg.type === type).map((tg) => tg.name).join(', ');
  const line: MetaItem[] = [];
  if (names('category')) line.push({ icon: 'category', text: names('category'), tip: t('filter.category'), cls: 'cap' });
  if (names('rating')) line.push({ icon: 'rating', text: names('rating'), tip: t('filter.rating'), cls: 'cap' });
  const pages = item.chapters ? 0 : Number(item.details?.numPages ?? item.length) || 0;
  if (pages) line.push({ icon: 'pages', text: `${formatCount(pages)} ${t('card.pages')}` });
  if (inLibrary) line.push({ icon: 'library', text: t('browse.in_library'), cls: 'done browse-held' });
  const posted = Number(item.details?.posted) || 0;
  const dates: MetaItem[] = posted ? [{ icon: 'posted', text: stampOf(posted * 1000), tip: `${t('ov.posted')} · ${relTime(posted, getLang(), Date.now())}` }] : [];
  return [line, dates].filter((l) => l.length);
}
// The tags as the overview's table: a row per kind it shows, a chip of a kind its source's search takes (`takes`:
// app/js/browse.js tagsOf) a link to that search of it (./data.ts searchIn), as the overview's lead to the library's.
const tableOf = (t: Translate, tags: Tagged[], source: string, takes: string[]) => {
  const rows = tagRows(tags, new Map(), () => '', { t, compact: (n: number) => formatCount(n) }).map((row) => ({ ...row,
    chips: row.chips.map((c) => ({ ...c, href: takes.includes(c.type) ? addressOf(searchIn(source, tagToken(c.type, c.name))) : undefined })) }));
  return rows.length ? rows : null;
};

// Source: the item's own page at its source in a new tab (in the desktop app, the person's browser), as the overview's
// Source button for a gallery (its icon, words and tip); none where the source gives no link.
function SourceLink({ t, source, itemRef }: { t: Translate; source: string; itemRef: string }) {
  const { data: href } = useLink(source, itemRef);
  if (!href) return null;
  return (
    <Button id="browseSource" variant="secondary" size="md" className="ov-btn" href={href} target="_blank" rel="noopener noreferrer" data-tip={`${sourceName(source)}: ${href}`}>
      <OpenIcon /><span>{t('page.source')}</span>
    </Button>
  );
}

// The item's cover in the overview's box, and the same blurred behind the page (the overview's backdrop).
function Cover({ source, value }: { source: string; value?: string | null }) {
  const shown = useCover(source, value, true);
  const landscape = !!shown?.fit.landscape;
  return (
    <>
      <div className="ov-backdrop" aria-hidden="true" style={shown ? { backgroundImage: `url("${shown.src}")` } : undefined} />
      <div className={cn('series-cover browse-cover', landscape && 'landscape')}>
        {shown && <img className={cn('ov-thumb', landscape && 'landscape')} alt="" draggable={false} src={shown.src} />}
      </div>
    </>
  );
}

function InLibrary({ t }: { t: Translate }) {
  return <Badge variant="quiet" size="xs" className="browse-held">{t('browse.in_library')}</Badge>;
}

function ChapterRow({ t, source, chapter, held, jobs, busy, downloading, idle, failed, onRead, onDownload, onRetry }: {
  t: Translate; source: string; chapter: Chapter; held?: Held; jobs: ChapterJobs; busy: boolean; downloading: boolean; idle: boolean; failed: unknown;
  onRead: () => void; onDownload: () => void; onRetry: () => void;
}) {
  const owned = !!held && !held.temp && held.pages;
  const { view, running } = downloadOf(t, useJob(jobs, held?.gid));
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
          {view && <JobBar view={view} />}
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
  // A single work's own download (its gallery: the library's, else the one Download just made).
  const single = item && !item.chapters ? held?.get(item.ref)?.gid ?? opening.made[item.ref] : undefined;
  const { view: singleJob, running: singleRuns } = downloadOf(t, useJob(jobs, single));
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
  // Read from start: a series' first chapter not locked, a single work itself.
  const startRef = item ? (item.chapters ? unlocked[0]?.ref : item.ref) : undefined;
  const reading = opening.what === 'read' && opening.ref != null && opening.ref === startRef;
  const own = item && !item.chapters ? held?.get(item.ref) : undefined;
  const meta = item ? detailsLine(t, item, tagsOf(item), !!own && !own.temp && !!own.pages) : [];
  const tags = item ? tableOf(t, tagsOf(item), source, sources().find((s) => s.id === source)?.tags ?? []) : null;
  return (
    <div className="ov-wrap browse-item" data-item={item?.ref ?? itemRef}>
      <section className="ov-hero browse-hero">
        <Cover source={source} value={item?.cover} />
        <div className="series-info browse-info">
          {error ? (
            <div className="flex flex-wrap items-center gap-[10px]">
              <Failure t={t} error={error} onRetry={() => refetch()} />
              {signsIn(source, error) && <SignIn t={t} source={source} />}
            </div>
          ) : item && (
              <>
                {/* (The overview's title: its box, not edited here; the page's heading for a reader of the page.) */}
                <div className="series-title-wrap">
                  <h1 className="sr-only">{item.title}</h1>
                  <InlineEdit size="title" readOnly value={item.title} id="browseTitle" />
                </div>
                {altTitle({ japanese: item.details?.japanese }, item.title, getLang()) && <div className="ov-subtitle">{item.details!.japanese}</div>}
                <div className="series-actions">
                  <Button id="browseRead" variant="solid" size="md" className="ov-btn primary" disabled={opening.ref != null || startRef == null} aria-busy={reading || undefined}
                    onClick={() => (item.chapters ? opening.read(unlocked[0].ref, unlocked[0]) : opening.read(item.ref))}>
                    <ReadIcon /><span>{t('ov.read_start')}</span>
                    {reading && <Spinner size="sm" />}
                  </Button>
                  {item.chapters ? (
                    <Button id="browseDownload" variant="secondary" size="md" className="ov-btn" disabled={opening.ref != null || !wanted.length}
                      aria-busy={opening.ref === item.ref || undefined} onClick={downloadSeries}>
                      <DownloadIcon /><span>{t('ov.download')}</span>
                      {opening.ref === item.ref && <Spinner size="sm" />}
                    </Button>
                  ) : (
                    // Download, its Stop while its download runs: both faces in one place, the button as wide as the wider.
                    <Button id="browseDownload" variant="secondary" size="md" className={cn('ov-btn', singleRuns && 'cancelling')}
                      disabled={!singleRuns && opening.ref != null} aria-busy={opening.what === 'download' || undefined}
                      data-tip={singleRuns ? t('card.tip_stop_dl') : undefined}
                      onClick={() => (singleRuns ? intent.stopDownload(single!).catch(() => {}) : opening.download(item.ref))}>
                      <span className="browse-faces">
                        <span className={cn(singleRuns && 'invisible')} aria-hidden={singleRuns || undefined}>
                          <DownloadIcon /><span>{t('ov.download')}</span>{opening.what === 'download' && <Spinner size="sm" />}
                        </span>
                        <span className={cn(!singleRuns && 'invisible')} aria-hidden={!singleRuns || undefined}><StopIcon className="size-[13px]" /><span>{t('tasks.stop')}</span></span>
                      </span>
                    </Button>
                  )}
                  <SourceLink t={t} source={source} itemRef={item.ref} />
                  {singleJob && <JobBar view={singleJob} className="browse-item-job" />}
                  {failedOf(item.ref) != null && <span className="browse-failure self-center text-12 text-muted-foreground" role="status">{failureLine(t, failedOf(item.ref))}</span>}
                  {signsIn(source, failedOf(item.ref)) && <SignIn t={t} source={source} onClosed={opening.retry} />}
                </div>
                {meta.length > 0 && <div className="ov-meta">{meta.map((line, i) => <MetaLine key={i} items={line} />)}</div>}
                {tags && <TagTable t={t} rows={tags} />}
              </>
            )}
        </div>
      </section>
      {item && !item.chapters && item.thumbs && (
        <Thumbs t={t} source={source} itemRef={item.ref} count={Number(item.details?.numPages ?? item.length) || 0}
          onRead={(page) => opening.read(item.ref, undefined, page)} />
      )}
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
