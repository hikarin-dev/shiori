// browse.browser.mjs — the Browse page (src/routes/browse.tsx) and the ways to it, over made-up sources run by
// the app's own engine (stand-in-sources.mjs: browse.js wired to them by the harness, nothing else of the app
// told it runs in the desktop app). Where there is nothing to browse: no Browse button, no menu entry, one line
// on /browse. Where there is: the button right after the pin (the header's other parts where they stand
// without it, at every width), the menu's entry on every page, the rows (a source's lists chosen in its row, the choice kept), See all reading part after part until
// there is no more, a search's rows as each source answers, an item with a locked chapter, Back and Forward
// through them with nothing asked again, an item's address taking its own ref in place, a failing list's line and Try again, covers asked for only near the
// screen and kept, shown as they stay, with nothing moving as they come. And the layout checklist on the page:
// phone widths, hover, eased transforms, a resize.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';
import { hoverChanges } from './hover-audit.mjs';
import { easedTransforms } from './layers.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const ALPHA = { id: 'alpha', name: 'Alpha', lists: { popular: { total: 45, part: 20 }, latest: { total: 8, part: 20 } }, search: { cat: 6 }, chapters: 6, locked: [4, 5] };
const BETA = { id: 'beta', name: 'Beta Comics', lists: { popular: { total: 20, part: 20 } }, search: { cat: 3 } };
const SPEC = { sources: [ALPHA, BETA] };

// A page over the stand-in sources (none: the app as a website has it), `viewport`, at `path`.
async function open(t, path, spec = SPEC, viewport = { width: 1280, height: 900 }) {
  const page = await openPage(browser, origin, spec ? { browse: STAND_IN } : {});
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  if (spec) await standIn(page, spec);
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  await page.evaluate(() => { window.__stayed = true; });
  return page;
}
const requests = (page, part) => page.evaluate((part) => globalThis.__standIn.requests.filter((u) => u.includes(part)), part);
// Each row: its heading, the list its Select shows in brackets (where it has one), ' >' with See all, and its cards.
const rows = (page) => page.$$eval('.browse-row', (rs) => rs.map((r) => {
  const pick = r.querySelector('select')?.selectedOptions[0]?.textContent ?? r.querySelector('[data-slot="select-trigger"] [aria-hidden="false"]')?.textContent;
  return `${r.querySelector('.browse-row-title').textContent}${pick ? ` [${pick}]` : ''}${r.querySelector('.browse-see-all') ? ' >' : ''}: ${r.querySelectorAll('a.browse-card').length}`;
}));
const cardsShown = (page, n) => until(page, (n) => document.querySelectorAll('.browse-row a.browse-card, .browse-grid a.browse-card').length >= n, n, { what: `${n} cards` });
// A change of route as a link in the app makes it (no load).
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);

// The page menu's offers (the list drawn under a pointer), the page's own marked; Escape closes it.
async function menu(page) {
  await page.waitForSelector('#pageNav');
  await page.click('#pageNav');
  await page.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  await sleep(300);
  const names = await page.$$eval('[data-slot="select-list"] [data-slot="select-option"]', (os) => os.map((o) => `${o.textContent}${o.hasAttribute('data-selected') ? '*' : ''}`));
  await page.keyboard.press('Escape');
  await sleep(300);
  return names;
}

test('nothing to browse: no Browse button, no menu entry, and /browse says so in one line', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/library', null);
  await until(page, () => !!document.getElementById('pinBtn') && !!document.querySelector('#root main.library-page'), null, { what: 'the library' });
  assert.equal(await page.$('#browseBtn'), null, 'no button');
  assert.deepEqual(await menu(page), ['Library*', 'Settings', 'Tasks']);
  await go(page, '/browse');
  await until(page, () => !!document.getElementById('browseEmpty'), null, { what: 'the empty state' });
  assert.deepEqual(await page.$eval('main.browse-page', (m) => [...m.children].map((c) => [c.id, c.textContent])), [['browseEmpty', 'Nothing to browse.']]);
  assert.deepEqual(await menu(page), ['Library', 'Settings', 'Tasks', 'Browse*'], 'Browse itself is named while it shows');
  assert.equal(await page.evaluate(() => [document.title, window.__stayed].join()), 'Shiori — Browse,true');
});

