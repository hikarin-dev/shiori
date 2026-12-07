// library-per-page.browser.mjs — how many galleries a page of the library holds (Settings → Library →
// Galleries per page: 25 unless chosen, 50, 75 or 100), over one seeded library of 330 galleries with
// tiny pictures: each number's pages are the next part of one order, the last page whatever is left, a
// page past the end the last; the address names the page and Back from Settings, the reader and a
// gallery's overview lands on it (and the reader's way, on its place); a search, the filter, the sort
// and merging start again at page 1; the arrows and A/D turn the pages; the setting changed in another
// tab or in Settings lays the library out again at once, from page 1; the paging at 1280 and on a phone.
// (The library has no selection of cards: there is nothing of one to hold across pages.)
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { librarySettled } from './library-drive.mjs';

const NEW = '/library';
const COUNT = 330;
const BASE = 1790009000000;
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
    for (let i = 0; i < count; i++) {
      const gid = String(base + i);
      await api.meta.put({ galleryId: gid, title: { english: `Gallery ${i}`, japanese: '', pretty: '' }, tags: [{ type: 'tag', name: `t${i % 3}` }], numPages: 1 + (i % 4) });
      await api.pages.put(gid, 1, blob);
    }
  }, { base: BASE, count: COUNT });
  await librarySettled(page);
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

// What the library shows once it has settled: its cards, its paging (the current page starred, an
// arrow that is off with a dash), its address.
const shown = () => ({
  cards: [...document.querySelectorAll('#grid > .card')].map((c) => c.dataset.galleryId),
  paging: [...document.querySelectorAll('#pagination li')].map((li) => {
    const b = li.querySelector('button');
    return b ? `${b.textContent}${b.getAttribute('aria-current') === 'page' ? '*' : ''}${b.disabled ? '-' : ''}` : li.textContent;
  }),
  address: location.search,
});
async function settled(page) {
  await until(page, () => document.getElementById('hTotalGalleries')?.textContent !== '—' && !!document.querySelector('#grid > .card'), null, { what: 'the grid' });
  let last = JSON.stringify(await page.evaluate(shown));
  for (;;) {
    await sleep(250);
    const now = JSON.stringify(await page.evaluate(shown));
    if (now === last) return JSON.parse(now);
    last = now;
  }
}
// A tab on the library at `path`, a page holding `per` (none: the default), nothing else chosen.
async function open(path, per, size = { width: 1280, height: 900 }) {
  const page = await openPage(browser, origin);
  await page.setViewport(size);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate((per) => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('shiori:lib')) localStorage.removeItem(k);
    if (per) localStorage.setItem('shiori:libPerPage', JSON.stringify(per));
  }, per);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const go = async (page, path) => { await page.goto(`${origin}${path}`, { waitUntil: 'load' }); return settled(page); };
const pressPage = (page, n) => page.evaluate((n) => [...document.querySelectorAll('#pagination button')].find((b) => b.textContent === String(n)).click(), n);
// Another tab of the same site setting a preference (as Settings in another window does).
async function elsewhere(key, value) {
  const other = await openPage(browser, origin);
  await other.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await other.evaluate(([k, v]) => localStorage.setItem(`shiori:${k}`, JSON.stringify(v)), [key, value]);
  await other.close();
}

let order = null;   // the library's whole order (newest first), read a hundred at a time
async function wholeOrder() {
  if (order) return order;
  const page = await open(NEW, '100');
  order = [];
  for (let n = 1; n <= 4; n++) order.push(...(await go(page, `${NEW}?page=${n}`)).cards);
  await page.close();
  assert.equal(new Set(order).size, COUNT, 'every gallery once');
  return order;
}

test('each number: a page holds that many, each page the next part of one order, the last what is left, a page past the end the last', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const all = await wholeOrder();
  for (const per of [null, '25', '50', '75', '100']) {
    const n = Number(per ?? 25), pages = Math.ceil(COUNT / n);
    const page = await open(NEW, per);
    const first = await settled(page);
    assert.deepEqual(first.cards, all.slice(0, n), `${per ?? 'the default'}: page 1`);
    assert.equal(first.address, '');
    assert.equal(first.paging.filter((p) => /\d/.test(p)).at(-1), String(pages), `${per}: ${pages} pages`);
    await pressPage(page, 2);
    await until(page, () => location.search === '?page=2', null, { what: `${per}: page 2` });
    assert.deepEqual((await settled(page)).cards, all.slice(n, 2 * n), `${per}: page 2`);
    const past = await go(page, `${NEW}?page=99`);
    assert.deepEqual(past.cards, all.slice((pages - 1) * n), `${per}: past the end, the last page`);
    assert.equal(past.address, `?page=${pages}`);
    assert.deepEqual(page.problems, []);
    await page.close();
  }
});

