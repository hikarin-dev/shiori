// browse-series.browser.mjs — a series of a built-in source in the library (browse-series.js; the item view's Download
// and its rows', src/routes/browse/item.tsx) over made-up sources run by the app's own engine (stand-in-sources.mjs).
// The series' Download, asked as the overview's (First chapter, or Next chapter where those before it are held whole;
// Latest chapter, All chapters; All asked once more with
// how many): All makes every chapter the library's and one series, in the source's order, the locked one listed locked and never started (its card in the Library counting the others, its
// chapters' titles), the Tasks page shows a job a chapter, each under the series' title, one running and the rest
// waiting, and only the pages the library lacked are asked of the source, each once. One chapter kept makes the whole
// series; Next (the first held whole) and Latest start that chapter alone. One chapter kept makes the whole
// series: a chapter read (temporary) leaves Recently read and joins at its place, one not read joins empty; In library
// marks only a chapter with pages; a row's Download is its Stop while it runs, and its marks follow the library. A
// row's pages open under it as the overview's do: those the library holds, or its thumbnails where the source gives them. And the layout checklist
// on the rows' new button and the series' Download: phone widths, its place in the row, a row's line coming moves
// nothing, nothing darker under the pointer, no eased transform, nothing moving after a resize.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';
import { hoverChanges } from './hover-audit.mjs';
import { easedTransforms } from './layers.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const ALPHA = { id: 'alpha', name: 'Alpha', lists: { popular: { total: 4, part: 20 } }, search: false, chapters: 4, locked: [2], pages: 6 };
const SERIES = 'alpha-popular-0';
const ITEM = `/browse?source=alpha&item=${SERIES}`;

// A page over the stand-in source at `path`, in a browser context of its own unless `context`.
async function open(t, path, { context = null, viewport = { width: 1280, height: 900 }, holds = [], source = ALPHA } = {}) {
  let ctx = context;
  if (!ctx) { ctx = await browser.createBrowserContext(); t.after(() => ctx.close().catch(() => {})); }
  const page = await openPage(ctx, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, { sources: [source], holds });
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return { page, context: ctx };
}
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);
// The pages of chapter `i` the stand-in was asked for, by number, in the order asked.
const asked = (page, i) => page.evaluate((ref) => globalThis.__standIn.requests.filter((u) => u.includes('/page/'))
  .map((u) => decodeURIComponent(u.split('/page/')[1]).split('/')).filter(([r]) => r === ref).map(([, n]) => Number(n)), `${SERIES}#${i}`);
