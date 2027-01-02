// shell.browser.mjs — the one page (index.html) in Chrome, from the built site: it draws the addresses
// it answers, sends the others on to the file that does, takes an address over from 404.html on a
// host that knows no clean addresses, and breaks nothing of its own policy on the way. And with the
// service worker installed: every address opens with the server gone, and a hard reload of a clean
// address the host doesn't know comes back through the worker.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startServer, chromePath, launch, until } from './harness.mjs';
import { builtSite } from '../../../build/built.mjs';
import { MOVED } from '../../js/pages.js';
// The files the worker keeps, from the list the build wrote (asking for the built site throws, saying
// so, when there is none or a source changed since: npm run build).
const { SHELL } = await import(pathToFileURL(join(builtSite(), 'shell-files.js')).href);

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

// A page in a profile of its own (nothing installed, nothing stored), recording what goes wrong in
// `page.problems`: uncaught errors, console errors, and anything the page's policy refused.
// `answers`: the file a clean address is answered with instead of what the test server gives —
// '404.html', as a host that knows no clean addresses does; 'index.html', as one that answers every
// address with the one page (`page.answered` counts those answers). `site`: the server the page is
// for, when not the one every test shares.
async function fresh(t, { answers = null, site = origin } = {}) {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return null; }
  const context = await browser.createBrowserContext();
  t.after(() => context.close());
  const page = await context.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(`uncaught: ${e?.message || e}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    if (answers === '404.html' && /status of 404/.test(msg.text())) return;   // the host's answer, as asked for
    page.problems.push(`console: ${msg.text()}`);
  });
  await page.evaluateOnNewDocument(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.error(`policy: ${e.violatedDirective} refused ${e.blockedURI}`));
  });
  const body = answers && await readFile(join(builtSite(), answers));
  page.answered = 0;
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = request.url();
    if (answers && request.isNavigationRequest() && /^\/[a-z]+$/.test(new URL(url).pathname)) {
      page.answered++;
      request.respond({ status: answers === '404.html' ? 404 : 200, contentType: 'text/html', body });
    } else if (url.startsWith(site) || url.startsWith('data:') || url.startsWith('blob:')) request.continue();
    else request.abort();
  });
  return page;
}

// Drawn: the button section's shapes (src/routes/specimens/button.tsx), each with its specimens.
const drawn = () => document.title === 'Shiori — Components' && document.querySelectorAll('[data-section="button"] [data-shape]').length;
const address = () => location.pathname + location.search + location.hash;

test('the one page draws /components: tokens, every button shape, the UI font, nothing refused', async (t) => {
  const page = await fresh(t);
  if (!page) return;
  const fonts = [];
  page.on('requestfinished', (r) => { if (/\.(woff2?|ttf|otf)$/.test(r.url())) fonts.push(new URL(r.url()).pathname); });
  await page.goto(`${origin}/components`, { waitUntil: 'load' });
  assert.equal(await until(page, drawn, undefined, { what: 'the components page' }), 21, 'every button shape of the inventory');
  const seen = await page.evaluate(async () => {
    await document.fonts.ready;
    const body = getComputedStyle(document.body);
    // The look's UI font and body size, as an element given the tokens computes them.
    const token = document.body.appendChild(document.createElement('span'));
    token.style.fontFamily = 'var(--font-sans)'; token.style.fontSize = 'var(--text-13)';
    const ui = { family: getComputedStyle(token).fontFamily, size: getComputedStyle(token).fontSize };
    token.remove();
    return { path: location.pathname, family: body.fontFamily, size: body.fontSize, ui, background: body.backgroundColor,
      loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, '')),
      primary: getComputedStyle(document.querySelector('[data-specimen="btn"][data-variant="primary"][data-specimen-state="rest"]')).backgroundColor,
      swatches: document.querySelectorAll('[data-token]').length,
      policy: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || '' };
  });
  assert.equal(seen.path, '/components', 'the address stays clean');
  assert.deepEqual([seen.family, seen.size], [seen.ui.family, seen.ui.size], 'the UI font at the body\'s size (the look\'s --font-sans, --text-13)');
  assert.ok(seen.loaded.includes(seen.family.split(',')[0].replace(/["']/g, '')), `the UI font is there (${seen.loaded})`);
  assert.equal(seen.background, 'rgb(13, 13, 15)', 'the page\'s background is the palette\'s');
  assert.equal(seen.primary, 'rgb(237, 39, 84)', 'the brand colour is the primary one');
  assert.ok(seen.swatches > 10, 'the tokens are shown');
  assert.match(seen.policy, /script-src 'self';/, 'the built page carries its policy');
  assert.ok(fonts.length && fonts.every((f) => f.startsWith('/app/fonts/')), `the UI font comes from app/fonts/: ${fonts}`);
  assert.deepEqual(page.problems, []);
});

test('opened by its file name with no worker installed, the one page draws the library, at the site\'s root', async (t) => {
  const page = await fresh(t);
  if (!page) return;
  await page.goto(`${origin}/index.html?q=x`, { waitUntil: 'load' });
  await until(page, () => document.title === 'Shiori — Library' && !!document.querySelector('#root main.library-page #grid'), undefined, { what: 'the library' });
  assert.equal(await page.evaluate(address), '/?q=x');
  assert.equal(await page.evaluate(() => document.getElementById('searchBox').textContent), 'x', 'what the address asks for');
  assert.deepEqual(page.problems, []);
});

test('an address the app doesn\'t have is said to be not found, by 404.html and by the one page alike', async (t) => {
  const host = await fresh(t);
  if (!host) return;
  await host.goto(`${origin}/nowhere`, { waitUntil: 'load' });   // the test server answers as a host does: 404.html
  assert.match(await host.evaluate(() => document.body.textContent), /Not found\./);

  const page = await fresh(t, { answers: 'index.html' });
  await page.goto(`${origin}/nowhere`, { waitUntil: 'load' });
  await until(page, () => /Not found\./.test(document.getElementById('root').textContent), undefined, { what: 'the one page\'s "Not found."' });
  assert.equal(await page.evaluate(address), '/nowhere');
  assert.deepEqual(page.problems, []);
});

test('on a host that knows no clean addresses, 404.html brings /components to the one page', async (t) => {
  const page = await fresh(t, { answers: '404.html' });
  if (!page) return;
  await page.goto(`${origin}/components?from=reload#buttons`).catch(() => {});   // the 404 page leaves at once
  assert.equal(await until(page, drawn, undefined, { what: 'the components page' }), 21);
  assert.equal(await page.evaluate(address), '/components?from=reload#buttons', 'the address is the one asked for');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('shiori-route')), null, 'the kept address is used once');
  assert.deepEqual(page.problems, []);
});

