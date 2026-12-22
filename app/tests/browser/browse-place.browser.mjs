// browse-place.browser.mjs — where a list's grid is, each thing said once: its source in the header ("/ source ▾"
// after the page menu, then the search box, as the library's header has its search) and its list in the toolbar above
// its cards (the library's toolbar, where the library's stands), over made-up sources (stand-in-sources.mjs): what
// each menu lists, where each choice goes (a source at the list kept for its row, else its first; a list kept for its
// row), a source with one list named with no menu, an item's own source a choice too, Back and Forward through the
// choices, the header's and the toolbar's geometry at a desktop's and a phone's widths (beside the library's own), a
// front row's source leading to its grid (the pointing hand alone under the pointer), the header's Settings button
// where the other pages have it, and the page menu's Browse going to the front from a grid, a search's or an item.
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
  { id: 'alpha', name: 'Alpha', icon: true, lists: { popular: { total: 30, part: 30 }, latest: { total: 12, part: 12 } }, search: { cat: 2 } },
  { id: 'beta', name: 'Beta, a source whose name runs long', lists: { ongoing: { total: 6, part: 6 } }, search: false },
  { id: 'gamma', name: 'Gamma', lists: { popular: { total: 9, part: 9 }, ongoing: { total: 4, part: 4 } }, search: false,
    filters: [{ id: 'weekday', kind: 'many', on: ['popular', 'ongoing'], options: ['mon', 'tue'] }] },
] };

async function open(t, path, viewport = { width: 1280, height: 900 }) {
  const page = await openPage(browser, origin, { browse: STAND_IN });
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await standIn(page, SPEC);
  // (No list kept from another test: the browser's pages share it.)
  await page.evaluateOnNewDocument(() => { try { if (!sessionStorage.getItem('opened')) { sessionStorage.setItem('opened', '1'); localStorage.removeItem('shiori-browse-lists'); } } catch { /* a frame of no origin */ } });
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const grid = (page, search, n) => until(page, ([search, n]) => location.search === search && document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === n,
  [search, n], { what: `${search}: ${n} cards` });
// A drawn menu's options as listed ('*' the chosen one; '+' with an icon), then the one named `pick` chosen (or Escape).
// (Each by its name, without a source's tag: ./browse-installed.browser.mjs.)
async function choose(page, trigger, pick = null) {
  await page.click(trigger);
  await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  await sleep(250);
  const listed = await page.$$eval('[data-slot="select-list"][data-open] [data-slot="select-option"]', (os) => os.map((o) => `${o.textContent.replace(/Legacy$/, '')}${o.hasAttribute('data-selected') ? '*' : ''}${o.querySelector('.browse-source-icon') ? '+' : ''}`));
  if (pick == null) await page.keyboard.press('Escape');
  else {
    const options = await page.$$('[data-slot="select-list"][data-open] [data-slot="select-option"]');
    for (const o of options) if ((await o.evaluate((e) => e.textContent.replace(/Legacy$/, ''))) === pick) { await o.click(); break; }
  }
  await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the menu closed' });
  await sleep(250);
  return listed;
}
const shown = (page) => page.evaluate(() => {
  const label = (sel) => { const el = document.querySelector(sel); return el && ((el.querySelector('[aria-hidden="false"]') ?? el.querySelector('.truncate'))?.textContent ?? el.textContent); };
  return { source: label('#browseSourceNav'), list: label('#browseListPick'), plain: document.querySelector('#browseListPick')?.localName, h1: document.querySelector('main h1').textContent };
});
const kept = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('shiori-browse-lists') || '{}'));

