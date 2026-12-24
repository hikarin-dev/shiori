// browse-front.browser.mjs — the Browse page holding many sources (stand-in-sources.mjs, run by the app's own engine):
// opening it asks only for the lists of the rows on or near the first screen, a row scrolled to asks once, and nothing
// moves as a row's cards come in its stand-ins' place; a long list's row shows a bounded run and See all, its grid shows
// it in steps asking nothing more; a search asks each source once and, left, shows none of its late answers; a pasted
// address a source reads opens its item, anything else is searched; nothing offers or implies a sign-in, and what wants
// one says the generic line. And the layout checklist on the front with many rows: phone widths, hover, eased
// transforms, a resize.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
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

// Thirteen sources, thirteen rows (the third has two lists, its first shown), as many as the app has built in: most
// lists come whole (one answer, no cursor), some of them long; the first pages by a cursor; the tenth's titles take two
// lines. Each searches.
const LETTERS = 'abcdefghijklm';
const MANY = [...LETTERS].map((l, i) => ({
  id: `s${l}`, name: i === 9 ? 'Source J, whose works have long titles' : `Source ${l.toUpperCase()}`,
  lists: i === 0 ? { popular: { total: 45, part: 20 } } : i === 2 ? { latest: { total: 12, part: 12 }, ongoing: { total: 250, part: 250 } }
    : { ongoing: { total: [20, 21, 150][i % 3], part: 250 } },
  search: { cat: 2 },
}));
const ROWS = MANY.map((s) => `${s.id}:${Object.keys(s.lists)[0]}`);

