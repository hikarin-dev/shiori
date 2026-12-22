// source-sign-in.js — signing in to a source's site, for the app's own windows (main.js: 'shiori:source-sign-in',
// 'shiori:source-sign-out'), as koharu does it: the site's own sign-in page in a window of its own on the session the
// sources' requests use (source-fetch.js, source-library/sender.ts), so the person types their password into the
// site and never into the app, and every request for the source carries what the site keeps after. Signing out
// removes that site's cookies from the session. Which page and which cookies are asked for by the source's id, never
// by an address: a built-in source's are the registry's (app/js/sources/registry.js `signIn`: { page, cookies }), an
// installed one's its manifest's, as the main process read it from the package (source-library/packages.ts
// windowSignIn). For an installed source, once its window has closed or it is signed out, the installed sources are
// told (`changed`), so they let go of what they had through the session before; and the cookies its window set or
// changed on the sign-in's domains that carry the sign-in are noted by name as its session (`sessions`:
// source-library/sessions.ts), and forgotten on signing out, so it counts as signed in while they're there whether or
// not its site names the account.
//
// The window: sandboxed, its pages isolated from each other's code, no preload, no Node; it goes only to https
// addresses (a link that would open a new window opens in it); nothing is downloaded and no permission granted; its
// title is the host of the page it shows, so a person sees where they type. One a source: asked again, it comes
// forward. Closing it answers the call that opened it.
//
// An installed source whose site's own sign-in page can't be passed in that window signs in by pasting instead
// (packages.ts pastedSignIn): a window of the app's own (source-paste.html) with one password field for each cookie
// the source names, which the person copies from the site in their own browser. What they paste is handed to this
// process once (source-paste-preload.cjs), kept encrypted by the system's own store as a key is (keys.ts
// pastedCookies), set on the session as the site's own cookies for each of the sign-in's domains for as long as the
// session runs (keepPasted; pastedRestorer puts them back as the host starts), and never shown, logged or written
// anywhere else; the window then says it is kept, and nothing more.
//
// Where such a source names its site's sign-in page and Chrome or Edge is installed, that window first opens the page in
// the browser instead (`browser`: source-library/browser-sign-in.ts), on an empty profile of its own, and says to sign
// in there: once the person has, the cookies the source names are taken from that profile, kept just as pasted ones
// are, and both windows close. Closing either window ends it with nothing kept. The person may turn to pasting at any
// time. No other browser profile, and so nothing the person's own browser holds, is ever read.
//
// A page a site shows a person before it answers (an age page, a warning, a check: the `check` error's page, host.md H3)
// is shown in the same kind of window (`passCheck`), at an address on the installed source's own hosts, and what the
// person passed there is the session's.
import { join } from 'node:path';
import { declaredHosts } from '../src/sources/hosts.ts';
import { pastedSignIn, windowSignIn } from './source-library/packages.ts';
import { seen } from './source-library/sessions.ts';

// The sign-in of source `id`: { page, cookies }, or { asks, cookies } for one by pasting, and `installed: true` for an
// installed source's. A built-in source's where the registry (`sources`) lists the id, else one of `installed`
// (packages.ts Installed, read by this process) that runs here. Throws for any other id, or a source that has none.
export function signInOf(sources, id, installed = []) {
  if (typeof id === 'string' && !sources.some((s) => s.id === id)) {
    const p = installed.find((x) => x.id === id && x.manifest && !x.unavailable.length);
    const signIn = p ? windowSignIn(p.manifest) : null;
    if (signIn && navigable(signIn.page)) return { ...signIn, installed: true };
    const pasted = p ? pastedSignIn(p.manifest) : null;
    if (pasted) return { ...pasted, installed: true };
  }
  const signIn = typeof id === 'string' ? sources.find((s) => s.id === id)?.signIn : null;
  if (!signIn?.page || !Array.isArray(signIn.cookies)) throw new Error(`refused: no sign-in for ${id}`);
  return signIn;
}

// Whether the window may go to `address`: https, with no name or password in it.
export function navigable(address) {
  let url;
  try { url = new URL(address); } catch { return false; }
  return url.protocol === 'https:' && !url.username && !url.password;
}

// The host the window's title shows for the page at `address` ('' for none).
export const hostOf = (address) => (URL.canParse(address) ? new URL(address).hostname : '');

