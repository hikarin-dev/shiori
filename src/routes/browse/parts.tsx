// The Browse page's pieces: a source's card (the library card's frame, cover box, id line and title: gallery-card.css),
// its quiet stand-in while a list loads, a row (a heading, See all, and a run of cards that scrolls sideways; a list's row
// shows at most RUN_CARDS of it), the grid of a whole list, and the line a failure shows. Layout and sizes: ./browse.css.
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type Ref, type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { formatCount } from '@lib/format.js';
import { LANG_NAME_TO_CODE } from '@lib/gallery-model.js';
import { getLang } from '@lib/i18n.js';
import { safeExternalUrl } from '@lib/sanitize.js';
import { CardProgress, CardTags, cardModes, useCardJob, type CardHandlers } from '@/components/gallery-card';
import { DownloadIcon } from '@/components/gallery-card-icons';
import { StopIcon } from '@/components/stop-icon';
import { Button } from '@/components/ui/button';
import { useSiteIcon } from '@/lib/appearance';
import { appIconStore } from '@/lib/app-icons';
import { CARD_FORMATS } from '@/lib/card-rules';
import { cardTags, ratedSafe, type CardView } from '@/lib/card-view';
import { alertNotice, intent } from '@/lib/gallery-actions';
import { flagToken, tagToken } from '@/lib/library-search';
import type { IconStore } from '@/lib/source-icons';
import { useT, type Translate } from '@/lib/i18n';
import type { Scrambler } from '@/lib/safe-mode';
import { cn } from '@/lib/utils';
import { useCover, type Shown } from './covers';
import { LegacyTag } from '@/components/legacy-tag';
import { Asked } from './asked';
import { addressOf, failureLine, idOf, isLegacy, retries, useLink, type Entry } from './data';
import { downloadFromCard } from './download';
import { running, startedKey, startedNow, startedOf, useChapterJobs, useJobOf } from './jobs';
import type { ChapterJobs } from '../overview/jobs';
import { usePref } from './prefs';
import '@/components/gallery-card.css';
import './browse.css';

// Whether `target` has come within `margin` of `root` (null: the window) yet; it stays true once it has.
export function useNear(target: RefObject<Element | null>, root: RefObject<Element | null> | null, margin: string, on = true) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = target.current;
    if (near || !on || !el) return;
    const watch = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) setNear(true); },
      { root: root?.current ?? null, rootMargin: margin });
    watch.observe(el);
    return () => watch.disconnect();
  }, [near, on, margin]);   // eslint-disable-line react-hooks/exhaustive-deps
  return near;
}

// The sources' icons, as the library's cards have them (one store while the app runs, its kept icons read once).
let icons: IconStore | null = null;
const iconStore = () => {
  if (!icons) { icons = appIconStore(); icons.hydrate(); }
  return icons;
};

// A source's icon at the library card's 16px, in a box held from the first frame (a quiet ground until one is kept).
// `hidden`: Safe Mode's, on a card whose cover it blurs: the app's own icon in its place.
export function SourceIcon({ source, hidden = false }: { source: string; hidden?: boolean }) {
  const store = iconStore();
  const src = useSyncExternalStore(store.subscribe, () => store.get(source));
  const siteIcon = useSiteIcon();
  useEffect(() => { if (!src) store.want(source); }, [source, src, store]);
  const shown = hidden ? siteIcon : src;
  return <span className="browse-source-icon" aria-hidden="true">{shown && <img alt="" draggable={false} src={shown} />}</span>;
}