test('a source to browse: the button right after the pin, Browse in every page\'s menu, both going there with no load', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/library');
  await page.waitForSelector('#browseBtn');
  assert.deepEqual(await page.$eval('#browseBtn', (b) => {
    const s = getComputedStyle(b);
    return [b.previousElementSibling.id, b.localName, new URL(b.href).pathname, b.textContent, b.querySelector('svg'), s.fontSize, s.fontWeight, s.borderTopColor, s.backgroundColor];
  }), ['pinBtn', 'a', '/browse', 'Browse', null, '13px', '600', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'], 'a link after the pin: its word alone, as large as the page menu, no frame, no ground at rest');
  assert.equal(await page.$eval('#pageNav', (m) => getComputedStyle(m).fontSize), '13px', 'the size of the page menu');
  assert.deepEqual(await menu(page), ['Library*', 'Settings', 'Tasks', 'Browse']);
  await page.click('#browseBtn');
  await until(page, () => location.pathname === '/browse' && document.querySelectorAll('.browse-row').length === 2, null, { what: 'Browse' });
  for (const [path, name] of [['/tasks', 'Tasks'], ['/settings', 'Settings']]) {
    await go(page, path);
    await until(page, (path) => location.pathname === path && document.querySelector('#pageNav')?.dataset.page === path.slice(1), path, { what: path });
    assert.deepEqual(await menu(page), ['Library', 'Settings', 'Tasks', 'Browse'].map((n) => (n === name ? `${n}*` : n)), `${path}'s menu`);
  }
  // Chosen from a menu: the front of the page, whatever was shown there last.
  await go(page, '/browse?q=cat');
  await until(page, () => document.querySelectorAll('.browse-row').length === 2, null, { what: 'the search' });
  await go(page, '/tasks');
  await until(page, () => location.pathname === '/tasks', null, { what: 'Tasks' });
  await page.click('#pageNav');
  await page.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  await sleep(300);
  await page.click('[data-slot="select-list"] [data-slot="select-option"]:nth-child(4)');
  await until(page, () => location.pathname === '/browse' && location.search === '' && document.querySelectorAll('.browse-row').length === 2, null, { what: 'the front' });
  assert.equal(await page.evaluate(() => window.__stayed), true, 'no page load');
});

// The header's parts (the search box gives way where the button is), and the button.
const PARTS = ['.app-header', '.app-header .brand-wrap', '.app-header .brand-sep', '#pageNav', '#pinBtn', '#burgerBtn', '#uploadCbzBtn', '#safeBtn', '#settingsBtn'];
const header = (page) => page.evaluate((parts) => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return getComputedStyle(el).display === 'none' || !r.width ? 'hidden' : [r.left, r.top, r.width, r.height].map((n) => +n.toFixed(2)); };
  const controls = [...document.querySelectorAll('.app-header :is(a, button, .search-wrap, [data-slot="select"])')].filter((el) => el.getBoundingClientRect().width && !el.closest('.search-wrap button'));
  const overlaps = [];
  for (const [i, a] of controls.entries()) for (const b of controls.slice(i + 1)) {
    if (a.contains(b) || b.contains(a)) continue;
    const p = a.getBoundingClientRect(), q = b.getBoundingClientRect();
    if (p.left < q.right - 0.01 && q.left < p.right - 0.01 && p.top < q.bottom - 0.01 && q.top < p.bottom - 0.01) overlaps.push(`${a.id || a.className} × ${b.id || b.className}`);
  }
  return { parts: Object.fromEntries(parts.map((s) => [s, box(document.querySelector(s))])), search: box(document.querySelector('.app-header .search-wrap')), button: box(document.getElementById('browseBtn')),
    overlaps, past: document.documentElement.scrollWidth - innerWidth };
}, PARTS);

