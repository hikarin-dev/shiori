// kept-search.browser.mjs — the search kept as the person goes from page to page (src/lib/kept-search.ts): the library,
// Browse and a source each open on what the last search box held, whichever menu or link leads there, past pages with
// no search box and a source that has no search; the logo, the site's own address and the page chosen where it already
// shows open on none, and it is forgotten. Settings → Library → Keep search off, nothing goes along. Over made-up
// sources (stand-in-sources.mjs).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GID = '1790000000301';
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const SPEC = { sources: [
  { id: 'alpha', name: 'Alpha', lists: { popular: { total: 30, part: 30 } }, search: { cat: 2, dog: 3 } },
  { id: 'beta', name: 'Beta', lists: { ongoing: { total: 6, part: 6 } }, search: false },
  { id: 'gamma', name: 'Gamma', lists: { popular: { total: 9, part: 9 } }, search: { cat: 4, dog: 5 } },
] };

async function open(t, path, viewport = { width: 1280, height: 900 }) {
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const page = await openPage(context, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, SPEC);
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
// At `address`, its search box holding `text` (null: a page with none).
const at = (page, address, text) => until(page, ([address, text]) => location.pathname + location.search === address
  && (document.querySelector('.app-header .header-search, .phone-bar .header-search')?.textContent.trim() ?? null) === text, [address, text], { what: `${address} holding ${text}` });
const drawn = async (page) => { await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]'); await sleep(250); };
async function choose(page, menu, name) {
  await page.click(`${menu} [data-slot="select-trigger"], ${menu}[data-slot="select-trigger"]`);
  await drawn(page);
  const option = await page.evaluateHandle((name) => [...document.querySelectorAll('[data-slot="select-list"][data-open] [data-slot="select-option"]')].find((o) => o.textContent.replace(/Legacy$/, '') === name), name);
  await option.click();
  await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the menu closed' });
  await sleep(250);
}
const PAGE = '#pageNav', SOURCE = '#browseSourceNav';
const NAME = '.page-nav [data-slot="select-press"]', SOURCE_NAME = '.trail-menu [data-slot="select-press"]';
const type = async (page, box, text) => { await page.waitForSelector(box); await page.type(box, text); };

test('typed in the library, it goes along to Browse, a source, another, Settings and back; Back shows each page as it was', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/');
  await type(page, '#searchBox', 'cat');
  await page.click('#browseBtn');
  await at(page, '/browse?q=cat', 'cat');
  await (await page.waitForSelector('.browse-row[data-row="alpha"] a.browse-row-link')).click();
  await at(page, '/browse?source=alpha&list=popular&q=cat', 'cat');
  await choose(page, SOURCE, 'Gamma');
  await at(page, '/browse?source=gamma&list=popular&q=cat', 'cat');
  await choose(page, PAGE, 'Settings');
  await at(page, '/settings', null);
  await choose(page, PAGE, 'Browse');
  await at(page, '/browse?q=cat', 'cat');
  await choose(page, PAGE, 'Library');
  await at(page, '/?q=cat', 'cat');
  await page.goBack();
  await at(page, '/browse?q=cat', 'cat');
  await page.goBack();
  await at(page, '/settings', null);
  await page.goBack();
  await at(page, '/browse?source=gamma&list=popular&q=cat', 'cat');
});

test('past an item, a source with no search and words typed but not searched', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  // Typed on the front, not searched: a source's shortcut searches it there.
  await type(page, '#browseSearch', 'dog');
  await (await page.waitForSelector('.browse-shortcut[href*="source=alpha"]')).click();
  await at(page, '/browse?source=alpha&list=popular&q=dog', 'dog');
  // An item has no box; its own source is gone back to with the search.
  await (await page.waitForSelector('.browse-grid .browse-card[data-ref] .card-thumb-wrap')).click();
  await until(page, () => !!document.querySelector('.browse-item #browseTitle'), null, { what: 'the item' });
  await page.click(SOURCE_NAME);
  await at(page, '/browse?source=alpha&list=popular&q=dog', 'dog');
  await choose(page, SOURCE, 'Beta');
  await at(page, '/browse?source=beta&list=ongoing', '');
  await choose(page, SOURCE, 'Gamma');
  await at(page, '/browse?source=gamma&list=popular&q=dog', 'dog');
  // The page's name over a source is Browse itself, another page than the source's.
  await page.click(NAME);
  await at(page, '/browse?q=dog', 'dog');
});

