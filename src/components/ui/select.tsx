// Select — a choice from a list, drawn closed as a box with a chevron (Settings' fields, the library's
// sort, the tag editor's type, reader settings' font, the header's page menu).
//
//   variant  field (Settings, reader settings: on the subtle ground, the strong frame), inset (in a
//            dialog: on the page's ground, the plain frame), toolbar (the library's sort, on the
//            surface), ghost (the header's page menu: no frame until hovered).
//   size     default 36 (Settings' and the dialogs' fields) · toolbar 34 (the library's sort) · xs 26
//            (the header's page menu); each variant has its one.
//
// §5.3 S01, S06, S09, S12: Settings' selects 38 → 36, the dialogs' 34 → 36, reader settings' 30 → 36
// with its 11px text → 12; 10px in at the sides on a 1.4 line, as Input (Settings' were 11px in,
// reader settings' pointer the hand: it takes Settings' arrow).
//   stand    where its list stands on its own, as a menu's does (dropdown.ts), rather than hung off its box: from the
//            box's start (the ghost's always) or its end (the versions' dropdown, at a row's end). As wide as its
//            longest row, inside the window.
//   split    (`onPress`; the ghost's) two pieces in one frame, as a file manager's address bar has them: the
//            chosen label, a button of its own that goes where it says, and the chevron, which opens the
//            list. Dragging the label down opens it too (the owner, 2026-12-25: the chevron is small to aim at): let go over
//            an option, that one is chosen; let go anywhere else, the list stays. Nothing is drawn round them until they are pointed at: then one frame with a line
//            between the two, the piece pointed at raised. The list hangs off the pair. As wide as the ghost's
//            one box, so nothing beside it moves.
//   width    fill (its place), widest (held at its widest option, so it never jumps between picks:
//            every label sits in one grid cell, the others invisible — CSS, no measuring) or content.
//
// With a pointer it opens the app's list (Base UI's select, drawn as 1.3's Chromium list was:
// dropdown.css): hung straight off the box at the box's width, the two one outline with a faint seam,
// at most eight rows, unrolling from the box, the chevron turned; it opens upward only when just the
// space above can hold it. The same in every browser. On a touch screen it is a native <select>
// drawn closed the same, so the system's picker opens (T15); so it is in a browser without CSS
// anchor positioning, which the drawn list is placed by (T18). Its text keeps clear of the chevron
// drawn over it by its padding: the ghost's 22 is its 6 in, the 5px gap and the 11px chevron, so it
// is as wide as the drawn one, and as wide as its chosen label where the browser can size it so
// (field-sizing; elsewhere its widest), as 1.3's page menu was.
//
// The rows scroll in a box that stops 4px short of the list's rounded end (both ends of the ghost's):
// that space is the list's own, where it was the rows' before, so the browser's scrollbar, which runs
// the whole height of what scrolls, stays out of the corners (owner, 2026-11-26). The end by the box
// is square, and the rows run to the seam there. The space follows the rounding (--radius-6 less 2px:
// the 4px, where it is 6), so a theme's rounder list keeps its bar out of its corners too.
//
// Placement is CSS's (rule 10): the box is an anchor (anchor-name) and the list is placed against it
// with anchor positioning, at the box's bottom edge and width, in the same frame as any scroll or
// resize. Base UI's positioner still wraps the list (its popup needs it) but its computed place is
// overridden. The one decision made in script is which way to open, taken once as it opens, as
// dropdown.js did: a fact the stylesheet reads (data-up).
//
// The list is laid out in the box its own box moves with. A list on the window (position: fixed) is
// placed by layout where its box would be were nothing scrolled or stuck, and the browser then shifts
// it as it paints by how far the box has scrolled and stuck. That second part is the browser's to keep
// up to date, and for a box in something stuck (position: sticky: the header) it was not: the
// header's place changed with no scroll (a theme that floats it 16px down, chosen in Settings) and the
// page menu's list was drawn 16px up, over its box, while layout reported it in place (the owner,
// 2026-12-05; Chrome 158, measured from the picture). So a box inside something stuck has its list
// put in that same stuck box, placed against it (position: absolute): the two then move as one and
// nothing of the list's place is left to paint. Elsewhere the list is on the window, where the only
// shift is the page's own scrolling.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { Select as SelectPrimitive } from '@base-ui/react/select';
import { ChevronDown } from 'lucide-react';
import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { FOCUS_BOX } from './focus';
import { FRAME, JOINED_BOX, LIT, ROW as LIST_ROW, STANDING, STAND_OFF, UNROLL, UNROLL_DOWN, UNROLL_UP } from './dropdown';

