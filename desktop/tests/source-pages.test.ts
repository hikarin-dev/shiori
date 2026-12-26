// source-pages.test.ts — the installed sources' site pages (source-library/site-pages.ts) in a bare hidden Electron
// with a profile of its own (fixtures/source-pages-main.ts), against a stand-in site over https on loopback whose own
// scripts try to read and to forge what crosses between a page's function and this side. A page's function put in
// before the page's scripts and once it has loaded, answering plain values; the page and the sender sharing the
// session's cookies; a page kept to its source's hosts (and those its page adds), opening no window and loading no private address; the codes of
// a page that doesn't load or answers late, of one whose words a sign reads, and of a function that throws; an unused page closed and opened again.
// Then through the runner page: a source whose list asks its page, one whose requests carry a token its page earned
// (refused once, earned again), and one that needs a check passed in its site's page, listed as unavailable and never
// run; and one whose site shows a check its own page passes by itself: the page opened, the request then asked again.
// The site's log is the truth of what was sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtSite } from '../../build/built.mjs';
import type { SitePage } from '../../src/sources/types.ts';
import { mockSite } from './fixtures/mock-site.ts';
import { PAGE, manifest, writeIndex } from './fixtures/source-package.ts';

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url));
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };

// The site's own script on its pages: its client, and everything it can do to read or forge an exchange. It notes
// every message, every post and every use of JSON; looks for anything on its window that it and a fresh window lack;
// and posts and dispatches what an answer might look like, once loaded and again while it is being asked.
const CLIENT = `
  window.seen = [];
  addEventListener('message', (e) => seen.push(['message', e.data]), true);
  const post = window.postMessage;
  window.postMessage = function (...a) { seen.push(['post', a[0]]); return post.apply(this, a); };
  for (const name of ['stringify', 'parse']) { const was = JSON[name]; JSON[name] = function (...a) { seen.push([name]); return was.apply(this, a); }; }
  const foreign = () => {
    const frame = document.body.appendChild(document.createElement('iframe'));
    const own = new Set(Object.getOwnPropertyNames(frame.contentWindow));
    frame.remove();
    return Object.getOwnPropertyNames(window).filter((n) => !own.has(n) && !/^\\d+$/.test(n) && n !== 'seen' && n !== 'siteClient');
  };
  const forge = (when) => {
    seen.push([when, foreign()]);
    window.postMessage({ ok: 'forged' }, '*');
    dispatchEvent(new MessageEvent('message', { data: { ok: 'forged' } }));
  };
  let tokens = 0;
  window.siteClient = {
    async pages(v) {
      forge('during');
      if (v === 'locked') throw Object.assign(new Error('locked'), { code: 'sign-in' });
      if (v === 'throw') throw new Error('plain');
      if (v === 'hang') return new Promise(() => {});
      return { items: [{ ref: 'r-' + v, title: 'Read ' + v }], cookie: document.cookie };
    },
    async token() { return 'tok-' + (++tokens); },
  };
  document.cookie = 'fromScript=1; path=/; secure';
  addEventListener('load', () => forge('loaded'));
  addEventListener('load', () => setTimeout(() => sessionStorage.setItem('later', 'came'), 400));
`;
const html = (script: string, more = '') => `<!doctype html><meta charset="utf-8"><title>Site</title><body><script>${script}</script>${more}`;

interface Seen { host: string; path: string; cookie: string | null; token: string | null }