// Whether `cookie` (as the session lists it: its `domain`, with a leading dot for a domain cookie) is one of
// `domains`', or of one of their subdomains.
export function cookieOf(cookie, domains) {
  const domain = String(cookie?.domain ?? '').replace(/^\./, '').toLowerCase();
  return !!domain && domains.some((d) => domain === d || domain.endsWith(`.${d}`));
}

// Whether a sign-in window whose page is at `url` has gone on from `signIn`'s page, and is still on its domains.
export function pastSignIn(url, { page, cookies }) {
  const path = (u) => u.pathname.replace(/\/+$/, '');
  const host = (u) => u.hostname.replace(/^www\./, '');
  try {
    const at = new URL(url), from = new URL(page);
    return cookieOf({ domain: at.hostname }, cookies) && (host(at) !== host(from) || path(at) !== path(from));
  } catch { return false; }
}

// The address the session removes `cookie` by.
export const cookieAddress = (cookie) => `${cookie.secure ? 'https' : 'http'}://${String(cookie.domain).replace(/^\./, '')}${cookie.path || '/'}`;

// The user agent the sources' session sends, its windows' and its requests alike: `agent` as Chromium's own would
// read, without the tokens an app built on it adds (its own name, Electron's), which some sites' sign-ins refuse.
export function browserAgent(agent) {
  return (String(agent).match(/\([^)]*\)|\S+/g) || [])
    .filter((token) => token.startsWith('(') || /^(?:Mozilla|AppleWebKit|Chrome|Safari)\//.test(token)).join(' ');
}

// The sources' session made ready for its sign-in windows and the installed sources' site pages
// (source-library/site-pages.ts): one browser's user agent, no downloads, no permission granted or said to be.
export function prepareSession(session) {
  session.setUserAgent(browserAgent(session.getUserAgent()));
  session.on('will-download', (event) => event.preventDefault());
  session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  session.setPermissionCheckHandler(() => false);
}

// A cookie's value as a Set-Cookie header writes one (RFC 6265, cookie-octets).
const COOKIE_VALUE = /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]+$/;
// The one message of the window cookies are pasted in: what was pasted, by each cookie's name.
export const PASTED = 'shiori:source-paste';
// Between that window and this process, where a browser's window was opened for it: the person turned to pasting, or
// is to, the browser's window having failed.
export const BY_HAND = 'shiori:source-by-hand';

// Sets source cookies `values` (by name) on `session` for each of `signIn`'s domains and their subdomains, as the site
// sets its own (https only, unseen by the site's scripts), and ending with the session: a cookie with no expiry is
// never written to the session's own store, which a host started for development keeps unencrypted. The host's
// secret store keeps them between runs (keys.ts pastedCookies), and puts them back as it starts (pastedRestorer).
async function setPasted(session, signIn, values) {
  for (const domain of signIn.cookies) {
    for (const name of signIn.asks) await session.cookies.set({ url: `https://${domain}/`, domain, path: '/', name, value: values[name], secure: true, httpOnly: true });
  }
}

// Keeps what a person pasted for source `id`'s `signIn` (signInOf's { asks, cookies }): encrypted in `store` (keys.ts
// pastedCookies) until it is signed out, and set on `session` (setPasted). `values` is what the window handed over, by
// name; every name needs a value a cookie can hold, and the system must encrypt, or nothing is kept. Resolves
// { kept: true }, or { kept: false, says } with why, never naming a value.
export async function keepPasted({ session, store, id, signIn, values }) {
  const named = Object.fromEntries(signIn.asks.map((name) => [name, typeof values?.[name] === 'string' ? values[name].trim() : '']));
  const missing = signIn.asks.filter((name) => !COOKIE_VALUE.test(named[name]));
  if (missing.length) return { kept: false, says: `${missing.join(', ')}: not a cookie's value` };
  if (!store) return { kept: false, says: 'there is nowhere to keep them' };
  try { await store.set(id, named); } catch (e) { return { kept: false, says: e.message }; }
  await setPasted(session, signIn, named);
  return { kept: true };
}

// Puts the cookies `store` keeps back on `session`, for the installed sources (packages.ts Installed, as this process
// read them) whose sign-in is by pasting: each source once, the first time the list holding it is read, before it runs.
export function pastedRestorer({ session, store }) {
  const done = new Set();
  return async (installed) => {
    for (const p of installed) {
      const signIn = p.manifest && !p.unavailable.length && !done.has(p.id) ? pastedSignIn(p.manifest) : null;
      if (!signIn) continue;
      done.add(p.id);
      const values = await store.get(p.id);
      if (values && signIn.asks.every((name) => typeof values[name] === 'string')) await setPasted(session, signIn, values);
    }
    return installed;
  };
}