// A row's run is dragged sideways by the mouse, as a finger swipes it: past a few pixels the press is a drag (the run
// follows the pointer, nothing selects) and the click it ends in opens nothing. A finger or pen keeps the browser's
// own panning. Delegated from the document while the page is shown.
const DRAG_START = 5;
export function useRunDrag() {
  useEffect(() => {
    const press = (e: PointerEvent) => {
      const run = e.button === 0 && e.pointerType === 'mouse' && e.target instanceof Element ? e.target.closest<HTMLElement>('.browse-run') : null;
      if (!run || run.scrollWidth <= run.clientWidth) return;
      const x0 = e.clientX, left0 = run.scrollLeft;
      let dragging = false;
      const noDrag = (d: DragEvent) => d.preventDefault();   // a picture's own drag (the browser's), never
      const move = (m: PointerEvent) => {
        if (m.pointerId !== e.pointerId) return;
        if (!dragging) {
          if (Math.abs(m.clientX - x0) < DRAG_START) return;
          dragging = true;
          run.setPointerCapture(e.pointerId);
          run.classList.add('dragging');
          getSelection()?.removeAllRanges();
        }
        run.scrollLeft = left0 - (m.clientX - x0);
      };
      const end = (u: PointerEvent) => {
        if (u.pointerId !== e.pointerId) return;
        removeEventListener('pointermove', move, true);
        removeEventListener('pointerup', end, true);
        removeEventListener('pointercancel', end, true);
        removeEventListener('dragstart', noDrag, true);
        if (!dragging) return;
        run.classList.remove('dragging');
        // The click the press ends in (sent right after pointerup, where there is one) opens nothing.
        const swallow = (c: MouseEvent) => { c.preventDefault(); c.stopPropagation(); };
        addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => removeEventListener('click', swallow, true));
      };
      addEventListener('pointermove', move, true);
      addEventListener('pointerup', end, true);
      addEventListener('pointercancel', end, true);
      addEventListener('dragstart', noDrag, true);
    };
    addEventListener('pointerdown', press, true);
    return () => removeEventListener('pointerdown', press, true);
  }, []);
}

// A picture in the card's portrait box (the library card's .card-thumb-wrap): the box's ground until the picture
// can be shown as it will stay, then the picture, with its glow when it is landscape. `href`: the box a link there, as
// the library card's cover is.
export function CoverFrame({ shown, href, className }: { shown: Shown | null; href?: string; className?: string }) {
  const fit = shown?.fit;
  const pictures = (
    <>
      {fit?.glow && <img className="card-thumb-glow" alt="" aria-hidden="true" decoding="sync" src={fit.glow.src} style={{ filter: fit.glow.blur }} />}
      {shown && <img className={fit?.landscape ? 'card-thumb landscape' : 'card-thumb'} alt="" draggable={false} decoding={fit?.landscape ? 'sync' : undefined} src={shown.src} />}
    </>
  );
  return href ? <a className={cn('card-thumb-wrap', className)} href={href} draggable={false}>{pictures}</a>
    : <span className={cn('card-thumb-wrap', className)}>{pictures}</span>;
}

// Safe Mode, while it is on: the page's scrambler, whose words the cards show in place of their own (the library's:
// src/lib/safe-mode.ts); null while it is off. The covers' blur is the stylesheet's (the page's `safe` card mode).
export const SafeWords = createContext<Scrambler | null>(null);

// On a grid, the page's search, as the library's cards add to theirs: which kinds of a card's tags add to it (`takes`:
// those its source's search takes; a flag, 'language') and `add`, a tag's or a flag's term (`artist:"ann"`, the
// library's: @/lib/library-search) added to the box and searched. Null elsewhere: no chip answers a press.
export type TagSearchOf = { takes(type: string): boolean; add(token: string): void };
export const TagSearch = createContext<TagSearchOf | null>(null);

// An item's tags as the library's card shows a gallery's: its languages' flags and its tags, the library card's own
// chips (in the order card-view.ts cardTags lays them; the app's own language's flag and the category as Settings →
// Library has them: ./prefs.ts, the grid's data-card-modes).
function useChips(details?: Entry['details']): CardView['tags'] {
  const t = useT();
  const hideAppLangFlag = usePref<boolean>('libHideAppLangFlag');
  const tags = details?.tags ?? [];
  const languages = tags.filter((tg) => tg.type === 'language' && tg.name.toLowerCase() !== 'translated')
    .map((tg) => (LANG_NAME_TO_CODE as Record<string, string>)[tg.name.toLowerCase()]).filter(Boolean);
  return cardTags(tags, [...new Set(languages)], { ...CARD_FORMATS, t, lang: getLang(), prefs: { hideAppLangFlag } });
}

