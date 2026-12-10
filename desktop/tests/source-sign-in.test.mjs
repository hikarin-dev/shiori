// source-sign-in.test.mjs — a built-in source's sign-in (source-sign-in.js): the page and cookies are the registry's,
// asked for by a source's id only; the window goes only to https addresses, opens what would be a new window in itself,
// shows the page's host, is one a source and answers its call as it closes; signing out removes that source's cookies
// and no other's; only an app window may ask. An installed source's: its manifest's page and cookies as the main
// process read the package, its sources told once its window closes or it is signed out. Stand-in sources, a stand-in
// window and session (no Electron).
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { browserAgent, cookieAddress, cookieOf, hostOf, navigable, prepareSession, signInHandlers, signInOf, signInWindows } from '../source-sign-in.js';
import { sourceRegistry } from '../server/shared.js';

const SOURCES = [
  { id: 'one', hosts: ['www.one.test'], signIn: { page: 'https://login.one.test/sign-in?back=https%3A%2F%2Fwww.one.test%2F', cookies: ['one.test'] } },
  { id: 'two', hosts: ['two.test'], signIn: { page: 'https://two.test/', cookies: ['two.test'] } },
  { id: 'none', hosts: ['none.test'] },
];

test('the sign-in is the registry\'s, by a source\'s id: none for an unknown source or one without accounts', () => {
  assert.deepEqual(signInOf(SOURCES, 'one'), SOURCES[0].signIn);
  for (const id of ['none', 'three', '', null, 42, 'https://two.test/']) assert.throws(() => signInOf(SOURCES, id), /refused: no sign-in/, String(id));
});

test('every built-in source with accounts names an https sign-in page and the domains it signs out of', () => {
  const signing = sourceRegistry.SOURCES.filter((s) => s.signIn);
  assert.ok(signing.length > 0);
  for (const s of signing) {
    assert.ok(navigable(s.signIn.page), `${s.id}: ${s.signIn.page}`);
    assert.ok(s.signIn.cookies.length && s.signIn.cookies.every((d) => /^[a-z0-9.-]+\.[a-z]+$/.test(d)), s.id);
    assert.ok(s.hosts.some((h) => cookieOf({ domain: h }, s.signIn.cookies)), `${s.id}: signing out clears the cookies its requests send`);
  }
  for (const s of sourceRegistry.SOURCES.filter((x) => !x.signIn)) assert.equal(s.signIn, undefined);
});

test('the window goes only to https addresses with no name or password in them', () => {
  for (const ok of ['https://login.one.test/', 'https://accounts.elsewhere.test/oauth?x=1']) assert.equal(navigable(ok), true, ok);
  for (const no of ['http://login.one.test/', 'javascript:alert(1)', 'file:///C:/x', 'data:text/html,x', 'shiori://reader',
    'https://user:pw@login.one.test/', 'not an address', '']) assert.equal(navigable(no), false, no);
  assert.equal(hostOf('https://login.one.test/a?b'), 'login.one.test');
  assert.equal(hostOf('about:blank'), '');
});

test('signing out matches a site\'s cookies and its subdomains\', never a look-alike\'s', () => {
  const domains = ['one.test'];
  for (const domain of ['one.test', '.one.test', 'www.one.test', '.login.one.test', 'ONE.test']) assert.equal(cookieOf({ domain }, domains), true, domain);
  for (const domain of ['two.test', 'notone.test', 'one.test.evil', '', undefined]) assert.equal(cookieOf({ domain }, domains), false, String(domain));
  assert.equal(cookieAddress({ domain: '.one.test', path: '/a', secure: true }), 'https://one.test/a');
  assert.equal(cookieAddress({ domain: 'www.one.test', secure: false }), 'http://www.one.test/');
});

test('the user agent is the browser\'s own, without the app\'s and Electron\'s tokens', () => {
  const electron = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) shiori-desktop/1.4.0 Chrome/152.0.7977.130 Electron/44.5.1 Safari/537.36';
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.130 Safari/537.36';
  assert.equal(browserAgent(electron), chrome);
  assert.equal(browserAgent(chrome), chrome);
});

// A session that keeps cookies as Electron lists them and records what is done to it.
function standSession(cookies = []) {
  const s = new EventEmitter();
  s.agent = 'Mozilla/5.0 (X) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/1 Electron/2 Safari/537.36';
  s.getUserAgent = () => s.agent;
  s.setUserAgent = (a) => { s.agent = a; };
  s.setPermissionRequestHandler = (h) => { s.permission = h; };
  s.setPermissionCheckHandler = (h) => { s.check = h; };
  s.jar = cookies.map((c) => ({ path: '/', secure: true, ...c }));
  s.removed = [];
  s.cookies = {
    get: async () => s.jar.map((c) => ({ ...c })),
    remove: async (url, name) => { s.removed.push([url, name]); s.jar = s.jar.filter((c) => !(c.name === name && cookieAddress(c) === url)); },
    flushStore: async () => { s.flushed = true; },
  };
  return s;
}

