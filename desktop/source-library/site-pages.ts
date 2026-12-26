// site-pages.ts — the installed sources' site pages (requests.md, Site pages; host.md H3), in the main process. A
// page that asks for its source, or that earns it a token, is the site's own page in a hidden window of its own, on
// the session the sender uses (so the page and the source's requests share the site's cookies), with the function its
// manifest names put in at the moment it says: before the page's own scripts (`start`) or once it has loaded (`ready`).
// Either way it is asked only once the page has loaded. Which page, which function and which routes come from the package this process read (packages.ts), by the
// source's id and the page's name; nothing about it is taken from the page that asks.
//
// The channel is the two's alone. The function is reached over the window's debugger, out of the page's sight: put in
// at `start` as a script the page never sees, it is held in a closure and paused once, before anything of the page's
// runs, for this side to take a handle to it (checked by a key only this side knows), and the debugger is then
// switched off; at `ready` it is made by an evaluation the page never sees, which hands the handle back. Each exchange
// calls it through that handle and reads its answer by value. Nothing is left on the page's window and no message
// crosses the page, so the page's own scripts can neither read an exchange nor forge one.
//
// The window is never shown or focused; it is sandboxed, with no preload and no Node, isolated from the app's pages
// and on none of their sessions; it opens no window and loads only https (a data or blob address of its own aside),
// never a private or loopback address by name, and only from the hosts the manifest declares and those its page adds
// (`hosts`): a counter, an analytics script or a font from anywhere else is never asked for; its top-level navigations
// go only to the hosts the manifest declares;
// it plays no sound. The session grants no permission and downloads nothing (source-sign-in.js prepareSession).
//
// A page that earns a pass (`earns: 'session'`) runs nothing of the source's: it is opened, hidden, until it has loaded
// clear of the site's check, which the site's own page passes by itself or doesn't, and closed. What it leaves is the
// site's cookies on the session, which the source's next requests carry.
//
// One page a source and name, opened on its first exchange, kept while it is used, closed after IDLE unused, on a
// failure it may not recover from, and when the source's frame closes (surface.ts); opened again on the next exchange.
import type { BrowserWindow, Debugger, Session, WebContents } from 'electron';
import { realClock, type Clock } from '../../src/sources/clock.ts';
import { isCode } from '../../src/sources/errors.ts';
import { declaredHosts, httpsAddress, isPrivateHost, type DeclaredHosts } from '../../src/sources/hosts.ts';
import { meaning, readsText, signed } from '../../src/sources/signs.ts';
import type { Code, Json, Manifest, SitePage } from '../../src/sources/types.ts';

/** How long a page has to load, and an exchange to be answered. */
export const LOAD = 30_000;
export const EXCHANGE = 20_000;
/** The longest a page's function may wait for a value to appear (`wait`, requests.md), and how often it looks. */
export const WAIT = 10_000;
const LOOK = 100;
/** A page no exchange has used for this long is closed. */
export const IDLE = 5 * 60_000;

export type PageAnswer = { ok: true; value: Json } | { ok: false; code: Code; message: string; status?: number; page?: string };
/** An installed source as this module needs it: its manifest and its page script. */
export interface PagedSource { id: string; manifest: Manifest; page?: string | undefined }

export interface SitePages {
  /** One exchange with page `name` of `source`: `value` handed to its function with `route`, its answer as plain values. */
  ask(source: PagedSource, name: string, route: unknown, value: unknown): Promise<PageAnswer>;
  /** Page `name` of `source`, which earns a pass, opened until it has loaded clear of the site's check; `check` where it doesn't in time. */
  pass(source: PagedSource, name: string): Promise<PageAnswer>;
  /** Closes every page of source `id`. */
  close(id: string): void;
}

class Failed extends Error {
  readonly code: Code;
  readonly status?: number;
  /** For `check`: the site's page a person passes it on, as the sign names it. */
  readonly page?: string;
  /** Whether the page is closed with it: it may be in no state to answer the next. */
  readonly closes: boolean;
  constructor(code: Code, message: string, more: { status?: number; page?: string; closes?: boolean } = {}) {
    super(message);
    this.code = code;
    if (more.status !== undefined) this.status = more.status;
    if (more.page !== undefined) this.page = more.page;
    this.closes = more.closes ?? false;
  }
}

