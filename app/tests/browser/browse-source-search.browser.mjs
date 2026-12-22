// browse-source-search.browser.mjs — a source searched alone, from the header's search box over its grid (a source's
// See all), over made-up sources (stand-in-sources.mjs): the box names the source; Enter shows that source's results
// as a grid with their details, the address saying so, asking that source once and no other; the box alone says what
// is searched (no list is named beside it, nothing repeats the words); the source's menu keeps the search (a source
// that doesn't search: its list, the box disabled, saying so); an empty box goes back to the list the grid showed,
// where the lists are chosen again; Back and Forward between them; a pasted address opens its item; the front's box
// still searches every source, a row of it leading to that source's search grid.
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

const SPEC = { sources: [
  { id: 'alpha', name: 'Alpha', details: true, lists: { popular: { total: 30, part: 30 }, latest: { total: 12, part: 12 } }, search: { cat: 2 } },
  { id: 'beta', name: 'Beta', lists: { ongoing: { total: 6, part: 6 } }, search: false },
  { id: 'gamma', name: 'Gamma', lists: { popular: { total: 9, part: 9 } }, search: { cat: 4 } },
] };

async function open(t, path) {
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const page = await openPage(context, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, SPEC);
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const grid = (page, search, n) => until(page, ([search, n]) => location.search === search && document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === n,
  [search, n], { what: `${search}: ${n} cards` });
const box = (page) => page.$eval('#browseSearch', (i) => ({ value: i.textContent, placeholder: i.dataset.placeholder, disabled: i.getAttribute('aria-disabled') === 'true' }));
const searched = (page) => page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/search/')));
async function submit(page, text) {
  await page.$eval('#browseSearch', (i) => { i.focus(); getSelection().selectAllChildren(i); });
  await page.keyboard.press('Backspace');
  if (text) await page.type('#browseSearch', text);
  await page.keyboard.press('Enter');
}
async function choose(page, trigger, pick) {
  await page.click(trigger);
  await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  await sleep(250);
  const listed = await page.$$eval('[data-slot="select-list"][data-open] [data-slot="select-option"]', (os) => os.map((o) => `${o.textContent}${o.hasAttribute('data-selected') ? '*' : ''}`));
  if (pick == null) await page.keyboard.press('Escape');
  else {
    for (const o of await page.$$('[data-slot="select-list"][data-open] [data-slot="select-option"]')) {
      if ((await o.evaluate((e) => { const c = e.cloneNode(true); c.querySelector('[data-slot="legacy"]')?.remove(); return c.textContent; })) === pick) { await o.click(); break; }
    }
  }
  await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the menu closed' });
  await sleep(250);
  return listed;
}

test('a source\'s grid searches that source alone: its results as a grid with their details, asked once of it and of no other; the address says so', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await grid(page, '?source=alpha&list=popular', 30);
  assert.deepEqual(await box(page), { value: '', placeholder: 'Search Alpha', disabled: false });
  await submit(page, 'cat');
  await grid(page, '?source=alpha&list=popular&q=cat', 2);
  assert.deepEqual(await searched(page), ['standin://x/alpha/search/cat'], 'that source, once');
  assert.equal(await page.$eval('.browse-grid .card-meta', (m) => m.textContent), '20 pages', 'with their details');
  assert.equal(await page.$eval('main h1', (h) => h.textContent), 'Alpha · “cat”');
  assert.deepEqual(await box(page), { value: 'cat', placeholder: 'Search Alpha', disabled: false });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'browseSearch', 'the box kept, and its focus');
  // The box alone says what is searched: no list named, the words shown nowhere else.
  assert.equal(await page.$('#browseListPick'), null);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.app-header *, main *')].filter((e) => !e.closest('.sr-only, .browse-grid, #browseSearch') && e.children.length === 0 && e.textContent.includes('cat')).length), 0);
  // Nothing found: said so.
  await submit(page, 'none');
  await until(page, () => location.search === '?source=alpha&list=popular&q=none' && !!document.getElementById('browseNone'), null, { what: 'nothing found' });
});