test('the address names the page: a reload and Back from Settings, the reader and the overview land on it', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const all = await wholeOrder();
  const page = await open(NEW, '50');
  await settled(page);
  const entries = await page.evaluate(() => history.length);
  await pressPage(page, 3);
  await until(page, () => location.search === '?page=3', null, { what: 'page 3' });
  const third = await settled(page);
  assert.deepEqual(third.cards, all.slice(100, 150));
  assert.equal(await page.evaluate(() => history.length), entries, 'a page turned replaces the entry (as 1.3\'s)');
  await page.reload({ waitUntil: 'load' });
  assert.deepEqual(await settled(page), third, 'a reload');
  await page.click('#settingsBtn');
  await until(page, () => location.pathname.endsWith('settings'), null, { what: 'Settings' });
  await page.goBack();
  assert.deepEqual(await settled(page), third, 'Back from Settings');
  await page.goForward();
  await until(page, () => location.pathname.endsWith('settings'), null, { what: 'Forward' });
  await page.goBack();
  assert.deepEqual(await settled(page), third, 'Back again');
  // Its place too, back from the reader (gone to by its address) and from a card's overview.
  for (const away of ['reader', 'overview']) {
    await page.evaluate(() => window.scrollTo(0, 900));
    await sleep(300);
    const gid = third.cards[20];
    if (away === 'reader') {
      await page.goto(`${origin}/reader?g=${gid}`, { waitUntil: 'load' });
      await page.waitForSelector('#topbar', { timeout: 15000 });
    } else {
      await page.click(`#grid > .card[data-gallery-id="${gid}"] .card-thumb-wrap`);
      await page.waitForSelector('#ovContent .ov-hero', { timeout: 15000 });
    }
    await page.goBack();
    assert.deepEqual(await settled(page), third, `back from the ${away}`);
    await sleep(400);
    const y = await page.evaluate(() => scrollY);
    if (away === 'reader') assert.equal(y, 900, 'its place');
    else assert.ok(y >= 900, `the overview's way back keeps the card in view (${y})`);
  }
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('a search, the filter, the sort and merging start again at page 1', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await open(`${NEW}?page=4`, null);
  const atFour = async () => { await go(page, `${NEW}?page=4`); assert.equal((await page.evaluate(shown)).address, '?page=4'); };
  const onFirst = async (what) => {
    await until(page, () => !/page=/.test(location.search), null, { what });
    const s = await settled(page);
    assert.ok(s.paging.includes('1*') || s.paging.length === 0, `${what}: page 1 (${s.paging})`);
    return s;
  };
  await atFour();
  await page.click('#sortSelect');
  await page.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  await sleep(300);   // (the list opening)
  await page.click('[data-slot="select-list"] [data-slot="select-option"]:nth-child(4)');
  assert.equal((await onFirst('the sort')).address, '?sort=count');
  await go(page, `${NEW}?page=4&sort=count`);
  await page.click('#searchBox');
  await page.keyboard.type('t1');
  assert.equal((await onFirst('a search')).address, '?q=t1&sort=count');
  await atFour();
  await elsewhere('libFilter', { rating: { pornographic: 'exclude' } });
  await page.bringToFront();
  await onFirst('the filter, from another tab');
  await atFour();
  await elsewhere('libMergeSeries', false);
  await page.bringToFront();
  await onFirst('merging, from another tab');
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('the arrows and A/D turn the pages, Shift to the first and the last', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await open(NEW, null);
  await settled(page);
  await page.mouse.click(5, 500);
  const at = (search, what) => until(page, (s) => location.search === s, search, { what });
  await page.keyboard.press('ArrowRight'); await at('?page=2', 'ArrowRight');
  await page.keyboard.press('d'); await at('?page=3', 'D');
  await page.keyboard.down('Shift'); await page.keyboard.press('KeyD'); await page.keyboard.up('Shift'); await at('?page=14', 'Shift+D: the last');
  await page.keyboard.press('ArrowRight'); await sleep(300); assert.equal(await page.evaluate(() => location.search), '?page=14', 'none past the last');
  await page.keyboard.press('a'); await at('?page=13', 'A');
  await page.keyboard.down('Shift'); await page.keyboard.press('ArrowLeft'); await page.keyboard.up('Shift'); await at('', 'Shift+ArrowLeft: the first');
  assert.equal((await settled(page)).cards.length, 25);
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('the setting changed lays the library out again at once, from page 1: from another tab, and in Settings', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const all = await wholeOrder();
  const page = await open(`${NEW}?page=5`, null);
  await settled(page);
  await page.evaluate(() => { window.__still = true; });
  await elsewhere('libPerPage', '75');
  await page.bringToFront();
  await until(page, () => document.querySelectorAll('#grid > .card').length === 75, null, { what: '75 a page' });
  const relaid = await settled(page);
  assert.deepEqual(relaid.cards, all.slice(0, 75));
  assert.equal(relaid.address, '');
  assert.equal(await page.evaluate(() => window.__still), true, 'not loaded again');
  // In Settings: the Library panel's row, then Back.
  await page.click('#settingsBtn');
  await page.waitForSelector('#libPerPage');
  assert.equal(await page.$eval('#libPerPage', (el) => el.dataset.value), '75');
  if (process.env.SHOTS_DIR) {
    await page.evaluate(() => document.getElementById('libPerPage').scrollIntoView({ block: 'center' }));
    await sleep(300);
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/settings-library-1280.png` });
  }
  await page.click('#libPerPage');
  await page.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  assert.deepEqual(await page.$$eval('[data-slot="select-list"] [data-slot="select-option"]', (os) => os.map((o) => o.textContent)), ['25', '50', '75', '100', 'Continuous']);
  await sleep(300);   // (the list opening)
  await page.click('[data-slot="select-list"] [data-slot="select-option"]:nth-child(4)');
  await until(page, () => localStorage.getItem('shiori:libPerPage') === '"100"', null, { what: 'stored' });
  await page.goBack();
  await until(page, () => document.querySelectorAll('#grid > .card').length === 100, null, { what: '100 a page' });
  assert.deepEqual((await settled(page)).cards, all.slice(0, 100));
  assert.deepEqual(page.problems, []);
  await page.close();
});

// The paging under the grid: centred, inside the window, nothing of the page wider than the window;
// on a phone a middle page of many (1 … 5 6 [7] 8 9 … 14) still fits and each button is a 44px target.
// (Its rows are counted by the buttons' middles: since v1.4.2, e5ea7ec, the arrows are drawn in the
// signs' face, M PLUS Rounded 1c, whose line is a pixel taller than Nunito's figures, so ← and → are 31
// tall where a number is 30, and their tops are half a pixel apart on one row.)
test('the paging at 1280 and on a phone: centred, inside the window, its buttons targets', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const shots = process.env.SHOTS_DIR;
  for (const [name, size] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844, hasTouch: true, isMobile: true }]]) {
    for (const at of [1, 7, 14]) {
      const page = await open(`${NEW}?page=${at}`, null, size);
      await settled(page);
      const m = await page.evaluate(() => {
        document.getElementById('pagination').scrollIntoView({ block: 'center' });   // (a press is told only inside the window)
        const nav = document.querySelector('#pagination ul').getBoundingClientRect();
        const grid = document.getElementById('grid').getBoundingClientRect();
        const buttons = [...document.querySelectorAll('#pagination button')].map((b) => b.getBoundingClientRect());
        return { left: nav.left, right: nav.right, top: nav.top, gridBottom: grid.bottom, gridMid: (grid.left + grid.right) / 2, mid: (nav.left + nav.right) / 2,
          inner: innerWidth, scrollWidth: document.documentElement.scrollWidth, rows: new Set(buttons.map((b) => Math.round(b.top + b.height / 2))).size,
          // Whether each button still takes a press 21.5px above and below its middle (a 44px target).
          tall: [...document.querySelectorAll('#pagination button')].every((b) => {
            const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
            return [y - 21.5, y + 21.5].every((at) => document.elementFromPoint(x, at)?.closest('button') === b);
          }),
          coarse: matchMedia('(pointer: coarse)').matches };
      });
      assert.ok(m.left >= 0 && m.right <= m.inner, `${name}, page ${at}: inside the window (${m.left}–${m.right} of ${m.inner})`);
      assert.equal(m.scrollWidth, m.inner, `${name}, page ${at}: nothing wider than the window`);
      assert.ok(Math.abs(m.mid - m.gridMid) <= 1, `${name}, page ${at}: centred under the grid`);
      assert.ok(m.top >= m.gridBottom, `${name}, page ${at}: under the grid`);
      assert.equal(m.rows, 1, `${name}, page ${at}: one row`);
      assert.equal(m.coarse, name === '390');
      if (m.coarse) assert.ok(m.tall, `${name}, page ${at}: 44px tall targets`);
      if (shots) {
        await page.evaluate(() => document.getElementById('pagination').scrollIntoView({ block: 'end' }));
        await sleep(300);
        await page.screenshot({ path: `${shots}/library-pages-${name}-page${at}.png` });
      }
      assert.deepEqual(page.problems, []);
      await page.close();
    }
  }
});
