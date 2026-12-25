// browse-filters.browser.mjs — a source's search's filters and order on a grid, over made-up sources
// (stand-in-sources.mjs): Filters only for a source that declares some, its dialog a section a filter by kind (a
// one-of's Select, a many-of's options, a toggle, a text), Apply going to the source's search with them (with no words,
// a filtered browse: its search of nothing), in the address, the button saying how many are set, the page's heading
// naming the view; the search's order while it is a search, in the toolbar where a list's Select stands, and no list
// named beside it (the source's own first; another in the address); both kept as the words change, dropped as the
// source does; Reset and Escape; each set of them asked once; a phone's toolbar as the library's, in the middle.
// A list's own filters (`on` it): offered on that list (named by the page where
// the source names them not, a weekday in the app's language), the list asked with them, kept on another list only
// where they apply there, and not offered while it searches. A list of more than ten options folded under its name.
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
const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, name: `Option ${i + 1}` }));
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
  { id: 'epsilon', name: 'Epsilon', lists: { popular: { total: 6, part: 6 } }, search: { cat: 2, '': 5 }, sorts: ['latest', 'popular'], filters: [
    { id: 'hot', name: 'Hot', kind: 'toggle', on: ['popular', 'search'] },
    { id: 'lang', name: 'Language', kind: 'one', options: [{ id: 'any', name: 'Any' }, { id: 'en', name: 'English' }] },
  ] },
  { id: 'zeta', name: 'Zeta', lists: { popular: { total: 6, part: 6 } }, search: { '': 5 }, filters: [
    { id: 'ten', name: 'Ten', kind: 'many', options: many(10) },
    { id: 'genre', name: 'Genres', kind: 'many', options: many(39) },
    { id: 'not-genre', name: 'Without genres', kind: 'many', options: many(39) },
  ] },
  { id: 'eta', name: 'Eta', lists: { popular: { total: 6, part: 6 } }, search: { '': 5 },
    layout: [['cat'], ['where'], ['spoken', 'without'], ['tags'], ['pages', 'stars'], ['posted', 'liked'], ['year', 'only']],
    filters: [
      { id: 'cat', name: 'Category', kind: 'many', columns: 5, options: ['Doujinshi', 'Manga', 'Artist CG', 'Game CG', 'Western', 'Non-H', 'Image Set', 'Cosplay', 'Asian', 'Misc'].map((name, i) => ({ id: `c${i}`, name })) },
      { id: 'where', name: 'Partition', kind: 'many', columns: 3, options: [{ id: 'w1', name: 'One', hint: 'Official translations and uncensored works' }, { id: 'w2', name: 'Two', hint: 'Mirror' }, { id: 'w3', name: 'Three' }] },
      { id: 'spoken', name: 'Language', kind: 'many', look: 'search', options: [{ id: 'en', name: 'English' }, { id: 'fr', name: 'French' }, { id: 'ja', name: 'Japanese' }] },
      { id: 'without', name: 'Leave out tags', kind: 'words' },
      { id: 'tags', name: 'Tags', kind: 'tags', exclude: true, match: ['all', 'any'], matchOut: ['any', 'all'], groups: [
        { id: 'genre', name: 'Genres', options: many(24) }, { id: 'theme', name: 'Themes', options: Array.from({ length: 12 }, (_, i) => ({ id: `t${i + 1}`, name: `Theme ${i + 1}` })) },
        { id: 'warning', name: 'Content', options: [{ id: 'gore', name: 'Gore' }, { id: 'violence', name: 'Violence' }] }] },
      { id: 'pages', name: 'Pages', kind: 'range', of: 'number' },
      { id: 'stars', name: 'Minimum rating', kind: 'one', look: 'segments', options: [{ id: 'any', name: 'Any' }, { id: 'two', name: '2+' }, { id: 'three', name: '3+' }] },
      { id: 'posted', name: 'Posted', kind: 'range', of: 'date' },
      { id: 'liked', name: 'Favourites', kind: 'number', max: 5000 },
      { id: 'year', name: 'Year', kind: 'number', of: 'year' },
      { id: 'only', name: 'Has chapters', kind: 'toggle' },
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
        for (const o of await page.$$('[data-slot="select-list"][data-open] [data-slot="select-option"]')) if ((await o.evaluate((e) => { const c = e.cloneNode(true); c.querySelector('[data-slot="legacy"]')?.remove(); return c.textContent; })) === pick) { await o.click(); break; }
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

test('Filters: a section a filter by kind; Apply goes to the filtered browse, in the address, the button on, its tip counting them; the heading names it, the toolbar the order alone', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 8, null, { what: 'the list' });
  assert.deepEqual(await button(page), ['', 'false', 'Filters', 'Filters', 'toolbar', 'quiet']);
  assert.equal(await page.$('#browseSort'), null, 'no order on a list');
  await openDialog(page);
  assert.deepEqual(await page.$$eval('#browseFiltersDialog .choice', (fs) => fs.map((f) => [f.dataset.kind, f.textContent])), [
    ['many', 'CategoryMangaDoujinshiArtist CG'], ['one', 'LanguageAny'], ['toggle', 'Show removed ones'], ['text', 'Leave out tags'],
  ]);
  await page.click('.choice-option[data-value="manga"]');
  await page.click('.choice-option[data-value="cg"]');
  await choose(page, '#browseFilter-lang', 'Japanese');
  await page.click('.choice[data-kind="toggle"] [role="switch"]');
  await page.type('#browseFilter-not', ' x y ');
  await page.click('#browseFiltersApply');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 5, null, { what: 'the filtered browse' });
  assert.deepEqual(await params(page), ['source=alpha', 'list=popular', 'f.cat=manga', 'f.cat=cg', 'f.lang=ja', 'f.gone=1', 'f.not=x y']);
  assert.equal((await titles(page))[0], 'Alpha  0 [{"filters":{"cat":["manga","cg"],"lang":"ja","gone":true,"not":"x y"}}]');
  assert.deepEqual(await button(page), ['', 'true', 'Filters: 4 on', 'Filters: 4 on', 'toolbar', 'quiet']);
  assert.deepEqual([await page.$('#browseListPick'), await page.$eval('main h1', (h) => h.textContent)], [null, 'Alpha · Filtered'], 'no list named while it searches');
  assert.deepEqual(await page.$$eval('.browse-toolbar :is(button, select)', (els) => els.map((el) => el.id)), ['browseSort', 'browseFilters'], 'the order where the list stands, then Filters');
  assert.equal(await label(page, '#browseSort'), 'Latest', 'the source\'s own order');
  // Opened again: what is set, shown; Escape changes nothing.
  await openDialog(page);
  assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.choice-option [data-slot="checkbox"][data-checked]').length, (document.querySelector('#browseFilter-lang [aria-hidden="false"]') ?? document.querySelector('#browseFilter-lang .truncate') ?? document.querySelector('#browseFilter-lang')).textContent,
    document.querySelector('.choice[data-kind="toggle"] [role="switch"]').getAttribute('aria-checked') === 'true', document.querySelector('#browseFilter-not').value]), [2, 'Japanese', true, 'x y']);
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
  await page.$eval('#browseSearch', (e) => { e.focus(); getSelection().selectAllChildren(e); });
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
  await choose(page, '#browseSourceNav', 'Beta');
  await until(page, () => location.search.includes('source=beta'), null, { what: 'Beta' });
  assert.deepEqual(await params(page), ['source=beta', 'list=popular', 'q=cat']);
  assert.deepEqual([await page.$('#browseFilters'), await page.$('#browseSort')], [null, null]);
});

