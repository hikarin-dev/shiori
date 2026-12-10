// browse-installed.browser.mjs — sources installed in Shiori Desktop on the Browse page (app/js/browse-installed.js),
// answered by the real thing the desktop app runs in its runner page: the built module (src/installed/runner.ts, the
// site's assets/installed-sources.js) with the library's own Source, each source in a real frame (the site's
// source-frame/relay.html and boot.js), over a stand-in for the desktop app's surfaces: its window's `installed` and
// the runner page's `sources`, whose requests a made-up site in the page answers (nothing leaves the page). Browse lists
// an installed source after the app's own and before a helper's, an unreleased one saying so in its name, a helper's
// of the same id left out; its rows' cards with their covers, a search, a grid with its cards' details and ids, and an
// item with its chapters; downloading it not offered; Settings lists it by its name. And reading it: a chapter of a
// series and a single work read from Browse (its Read, a chapter's row, a page's tile), each gallery made once and
// found again; the pages around the page on screen fetched by the runner, nearest first, and stored under the source's
// template's keys, a newer place taking over; a gallery made beforehand as today's sources make one (the same source
// and ref, a page stored under today's key) found, and its page not fetched again; the reader's position kept off the
// bridge for the installed source's galleries, and put there for a helper's.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { builtSite } from '../../../build/built.mjs';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { helperSays } from './stand-in-browse-helper.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const manifest = (id, name, more = {}) => ({
  spec: '1.0', id, name, home: 'https://example.org', kind: 'series', adult: false, languages: ['en'],
  hosts: [{ host: 'api.example.org', as: 'client' }, '*.cdn.example.net'], pace: { interval: 20, images: 4, basis: { from: 'default' } },
  lists: ['popular'], search: { tags: ['tag'] }, refs: { item: { link: '{home}/title/{ref}', reads: ['{home}/title/{ref}'] } }, gives: ['cover'], ...more,
});
// The source every installed one here runs: each call asks the made-up site once; a page list is the pictures'
// addresses, asked at the item's address and what was kept of it.
const SCRIPT = `globalThis.source = (h) => ({
  async list(kind) { return { items: (await h.fetch('https://api.example.org/list/' + kind, { as: 'json' })).json, next: null }; },
  async search(query) { return { items: (await h.fetch('https://api.example.org/search?q=' + encodeURIComponent(query), { as: 'json' })).json, next: null }; },
  async item(ref) { return (await h.fetch('https://api.example.org/item/' + encodeURIComponent(ref), { as: 'json' })).json; },
  async pages(ref, kept) { return (await h.fetch('https://api.example.org/pages/' + encodeURIComponent(ref) + (kept ? '/' + kept.at : ''), { as: 'json' })).json.map((picture) => ({ picture })); },
  async thumbs(ref) { return { items: (await h.fetch('https://api.example.org/thumbs/' + encodeURIComponent(ref), { as: 'json' })).json, next: null }; },
  derive(kept) { return { ref: String(kept.ref), title: String(kept.ref) }; },
});`;
const card = (ref, title) => ({ ref, title: { en: title }, cover: `https://img.cdn.example.net/${ref}.png`, counts: { pages: 12 },
  people: [{ name: 'Ann', roles: ['art'] }], tags: [{ kind: 'tag', name: 'cats' }] });
const SITE = {
  'https://api.example.org/list/popular': [card('one', 'One'), card('two', 'Two'), card('three', 'Three')],
  'https://api.example.org/search?q=cats': [card('found', 'Found cats')],
  'https://api.example.org/item/one': { ref: 'one', title: { en: 'One', ja: 'ワン' }, cover: 'https://img.cdn.example.net/one.png', category: 'manga',
    chapters: [{ ref: 'one-1', number: 1, title: 'Start' }, { ref: 'one-2', number: 2, lock: { kind: 'paid' } }] },
  ...Object.fromEntries(['one', 'two', 'three', 'found'].map((ref) => [`https://img.cdn.example.net/${ref}.png`, 'png'])),
};
const SOURCES = [{ manifest: manifest('inst', 'Installed') }, { manifest: manifest('side', 'Installed Side') },
  { manifest: manifest('work', 'Working'), unreleased: true }, { manifest: manifest('pages', 'Pages'), unavailable: [{ why: 'page', says: 'it opens pages of its site' }] }];

