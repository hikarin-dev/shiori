// browse-installed.browser.mjs — sources installed in Shiori Desktop on the Browse page (app/js/browse-installed.js),
// answered by the real thing the desktop app runs in its runner page: the built module (src/installed/runner.ts, the
// site's assets/installed-sources.js) with the library's own Source, each source in a real frame (the site's
// source-frame/relay.html and boot.js), over a stand-in for the desktop app's surfaces: its window's `installed` and
// the runner page's `sources`, whose requests a made-up site in the page answers (nothing leaves the page). Browse lists
// an installed source after the app's own and before a helper's, an unreleased one saying so in its name, a helper's
// of the same id left out; its rows' cards with their covers, a search, a grid with its cards' details and ids, and an
// item with its chapters, each offering Download; Settings lists it by its name. Signing in to one the desktop app's
// window signs in to: Browse's sign-in line and button, handing the desktop app its id alone, and Settings' signed-in
// line and Sign out; none for a sign-in of another kind. A page served in shuffled tiles, put back by its source with
// h.arrange in the runner, stored as the original, pixel for pixel. And reading it: a chapter of a
// series and a single work read from Browse (its Read, a chapter's row, a page's tile), each gallery made once and
// found again; the pages around the page on screen fetched by the runner, nearest first, and stored under the source's
// template's keys, a newer place taking over; a gallery made beforehand as today's sources make one (the same source
// and ref, a page stored under today's key) found, and its page not fetched again; the reader's position kept off the
// bridge for the installed source's galleries, and put there for a helper's. And downloading it, this page standing in
// for the runner page too: a work from its view, its bar's numbers moving up to whole, then in the library whole; a
// series' chapters chosen downloaded in its order, each row drawing its own job; a download stopped part-way and
// started again, its first word where it stood, ending whole; nothing of it put on the bridge.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { builtSite } from '../../../build/built.mjs';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { lists, options, pickIn } from './series-question.mjs';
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
  async account() { const a = await h.fetch('https://api.example.org/me', { as: 'json' }); return a.json && a.json.name ? { name: a.json.name } : null; },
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
  // (`waits`: a promise an item's answer waits for; `slow`: ms each page's picture takes; `holdFrom`: the pictures of pages from that number on wait for release().)
  const state = { sent: [], opened: [], answer: null, slow: 0, holdFrom: Infinity, held: [], signIns: [], signOuts: [], checks: [], repositories: [], chosen: {} };
  state.release = () => { state.holdFrom = Infinity; state.held.splice(0).forEach((go) => go()); };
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
    // (No key is entered for any source here.)
    secret: async () => null,
    setting: async (id, setting) => state.chosen[setting] ?? null,
    choose: async (id, setting, value) => { state.chosen[setting] = value; return true; },
    signedIn: async () => false,
    async send(id, request, ask) {
      state.sent.push([id, request.url]);
      const n = /\/(\d+)\.png$/.exec(request.url)?.[1];
      if (state.waits && request.url.includes('/item/')) await state.waits;
      if (n != null && state.slow) await new Promise((r) => setTimeout(r, state.slow));
      if (n != null && Number(n) >= state.holdFrom) await new Promise((r) => state.held.push(r));
      // (A body 'png': the smallest picture; { png }: a picture's bytes in base64; 'sign-in': the site wants the person
      // signed in; else JSON.)
      const body = spec.site[request.url];
      bodies.set(ask, body);
      return { status: body === undefined ? 404 : body === 'sign-in' ? 401 : 200, url: request.url,
        headers: { 'content-type': body === 'png' || body?.png ? 'image/png' : 'application/json' } };
    },
    async read(ask) {
      const body = bodies.get(ask);
      return { bytes: body === 'png' ? PNG.slice().buffer : body?.png ? Uint8Array.from(atob(body.png), (c) => c.charCodeAt(0)).buffer
        : new TextEncoder().encode(JSON.stringify(body ?? null)).buffer };
    },
    stop: async () => {},
    serve(answer) { state.answer = answer; },
  };
  // (This page is the runner page too: it runs the installed sources' downloads, as app/js/runner.js has it run them.)
  const ready = import('/assets/installed-sources.js').then(async (m) => (await import('/app/js/submit-job.js')).runInstalled(m.serve(surface)));
  const ask = (source, call, args) => ready.then(() => state.answer(source, call, args));
  globalThis.shioriDesktop = { installed: { sources: () => ask(null, 'sources', []), call: ask, watch: (cb) => { state.heard = cb; } } };
  // (`repository`: the repositories' side of the desktop app, over one at https://repo.example.org/: its packages, each
  // { manifest, version, next? (what it is once installed: a later version, and the `hosts` that one also reaches) }; installed ones join `sources`, and every page hears.)
  if (spec.repository) {
    const added = [], url = 'https://repo.example.org/index.json';
    const has = (id) => spec.sources.find((s) => s.manifest.id === id);
    const changed = (id) => { state.runner?.([id]); state.heard?.(); };
    const offer = ({ manifest, version, settings, unavailable }) => ({ id: manifest.id, name: manifest.name, adult: manifest.adult, version, installed: has(manifest.id)?.version ?? null, site: 'example.org', from: url, by: 'repo.example.org', ...(has(manifest.id) && settings ? { settings: true } : {}), ...(unavailable ? { unavailable } : {}), ...(has(manifest.id) && has(manifest.id).version !== version ? { update: true } : {}) });
    const answer = () => ({ ok: true, state: { repositories: added.map((url) => ({ url, name: 'repo.example.org' })), sources: spec.repository.filter((s) => added.length || has(s.manifest.id)).map(offer), ...(state.waiting ? { waiting: state.waiting } : {}) } });
    surface.changed = (heard) => { state.runner = heard; };
    globalThis.shioriDesktop.repositories = async (action, ...args) => {
      state.repositories.push([action, ...args]);
      if (action === 'allow' && !args.length) [state.waiting, state.then] = [state.then, undefined];
      if (action === 'icon') return args[0] === 'grown' ? 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=' : null;
      const made = spec.repository.find((s) => s.manifest.id === args[1]);
      if (action === 'add' && !String(args[0]).includes('repo.example.org')) return { ok: false, code: 'no-index' };
      if (action === 'add') added.push(url);
      if (action === 'remove') added.splice(0);
      // (`asks`: what its host asks first; its yes comes back as `allow`, with what to install.)
      if (action === 'install' && state.asks) return { ok: false, code: 'ask', asks: state.asks };
      if (action === 'allow' && args.length) { state.asks = undefined; return globalThis.shioriDesktop.repositories('install', ...args); }
      if (action === 'install') {
        if (has(args[1]) && made.hosts && !args[2]) return { ok: false, code: 'hosts', hosts: made.hosts };
        spec.sources = [...spec.sources.filter((s) => s.manifest.id !== args[1]), { ...made }];
        if (made.next) Object.assign(made, made.next, { next: null });
        changed(args[1]);
      }
      // (Its settings, each as the desktop app answers it; one set to 'refused' isn't kept.)
      if (action === 'settings') return { ...answer(), settings: structuredClone(spec.repository.find((s) => s.manifest.id === args[0]).settings) };
      if (action === 'set') {
        if (Object.values(args[1]).includes('refused')) return { ok: false, code: 'failed' };
        for (const s of spec.repository.find((x) => x.manifest.id === args[0]).settings) {
          if (s.setting.id in args[1]) s.value = s.setting.kind === 'secret' ? args[1][s.setting.id] !== null : args[1][s.setting.id] ?? s.default;
        }
      }
      if (action === 'uninstall') { spec.sources = spec.sources.filter((s) => s.manifest.id !== args[0]); changed(args[0]); }
      return answer();
    };
  }
  // (`signIn`: the desktop app's window signs in here, each press heard with what it was handed.)
  if (spec.signIn) Object.assign(globalThis.shioriDesktop, { sourceSignIn: async (...args) => { state.signIns.push(args); }, sourceSignOut: async (...args) => { state.signOuts.push(args); } });
  // (`passes`: addresses of the site the person's pass, in the window of a page of it, answers anew.)
  if (spec.passes) globalThis.shioriDesktop.sourceCheck = async (...args) => { state.checks.push(args); Object.assign(spec.site, spec.passes); };
  globalThis.__installed = state;
}