test('the header\'s source menu and the toolbar\'s list Select: what each lists, where each goes, the kept list followed; one list named with no menu; said once each', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await grid(page, '?source=alpha&list=popular', 30);
  assert.deepEqual(await shown(page), { source: 'Alpha', list: 'Popular', plain: 'button', h1: 'Alpha · Popular' });
  // Each said once: the source in the header alone, the list in the toolbar alone, the search box in the header alone.
  assert.deepEqual(await page.evaluate(() => ['.app-header #browseSourceNav', 'main #browseSourceNav', '.app-header #browseListPick', 'main .browse-toolbar #browseListPick', '.app-header #browseSearch', 'main #browseSearch', '#browseBack']
    .map((sel) => document.querySelectorAll(sel).length)), [1, 0, 0, 1, 1, 0, 0]);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => !e.closest('.sr-only, .browse-grid') && e.children.length === 0 && e.textContent.includes('Alpha')).length), 0, 'the source named nowhere above the cards');
  assert.deepEqual(await choose(page, '#browseSourceNav'), ['Alpha*+', 'Beta, a source whose name runs long+', 'Gamma+'], 'every source, each with its icon');
  assert.deepEqual(await choose(page, '#browseListPick'), ['Popular*', 'Latest']);
  // A list: kept for its row.
  await choose(page, '#browseListPick', 'Latest');
  await grid(page, '?source=alpha&list=latest', 12);
  assert.deepEqual([await shown(page), await kept(page)], [{ source: 'Alpha', list: 'Latest', plain: 'button', h1: 'Alpha · Latest' }, { alpha: 'latest' }]);
  // A source with one list: its first, named with no menu.
  await choose(page, '#browseSourceNav', 'Beta, a source whose name runs long');
  await grid(page, '?source=beta&list=ongoing', 6);
  assert.deepEqual(await shown(page), { source: 'Beta, a source whose name runs long', list: 'Ongoing', plain: 'span', h1: 'Beta, a source whose name runs long · Ongoing' });
  // Back to Alpha: at the list kept for it.
  await choose(page, '#browseSourceNav', 'Alpha');
  await grid(page, '?source=alpha&list=latest', 12);
  // Gamma's other list, then Gamma kept at it.
  await choose(page, '#browseSourceNav', 'Gamma');
  await grid(page, '?source=gamma&list=popular', 9);
  await choose(page, '#browseListPick', 'Ongoing');
  await grid(page, '?source=gamma&list=ongoing', 4);
  assert.deepEqual(await kept(page), { alpha: 'latest', gamma: 'ongoing' });
  // Each choice an entry: Back and Forward through them.
  for (const [search, n] of [['?source=gamma&list=popular', 9], ['?source=alpha&list=latest', 12], ['?source=beta&list=ongoing', 6], ['?source=alpha&list=latest', 12], ['?source=alpha&list=popular', 30]]) {
    await page.goBack();
    await grid(page, search, n);
  }
  for (const [search, n] of [['?source=alpha&list=latest', 12], ['?source=beta&list=ongoing', 6]]) {
    await page.goForward();
    await grid(page, search, n);
  }
  assert.deepEqual([(await shown(page)).source, (await shown(page)).list], ['Beta, a source whose name runs long', 'Ongoing'], 'the menus show the address\'s place');
  // The front shows each row at its kept list.
  await page.evaluate(() => { const a = document.createElement('a'); a.href = '/browse'; document.body.append(a); a.click(); a.remove(); });
  await until(page, () => document.querySelectorAll('.browse-row[data-row]').length === 3, null, { what: 'the front' });
  assert.deepEqual(await page.$$eval('.browse-row[data-row]', (rs) => rs.map((r) => r.dataset.row)), ['alpha:latest', 'beta:ongoing', 'gamma:ongoing']);
});

