// browse-pages.browser.mjs — a grid in pages (Settings' browsePerPage, set here in this browser's storage: no control
// shows it yet), over made-up sources (stand-in-sources.mjs): each size a page of its cards, asking only the parts the
// page needs; continuous as before; a list that came whole paged with nothing more asked; the page in the address (Back,
// Forward and a reload keep it); buttons only to pages read and the next; another list, source or search at page 1; the
// setting changed in another tab laying the grid out again from what was read; and the buttons' layout: under the grid,
// their row held while a page's cards come (nothing moves), white at rest, a finger's 40 on a phone, reached by the
// keyboard.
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
  { id: 'alpha', name: 'Alpha', details: true, lists: { popular: { total: 130, part: 40 }, latest: { total: 30, part: 30 } }, search: { cat: 3 } },
  { id: 'gamma', name: 'Gamma', lists: { popular: { total: 9, part: 9 } }, search: false },
] };
const PHONE = { width: 390, height: 844, hasTouch: true, isMobile: true };

async function open(t, path, per, { context = null, viewport = { width: 1280, height: 900 }, spec = SPEC } = {}) {
  let ctx = context;
  if (!ctx) { ctx = await browser.createBrowserContext(); t.after(() => ctx.close().catch(() => {})); }
  const page = await openPage(ctx, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, spec);
  if (per) await page.evaluateOnNewDocument((v) => { try { if (!localStorage.getItem('shiori:browsePerPage')) localStorage.setItem('shiori:browsePerPage', JSON.stringify(v)); } catch { /* a frame of no origin */ } }, per);
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return { page, context: ctx };
}
// The grid as shown: the address, its cards' first and last titles and how many, its page buttons ('*' the page shown,
// '-' one that can't be pressed), and the list requests made.
const state = (page) => page.evaluate(() => {
  const cards = [...document.querySelectorAll('.browse-grid .browse-card[data-ref]')].map((c) => c.querySelector('.card-title')?.textContent);
  return {
    at: location.search, n: cards.length, first: cards[0], last: cards.at(-1),
    pager: [...document.querySelectorAll('.browse-pager [data-slot="page-button"]')].map((b) => `${b.textContent}${b.getAttribute('aria-current') ? '*' : ''}${b.disabled ? '-' : ''}`).join(' '),
    asked: globalThis.__standIn.requests.filter((u) => u.includes('/list/') || u.includes('/search/')).length,
  };
});
// The address changes before the page is drawn for it: the page shown (its button) must be the address's too, as two
// pages may hold as many cards.
const settled = (page, at, n) => until(page, ([at, n]) => location.search === at && document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === n
  && !document.querySelector('.browse-grid .browse-placeholder')
  && (document.querySelector('.browse-pager [aria-current="page"]')?.textContent ?? new URLSearchParams(at).get('page') ?? '1') === (new URLSearchParams(at).get('page') ?? '1'),
  [at, n], { what: `${at}: ${n} cards` });
const press = async (page, label) => {
  for (const b of await page.$$('.browse-pager [data-slot="page-button"]')) if ((await b.evaluate((e) => e.textContent)) === label) { await b.click(); return; }
  throw new Error(`no button ${label}`);
};