// An item's details as the library's card shows a gallery's: its page count on the meta line (a series' chapter
// count in its place, in the library's words for a series), then its chips on one line (gallery-card.tsx CardTags;
// `shown`, Safe Mode's words in place of the tags'). Both lines are held where an
// item has none, so a detailed grid's cards are all as tall. A chip the page's search takes (TagSearch) adds itself to
// it, as a library card's does; the rest of them is no link, as the library card's isn't.
function Details({ details, chips, shown }: { details?: Entry['details']; chips: CardView['tags']; shown?: (string | null)[] }) {
  const t = useT();
  const search = useContext(TagSearch);
  const on = useMemo<CardHandlers | undefined>(() => (search ? {
    tag: (_id, tag) => search.add(tagToken(tag.type, String(tag.name).trim())),
    flag: (_id, _code, name) => { if (name) search.add(flagToken(name)); },
  } : undefined), [search]);
  return (
    <>
      <div className="card-meta">{details?.numChapters ? t('card.chapters_n', { n: formatCount(details.numChapters) })
        : details?.numPages ? `${formatCount(details.numPages)} ${t('card.pages')}` : ' '}</div>
      <CardTags tags={chips} shown={shown} on={on} pressable={search?.takes} />
    </>
  );
}

// The jobs a grid's cards follow (./jobs.ts), one store a grid; none on a front row.
const GridJobs = createContext<ChapterJobs | null>(null);
// How long a download started shows as pressed when no word of its job comes (a runner that says nothing).
const UNANSWERED_MS = 10_000;

// A grid card's download, as the library card's (gallery-card.tsx useCardJob, its job's words): the item downloaded as
// its view's Download does (./download.ts downloadFromCard: asked at once where it may be a series), what fails said
// in a notice. While its question is open its button is "…"; once what was picked starts, the card is pressed as the
// library's is ("Fetching metadata…" in its job's place, its button "…") until its job's first word; then it follows
// the galleries whose downloads it started (kept by the card's source and ref, ./jobs.ts), as one job (useJobOf):
// their bar and line in the place of its details' lines, its button their Stop, ✓ once done, and back at rest once
// the last word has stayed its while. `named`: the item as the card shows it (its title, Safe Mode's words; its cover,
// '' where Safe Mode blurs it; its counts), naming it in a question.
type Named = { title: string; cover: string; chapters?: number; pages?: number };
function useCardDownload(source: string, itemRef: string, named: Named) {
  const t = useT();
  const client = useQueryClient();
  const jobs = useContext(GridJobs);
  const key = startedKey(source, itemRef);
  const [gids, setGids] = useState(() => startedOf(key));
  const [phase, setPhase] = useState<'rest' | 'asking' | 'working' | 'started'>('rest');
  const news = useJobOf(jobs, gids);
  useEffect(() => {
    if (phase !== 'started') return;
    if (news) { setPhase('rest'); return; }
    const timer = setTimeout(() => setPhase('rest'), UNANSWERED_MS);
    return () => clearTimeout(timer);
  }, [phase, news]);
  const job = useCardJob({ job: news, pending: phase === 'working' || phase === 'started' ? 'download' : null });
  const form = phase === 'asking' ? 'pending' : job.dlForm;
  const press = async () => {
    if (form === 'cancel') { for (const gid of running(jobs!, gids)) intent.stopDownload(gid).catch(() => {}); return; }
    setPhase('asking');
    const done = await downloadFromCard(client, source, itemRef, named, () => setPhase('working')).then((started) => ({ started }), (error: unknown) => ({ error }));
    if ('error' in done) {
      setPhase('rest');
      await alertNotice({ title: t('browse.download'), body: failureLine(t, done.error), detail: named.title, cover: named.cover });
    } else if (!done.started.length) setPhase('rest');
    else { startedNow(key, done.started); setGids(done.started); setPhase('started'); }
  };
  return { ...job, form, press };
}