test('over an item: the header names its source, a choice as every other, going to that source\'s grid at its kept list; no search box, no toolbar', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=gamma&list=ongoing');
  await grid(page, '?source=gamma&list=ongoing', 4);
  await choose(page, '#browseListPick', 'Popular');
  await grid(page, '?source=gamma&list=popular', 9);
  await page.click('.browse-grid .browse-card[data-ref] .card-thumb-wrap');
  await until(page, () => !!document.querySelector('.browse-item #browseTitle'), null, { what: 'the item' });
  assert.deepEqual(await page.evaluate(() => ['#browseSourceNav', '#browseSearch', '.browse-toolbar', '#browseBack'].map((sel) => document.querySelectorAll(sel).length)), [1, 0, 0, 0]);
  assert.equal((await shown(page)).source, 'Gamma');
  assert.deepEqual(await choose(page, '#browseSourceNav', 'Gamma'), ['Alpha+', 'Beta, a source whose name runs long+', 'Gamma+'], 'none is the one shown: its own is somewhere to go');
  await grid(page, '?source=gamma&list=popular', 9);
  await page.goBack();
  await until(page, () => !!document.querySelector('.browse-item #browseTitle'), null, { what: 'the item again' });
});

test('a front row\'s source leads to its grid at the row\'s list; the row\'s Select and See all stay', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await until(page, () => document.querySelectorAll('.browse-row[data-row] a.browse-card').length === 20 + 6 + 9, null, { what: 'the front' });
  assert.deepEqual(await page.$$eval('.browse-row[data-row]', (rs) => rs.map((r) => {
    const link = r.querySelector('a.browse-row-link');
    return [link.getAttribute('href'), [...link.children].map((c) => c.className), !!r.querySelector('.browse-row-name [data-slot="select-trigger"]'), !!r.querySelector('.browse-see-all')];
  })), [
    ['browse?source=alpha&list=popular', ['browse-source-icon', 'browse-row-title'], true, true],
    ['browse?source=beta&list=ongoing', ['browse-source-icon', 'browse-row-title'], false, false],
    ['browse?source=gamma&list=popular', ['browse-source-icon', 'browse-row-title'], true, false],
  ]);
  await choose(page, '[data-row="gamma:popular"] [data-slot="select-trigger"]', 'Ongoing');
  await until(page, () => document.querySelector('[data-row="gamma:ongoing"] a.browse-row-link')?.getAttribute('href') === 'browse?source=gamma&list=ongoing', null, { what: 'the link following the row\'s list' });
  await page.click('[data-row="gamma:ongoing"] a.browse-row-link .browse-row-title');
  await grid(page, '?source=gamma&list=ongoing', 4);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#browseSourceNav')).display !== 'none'), true);
});

// The header's left part and the toolbar, as the window shows them: each part's box, and what is past the window.
const header = (page) => page.evaluate(() => {
  const box = (el) => { if (!el || getComputedStyle(el).display === 'none') return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, height: b.height }; };
  const one = (sel) => box(document.querySelector(sel));
  // Whether the source's name is cut short: narrower than it would be given the room.
  const cut = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const item = el.parentElement.matches('[data-slot="select"]') ? el.parentElement : el;
    const now = el.getBoundingClientRect().width;
    const trail = item.parentElement;
    Object.assign(item.style, { flexShrink: '0', maxWidth: 'none' });
    Object.assign(trail.style, { flex: 'none' });
    const whole = el.getBoundingClientRect().width;
    Object.assign(item.style, { flexShrink: '', maxWidth: '' });
    Object.assign(trail.style, { flex: '' });
    return whole > now + 0.5;
  };
  const tools = [...document.querySelectorAll('.toolbar > :is(button, [data-slot="select"], select), .browse-toolbar > :is(button, span:not(.sr-only), [data-slot="select"], select)')].map((el) => el.getBoundingClientRect());
  return {
    header: one('.app-header'), logo: one('.brand-icon'), word: one('.brand-text'), menu: one('#pageNav'), settings: one('#settingsBtn'), source: one('#browseSourceNav'), search: one('.app-header .search-wrap'),
    sourceCut: cut('#browseSourceNav'),
    // The toolbar's controls: where they start and end, how far apart, their middle against the window's, and the first card.
    tools: tools.length ? { top: Math.min(...tools.map((r) => r.top)), bottom: Math.max(...tools.map((r) => r.bottom)), gaps: tools.slice(1).map((r, i) => Math.round((r.left - tools[i].right) * 10) / 10),
      off: Math.round(((tools[0].left + tools.at(-1).right) / 2 - document.documentElement.clientWidth / 2) * 10) / 10 } : null,
    cards: document.querySelector('.browse-grid, #grid')?.getBoundingClientRect().top ?? null,
    wide: document.documentElement.scrollWidth - innerWidth, inner: innerWidth,
    past: [...document.querySelectorAll('.app-header *, .browse-toolbar *')].filter((e) => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().right > innerWidth + 0.5 && !e.closest('.truncate, select')).map((e) => e.className || e.localName),
  };
});

