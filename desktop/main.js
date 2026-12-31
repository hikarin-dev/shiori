// main.js — Shiori Desktop: the app in its own window, over a library kept as files. The main
// process owns the library (server/library.js) and serves it on 127.0.0.1 — and to the person's
// network too, when they open it to other devices (server/server.js). Each
// window shows the app's pages from that server, under a title bar strip of its own: back and
// forward, the page's title, and Windows' window buttons. The app keeps its settings per address, so
// when the server's port changes they are carried to the new one. Browser extensions the person adds
// (Settings → System) run in the windows as they would in a browser. One instance runs at a time; a
// second launch (or a shiori:// link) brings its window forward. Closing the window can leave Shiori
// in the tray; quitting while work runs asks first.
import { app, BaseWindow, BrowserWindow, WebContentsView, Menu, Tray, nativeImage, dialog, shell, ipcMain, protocol, net, session, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// The app's pages: the packaged copy in an installed build; in development the built site (dist/ at
// the repository's root), which refuses to start on a build that is missing or older than its
// sources — `npm start` builds it first.
const UI_ROOT = app.isPackaged ? path.join(process.resourcesPath, 'ui') : (await import('../build/built.mjs')).builtSite();
process.env.SHIORI_UI_DIR = path.join(UI_ROOT, 'app');
// Where this run keeps its settings (overridable, so a test run never touches a person's own).
if (process.env.SHIORI_USER_DATA) app.setPath('userData', path.resolve(process.env.SHIORI_USER_DATA));
// No HTTP disk cache: the windows show only the app's own pages, from its local server, and keep
// what they need in the library — a cache would only write what they fetch a second time.
app.commandLine.appendSwitch('disable-http-cache');

const { Library } = await import('./server/library.js');
const { firstLibrary } = await import('./server/files.js');
const { removeOutright } = await import('./server/remove.js');
const { startServer, networkAddresses } = await import('./server/server.js');
const { identityIn } = await import('./server/identity.js');
const { BackupJobs, backupName } = await import('./server/backup.js');
const { sourceRegistry } = await import('./server/shared.js');
const { sourceFetcher, netSend } = await import('./source-fetch.js');
const { pastedRestorer, prepareSession, signInHandlers, signInWindows } = await import('./source-sign-in.js');
const { NO_HINTS, WALL, wall } = await import('./source-library/wall.ts');
const { readInstalled } = await import('./source-library/packages.ts');
const { sourceRepositories } = await import('./source-library/repositories.ts');
const { browserSignIn, installedBrowser } = await import('./source-library/browser-sign-in.ts');
const { onSession } = await import('./source-library/sender.ts');
const { sourceLibrary } = await import('./source-library/surface.ts');
const { sitePages } = await import('./source-library/site-pages.ts');
const { askingInstalled } = await import('./source-library/asking.ts');
const { KEYS, PASTED, forgetKey, hasKey, pastedCookies, sourceKeys } = await import('./source-library/keys.ts');
const { sessionNotes, storedSignIn } = await import('./source-library/sessions.ts');

// The library folder's .shiori (its id, pages on their way in) hidden in Explorer, as .git is.
function hide(dir) {
  if (process.platform !== 'win32') return;
  spawn('attrib.exe', ['+h', dir], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
}
const { translator, pickLanguage, isLanguage } = await import('./i18n.js');

// The address the windows used until 1.0.14: only read now, to carry the settings kept there.
const APP_SCHEME = 'shiori-app';
const APP_ORIGIN = `${APP_SCHEME}://shiori`;
const WEBSITE = 'https://shiori.cc';   // whose pages on other devices connect here
const DEFAULT_PORT = 47153;   // tried first, then the next nine (D14)
const PORTS = Array.from({ length: 10 }, (_, i) => DEFAULT_PORT + i);
const PAGES = new Set(['library', 'reader', 'overview', 'settings', 'tasks']);
const TITLEBAR_HEIGHT = 32;
const FRAME = { bg: '#0d0d0f', symbols: '#a1a1aa' };   // the app's palette (src/styles/tokens.css --background, --muted-foreground)

// (A standard, secure origin of its own: storage, modules and fetch as on the web. And the walled windows' relay
// page's: source-library/wall.ts, with the wall's one setting for the whole app.)
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } }, WALL]);
app.commandLine.appendSwitch(...NO_HINTS);

// ── Settings: { libraryDir, port, lan, bounds, lang, closeToTray, sites, devUpdates, extensions,
//    windowOrigin, archiveAfter, archiveFormat } in the app's data folder ──
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch { return {}; }
}
function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}
const libraryDirOf = (settings) => path.resolve(process.env.SHIORI_LIBRARY_DIR || settings.libraryDir || path.join(app.getPath('documents'), 'Shiori Library'));
// Each library folder has its own index and thumbnails on this computer (even when the folder is on
// a network drive), found by the id the folder carries — not by its path, so a drive that comes back
// under another letter, or a folder moved or renamed, still finds them. Which library the first folder
// holds is told by files.js firstLibrary, which never starts a new one where the folder may hold one.
const librariesDir = () => path.join(app.getPath('userData'), 'libraries');
const closeToTray = () => readSettings().closeToTray !== false;
// Galleries left alone this long are archived (files.js), as ZIP or CBZ: never, and ZIP, unless chosen.
const ARCHIVE_AFTER = { never: 0, day: 24 * 60 * 60_000, week: 7 * 24 * 60 * 60_000, month: 30 * 24 * 60 * 60_000 };
const archiveAfterOf = (settings) => (settings.archiveAfter in ARCHIVE_AFTER ? settings.archiveAfter : 'never');
const archiveFormatOf = (settings) => (settings.archiveFormat === 'cbz' ? 'cbz' : 'zip');