// An option's `title` shows under the pointer (the system's tip, as 1.3's option titles did); a
// disabled one is listed but can't be chosen. Its `icon` goes before its label in the drawn box and
// list (the system's picker shows the label alone), its `tag` after it in the list alone (words: at the row's end, dim). A `hidden` one is shown in the box while it is the value and
// never listed, so every listed one, the one standing for the same thing included, is a choice.
export type SelectOption = { value: string; label: string; className?: string; title?: string; disabled?: boolean; icon?: ReactNode; tag?: ReactNode; hidden?: boolean };
type Variant = 'field' | 'inset' | 'toolbar' | 'ghost';
type Size = 'default' | 'toolbar' | 'xs';

const ROW = 28;        // an option's row, roughly: only to judge whether the list fits below
const MAX_ROWS = 8;    // the list shows at most this many and scrolls the rest

// The box. Its ground at rest is also its joined list's (they read as one); one that stands on its own has the menus'
// (dropdown.ts).
const GROUND: Record<Variant, string> = { field: 'bg-surface-subtle', inset: 'bg-background', toolbar: 'bg-card', ghost: '' };
// The pointer over it, as each had it: Settings' and the dialogs' the arrow, the toolbar's and the
// header's the hand. Its list's options take the same.
const CURSOR: Record<Variant, string> = { field: 'cursor-auto', inset: 'cursor-auto', toolbar: 'cursor-pointer', ghost: 'cursor-pointer' };
const box = cva(
  'inline-flex min-w-0 items-center gap-[8px] rounded-6 border border-solid text-left whitespace-nowrap text-foreground select-none transition-[background-color,border-color,box-shadow,outline-color] duration-fast ease-standard',
  {
    variants: {
      variant: {
        field: `border-input bg-surface-subtle data-unrolled:bg-surface-subtle ${FOCUS_BOX}`,
        inset: `border-border bg-background data-unrolled:bg-background ${FOCUS_BOX} disabled:opacity-60 data-disabled:opacity-60`,
        toolbar: `border-border bg-card data-unrolled:bg-card ${FOCUS_BOX}`,
        // The header's page menu: the shared keyboard ring, as the header's other controls.
        // (Its word in the text colour, as the header's buttons beside it: §5.3 F60.)
        ghost: 'border-transparent bg-transparent text-foreground data-unrolled:bg-transparent',
      },
      size: {
        default: 'min-h-[36px] px-[10px] py-[8px]',
        // (Fixed, as the toolbar's buttons beside it: the 34 holds whatever the face's line, F49.)
        toolbar: 'h-[34px] px-[12px] py-[8px]',
        xs: 'h-[26px] px-[6px]',
      },
      width: { fill: 'w-full', widest: '', content: '' },
    },
    compoundVariants: [
      { variant: 'ghost', class: 'gap-[5px]' },
    ],
  },
);
// The box's type, which its list shares (the list's eight rows are eight of its lines).
const TEXT: Record<Size, string> = { default: 'text-12 leading-[1.4]', toolbar: 'text-12', xs: 'text-13' };

