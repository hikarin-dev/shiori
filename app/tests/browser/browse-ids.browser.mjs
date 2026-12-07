// browse-ids.browser.mjs — the id shown for something of a source, over made-up sources (stand-in-sources.mjs): a
// grid's card has the library card's id line (the source's icon, then the item's short id: its source's own reading
// of its ref, the ref itself where the source reads none), drawn as a library card of the same source draws it; a
// front row's tile has none; a stand-in card keeps the line's room. A grid's card is pressed as a library card is: its
// cover opens the item, its source (its icon and its id) is one link to the item's page at its source (none in Safe
// Mode, nor where the source gives none), the rest of it nothing. A gallery kept from a source that reads short ids
// shows its short one wherever its id is shown (its library card, its job on Tasks, its row on its series' overview),
// the ref it is kept by unchanged.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

// (Gamma reads a short id from a ref: its length, then its last three characters. Alpha reads none.)
const SPEC = { sources: [
  { id: 'gamma', name: 'Gamma', icon: true, shortId: true, lists: { popular: { total: 6, part: 6 } }, search: false, details: true, chapters: 3, pages: 2 },
  { id: 'alpha', name: 'Alpha', lists: { popular: { total: 4, part: 4 } }, search: false },
] };

// A page over the stand-in sources at `path`, in a browser context of its own (its own library).
async function open(t, path, { holds = [], viewport = { width: 1280, height: 900 } } = {}) {
  const ctx = await browser.createBrowserContext();
  t.after(() => ctx.close().catch(() => {}));
  const page = await openPage(ctx, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, { ...SPEC, holds });
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
// A change of route as a link in the app makes it (no load).
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);
// `fn` (here, not in the page) until it answers.
async function poll(fn, what) {
  let last;
  for (let i = 0; i < 300; i++) { last = await fn(); if (last) return last; await new Promise((r) => setTimeout(r, 50)); }
  assert.fail(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
// A card's id line under `card`: its words, and how it is drawn (where its id starts and how tall the line is within
// the card's body, the id's type, the icon's box).
const idLine = (page, card) => page.$eval(card, (c) => {
  const row = c.querySelector('.card-id-row'), id = row.querySelector('.card-id'), icon = row.querySelector('.card-btn-open, .browse-source-icon'), body = c.querySelector('.card-body');
  const r = row.getBoundingClientRect(), i = id.getBoundingClientRect(), b = body.getBoundingClientRect(), k = icon?.getBoundingClientRect(), s = getComputedStyle(id);
  const near = (n) => Math.round(n * 10) / 10;
  return { text: id.textContent, first: body.firstElementChild === row,
    drawn: { rowTop: near(r.top - b.top), rowHeight: near(r.height), idLeft: near(i.left - b.left), idMiddle: near((i.top + i.bottom) / 2 - r.top), font: [s.fontSize, s.fontWeight, s.color, s.fontFamily].join(' '),
      icon: k ? [near(k.width), near(k.height), near((k.top + k.bottom) / 2 - r.top)] : null } };
}, card);

test('a grid\'s card has the library card\'s id line: the source\'s icon and the item\'s short id, its ref where the source reads none, drawn as a library card of that source; a tile has none; a stand-in keeps its room', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/tasks');
  // A gallery of Gamma's in the library, kept by its ref.
  const gid = await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const gid = await api.galleries.resolveSource('gamma-popular-2#1', 'gamma');
    await api.meta.put({ galleryId: gid, source: 'gamma', sourceId: 'gamma-popular-2#1', title: { english: 'Kept chapter', japanese: '', pretty: '' }, numPages: 1 });
    const c = new OffscreenCanvas(60, 86);
    c.getContext('2d').fillRect(0, 0, 60, 86);
    await api.pages.put(gid, 1, await c.convertToBlob({ type: 'image/png' }));
    return gid;
  });
  await go(page, '/library');
  const card = `#grid > .card:has(.card-btn-open[data-id="${gid}"])`;
  await until(page, (c) => document.querySelector(`${c} .card-btn-open img`)?.naturalWidth, card, { what: 'the library\'s card, its icon' });
  await page.evaluate(() => document.fonts.ready);
  const library = await idLine(page, card);
  assert.equal(library.text, '172#1', 'the library card: its short id, not its ref');
  assert.equal(await page.evaluate(async (gid) => (await (await import('/app/js/api.js')).meta.get(gid)).sourceId, gid), 'gamma-popular-2#1', 'kept by its ref, as it was');
  // Gamma's grid: each card's line, as the library card's.
  await go(page, '/browse?source=gamma&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid > .browse-card[data-ref] .card-id').length === 6 && document.querySelector('.browse-grid .card-id-row .browse-source-icon img')?.naturalWidth, null, { what: 'Gamma\'s cards' });
  assert.deepEqual(await page.$$eval('.browse-grid > .browse-card[data-ref] .card-id', (ids) => ids.map((i) => i.textContent)), ['15r-0', '15r-1', '15r-2', '15r-3', '15r-4', '15r-5']);
  const browse = await idLine(page, '.browse-grid > .browse-card[data-ref]');
  assert.deepEqual([browse.first, browse.drawn], [true, library.drawn], 'the line first in the card\'s body, drawn as the library card\'s');
  // A source that reads no short id: the ref, as it is.
  await go(page, '/browse?source=alpha&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid > .browse-card[data-ref] .card-id').length === 4, null, { what: 'Alpha\'s cards' });
  assert.deepEqual(await page.$$eval('.browse-grid > .browse-card[data-ref] .card-id', (ids) => ids.map((i) => i.textContent)), ['alpha-popular-0', 'alpha-popular-1', 'alpha-popular-2', 'alpha-popular-3']);
  // The front's tiles: a cover and a title, no id.
  await go(page, '/browse');
  await until(page, () => document.querySelectorAll('.browse-run a.browse-card').length === 10, null, { what: 'the front' });
  assert.equal(await page.$$eval('.browse-run .card-id-row, .browse-run .card-id', (els) => els.length), 0);
  // A stand-in card (its list still to come) keeps the line's room: the card that comes is as tall to its title.
  const waiting = await open(t, '/browse?source=gamma&list=popular', { holds: ['gamma:list:popular'] });
  await until(waiting, () => !!document.querySelector('.browse-grid .browse-placeholder .card-id-row'), null, { what: 'the stand-ins' });
  const before = await waiting.$eval('.browse-grid .browse-placeholder', (c) => { const b = c.querySelector('.card-body').getBoundingClientRect(), r = c.querySelector('.card-id-row').getBoundingClientRect(); return [r.top - b.top, r.height]; });
  await waiting.evaluate(() => globalThis.__standIn.release('gamma:list:popular'));
  await until(waiting, () => document.querySelectorAll('.browse-grid > .browse-card[data-ref] .card-id').length === 6, null, { what: 'the cards' });
  const came = await waiting.$eval('.browse-grid > .browse-card[data-ref]', (c) => { const b = c.querySelector('.card-body').getBoundingClientRect(), r = c.querySelector('.card-id-row').getBoundingClientRect(); return [r.top - b.top, r.height]; });
  assert.deepEqual(before, came);
});