async function open(t, path, { sources = SOURCES, site = SITE, helped = [{ id: 'side', name: 'Helper Side', lists: ['latest'], search: true }], signIn = false, passes = null, repository = null, script = SCRIPT } = {}) {
  const ctx = await browser.createBrowserContext();
  t.after(() => ctx.close().catch(() => {}));
  const page = await openPage(ctx, origin);
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await helperSays(page, { sources: [...helped, { id: 'other', name: 'Helper Other', lists: ['latest'], search: false }] });
  await page.evaluateOnNewDocument(install, { sources, site, signIn, passes, repository, script, boot: readFileSync(join(builtSite(), 'source-frame', 'boot.js'), 'utf8') });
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

test('installed sources on Browse: listed before a helper\'s, one of the same id standing, an unreleased one saying so; cards with covers, a search, a grid, an item, each offering Download', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await until(page, () => document.querySelectorAll('.browse-row').length === 4 && document.querySelectorAll('.browse-row a.browse-card').length === 15
    && [...document.querySelectorAll('.browse-row a.browse-card img[src^="blob:"]')].filter((i) => i.complete && i.naturalWidth > 0).length === 15, null, { what: 'the rows, with their covers' });
  const rows = await titles(page);
  assert.deepEqual(rows.map((r) => r.split(' · ')[0]), ['Installed', 'Installed Side', 'Working (unreleased)', 'Helper Other'],
    'the installed ones first, the helper\'s of the same id left out, the one that can\'t run here not listed');
  assert.deepEqual(await page.evaluate(() => globalThis.__installed.sent.filter(([, url]) => url.endsWith('.png')).length), 9, 'each installed card\'s cover asked of its source');
  assert.deepEqual(await page.evaluate(() => globalThis.__helper.asked.filter((m) => m.type === 'EXT_BROWSE' && m.source === 'side')), [], 'nothing asked of the helper for it');

  assert.deepEqual(await page.$$eval('.browse-row', (rs) => rs.map((r) => !!r.querySelector('.browse-row-name [data-slot="legacy"]'))), [false, false, false, true], 'the helper\'s alone tagged');

  // A search: the installed sources' search with the rest.
  await submit(page, 'cats');
  await until(page, () => document.querySelectorAll('[data-searched] .browse-row').length > 0 && !document.querySelector('[data-searched] [data-slot="spinner"]'), null, { what: 'the search' });
  assert.ok((await page.$$eval('[data-searched] .browse-row a.browse-card', (cs) => cs.map((c) => c.textContent))).includes('Found cats'));

  // A grid: its cards' details and ids, and their Download.
  await page.goto(`${origin}/browse?source=inst&list=popular`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === 3, null, { what: 'the grid' });
  const first = await page.$eval('.browse-grid .browse-card[data-ref="one"]', (c) => ({ id: c.querySelector('.card-id')?.textContent, text: c.textContent, download: !!c.querySelector('.card-btn-dl') }));
  assert.equal(first.id, 'one');
  assert.match(first.text, /12/, 'its page count');
  assert.match(first.text, /Ann/, 'its artist');
  assert.equal(first.download, true, 'its Download');

  // The source menu's rows: the one that isn't installed tagged, as its row on the front is; the header's own box never.
  assert.deepEqual(await page.$$eval('header [data-slot="legacy"]', (l) => l.length), 0);
  await page.click('#browseSourceNav');
  await until(page, () => document.querySelectorAll('[role="option"]').length === 4, null, { what: 'the menu' });
  assert.deepEqual(await page.$$eval('[role="option"]', (os) => os.map((o) => !!o.querySelector('[data-slot="legacy"]'))), [false, false, false, true]);
  await page.keyboard.press('Escape');

  // An item: its title, its Japanese one, its chapters, the paid one locked; Read and Download.
  await page.goto(`${origin}/browse?source=inst&item=one`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-item li[data-ref]').length === 2, null, { what: 'the item' });
  assert.deepEqual(await page.evaluate(() => ({
    title: document.querySelector('.browse-item h1').textContent, japanese: document.querySelector('.ov-subtitle')?.textContent,
    read: !!document.getElementById('browseRead'), download: !!document.getElementById('browseDownload'),
    rows: [...document.querySelectorAll('.browse-item li[data-ref]')].map((li) => [li.textContent, li.hasAttribute('data-locked'), li.querySelector('button.browse-chapter')?.disabled ?? null]),
  })), { title: 'One', japanese: 'ワン', read: true, download: true, rows: [['#2', true, null], ['#1 Start', false, false]] });
  assert.deepEqual(await page.evaluate(() => globalThis.__installed.opened), ['inst'], 'one frame for each source asked, opened once in this page');

  // Settings lists it by its name, as it lists every source.
  await page.goto(`${origin}/settings`, { waitUntil: 'load' });
  await until(page, () => !!document.getElementById('navBrowse'), null, { what: 'the Browse panel\'s entry' });
  await until(page, () => { const p = document.getElementById('panelBrowse'); if (!p.classList.contains('active')) document.getElementById('navBrowse').click(); return p.classList.contains('active'); }, null, { what: 'Browse shown' });
  await until(page, () => document.querySelectorAll('#browseSources [data-source]').length === 4, null, { what: 'its sources' });
  assert.deepEqual(await page.$$eval('#browseSources [data-source]', (rows) => rows.map((r) => [r.dataset.source, r.textContent])),
    [['inst', 'Installed'], ['side', 'Installed Side'], ['work', 'Working (unreleased)'], ['other', 'Helper Other Legacy']], 'one that isn\'t installed is tagged');
});

// Signing in: one source whose site is signed in to in the desktop app's window, and one whose sign-in is by a key,
// which no window takes; an item of each the site answers only to someone signed in.
const SIGN_SOURCES = [
  { manifest: manifest('inst', 'Installed', { auth: { kind: 'window', unlocks: ['adult'], page: 'https://api.example.org/login', cookies: ['example.org'] } }) },
  { manifest: manifest('keyed', 'Keyed', { settings: [{ id: 'key', name: 'API key', kind: 'secret' }],
    auth: { kind: 'key', unlocks: ['adult'], key: { setting: 'key', header: 'authorization', on: ['api.example.org'] } } }) }];
const SIGN_SITE = { 'https://api.example.org/item/locked': 'sign-in', 'https://api.example.org/me': { name: 'reader' } };
const panel = (nav, id) => async (page) => {
  await page.goto(`${origin}/settings`, { waitUntil: 'load' });
  await until(page, (nav) => !!document.getElementById(nav), nav, { what: 'the panel\'s entry' });
  await until(page, ([nav, id]) => { const p = document.getElementById(id); if (!p.classList.contains('active')) document.getElementById(nav).click(); return p.classList.contains('active'); }, [nav, id], { what: 'the panel shown' });
};
const panelBrowse = panel('navBrowse', 'panelBrowse'), panelExtension = panel('navOptional', 'panelOptional');
const rowOf = (page, id) => page.$eval(`#browseSources [data-source="${id}"]`, (r) => ({
  account: r.querySelector('[data-slot="account"]')?.textContent ?? null, action: r.querySelector('[data-slot="sign-in"] button')?.dataset.action ?? null }));

test('installed sources signed in to: Browse\'s sign-in line and button for one the desktop app\'s window signs in to, pressing it handing over its id alone; Settings\' signed-in line and sign-out; none for another kind', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=inst&item=locked', { sources: SIGN_SOURCES, site: SIGN_SITE, signIn: true, helped: [] });
  await until(page, () => !!document.querySelector('.browse-item .browse-asked'), null, { what: 'the sign-in line' });
  assert.match(await page.$eval('.browse-item .browse-info', (e) => e.textContent), /Sign-in required\.\s*Sign in/);
  await page.click('.browse-item .browse-asked');
  await until(page, () => globalThis.__installed.signIns.length === 1, null, { what: 'the desktop app asked' });
  await until(page, () => !document.querySelector('.browse-item .browse-asked')?.disabled, null, { what: 'its sign-in done' });
  assert.deepEqual(await page.evaluate(() => globalThis.__installed.signIns), [['inst']], 'its id, and nothing else');
  assert.ok((await page.evaluate(() => globalThis.__installed.sent.map(([id, url]) => `${id} ${url}`))).includes('inst https://api.example.org/me'),
    'who is signed in asked of the source once the window closed');

  // Another kind of sign-in: the line, and no button.
  await page.goto(`${origin}/browse?source=keyed&item=locked`, { waitUntil: 'load' });
  await until(page, () => /Sign-in required/.test(document.querySelector('.browse-item .browse-info')?.textContent ?? ''), null, { what: 'the other\'s line' });
  await until(page, () => globalThis.__installed.opened.includes('keyed'), null, { what: 'asked of the other' });
  assert.equal(await page.$('.browse-item .browse-asked'), null);

  // Settings: who the site said is signed in, and Sign out; none for the other kind.
  await panelBrowse(page);
  await until(page, () => !!document.querySelector('#browseSources [data-source="inst"] [data-slot="account"]'), null, { what: 'its signed-in line' });
  assert.deepEqual(await rowOf(page, 'inst'), { account: 'Signed in as reader', action: 'sign-out' });
  assert.deepEqual(await rowOf(page, 'keyed'), { account: null, action: null });
  await page.click('#browseSources [data-source="inst"] [data-action="sign-out"]');
  await until(page, () => !document.querySelector('#browseSources [data-source="inst"] [data-slot="account"]'), null, { what: 'signed out' });
  assert.deepEqual(await rowOf(page, 'inst'), { account: null, action: 'sign-in' });
  assert.deepEqual(await page.evaluate(() => globalThis.__installed.signOuts), [['inst']], 'its id, and nothing else');
});

// The repositories a person installs sources from, in the desktop app's window.
const answered = (page, text) => until(page, (text) => { const b = [...document.querySelectorAll('[data-notice="dialog"] button')].find((x) => x.textContent === text); if (!b) return false; b.click(); return true; }, text, { what: `"${text}" pressed` });
const offers = (page) => page.$$eval('[data-group]', (groups) => groups.map((g) => [g.dataset.group, ...[...g.querySelectorAll('[data-offer]')].map((r) =>
  [r.dataset.offer, r.querySelector('[data-slot="version"]').textContent, [...r.querySelectorAll('button')].map((b) => b.dataset.action)])]));
// One of an installed source's things to do, chosen in its "more" menu.
const choose = async (page, id, action) => {
  await until(page, (id) => !document.querySelector('[data-slot="menu"]') && !!document.querySelector(`[data-offer="${id}"] [data-action="more"]:not([disabled])`), id, { what: `${id}'s menu to open` });
  await page.click(`[data-offer="${id}"] [data-action="more"]`);
  // (Unrolled over it: what the pointer would press there is the item.)
  await until(page, (action) => {
    const item = document.querySelector(`[data-slot="menu"][data-open] [data-action="${action}"]`), box = item?.getBoundingClientRect();
    return !!box && item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }, action, { what: `${action} in the open menu` });
  await page.click(`[data-slot="menu"] [data-action="${action}"]`);
};
const listedIds = (page) => page.$$eval('#browseSources [data-source]', (rows) => rows.map((r) => r.dataset.source));

