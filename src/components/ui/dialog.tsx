// Dialog — a box over the page that asks or shows something and holds the page still until it goes:
// the notices (confirm, alert, prompt, choice, ask, progress), the tag editor, the library filter,
// Settings' dialogs, reader settings, the keys, page properties, feedback, the benchmark. On Base
// UI's dialog.
//
//   layout  simple     one padded box: a title row, what it says, its buttons at the end (the
//                      notices, the page dialogs, the keys, feedback, the benchmark); all of it
//                      scrolls when the window is too short for it;
//           sectioned  a ruled header, a body that scrolls on its own, a ruled footer (Settings'
//                      dialogs, page properties).
//   size     its width (it is never wider than the window less 16px a side): xs 340 (the tag
//            editor, removing a chapter) · sm 440 (the notices, the keys, the backup choice) · md 480
//            (an operation, reader settings) · lg 520 (About) · xl 620 (the library filter) · 2xl
//            760 (the advanced options, page properties) · 3xl 960 (feedback) · 4xl 1120 (the
//            benchmark).
//   top      held by its top, a tenth of the window down, and not centred: where a press inside opens a part
//            that makes it taller, so what was pressed stays under the pointer.
//   layer    dialog (the pages' own dialogs), over (a dialog over the reader's own chrome and its
//            settings, which reach 430: page properties, feedback) or notice (notice.js's, over
//            everything else, the toast included).
//
// What scrolls stops where the box's corners begin to curve (owner, 2026-11-26): the browser draws a
// scrollbar the whole height of the box that scrolls, and nothing in CSS shortens one, so the box that
// scrolls is itself kept to the straight part of the side. A simple dialog's contents are a block of
// their own inside the frame, 12px (the rounding) off its top and bottom; a sectioned one's body has
// its header and footer there, and keeps the same off the bottom when no footer follows it. The
// spaces at rest are the same (S16): the 12px are part of the 20, and only what scrolls past is cut
// there and not at the frame. The rounding is a token (--radius-12; the phone form's --radius-10) and
// a theme may give it another value (themes.css), so every one of these spaces is worked out from it:
// the frame's is the rounding less its line, and what scrolls keeps what is left of the 20px (14),
// none where the rounding is more than that but the 2px a focus ring needs, which the frame gives up
// (the box that scrolls so reaches 2px into the curve, and only its bar is kept out: corner-clear). A
// rounder box so has more room at its ends, at rest too (the owner, 2026-12-05: with Classic's 20px
// its contents stood too near a theme's corners).
//
// T16, rules 10–12, as 1.3's overlays were:
//   - Focus is trapped in the box (modal 'trap-focus') and goes back to what had it when the box
//     closes; Escape and a press on the backdrop close it.
//   - The page's scrollbar stays where it is and the page doesn't move: no scroll lock (Base UI's
//     modal mode hides the scrollbar and pads the body). The layer the box is centred in holds the
//     page still instead, as 1.3's overlay did: a scroll container that contains overscroll, so no
//     wheel or swipe started over it reaches the page. It keeps the room of a scrollbar that isn't
//     there (--page-scrollbar-gap), as the body does, so the box stays put when the scrollbar comes
//     or goes behind it.
//   - The box is centred by the layer's flex layout, never by a transform (a translate(-50%) lands
//     on half pixels and follows the box's height as it grows).
//   - It shows at once and goes at once: nothing in it fades, zooms or moves (stock shadcn's
//     animations are not taken).
// A dialog over a dialog (a notice over Settings' advanced options) is a second one opened on top:
// its own backdrop over the first, only its own backdrop closing it.
//
// §5.3 F26: one shadow, the notices' (six dialogs had none). F27: 420 and 460 → 440, 780 → 760.
// F28: the title 15px bold, on a 20px line. F29 (owner): a header's close is the corner X (feedback's
// and the benchmark's text "Close" before). S16, one set of sizes per layout (shadcn's base-nova
// dialog the tiebreak): every side 20px; simple: 20 round, 12 under the title row, the buttons 16
// below what precedes them and 8 apart; sectioned: the header 16px 20px (52 tall with its title),
// the body 20, the footer 13px 20px (62 with its buttons), 10 apart; at 520px of window or less a
// sectioned dialog takes its 1.3 phone form (14px, the footer 11px 14px, radius 10, 8px off the
// window's edges).
//
// still: the box alone, drawn where it stands, outside any Dialog: no backdrop, layer, focus trap or
// title wiring, nothing done to the rest of the page (the /components page's still specimens).
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import { cva } from 'class-variance-authority';
import { Button } from './button';
import { DIALOG_TITLE } from './text';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type Layout = 'simple' | 'sectioned';
const LayoutContext = createContext<Layout>('simple');
const StillContext = createContext(false);

