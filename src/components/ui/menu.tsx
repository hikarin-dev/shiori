// Menu and ContextMenu — a short list of things to do, opened by a button (a library folder's ⋯, the
// benchmark's tiers) or by a right-click (a translated gallery's "Re-run from…", the reader's page
// menu). On Base UI's menu and context menu.
//
// Each is a standing dropdown (dropdown.ts), drawn as the header's page menu's list is: its frame,
// rounding and shadow, its items 4px inside it all round with their words 10px in, an item lit under the
// pointer or the keyboard (Base UI's highlight) as that list's rows are, and it unrolls from the side it
// hangs from as it opens and rolls back up as it closes (the owner, 2026-12-07: one look for every
// dropdown, where the menus had a darker hover of their own and showed and went at once).
//
//   variant  context    the app's menus (.ctx-menu): at most 320 wide; a title in 11px muted, items
//                       12px, a detail line under the label (11px, muted) and a key cap at its end
//                       (Kbd, menu size); a danger item in red; a separator 4px 2px off (Separator,
//                       menu spacing);
//            checklist  the benchmark's tier filter: 290 wide, ticks before each option;
//            touch      a phone's bar's (src/phone-bar.tsx), its items a finger's: 200 wide at least, or (touch-wide)
//                       as wide as the bar; it scrolls where the window is too short for it.
// An item's `form`: a row; on a phone, a row 44 tall in 14px, its icon 20px (touch; nested, further in), or a tile, its
// icon over its name, in a grid (MenuScroll) that scrolls in a box of its own where it has more than it shows. The one
// that is where the page is (aria-current) in bold.
// Disabled: .55.
//
// The keyboard as a menu's: the arrows move (and wrap), Home and End, typing a name goes to it,
// Enter or Space chooses, Escape closes and gives focus back to what opened it. It opens at once and
// closes on a choice, Escape, a press outside, a scroll or a resize (as 1.3's did). Non-modal: the
// page keeps its scrollbar (Base UI's modal menu hides it).
//
// Placed as Popover places its panel (popover.tsx): fixed to the window, 8px inside it; under its
// button, as far off it as every standing dropdown (STAND_OFF), or at the
// pointer, slid back inside the window where it would leave it; or, opened from code at a point
// (`point`: the reader's page menu, whose right-click the reader's own script takes), placed as a
// right-click's is. A menu opened from code (its `open` given) closes on a scroll or a resize too. §5.3 F30: one layer (900; 9000, 900 and 430 before).
// F32: a key cap's text in the text colour.
import { useEffect, useMemo, useRef, type ComponentProps, type ReactNode } from 'react';
import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { ContextMenu as ContextMenuPrimitive } from '@base-ui/react/context-menu';
import { cva } from 'class-variance-authority';
import { POSITIONER } from './popover';
import { FRAME, LIT, ROW, RISE, RISE_CUT, STANDING, STAND_OFF, UNROLL, UNROLL_BY_SIDE } from './dropdown';
import { Kbd } from './kbd';
import { Separator } from './separator';
import { cn } from '@/lib/utils';

type Variant = 'context' | 'checklist' | 'touch' | 'touch-wide';

const popup = cva(cn(FRAME, STANDING, 'p-(--list-inset)'), {
  variants: {
    variant: {
      context: cn(UNROLL, UNROLL_BY_SIDE, 'max-w-[320px]'),
      checklist: cn(UNROLL, UNROLL_BY_SIDE, 'w-[290px]'),
      touch: cn(RISE, 'scroll-box max-h-(--available-height) min-w-[200px]'),
      'touch-wide': cn(RISE, 'scroll-box max-h-(--available-height) w-(--anchor-width)'),
    },
  },
});