let library = null, server = null, token = null, mainWindow = null, tray = null, libraryDir = null, dataDir = null;
const windows = new Map();   // window → { view, bar }
let backups = null;          // full backups made and restored here for a window (server/backup.js)
const busy = new Map();      // a page → the backup it runs itself (shell 'busy'), as it names it
const pending = [];          // shiori:// links that arrived before the window

// Dialogs, the tray and the title bar speak the app's language: the one its window last reported
// (kept in settings for the next start), else the system's.
let lang = 'en';
let t = translator(lang);
function useLanguage(next) {
  lang = next;
  t = translator(lang);
  buildTray();
  for (const parts of windows.values()) sendTitlebar(parts);
}

if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', (_event, argv) => {
  const link = argv.find(a => a.startsWith('shiori://'));
  if (link) openLink(link); else showWindow();
});
app.on('open-url', (event, link) => { event.preventDefault(); openLink(link); });
if (app.isPackaged) app.setAsDefaultProtocolClient('shiori');

// A shiori:// link: shiori://reader?g=… opens that page; anything else brings the window forward.
function openLink(link) {
  if (!server) { pending.push(link); return; }
  let target = null;
  try {
    const url = new URL(link);
    const page = (url.hostname || url.pathname.replace(/^\/+/, '')).toLowerCase();
    if (PAGES.has(page)) target = `/${page}${url.search}`;
  } catch {}
  showWindow(target);
}

function showWindow(target = null) {
  closingAfterJobs = false;
  if (!mainWindow || mainWindow.isDestroyed()) { mainWindow = createWindow(target || '/library'); return; }
  const contents = windows.get(mainWindow).view.webContents;
  if (target && !held(contents)) contents.loadURL(server.url + target);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  buildTray();
}

const isApp = (url) => { try { return !!server && new URL(url).origin === server.url; } catch { return false; } };
const external = (url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); };
const fromApp = (event) => !!server && isApp(event.senderFrame?.url || '');
const partsOf = (contents) => [...windows.values()].find(p => p.view.webContents === contents || p.bar.webContents === contents);
const windowOf = (contents) => [...windows].find(([, p]) => p.view.webContents === contents || p.bar.webContents === contents)?.[0] || null;
// A page in the middle of a backup — one run here for it, or one it runs itself — isn't reloaded or
// taken back or forward meanwhile: that would leave the backup half done.
const held = (contents) => !!contents && (busy.has(contents) || backups?.running()?.owner === contents);

// ── Windows: the title bar strip over the app's page ──
// A page's title without the app's name before it ("Shiori — Library" → "Library"): the window is
// Shiori's already.
const pageTitle = (title) => String(title || '').replace(/^Shiori\s*[—–-]\s*/, '') || 'Shiori';
function sendTitlebar({ view, bar }) {
  if (bar.webContents.isDestroyed() || view.webContents.isDestroyed()) return;
  const history = view.webContents.navigationHistory;
  bar.webContents.send('titlebar:state', { canGoBack: history.canGoBack(), canGoForward: history.canGoForward(),
    title: pageTitle(view.webContents.getTitle()), labels: { back: t('back'), forward: t('forward') } });
}