test('on a host that knows no clean addresses, 404.html brings /settings to the one page', async (t) => {
  const page = await fresh(t, { answers: '404.html' });
  if (!page) return;
  await page.goto(`${origin}/settings?tab=storage#about`).catch(() => {});   // the 404 page leaves at once
  await until(page, () => document.title === 'Shiori — Settings' && !!document.getElementById('settingsNav'), undefined, { what: 'the settings page' });
  assert.equal(await page.evaluate(address), '/settings?tab=storage#about', 'the address is the one asked for');
  assert.deepEqual(page.problems, []);
});

test('on a host that knows no clean addresses, 404.html brings /library to the one page', async (t) => {
  const page = await fresh(t, { answers: '404.html' });
  if (!page) return;
  await page.goto(`${origin}/library?page=2&q=x`).catch(() => {});   // the 404 page leaves at once
  await until(page, () => document.title === 'Shiori — Library' && !!document.querySelector('#root main.library-page #grid'), undefined, { what: 'the library page' });
  // (An empty library has one page: the page asked for past the end comes back to the first, as 1.3's did,
  // once the library has answered: waited for. Read the moment the grid was there, under the whole suite's
  // load the address still named page 2.)
  await until(page, () => location.search === '?q=x', undefined, { what: 'the address brought back to the first page' });
  assert.equal(await page.evaluate(address), '/library?q=x', 'the address is the one asked for');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('shiori-route')), null, 'the kept address is used once');
  assert.deepEqual(page.problems, []);
});