test('Settings → Extension: a repository added by its address; its sources searched, installed, updated and removed, each listed for Browse at once; an address that is none says so', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/library', { sources: [], helped: [], site: SIGN_SITE, signIn: true, repository: [{ manifest: SIGN_SOURCES[0].manifest, version: '1', next: { version: '1.1', hosts: ['new.example.net'] } }, { manifest: manifest('grown', 'Grówn Up', { adult: true }), version: '1' }] });
  await panelExtension(page);
  await until(page, () => !!document.getElementById('repositoryAddress') && !!document.querySelector('#repositorySources p[role="status"]'), null, { what: 'the cards' });
  assert.deepEqual(await page.$$eval('#panelOptional > [data-slot="card"]:not([hidden])', (l) => l.slice(0, 2).map((c) => c.id)), ['repositorySources', 'repositories'], 'first in the panel, the sources over the repositories');
  assert.equal(await lineOf(page, '#repositorySources p[role="status"]'), 'Add a repository below to get sources.');
  assert.deepEqual([await page.$('[data-repository]'), await page.$('#sourceSearch')], [null, null]);
  assert.equal(await page.$eval('#repositoryAdd', (b) => b.disabled), true, 'nothing to add yet');

  await page.type('#repositoryAddress', 'https://nothing.example.org');
  await page.keyboard.press('Enter');
  await answered(page, 'Add');
  await until(page, () => document.querySelector('#repositories [role="alert"]')?.textContent === 'No source repository found at this address.', null, { what: 'the line' });
  await page.$eval('#repositoryAddress', (i) => i.select());
  await page.type('#repositoryAddress', 'https://repo.example.org');
  assert.equal(await page.$('#repositories [role="alert"]'), null, 'gone as the address changes');
  await page.click('#repositoryAdd');
  await answered(page, 'Add');
  await until(page, () => document.querySelectorAll('[data-offer]').length === 2, null, { what: 'its sources' });
  assert.equal(await page.$eval('#repositoryAddress', (i) => i.value), '');
  assert.deepEqual(await offers(page), [['available', ['grown', 'v.1', ['install']], ['inst', 'v.1', ['install']]]], 'by name');
  await until(page, () => !!document.querySelector('[data-offer="grown"] [data-slot="source-icon"] img'), null, { what: 'the icon its package names' });
  assert.equal(await page.$eval('[data-offer="grown"] [data-slot="source-icon"]', (i) => i.nextElementSibling.textContent), 'Grówn Up18+v.1', 'right before the name');
  await until(page, () => !document.querySelector('[data-notice="dialog"]'), null, { what: 'the question gone' });
  assert.equal(await page.$eval('[data-offer="inst"] [data-slot="version"]', (v) => v.dataset.tip), 'Added by repo.example.org');

  // Searched as it is typed, accents and case aside.
  await page.type('#sourceSearch', 'GROWN');
  assert.deepEqual((await offers(page)).flatMap(([, ...l]) => l.map(([id]) => id)), ['grown']);
  await page.type('#sourceSearch', 'x');
  assert.equal(await lineOf(page, '#repositorySources p[role="status"]'), 'No results.');
  await page.$eval('#sourceSearch', (i) => i.select());
  await page.keyboard.press('Backspace');
  assert.equal((await page.$$('[data-offer]')).length, 2);

  // Installed: on top, in a group of its own, and listed for Browse with no reload, its Sign in with it.
  await page.click('[data-offer="inst"] [data-action="install"]');
  await until(page, () => !!document.querySelector('#browseSources [data-source="inst"] [data-action="sign-in"]'), null, { what: 'it listed, with its Sign in' });
  assert.deepEqual(await offers(page), [['installed', ['inst', 'v.1', ['update', 'more']]], ['available', ['grown', 'v.1', ['install']]]]);

  // An update that also reaches another site: asked, naming it.
  await page.click('[data-offer="inst"] [data-action="update"]');
  await until(page, () => document.querySelector('[data-notice="dialog"]')?.textContent.includes('new.example.net'), null, { what: 'the new site named' });
  await answered(page, 'Update');
  await until(page, () => !document.querySelector('[data-offer="inst"] [data-action="update"]'), null, { what: 'updated' });
  assert.deepEqual((await offers(page))[0], ['installed', ['inst', 'v.1.1', ['more']]]);

  // Uninstalled: offered again, and installed again from there.
  const gone = () => until(page, () => !document.querySelector('[data-notice="dialog"]'), null, { what: 'the question gone' });
  await gone();
  await choose(page, 'inst', 'uninstall');
  await answered(page, 'Uninstall');
  await until(page, () => !document.querySelector('[data-group="installed"]'), null, { what: 'none installed' });
  assert.deepEqual(await offers(page), [['available', ['grown', 'v.1', ['install']], ['inst', 'v.1.1', ['install']]]]);
  await gone();
  await page.click('[data-offer="inst"] [data-action="install"]');
  await until(page, () => !!document.querySelector('[data-group="installed"] [data-offer="inst"]'), null, { what: 'it installed again' });

  // Its repository removed: it stays, among the installed, until it is uninstalled itself.
  await until(page, () => !document.querySelector('[data-notice="dialog"]'), null, { what: 'the question gone' });
  await page.click('[data-action="remove-repository"]');
  await answered(page, 'Remove');
  await until(page, () => !document.querySelector('[data-repository]'), null, { what: 'the repository gone' });
  assert.deepEqual(await offers(page), [['installed', ['inst', 'v.1.1', ['more']]]]);
  await until(page, () => !document.querySelector('[data-notice="dialog"]'), null, { what: 'the question gone' });
  await choose(page, 'inst', 'uninstall');
  await answered(page, 'Uninstall');
  await until(page, () => !document.querySelector('[data-offer]'), null, { what: 'it gone' });
  assert.deepEqual(await listedIds(page), ['other']);
});