test('a grid card is pressed as a library card is: its cover opens the item; its source, its icon and its id, is one link to the item\'s page at its source, in a new tab (none in Safe Mode, nor where the source gives none); its title and the rest of its body open nothing', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const ctx = await browser.createBrowserContext();
  t.after(() => ctx.close().catch(() => {}));
  const page = await openPage(ctx, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  // (Alpha gives no page for its items here.)
  await standIn(page, { sources: SPEC.sources.map((s) => (s.id === 'alpha' ? { ...s, link: false } : s)) });
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${origin}/browse?source=gamma&list=popular`, { waitUntil: 'load' });
  const card = (n) => `.browse-grid > .browse-card[data-ref]:nth-child(${n + 1})`;
  // Each card's source, its icon and its id together, one link to its item's page at the source, opened in a new tab,
  // as the library card's id is.
  const links = () => page.$$eval('.browse-grid > .browse-card[data-ref] .card-id-row', (rows) => rows.map((r) => {
    const a = r.querySelector('a');
    return a && [a.href, a.target, a.rel, !!a.querySelector('.browse-source-icon') && !!a.querySelector('.card-id'), r.querySelectorAll('a').length];
  }));
  await until(page, () => document.querySelectorAll('.browse-grid > .browse-card[data-ref] .card-id-row a').length === 6, null, { what: 'Gamma\'s sources as links' });
  assert.deepEqual(await links(), Array.from({ length: 6 }, (_, i) => [`https://example.com/gamma/gamma-popular-${i}`, '_blank', 'noopener noreferrer', true, 1]));
  // The card itself is no link, as the library's isn't; its cover is, to the item's view.
  assert.deepEqual(await page.$eval(card(0), (c) => [c.matches('a'), c.querySelector('a.card-thumb-wrap')?.getAttribute('href')]), [false, 'browse?source=gamma&item=gamma-popular-0']);
  // Its title, its details' line and its body's ground pressed: nothing opens.
  const grid = page.url();
  await page.click(`${card(0)} .card-title`);
  await page.click(`${card(0)} .card-meta`);
  const ground = await page.$eval(`${card(0)} .card-body`, (b) => { const r = b.getBoundingClientRect(); return { x: r.right - 6, y: r.bottom - 4 }; });
  await page.mouse.click(ground.x, ground.y);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(page.url(), grid, 'the grid stays');
  // The cover pressed: the item's view.
  await page.click(`${card(3)} .card-thumb-wrap`);
  await until(page, () => location.search.includes('item=gamma-popular-3'), null, { what: 'the item' });
  await page.goBack();
  await until(page, () => document.querySelectorAll('.browse-grid > .browse-card[data-ref] .card-id-row a').length === 6, null, { what: 'the grid again' });
  // Safe Mode: no link (as the library's), nothing of the address in the page.
  await page.click('#safeBtn');
  await until(page, () => document.getElementById('safeBtn')?.getAttribute('aria-pressed') === 'true', null, { what: 'Safe Mode on' });
  assert.deepEqual(await links(), Array(6).fill(null));
  assert.equal(await page.$$eval('.browse-grid [href*="example.com"]', (els) => els.length), 0);
  await page.click('#safeBtn');
  await until(page, () => document.getElementById('safeBtn')?.getAttribute('aria-pressed') === 'false', null, { what: 'Safe Mode off' });
  await until(page, () => document.querySelectorAll('.browse-grid > .browse-card[data-ref] .card-id-row a').length === 6, null, { what: 'the links back' });
  // A source that gives no page for its items: no links.
  await go(page, '/browse?source=alpha&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid > .browse-card[data-ref] .card-id').length === 4, null, { what: 'Alpha\'s cards' });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(await links(), Array(4).fill(null));
});