function createWindow(target) {
  const { bounds } = readSettings();
  const win = new BaseWindow({
    width: bounds?.width || 1280, height: bounds?.height || 860, x: bounds?.x, y: bounds?.y,
    minWidth: 640, minHeight: 480, title: 'Shiori', backgroundColor: FRAME.bg, show: false,
    icon: path.join(UI_ROOT, 'icons', 'icon512.png'),
    titleBarStyle: 'hidden', titleBarOverlay: { color: FRAME.bg, symbolColor: FRAME.symbols, height: TITLEBAR_HEIGHT },
  });
  const bar = new WebContentsView({ webPreferences: { preload: path.join(here, 'titlebar-preload.cjs'), contextIsolation: true, sandbox: true } });
  const view = new WebContentsView({ webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true,
    nodeIntegration: false, spellcheck: false } });
  for (const v of [bar, view]) v.setBackgroundColor(FRAME.bg);
  win.contentView.addChildView(view);
  win.contentView.addChildView(bar);
  const parts = { view, bar };
  windows.set(win, parts);

  const layout = () => {
    const [width, height] = win.getContentSize();
    const top = win.isFullScreen() ? 0 : TITLEBAR_HEIGHT;
    bar.setBounds({ x: 0, y: 0, width, height: top });
    view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
  };
  for (const e of ['resize', 'enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize']) win.on(e, layout);
  layout();
  if (bounds?.maximized) win.maximize();

  const contents = view.webContents;
  for (const e of ['did-navigate', 'did-navigate-in-page', 'page-title-updated']) contents.on(e, () => sendTitlebar(parts));
  contents.on('page-title-updated', (_event, title) => win.setTitle(pageTitle(title)));   // the taskbar's name for it
  bar.webContents.on('did-finish-load', () => sendTitlebar(parts));
  let shown = false;
  const reveal = () => { if (!shown) { shown = true; win.show(); } };
  contents.once('did-finish-load', reveal);
  setTimeout(reveal, 4000);
  // The app's own pages open in a Shiori window; everything else in the person's browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (isApp(url)) { const u = new URL(url); createWindow(u.pathname + u.search); } else external(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => { if (!isApp(url)) { event.preventDefault(); external(url); } });
  contents.on('before-input-event', (event, input) => { if (shortcut(win, contents, input)) event.preventDefault(); });
  // A page gone (or gone elsewhere) runs no backup any more.
  for (const e of ['did-navigate', 'render-process-gone', 'destroyed']) contents.on(e, () => busy.delete(contents));
  // The mouse's back and forward buttons.
  win.on('app-command', (_event, command) => {
    if (held(contents)) return;
    if (command === 'browser-backward' && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
    if (command === 'browser-forward' && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
  });

  win.on('close', (event) => {
    if (win === mainWindow) writeSettings({ bounds: { ...win.getNormalBounds(), maximized: win.isMaximized() } });
    if (quitting || win !== mainWindow) return;
    event.preventDefault();
    if (closeToTray()) win.hide(); else requestQuit();
  });
  win.on('closed', () => {
    windows.delete(win);
    for (const v of [view, bar]) if (!v.webContents.isDestroyed()) v.webContents.close();
    if (win === mainWindow) mainWindow = null;
  });
  // Windows signing out or shutting down: nothing may hold it up.
  win.on('session-end', () => { quitting = true; });

  bar.webContents.loadFile(path.join(here, 'titlebar.html'));
  contents.loadURL(server.url + target);
  return win;
}

// ── The runner: a page of the app kept open out of sight (app/js/runner.js) ──
// The imports the windows start run there, so a window going to another page, reloading or closing
// to the tray doesn't stop them. Opened when a window first hands one over; ready once it listens.
let runner = null, runnerReady = null, markRunnerReady = () => {};
function openRunner() {
  if (!runner || runner.isDestroyed()) {
    runnerReady = new Promise((resolve) => { markRunnerReady = resolve; });
    const win = runner = new BrowserWindow({ show: false, webPreferences: { preload: path.join(here, 'preload.cjs'),
      contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    const gone = () => { if (runner === win) runner = null; markRunnerReady(false); };
    win.on('closed', gone);
    // A runner that crashed is closed; the next import opens another.
    win.webContents.on('render-process-gone', () => { gone(); if (!win.isDestroyed()) win.destroy(); });
    win.webContents.loadURL(`${server.url}/app/runner.html`).catch(() => markRunnerReady(false));
  }
  return Promise.race([runnerReady, new Promise((resolve) => setTimeout(() => resolve(false), 15000))]);
}
const runnerContents = () => (runner && !runner.isDestroyed() ? runner.webContents : null);
// A job a page of the library hands the app (server.js runJob/stopJob: a translation, its polling)
// runs in the runner — so it goes on whatever that page does next, a site's browser tab included.
const jobs = {
  async run(kind, payload) { return (await openRunner()) ? callIn(runnerContents(), 'runner.js', 'runJob', [kind, payload]) : null; },
  async stop(kind, payload) { return runnerContents() ? callIn(runnerContents(), 'runner.js', 'stopJob', [kind, payload]) : null; },
};

// ── The app's settings follow its address ──
// The app keeps its settings in its address's browser storage, and the windows' address is the
// local server's, whose port can change (a setting, or the usual port busy at start). When it has —
// and once from the address used until 1.0.14 — what the old address held is copied to the new one.
// Each start also leaves the library's place there (library-location.js), so every page at this
// address finds it: the window's, and those a browser extension embeds. Runs before any extension
// loads: until then this process can stand in for an address nothing serves any more.
async function atAddress(origin, script) {
  const page = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  const stand = origin.startsWith('http:') && origin !== server.url;
  if (stand) {
    protocol.handle('http', (request) => (new URL(request.url).origin === origin
      ? new Response('', { headers: { 'content-type': 'text/html' } })
      : net.fetch(request, { bypassCustomProtocolHandlers: true })));
  }
  try {
    await page.loadURL(`${origin}/__settings`).catch(() => {});
    return await page.webContents.executeJavaScript(script);
  } finally {
    if (stand) protocol.unhandle('http');
    page.destroy();
  }
}
async function prepareAddress() {
  const settings = readSettings();
  const before = settings.windowOrigin || (fs.existsSync(settingsFile()) ? APP_ORIGIN : null);
  let carried = null;
  if (before && before !== server.url) {
    carried = await atAddress(before, 'JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])))')
      .then(JSON.parse).catch((e) => { console.warn('[shiori] settings not carried over:', e?.message || e); return null; });
  }
  const place = JSON.stringify({ kind: 'desktop', url: server.url, token });
  await atAddress(server.url, `(() => {
    const carried = ${JSON.stringify(carried)};
    if (carried) { localStorage.clear(); for (const [k, v] of Object.entries(carried)) localStorage.setItem(k, v); }
    localStorage.setItem('shiori:libraryLocation', ${JSON.stringify(place)});
    return true;
  })()`).catch((e) => console.warn('[shiori] address not prepared:', e?.message || e));
  if (settings.windowOrigin !== server.url) writeSettings({ windowOrigin: server.url });
}

// ── Browser extensions the person added (Settings → System), each an unpacked extension's folder ──
const extensionsLoaded = new Map();   // folder → { id, name, version } or { error }
async function loadExtension(dir) {
  try {
    const ext = await session.defaultSession.extensions.loadExtension(dir);
    extensionsLoaded.set(dir, { id: ext.id, name: ext.name, version: ext.version });
  } catch (e) {
    extensionsLoaded.set(dir, { error: String(e?.message || e).split('\n')[0] });
  }
}
const reloadPages = () => { for (const { view } of windows.values()) if (!view.webContents.isDestroyed() && !held(view.webContents)) view.webContents.reload(); };

// The shortcuts a menu would have carried. Returns true when `input` was one.
function shortcut(win, contents, input) {
  if (input.type !== 'keyDown') return false;
  const key = input.key, ctrl = input.control || input.meta, k = key.length === 1 ? key.toLowerCase() : key;
  const history = contents.navigationHistory, still = held(contents);
  if ((input.alt && k === 'ArrowLeft') || k === 'BrowserBack') { if (!still && history.canGoBack()) history.goBack(); return true; }
  if ((input.alt && k === 'ArrowRight') || k === 'BrowserForward') { if (!still && history.canGoForward()) history.goForward(); return true; }
  if (k === 'F5' || (ctrl && k === 'r')) {
    if (!still) { if (input.shift || (ctrl && k === 'F5')) contents.reloadIgnoringCache(); else contents.reload(); }
    return true;
  }
  if (k === 'F12' || (ctrl && input.shift && k === 'i')) { contents.toggleDevTools(); return true; }
  if (ctrl && (k === '=' || k === '+')) { contents.setZoomLevel(Math.min(5, contents.getZoomLevel() + 0.5)); return true; }
  if (ctrl && (k === '-' || k === '_')) { contents.setZoomLevel(Math.max(-5, contents.getZoomLevel() - 0.5)); return true; }
  if (ctrl && k === '0') { contents.setZoomLevel(0); return true; }
  if (k === 'F11') { win.setFullScreen(!win.isFullScreen()); return true; }
  return false;
}

ipcMain.on('titlebar:back', (event) => { const p = partsOf(event.sender); if (p && !held(p.view.webContents) && p.view.webContents.navigationHistory.canGoBack()) p.view.webContents.navigationHistory.goBack(); });
ipcMain.on('titlebar:forward', (event) => { const p = partsOf(event.sender); if (p && !held(p.view.webContents) && p.view.webContents.navigationHistory.canGoForward()) p.view.webContents.navigationHistory.goForward(); });

// The page asks where its library is; only the app's own pages are told.
ipcMain.on('shiori:config', (event) => {
  event.returnValue = fromApp(event) ? { url: server.url, token } : null;
});
// The page says which language the app is in (as it loads, and whenever it changes).
ipcMain.on('shiori:lang', (event, value) => {
  if (!fromApp(event) || !isLanguage(value) || value === lang) return;
  writeSettings({ lang: value });
  useLanguage(value);
});

// A built-in source's request (app/js/browse.js), for the library's pages — its windows here, any other through
// the local server (server.js sourceFetch: a page at its address, a site's tab): to the hosts the registry lists
// for that source (source-fetch.js), on a session of the sources' own, whose cookies a source's sign-in shares.
let sourcesSession = null;
const sourcesSessionOf = () => {
  if (!sourcesSession) { sourcesSession = session.fromPartition('persist:sources'); prepareSession(sourcesSession); }
  return sourcesSession;
};
let sourceFetching = null;
const fetchForSource = (sourceId, request) =>
  (sourceFetching ??= sourceFetcher({ sources: sourceRegistry.SOURCES, send: netSend(net, sourcesSessionOf()) }))(sourceId, request);
ipcMain.handle('shiori:source-fetch', (event, sourceId, request) => {
  if (!fromApp(event)) throw new Error('not available');
  return fetchForSource(sourceId, request);
});
// A source's sign-in: its site's own page in a window on that session; signing out removes the site's cookies
// from it (source-sign-in.js). A built-in source's, and an installed one's (below), whose sources are told of it.
// For the app's windows only: a page at its address in a browser, or a site's tab, has neither.
// Where a source's site can't be signed in to in such a window, it is in Chrome's or Edge's own, on an empty profile kept
// in the app's data until that window closes (source-library/browser-sign-in.ts).
const PROFILES = path.join(app.getPath('userData'), 'sign-in-browser');
const signInBrowser = () => {
  const browser = installedBrowser();
  return browser && { name: browser.name, open: (o) => browserSignIn({ browser, dir: PROFILES, ...o }) };
};
let signingIn = null;
const signWindows = () => (signingIn ??= signInWindows({ sources: sourceRegistry.SOURCES,
  installed: installedNow, changed: (id) => installedLibrary.signed(id),
  session: sourcesSessionOf(), BrowserWindow, icon: path.join(UI_ROOT, 'icons', 'icon512.png'), pasted: pastedStore(), sessions: sessionsStore(), browser: signInBrowser() }));
const signIns = signInHandlers({ fromApp, windows: signWindows });
ipcMain.handle('shiori:source-sign-in', signIns.signIn);
ipcMain.handle('shiori:source-sign-out', signIns.signOut);
ipcMain.handle('shiori:source-check', signIns.passCheck);

// Installed sources (source-library/), for the runner page alone: those installed from the repositories a person added
// (repositories.ts), kept in the app's data; and, for development, the packages of the index in the folder
// SHIORI_SOURCE_PACKAGES names, and one working folder SHIORI_SOURCE_WORKING names, each before an installed one of its id.
// Each runs in a walled window of its own, on a session of its own; its requests go out on the sources' session,
// and its site pages open in hidden windows on that same session, so the two share the site's cookies.
// The cookies pasted for their sign-ins are kept encrypted in the app's data (source-library/keys.ts), and put back on
// the sources' session the first time a list holding their source is read, before it runs (source-sign-in.js).
const pastedStore = () => pastedCookies(path.join(app.getPath('userData'), PASTED), safeStorage);
// What an installed source's sign-in window set, noted by name: its session (source-library/sessions.ts).
const sessionsStore = () => sessionNotes(path.join(app.getPath('userData'), 'source-sessions'));
let restorePasted = null;
// The keys a person entered for sources (source-library/keys.ts).
const keysDir = () => path.join(app.getPath('userData'), KEYS);
const toldInstalled = () => { for (const { view } of windows.values()) if (!view.webContents.isDestroyed()) view.webContents.send('installed:changed'); };
const repositories = sourceRepositories({
  dir: path.join(app.getPath('userData'), 'sources'),
  // (On a session of its own, kept nowhere: a repository is sent no cookies.)
  fetch: (url, init) => session.fromPartition('source-repositories').fetch(url, init),
  changed: (ids) => {
    installedLibrary.changed(ids);
    toldInstalled();
  },
  // (Refused for a source with no sign-in.)
  removing: (id) => signWindows().signOut(id).then(() => {}, () => {}),
  secrets: {
    has: async (id, setting) => hasKey(keysDir(), id, setting),
    set: async (id, setting, key) => { if (key === null) forgetKey(keysDir(), id, setting); else await sourceKeys(keysDir(), safeStorage).set(id, setting, key); },
  },
  tuned: (id) => { installedLibrary.signed(id); toldInstalled(); },
});
ipcMain.handle('shiori:repositories', (event, action, ...args) => {
  if (!fromApp(event)) throw new Error('not available');
  return action === 'icon' ? repositories.icon(args[0]) : repositories.ask(action, ...args);
});
const installedNow = async () => {
  const [own, given] = await Promise.all([repositories.installed(),
    readInstalled({ index: process.env.SHIORI_SOURCE_PACKAGES, working: process.env.SHIORI_SOURCE_WORKING })]);
  restorePasted ??= pastedRestorer({ session: sourcesSessionOf(), store: pastedStore() });
  return restorePasted([...own.filter((p) => !given.some((g) => g.id === p.id)), ...given]);
};
const installedLibrary = sourceLibrary({
  ipc: ipcMain, isRunner: (contents) => contents === runnerContents(), client: `Shiori/${app.getVersion()}`,
  installed: installedNow,
  boot: () => fs.promises.readFile(path.join(UI_ROOT, 'source-frame', 'boot.js'), 'utf8'),
  wall: () => wall({ session: session.fromPartition('source-wall'), BrowserWindow,
    dir: path.join(UI_ROOT, 'source-frame'), preload: path.join(here, 'source-relay-preload.cjs') }),
  network: () => onSession(net, sourcesSessionOf()),
  pages: () => sitePages({ session: sourcesSessionOf(), BrowserWindow }),
  // The keys entered for installed sources' sign-ins, kept encrypted in the app's data (source-library/keys.ts).
  secret: (id, setting) => sourceKeys(keysDir(), safeStorage).get(id, setting),
  setting: (id, setting) => repositories.setting(id, setting),
  choose: async (id, setting, value) => (await repositories.ask('set', id, { [setting]: value })).ok,
  // A sign-in kept here counts, whether or not the source's site names the account.
  signedIn: (id, manifest) => storedSignIn({ id, manifest, keys: keysDir(),
    pasted: path.join(app.getPath('userData'), PASTED), notes: sessionsStore(), session: sourcesSessionOf() }),
});
// They run in the runner page, one instance for every page of the app: its windows ask here, any other page of the
// library over its connection (server.js).
const installedSources = askingInstalled({
  ipc: ipcMain, fromApp, runner: async () => ((await openRunner()) ? runnerContents() : null),
  any: async () => (await installedNow()).some((p) => p.manifest && !p.unavailable.length),
});

// ── Settings → System (and the library folders' card in Settings → Storage) ──
function shellState() {
  const settings = readSettings();
  return {
    closeToTray: settings.closeToTray !== false,
    libraryDir: libraryDirOf(settings), dataDir,
    archiveAfter: archiveAfterOf(settings), archiveFormat: archiveFormatOf(settings),
    port: settings.port || 0, ports: PORTS, url: server.url, version: app.getVersion(),
    // Open to other devices: from the next start; the addresses they use while it is.
    lan: !!settings.lan, lanUrls: server.lan ? networkAddresses().map(a => `http://${a}:${server.port}`) : null, connectLink: server.connectLink(),
    sites: Object.keys(settings.sites || {}).sort(),
    devUpdates: !!settings.devUpdates, devFeed: DEV_FEED, update, packaged: app.isPackaged,
    extensions: (settings.extensions || []).map(dir => ({ dir, ...extensionsLoaded.get(dir) })),
  };
}
ipcMain.handle('shiori:shell', async (event, action, args = []) => {
  if (!fromApp(event)) throw new Error('not available');
  const [key, value] = args;
  switch (action) {
    case 'state': return shellState();
    case 'set':
      if (key === 'closeToTray' && typeof value === 'boolean') writeSettings({ closeToTray: value });
      else if (key === 'port' && (value === 0 || PORTS.includes(value))) writeSettings({ port: value || undefined });
      else if (key === 'lan' && typeof value === 'boolean') writeSettings({ lan: value || undefined });
      else if (key === 'archiveAfter' && value in ARCHIVE_AFTER) {
        writeSettings({ archiveAfter: value });
        library.files.archiveAfter = ARCHIVE_AFTER[value];
        library.files.sweepSoon();
      } else if (key === 'archiveFormat' && (value === 'zip' || value === 'cbz')) {
        writeSettings({ archiveFormat: value });
        library.files.archiveFormat = value;
      }
      else if (key === 'devUpdates' && typeof value === 'boolean') {
        writeSettings({ devUpdates: value || undefined });
        if (update.status !== 'downloading' && update.status !== 'ready') update = { status: 'idle' };
        checkForUpdates();
      }
      else throw new Error(`no setting ${key}`);
      return shellState();
    // One of the library's folders (its path; the first one when none is named).
    case 'openLibraryFolder': await shell.openPath(typeof key === 'string' && library.folders.paths().includes(key) ? key : libraryDir); return true;
    case 'openDataFolder': await shell.openPath(dataDir); return true;
    // A folder to add to the library (Settings → Storage hands it to the library: folderAdd), or null.
    case 'pickLibraryFolder': return pickFolder(undefined, windowOf(event.sender) || mainWindow, t('add_folder'));
    case 'rescan': {
      const r = await library.rescan();
      return { added: r.added.length, moved: r.moved.length, missing: r.missing.length, found: r.found.length, updated: r.updated.length };
    }
    case 'forgetSite': {
      const sites = { ...sitesOf() };
      if (typeof key !== 'string' || !(key in sites)) return shellState();
      delete sites[key];
      writeSettings({ sites });
      server.dropSite(key);
      return shellState();
    }
    case 'restart': requestQuit({ relaunch: true }); return true;
    case 'addExtension': {
      const chosen = await pickFolder(undefined, windowOf(event.sender) || mainWindow, t('choose_extension'));
      const list = readSettings().extensions || [];
      if (!chosen || list.includes(chosen)) return shellState();
      await loadExtension(chosen);
      writeSettings({ extensions: [...list, chosen] });
      reloadPages();   // its scripts join the pages as they load
      return shellState();
    }
    case 'removeExtension': {
      const list = readSettings().extensions || [];
      if (typeof key !== 'string' || !list.includes(key)) return shellState();
      const loaded = extensionsLoaded.get(key);
      if (loaded?.id) { try { session.defaultSession.extensions.removeExtension(loaded.id); } catch {} }
      extensionsLoaded.delete(key);
      writeSettings({ extensions: list.filter(dir => dir !== key) });
      reloadPages();
      return shellState();
    }
    case 'checkUpdates': checkForUpdates(); return shellState();
    case 'updateState': return update;
    case 'installUpdate': if (update.status === 'ready') requestQuit({ relaunch: true, install: true }); return true;
    // Full backups, made and restored here (server/backup.js) for the page asking, which follows one
    // by its id. Answers are { ok, … }, what went wrong a `code` (an error thrown here would reach the
    // page without one).
    case 'backupExport': {
      if (backups.running()) return { ok: false, code: 'busy' };
      const parent = windowOf(event.sender) || mainWindow;
      const options = { title: t('save_backup'), defaultPath: path.join(app.getPath('downloads'), backupName()),
        filters: [{ name: t('backup_file'), extensions: ['shioridb'] }] };
      const { canceled, filePath } = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
      if (canceled || !filePath) return { ok: false, code: 'cancelled' };
      return backups.export(filePath, { settings: key?.settings ?? null, owner: event.sender });
    }
    case 'backupOpen': {
      const file = typeof key?.path === 'string' && path.isAbsolute(key.path) ? path.normalize(key.path) : null;
      if (!file || !(await fs.promises.stat(file).catch(() => null))?.isFile()) return { ok: false, code: 'not-found' };
      return backups.open(file, { owner: event.sender });
    }
    // A backup is its page's own: another window (one opened meanwhile) neither finds it nor stops it.
    case 'backupRestore':
      if (backups.job?.id !== key?.id || backups.job.owner !== event.sender) return { ok: false, code: 'not-found' };
      return backups.restore(key?.id, { resume: !!key?.resume, owner: event.sender });
    case 'backupState': {
      const state = backups.job?.owner === event.sender ? backups.state(key?.id) : null;
      return state ? { ok: true, state } : { ok: false, code: 'not-found' };
    }
    case 'backupCancel': if (backups.job?.owner === event.sender) backups.cancel(key?.id); return { ok: true };
    case 'backupClose': return backups.job?.owner === event.sender ? backups.close(key?.id) : { ok: false, code: 'not-found' };
    case 'backupCurrent': return { ok: true, id: backups.job?.owner === event.sender ? backups.job.id : null };
    case 'revealPath':
      if (typeof key?.path === 'string' && path.isAbsolute(key.path)) shell.showItemInFolder(path.normalize(key.path));
      return { ok: true };
    case 'busy':
      if (key?.on) busy.set(event.sender, typeof key.label === 'string' ? key.label.slice(0, 200) : '');
      else busy.delete(event.sender);
      return { ok: true };
    // The runner (above): opened for a window handing an import over; the runner saying it listens.
    case 'runner': return openRunner();
    case 'runnerReady': if (event.sender === runnerContents()) markRunnerReady(true); return { ok: true };
    default: throw new Error(`no action ${action}`);
  }
});

// A folder chosen (for the library unless `title` says otherwise), or null.
async function pickFolder(current, parent = null, title = t('choose_folder')) {
  const options = { title, defaultPath: current, properties: ['openDirectory', 'createDirectory'] };
  const { canceled, filePaths } = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return canceled || !filePaths[0] ? null : path.resolve(filePaths[0]);
}

// ── Sites allowed to use the library (from a browser: library-location.js in the app) ──
// Each has a token of its own, given once the person allows it here. One question at a time; a
// site that was refused waits a minute before it can ask again.
const sitesOf = () => readSettings().sites || {};
let asking = null;
const refusedUntil = new Map();
const clients = {
  tokenFor: (origin) => sitesOf()[origin] || null,
  siteOf(token) {
    const key = Buffer.from(String(token || ''));
    for (const [origin, given] of Object.entries(sitesOf())) {
      const other = Buffer.from(String(given));
      if (other.length === key.length && crypto.timingSafeEqual(other, key)) return origin;
    }
    return null;
  },
  async approve(origin) {
    if ((refusedUntil.get(origin) || 0) > Date.now() || asking) return null;
    asking = (async () => {
      if (mainWindow) { if (!mainWindow.isVisible()) mainWindow.show(); mainWindow.focus(); }
      const options = { type: 'question', title: 'Shiori', noLink: true, defaultId: 1, cancelId: 1,
        message: t('pair_title', { site: origin }), detail: t('pair_body'), buttons: [t('pair_allow'), t('pair_deny')] };
      const { response } = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
      if (response !== 0) { refusedUntil.set(origin, Date.now() + 60000); return null; }
      const token = crypto.randomBytes(24).toString('base64url');
      writeSettings({ sites: { ...sitesOf(), [origin]: token } });
      return token;
    })();
    try { return await asking; } finally { asking = null; }
  },
};

// ── The tray ──
function buildTray() {
  if (!server) return;
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(path.join(UI_ROOT, 'icons', 'icon32.png')));
    tray.on('click', () => showWindow());
  }
  tray.setToolTip(closingAfterJobs ? `Shiori — ${t('closing_after')}` : 'Shiori');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('open_app'), click: () => showWindow() },
    { type: 'separator' },
    closingAfterJobs
      ? { label: t('quit_now'), click: async () => { await cancelJobs(); reallyQuit(); } }
      : { label: t('quit'), click: () => requestQuit() },
  ]));
}