test('the header\'s and the toolbar\'s geometry: the page menu where it stands on the front, the search after the source, the toolbar where the library\'s stands; on a phone the source\'s name cut short, nothing past the window', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await until(page, () => !!document.querySelector('.browse-row[data-row] a.browse-card'), null, { what: 'the front' });
  const front = await header(page);
  await page.click('[data-row="beta:ongoing"] a.browse-row-link');
  await grid(page, '?source=beta&list=ongoing', 6);
  const seeAll = await header(page);
  for (const part of ['header', 'logo', 'word', 'menu']) assert.deepEqual(seeAll[part], front[part], `${part} where it stands on the front`);
  assert.ok(seeAll.source.left > seeAll.menu.right && seeAll.search.left > seeAll.source.right && seeAll.search.right < seeAll.settings.left, 'the source after the page menu, the search after it');
  assert.deepEqual([seeAll.search.top, seeAll.search.height, seeAll.search.right - seeAll.search.left], [front.search.top, front.search.height, 670], 'the search box as on the front, its whole width');
  assert.deepEqual([seeAll.wide, seeAll.past], [0, []], 'room for it all');
  // The toolbar where the library's stands: its top, its height, 12 between its controls, in the middle, the cards as far under it.
  for (const viewport of [{ width: 1280, height: 900 }, { width: 760, height: 900 }, { width: 390, height: 844, hasTouch: true, isMobile: true }]) {
    const lib = await open(t, '/library', viewport);
    await until(lib, () => !!document.querySelector('.toolbar #filterBtn'), null, { what: 'the library' });
    await lib.evaluate(() => document.fonts.ready);
    const library = await header(lib);
    const own = await open(t, '/browse?source=gamma&list=popular', viewport);
    await grid(own, '?source=gamma&list=popular', 9);
    await own.evaluate(() => document.fonts.ready);
    const browse = await header(own);
    assert.deepEqual([browse.tools.top, browse.tools.bottom, browse.tools.gaps, browse.tools.off], [library.tools.top, library.tools.bottom, [12], 0], `${viewport.width}: the toolbar's controls where the library's are`);
    assert.deepEqual(library.tools.gaps.at(-1), 12);
    assert.equal(browse.cards - browse.tools.bottom, viewport.isMobile ? 10 : 12, `${viewport.width}: the cards under it`);
    assert.deepEqual([browse.search.top, browse.search.height, browse.settings], [library.search.top, library.search.height, library.settings], `${viewport.width}: the search box and Settings at the library's height`);
    assert.deepEqual([browse.wide, browse.past], [0, []]);
    // A source's one list, named where the Select would stand: in the toolbar's middle, within its height.
    await own.goto(`${origin}/browse?source=beta&list=ongoing`, { waitUntil: 'load' });
    await grid(own, '?source=beta&list=ongoing', 6);
    const named = await header(own);
    assert.ok(named.tools.top >= browse.tools.top && named.tools.bottom <= browse.tools.bottom && Math.abs(named.tools.off) <= 0.5, `${viewport.width}: the one list's name in the toolbar`);
    assert.equal(named.cards, browse.cards, `${viewport.width}: the cards where they are under a Select`);
  }
  for (const width of [390, 320]) {
    const phone = await open(t, '/browse?source=beta&list=ongoing', { width, height: 844, hasTouch: true, isMobile: true });
    await grid(phone, '?source=beta&list=ongoing', 6);
    const h = await header(phone);
    assert.equal(h.inner, width);
    assert.deepEqual([h.word, h.wide, h.past], [null, 0, []], `${width}: the brand's word giving way, nothing past the window`);
    assert.ok(h.source.left > h.menu.right && h.source.right <= h.settings.left && h.source.top < h.search.top, `${width}: the source between the page menu and Settings, the search on the row under them`);
    assert.equal(h.sourceCut, true, `${width}: the source's long name cut short`);
    // Over an item (no search box): one band, the same.
    await phone.goto(`${origin}/browse?source=beta&item=beta-ongoing-1`, { waitUntil: 'load' });
    await until(phone, () => !!document.querySelector('.browse-item #browseTitle'), null, { what: 'the item' });
    const item = await header(phone);
    assert.deepEqual([item.header.height, item.word, item.wide, item.past, item.sourceCut], [54, null, 0, [], true], `${width}, an item: one band`);
    assert.ok(item.source.right <= item.settings.left);
  }
});

