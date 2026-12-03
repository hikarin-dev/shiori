// browse-place.browser.mjs — where a list's grid is, said in the header ("/ source ▾ / list ▾" after the page menu) and
// in the heading above its cards (the front rows' Selects), over made-up sources (stand-in-sources.mjs): what each
// menu lists, where each choice goes (a source at the list kept for its row, else its first; a list kept for its row),
// a source with one list named with no menu, Back and Forward through the choices, the header's geometry at a
// desktop's and a phone's widths (the page menu where it stands on the front, nothing past the window, the names cut
// short), a front row's source leading to its grid (the pointing hand alone under the pointer), the header's Settings
// button where the other pages have it, and the page menu's Browse going to the front from a grid, a search's or an item.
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
  { id: 'gamma', name: 'Gamma', lists: { popular: { total: 9, part: 9 }, ongoing: { total: 4, part: 4 } }, search: false },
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
const grid = (page, search, n) => until(page, ([search, n]) => location.search === search && document.querySelectorAll('.browse-grid a.browse-card').length === n,
  [search, n], { what: `${search}: ${n} cards` });
// A drawn menu's options as listed ('*' the chosen one; '+' with an icon), then the one named `pick` chosen (or Escape).
async function choose(page, trigger, pick = null) {
  await page.click(trigger);
  await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  await sleep(250);
  const listed = await page.$$eval('[data-slot="select-list"][data-open] [data-slot="select-option"]', (os) => os.map((o) => `${o.textContent}${o.hasAttribute('data-selected') ? '*' : ''}${o.querySelector('.browse-source-icon') ? '+' : ''}`));
  if (pick == null) await page.keyboard.press('Escape');
  else {
    const options = await page.$$('[data-slot="select-list"][data-open] [data-slot="select-option"]');
    for (const o of options) if ((await o.evaluate((e) => e.textContent)) === pick) { await o.click(); break; }
  }
  await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the menu closed' });
  await sleep(250);
  return listed;
}
const shown = (page) => page.evaluate(() => {
  const label = (sel) => { const el = document.querySelector(sel); return el && ((el.querySelector('[aria-hidden="false"]') ?? el.querySelector('.truncate'))?.textContent ?? el.textContent); };
  return { header: [label('#browseSourceNav'), label('#browseListNav')], heading: [label('#browseSourcePick'), label('#browseListPick') ?? document.querySelector('.browse-place-text')?.textContent],
    plain: document.querySelector('#browseListNav')?.localName, h1: document.querySelector('main h1').textContent };
});
const kept = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('shiori-browse-lists') || '{}'));

test('the header\'s menus and the heading\'s Selects: what each lists, where each goes, the kept list followed; one list named with no menu', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await grid(page, '?source=alpha&list=popular', 30);
  assert.deepEqual(await shown(page), { header: ['Alpha', 'Popular'], heading: ['Alpha', 'Popular'], plain: 'button', h1: 'Alpha · Popular' });
  assert.deepEqual(await choose(page, '#browseSourceNav'), ['Alpha*+', 'Beta, a source whose name runs long+', 'Gamma+'], 'every source, each with its icon');
  assert.deepEqual(await choose(page, '#browseListNav'), ['Popular*', 'Latest']);
  assert.deepEqual(await choose(page, '#browseSourcePick'), ['Alpha*+', 'Beta, a source whose name runs long+', 'Gamma+'], 'the heading\'s the same');
  assert.deepEqual(await choose(page, '#browseListPick'), ['Popular*', 'Latest']);
  // A list from the header: kept for its row.
  await choose(page, '#browseListNav', 'Latest');
  await grid(page, '?source=alpha&list=latest', 12);
  assert.deepEqual([await shown(page), await kept(page)], [{ header: ['Alpha', 'Latest'], heading: ['Alpha', 'Latest'], plain: 'button', h1: 'Alpha · Latest' }, { alpha: 'latest' }]);
  // A source with one list, from the heading: its first, named with no menu.
  await choose(page, '#browseSourcePick', 'Beta, a source whose name runs long');
  await grid(page, '?source=beta&list=ongoing', 6);
  assert.deepEqual(await shown(page), { header: ['Beta, a source whose name runs long', 'Ongoing'], heading: ['Beta, a source whose name runs long', 'Ongoing'], plain: 'span', h1: 'Beta, a source whose name runs long · Ongoing' });
  assert.equal(await page.$('#browseListPick'), null);
  // Back to Alpha from the header: at the list kept for it.
  await choose(page, '#browseSourceNav', 'Alpha');
  await grid(page, '?source=alpha&list=latest', 12);
  // Gamma's other list from the heading, then Gamma kept at it.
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
  assert.deepEqual((await shown(page)).header, ['Beta, a source whose name runs long', 'Ongoing'], 'the menus show the address\'s place');
  // The front shows each row at its kept list.
  await page.evaluate(() => { const a = document.createElement('a'); a.href = '/browse'; document.body.append(a); a.click(); a.remove(); });
  await until(page, () => document.querySelectorAll('.browse-row[data-row]').length === 3, null, { what: 'the front' });
  assert.deepEqual(await page.$$eval('.browse-row[data-row]', (rs) => rs.map((r) => r.dataset.row)), ['alpha:latest', 'beta:ongoing', 'gamma:ongoing']);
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

// The header's left part, as the window shows it: each part's box, and what of it is past its own box or the window.
const header = (page) => page.evaluate(() => {
  const box = (el) => { if (!el || getComputedStyle(el).display === 'none') return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, height: b.height }; };
  // Whether a step is narrower than it would be given the room (its name cut short).
  const cut = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const item = el.parentElement.matches('[data-slot="select"]') ? el.parentElement : el;
    const now = el.getBoundingClientRect().width;
    item.style.flexShrink = '0';
    const whole = el.getBoundingClientRect().width;
    item.style.flexShrink = '';
    return whole > now + 0.5;
  };
  return {
    header: box(document.querySelector('.app-header')), logo: box(document.querySelector('.brand-icon')), word: box(document.querySelector('.brand-text')),
    menu: box(document.getElementById('pageNav')), settings: box(document.getElementById('settingsBtn')), source: box(document.getElementById('browseSourceNav')), list: box(document.getElementById('browseListNav')),
    sourceCut: cut('#browseSourceNav'), listCut: cut('#browseListNav'),
    wide: document.documentElement.scrollWidth - innerWidth, inner: innerWidth,
    past: [...document.querySelectorAll('.app-header *')].filter((e) => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width && e.getBoundingClientRect().right > innerWidth + 0.5 && !e.closest('.truncate, select')).map((e) => e.className || e.localName),
  };
});

