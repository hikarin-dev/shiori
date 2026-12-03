// library-continuous.browser.mjs — the library with Settings → Library → Galleries per page at
// Continuous, over one seeded library of 3,000 galleries with tiny pictures: no paging; 60 cards at first
// and 60 more each time the window's bottom comes within 800px of the grid's end, nothing read beyond a
// step until then, nothing on the screen moving as a step lands; the whole library scrolled through, what
// it read and how many cards it holds (told as the test's diagnostics); Back from a gallery's overview,
// Settings and a reload come back to the same steps and place; a search, the filter, the sort and merging
// start again at the top; a page named in the address is dropped without an entry of its own; the arrows
// and A/D turn no page; a gallery added or removed, and a card dragged onto another, as when paged; the
// setting changed in another tab. (The library has no selection of cards, so none to select all of.)
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { readDialog, answer } from './library-drive.mjs';

const NEW = '/library';
const COUNT = 3000;
const STEP = 60;
const BASE = 1790010000000;
let server, origin, browser;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ base, count }) => {
    const api = await import('/app/js/api.js');
    const c = new OffscreenCanvas(4, 6); c.getContext('2d').fillRect(0, 0, 4, 6);
    const blob = await c.convertToBlob({ type: 'image/png' });
    for (let i = 0; i < count; i += 50) {
      await Promise.all(Array.from({ length: Math.min(50, count - i) }, async (_, j) => {
        const gid = String(base + i + j);
        await api.meta.put({ galleryId: gid, title: { english: `Gallery ${i + j}`, japanese: '', pretty: '' }, tags: [{ type: 'tag', name: `t${(i + j) % 3}` }], numPages: 1 });
        await api.pages.put(gid, 1, blob);
      }));
    }
  }, { base: BASE, count: COUNT });
  // Every gallery's pages measured (the library does it in the background after they are stored, reading
  // as it goes), as library-drive's librarySettled waits, its reads left running in the page: one takes
  // longer than a call into the page may at 3,000.
  await page.evaluate((count) => {
    (async () => {
      const api = await import('/app/js/api.js');
      for (;;) {
        const stats = await api.galleries.stats();
        window.__measured = Object.values(stats.galleries).filter((g) => g.medianPage).length;
        if (window.__measured >= count) return;
        await new Promise((r) => setTimeout(r, 2000));
      }
    })();
  }, COUNT);
  await until(page, (count) => window.__measured >= count, COUNT, { what: 'every gallery measured', timeout: 600000 });
  await sleep(3000);
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

// In the page, from its first script: the library's records read from the database (a record a cursor
// stepped onto, one asked for by its key), by store.
function countReads() {
  const reads = window.__reads = {};
  const add = (store) => { reads[store] = (reads[store] || 0) + 1; };
  const storeOf = (source) => (source instanceof IDBIndex ? source.objectStore.name : source.name);
  for (const name of ['continue', 'advance']) {
    const was = IDBCursor.prototype[name];
    IDBCursor.prototype[name] = function (...args) { add(storeOf(this.source)); return was.apply(this, args); };
  }
  for (const proto of [IDBObjectStore.prototype, IDBIndex.prototype]) {
    const was = proto.get;
    proto.get = function (...args) { add(storeOf(this)); return was.apply(this, args); };
  }
}
const reads = (page) => page.evaluate(() => { const r = { ...window.__reads }; for (const k of Object.keys(window.__reads)) delete window.__reads[k]; return r; });
// Of them, the library's own records: a gallery's, its metadata, its marks.
const records = (r) => ({ galleries: r.galleries ?? 0, metadata: r.metadata ?? 0, personal: r.personal ?? 0 });
const cards = (page) => page.evaluate(() => [...document.querySelectorAll('#grid > .card')].map((c) => c.dataset.galleryId));

async function open(path, { per = 'continuous', size = { width: 1280, height: 900 }, count = true } = {}) {
  const page = await openPage(browser, origin);
  await page.setViewport(size);
  if (count) await page.evaluateOnNewDocument(countReads);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate((per) => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('shiori:lib')) localStorage.removeItem(k);
    localStorage.setItem('shiori:libPerPage', JSON.stringify(per));
  }, per);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const shows = (page, n, what) => until(page, (n) => document.querySelectorAll('#grid > .card').length === n, n, { what: what ?? `${n} cards` });