test('Settings → Extension: an installed source\'s settings, in its own words, opened from its menu: only what was changed is kept, at once; Reset puts them back; a key is never shown, replaced or removed', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const settings = [
    { setting: { id: 'languages', name: 'Chapter languages', kind: 'many', options: [{ id: 'en', name: 'English' }, { id: 'fr', name: 'French' }, { id: 'ja', name: 'Japanese' }] }, value: ['en'], default: ['en'] },
    { setting: { id: 'server', name: 'Server', kind: 'one', options: ['near', 'far'] }, value: 'near', default: 'near' },
    { setting: { id: 'whole', name: 'Whole pages', kind: 'toggle' }, value: null, default: null },
    { setting: { id: 'quality', name: 'Quality', kind: 'one', options: [{ id: 'original', name: 'Original' }, { id: 'light', name: 'Light' }] }, value: null, default: null },
    { setting: { id: 'key', name: 'API key', kind: 'secret' }, value: false, default: false },
  ];
  const page = await open(t, '/library', { sources: [], helped: [], repository: [{ manifest: manifest('inst', 'Installed'), version: '1', settings }, { manifest: manifest('plain', 'Plain'), version: '1' }] });
  await panelExtension(page);
  await until(page, () => !!document.getElementById('repositoryAddress') && !!document.querySelector('#repositorySources p[role="status"]'), null, { what: 'the cards' });
  await page.type('#repositoryAddress', 'https://repo.example.org');
  await page.click('#repositoryAdd');
  await answered(page, 'Add');
  await page.evaluate(() => { globalThis.__installed.waiting = { ids: ['plain'], says: { en: 'Turn it on.' }, does: { en: 'Turn on' } };
    globalThis.__installed.then = { ids: ['plain'], says: { en: 'Turn it on for this one.' }, does: { en: 'Turn on' }, each: true }; });
  // Its host asks something first: in the app's dialog, a warning that is no danger; a no leaves it, with nothing said.
  await page.evaluate(() => { globalThis.__installed.asks = { title: { en: 'Allow it?' }, body: { en: 'On the page that opens.' }, ok: { en: 'Go on' } }; });
  const asked = async () => {
    await until(page, () => !document.querySelector('[data-notice="dialog"]') && !!document.querySelector('[data-offer="inst"] [data-action="install"]:not([disabled])'), null, { what: 'inst offered' });
    await page.click('[data-offer="inst"] [data-action="install"]');
    await page.waitForSelector('[data-notice="dialog"] [data-slot="notice-icon"].text-warning');
    return page.$eval('[data-notice="dialog"]', (d) => d.innerText.split(/\n+/));
  };
  assert.deepEqual(await asked(), ['Allow it?', 'On the page that opens.', 'Cancel', 'Go on']);
  await answered(page, 'Cancel');
  assert.deepEqual(await page.evaluate(() => [document.querySelector('[role="alert"]'), document.querySelector('[data-group="installed"]')]), [null, null]);
  await asked();
  await answered(page, 'Go on');
  await until(page, () => !!document.querySelector('[data-group="installed"] [data-offer="inst"]'), null, { what: 'inst installed' });
  for (const id of ['plain']) {
    await until(page, (id) => !document.querySelector('[data-notice="dialog"]') && !!document.querySelector(`[data-offer="${id}"] [data-action="install"]:not([disabled])`), id, { what: `${id} offered` });
    await page.click(`[data-offer="${id}"] [data-action="install"]`);
    await until(page, (id) => !!document.querySelector(`[data-group="installed"] [data-offer="${id}"]`), id, { what: `${id} installed` });
  }
  assert.deepEqual(await offers(page), [['installed', ['inst', 'v.1', ['more']], ['plain', 'v.1', ['more']]]]);
  const inMenu = async (id) => {
    await page.click(`[data-offer="${id}"] [data-action="more"]`);
    await page.waitForSelector('[data-slot="menu"][data-open]');
    const items = await page.$$eval('[data-slot="menu"] [data-slot="menu-item"]', (l) => l.map((i) => i.textContent));
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('[data-slot="menu"]'), null, { what: 'the menu gone' });
    assert.equal(await page.evaluate(() => document.activeElement.closest('[data-offer]')?.dataset.offer), id, 'the keyboard back on what opened it');
    return items;
  };
  assert.deepEqual([await inMenu('inst'), await inMenu('plain')], [['Settings', 'Uninstall'], ['Uninstall']], 'Settings only where there is something to choose');

  // One that waits for something the person turns on is greyed, under a line in its host's words with the button for it.
  const waits = () => page.evaluate(() => ({ line: document.querySelector('[data-group="installed"] [data-slot="sources-waiting"]')?.innerText.split(/\n+/) ?? null,
    at: [...document.querySelectorAll('[data-slot="source-waiting"]')].map((l) => [l.closest('[data-offer]').dataset.offer, l.textContent, getComputedStyle(l).opacity]),
    greyed: [...document.querySelectorAll('[data-offer]')].filter((r) => getComputedStyle(r.firstElementChild.firstElementChild).opacity < 1).map((r) => r.dataset.offer) }));
  assert.deepEqual(await waits(), { line: ['Turn it on.', 'Turn on'], at: [], greyed: ['plain'] });
  await page.click('[data-action="allow"]');
  await until(page, () => !document.querySelector('[data-slot="sources-waiting"]'), null, { what: 'the line gone' });
  // What waits for something the others don't: the line and the button at it.
  assert.deepEqual(await waits(), { line: null, at: [['plain', 'Turn it on for this one.', '1']], greyed: ['plain'] });
  await page.click('[data-offer="plain"] [data-action="allow"]');
  await until(page, () => !document.querySelector('[data-slot="source-waiting"]'), null, { what: 'its line gone' });
  assert.deepEqual(await waits(), { line: null, at: [], greyed: [] });

  const opened = async () => {
    await choose(page, 'inst', 'settings');
    await until(page, () => !!document.getElementById('sourceSettings'), null, { what: 'its settings' });
  };
  const closed = async () => {
    await until(page, () => !document.getElementById('sourceSettings'), null, { what: 'the dialog gone' });
    await until(page, () => document.activeElement?.closest('[data-offer="inst"]') && document.activeElement.dataset.action === 'more', null, { what: 'the keyboard back on what opened it', timeout: 2000 });
  };
  const said = () => page.evaluate(() => window.__installed.repositories.filter(([a]) => a === 'set').map(([, ...args]) => args));
  await opened();
  assert.equal(await page.$eval('#sourceSettingsTitle', (h) => h.textContent), 'Installed settings');
  assert.deepEqual(await page.$$eval('#sourceSettings .choice', (l) => l.map((c) => [c.dataset.choice, c.dataset.kind])), [['languages', 'many'], ['server', 'one'], ['whole', 'toggle'], ['quality', 'one'], ['key', 'secret']]);
  assert.equal(await page.$eval('#sourceSetting-quality', (s) => s.textContent), 'Always ask', 'a quality not chosen is asked at each download');
  assert.deepEqual(await page.$$eval('#sourceSettings .choice-option', (l) => l.map((o) => [o.textContent, !!o.querySelector('[data-checked]')])), [['English', true], ['French', false], ['Japanese', false]]);
  assert.deepEqual(await page.$eval('#sourceSetting-key', (i) => [i.type, i.value, i.placeholder]), ['password', '', '']);
  await page.click('#sourceSettingsSave');
  await closed();
  assert.deepEqual(await said(), [], 'nothing changed, nothing kept');

  await opened();
  await page.click('.choice-option[data-value="fr"]');
  await page.click('.choice[data-choice="whole"] [role="switch"]');
  await page.type('#sourceSetting-key', 'refused');
  await page.click('#sourceSettingsSave');
  await until(page, () => !!document.querySelector('#sourceSettings [role="alert"]'), null, { what: 'the line of what wasn\'t kept' });
  await page.$eval('#sourceSetting-key', (i) => i.select());
  await page.type('#sourceSetting-key', 'made-up-key');
  assert.equal(await page.$('#sourceSettings [role="alert"]'), null);
  await page.click('#sourceSettingsSave');
  await closed();
  assert.deepEqual((await said()).at(-1), ['inst', { languages: ['en', 'fr'], whole: true, key: 'made-up-key' }], 'what was changed alone');

  await opened();
  assert.deepEqual(await page.$eval('#sourceSetting-key', (i) => [i.value, i.placeholder]), ['', 'Saved. Paste a new one to replace it.']);
  assert.equal(await page.$eval('.choice[data-choice="whole"] [role="switch"]', (s) => s.getAttribute('aria-checked')), 'true');
  await page.click('#sourceSettings [data-action="remove-key"]');
  assert.equal(await page.$('#sourceSettings [data-action="remove-key"]'), null);
  await page.click('#sourceSettingsReset');
  await page.click('#sourceSettingsSave');
  await closed();
  assert.deepEqual((await said()).at(-1), ['inst', { key: null, languages: null, whole: null }], 'what was away from its default alone');

  // Closed any other way, nothing is kept.
  const before = (await said()).length;
  await opened();
  await page.click('.choice-option[data-value="ja"]');
  await page.keyboard.press('Escape');
  await closed();
  assert.equal((await said()).length, before);
  if (process.env.SHOT) { await page.click('[data-offer="inst"] [data-action="more"]'); await page.waitForSelector('[data-slot="menu"][data-open]'); await new Promise((r) => setTimeout(r, 400)); await page.screenshot({ path: process.env.SHOT }); }
});

test('Settings → Extension: a source that can\'t run here says why: a newer version is asked for only where one would run it', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/library', { sources: [], repository: [{ manifest: manifest('checked', 'Checked'), version: '1', unavailable: 'here' }, { manifest: manifest('later', 'Later'), version: '1', unavailable: 'update' }] });
  await panelExtension(page);
  await page.type('#repositoryAddress', 'https://repo.example.org');
  await page.click('#repositoryAdd');
  await answered(page, 'Add');
  await until(page, () => document.querySelectorAll('[data-offer]').length === 2, null, { what: 'its sources' });
  assert.deepEqual(await page.$$eval('[data-offer]', (l) => l.map((r) => [r.dataset.offer, r.querySelector('.text-muted-foreground.text-11:last-child').textContent, r.querySelectorAll('button').length])),
    [['checked', 'Only available in a browser extension.', 0], ['later', 'Needs a newer version of Shiori Desktop.', 0]]);
});

test('Settings: no repositories where no window of the desktop app is', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/library');
  await panelExtension(page);
  await until(page, () => !!document.getElementById('offerSection'), null, { what: 'its panel' });
  assert.deepEqual([await page.$('#repositorySources'), await page.$('#repositories')], [null, null]);
});

// A site that asks something of the person first (an age page, a warning): the source's `check` sign, with its page.
const ASKS = { asks: 'Are you over 18?' };
const CHECK_SOURCES = [{ manifest: manifest('inst', 'Installed', { kind: 'works',
  signs: [{ is: 'check', on: ['api.example.org'], text: 'Are you over 18?', page: 'https://api.example.org/age' }] }) }];
const WORK = { ref: 'one', title: { en: 'One' }, category: 'manga', length: 2 };
const lineOf = (page, within) => page.$eval(within, (e) => e.textContent);