// The top question's button named `label` pressed, and the choice dialog's card naming `text` picked.
const answer = (page, label) => until(page, (label) => {
  const b = [...(document.querySelector('[role="dialog"], [role="alertdialog"]')?.querySelectorAll('button') ?? [])].find((x) => x.textContent.trim() === label);
  return !!b && (b.click(), true);
}, label, { what: `the question's ${label}` });
const pick = (page, text) => until(page, (text) => {
  const card = [...document.querySelectorAll('[data-notice="dialog"] [data-slot="option-card"]')].find((c) => c.textContent.includes(text));
  return !!card && (card.click(), true);
}, text, { what: `the choice ${text}` });

test('a chapter kept from a source that reads short ids: its short id on its job in Tasks and on its series\' overview rows, kept by its ref', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=gamma&item=gamma-popular-0');
  await until(page, () => document.querySelectorAll('.browse-item li').length === 3 && !!document.getElementById('browseDownload'), null, { what: 'the series' });
  await page.evaluate(() => globalThis.__standIn.held('gamma:page'));
  await page.click('#browseDownload');
  await pick(page, 'First chapter');
  await answer(page, 'Download');
  const held = () => page.evaluate(async () => (await (await import('/app/js/api.js')).galleries.findSource(['gamma-popular-0#0'], 'gamma'))[0]?.gid ?? null);
  const c0 = await poll(held, 'the chapter held');
  // Tasks: its job's line says its short id.
  await go(page, '/tasks');
  await until(page, () => (document.querySelector('.tk-sub')?.textContent ?? '').startsWith('#'), null, { what: 'its job' });
  assert.match(await page.$eval('.tk-sub', (s) => s.textContent), /^#170#0( · |$)/);
  await page.evaluate(() => globalThis.__standIn.release('gamma:page'));
  await poll(() => page.evaluate(async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 2, c0), 'its pages');
  // Its series' overview: each chapter's row by its short id.
  const series = await poll(() => page.evaluate(async (gid) => { const s = await (await import('/app/js/api.js')).series.resolve(gid); return s?.chapters.length === 3 && String(s.ownerId); }, c0), 'the series');
  await go(page, `/overview?g=${series}`);
  await until(page, () => document.querySelectorAll('.ch-meta').length === 3, null, { what: 'the rows' });
  assert.deepEqual(await page.$$eval('.ch-meta > :first-child', (ids) => ids.map((i) => i.textContent)), ['#170#0', '#170#1', '#170#2']);
  assert.equal(await page.evaluate(async (gid) => (await (await import('/app/js/api.js')).meta.get(gid)).sourceId, c0), 'gamma-popular-0#0', 'kept by its ref');
});
