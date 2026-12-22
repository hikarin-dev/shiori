// source-sign-in.test.mjs — a built-in source's sign-in (source-sign-in.js): the page and cookies are the registry's,
// asked for by a source's id only; the window goes only to https addresses, opens what would be a new window in itself,
// shows the page's host, is one a source and answers its call as it closes; signing out removes that source's cookies
// and no other's; only an app window may ask. An installed source's: its manifest's page and cookies as the main
// process read the package, its sources told once its window closes or it is signed out. Stand-in sources, a stand-in
// window and session (no Electron).
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { BY_HAND, PASTED, browserAgent, cookieAddress, cookieOf, hostOf, keepPasted, navigable, pastedRestorer, prepareSession, signInHandlers, signInOf, signInWindows } from '../source-sign-in.js';
import { sourceRegistry } from '../server/shared.js';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sessionNotes, storedSignIn } from '../source-library/sessions.ts';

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
    // (As Electron keeps one set for a domain: its domain with a leading dot, in place of one of the same name there.)
    set: async ({ url: _url, domain, ...rest }) => {
      const kept = { ...rest, domain: `.${domain}` };
      s.jar = [...s.jar.filter((c) => !(c.name === kept.name && c.domain === kept.domain)), kept];
    },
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
      contents.loadFile = async (file, o) => { contents.loaded.push([file, o]); };
      contents.mainFrame = { main: true };
      contents.handlers = new Map();
      contents.ipc = { handle: (channel, handler) => { contents.handlers.set(channel, handler); }, on: (channel, handler) => { contents.handlers.set(channel, handler); } };
      contents.sent = [];
      contents.send = (channel) => { contents.sent.push(channel); };
      contents.getURL = () => contents.at;
      contents.setWindowOpenHandler = (h) => { contents.opener = h; };
      this.webContents = contents;
      made.push(this);
    }
    removeMenu() { this.menuRemoved = true; }
    setContentSize(width, height) { this.size = [width, height]; }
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
  const windows = { signIn: async (id) => { signInOf(SOURCES, id); asked.push(['in', id]); }, signOut: async (id) => { signInOf(SOURCES, id); asked.push(['out', id]); },
    passCheck: async (id, address) => { asked.push(['pass', id, address]); } };
  const handlers = signInHandlers({ fromApp: (event) => event.app, windows: () => windows });
  await handlers.signIn({ app: true }, 'one');
  await handlers.signOut({ app: true }, 'two');
  await handlers.passCheck({ app: true }, 'one', 'https://one.test/age');
  await assert.rejects(handlers.passCheck({ app: false }, 'one', 'https://one.test/age'), /not available/);
  await assert.rejects(handlers.signIn({ app: false }, 'one'), /not available/);
  await assert.rejects(handlers.signOut({ app: false }, 'one'), /not available/);
  await assert.rejects(handlers.signIn({ app: true }, 'none'), /refused/);
  await assert.rejects(handlers.signIn({ app: true }, 'https://login.one.test/'), /refused/);
  assert.deepEqual(asked, [['in', 'one'], ['out', 'two'], ['pass', 'one', 'https://one.test/age']]);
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