// A grid card's Download button, the library card's quick action (its look, its faces: Stop while its download runs,
// "…" pressed, ✓ done; shown as Settings → Library's quick actions are: the grid's data-card-modes).
function CardDownload({ form, onPress }: { form: ReturnType<typeof useCardDownload>['form']; onPress: () => void }) {
  const t = useT();
  const tip = form === 'cancel' ? t('card.tip_stop_dl') : t('browse.download');
  return (
    <div className="card-actions">
      <Button variant="quiet" tone={form === 'done' ? 'success' : 'warning'} rest={form === 'done' ? 'framed' : 'tone'} hover="fill" size="icon" coarse="36" type="button"
        className={cn('card-btn card-btn-dl', form === 'cancel' && 'cancelling', form === 'done' && 'done')}
        disabled={form === 'pending' || form === 'busy'} aria-busy={form === 'pending' || undefined} aria-label={tip} data-tip={tip} onClick={onPress}>
        {form === 'cancel' ? <StopIcon className="size-[14px]" /> : form === 'pending' ? '…' : form === 'done' ? '✓' : <DownloadIcon className="size-[14px]" />}
      </Button>
    </div>
  );
}

// A source's item as a card: the cover, and two lines of its title. `wanted`: whether its cover may be asked for (the
// card is on or near the screen). `tile`: a front row's (browse.css .browse-tile): no frame, the cover alone with its
// corners rounded, the title under it on the page's ground (no tip: no card has one), the whole a link to the item's
// view. `detailed`: a grid's card with its details' lines (Details). A grid's card is the library's (gallery-card.css),
// pressed as the library's is: its cover opens the item's view; its id line has its source (the source's icon, then
// the item's id at its source: data.ts idOf), the two one link to the item's page at its source (a new tab; asked once
// the card nears the window, and none where the source gives none), and the Download quick action (CardDownload); its
// title and the rest of its body are no link. Its download shows as the library card's job does (useCardDownload): its
// bar and line in place of its details' lines (a card without them: of its title), the card no taller or shorter (their
// room held, browse.css .browse-card-stack); under the pointer the bar stays and its tags (or its title) come back.
// Under the pointer it grows to show its whole title and every tag, over the cards below, nothing around it moving; so
// it has no tip.
// Safe Mode as the library's card has it: its cover blurred unless the item is rated safe or suggestive (card-sfw:
// one rated otherwise, or not rated, is blurred), its title, id and tags in the scrambler's words, and its id no link.
function SourceCard({ source, entry, wanted, tile = false, detailed = false, ref, className }: {
  source: string; entry: Entry; wanted: boolean; tile?: boolean; detailed?: boolean; ref?: Ref<HTMLDivElement>; className?: string;
}) {
  const scrambler = useContext(SafeWords);
  const chips = useChips(entry.details);
  const idText = tile ? '' : idOf(source, entry);
  const safe = scrambler?.words(`${source}\u0000${entry.ref}`, entry.title, idText, chips);
  const sfw = ratedSafe({ tags: entry.details?.tags });
  const { data: link } = useLink(source, entry.ref, !tile && !safe && wanted);
  const shown = useCover(source, entry.cover, wanted);
  const href = addressOf({ kind: 'item', source, ref: entry.ref });
  const named = { title: safe?.title ?? entry.title, cover: safe && !sfw ? '' : shown?.src ?? '', chapters: entry.details?.numChapters, pages: entry.details?.numPages };
  const download = useCardDownload(source, entry.ref, named);
  // (A card without its details' lines, downloading: its title yields its place to the bar.)
  const title = <span className={cn('card-title', !detailed && download.shown && 'browse-card-yielded')}>{named.title}</span>;
  if (tile) return (
    <a className={cn('browse-card browse-tile no-underline', sfw && 'card-sfw', className)} href={href} draggable={false} data-ref={entry.ref}>
      <CoverFrame shown={shown} />{title}
    </a>
  );
  const away = safe ? null : safeExternalUrl(link);
  // (The room of what its download's bar and line take the place of, held empty: its details' lines, or its title.)
  const room = detailed ? <><span className="card-meta">{'\u00a0'}</span><span className="card-tags" /></> : <span className="card-title" />;
  return (
    <div ref={ref} className={cn('browse-card card', sfw && 'card-sfw', className)} data-ref={entry.ref}>
      <CoverFrame shown={shown} href={href} />
      <div className={cn('card-body', download.shown && 'downloading')}>
        <div className="card-id-row">
          {away ? <a className="browse-card-source" href={away} target="_blank" rel="noopener noreferrer"><SourceIcon source={source} /><span className="card-id">{idText}</span></a>
            : <span className="browse-card-source"><SourceIcon source={source} hidden={!!safe && !sfw} /><span className="card-id">{safe?.idText ?? idText}</span></span>}
          <CardDownload form={download.form} onPress={download.press} />
        </div>
        {title}
        {download.shown && (
          <div className="browse-card-stack">
            <span className="browse-card-room" aria-hidden="true">{room}</span>
            <CardProgress bar={download.bar} done={download.done} label={download.label} />
          </div>
        )}
        {detailed && <Details details={entry.details} chips={chips} shown={safe?.tags} />}
      </div>
    </div>
  );
}

