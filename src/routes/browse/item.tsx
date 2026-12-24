// An item of a source (browse?source=…&item=…), as the engine's item() gives it, drawn as the overview draws a
// gallery, with the overview's own pieces (../overview/gallery.css: the page's column, the hero, the cover blurred
// behind the page; the title's box; the buttons; ../overview/details.tsx: the details line and the tags' table), in
// the overview's order: the title (its title in Japanese under it), the buttons, the details (the category, rating,
// pages, In library where the library holds it, as the overview says Translated; when it was posted), the tags (from
// its `details` in the library's terms, or its tags as plain tags; one its source's search takes, a link to that
// search of it); then its chapters, the last first unless turned round (order-button.tsx), a locked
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
// A series in several versions (its languages, their groups: @/lib/versions) shows one of them, chosen at the end of its
// chapters' heading as on the overview; a language not read yet is asked of the source as it is picked (./data.ts
// loadLanguage). A single work's versions are works of their own at the source: the dropdown stands at the end of its
// pages' heading, and one picked is read, then shown in this one's place.
//
// A chapter's pages open under its row as the overview's do (its arrow, ../overview/gallery.css .ch-expand, .ch-pages; the
// ones left open, open again on Back): their thumbnails where its source gives a chapter's (`thumbs`: ./thumbs.tsx), else
// those of its pages the library holds, a temporary gallery's too (the overview's own page grid). With neither, the row
// has no arrow; it stands before Download, so one that comes moves no button.
//
// A series' Download (First chapter, or Next chapter where those before it are saved; Latest chapter or All chapters:
// as the overview's asks, ./download.ts) and a chapter row's own Download (an icon at the row's
// end) make those chapters the library's, joined in its series, and start the app's own download job for each that
// lacks pages (@lib/browse-series.js download). A row follows its chapter's job as the overview's rows do (their store,
// ../overview/jobs.ts): its bar over its line (JobBar: the overview rows' own) while it runs or has just ended, its
// Download a Stop meanwhile; a chapter the library holds whole has no Download (its place kept, so the rows' ends line
// up). A single work's download shows the same bar right after its buttons (after Source), its Download its Stop
// meanwhile (as wide either way, so nothing beside it moves).
//
// Where the source answers that its site wants something of the person themselves (the item, a chapter, a download),
// the button for it stands beside the line (./asked.tsx: Sign in, or Open site).
import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import { Download, Lock } from 'lucide-react';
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
import { OrderButton, type ChapterOrder } from '@/components/order-button';
import { VersionSelect } from '@/components/version-select';
import { alertNotice, askDownload, intent, rpc, type How } from '@/lib/gallery-actions';
import type { Translate } from '@/lib/i18n';
import { jobView, type JobNews, type JobView } from '@/lib/job-view';
import { goTo } from '@/lib/links';
import { tagToken } from '@/lib/library-search';
import { cn } from '@/lib/utils';
import { releaseLabel, versionLabel, worksView, type Version } from '@/lib/versions';
import { Backdrop } from '../overview/backdrop';
import { MetaLine, TagTable } from '../overview/details';
import { rowsOpenedAt, usePageGrids } from '../overview/grids';
import { DownIcon, DownloadIcon, OpenIcon, ReadIcon } from '../overview/icons';
import { isEnded, type ChapterJobs } from '../overview/jobs';
import { PageGrid, type GridEngine } from '../overview/parts';
import { altTitle, relTime, stampOf, tagRows, type MetaItem } from '../overview/view';
import { addressOf, failureLine, itemQuery, lacks, loadLanguage, searchIn, sourceName, sources, useHeld, useItem, useLink, useVersion, versionOf, type Chapter, type Held, type Item, type Tagged } from './data';
import { Asked } from './asked';
import { askSeries, downloader, opener, seriesLines } from './download';
import { useChapterJobs, useJob } from './jobs';
import { heldCover, useCover } from './covers';
import { prefs, usePref } from './prefs';
import { Failure } from './parts';
import { ThumbGrid, Thumbs } from './thumbs';