test('a phone: the toolbar\'s order and Filters on one line in the middle, as the library\'s, nothing past the window; the dialog fits', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular&q=cat&f.cat=doujin', { width: 390, height: 844, hasTouch: true, isMobile: true });
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 3, null, { what: 'the search' });
  const fit = await page.evaluate(() => {
    const [sort, filters] = ['#browseSort', '#browseFilters'].map((s) => document.querySelector(s).getBoundingClientRect());
    return { line: [sort.top, sort.height, filters.top, filters.height], gap: Math.round((filters.left - sort.right) * 10) / 10, middle: Math.abs((sort.left + filters.right) / 2 - innerWidth / 2) <= 0.5,
      inside: sort.left >= 0 && filters.right <= innerWidth, wide: document.documentElement.scrollWidth <= innerWidth };
  });
  // (34 tall on a phone too, as the library's sort and filter button are.)
  assert.deepEqual(fit, { line: [fit.line[0], 34, fit.line[0], 34], gap: 12, middle: true, inside: true, wide: true });
  await openDialog(page);
  assert.ok(await page.$eval('#browseFiltersDialog', (d) => { const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
});

test('a list\'s own filters: offered on it, named by the page where the source doesn\'t; the list asked with them; kept on another list where they apply; not offered while it searches', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=gamma&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 6, null, { what: 'the list' });
  await openDialog(page);
  assert.deepEqual(await page.$$eval('#browseFiltersDialog .choice', (fs) => fs.map((f) => [f.dataset.choice, f.dataset.kind, f.textContent])), [
    ['genre', 'one', 'GenreAll'], ['weekday', 'many', 'WeekdayMondayTuesdayWednesdayThursdayFridaySaturdaySunday'],
  ], 'the list\'s own, not the search\'s');
  await choose(page, '#browseFilter-genre', 'Drama');
  await page.click('.choice-option[data-value="tue"]');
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
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 2, null, { what: 'the cards of the search' });
  await openDialog(page);
  assert.deepEqual(await page.$$eval('#browseFiltersDialog .choice', (fs) => fs.map((f) => f.dataset.choice)), ['lang']);
  await page.keyboard.press('Escape');
  // A source whose search takes none: no button while it searches.
  await page.goto(`${origin}/browse?source=delta&list=popular&q=cat`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 2, null, { what: 'Delta\'s search' });
  assert.equal(await page.$('#browseFilters'), null);
  await page.goto(`${origin}/browse?source=delta&list=popular`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 3, null, { what: 'Delta\'s list' });
  assert.ok(await page.$('#browseFilters'));
});