// ── Quitting ──
// The work running in the app's window (app/js/desktop-shell.js) and in the runner (app/js/runner.js):
// { count, titles } from each. A page that can't say (still loading, or gone) holds nothing up.
// `args` go as JSON.
async function callIn(contents, module, fn, args = []) {
  if (!contents || contents.isDestroyed()) return null;
  const call = contents.executeJavaScript(`import('/app/js/${module}').then((m) => m.${fn}(...${JSON.stringify(args)}))`, true).catch(() => null);
  return Promise.race([call, new Promise(r => setTimeout(() => r(null), 5000))]);
}
const pageCall = (fn) => callIn(mainWindow && windows.get(mainWindow)?.view.webContents, 'desktop-shell.js', fn);
const runnerCall = (fn) => callIn(runnerContents(), 'runner.js', fn);
const cancelJobs = () => Promise.all([pageCall('cancelJobs'), runnerCall('cancelJobs')]);
// …and before them, a backup: one made or restored here, and any a page runs itself.
async function activeJobs() {
  const none = { count: 0, titles: [] };
  const [jobs, imports] = (await Promise.all([pageCall('activeJobs'), runnerCall('activeJobs')])).map(j => j || none);
  const job = backups?.running();
  const own = [...(job ? [job.kind === 'export' ? t('quit_backup_export') : t('quit_backup_restore')] : []),
    ...[...busy.values()].map(label => label || t('quit_backup'))];
  return { count: own.length + jobs.count + imports.count, titles: [...own, ...jobs.titles, ...imports.titles] };
}

