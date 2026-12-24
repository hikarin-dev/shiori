// browse-details.browser.mjs — the details a list's items may carry (app/js/sources/README.md), on a list's grid alone,
// over made-up sources (stand-in-sources.mjs) and a made-up helper (stand-in-browse-helper.mjs): each card as the
// library's (its page count, its language's flag, the category, the artists and tags, in the card's tones), an item with
// none held as tall as one with them, none on a front row; the category as Settings → Library has it, followed from
// another tab; a built-in source's grid starting from its row's answer, asking nothing more; a helper told for the grid
// alone, at one request a part.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';
import { helperSays } from './stand-in-browse-helper.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const ALPHA = { id: 'alpha', name: 'Alpha', details: true, lists: { popular: { total: 8, part: 8 } }, search: false };
const SIDE = { id: 'side', name: 'Side Shelf', lists: ['latest'], search: true };

async function open(t, context, path, { own = null, helper = null } = {}) {
  const page = await openPage(context, origin, own ? { browse: STAND_IN } : {});
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  if (own) await standIn(page, own);
  if (helper) await helperSays(page, helper);
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
// Each card of the grid: its meta line, its chips ('flag:<code>', '<type>:<text>', a hidden one in brackets), its height.
const cards = (page) => page.$$eval('.browse-grid .browse-card[data-ref]', (cs) => cs.map((c) => ({
  meta: c.querySelector('.card-meta')?.textContent ?? null,
  chips: [...c.querySelectorAll('.card-tags > *')].map((el) => {
    const said = el.matches('.card-tag-flag') ? `flag:${el.dataset.langCode}` : `${el.dataset.type}:${el.textContent}`;
    return getComputedStyle(el).display === 'none' ? `[${said}]` : said;
  }),
  height: c.getBoundingClientRect().height,
})));

test('a grid\'s cards with their details as the library\'s, one with none held as tall; none on a front row; a built-in source\'s grid asks nothing more', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const page = await open(t, context, '/browse', { own: { sources: [ALPHA] } });
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length === 8, null, { what: 'the row' });
  assert.equal(await page.$$eval('.browse-row :is(.card-meta, .card-tags)', (els) => els.length), 0, 'a front row shows none');
  await page.click('.browse-row-link');
  await until(page, () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === 8, null, { what: 'the grid' });
  const all = await cards(page);
  assert.deepEqual(all.slice(0, 2).map(({ meta, chips }) => ({ meta, chips })), [
    { meta: '20 pages', chips: ['flag:ja', 'category:Manga', 'artist:artist 0', 'tag:action'] },
    { meta: ' ', chips: [] },
  ]);
  assert.equal(new Set(all.map((c) => c.height)).size, 1, `every card as tall (${all.map((c) => c.height)})`);
  // (One line of tags is the card's tag row, --tag-row: 1.3's 14px, since v1.4.2 20px pills, e5ea7ec.)
  assert.deepEqual(await page.$$eval('.browse-grid .card-tags', (els) => [...new Set(els.map((el) => el.getBoundingClientRect().height - parseFloat(getComputedStyle(el).getPropertyValue('--tag-row'))))]), [0], 'the tags on one line, the card\'s tag row');
  assert.deepEqual(await page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/list/'))), ['standin://x/alpha/list/popular'], 'the row\'s answer, asked once');

  // The category as Settings → Library has it, followed from another tab.
  const other = await open(t, context, '/browse?source=alpha&list=popular', { own: { sources: [ALPHA] } });
  await other.evaluate(() => localStorage.setItem('shiori:libShowCategoryTag', JSON.stringify(false)));
  await page.bringToFront();
  await until(page, () => getComputedStyle(document.querySelector('.browse-grid .card-tag.category')).display === 'none', null, { what: 'the category hidden' });
  assert.deepEqual((await cards(page))[0].chips, ['flag:ja', '[category:Manga]', 'artist:artist 0', 'tag:action']);
  await other.evaluate(() => localStorage.removeItem('shiori:libShowCategoryTag'));
  await sleep(100);
});

test('a helper is told its details are shown for a list\'s grid alone, one request a part; its row is asked without', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const page = await open(t, context, '/browse', { helper: { sources: [SIDE] } });
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length === 6, null, { what: 'the helper\'s row' });
  await page.click('.browse-row-link');
  await until(page, () => document.querySelectorAll('.browse-grid .browse-card[data-ref] .card-meta').length === 6, null, { what: 'the grid, detailed' });
  assert.deepEqual((await cards(page))[1], { meta: '11 pages', chips: ['artist:helper artist'], height: (await cards(page))[0].height });
  const lists = await page.evaluate(() => globalThis.__helper.asked.filter((m) => m.type === 'EXT_BROWSE' && m.call === 'list').map((m) => m.args));
  assert.deepEqual(lists, [['latest', null], ['latest', null, true]]);
  await page.goBack();
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length === 6, null, { what: 'the row again' });
  assert.equal(await page.$$eval('.browse-row :is(.card-meta, .card-tags)', (els) => els.length), 0);
});