test('a site that asks something of the person first: its line and Open site, on a list, an item and a Read; pressing it hands over the page, and what failed is read again', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const asked = (page) => until(page, () => !!document.querySelector('.browse-asked[data-action="open-site"]'), null, { what: 'Open site' });
  const site = { 'https://api.example.org/list/popular': ASKS, 'https://api.example.org/item/one': ASKS };
  const passes = { 'https://api.example.org/list/popular': [card('one', 'One')], 'https://api.example.org/item/one': WORK };
  const handed = (page) => page.evaluate(() => globalThis.__installed.checks);

  // A row of the front page, then an item, each in a page of its own.
  const front = await open(t, '/browse', { sources: CHECK_SOURCES, site, passes, helped: [] });
  await asked(front);
  assert.match(await lineOf(front, '.browse-failure'), /^This site wants you to confirm something first\.\s*Open site$/);
  await front.click('.browse-asked');
  await until(front, () => !document.querySelector('.browse-failure') && !!document.querySelector('.browse-run .browse-card'), null, { what: 'the row read again' });
  assert.deepEqual(await handed(front), [['inst', 'https://api.example.org/age']]);

  const item = await open(t, '/browse?source=inst&item=one', { sources: CHECK_SOURCES, site, passes, helped: [] });
  await asked(item);
  await item.click('.browse-asked');
  await until(item, () => !!document.getElementById('browseRead'), null, { what: 'the item read again' });
  assert.deepEqual(await handed(item), [['inst', 'https://api.example.org/age']]);

  // Its pages alone behind it: said once Read is pressed, and reading goes on once passed.
  const read = await open(t, '/browse?source=inst&item=one', { sources: CHECK_SOURCES, helped: [],
    site: { ...site, 'https://api.example.org/item/one': WORK, 'https://api.example.org/pages/one': ASKS },
    passes: { 'https://api.example.org/pages/one': pictures('one', 2) } });
  await until(read, () => !!document.getElementById('browseRead') && !document.getElementById('browseRead').disabled, null, { what: 'Read' });
  await read.click('#browseRead');
  await asked(read);
  await read.click('.browse-asked');
  await until(read, () => location.pathname.startsWith('/reader'), null, { what: 'the reader, once passed' });

  // Where no window can show the site: the line alone.
  const none = await open(t, '/browse?source=inst&item=one', { sources: CHECK_SOURCES, site, helped: [] });
  await until(none, () => /confirm something first/.test(document.querySelector('.browse-item .browse-failure')?.textContent ?? ''), null, { what: 'the line' });
  assert.equal(await none.$('.browse-asked'), null);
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
    document.querySelector('li[data-ref="one-1"] .browse-chapter-download').disabled]), [true, true, false], 'Read, and Download');

  // A chapter's row: its gallery made, its page count its page list's; pages 1 to 4 stored, nearest first, under the
  // template's keys, and drawn.
  await page.click('li[data-ref="one-1"] button.browse-chapter');
  const chapter = await inReader(page, 12);
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 4, chapter, { what: 'four pages stored' });
  await until(page, () => document.querySelector('#stripView .page-wrap[data-page="1"] img')?.naturalWidth > 0, null, { what: 'page 1 drawn' });
  await sleep(500);
  assert.deepEqual(await storedOf(page, chapter), [1, 2, 3, 4].map((n) => [n, `inst://one-1/${n}.png`]));
  assert.deepEqual(await picturesAsked(page, 'one-1'), [1, 2, 3, 4], 'the page on screen first, then outwards');
  assert.equal(await page.evaluate(() => globalThis.__installed.sent.filter(([, url]) => url.includes('/pages/')).length), 1, 'its page list asked once, with what its chapter kept');
  assert.deepEqual(await page.evaluate(async (gid) => {
    const m = await (await import('/app/js/api.js')).meta.get(gid);
    return [m.source, m.sourceId, m.numPages, m.seriesSourceId, m.sourceMetadata, m.seriesSourceMetadata, m.sourceVersions];
  }, chapter), ['inst', 'one-1', 12, 'one', { at: 'c1' }, { at: 'one' }, { source: 1, spec: '1.2' }]);

  // Turned on to page 9: a newer place taking over, what is missing around it asked, page 9 first, then outwards.
  await page.evaluate(() => document.querySelector('#stripView .page-wrap[data-page="9"]').scrollIntoView({ block: 'start' }));
  await until(page, async (gid) => { const have = (await (await import('/app/js/api.js')).pages.list(gid)).map((p) => p.pageNum); return [6, 7, 8, 9, 10, 11, 12].every((n) => have.includes(n)); },
    chapter, { what: 'pages 6 to 12 stored' });
  await sleep(500);
  assert.deepEqual(await picturesAsked(page, 'one-1'), [1, 2, 3, 4, 9, 10, 8, 11, 7, 12, 6]);
  assert.deepEqual(await storedOf(page, chapter), [1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12].map((n) => [n, `inst://one-1/${n}.png`]));

  // Read again from its row: the same gallery.
  await go(page, '/browse?source=inst&item=one');
  await until(page, () => !!document.querySelector('li[data-ref="one-1"] button.browse-chapter'), null, { what: 'the item again' });
  await page.click('li[data-ref="one-1"] button.browse-chapter');
  assert.equal(await inReader(page, 12), chapter, 'made once, found again');

  // A work's page tile: read from that page.
  await go(page, '/browse?source=wk&item=w1');
  await until(page, () => document.querySelectorAll('.browse-thumb canvas').length === 10, null, { what: 'its pages\' tiles' });
  assert.ok(await page.$('#browseDownload'), 'its Download');
  await page.click('.browse-thumb[data-page="5"]');
  const work = await inReader(page, 10);
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 7, work, { what: 'pages 2 to 8 stored' });
  await sleep(500);
  assert.deepEqual(await picturesAsked(page, 'w1'), [5, 6, 4, 7, 3, 8, 2], 'from the page pressed');
  assert.deepEqual(await storedOf(page, work), [2, 3, 4, 5, 6, 7, 8].map((n) => [n, `today-wk://w1/${n}.png`]), 'under the source\'s own template');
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
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 4, made, { what: 'pages 2 to 4 stored' });
  await sleep(500);
  assert.deepEqual(await storedOf(page, made), [1, 2, 3, 4].map((n) => [n, `today-wk://w2/${n}.png`]));
  assert.deepEqual(await picturesAsked(page, 'w2'), [2, 3, 4], 'the page stored not asked for again');
  assert.equal(await count(), before, 'no gallery made');

  // The reader's position: never on the bridge for the installed source's galleries; on it for a helper's.
  await go(page, '/browse?source=other&item=other-latest-0');
  await until(page, () => !!document.getElementById('browseRead') && !document.getElementById('browseRead').disabled, null, { what: 'the helper\'s item' });
  await page.click('#browseRead');
  const helped = await inReader(page, 5);
  await until(page, (gid) => globalThis.__helper.asked.some((m) => m.type === 'EXT_READER_POSITION' && m.galleryId === gid), helped, { what: 'the helper told' });
  assert.deepEqual((await positions(page)).filter((gid) => [chapter, work, made].includes(gid)), [], 'the installed source\'s galleries kept off the bridge');
});

// A picture served scrambled: a made-up one of TILE_W × TILE_H, every pixel its own colour, its top cut in tiles of
// TILE and served shuffled (the tile shown at place i is the original's SHUFFLE[i]), its bottom rows left as they are;
// the source puts it back with h.arrange, a move for each tile.
const [TILE_W, TILE_H, TILE] = [48, 36, 16];
const SHUFFLE = [4, 0, 5, 2, 1, 3];
const tileAt = (i) => [(i % 3) * TILE, Math.floor(i / 3) * TILE];
const colourAt = (x, y) => [(x * 5) & 255, (y * 7) & 255, (x * 13 + y * 29) & 255];
const scrambledAt = (x, y) => {
  if (y >= 2 * TILE) return colourAt(x, y);
  const [sx, sy] = tileAt(Math.floor(y / TILE) * 3 + Math.floor(x / TILE)), [ox, oy] = tileAt(SHUFFLE[Math.floor(y / TILE) * 3 + Math.floor(x / TILE)]);
  return colourAt(ox + x - sx, oy + y - sy);
};
const TILE_MOVES = SHUFFLE.map((j, i) => [...tileAt(i), TILE, TILE, ...tileAt(j)]);
// A PNG of RGB pixels, made here.
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
function pngOf(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb(x, y), y * (w * 3 + 1) + 1 + x * 3);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const TILE_SCRIPT = `globalThis.source = (h) => ({
  async item(ref) { return (await h.fetch('https://api.example.org/item/' + ref, { as: 'json' })).json; },
  async pages(ref) { return (await h.fetch('https://api.example.org/pages/' + ref, { as: 'json' })).json.map((picture) => ({ picture })); },
  async page(picture) { return h.arrange(await h.picture(picture), ${JSON.stringify(TILE_MOVES)}); },
  derive(kept) { return { ref: String(kept.ref), title: String(kept.ref) }; },
});`;

test('installed sources put pictures back: a page served in shuffled tiles, downloaded, is stored as the original, pixel for pixel at its own size, without loss', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const site = {
    'https://api.example.org/item/t1': { ref: 't1', title: { en: 'Tiles' }, counts: { pages: 1 } },
    'https://api.example.org/pages/t1': ['https://img.cdn.example.net/t1/1.png'],
    'https://img.cdn.example.net/t1/1.png': { png: pngOf(TILE_W, TILE_H, scrambledAt).toString('base64') },
  };
  const page = await open(t, '/browse?source=wk&item=t1', { sources: [{ manifest: manifest('wk', 'Tiles', { kind: 'works', gives: [] }) }], site, script: TILE_SCRIPT, helped: [] });
  await until(page, () => !!document.getElementById('browseDownload') && !document.getElementById('browseDownload').disabled, null, { what: 'Download' });
  await page.click('#browseDownload');
  const gid = await until(page, async () => {
    const api = await import('/app/js/api.js');
    const [found] = await api.galleries.findSource(['t1'], 'wk');
    return found && (await api.pages.list(found.gid)).length === 1 && found.gid;
  }, null, { what: 'its page stored' });
  const stored = await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    const blob = await api.pages.blob(gid, 1), bytes = new Uint8Array(await blob.arrayBuffer()), view = new DataView(bytes.buffer), chunks = [];
    for (let at = 12; at + 8 <= bytes.length; at += 8 + view.getUint32(at + 4, true) + (view.getUint32(at + 4, true) & 1)) chunks.push(String.fromCharCode(...bytes.subarray(at, at + 4)));
    const bitmap = await createImageBitmap(blob);
    const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    g.drawImage(bitmap, 0, 0);
    return { key: (await api.pages.list(gid))[0].url, riff: String.fromCharCode(...bytes.subarray(0, 4), ...bytes.subarray(8, 12)), chunks,
      size: [bitmap.width, bitmap.height], pixels: [...g.getImageData(0, 0, bitmap.width, bitmap.height).data] };
  }, gid);
  assert.equal(stored.key, 'wk://t1/1.webp', 'under the template\'s key, as what it is');
  assert.equal(stored.riff, 'RIFFWEBP');
  assert.ok(stored.chunks.includes('VP8L') && !stored.chunks.includes('VP8 '), `a lossless WebP (its chunks: ${stored.chunks})`);
  assert.deepEqual(stored.size, [TILE_W, TILE_H], 'at its own size');
  const wrong = [];
  for (let y = 0; y < TILE_H; y++) for (let x = 0; x < TILE_W; x++) {
    const at = (y * TILE_W + x) * 4;
    if (JSON.stringify(stored.pixels.slice(at, at + 4)) !== JSON.stringify([...colourAt(x, y), 255])) wrong.push([x, y]);
  }
  assert.deepEqual(wrong.slice(0, 5), [], `every pixel the original's (${wrong.length} not)`);
  assert.deepEqual(await page.evaluate(() => globalThis.__installed.sent.map(([, url]) => url).filter((url) => url.endsWith('.png'))), ['https://img.cdn.example.net/t1/1.png'], 'its picture asked once');
});

// Download: a series of two chapters to download and a locked one, and two works of 12 pages; one picture asked at a
// time, so a download's bar moves a page at a time.
const ONE_AT_A_TIME = { pace: { interval: 20, images: 1, basis: { from: 'default' } } };
const DOWNLOAD_SOURCES = [{ manifest: manifest('inst', 'Installed', ONE_AT_A_TIME) },
  { manifest: manifest('wk', 'Works', { kind: 'works', ...ONE_AT_A_TIME }) }];