test('the source\'s menu keeps the search (a source that doesn\'t search: its list, the box disabled); an empty box goes back to the list, where another is chosen; Back and Forward', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=latest');
  await grid(page, '?source=alpha&list=latest', 12);
  await submit(page, 'cat');
  await grid(page, '?source=alpha&list=latest&q=cat', 2);
  await choose(page, '#browseSourceNav', 'Gamma');
  await grid(page, '?source=gamma&list=popular&q=cat', 4);
  assert.deepEqual(await box(page), { value: 'cat', placeholder: 'Search Gamma', disabled: false });
  assert.deepEqual(await searched(page), ['standin://x/alpha/search/cat', 'standin://x/gamma/search/cat']);
  await choose(page, '#browseSourceNav', 'Beta');
  await grid(page, '?source=beta&list=ongoing', 6);
  assert.deepEqual(await box(page), { value: '', placeholder: 'Beta has no search', disabled: true });
  // (Alpha at the list kept for its row: none kept, its first.)
  await choose(page, '#browseSourceNav', 'Alpha');
  await grid(page, '?source=alpha&list=popular', 30);
  await submit(page, 'cat');
  await grid(page, '?source=alpha&list=popular&q=cat', 2);
  await submit(page, '');
  await grid(page, '?source=alpha&list=popular', 30);
  assert.equal((await box(page)).value, '', 'a list: the box empty');
  await choose(page, '#browseListPick', 'Latest');
  await grid(page, '?source=alpha&list=latest', 12);
  await submit(page, 'cat');
  await grid(page, '?source=alpha&list=latest&q=cat', 2);
  await submit(page, '');
  await grid(page, '?source=alpha&list=latest', 12);
  // Back and Forward through them.
  const steps = [['?source=alpha&list=latest&q=cat', 2, 'cat'], ['?source=alpha&list=latest', 12, ''], ['?source=alpha&list=popular', 30, ''], ['?source=alpha&list=popular&q=cat', 2, 'cat']];
  for (const [search, n, value] of steps) {
    await page.goBack();
    await grid(page, search, n);
    assert.equal((await box(page)).value, value, search);
  }
  for (const [search, n] of [['?source=alpha&list=popular', 30], ['?source=alpha&list=latest', 12], ['?source=alpha&list=latest&q=cat', 2]]) {
    await page.goForward();
    await grid(page, search, n);
  }
  assert.equal((await searched(page)).filter((u) => u.endsWith('/alpha/search/cat')).length, 1, 'kept: asked once');
});

test('a pasted address opens its item; the front\'s box searches every source, a row leading to its source\'s search grid', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await grid(page, '?source=alpha&list=popular', 30);
  await submit(page, 'https://example.com/gamma/gamma-popular-1');
  await until(page, () => location.search === '?source=gamma&item=gamma-popular-1', null, { what: 'the item' });
  assert.deepEqual(await searched(page), [], 'nothing searched');
  await page.goto(`${origin}/browse`, { waitUntil: 'load' });
  await page.waitForSelector('#browseSearch');
  assert.equal((await box(page)).placeholder, 'Search or paste a link');
  await submit(page, 'cat');
  await until(page, () => document.querySelectorAll('[data-searched="cat"] .browse-row').length === 2 && !document.querySelector('[data-searched] .spinner, [data-searched] [role="progressbar"]'), null, { what: 'two rows' });
  assert.deepEqual((await searched(page)).sort(), ['standin://x/alpha/search/cat', 'standin://x/gamma/search/cat']);
  assert.deepEqual(await page.$$eval('[data-searched] .browse-row-link', (as) => as.map((a) => a.getAttribute('href')).sort()),
    ['browse?source=alpha&list=popular&q=cat', 'browse?source=gamma&list=popular&q=cat']);
  await page.click('[data-row="gamma"] .browse-row-link');
  await grid(page, '?source=gamma&list=popular&q=cat', 4);
  assert.equal((await searched(page)).length, 2, 'the row\'s answer: nothing asked again');
});