// A window as BrowserWindow makes one, recording what it is asked.
function standWindows() {
  const made = [];
  class Win extends EventEmitter {
    constructor(options) {
      super();
      this.options = options; this.title = options.title; this.focused = 0; this.destroyed = false;
      const contents = new EventEmitter();
      contents.at = '';
      contents.loaded = [];
      contents.loadURL = async (url) => { contents.at = url; contents.loaded.push(url); };
      contents.getURL = () => contents.at;
      contents.setWindowOpenHandler = (h) => { contents.opener = h; };
      this.webContents = contents;
      made.push(this);
    }
    removeMenu() { this.menuRemoved = true; }
    setTitle(t) { this.title = t; }
    isMinimized() { return false; }
    restore() {}
    focus() { this.focused++; }
    isDestroyed() { return this.destroyed; }
    close() { this.destroyed = true; this.emit('closed'); }
  }
  return { made, Win };
}

test('a sign-in window: sandboxed, isolated, no preload or Node, on the sources\' session, its page the registry\'s', async () => {
  const session = standSession();
  const { made, Win } = standWindows();
  const windows = signInWindows({ sources: SOURCES, session, BrowserWindow: Win });
  let answered = false;
  const call = windows.signIn('one').then(() => { answered = true; });
  assert.equal(made.length, 1);
  const [win] = made;
  const prefs = win.options.webPreferences;
  assert.equal(prefs.session, session);
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.nodeIntegration, false);
  assert.equal(prefs.preload, undefined);
  assert.equal(win.options.show, undefined, 'shown as it is made (a test never makes a real one)');
  assert.ok(win.menuRemoved);
  assert.deepEqual(win.webContents.loaded, [SOURCES[0].signIn.page]);
  assert.equal(win.title, 'login.one.test', 'the title bar says where the person types');

  // Asked again while it is open: the same window, brought forward, the same answer.
  const again = windows.signIn('one');
  assert.equal(made.length, 1);
  assert.equal(win.focused, 1);

  // Its page's title never replaces the host; a navigation shows the new page's.
  const titled = { prevented: false, preventDefault() { this.prevented = true; } };
  win.webContents.emit('page-title-updated', titled, 'Welcome');
  assert.ok(titled.prevented);
  win.webContents.at = 'https://accounts.elsewhere.test/oauth';
  win.webContents.emit('did-navigate');
  assert.equal(win.title, 'accounts.elsewhere.test');

  // Only https navigations and redirects of the page; a frame's own are its.
  const go = (name, url, isMainFrame = true) => {
    const event = { url, isMainFrame, prevented: false, preventDefault() { this.prevented = true; } };
    win.webContents.emit(name, event, url, false, isMainFrame);
    return event.prevented;
  };
  assert.equal(go('will-navigate', 'https://accounts.elsewhere.test/'), false);
  assert.equal(go('will-navigate', 'http://login.one.test/'), true);
  assert.equal(go('will-navigate', 'file:///C:/Windows/'), true);
  assert.equal(go('will-redirect', 'http://login.one.test/'), true);
  assert.equal(go('will-redirect', 'about:blank', false), false);

  // What would open a new window opens in this one (https only); no other window is made.
  assert.deepEqual(win.webContents.opener({ url: 'https://login.one.test/help' }), { action: 'deny' });
  assert.deepEqual(win.webContents.opener({ url: 'http://login.one.test/plain' }), { action: 'deny' });
  assert.deepEqual(win.webContents.loaded, [SOURCES[0].signIn.page, 'https://login.one.test/help']);
  assert.equal(made.length, 1);

  assert.equal(answered, false, 'unanswered while it is open');
  win.close();
  await call; await again;
  assert.equal(answered, true, 'closing it answers');
  windows.signIn('one');
  assert.equal(made.length, 2, 'closed, the next asks a new one');
  assert.throws(() => windows.signIn('none'), /refused/);
  assert.throws(() => windows.signIn('three'), /refused/);
  assert.equal(made.length, 2);
});

test('the sources\' session: one browser\'s user agent, no downloads, no permission', () => {
  const session = standSession();
  prepareSession(session);
  assert.equal(session.agent, 'Mozilla/5.0 (X) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/1 Safari/537.36');
  const download = { prevented: false, preventDefault() { this.prevented = true; } };
  session.emit('will-download', download);
  assert.ok(download.prevented);
  let granted = null;
  session.permission(null, 'notifications', (answer) => { granted = answer; });
  assert.equal(granted, false);
  assert.equal(session.check(null, 'clipboard-sanitized-write'), false, 'none said to be granted');
});

test('signing out removes that source\'s cookies only, and closes its sign-in window', async () => {
  const session = standSession([
    { name: 'SES', domain: '.one.test' }, { name: 'pref', domain: 'www.one.test', path: '/x', secure: false },
    { name: 'SES', domain: '.two.test' }, { name: 'id', domain: 'notone.test' }, { name: 'g', domain: '.elsewhere.test' },
  ]);
  const { made, Win } = standWindows();
  const windows = signInWindows({ sources: SOURCES, session, BrowserWindow: Win });
  const open = windows.signIn('one');
  assert.equal(await windows.signOut('one'), 2);
  await open;
  assert.equal(made[0].destroyed, true);
  assert.deepEqual(session.removed, [['https://one.test/', 'SES'], ['http://www.one.test/x', 'pref']]);
  assert.deepEqual(session.jar.map((c) => `${c.name}@${c.domain}`), ['SES@.two.test', 'id@notone.test', 'g@.elsewhere.test']);
  assert.ok(session.flushed);
  await assert.rejects(windows.signOut('none'), /refused/);
  await assert.rejects(windows.signOut('three'), /refused/);
  assert.equal(session.jar.length, 3);
});