async function open(t, path, spec = { sources: MANY }, viewport = { width: 1280, height: 900 }) {
  const page = await openPage(browser, origin, { browse: STAND_IN });
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await standIn(page, spec);
  await page.setViewport(viewport);
  // From the first frame: the layout shifts, and where each row stood in the document each time it was seen.
  await page.evaluateOnNewDocument(() => {
    window.__seen = { shifts: 0, tops: {} };
    new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__seen.shifts += e.value; }).observe({ type: 'layout-shift', buffered: true });
    const tick = () => {
      for (const r of document.querySelectorAll('.browse-row[data-row]')) {
        const top = Math.round((r.getBoundingClientRect().top + scrollY) * 100) / 100;
        (window.__seen.tops[r.dataset.row] ??= new Set()).add(top);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
// The list requests made so far, by row ("<id>:<kind>": how many).
const listAsks = (page) => page.evaluate(() => {
  const out = {};
  for (const u of globalThis.__standIn.requests) {
    const m = u.match(/^standin:\/\/x\/([^/]+)\/list\/([^?]+)/);
    if (m) out[`${m[1]}:${m[2]}`] = (out[`${m[1]}:${m[2]}`] || 0) + 1;
  }
  return out;
});
const rows = (page) => page.$$eval('.browse-row', (rs) => rs.map((r) => {
  const box = r.querySelector('[data-slot="select-trigger"]'), pick = box && (box.querySelector('.truncate') ?? box).textContent;
  return `${r.querySelector('.browse-row-title').textContent}${pick ? ` [${pick}]` : ''}${r.querySelector('.browse-see-all') ? ' >' : ''}: ${r.querySelectorAll('a.browse-card').length}`;
}));
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);
async function submit(page, text) {
  await page.$eval('#browseSearch', (i) => { i.focus(); getSelection().selectAllChildren(i); });
  await page.keyboard.press('Backspace');
  if (text) await page.type('#browseSearch', text);
  await page.keyboard.press('Enter');
}

test('opening Browse asks only for the rows near the first screen; a row scrolled to asks once; nothing moves as rows come', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await until(page, () => document.querySelectorAll('.browse-row').length === 13 && document.querySelectorAll('.browse-row a.browse-card').length >= 20, null, { what: 'the first rows' });
  await sleep(800);
  // The rows whose top is within 400px below the window's bottom: those asked for, and only those, once each.
  const near = await page.$$eval('.browse-row', (rs) => rs.filter((r) => r.getBoundingClientRect().top < innerHeight + 400).map((r) => r.dataset.row));
  assert.ok(near.length >= 3 && near.length <= 5, `a few rows near the first screen (${near})`);
  assert.deepEqual(await listAsks(page), Object.fromEntries(near.map((r) => [r, 1])), 'only those rows\' lists asked for, each once');
  const placeholders = await page.$$eval('.browse-row', (rs) => rs.filter((r) => r.querySelector('.browse-placeholder')).length);
  assert.equal(placeholders, 13 - near.length, 'the others quiet stand-ins');
  // Down the page a step at a time: each row asks once as it comes near, and stays loaded.
  for (let y = 0; y <= 6000; y += 300) { await page.evaluate((y) => window.scrollTo(0, y), y); await sleep(120); }
  await until(page, () => !document.querySelector('.browse-placeholder'), null, { what: 'every row' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(300);
  assert.deepEqual(await listAsks(page), Object.fromEntries(ROWS.map((r) => [r, 1])), 'every row asked for once');
  const seen = await page.evaluate(() => ({ shifts: window.__seen.shifts, moved: Object.entries(window.__seen.tops).filter(([, tops]) => tops.size > 1).map(([row, tops]) => `${row}: ${[...tops]}`) }));
  assert.deepEqual(seen, { shifts: 0, moved: [] }, 'no layout shift; every row where it first stood in every frame');
});

test('a row shows at most twenty cards, See all where the list has more; a whole list\'s grid shows it in steps, asking nothing more', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  for (let y = 0; y <= 6000; y += 300) { await page.evaluate((y) => window.scrollTo(0, y), y); await sleep(100); }
  await until(page, () => !document.querySelector('.browse-placeholder'), null, { what: 'every row' });
  const shown = await rows(page);
  assert.deepEqual(shown.slice(0, 7), [
    'Source A · Popular >: 20',     // more by a cursor
    'Source B · Ongoing >: 20',     // 21, whole
    'Source C [Latest]: 12',
    'Source D · Ongoing: 20',       // 20, whole: nothing more
    'Source E · Ongoing >: 20',
    'Source F · Ongoing >: 20',
    'Source G · Ongoing: 20',
  ]);
  await page.evaluate(() => window.scrollTo(0, 0));
  // Its other list chosen: 250, whole.
  await page.click('[data-row="sc:latest"] [data-slot="select-trigger"]');
  await page.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  await sleep(300);
  await (await page.$$('[data-slot="select-list"] [data-slot="select-option"]'))[1].click();
  await until(page, () => !!document.querySelector('[data-row="sc:ongoing"] .browse-see-all'), null, { what: 'the other list' });
  assert.deepEqual((await rows(page))[2], 'Source C [Ongoing] >: 20');
  await page.evaluate(() => localStorage.removeItem('shiori-browse-lists'));   // (the browser's other pages share it)
  await page.click('[data-row="sc:ongoing"] .browse-see-all');
  await until(page, () => location.search === '?source=sc&list=ongoing' && document.querySelectorAll('.browse-grid .browse-card[data-ref]').length > 0, null, { what: 'the grid' });
  await sleep(500);
  const count = () => page.evaluate(() => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length);
  assert.equal(await count(), 60, 'the first step, not the whole list');
  const steps = [60];
  for (let i = 0; i < 12 && (await count()) < 250; i++) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await until(page, (n) => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length > n, await count(), { what: 'the next step' });
    steps.push(await count());
  }
  assert.deepEqual(steps, [60, 120, 180, 240, 250]);
  for (let i = 0; i < 3; i++) { await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await sleep(200); }
  assert.equal(await page.$('.browse-more > *'), null, 'nothing left to wait for');
  assert.deepEqual((await listAsks(page))['sc:ongoing'], 1, 'the list asked for once, by its row');
});

test('a row\'s cards: the cover alone, rounded, with no frame; the title under it on the page\'s ground in two lines held, the stand-ins as tall; the whole a link, ringed for the keyboard', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  // Source A's titles take one line, J's two; J's list held, its stand-ins showing.
  const page = await open(t, '/browse', { sources: [MANY[0], MANY[9]], holds: ['sj:list:ongoing'] });
  await until(page, () => document.querySelectorAll('[data-row="sa:popular"] a.browse-card img.card-thumb[src]').length >= 5, null, { what: 'A\'s cards' });
  const look = (row) => page.$eval(`[data-row="${row}"] .browse-run-cell:first-child > *`, (card) => {
    const cover = card.querySelector('.card-thumb-wrap'), title = card.querySelector('.card-title'), s = getComputedStyle(card), c = getComputedStyle(cover);
    const b = card.getBoundingClientRect(), cb = cover.getBoundingClientRect(), tb = title.getBoundingClientRect();
    return { frame: [s.borderTopWidth, s.backgroundColor], radius: c.borderTopLeftRadius === c.borderBottomRightRadius && c.borderBottomLeftRadius === c.borderTopLeftRadius && parseFloat(c.borderTopLeftRadius) > 0,
      under: tb.top >= cb.bottom && tb.left === cb.left, height: b.height, cover: cb.height, title: tb.height, lines: (() => { const r = document.createRange(); r.selectNodeContents(title); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; })() };
  });
  const stand = await look('sj:ongoing');
  await page.evaluate(() => globalThis.__standIn.release('sj:list:ongoing'));
  await until(page, () => document.querySelectorAll('[data-row="sj:ongoing"] a.browse-card').length === 20, null, { what: 'J\'s cards' });
  const [a, j] = [await look('sa:popular'), await look('sj:ongoing')];
  for (const [name, card] of [['a stand-in', stand], ['one line', a], ['two lines', j]]) {
    assert.deepEqual([card.frame, card.radius, card.under], [['0px', 'rgba(0, 0, 0, 0)'], true, true], `${name}: no frame, the cover rounded, the title under it`);
    assert.deepEqual([card.height, card.cover, card.title], [stand.height, stand.cover, stand.title], `${name}: as tall as the stand-in, the title's two lines held`);
  }
  assert.deepEqual([a.lines, j.lines >= 2], [1, true], 'one title of a line, one of more (cut to two)');
  // The whole card is the link; a key after a click rings nothing, Tab rings the card.
  assert.equal(await page.$eval('[data-row="sa:popular"] .browse-run-cell:first-child > *', (c) => c.localName === 'a' && !!c.querySelector('.card-thumb-wrap') && !!c.querySelector('.card-title')), true);
  await page.focus('[data-row="sa:popular"] .browse-run-cell:first-child a.browse-card');
  await page.keyboard.press('Tab');
  await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
  assert.deepEqual(await page.evaluate(() => { const a = document.activeElement; return [a.matches('a.browse-tile:focus-visible'), getComputedStyle(a).outlineStyle]; }), [true, 'solid'], 'the keyboard\'s ring');
});

