// browse-afresh.browser.mjs — the header's names as places (Select's split: src/components/ui/select.tsx `onPress`)
// and searching as one types, over made-up sources (stand-in-sources.mjs) run by the app's own engine. A name goes to
// what it names, its chevron alone opens the list; pressed where it already is, the search box is emptied and the
// listing asked of the source again, nothing new in the history. The pair is one frame of one size, on every page and
// at a phone's width, drawn under the pointer with nothing moving. Settings → Browse's "Search as you type": the first
// search typed a new entry and those after it in its place, the box, its focus and its caret kept; off, Enter alone.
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
  { id: 'alpha', name: 'Alpha', icon: true, lists: { popular: { total: 30, part: 30 }, latest: { total: 12, part: 12 } }, search: { c: 5, cat: 2, cats: 1 } },
  { id: 'gamma', name: 'Gamma', lists: { popular: { total: 9, part: 9 } }, search: { cat: 4 } },
] };

async function open(t, path, { live = false, viewport = { width: 1280, height: 900 } } = {}) {
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const page = await openPage(context, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, SPEC);
  await page.evaluateOnNewDocument((live) => { try { localStorage.setItem('shiori:browseLiveSearch', JSON.stringify(live)); } catch { /* a frame of no origin */ } }, live);
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const grid = (page, search, n) => until(page, ([search, n]) => location.search === search && document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === n,
  [search, n], { what: `${search}: ${n} cards` });
const box = (page) => page.$eval('#browseSearch', (b) => b.textContent);
const count = (page, part) => page.evaluate((part) => globalThis.__standIn.requests.filter((u) => u.startsWith(part)).length, part);
const entries = (page) => page.evaluate(() => history.length);
const PAGE = '.page-nav [data-slot="select-press"]', SOURCE = '.trail-menu [data-slot="select-press"]';

test('the source\'s name pressed: from a search, its list with the box emptied; over that list, the list asked for again and what was typed gone, nothing new in the history; from an item, its grid', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular&q=cat');
  await grid(page, '?source=alpha&list=popular&q=cat', 2);
  await page.click(SOURCE);
  await grid(page, '?source=alpha&list=popular', 30);
  assert.equal(await box(page), '');
  assert.equal(await page.$('[data-slot="select-list"][data-open]'), null, 'no list opened');
  await page.type('#browseSearch', 'dog');
  const [before, had] = [await count(page, 'standin://x/alpha/list/popular'), await entries(page)];
  await page.click(SOURCE);
  await until(page, ([url, n]) => globalThis.__standIn.requests.filter((u) => u.startsWith(url)).length === n + 1, ['standin://x/alpha/list/popular', before], { what: 'the list asked for again' });
  await grid(page, '?source=alpha&list=popular', 30);
  assert.equal(await box(page), '');
  assert.equal(await entries(page), had);
  assert.equal(await count(page, 'standin://x/gamma/'), 0, 'no other source asked');
  await page.goto(`${origin}/browse?source=alpha&item=alpha-popular-1`, { waitUntil: 'load' });
  await until(page, () => !!document.querySelector('.browse-item #browseTitle'), null, { what: 'the item' });
  await page.click(SOURCE);
  await grid(page, '?source=alpha&list=popular', 30);
});

test('the page\'s name pressed: from a grid, the front; on the front, its rows asked for again and the box emptied; in the library, the search emptied', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=latest');
  await grid(page, '?source=alpha&list=latest', 12);
  await page.click(PAGE);
  await until(page, () => location.search === '' && document.querySelectorAll('.browse-row[data-row] a.browse-card').length > 0, null, { what: 'the front' });
  await until(page, () => globalThis.__standIn.requests.some((u) => u.startsWith('standin://x/gamma/list/')), null, { what: 'its rows read' });
  await page.type('#browseSearch', 'dog');
  const before = await count(page, 'standin://x/gamma/list/');
  await page.click(PAGE);
  await until(page, (n) => globalThis.__standIn.requests.filter((u) => u.startsWith('standin://x/gamma/list/')).length > n, before, { what: 'its rows asked for again' });
  assert.equal(await box(page), '');
  assert.equal(await page.evaluate(() => location.pathname + location.search), '/browse');
  await page.goto(`${origin}/library`, { waitUntil: 'load' });
  await page.waitForSelector('#searchBox');
  await page.type('#searchBox', 'dog');
  await page.click(PAGE);
  await until(page, () => document.getElementById('searchBox').textContent === '', null, { what: 'the library\'s search emptied' });
});