// The header's Settings button at `path`, as the window shows it.
const settingsAt = async (page, path, ready) => {
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  await until(page, ready, null, { what: path });
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => { const r = document.getElementById('settingsBtn').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
};

// (On a phone a header with a search is two rows, its search the second: the library's, the front's and a grid's;
// one with none is one band: the Tasks page's and an item's.)
test('the header\'s Settings button where the Tasks page and the library have it; it opens Settings', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844, hasTouch: true, isMobile: true }]) {
    const page = await open(t, '/browse', viewport);
    const tasks = await settingsAt(page, '/tasks', () => !!document.getElementById('stopAllBtn'));
    const library = await settingsAt(page, '/library', () => !!document.getElementById('safeBtn'));
    if (!viewport.isMobile) assert.deepEqual(library, tasks, 'the library\'s and the Tasks page\'s');
    for (const [path, as] of [['/browse', library], ['/browse?source=beta&list=ongoing', library], ['/browse?source=alpha&item=alpha-popular-1', tasks]]) {
      assert.deepEqual(await settingsAt(page, path, () => !!document.querySelector('main.browse-page') && !!document.getElementById('settingsBtn')), as, `${viewport.width} ${path}: where the other pages have it`);
    }
    await page.click('#settingsBtn');
    await until(page, () => location.pathname === '/settings', null, { what: 'Settings' });
  }
});

test('the page menu\'s Browse goes to the front from a grid, a search\'s grid or an item; on the front it is the page shown; a row\'s link shows the hand alone', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await until(page, () => !!document.querySelector('.browse-row[data-row] a.browse-card'), null, { what: 'the front' });
  assert.deepEqual((await choose(page, '#pageNav')).filter((o) => o.startsWith('Browse')), ['Browse*'], 'on the front: Browse, the page shown');
  // The row's link under the pointer: the pointing hand, no underline.
  await page.hover('[data-row="beta:ongoing"] a.browse-row-link .browse-row-title');
  assert.deepEqual(await page.evaluate(() => { const a = document.querySelector('[data-row="beta:ongoing"] a.browse-row-link'); return [getComputedStyle(a).cursor, ...[a, a.querySelector('.browse-row-title')].map((e) => getComputedStyle(e).textDecorationLine)]; }),
    ['pointer', 'none', 'none']);
  for (const [path, ready] of [['/browse?source=beta&list=ongoing', () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === 6],
    ['/browse?source=alpha&list=popular&q=cat', () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === 2],
    ['/browse?source=alpha&item=alpha-popular-1', () => !!document.querySelector('.browse-item #browseTitle')]]) {
    await page.goto(`${origin}${path}`, { waitUntil: 'load' });
    await until(page, ready, null, { what: path });
    assert.equal(await page.evaluate(() => document.querySelector('#pageNav').textContent), 'Browse', `${path}: the menu says Browse`);
    assert.deepEqual((await choose(page, '#pageNav', 'Browse')).filter((o) => o.startsWith('Browse')), ['Browse'], `${path}: Browse listed once, a choice`);
    await until(page, () => location.pathname === '/browse' && location.search === '' && !!document.querySelector('.browse-row[data-row] a.browse-card'), null, { what: `the front from ${path}` });
  }
});