// Hovered: the raised ground and the hover frame. With its list showing: its resting ground (each
// variant's, above), the hover frame, the corners by the list squared. Focused, its frame is the
// focused one under the pointer too (a hover weighs what focus-visible does and comes before it).
// "Its list showing" is data-unrolled: from the frame the list starts to unroll until the frame it
// has rolled up whole, which is later than data-popup-open's end (that goes as the closing begins).
// Box and list are one outline for exactly as long as there is a list: the corners are not eased
// (rounding them while a strip of the list still hangs there showed its sides past the curve), and
// the box takes the joined look at once, nothing of it eased (a press in the first moments of a hover
// would otherwise show its frame still on its way to the list's): it eases back once the list is gone.
const BOX_STATES = cn('hover:bg-secondary hover:border-border-hover data-unrolled:transition-none', JOINED_BOX);
// (A standing list is 4px off it, with corners of its own.)
const JOINED_EDGE = 'data-unrolled:not-data-up:rounded-b-none data-unrolled:data-up:rounded-t-none';

// A joined list's place, on the box's own device pixels. The browser paints the box's edges at whole
// device pixels (each edge rounded: left, then left + width), and paints the list, a layer of its own,
// from its rounded corner (left rounded, then width rounded): at a zoom where a CSS pixel is no whole
// number of device pixels the two disagree by one for some widths (measured: the list's right line one
// device pixel past the box's in 8 of 40 zooms and widths, all at 150% and 175%). So the list's edges
// are rounded here as the box's are painted, in device pixels (--dp: one device pixel in CSS px, kept
// on the positioner): its left and right each to the device pixel the box's falls on (the right inset
// counted from the window's other edge, hence rounded the other way), its width what lies between.
// It overlaps the box by the box's line (--dp at least: a line is never thinner than a device pixel),
// so its first row is the box's last and the seam takes that line's place.
const JOINED_SIDES = 'left-[round(nearest,anchor(left),var(--dp))]! right-[round(up,calc(anchor(right)_-_var(--dp)_/_2),var(--dp))]! w-auto!';
const JOINED_DOWN = 'top-[calc(round(nearest,anchor(bottom),var(--dp))_-_max(var(--dp),round(down,1px,var(--dp))))]!';
const JOINED_UP = 'bottom-[calc(round(up,calc(anchor(top)_-_var(--dp)_/_2),var(--dp))_-_max(var(--dp),round(down,1px,var(--dp))))]!';
const devicePixel = () => 1 / (globalThis.devicePixelRatio || 1);

// The split pair (Select's `onPress`): one frame, its pieces inside it, a line between them; frame and line drawn while
// it is pointed at, reached by the keyboard or its list shows.
const SPLIT = 'group/split inline-flex h-[26px] min-w-0 items-stretch rounded-6 border border-solid border-transparent whitespace-nowrap text-foreground select-none transition-[border-color] duration-fast ease-standard hover:border-border-hover has-focus-visible:border-border-hover has-data-unrolled:border-border-hover';
const PIECE = 'flex items-center border-0 border-solid bg-transparent p-0 text-left text-foreground cursor-pointer transition-[background-color,border-color] duration-fast ease-standard hover:bg-secondary disabled:cursor-default';
// (A piece's outer corners are the frame's inner ones: its radius less its line, whatever a look makes it.)
const SPLIT_START = 'rounded-l-[calc(var(--radius-6)-1px)]', SPLIT_END = 'rounded-r-[calc(var(--radius-6)-1px)]';
const SPLIT_LINE = 'shrink-0 border-l border-transparent group-hover/split:border-border-hover group-has-focus-visible/split:border-border-hover group-has-data-unrolled/split:border-border-hover';

// The list's options line up with the box's text: their side padding is the box's.
// The rows' box at a rounded end of the list: how far the list's corner curves past it (--clear), and
// the room it keeps inside itself there (--end): 4px, less what the box stands off where it is the box
// that must end short (corner-clear: a bar that cannot be shortened). At the seam's end --end is the 4px.
const ROUND_TOP = 'list-clear-t mt-(--off-t) [--end-t:max(0px,4px_-_var(--off-t))]';
const ROUND_BOTTOM = 'list-clear-b mb-(--off-b) [--end-b:max(0px,4px_-_var(--off-b))]';
// (A row's words keep their place under the box's, 10px in (the toolbar's 12): the row stands 4px in from the list's side.)
const INSET: Record<Size, string> = { default: 'px-[6px]', toolbar: 'px-[8px]', xs: 'px-[6px]' };