// Resolves once the worker is in charge of the page and holds every file of the built site: the code
// it installs with, and the rest, which it fetches once the page is idle.
const workerHoldsAll = (page) => until(page, async (count) => {
  if (!navigator.serviceWorker.controller) return false;
  const name = (await caches.keys()).find((key) => key.includes('-shell-v'));
  return !!name && (await (await caches.open(name)).keys()).length >= count;
}, SHELL.length, { what: 'the worker in charge, holding every file', timeout: 60000 });

test('with the worker installed and the server gone, the library and the one page open at their clean addresses', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const site = await startServer();   // a server of its own, to take away
  t.after(() => site.server.close());
  const page = await fresh(t, { site: site.origin });
  await page.goto(`${site.origin}/`, { waitUntil: 'load' });
  await workerHoldsAll(page);
  assert.deepEqual(page.problems, [], 'nothing went wrong while the server was there');
  // A gallery to read once the server has gone.
  await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const c = new OffscreenCanvas(300, 430);
    c.getContext('2d').fillRect(0, 0, 300, 430);
    await api.meta.put({ galleryId: '1790000000901', title: { english: 'Offline', japanese: '', pretty: '' }, tags: [], numPages: 2 });
    for (const n of [1, 2]) await api.pages.put('1790000000901', n, await c.convertToBlob({ type: 'image/png' }));
  });

  site.server.close();
  site.server.closeAllConnections();
  page.problems.length = 0;
  await page.reload({ waitUntil: 'load' });
  await until(page, () => document.title === 'Shiori — Library' && !!document.querySelector('#root main.library-page #grid'), undefined, { what: 'the library, offline' });
  assert.equal(await page.evaluate(address), '/');
  assert.ok(SHELL.some((f) => /^assets\/library-[\w-]+\.js$/.test(f)), 'the library\'s chunk is in the list');
  const font = await page.evaluate(async () => {
    await document.fonts.ready;
    return { ui: getComputedStyle(document.body).fontFamily.split(',')[0].replace(/["']/g, ''), loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, '')) };
  });
  assert.ok(font.loaded.includes(font.ui), `the UI font (${font.ui}) comes from the worker too (${font.loaded})`);

  // The one page itself opens too, its frame painted, its start-up run: everything but the
  // comparison page's own chunk, which the worker doesn't install (src/routes.ts, installed).
  assert.deepEqual(SHELL.filter((f) => /^assets\/components-/.test(f)), [], 'the comparison page\'s chunk is not in the list');
  await page.goto(`${site.origin}/components`, { waitUntil: 'load' });
  await until(page, () => !!document.querySelector('header.app-header .brand-text') && document.documentElement.dataset.frame === 'header', undefined, { what: 'the one page\'s frame, offline' });
  assert.equal(await page.evaluate(address), '/components');
  assert.equal(await page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.includes('-shell-v'));
    return (await (await caches.open(name)).keys()).filter((r) => /\/assets\/components-/.test(new URL(r.url).pathname)).length;
  }), 0, 'never installed, never asked for: the worker holds no copy');
  assert.deepEqual(page.problems.filter((problem) => /policy/.test(problem)), [], 'nothing refused by the page\'s policy');
  // Settings, which the worker installs: drawn whole, offline.
  assert.ok(SHELL.some((f) => /^assets\/settings-[\w-]+\.js$/.test(f)), 'Settings\' chunk is in the list');
  await page.goto(`${site.origin}/settings`, { waitUntil: 'load' });
  await until(page, () => document.title === 'Shiori — Settings' && !!document.getElementById('clearAllBtn'), undefined, { what: 'Settings, offline' });
  assert.equal(await page.evaluate(address), '/settings');
  // The reader, which the worker installs (since its switch, 2026-11-26; until then its own page and its
  // modules were in the list): a gallery read, its stylesheet and its page drawn, offline.
  assert.ok(SHELL.some((f) => /^assets\/reader-[\w-]+\.js$/.test(f)), 'the reader\'s chunk is in the list');
  await page.goto(`${site.origin}/reader?g=1790000000901&page=2`, { waitUntil: 'load' });
  await until(page, () => [...document.querySelectorAll('#stripView img[src], #mainImg, .dImg')].some((img) => img.naturalWidth > 0)
    && getComputedStyle(document.getElementById('loadingScreen')).display === 'none' && /^2\s*\/\s*2$/.test(document.getElementById('pageCounter').textContent.trim()),
  undefined, { what: 'the reader, offline' });
  assert.equal(await page.evaluate(address), '/reader?g=1790000000901&page=2');
  assert.deepEqual(page.problems.filter((problem) => /policy/.test(problem)), [], 'nothing refused by the page\'s policy');
});