test('a row is dragged sideways by the mouse, following it in every frame; the click it ends in opens nothing; a press that stays opens the card', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  const RUN = '.browse-row[data-row="sa:popular"] .browse-run';
  await until(page, (sel) => document.querySelectorAll(`${sel} a.browse-card`).length === 20, RUN, { what: 'the first row' });
  const at = await page.$eval(`${RUN} .browse-run-cell:nth-child(3) .card-title`, (el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  const left0 = await page.$eval(RUN, (el) => el.scrollLeft);
  assert.equal(left0, 0);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  // Below the threshold nothing moves; past it the run follows the pointer exactly, each step.
  await page.mouse.move(at.x - 3, at.y);
  assert.deepEqual(await page.$eval(RUN, (el) => [el.scrollLeft, el.classList.contains('dragging')]), [0, false]);
  const seen = [];
  for (let dx = 20; dx <= 400; dx += 20) {
    await page.mouse.move(at.x - dx, at.y + (dx % 40 ? 6 : -6));
    seen.push([dx, await page.$eval(RUN, (el) => el.scrollLeft)]);
  }
  assert.deepEqual(seen, seen.map(([dx]) => [dx, dx]), 'the run follows the pointer');
  assert.equal(await page.$eval(RUN, (el) => getComputedStyle(el.querySelector('.card-title')).cursor), 'grabbing');
  await page.mouse.move(at.x - 300, at.y);
  assert.equal(await page.$eval(RUN, (el) => el.scrollLeft), 300, 'and back');
  await page.mouse.up();
  await sleep(300);
  assert.deepEqual(await page.evaluate((sel) => [location.search, document.querySelector(sel).classList.contains('dragging'), getSelection().toString()], RUN),
    ['', false, ''], 'no card opened, nothing selected');
  assert.equal(await page.$eval(RUN, (el) => el.scrollLeft), 300, 'it stays where it was left');
  // Past its start it stops there (and the page does not go Back).
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 600, at.y, { steps: 6 });
  await page.mouse.up();
  assert.deepEqual(await page.evaluate((sel) => [document.querySelector(sel).scrollLeft, location.pathname, location.search], RUN), [0, '/browse', '']);
  // A press that stays where it was opens the card as before.
  const ref = await page.$eval(`${RUN} .browse-run-cell:nth-child(3) a.browse-card`, (a) => a.dataset.ref);
  await page.mouse.click(at.x, at.y);
  await until(page, (ref) => new URLSearchParams(location.search).get('item') === ref, ref, { what: 'the card opened' });
});

