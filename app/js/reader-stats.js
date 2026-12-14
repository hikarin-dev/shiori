// reader-stats.js — the reader's "Stats for nerds" panel, offered while the experimental reader engine is turned on
// (src/reader-x/pick.ts hosts it, src/reader-x/stats.ts draws it): the page menu's item and the Y key reach it here,
// whichever engine draws the pages.
let _host = null;
export function setStatsHost(host) {
  _host = host;
  return () => { if (_host === host) _host = null; };
}
export const statsOffered = () => !!_host?.offered();
export function toggleStats() { _host?.toggle(); }