const DOWNLOAD_SITE = {
  'https://api.example.org/item/s1': { ref: 's1', title: { en: 'Series one' }, cover: 'https://img.cdn.example.net/s1.png', extra: { at: 's1' },
    chapters: [{ ref: 's1-1', number: 1, extra: { at: 'c1' } }, { ref: 's1-2', number: 2, lock: { kind: 'paid' }, extra: { at: 'c2' } }, { ref: 's1-3', number: 3, extra: { at: 'c3' } }] },
  'https://api.example.org/pages/s1-1/c1': pictures('s1-1', 5),
  'https://api.example.org/pages/s1-3/c3': pictures('s1-3', 5),
  ...Object.fromEntries(['d1', 'd2'].flatMap((ref) => [[`https://api.example.org/item/${ref}`, { ref, title: { en: `Work ${ref}` }, counts: { pages: 12 }, extra: { at: ref } }],
    [`https://api.example.org/pages/${ref}/${ref}`, pictures(ref, 12)]])),
  ...Object.fromEntries([pictures('s1-1', 5), pictures('s1-3', 5), pictures('d1', 12), pictures('d2', 12), ['https://img.cdn.example.net/s1.png']]
    .flat().map((url) => [url, 'png'])),
};
// Every word on the jobs channel about a download, from now on (in the page: globalThis.__news).
const hear = (page) => page.evaluate(async () => {
  globalThis.__news = [];
  (await import('/app/js/platform.js')).jobs.subscribe((e) => { if (e?.kind === 'download' && e.status) globalThis.__news.push({ ...e }); });
});
// What `selectors` show, each time it changes, from now on (in the page: globalThis.__shown).
const watch = (page, selectors) => page.evaluate((selectors) => {
  globalThis.__shown = [];
  clearInterval(globalThis.__watching);
  globalThis.__watching = setInterval(() => {
    const now = selectors.map((s) => { const el = document.querySelector(s); return el ? [el.textContent, el.closest('.browse-job-bar')?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow') ?? null] : null; });
    if (JSON.stringify(now) !== JSON.stringify(globalThis.__shown.at(-1))) globalThis.__shown.push(now);
  }, 10);
}, selectors);
// A question's button named `label` pressed, once it shows; the question's words.
const press = (page, label) => until(page, (label) => {
  const box = document.querySelector('[role="dialog"], [role="alertdialog"]');
  const b = box && [...box.querySelectorAll('button')].find((x) => x.textContent.trim() === label);
  return !!b && (b.click(), box.textContent);
}, label, { what: `the question's ${label}` });

test('installed sources downloaded: a work from its view, its bar moving up to whole; a series\' chapters in order, each row its own job; stopped and started again, carrying on; nothing on the bridge', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=wk&item=d1', { sources: DOWNLOAD_SOURCES, site: DOWNLOAD_SITE, helped: [{ id: 'inst', name: 'Helper Installed', lists: ['latest'], search: false }] });
  await page.setViewport({ width: 1280, height: 900 });
  await hear(page);

  // A work from its view: the bar's numbers moving a page at a time, its fill with them and never back, whole only at
  // the end; then the work in the library, whole, under the source's keys, its page count written.
  await until(page, () => !!document.getElementById('browseDownload') && !document.getElementById('browseDownload').disabled, null, { what: 'Download' });
  await page.evaluate(() => { globalThis.__installed.slow = 60; });
  await watch(page, ['.browse-item-job .browse-job']);
  await page.click('#browseDownload');
  await until(page, () => !!document.querySelector('.browse-held'), null, { what: 'In library' });
  const d1 = await until(page, async () => (await (await import('/app/js/api.js')).galleries.findSource(['d1'], 'wk'))[0]?.gid, null, { what: 'd1 made' });
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 12, d1, { what: 'd1 whole' });
  const shown = (await page.evaluate(() => globalThis.__shown)).flatMap(([s]) => (s ? [s] : []))
    .map(([words, now]) => [Number(words.match(/^(\d+) \/ 12/)?.[1] ?? NaN), Number(now)]).filter(([n]) => !Number.isNaN(n));
  const counts = [...new Set(shown.map(([n]) => n))];
  assert.ok(counts.filter((n) => n > 0 && n < 12).length >= 6, `the numbers move a page at a time (${counts})`);
  assert.deepEqual(counts, counts.toSorted((a, b) => a - b), 'never back');
  const fills = shown.map(([, now]) => now);
  assert.deepEqual(fills, fills.toSorted((a, b) => a - b), `its fill never back (${fills})`);
  assert.ok(shown.every(([n, now]) => n === 12 || now < 100), 'whole only at the end');
  assert.deepEqual(await storedOf(page, d1), Array.from({ length: 12 }, (_, i) => [i + 1, `wk://d1/${i + 1}.png`]));
  assert.deepEqual(await page.evaluate(async (gid) => { const api = await import('/app/js/api.js'); return [!!(await api.galleries.get(gid)).temp, (await api.meta.get(gid)).numPages]; }, d1), [false, 12], 'the library\'s');
  assert.deepEqual(await picturesAsked(page, 'd1'), Array.from({ length: 12 }, (_, i) => i + 1), 'in order, each once');
  const d1News = await page.evaluate((gid) => globalThis.__news.filter((e) => e.gid === gid).map((e) => [e.status, e.done, e.total, e.skipped]), d1);
  assert.deepEqual(d1News.at(-1), ['done', 12, 12, 0]);
  assert.ok(d1News.slice(0, -1).every(([status]) => status === 'progress'), 'under way until done');

  // A work stopped part-way (its pictures from page 5 on held): it keeps what it stored; started again, its first word
  // is where it stood, it asks for no page it holds, and ends whole.
  await go(page, '/browse?source=wk&item=d2');
  await until(page, () => document.querySelector('.browse-item h1')?.textContent === 'Work d2' && !document.getElementById('browseDownload').disabled, null, { what: 'd2\'s Download' });
  await page.evaluate(() => { globalThis.__installed.slow = 0; globalThis.__installed.holdFrom = 5; });
  await page.click('#browseDownload');
  const d2 = await until(page, async () => {
    const api = await import('/app/js/api.js');
    const [found] = await api.galleries.findSource(['d2'], 'wk');
    return found && (await api.pages.list(found.gid)).length === 4 && /^4 \/ 12/.test(document.querySelector('.browse-item-job .browse-job')?.textContent ?? '') && found.gid;
  }, null, { what: 'four pages stored, said' });
  await until(page, () => document.getElementById('browseDownload').classList.contains('cancelling'), null, { what: 'its Stop' });
  await page.click('#browseDownload');
  await page.evaluate(() => globalThis.__installed.release());
  const kept = await until(page, async (gid) => {
    const rows = await (await import('/app/js/platform.js')).jobs.current();
    return rows.find((r) => String(r.gid) === gid && r.kind === 'download')?.status === 'cancelled' && (await (await import('/app/js/api.js')).pages.list(gid)).length;
  }, d2, { what: 'cancelled' });
  await sleep(500);
  assert.equal((await storedOf(page, d2)).length, kept, 'nothing stored after it ended');
  assert.ok(kept >= 4 && kept < 12, `stopped part-way (${kept})`);
  await until(page, () => !document.getElementById('browseDownload').classList.contains('cancelling') && !document.getElementById('browseDownload').disabled, null, { what: 'Download again' });
  const before = await page.evaluate((gid) => globalThis.__news.filter((e) => e.gid === gid).length, d2);
  await page.click('#browseDownload');
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 12, d2, { what: 'd2 whole' });
  const again = await until(page, ([gid, before]) => { const news = globalThis.__news.filter((e) => e.gid === gid).slice(before); return news.at(-1)?.status === 'done' && news.map((e) => [e.status, e.done, e.skipped]); }, [d2, before], { what: 'd2 done' });
  assert.deepEqual(again[0], ['progress', kept, kept], `its first word where it stood (${JSON.stringify(again)})`);
  assert.ok(again.every(([, done]) => done >= kept), 'never back to zero');
  assert.deepEqual(again.at(-1), ['done', 12, kept]);
  assert.deepEqual((await picturesAsked(page, 'd2')).filter((n) => n <= 4), [1, 2, 3, 4], 'no page it held asked again');

  // A series' chapters chosen: each made the library's, one series, downloaded in the series' order, the locked one
  // never asked; each row drawing its own job: the first under way while the next waits for it.
  await go(page, '/browse?source=inst&item=s1');
  await until(page, () => document.querySelectorAll('.browse-item li[data-ref]').length === 3 && !!document.getElementById('browseDownload'), null, { what: 'the chapters' });
  await page.evaluate(() => { globalThis.__installed.slow = 100; });
  await watch(page, ['li[data-ref="s1-1"] .browse-job', 'li[data-ref="s1-3"] .browse-job']);
  await page.click('#browseDownload');
  await pickIn(page, 'chapters', 'All chapters');
  assert.match(await press(page, 'Download'), /To download: 2/, 'the two not locked');
  assert.match(await press(page, 'Download'), /Download all chapters\?/);
  const made = (ref) => until(page, async (ref) => (await (await import('/app/js/api.js')).galleries.findSource([ref], 'inst'))[0]?.gid, ref, { what: `${ref} made` });
  const [c1, c3] = [await made('s1-1'), await made('s1-3')];
  await until(page, async (ids) => {
    const api = await import('/app/js/api.js');
    return (await Promise.all(ids.map((id) => api.pages.list(id)))).every((p) => p.length === 5);
  }, [c1, c3], { what: 'both chapters whole' });
  const rows = await page.evaluate(() => globalThis.__shown);
  assert.ok(rows.some(([one, three]) => /^\d \/ 5/.test(one?.[0] ?? '') && three?.[0] === 'Waiting for the download before it…'),
    `the first under way while the next waits (${JSON.stringify(rows)})`);
  assert.ok(rows.some(([, three]) => /^\d \/ 5/.test(three?.[0] ?? '')), 'the next under way in its own row');
  const sent = await page.evaluate(() => globalThis.__installed.sent.map(([, url]) => url));
  const at = (ref) => sent.flatMap((url, i) => (url.startsWith(`https://img.cdn.example.net/${ref}/`) ? [i] : []));
  assert.ok(Math.max(...at('s1-1')) < Math.min(...at('s1-3')), 'the first chapter\'s pictures before the next\'s');
  assert.deepEqual([await picturesAsked(page, 's1-1'), await picturesAsked(page, 's1-3'), await picturesAsked(page, 's1-2')], [[1, 2, 3, 4, 5], [1, 2, 3, 4, 5], []]);
  assert.deepEqual(await page.evaluate(async (ids) => {
    const api = await import('/app/js/api.js');
    const s = await api.series.resolve(ids[0]);
    return [s.chapters.map((c) => String(c.id)).filter((id) => ids.includes(id)), ...await Promise.all(ids.map(async (id) => [!!(await api.galleries.get(id)).temp, (await api.meta.get(id)).numPages]))];
  }, [c1, c3]), [[c1, c3], [false, 5], [false, 5]], 'one series, in order, each the library\'s with its page count');

  // In the library its galleries offer Download too (Replace with Shift), as any that can be downloaded: on their cards,
  // and on their series' page; pressed, a gallery is downloaded by the app.
  await page.evaluate(async (gid) => { const api = await import('/app/js/api.js'); const [first] = await api.pages.list(gid); await api.pages.prune(gid, (await api.pages.list(gid)).filter((p) => p.url !== first.url).map((p) => p.url)); }, d1);
  await go(page, '/');
  const cards = () => page.$$eval('.card-btn-dl', (bs) => bs.map((b) => [b.dataset.tip, b.dataset.tipShift]).sort());
  await until(page, () => document.querySelectorAll('.card-btn-dl').length >= 3, null, { what: 'the library\'s cards' });
  assert.ok((await cards()).every(([tip, shift]) => /^(Download all|Fetch metadata)/.test(tip) && shift === 'Replace images from CBZ'), JSON.stringify(await cards()));
  const asked = (await picturesAsked(page, 'd1')).length;
  await page.click(`.card-btn-dl[data-id="${d1}"]`);
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 12, d1, { what: 'd1 whole again' });
  assert.equal((await picturesAsked(page, 'd1')).length, asked + 1, 'the page it lacked alone');
  await go(page, `/overview?g=${c1}`);
  await until(page, () => !!document.getElementById('ovDownload'), null, { what: 'the series\' Download' });

  // Nothing of it on the bridge: no download asked of the helper, and no word naming one of its galleries.
  const gids = [d1, d2, c1, c3].map(String);
  assert.deepEqual(await page.evaluate((gids) => globalThis.__helper.asked.filter((m) => m.type === 'EXT_DOWNLOAD' || gids.some((gid) => JSON.stringify(m).includes(gid))), gids), []);
});

