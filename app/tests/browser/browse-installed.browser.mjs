// browse-installed.browser.mjs — sources installed in Shiori Desktop on the Browse page (app/js/browse-installed.js),
// answered by the real thing the desktop app runs in its runner page: the built module (src/installed/runner.ts, the
// site's assets/installed-sources.js) with the library's own Source, each source in a real frame (the site's
// source-frame/relay.html and boot.js), over a stand-in for the desktop app's surfaces: its window's `installed` and
// the runner page's `sources`, whose requests a made-up site in the page answers (nothing leaves the page). Browse lists
// an installed source after the app's own and before a helper's, an unreleased one saying so in its name, a helper's
// of the same id left out; its rows' cards with their covers, a search, a grid with its cards' details and ids, and an
// item with its chapters; reading and downloading it not offered; Settings lists it by its name.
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
// The source every installed one here runs: each call asks the made-up site once.
const SCRIPT = `globalThis.source = (h) => ({
  async list(kind) { return { items: (await h.fetch('https://api.example.org/list/' + kind, { as: 'json' })).json, next: null }; },
  async search(query) { return { items: (await h.fetch('https://api.example.org/search?q=' + encodeURIComponent(query), { as: 'json' })).json, next: null }; },
  async item(ref) { return (await h.fetch('https://api.example.org/item/' + encodeURIComponent(ref), { as: 'json' })).json; },
  async pages() { return []; },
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

async function open(t, path) {
  const ctx = await browser.createBrowserContext();
  t.after(() => ctx.close().catch(() => {}));
  const page = await openPage(ctx, origin);
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await helperSays(page, { sources: [{ id: 'side', name: 'Helper Side', lists: ['latest'], search: true }, { id: 'other', name: 'Helper Other', lists: ['latest'], search: false }] });
  await page.evaluateOnNewDocument(install, { sources: SOURCES, site: SITE, script: SCRIPT, boot: readFileSync(join(builtSite(), 'source-frame', 'boot.js'), 'utf8') });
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

test('installed sources on Browse: listed before a helper\'s, one of the same id standing, an unreleased one saying so; cards with covers, a search, a grid, an item; nothing read or downloaded', async (t) => {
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

  // An item: its title, its Japanese one, its chapters, the paid one locked; no Read, no Download, no row pressed.
  await page.goto(`${origin}/browse?source=inst&item=one`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-item li[data-ref]').length === 2, null, { what: 'the item' });
  assert.deepEqual(await page.evaluate(() => ({
    title: document.querySelector('.browse-item h1').textContent, japanese: document.querySelector('.ov-subtitle')?.textContent,
    read: !!document.getElementById('browseRead'), download: !!document.getElementById('browseDownload'),
    rows: [...document.querySelectorAll('.browse-item li[data-ref]')].map((li) => [li.textContent, li.hasAttribute('data-locked'), li.querySelector('button.browse-chapter')?.disabled ?? null]),
  })), { title: 'One', japanese: 'ワン', read: false, download: false, rows: [['#1 Start', false, true], ['#2', true, null]] });
  assert.deepEqual(await page.evaluate(() => globalThis.__installed.opened), ['inst'], 'one frame for each source asked, opened once in this page');

  // Settings lists it by its name, as it lists every source.
  await page.goto(`${origin}/settings`, { waitUntil: 'load' });
  await until(page, () => !!document.getElementById('navBrowse'), null, { what: 'the Browse panel\'s entry' });
  await until(page, () => { const p = document.getElementById('panelBrowse'); if (!p.classList.contains('active')) document.getElementById('navBrowse').click(); return p.classList.contains('active'); }, null, { what: 'Browse shown' });
  await until(page, () => document.querySelectorAll('#browseSources [data-source]').length === 4, null, { what: 'its sources' });
  assert.deepEqual(await page.$$eval('#browseSources [data-source]', (rows) => rows.map((r) => [r.dataset.source, r.textContent])),
    [['inst', 'Installed'], ['side', 'Installed Side'], ['work', 'Working (unreleased)'], ['other', 'Helper Other']]);
});