// The sign-in windows over `session`, made with `BrowserWindow`, for `sources` (the registry's SOURCES) and, where
// given, the installed ones: `installed()` reads them afresh (packages.ts readInstalled), and `changed(id)` is told
// once an installed source's window has closed or it has been signed out. `pasted` (keys.ts pastedCookies) keeps the
// cookies pasted for a sign-in by pasting; `sessions` (sessions.ts sessionNotes) notes what an installed source's
// window set. `browser` opens a source's sign-in page in a browser's own window ({ name, open({ page, home, domains,
// names }) }, open's answer browser-sign-in.ts BrowserSignIn), or is null where none is installed.
/** @param {{ sources: any[], installed?: (() => Promise<any[]>) | null, changed?: (id: string) => void, session: any, BrowserWindow: any, icon?: string, pasted?: any, sessions?: any, browser?: any }} o */
export function signInWindows({ sources, installed = null, changed = () => {}, session, BrowserWindow, icon, pasted, sessions, browser = null }) {
  const open = new Map();   // source id → { win, closed }
  const checks = new Map();   // the same, for the pages checks are passed on
  // Source `id`'s sign-in: a built-in source's at once, an installed one's once the packages are read.
  const lookUp = (id, then) => (!installed || sources.some((s) => s.id === id) ? then(signInOf(sources, id))
    : installed().then((list) => then(signInOf(sources, id, list))));

  // The site's own sign-in page, on the sources' session.
  const pageWindow = ({ page }) => {
    const win = new BrowserWindow({ width: 480, height: 720, title: hostOf(page), icon, autoHideMenuBar: true,
      webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false } });
    win.removeMenu();
    const contents = win.webContents;
    const showHost = () => { if (!win.isDestroyed()) win.setTitle(hostOf(contents.getURL()) || hostOf(page)); };
    // (The window takes its page's title unless its own event is prevented.)
    contents.on('page-title-updated', (event) => event.preventDefault());
    win.on('page-title-updated', (event) => event.preventDefault());
    for (const e of ['did-navigate', 'did-navigate-in-page']) contents.on(e, showHost);
    // (The page's own navigations and redirects; a frame in it may show what it likes, as in a browser.)
    for (const e of ['will-navigate', 'will-redirect']) {
      contents.on(e, (event, url, _inPlace, isMainFrame) => {
        if ((event?.isMainFrame ?? isMainFrame) !== false && !navigable(event?.url ?? url)) event.preventDefault();
      });
    }
    contents.setWindowOpenHandler(({ url }) => {
      if (navigable(url)) contents.loadURL(url).catch(() => {});
      return { action: 'deny' };
    });
    contents.loadURL(page).catch(() => {});
    return win;
  };

  // The app's own page the cookies are pasted in: no network, its own page alone, titled by the site's domain. What
  // its preload hands over once is kept (keepPasted); after that, nothing more is taken. Where the browser's window is
  // opened for it (`through`), it says so first, and shows the fields once the person asks to paste.
  const pasteWindow = (id, signIn) => {
    const site = signIn.cookies[0], through = signIn.page && navigable(signIn.page) ? browser : null;
    const fields = 210 + 58 * signIn.asks.length;
    const win = new BrowserWindow({ width: 460, height: through ? 150 : fields, useContentSize: true, title: site, icon,
      resizable: false, minimizable: false, maximizable: false, autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: false,
        preload: join(import.meta.dirname, 'source-paste-preload.cjs') } });
    win.removeMenu();
    const contents = win.webContents;
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.on('page-title-updated', (event) => event.preventDefault());
    let kept = false;
    contents.ipc.handle(PASTED, async (event, values) => {
      if (kept || event.senderFrame !== contents.mainFrame) return { kept: false, says: 'not available' };
      const out = await keepPasted({ session, store: pasted, id, signIn, values });
      kept = out.kept;
      return out;
    });
    contents.loadFile(join(import.meta.dirname, 'source-paste.html'), { query: { names: signIn.asks.join(' '), site, ...(through ? { browser: through.name } : {}) } }).catch(() => {});
    if (through) {
      let pasting = false;
      contents.ipc.on(BY_HAND, () => { pasting = true; if (!win.isDestroyed()) win.setContentSize(460, fields); });
      const window = through.open({ page: signIn.page, home: signIn.home, domains: signIn.cookies, names: signIn.asks });
      win.on('closed', () => window.close());
      // (Not opened, or refused its cookies: pasting is what is left.)
      const byHand = () => { if (!win.isDestroyed()) contents.send(BY_HAND); };
      window.done.then(async (values) => {
        if (values && !kept && !win.isDestroyed()) {
          kept = (await keepPasted({ session, store: pasted, id, signIn, values })).kept;
          if (!kept) byHand(); else if (!win.isDestroyed()) win.close();
        } else if (!values && !pasting && !win.isDestroyed()) win.close();
      }, byHand);
    }
    return win;
  };

  // The cookies on `domains` now, by name, with a digest of each value (sessions.ts seen) held only until the window closes.
  const named = async (domains) => seen((await session.cookies.get({})).filter((cookie) => cookieOf(cookie, domains)));

  return {
    // Opens source `id`'s sign-in page, or the window its cookies are pasted in (or brings its window forward);
    // resolves once its window is closed.
    signIn: (id) => lookUp(id, (signIn) => {
      const now = open.get(id);
      if (now) { if (now.win.isMinimized()) now.win.restore(); now.win.focus(); return now.closed; }
      // (What is on the sign-in's domains before the window opens: asked before its page is.)
      const noting = signIn.installed && !signIn.asks && sessions ? named(signIn.cookies) : null;
      const win = signIn.asks ? pasteWindow(id, signIn) : pageWindow(signIn);
      // (Where its page is as it closes: the window's contents are gone by then.)
      let at = signIn.page;
      for (const e of ['did-navigate', 'did-navigate-in-page']) win.webContents.on(e, () => { at = win.webContents.getURL(); });
      const closed = new Promise((resolve) => win.on('closed', async () => {
        open.delete(id);
        if (noting) { try { sessions.keep(id, await noting, await named(signIn.cookies), { holds: signIn.holds, past: pastSignIn(at, signIn) }); } catch {} }
        if (signIn.installed) changed(id);
        resolve();
      }));
      open.set(id, { win, closed });
      return closed;
    }),
    // Opens `address`, a page of installed source `id`'s site that a person passes a check on (or brings its window
    // forward); resolves once its window is closed.
    passCheck: async (id, address) => {
      const source = (await installed?.() ?? []).find((p) => p.id === id && p.manifest && !p.unavailable.length);
      if (!source || !navigable(address) || !declaredHosts(source.manifest.hosts).fits(new URL(address))) throw new Error(`refused: no page of ${id}'s site`);
      const now = checks.get(id);
      if (now) { if (now.win.isMinimized()) now.win.restore(); now.win.focus(); return now.closed; }
      const win = pageWindow({ page: address });
      const closed = new Promise((resolve) => win.on('closed', () => { checks.delete(id); changed(id); resolve(); }));
      checks.set(id, { win, closed });
      return closed;
    },
    // Removes source `id`'s cookies from the session (closing its sign-in window, if one is open), and those pasted
    // for it from where they're kept. Resolves the number removed from the session.
    signOut: async (id) => lookUp(id, async ({ cookies: domains, asks, installed: isInstalled }) => {
      const now = open.get(id);
      if (now && !now.win.isDestroyed()) { now.win.close(); await now.closed; }
      if (asks) pasted?.forget(id);
      else if (isInstalled) sessions?.forget(id);
      const going = (await session.cookies.get({})).filter((cookie) => cookieOf(cookie, domains));
      for (const cookie of going) await session.cookies.remove(cookieAddress(cookie), cookie.name);
      await session.cookies.flushStore();
      if (isInstalled) changed(id);
      return going.length;
    }),
  };
}

// The calls a window of the app makes (main.js registers them with ipcMain.handle): only for an app window
// (`fromApp(event)`), by a source's id (and, of a page to pass, its address).
export function signInHandlers({ fromApp, windows }) {
  const check = (event) => { if (!fromApp(event)) throw new Error('not available'); };
  return {
    signIn: async (event, id) => { check(event); await windows().signIn(id); },
    signOut: async (event, id) => { check(event); await windows().signOut(id); },
    passCheck: async (event, id, address) => { check(event); await windows().passCheck(id, address); },
  };
}