test("the grid's own source picked again: its list afresh, the search box emptied; nothing new in the history where it is there already", async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular&q=cat');
  await grid(page, '?source=alpha&list=popular&q=cat', 2);
  assert.equal(await page.$eval('#browseSearch', (b) => b.textContent), 'cat');
  await choose(page, '#browseSourceNav', 'Alpha');
  await grid(page, '?source=alpha&list=popular', 30);
  assert.equal(await page.$eval('#browseSearch', (b) => b.textContent), '');
  // Typed, not searched: emptied, and the same place kept (no new entry).
  await page.type('#browseSearch', 'dog');
  const entries = await page.evaluate(() => history.length);
  await choose(page, '#browseSourceNav', 'Alpha');
  assert.equal(await page.$eval('#browseSearch', (b) => b.textContent), '');
  assert.deepEqual(await page.evaluate(() => [location.search, history.length]), ['?source=alpha&list=popular', entries]);
  // By the keyboard the same: the menu opened on its chosen source, Enter.
  await page.type('#browseSearch', 'dog');
  await page.focus('#browseSourceNav');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  await sleep(250);
  await page.keyboard.press('Enter');
  await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the menu closed' });
  assert.equal(await page.$eval('#browseSearch', (b) => b.textContent), '');
});

// A card under the pointer is raised over the other cards only: scrolled so that it lies partly under
// the header, the header is still what is drawn there (the cards' places are their grid's own, whatever
// the grid is named: gallery-card.css). In every look.
test('a hovered card that lies under the header stays under it', async (t) => {
  for (const theme of ['classic', 'marshmallow', 'mochi']) {
    const page = await open(t, '/browse?source=alpha&list=popular');
    await grid(page, '?source=alpha&list=popular', 30);
    await page.evaluate((theme) => { localStorage.setItem('shiori-theme', theme); localStorage.setItem('shiori-mode', 'dark'); dispatchEvent(new StorageEvent('storage', { key: null })); }, theme);
    await until(page, (theme) => (document.documentElement.dataset.theme ?? 'classic') === theme, theme, { what: `${theme} shown` });
    await page.evaluate(() => window.scrollTo(0, 220));
    await sleep(400);
    const at = await page.evaluate(() => {
      const h = document.querySelector('.app-header').getBoundingClientRect();
      const card = [...document.querySelectorAll('.browse-grid .browse-card[data-ref]')].map((c) => c.getBoundingClientRect()).find((r) => r.top < h.bottom - 12 && r.bottom > h.bottom + 60);
      return card && { x: card.left + card.width / 2, over: h.bottom + 40, under: h.bottom - 6, isolation: getComputedStyle(document.querySelector('.browse-grid')).isolation };
    });
    assert.ok(at, `${theme}: a card lies partly under the header`);
    await page.mouse.move(at.x, at.over);
    await sleep(400);
    const seen = await page.evaluate((at) => ({ hovered: !!document.querySelector('.browse-grid .browse-card[data-ref]:hover'), drawn: document.elementFromPoint(at.x, at.under)?.closest('.app-header, .browse-card')?.className.split(' ')[0] }), at);
    assert.deepEqual([at.isolation, seen.hovered, seen.drawn], ['isolate', true, 'app-header'], `${theme}: the grid keeps its cards' places; the card is hovered; the header is drawn over it`);
    await page.evaluate(() => { localStorage.removeItem('shiori-theme'); localStorage.removeItem('shiori-mode'); });
  }
});
