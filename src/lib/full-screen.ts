// full-screen.ts — the whole screen for the site as it stands in a browser (Settings → Appearance, on a touch screen; the
// owner, 2026-12-25): the browser's bars and the phone's status bar put away, as the installed app has it. It is for where
// Shiori can't be installed, which a browser allows only on https: Shiori Desktop's library opened from another device.
//
// A browser gives a page the whole screen only as it is pressed, and takes it back as the page goes. So while the switch
// is on (kept on this device), the first press after the page opens, or is come back to, takes it. Left by the person (the
// system's Back or swipe), it stays left until then.
import { useSyncExternalStore } from 'react';

const KEY = 'shiori-fullscreen';
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
let wanted = read();
let armed = true;
const listeners = new Set<() => void>();

// Whether there is anything to switch: not in the installed app, which has a window of its own, nor on an iPhone.
export const canFullScreen = () => document.fullscreenEnabled
  && matchMedia('(pointer: coarse)').matches && (!!document.fullscreenElement || !matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches);

function take() {
  if (wanted && armed && !document.fullscreenElement && canFullScreen()) document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => { /* at the next press */ });
}
export function setFullScreen(on: boolean) {
  wanted = on;
  armed = true;
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* not kept */ }
  if (on) take(); else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  for (const listener of listeners) listener();
}
export const useFullScreen = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => wanted);

// (Once, by the frame. After what the press does itself, a file picker's press being good for one thing only.)
export function watchFullScreen() {
  addEventListener('click', take);
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.visibilityState === 'visible') armed = false; });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') armed = true; });
}