// Straight after the install, before the worker has fetched what comes later (the fonts, flags, icons and
// the code fetched on first use: sw.js, DEFERRED): every page opens with the server gone, in the person's
// language, and another language can be chosen. The test's server refuses everything the worker keeps for
// later (a front of its own before the built site's server), so nothing of it is there when the server goes.
const isCode = (u) => /\.(m?js|html|css|webmanifest)$/.test(u);
const onFirstUse = (u) => u.startsWith('vendor/pdfjs/') || u === 'vendor/marked.min.js';
const BOOT = SHELL.filter((u) => isCode(u) && !onFirstUse(u));
test('straight after the install, the later part not fetched yet, every page opens with the server gone, in the person\'s language', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const http = await import('node:http');
  const site = await startServer();
  const later = new Set(SHELL.filter((f) => !BOOT.includes(f)).map((f) => `/${f}`));
  const front = http.createServer((req, res) => {
    if (later.has(new URL(req.url, 'http://x').pathname)) { res.writeHead(404).end(); return; }
    const ask = http.request({ host: '127.0.0.1', port: site.port, path: req.url, method: req.method, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    });
    ask.on('error', () => res.writeHead(502).end());
    req.pipe(ask);
  });
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${front.address().port}`;
  t.after(() => { front.close(); site.server.close(); });
  const page = await fresh(t, { site: at });
  await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('shiori-lang')) localStorage.setItem('shiori-lang', 'ja'); } catch {} });
  await page.goto(`${at}/tasks`, { waitUntil: 'load' });
  await until(page, async (count) => {
    if (!navigator.serviceWorker.controller) return false;
    const name = (await caches.keys()).find((key) => key.includes('-shell-v'));
    return !!name && (await (await caches.open(name)).keys()).length >= count;
  }, BOOT.length, { what: 'the worker in charge, holding what it installs', timeout: 60000 });
  const held = await page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.includes('-shell-v'));
    return (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
  });
  assert.deepEqual(held.filter((p) => later.has(p)), [], 'nothing of the later part');
  const gid = '1790000000902';
  await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    const c = new OffscreenCanvas(300, 430);
    c.getContext('2d').fillRect(0, 0, 300, 430);
    await api.meta.put({ galleryId: gid, title: { english: 'Offline', japanese: '', pretty: '' }, tags: [], numPages: 2 });
    for (const n of [1, 2]) await api.pages.put(gid, n, await c.convertToBlob({ type: 'image/png' }));
  }, gid);

  front.close(); front.closeAllConnections();
  site.server.close(); site.server.closeAllConnections();
  const { LOCALES } = await import('../../js/locales.js');
  const words = () => page.evaluate(async () => { const i18n = await import('/app/js/i18n.js'); return { lang: i18n.getLang(), cancel: i18n.t('common.cancel') }; });
  for (const [path, drawnThere] of [
    ['/', () => document.title === 'Shiori — Library' && !!document.querySelector('#grid .card')],
    [`/overview?g=${gid}`, () => !!document.querySelector('#ovContent .ov-hero')],
    [`/reader?g=${gid}&page=1`, () => [...document.querySelectorAll('#stripView img[src], #mainImg, .dImg')].some((img) => img.naturalWidth > 0) && getComputedStyle(document.getElementById('loadingScreen')).display === 'none'],
    ['/settings', () => document.title === 'Shiori — Settings' && !!document.getElementById('clearAllBtn')],
    ['/tasks', () => document.title === 'Shiori — Tasks' && !document.getElementById('tkEmpty').hidden],
  ]) {
    page.problems.length = 0;
    await page.goto(`${at}${path}`, { waitUntil: 'load' });
    await until(page, drawnThere, undefined, { what: `${path}, offline straight after the install` });
    assert.deepEqual(await words(), { lang: 'ja', cancel: LOCALES.ja['common.cancel'] }, `${path}: in Japanese`);
    // (The fonts and the like are the later part's: asked for, not there.)
    assert.deepEqual(page.problems.filter((p) => !/Failed to load resource|status of 504/.test(p)), [], `${path}: nothing else went wrong`);
  }
  // Another language, offline.
  await page.evaluate(async () => (await import('/app/js/i18n.js')).setLang('de'));
  await until(page, () => document.getElementById('tkEmpty')?.textContent?.length > 0 && document.documentElement.lang === 'de', undefined, { what: 'German, offline' });
  assert.equal(await page.evaluate(() => document.getElementById('tkEmpty').textContent), LOCALES.de['tasks.empty']);
});

// The pages of a release load code late, by names another build doesn't have: a newer worker that took
// them over would answer them with another build's files. So it waits, and every open page, and one
// opened meanwhile, shows the update notice; Update in one of them brings every tab to the new release.
test('a newer release waits while pages of this one are open: each shows the notice, and Update in one brings every tab to it', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const http = await import('node:http');
  const { LOCALES } = await import('../../js/locales.js');
  const site = await startServer();
  // A front of its own, which serves the next release's sw.js once told to (the same files, another worker).
  let next = false;
  const front = http.createServer((req, res) => {
    if (next && new URL(req.url, 'http://x').pathname === '/sw.js') {
      readFile(join(builtSite(), 'sw.js')).then((body) => res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' })
        .end(Buffer.concat([body, Buffer.from('\n// the next release\n')])));
      return;
    }
    const ask = http.request({ host: '127.0.0.1', port: site.port, path: req.url, method: req.method, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    });
    ask.on('error', () => res.writeHead(502).end());
    req.pipe(ask);
  });
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${front.address().port}`;
  t.after(() => { front.close(); site.server.close(); });
  const page = await fresh(t, { site: at });
  await page.goto(`${at}/tasks`, { waitUntil: 'load' });
  await until(page, async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated' && !!navigator.serviceWorker.controller,
    undefined, { what: 'the worker in charge', timeout: 30000 });
  const other = await page.browserContext().newPage();
  await other.goto(`${at}/settings`, { waitUntil: 'load' });
  await until(other, () => !!navigator.serviceWorker.controller && !!document.getElementById('clearAllBtn'), undefined, { what: 'Settings, the worker in charge' });
  const notice = (text) => [...document.querySelectorAll('[data-slot="toast"]')].some((el) => el.textContent.includes(text));

  next = true;
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  await until(page, async () => (await navigator.serviceWorker.getRegistration()).waiting?.state === 'installed', undefined, { what: 'the next worker installed', timeout: 30000 });
  for (const [p, what] of [[page, 'Tasks'], [other, 'Settings']]) await until(p, notice, LOCALES.en['update.available'], { what: `the notice in ${what}` });
  // One opened meanwhile: the release in charge answers it, and it shows the notice too.
  const third = await page.browserContext().newPage();
  await third.goto(`${at}/library`, { waitUntil: 'load' });
  await until(third, notice, LOCALES.en['update.available'], { what: 'the notice in a tab opened meanwhile' });
  assert.equal(await third.evaluate(async () => (await navigator.serviceWorker.getRegistration()).waiting?.state), 'installed', 'still waiting');

  for (const p of [page, other, third]) await p.evaluate(() => { window.before = true; });
  await page.evaluate((label) => [...document.querySelectorAll('[data-slot="toast"] button')].find((b) => b.textContent.trim() === label).click(), LOCALES.en['update.now']);
  for (const [p, what] of [[page, 'Tasks'], [other, 'Settings'], [third, 'the library']]) {
    await until(p, async () => !window.before && !!navigator.serviceWorker.controller && !(await navigator.serviceWorker.getRegistration()).waiting,
      undefined, { what: `${what} reloaded under the next worker`, timeout: 30000 });
  }
  assert.deepEqual(page.problems, []);
});

