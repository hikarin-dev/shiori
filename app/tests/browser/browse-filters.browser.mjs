// browse-filters.browser.mjs — a source's search's filters and order on a grid, over made-up sources
// (stand-in-sources.mjs): Filters only for a source that declares some, its dialog a section a filter by kind (a
// one-of's Select, a many-of's options, a toggle, a text), Apply going to the source's search with them (with no words,
// a filtered browse: its search of nothing), in the address, the button saying how many are set, the list menu naming
// the view; the search's order while it is a search (the source's own first; another in the address); both kept as
// the words change, dropped as the source does; Reset and Escape; each set of them asked once; a phone's heading
// wrapping them to a line of their own. A list's own filters (`on` it): offered on that list (named by the page where
// the source names them not, a weekday in the app's language), the list asked with them, kept on another list only
// where they apply there, and not offered while it searches.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const FILTERS = [
  { id: 'cat', name: 'Category', kind: 'many', options: [{ id: 'manga', name: 'Manga' }, { id: 'doujin', name: 'Doujinshi' }, { id: 'cg', name: 'Artist CG' }] },
  { id: 'lang', name: 'Language', kind: 'one', options: [{ id: 'any', name: 'Any' }, { id: 'en', name: 'English' }, { id: 'ja', name: 'Japanese' }] },
  { id: 'gone', name: 'Show removed ones', kind: 'toggle' },
  { id: 'not', name: 'Leave out tags', kind: 'text' },
];
const SPEC = { sources: [
  { id: 'alpha', name: 'Alpha', lists: { popular: { total: 8, part: 8 } }, search: { cat: 3, '': 5 }, filters: FILTERS, sorts: ['latest', 'popular', { id: 'rated', name: 'Top rated' }] },
  { id: 'beta', name: 'Beta', lists: { popular: { total: 4, part: 4 } }, search: { cat: 2 } },
  { id: 'gamma', name: 'Gamma', lists: { popular: { total: 6, part: 6 }, latest: { total: 4, part: 4 } }, search: { cat: 2 }, filters: [
    { id: 'genre', kind: 'one', on: ['popular'], options: ['all', { id: 'drama', name: 'Drama' }, { id: 'sf', name: 'Sci-fi' }] },
    { id: 'weekday', kind: 'many', on: ['popular', 'latest'], options: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
    { id: 'lang', name: 'Language', kind: 'one', options: [{ id: 'any', name: 'Any' }, { id: 'en', name: 'English' }] },
  ] },
  { id: 'delta', name: 'Delta', lists: { popular: { total: 3, part: 3 } }, search: { cat: 2 }, filters: [
    { id: 'weekday', kind: 'many', on: ['popular'], options: ['mon', 'tue'] },
  ] },
] };

async function open(t, path, viewport = { width: 1280, height: 900 }) {
  const page = await openPage(browser, origin, { browse: STAND_IN });
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await standIn(page, SPEC);
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
async function choose(page, trigger, pick) {
  await page.click(trigger);
  await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  await sleep(250);
  const listed = await page.$$eval('[data-slot="select-list"][data-open] [data-slot="select-option"]', (os) => os.map((o) => `${o.textContent}${o.hasAttribute('data-selected') ? '*' : ''}`));
  if (pick == null) await page.keyboard.press('Escape');
  else {
    // (Found again where the list is drawn anew under it.)
    for (let tries = 0; tries < 3; tries++) {
      try {
        for (const o of await page.$$('[data-slot="select-list"][data-open] [data-slot="select-option"]')) if ((await o.evaluate((e) => e.textContent)) === pick) { await o.click(); break; }
        break;
      } catch (e) { if (!String(e.message).includes('detached')) throw e; await sleep(200); }
    }
  }
  await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the menu closed' });
  await sleep(250);
  return listed;
}
const label = (page, sel) => page.$eval(sel, (el) => (el.querySelector('[aria-hidden="false"]') ?? el.querySelector('.truncate'))?.textContent ?? el.textContent);
const params = (page) => page.evaluate(() => [...new URLSearchParams(location.search)].map(([k, v]) => `${k}=${v}`));
const titles = (page) => page.$$eval('.browse-grid .card-title', (ts) => ts.map((x) => x.textContent));
// The library's filter button: its funnel alone (no word on it), on while any is set, how many in its tip.
const button = (page) => page.$eval('#browseFilters', (b) => [b.textContent, b.getAttribute('aria-pressed'), b.getAttribute('aria-label'), b.dataset.tip, b.dataset.size, b.dataset.variant]);
const searches = (page) => page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/search/')).length);
async function openDialog(page) {
  await page.click('#browseFilters');
  await until(page, () => !!document.querySelector('#browseFiltersDialog'), null, { what: 'the dialog' });
  await sleep(300);
}

test('Filters: a section a filter by kind; Apply goes to the filtered browse, in the address, the button on, its tip counting them; the list menu names it', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 8, null, { what: 'the list' });
  assert.deepEqual(await button(page), ['', 'false', 'Filters', 'Filters', 'toolbar', 'quiet']);
  assert.equal(await page.$('#browseSort'), null, 'no order on a list');
  await openDialog(page);
  assert.deepEqual(await page.$$eval('#browseFiltersDialog .browse-filter', (fs) => fs.map((f) => [f.dataset.kind, f.textContent])), [
    ['many', 'CategoryMangaDoujinshiArtist CG'], ['one', 'LanguageAny'], ['toggle', 'Show removed ones'], ['text', 'Leave out tags'],
  ]);
  await page.click('.browse-filter-option[data-value="manga"]');
  await page.click('.browse-filter-option[data-value="cg"]');
  await choose(page, '#browseFilter-lang', 'Japanese');
  await page.click('.browse-filter[data-kind="toggle"] [role="switch"]');
  await page.type('#browseFilter-not', ' x y ');
  await page.click('#browseFiltersApply');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 5, null, { what: 'the filtered browse' });
  assert.deepEqual(await params(page), ['source=alpha', 'list=popular', 'f.cat=manga', 'f.cat=cg', 'f.lang=ja', 'f.gone=1', 'f.not=x y']);
  assert.equal((await titles(page))[0], 'Alpha  0 [{"filters":{"cat":["manga","cg"],"lang":"ja","gone":true,"not":"x y"}}]');
  assert.deepEqual(await button(page), ['', 'true', 'Filters: 4 on', 'Filters: 4 on', 'toolbar', 'quiet']);
  assert.equal(await label(page, '#browseListPick'), 'Filtered');
  assert.equal(await label(page, '#browseSort'), 'Latest', 'the source\'s own order');
  // Opened again: what is set, shown; Escape changes nothing.
  await openDialog(page);
  assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.browse-filter-option [data-slot="checkbox"][data-checked]').length, (document.querySelector('#browseFilter-lang [aria-hidden="false"]') ?? document.querySelector('#browseFilter-lang .truncate') ?? document.querySelector('#browseFilter-lang')).textContent,
    document.querySelector('.browse-filter[data-kind="toggle"] [role="switch"]').getAttribute('aria-checked') === 'true', document.querySelector('#browseFilter-not').value]), [2, 'Japanese', true, 'x y']);
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('#browseFiltersDialog'), null, { what: 'closed' });
  assert.equal((await params(page)).length, 7);
  // Back: the list, asked nothing more; Forward: the filtered browse, from what was read.
  const asked = await searches(page);
  await page.goBack();
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 8, null, { what: 'the list again' });
  await page.goForward();
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 5, null, { what: 'the filtered browse again' });
  assert.equal(await searches(page), asked, 'each set of filters asked once');
});