test('a page a site shows a person first is shown on the installed source\'s own hosts alone, one window a source; closing it tells its sources', async () => {
  const session = standSession([]);
  const { made, Win } = standWindows();
  const told = [];
  const windows = signInWindows({ sources: SOURCES, session, BrowserWindow: Win, installed: async () => INSTALLED, changed: (id) => told.push(id) });
  for (const [id, page] of [['inst', 'https://elsewhere.test/'], ['inst', 'http://example.org/'], ['inst', 'nothing'], ['stopped', 'https://example.org/'], ['three', 'https://example.org/']]) {
    await assert.rejects(windows.passCheck(id, page), /refused: no page of/, `${id} ${page}`);
  }
  const call = windows.passCheck('inst', 'https://example.org/age?next=1');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual([made.length, made[0].webContents.loaded, made[0].options.webPreferences.session === session], [1, ['https://example.org/age?next=1'], true]);
  windows.passCheck('inst', 'https://example.org/');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(made.length, 1, 'its window comes forward');
  made[0].close();
  await call;
  assert.deepEqual(told, ['inst']);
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

test('an installed source\'s window notes the cookies that carry its session, by name: set or changed there, and meant to outlast the visit; signed in while they\'re there, whatever its site names; forgotten on signing out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shiori-source-sessions-'));
  const days = (n) => Date.now() / 1000 + n * 86_400;
  try {
    // (Made-up values: no test holds a real one.) A visitor's cookies before the window opens: one the site gives anyone
    // and changes as they sign in, one it leaves be, and another site's.
    const session = standSession([{ name: 'sid', domain: 'www.example.org', value: 'visitor-0', expirationDate: days(90) },
      { name: 'visit', domain: 'www.example.org', value: 'v-1', expirationDate: days(30) }, { name: 'x', domain: 'example.com' }]);
    const { made, Win } = standWindows();
    const sessions = sessionNotes(join(dir, 'source-sessions'));
    const windows = signInWindows({ sources: SOURCES, session, BrowserWindow: Win, installed: async () => INSTALLED, sessions });
    const stored = (id = 'inst') => storedSignIn({ id, manifest: INSTALLED.find((p) => p.id === id).manifest, keys: join(dir, 'keys'), pasted: join(dir, 'pasted'), notes: sessions, session });
    const inWindow = async (does, id = 'inst') => {
      const call = windows.signIn(id);
      await new Promise((resolve) => setTimeout(resolve, 0));
      does();
      made.at(-1).close();
      await call;
    };
    assert.equal(await stored(), false, 'never signed in');
    // What the site does in the window: its session cookie's value changed, a member's cookie set, an advert's counter
    // set for ten minutes, and a cookie on a domain not its sign-in's.
    await inWindow(() => {
      session.jar.find((c) => c.name === 'sid').value = 'member-1';
      session.jar.push({ name: 'member', domain: '.example.org', path: '/', secure: true, value: 'm-1', expirationDate: days(30) },
        { name: 'counter', domain: 'www.example.org', path: '/', value: '1', expirationDate: Date.now() / 1000 + 600 }, { name: 'ad', domain: 'ads.example.com', path: '/' });
    });
    assert.deepEqual(sessions.names('inst'), [{ domain: 'www.example.org', name: 'sid' }, { domain: '.example.org', name: 'member' }],
      'by name alone: the one whose value changed and the one set, not the visitor\'s left be, a cookie gone within the day, nor another site\'s');
    assert.equal(readFileSync(join(dir, 'source-sessions', 'inst.json'), 'utf8').match(/visitor-0|member-1|m-1/), null, 'no value is written');
    assert.equal(await stored(), true);
    session.jar = session.jar.filter((c) => c.name !== 'counter');
    assert.equal(await stored(), true, 'still signed in once the advert\'s counter is gone');
    // Opened and closed with no sign-in (another counter set, nothing else changed): the note stands.
    await inWindow(() => session.jar.push({ name: 'counter', domain: 'www.example.org', path: '/', value: '2', expirationDate: Date.now() / 1000 + 600 }));
    assert.deepEqual(sessions.names('inst').map((c) => c.name), ['sid', 'member']);
    session.jar.find((c) => c.name === 'member').expirationDate = Date.now() / 1000 - 1;
    assert.equal(await stored(), false, 'expired');
    session.jar = session.jar.filter((c) => c.name !== 'member');
    assert.equal(await stored(), false, 'gone');
    await windows.signOut('inst');
    assert.deepEqual(sessions.names('inst'), [], 'forgotten');
    // A built-in source's window notes nothing; a key's or pasted cookies' sign-in is known by what is kept.
    windows.signIn('one');
    made.at(-1).close();
    assert.deepEqual(sessions.names('one'), []);
    assert.equal(await stored('keyed'), false, 'no key entered');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('where the manifest names the cookies that carry its sign-in (holds), the window notes those alone, set or changed there, however long they last', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shiori-source-sessions-'));
  const named = installedOf('named', { auth: auth({ holds: ['sid'] }) });
  try {
    assert.deepEqual(signInOf(SOURCES, 'named', [named]), { page: 'https://www.example.org/login', cookies: ['example.org'], holds: ['sid'], installed: true });
    const session = standSession([{ name: 'sid', domain: 'www.example.org', value: 'visitor-0' }]);
    const { made, Win } = standWindows();
    const sessions = sessionNotes(join(dir, 'source-sessions'));
    const windows = signInWindows({ sources: SOURCES, session, BrowserWindow: Win, installed: async () => [named], sessions });
    const inWindow = async (does) => {
      const call = windows.signIn('named');
      await new Promise((resolve) => setTimeout(resolve, 0));
      does();
      made.at(-1).close();
      await call;
    };
    // Something else set, the named one as it was: nothing noted.
    await inWindow(() => session.jar.push({ name: 'member', domain: '.example.org', path: '/', value: 'm-1', expirationDate: Date.now() / 1000 + 86_400 * 30 }));
    assert.deepEqual(sessions.names('named'), []);
    // Its value changed as the person signs in, for an hour: noted, and nothing else.
    await inWindow(() => Object.assign(session.jar.find((c) => c.name === 'sid'), { value: 'member-1', expirationDate: Date.now() / 1000 + 3600 }));
    assert.deepEqual(sessions.names('named'), [{ domain: 'www.example.org', name: 'sid' }]);
    assert.equal(await storedSignIn({ id: 'named', manifest: named.manifest, keys: join(dir, 'keys'), pasted: join(dir, 'pasted'), notes: sessions, session }), true);
    // A site that ties the sign-in to the visitor's cookie on its own side, the cookie left as it was: told by the
    // window ending past the sign-in page, on the sign-in's domains.
    const endingAt = async (...urls) => {
      sessions.forget('named');
      await inWindow(() => { for (const url of urls) { made.at(-1).webContents.at = url; made.at(-1).webContents.emit('did-navigate'); } });
      return sessions.names('named').map((c) => c.name);
    };
    assert.deepEqual(await endingAt('https://www.example.org/login', 'https://www.example.org/'), ['sid'], 'signed in: the site went on from its sign-in page');
    assert.deepEqual(await endingAt('https://www.example.org/login?failed=1'), [], 'still on the sign-in page');
    assert.deepEqual(await endingAt('https://www.example.org/', 'https://www.example.org/login/'), [], 'back on the sign-in page');
    assert.deepEqual(await endingAt('https://ads.example.com/'), [], 'on another site');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// An installed source whose sign-in is by pasting its site's cookies: two names, two domains of its own.
const PASTING = installedOf('pasted', { auth: { kind: 'cookies', unlocks: ['all'], cookies: ['example.org', 'cdn.example.net'], asks: ['member', 'pass'] } });
// (Made-up values: no test holds a real one.)
const VALUES = { member: '4821', pass: 'made-up-pass-0123' };
// Where pasted cookies are kept, as keys.ts pastedCookies keeps them: here in memory, and refusing where it can't encrypt.
function standStore(encrypts = true) {
  const kept = new Map();
  return { kept, get: async (id) => kept.get(id), set: async (id, values) => { if (!encrypts) throw new Error('this system can\'t encrypt them, so they aren\'t kept'); kept.set(id, { ...values }); },
    forget: (id) => kept.delete(id) };
}

test('a sign-in by pasting: the cookies it names kept where keys are, and set for each of its domains as the site sets its own, ending with the session; or none kept', async () => {
  assert.deepEqual(signInOf(SOURCES, 'pasted', [PASTING]), { asks: ['member', 'pass'], cookies: ['example.org', 'cdn.example.net'], installed: true });
  const signIn = signInOf(SOURCES, 'pasted', [PASTING]);
  const session = standSession([{ name: 'visit', domain: 'www.example.org' }, { name: 'member', domain: '.example.org', value: 'old' }]);
  const store = standStore();

  // Every name needs a value a cookie can hold, and the system must encrypt: else nothing is kept, and no value is said.
  for (const [values, says] of [[{ member: '4821' }, /^pass: not a cookie's value$/], [{ ...VALUES, pass: 'a;b' }, /^pass:/],
    [{ ...VALUES, member: ' ' }, /^member:/], [null, /^member, pass:/]]) {
    const out = await keepPasted({ session, store, id: 'pasted', signIn, values });
    assert.equal(out.kept, false);
    assert.match(out.says, says);
  }
  assert.deepEqual(await keepPasted({ session, store: standStore(false), id: 'pasted', signIn, values: VALUES }),
    { kept: false, says: 'this system can\'t encrypt them, so they aren\'t kept' });
  assert.equal((await keepPasted({ session, store: undefined, id: 'pasted', signIn, values: VALUES })).kept, false);
  assert.equal(session.jar.length, 2, 'nothing set');
  assert.equal(store.kept.size, 0, 'nothing kept');

  // Kept, trimmed; set on each domain and its subdomains, https only, unseen by the site's scripts, with no expiry (so
  // the session's own store never holds them); the value pasted before replaced, the visitor's cookie left.
  assert.deepEqual(await keepPasted({ session, store, id: 'pasted', signIn, values: { member: ` ${VALUES.member}\n`, pass: VALUES.pass } }), { kept: true });
  assert.deepEqual(store.kept.get('pasted'), VALUES);
  assert.deepEqual(session.jar.map((c) => [c.name, c.domain, c.value, c.secure, c.httpOnly ?? null, c.expirationDate ?? null, c.path]), [
    ['visit', 'www.example.org', undefined, true, null, null, '/'],
    ['member', '.example.org', VALUES.member, true, true, null, '/'],
    ['pass', '.example.org', VALUES.pass, true, true, null, '/'],
    ['member', '.cdn.example.net', VALUES.member, true, true, null, '/'],
    ['pass', '.cdn.example.net', VALUES.pass, true, true, null, '/'],
  ]);
});

test('what was pasted is put back on the session as the host starts: once a source, for one that runs here and whose sign-in is by pasting', async () => {
  const session = standSession();
  const store = standStore();
  await store.set('pasted', VALUES);
  await store.set('stopped', VALUES);
  await store.set('inst', VALUES);
  const stopped = { ...installedOf('stopped', PASTING.manifest), unavailable: [{ why: 'check', says: 'no' }] };
  const restore = pastedRestorer({ session, store });
  const list = [...INSTALLED, PASTING, stopped];
  assert.equal(await restore(list), list, 'the list handed on');
  assert.deepEqual(session.jar.map((c) => `${c.name}=${c.value}@${c.domain}`), ['member=4821@.example.org', 'pass=made-up-pass-0123@.example.org',
    'member=4821@.cdn.example.net', 'pass=made-up-pass-0123@.cdn.example.net']);
  session.jar = [];
  await restore(list);
  assert.deepEqual(session.jar, [], 'once');
  // One with nothing kept, or not all it asks, is left signed out.
  const partly = standStore();
  await partly.set('pasted', { member: '4821' });
  await pastedRestorer({ session, store: partly })([PASTING]);
  await pastedRestorer({ session, store: standStore() })([PASTING]);
  assert.deepEqual(session.jar, []);
});

test('the window its cookies are pasted in: the app\'s own page, no session of the site\'s, taking what is pasted once; closing it tells its sources, signing out clears them and forgets them', async () => {
  const session = standSession();
  const { made, Win } = standWindows();
  const told = [];
  const store = standStore();
  const windows = signInWindows({ sources: SOURCES, session, BrowserWindow: Win, installed: async () => [...INSTALLED, PASTING], changed: (id) => told.push(id), pasted: store });
  const call = windows.signIn('pasted');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(made.length, 1);
  const [win] = made;
  const prefs = win.options.webPreferences;
  assert.equal(prefs.session, undefined, 'not the sources\' session: the page goes nowhere');
  assert.deepEqual([prefs.sandbox, prefs.contextIsolation, prefs.nodeIntegration, prefs.devTools], [true, true, false, false]);
  assert.match(prefs.preload, /[\\/]desktop[\\/]source-paste-preload\.cjs$/);
  assert.equal(win.title, 'example.org');
  assert.ok(win.menuRemoved);
  const [[file, { query }]] = win.webContents.loaded;
  assert.match(file, /[\\/]desktop[\\/]source-paste\.html$/);
  assert.deepEqual(query, { names: 'member pass', site: 'example.org' });
  // It goes nowhere and opens nothing.
  const leaving = { prevented: false, preventDefault() { this.prevented = true; } };
  win.webContents.emit('will-navigate', leaving, 'https://example.org/');
  assert.ok(leaving.prevented);
  assert.deepEqual(win.webContents.opener({ url: 'https://example.org/' }), { action: 'deny' });

  // What it hands over: from its own page alone, once.
  const paste = win.webContents.handlers.get(PASTED);
  assert.deepEqual(await paste({ senderFrame: { main: false } }, VALUES), { kept: false, says: 'not available' });
  assert.equal(session.jar.length, 0);
  assert.equal((await paste({ senderFrame: win.webContents.mainFrame }, { member: VALUES.member })).kept, false, 'one left empty: nothing kept, and it may be pasted again');
  assert.deepEqual(await paste({ senderFrame: win.webContents.mainFrame }, VALUES), { kept: true });
  assert.deepEqual(session.jar.map((c) => `${c.name}@${c.domain}`), ['member@.example.org', 'pass@.example.org', 'member@.cdn.example.net', 'pass@.cdn.example.net']);
  assert.deepEqual(await paste({ senderFrame: win.webContents.mainFrame }, { member: 'other', pass: 'other' }), { kept: false, says: 'not available' });
  assert.deepEqual(store.kept.get('pasted'), VALUES);

  // One window a source, answering as it closes, its sources told; signing out clears its domains' cookies and
  // forgets what was pasted.
  windows.signIn('pasted');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(made.length, 1);
  win.close();
  await call;
  assert.deepEqual(told, ['pasted']);
  assert.equal(await windows.signOut('pasted'), 4);
  assert.deepEqual(session.jar, []);
  assert.equal(store.kept.has('pasted'), false);
  assert.deepEqual(told, ['pasted', 'pasted']);
});

test('a cookie sign-in whose source names its page: opened in the browser\'s own window, its cookies kept as pasted ones are; closing either window ends it; pasting instead, or where the browser fails', async () => {
  const THROUGH = installedOf('through', { auth: { ...PASTING.manifest.auth, page: 'https://login.example.org/in' } });
  const signIn = async ({ encrypts = true, browser = true } = {}) => {
    const session = standSession(), store = standStore(encrypts), { made, Win } = standWindows(), opened = [];
    const open = (o) => { const at = { o, closed: false }; opened.push(at); return { done: new Promise((resolve, reject) => { Object.assign(at, { resolve, reject }); }), close: () => { at.closed = true; at.resolve(null); } }; };
    const windows = signInWindows({ sources: SOURCES, session, BrowserWindow: Win, installed: async () => [PASTING, THROUGH], pasted: store, browser: browser ? { name: 'Google Chrome', open } : null });
    let ended = false;
    const call = windows.signIn('through').then(() => { ended = true; });
    await settle();
    return { session, store, win: made[0], opened, call, ended: () => ended, windows, made };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  // Signed in there: kept, set, and both windows closed.
  const a = await signIn();
  assert.deepEqual(a.opened.map((x) => x.o), [{ page: 'https://login.example.org/in', home: 'https://example.org', domains: ['example.org', 'cdn.example.net'], names: ['member', 'pass'] }]);
  assert.deepEqual(a.win.webContents.loaded[0][1].query, { names: 'member pass', site: 'example.org', browser: 'Google Chrome' });
  a.opened[0].resolve(VALUES);
  await a.call;
  assert.deepEqual([a.win.destroyed, a.store.kept.get('through'), a.session.jar.length], [true, VALUES, 4]);

  // Either window closed: over, with nothing kept.
  const b = await signIn();
  b.opened[0].resolve(null);
  await b.call;
  assert.deepEqual([b.win.destroyed, b.store.kept.size], [true, 0]);
  const c = await signIn();
  c.win.close();
  await c.call;
  assert.deepEqual([c.opened[0].closed, c.store.kept.size], [true, 0]);

  // Pasting instead: the window grows for its fields, and stays when the browser's closes.
  const d = await signIn();
  d.win.webContents.handlers.get(BY_HAND)();
  assert.deepEqual(d.win.size, [460, 326]);
  d.opened[0].resolve(null);
  await settle();
  assert.equal(d.win.destroyed, false);
  assert.deepEqual(await d.win.webContents.handlers.get(PASTED)({ senderFrame: d.win.webContents.mainFrame }, VALUES), { kept: true });

  // The browser failing, or the cookies not kept: the fields are asked for.
  const e = await signIn();
  e.opened[0].reject(new Error('gone'));
  const f = await signIn({ encrypts: false });
  f.opened[0].resolve(VALUES);
  await settle();
  assert.deepEqual([e, f].map((x) => [x.win.destroyed, x.win.webContents.sent]), [[false, [BY_HAND]], [false, [BY_HAND]]]);

  // With no browser installed, or no page named: the fields at once.
  const g = await signIn({ browser: false });
  assert.deepEqual(g.win.webContents.loaded[0][1].query, { names: 'member pass', site: 'example.org' });
  a.windows.signIn('pasted');
  await settle();
  assert.deepEqual([a.opened.length, a.made[1].webContents.loaded[0][1].query.browser], [1, undefined]);
});