// The desktop app stood in for, in the page before it loads: the runner page's `sources` (frames in the site's relay
// page, requests answered by `spec.site`), the built module serving them, and the window's `installed` asking it.
function install(spec) {
  if (window !== window.top) return;   // (the page alone: the sources' frames are in it)
  const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const state = { sent: [], opened: [], answer: null };
  const bodies = new Map();
  let frames = 0;
  const surface = {
    list: async () => spec.sources.map((s) => ({ id: s.manifest.id, version: s.unreleased ? null : 1, name: s.manifest.name, manifest: s.manifest,
      ...(s.unreleased ? { unreleased: true } : {}), unavailable: s.unavailable ?? [], without: [] })),
    async open(id) {
      state.opened.push(id);
      const frame = ++frames, relay = document.createElement('iframe');
      relay.hidden = true;
      relay.src = '/source-frame/relay.html';
      await new Promise((resolve) => { relay.onload = resolve; document.body.append(relay); });
      const port = await new Promise((resolve, reject) => {
        relay.contentWindow.addEventListener('message', (e) => { if (e.data?.shioriRelay === 'port') resolve(e.ports[0]); else if (e.data?.shioriRelay === 'failed') reject(new Error('no frame')); });
        // (Posted by the relay page's own window, as the desktop app's preload there posts it.)
        new relay.contentWindow.Function('open', 'window.postMessage(open, "*")')({ shioriRelay: 'open', boot: spec.boot, source: spec.script, init: { shioriSource: 1, site: {} } });
      });
      window.postMessage({ shioriSourcePort: frame }, '*', [port]);
      return frame;
    },
    close: async () => {},
    async send(id, request, ask) {
      state.sent.push([id, request.url]);
      const body = spec.site[request.url];
      bodies.set(ask, body);
      return { status: body === undefined ? 404 : 200, url: request.url, headers: { 'content-type': body === 'png' ? 'image/png' : 'application/json' } };
    },
    async read(ask) {
      const body = bodies.get(ask);
      return { bytes: body === 'png' ? PNG.slice().buffer : new TextEncoder().encode(JSON.stringify(body ?? null)).buffer };
    },
    stop: async () => {},
    serve(answer) { state.answer = answer; },
  };
  const ready = import('/assets/installed-sources.js').then((m) => m.serve(surface));
  const ask = (source, call, args) => ready.then(() => state.answer(source, call, args));
  globalThis.shioriDesktop = { installed: { sources: () => ask(null, 'sources', []), call: ask } };
  globalThis.__installed = state;
}