test('a list with some of the search\'s filters offers the others too: its own chosen, the list with it; one of the search\'s, a filtered browse with both, and the list again without it', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=epsilon&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 6, null, { what: 'the list' });
  await openDialog(page);
  assert.deepEqual(await page.$$eval('#browseFiltersDialog .choice', (fs) => fs.map((f) => f.dataset.choice)), ['hot', 'lang']);
  await page.click('.choice[data-kind="toggle"] [role="switch"]');
  await page.click('#browseFiltersApply');
  await until(page, () => location.search.includes('f.hot=1'), null, { what: 'the list with its filter' });
  await until(page, () => document.querySelector('.browse-grid .card-title')?.textContent.includes('hot'), null, { what: 'its answer' });
  assert.ok(await page.$('main h1').then((h) => h.evaluate((e) => !e.textContent.endsWith('Filtered'))), 'still the list');
  await openDialog(page);
  await choose(page, '#browseFilter-lang', 'English');
  await page.click('#browseFiltersApply');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 5, null, { what: 'the filtered browse' });
  assert.equal((await titles(page))[0], 'Epsilon  0 [{"filters":{"hot":true,"lang":"en"}}]');
  assert.deepEqual([await params(page), (await button(page))[2]], [['source=epsilon', 'list=popular', 'f.hot=1', 'f.lang=en'], 'Filters: 2 on']);
  await openDialog(page);
  await choose(page, '#browseFilter-lang', 'Any');
  await page.click('#browseFiltersApply');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 6, null, { what: 'the list again' });
  assert.deepEqual(await params(page), ['source=epsilon', 'list=popular', 'f.hot=1']);
});

test('an option whose words are cut says them whole under the pointer, and one whose words fit says nothing', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=zeta&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 6, null, { what: 'the list' });
  await openDialog(page);
  const tip = async (sel) => { await page.mouse.move(2, 2); await page.hover(sel); await sleep(60); return page.evaluate(() => { const el = document.querySelector('.shiori-tip'); return el?.checkVisibility() ? el.textContent : ''; }); };
  const [first, second] = ['1', '2'].map((n) => `.choice[data-choice="ten"] .choice-option:nth-child(${n})`);
  const long = 'Rough or machine translations of anything';
  await page.$eval(second, (el, long) => { el.querySelector('.truncate').textContent = long; el.dataset.tipCut = long; }, long);
  assert.deepEqual([await tip(first), await tip(second)], ['', long]);
});