const coarseQuery = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
const subscribe = (changed: () => void) => { coarseQuery?.addEventListener('change', changed); return () => coarseQuery?.removeEventListener('change', changed); };
const isCoarse = () => !!coarseQuery?.matches;
// Whether the browser places a box by CSS anchor positioning; without it the drawn list has no place.
const ANCHORS = typeof CSS !== 'undefined' && CSS.supports('anchor-name: --a');

type Props = {
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  // Preview a row in the drawn list until the pointer leaves it or the list closes.
  onPreview?: (value: string | null) => void;
  pointer?: boolean;
  // The option already chosen picked again from the drawn list (no change of value). The system's picker says
  // nothing of it: a native <select> tells only a change.
  onReselect?: (value: string) => void;
  // Its label is a button of its own that does this, and its chevron alone opens the list (split, above).
  onPress?: () => void;
  variant?: Variant;
  size?: Size;
  width?: 'fill' | 'widest' | 'content';
  stand?: 'start' | 'end';
  disabled?: boolean;
  name?: string;
  id?: string;
  className?: string;
  // The system's picker (true) or the drawn list (false); by default, the system's on a touch screen.
  // A browser without anchor positioning always gets the system's.
  native?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
} & { [data: `data-${string}`]: string | undefined };

function Chevron({ className }: { className?: string }) {
  return <ChevronDown aria-hidden strokeWidth={2} className={cn('turns ml-auto size-[11px] shrink-0 text-muted-dim transition-[--turn,color] duration-open ease-standard', className)} />;
}

// The chosen label, or every label in one cell with only the chosen one showing (width widest).
function Label({ options, value, width }: { options: SelectOption[]; value: string | undefined; width: Props['width'] }) {
  const chosen = options.find((o) => o.value === value);
  if (width !== 'widest') {
    const label = <span className={cn('min-w-0 truncate', chosen?.className)}>{chosen?.label ?? ''}</span>;
    // Its icon 8px before it, as in the list, whatever the box's own gap (the ghost's 5 is its chevron's).
    return chosen?.icon ? <span className="flex min-w-0 items-center gap-[8px]">{chosen.icon}{label}</span> : label;
  }
  return (
    <span className="grid min-w-0">
      {options.map((o) => (
        <span key={o.value} aria-hidden={o.value !== value} className={cn('[grid-area:1/1] truncate', o.value !== value && 'invisible', o.className)}>{o.label}</span>
      ))}
    </span>
  );
}

const PULL = 6;   // how far down a press is dragged, in px, before it is a pull on the list and no press

// The label of a split pair pulled down: `pulled` as it passes PULL, `released` as it is let go after that. The press
// it began as is then no press (`wasPull`, asked by its click).
function usePull(pulled: () => void, released?: () => void) {
  const pull = useRef(false), stop = useRef(() => {});
  useEffect(() => () => stop.current(), []);
  return {
    wasPull: () => pull.current,
    onPointerDown: (e: PointerEvent) => {
      pull.current = false;
      if (e.button !== 0 || !e.isPrimary) return;
      const { clientX: x, clientY: y, pointerId } = e, watching = new AbortController();
      stop.current = () => watching.abort();
      const on = (type: 'pointermove' | 'pointerup' | 'pointercancel', then: (e: globalThis.PointerEvent) => void) =>
        document.addEventListener(type, (e) => { if (e.pointerId === pointerId) then(e); }, { signal: watching.signal });
      on('pointermove', (e) => {
        if (pull.current || e.clientY - y < PULL || e.clientY - y < Math.abs(e.clientX - x)) return;
        pull.current = true;
        pulled();
      });
      on('pointerup', () => { watching.abort(); if (pull.current) released?.(); });
      on('pointercancel', () => watching.abort());
    },
  };
}