// The window's bottom brought to the grid's end: the next step asked for.
const toEnd = (page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
async function elsewhere(key, value) {
  const other = await openPage(browser, origin);
  await other.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await other.evaluate(([k, v]) => (v === undefined ? localStorage.removeItem(`shiori:${k}`) : localStorage.setItem(`shiori:${k}`, JSON.stringify(v))), [key, value]);
  return other;
}

let order = null;   // the library's whole order, newest first
async function wholeOrder(page) {
  order ??= await page.evaluate(async () => (await (await import('/app/js/store.js')).getPage({ sort: 'id', page: 1, pageSize: 100000 })).items.map((g) => String(g.id)));
  return order;
}

test('steps: 60 cards, then 60 more as the end nears, nothing read beyond a step, nothing on the screen moving, no paging', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await open(NEW);
  await shows(page, STEP);
  const all = await wholeOrder(page);
  assert.equal(all.length, COUNT);
  assert.deepEqual(await cards(page), all.slice(0, STEP));
  assert.equal(await page.evaluate(() => !!document.getElementById('pagination') || !!document.querySelector('[data-slot="pagination"]')), false, 'no paging');
  await sleep(1500);
  await reads(page);
  await sleep(1000);
  assert.equal((await cards(page)).length, STEP, 'still one step at rest');
  assert.deepEqual(records(await reads(page)), { galleries: 0, metadata: 0, personal: 0 }, 'nothing read at rest');
  for (let n = 2; n <= 4; n++) {
    // The cards on the screen, where they are, as the step lands.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight - innerHeight - 700));
    await sleep(300);
    const before = await page.evaluate(() => ({ y: scrollY, at: [...document.querySelectorAll('#grid > .card')].filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }).map((c) => [c.dataset.galleryId, c.getBoundingClientRect().top]) }));
    await shows(page, n * STEP, `step ${n}`);
    await sleep(300);
    assert.deepEqual(await cards(page), all.slice(0, n * STEP), `step ${n}: the next ${STEP} of the order`);
    const after = await page.evaluate((ids) => ({ y: scrollY, at: ids.map((id) => [id, document.querySelector(`#grid > .card[data-gallery-id="${id}"]`).getBoundingClientRect().top]) }), before.at.map(([id]) => id));
    assert.deepEqual(after, before, `step ${n}: nothing on the screen moved`);
    const read = records(await reads(page));
    assert.ok(Object.values(read).every((v) => v <= STEP), `step ${n}: its own galleries' records alone (${JSON.stringify(read)})`);
  }
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('the whole library of 3,000 scrolled through: what it read, the cards it holds', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await open(NEW);
  await shows(page, STEP);
  const all = await wholeOrder(page);
  await sleep(1500);
  await reads(page);
  const started = Date.now();
  let steps = 1;
  const waits = [];   // from the window's bottom at the end to the step's cards there, each step
  const settled = [];   // the same for the last five, each once the one before has settled (its covers made)
  for (;;) {
    const n = (await cards(page)).length;
    if (n >= COUNT) break;
    const last = n >= COUNT - 5 * STEP;
    if (last) await sleep(4000);
    const asked = Date.now();
    await toEnd(page);
    await page.waitForFunction((n) => document.querySelectorAll('#grid > .card').length >= n, { polling: 'raf', timeout: 30000 }, Math.min(COUNT, n + STEP));
    (last ? settled : waits).push(Date.now() - asked);
    steps++;
  }
  const took = Date.now() - started;
  const read = await reads(page);
  assert.deepEqual(await cards(page), all, 'every gallery once, in order');
  assert.equal(steps, COUNT / STEP);
  assert.equal(await page.evaluate(() => document.querySelector('#more')?.children.length), 0, 'nothing left to ask for');
  const dom = await page.evaluate(() => ({ cards: document.querySelectorAll('#grid > .card').length, elements: document.getElementsByTagName('*').length, heap: Math.round(performance.memory.usedJSHeapSize / 1e6) }));
  // F5 in place with every step shown: each step read again.
  const pressed = Date.now();
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', bubbles: true, cancelable: true })));
  let again = {}, quiet = 0;
  while (quiet < 3) { await sleep(250); const r = await reads(page); if (Object.keys(r).length) { quiet = 0; for (const [k, v] of Object.entries(r)) again[k] = (again[k] || 0) + v; } else quiet++; }
  const rereadMs = Date.now() - pressed - 750;
  assert.deepEqual(await cards(page), all);
  waits.sort((a, b) => a - b);
  t.diagnostic(`scrolled through ${COUNT} in ${steps} steps, ${took} ms; a step's wait (each at once after the last, new covers being made) median ${waits[waits.length >> 1]} ms, the longest ${waits.at(-1)} ms; the last five once settled ${settled.join(', ')} ms; read ${JSON.stringify(read)}; holds ${JSON.stringify(dom)}; F5 then read ${JSON.stringify(again)} in about ${rereadMs} ms`);
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('Back from a gallery\'s overview and from Settings, Forward, and a reload come back to the same steps and place', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await open(NEW, { count: false });
  await shows(page, STEP);
  for (let n = 2; n <= 3; n++) { await toEnd(page); await shows(page, n * STEP); }
  await page.evaluate(() => window.scrollTo(0, 4000));
  await sleep(500);
  const place = () => page.evaluate(() => ({ cards: document.querySelectorAll('#grid > .card').length, y: scrollY, address: location.search,
    first: [...document.querySelectorAll('#grid > .card')].find((c) => c.getBoundingClientRect().bottom > 0)?.dataset.galleryId }));
  const was = await place();
  assert.equal(was.y, 4000);
  const gid = await page.evaluate(() => [...document.querySelectorAll('#grid > .card')].find((c) => c.getBoundingClientRect().top > 100).dataset.galleryId);
  // (Pressed where it is: a pointer's press would scroll it into view first.)
  await page.evaluate((id) => document.querySelector(`#grid > .card[data-gallery-id="${id}"] .card-thumb-wrap`).click(), gid);
  await page.waitForSelector('#ovContent .ov-hero', { timeout: 15000 });
  await page.goBack();
  await shows(page, 3 * STEP, 'back');
  await sleep(500);
  assert.deepEqual(await place(), was, 'back from the overview');
  await page.goForward();
  await page.waitForSelector('#ovContent .ov-hero', { timeout: 15000 });
  await page.goBack();
  await shows(page, 3 * STEP, 'back again');
  await sleep(500);
  assert.deepEqual(await place(), was, 'Forward and back');
  await page.click('#settingsBtn');
  await until(page, () => location.pathname.endsWith('settings'), null, { what: 'Settings' });
  await page.goBack();
  await shows(page, 3 * STEP, 'back from Settings');
  await sleep(500);
  assert.deepEqual(await place(), was, 'back from Settings');
  await page.reload({ waitUntil: 'load' });
  await shows(page, 3 * STEP, 'reloaded');
  await sleep(800);
  assert.deepEqual(await place(), was, 'a reload');
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('a search, the filter, the sort and merging start again at the top; a page in the address is dropped', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await open(NEW, { count: false });
  const deep = async () => {
    await shows(page, STEP);
    await toEnd(page); await shows(page, 2 * STEP);
    await page.evaluate(() => window.scrollTo(0, 3000));
    await sleep(400);
  };
  const atTop = async (what) => {
    await shows(page, STEP, what);
    await until(page, () => scrollY === 0, null, { what: `${what}: the top` });
  };
  await deep();
  await page.click('#sortSelect');
  await page.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  await sleep(300);
  await page.click('[data-slot="select-list"] [data-slot="select-option"]:nth-child(4)');
  await atTop('the sort');
  assert.equal(await page.evaluate(() => location.search), '?sort=count');
  await page.goto(`${origin}${NEW}`, { waitUntil: 'load' });
  await deep();
  await page.click('#searchBox');
  await page.keyboard.type('Gallery');
  await atTop('a search');
  await page.goto(`${origin}${NEW}`, { waitUntil: 'load' });
  await deep();
  let other = await elsewhere('libFilter', { rating: { pornographic: 'exclude' } });
  await other.close();
  await page.bringToFront();
  await atTop('the filter, from another tab');
  await deep();
  other = await elsewhere('libMergeSeries', false);
  await other.close();
  await page.bringToFront();
  await atTop('merging, from another tab');
  // A page named in the address: dropped as the address is written back, replacing the entry.
  const entries = await page.evaluate(() => history.length);
  await page.goto(`${origin}${NEW}?page=3&sort=count`, { waitUntil: 'load' });
  await shows(page, STEP);
  await until(page, () => location.search === '?sort=count', null, { what: 'the page dropped' });
  assert.equal(await page.evaluate(() => history.length), entries + 1, 'no entry of its own');
  await page.goBack();
  await until(page, (path) => location.pathname === path && location.search === '', NEW, { what: 'Back to the entry before' });
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('the arrows and A/D turn no page; W and S scroll', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await open(NEW, { count: false });
  await shows(page, STEP);
  await page.mouse.click(5, 500);
  for (const key of ['ArrowRight', 'd', 'a', 'ArrowLeft']) {
    await page.keyboard.press(key);
    await sleep(200);
  }
  assert.deepEqual(await page.evaluate(() => [location.search, document.querySelectorAll('#grid > .card').length, scrollY]), ['', STEP, 0]);
  await page.keyboard.down('s'); await sleep(400); await page.keyboard.up('s');
  assert.ok(await page.evaluate(() => scrollY) > 50, 'S scrolls');
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('a gallery added and one removed, and a card dragged onto another, as when paged', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await open(NEW, { count: false });
  await shows(page, STEP);
  await toEnd(page); await shows(page, 2 * STEP);
  const all = await wholeOrder(page);
  const other = await elsewhere('libPerPage', 'continuous');
  const added = String(BASE + COUNT + 1);
  await other.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    const c = new OffscreenCanvas(4, 6); c.getContext('2d').fillRect(0, 0, 4, 6);
    await api.meta.put({ galleryId: gid, title: { english: 'Added elsewhere', japanese: '', pretty: '' }, tags: [], numPages: 1 });
    await api.pages.put(gid, 1, await c.convertToBlob({ type: 'image/png' }));
  }, added);
  await page.bringToFront();
  await until(page, (gid) => document.querySelector('#grid > .card')?.dataset.galleryId === gid, added, { what: 'the added gallery first' });
  await sleep(600);
  assert.deepEqual(await cards(page), [added, ...all.slice(0, 2 * STEP - 1)], 'the steps follow');
  const removed = all[70];
  await other.evaluate(async (gid) => { await (await import('/app/js/store.js')).remove(gid); }, added);
  await other.evaluate(async (gid) => { await (await import('/app/js/store.js')).remove(gid); }, removed);
  await page.bringToFront();
  await until(page, (gid) => !document.querySelector(`#grid > .card[data-gallery-id="${gid}"]`), removed, { what: 'removed' });
  await sleep(600);
  assert.deepEqual(await cards(page), all.filter((g) => g !== removed).slice(0, 2 * STEP), 'its place filled');
  await other.close();
  // A card of the second step dragged onto the next one, beside it: the question of making a series.
  const [a, b] = (await cards(page)).slice(80, 82);
  await page.evaluate((id) => document.querySelector(`#grid > .card[data-gallery-id="${id}"]`).scrollIntoView({ block: 'center' }), a);
  await sleep(300);
  const at = (id) => page.evaluate((id) => { const r = document.querySelector(`#grid > .card[data-gallery-id="${id}"] .card-thumb-wrap`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, id);
  const from = await at(a), to = await at(b);
  await page.mouse.move(from.x, from.y); await sleep(100); await page.mouse.down();
  await sleep(400);   // (the drag's code, loaded at its first press)
  await page.mouse.move(to.x, to.y, { steps: 12 }); await sleep(150); await page.mouse.up();
  const asked = await readDialog(page);
  assert.ok(asked?.title, 'the question asked');
  await answer(page, 'cancel');
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('the setting changed in another tab: the paging goes and comes back, from the top', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await open(`${NEW}?page=3`, { per: '25', count: false });
  await shows(page, 25);
  await page.evaluate(() => { window.__still = true; });
  let other = await elsewhere('libPerPage', 'continuous');
  await other.close();
  await page.bringToFront();
  await shows(page, STEP, 'Continuous');
  await until(page, () => !document.getElementById('pagination') && location.search === '', null, { what: 'no paging, no page' });
  other = await elsewhere('libPerPage', '50');
  await other.close();
  await page.bringToFront();
  await shows(page, 50, '50 a page');
  await until(page, () => !!document.querySelector('#pagination [aria-current="page"]'), null, { what: 'the paging' });
  assert.equal(await page.evaluate(() => document.querySelector('#pagination [aria-current="page"]').textContent), '1');
  assert.equal(await page.evaluate(() => window.__still), true, 'not loaded again');
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('mid-scroll at 1280 (a picture of it with SHOTS_DIR)', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await open(NEW, { count: false });
  await shows(page, STEP);
  for (let n = 2; n <= 3; n++) { await toEnd(page); await shows(page, n * STEP); }
  await page.evaluate(() => window.scrollTo(0, 5200));
  await sleep(1500);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/library-continuous-1280.png` });
  assert.deepEqual(page.problems, []);
  await page.close();
});