// A card of a row: wanted once its row is near the window and it is near the row's shown part.
function RunCard({ source, entry, run, rowNear }: { source: string; entry: Entry; run: RefObject<HTMLDivElement | null>; rowNear: boolean }) {
  const self = useRef<HTMLDivElement>(null);
  const near = useNear(self, run, '0px 50%', rowNear);
  return <div ref={self} className="browse-run-cell"><SourceCard source={source} entry={entry} wanted={rowNear && near} tile /></div>;
}

// A card of a grid, the grid's own child as the library's are (so it grows as theirs do): wanted once it is near the window.
function GridCard({ source, entry, detailed }: { source: string; entry: Entry; detailed: boolean }) {
  const self = useRef<HTMLDivElement>(null);
  const near = useNear(self, null, '400px 0px');
  return <SourceCard ref={self} className="browse-grid-cell" source={source} entry={entry} wanted={near} detailed={detailed} />;
}

// The stand-in for a card whose list is still loading: its frame (a front row's: none) and empty cover box, nothing
// to press; a grid card's id line held empty, and `detailed`, its details' lines.
export function Placeholder({ hidden = false, tile = false, detailed = false, className }: { hidden?: boolean; tile?: boolean; detailed?: boolean; className?: string }) {
  return (
    <div className={cn('browse-card browse-placeholder', tile ? 'browse-tile' : 'card', hidden && 'invisible', className)} aria-hidden="true">
      <span className="card-thumb-wrap" />
      {tile ? <span className="card-title" /> : (
        <span className="card-body">
          <span className="card-id-row"><span className="card-id">{' '}</span></span>
          <span className="card-title" />
          {detailed && <><span className="card-meta">{' '}</span><span className="card-tags" /></>}
        </span>
      )}
    </div>
  );
}

// What a failure of `source` says, with Try again where trying again may help, or the button for what its site asks
// of the person (./asked.tsx).
export function Failure({ t, source, error, onRetry, className }: { t: Translate; source: string; error: unknown; onRetry: () => void; className?: string }) {
  return (
    <div className={cn('browse-failure flex flex-wrap items-center gap-[10px] text-12 text-muted-foreground', className)} role="status">
      <span>{failureLine(t, error)}</span>
      {retries(error) && <Button variant="quiet" size="compact" coarse="40" onClick={onRetry}>{t('browse.retry')}</Button>}
      <Asked t={t} source={source} error={error} />
    </div>
  );
}

const RUN_PLACEHOLDERS = 10;
// The most cards a list's row shows; the rest are See all's.
export const RUN_CARDS = 20;