// A source whose pictures come in two qualities (its setting `quality`), its site's reader showing the lighter.
const QUALITY = { id: 'quality', name: 'Quality', kind: 'one', options: [{ id: 'original', name: 'Original' }, { id: 'light', name: 'Light' }], default: 'light' };
const QUALITY_SCRIPT = SCRIPT.replace(/async pages\(ref, kept\) \{.*\n/, `async pages(ref) { const q = await h.setting('quality'); return [1, 2, 3].map((n) => ({ picture: 'https://img.cdn.example.net/' + q + '/' + ref + '/' + n + '.png' })); },\n`);
const QUALITY_SITE = { 'https://api.example.org/item/q1': { ref: 'q1', title: { en: 'Work q1' }, counts: { pages: 3 }, extra: { at: 'q1' } },
  ...Object.fromEntries(['original', 'light'].flatMap((q) => [1, 2, 3].map((n) => [`https://img.cdn.example.net/${q}/q1/${n}.png`, 'png']))) };

test('a source with more than one quality: Download asks which, till one is remembered; asked again in another, every page is that one\'s', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=wk&item=q1', { sources: [{ manifest: manifest('wk', 'Works', { kind: 'works', settings: [QUALITY] }) }], site: QUALITY_SITE, helped: [], script: QUALITY_SCRIPT });
  const asked = () => page.evaluate(() => globalThis.__installed.sent.splice(0).map(([, url]) => url).filter((u) => u.endsWith('.png')).map((u) => u.replace('https://img.cdn.example.net/', '')));
  const all = (q) => [1, 2, 3].map((n) => `${q}/q1/${n}.png`);
  const question = async () => {
    await until(page, () => !!document.querySelector('[data-notice="dialog"]'), null, { what: 'the question' });
    return page.$eval('[data-notice="dialog"]', (d) => ({ title: d.querySelector('h2').textContent, radios: [...d.querySelectorAll('[data-slot="option-card"]')].map((c) => [c.textContent, c.querySelector('[role="radio"]').getAttribute('aria-checked')]), remember: d.querySelector('label:not([data-slot="option-card"])')?.textContent ?? null }));
  };
  const gone = () => until(page, () => !document.querySelector('[data-notice="dialog"]'), null, { what: 'the question gone' });
  const pick = (name) => page.$$eval('[data-notice="dialog"] [data-slot="option-card"]', (l, name) => l.find((r) => r.textContent === name).click(), name);

  await until(page, () => !!document.getElementById('browseDownload') && !document.getElementById('browseDownload').disabled, null, { what: 'Download' });
  await page.click('#browseDownload');
  assert.deepEqual(await question(), { title: 'Picture quality', radios: [['Original', 'true'], ['Light', 'false']], remember: 'Remember my choice' });
  await press(page, 'Cancel');
  await gone();
  assert.deepEqual(await page.evaluate(async () => (await (await import('/app/js/api.js')).galleries.findSource(['q1'], 'wk')).length), 0, 'cancelled, nothing is made');
  await asked();
  await page.click('#browseDownload');
  await question();
  await press(page, 'Download');
  const gid = await until(page, async () => (await (await import('/app/js/api.js')).galleries.findSource(['q1'], 'wk'))[0]?.gid, null, { what: 'its gallery' });
  const quality = () => page.evaluate(async (gid) => (await (await import('/app/js/api.js')).meta.get(gid)).quality ?? null, gid);
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 3, gid, { what: 'it whole' });
  assert.equal(await quality(), 'original');
  assert.deepEqual((await asked()).toSorted(), all('original'));

  // From the library, whole: one question for both, its own quality picked; another, remembered, takes every page anew.
  await page.evaluate(() => { globalThis.history.pushState({}, '', '/library'); dispatchEvent(new PopStateEvent('popstate')); });
  await until(page, (gid) => !!document.querySelector(`#grid > .card [data-id="${gid}"]`), gid, { what: 'its card' });
  const again = () => page.evaluate((gid) => document.querySelector(`#grid > .card [data-id="${gid}"]`).closest('.card').querySelector('.card-btn-dl').click(), gid);
  await again();
  const said = await question();
  assert.deepEqual([said.radios, said.remember], [[['Original', 'true'], ['Light', 'false']], 'Remember my choice']);
  assert.notEqual(said.title, 'Picture quality', 'it says it is a download again');
  await pick('Light');
  await page.click('[data-notice="dialog"] label:not([data-slot="option-card"])');
  await page.$$eval('[data-notice="dialog"] button', (l) => l.filter((b) => !b.getAttribute('role')).at(-1).click());
  await until(page, async (gid) => ((await (await import('/app/js/api.js')).meta.get(gid)).quality) === 'light', gid, { what: 'it in the other quality' });
  assert.deepEqual((await asked()).toSorted(), all('light'));
  assert.deepEqual(await page.evaluate(() => globalThis.__installed.chosen), { quality: 'light' }, 'remembered');

  // Remembered, it is asked no more: only that it is a download again.
  const ready = async () => { await gone(); await until(page, (gid) => !document.querySelector(`#grid > .card [data-id="${gid}"]`)?.closest('.card').querySelector('.card-btn-dl').disabled, gid, { what: 'its Download' }); };
  await ready();
  await again();
  assert.deepEqual((await question()).radios, []);
  await press(page, 'Cancel');
  await gone();

  // Translated, its pages in another quality take the translations with them: asked first, and cancelled nothing changes.
  await page.evaluate(async (gid) => { globalThis.__installed.chosen = { quality: 'original' }; await (await import('/app/js/api.js')).galleries.mutate(gid, { translated: true }); }, gid);
  await sleep(500);   // the card reads the change
  await again();
  await question();
  await page.$$eval('[data-notice="dialog"] button', (l) => l.at(-1).click());
  await until(page, () => /Replace the translated pages/.test(document.querySelector('[data-notice="dialog"] h2')?.textContent ?? ''), null, { what: 'the question of its translations' });
  await press(page, 'Cancel');
  await gone();
  assert.deepEqual(await asked(), []);
  assert.equal(await quality(), 'light');
});