test('the header\'s geometry: the page menu where it stands on the front at a desktop\'s width; on a phone the names cut short, nothing past the window', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await until(page, () => !!document.querySelector('.browse-row[data-row] a.browse-card'), null, { what: 'the front' });
  const front = await header(page);
  await page.click('[data-row="beta:ongoing"] a.browse-row-link');
  await grid(page, '?source=beta&list=ongoing', 6);
  const seeAll = await header(page);
  for (const part of ['header', 'logo', 'word', 'menu']) assert.deepEqual(seeAll[part], front[part], `${part} where it stands on the front`);
  assert.ok(seeAll.source.left > seeAll.menu.right && seeAll.list.left > seeAll.source.right, 'the trail after the page menu');
  assert.deepEqual([seeAll.sourceCut, seeAll.wide, seeAll.past], [false, 0, []], 'room for it all');
  for (const width of [390, 320]) {
    const phone = await open(t, '/browse?source=beta&list=ongoing', { width, height: 844, hasTouch: true, isMobile: true });
    await grid(phone, '?source=beta&list=ongoing', 6);
    const h = await header(phone);
    assert.equal(h.inner, width);
    assert.deepEqual([h.header.height, h.word, h.wide, h.past], [54, null, 0, []], `${width}: one band, the brand's word giving way, nothing past the window`);
    assert.ok(h.list.right <= h.settings.left && h.source.right <= h.list.left && !h.listCut, `${width}: the list's name kept whole at the end, before Settings`);
    assert.equal(h.sourceCut, true, `${width}: the source's long name cut short`);
    // The heading's Selects: a finger's size, nothing past the window.
    const heading = await phone.evaluate(() => [...document.querySelectorAll('.browse-heading :is(button, select)')].map((b) => { const r = b.getBoundingClientRect(); return [r.height >= 40, r.right <= innerWidth + 0.5]; }));
    assert.deepEqual(heading, heading.map(() => [true, true]), `${width}: the heading's controls`);
  }
});

// The header's Settings button at `path`, as the window shows it.
const settingsAt = async (page, path, ready) => {
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  await until(page, ready, null, { what: path });
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => { const r = document.getElementById('settingsBtn').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
};

// (On a phone the library's header is two rows, its search the second: there the Tasks page's one band is the measure.)
test('the header\'s Settings button where the Tasks page and the library have it; it opens Settings', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844, hasTouch: true, isMobile: true }]) {
    const page = await open(t, '/browse', viewport);
    const tasks = await settingsAt(page, '/tasks', () => !!document.getElementById('stopAllBtn'));
    if (!viewport.isMobile) assert.deepEqual(await settingsAt(page, '/library', () => !!document.getElementById('safeBtn')), tasks, 'the library\'s and the Tasks page\'s');
    for (const path of ['/browse', '/browse?source=beta&list=ongoing', '/browse?source=alpha&item=alpha-popular-1']) {
      assert.deepEqual(await settingsAt(page, path, () => !!document.querySelector('main.browse-page') && !!document.getElementById('settingsBtn')), tasks, `${viewport.width} ${path}: where the other pages have it`);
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
  for (const [path, ready] of [['/browse?source=beta&list=ongoing', () => document.querySelectorAll('.browse-grid a.browse-card').length === 6],
    ['/browse?source=alpha&list=popular&q=cat', () => document.querySelectorAll('.browse-grid a.browse-card').length === 2],
    ['/browse?source=alpha&item=alpha-popular-1', () => !!document.querySelector('.browse-item h1')]]) {
    await page.goto(`${origin}${path}`, { waitUntil: 'load' });
    await until(page, ready, null, { what: path });
    assert.equal(await page.evaluate(() => document.querySelector('#pageNav').textContent), 'Browse', `${path}: the menu says Browse`);
    assert.deepEqual((await choose(page, '#pageNav', 'Browse')).filter((o) => o.startsWith('Browse')), ['Browse'], `${path}: Browse listed once, a choice`);
    await until(page, () => location.pathname === '/browse' && location.search === '' && !!document.querySelector('.browse-row[data-row] a.browse-card'), null, { what: `the front from ${path}` });
  }
});
