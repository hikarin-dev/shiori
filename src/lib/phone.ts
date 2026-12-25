// phone.ts — whether the window is a phone's width (600px or less, as the stylesheets' phone forms): the frame then
// draws the phone's bar (src/phone-bar.tsx) in place of the common header, and Safe Mode stands aside.
import { useSyncExternalStore } from 'react';

const query = () => matchMedia('(max-width: 600px)');
const subscribe = (listener: () => void) => { const width = query(); width.addEventListener('change', listener); return () => width.removeEventListener('change', listener); };
export const isPhone = () => query().matches;
export const usePhone = () => useSyncExternalStore(subscribe, isPhone);

// The part of the window the page shows in: between the header, or the phone's bar at the top, and the phone's bar at
// the bottom (what scrolls at an edge, or opens towards one, keeps to it).
export function pageRoom() {
  const header = document.querySelector('.app-header')?.getBoundingClientRect();
  const bar = document.querySelector('.phone-bar')?.getBoundingClientRect();
  const low = !!bar && bar.top > innerHeight / 2;
  return { top: Math.max(0, header?.bottom ?? 0, bar && !low ? bar.bottom : 0), bottom: low ? bar.top : innerHeight };
}