async function open(t, path, { sources = SOURCES, site = SITE, helped = [{ id: 'side', name: 'Helper Side', lists: ['latest'], search: true }] } = {}) {
  const ctx = await browser.createBrowserContext();
  t.after(() => ctx.close().catch(() => {}));
  const page = await openPage(ctx, origin);
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await helperSays(page, { sources: [...helped, { id: 'other', name: 'Helper Other', lists: ['latest'], search: false }] });
  await page.evaluateOnNewDocument(install, { sources, site, script: SCRIPT, boot: readFileSync(join(builtSite(), 'source-frame', 'boot.js'), 'utf8') });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const titles = (page) => page.$$eval('.browse-row', (rs) => rs.map((r) => r.querySelector('.browse-row-title').textContent));
async function submit(page, text) {
  await page.$eval('#browseSearch', (i) => { i.focus(); getSelection().selectAllChildren(i); });
  await page.keyboard.press('Backspace');
  await page.type('#browseSearch', text);
  await page.keyboard.press('Enter');
}

test('installed sources on Browse: listed before a helper\'s, one of the same id standing, an unreleased one saying so; cards with covers, a search, a grid, an item; nothing downloaded', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await until(page, () => document.querySelectorAll('.browse-row').length === 4 && document.querySelectorAll('.browse-row a.browse-card').length === 15
    && [...document.querySelectorAll('.browse-row a.browse-card img[src^="blob:"]')].filter((i) => i.complete && i.naturalWidth > 0).length === 15, null, { what: 'the rows, with their covers' });
  const rows = await titles(page);
  assert.deepEqual(rows.map((r) => r.split(' · ')[0]), ['Installed', 'Installed Side', 'Working (unreleased)', 'Helper Other'],
    'the installed ones first, the helper\'s of the same id left out, the one that can\'t run here not listed');
  assert.deepEqual(await page.evaluate(() => globalThis.__installed.sent.filter(([, url]) => url.endsWith('.png')).length), 9, 'each installed card\'s cover asked of its source');
  assert.deepEqual(await page.evaluate(() => globalThis.__helper.asked.filter((m) => m.type === 'EXT_BROWSE' && m.source === 'side')), [], 'nothing asked of the helper for it');

  // A search: the installed sources' search with the rest.
  await submit(page, 'cats');
  await until(page, () => document.querySelectorAll('[data-searched] .browse-row').length > 0 && !document.querySelector('[data-searched] [data-slot="spinner"]'), null, { what: 'the search' });
  assert.ok((await page.$$eval('[data-searched] .browse-row a.browse-card', (cs) => cs.map((c) => c.textContent))).includes('Found cats'));

  // A grid: its cards' details and ids, no Download.
  await page.goto(`${origin}/browse?source=inst&list=popular`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === 3, null, { what: 'the grid' });
  const first = await page.$eval('.browse-grid .browse-card[data-ref="one"]', (c) => ({ id: c.querySelector('.card-id')?.textContent, text: c.textContent, download: !!c.querySelector('.card-btn-dl') }));
  assert.equal(first.id, 'one');
  assert.match(first.text, /12/, 'its page count');
  assert.match(first.text, /Ann/, 'its artist');
  assert.equal(first.download, false, 'no Download where its items aren\'t downloaded');

  // An item: its title, its Japanese one, its chapters, the paid one locked; Read, no Download.
  await page.goto(`${origin}/browse?source=inst&item=one`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-item li[data-ref]').length === 2, null, { what: 'the item' });
  assert.deepEqual(await page.evaluate(() => ({
    title: document.querySelector('.browse-item h1').textContent, japanese: document.querySelector('.ov-subtitle')?.textContent,
    read: !!document.getElementById('browseRead'), download: !!document.getElementById('browseDownload'),
    rows: [...document.querySelectorAll('.browse-item li[data-ref]')].map((li) => [li.textContent, li.hasAttribute('data-locked'), li.querySelector('button.browse-chapter')?.disabled ?? null]),
  })), { title: 'One', japanese: 'ワン', read: true, download: false, rows: [['#1 Start', false, false], ['#2', true, null]] });
  assert.deepEqual(await page.evaluate(() => globalThis.__installed.opened), ['inst'], 'one frame for each source asked, opened once in this page');

  // Settings lists it by its name, as it lists every source.
  await page.goto(`${origin}/settings`, { waitUntil: 'load' });
  await until(page, () => !!document.getElementById('navBrowse'), null, { what: 'the Browse panel\'s entry' });
  await until(page, () => { const p = document.getElementById('panelBrowse'); if (!p.classList.contains('active')) document.getElementById('navBrowse').click(); return p.classList.contains('active'); }, null, { what: 'Browse shown' });
  await until(page, () => document.querySelectorAll('#browseSources [data-source]').length === 4, null, { what: 'its sources' });
  assert.deepEqual(await page.$$eval('#browseSources [data-source]', (rows) => rows.map((r) => [r.dataset.source, r.textContent])),
    [['inst', 'Installed'], ['side', 'Installed Side'], ['work', 'Working (unreleased)'], ['other', 'Helper Other']]);
});

// Read: a series whose chapter lists no page count, a work with its pages' thumbnails, and a work a gallery was made of
// beforehand; each answer carries what the source keeps (`extra`), and a page list is at an address only what was kept
// makes.
const pictures = (ref, count, name = (n) => n) => Array.from({ length: count }, (_, i) => `https://img.cdn.example.net/${ref}/${name(i + 1)}.png`);
const READ_SOURCES = [{ manifest: manifest('inst', 'Installed') },
  { manifest: manifest('wk', 'Works', { kind: 'works', continuity: { pageKey: 'today-wk://{ref}/{n}.{ext}' } }) }];
const READ_SITE = {
  'https://api.example.org/item/one': { ref: 'one', title: { en: 'One' }, cover: 'https://img.cdn.example.net/one.png', extra: { at: 'one' },
    chapters: [{ ref: 'one-1', number: 1, title: 'Start', extra: { at: 'c1' } }, { ref: 'one-2', number: 2, lock: { kind: 'paid' }, extra: { at: 'c2' } }] },
  'https://api.example.org/pages/one-1/c1': pictures('one-1', 12),
  'https://api.example.org/item/w1': { ref: 'w1', title: { en: 'Work one' }, counts: { pages: 10 }, thumbs: true, extra: { at: 'w1' } },
  'https://api.example.org/pages/w1/w1': pictures('w1', 10),
  'https://api.example.org/thumbs/w1': pictures('w1', 10, (n) => `t${n}`).map((picture, i) => ({ page: i + 1, picture })),
  'https://api.example.org/item/w2': { ref: 'w2', title: { en: 'Work two' }, counts: { pages: 6 } },
  'https://api.example.org/pages/w2/then': pictures('w2', 6),
  ...Object.fromEntries([pictures('one-1', 12), pictures('w1', 10), pictures('w1', 10, (n) => `t${n}`), pictures('w2', 6), ['https://img.cdn.example.net/one.png']]
    .flat().map((url) => [url, 'png'])),
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);
const inReader = (page, total) => until(page, (total) => location.pathname === '/reader' && document.querySelectorAll('#stripView .page-wrap').length === total
  && new URLSearchParams(location.search).get('g'), total, { what: `the reader, ${total} pages` });
// The pages a gallery has, by number, with their keys.
const storedOf = (page, gid) => page.evaluate(async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).map((p) => [p.pageNum, p.url]).sort((a, b) => a[0] - b[0]), gid);
// The page pictures of `ref` asked of the made-up site, by number, in the order asked.
const picturesAsked = (page, ref) => page.evaluate((ref) => globalThis.__installed.sent.map(([, url]) => url)
  .filter((url) => url.startsWith(`https://img.cdn.example.net/${ref}/`) && /\/\d+\.png$/.test(url)).map((url) => Number(url.split('/').pop().split('.')[0])), ref);