test('only an app window may ask, and only for a source with a sign-in', async () => {
  const asked = [];
  const windows = { signIn: async (id) => { signInOf(SOURCES, id); asked.push(['in', id]); }, signOut: async (id) => { signInOf(SOURCES, id); asked.push(['out', id]); } };
  const handlers = signInHandlers({ fromApp: (event) => event.app, windows: () => windows });
  await handlers.signIn({ app: true }, 'one');
  await handlers.signOut({ app: true }, 'two');
  await assert.rejects(handlers.signIn({ app: false }, 'one'), /not available/);
  await assert.rejects(handlers.signOut({ app: false }, 'one'), /not available/);
  await assert.rejects(handlers.signIn({ app: true }, 'none'), /refused/);
  await assert.rejects(handlers.signIn({ app: true }, 'https://login.one.test/'), /refused/);
  assert.deepEqual(asked, [['in', 'one'], ['out', 'two']]);
});

// Installed sources as the main process reads them (source-library/packages.ts Installed): one that signs in in the
// window, one whose sign-in is another kind, one that can't run here, and one named as a built-in source is.
const auth = (more = {}) => ({ kind: 'window', unlocks: ['adult'], page: 'https://www.example.org/login', cookies: ['example.org'], ...more });
const installedOf = (id, more = {}) => ({ id, version: 1, name: id, unavailable: [], without: [], manifest: {
  id, home: 'https://example.org', hosts: ['example.org', 'www.example.org', '*.cdn.example.net'], auth: auth(), ...more } });
const INSTALLED = [installedOf('inst'), installedOf('keyed', { auth: { kind: 'key', unlocks: ['limits'], key: { setting: 'k', header: 'x-key', on: ['example.org'] } } }),
  { ...installedOf('stopped'), unavailable: [{ why: 'check', says: 'no' }] }, installedOf('one', { auth: auth({ page: 'https://www.example.org/elsewhere' }) })];

test('an installed source\'s sign-in is its manifest\'s, as this process read the package, by its id; a built-in source of the same id stands', () => {
  assert.deepEqual(signInOf(SOURCES, 'inst', INSTALLED), { page: 'https://www.example.org/login', cookies: ['example.org'], installed: true });
  assert.deepEqual(signInOf(SOURCES, 'one', INSTALLED), SOURCES[0].signIn, 'the registry\'s');
  for (const id of ['keyed', 'stopped', 'none', 'three', 'https://www.example.org/login', null]) assert.throws(() => signInOf(SOURCES, id, INSTALLED), /refused: no sign-in/, String(id));
});

test('an installed source\'s window opens its manifest\'s page once the packages are read; closing it, or signing out after its cookies are gone, tells its sources', async () => {
  const session = standSession([{ name: 'SES', domain: '.example.org' }, { name: 'id', domain: 'www.example.org' }, { name: 'SES', domain: '.one.test' }, { name: 'x', domain: 'example.com' }]);
  const { made, Win } = standWindows();
  const told = [];
  let reads = 0;
  const windows = signInWindows({ sources: SOURCES, session, BrowserWindow: Win, installed: async () => { reads++; return INSTALLED; },
    changed: (id) => told.push([id, session.jar.length]) });
  const call = windows.signIn('inst');
  assert.equal(made.length, 0, 'not before the packages are read');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(made.length, 1);
  assert.deepEqual(made[0].webContents.loaded, ['https://www.example.org/login']);
  assert.equal(made[0].title, 'www.example.org');
  assert.equal(made[0].options.webPreferences.session, session);
  made[0].close();
  await call;
  assert.deepEqual(told, [['inst', 4]], 'told once its window has closed');

  // A built-in source's goes as it went: at once, the packages not read, its sources not told.
  windows.signIn('one');
  assert.equal(made.length, 2);
  assert.deepEqual(made[1].webContents.loaded, [SOURCES[0].signIn.page]);
  made[1].close();

  // Signing out: its domains' cookies alone, then its sources told.
  assert.equal(await windows.signOut('inst'), 2);
  assert.deepEqual(session.jar.map((c) => `${c.name}@${c.domain}`), ['SES@.one.test', 'x@example.com']);
  assert.deepEqual(told, [['inst', 4], ['inst', 2]]);
  for (const id of ['keyed', 'stopped', 'three']) {
    await assert.rejects(windows.signIn(id), /refused/, id);
    await assert.rejects(windows.signOut(id), /refused/, id);
  }
  assert.equal(made.length, 2);
  assert.equal(session.jar.length, 2);
  assert.ok(reads >= 1);
});