// What an exchange runs in the page, on the function's handle: the function's answer, or what it threw. The function is
// handed `wait` with its route and value: `read` asked until it gives a value (not undefined or null), at most `within`
// (WAIT at the longest), the value or undefined.
const CALL = `async function (route, value) {
  const wait = async (read, within) => {
    const until = Date.now() + Math.min(typeof within === 'number' && within >= 0 ? within : ${WAIT}, ${WAIT});
    for (;;) {
      const got = await read();
      if (got !== undefined && got !== null) return got;
      if (Date.now() >= until) return undefined;
      await new Promise((resolve) => setTimeout(resolve, ${LOOK}));
    }
  };
  try { return { ok: await this(route, value, { wait }) }; } catch (e) {
    return { failed: { code: e && typeof e.code === 'string' ? e.code : null, message: String(e && e.message || e) } };
  }
}`;
/** The isolated world a page that earns a pass is read in: any number the page's own scripts can't be in. */
const READING = 998;
// The page script, run in a scope of its own: it leaves its exports at \`__page\`, and nothing on the window.
// What a sign reads of a page that loaded: its title and the text it shows, capped.
const WORDS = `(document.title + '\\n' + (document.body ? document.body.innerText : '')).slice(0, ${64 * 1024})`;
const made = (script: string, run: string) => `(() => {\n${script}\n;return __page;\n})()[${JSON.stringify(run)}]`;
// At `start`: made in the top document before its own scripts, then paused for this side to take it.
const atStart = (script: string, run: string, key: string) => `(() => {
  if (window !== window.top) return;
  let shioriServe = null;
  try { shioriServe = ${made(script, run)}; } catch {}
  const shioriKey = ${JSON.stringify(key)};
  debugger;
})();`;

const failure = (thrown: unknown): PageAnswer => {
  const why = thrown instanceof Failed ? thrown : new Failed('unavailable', String(thrown));
  return { ok: false, code: why.code, message: why.message, ...(why.status !== undefined ? { status: why.status } : {}), ...(why.page !== undefined ? { page: why.page } : {}) };
};

interface Open {
  win: BrowserWindow;
  dbg: Debugger;
  /** The function's handle in the page's document now; null while a document is on its way. */
  handle: string | null;
  /** Hear the next handle, or the page's failure to give one. */
  waiting: Set<{ resolve(handle: string): void; reject(error: Failed): void }>;
  busy: number;
  idle: { cancel(): void } | null;
  closed: boolean;
  failed: Failed | null;
}

/**
 * The site pages, on `session` (the sources' own), with windows made by `BrowserWindow`. Their time limits and the
 * closing of an unused page go by `clock` (the real one where left out).
 */