// The colours the window shows in `clip` (window coordinates, at scale 1), by how many pixels each.
async function colours(page, clip) {
  const png = await page.screenshot({ encoding: 'base64', captureBeyondViewport: false });
  return page.evaluate(async (png, { x, y, width, height }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(x, y, width, height).data, out = {};
    for (let i = 0; i < d.length; i += 4) { const c = `${d[i]},${d[i + 1]},${d[i + 2]}`; out[c] = (out[c] || 0) + 1; }
    return out;
  }, png, clip);
}

test("a row's bar shows only while the pointer is over that row or drags it, its room kept: the browser's bars and the drawn ones", async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  // (Scrollbars as a window shows them: puppeteer hides them in headless by default.)
  const shown = await puppeteer.launch({ executablePath: chromePath(), headless: true, ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--force-device-scale-factor=1'] });
  t.after(() => shown.close());
  for (const drawn of [false, true]) {
    const page = await openPage(shown, origin, { browse: STAND_IN });
    await standIn(page, { sources: MANY.slice(0, 2) });
    await page.setViewport({ width: 1280, height: 900 });
    await page.evaluateOnNewDocument((drawn) => { if (drawn) localStorage.setItem('shiori:customScrollbar', 'true'); else localStorage.removeItem('shiori:customScrollbar'); }, drawn);
    await page.goto(`${origin}/browse`, { waitUntil: 'load' });
    const RUNS = ['.browse-row[data-row="sa:popular"] .browse-run', '.browse-row[data-row="sb:ongoing"] .browse-run'];
    await until(page, (runs) => runs.every((r) => document.querySelectorAll(`${r} a.browse-card`).length >= 20), RUNS, { what: 'two rows' });
    if (drawn) await until(page, () => document.documentElement.classList.contains('custom-scrollbars'), null, { what: 'the drawn scrollbars on' });
    // Each run's bar: the strip under its cards, from its start (where the thumb is, at rest) for 200px.
    const geometry = () => page.$$eval(RUNS.join(','), (runs) => runs.map((el) => {
      const b = el.getBoundingClientRect();
      return { bar: { x: Math.round(b.left), y: Math.round(b.top + el.clientHeight), width: 200, height: Math.round(el.offsetHeight - el.clientHeight) }, top: b.top, height: b.height, clientHeight: el.clientHeight };
    }));
    const before = await geometry();
    for (const g of before) assert.ok(g.bar.height >= 10, `the bar keeps its room (${drawn ? 'drawn' : 'native'})`);
    const thumbs = async () => { const out = []; for (const g of before) out.push(Object.keys(await colours(page, g.bar)).length > 1); return out; };
    const mode = drawn ? 'drawn' : 'native';
    await page.mouse.move(640, 880);
    assert.deepEqual(await thumbs(), [false, false], `${mode}: no bar at rest`);
    const card = await page.$eval(`${RUNS[0]} .browse-run-cell:nth-child(2)`, (el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + 40 }; });
    await page.mouse.move(card.x, card.y);
    assert.deepEqual(await thumbs(), [true, false], `${mode}: the hovered row's bar alone`);
    assert.deepEqual(await geometry(), before, `${mode}: nothing moved`);
    // Dragged out of the row, its bar stays while the drag lasts.
    await page.mouse.down();
    await page.mouse.move(card.x - 100, card.y + 400, { steps: 5 });
    assert.deepEqual(await thumbs(), [true, false], `${mode}: shown while dragged`);
    await page.mouse.up();
    await page.mouse.move(640, 880);
    assert.deepEqual(await thumbs(), [false, false], `${mode}: gone again`);
    assert.deepEqual(page.problems, []);
    await page.close();
  }
});