test('more than ten options to tick are folded under their name: opened and closed by a press, how many are ticked beside it, open at first where any is; what was pressed stays where it is', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=zeta&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 6, null, { what: 'the list' });
  const heads = () => page.$$eval('#browseFiltersDialog .choice', (cs) => cs.map((c) => { const b = c.querySelector('[data-slot="collapsible-trigger"]'); return [c.dataset.choice, b && [b.textContent, b.getAttribute('aria-expanded')], c.querySelector('.choice-options').checkVisibility()]; }));
  const top = (sel) => page.$eval(sel, (el) => el.getBoundingClientRect().top);
  const genres = '.choice[data-choice="genre"] [data-slot="collapsible-trigger"]';
  await openDialog(page);
  assert.deepEqual(await heads(), [['ten', null, true], ['genre', ['Genres', 'false'], false], ['not-genre', ['Without genres', 'false'], false]]);
  // Its name as the others are: the same type, the same distance to its options once open.
  const look = () => page.evaluate((sel) => {
    const type = (el) => { const s = getComputedStyle(el); return [s.fontSize, s.fontWeight, s.letterSpacing, s.textTransform, s.color].join(' '); };
    const words = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
    const plain = document.querySelector('.choice[data-choice="ten"]'), folded = document.querySelector('.choice[data-choice="genre"]');
    const said = [plain.querySelector('[data-slot="eyebrow"]'), folded.querySelector(`${sel.split(' ').pop()} span`)];
    return [plain, folded].map((c, i) => [type(said[i]), +(words(said[i]).top - c.getBoundingClientRect().top).toFixed(1), +(c.querySelector('.choice-options').getBoundingClientRect().top - words(said[i]).bottom).toFixed(1), +(words(said[i]).left - c.getBoundingClientRect().left).toFixed(1)]);
  }, genres);
  const before = [await top('#browseFiltersDialog'), await top(genres)];
  await page.click(genres);
  await page.mouse.move(2, 2);
  assert.deepEqual([await top('#browseFiltersDialog'), await top(genres)], before, 'nothing moved but what is under it');
  assert.deepEqual((await heads()).map(([, , shown]) => shown), [true, true, false]);
  const [plain, folded] = await look();
  assert.equal(folded[0], plain[0]);
  for (const i of [2, 3]) assert.ok(Math.abs(folded[i] - plain[i]) <= 1, `${plain} | ${folded}`);
  await page.click('.choice[data-choice="genre"] .choice-option[data-value="o2"]');
  await page.click('.choice[data-choice="genre"] .choice-option[data-value="o5"]');
  await page.click(genres);
  assert.deepEqual((await heads())[1], ['genre', ['Genres2', 'false'], false], 'closed, it says how many are ticked');
  await page.click('#browseFiltersApply');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 5, null, { what: 'the filtered browse' });
  assert.deepEqual(await params(page), ['source=zeta', 'list=popular', 'f.genre=o2', 'f.genre=o5']);
  await openDialog(page);
  assert.deepEqual((await heads()).map(([, head, shown]) => [head?.[1] ?? null, shown]), [[null, true], ['true', true], ['false', false]], 'opened again: the one with some ticked is open');
  // By the keyboard, and in a short window: or a narrow one, the dialog stays inside it.
  await page.focus(genres);
  await page.keyboard.press('Enter');
  assert.equal((await heads())[1][1][1], 'false');
  await page.keyboard.press('Space');
  for (const viewport of [{ width: 1280, height: 420 }, { width: 390, height: 844 }]) {
    await page.setViewport(viewport);
    const [box, inner] = [await page.$eval('#browseFiltersDialog', (el) => { const r = el.getBoundingClientRect(); return [r.top, r.bottom, r.left, r.right]; }), await page.evaluate(() => [innerWidth, innerHeight])];
    assert.ok(box[0] >= 0 && box[1] <= inner[1] && box[2] >= 0 && box[3] <= inner[0], `${box} in ${inner}`);
  }
});