test('the library\'s header with the button: every other part where it stands without it, at every width; nothing overlaps or runs past the side', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const widths = [1600, 1401, 1400, 1280, 1000, 760, 601, 600, 520, 430, 390, 375, 360, 320];
  let word = null;   // the button's width, the first seen
  for (const coarse of [false, true]) for (const width of widths) {
    if (coarse && width > 600) continue;
    const viewport = { width, height: 800, ...(coarse ? { hasTouch: true, isMobile: true } : {}) };
    const at = `${width}${coarse ? ' (a finger)' : ''}`;
    const seen = [];
    for (const spec of [null, SPEC]) {
      const page = await openPage(browser, origin, spec ? { browse: STAND_IN } : {});
      if (spec) await standIn(page, spec);
      await page.setViewport(viewport);
      await page.goto(`${origin}/library`, { waitUntil: 'load' });
      await until(page, (want) => !!document.getElementById('pinBtn') && !!document.getElementById('browseBtn') === want, !!spec, { what: 'the header' });
      await page.evaluate(() => document.fonts.ready);
      seen.push(await header(page));
      assert.deepEqual(page.problems, []);
      await page.close();
    }
    const [without, withIt] = seen;
    // Every other part where it stands without the button; on the bar the pin follows the search, which gives way.
    const moved = width > 600 ? ['#pinBtn'] : [];
    const still = (parts) => Object.fromEntries(Object.entries(parts).filter(([sel]) => !moved.includes(sel)));
    assert.deepEqual(still(withIt.parts), still(without.parts), `${at}: every other part where it stands without the button`);
    assert.deepEqual([withIt.overlaps, withIt.past <= 0, without.past <= 0], [[], true, true], `${at}: nothing overlaps, nothing past the side`);
    const [x, y, w, h] = withIt.button, [sx, sy, sw, sh] = withIt.search;
    assert.ok(w > 50 && w < 90 && h === (coarse ? 40 : 28), `${at}: its word alone, a ${coarse ? 'finger' : 'pointer'}'s height (${withIt.button})`);
    assert.equal(w, word ??= w, `${at}: as wide at every window's width`);
    if (width > 600) {
      // On the bar, after the pin, the search giving way.
      assert.ok(Math.abs(y + h / 2 - (withIt.parts['#pinBtn'][1] + withIt.parts['#pinBtn'][3] / 2)) < 0.5 && x > withIt.parts['#pinBtn'][0], `${at}: beside the pin`);
      const [px, py, pw, ph] = withIt.parts['#pinBtn'], [wx, wy, ww, wh] = without.parts['#pinBtn'];
      assert.deepEqual([py, pw, ph], [wy, ww, wh], `${at}: the pin on its line, its size`);
      assert.ok(Math.abs(px - (sx + sw + 10)) < 0.02 && sw <= without.search[2] && Math.abs((px - wx) - (sw - without.search[2])) < 0.02, `${at}: the pin 10px after the search, which gave way (${sw} of ${without.search[2]})`);
    } else {
      // On a phone, on the search's row, 8px after it, its middle on the search's: the first row as it is without it.
      assert.ok(Math.abs((y + h / 2) - (sy + sh / 2)) < 0.5 && Math.abs(x - (sx + sw + 8)) < 0.02, `${at}: beside the search, on its row (${withIt.button} / ${withIt.search})`);
      assert.deepEqual([sx, sy, sh], [without.search[0], without.search[1], without.search[3]], `${at}: the search starts where it did, as tall`);
      assert.ok(Math.abs(x + w - (withIt.parts['#settingsBtn'][0] + withIt.parts['#settingsBtn'][2])) < 0.5, `${at}: its right edge the header's last button's`);
    }
  }
});

// Alpha's Select of lists opened and `label` chosen from it.
async function choose(page, label) {
  await page.click('[data-row^="alpha:"] [data-slot="select-trigger"]');
  await page.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  await sleep(300);
  const at = await page.$$eval('[data-slot="select-list"] [data-slot="select-option"]', (os, label) => os.findIndex((o) => o.textContent === label), label);
  await (await page.$$('[data-slot="select-list"] [data-slot="select-option"]'))[at].click();
}

