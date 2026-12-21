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
  return linkedTo((event.target as Element | null)?.closest?.('a[href]'));
}
// The address inside the app a link goes to, or null where the browser follows it itself.
function linkedTo(link: Element | null | undefined) {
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
let warmed: Navigate | null = null;
export function keepLinksInApp(navigate: Navigate, warm?: Navigate) {
  warmed = warm ?? null;
  document.addEventListener('click', (event) => {
    const to = inApp(event);
    if (to == null) return;
    event.preventDefault();
    navigate(to);
  });
  if (warm) document.addEventListener('pointerdown', (event) => { const to = inApp(event); if (to != null) warm(to); });
}

// Links under `root` warm the page they go to (keepLinksInApp's `warm`) a little before any press: when the
// pointer rests on one, REST_MS without leaving it, or one takes the focus. A pointer passing over them warms
// nothing. (The overview's links to the reader: its Read, cover, title, chapters and page tiles.) Returns what
// ends it.
const REST_MS = 50;
export function warmOnRest(root: HTMLElement) {
  let over: Element | null = null, timer = 0;
  const warm = (link: Element) => { const to = linkedTo(link); if (to != null) warmed?.(to); };
  const linkAt = (event: Event) => {
    const link = (event.target as Element | null)?.closest?.('a[href]');
    return link && root.contains(link) ? link : null;
  };
  const enter = (event: PointerEvent) => {
    const link = linkAt(event);
    if (link === over) return;
    over = link;
    clearTimeout(timer);
    if (link) timer = window.setTimeout(() => warm(link), REST_MS);
  };
  const leave = (event: PointerEvent) => {
    if (over && !(event.relatedTarget instanceof Node && over.contains(event.relatedTarget))) { over = null; clearTimeout(timer); }
  };
  const focus = (event: FocusEvent) => { const link = linkAt(event); if (link) warm(link); };
  // A press warms its link itself (keepLinksInApp): the rest it began on is over. Left running, the rest's warm
  // could come after the page it warms had started and read its own, and read it all again for nothing.
  const press = () => clearTimeout(timer);
  root.addEventListener('pointerover', enter);
  root.addEventListener('pointerout', leave);
  root.addEventListener('focusin', focus);
  root.addEventListener('pointerdown', press);
  return () => {
    clearTimeout(timer);
    root.removeEventListener('pointerover', enter);
    root.removeEventListener('pointerout', leave);
    root.removeEventListener('focusin', focus);
    root.removeEventListener('pointerdown', press);
  };
}