let quitting = false, closingAfterJobs = false, relaunchAfter = false, installAfter = false;

// Quit for real, after asking when work is still running: close once it finishes (from the tray),
// stop it and close now, or stay. `install`: the downloaded update is installed, and Shiori started
// again by it.
async function requestQuit({ relaunch = false, install = false } = {}) {
  if (quitting) return;
  relaunchAfter = relaunchAfter || relaunch;
  installAfter = installAfter || install;
  const jobs = await activeJobs();
  if (!jobs.count) { reallyQuit(); return; }
  const shown = jobs.titles.slice(0, 5);
  const more = jobs.count - shown.length;
  if (mainWindow && !mainWindow.isVisible()) { mainWindow.show(); mainWindow.focus(); }
  const options = { type: 'question', title: 'Shiori', message: t('quit_jobs_title'), noLink: true, defaultId: 0, cancelId: 2,
    detail: [t('quit_jobs_body'), '', ...shown.map(s => `•  ${s}`), ...(more > 0 ? [t('quit_jobs_more', { n: more })] : [])].join('\n'),
    buttons: [t('quit_wait'), t('quit_cancel'), t('quit_stay')] };
  const { response } = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
  if (response === 0) { closingAfterJobs = true; mainWindow?.hide(); buildTray(); waitForJobs(); }
  else if (response === 1) { await cancelJobs(); reallyQuit(); }
  else relaunchAfter = installAfter = false;
}