// Chapter `i` read from Browse (a temporary gallery), with pages `pages` stored as reading stores them.
const read = (page, i, pages = []) => page.evaluate(async (series, i, pages) => {
  const { open, fetchPage } = await import('/app/js/browse-read.js');
  const item = { ref: series, title: series, cover: `standin://x/alpha/cover/${series}` };
  const gid = await open('alpha', item, { ref: `${series}#${i}`, title: `Chapter ${i + 1}` });
  for (const n of pages) await fetchPage(gid, 'alpha', `${series}#${i}`, n);
  return gid;
}, SERIES, i, pages);
// The gallery of chapter `i` in the library ({ gid, temp }), or null.
const held = (page, i) => page.evaluate(async (ref) => (await (await import('/app/js/api.js')).galleries.findSource([ref], 'alpha'))[0] ?? null, `${SERIES}#${i}`);
// The series gallery `gid` is in: its chapters' ids and titles, and which are locked (by place).
const seriesOf = (page, gid) => page.evaluate(async (gid) => {
  const s = await (await import('/app/js/api.js')).series.resolve(gid);
  return s && { owner: String(s.ownerId), ids: s.chapters.map((c) => String(c.id)), titles: s.chapters.map((c) => c.title),
    locked: s.chapters.flatMap((c, i) => (c.locked ? [i] : [])) };
}, gid);
const stored = (page, gid) => page.evaluate(async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length, gid);
// The top question's words, then its button named `label` pressed.
async function answer(page, label) {
  return until(page, (label) => {
    const box = document.querySelector('[role="dialog"], [role="alertdialog"]');
    const b = box && [...box.querySelectorAll('button')].find((x) => x.textContent.trim() === label);
    if (!b) return null;
    const words = box.textContent;
    b.click();
    return words;
  }, label, { what: `the question's ${label}` });
}
// `fn` (here, not in the page) until it answers.
async function poll(fn, what) {
  let last;
  for (let i = 0; i < 300; i++) { last = await fn(); if (last) return last; await new Promise((r) => setTimeout(r, 50)); }
  assert.fail(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
// The choice dialog's card naming `text` picked; its choices ([words, picked, unavailable]).
const pick = (page, text) => until(page, (text) => {
  const card = [...document.querySelectorAll('[data-notice="dialog"] [data-slot="option-card"]')].find((c) => c.textContent.includes(text));
  return !!card && (card.click(), true);
}, text, { what: `the choice ${text}` });
const choices = (page) => until(page, () => {
  const cards = [...document.querySelectorAll('[data-notice="dialog"] [data-slot="option-card"]')];
  return cards.length && cards.map((c) => { const r = c.querySelector('[role="radio"]'); return [c.innerText.replace(/\s+/g, ' ').trim(), r.getAttribute('aria-checked') === 'true', r.hasAttribute('data-disabled')]; });
}, null, { what: 'the choices' });
const rowsReady = (page) => until(page, () => document.querySelectorAll('.browse-item li').length === 4 && !!document.getElementById('browseDownload'), null, { what: 'the chapters' });

test('the series\' Download: asked first, then one series in the source\'s order, a job a chapter under its title, only the pages lacked asked', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/tasks');
  const partial = await read(page, 1, [1, 2]);
  await page.evaluate(() => globalThis.__standIn.held('alpha:page'));
  await go(page, ITEM);
  await rowsReady(page);
  await page.click('#browseDownload');
  await pick(page, 'All chapters');
  assert.match(await answer(page, 'Download'), /Download chapters.*All chapters.*To download: 3/, 'the three not locked');
  const words = await answer(page, 'Download');
  assert.match(words, /Download all chapters\?/);
  assert.match(words, /Chapters to download: 3/);
  // One series, in the source's order; the chapter read kept and in it; the locked one listed locked, with no pages.
  const [c0, c1, c3] = [await poll(() => held(page, 0), 'chapter 1 held'), await held(page, 1), await poll(() => held(page, 3), 'chapter 4 held')].map((h) => h.gid);
  assert.equal(c1, partial);
  const series = await poll(async () => { const s = await seriesOf(page, c0); return s?.ids.length === 4 && s; }, 'the series');
  const c2 = (await held(page, 2)).gid;
  assert.deepEqual(series, { owner: c0, ids: [c0, c1, c2, c3], titles: ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4'], locked: [2] });
  for (const gid of [c0, c1, c2, c3]) assert.equal((await page.evaluate(async (gid) => (await (await import('/app/js/api.js')).galleries.get(gid)).temp, gid)), undefined);
  // The Tasks page: a job a chapter, each under the series' title, the first running and the others waiting for it.
  await go(page, '/tasks');
  const rows = await until(page, (ids) => {
    const found = ids.map((id) => document.querySelector(`[data-key="${id}:download"]`));
    // (the series' head is its first chapter: its row, as any series' head's, is named by its own title)
    return found.every((r) => r?.querySelector('.tk-title').textContent.startsWith('alpha-popular-0 - '))
      && found.slice(1).every((r) => r.querySelector('.tk-sub').textContent.endsWith('· alpha-popular-0'))
      && found.map((r) => [r.querySelector('.tk-kind').dataset.kind, r.querySelector('.tk-label').textContent]);
  }, [c0, c1, c3], { what: 'three rows under the series' });
  assert.deepEqual(rows.map(([kind]) => kind), ['download', 'download', 'download']);
  assert.deepEqual(rows.slice(1).map(([, label]) => label), ['Waiting for the download before it…', 'Waiting for the download before it…']);
  await page.evaluate(() => globalThis.__standIn.release('alpha:page'));
  await until(page, async (ids) => {
    const api = await import('/app/js/api.js');
    return (await Promise.all(ids.map((id) => api.pages.list(id)))).every((p) => p.length === 6);
  }, [c0, c1, c3], { what: 'every chapter whole' });
  assert.deepEqual(await asked(page, 1), [1, 2, 3, 4, 5, 6], 'the one read: its two as read, then the four it lacked, each once');
  assert.deepEqual(await asked(page, 0), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(await asked(page, 2), [], 'nothing of the locked one');
  assert.equal(await stored(page, c2), 0);
  // The Library: one card for the series, its chapters counted.
  await go(page, '/library');
  const cards = await until(page, (ids) => {
    const shown = ids.filter((id) => document.querySelector(`#grid > .card [data-id="${id}"]`));
    const badge = document.querySelector(`#grid > .card [data-id="${ids[0]}"]`)?.closest('.card')?.querySelector('.card-series-badge')?.textContent;
    return badge && [shown, badge];
  }, [c0, c1, c3], { what: 'the series\' card' });
  assert.deepEqual(cards, [[c0], '3 chapters']);
});

test('the series Download on Browse asks as the overview does: the first held whole, Next chapter in its place, started alone', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/tasks');
  const c0 = await read(page, 0, [1, 2, 3, 4, 5, 6]);
  await page.evaluate(async (id) => (await import('/app/js/api.js')).galleries.keep(id), c0);
  await poll(async () => (await seriesOf(page, c0))?.ids.length === 4, 'the series of four');
  const [c1, c3] = [(await held(page, 1)).gid, (await held(page, 3)).gid];
  await go(page, ITEM);
  await rowsReady(page);
  await until(page, () => !!document.querySelector('.browse-chapter-download.invisible'), null, { what: 'the first held whole' });
  await page.click('#browseDownload');
  assert.deepEqual(await choices(page), [
    ['Next chapter', true, false],
    ['Latest chapter', false, false],
    ['All chapters To download: 2', false, false],
  ], 'the first whole: Next chapter, the one after it, picked; the locked one in no count');
  await answer(page, 'Download');
  await poll(async () => (await stored(page, c1)) === 6, 'the next downloaded');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await stored(page, c3), 0, 'nothing else');
  assert.deepEqual(await asked(page, 2), [], 'nothing of the locked one');
});

test('one chapter kept makes the whole series: a chapter read leaves Recently read and joins at its place, one not read joins empty; In library only with pages; a row\'s Download is its Stop while it runs; the marks follow the library', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/tasks');
  // A chapter read (temporary), then another kept: one series of all four.
  const c1 = await read(page, 1, [1]);
  await go(page, '/browse');
  await until(page, () => document.querySelectorAll('[data-row="recent"] .browse-card').length === 1, null, { what: 'Recently read' });
  const c0 = await read(page, 0, [1]);
  await page.evaluate(async (id) => (await import('/app/js/api.js')).galleries.keep(id), c0);
  await poll(async () => (await seriesOf(page, c0))?.ids.length === 4, 'the series of four');
  const [c2, c3] = [(await held(page, 2)).gid, (await held(page, 3)).gid];
  assert.deepEqual(await seriesOf(page, c0), { owner: c0, ids: [c0, c1, c2, c3], titles: ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4'], locked: [2] }, 'the read one at its place, the others empty');
  assert.equal(await stored(page, c3), 0);
  await go(page, '/browse');
  await until(page, () => !document.querySelector('[data-row="recent"]'), null, { what: 'Recently read empty: the read one kept' });
  await go(page, ITEM);
  await rowsReady(page);
  const marks = () => page.$$eval('.browse-item li', (lis) => lis.map((li) => [li.hasAttribute('data-held'), li.querySelector('.browse-chapter-download')?.getAttribute('aria-label') ?? null,
    !!li.querySelector('.browse-chapter-download.invisible')]));
  await until(page, () => document.querySelectorAll('.browse-item li[data-held]').length === 2, null, { what: 'two held' });
  assert.deepEqual(await marks(), [[true, 'Download', false], [true, 'Download', false], [false, null, false], [false, 'Download', false]],
    'ones with pages In library, with Download while they lack pages; the empty one not marked; the locked one none');
  await page.click(`li[data-ref="${SERIES}#3"] .browse-chapter-download`);
  await poll(async () => (await stored(page, c3)) === 6, 'downloaded');
  assert.deepEqual((await seriesOf(page, c0)).ids, [c0, c1, c2, c3], 'in its place still');
  await until(page, (ref) => !!document.querySelector(`li[data-ref="${ref}"][data-held] .browse-chapter-download.invisible`), `${SERIES}#3`, { what: 'held whole: no Download' });
  // A row's Stop.
  await page.evaluate(() => globalThis.__standIn.held('alpha:page'));
  await page.click(`li[data-ref="${SERIES}#1"] .browse-chapter-download`);
  const stop = `li[data-ref="${SERIES}#1"] .browse-chapter-download.cancelling`;
  await until(page, (s) => document.querySelector(s)?.getAttribute('aria-label') === 'Stop downloading', stop, { what: 'its Stop' });
  await until(page, (ref) => /^1 \/ 6/.test(document.querySelector(`li[data-ref="${ref}"] .browse-job`)?.textContent ?? ''), `${SERIES}#1`, { what: 'its line: how far it is' });
  await page.click(stop);
  await page.evaluate(() => globalThis.__standIn.release('alpha:page'));
  await until(page, (ref) => document.querySelector(`li[data-ref="${ref}"] .browse-chapter-download`)?.getAttribute('aria-label') === 'Download'
    && /Cancelled|^$/.test(document.querySelector(`li[data-ref="${ref}"] .browse-job`)?.textContent ?? ''), `${SERIES}#1`, { what: 'stopped: Download again' });
  assert.ok((await stored(page, c1)) < 6, 'stopped part way');
});

// The open rows' tiles: how many, the first tile's box, and the grid's place in its row. (In the page.)
const openRows = (row) => [...document.querySelectorAll(row)].map((li) => {
  const grid = li.querySelector('.ch-pages:not([hidden])'), tiles = [...(grid?.querySelectorAll('a, button') ?? [])].filter((el) => el.getBoundingClientRect().height);
  const at = tiles[0]?.getBoundingClientRect(), box = grid?.getBoundingClientRect();
  return { arrow: li.querySelector('.ch-expand')?.getAttribute('aria-expanded') ?? null, tiles: tiles.length,
    tile: at ? [at.width, at.height].map((n) => Math.round(n)) : null, inset: at ? Math.round(at.left - box.left) : null };
});

test('a chapter\'s pages under its row: an arrow only where the library holds some, a temporary chapter\'s too; the overview\'s grid, as large; open again on Back', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/tasks');
  const gid = await read(page, 1, [1, 2, 3]);
  await go(page, ITEM);
  await rowsReady(page);
  const arrow = `li[data-ref="${SERIES}#1"] .ch-expand`;
  await until(page, (a) => !!document.querySelector(a), arrow, { what: 'the arrow of the one read' });
  const rows = '.browse-item li', row = `li[data-ref="${SERIES}#1"]`;
  assert.deepEqual((await page.evaluate(openRows, rows)).map((r) => r.arrow), [null, 'false', null, null], 'the one with pages stored alone');
  const height = await page.$eval(row, (li) => li.getBoundingClientRect().height);
  assert.equal(await page.$eval(`li[data-ref="${SERIES}#0"]`, (li) => li.getBoundingClientRect().height), height, 'the arrow makes its row no taller');
  await page.click(arrow);
  await until(page, (row) => document.querySelectorAll(`${row} .ch-pages img`).length === 3, row, { what: 'its three pages' });
  const [here] = await page.evaluate(openRows, row);
  assert.deepEqual([here.arrow, here.tiles], ['true', 3]);
  // Read from a tile, then Back: open still.
  await page.click(`${row} .ch-pages a, ${row} .ch-pages button`);
  await until(page, () => location.pathname.endsWith('/reader'), null, { what: 'the reader' });
  await page.goBack();
  await rowsReady(page);
  await until(page, (row) => document.querySelectorAll(`${row} .ch-pages img`).length >= 3, row, { what: 'open again' });
  // The overview's own row, beside it.
  await page.evaluate(async (id) => (await import('/app/js/api.js')).galleries.keep(id), gid);
  await poll(async () => (await seriesOf(page, gid))?.ids.length === 4, 'the series of four');
  await go(page, `/overview?g=${gid}`);
  const its = `.ch-row[data-chapter-id="${gid}"]`;
  await until(page, (r) => !!document.querySelector(`${r} .ch-expand`), its, { what: 'the overview\'s row' });
  await page.click(`${its} .ch-expand`);
  await until(page, (r) => document.querySelectorAll(`${r} .ch-pages img`).length >= 3, its, { what: 'the overview\'s grid' });
  const [there] = await page.evaluate(openRows, its);
  assert.deepEqual([here.tile, here.inset], [there.tile, there.inset], 'tiles as large, as far in');
});

test('a chapter\'s pages where its source gives their thumbnails: every row\'s arrow, asked for only once opened; a tile reads from its page; the arrow 44px on a phone', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const source = { ...ALPHA, thumbs: { part: 4 }, chapterThumbs: true };
  const { page } = await open(t, ITEM, { source });
  await rowsReady(page);
  assert.deepEqual((await page.evaluate(openRows, '.browse-item li')).map((r) => r.arrow), ['false', 'false', null, 'false'], 'all but the locked one');
  const asks = () => page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/thumbs/')).length);
  assert.equal(await asks(), 0);
  const row = `li[data-ref="${SERIES}#3"]`;
  await page.click(`${row} .ch-expand`);
  await until(page, (row) => document.querySelectorAll(`${row} .ch-pages :is(a, button)`).length >= 4, row, { what: 'its thumbnails' });
  // (Its tiles are drawn from the chapter's page count, before their pictures' addresses are asked for.)
  await until(page, () => globalThis.__standIn.requests.some((u) => u.includes('/thumbs/')), null, { what: 'its thumbnails asked for' });
  await page.evaluate((row) => document.querySelectorAll(`${row} .ch-pages :is(a, button)`)[1].click(), row);
  await until(page, () => location.pathname.endsWith('/reader'), null, { what: 'the reader' });
  assert.equal(new URLSearchParams(await page.evaluate(() => location.search)).get('page'), '2', 'at its page');
  const { page: phone } = await open(t, ITEM, { source, viewport: { width: 390, height: 844, hasTouch: true, isMobile: true } });
  await rowsReady(phone);
  assert.deepEqual(await phone.evaluate(() => { const b = document.querySelector('.ch-expand').getBoundingClientRect(); return [b.width >= 44, b.height >= 38, document.documentElement.scrollWidth <= innerWidth]; }), [true, true, true]);
});

test('the layout checklist on the series\' Download and the rows\' button: phone widths, its place in the row, a line coming moves nothing, nothing darker under the pointer, no eased transform, a resize final in the next frame', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  // One chapter held whole (its button's place kept), one held lacking pages.
  const { page: seed } = await open(t, '/tasks', { context });
  const [whole, part] = [await read(seed, 0, [1, 2, 3, 4, 5, 6]), await read(seed, 1, [1])];
  await seed.evaluate(async (ids) => { const api = await import('/app/js/api.js'); for (const id of ids) await api.galleries.keep(id); }, [whole, part]);
  const ready = () => document.querySelectorAll('.browse-item li[data-held]').length === 2 && !!document.querySelector('.browse-chapter-download.invisible');
  for (const width of [390, 320]) {
    const { page } = await open(t, ITEM, { context, viewport: { width, height: 844, hasTouch: true, isMobile: true } });
    await until(page, ready, null, { what: `the rows at ${width}` });
    const phone = await page.evaluate(() => {
      const small = [...document.querySelectorAll('main :is(a[data-slot="button"], button)')].filter((b) => !b.closest('.series-actions')).filter((b) => { const r = b.getBoundingClientRect(); return r.width && !b.classList.contains('invisible') && (r.width < 40 || r.height < 40); }).map((b) => b.id || b.className);
      const past = [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => e.className);
      // Each row's button at its end, flush with the row's right and inside it top to bottom.
      const ends = [...document.querySelectorAll('.browse-item li:not([data-locked])')].map((li) => {
        const [row, b] = [li.firstElementChild.getBoundingClientRect(), li.querySelector('.browse-chapter-download').getBoundingClientRect()];
        return [Math.round((row.right - b.right) * 10) / 10, b.top >= row.top - 0.5 && b.bottom <= row.bottom + 0.5];
      });
      return { inner: innerWidth, wide: document.documentElement.scrollWidth - innerWidth, small, past, ends: [...new Set(ends.map(String))] };
    });
    assert.deepEqual(phone, { inner: width, wide: 0, small: [], past: [], ends: ['1,true'] }, `at ${width}: no sideways scroll, every button a finger's size, each row's at its end`);
    await page.close();
  }
  const { page } = await open(t, ITEM, { context, holds: ['alpha:page'] });
  await until(page, ready, null, { what: 'the rows' });
  // With a mouse: the button 28 square, as far from the row's right as from its top and bottom; every row's at one place.
  const fine = await page.evaluate(() => [...document.querySelectorAll('.browse-item li:not([data-locked])')].map((li) => {
    const [row, b] = [li.firstElementChild.getBoundingClientRect(), li.querySelector('.browse-chapter-download').getBoundingClientRect()];
    return [b.width, b.height, Math.round((row.right - b.right) * 10) / 10, Math.round((b.top - row.top) * 10) / 10, Math.round((row.bottom - b.bottom) * 10) / 10, b.left];
  }));
  assert.equal(new Set(fine.map(String)).size, 1, `one place in every row (${JSON.stringify(fine)})`);
  assert.deepEqual(fine[0].slice(0, 5), [28, 28, 6, 6, 6], 'as far from the row\'s right as from its top and bottom');
  // A row's line coming (its job) moves neither its button nor the row.
  const at = () => page.$eval(`li[data-ref="${SERIES}#1"]`, (li) => { const [r, b] = [li.getBoundingClientRect(), li.querySelector('.browse-chapter-download').getBoundingClientRect()]; return [r.top, r.height, b.left, b.top]; });
  const before = await at();
  await page.click(`li[data-ref="${SERIES}#1"] .browse-chapter-download`);
  await until(page, (ref) => !!document.querySelector(`li[data-ref="${ref}"] .browse-job`), `${SERIES}#1`, { what: 'its line' });
  assert.deepEqual(await at(), before);
  await page.click(`li[data-ref="${SERIES}#1"] .browse-chapter-download.cancelling`);
  await page.evaluate(() => globalThis.__standIn.release('alpha:page'));
  await page.mouse.move(2, 2);
  await new Promise((r) => setTimeout(r, 400));   // (what the pointer left has eased back)
  await page.setViewport({ width: 700, height: 900 });
  assert.deepEqual(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(document.getAnimations().map((a) => a.effect?.target?.className))))), [], 'nothing moving after a resize');
  await page.setViewport({ width: 1280, height: 900 });
  const { changes } = await hoverChanges(page);
  assert.deepEqual(changes.filter((c) => c.darker).map((c) => `${c.element}: ${c.what} ${c.from} → ${c.to}`), [], 'nothing darker under the pointer');
  assert.deepEqual(await easedTransforms(page), [], 'no transform eased');
});
