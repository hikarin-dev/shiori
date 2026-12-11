// GalleryCard — a gallery in the library's grid, as 1.3's card draws it (app/js/library.js buildCard,
// _paintCard, _syncThumb, _syncCardActions, applyJob's drawing): the cover (letterboxed with a glow
// when it is landscape), a series' badge, the heart, the id row with the source button and the quick
// actions, the title, the meta line, a job's bar and line, the tags. Its look is gallery-card.css.
//
//   view     what it shows of its gallery: cardView(g, cover, env) (src/lib/card-view.ts); with its
//            `safe` words (Safe Mode, src/lib/safe-mode.ts) it shows those in place of the title's,
//            the id's and the tags', keeps the real ones as its originals, and its id is no link
//   cover    its cover's picture, where the page keeps it apart from the view (a cover arriving then
//            draws the cover alone, the view being the same object); left out, the view's is shown
//   job      the gallery's job, its latest news as published (null: none): its bar and line, the
//            button it holds as its Stop (or busy), its last word kept JOB_LINGER_MS, then the card
//            returns to rest and says so (on.jobSettled)
//   interrupted  a job left unfinished by its runner: the hint, for JOB_LINGER_MS (true: 1.3's words;
//            a string: a hint in words of its own, as a replace that could not read its file)
//   lingerMs how long a last word stays (JOB_LINGER_MS; /components holds one still with Infinity)
//   pending  a press its handler has taken and no news has answered yet, drawn as 1.3 drew it:
//            'download' (its button "…", "Fetching metadata…"), 'translate' (its button off,
//            "Translating…"), 'revert' (translate off)
//   pendingLabel  the line a pressed download shows in place of "Fetching metadata…" (a replace's
//            "Reading file…")
//   exporting  an export of it under way: its button "…" and off, whatever else the card shows
//   holding  the jobs of its buttons that still run while `job` is another job's news (a download
//            while its series' sync or a translation says a word): each keeps its own button, as 1.3
//            painted each button from its own job's words; the bar and the line are the latest news'
//   on       the handlers, each called with the gallery's id (and what was pressed, where there is a
//            choice): the card starts nothing itself. Which one a press means is the card's, as 1.3's
//            handlers chose: Shift, Alt, the button's form.
// The modes (the quick actions' preference, the category tag, the translation server, Safe Mode's blur,
// the phone form) come from the grid's element: cardModes() below, read by the stylesheet, so a mode
// changes no card's markup. Shift held comes as the grid's class (useShiftHeld): the hovered button
// turns to its Shift face in CSS. A change to one part changes that part's nodes only (React keeps the
// rest, the cover's <img> above all), and a card under the pointer keeps its hover.
//
// What the card asks of its place: to be a child of the grid (its growth under the pointer reads its
// siblings), the grid's element to carry the modes, and `app/flags/` beside the page for the flags.
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { fitComing, fitNow, type Fit } from '@/lib/cover-fit';
import { Tag } from '@/components/ui/tag';
import { StopIcon } from '@/components/stop-icon';
import { siteRoot } from '@/entry';
import { useSiteIcon } from '@/lib/appearance';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { JOB_LINGER_MS, buttonForm, cardJob, type CardJob, type CardTag, type CardView, type Pending } from '@/lib/card-view';
import type { JobButton, JobFormat, JobNews } from '@/lib/job-view';
import { formatBytes, formatCount } from '@lib/format.js';
import { ChainIcon, DeleteIcon, DownloadIcon, ExportIcon, ExportMetaIcon, HeartIcon, QuickDeleteIcon, RevertIcon, TranslateIcon, UploadIcon } from './gallery-card-icons';
import './gallery-card.css';