test('the front: a row for each source, in order, See all where there is more; quiet stand-ins while a list loads, nothing moving when it comes', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse', { ...SPEC, holds: ['beta:list:popular'] });
  // (The choice is kept for the browser's other pages too: forgotten again whatever happens here.)
  t.after(async () => {
    const keep = await browser.newPage();
    await keep.goto(`${origin}/`).catch(() => {});
    await keep.evaluate(() => localStorage.removeItem('shiori-browse-lists')).catch(() => {});
    await keep.close();
  });
  await until(page, () => document.querySelectorAll('.browse-row').length === 2 && document.querySelectorAll('[data-row="alpha:popular"] a.browse-card').length === 20, null, { what: 'the rows' });
  const before = await page.evaluate(() => {
    const beta = document.querySelector('[data-row="beta:popular"]');
    return { stand: beta.querySelectorAll('.browse-placeholder').length, pressable: beta.querySelectorAll('a, button').length, top: beta.getBoundingClientRect().top,
      height: beta.querySelector('.browse-run').getBoundingClientRect().height, alpha: document.querySelector('[data-row="alpha:popular"] .browse-run').getBoundingClientRect().height };
  });
  assert.deepEqual([before.stand, before.pressable, before.height], [10, 0, before.alpha], 'stand-ins in the cards\' places, as tall, nothing to press');
  await page.evaluate(() => globalThis.__standIn.release('beta:list:popular'));
  await cardsShown(page, 20 + 20);
  assert.deepEqual(await rows(page), ['Alpha [Popular] >: 20', 'Beta Comics · Popular: 20'], 'one row a source: its lists in a Select where it has more than one, else the list named');
  assert.deepEqual(await page.evaluate(() => { const b = document.querySelector('[data-row="beta:popular"]'); return [b.getBoundingClientRect().top, b.querySelector('.browse-run').getBoundingClientRect().height]; }),
    [before.top, before.alpha], 'the row where it stood, as tall');
  assert.equal(await page.$eval('[data-row="alpha:popular"] .browse-see-all', (a) => new URL(a.href).search), '?source=alpha&list=popular');
  assert.deepEqual(await page.$$eval('.browse-row-head', (hs) => hs.map((h) => h.getBoundingClientRect().height)), [28, 28], 'the heads as tall with the Select as without it');

  // Another list chosen: its stand-ins where the cards were, as tall, nothing below moving; then its cards.
  await page.evaluate(() => globalThis.__standIn.held('alpha:list:latest'));
  await choose(page, 'Latest');
  await until(page, () => !!document.querySelector('[data-row="alpha:latest"] .browse-placeholder'), null, { what: 'the list asked for' });
  assert.deepEqual(await page.evaluate(() => [document.querySelector('[data-row="alpha:latest"] .browse-run').getBoundingClientRect().height, document.querySelector('[data-row="beta:popular"]').getBoundingClientRect().top]),
    [before.alpha, before.top], 'the run as tall while it loads; the row below where it stood');
  await page.evaluate(() => globalThis.__standIn.release('alpha:list:latest'));
  await until(page, () => document.querySelectorAll('[data-row="alpha:latest"] a.browse-card').length === 8, null, { what: 'the other list' });
  assert.deepEqual(await rows(page), ['Alpha [Latest]: 8', 'Beta Comics · Popular: 20']);
  assert.equal(await page.$eval('[data-row="beta:popular"]', (b) => b.getBoundingClientRect().top), before.top, 'the row below where it stood');
  assert.deepEqual(await requests(page, 'alpha/list/'), ['standin://x/alpha/list/popular', 'standin://x/alpha/list/latest'], 'each list asked once');
  // The choice kept: Back from an item, and a reload.
  await page.click('[data-row="alpha:latest"] a.browse-card');
  await until(page, () => document.querySelectorAll('.browse-item li').length === 6, null, { what: 'the item' });
  await page.goBack();
  await until(page, () => document.querySelectorAll('[data-row="alpha:latest"] a.browse-card').length === 8, null, { what: 'Back' });
  await page.reload({ waitUntil: 'load' });
  await page.evaluate(() => globalThis.__standIn.release('beta:list:popular'));   // (held again by the spec)
  await until(page, () => document.querySelectorAll('[data-row="alpha:latest"] a.browse-card').length === 8 && document.querySelectorAll('[data-row="beta:popular"] a.browse-card').length === 20, null, { what: 'the reload' });
  assert.deepEqual(await rows(page), ['Alpha [Latest]: 8', 'Beta Comics · Popular: 20']);
  // Back to Popular; See all opens the list chosen.
  await choose(page, 'Popular');
  await until(page, () => !!document.querySelector('[data-row="alpha:popular"] .browse-see-all'), null, { what: 'Popular again' });
  await page.click('[data-row="alpha:popular"] .browse-see-all');
  await until(page, () => location.search === '?source=alpha&list=popular' && document.querySelectorAll('.browse-grid a.browse-card').length === 20, null, { what: 'See all' });
  await page.evaluate(() => localStorage.removeItem('shiori-browse-lists'));
  // Under a finger: the system's picker, a finger's height, the head as tall as See all's.
  const touch = await open(t, '/browse', SPEC, { width: 390, height: 844, hasTouch: true, isMobile: true });
  await until(touch, () => document.querySelectorAll('[data-row="alpha:popular"] a.browse-card').length === 20, null, { what: 'the rows under a finger' });
  assert.deepEqual(await touch.$eval('[data-row="alpha:popular"] select', (s) => [s.getBoundingClientRect().height, s.closest('.browse-row-head').getBoundingClientRect().height, [...s.options].map((o) => o.textContent)]),
    [40, 40, ['Popular', 'Latest']]);
  // A kind of list the page has no word for is named by its kind.
  const odd = await open(t, '/browse', { sources: [{ id: 'gamma', name: 'Gamma', lists: { weekly: { total: 2, part: 2 } }, search: false }] });
  await cardsShown(odd, 2);
  assert.deepEqual(await rows(odd), ['Gamma · Weekly: 2']);
});