test('each size: a page of its cards, asking only the parts it needs, buttons to the pages read and the next; continuous as before', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  // [size, parts the first page asks, its buttons, the second page's cards, the parts asked by then, its buttons]
  const CASES = [
    [25, 1, '← 1* 2 →', 25, 2, '← 1 2* 3 4 →'],
    [50, 2, '← 1* 2 →', 50, 3, '← 1 2* 3 →'],
    [75, 2, '← 1* 2 →', 55, 4, '← 1 2* →-'],
    [100, 3, '← 1* 2 →', 30, 4, '← 1 2* →-'],
  ];
  for (const [size, parts, buttons, second, asked, after] of CASES) {
    const { page } = await open(t, '/browse?source=alpha&list=popular', String(size));
    await settled(page, '?source=alpha&list=popular', size);
    const one = await state(page);
    assert.deepEqual([one.first, one.last, one.pager.replace('←-', '←'), one.asked], ['Alpha popular 0', `Alpha popular ${size - 1}`, buttons.replace('←', '←'), parts], `${size}: page 1`);
    assert.ok(one.pager.startsWith('←-'), 'no page before the first');
    await press(page, '→');
    await settled(page, '?source=alpha&list=popular&page=2', second);
    const two = await state(page);
    assert.deepEqual([two.first, two.pager, two.asked], [`Alpha popular ${size}`, after, asked], `${size}: page 2`);
  }
  const { page } = await open(t, '/browse?source=alpha&list=popular', null);
  await settled(page, '?source=alpha&list=popular', 40);
  assert.deepEqual(await state(page), { at: '?source=alpha&list=popular', n: 40, first: 'Alpha popular 0', last: 'Alpha popular 39', pager: '', asked: 1 }, 'continuous: no pages');
  assert.equal(await page.$('.browse-pager'), null);
});

test('a list that came whole is paged with nothing more asked; a page past its end is its last; a search\'s grid pages too', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/browse?source=alpha&list=latest', '25');
  await settled(page, '?source=alpha&list=latest', 25);
  assert.equal((await state(page)).pager, '←- 1* 2 →');
  await press(page, '2');
  await settled(page, '?source=alpha&list=latest&page=2', 5);
  assert.deepEqual(await state(page), { at: '?source=alpha&list=latest&page=2', n: 5, first: 'Alpha latest 25', last: 'Alpha latest 29', pager: '← 1 2* →-', asked: 1 });
  await page.goto(`${origin}/browse?source=alpha&list=latest&page=9`, { waitUntil: 'load' });
  await settled(page, '?source=alpha&list=latest&page=2', 5);
  await page.goto(`${origin}/browse?source=alpha&list=latest&q=cat`, { waitUntil: 'load' });
  await settled(page, '?source=alpha&list=latest&q=cat', 3);
  assert.equal((await state(page)).pager, '', 'one page: no buttons');
});

test('the page in the address: Back, Forward and a reload keep it; another list, source or search starts at page 1', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/browse?source=alpha&list=popular', '25');
  await settled(page, '?source=alpha&list=popular', 25);
  await press(page, '→');
  await settled(page, '?source=alpha&list=popular&page=2', 25);
  await press(page, '3');
  await settled(page, '?source=alpha&list=popular&page=3', 25);
  assert.equal(await page.evaluate(() => scrollY), 0, 'at the page\'s top');
  await page.goBack();
  await settled(page, '?source=alpha&list=popular&page=2', 25);
  assert.equal((await state(page)).first, 'Alpha popular 25');
  await page.goForward();
  await settled(page, '?source=alpha&list=popular&page=3', 25);
  await page.reload({ waitUntil: 'load' });
  await settled(page, '?source=alpha&list=popular&page=3', 25);
  const again = await state(page);
  assert.deepEqual([again.first, again.asked, again.pager], ['Alpha popular 50', 2, '← 1 2 3* 4 →'], 'reloaded: the parts it needs, one after another');
  await page.click('#browseListPick');
  await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  await sleep(250);
  for (const o of await page.$$('[data-slot="select-list"][data-open] [data-slot="select-option"]')) if ((await o.evaluate((e) => e.textContent)) === 'Latest') { await o.click(); break; }
  await settled(page, '?source=alpha&list=latest', 25);
  await page.goBack();
  await settled(page, '?source=alpha&list=popular&page=3', 25);
  await page.$eval('#browseSearch', (i) => i.focus());
  await page.type('#browseSearch', 'cat');
  await page.keyboard.press('Enter');
  await settled(page, '?source=alpha&list=popular&q=cat', 3);
});