type Act = 'read' | 'download';
// (`made`: the gallery a download was started for, by its ref, known here before the library's lookup has it.)
type Opening = { ref: string | null; what?: Act; failed: { ref: string; what: Act; chapter?: Chapter; error: unknown } | null; made: Record<string, string> };

// Opening a chapter (or the work itself: its own ref) in the reader (at page `page`, where one is said), or downloading
// the work, a chapter or all of a series' `chapters` (its own ref), one at a time.
function useOpen(source: string, item: Item | undefined, chapters: Chapter[], held: Map<string, Held> | undefined, cover: () => string) {
  const navigate = useNavigate();
  const [state, setState] = useState<Opening>({ ref: null, failed: null, made: {} });
  const act = (what: Act) => async (ref: string, chapter?: Chapter, page?: number, asked?: How) => {
    if (!item || state.ref != null) return;
    const how = asked ?? (what === 'read' ? {} : await askDownload({ source, gid: held?.get(ref)?.gid, about: { detail: chapter && chapter.ref !== item.ref ? [item.title, chapter.title] : [item.title], cover: cover() }, translated: !item.chapters && !!held?.get(ref)?.translated }));
    if (!how) return;
    setState((was) => ({ ...was, ref, what, failed: null }));
    try {
      if (what === 'download' && item.chapters) await downloader(source, item, chapter ? [chapter] : chapters, how.quality);
      else {
        // (the cover the page shows, not asked for again)
        const gid = held?.get(ref)?.gid ?? await opener(source, item, chapter, { cover: heldCover(source, item.cover) });
        if (what === 'read') goTo(navigate, `reader?g=${encodeURIComponent(gid)}${page ? `&page=${page}` : ''}`);
        else {
          setState((was) => ({ ...was, made: { ...was.made, [ref]: gid } }));
          await rpc({ type: 'CACHE_ALL_PAGES', galleryId: gid, source, ...how });
        }
      }
    } catch (error) {
      setState((was) => ({ ...was, ref: null, what: undefined, failed: { ref, what, chapter, error } }));
      return;
    }
    setState((was) => ({ ...was, ref: null, what: undefined, failed: null }));
  };
  const read = act('read'), download = act('download');
  // What failed, tried again (once the window its site asked for has closed: ./asked.tsx).
  const retry = () => { const f = state.failed; if (f) (f.what === 'read' ? read : download)(f.ref, f.chapter); };
  return { ...state, read, download, retry };
}

// (The jobs of the item's galleries, a chapter's download: ./jobs.ts, as the overview keeps its rows'.)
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
      <Backdrop src={shown?.src} />
      <div className={cn('series-cover browse-cover', landscape && 'landscape')}>
        {shown && <img className={cn('ov-thumb', landscape && 'landscape')} alt="" draggable={false} src={shown.src} />}
      </div>
    </>
  );
}

function InLibrary({ t }: { t: Translate }) {
  return <Badge variant="quiet" size="xs" className="browse-held">{t('browse.in_library')}</Badge>;
}