test('See all: the list as a grid, its next part read as its end comes near, until there is no more', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await cardsShown(page, 40);
  await page.click('[data-row="alpha:popular"] .browse-see-all');
  await until(page, () => location.search === '?source=alpha&list=popular' && document.querySelectorAll('.browse-grid a.browse-card').length === 20, null, { what: 'the grid' });
  assert.equal(await page.$eval('main h1', (h) => h.textContent), 'Alpha · Popular');
  assert.deepEqual((await requests(page, '/list/popular')).sort(), ['standin://x/alpha/list/popular', 'standin://x/beta/list/popular'], 'its first part the row\'s, kept');
  const bottom = () => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await bottom();
  await until(page, () => document.querySelectorAll('.browse-grid a.browse-card').length === 40, null, { what: 'the second part' });
  await bottom();
  await until(page, () => document.querySelectorAll('.browse-grid a.browse-card').length === 45, null, { what: 'the last part' });
  for (let i = 0; i < 3; i++) { await bottom(); await sleep(300); }
  assert.deepEqual(await requests(page, 'alpha/list/popular'), ['standin://x/alpha/list/popular', 'standin://x/alpha/list/popular?part=1', 'standin://x/alpha/list/popular?part=2'], 'each part once, then nothing');
  assert.equal(await page.$('.browse-more > *'), null, 'nothing left to wait for');
});

test('a search: a row for each source that finds something, as each answers; one that fails left out; nothing found says so', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const GAMMA = { id: 'gamma', name: 'Gamma', lists: {}, search: { cat: 9 } };
  const page = await open(t, '/browse', { sources: [ALPHA, BETA, GAMMA], delays: { 'alpha:search': 1200 }, fail: ['gamma:search'] });
  await cardsShown(page, 40);
  await page.type('#browseSearch', 'Cat');
  await page.keyboard.press('Enter');
  await until(page, () => location.search === '?q=Cat' && document.querySelectorAll('.browse-row').length === 1, null, { what: 'the first answer' });
  assert.deepEqual(await rows(page), ['Beta Comics: 3'], 'the one that answered first, alone while the other is still to answer');
  assert.ok(await page.$('[data-searched] [data-slot="spinner"]'), 'still searching');
  await until(page, () => document.querySelectorAll('.browse-row').length === 2 && !document.querySelector('[data-searched] [data-slot="spinner"]'), null, { what: 'every answer' });
  assert.deepEqual(await rows(page), ['Beta Comics: 3', 'Alpha: 6'], 'in the order they came; the failing source left out');
  assert.equal(await page.$('#browseNone'), null);
  await page.$eval('#browseSearch', (i) => { i.focus(); i.select(); });
  await page.type('#browseSearch', 'dog');
  await page.keyboard.press('Enter');
  await until(page, () => !!document.getElementById('browseNone'), null, { what: 'nothing found' });
  assert.deepEqual([await rows(page), await page.$eval('#browseNone', (e) => e.textContent)], [[], 'No results.']);
  // An empty box goes back to the front.
  await page.$eval('#browseSearch', (i) => { i.focus(); i.select(); });
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await until(page, () => location.search === '' && document.querySelectorAll('.browse-row').length === 2, null, { what: 'the front' });
});

test('an item: its title, cover, source, tags and chapters in order, a locked one marked and not pressable (the others are: browse-read.browser.mjs); a single work has no list', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await cardsShown(page, 40);
  await page.click('[data-row="alpha:popular"] a.browse-card');
  await until(page, () => document.querySelectorAll('.browse-item li').length === 6 && !!document.querySelector('.browse-cover img.card-thumb'), null, { what: 'the item' });
  assert.equal(await page.evaluate(() => location.search), '?source=alpha&item=alpha-popular-0');
  assert.deepEqual(await page.evaluate(() => ({
    title: document.querySelector('.browse-item h1').textContent,
    source: document.querySelector('.browse-info h1 + div').textContent,
    tags: [...document.querySelectorAll('.browse-info [data-slot="tag"]')].map((e) => [e.localName, e.textContent]),
    heading: document.querySelector('.browse-item h2').textContent,
    chapters: [...document.querySelectorAll('.browse-item li')].map((li) => `${li.textContent}${li.hasAttribute('data-locked') ? ` [${li.querySelector('svg[aria-label]').getAttribute('aria-label')}]` : ''}`),
    pressable: [...document.querySelectorAll('.browse-item ol :is(a, button, [tabindex])')].map((e) => e.closest('li').dataset.ref.split('#')[1]),
    cursor: [...document.querySelectorAll('.browse-item li > *')].map((e) => getComputedStyle(e).cursor).filter((c) => c !== 'auto' && c !== 'default'),
  })), {
    title: 'alpha-popular-0', source: 'Alpha', tags: [['span', 'Action'], ['span', 'Drama']], heading: 'Chapters6',
    chapters: ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4', 'Chapter 5 [Locked]', 'Chapter 6 [Locked]'],
    pressable: ['0', '0', '1', '1', '2', '2', '3', '3'], cursor: [],   // (an open one: the row, and its Download)
  });
  // A locked chapter looks it: its words dimmer than an open one's.
  const [free, locked] = await page.$$eval('.browse-item li > *', (els) => [getComputedStyle(els[0]).color, getComputedStyle(els[4]).color]);
  assert.notEqual(free, locked);
  await go(page, '/browse?source=alpha&item=single-work');
  await until(page, () => document.querySelector('.browse-item h1')?.textContent === 'single-work', null, { what: 'the single work' });
  assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.browse-item h2, .browse-item ol').length, document.querySelectorAll('.browse-info [data-slot="tag"]').length]), [0, 2]);
});

