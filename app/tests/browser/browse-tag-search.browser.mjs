// browse-tag-search.browser.mjs — tags in Browse's search (app/js/browse.js tagsOf, termsOf), over a made-up helper
// (stand-in-browse-helper.mjs) whose one source's search takes artists and tags and another's takes none: the box is
// the library's (its filters as blocks, its list offering only the kinds the searches take); a search of a tag asks the
// sources that take it alone, its tag handed apart from its words; a grid's card's tag of a kind its source takes adds
// itself to the box and searches, as a library card's does, and one of a kind it doesn't take is only shown; an item's
// tag of such a kind leads to its source's search of it.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { helperSays } from './stand-in-browse-helper.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const SIDE = { id: 'side', name: 'Side Shelf', lists: ['latest'], search: true, tags: ['artist', 'tag'] };
const PLAIN = { id: 'plain', name: 'Plain Shelf', lists: ['latest'], search: true };

async function open(t, path, sources = [SIDE, PLAIN]) {
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const page = await openPage(context, origin, {});
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await helperSays(page, { sources });
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const searches = (page) => page.evaluate(() => globalThis.__helper.asked.filter((m) => m.type === 'EXT_BROWSE' && m.call === 'search').map((m) => [m.source, ...m.args]));
const blocks = (page) => page.$$eval('#browseSearch .search-chip', (cs) => cs.map((c) => c.dataset.token));
const suggested = (page) => page.$$eval('#searchSuggest [role="option"]', (os) => os.map((o) => o.textContent.replace(/\s+/g, ' ').trim()));
const query = (page) => page.evaluate(() => new URLSearchParams(location.search).get('q'));

test('the box is the library\'s: the kinds of tag the searches take offered and made blocks, nothing else; a search of one asks the sources that take it alone, the tag apart from the words', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await until(page, () => document.querySelectorAll('.browse-row').length === 2, null, { what: 'both rows' });
  await page.focus('#browseSearch');
  await page.type('#browseSearch', 'a');
  await until(page, () => !!document.getElementById('searchSuggest'), null, { what: 'the list' });
  const offered = await suggested(page);
  assert.ok(offered.some((o) => o.startsWith('Artist')), `artist offered (${offered})`);
  assert.ok(!offered.some((o) => /favorite|translated|category|rating|source:/i.test(o)), `nothing the searches don't take (${offered})`);
  await page.keyboard.press('Backspace');
  // A filter typed by hand finished by a space is a block; one the searches don't take stays words.
  await page.type('#browseSearch', 'cat artist:ann favorite:yes ');
  assert.deepEqual(await blocks(page), ['artist:"ann"']);
  await page.keyboard.press('Enter');
  await until(page, () => new URLSearchParams(location.search).get('q'), null, { what: 'the search' });
  assert.equal(await query(page), 'cat artist:"ann" favorite:yes');
  await until(page, () => document.querySelectorAll('.browse-row').length === 1, null, { what: 'its row' });
  assert.deepEqual(await searches(page), [['side', 'cat favorite:yes', null, false, { tags: [{ type: 'artist', name: 'ann' }] }]], 'the source that takes no tag not asked');
  assert.deepEqual(await blocks(page), ['artist:"ann"'], 'the box holds it, its block made');
  // Its X: the front again.
  await page.click('#searchClear');
  await until(page, () => location.search === '', null, { what: 'the front' });
});

test('a grid\'s card: a tag of a kind its source\'s search takes adds itself to the box and searches that source; on a source whose search takes none, only shown', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=side&list=latest');
  await until(page, () => !!document.querySelector('.browse-grid .card-tag[data-type="artist"]'), null, { what: 'the details' });
  assert.equal(await page.$eval('.browse-grid .card-tag[data-type="artist"]', (el) => el.tagName), 'BUTTON');
  await page.type('#browseSearch', 'cat');
  await page.click('.browse-grid .card-tag[data-type="artist"]');
  await until(page, () => new URLSearchParams(location.search).get('q'), null, { what: 'the search' });
  assert.equal(await page.evaluate(() => location.search), `?${new URLSearchParams({ source: 'side', list: 'latest', q: 'cat artist:"helper artist"' })}`, 'added to what the box held, that source searched');
  await until(page, () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === 2, null, { what: 'the search\'s grid' });
  assert.deepEqual((await searches(page)).at(-1).slice(0, 2), ['side', 'cat']);
  assert.deepEqual((await searches(page)).at(-1).at(-1), { tags: [{ type: 'artist', name: 'helper artist' }] });

  const plain = await open(t, '/browse?source=plain&list=latest');
  await until(plain, () => !!document.querySelector('.browse-grid .card-tag[data-type="artist"]'), null, { what: 'the details' });
  assert.equal(await plain.$eval('.browse-grid .card-tag[data-type="artist"]', (el) => el.tagName), 'SPAN', 'only shown');
  const at = plain.url();
  await plain.click('.browse-grid .card-tag[data-type="artist"]');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(plain.url(), at, 'nothing opened: the card body is no link, as the library card body is not');
});

test('an item\'s tag of a kind its source\'s search takes leads to that search of it; another source\'s, none', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=side&item=w-1');
  await until(page, () => !!document.querySelector('#ovTags .ov-chip'), null, { what: 'the tags' });
  assert.deepEqual(await page.$$eval('#ovTags .ov-chip', (cs) => cs.map((c) => [c.tagName, c.getAttribute('href')])),
    [['A', `browse?${new URLSearchParams({ source: 'side', list: 'latest', q: 'tag:"Made-up"' })}`]]);
  await page.click('#ovTags .ov-chip');
  await until(page, () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === 2, null, { what: 'the search\'s grid' });
  assert.deepEqual((await searches(page)).at(-1), ['side', '', null, true, { tags: [{ type: 'tag', name: 'made-up' }] }]);

  const plain = await open(t, '/browse?source=plain&item=w-1');
  await until(plain, () => !!document.querySelector('#ovTags .ov-chip'), null, { what: 'the tags' });
  assert.deepEqual(await plain.$$eval('#ovTags .ov-chip', (cs) => cs.map((c) => c.tagName)), ['SPAN']);
});