const positions = (page) => page.evaluate(() => globalThis.__helper.asked.filter((m) => m.type === 'EXT_READER_POSITION').map((m) => m.galleryId));

test('installed sources read: a chapter and a work from Browse, made once; pages fetched around the page on screen, nearest first, under the template\'s keys; a gallery made beforehand found; the position kept off the bridge', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  // (A helper that also knows the installed source: the installed one stands, and the helper isn't told where it is read.)
  const page = await open(t, '/browse?source=inst&item=one', { sources: READ_SOURCES, site: READ_SITE, helped: [{ id: 'inst', name: 'Helper Installed', lists: ['latest'], search: false }] });
  await page.setViewport({ width: 1280, height: 900 });
  await until(page, () => document.querySelectorAll('.browse-item li[data-ref]').length === 2, null, { what: 'the item' });
  assert.deepEqual(await page.evaluate(() => [!!document.getElementById('browseRead'), !!document.getElementById('browseDownload'),
    document.querySelector('li[data-ref="one-1"] .browse-chapter-download').disabled]), [true, false, true], 'Read, and no Download');

  // A chapter's row: its gallery made, its page count its page list's; pages 1 to 3 stored, nearest first, under the
  // template's keys, and drawn.
  await page.click('li[data-ref="one-1"] button.browse-chapter');
  const chapter = await inReader(page, 12);
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 3, chapter, { what: 'three pages stored' });
  await until(page, () => document.querySelector('#stripView .page-wrap[data-page="1"] img')?.naturalWidth > 0, null, { what: 'page 1 drawn' });
  await sleep(500);
  assert.deepEqual(await storedOf(page, chapter), [1, 2, 3].map((n) => [n, `inst://one-1/${n}.png`]));
  assert.deepEqual(await picturesAsked(page, 'one-1'), [1, 2, 3], 'the page on screen first, then outwards');
  assert.equal(await page.evaluate(() => globalThis.__installed.sent.filter(([, url]) => url.includes('/pages/')).length), 1, 'its page list asked once, with what its chapter kept');
  assert.deepEqual(await page.evaluate(async (gid) => {
    const m = await (await import('/app/js/api.js')).meta.get(gid);
    return [m.source, m.sourceId, m.numPages, m.seriesSourceId, m.sourceMetadata, m.seriesSourceMetadata, m.sourceVersions];
  }, chapter), ['inst', 'one-1', 12, 'one', { at: 'c1' }, { at: 'one' }, { source: 1, spec: '1.0' }]);

  // Turned on to page 9: a newer place taking over, what is missing around it asked, page 9 first, then outwards.
  await page.evaluate(() => document.querySelector('#stripView .page-wrap[data-page="9"]').scrollIntoView({ block: 'start' }));
  await until(page, async (gid) => { const have = (await (await import('/app/js/api.js')).pages.list(gid)).map((p) => p.pageNum); return [7, 8, 9, 10, 11].every((n) => have.includes(n)); },
    chapter, { what: 'pages 7 to 11 stored' });
  await sleep(500);
  assert.deepEqual(await picturesAsked(page, 'one-1'), [1, 2, 3, 9, 10, 8, 11, 7]);
  assert.deepEqual(await storedOf(page, chapter), [1, 2, 3, 7, 8, 9, 10, 11].map((n) => [n, `inst://one-1/${n}.png`]));

  // Read again from its row: the same gallery.
  await go(page, '/browse?source=inst&item=one');
  await until(page, () => !!document.querySelector('li[data-ref="one-1"] button.browse-chapter'), null, { what: 'the item again' });
  await page.click('li[data-ref="one-1"] button.browse-chapter');
  assert.equal(await inReader(page, 12), chapter, 'made once, found again');

  // A work's page tile: read from that page.
  await go(page, '/browse?source=wk&item=w1');
  await until(page, () => document.querySelectorAll('.browse-thumb canvas').length === 10, null, { what: 'its pages\' tiles' });
  assert.equal(await page.$('#browseDownload'), null, 'no Download');
  await page.click('.browse-thumb[data-page="5"]');
  const work = await inReader(page, 10);
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 5, work, { what: 'pages 3 to 7 stored' });
  await sleep(500);
  assert.deepEqual(await picturesAsked(page, 'w1'), [5, 6, 4, 7, 3], 'from the page pressed');
  assert.deepEqual(await storedOf(page, work), [3, 4, 5, 6, 7].map((n) => [n, `today-wk://w1/${n}.png`]), 'under the source\'s own template');
  assert.deepEqual(await page.evaluate(async (gid) => (await (await import('/app/js/api.js')).meta.get(gid)).sourceMetadata, work), { at: 'w1' });

  // A work the library has a gallery of, made as today's sources make one: the same source and ref, what the source
  // kept, a page stored under today's key. Read, it is that gallery, its page not asked for again, the rest under the
  // same keys; its page list at the address what it kept makes.
  const made = await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const gid = await api.galleries.resolveSource('w2', 'wk');
    await api.meta.put({ galleryId: gid, source: 'wk', sourceId: 'w2', title: { english: 'Work two', japanese: '', pretty: '' }, numPages: 6, sourceMetadata: { at: 'then' } });
    const c = new OffscreenCanvas(60, 86);
    c.getContext('2d').fillRect(0, 0, 60, 86);
    await api.pages.put(gid, 1, await c.convertToBlob({ type: 'image/png' }), { key: 'today-wk://w2/1.png' });
    return String(gid);
  });
  const count = () => page.evaluate(async () => (await (await import('/app/js/api.js')).galleries.page({ limit: 1000 })).length);
  const before = await count();
  await go(page, '/browse?source=wk&item=w2');
  await until(page, () => !!document.getElementById('browseRead') && !document.getElementById('browseRead').disabled, null, { what: 'Read' });
  await page.click('#browseRead');
  assert.equal(await inReader(page, 6), made, 'the gallery made beforehand');
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 3, made, { what: 'pages 2 and 3 stored' });
  await sleep(500);
  assert.deepEqual(await storedOf(page, made), [1, 2, 3].map((n) => [n, `today-wk://w2/${n}.png`]));
  assert.deepEqual(await picturesAsked(page, 'w2'), [2, 3], 'the page stored not asked for again');
  assert.equal(await count(), before, 'no gallery made');

  // The reader's position: never on the bridge for the installed source's galleries; on it for a helper's.
  await go(page, '/browse?source=other&item=other-latest-0');
  await until(page, () => !!document.getElementById('browseRead') && !document.getElementById('browseRead').disabled, null, { what: 'the helper\'s item' });
  await page.click('#browseRead');
  const helped = await inReader(page, 5);
  await until(page, (gid) => globalThis.__helper.asked.some((m) => m.type === 'EXT_READER_POSITION' && m.galleryId === gid), helped, { what: 'the helper told' });
  assert.deepEqual((await positions(page)).filter((gid) => [chapter, work, made].includes(gid)), [], 'the installed source\'s galleries kept off the bridge');
});