export type CardTagRef = { type: string; name: string };
export type CardHandlers = {
  favorite?(id: string): void;
  searchFavorite?(id: string): void;            // Alt
  openSource?(id: string): void;                // its page, in a new window
  editSource?(id: string, shift: boolean): void; // Shift, or no link yet
  searchSource?(id: string): void;              // Alt, with a source
  download?(id: string): void;
  replace?(id: string): void;                   // Shift, or nothing to download from
  stopDownload?(id: string): void;              // its Stop, while it downloads
  translate?(id: string): void;
  revert?(id: string): void;                    // Shift, translated (not a series)
  cancelTranslate?(id: string): void;           // its Stop, while it translates
  searchTranslated?(id: string): void;          // Alt
  rerun?(id: string, anchor: HTMLElement): void; // a right-click on a translated gallery's button
  export?(id: string): void;
  exportMetadata?(id: string): void;            // Shift
  remove?(id: string): void;
  quickRemove?(id: string): void;               // Shift: no question asked
  tag?(id: string, tag: CardTagRef): void;      // search for it
  removeTag?(id: string, tag: CardTagRef): void; // Shift
  flag?(id: string, code: string, name: string): void;   // search for the language
  removeFlag?(id: string, code: string): void;  // Shift
  addTag?(id: string): void;
  coverPointerDown?(id: string, event: PointerEvent<HTMLAnchorElement>): void;   // a mouse's left button on the cover
  jobSettled?(id: string): void;                // a job's last word has stayed its while
};
export type { Pending } from '@/lib/card-view';

export type CardModes = { quickActions?: 'hover' | 'always' | 'hidden'; hideCategory?: boolean; translatorOffline?: boolean; safeMode?: boolean; narrow?: boolean };
// The value of data-card-modes for the grid's element.
export function cardModes({ quickActions = 'hover', hideCategory, translatorOffline, safeMode, narrow }: CardModes): string {
  return [quickActions === 'hover' && 'quick-hover', quickActions === 'hidden' && 'quick-hidden', hideCategory && 'hide-category',
    translatorOffline && 'translator-offline', safeMode && 'safe', narrow && 'narrow'].filter(Boolean).join(' ');
}