function ChapterRow({ t, source, chapter, release, held, jobs, grids, opened, busy, downloading, idle, failed, onRead, onDownload, onRetry }: {
  t: Translate; source: string; chapter: Chapter; release: string; held?: Held; jobs: ChapterJobs; grids: GridEngine; opened: ReturnType<typeof rowsOpenedAt>;
  busy: boolean; downloading: boolean; idle: boolean; failed: unknown; onRead: (page?: number) => void; onDownload: () => void; onRetry: () => void;
}) {
  const [open, setOpen] = useState(() => opened.has(chapter.ref));
  const toggle = () => { opened.set(chapter.ref, !open); setOpen(!open); };
  const owned = !!held && !held.temp && held.pages;
  const { view, running } = downloadOf(t, useJob(jobs, held?.gid));
  const words = (
    <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-[10px] gap-y-[2px] leading-[1.25]">
      <span className="max-w-full truncate text-13">{chapter.title}</span>
      {release && <span className="browse-release max-w-full truncate text-11 text-muted-foreground">{release}</span>}
    </span>
  );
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
  const pages = !!chapter.thumbs || !!held?.pages, expanded = pages && open;
  return (
    <li data-ref={chapter.ref} data-held={owned ? '' : undefined}>
      <Card variant="row" hover className={cn(expanded && 'expanded')}>
        <div className="flex items-center">
          <button type="button" className="browse-chapter flex min-h-[38px] min-w-0 flex-1 items-center pointer-coarse:min-h-[44px] gap-[10px] py-[8px] pl-[12px] pr-[6px]"
            disabled={busy || downloading} aria-busy={busy || undefined} onClick={() => onRead()}>
            {words}
            {view && <JobBar view={view} />}
            {failed != null && <span className="browse-failure max-w-[65%] shrink-0 text-12 text-muted-foreground" role="status">{failureLine(t, failed)}</span>}
            {owned && <InLibrary t={t} />}
            {busy && <Spinner size="sm" className="shrink-0" />}
          </button>
          <Asked t={t} source={source} error={failed} onClosed={onRetry} />
          {pages && (
            <Button variant="ghost" size="icon-md" coarse="44" className="ch-ibtn ch-expand shrink-0" aria-expanded={expanded}
              aria-label={t(expanded ? 'ov.hide_pages' : 'ov.show_pages')} data-tip={t(expanded ? 'ov.hide_pages' : 'ov.show_pages')} onClick={toggle}>
              <DownIcon />
            </Button>
          )}
          {/* Its Download (its Stop while its download runs); a chapter held whole keeps the button's place. */}
          <Button variant="ghost" tone="warning" rest="tone" size="icon" coarse="44"
            className={cn('browse-chapter-download mr-[5px] shrink-0 pointer-coarse:mr-0', running && 'cancelling', !running && owned && held!.whole && 'invisible')}
            aria-label={tip} data-tip={tip} disabled={!running && (!idle || (owned && held!.whole))} aria-busy={downloading || undefined}
            onClick={() => (running ? intent.stopDownload(held!.gid).catch(() => {}) : onDownload())}>
            {running ? <StopIcon className="size-[13px]" /> : downloading ? <Spinner size="sm" /> : <Download />}
          </Button>
        </div>
        {chapter.thumbs ? expanded && <ThumbGrid t={t} source={source} itemRef={chapter.ref} count={chapter.length ?? 0} onRead={onRead} className="ch-pages" />
          : held?.pages && <PageGrid engine={grids} gid={held.gid} open={expanded} version={held} className="ch-pages" />}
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
  // The version of a series shown: its chapters are the ones listed, read from the start and downloaded.
  const client = useQueryClient();
  const [choice, choose] = useVersion(source, item?.ref ?? itemRef);
  const [loading, setLoading] = useState(false);
  const { versions, shown, members } = useMemo(() => (item ? versionOf(item, choice) : { versions: [], shown: null, members: [] }), [item, choice, t]);
  const unlocked = members.filter((c) => !c.locked);
  const order = usePref<ChapterOrder>('chapterOrder');
  const rows = order === 'desc' ? members.toReversed() : members;
  const pick = async (v: Version) => {
    if (!item || !v.empty) { choose(v.key); return; }
    setLoading(true);
    try {
      const now = (await loadLanguage(client, source, item.ref, v.language).catch((err: unknown) => { console.error(err); return undefined; }));
      const of = now && versionOf(now).versions.find((x) => !x.empty && x.language === v.language);
      if (of) choose(of.key);
      else alertNotice({ title: t('ver.fail_title'), body: t('ver.fail_body'), detail: versionLabel(t, v), tone: 'error' });
    } finally { setLoading(false); }
  };
  const works = useMemo(() => (item && !item.chapters ? worksView(item) : null), [item, t]);
  const pickWork = async (v: Version) => {
    setLoading(true);
    try {
      await client.fetchQuery(itemQuery(client, source, v.key));
      navigate(`/${addressOf({ kind: 'item', source, ref: v.key })}`, { replace: true });
    } catch (err) {
      console.error(err);
      alertNotice({ title: t('ver.fail_title'), body: t('ver.fail_body'), detail: v.name, tone: 'error' });
    } finally { setLoading(false); }
  };
  const workPick = works && works.versions.length > 1 && <VersionSelect t={t} versions={works.versions} shown={works.shown} busy={loading} onPick={pickWork} />;
  const cover = useCover(source, item?.cover, true);
  const opening = useOpen(source, item, unlocked, held, () => cover?.src ?? '');
  const jobs = useChapterJobs();
  const grids = usePageGrids(t);
  const { key: entry } = useLocation();
  const opened = useMemo(() => rowsOpenedAt(entry), [entry]);
  // A single work's own download (its gallery: the library's, else the one Download just made).
  const single = item && !item.chapters ? held?.get(item.ref)?.gid ?? opening.made[item.ref] : undefined;
  const { view: singleJob, running: singleRuns } = downloadOf(t, useJob(jobs, single));
  const failedOf = (ref: string) => (opening.failed?.ref === ref ? opening.failed.error : null);
  // A series' Download, asked as the overview's (./download.ts askSeries): its first chapter not locked the library
  // lacks (First, or Next), its latest, or all it lacks; First and Latest as that row's Download. The question names
  // it by its cover as the page shows it, its title and its chapters' count.
  const wanted = unlocked.filter((c) => lacks(held, c.ref));
  const downloadSeries = async () => {
    if (!item || opening.ref != null || !wanted.length) return;
    const picked = await askSeries(source, { item, held, choice }, seriesLines(item.title, unlocked.length), cover?.src ?? '');
    if (!picked) return;
    const { which, how } = picked;
    if (which === 'all') await opening.download(item.ref, undefined, undefined, how);
    else await opening.download(which.ref, which, undefined, how);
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
            <Failure t={t} source={source} error={error} onRetry={() => refetch()} />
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
                  {failedOf(item.ref) != null && (
                    <div className="flex flex-wrap items-center gap-[10px]">
                      <span className="browse-failure text-12 text-muted-foreground" role="status">{failureLine(t, failedOf(item.ref))}</span>
                      <Asked t={t} source={source} error={failedOf(item.ref)} onClosed={opening.retry} />
                    </div>
                  )}
                </div>
                {meta.length > 0 && <div className="ov-meta">{meta.map((line, i) => <MetaLine key={i} items={line} />)}</div>}
                {tags && <TagTable t={t} rows={tags} />}
              </>
            )}
        </div>
      </section>
      {item && !item.chapters && !item.thumbs && workPick && <div className="flex justify-end">{workPick}</div>}
      {item && !item.chapters && item.thumbs && (
        <Thumbs t={t} end={workPick} source={source} itemRef={item.ref} count={Number(item.details?.numPages ?? item.length) || 0}
          onRead={(page) => opening.read(item.ref, undefined, page)} />
      )}
      {item?.chapters && (
        <>
          <div className="mb-[12px] flex flex-wrap items-center gap-x-[16px] gap-y-[8px]">
            <Eyebrow as="h2" size="md" className="m-0 flex grow items-baseline gap-[8px]">
              {t('browse.chapters')}
              <span className="font-normal tracking-normal text-muted-dim tabular-nums">{formatCount(members.length)}</span>
            </Eyebrow>
            {members.length > 1 && <OrderButton t={t} order={order} onChange={(next) => prefs.set('chapterOrder', next)} />}
            <VersionSelect t={t} versions={versions} shown={shown} busy={loading} onPick={(v) => { pick(v).catch((err) => console.error(err)); }} />
          </div>
          <ol className="m-0 flex list-none flex-col gap-[6px] p-0">
            {rows.map((c) => (
              <ChapterRow key={c.ref} t={t} source={source} chapter={c} release={releaseLabel(c, shown)} held={held?.get(c.ref)} jobs={jobs} grids={grids} opened={opened} busy={opening.ref === c.ref && opening.what === 'read'}
                downloading={opening.ref === c.ref && opening.what === 'download'} idle={opening.ref == null} failed={failedOf(c.ref)}
                onRead={(page) => opening.read(c.ref, c, page)} onDownload={() => opening.download(c.ref, c)} onRetry={opening.retry} />
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
