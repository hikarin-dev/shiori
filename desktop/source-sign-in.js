// source-sign-in.js — signing in to a source's site, for the app's own windows (main.js: 'shiori:source-sign-in',
// 'shiori:source-sign-out'), as koharu does it: the site's own sign-in page in a window of its own on the session the
// sources' requests use (source-fetch.js, source-library/sender.ts), so the person types their password into the
// site and never into the app, and every request for the source carries what the site keeps after. Signing out
// removes that site's cookies from the session. Which page and which cookies are asked for by the source's id, never
// by an address: a built-in source's are the registry's (app/js/sources/registry.js `signIn`: { page, cookies }), an
// installed one's its manifest's, as the main process read it from the package (source-library/packages.ts
// windowSignIn). For an installed source, once its window has closed or it is signed out, the installed sources are
// told (`changed`), so they let go of what they had through the session before.
//
// The window: sandboxed, its pages isolated from each other's code, no preload, no Node; it goes only to https
// addresses (a link that would open a new window opens in it); nothing is downloaded and no permission granted; its
// title is the host of the page it shows, so a person sees where they type. One a source: asked again, it comes
// forward. Closing it answers the call that opened it.
import { windowSignIn } from './source-library/packages.ts';

// The sign-in of source `id`: { page, cookies }, and `installed: true` for an installed source's. A built-in source's
// where the registry (`sources`) lists the id, else one of `installed` (packages.ts Installed, read by this process)
// that runs here. Throws for any other id, or a source that has none.
export function signInOf(sources, id, installed = []) {
  if (typeof id === 'string' && !sources.some((s) => s.id === id)) {
    const p = installed.find((x) => x.id === id && x.manifest && !x.unavailable.length);
    const signIn = p ? windowSignIn(p.manifest) : null;
    if (signIn && navigable(signIn.page)) return { ...signIn, installed: true };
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

// The sign-in windows over `session`, made with `BrowserWindow`, for `sources` (the registry's SOURCES) and, where
// given, the installed ones: `installed()` reads them afresh (packages.ts readInstalled), and `changed(id)` is told
// once an installed source's window has closed or it has been signed out.
/** @param {{ sources: any[], installed?: (() => Promise<any[]>) | null, changed?: (id: string) => void, session: any, BrowserWindow: any, icon?: string }} o */
export function signInWindows({ sources, installed = null, changed = () => {}, session, BrowserWindow, icon }) {
  const open = new Map();   // source id → { win, closed }
  // Source `id`'s sign-in: a built-in source's at once, an installed one's once the packages are read.
  const lookUp = (id, then) => (!installed || sources.some((s) => s.id === id) ? then(signInOf(sources, id))
    : installed().then((list) => then(signInOf(sources, id, list))));
  return {
    // Opens source `id`'s sign-in page (or brings its window forward); resolves once its window is closed.
    signIn: (id) => lookUp(id, (signIn) => {
      const { page } = signIn;
      const now = open.get(id);
      if (now) { if (now.win.isMinimized()) now.win.restore(); now.win.focus(); return now.closed; }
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
      const closed = new Promise((resolve) => win.on('closed', () => {
        open.delete(id);
        if (signIn.installed) changed(id);
        resolve();
      }));
      open.set(id, { win, closed });
      contents.loadURL(page).catch(() => {});
      return closed;
    }),
    // Removes source `id`'s cookies from the session (closing its sign-in window, if one is open). Resolves the
    // number removed.
    signOut: async (id) => lookUp(id, async ({ cookies: domains, installed: isInstalled }) => {
      const now = open.get(id);
      if (now && !now.win.isDestroyed()) { now.win.close(); await now.closed; }
      const going = (await session.cookies.get({})).filter((cookie) => cookieOf(cookie, domains));
      for (const cookie of going) await session.cookies.remove(cookieAddress(cookie), cookie.name);
      await session.cookies.flushStore();
      if (isInstalled) changed(id);
      return going.length;
    }),
  };
}

// The two calls a window of the app makes (main.js registers them with ipcMain.handle): only for an app window
// (`fromApp(event)`), by a source's id.
export function signInHandlers({ fromApp, windows }) {
  const check = (event) => { if (!fromApp(event)) throw new Error('not available'); };
  return {
    signIn: async (event, id) => { check(event); await windows().signIn(id); },
    signOut: async (event, id) => { check(event); await windows().signOut(id); },
  };
}
