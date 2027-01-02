// dev-mode.js — developer mode: the tools for working on Shiori itself (a translation server of one's own
// and its benchmark, the reader's loaded pages and its experimental engine, Shiori Desktop's updates from
// local builds). Hidden on purpose: pressing the version in About seven times turns it on, and seven more
// turn it off (src/routes/settings/about.tsx). Kept per device.
const KEY = 'shiori:devMode';
const listeners = new Set();

export function devMode() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function setDevMode(on) {
  try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* storage refused: stays as it was */ }
  for (const fn of [...listeners]) fn();
}

// Called on every change, in this window or another of the same address.
export function onDevMode(fn) {
  const other = (e) => { if (e.key === KEY) fn(); };
  listeners.add(fn);
  addEventListener('storage', other);
  return () => { listeners.delete(fn); removeEventListener('storage', other); };
}