export function sitePages(o: { session: Session; BrowserWindow: typeof BrowserWindow; clock?: Clock }): SitePages {
  const clock = o.clock ?? realClock;
  const opened = new Map<string, Open>();
  const keyOf = (id: string, name: string) => `${id}\n${name}`;
  // The hosts each page's window may load from, by its contents' id.
  const windows = new Map<number, DeclaredHosts>();
  // Everything a page's window loads: https (and its sockets) from those hosts, or what it made itself; never a private name.
  o.session.webRequest.onBeforeRequest((details, answer) => {
    const may = details.webContentsId === undefined ? undefined : windows.get(details.webContentsId);
    if (!may) { answer({}); return; }
    let url: URL | null = null;
    try { url = new URL(details.url); } catch {}
    const own = url && (url.protocol === 'data:' || url.protocol === 'blob:');
    const secure = url && (url.protocol === 'https:' || url.protocol === 'wss:') && !url.username && !url.password && !isPrivateHost(url.hostname) && may.fits(url);
    answer({ cancel: !(own || secure) });
  });

  const shut = (key: string, open: Open, why: Failed) => {
    if (open.closed) return;
    open.closed = true;
    open.failed = why;
    if (opened.get(key) === open) opened.delete(key);
    open.idle?.cancel();
    for (const waiter of open.waiting) waiter.reject(why);
    open.waiting.clear();
    if (!open.win.isDestroyed()) open.win.destroy();
  };

  // Opens the site's page from the site itself: a service worker an earlier visit left may answer in its place, with an
  // "offline" page of its own.
  async function visit(contents: WebContents, page: SitePage): Promise<void> {
    await o.session.clearStorageData({ origin: new URL(page.url).origin, storages: ['serviceworkers'] }).catch(() => {});
    if (!contents.isDestroyed()) await contents.loadURL(page.url).catch(() => {});
  }

  // A hidden window for `page`, held to its hosts; `refused` hears of a navigation led off the source's.
  function hidden(source: PagedSource, page: SitePage, refused: (why: Failed) => void): BrowserWindow {
    const win = new o.BrowserWindow({ show: false, focusable: false, skipTaskbar: true, webPreferences: {
      session: o.session, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
      webviewTag: false, spellcheck: false, disableDialogs: true, backgroundThrottling: false, navigateOnDragDrop: false,
    } });
    const contentsId = win.webContents.id;
    windows.set(contentsId, declaredHosts([...source.manifest.hosts, ...(page.hosts ?? [])]));
    win.on('closed', () => { windows.delete(contentsId); });
    guard(win.webContents, declaredHosts(source.manifest.hosts), (address) => refused(new Failed('unavailable', `the site's page "${page.name}" was led off its source's hosts, to ${hostOf(address)}`)));
    return win;
  }

  function openPage(key: string, source: PagedSource, page: SitePage & { run: string }): Open {
    const win = hidden(source, page, (why) => fail(why));
    const contents = win.webContents;
    const open: Open = { win, dbg: contents.debugger, handle: null, waiting: new Set(), busy: 0, idle: null, closed: false, failed: null };
    const fail = (why: Failed) => shut(key, open, why);
    win.on('closed', () => fail(new Failed('unavailable', 'the site\'s page was closed')));
    contents.on('render-process-gone', () => fail(new Failed('unavailable', 'the site\'s page stopped')));
    void load(open, contents, source, page, fail).catch(() => fail(new Failed('unavailable', `the site's page "${page.name}" didn't open`)));
    return open;
  }

  async function load(open: Open, contents: WebContents, source: PagedSource, page: SitePage & { run: string }, fail: (why: Failed) => void) {
    const handed = (handle: string) => { open.handle = handle; for (const waiter of open.waiting) waiter.resolve(handle); open.waiting.clear(); };
    const unmade = () => fail(new Failed('changed', `the page script has no function "${page.run}" to run`));
    // (The debugger needs a document to attach to: an empty one first.)
    await contents.loadURL('about:blank');
    const { dbg } = open;
    dbg.attach('1.3');
    dbg.on('detach', () => fail(new Failed('unavailable', 'the site\'s page was let go')));
    const send = (method: string, params?: object) => dbg.sendCommand(method, params) as Promise<Record<string, any>>;
    const script = source.page!;
    const start = page.at === 'start';
    const key = crypto.randomUUID();
    // At `start`, the handle taken before the page's scripts ran; it is handed on, as at `ready`, once the page has
    // loaded, so an exchange meets the page's own client in place.
    let taken: string | null = null;
    if (start) {
      // The first pause in a new document is this side's: its script runs before anything of the page's. A pause of
      // the page's own (an old document's, as the new one comes) holds no key, and is let go.
      dbg.on('message', (_event, method, params) => {
        if (method !== 'Debugger.paused') return;
        const frame = (params as { callFrames: { callFrameId: string }[] }).callFrames[0]!.callFrameId;
        void (async () => {
          const held = await send('Debugger.evaluateOnCallFrame', { callFrameId: frame, expression: 'shioriKey', returnByValue: true }).catch(() => null);
          if (held?.result?.value !== key) { await send('Debugger.resume').catch(() => {}); return; }
          const serve = await send('Debugger.evaluateOnCallFrame', { callFrameId: frame, expression: 'shioriServe', objectGroup: 'shiori' }).catch(() => null);
          if (serve?.result?.type === 'function') taken = serve.result.objectId;
          await send('Debugger.disable').catch(() => {});
        })();
      });
      await send('Debugger.enable');
      // (A script put in each new document needs the page's domain on.)
      await send('Page.enable');
      await send('Page.addScriptToEvaluateOnNewDocument', { source: atStart(script, page.run, key) });
    }
    // A new document of the top frame has no handle until its own is taken. At `start` the debugger is switched on
    // again for it; at `ready` the function is made once it has loaded.
    contents.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      open.handle = null;
      taken = null;
      documents++;
      if (start) void send('Debugger.enable').catch(() => {});
    });
    let status: number | null = null, documents = 0;
    contents.on('did-navigate', (_event, _url, code) => { status = code; });
    // A page a sign reads as a failure, one that answered outside 2xx, or one that didn't load, is closed with what
    // it says: the sign's code, its status, or the network's failure. Where a sign reads text, it reads the page's words.
    contents.on('did-fail-load', (_event, code, _words, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) fail(new Failed('unavailable', `the site's page "${page.name}" didn't load (${code})`));
    });
    contents.on('did-finish-load', () => void (async () => {
      const loaded = documents;
      const words = readsText(source.manifest.signs)
        ? await send('Runtime.evaluate', { expression: WORDS, returnByValue: true }).then((got) => (typeof got.result?.value === 'string' ? got.result.value as string : undefined), () => undefined)
        : undefined;
      // (Another document came meanwhile: its own load decides.)
      if (loaded !== documents) return;
      const why = loadFailure(source.manifest, contents.getURL(), status ?? 200, words);
      if (why) { fail(why); return; }
      if (start) { if (taken) handed(taken); else unmade(); return; }
      void send('Runtime.evaluate', { expression: made(script, page.run), objectGroup: 'shiori' }).then((made) => {
        if (made.result?.type === 'function') handed(made.result.objectId);
        else unmade();
      }, () => fail(new Failed('unavailable', 'the site\'s page went away while its function was put in')));
    })());
    // (An initial load the page itself leads on to another document is aborted, and isn't a failure.)
    await visit(contents, page);
  }

  // `page` opened until a document of it is read as clear of the site's check: each document is read as it's ready (no
  // need for its pictures), and one that still shows the check is left to lead on by itself, within a page's time to load.
  async function clear(source: PagedSource, page: SitePage): Promise<void> {
    const limit = clock.wait(LOAD);
    let win: BrowserWindow | null = null;
    try {
      await new Promise<void>((resolve, reject) => {
        void limit.done.then(() => reject(new Failed('check', `the site's check didn't clear by itself on its page "${page.name}"`, { page: page.url })));
        win = hidden(source, page, reject);
        const contents = win.webContents;
        let status = 200;
        win.on('closed', () => reject(new Failed('unavailable', 'the site\'s page was closed')));
        contents.on('render-process-gone', () => reject(new Failed('unavailable', 'the site\'s page stopped')));
        contents.on('did-navigate', (_event, _url, code) => { status = code; });
        contents.on('did-fail-load', (_event, code, _words, _url, isMainFrame) => {
          if (isMainFrame && code !== -3) reject(new Failed('unavailable', `the site's page "${page.name}" didn't load (${code})`));
        });
        contents.on('dom-ready', () => void (async () => {
          const address = contents.getURL(), answered = status;
          // (Read in a world of this side's own, out of the page's sight. A document gone meanwhile leaves the next to say.)
          const words = await contents.executeJavaScriptInIsolatedWorld(READING, [{ code: WORDS }]).catch(() => null) as string | null;
          if (words === null) return;
          const why = loadFailure(source.manifest, address, answered, words);
          if (!why) resolve();
          else if (why.code !== 'check') reject(why);
        })());
        void visit(contents, page);
      });
    } finally {
      limit.cancel();
      const opened = win as BrowserWindow | null;
      if (opened && !opened.isDestroyed()) opened.destroy();
    }
  }

  // The function's handle: now, or once the page in its way has given it, within the time a page has to load.
  function handleOf(open: Open): Promise<string> {
    if (open.failed) return Promise.reject(open.failed);
    if (open.handle) return Promise.resolve(open.handle);
    const limit = clock.wait(LOAD);
    return new Promise<string>((resolve, reject) => {
      const waiter = { resolve: (handle: string) => { limit.cancel(); resolve(handle); }, reject: (why: Failed) => { limit.cancel(); reject(why); } };
      open.waiting.add(waiter);
      void limit.done.then(() => { open.waiting.delete(waiter); reject(new Failed('unavailable', 'the site\'s page didn\'t load in time', { closes: true })); });
    });
  }

  async function exchange(open: Open, route: string, value: Json | undefined): Promise<Json> {
    const handle = await handleOf(open);
    const limit = clock.wait(EXCHANGE);
    try {
      const called = open.dbg.sendCommand('Runtime.callFunctionOn', {
        objectId: handle, functionDeclaration: CALL, arguments: [{ value: route }, value === undefined ? {} : { value }], returnByValue: true, awaitPromise: true,
      }) as Promise<{ result?: { value?: unknown }; exceptionDetails?: unknown }>;
      const timedOut = limit.done.then((): never => { throw new Failed('unavailable', 'the site\'s page didn\'t answer in time', { closes: true }); });
      const got = await Promise.race([called.catch(() => { throw new Failed('unavailable', 'the site\'s page went away during an exchange'); }), timedOut]);
      const answer = got.result?.value as { ok?: unknown; failed?: { code: unknown; message: string } } | undefined;
      if (got.exceptionDetails || !answer) throw new Failed('changed', 'the page\'s function answered nothing that can be read');
      if (answer.failed) throw new Failed(isCode(answer.failed.code) ? answer.failed.code : 'changed', String(answer.failed.message));
      return (answer.ok ?? null) as Json;
    } finally { limit.cancel(); }
  }

  return {
    async ask(source, name, route, value) {
      const page = source.manifest.pages?.find((p) => p.name === name);
      if (!page?.run || typeof route !== 'string' || !page.routes?.includes(route) || source.page === undefined) {
        return { ok: false, code: 'changed', message: `the manifest declares no route "${String(route)}" of a page "${String(name)}" that runs a function` };
      }
      let plainValue: Json | undefined;
      try { plainValue = value === undefined ? undefined : JSON.parse(JSON.stringify(value)) as Json; } catch {
        return { ok: false, code: 'changed', message: 'a page is handed plain values' };
      }
      const key = keyOf(source.id, name);
      let open = opened.get(key);
      if (!open || open.closed) opened.set(key, open = openPage(key, source, page as SitePage & { run: string }));
      open.busy++;
      open.idle?.cancel();
      open.idle = null;
      try {
        return { ok: true, value: await exchange(open, route, plainValue) };
      } catch (thrown) {
        const why = thrown instanceof Failed ? thrown : new Failed('unavailable', String(thrown));
        if (why.closes) shut(key, open, why);
        return failure(why);
      } finally {
        open.busy--;
        if (!open.busy && !open.closed) {
          const wait = clock.wait(IDLE);
          open.idle = wait;
          const it = open;
          void wait.done.then(() => { if (opened.get(key) === it && !it.busy) shut(key, it, new Failed('unavailable', 'the site\'s page was closed unused')); });
        }
      }
    },
    async pass(source, name) {
      const page = source.manifest.pages?.find((p) => p.name === name);
      if (page?.earns !== 'session') return { ok: false, code: 'changed', message: `the manifest declares no page "${name}" that earns a pass` };
      try { await clear(source, page); return { ok: true, value: null }; } catch (thrown) {
        return failure(thrown);
      }
    },
    close(id) {
      for (const [key, open] of [...opened]) if (key.startsWith(`${id}\n`)) shut(key, open, new Failed('unavailable', 'the source was closed'));
    },
  };
}