function waitForJobs() {
  if (!closingAfterJobs || quitting) return;
  activeJobs().then((jobs) => { if (!closingAfterJobs) return; if (jobs.count) setTimeout(waitForJobs, 3000); else reallyQuit(); });
}

// Every gallery waiting to be settled into its folder is, then the app ends — within FLUSH_AT_MOST: what
// is still to publish then stays marked, and is published at the next start (plan §3.4).
const FLUSH_AT_MOST = 20_000;
async function reallyQuit() {
  if (quitting) return;
  quitting = true;
  if (relaunchAfter && !installAfter) app.relaunch();
  await backups?.stop();   // a backup under way stops first, between galleries, its partial file deleted
  await Promise.race([library?.files.flush().catch(() => {}), new Promise((resolve) => setTimeout(resolve, FLUSH_AT_MOST).unref?.())]);
  await server?.close().catch(() => {});
  library?.close();
  tray?.destroy();
  if (installAfter && updater) updater.quitAndInstall(true, true);   // the installer starts Shiori again
  else app.quit();
}

// ── Updates ──
// From the published releases (the feed the installer names, app-update.yml), or — in developer
// mode, Settings → System — from builds made on this computer (`npm run dev-update` in desktop/
// serves them at DEV_FEED). Checked at startup and when asked; a newer version downloads by itself
// and is installed when Shiori restarts for it, or next quits. Packaged builds only.
const DEV_FEED = 'http://127.0.0.1:47199/';
let updater = null;
let update = { status: 'idle' };   // idle | checking | none | downloading | ready | error | unavailable (+ version, percent, error)