// A series in three languages, each listed as it is asked for: eight chapters in English, three in French; German fails.
const LANGUAGES = { id: 'languages', name: 'Chapter languages', kind: 'many', options: [{ id: 'en', name: 'English' }, { id: 'fr', name: 'French' }, { id: 'de', name: 'German' }], default: ['en'] };
const VERSIONS_SCRIPT = SCRIPT.replace(/async item\(ref\) \{.*\n/, `async item(ref) { return (await h.fetch('https://api.example.org/item/' + ref + '/' + (await h.setting('languages'))[0], { as: 'json' })).json; },\n`)
  .replace(/async pages\(ref, kept\) \{.*\n/, `async pages(ref) { return Array.from({ length: 10 }, (_, i) => ({ picture: 'https://img.cdn.example.net/' + ref + '/' + (i + 1) + '.png' })); },\n`);
const inLanguage = (l, n) => ({ ref: 'vs', title: { en: 'Series vs' }, cover: 'https://img.cdn.example.net/vs.png', languages: ['en', 'fr', 'de'], chapters: Array.from({ length: n }, (_, i) => ({ ref: `${l}-${i + 1}`, number: i + 1, language: l })) });
const VERSIONS_SITE = { 'https://api.example.org/list/popular': [{ ...card('vs', 'Series vs'), counts: { chapters: 8 } }], 'https://img.cdn.example.net/vs.png': 'png',
  'https://api.example.org/item/vs/en': inLanguage('en', 8), 'https://api.example.org/item/vs/fr': inLanguage('fr', 3),
  ...Object.fromEntries([['en', 8], ['fr', 3]].flatMap(([l, n]) => Array.from({ length: n }, (_, c) => Array.from({ length: 10 }, (_, i) => [`https://img.cdn.example.net/${l}-${c + 1}/${i + 1}.png`, 'png'])).flat())) };

test('a series in several versions: Download asks which over which chapters, one not loaded loaded as it is picked, one that fails not picked; the next ones go on from the page left', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=ve&list=popular', { sources: [{ manifest: manifest('ve', 'Versions', { settings: [LANGUAGES] }) }], site: VERSIONS_SITE, helped: [], script: VERSIONS_SCRIPT });
  const box = () => page.$eval('[data-notice="dialog"]', (d) => { const r = d.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].join(); });
  const named = () => page.$eval('[data-notice="dialog"] [data-slot="notice-detail"]', (d) => d.innerText.split(/\n/).map((l) => l.trim()).filter(Boolean));
  // The grid's card, its item still being read: the question as it will stand, the versions' place kept.
  const cardDownload = '.browse-card[data-ref="vs"] .card-btn-dl';
  await until(page, (s) => !!document.querySelector(s), cardDownload, { what: 'the card' });
  await until(page, () => /8 chapters/.test(document.querySelector('.browse-card[data-ref="vs"]').textContent), null, { what: 'its count' });
  await page.evaluate(() => { globalThis.__installed.waits = new Promise((go) => { globalThis.__go = go; }); });
  await page.$eval(cardDownload, (b) => b.click());
  await until(page, () => document.querySelectorAll('[data-notice="dialog"][aria-busy] [data-list]').length === 2, null, { what: 'the question, at once' });
  await sleep(300);
  const waiting = await box();
  await page.evaluate(() => { globalThis.__go(); globalThis.__installed.waits = null; });
  assert.deepEqual(await lists(page), { version: ['English', null, false], chapters: ['Next chapter', 'To download: 1', false] });
  assert.equal(await box(), waiting, 'the box still as they come');
  await press(page, 'Cancel');

  await go(page, '/browse?source=ve&item=vs');
  await until(page, () => document.querySelectorAll('.browse-item li[data-ref]').length === 8 && !document.getElementById('browseDownload').disabled, null, { what: 'the chapters' });
  // Chapter 1 left at page 3, then chapter 2 at page 6 of 10 (only read: temporary galleries).
  await page.evaluate(async () => {
    const { open } = await import('/app/js/browse-read.js'), { personal } = await import('/app/js/api.js');
    const item = await (await import('/app/js/browse.js')).item('ve', 'vs');
    for (const [c, at] of [[0, 3], [1, 6]]) { await personal.read(await open('ve', item, item.chapters[c]), at, 10); await new Promise((r) => setTimeout(r, 5)); }
  });
  await page.click('#browseDownload');
  assert.deepEqual(await lists(page), { version: ['English', null, false], chapters: ['Next chapter', 'To download: 1 + the rest of #2', false] });
  assert.deepEqual(await named(), ['Series vs', '8 chapters']);
  assert.deepEqual(await options(page, 'version'), [['English', false], ['French not loaded', false], ['German not loaded', false]]);
  if (process.env.SHOT) { await page.screenshot({ path: `${process.env.SHOT}-1.png` }); await page.click('[data-list="chapters"] [data-slot="select-trigger"]'); await sleep(500); await page.screenshot({ path: `${process.env.SHOT}-2.png` }); await page.keyboard.press('Escape'); await sleep(400); }
  await pickIn(page, 'chapters', 'Next 5 chapters');
  const still = await box();
  assert.deepEqual((await lists(page)).chapters, ['Next 5 chapters', 'To download: 5 + the rest of #2', false]);

  // One that fails is said, and the one before stays picked.
  await pickIn(page, 'version', 'German');
  await until(page, () => [...document.querySelectorAll('[data-notice="dialog"]')].length === 2, null, { what: 'its failure said' });
  await page.$$eval('[data-notice="dialog"]', (all) => all.at(-1).querySelector('[data-slot="dialog-footer"] button').click());
  await until(page, () => document.querySelectorAll('[data-notice="dialog"]').length === 1, null, { what: 'read' });
  assert.deepEqual(await lists(page), { version: ['English', null, false], chapters: ['Next 5 chapters', 'To download: 5 + the rest of #2', false] });

  assert.deepEqual(page.problems.splice(0).map((p) => /ve item: the site answered 404/.test(p)), [true], 'its error in the console alone');

  // Another, loaded as it is picked: its own chapters, the choice of them kept.
  await pickIn(page, 'version', 'French');
  await until(page, () => document.querySelector('[data-list="chapters"] p').textContent === 'To download: 3', null, { what: 'the French chapters' });
  assert.deepEqual([await lists(page), await named(), await box()], [{ version: ['French', null, false], chapters: ['Next 5 chapters', 'To download: 3', false] }, ['Series vs', '3 chapters'], still]);
  await pickIn(page, 'version', 'English');
  assert.deepEqual([await lists(page), await named()], [{ version: ['English', null, false], chapters: ['Next 5 chapters', 'To download: 5 + the rest of #2', false] }, ['Series vs', '8 chapters']]);
  await press(page, 'Download');
  const pagesOf = (ref) => page.evaluate(async (ref) => { const api = await import('/app/js/api.js'), [g] = await api.galleries.findSource([ref], 've'); return g ? (await api.pages.list(g.gid)).map((p) => p.pageNum) : null; }, ref);
  const whole = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  await until(page, async () => { const api = await import('/app/js/api.js'), [g] = await api.galleries.findSource(['en-7'], 've'); return !!g && (await api.pages.list(g.gid)).length === 10; }, null, { what: 'chapter 7 whole' });
  assert.deepEqual(await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((n) => pagesOf(`en-${n}`))), [[], [7, 8, 9, 10], whole, whole, whole, whole, whole, []], 'the rest of chapter 2, then 3 to 7');
  assert.equal(await page.evaluate(async () => { const api = await import('/app/js/api.js'), [g] = await api.galleries.findSource(['en-2'], 've'); return (await api.meta.get(g.gid)).numPages ?? null; }), 10, 'the chapter\'s own page count, not the part\'s');

  // In the other version, the page still showing its own.
  await until(page, () => !document.querySelector('[data-notice="dialog"]') && !document.getElementById('browseDownload').disabled, null, { what: 'Download again' });
  await page.click('#browseDownload');
  await pickIn(page, 'version', 'French');
  assert.deepEqual((await lists(page)).chapters, ['Next chapter', 'To download: 1', false]);
  await press(page, 'Download');
  await until(page, async () => { const api = await import('/app/js/api.js'), [g] = await api.galleries.findSource(['fr-1'], 've'); return !!g && (await api.pages.list(g.gid)).length === 10; }, null, { what: 'the first in French' });
  assert.deepEqual(await page.$$eval('.browse-item li[data-ref]', (l) => l.map((x) => x.dataset.ref.slice(0, 2))), Array(8).fill('en'), 'the page still on its own');
});

// A series': which chapters and in which quality, asked at once.
const QUALITY_SERIES = { 'https://api.example.org/item/qs': { ref: 'qs', title: { en: 'Series qs' }, chapters: [1, 2, 3].map((n) => ({ ref: `qs-${n}`, number: n, extra: { at: `c${n}` } })) },
  ...Object.fromEntries(['original', 'light'].flatMap((q) => [1, 2, 3].flatMap((c) => [1, 2, 3].map((n) => [`https://img.cdn.example.net/${q}/qs-${c}/${n}.png`, 'png'])))) };
test('a series of a source with more than one quality: Download asks for the chapters and the quality in one question', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=se&item=qs', { sources: [{ manifest: manifest('se', 'Series', { settings: [QUALITY] }) }], site: QUALITY_SERIES, helped: [], script: QUALITY_SCRIPT });
  const asked = () => page.evaluate(() => globalThis.__installed.sent.map(([, url]) => url).filter((u) => u.endsWith('.png')).map((u) => u.replace('https://img.cdn.example.net/', '')));
  const question = async () => ({ lists: await lists(page), ...await page.$eval('[data-notice="dialog"]', (d) => ({ labels: [...d.querySelectorAll('[data-slot="select-trigger"]')].map((b) => b.getAttribute('aria-label')), remember: [...d.querySelectorAll('label')].map((l) => l.textContent) })) });
  const whole = (ref) => until(page, async (ref) => { const api = await import('/app/js/api.js'); const g = (await api.galleries.findSource([ref], 'se'))[0]?.gid; return !!g && (await api.pages.list(g)).length === 3; }, ref, { what: `${ref} whole` });
  const all = (q, c) => [1, 2, 3].map((n) => `${q}/qs-${c}/${n}.png`);
  await until(page, () => !!document.getElementById('browseDownload') && !document.getElementById('browseDownload').disabled, null, { what: 'Download' });
  await page.click('#browseDownload');
  assert.deepEqual(await question(), { lists: { chapters: ['Next chapter', 'To download: 1', false], quality: ['Original', null, false] }, labels: ['Chapters', 'Picture quality'], remember: ['Remember my choice'] });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await pickIn(page, 'quality', 'Light');
  await press(page, 'Download');
  await whole('qs-1');
  assert.deepEqual((await asked()).toSorted(), all('light', 1), 'the first chapter, in the quality picked');
  assert.ok(!(await page.evaluate(() => globalThis.__installed.chosen?.quality)), 'not remembered');
  // The next, in the other.
  await until(page, () => !document.querySelector('[data-notice="dialog"]') && !document.getElementById('browseDownload').disabled, null, { what: 'Download again' });
  await page.click('#browseDownload');
  assert.equal((await question()).lists.quality[0], 'Original', 'asked again, the best first');
  await press(page, 'Download');
  await whole('qs-2');
  assert.deepEqual((await asked()).slice(3).toSorted(), all('original', 2));
});