// A page's top-level navigations go to the hosts its manifest declares, over https (one led elsewhere by a redirect
// is `refused`); its frames' go to https, or to a document of their own. It opens no window and holds no other page.
function guard(contents: WebContents, hosts: DeclaredHosts, refused: (address: string) => void): void {
  const declared = (address: string) => { const url = httpsAddress(address); return !!url && hosts.fits(url); };
  const framed = (address: string) => /^(?:https:|about:|data:|blob:)/i.test(address);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-frame-navigate', (event) => { if (!(event.isMainFrame ? declared(event.url) : framed(event.url))) event.preventDefault(); });
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame ? declared(event.url) : framed(event.url)) return;
    event.preventDefault();
    if (event.isMainFrame) refused(event.url);
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.setWebRTCIPHandlingPolicy('default_public_interface_only');
  contents.setAudioMuted(true);
}

const hostOf = (address: string) => { try { return new URL(address).host; } catch { return 'another address'; } };

// A page that loaded, read as an answer to a request is (traffic.md, Errors): by the declared signs, with its words
// where they were read, and outside 2xx by the library's own reading. Null: the page is fine.
function loadFailure(manifest: Manifest, address: string, status: number, words: string | undefined): Failed | null {
  let url: URL;
  try { url = new URL(address); } catch { url = new URL(manifest.home); }
  const seen = { url, status, headers: {}, ...(words !== undefined ? { text: words, length: words.length } : {}) };
  const o = { home: manifest.home, now: Date.now() };
  const sign = signed(manifest.signs, seen, o);
  if (sign) return new Failed(sign.is, `the site's page answered ${status}`, { status, ...(sign.page ? { page: sign.page } : {}) });
  if (status >= 200 && status < 300) return null;
  const is = meaning(undefined, seen, o).is;
  return new Failed(is === 'ok' || is === 'redirect' ? 'unavailable' : is, `the site's page answered ${status}`, { status });
}