test('the name dragged down opens its list: let go over an option chooses it, let go on the name leaves it open and goes nowhere; a small slip is still a press', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await grid(page, '?source=alpha&list=popular', 30);
  const listOpen = () => page.evaluate(() => !!document.querySelector('[data-slot="select-list"][data-open]'));
  const at = async (sel) => { const b = await (await page.$(sel)).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const [x, y] = await at(SOURCE), asked = await count(page, 'standin://x/alpha/list/popular'), had = await entries(page);
  await page.mouse.move(x, y - 6); await page.mouse.down(); await page.mouse.move(x, y + 5, { steps: 5 });
  await page.waitForSelector('[data-slot="select-list"][data-open]');
  await sleep(300);
  await page.mouse.up();
  await sleep(300);
  assert.equal(await listOpen(), true, 'let go on the name, it stays open');
  assert.deepEqual([await count(page, 'standin://x/alpha/list/popular'), await entries(page)], [asked, had], 'and it was no press');
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the list closed' });
  await sleep(300);
  // Down onto another source, in one drag.
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 10, { steps: 4 });
  await page.waitForSelector('[data-slot="select-list"][data-open]');
  await sleep(250);
  const option = await page.evaluate(() => { const o = [...document.querySelectorAll('[data-slot="select-option"]')].find((o) => /gamma/i.test(o.textContent)).getBoundingClientRect(); return [o.left + 30, o.top + o.height / 2]; });
  await page.mouse.move(...option, { steps: 8 });
  await page.mouse.up();
  await until(page, () => location.search.includes('source=gamma'), null, { what: 'the source let go on' });
  assert.equal(await listOpen(), false);
  // A press whose pointer slips is a press.
  await until(page, () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length > 0, null, { what: 'its grid' });
  const before = await count(page, 'standin://x/gamma/list/'), [px, py] = await at(SOURCE);
  await page.mouse.move(px, py); await page.mouse.down(); await page.mouse.move(px + 9, py + 4); await page.mouse.up();
  await until(page, (n) => globalThis.__standIn.requests.filter((u) => u.startsWith('standin://x/gamma/list/')).length > n, before, { what: 'its list asked for again' });
  assert.equal(await listOpen(), false);
});

test('on a touch screen the name dragged down opens the system\'s picker as the finger lifts, and goes nowhere', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular', { viewport: { width: 820, height: 1180, hasTouch: true, isMobile: true } });
  await grid(page, '?source=alpha&list=popular', 30);
  await page.evaluate(() => { globalThis.__picked = []; HTMLSelectElement.prototype.showPicker = function () { __picked.push([this.id, navigator.userActivation.isActive]); }; });
  const [x, y] = await page.$eval(SOURCE, (b) => { const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const asked = await count(page, 'standin://x/alpha/list/popular');
  await page.touchscreen.touchStart(x, y);
  for (const down of [8, 20, 45]) await page.touchscreen.touchMove(x, y + down);
  assert.deepEqual(await page.evaluate(() => __picked), [], 'not before it lifts');
  await page.touchscreen.touchEnd();
  await until(page, () => __picked.length === 1, null, { what: 'the picker asked for' });
  assert.deepEqual(await page.evaluate(() => __picked), [['browseSourceNav', true]]);
  assert.deepEqual([await count(page, 'standin://x/alpha/list/popular'), await page.evaluate(() => scrollY)], [asked, 0]);
});

test('the pair: one frame with a line between its pieces, drawn under the pointer and by the keyboard, nothing moving; its chevron alone opens the list, hung off the whole; the same on every page', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await grid(page, '?source=alpha&list=popular', 30);
  const drawn = (sel = '.trail-menu') => page.$eval(sel, (pair) => {
    const [name, chevron] = [pair.querySelector('[data-slot="select-press"]'), pair.querySelector('[data-slot="select-trigger"]')];
    const r = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map((n) => Math.round(n * 100) / 100); };
    const clear = (c) => c === 'rgba(0, 0, 0, 0)' || /\/ 0\)$/.test(c);
    return { boxes: [r(pair), r(name), r(chevron)], frame: !clear(getComputedStyle(pair).borderTopColor), line: !clear(getComputedStyle(chevron).borderLeftColor), name: !clear(getComputedStyle(name).backgroundColor), chevron: !clear(getComputedStyle(chevron).backgroundColor) };
  });
  await page.mouse.move(2, 400);
  await sleep(400);
  const rest = await drawn();
  assert.deepEqual([rest.frame, rest.line, rest.name, rest.chevron], [false, false, false, false], 'at rest, words alone');
  await page.hover(SOURCE); await sleep(400);
  const over = await drawn();
  assert.deepEqual([over.frame, over.line, over.name, over.chevron], [true, true, true, false], 'its name under the pointer');
  assert.deepEqual(over.boxes, rest.boxes, 'nothing moves');
  await page.hover('#browseSourceNav'); await sleep(400);
  const on = await drawn();
  assert.deepEqual([on.frame, on.line, on.name, on.chevron], [true, true, false, true], 'its chevron under the pointer');
  assert.deepEqual(on.boxes, rest.boxes);
  await page.click('#browseSourceNav');
  await page.waitForSelector('[data-slot="select-list"][data-open]');
  await page.mouse.move(2, 400); await sleep(400);
  const opened = await drawn();
  assert.deepEqual([opened.frame, opened.line, opened.chevron], [true, true, true], 'while its list shows');
  const list = await page.$eval('[data-slot="select-list"][data-open]', (l) => { const b = l.getBoundingClientRect(); return [b.left, b.top]; });
  const [left, top, , height] = rest.boxes[0];
  assert.ok(Math.abs(list[0] - left) <= 1.5 && list[1] - (top + height) > 0 && list[1] - (top + height) < 8, `the list hangs off the pair: ${list} vs ${rest.boxes[0]}`);
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the list closed' });
  // Both pieces reached by Tab, the name first.
  await page.focus(SOURCE);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'browseSourceNav');
  // The page's pair is where it is on every page.
  const at = [];
  for (const path of ['/browse', '/library', '/tasks', '/settings']) {
    await page.goto(`${origin}${path}`, { waitUntil: 'load' });
    await page.waitForSelector(PAGE);
    await sleep(300);
    const { boxes: [[x, y, , h]] } = await drawn('.page-nav');
    at.push([x, y, h]);
  }
  assert.deepEqual(at.slice(1), [at[0], at[0], at[0]]);
});