function releasesFeed() {
  const feed = {};
  try {
    for (const line of fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8').split(/\r?\n/)) {
      const m = /^(\w+):\s*(.+)$/.exec(line);
      if (m) feed[m[1]] = m[2].trim();
    }
  } catch {}
  return feed;
}

async function updaterReady() {
  if (!app.isPackaged) return null;
  if (!updater) {
    ({ autoUpdater: updater } = (await import('electron-updater')).default);
    updater.on('checking-for-update', () => { update = { status: 'checking' }; });
    updater.on('update-not-available', () => { update = { status: 'none' }; });
    updater.on('update-available', (info) => { update = { status: 'downloading', version: info.version, percent: 0 }; });
    updater.on('download-progress', (p) => { update = { ...update, status: 'downloading', percent: Math.floor(p.percent || 0) }; });
    updater.on('update-downloaded', (info) => { update = { status: 'ready', version: info.version }; });
    updater.on('error', (e) => { update = { status: 'error', error: String(e?.message || e).split('\n')[0] }; });
    // Published releases are never prereleases. A build from developer mode (1.0.15-dev.…) would
    // otherwise look on GitHub only for releases of its own "dev" channel, find none, and never get
    // back to the published ones. (The developer feed doesn't look at this.)
    updater.allowPrerelease = false;
  }
  updater.setFeedURL(readSettings().devUpdates ? { provider: 'generic', url: DEV_FEED } : releasesFeed());
  return updater;
}