test('the setting changed in another tab: the grid laid out again from what was read, at the page holding its first card, asking nothing', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page, context } = await open(t, '/browse?source=alpha&list=popular&page=2', '25');
  await settled(page, '?source=alpha&list=popular&page=2', 25);
  const asked = (await state(page)).asked;
  const { page: other } = await open(t, '/browse', '25', { context });
  const set = async (value) => { await other.evaluate((v) => localStorage.setItem('shiori:browsePerPage', JSON.stringify(v)), value); await page.bringToFront(); };
  await set('50');
  await settled(page, '?source=alpha&list=popular', 50);
  assert.deepEqual([(await state(page)).first, (await state(page)).asked], ['Alpha popular 0', asked], '25 → 50: card 25 is on page 1');
  await set('continuous');
  await settled(page, '?source=alpha&list=popular', 60);
  assert.deepEqual([(await state(page)).pager, (await state(page)).asked], ['', asked]);
  await set('25');
  await settled(page, '?source=alpha&list=popular', 25);
  assert.equal((await state(page)).asked, asked);
});

test('the buttons\' layout: under the grid, their row held while a page\'s cards come; white at rest; a finger\'s 40 on a phone; the keyboard reaches them', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  for (const viewport of [{ width: 1280, height: 900 }, PHONE]) {
    const { page } = await open(t, '/browse?source=alpha&list=popular', '25', { viewport });
    await settled(page, '?source=alpha&list=popular', 25);
    const pager = () => page.$eval('.browse-pager', (p) => {
      const r = p.getBoundingClientRect(), grid = document.querySelector('.browse-grid').getBoundingClientRect();
      const buttons = [...p.querySelectorAll('[data-slot="page-button"]')].map((b) => b.getBoundingClientRect());
      return { top: r.top + scrollY, gridBottom: grid.bottom + scrollY, left: Math.min(...buttons.map((b) => b.left)), right: Math.max(...buttons.map((b) => b.right)),
        heights: [...new Set(buttons.map((b) => b.height))], least: Math.min(...buttons.map((b) => b.width)), width: innerWidth };
    });
    const before = await pager();
    assert.ok(before.top >= before.gridBottom, 'under the grid');
    assert.ok(before.left >= 0 && before.right <= before.width, 'inside the window');
    if (viewport.isMobile) assert.ok(before.heights.every((h) => h >= 40) && before.least >= 40, `a finger's 40 (${before.heights}, ${before.least})`);
    else assert.deepEqual(before.heights, [30]);
    assert.ok(Math.abs((before.left + before.right) / 2 - before.width / 2) <= 1, 'centred');
    // White at rest: the page buttons' words in the text colour (the page shown filled).
    const colours = await page.$$eval('.browse-pager [data-slot="page-button"]:not([aria-current]):not(:disabled)', (bs) => [...new Set(bs.map((b) => getComputedStyle(b).color))]);
    const text = await page.evaluate(() => getComputedStyle(document.body).color);
    assert.deepEqual(colours, [text]);
    // The next page's cards held: its stand-ins hold the grid's height, so the buttons stay where they are.
    await page.evaluate(() => globalThis.__standIn.held('alpha:list:popular'));
    await press(page, '→');
    await page.waitForSelector('.browse-grid .browse-placeholder');
    const holding = await pager();
    await page.evaluate(() => globalThis.__standIn.release('alpha:list:popular'));
    await settled(page, '?source=alpha&list=popular&page=2', 25);
    const after = await pager();
    assert.equal(holding.top, after.top, 'nothing moved as the cards came');
  }
  // The keyboard: Tab reaches the buttons and Enter presses one.
  const { page } = await open(t, '/browse?source=alpha&list=popular', '25');
  await settled(page, '?source=alpha&list=popular', 25);
  await page.focus('.browse-pager [data-slot="page-button"][aria-current]');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), '2');
  assert.ok(await page.evaluate(() => document.activeElement.matches(':focus-visible')));
  await page.keyboard.press('Enter');
  await settled(page, '?source=alpha&list=popular&page=2', 25);
});