test('the search\'s order and the filters kept as the words change, dropped as the source does; Reset', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular&q=cat&f.lang=en');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 3, null, { what: 'the search' });
  assert.deepEqual(await choose(page, '#browseSort', 'Top rated'), ['Latest*', 'Popular', 'Top rated']);
  await until(page, () => location.search.includes('sort=rated'), null, { what: 'the order in the address' });
  await until(page, () => document.querySelector('.browse-grid .card-title')?.textContent.endsWith('"sort":"rated"}]'), null, { what: 'its answer' });
  assert.equal((await titles(page))[0], 'Alpha cat 0 [{"filters":{"lang":"en"},"sort":"rated"}]');
  // Other words: the filters and the order kept.
  await page.$eval('#browseSearch', (e) => { e.focus(); e.select(); });
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await until(page, () => !location.search.includes('q='), null, { what: 'no words' });
  assert.deepEqual(await params(page), ['source=alpha', 'list=popular', 'f.lang=en', 'sort=rated']);
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 5, null, { what: 'the filtered browse' });
  // Reset, then Apply: the search of nothing in its order alone; the source's own order: the list.
  await openDialog(page);
  await page.click('#browseFiltersReset');
  assert.equal(await label(page, '#browseFilter-lang'), 'Any');
  await page.click('#browseFiltersApply');
  await until(page, () => !location.search.includes('f.'), null, { what: 'no filters' });
  assert.deepEqual(await params(page), ['source=alpha', 'list=popular', 'sort=rated']);
  await until(page, () => document.querySelector('.browse-grid .card-title')?.textContent === 'Alpha  0 [{"sort":"rated"}]', null, { what: 'the search of nothing in its order' });
  await choose(page, '#browseSort', 'Latest');
  await until(page, () => !location.search.includes('sort='), null, { what: 'the list' });
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 8, null, { what: 'the list\'s cards' });
  assert.equal(await page.$('#browseSort'), null);
  // Another source: its filters and order dropped (the words kept where it searches); it declares none: no button.
  await page.goto(`${origin}/browse?source=alpha&list=popular&q=cat&f.lang=en&sort=popular`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 3, null, { what: 'the search' });
  await choose(page, '#browseSourcePick', 'Beta');
  await until(page, () => location.search.includes('source=beta'), null, { what: 'Beta' });
  assert.deepEqual(await params(page), ['source=beta', 'list=popular', 'q=cat']);
  assert.deepEqual([await page.$('#browseFilters'), await page.$('#browseSort')], [null, null]);
});