// Closes the menu when the page scrolls or the window is resized, as 1.3's menus did (Base UI's
// would follow what opened it). Only from the frame after it opened: a scroll's event comes at the
// next frame, so a scroll made just before (the page brought the button into view as Tab reached
// it, or a script's focus did) would otherwise close the menu its press had just opened. Opened by
// its button, Base UI says so (onOpenChange); opened from code, its `open` does.
function useCloseOnMove(open?: boolean) {
  const actions = useRef<MenuPrimitive.Root.Actions | null>(null);
  const isOpen = useRef(false);
  const armed = useRef(0);
  useEffect(() => {
    const close = (e: Event) => {
      // (Not a list of its own scrolled, MenuScroll's.)
      if (e.target instanceof Element && e.target.closest('[data-slot="menu"]')) return;
      if (isOpen.current && armed.current === -1) actions.current?.close();
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); cancelAnimationFrame(armed.current); };
  }, []);
  const track = (o: boolean) => {
    if (o === isOpen.current) return;
    isOpen.current = o;
    cancelAnimationFrame(armed.current);
    armed.current = o ? requestAnimationFrame(() => { armed.current = -1; }) : 0;
  };
  useEffect(() => { if (open !== undefined) track(open); });
  return { actions, track };
}

function Menu({ onOpenChange, ...props }: MenuPrimitive.Root.Props) {
  const { actions, track } = useCloseOnMove(props.open);
  return <MenuPrimitive.Root modal={false} actionsRef={actions} onOpenChange={(o, d) => { track(o); onOpenChange?.(o, d); }} {...props} />;
}

function MenuTrigger(props: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="menu-trigger" {...props} />;
}

// A right-click (or a long press) on its child opens it at the pointer.
function ContextMenu({ onOpenChange, ...props }: ContextMenuPrimitive.Root.Props) {
  const { actions, track } = useCloseOnMove(props.open);
  // (Its modal mode, which the context menu's types leave out, would hide the page's scrollbar.)
  const nonModal = { modal: false } as object;
  return <ContextMenuPrimitive.Root actionsRef={actions} onOpenChange={(o, d) => { track(o); onOpenChange?.(o, d); }} {...nonModal} {...props} />;
}

function ContextMenuTrigger(props: ContextMenuPrimitive.Trigger.Props) {
  return <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />;
}

type Side = 'top' | 'bottom' | 'left' | 'right';
// (No offset of its own: a menu stands as far off its button as every standing dropdown.)
type ContentProps = Omit<MenuPrimitive.Popup.Props, 'className'> & {
  variant?: Variant;
  side?: Side;
  align?: 'start' | 'center' | 'end';
  className?: string;
  // Opened by a right-click: at the pointer.
  context?: boolean;
  // Opened from code at a point (in the window's coordinates), placed as a right-click's menu is.
  point?: { x: number; y: number };
  // Placed against this element rather than its trigger (a menu the page opens from code: the re-run
  // menu under the translate button that was right-clicked).
  anchor?: MenuPrimitive.Positioner.Props['anchor'];
};

// At the pointer, its top left corner on it (Base UI's own is 2px right and 5px up). Where the window
// has no room below or to the right, it slides back inside, 8px from the edge, as 1.3's page menu was
// clamped (it never turns to open upward or leftward from the pointer).
const AT_POINTER = { sideOffset: 0, alignOffset: 0, collisionAvoidance: { side: 'shift', align: 'shift', fallbackAxisSide: 'none' } } as const;
// At a point given by code: the same, on a point of no size. (A right-click's menu slides back up over
// its point because Base UI knows it for one; `sticky` lets this one too.)
const AT_POINT = { ...AT_POINTER, side: 'bottom', align: 'start', sticky: true } as const;