test('Back and Forward: front → search → item and back, each view as it was, nothing asked again; a reload shows the address\'s view', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await cardsShown(page, 40);
  await page.type('#browseSearch', 'cat');
  await page.keyboard.press('Enter');
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length === 9, null, { what: 'the search' });
  const found = await rows(page);
  await page.click('[data-row="alpha"] a.browse-card');
  await until(page, () => document.querySelectorAll('.browse-item li').length === 6, null, { what: 'the item' });
  const asked = await page.evaluate(() => globalThis.__standIn.requests.length);
  await page.goBack();
  await until(page, () => location.search === '?q=cat', null, { what: 'Back' });
  assert.deepEqual([await rows(page), await page.$eval('#browseSearch', (i) => i.value)], [found, 'cat'], 'the search as it was');
  await page.goBack();
  await until(page, () => location.search === '' && document.querySelectorAll('.browse-row a.browse-card').length === 40, null, { what: 'Back to the front' });
  assert.equal(await page.$eval('#browseSearch', (i) => i.value), '');
  await page.goForward();
  await page.goForward();
  await until(page, () => location.search.startsWith('?source=alpha&item=') && document.querySelectorAll('.browse-item li').length === 6, null, { what: 'Forward to the item' });
  assert.equal(await page.evaluate(() => globalThis.__standIn.requests.length), asked, 'nothing asked again: lists, searches, the item and the covers kept');
  // The back arrow goes back, as Back does.
  await page.click('#browseBack');
  await until(page, () => location.search === '?q=cat' && document.querySelectorAll('.browse-row').length === 2, null, { what: 'the back arrow' });
  assert.equal(await page.evaluate(() => window.__stayed), true, 'no page load');
  await page.goForward();
  await until(page, () => location.search.startsWith('?source=alpha&item='), null, { what: 'Forward' });
  await page.reload({ waitUntil: 'load' });
  await until(page, () => document.querySelector('.browse-item h1')?.textContent === 'alpha-found-0' && document.querySelectorAll('.browse-item li').length === 6, null, { what: 'the item after a reload' });
  // Opened at an item's address, the back arrow goes to the front.
  const opened = await open(t, '/browse?source=beta&item=beta-popular-3');
  await until(opened, () => document.querySelectorAll('.browse-item li').length === 5, null, { what: 'the item opened at its address' });
  await opened.click('#browseBack');
  await until(opened, () => location.pathname === '/browse' && location.search === '' && document.querySelectorAll('.browse-row').length === 2, null, { what: 'the front' });
});

test('an item reached by another ref than its own: its address takes its own in place, nothing asked again, no new entry; Back goes where the person came from', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await cardsShown(page, 40);
  const entries = await page.evaluate(() => history.length);
  await go(page, '/browse?source=alpha&item=alpha-popular-0~3');
  await until(page, () => location.search === '?source=alpha&item=alpha-popular-0' && document.querySelectorAll('.browse-item li').length === 6, null, { what: 'the item at its own address' });
  await sleep(300);
  assert.deepEqual(await page.evaluate(() => [history.length, document.querySelector('.browse-item h1').textContent, document.querySelector('.browse-item').dataset.item]),
    [entries + 1, 'alpha-popular-0', 'alpha-popular-0'], 'the entry it was opened with, replaced');
  assert.deepEqual(await requests(page, '/item/'), ['standin://x/alpha/item/alpha-popular-0~3'], 'asked once, by the ref it was reached by');
  await page.goBack();
  await until(page, () => location.search === '' && document.querySelectorAll('.browse-row a.browse-card').length === 40, null, { what: 'Back to the front' });
  await page.goForward();
  await until(page, () => location.search === '?source=alpha&item=alpha-popular-0' && document.querySelectorAll('.browse-item li').length === 6, null, { what: 'Forward to the item' });
  await page.click('#browseBack');
  await until(page, () => location.search === '' && document.querySelectorAll('.browse-row a.browse-card').length === 40, null, { what: 'the back arrow' });
  assert.equal((await requests(page, '/item/')).length, 1, 'nothing asked again');
  assert.equal(await page.evaluate(() => window.__stayed), true, 'no page load');
  // Opened at such an address, the document's first entry: its own in place, and the back arrow still to the front.
  const opened = await open(t, '/browse?source=beta&item=beta-popular-3~x');
  await until(opened, () => location.search === '?source=beta&item=beta-popular-3' && document.querySelectorAll('.browse-item li').length === 5, null, { what: 'the item at its own address' });
  await opened.click('#browseBack');
  await until(opened, () => location.pathname === '/browse' && location.search === '' && document.querySelectorAll('.browse-row').length === 2, null, { what: 'the front' });
});

