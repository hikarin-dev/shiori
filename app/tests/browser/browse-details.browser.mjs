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
const cards = (page) => page.$$eval('.browse-grid a.browse-card', (cs) => cs.map((c) => ({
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
  await until(page, () => document.querySelectorAll('.browse-grid a.browse-card').length === 8, null, { what: 'the grid' });
  const all = await cards(page);
  assert.deepEqual(all.slice(0, 2).map(({ meta, chips }) => ({ meta, chips })), [
    { meta: '20 pages', chips: ['flag:ja', 'category:Manga', 'artist:artist 0', 'tag:action'] },
    { meta: ' ', chips: [] },
  ]);
  assert.equal(new Set(all.map((c) => c.height)).size, 1, `every card as tall (${all.map((c) => c.height)})`);
  assert.deepEqual(await page.$$eval('.browse-grid .card-tags', (els) => [...new Set(els.map((el) => el.getBoundingClientRect().height))]), [14], 'the tags on one line');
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
  await until(page, () => document.querySelectorAll('.browse-grid a.browse-card .card-meta').length === 6, null, { what: 'the grid, detailed' });
  assert.deepEqual((await cards(page))[1], { meta: '11 pages', chips: ['artist:helper artist'], height: (await cards(page))[0].height });
  const lists = await page.evaluate(() => globalThis.__helper.asked.filter((m) => m.type === 'EXT_BROWSE' && m.call === 'list').map((m) => m.args));
  assert.deepEqual(lists, [['latest', null], ['latest', null, true]]);
  await page.goBack();
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length === 6, null, { what: 'the row again' });
  assert.equal(await page.$$eval('.browse-row :is(.card-meta, .card-tags)', (els) => els.length), 0);
});