test('a source\'s own layout: two side by side, the columns it asks for, a box that finds a language or a tag, ranges, a row of buttons; each in the address, asked, and shown again', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=eta&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 6, null, { what: 'the list' });
  await openDialog(page);
  assert.deepEqual(await page.$$eval('#browseFiltersDialog .filter-row', (rows) => rows.map((r) => [...r.children].map((c) => c.dataset.choice))),
    [['cat'], ['where'], ['spoken', 'without'], ['tags'], ['pages', 'stars'], ['posted', 'liked'], ['year', 'only']]);
  const lines = (sel) => page.$$eval(sel, (os) => { const tops = os.map((o) => Math.round(o.getBoundingClientRect().top)); return [...new Set(tops)].map((y) => tops.filter((x) => x === y).length); });
  assert.deepEqual(await lines('.choice[data-choice="cat"] .choice-option'), [5, 5]);
  assert.deepEqual(await lines('.choice[data-choice="where"] .choice-option'), [3]);
  assert.deepEqual(await page.$$eval('#browseFiltersDialog [data-group]', (gs) => gs.map((g) => [g.dataset.group, g.querySelector('[data-slot="collapsible-trigger"]').getAttribute('aria-expanded')])), [['genre', 'true'], ['theme', 'false'], ['warning', 'true']]);
  // A language found by a part of its name, by the keyboard; another by a press; the first taken out again.
  await page.type('#browseFilter-spoken', 'jap');
  await page.keyboard.press('Enter');
  await page.type('#browseFilter-spoken', 'fr');
  await page.click('[data-slot="listbox-option"]');
  await page.click('[data-choice="spoken"] [data-slot="tag"]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'browseFilter-spoken', 'the box keeps the focus as one is taken out');
  assert.deepEqual(await page.$$eval('[data-choice="spoken"] [data-slot="tag"]', (els) => els.map((e) => e.textContent)), ['French']);
  // Words of the person's own, by Enter and by a comma.
  await page.type('#browseFilter-without', 'big hat');
  await page.keyboard.press('Enter');
  await page.type('#browseFilter-without', 'female:glasses,');
  // Tags: with, without, and any of those; one found in a closed group.
  await page.click('[data-group="genre"] [data-value="o2"]');
  await page.click('[data-group="genre"] [data-value="o5"]');
  await page.click('[data-group="warning"] [data-value="gore"]');
  await page.click('[data-group="warning"] [data-value="gore"]');
  await page.type('#browseFilter-tags-find', 'theme 7');
  await page.click('[data-group="theme"] [data-value="t7"]');
  assert.deepEqual(await page.$$eval('#browseFilter-tags [data-group]:not([hidden])', (gs) => gs.map((g) => g.dataset.group)), ['theme'], 'only the groups that hold it');
  await page.focus('#browseFilter-tags-find');
  await page.keyboard.press('Escape');
  assert.equal(await page.$eval('#browseFilter-tags-find', (i) => i.value), '', 'Escape empties the box alone');
  await page.click('[data-way="match"] [data-value="any"]');
  await page.type('#browseFilter-pages-from', '50');
  await page.type('#browseFilter-pages-to', '20');
  await page.click('[data-choice="stars"] [data-value="three"]');
  await page.$eval('#browseFilter-posted-from', (i) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '2025-01-31'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.type('#browseFilter-liked', '9000');
  assert.equal(await page.$eval('#browseFiltersSet', (e) => e.textContent), 'Filters: 7 on');
  await page.click('#browseFiltersApply');
  await until(page, () => document.querySelectorAll('.browse-grid .card-title').length === 5, null, { what: 'the filtered browse' });
  const asked = ['source=eta', 'list=popular', 'f.spoken=fr', 'f.without=big hat', 'f.without=female:glasses', 'f.tags=o2', 'f.tags=o5', 'f.tags=t7', 'f.tags=-gore', 'f.tags=match:any', 'f.pages=20..50', 'f.stars=three', 'f.posted=2025-01-31..', 'f.liked=5000'];
  assert.deepEqual(await params(page), asked);
  assert.equal((await titles(page))[0], `Eta  0 [${JSON.stringify({ filters: { spoken: ['fr'], without: ['big hat', 'female:glasses'], tags: { in: ['o2', 'o5', 't7'], out: ['gore'], match: 'any' },
    pages: { from: 20, to: 50 }, stars: 'three', posted: { from: '2025-01-31' }, liked: 5000 } })}]`);
  // Opened again, all as it was; applied as it is, nothing changes.
  await openDialog(page);
  assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('[data-slot="tri-state-toggle"][data-state="include"]').length, document.querySelectorAll('[data-slot="tri-state-toggle"][data-state="exclude"]').length,
    document.querySelector('#browseFilter-pages-from').value, document.querySelector('[data-choice="stars"] [data-pressed]').dataset.value, document.querySelector('[data-way="match"] [data-pressed]').dataset.value, document.querySelector('[data-group="theme"] [data-slot="collapsible-trigger"]').getAttribute('aria-expanded')]),
  [3, 1, '20', 'three', 'any', 'true']);
  await page.click('#browseFiltersApply');
  await sleep(200);
  assert.deepEqual(await params(page), asked);
  // A phone: one under the other, as many columns as the words leave room for, nothing past the window.
  await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true });
  await openDialog(page);
  assert.deepEqual(await lines('.choice[data-choice="cat"] .choice-option'), [2, 2, 2, 2, 2]);
  assert.deepEqual(await lines('.choice[data-choice="where"] .choice-option'), [1, 1, 1], 'a note is never broken inside a word');
  const box = await page.$eval('#browseFiltersDialog', (d) => { const r = d.getBoundingClientRect(), inside = d.querySelector('[data-slot="dialog-contents"]');
    return { fits: r.left >= 0 && r.right <= innerWidth, sideways: inside.scrollWidth - inside.clientWidth, low: Math.min(...[...d.querySelectorAll('.choice-option')].map((o) => o.getBoundingClientRect().height)),
      cut: [...d.querySelectorAll('.truncate')].filter((e) => e.scrollWidth > e.clientWidth && e.clientWidth).map((e) => e.textContent) }; });
  assert.deepEqual(box, { fits: true, sideways: 0, low: 44, cut: [] });
});
