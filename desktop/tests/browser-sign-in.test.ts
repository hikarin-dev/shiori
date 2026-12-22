// browser-sign-in.test.ts — signing in to a source's site in a browser's own window (source-library/browser-sign-in.ts):
// which browser is taken; what the profile's cookies say of the sign-in; and the whole of it in the Chrome or Edge
// installed here (headless), over a made-up site on this machine: a forum that signs in and a home that takes the
// sign-in over only once it is visited; the window closed first; and the profile gone after each.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserSignIn, installedBrowser, signedIn } from '../source-library/browser-sign-in.ts';

test('the browser: Chrome wherever it is installed, else Edge, else none', () => {
  const env = { PROGRAMFILES: 'C:\\P', 'PROGRAMFILES(X86)': 'C:\\X', LOCALAPPDATA: 'C:\\L' };
  const chrome = 'C:\\L\\Google\\Chrome\\Application\\chrome.exe', edge = 'C:\\X\\Microsoft\\Edge\\Application\\msedge.exe';
  const among = (...paths: string[]) => installedBrowser(env, 'win32', (path) => paths.includes(path));
  assert.deepEqual(among(edge, chrome), { name: 'Google Chrome', path: chrome });
  assert.deepEqual(among(edge), { name: 'Microsoft Edge', path: edge });
  assert.equal(among(), null);
  assert.equal(installedBrowser({}, 'aix', () => true), null);
});

test('the sign-in is there once every cookie named is on its domains, with a value someone signed in has', () => {
  const cookie = (name: string, value: string, domain: string) => ({ name, value, domain });
  const names = ['member', 'pass'], domains = ['home.test'];
  const read = (...cookies: { name: string; value: string; domain: string }[]) => signedIn(cookies, names, domains);
  assert.deepEqual(read(), { values: null, elsewhere: false });
  assert.deepEqual(read(cookie('member', '0', '.forum.test'), cookie('pass', '0', '.forum.test')), { values: null, elsewhere: false }, 'a visitor\'s');
  assert.deepEqual(read(cookie('member', '4821', '.forum.test'), cookie('other', 'x', '.home.test')), { values: null, elsewhere: true });
  assert.deepEqual(read(cookie('member', '4821', '.home.test')), { values: null, elsewhere: false });
  assert.deepEqual(read(cookie('member', '4821', '.home.test'), cookie('pass', 'p', 'www.home.test'), cookie('pass', 'q', 'nothome.test')), { values: { member: '4821', pass: 'p' }, elsewhere: true });
});

const browser = installedBrowser();
const dir = mkdtempSync(join(tmpdir(), 'shiori-browser-sign-in-')), profiles = join(dir, 'profiles');
let server: Server, port = 0;
const asked: string[] = [];
before(async () => {
  // The forum gives a visitor empty cookies, and the page there signs in by itself (standing in for the person), but in
  // a browser that says it is driven by a program, which this one isn't; home
  // gives its own cookies only to one who comes after that.
  server = createServer((req, res) => {
    const at = `${req.headers.host!.split(':')[0]}${req.url}`;
    if (!at.endsWith('/favicon.ico')) asked.push(at);
    const page = (cookies: string[], body: string) => { res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': cookies }); res.end(body); };
    if (at === 'forum.test/login') page(['member=0', 'pass=0'], `<script>if (!navigator.webdriver) setTimeout(() => { location = '/in'; }, 300)</script>`);
    else if (at === 'forum.test/in') page(['member=4821; domain=forum.test', 'pass=made-up; domain=forum.test'], 'in');
    else if (at === 'home.test/') page(asked.includes('forum.test/in') ? ['member=4821; domain=home.test', 'pass=made-up; domain=home.test', 'more=m; domain=home.test'] : [], 'home');
    else page([], 'nothing');
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  port = (server.address() as AddressInfo).port;
});
after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const open = (page: string) => browserSignIn({ browser: browser!, dir: profiles, page: `http://${page}`.replace('.test', `.test:${port}`), home: `http://home.test:${port}/`, domains: ['home.test'],
  names: ['member', 'pass', 'more'], every: 100, args: ['--headless=new', '--host-resolver-rules=MAP *.test 127.0.0.1'] });

test('in a browser\'s own window: signed in on the site\'s page, its home opened once, the cookies named handed over, and its profile deleted', async (t) => {
  if (!browser) return t.skip('no Chrome or Edge here');
  mkdirSync(join(profiles, 'profile-left'), { recursive: true });
  writeFileSync(join(profiles, 'profile-left', 'x'), 'left by an app that ended');
  assert.deepEqual(await open('forum.test/login').done, { member: '4821', pass: 'made-up', more: 'm' });
  assert.deepEqual(asked, ['forum.test/login', 'forum.test/in', 'home.test/']);
  assert.deepEqual(readdirSync(profiles), []);
});

test('closed before anyone signed in, as it opens or later: nothing handed over, and its profile deleted', async (t) => {
  if (!browser) return t.skip('no Chrome or Edge here');
  const early = open('forum.test/nothing'), late = open('forum.test/nothing');
  early.close();
  const from = asked.length;
  while (!asked.slice(from).includes('forum.test/nothing')) await new Promise((resolve) => { setTimeout(resolve, 50); });
  late.close();
  assert.deepEqual(await Promise.all([early.done, late.done]), [null, null]);
  assert.deepEqual(readdirSync(profiles), []);
});

test('a browser that can\'t be started: said, so another way is offered', async () => {
  await assert.rejects(browserSignIn({ browser: { name: 'None', path: join(dir, 'none.exe') }, dir: profiles, page: 'https://home.test/', home: 'https://home.test/', domains: ['home.test'], names: ['a'] }).done);
});