test('a list that fails says so in its row, and Try again reads it again; a missing item says so with nothing to try', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse', { ...SPEC, fail: ['beta:list:popular'] });
  await until(page, () => !!document.querySelector('[data-row="beta:popular"] .browse-failure') && document.querySelectorAll('[data-row="alpha:popular"] a.browse-card').length === 20, null, { what: 'the failure' });
  const failed = await page.evaluate(() => {
    const row = document.querySelector('[data-row="beta:popular"]');
    return { line: row.querySelector('.browse-failure span').textContent, button: row.querySelector('.browse-failure button')?.textContent,
      height: row.querySelector('.browse-run').getBoundingClientRect().height, alpha: document.querySelector('[data-row="alpha:popular"] .browse-run').getBoundingClientRect().height };
  });
  assert.deepEqual(failed, { line: 'Can’t reach this source right now.', button: 'Try again', height: failed.alpha, alpha: failed.alpha }, 'one line, Try again, the row as tall as the others');
  await page.evaluate(() => globalThis.__standIn.fail.delete('beta:list:popular'));
  await page.click('[data-row="beta:popular"] .browse-failure button');
  await until(page, () => document.querySelectorAll('[data-row="beta:popular"] a.browse-card').length === 20, null, { what: 'the row read again' });
  await go(page, '/browse?source=nowhere&item=x');
  await until(page, () => !!document.querySelector('.browse-item .browse-failure'), null, { what: 'the missing item' });
  assert.deepEqual(await page.$eval('.browse-item .browse-failure', (f) => [f.textContent, f.querySelectorAll('button').length]), ['Not found.', 0]);
});

test('covers: asked for only for cards on or near the screen, kept when the view is left and come back to', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const MORE = ['delta', 'epsilon', 'zeta'].map((id) => ({ id, name: id, lists: { popular: { total: 20, part: 20 } }, search: false }));
  const page = await open(t, '/browse', { sources: [ALPHA, BETA, ...MORE] });
  await cardsShown(page, 20 * 4);
  await sleep(800);
  assert.deepEqual(await requests(page, 'zeta/list'), [], 'the fifth row, far below, not asked for yet');
  const covers = async () => {
    const asked = await requests(page, '/cover/');
    return Object.fromEntries(['alpha-popular', 'beta', 'delta', 'epsilon', 'zeta'].map((k) => [k, asked.filter((u) => u.includes(`/cover/${k}`)).length]));
  };
  const first = await covers();
  // 1280 wide: seven cards a row show, half the row's width more is near; the rows below the window's bottom
  // by 400px or less are near, the fifth is not.
  assert.ok(first['alpha-popular'] >= 7 && first['alpha-popular'] < 14, `the first row's: those on and near the screen (${first['alpha-popular']} of 20)`);
  assert.ok(first.epsilon > 0 && first.zeta === 0, `a row near the screen, none for one far below it (${JSON.stringify(first)})`);
  assert.equal(await page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/cover/')).length), new Set(await requests(page, '/cover/')).size, 'each asked for once');
  await page.$eval('[data-row="alpha:popular"] .browse-run', (r) => r.scrollTo(r.scrollWidth, 0));
  await until(page, () => globalThis.__standIn.requests.filter((u) => u.includes('/cover/alpha-popular')).length === 20, null, { what: 'the row\'s end' });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await until(page, () => globalThis.__standIn.requests.filter((u) => u.includes('/cover/zeta')).length > 0, null, { what: 'the last row\'s' });
  await until(page, () => document.querySelectorAll('a.browse-card img.card-thumb').length === new Set(globalThis.__standIn.requests.filter((u) => u.includes('/cover/'))).size, null, { what: 'the covers shown' });
  const asked = await page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/cover/')).length);
  await page.click('[data-row="beta:popular"] a.browse-card');
  await until(page, () => !!document.querySelector('.browse-cover img.card-thumb'), null, { what: 'the item\'s cover' });
  await page.goBack();
  await until(page, () => document.querySelectorAll('.browse-row').length === 5, null, { what: 'Back' });
  // Back: the cards that showed a cover show it in the first frame they are drawn in, asking nothing.
  const blank = await page.evaluate(() => [...document.querySelectorAll('[data-row="beta:popular"] a.browse-card')].slice(0, 7).filter((c) => !c.querySelector('img.card-thumb')).length);
  assert.equal(blank, 0, 'covers at once');
  await sleep(800);
  assert.equal(await page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/cover/')).length), asked, 'no cover asked for again, the item\'s included');
});