// What holds cards is a layer over what follows it in the page (gallery-card.css): the buttons are positioned, and
// were drawn over a card grown onto them.
test('a card grown under the pointer is drawn over the page buttons under the grid', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const spec = { sources: [{ ...SPEC.sources[0], manyTags: [20, 22, 24] }, SPEC.sources[1]] };
  const { page } = await open(t, '/browse?source=alpha&list=popular', '25', { viewport: { width: 1400, height: 900 }, spec });
  await settled(page, '?source=alpha&list=popular', 25);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await sleep(500);
  // A card of many tags in the last row that stands over one of the buttons.
  const at = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.browse-grid .browse-card[data-ref]')];
    for (const b of document.querySelectorAll('.browse-pager [data-slot="page-button"]')) {
      const button = b.getBoundingClientRect(), x = button.left + button.width / 2;
      const i = cards.findLastIndex((c) => { const r = c.getBoundingClientRect(); return r.left < x && r.right > x; });
      if (![20, 22, 24].includes(i)) continue;
      const r = cards[i].getBoundingClientRect();
      return { i, x, hover: r.top + r.height * 0.4, y: button.top + button.height / 2 };
    }
    return null;
  });
  assert.ok(at, 'a card of many tags stands over a page button');
  await page.mouse.move(at.x, at.hover);
  await sleep(500);
  const seen = await page.evaluate((at) => {
    const card = document.querySelectorAll('.browse-grid .browse-card[data-ref]')[at.i], hit = document.elementFromPoint(at.x, at.y);
    return { hovered: card.matches(':hover'), reaches: card.getBoundingClientRect().bottom > at.y + 10, drawn: card.contains(hit) ? 'the card' : hit?.dataset.slot ?? hit?.tagName };
  }, at);
  assert.deepEqual(seen, { hovered: true, reaches: true, drawn: 'the card' }, 'the card is hovered, reaches past the button, and is what is drawn there');
});

// The library's keys (src/lib/grid-keys.ts, the one piece both use): the arrows and A/D turn the page, with Shift to
// the first or the last there is a button to; not from a text box; W and S scroll; continuous has no pages to turn.
test('the keyboard turns a list\'s pages as it does the library\'s: the arrows and A/D, Shift to an end; W and S scroll', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/browse?source=alpha&list=popular', '25');
  const at = '?source=alpha&list=popular';
  await settled(page, at, 25);
  await page.keyboard.press('ArrowRight');
  await settled(page, `${at}&page=2`, 25);
  await page.keyboard.press('d');
  await settled(page, `${at}&page=3`, 25);
  await page.keyboard.press('ArrowLeft');
  await settled(page, `${at}&page=2`, 25);
  await page.keyboard.press('a');
  await settled(page, at, 25);
  assert.equal((await state(page)).first, 'Alpha popular 0', 'back at the first page');
  // Shift: the last page there is a button to, and the first.
  const last = await page.$$eval('.browse-pager [data-slot="page-button"]', (bs) => Math.max(...bs.map((b) => Number(b.textContent) || 0)));
  assert.ok(last > 2, `buttons to ${last} pages`);
  await page.keyboard.down('Shift'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('Shift');
  await settled(page, `${at}&page=${last}`, 25);
  await page.keyboard.down('Shift'); await page.keyboard.press('ArrowLeft'); await page.keyboard.up('Shift');
  await settled(page, at, 25);
  // In the search box the keys are the box's.
  await page.focus('#browseSearch');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('d');
  await sleep(300);
  assert.equal(await page.evaluate(() => location.search), at, 'a key in the search box turns no page');
  await page.keyboard.press('Backspace');
  await page.evaluate(() => document.activeElement.blur());
  // S scrolls down while held, W back up.
  await page.keyboard.down('s'); await sleep(300); await page.keyboard.up('s');
  const down = await page.evaluate(() => scrollY);
  assert.ok(down > 30, `S held scrolled the page (${down}px)`);
  await page.keyboard.down('w'); await sleep(150); await page.keyboard.up('w');
  assert.ok(await page.evaluate(() => scrollY) < down, 'W held scrolled it back up');
  // Continuous: no pages, so the arrows are the browser's and A and D nothing.
  const { page: whole } = await open(t, '/browse?source=alpha&list=popular', null);
  await settled(whole, at, 40);
  await whole.keyboard.press('ArrowRight'); await whole.keyboard.press('d');
  await sleep(300);
  assert.equal(await whole.evaluate(() => location.search), at, 'continuous: no page turned');
});
