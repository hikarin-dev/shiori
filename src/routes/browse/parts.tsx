// The Browse page's pieces: the back arrow, a source's card (the library card's frame, cover box and title: gallery-card.css),
// its quiet stand-in while a list loads, a row (a heading, See all, and a run of cards that scrolls sideways; a list's row
// shows at most RUN_CARDS of it), the grid of a whole list, and the line a failure shows. Layout and sizes: ./browse.css.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref, type RefObject } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { formatCount } from '@lib/format.js';
import { LANG_NAME_TO_CODE } from '@lib/gallery-model.js';
import { getLang } from '@lib/i18n.js';
import { Button } from '@/components/ui/button';
import { Tag } from '@/components/ui/tag';
import { siteRoot } from '@/entry';
import { appIconStore } from '@/lib/app-icons';
import { CARD_FORMATS } from '@/lib/card-rules';
import { cardTags } from '@/lib/card-view';
import type { IconStore } from '@/lib/source-icons';
import { useT, type Translate } from '@/lib/i18n';
import { goTo } from '@/lib/links';
import { cn } from '@/lib/utils';
import { useCover, type Shown } from './covers';
import { addressOf, failureLine, retries, type Entry } from './data';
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
export function SourceIcon({ source }: { source: string }) {
  const store = iconStore();
  const src = useSyncExternalStore(store.subscribe, () => store.get(source));
  useEffect(() => { if (!src) store.want(source); }, [source, src, store]);
  return <span className="browse-source-icon" aria-hidden="true">{src && <img alt="" draggable={false} src={src} />}</span>;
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

// A source's cover in the card's portrait box (CoverFrame).
export function CoverBox({ source, value, wanted, className }: { source: string; value?: string | null; wanted: boolean; className?: string }) {
  return <CoverFrame shown={useCover(source, value, wanted)} className={className} />;
}

// A picture in the card's portrait box (the library card's .card-thumb-wrap): the box's ground until the picture
// can be shown as it will stay, then the picture, with its glow when it is landscape.
export function CoverFrame({ shown, className }: { shown: Shown | null; className?: string }) {
  const fit = shown?.fit;
  return (
    <span className={cn('card-thumb-wrap', className)}>
      {fit?.glow && <img className="card-thumb-glow" alt="" aria-hidden="true" decoding="sync" src={fit.glow.src} style={{ filter: fit.glow.blur }} />}
      {shown && <img className={fit?.landscape ? 'card-thumb landscape' : 'card-thumb'} alt="" draggable={false} decoding={fit?.landscape ? 'sync' : undefined} src={shown.src} />}
    </span>
  );
}

// An item's details as the library's card shows a gallery's (gallery-card.tsx): its page count on the meta line, then
// its languages' flags and its tags on one line, in the card's order and tones (card-view.ts cardTags; the app's own
// language's flag and the category as Settings → Library has them: ./prefs.ts, the grid's data-card-modes). Both lines
// are held where an item has none, so a detailed grid's cards are all as tall. Nothing in them is pressed: the card is.
const TAG_VARIANT = { category: 'category', artist: 'artist' } as const;
function Details({ details }: { details?: Entry['details'] }) {
  const t = useT();
  const hideAppLangFlag = usePref<boolean>('libHideAppLangFlag');
  const tags = details?.tags ?? [];
  const languages = tags.filter((tg) => tg.type === 'language' && tg.name.toLowerCase() !== 'translated')
    .map((tg) => (LANG_NAME_TO_CODE as Record<string, string>)[tg.name.toLowerCase()]).filter(Boolean);
  const chips = cardTags(tags, [...new Set(languages)], { ...CARD_FORMATS, t, lang: getLang(), prefs: { hideAppLangFlag } });
  return (
    <>
      <span className="card-meta">{details?.numPages ? `${formatCount(details.numPages)} ${t('card.pages')}` : ' '}</span>
      <span className="card-tags">
        {chips.map((chip, i) => (chip.kind === 'flag'
          ? <span key={`flag:${chip.code}`} className="card-tag-flag" data-lang-code={chip.code} data-tip={chip.tip}>
            <img className="flag-img" src={`${siteRoot}app/flags/${chip.flag}.svg`} alt={chip.code} loading="lazy" />
          </span>
          : chip.kind === 'tag' && (
            <Tag key={`${i}:${chip.type}:${chip.name}`} size="xs" variant={chip.type === 'category' || chip.type === 'artist' ? TAG_VARIANT[chip.type] : 'neutral'}
              className={cn('card-tag', chip.type === 'category' && 'category', chip.type === 'artist' && 'artist')} data-type={chip.type}>{chip.text}</Tag>
          )))}
      </span>
    </>
  );
}

// A source's item as a card: the cover, and two lines of its title (its whole title in its tip). It opens the
// item's view. `wanted`: whether its cover may be asked for (the card is on or near the screen). `tile`: a front row's
// (browse.css .browse-tile): no frame, the cover alone with its corners rounded, the title under it on the page's ground.
// `detailed`: a grid's card with its details' lines (Details). A grid's card is the library's (gallery-card.css): under
// the pointer it grows to show its whole title and every tag, over the cards below, nothing around it moving.
function SourceCard({ source, entry, wanted, tile = false, detailed = false, ref, className }: {
  source: string; entry: Entry; wanted: boolean; tile?: boolean; detailed?: boolean; ref?: Ref<HTMLAnchorElement>; className?: string;
}) {
  const title = <span className="card-title">{entry.title}</span>;
  return (
    <a ref={ref} className={cn('browse-card no-underline', tile ? 'browse-tile' : 'card', className)} href={addressOf({ kind: 'item', source, ref: entry.ref })} draggable={false}
      data-ref={entry.ref} data-tip={entry.title}>
      <CoverBox source={source} value={entry.cover} wanted={wanted} />
      {tile ? title : <span className="card-body">{title}{detailed && <Details details={entry.details} />}</span>}
    </a>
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
  const self = useRef<HTMLAnchorElement>(null);
  const near = useNear(self, null, '400px 0px');
  return <SourceCard ref={self} className="browse-grid-cell" source={source} entry={entry} wanted={near} detailed={detailed} />;
}

// The stand-in for a card whose list is still loading: its frame (a front row's: none) and empty cover box, nothing
// to press; `detailed`, a grid card's details' lines held empty.
export function Placeholder({ hidden = false, tile = false, detailed = false, className }: { hidden?: boolean; tile?: boolean; detailed?: boolean; className?: string }) {
  return (
    <div className={cn('browse-card browse-placeholder', tile ? 'browse-tile' : 'card', hidden && 'invisible', className)} aria-hidden="true">
      <span className="card-thumb-wrap" />
      {tile ? <span className="card-title" /> : (
        <span className="card-body">
          <span className="card-title" />
          {detailed && <><span className="card-meta">{' '}</span><span className="card-tags" /></>}
        </span>
      )}
    </div>
  );
}

// What a failure says, and Try again where trying again may help.
export function Failure({ t, error, onRetry, className }: { t: Translate; error: unknown; onRetry: () => void; className?: string }) {
  return (
    <div className={cn('browse-failure flex flex-wrap items-center gap-[10px] text-12 text-muted-foreground', className)} role="status">
      <span>{failureLine(t, error)}</span>
      {retries(error) && <Button variant="quiet" size="compact" coarse="40" onClick={onRetry}>{t('browse.retry')}</Button>}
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
        <Failure t={t} error={error} onRetry={() => onRetry?.()} className="absolute inset-0 justify-center px-[12px]" />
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
  return (
    <>
      <div className="browse-grid" data-card-modes={showCategory ? undefined : 'hide-category'}>
        {entries.map((e, i) => <GridCard key={`${i}:${e.ref}`} source={source} entry={e} detailed={detailed} />)}
        {Array.from({ length: holding }, (_, i) => <Placeholder key={`held:${i}`} className="browse-grid-cell" detailed={detailed} />)}
      </div>
      {children}
    </>
  );
}

// The back arrow, over an item or a list's grid (then what names the grid: place.tsx Heading).
export function Back({ t, children }: { t: Translate; children?: ReactNode }) {
  const navigate = useNavigate();
  // Back where this document has been somewhere before (the router's place in its history, which an address replaced
  // in place keeps); else to the front.
  const back = () => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : goTo(navigate, 'browse'));
  return (
    <div className="browse-heading mb-[16px] flex min-h-[28px] items-center gap-[8px]">
      <Button id="browseBack" variant="ghost" size="icon" coarse="40" aria-label={t('browse.back')} data-tip={t('browse.back')} onClick={back}>
        <ArrowLeft className="size-[16px]" />
      </Button>
      {children}
    </div>
  );
}