// Shortcuts to every source at the front's top (the owner, 2026-12-24): reached without scrolling down the rows.
test('the front\'s shortcuts: every source\'s icon over its name, centred, above the rows; a press opens its list with no load; one source alone has none', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  for (const width of [1280, 390, 320]) {
    const page = await open(t, '/browse', { sources: MANY }, { width, height: 900 });
    await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length >= 20, null, { what: 'the front' });
    const got = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect(), mid = (el) => (box(el).left + box(el).right) / 2;
      const all = [...document.querySelectorAll('.browse-shortcut')], bar = box(document.querySelector('.browse-shortcuts')), row = box(document.querySelector('.browse-row'));
      const parts = all.map((a) => ({ a: box(a), at: mid(a), icon: box(a.firstElementChild), name: box(a.lastElementChild), iconAt: mid(a.firstElementChild), nameAt: mid(a.lastElementChild) }));
      return {
        names: all.map((a) => a.textContent),
        icons: [...new Set(parts.map((p) => `${p.icon.width}x${p.icon.height}`))],
        off: parts.filter((p) => Math.abs(p.at - p.iconAt) > 0.5 || Math.abs(p.at - p.nameAt) > 0.5 || p.name.top < p.icon.bottom).length,
        past: parts.filter((p) => p.name.right > p.a.right + 0.5 || p.a.right > bar.right + 0.5).length,
        lines: Math.max(...all.map((a) => Math.round(box(a.lastElementChild).height / parseFloat(getComputedStyle(a).lineHeight)))),
        above: bar.bottom <= row.top, aligned: bar.left === row.left, small: parts.filter((p) => p.a.height < 44).length,
      };
    });
    assert.deepEqual(got, { names: MANY.map((s) => s.name), icons: ['32x32'], off: 0, past: 0, lines: 2, above: true, aligned: true, small: 0 }, `at ${width}`);
    assert.equal(await page.evaluate(() => window.__seen.shifts), 0, `at ${width}: nothing moved`);
  }
  const page = await open(t, '/browse');
  await until(page, () => document.querySelectorAll('.browse-shortcut').length === 13, null, { what: 'the shortcuts' });
  await page.evaluate(() => { window.__same = true; });
  await (await page.$$('.browse-shortcut'))[11].click();
  await until(page, () => location.search === '?source=sl&list=ongoing' && !!document.querySelector('.browse-grid .browse-card:not(.browse-placeholder)'), null, { what: 'the twelfth source\'s list' });
  assert.equal(await page.evaluate(() => window.__same), true, 'with no load');
  const alone = await open(t, '/browse', { sources: MANY.slice(0, 1) });
  await until(alone, () => !!document.querySelector('.browse-row a.browse-card'), null, { what: 'its row' });
  assert.equal(await alone.$('.browse-shortcuts'), null);
});

test('a search asks each source once, its rows as they answer; a search left shows none of its late answers', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse', { sources: MANY, holds: ['sa:search'] });
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length >= 20, null, { what: 'the front' });
  await submit(page, 'cat');
  await until(page, () => document.querySelectorAll('[data-searched] .browse-row').length === 12, null, { what: 'twelve answers' });
  await sleep(300);
  const searches = () => page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/search/')));
  const asked = await searches();
  assert.deepEqual(asked.toSorted(), MANY.map((s) => `standin://x/${s.id}/search/cat`).toSorted(), 'each source asked once');
  assert.ok(await page.$('[data-searched] [data-slot="spinner"]'), 'one still to answer');
  // Another search while the first source's answer is still out: its late answer is not shown.
  await submit(page, 'dog');
  await until(page, () => location.search === '?q=dog', null, { what: 'the second search' });
  await page.evaluate(() => globalThis.__standIn.release('sa:search'));
  await until(page, () => !!document.getElementById('browseNone'), null, { what: 'the second search\'s end' });
  await sleep(300);
  assert.deepEqual(await rows(page), [], 'no row of the search left');
  assert.equal((await searches()).filter((u) => u.endsWith('/cat')).length, 13, 'the first search asked no one again');
});

test('a pasted address a source reads opens its item, asking nothing of the search; text and an address no source reads are searched', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length >= 20, null, { what: 'the front' });
  await submit(page, '  https://example.com/sc/sc-ongoing-7 ');
  await until(page, () => document.querySelector('.browse-item h1')?.textContent === 'sc-ongoing-7' && document.querySelectorAll('.browse-item li').length === 5, null, { what: 'the item' });
  assert.equal(await page.evaluate(() => location.search), '?source=sc&item=sc-ongoing-7');
  assert.deepEqual(await page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/search/'))), [], 'nothing searched');
  await page.goBack();
  await until(page, () => location.search === '' && !!document.getElementById('browseSearch'), null, { what: 'the front' });
  await submit(page, 'https://example.org/sc/sc-ongoing-7');
  await until(page, () => location.search === `?q=${encodeURIComponent('https://example.org/sc/sc-ongoing-7')}` && !!document.getElementById('browseNone'), null, { what: 'an address searched' });
  await submit(page, 'cat');
  await until(page, () => location.search === '?q=cat' && document.querySelectorAll('[data-searched] .browse-row').length === 13, null, { what: 'text searched' });
});