function MenuContent({ variant = 'context', side = 'bottom', align = 'start', context, point, anchor, className, ...props }: ContentProps) {
  const Positioner = context ? ContextMenuPrimitive.Positioner : MenuPrimitive.Positioner;
  const x = point?.x, y = point?.y;
  const atPoint = useMemo(() => (x == null || y == null ? null : { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) }), [x, y]);
  const place = context ? AT_POINTER : atPoint ? AT_POINT : { side, align, sideOffset: STAND_OFF };
  const at = anchor ?? atPoint;
  const touch = variant === 'touch' || variant === 'touch-wide';
  // (A phone's bar's lists are there before they are opened: built in the press, they came late.)
  return (
    <MenuPrimitive.Portal keepMounted={touch}>
      <Positioner {...POSITIONER} {...place} {...(at ? { anchor: at } : {})} className={cn('z-menu', touch && RISE_CUT)}>
        <MenuPrimitive.Popup data-slot="menu" data-variant={variant} className={cn(popup({ variant }), className)} {...props} />
      </Positioner>
    </MenuPrimitive.Portal>
  );
}

// The menu drawn where it stands, still (the /components page's specimens): no Base UI.
function MenuPanel({ variant = 'context', className, ...props }: ComponentProps<'div'> & { variant?: Variant }) {
  return <div role="menu" data-slot="menu" data-variant={variant} className={cn(popup({ variant }), className)} {...props} />;
}

// A menu's title: what it is about (its items' group label).
function MenuTitle({ className, ...props }: Omit<MenuPrimitive.GroupLabel.Props, 'className'> & { className?: string }) {
  return <MenuPrimitive.GroupLabel data-slot="menu-title" className={cn(TITLE, className)} {...props} />;
}
const TITLE = 'px-[6px] pt-[5px] pb-[6px] text-11 text-muted-foreground';

// (Its words in the text colour at rest: a menu's items are things to do, none of them chosen.)
const ITEM = cn(
  ROW, 'block w-full cursor-pointer px-[6px] py-[6px] text-left text-12 text-foreground select-none', LIT.pointer, LIT.highlight,
  'data-disabled:cursor-default data-disabled:opacity-55',
);
// A danger item's words stay red when it is lit.
const DANGER = 'text-destructive hover:text-destructive data-highlighted:text-destructive';

// The items' forms on a phone.
const TOUCH = 'flex min-h-[44px] items-center px-[12px] text-14 text-muted-foreground aria-[current]:font-bold aria-[current]:text-foreground';
const FORMS = {
  row: '',
  touch: TOUCH,
  nested: `${TOUCH} pl-[24px]`,
  tile: 'flex min-w-0 flex-col items-center gap-[6px] px-[4px] py-[8px] text-center text-11 leading-[14px] text-muted-foreground aria-[current]:font-bold aria-[current]:text-foreground',
} as const;
const ICON = {
  row: '[&_svg]:size-[14px]',
  touch: 'size-[20px] items-center justify-center [&>*]:size-[20px]',
  tile: 'size-[28px] [&>*]:size-[28px]',
} as const;

type ItemParts = { danger?: boolean; detail?: ReactNode; shortcut?: string; icon?: ReactNode; form?: keyof typeof FORMS };

// What an item shows: its label (an icon before it, 14px; a key cap at its end), and a detail under.
function ItemBody({ children, detail, shortcut, icon, form = 'row' }: ItemParts & { children?: ReactNode }) {
  const picture = icon && <span aria-hidden className={cn('inline-flex shrink-0', ICON[form === 'nested' ? 'touch' : form])}>{icon}</span>;
  if (form === 'tile') return <>{picture}<span data-slot="menu-label" className="line-clamp-2 max-w-full [overflow-wrap:anywhere]">{children}</span></>;
  return (
    <>
      <span data-slot="menu-label" className={cn('block', (shortcut || icon) && 'flex items-center gap-[12px]', icon && 'justify-start gap-[8px]', form !== 'row' && 'min-w-0 gap-[12px]', shortcut && 'justify-between')}>
        {picture}
        <span className={cn(icon && shortcut && 'flex-1', form !== 'row' && 'truncate')}>{children}</span>
        {shortcut && <Kbd size="menu">{shortcut}</Kbd>}
      </span>
      {detail != null && <span data-slot="menu-detail" className="mt-[2px] block text-11 leading-[1.35] text-muted-foreground">{detail}</span>}
    </>
  );
}

