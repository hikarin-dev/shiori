// The Browse page's pieces: a source's card (the library card's frame, cover box, id line and title: gallery-card.css),
// its quiet stand-in while a list loads, a row (a heading, See all, and a run of cards that scrolls sideways; a list's row
// shows at most RUN_CARDS of it), the grid of a whole list, and the line a failure shows. Layout and sizes: ./browse.css.
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type Ref, type RefObject } from 'react';
import { ChevronRight } from 'lucide-react';
import { formatCount } from '@lib/format.js';
import { LANG_NAME_TO_CODE } from '@lib/gallery-model.js';
import { getLang } from '@lib/i18n.js';
import { CardTags, type CardHandlers } from '@/components/gallery-card';
import { Button } from '@/components/ui/button';
import { useSiteIcon } from '@/lib/appearance';
import { appIconStore } from '@/lib/app-icons';
import { CARD_FORMATS } from '@/lib/card-rules';
import { cardTags, ratedSafe, type CardView } from '@/lib/card-view';
import { flagToken, tagToken } from '@/lib/library-search';
import type { IconStore } from '@/lib/source-icons';
import { useT, type Translate } from '@/lib/i18n';
import type { Scrambler } from '@/lib/safe-mode';
import { cn } from '@/lib/utils';
import { useCover, type Shown } from './covers';
import { addressOf, failureLine, idOf, retries, type Entry } from './data';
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

// An item's details as the library's card shows a gallery's: its page count on the meta line, then its chips on one
// line (gallery-card.tsx CardTags; `shown`, Safe Mode's words in place of the tags'). Both lines are held where an
// item has none, so a detailed grid's cards are all as tall. A chip the page's search takes (TagSearch) adds itself to
// it, as a library card's does; the rest of the card opens the item.
function Details({ details, chips, shown }: { details?: Entry['details']; chips: CardView['tags']; shown?: (string | null)[] }) {
  const t = useT();
  const search = useContext(TagSearch);
  const on = useMemo<CardHandlers | undefined>(() => (search ? {
    tag: (_id, tag) => search.add(tagToken(tag.type, String(tag.name).trim())),
    flag: (_id, _code, name) => { if (name) search.add(flagToken(name)); },
  } : undefined), [search]);
  return (
    <>
      <div className="card-meta">{details?.numPages ? `${formatCount(details.numPages)} ${t('card.pages')}` : ' '}</div>
      <CardTags tags={chips} shown={shown} on={on} pressable={search?.takes} />
    </>
  );
}

// A source's item as a card: the cover, and two lines of its title. It opens the item's view. `wanted`: whether its
// cover may be asked for (the card is on or near the screen). `tile`: a front row's (browse.css .browse-tile): no
// frame, the cover alone with its corners rounded, the title under it on the page's ground (no tip: no card has one). `detailed`: a grid's card with its details' lines (Details). A grid's card is the library's
// (gallery-card.css): its id line first (the source's icon, then the item's id at its source: data.ts idOf; nothing in
// it pressed, the card is), then its title; under the pointer it grows to show its whole title and every tag, over the
// cards below, nothing around it moving; so it has no tip.
// Safe Mode as the library's card has it: its cover blurred unless the item is rated safe or suggestive (card-sfw:
// one rated otherwise, or not rated, is blurred), and its title, id and tags in the scrambler's words.
function SourceCard({ source, entry, wanted, tile = false, detailed = false, ref, className }: {
  source: string; entry: Entry; wanted: boolean; tile?: boolean; detailed?: boolean; ref?: Ref<HTMLAnchorElement>; className?: string;
}) {
  const scrambler = useContext(SafeWords);
  const chips = useChips(entry.details);
  const idText = tile ? '' : idOf(source, entry);
  const safe = scrambler?.words(`${source}\u0000${entry.ref}`, entry.title, idText, chips);
  const sfw = ratedSafe({ tags: entry.details?.tags });
  const title = <span className="card-title">{safe?.title ?? entry.title}</span>;
  return (
    <a ref={ref} className={cn('browse-card no-underline', tile ? 'browse-tile' : 'card', sfw && 'card-sfw', className)}
      href={addressOf({ kind: 'item', source, ref: entry.ref })} draggable={false} data-ref={entry.ref}>
      <CoverBox source={source} value={entry.cover} wanted={wanted} />
      {tile ? title : (
        <div className="card-body">
          <div className="card-id-row"><SourceIcon source={source} hidden={!!safe && !sfw} /><div className="card-id">{safe?.idText ?? idText}</div></div>
          {title}{detailed && <Details details={entry.details} chips={chips} shown={safe?.tags} />}
        </div>
      )}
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