test('nothing offers or implies a sign-in; an item or a chapter that wants one says the generic line, with nothing to press', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const spec = { sources: MANY, fail: ['sa:item', 'sb:pages'], codes: { 'sa:item': 'sign-in', 'sb:pages': 'sign-in' } };
  const page = await open(t, '/browse', spec);
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length >= 20, null, { what: 'the front' });
  const mentions = () => page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => /sign|log ?in/i.test([e.textContent, e.getAttribute('aria-label'), e.dataset.tip].join(' ')) && !e.closest('.browse-failure') && !e.querySelector('.browse-failure')).map((e) => e.className));
  assert.deepEqual(await mentions(), [], 'the front');
  await go(page, '/browse?source=sa&item=sa-popular-0');
  await until(page, () => !!document.querySelector('.browse-item .browse-failure'), null, { what: 'the item\'s line' });
  assert.deepEqual(await page.$eval('.browse-item .browse-failure', (f) => [f.textContent, f.querySelectorAll('button, a').length]), ['Sign-in required.', 0]);
  assert.deepEqual(await mentions(), [], 'the item');
  await go(page, '/browse?source=sb&item=sb-ongoing-0');
  await until(page, () => document.querySelectorAll('.browse-item li').length === 5, null, { what: 'the other item' });
  await page.click('.browse-item li:first-child .browse-chapter');
  await until(page, () => !!document.querySelector('.browse-item li:first-child .browse-failure'), null, { what: 'the chapter\'s line' });
  assert.equal(await page.$eval('.browse-item li:first-child .browse-failure', (f) => f.textContent), 'Sign-in required.');
  assert.deepEqual(await mentions(), [], 'the chapter');
  assert.equal(await page.evaluate(() => location.pathname), '/browse', 'the reader not opened');
});

test('the layout checklist on the front with many rows: phone widths, nothing darker under the pointer, no eased transform, a resize final in the next frame', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  for (const width of [390, 320]) {
    const page = await open(t, '/browse', { sources: MANY }, { width, height: 844, hasTouch: true, isMobile: true });
    await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length >= 20, null, { what: 'the front' });
    for (let y = 0; y <= 8000; y += 400) { await page.evaluate((y) => window.scrollTo(0, y), y); await sleep(80); }
    await until(page, () => !document.querySelector('.browse-placeholder'), null, { what: 'every row' });
    const phone = await page.evaluate(() => {
      const small = [...document.querySelectorAll('main :is(a[data-slot="button"], button, select)')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.width < 40 || r.height < 40); }).map((b) => b.id || b.className);
      // (A row's heading clips what doesn't fit, ending in an ellipsis.)
      const past = [...document.querySelectorAll('main *')].filter((e) => !e.closest('.browse-run') && !e.parentElement.closest('.browse-row-title') && e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => e.className);
      return { inner: innerWidth, wide: document.documentElement.scrollWidth - innerWidth, small, past, cells: [...new Set([...document.querySelectorAll('.browse-run-cell')].map((c) => c.getBoundingClientRect().width))] };
    });
    assert.deepEqual(phone, { inner: width, wide: 0, small: [], past: [], cells: [128] }, `${width}: no sideways scroll, every button a finger's size, a phone's cards`);
    const seen = await page.evaluate(() => ({ shifts: window.__seen.shifts, moved: Object.entries(window.__seen.tops).filter(([, tops]) => tops.size > 1).map(([row]) => row) }));
    assert.deepEqual(seen, { shifts: 0, moved: [] }, `${width}: nothing moved as the rows came`);
  }
  const page = await open(t, '/browse');
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card img.card-thumb').length >= 7, null, { what: 'covers' });
  await page.mouse.move(2, 2);
  await page.setViewport({ width: 700, height: 900 });
  assert.deepEqual(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(document.getAnimations().map((a) => a.effect?.target?.className))))), [], 'nothing moving after a resize');
  await page.setViewport({ width: 1280, height: 900 });
  const { changes } = await hoverChanges(page);
  assert.deepEqual(changes.filter((c) => c.darker).map((c) => `${c.element}: ${c.what} ${c.from} → ${c.to}`), [], 'nothing darker under the pointer');
  assert.deepEqual(await easedTransforms(page), [], 'no transform eased');
});