function Dialog({ modal = 'trap-focus', ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root modal={modal} {...props} />;
}

// What opens it, when a button does (a dialog the app opens from code is given `open` instead).
function DialogTrigger(props: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

const LAYER = { dialog: 'z-dialog', over: 'z-dialog-over', notice: 'z-notice' } as const;

const box = cva(
  'relative min-w-0 rounded-12 border border-solid border-input bg-popover text-popover-foreground shadow-dialog outline-none [overflow-wrap:anywhere]',
  {
    variants: {
      size: {
        xs: 'w-[min(340px,100%)]', sm: 'w-[min(440px,100%)]', md: 'w-[min(480px,100%)]', lg: 'w-[min(520px,100%)]',
        xl: 'w-[min(620px,100%)]', '2xl': 'w-[min(760px,100%)]', '3xl': 'w-[min(960px,100%)]', '4xl': 'w-[min(1120px,100%)]',
      },
      layout: {
        // (With its 1px line and the contents' own room: the rounding, or the 20px if that is more. 11px
        // as the app's first look has it.)
        simple: 'flex max-h-[calc(100dvh-32px)] flex-col overflow-hidden [--contents-py:max(2px,21px_-_var(--radius-12))] py-[calc(max(var(--radius-12)_-_1px,20px)_-_var(--contents-py))]',
        sectioned: 'flex max-h-[calc(100dvh-32px)] flex-col overflow-hidden max-[520.02px]:max-h-[calc(100dvh-16px)] max-[520.02px]:rounded-10',
      },
    },
  },
);

// A simple dialog's contents, which scroll. A block, as 1.3's notice box: the space between what it
// says and its buttons is the larger of the two margins, not their sum.
// (9px there: what is left of the 20px the frame's line and space do not take; never less than 2px,
// the room a focus ring needs, which reaches 1px past a control: what scrolls clips it at its edge.
// Those 2px are taken off the frame's, so a rounder box's spaces at rest stay as they were, and its
// contents then run that far past where the curve begins: corner-clear keeps the bar out of it, or,
// where no bar can be shortened, ends the box at the curve again while it scrolls (--off-t, --off-b).)
const SIMPLE_CONTENTS = cn('scroll-box corner-clear min-h-0 px-[20px] [--clear-t:calc(var(--contents-py)_+_min(0px,var(--radius-12)_-_21px))] [--clear-b:var(--clear-t)]',
  'mt-(--off-t) mb-(--off-b) pt-[calc(var(--contents-py)_-_var(--off-t))] pb-[calc(var(--contents-py)_-_var(--off-b))]');

type Size = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl';
type ContentProps = Omit<DialogPrimitive.Popup.Props, 'className'> & {
  size?: Size;
  layout?: Layout;
  layer?: keyof typeof LAYER;
  top?: boolean;
  still?: boolean;
  className?: string;
  backdropClassName?: string;
  children?: ReactNode;
};

function DialogContent({ size = 'sm', layout = 'simple', layer = 'dialog', top, still, className, backdropClassName, children, ...props }: ContentProps) {
  const inner = (
    <LayoutContext.Provider value={layout}>
      {layout === 'simple' ? <div data-slot="dialog-contents" className={SIMPLE_CONTENTS}>{children}</div> : children}
    </LayoutContext.Provider>
  );
  if (still) {
    return <div data-slot="dialog" data-layout={layout} className={cn(box({ size, layout }), className)} {...(props as ComponentProps<'div'>)}><StillContext.Provider value>{inner}</StillContext.Provider></div>;
  }
  const popup = (
    <DialogPrimitive.Popup data-slot="dialog" data-layout={layout} className={cn(box({ size, layout }), top && 'mt-[max(0px,calc(10dvh-16px))] max-h-[calc(90dvh-16px)] self-start', className)} {...props}>{inner}</DialogPrimitive.Popup>
  );
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop data-slot="dialog-backdrop" className={cn('fixed inset-0 bg-backdrop', LAYER[layer], backdropClassName)} />
      <DialogPrimitive.Viewport
        data-slot="dialog-viewport"
        className={cn(
          'fixed inset-0 flex items-center justify-center overflow-hidden overscroll-contain py-[16px] pr-[calc(16px+var(--page-scrollbar-gap))] pl-[16px]',
          layout === 'sectioned' && 'max-[520.02px]:py-[8px] max-[520.02px]:pr-[calc(8px+var(--page-scrollbar-gap))] max-[520.02px]:pl-[8px]',
          LAYER[layer],
        )}
      >
        {popup}
      </DialogPrimitive.Viewport>
    </DialogPrimitive.Portal>
  );
}

// The title row (simple) or the ruled header (sectioned): the title (and a description under it) at
// the start, what else it holds (a tone icon before, a close or a link after) in its row.
function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  const layout = useContext(LayoutContext);
  return (
    <div
      data-slot="dialog-header"
      className={cn(
        'flex min-w-0 shrink-0 items-center gap-[12px]',
        layout === 'simple' ? 'mb-[12px]' : 'justify-between border-0 border-b border-solid border-border px-[20px] py-[16px] max-[520.02px]:p-[14px]',
        className,
      )}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: Omit<DialogPrimitive.Title.Props, 'className'> & { className?: string }) {
  const classes = cn(DIALOG_TITLE, 'min-w-0 flex-1', className);
  if (useContext(StillContext)) return <h2 data-slot="dialog-title" className={classes} {...(props as ComponentProps<'h2'>)} />;
  return <DialogPrimitive.Title data-slot="dialog-title" className={classes} {...props} />;
}

function DialogDescription({ className, ...props }: Omit<DialogPrimitive.Description.Props, 'className'> & { className?: string }) {
  const classes = cn('mt-[4px] text-11 leading-[1.5] text-muted-foreground', className);
  if (useContext(StillContext)) return <p data-slot="dialog-description" className={classes} {...(props as ComponentProps<'p'>)} />;
  return <DialogPrimitive.Description data-slot="dialog-description" className={classes} {...props} />;
}

// A sectioned dialog's body, which scrolls on its own between the header and the footer. With no
// footer after it, it ends where the frame's bottom corners begin (12px up, 10 in the phone form), that
// much of its bottom space the frame's instead of its own.
function DialogBody({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-body"
      className={cn(
        'scroll-box min-h-0 min-w-0 flex-1 p-[20px] max-[520.02px]:p-[14px]',
        'last:mb-[calc(var(--radius-12)_-_1px)] last:pb-[max(0px,21px_-_var(--radius-12))] max-[520.02px]:last:mb-[calc(var(--radius-10)_-_1px)] max-[520.02px]:last:pb-[max(0px,15px_-_var(--radius-10))]',
        className,
      )}
      {...props}
    />
  );
}

// The buttons at the end: after what the box says (simple) or ruled off under the body (sectioned).
function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  const layout = useContext(LayoutContext);
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        'flex min-w-0 shrink-0 items-center justify-end',
        layout === 'simple' ? 'mt-[16px] flex-wrap gap-[8px]' : 'gap-[10px] border-0 border-t border-solid border-border px-[20px] py-[13px] max-[520.02px]:flex-wrap max-[520.02px]:px-[14px] max-[520.02px]:py-[11px]',
        className,
      )}
      {...props}
    />
  );
}

// The corner X: a borderless 28px button with its icon alone at 16, at the header row's end. Under a
// finger it takes a press 44px square around it (an area of its own, nothing drawn: 9px past its
// padding box, inside the 1px frame it has, each side), the box drawn and placed as with a mouse.
const CLOSE = 'shrink-0 pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-[9px]';
function DialogClose({ className, ...props }: Omit<DialogPrimitive.Close.Props, 'className' | 'render'> & { className?: string }) {
  const t = useT();
  const still = useContext(StillContext);
  if (still) return <Button data-slot="dialog-close" variant="ghost" size="icon" aria-label={t('common.close')} className={cn(CLOSE, className)}><X aria-hidden strokeWidth={2} /></Button>;
  return (
    <DialogPrimitive.Close
      data-slot="dialog-close"
      render={<Button variant="ghost" size="icon" aria-label={t('common.close')} className={cn(CLOSE, className)} />}
      {...props}
    >
      <X aria-hidden strokeWidth={2} />
    </DialogPrimitive.Close>
  );
}

export { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody, DialogFooter, DialogClose };