function Select({ options, value, defaultValue, onValueChange, onPreview, pointer, onReselect, onPress, variant = 'field', stand = variant === 'ghost' ? 'start' : undefined, size, width, disabled, name, id, className, native, ...rest }: Props) {
  const s: Size = size ?? (variant === 'toolbar' ? 'toolbar' : variant === 'ghost' ? 'xs' : 'default');
  const w = width ?? (variant === 'toolbar' ? 'widest' : variant === 'ghost' ? 'content' : 'fill');
  const coarse = useSyncExternalStore(subscribe, isCoarse, () => false);
  const [own, setOwn] = useState(defaultValue ?? options[0]?.value);
  const current = value ?? own;
  const choose = (v: string) => { setOwn(v); onValueChange?.(v); };
  const anchor = `--select-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [up, setUp] = useState(false);
  // Its list showing at all: from the first of it unrolled to the last of it rolled up.
  const [unrolled, setUnrolled] = useState(false);
  // Whether its box is in the page's flow (then its list goes behind the header as the box does when
  // the page scrolls; a list of a header's own, wherever that header is drawn, or of a dialog's stays
  // over everything).
  const [inPage, setInPage] = useState(false);
  // What its box is stuck to the window in, if anything (the header): its list goes in there.
  const [holder, setHolder] = useState<HTMLElement | null>(null);
  // One device pixel in CSS px, followed while the list shows (the browser's zoom changes it).
  const [dp, setDp] = useState(devicePixel);
  useEffect(() => {
    if (!unrolled) return;
    const query = matchMedia(`(resolution: ${globalThis.devicePixelRatio}dppx)`);
    const changed = () => setDp(devicePixel());
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
  }, [unrolled, dp]);
  const cursor = pointer ? 'cursor-pointer' : CURSOR[variant];
  const boxClass = cn(box({ variant, size: s, width: w }), TEXT[s], cursor, cursor === 'cursor-pointer' && 'disabled:cursor-default data-disabled:cursor-default', BOX_STATES, !stand && JOINED_EDGE, className);
  const trigger = useRef<HTMLButtonElement>(null);

  const system = !ANCHORS || (native ?? coarse);
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLSelectElement>(null);
  // As its list starts to show.
  const opening = () => {
    setUnrolled(true);
    setDp(devicePixel());
    // Which way it opens, settled as it opens: down, unless only the space above can hold it.
    if (trigger.current) {
      setInPage(!!trigger.current.closest('main') && !trigger.current.closest('header'));
      let stuck = trigger.current.parentElement;
      while (stuck && getComputedStyle(stuck).position !== 'sticky') stuck = stuck.parentElement;
      // (Only a box stuck to the window itself: inside something that cuts off what leaves it, a
      // list in the stuck box would be cut off too, so there it stays over the page as any other.)
      for (let el = stuck?.parentElement; stuck && el && el !== document.body; el = el.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(el);
        if (overflowX !== 'visible' || overflowY !== 'visible') stuck = null;
      }
      setHolder(stuck);
      const r = trigger.current.getBoundingClientRect(), below = innerHeight - r.bottom;
      setUp(variant !== 'ghost' && below < Math.min(options.length, MAX_ROWS) * ROW + 10 && r.top > below);
    }
  };
  // (The system's picker opens only where a press ends.)
  const { wasPull, onPointerDown } = usePull(() => { if (!system && !disabled && !open) { opening(); setOpen(true); } },
    () => { if (system) picker.current?.showPicker?.(); });

  // The split pair's frame round its two pieces, its label's button in it.
  const pair = (chevron: ReactNode) => (
    <span data-slot="select-split" className={cn(SPLIT, TEXT[s], className)} style={{ anchorName: anchor } as CSSProperties}>
      <button type="button" data-slot="select-press" disabled={disabled} onPointerDown={onPointerDown} onClick={() => { if (!wasPull()) onPress?.(); }}
        className={cn(PIECE, SPLIT_START, 'min-w-0 shrink pr-[4px] pl-[6px]', system && 'touch-pan-x')}>
        <Label options={options} value={current} width={w} />
      </button>
      {chevron}
    </span>
  );

  if (onPress && system) {
    // The system's picker, over the chevron's piece alone (a finger's 40 tall there, and 8px past its end).
    return pair(
      <span className={cn(PIECE, SPLIT_LINE, SPLIT_END, 'relative w-[18px] justify-center has-focus-visible:outline-2 has-focus-visible:outline-solid has-focus-visible:outline-ring')}>
        <Chevron className="ml-0" />
        <select ref={picker} id={id} name={name} disabled={disabled} value={current} onChange={(e) => choose(e.target.value)}
          className="absolute left-0 -right-[8px] -inset-y-[8px] w-[calc(100%+8px)] cursor-pointer appearance-none opacity-0" {...rest}>
          {options.map((o) => <option key={o.value} value={o.value} className={o.className} title={o.title} disabled={o.disabled} hidden={o.hidden}>{o.label}</option>)}
        </select>
      </span>,
    );
  }

  if (system) {
    // The system's picker, over a box drawn as the other's.
    return (
      <span data-slot="select" className={cn('relative inline-grid min-w-0', w === 'fill' && 'w-full')}>
        <select
          id={id} name={name} disabled={disabled} value={current} onChange={(e) => choose(e.target.value)}
          className={cn(boxClass, 'appearance-none [grid-area:1/1]', variant === 'ghost' ? 'pr-[22px] [field-sizing:content]' : 'pr-[30px]')}
          {...rest}
        >
          {options.map((o) => <option key={o.value} value={o.value} className={o.className} title={o.title} disabled={o.disabled} hidden={o.hidden}>{o.label}</option>)}
        </select>
        <Chevron className={cn('pointer-events-none absolute top-1/2 -translate-y-1/2', variant === 'ghost' ? 'right-[6px]' : 'right-[11px]')} />
      </span>
    );
  }

  return (
    <SelectPrimitive.Root
      value={current}
      // (Base UI says the option already chosen too, pressed again.)
      onValueChange={(v) => { if (typeof v === 'string') (onReselect && v === current ? onReselect : choose)(v); }}
      // (Its pair's list is opened by a pull on the label too, so its being open is kept here.)
      {...(onPress ? { open } : {})}
      onOpenChange={(open) => { setOpen(open); if (open) opening(); else onPreview?.(null); }}
      // (The list rolled up whole: only now is the box on its own again.)
      onOpenChangeComplete={(open) => { if (!open) setUnrolled(false); }}
      items={options}
      modal={false}
      disabled={disabled}
      name={name}
    >
      {onPress ? pair(
        <SelectPrimitive.Trigger
          id={id} ref={trigger} data-slot="select-trigger" data-variant={variant} data-unrolled={unrolled ? '' : undefined}
          className={cn(PIECE, SPLIT_LINE, SPLIT_END, 'w-[18px] justify-center data-popup-open:bg-secondary [&[data-popup-open]_svg]:[--turn:1] [&:is(:hover,[data-popup-open])_svg]:text-muted-foreground')}
          {...rest}
        >
          <Chevron className="ml-0" />
        </SelectPrimitive.Trigger>,
      ) : (
        <SelectPrimitive.Trigger
          id={id}
          ref={trigger}
          data-slot="select-trigger"
          data-variant={variant}
          data-up={up ? '' : undefined}
          data-unrolled={unrolled ? '' : undefined}
          style={{ anchorName: anchor } as CSSProperties}
          className={cn(boxClass, '[&[data-popup-open]_svg]:[--turn:1] [&:is(:hover,[data-popup-open])_svg]:text-muted-foreground')}
          {...rest}
        >
          <Label options={options} value={current} width={w} />
          <Chevron />
        </SelectPrimitive.Trigger>
      )}
      {/* (In a stuck box the portal's own element is no box of its own: it would be an item of the header's row.) */}
      <SelectPrimitive.Portal container={holder ?? undefined} className={holder ? 'contents' : undefined}>
        <SelectPrimitive.Positioner
          alignItemWithTrigger={false}
          data-slot="select-positioner"
          data-up={up ? '' : undefined}
          style={{ positionAnchor: anchor, '--dp': `${dp}px`, '--stand-off': `${STAND_OFF}px` } as CSSProperties}
          className={cn(
            // Placed by CSS against the box, whatever the positioner computed.
            holder ? 'absolute!' : 'fixed!', 'inset-auto! m-0! transform-none!',
            inPage ? 'z-page-popup' : 'z-select',
            stand
              ? cn('min-w-[anchor-size(width)]!', up ? 'bottom-[calc(anchor(top)+var(--stand-off))]!' : 'top-[calc(anchor(bottom)+var(--stand-off))]!',
                stand === 'end' ? 'left-[8px]! right-[anchor(right)]! w-fit! justify-self-end' : 'left-[anchor(left)]! w-max!')
              : cn(JOINED_SIDES, up ? JOINED_UP : JOINED_DOWN),
          )}
        >
          <SelectPrimitive.Popup
            data-slot="select-list"
            className={cn(
              // A dropdown's frame (dropdown.ts). Joined, the outline's three sides (the fourth is the box's):
              // the seam is the rows' own line, inside them, so the sides run from box to list in one colour
              // with nothing crossing them.
              FRAME,
              // (The one list look: lists.css. Its rows follow this rounding.)
              '[--list-radius:var(--radius-6)]',
              stand ? STANDING : GROUND[variant],
              TEXT[s],
              // (Cut at its corners: a row scrolled to a rounded end would stand out of them.)
              'overflow-hidden', !stand && (up ? 'rounded-t-6 border-b-0' : 'rounded-b-6 border-t-0'),
              // It unrolls away from the box.
              UNROLL, up ? UNROLL_UP : UNROLL_DOWN,
            )}
          >
            <SelectPrimitive.List
              data-slot="select-rows"
              className={cn(
                // Eight rows at most, then it scrolls; the seam by the box stays where it is. The rows' box is
                // the list's whole height, 4px inside it at each end, and the scrollbar keeps out of the
                // list's rounded corners (corner-clear: scroll-box.css). The list is drawn as a menu is (the
                // owner, 2026-12-05; lists.css): its rows as far in from its sides, each a rounded block.
                'corner-clear box-border overflow-y-auto max-h-[calc(8*(1lh+12px)+var(--end-t)+var(--end-b)+var(--seam))] px-[4px] pt-(--end-t) pb-(--end-b)',
                stand ? '[--seam:0px]' : cn('[--seam:1px] border-0 border-solid border-border', up ? 'border-b' : 'border-t'),
                stand || up ? ROUND_TOP : '[--end-t:4px]', stand || !up ? ROUND_BOTTOM : '[--end-b:4px]',
              )}
            >
              {options.filter((o) => !o.hidden).map((o) => (
                <SelectPrimitive.Item
                  key={o.value}
                  value={o.value}
                  title={o.title}
                  disabled={o.disabled}
                  data-slot="select-option"
                  onPointerEnter={open && onPreview && !o.disabled ? e => { if (e.pointerType !== 'touch') onPreview(o.value); } : undefined}
                  onPointerLeave={onPreview && (() => onPreview(null))}
                  className={cn(
                    LIST_ROW, 'py-[6px] whitespace-normal text-muted-foreground', cursor,
                    // Lit under the pointer, or reached by the keyboard (not merely the one the list
                    // opened on), as 1.3's list showed it.
                    'data-[selected]:font-semibold data-[selected]:text-foreground', LIT.pointer, LIT.focus,
                    // Listed, not to be chosen (as Chromium's list greyed a disabled option).
                    'data-disabled:cursor-default data-disabled:text-muted-dim data-disabled:hover:bg-transparent data-disabled:hover:text-muted-dim',
                    INSET[s], o.className,
                  )}
                >
                  {o.icon || o.tag
                    ? <span className="flex items-center gap-[8px]">{o.icon}<SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>{typeof o.tag === 'string' ? <span className="ml-auto pl-[12px] text-11 text-muted-dim">{o.tag}</span> : o.tag}</span>
                    : <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>}
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.List>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export { Select };