test('a phone: the heading keeps its order and Filters at its end, on a line of their own where its line cannot hold them; the dialog fits', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular&q=cat&f.cat=doujin', { width: 390, height: 844, hasTouch: true, isMobile: true });
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 3, null, { what: 'the search' });
  const fit = await page.evaluate(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect();
    const head = box('.browse-heading'), tools = box('.browse-heading-tools'), back = box('#browseBack');
    // (Clear of what names the grid: under it, or after the last of it on its line.)
    const named = [...document.querySelectorAll('.browse-heading > :not(.browse-heading-tools, .sr-only)')].map((el) => el.getBoundingClientRect().right);
    return { inside: tools.right <= head.right + 0.5 && tools.left >= head.left, clear: tools.top >= back.bottom || tools.left >= Math.max(...named), atEnd: Math.abs(tools.right - head.right) <= 0.5, wide: document.documentElement.scrollWidth <= innerWidth,
      targets: [...document.querySelectorAll('#browseFilters, #browseSort')].map((b) => b.getBoundingClientRect().height >= 40) };
  });
  assert.deepEqual(fit, { inside: true, clear: true, atEnd: true, wide: true, targets: [true, true] });
  await openDialog(page);
  assert.ok(await page.$eval('#browseFiltersDialog', (d) => { const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
});

test('a list\'s own filters: offered on it, named by the page where the source doesn\'t; the list asked with them; kept on another list where they apply; not offered while it searches', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=gamma&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 6, null, { what: 'the list' });
  await openDialog(page);
  assert.deepEqual(await page.$$eval('#browseFiltersDialog .browse-filter', (fs) => fs.map((f) => [f.dataset.filter, f.dataset.kind, f.textContent])), [
    ['genre', 'one', 'GenreAll'], ['weekday', 'many', 'WeekdayMondayTuesdayWednesdayThursdayFridaySaturdaySunday'],
  ], 'the list\'s own, not the search\'s');
  await choose(page, '#browseFilter-genre', 'Drama');
  await page.click('.browse-filter-option[data-value="tue"]');
  await page.click('#browseFiltersApply');
  await until(page, () => location.search.includes('f.'), null, { what: 'the filters in the address' });
  assert.deepEqual(await params(page), ['source=gamma', 'list=popular', 'f.genre=drama', 'f.weekday=tue']);
  await until(page, () => document.querySelector('.browse-grid .card-title')?.textContent.includes('['), null, { what: 'the filtered list' });
  assert.equal((await titles(page))[0], 'Gamma popular 0 [{"filters":{"genre":"drama","weekday":["tue"]}}]', 'the list, asked with them');
  assert.equal(await label(page, '#browseListPick'), 'Popular', 'still the list');
  assert.equal(await page.$('#browseSort'), null, 'no order on a list');
  assert.deepEqual(await button(page), ['', 'true', 'Filters: 2 on', 'Filters: 2 on', 'toolbar', 'quiet']);
  // Another list: what applies there kept.
  await choose(page, '#browseListPick', 'Latest');
  await until(page, () => location.search.includes('list=latest'), null, { what: 'the other list' });
  assert.deepEqual(await params(page), ['source=gamma', 'list=latest', 'f.weekday=tue']);
  await until(page, () => document.querySelector('.browse-grid .card-title')?.textContent === 'Gamma latest 0 [{"filters":{"weekday":["tue"]}}]', null, { what: 'that list filtered' });
  // Words: the list's filters dropped; the search's offered.
  await page.type('#browseSearch', 'cat');
  await page.keyboard.press('Enter');
  await until(page, () => location.search.includes('q=cat'), null, { what: 'the search' });
  assert.deepEqual(await params(page), ['source=gamma', 'list=latest', 'q=cat']);
  await openDialog(page);
  assert.deepEqual(await page.$$eval('#browseFiltersDialog .browse-filter', (fs) => fs.map((f) => f.dataset.filter)), ['lang']);
  await page.keyboard.press('Escape');
  // A source whose search takes none: no button while it searches.
  await page.goto(`${origin}/browse?source=delta&list=popular&q=cat`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 2, null, { what: 'Delta\'s search' });
  assert.equal(await page.$('#browseFilters'), null);
  await page.goto(`${origin}/browse?source=delta&list=popular`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 3, null, { what: 'Delta\'s list' });
  assert.ok(await page.$('#browseFilters'));
});