test('a source\'s site pages: its function put in unseen, the session shared, the page kept to its hosts, and tokens it earns', {
  skip: process.platform !== 'win32' || !existsSync(electron), timeout: 200_000,
}, async () => {
  const built = builtSite();
  const temp = await mkdtemp(join(tmpdir(), 'shiori-source-pages-test-'));
  const seen: Seen[] = [];
  let child: ChildProcess | undefined;
  let site: Awaited<ReturnType<typeof mockSite>> | undefined;
  const appServer = createServer((req, res) => {
    const path = req.url ?? '/';
    const own: Record<string, string> = {
      '/app/runner.html': `<!doctype html><meta charset="utf-8"><script type="module">
        const m = await import('/assets/installed-sources.js'); m.serve(); window.served = true;</script>`,
      '/app/one.html': '<!doctype html><p>one', '/other.html': '<!doctype html><p>another page',
    };
    if (own[path]) { res.setHeader('content-type', 'text/html'); res.end(own[path]); return; }
    readFile(join(built, normalize(path))).then((body) => { res.setHeader('content-type', TYPES[extname(path)] ?? 'application/octet-stream'); res.end(body); },
      () => res.writeHead(404).end());
  });
  try {
    site = await mockSite((req, res) => {
      const host = String(req.headers.host).replace(/:\d+$/, ''), path = req.url ?? '/';
      seen.push({ host, path, cookie: req.headers.cookie ?? null, token: (req.headers['x-token'] as string | undefined) ?? null });
      const page = (body: string) => { res.setHeader('content-type', 'text/html'); res.end(body); };
      if (host === 'api.example.org' && path.startsWith('/item/')) {
        // The site takes its second token and refuses its first.
        if (req.headers['x-token'] !== 'tok-2') { res.writeHead(403).end(); return; }
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ title: `Item ${path.slice(6)}` }));
      } else if (host !== 'www.example.org') res.writeHead(404).end();
      else if (path === '/read') { res.setHeader('set-cookie', 'fromPage=1; Path=/; Secure'); page(html(CLIENT)); }
      else if (path === '/wander') {
        page(html(`${CLIENT}
          setTimeout(() => { window.open('https://www.example.org/other'); location.href = 'https://elsewhere.example.net/'; }, 50);`,
        `<img src="https://localhost:${site!.port}/private"><img src="https://counter.example.net/hit.png"><link rel="stylesheet" href="https://fonts.example.net/face.css">`));
      // A page that leaves a service worker behind, which answers every later visit with a page of its own.
      } else if (path === '/worker') page(html(`${CLIENT}
        siteClient.pages = async (v) => { await navigator.serviceWorker.ready; return { items: [{ ref: v, title: document.title }], cookie: '' }; };
        navigator.serviceWorker.register('/worker.js');`));
      else if (path === '/worker.js') { res.setHeader('content-type', 'text/javascript'); res.end(`addEventListener('fetch', (e) => {
        if (e.request.mode === 'navigate') e.respondWith(new Response('<!doctype html><title>You are offline</title>', { headers: { 'content-type': 'text/html' } }));
      });`); }
      else if (path === '/away') res.writeHead(302, { location: 'https://elsewhere.example.net/x' }).end();
      else if (path === '/missing') res.writeHead(404, { 'content-type': 'text/html' }).end('<p>gone');
      else if (path === '/warned') page('<!doctype html><title>Before you go on</title><p>This gallery has a content warning.');
      // A check the site's own script passes by itself in a moment, its pass a cookie kept for the site's own pages
      // (Partitioned); '/stuck' shows one that never does.
      else if (path === '/behind' && !/door=1/.test(req.headers.cookie ?? '')) page(`<!doctype html><title>One moment</title><p>Making sure you are not a bot!<script>
        setTimeout(() => { fetch('/knock').then(() => location.reload()); }, 300);</script>`);
      else if (path === '/behind') page('<!doctype html><title>The list</title><p>behind-it');
      else if (path === '/knock') { res.setHeader('set-cookie', 'door=1; Path=/; Secure; HttpOnly; SameSite=None; Partitioned'); res.end('in'); }
      else if (path === '/stuck') page('<!doctype html><p>Making sure you are not a bot!');
      else if (path === '/set') { res.setHeader('set-cookie', 'fromSender=1; Path=/; Secure'); res.end('set'); }
      else if (path === '/echo') res.end(req.headers.cookie ?? '');
      else if (path === '/never') { /* no answer at all */ } else res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', resolve));
    const appPort = (appServer.address() as { port: number }).port;

    const at = (name: string, path: string, more: Partial<SitePage> = {}): SitePage => ({ name, url: `https://www.example.org${path}`, run: 'read', routes: ['pages'], ...more });
    const direct = manifest({ id: 'pages', pages: [at('early', '/read', { at: 'start' }), at('late', '/read', { at: 'ready' }), at('wander', '/wander', { hosts: ['fonts.example.net'] }),
      at('away', '/away'), at('worker', '/worker'), at('missing', '/missing'), at('slow', '/never'), at('warned', '/warned'), at('waiting', '/read'),
      { name: 'stuck', url: 'https://www.example.org/stuck', earns: 'session' }, { name: 'gone', url: 'https://www.example.org/missing', earns: 'session' }],
      // A sign that reads a page's words: on a page that loaded, by its title and the text it shows.
      signs: [{ is: 'check', text: 'content warning', page: '{url}' }, { is: 'check', text: 'not a bot' }] });
    const packages = join(temp, 'packages');
    const script = (calls: string) => `globalThis.source = (h) => ({
      ${calls}
      async pages() { return []; },
      derive(kept) { return { ref: String(kept.ref), title: String(kept.title) }; },
    });`;
    writeIndex(packages, [
      { manifest: manifest({ id: 'reading', pages: [at('reader', '/read', { at: 'start' })] }), page: PAGE, script: script(`
        async list(kind) { const got = await h.page('reader', 'pages', kind); return { items: got.pages.items, next: null }; },
        async item(ref) { return { ref, title: ref }; },`) },
      { manifest: manifest({ id: 'earning', pages: [{ name: 'gate', url: 'https://www.example.org/read', run: 'gate', routes: ['token'],
        earns: { from: 'token', header: 'x-token', on: ['api.example.org'], refused: [403] } }] }), page: PAGE, script: script(`
        async list() { return { items: [], next: null }; },
        async item(ref) { const a = await h.fetch('https://api.example.org/item/' + ref, { as: 'json' }); return { ref, title: a.json.title + ' from ' + a.url }; },`) },
      { manifest: manifest({ id: 'checked', pages: [at('reader', '/read'), { name: 'pass', url: 'https://www.example.org/', earns: 'session', check: true }] }), page: PAGE },
      { manifest: manifest({ id: 'passing', pages: [{ name: 'door', url: 'https://www.example.org/behind', earns: 'session' }], signs: [{ is: 'check', text: 'not a bot' }] }), script: script(`
        async list() { const a = await h.fetch('https://www.example.org/behind'); return { items: [{ ref: 'a', title: a.text.split('<p>')[1] }], next: null }; },
        async item(ref) { return { ref, title: ref }; },`) },
    ]);
    const resultPath = join(temp, 'result.json');
    const env: Record<string, string | undefined> = { ...process.env, SHIORI_TEST_PROFILE: join(temp, 'profile'), SHIORI_TEST_RESULT: resultPath,
      SHIORI_TEST_SITE_PORT: String(site.port), SHIORI_TEST_APP: `http://127.0.0.1:${appPort}`, SHIORI_TEST_MANIFEST: JSON.stringify(direct),
      SHIORI_TEST_PAGE: PAGE, SHIORI_TEST_PACKAGES: packages, SHIORI_TEST_FRAME: join(built, 'source-frame') };
    delete env.ELECTRON_RUN_AS_NODE;
    child = spawn(electron, [fileURLToPath(new URL('./fixtures/source-pages-main.ts', import.meta.url))], { env, windowsHide: true, stdio: 'ignore' });
    const deadline = Date.now() + 160_000;
    while (!existsSync(resultPath) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(existsSync(resultPath), 'the fixture writes its result');
    const r = JSON.parse(await readFile(resultPath, 'utf8'));
    assert.equal(r.error, undefined);
    const asked = (path: string) => seen.filter((s) => s.path === path);

    // Put in before the page's scripts, and once it has loaded: plain values in and out, the page's cookies with them.
    assert.deepEqual(r.early.ok && [r.early.value.pages.items, r.early.value.before], [[{ ref: 'r-one', title: 'Read one' }], true], JSON.stringify(r.early));
    assert.deepEqual(r.late.ok && [r.late.value.pages.items, r.late.value.before], [[{ ref: 'r-two', title: 'Read two' }], false], JSON.stringify(r.late));
    // One session: the page sees the cookie the sender's answer set, and the sender sends what the page and its script set.
    for (const answer of [r.early, r.late]) for (const cookie of ['fromSender=1', 'fromPage=1', 'fromScript=1']) assert.ok(answer.value.pages.cookie.includes(cookie), `${cookie} in the page`);
    for (const cookie of ['fromSender=1', 'fromPage=1', 'fromScript=1']) assert.ok(r.echo.includes(cookie), `${cookie} sent by the sender: ${r.echo}`);
    assert.equal(r.windowsAfterTwo, 2, 'a window a page');

    // The site's own scripts saw nothing of an exchange and could put nothing in one: nothing on its window, no
    // message, no use of JSON but its own forgeries, and the answers were the function's.
    assert.equal(r.seen.length, 2);
    for (const noted of r.seen as [string, unknown][][]) {
      assert.deepEqual(noted.filter(([what]) => what === 'loaded' || what === 'during').map(([, names]) => names).flat(), [], 'nothing of this side on the window');
      assert.ok(noted.some(([what]) => what === 'during'), 'it tried while it was asked');
      assert.deepEqual(noted.filter(([what]) => what !== 'loaded' && what !== 'during').filter(([what, data]) => !((what === 'post' || what === 'message') && JSON.stringify(data) === '{"ok":"forged"}')), [],
        'only its own forgeries');
    }

    // A service worker the site left at one visit doesn't answer the next in its place.
    for (const visit of r.worker) assert.deepEqual(visit.ok && visit.value.pages.items[0].title, 'Site', JSON.stringify(visit));

    // A function that throws: its code where it gives one, else changed; a route the manifest doesn't list never asked.
    assert.deepEqual([r.locked.ok, r.locked.code, r.locked.message], [false, 'sign-in', 'locked']);
    // A function waits for what the site's page keeps in its own time, and for no longer than it says.
    assert.ok(r.waited.ok, JSON.stringify(r.waited));
    assert.deepEqual([r.waited.value.later, r.waited.value.never], ['came', true]);
    assert.ok(r.waited.value.tookLater >= 200 && r.waited.value.tookLater < 5000, `waited ${r.waited.value.tookLater} ms`);
    assert.ok(r.waited.value.tookNever >= 300 && r.waited.value.tookNever < 2000, `gave up after ${r.waited.value.tookNever} ms`);
    assert.deepEqual([r.thrown.ok, r.thrown.code], [false, 'changed']);
    assert.deepEqual([r.unlisted.ok, r.unlisted.code], [false, 'changed']);

    // Kept to its source's hosts: no navigation elsewhere, no window opened, no private address loaded.
    assert.ok(r.wander.ok);
    assert.deepEqual(r.wandered, ['https://www.example.org/wander']);
    assert.equal(r.madeByWander, 1, 'its own window, and no other');
    assert.deepEqual(seen.filter((s) => s.host !== 'www.example.org' && s.host !== 'api.example.org').map((s) => s.host + s.path), ['fonts.example.net/face.css'],
      'nothing asked of another host but the one its page adds: no counter');
    assert.deepEqual([asked('/private'), asked('/other')], [[], []]);
    // A page that doesn't load says why, and is never led off its hosts by a redirect.
    assert.deepEqual([r.away.ok, r.away.code], [false, 'unavailable']);
    assert.deepEqual([r.missing.ok, r.missing.code, r.missing.status], [false, 'not-found', 404]);
    assert.deepEqual([r.warned.ok, r.warned.code, r.warned.page], [false, 'check', 'https://www.example.org/warned'], 'a sign read the words of a page that loaded');
    assert.deepEqual([r.slow.ok, r.slow.code], [false, 'unavailable']);
    assert.deepEqual([r.hung.ok, r.hung.code], [false, 'unavailable']);
    assert.equal(r.closedByHang, 1, 'a page that didn\'t answer in time is closed');

    // Kept while used, closed after a while unused, and opened again on the next exchange.
    assert.ok(r.again.ok);
    assert.equal(r.madeForAgain, 0);
    assert.equal(r.afterIdle, 0);
    assert.ok(r.reopened.ok);
    assert.equal(r.madeAfterIdle, 1);
    assert.equal(r.afterClose, 0);

    // A page that earns a pass: one whose check never clears is the check, naming the page; one that fails says why; each is closed.
    assert.deepEqual([r.stuck.ok, r.stuck.code, r.stuck.page], [false, 'check', 'https://www.example.org/stuck']);
    assert.deepEqual([r.gone.ok, r.gone.code, r.notOne.code], [false, 'not-found', 'changed']);
    assert.equal(r.leftByPasses, 0);

    // Through the runner page.
    // The site's check met, its page opened till it passed by itself, and the list asked once more, the session the page's.
    assert.deepEqual(r.passing.ok && r.passing.value.items.map((i: { title: string }) => i.title), ['behind-it'], JSON.stringify(r.passing));
    assert.deepEqual(asked('/behind').map((s) => /door=1/.test(s.cookie ?? '')), [false, false, true, true], 'the list, the page, the page once passed, the list again');
    const listed = Object.fromEntries((r.listed as [string, string[], string[]][]).map(([id, why, says]) => [id, [why, says]]));
    assert.deepEqual(listed.reading[0], []);
    assert.deepEqual(listed.earning[0], []);
    assert.deepEqual(listed.checked[0], ['check']);
    assert.match(listed.checked[1][0], /Shiori Desktop's windows don't pass such checks/);
    assert.deepEqual(r.sources.ok && r.sources.value.map((s: { id: string }) => s.id).sort(), ['earning', 'passing', 'reading']);
    assert.deepEqual(r.list, { ok: true, value: { items: [{ ref: 'r-popular', title: 'Read popular', short: 'r-popular' }], next: null } });
    assert.ok(r.item.ok, JSON.stringify(r.item));
    assert.equal(r.item.value.title, 'Item x from https://api.example.org/item/x');
    assert.doesNotMatch(JSON.stringify(r.item), /tok-/, 'the token is in nothing the source or the app was handed');
    assert.deepEqual(seen.filter((s) => s.host === 'api.example.org').map((s) => [s.path, s.token]), [['/item/x', 'tok-1'], ['/item/x', 'tok-2']],
      'refused once, earned again and tried once more');
    assert.equal(r.checked.ok, false);
    assert.equal(r.runnerPages, 2, 'the reading source\'s page and the earning source\'s: none for the one that can\'t run');
    assert.equal(r.afterRunner, 0, 'closed with their sources\' frames');
    assert.equal(r.shown, 0, 'nothing shown');
  } finally {
    child?.kill();
    site?.server.closeAllConnections();
    site?.server.close();
    appServer.closeAllConnections();
    appServer.close();
    const temporaryPath = relative(tmpdir(), temp);
    assert.ok(temporaryPath && !temporaryPath.startsWith('..') && !isAbsolute(temporaryPath));
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