function MenuItem({ danger, detail, shortcut, icon, form = 'row', className, children, ...props }: Omit<MenuPrimitive.Item.Props, 'className'> & ItemParts & { className?: string }) {
  return (
    <MenuPrimitive.Item data-slot="menu-item" data-danger={danger ? '' : undefined} className={cn(ITEM, FORMS[form], danger && DANGER, className)} {...props}>
      <ItemBody detail={detail} shortcut={shortcut} icon={icon} form={form}>{children}</ItemBody>
    </MenuPrimitive.Item>
  );
}

// An item drawn still, for the specimens.
function MenuItemStill({ danger, detail, shortcut, icon, disabled, className, children, ...props }: ComponentProps<'div'> & ItemParts & { disabled?: boolean }) {
  return (
    <div role="menuitem" data-slot="menu-item" data-disabled={disabled ? '' : undefined} className={cn(ITEM, danger && DANGER, className)} {...props}>
      <ItemBody detail={detail} shortcut={shortcut} icon={icon}>{children}</ItemBody>
    </div>
  );
}

// A checklist's option: a tick box (drawn as Checkbox draws one) before what it is.
const CHECK_ITEM = cn(ROW, 'group flex w-full cursor-pointer items-center gap-[8px] px-[6px] py-[6px] text-left text-12 text-foreground select-none', LIT.pointer, LIT.highlight, 'data-disabled:cursor-default data-disabled:opacity-55');
function Tick() {
  return (
    <span aria-hidden className="relative inline-flex size-[13px] shrink-0 items-center justify-center rounded-2 border border-solid border-check-border bg-check-ground text-primary-foreground group-data-checked:border-primary group-data-checked:bg-primary">
      <svg viewBox="0 0 13 13" className="absolute inset-[-1px] hidden size-[13px] group-data-checked:block" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><polyline points="2.9,6.9 5.1,9.1 10,3.6" /></svg>
    </span>
  );
}

function MenuCheckboxItem({ className, children, ...props }: Omit<MenuPrimitive.CheckboxItem.Props, 'className'> & { className?: string }) {
  return (
    <MenuPrimitive.CheckboxItem data-slot="menu-checkbox-item" closeOnClick={false} className={cn(CHECK_ITEM, className)} {...props}>
      <Tick />{children}
    </MenuPrimitive.CheckboxItem>
  );
}

function MenuCheckboxItemStill({ checked, className, children, ...props }: ComponentProps<'div'> & { checked?: boolean }) {
  return (
    <div role="menuitemcheckbox" aria-checked={!!checked} data-slot="menu-checkbox-item" data-checked={checked ? '' : undefined} className={cn(CHECK_ITEM, className)} {...props}>
      <Tick />{children}
    </div>
  );
}

// Tiles, four to a row. `scrolls`: more than its box shows, which is three rows and half of the next, so that it can
// be seen to go on; scrolled by a finger, the wheel or its bar, the menu round it staying.
function MenuScroll({ scrolls, className, ...props }: ComponentProps<'div'> & { scrolls?: boolean }) {
  return <div data-slot="menu-scroll" className={cn('grid grid-cols-4', scrolls && 'scroll-box grid! max-h-[224px]', className)} {...props} />;
}

function MenuGroup(props: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="menu-group" {...props} />;
}

// The line before what deletes (a folder's menu): a separator, 4px above and below and 2px in.
function MenuSeparator({ className, ...props }: ComponentProps<typeof Separator>) {
  return <Separator spacing="menu" className={className} {...props} />;
}

export {
  Menu, MenuTrigger, ContextMenu, ContextMenuTrigger, MenuContent, MenuPanel, MenuTitle, MenuItem, MenuItemStill,
  MenuCheckboxItem, MenuCheckboxItemStill, MenuGroup, MenuScroll, MenuSeparator, TITLE as MENU_TITLE,
};