// A site whose library moves to Shiori Desktop has a worker of another kind (sw.js?library=desktop, boot-core.js).
// Of this release, it takes over by itself: its files are the same. Of a newer one, it waits like any other, and
// the pages say so (found on a phone, 2027-01-02: it waited with no notice, and the site stayed on the old release).
test('the library moved to Shiori Desktop: its worker takes over with no notice, and a newer one still shows the notice', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const http = await import('node:http');
  const { LOCALES } = await import('../../js/locales.js');
  const { SHELL_ID } = await import(pathToFileURL(join(builtSite(), 'shell-files.js')).href);
  const site = await startServer();
  let next = false;
  const front = http.createServer((req, res) => {
    if (next && new URL(req.url, 'http://x').pathname === '/sw.js') {
      readFile(join(builtSite(), 'sw.js'), 'utf8').then((body) => res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' })
        .end(body.replaceAll(SHELL_ID, `${SHELL_ID}-next`)));
      return;
    }
    const ask = http.request({ host: '127.0.0.1', port: site.port, path: req.url, method: req.method, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    });
    ask.on('error', () => res.writeHead(502).end());
    req.pipe(ask);
  });
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${front.address().port}`;
  t.after(() => { front.close(); site.server.close(); });
  const page = await fresh(t, { site: at });
  const notice = (text) => [...document.querySelectorAll('[data-slot="toast"]')].some((el) => el.textContent.includes(text));
  const inCharge = async (kind) => { const reg = await navigator.serviceWorker.getRegistration(); return !reg?.waiting && !reg?.installing && reg?.active?.state === 'activated' && reg.active.scriptURL.endsWith(kind) && navigator.serviceWorker.controller?.scriptURL === reg.active.scriptURL; };
  await page.goto(`${at}/tasks`, { waitUntil: 'load' });
  await until(page, inCharge, '/sw.js', { what: 'this browser\'s worker in charge', timeout: 30000 });

  await page.evaluate(() => localStorage.setItem('shiori:libraryLocation', JSON.stringify({ kind: 'desktop', url: 'http://127.0.0.1:9', token: 'nobody-there' })));
  await page.reload({ waitUntil: 'load' });
  await until(page, inCharge, '/sw.js?library=desktop', { what: 'the desktop library\'s worker in charge', timeout: 30000 });
  assert.equal(await page.evaluate(notice, LOCALES.en['update.available']), false, 'the same release: nothing to update');

  // Moved back, with a newer release out: the worker of this browser's library is another kind again, and newer.
  next = true;
  await page.evaluate(() => localStorage.removeItem('shiori:libraryLocation'));
  await page.reload({ waitUntil: 'load' });
  await until(page, notice, LOCALES.en['update.available'], { what: 'the notice', timeout: 30000 });
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).waiting?.state), 'installed', 'it waits for Update');
  await page.evaluate((label) => { window.before = true; [...document.querySelectorAll('[data-slot="toast"] button')].find((b) => b.textContent.trim() === label).click(); }, LOCALES.en['update.now']);
  await until(page, async (id) => !window.before && (await caches.keys()).filter((k) => k.includes('-shell-v')).every((k) => k.endsWith(id)), `${SHELL_ID}-next`, { what: 'the newer release in charge', timeout: 30000 });
  await until(page, inCharge, '/sw.js', { what: 'its worker in charge', timeout: 30000 });
});

test('the comparison page, not installed, opens with the network and is kept from then on', async (t) => {
  const page = await fresh(t);
  if (!page) return;
  await page.goto(`${origin}/`, { waitUntil: 'load' });
  await workerHoldsAll(page);
  await page.goto(`${origin}/components`, { waitUntil: 'load' });
  assert.equal(await until(page, drawn, undefined, { what: 'the components page' }), 21);
  assert.equal(await until(page, async () => {
    const name = (await caches.keys()).find((key) => key.includes('-shell-v'));
    // (Its script; its stylesheet, the gallery card's, is kept the same way.)
    return (await (await caches.open(name)).keys()).filter((r) => /\/assets\/components-[\w-]+\.js$/.test(new URL(r.url).pathname)).length;
  }, undefined, { what: 'the chunk kept once asked for' }), 1);
  assert.deepEqual(page.problems, []);
});

test('with the worker installed, a hard reload of a clean address the host doesn\'t know comes back through the worker', async (t) => {
  const page = await fresh(t, { answers: '404.html' });
  if (!page) return;
  // A first visit by a file's own name (every host has it), which installs the worker.
  await page.goto(`${origin}/index.html`, { waitUntil: 'load' });
  await until(page, () => !!navigator.serviceWorker.controller, undefined, { what: 'the worker in charge', timeout: 30000 });
  const cdp = await page.createCDPSession();
  let asked = 0;
  for (const [path, title] of [['/components', 'Shiori — Components'], ['/settings', 'Shiori — Settings']]) {
    await page.goto(`${origin}${path}`, { waitUntil: 'load' });
    await until(page, (title) => document.title === title, title, { what: `${path} from the worker` });
    assert.equal(page.answered, asked, 'the worker answered: the host was not asked');
    await page.evaluate(() => { window.before = true; });
    await cdp.send('Page.reload', { ignoreCache: true });   // past the worker: the host answers with 404.html
    await until(page, (title) => !window.before && document.title === title && !!navigator.serviceWorker.controller && !sessionStorage.getItem('shiori-sw-retry'),
      title, { what: `${path} back through the worker` });
    assert.equal(page.answered, ++asked, 'the hard reload reached the host once, and its 404.html');
    assert.equal(await page.evaluate(address), path, 'the address stays clean');
  }
  assert.deepEqual(page.problems, []);
});

// An old page's file the one page now draws the address of (app/js/pages.js, MOVED): the worker sends a
// navigation to it on to that address, with the server gone; a host that knows no clean addresses
// answers it with 404.html, which brings it to the one page at that address. Each asked with a query its
// page keeps (the library writes back only page, q and sort, as 1.3's syncUrl did; the overview reads g;
// the reader g and page), and known by its title (the overview's is 1.3's, "Series"; the reader's, of a
// gallery it doesn't have, its number) and the page drawn.
const QUERY = { overview: '?g=1790000000001&q=1', reader: '?g=1790000000001&page=3' };
const TITLE = { overview: 'Series', reader: '#1790000000001' };
const pageDrawn = () => !!document.getElementById('root')?.querySelector('main, #ovContent, .reader-frame #emptyScreen');

test('with the worker installed, an old page\'s file opens its page at its clean address, the worker answering', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const site = await startServer();   // a server of its own, whose requests are counted
  t.after(() => site.server.close());
  const asked = [];
  site.server.on('request', (req) => asked.push(req.url));
  const page = await fresh(t, { site: site.origin });
  await page.goto(`${site.origin}/`, { waitUntil: 'load' });
  await workerHoldsAll(page);
  for (const [old, segment] of Object.entries(MOVED)) {
    asked.length = 0;
    const query = QUERY[segment] ?? '?q=1';
    await page.goto(`${site.origin}/${old}${query}`, { waitUntil: 'load' });
    await until(page, pageDrawn, undefined, { what: `/${segment}` });
    assert.equal(await page.evaluate(address), `/${segment}${query}`);
    assert.deepEqual(asked.filter((url) => url.startsWith(`/${old}`) || url.startsWith(`/${segment}`)), [], 'the worker sent it on and answered: the server was not asked');
    // (Its title is the route's, set once the app draws it: the reader's frame is painted before that, from the page.)
    const title = `Shiori — ${TITLE[segment] ?? `${segment[0].toUpperCase()}${segment.slice(1)}`}`;
    await until(page, (title) => document.title === title, title, { what: `/${segment}'s title` });
  }
  assert.deepEqual(page.problems, []);
});

test('on a host that knows no clean addresses (and no worker yet), 404.html brings an old page\'s file to its page', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const context = await browser.createBrowserContext();
  t.after(() => context.close());
  const page = await context.newPage();
  const body = await readFile(join(builtSite(), '404.html'));
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname.slice(1);
    if (request.isNavigationRequest() && Object.hasOwn(MOVED, path)) request.respond({ status: 404, contentType: 'text/html', body });
    else if (request.url().startsWith(origin)) request.continue();
    else request.abort();
  });
  for (const [old, segment] of Object.entries(MOVED)) {
    const query = QUERY[segment] ?? '?q=1';
    await page.goto(`${origin}/${old}${query}#x`).catch(() => {});   // the 404 page leaves at once
    await until(page, pageDrawn, undefined, { what: `/${segment}` });
    assert.equal(await page.evaluate(address), `/${segment}${query}#x`);
  }
});
