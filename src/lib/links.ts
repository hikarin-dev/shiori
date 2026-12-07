// links.ts — a plain link to an address the one page draws is followed inside the app, without a page
// load, as React's own links are. React's markup uses the router's links; this is for the rest (a
// link in markup the app didn't write as a component, a link in translated text). A link to an address
// that is no page of the app (pages.js decides: a file of the site, another site) loads as always, and
// so does anything the person asks the browser for: a modifier key, another window, a download.
import { APP_PAGE, pageFile } from '@lib/pages.js';
import { siteRoot } from '../entry';

type Navigate = (to: string) => unknown;

// Whether the one page draws the address `segment` (a path from the site's root, without slashes):
// then it is followed inside the app; any other is a page load.
const drawnHere = (segment: string) => pageFile(segment) === APP_PAGE;

// Goes to `path` (from the site's root: 'settings', 'overview?g=…', '' for the library): a route
// change for a page the one page draws, a plain navigation for any other address.
export function goTo(navigate: Navigate, path: string) {
  if (drawnHere(path.split(/[?#]/)[0])) navigate(`/${path}`);
  else location.assign(siteRoot + path);
}

// The address inside the app a press on a link goes to ('/overview?g=…'), or null where the browser
// follows it itself.
function inApp(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = (event.target as Element | null)?.closest?.('a[href]');
  if (!(link instanceof HTMLAnchorElement)) return null;
  if ((link.target && link.target !== '_self') || link.hasAttribute('download')) return null;
  const url = new URL(link.href);
  if (url.origin !== location.origin || !url.pathname.startsWith(siteRoot)) return null;
  // Another place on this same page: the browser's own way.
  if (url.hash && url.pathname === location.pathname && url.search === location.search) return null;
  const segment = url.pathname.slice(siteRoot.length);
  return drawnHere(segment) ? `/${segment}${url.search}${url.hash}` : null;
}

// `warm`: the press on such a link has begun (the pointer down on it): what the page there needs can
// be asked for in the time until it is let go, so the page draws whole as it comes.
export function keepLinksInApp(navigate: Navigate, warm?: Navigate) {
  document.addEventListener('click', (event) => {
    const to = inApp(event);
    if (to == null) return;
    event.preventDefault();
    navigate(to);
  });
  if (warm) document.addEventListener('pointerdown', (event) => { const to = inApp(event); if (to != null) warm(to); });
}