test('covers come with nothing moving, each shown as it stays (a landscape one with its glow in its first frame)', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const WIDE = { id: 'wide', name: 'Wide', lists: { wide: { total: 6, part: 6 } }, search: false };
  const page = await openPage(browser, origin, { browse: STAND_IN });
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await standIn(page, { sources: [WIDE, BETA] });
  await page.setViewport({ width: 1280, height: 900 });
  // Every frame from the first: the cards' boxes, and any wide cover shown without its glow; the layout shifts.
  await page.evaluateOnNewDocument(() => {
    window.__frames = { boxes: new Set(), bare: 0, shifts: 0 };
    new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__frames.shifts += e.value; }).observe({ type: 'layout-shift', buffered: true });
    const tick = () => {
      const cards = [...document.querySelectorAll('a.browse-card')];
      if (cards.length === 26) window.__frames.boxes.add(cards.map((c) => { const r = c.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].join(); }).join('|'));
      for (const c of document.querySelectorAll('[data-row="wide:wide"] a.browse-card')) if (c.querySelector('img.card-thumb') && !c.querySelector('img.card-thumb-glow')) window.__frames.bare++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(`${origin}/browse`, { waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('[data-row="wide:wide"] img.card-thumb').length === 6, null, { what: 'the wide covers' });
  await sleep(500);
  await until(page, () => document.querySelectorAll('a.browse-card img.card-thumb').length === new Set(globalThis.__standIn.requests.filter((u) => u.includes('/cover/'))).size, null, { what: 'every cover asked for' });
  const frames = await page.evaluate(() => ({ boxes: window.__frames.boxes.size, bare: window.__frames.bare, shifts: window.__frames.shifts,
    landscape: [...document.querySelectorAll('[data-row="wide:wide"] img.card-thumb')].every((i) => i.classList.contains('landscape')) }));
  assert.deepEqual(frames, { boxes: 1, bare: 0, shifts: 0, landscape: true }, 'one set of boxes in every frame, no wide cover without its glow, no layout shift');
});

test('the layout checklist on the page: phone widths, nothing darker under the pointer, no eased transform, a resize final in the next frame', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const views = [['/browse', 40], ['/browse?q=cat', 9], ['/browse?source=alpha&list=popular', 20], ['/browse?source=alpha&item=alpha-popular-0', 0]];
  for (const width of [390, 320]) {
    for (const [path, cards] of views) {
      const page = await open(t, path, SPEC, { width, height: 844, hasTouch: true, isMobile: true });
      await until(page, (cards) => document.querySelectorAll('a.browse-card').length >= cards && (cards || document.querySelectorAll('.browse-item li').length === 6), cards, { what: path });
      const phone = await page.evaluate(() => {
        const small = [...document.querySelectorAll('main :is(a[data-slot="button"], button, select)')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.width < 40 || r.height < 40); }).map((b) => b.id || b.className);
        const past = [...document.querySelectorAll('main *')].filter((e) => !e.closest('.browse-run') && e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => e.className);
        return { inner: innerWidth, wide: document.documentElement.scrollWidth - innerWidth, small, past };
      });
      assert.deepEqual(phone, { inner: width, wide: 0, small: [], past: [] }, `${path} at ${width}: no sideways scroll, every button a finger's size`);
      if (path === '/browse') {
        const cols = await page.$$eval('.browse-run-cell', (cs) => cs.slice(0, 2).map((c) => c.getBoundingClientRect().width));
        assert.deepEqual(cols, [128, 128], 'a phone\'s cards');
      }
      if (path.includes('list')) assert.equal(await page.$$eval('.browse-grid-cell', (cs) => new Set(cs.slice(0, 4).map((c) => Math.round(c.getBoundingClientRect().left))).size), 2, 'two columns');
    }
  }
  for (const [path, cards] of views) {
    const page = await open(t, path);
    await until(page, (cards) => document.querySelectorAll('a.browse-card img.card-thumb').length >= Math.min(cards, 7) && (cards || !!document.querySelector('.browse-cover img')), cards, { what: path });
    await page.mouse.move(2, 2);
    await page.setViewport({ width: 700, height: 900 });
    assert.deepEqual(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(document.getAnimations().map((a) => a.effect?.target?.className))))), [], `${path}: nothing moving after a resize`);
    await page.setViewport({ width: 1280, height: 900 });
    const { changes } = await hoverChanges(page);
    assert.deepEqual(changes.filter((c) => c.darker).map((c) => `${c.element}: ${c.what} ${c.from} → ${c.to}`), [], `${path}: nothing darker under the pointer`);
    assert.deepEqual(await easedTransforms(page), [], `${path}: no transform eased`);
  }
});