type Props = {
  view: CardView;
  cover?: string | null;
  job?: JobNews | null;
  interrupted?: boolean | string;
  lingerMs?: number;
  pending?: Pending;
  pendingLabel?: string;
  exporting?: boolean;
  holding?: Partial<Record<JobButton, JobNews>>;
  on?: CardHandlers;
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'children' | 'onPointerDown'> & Record<`data-${string}`, string | undefined>;

const NO_HANDLERS: CardHandlers = {};

// ── The cover ──
// The cover: the picture once there is one to show and how it sits is known (its place kept empty
// until then, 📁 where none will come): filling the box, or whole in it with its glow when it is
// landscape (1.3's updateCardThumbFit). How it sits is known at once for a portrait cover the cover
// service made and for a cover fitted before; any other is shown once it is fitted, cover and glow in
// one frame (src/lib/cover-fit.ts; both decoded with that frame, not after it): a cover is never seen
// cropped and then whole, or without its glow.
// A new picture takes the old one's place once it can be shown so: the old one shows until then, and a
// cover taken away (none at hand for now) leaves the last one showing, as 1.3's did.
type Shown = { src: string; fit: Fit };
const fitted = (src: string | null): Shown | null => {
  const fit = src ? fitNow(src) : null;
  return fit ? { src: src!, fit } : null;
};
const Cover = memo(function Cover({ id, href, src, expected, badge, onPointerDown }: {
  id: string; href: string; src: string | null; expected: boolean; badge: string;
  onPointerDown: (event: PointerEvent<HTMLAnchorElement>) => void;
}) {
  const [kept, setKept] = useState<Shown | null>(() => fitted(src));
  let shown = kept;
  if (src && src !== shown?.src) {
    const next = fitted(src);
    if (next) { setKept(next); shown = next; }
  }
  // (A cover whose fit is still to come: shown when it has.)
  const awaited = src && src !== shown?.src ? src : null;
  useEffect(() => {
    if (!awaited) return;
    let wanted = true;
    fitComing(awaited).then((fit) => { if (wanted) setKept({ src: awaited, fit }); });
    return () => { wanted = false; };
  }, [awaited]);
  const fit = shown?.fit;
  return (
    // draggable off on the cover and its link: grabbing it starts the card's own drag (6d), not the
    // browser's, whose dragged image carries a 'Files' type the page's file drop would take.
    <a className="card-thumb-wrap" href={href} draggable={false} onPointerDown={onPointerDown}>
      {expected && fit?.glow && <img className="card-thumb-glow" alt="" aria-hidden="true" decoding="sync" src={fit.glow.src} style={{ filter: fit.glow.blur }} />}
      {expected
        ? <img className={fit?.landscape ? 'card-thumb landscape' : 'card-thumb'} draggable={false} alt="" decoding={fit?.landscape ? 'sync' : undefined} src={shown?.src} data-cover={id} />
        : <div className="card-thumb-placeholder">📁</div>}
      {badge && <Badge variant="overlay" className="card-series-badge absolute z-[6] leading-[16px]">{badge}</Badge>}
    </a>
  );
});

// ── A button's faces ──
// (data-shift: it has a face for Shift, which the stylesheet turns it to; without one it stays still.)
function Faces({ rest, shift }: { rest: ReactNode; shift?: ReactNode }) {
  return (
    <span className="card-face" data-shift={shift ? '' : undefined}>
      <span className="face-rest card-face">{rest}</span>
      {shift && <span className="face-shift card-face">{shift}</span>}
    </span>
  );
}
const ICON = 'size-[14px]';

// ── The tags ──
// (Also the Browse page's cards': src/routes/browse/parts.tsx.)
const TAG_VARIANT = { category: 'category', artist: 'artist' } as const;
// `shown`: Safe Mode's words, chip by chip (the view's `safe`), in place of each tag's own.
// A female or male tag's mark (what its text has after its name) is an element of its own, which a theme
// may colour (src/styles/themes.css).
// `on` left out (a card that is pressed as a whole, its chips only shown: the Browse page's front): no
// chip answers a press. `pressable`: the kinds of tag that do (a flag's: 'language'; the Browse page's
// grid, those its source's search takes), every kind where it says none. A "+" only with `on.addTag`, a
// tag removable only with `on.removeTag`; a flag that doesn't answer a press shows no pointer.
export const CardTags = memo(function CardTags({ id = '', tags, shown, on, pressable }: {
  id?: string; tags: CardTag[]; shown?: (string | null)[]; on?: CardHandlers; pressable?: (type: string) => boolean;
}) {
  const presses = (type: string) => !!on && (!pressable || pressable(type));
  return (
    <div className="card-tags">
      {tags.map((chip, i) => {
        if (chip.kind === 'flag') {
          return (
            <span key={`flag:${chip.code}`} className="card-tag-flag" data-lang-code={chip.code} data-lang-name={chip.name} data-tip={chip.tip}
              data-still={presses('language') ? undefined : ''} data-removable={on?.removeFlag ? '' : undefined}
              onClick={on && presses('language') ? (e) => { e.preventDefault(); if (e.shiftKey && on.removeFlag) on.removeFlag(id, chip.code); else on.flag?.(id, chip.code, chip.name); } : undefined}>
              <img className="flag-img" src={`${siteRoot}app/flags/${chip.flag}.svg`} alt={chip.code} loading="lazy" />
            </span>
          );
        }
        if (chip.kind === 'add') {
          return on?.addTag && <Tag key="add" size="xs" variant="add" className="card-tag card-tag-add" tabIndex={-1} data-tip={chip.tip} aria-label={chip.tip}
            onClick={(e) => { e.preventDefault(); on.addTag?.(id); }}>+</Tag>;
        }
        const ref = { type: chip.type, name: chip.name };
        const variant = chip.type === 'category' || chip.type === 'artist' ? TAG_VARIANT[chip.type] : 'neutral';
        const look = { size: 'xs', variant, className: cn('card-tag', chip.type === 'category' && 'category', chip.type === 'artist' && 'artist'), 'data-type': chip.type, 'data-original': chip.name } as const;
        const mark = chip.text.slice(chip.name.length);
        const words = shown?.[i] ?? (mark ? <>{chip.name}<span className="card-tag-mark">{mark}</span></> : chip.text);
        return on && presses(chip.type)
          ? <Tag key={`${i}:${chip.type}:${chip.name}`} {...look} removable={!!on.removeTag} tabIndex={-1}
            onClick={(e) => { e.preventDefault(); if (e.shiftKey && on.removeTag) on.removeTag(id, ref); else on.tag?.(id, ref); }}>{words}</Tag>
          : <Tag key={`${i}:${chip.type}:${chip.name}`} {...look}>{words}</Tag>;
      })}
    </div>
  );
});

// ── The open button's face ──
// Safe Mode, on a card whose cover it blurs: the app's own icon in place of the source's.
function OpenFace({ view }: { view: CardView }) {
  const face = view.open.face;
  const siteIcon = useSiteIcon();
  const rest = view.safe && !view.sfw ? <img src={siteIcon} alt="" decoding="async" />
    : face.kind === 'chain' ? <ChainIcon />
    : face.kind === 'icon' ? <img src={face.src} data-fav={face.source} alt="" decoding="async" />
    : <span className="source-icon-slot" data-fav={face.source}><ChainIcon /></span>;
  // Flipped to its Shift face only where there is a link to edit (1.3's flip asked for its Shift tip).
  return (
    <span className="card-face" data-shift={view.open.shift ? '' : undefined}>
      <span className="face-rest open-inner">{rest}</span>
      {view.open.shift && <span className="face-shift open-inner"><ChainIcon /></span>}
    </span>
  );
}

// ── A job, as a card draws it ──
type Drawn = { job: CardJob; key: object };
const INTERRUPTED = (label: string): CardJob => ({ shown: true, bar: undefined, done: false, label, hold: null, form: 'rest', ended: true });
export type Form = CardJob['form'] | 'pending';

// What a card shows of its gallery's job, from GalleryCard's `job`, `interrupted`, `lingerMs`, `pending`,
// `pendingLabel` and `holding` (above; `settled`: told once a last word has stayed its while): whether the job's
// place shows (`shown`), its bar, its fill done, its line, and what the download and translate buttons are. The
// Browse page's grid cards draw their downloads with it too.
export function useCardJob({ job = null, interrupted = false, lingerMs = JOB_LINGER_MS, pending = null, pendingLabel, holding, settled }: {
  job?: JobNews | null; interrupted?: boolean | string; lingerMs?: number; pending?: Pending; pendingLabel?: string;
  holding?: Partial<Record<JobButton, JobNews>>; settled?: () => void;
}) {
  const t = useT();
  const format: JobFormat = useMemo(() => ({ t, count: formatCount, bytes: formatBytes }), [t]);

  // What the job's news says, kept while news comes that a card doesn't draw.
  const drawnRef = useRef<Drawn | null>(null);
  // The hint of an interruption shows over no job, or over the last word of the one there when it was
  // said; news that comes after it shows in its place (1.3: whichever was said last).
  const interruptedKey = useMemo(() => (interrupted ? { before: job } : null), [interrupted]);   // eslint-disable-line react-hooks/exhaustive-deps
  let drawn: Drawn | null = null;
  const fromNews = job ? cardJob(job, format) : null;
  if (job && fromNews) drawn = { job: fromNews, key: job };
  else if (job && !fromNews) drawn = drawnRef.current;
  if (interruptedKey && (!drawn || (drawn.job.ended && job === interruptedKey.before))) drawn = { job: INTERRUPTED(typeof interrupted === 'string' ? interrupted : t('prog.interrupted')), key: interruptedKey };

  // A last word stays its while, then the card is at rest again.
  const [settledKey, setSettled] = useState<object | null>(null);
  const settledRef = useRef(settled);
  settledRef.current = settled;
  const endedKey = drawn?.job.ended ? drawn.key : null;
  useEffect(() => {
    if (!endedKey || settledKey === endedKey || !Number.isFinite(lingerMs)) return;
    const timer = setTimeout(() => { setSettled(endedKey); settledRef.current?.(); }, lingerMs);
    return () => clearTimeout(timer);
  }, [endedKey, settledKey, lingerMs]);
  const live = drawn && drawn.key !== settledKey ? drawn.job : null;

  // A cancelled job's word shows where its job showed; an error's bar stays where it was (empty, where
  // it had no figure yet: its motion stops, as 1.3's did).
  const wasShown = useRef(false);
  const barRef = useRef<number | null>(0);
  const shown = !!live && (live.shown || wasShown.current) || pending === 'download' || pending === 'translate';
  const bar = live ? (live.bar === undefined ? barRef.current ?? 0 : live.bar) : 0;
  // The same list while its figures are the same: the card's memoised part takes it.
  const layerKey = live?.layers?.join();
  const layers = useMemo(() => live?.layers, [layerKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  const label = live ? live.label : pending === 'download' ? pendingLabel ?? t('prog.fetching_meta') : pending === 'translate' ? t('prog.translating') : '';
  useEffect(() => {
    drawnRef.current = drawn;
    wasShown.current = shown;
    barRef.current = live ? bar : 0;
  });

  // The buttons a job or a press holds: the latest news' own, another job's still running, a press.
  const dlForm: Form = live?.hold === 'download' ? live.form : holding?.download ? buttonForm(holding.download) : pending === 'download' ? 'pending' : 'rest';
  const trForm: Form = live?.hold === 'translate' ? live.form : holding?.translate ? buttonForm(holding.translate) : pending === 'translate' || pending === 'revert' ? 'pending' : 'rest';
  return { shown, bar, done: !!live?.done, layers, label, dlForm, trForm };
}

// A job's bar and its line, in the place of the meta line and the tags while its place shows (gallery-card.css
// .card-progress).
export function CardProgress({ bar, done, layers, label }: { bar: number | null; done: boolean; layers?: number[]; label: string }) {
  const labelId = useId();
  return (
    <div className="card-progress">
      <Progress value={bar} done={done} layers={layers} className="prog-track" indicatorClassName="prog-fill" aria-labelledby={labelId} />
      <span className="card-prog-label" id={labelId}>{label}</span>
    </div>
  );
}

// ── The card ──

// Everything of the card but its cover. A component of its own, drawn again only when something it
// shows changes: a cover arriving (the commonest change of a card, thirty to a page) draws the cover
// alone.
const Rest = memo(function Rest({ view, on, shown, bar, done, layers, label, dlForm, trForm, exporting }: {
  view: CardView; on: CardHandlers; shown: boolean; bar: number | null; done: boolean; layers?: number[]; label: string; dlForm: Form; trForm: Form; exporting: boolean;
}) {
  const t = useT();
  const id = view.id;

  const press = (fn: (e: MouseEvent<HTMLButtonElement>) => void) => (e: MouseEvent<HTMLButtonElement>) => { fn(e); };
  const onFav = press((e) => (e.altKey ? on.searchFavorite?.(id) : on.favorite?.(id)));
  const onOpen = press((e) => {
    if (e.altKey && view.open.alt) on.searchSource?.(id);
    else if (!view.open.shift || e.shiftKey) on.editSource?.(id, e.shiftKey);
    else on.openSource?.(id);
  });
  const onDownload = press((e) => {
    if (dlForm === 'cancel') on.stopDownload?.(id);
    else if (e.shiftKey || !view.canDownload) on.replace?.(id);
    else on.download?.(id);
  });
  const onTranslate = press((e) => {
    if (trForm === 'cancel') on.cancelTranslate?.(id);
    else if (e.altKey) on.searchTranslated?.(id);
    else if (e.shiftKey && view.translated && !view.series) on.revert?.(id);
    else on.translate?.(id);
  });
  const onRerun = (e: MouseEvent<HTMLButtonElement>) => {
    // Not while it is its job's Stop, or off: a translation just finished leaves it pressable, as 1.3's.
    if (!view.translated || view.series || (trForm !== 'rest' && trForm !== 'done')) return;
    e.preventDefault();
    on.rerun?.(id, e.currentTarget);
  };
  const onExport = press((e) => (e.shiftKey ? on.exportMetadata?.(id) : on.export?.(id)));
  const onRemove = press((e) => (e.shiftKey ? on.quickRemove?.(id) : on.remove?.(id)));

  // Download: Replace's icon when there is nothing to download from; Stop while it downloads; "…"
  // pressed; ✓ done.
  const dl = dlForm === 'cancel' ? { face: <StopIcon className={ICON} />, tip: t('card.tip_stop_dl'), shift: null }
    : dlForm === 'pending' ? { face: '…', tip: view.download.tip, shift: view.download.shift }
    : dlForm === 'done' ? { face: '✓', tip: view.download.tip, shift: view.download.shift }
    : { face: view.canDownload ? <Faces rest={<DownloadIcon className={ICON} />} shift={<UploadIcon className={ICON} />} /> : <UploadIcon className={ICON} />,
      tip: view.download.tip, shift: view.download.shift };
  const trDone = view.translated || trForm === 'done';
  const tr = trForm === 'cancel' ? { face: <StopIcon className={ICON} />, tip: t('card.tip_cancel'), shift: null, alt: null }
    : { face: <Faces rest={<TranslateIcon className={ICON} />} shift={view.translate.shift ? <RevertIcon className={ICON} /> : undefined} />,
      tip: view.translate.tip, shift: view.translate.shift, alt: view.translate.alt };

  return (
    <>
      <Button variant="overlay" size="icon-sm" coarse="36" type="button" className={cn('card-fav absolute z-[7]', view.favorite && 'on')}
        aria-pressed={view.favorite} aria-label={view.fav.tip} data-tip={view.fav.tip} data-tip-alt={view.fav.alt} onClick={onFav}>
        <HeartIcon className={cn(ICON, view.favorite && 'fill-current')} />
      </Button>
      <div className={cn('card-body', shown && 'downloading')}>
        <div className="card-id-row">
          <Button variant="ghost" size="icon-2xs" type="button" className="card-btn card-btn-open hover:bg-transparent" data-id={id}
            aria-label={view.open.tip} data-tip={view.open.tip} data-tip-shift={view.open.shift ?? undefined} data-tip-alt={view.open.alt ?? undefined} onClick={onOpen}>
            <OpenFace view={view} />
          </Button>
          {/* Safe Mode: its words in place of the id's, and no link (nothing of the address in the page). */}
          {view.idHref
            ? <a className={cn('card-id', view.local && 'local')} href={view.safe ? undefined : view.idHref} target="_blank" rel="noopener noreferrer" data-original={view.idText}>{view.safe?.idText ?? view.idText}</a>
            : <div className={cn('card-id', view.local && 'local')} data-original={view.idText}>{view.safe?.idText ?? view.idText}</div>}
          <div className="card-actions">
            <Button variant="quiet" tone={dlForm === 'done' ? 'success' : 'warning'} rest={dlForm === 'done' ? 'framed' : 'tone'} hover="fill" size="icon" coarse="36" type="button"
              className={cn('card-btn card-btn-dl', dlForm === 'cancel' && 'cancelling', dlForm === 'done' && 'done')} data-id={id}
              disabled={dlForm === 'pending' || dlForm === 'busy'} aria-label={dl.tip} data-tip={dl.tip} data-tip-shift={dl.shift ?? undefined} onClick={onDownload}>
              {dl.face}
            </Button>
            {/* (No tone of its own: the brand's red said nothing here, §5.3 F60. Translated, it is green.) */}
            <Button variant="quiet" size="icon" coarse="36" type="button"
              className={cn('card-btn card-btn-translate', trForm === 'cancel' && 'cancelling', trDone && 'done text-success hover:text-success')} data-id={id}
              disabled={trForm === 'pending' || trForm === 'busy'} aria-label={tr.tip} data-tip={tr.tip} data-tip-shift={tr.shift ?? undefined} data-tip-alt={tr.alt ?? undefined}
              onClick={onTranslate} onContextMenu={onRerun}>
              {tr.face}
            </Button>
            <Button variant="quiet" tone="warning" size="icon" coarse="36" type="button" className="card-btn card-btn-export" data-id={id}
              disabled={exporting} aria-label={view.export.tip} data-tip={view.export.tip} data-tip-shift={view.export.shift} onClick={onExport}>
              {exporting ? '…' : <Faces rest={<ExportIcon className={ICON} />} shift={<ExportMetaIcon className={ICON} />} />}
            </Button>
            <Button variant="quiet" tone="danger" rest="tone" hover="fill" size="icon" coarse="36" type="button" className="card-btn card-btn-del" data-id={id}
              aria-label={view.remove.tip} data-tip={view.remove.tip} data-tip-shift={view.remove.shift} onClick={onRemove}>
              <Faces rest={<DeleteIcon className={ICON} />} shift={<QuickDeleteIcon className={ICON} />} />
            </Button>
          </div>
        </div>
        {view.title && <div className="card-title" data-original={view.title}>{view.safe?.title ?? view.title}</div>}
        <div className="card-meta">
          {view.pages.tip == null ? view.pages.text
            : <span className="card-pages" data-tip={view.pages.tip} data-tip-badge={view.pages.badge ?? undefined}>{view.pages.text}</span>}
          {' · '}
          <span className="card-size" data-tip={view.size.tip}>{view.size.text}</span>
          {view.missing != null && <>{' · '}<span className="card-missing">{view.missing}</span></>}
        </div>
        <CardProgress bar={bar} done={done} layers={layers} label={label} />
        <CardTags id={id} tags={view.tags} shown={view.safe?.tags} on={on} />
      </div>
    </>
  );
});

function GalleryCardImpl({ view, cover, job = null, interrupted = false, lingerMs = JOB_LINGER_MS, pending = null, pendingLabel, exporting = false, holding, on = NO_HANDLERS, className, ...rest }: Props) {
  const id = view.id;
  const onRef = useRef(on);
  onRef.current = on;
  const { shown, bar, done, layers, label, dlForm, trForm } = useCardJob({ job, interrupted, lingerMs, pending, pendingLabel, holding, settled: () => onRef.current.jobSettled?.(id) });

  const coverDown = useCallback((e: PointerEvent<HTMLAnchorElement>) => {
    // The left button of a mouse or pen: a finger on a cover scrolls the library.
    if (e.button !== 0 || e.pointerType === 'touch') return;
    onRef.current.coverPointerDown?.(id, e);
  }, [id]);

  const src = cover === undefined ? view.cover.src : cover;
  return (
    <div className={cn('card', view.sfw && 'card-sfw', className)} data-gallery-id={id} {...rest}>
      <Cover id={id} href={view.href} src={src} expected={view.cover.expected || !!src} badge={view.series ? view.badge : ''} onPointerDown={coverDown} />
      <Rest view={view} on={on} shown={shown} bar={bar} done={done} layers={layers} label={label} dlForm={dlForm} trForm={trForm} exporting={exporting} />
    </div>
  );
}

export const GalleryCard = memo(GalleryCardImpl);