// Look for a newer version now (it downloads by itself when there is one); `notify`: say so in a
// system notification once it is ready.
async function checkForUpdates({ notify = false } = {}) {
  if (update.status === 'checking' || update.status === 'downloading' || update.status === 'ready') return;
  let u;
  try { u = await updaterReady(); } catch (e) { update = { status: 'error', error: String(e?.message || e).split('\n')[0] }; return; }
  if (!u) { update = { status: 'unavailable' }; return; }
  await (notify ? u.checkForUpdatesAndNotify() : u.checkForUpdates()).catch(() => {});   // 'error' says why
}
app.on('before-quit', (event) => { if (!quitting && library) { event.preventDefault(); requestQuit(); } });
app.on('window-all-closed', () => { if (quitting) app.quit(); });

// ── Start ──
async function start() {
  const settings = readSettings();
  useLanguage(isLanguage(settings.lang) ? settings.lang : pickLanguage(app.getPreferredSystemLanguages()));
  // What a backup being made when Shiori was last stopped short (Windows shutting down) had written.
  if (settings.backupPartial) {
    if (typeof settings.backupPartial === 'string' && /\.partial$/i.test(settings.backupPartial)) {
      try { fs.rmSync(settings.backupPartial, { force: true }); } catch {}
    }
    writeSettings({ backupPartial: undefined });
  }
  libraryDir = libraryDirOf(settings);
  let chosen = false;   // the folder picked by the person just now: a library of its own if it holds none
  for (;;) {
    try {
      dataDir = path.join(librariesDir(), await firstLibrary(librariesDir(), libraryDir, { chosen }));
      library = await new Library({ dataDir, libraryDir, remove: removeOutright, hide,
        archiveAfter: ARCHIVE_AFTER[archiveAfterOf(settings)], archiveFormat: archiveFormatOf(settings) }).open();
      hide(path.join(libraryDir, '.shiori'));
      backups = new BackupJobs(library, { onPartial: (file) => writeSettings({ backupPartial: file || undefined }) });
      // A file the person saves from a window (an export, a backup): counted with the library's writes
      // once it is written whole (a save dialog cancelled writes nothing).
      session.defaultSession.on('will-download', (_event, item) => {
        item.once('done', (_e, state) => { if (state === 'completed') library?.writes.add('exports', item.getReceivedBytes()); });
      });
      break;
    } catch (e) {
      // A folder firstLibrary refused is said why in the person's words.
      const why = e?.reason === 'missing' ? t('library_missing') : e?.reason === 'unknown' ? t('library_unknown') : (e?.message || e);
      const { response } = await dialog.showMessageBox({ type: 'error', buttons: [t('try_again'), t('choose_other'), t('quit')], defaultId: 0,
        message: t('open_failed'), detail: `${libraryDir}\n\n${why}` });
      if (response === 1) {
        const picked = await pickFolder(libraryDir);
        if (picked) { writeSettings({ libraryDir: picked }); libraryDir = picked; chosen = true; }
      }
      if (response === 2) { app.exit(1); return; }
    }
  }
  token = crypto.randomBytes(24).toString('base64url');
  const ports = settings.port ? [settings.port, ...PORTS.filter(p => p !== settings.port), 0] : [...PORTS, 0];
  server = await startServer({ library, token, ports, webRoot: UI_ROOT, version: app.getVersion(), origins: [APP_ORIGIN], clients, lan: !!settings.lan, jobs, sourceFetch: fetchForSource, installed: installedSources,
    site: WEBSITE, identity: settings.lan ? identityIn(path.join(app.getPath('userData'), 'network-identity.json')) : null });
  // The address used until 1.0.14, served by the local server (prepareAddress reads it once).
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    try {
      return await net.fetch(`${server.url}${url.pathname}${url.search}`, { method: request.method === 'HEAD' ? 'HEAD' : 'GET' });
    } catch (e) {
      console.warn('[shiori] app page request failed:', url.pathname, String(e?.message || e));
      return new Response('', { status: 502 });
    }
  });
  await prepareAddress();
  for (const dir of settings.extensions || []) await loadExtension(dir);
  Menu.setApplicationMenu(null);
  buildTray();
  mainWindow = createWindow('/library');
  for (const link of pending.splice(0)) openLink(link);
  const first = process.argv.find(a => a.startsWith('shiori://'));
  if (first) openLink(first);
  // A library folder opened for the first time: the galleries already in it join the library. It is
  // otherwise walked only when asked (Settings → Storage); files are opened when they are needed.
  if (library.indexEmpty()) library.rescan().catch((e) => console.warn('[shiori] rescan failed:', e));
  checkForUpdates({ notify: true });
}

app.whenReady().then(start);