test('the logo, the site\'s own address and the page chosen where it shows open on none, and it is forgotten', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular&q=cat');
  await at(page, '/browse?source=alpha&list=popular&q=cat', 'cat');
  await page.click(SOURCE_NAME);                                       // source → the same
  await at(page, '/browse?source=alpha&list=popular', '');
  await choose(page, PAGE, 'Library');
  await at(page, '/', '');
  await type(page, '#searchBox', 'cat');
  await page.click(NAME);                                              // library → library
  await until(page, () => document.getElementById('searchBox').textContent === '', null, { what: 'emptied' });
  await page.click('#browseBtn');
  await at(page, '/browse', '');
  await type(page, '#browseSearch', 'cat');
  await page.keyboard.press('Enter');
  await at(page, '/browse?q=cat', 'cat');
  await page.click(NAME);                                              // Browse → Browse
  await at(page, '/browse', '');
  await type(page, '#browseSearch', 'cat');
  await page.click('.app-header .brand-wrap');                         // the logo
  await at(page, '/', '');
  await page.click('#browseBtn');
  await at(page, '/browse', '');
  await type(page, '#browseSearch', 'cat');
  await page.goto(`${origin}/`, { waitUntil: 'load' });                // the site's own address
  await at(page, '/', '');
  // The X empties it for the pages after, too.
  await type(page, '#searchBox', 'cat');
  await page.click('#searchClear');
  await page.click('#browseBtn');
  await at(page, '/browse', '');
});

test('Settings → Library → Keep search: on by default; off, nothing goes along, at once', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/');
  await type(page, '#searchBox', 'cat');
  await choose(page, PAGE, 'Settings');
  await page.waitForSelector('#libKeepSearch');
  assert.equal(await page.$eval('#libKeepSearch', (el) => el.checked), true);
  await (await page.evaluateHandle(() => document.getElementById('libKeepSearch').parentElement.querySelector('[role="switch"]'))).click();
  await until(page, () => localStorage.getItem('shiori-keep-search') === '0', null, { what: 'kept' });
  await choose(page, PAGE, 'Library');
  await at(page, '/', '');
  await type(page, '#searchBox', 'cat');
  await page.click('#browseBtn');
  await at(page, '/browse', '');
});

test('the reader\'s page menu takes it along', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/');
  await page.waitForSelector('#searchBox');
  await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'A cat', japanese: '', pretty: '' }, tags: [], numPages: 1 });
    const c = new OffscreenCanvas(60, 90);
    c.getContext('2d').fillRect(0, 0, 60, 90);
    await api.pages.put(gid, 1, await c.convertToBlob({ type: 'image/png' }));
    localStorage.setItem('shiori-reader-nav', 'top');
    localStorage.setItem('shiori-reader-pin', '1');
  }, GID);
  await type(page, '#searchBox', 'cat');
  await until(page, () => location.search === '?q=cat', null, { what: 'searched' });
  await page.evaluate((gid) => { const a = document.createElement('a'); a.href = `/reader?g=${gid}`; document.body.append(a); a.click(); a.remove(); }, GID);
  await until(page, () => document.querySelectorAll('#pageNav option').length > 1, null, { what: 'the reader\'s page menu' });
  await page.select('#pageNav', 'library');
  await at(page, '/?q=cat', 'cat');
});

test('on a phone: the list of places takes it along, a page with no search of its own holds it for the library\'s; the place showing chosen again empties it', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular&q=cat', { width: 390, height: 844, isMobile: true, hasTouch: true });
  await at(page, '/browse?source=alpha&list=popular&q=cat', 'cat');
  const pick = async (name) => {
    await (await page.waitForSelector('#phoneHere')).tap();
    await until(page, () => !!document.querySelector('#phonePlaces[data-open]')?.checkVisibility() && !document.querySelector('#phonePlaces').getAnimations({ subtree: true }).length, null, { what: 'the list' });
    await (await page.evaluateHandle((name) => [...document.querySelectorAll('#phonePlaces [role="menuitem"]')].find((r) => r.textContent.trim().replace(/Legacy$/, '') === name), name)).tap();
    await until(page, () => !document.querySelector('#phonePlaces[data-open]'), null, { what: 'the list closed' });
  };
  await pick('Gamma');
  await at(page, '/browse?source=gamma&list=popular&q=cat', 'cat');
  await pick('Settings');
  await at(page, '/settings', 'cat');
  await pick('Library');
  await at(page, '/?q=cat', 'cat');
  await pick('Library');
  await at(page, '/', '');
  await pick('Browse');
  await at(page, '/browse', '');
});
