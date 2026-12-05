// grid-keys.ts — the keys of a page that shows a grid of cards (the library's, as 1.3's; a Browse list's): W and
// S scroll the window while held (Shift: twice as fast), and the arrows and A/D change the page (Shift: the first or
// the last), unless the grid has no pages (Continuous: the arrows are the browser's, A and D nothing).
import { useEffect, useRef } from 'react';

const SCROLL_SPEED = 22;      // W/S: px a frame with Shift held; half of it without (1.3's)

// A key the page's own keys leave alone: one an open list took, one in a text box, or one an open list,
// menu or dialog has.
const KEYS_TAKEN = '[role="listbox"], [role="menu"], [role="dialog"], [role="alertdialog"]';
const keysTaken = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  return e.defaultPrevented || (!!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable || !!el.closest?.(KEYS_TAKEN)));
};

export function useGridKeys(paging: { page: number; pages: number; continuous: boolean }, goToPage: (page: number) => void) {
  const pagingRef = useRef(paging);
  pagingRef.current = paging;
  const go = useRef(goToPage);
  go.current = goToPage;
  useEffect(() => {
    // W/S: a frame loop from the keydown, skipping the system's repeat delay. Each key held is a
    // direction; both cancel out.
    const held = new Set<'up' | 'down'>();
    let frame = 0, fast = false;
    const scroll = () => {
      const dir = (held.has('down') ? 1 : 0) - (held.has('up') ? 1 : 0);
      if (!dir) { frame = 0; return; }
      window.scrollBy(0, dir * (fast ? SCROLL_SPEED : SCROLL_SPEED / 2));
      frame = requestAnimationFrame(scroll);
    };
    const hold = (dir: 'up' | 'down') => {
      if (held.has(dir)) return;
      held.add(dir);
      if (!frame) frame = requestAnimationFrame(scroll);
    };
    const keys = (e: KeyboardEvent) => {
      if (keysTaken(e)) return;
      fast = e.shiftKey;   // Shift held: twice as fast, even mid-hold
      if (e.key === 'w' || e.key === 'W') { e.preventDefault(); hold('up'); return; }
      if (e.key === 's' || e.key === 'S') { e.preventDefault(); hold('down'); return; }
      const fwd = e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D';
      const bck = e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A';
      // (Continuous has no pages: the arrows are the browser's, A and D nothing.)
      if (!fwd && !bck || pagingRef.current.continuous) return;
      e.preventDefault();
      const now = pagingRef.current;
      const next = e.shiftKey ? (fwd ? now.pages : 1) : Math.max(1, Math.min(now.pages, now.page + (fwd ? 1 : -1)));
      if (next === now.page) return;
      go.current(next);
    };
    const released = (e: KeyboardEvent) => {
      fast = e.shiftKey;   // Shift let go: back to the half speed, live
      if (e.key === 'w' || e.key === 'W') held.delete('up');
      if (e.key === 's' || e.key === 'S') held.delete('down');
    };
    const lost = () => { held.clear(); fast = false; };
    document.addEventListener('keydown', keys);
    document.addEventListener('keyup', released);
    window.addEventListener('blur', lost);
    return () => {
      document.removeEventListener('keydown', keys);
      document.removeEventListener('keyup', released);
      window.removeEventListener('blur', lost);
      cancelAnimationFrame(frame);
    };
  }, []);
}
