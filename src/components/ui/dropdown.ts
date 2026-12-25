// dropdown.ts — the app's dropdowns: two kinds, one look (the owner, 2026-12-07: "there are only 2 types of
// dropdown in the app, connected and unconnected").
//
//   joined    a list hung straight off its box, the two one outline with a seam between (Select's field,
//             inset and toolbar);
//   standing  a list of its own, STAND_OFF px off what opened it, rounded all round as the header's page
//             menu is (Select's ghost, and any with `stand`: the versions'; Menu and ContextMenu; the suggestions under a text box, Listbox).
//
// Both are drawn with these pieces and nothing else: the frame (the lists' one line colour, the popover's
// shadow); rows 4px inside it all round, each rounded with its corners (lists.css); a row under the pointer
// or reached by the keyboard lit on the raised ground with its words in the text colour, eased; and a list
// opened by a press unrolls from the side it hangs from and rolls back up as it closes (a clip, not a fade:
// rule 11). A suggestion list follows the typing: it shows and goes with it, at once.
//
// A dropdown is one of those components (select.tsx, menu.tsx, listbox.tsx), never a list drawn by hand:
// app/tests/dropdowns.test.mjs fails a Base UI menu, select or popover used outside src/components/ui, a
// list of options made by hand, or these pieces borrowed outside it; ui-dropdowns.browser.mjs measures every
// kind of dropdown against the page menu's list. (Tailwind reads these strings where they are written: every
// one is whole here.)

// The frame of every dropdown. Its ground is its kind's: a standing list's below, a joined list's its box's.
export const FRAME = 'box-border border border-solid border-list-line text-foreground shadow-popover outline-none';
// A standing list: the popover's ground, rounded as the page menu's, its rows 4px in (lists.css).
export const STANDING = 'rounded-6 bg-popover [--list-radius:var(--radius-6)] [--list-inset:4px]';
// How far a standing list stands off what opened it, in px.
export const STAND_OFF = 4;
// A joined list's box while its list shows: the list's line, so that the two are one outline.
export const JOINED_BOX = 'data-unrolled:border-list-line';

// A row: rounded with the list (list-row), its ground and words eased as they light.
export const ROW = 'list-row outline-none transition-[background-color,color] duration-fast ease-standard';
// What lights a row: the pointer over it, and each list's own word for the row the keyboard is on.
export const LIT = {
  pointer: 'hover:bg-secondary hover:text-foreground',
  focus: 'focus-visible:bg-secondary focus-visible:text-foreground',          // a select's (data-highlighted is also the row it opened on)
  highlight: 'data-highlighted:bg-secondary data-highlighted:text-foreground', // a menu's
  active: 'aria-selected:bg-secondary aria-selected:text-foreground',          // a suggestion list's
} as const;

// Opened by a press: it unrolls away from what it hangs from and rolls back up (its shadow kept, 24px round).
export const UNROLL = 'transition-[clip-path] duration-open ease-out';
export const UNROLL_DOWN = '[clip-path:inset(0_-24px_-24px_-24px)] data-starting-style:[clip-path:inset(0_-24px_100%_-24px)] data-ending-style:[clip-path:inset(0_-24px_100%_-24px)]';
export const UNROLL_UP = '[clip-path:inset(-24px_-24px_0_-24px)] data-starting-style:[clip-path:inset(100%_-24px_0_-24px)] data-ending-style:[clip-path:inset(100%_-24px_0_-24px)]';
// A phone's bar's lists (menu.tsx's touch): out from behind the bar's edge and back, moved whole (phone-bar.css), cut there by
// what places them (their shadow kept on the other sides).
export const RISE = '[--behind:calc(100%+8px)] data-[side=bottom]:[--behind:calc(-100%-8px)] data-open:animate-[list-rise_.32s_ease-out_backwards] data-closed:animate-[list-sink_.18s_ease-in_both] motion-reduce:animate-none!';
export const RISE_CUT = 'data-[side=top]:[clip-path:inset(-24px_-24px_0_-24px)] data-[side=bottom]:[clip-path:inset(0_-24px_-24px_-24px)]';
// A list Base UI places, which says the side it took (data-side): down, or up where it went above.
export const UNROLL_BY_SIDE = `${UNROLL_DOWN} data-[side=top]:[clip-path:inset(-24px_-24px_0_-24px)] data-[side=top]:data-starting-style:[clip-path:inset(100%_-24px_0_-24px)] data-[side=top]:data-ending-style:[clip-path:inset(100%_-24px_0_-24px)]`;