test('a helper whose cards cost it a request each: asked a card at a time, a few at once, each card\'s details shown as they come; those of a grid left are not asked', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const each = { sources: [{ ...SIDE, detailsApart: 'each' }], detailsAfter: 700 };
  const asked = (page) => page.evaluate(() => globalThis.__helper.asked.filter((m) => m.type === 'EXT_BROWSE' && m.call === 'list' && m.args[2]).map((m) => m.args[2]));
  const page = await open(t, context, '/browse?source=side&list=latest', { helper: each });
  const shown = () => document.querySelectorAll('.browse-grid .browse-card[data-ref] .card-tags > *').length;
  assert.equal(await until(page, shown, null, { what: 'the first cards\' tags' }) < 6, true, 'the first show while the rest are still to come');
  await until(page, () => document.querySelectorAll('.browse-grid .browse-card[data-ref] .card-tags > *').length === 6, null, { what: 'every card\'s' });
  assert.deepEqual(await asked(page), Array.from({ length: 6 }, (_, i) => `side-latest-${i}`), 'in the cards\' order, each once');
  assert.deepEqual((await cards(page))[5], { meta: '15 pages', chips: ['artist:helper artist'], height: (await cards(page))[0].height });

  const left = await open(t, context, '/browse', { helper: each });
  await until(left, () => document.querySelectorAll('.browse-row a.browse-card').length === 6, null, { what: 'the row' });
  await left.click('.browse-row-link');
  await until(left, () => globalThis.__helper.asked.filter((m) => m.args?.[2]).length === 3, null, { what: 'three asked' });
  await left.goBack();
  await sleep(1600);
  assert.deepEqual(await asked(left), ['side-latest-0', 'side-latest-1', 'side-latest-2'], 'the rest never asked for');
});

test('a series\' chapter count in the page count\'s place, in the library\'s words; one its plain answer carries shows with the cards, the later details added to it', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const page = await open(t, context, '/browse?source=side&list=latest', { helper: { sources: [SIDE], chapters: true, detailsAfter: 1500 } });
  const began = Date.now();
  await until(page, () => document.querySelector('.browse-grid .browse-card[data-ref] .card-meta')?.textContent.trim(), null, { what: 'the chapter counts' });
  assert.ok(Date.now() - began < 1200, `with the cards, before the details' answer (${Date.now() - began} ms)`);
  assert.deepEqual((await cards(page)).slice(0, 2).map(({ meta, chips }) => ({ meta, chips })), [{ meta: '100 chapters', chips: [] }, { meta: '101 chapters', chips: [] }]);
  await until(page, () => !!document.querySelector('.browse-grid .browse-card[data-ref] .card-tags > *'), null, { what: 'the tags' });
  assert.deepEqual((await cards(page)).slice(0, 2).map(({ meta, chips }) => ({ meta, chips })), [{ meta: '100 chapters', chips: ['artist:helper artist'] }, { meta: '101 chapters', chips: ['artist:helper artist'] }]);
});

test('a helper\'s details that come late: its grid\'s cards show at once, from the answer without them, each as tall as it will be; the details fill in where they are, nothing moving; opened straight at the grid the same', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const lists = (page) => page.evaluate(() => globalThis.__helper.asked.filter((m) => m.type === 'EXT_BROWSE' && m.call === 'list').map((m) => m.args));
  const boxes = (page) => page.$$eval('.browse-grid .browse-card[data-ref]', (cs) => cs.map((c) => { const r = c.getBoundingClientRect(), tt = c.querySelector('.card-title').getBoundingClientRect(); return [r.left, r.top, r.width, r.height, tt.top].join(); }));
  for (const from of ['/browse', '/browse?source=side&list=latest']) {
    const page = await open(t, context, from, { helper: { sources: [SIDE], detailsAfter: 1500 } });
    if (from === '/browse') {
      await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length === 6, null, { what: 'the helper\'s row' });
      await page.click('.browse-row-link');
    }
    // The cards, well before the details' answer: their titles, their lines for the details held empty.
    const began = Date.now();
    await until(page, () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === 6, null, { what: 'the cards' });
    assert.ok(Date.now() - began < 1200, `${from}: the cards before the details' answer (${Date.now() - began} ms)`);
    const waiting = await cards(page);
    assert.deepEqual(waiting.map(({ meta, chips }) => [meta?.trim(), chips]), waiting.map(() => ['', []]), `${from}: no details yet, their lines held`);
    assert.deepEqual(await lists(page), [['latest', null], ['latest', null, true]], `${from}: asked without (the row's answer, where there was one), then with`);
    const before = await boxes(page);
    await until(page, () => document.querySelector('.browse-grid .browse-card[data-ref] .card-meta')?.textContent.trim(), null, { what: 'the details' });
    assert.deepEqual((await cards(page)).slice(0, 2).map(({ meta, chips }) => ({ meta, chips })), [{ meta: '10 pages', chips: ['artist:helper artist'] }, { meta: '11 pages', chips: ['artist:helper artist'] }]);
    assert.deepEqual(await boxes(page), before, `${from}: no card moved or grew as they came`);
    assert.equal((await lists(page)).length, 2, `${from}: nothing asked again`);
    await page.close();
  }
});