test('on a phone: the bar\'s list goes to a source and to the front, nothing wider than the screen', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular', { viewport: { width: 390, height: 844, isMobile: true, hasTouch: true } });
  await grid(page, '?source=alpha&list=popular', 30);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const pick = async (name) => {
    await (await page.waitForSelector('#phoneHere')).tap();
    await until(page, () => !!document.querySelector('#phonePlaces[data-open]')?.checkVisibility() && !document.querySelector('#phonePlaces').getAnimations({ subtree: true }).length, null, { what: 'the list' });
    const row = await page.evaluateHandle((name) => [...document.querySelectorAll('#phonePlaces [role="menuitem"]')].find((r) => r.textContent.trim() === name), name);
    await row.tap();
  };
  await pick('Gamma');
  await grid(page, '?source=gamma&list=popular', 9);
  await pick('Browse');
  await until(page, () => location.search === '', null, { what: 'the front' });
});

test('Search as you type: searched once the typing rests, the first a new entry and the next in its place, the box, focus and caret kept; Back leaves it whole; emptied, the list again; an open quote waits', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular', { live: true });
  await grid(page, '?source=alpha&list=popular', 30);
  const had = await entries(page);
  await page.type('#browseSearch', 'c');
  await grid(page, '?source=alpha&list=popular&q=c', 5);
  assert.equal(await entries(page), had + 1);
  await page.type('#browseSearch', 'at');
  await grid(page, '?source=alpha&list=popular&q=cat', 2);
  assert.equal(await entries(page), had + 1, 'in its place');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.getElementById('browseSearch').textContent, getSelection().focusOffset]), ['browseSearch', 'cat', 3]);
  await page.type('#browseSearch', 's');
  await grid(page, '?source=alpha&list=popular&q=cats', 1);
  assert.equal(await box(page), 'cats', 'typed on where the caret was');
  await page.goBack();
  await grid(page, '?source=alpha&list=popular', 30);
  assert.equal(await box(page), '');
  // Typed quickly, asked once.
  const before = await count(page, 'standin://x/alpha/search/');
  await page.type('#browseSearch', 'none');
  await until(page, () => location.search.endsWith('q=none') && !!document.getElementById('browseNone'), null, { what: 'nothing found' });
  assert.equal(await count(page, 'standin://x/alpha/search/'), before + 1);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  await grid(page, '?source=alpha&list=popular', 30);
  await page.type('#browseSearch', '"ca');
  await sleep(900);
  assert.equal(await page.evaluate(() => location.search), '?source=alpha&list=popular', 'an open quote is still being typed');
});

test('Search as you type off: nothing searched until Enter', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await grid(page, '?source=alpha&list=popular', 30);
  await page.type('#browseSearch', 'cat');
  await sleep(900);
  assert.equal(await count(page, 'standin://x/alpha/search/'), 0);
  await page.keyboard.press('Enter');
  await grid(page, '?source=alpha&list=popular&q=cat', 2);
});