// A row: its heading (the source's name, and the list's), See all where there is more, and a run of cards
// that scrolls sideways. While its part loads, quiet stand-ins in the cards' places; failed, its line over a
// run as tall as the cards (nothing below moves when it comes). `onNear`: told once the row comes within 400px of
// the window (a list's row asks for its part only then). `pick`: what chooses among the source's lists, beside its name
// in place of the list's (`sub`); the run is a new one for each `rowId`, so another list starts at its first card.
// `link`: where the source's icon and name lead (its list's grid).
export function Row({ t, source, heading, sub, pick, entries, error, more, link, onRetry, onNear, rowId }: {
  t: Translate; source: string; heading: string; sub?: string; pick?: ReactNode; entries: Entry[] | null; error?: unknown; more?: string; link?: string;
  onRetry?: () => void; onNear?: () => void; rowId?: string;
}) {
  const self = useRef<HTMLElement>(null);
  const run = useRef<HTMLDivElement>(null);
  const near = useNear(self, null, '400px 0px');
  useEffect(() => { if (near) onNear?.(); }, [near]);   // eslint-disable-line react-hooks/exhaustive-deps
  let body: ReactNode;
  if (error) {
    body = (
      <div className="browse-run browse-run-failed">
        <div className="browse-run-cell"><Placeholder hidden tile /></div>
        <Failure t={t} source={source} error={error} onRetry={() => onRetry?.()} className="absolute inset-0 justify-center px-[12px]" />
      </div>
    );
  } else if (!entries) {
    body = <div className="browse-run">{Array.from({ length: RUN_PLACEHOLDERS }, (_, i) => <div key={i} className="browse-run-cell"><Placeholder tile /></div>)}</div>;
  } else {
    body = <div ref={run} key={rowId} className="browse-run">{entries.map((e, i) => <RunCard key={`${i}:${e.ref}`} source={source} entry={e} run={run} rowNear={near} />)}</div>;
  }
  const title = <h2 className="browse-row-title">{heading}{sub && !pick && <span className="browse-row-sub"> · {sub}</span>}</h2>;
  return (
    <section ref={self} className="browse-row" data-row={rowId} aria-label={sub ? `${heading} · ${sub}` : heading}>
      <div className="browse-row-head">
        <div className="browse-row-name">
          {link ? <a className="browse-row-link" href={link} draggable={false}><SourceIcon source={source} />{title}</a> : <><SourceIcon source={source} />{title}</>}
          {isLegacy(source) && <LegacyTag />}
          {pick}
        </div>
        {more && (
          <Button variant="ghost" size="compact" coarse="40" href={more} className="browse-see-all gap-[2px] pr-[6px] font-semibold">
            {t('browse.see_all')}<ChevronRight className="size-[14px]" />
          </Button>
        )}
      </div>
      {body}
    </section>
  );
}

// A list as a grid, `entries` its cards and `holding` stand-ins after them for cards still to come; `children` after it
// (what loads the next part, or its failure; a page's buttons). `detailed` (any item of the list read so far has
// details): every card, and every stand-in, has their lines (an item without, held empty).
export function Grid({ source, entries, holding, detailed, children }: {
  source: string; entries: Entry[]; holding: number; detailed: boolean; children?: ReactNode;
}) {
  const showCategory = usePref<boolean>('libShowCategoryTag');
  const quickActions = usePref<'hover' | 'always' | 'hidden'>('libQuickActionsMode');
  const jobs = useChapterJobs();
  return (
    <GridJobs.Provider value={jobs}>
      <div className="browse-grid" data-card-modes={cardModes({ quickActions, hideCategory: !showCategory }) || undefined}>
        {entries.map((e, i) => <GridCard key={`${i}:${e.ref}`} source={source} entry={e} detailed={detailed} />)}
        {Array.from({ length: holding }, (_, i) => <Placeholder key={`held:${i}`} className="browse-grid-cell" detailed={detailed} />)}
      </div>
      {children}
    </GridJobs.Provider>
  );
}
