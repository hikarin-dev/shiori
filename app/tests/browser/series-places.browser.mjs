// series-places.browser.mjs — a series of a built-in source holds every chapter its source lists (browse-series.js),
// over a made-up source run by the app's own engine (stand-in-sources.mjs): four chapters, the third locked. The
// overview: a locked row quiet (a lock, its name, no pages, nothing to open, no Download), the empty rows ordinary
// with their Download, the counts the three not locked. The series' Download at the top: a dialog of First chapter
// (Next chapter where those before it are saved), Latest chapter and All chapters, a choice with nothing left
// unavailable, All asked once more with how many, what each starts. The reader: the locked chapter in neither the list nor the way on or back; an empty one shown and reached,
// its pages fetched from the source; an empty chapter of a series of another's source shown, nothing fetched for it.
// And the layout checklist on the locked row and the dialog: phone widths, a finger's size, nothing darker under the
// pointer, no eased transform, the dialog's box still from its first frame, a resize final in the next frame.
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

const ALPHA = { id: 'alpha', name: 'Alpha', lists: { popular: { total: 4, part: 20 } }, search: false, chapters: 4, locked: [2], pages: 6 };
const SERIES = 'alpha-popular-0';
const ALL = [1, 2, 3, 4, 5, 6];

async function open(t, path, { context = null, viewport = { width: 1280, height: 900 } } = {}) {
  let ctx = context;
  if (!ctx) { ctx = await browser.createBrowserContext(); t.after(() => ctx.close().catch(() => {})); }
  const page = await openPage(ctx, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, { sources: [ALPHA] });
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return { page, context: ctx };
}
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);
const asked = (page, i) => page.evaluate((ref) => globalThis.__standIn.requests.filter((u) => u.includes('/page/'))
  .map((u) => decodeURIComponent(u.split('/page/')[1]).split('/')).filter(([r]) => r === ref).map(([, n]) => Number(n)), `${SERIES}#${i}`);
const stored = (page, gid) => page.evaluate(async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length, gid);
async function poll(fn, what) {
  let last;
  for (let i = 0; i < 300; i++) { last = await fn(); if (last) return last; await sleep(50); }
  assert.fail(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}

// The series made: chapter 1 read with `pages` and kept, which makes the whole series. Its chapters' galleries in order.
async function seed(page, pages = ALL) {
  const c0 = await page.evaluate(async (series, pages) => {
    const { open, fetchPage } = await import('/app/js/browse-read.js');
    const item = { ref: series, title: series, cover: `standin://x/alpha/cover/${series}` };
    const gid = await open('alpha', item, { ref: `${series}#0`, title: 'Chapter 1' });
    for (const n of pages) await fetchPage(gid, 'alpha', `${series}#0`, n);
    await (await import('/app/js/api.js')).galleries.keep(gid);
    return gid;
  }, SERIES, pages);
  return poll(() => page.evaluate(async (gid) => {
    const s = await (await import('/app/js/api.js')).series.resolve(gid);
    return s?.chapters.length === 4 && s.chapters.map((c) => String(c.id));
  }, c0), 'the series of four');
}

// The dialog's choices ([label, detail, picked, unavailable]) and whether its OK can be pressed.
const dialog = (page) => until(page, () => {
  const box = document.querySelector('[data-notice="dialog"]');
  const cards = box ? [...box.querySelectorAll('[data-slot="option-card"]')] : [];
  if (!cards.length) return null;
  const ok = [...box.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Download');
  return { title: box.querySelector('[data-slot="dialog-title"]')?.textContent ?? '', ok: !ok.disabled, choices: cards.map((c) => {
    const radio = c.querySelector('[role="radio"]');
    return [c.innerText.replace(/\s+/g, ' ').trim(), radio.getAttribute('aria-checked') === 'true', radio.hasAttribute('data-disabled')];
  }) };
}, null, { what: 'the dialog' });
const press = (page, label) => until(page, (label) => {
  const box = document.querySelector('[data-notice="dialog"]');
  const b = box && [...box.querySelectorAll('button')].find((x) => x.textContent.trim() === label);
  if (!b || b.disabled) return null;
  const words = box.textContent;
  b.click();
  return words;
}, label, { what: `the dialog's ${label}` });
const pick = (page, text) => page.evaluate((text) => [...document.querySelectorAll('[data-notice="dialog"] [data-slot="option-card"]')].find((c) => c.textContent.includes(text)).click(), text);
const closed = (page) => until(page, () => !document.querySelector('[data-notice="dialog"]'), null, { what: 'the dialog closed' });

test('the overview: the locked row quiet, with no pages, nothing to open and no Download; the empty rows ordinary; the counts the chapters not locked', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/tasks');
  const ids = await seed(page, [1, 2]);
  await go(page, `/overview?g=${ids[0]}`);
  await until(page, () => document.querySelectorAll('.ch-row').length === 4 && !!document.getElementById('ovDownload'), null, { what: 'the rows' });
  const rows = await page.$$eval('.ch-row', (rs) => rs.map((r) => ({
    locked: r.hasAttribute('data-locked'), num: r.querySelector('.ch-num').textContent, pages: r.querySelector('.ch-meta > :nth-child(2)').textContent.replace(/^(\d+)(?: \/ \d+)? pages$/, '$1'),
    links: r.querySelectorAll('a').length, lock: !!r.querySelector('.ch-thumb .ph svg'), download: !!r.querySelector('[data-download]'),
    expand: !!r.querySelector('[data-expand]'), arrows: r.querySelectorAll('.ch-actions button').length,
  })));
  assert.deepEqual(rows.map((r) => [r.locked, r.num, r.pages, r.lock, r.download, r.expand]), [
    [false, '1', '2', false, true, true],
    [false, '2', '0', false, true, true],
    [true, '3', 'locked', true, false, false],
    [false, '4', '0', false, true, true],
  ], 'the locked one quiet at its place; the empty ones with their Download');
  assert.equal(rows[2].links, 0, 'the locked row opens nothing');
  assert.equal(rows[2].arrows, 2, 'its arrows alone');
  const counts = await page.evaluate(() => [document.querySelector('.ov-count').textContent, [...document.querySelectorAll('.ov-meta-item')].map((m) => m.textContent).find((x) => /chapters/.test(x))]);
  assert.deepEqual(counts, ['3', '3 chapters'], 'the heading and the details count the three not locked');
  // Its words quiet: the title in the secondary colour, not the row's own.
  const colours = await page.$$eval('.ch-row', (rs) => rs.map((r) => getComputedStyle(r.querySelector('[data-slot="inline-edit"]')).color));
  assert.notEqual(colours[2], colours[0]);
  assert.equal(colours[0], colours[1]);
});

test('the series\' Download: First chapter (Next where those before it are saved), Latest chapter, All chapters; one with nothing left unavailable; All asked once more with how many; what each starts, never the locked one', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/tasks');
  const [c0, c1, c2, c3] = await seed(page);
  await go(page, `/overview?g=${c0}`);
  await until(page, () => document.querySelectorAll('.ch-row').length === 4, null, { what: 'the rows' });
  await page.click('#ovDownload');
  assert.deepEqual(await dialog(page), { title: 'Download chapters', ok: true, choices: [
    ['Next chapter', true, false],
    ['Latest chapter', false, false],
    ['All chapters To download: 2', false, false],
  ] }, 'the first whole: Next chapter, the one after it, picked');
  await pick(page, 'Latest chapter');
  await press(page, 'Download');
  await closed(page);
  await poll(async () => (await stored(page, c3)) === 6, 'the latest downloaded');
  assert.equal(await stored(page, c1), 0, 'nothing else');
  await page.click('#ovDownload');
  assert.deepEqual((await dialog(page)).choices, [
    ['Next chapter', true, false],
    ['Latest chapter Already saved', false, true],
    ['All chapters To download: 1', false, false],
  ]);
  // Cancelled at the second question: nothing starts.
  await pick(page, 'All chapters');
  await press(page, 'Download');
  assert.match(await press(page, 'Cancel'), /Download all chapters\?.*Chapters to download: 1/);
  await closed(page);
  await sleep(500);
  assert.equal(await stored(page, c1), 0);
  await page.click('#ovDownload');
  await dialog(page);
  await pick(page, 'All chapters');
  await press(page, 'Download');
  await press(page, 'Download');
  await poll(async () => (await stored(page, c1)) === 6, 'the rest downloaded');
  assert.deepEqual([await asked(page, 2), await stored(page, c2)], [[], 0], 'nothing of the locked one');
  // Nothing left: every choice unavailable, OK off.
  await page.click('#ovDownload');
  const none = await dialog(page);
  assert.deepEqual(none.choices.map(([, , off]) => off), [true, true, true]);
  assert.equal(none.ok, false);
  await pick(page, 'All chapters');
  assert.equal((await dialog(page)).ok, false, 'an unavailable one can\'t be picked');
  await press(page, 'Cancel');
  await closed(page);
});

test('the reader: the locked chapter in neither the list nor the way on or back; an empty one shown, reached and its pages fetched; one of another\'s source shown, nothing fetched', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/tasks');
  const [c0, c1, , c3] = await seed(page);
  // One chapter at a time, so each ends in its card with the way on and back.
  await page.evaluate(async () => (await import('/app/js/platform.js')).kv.set({ readerStripMode: 'chapter' }));
  await go(page, `/reader?g=${c1}`);
  // The empty chapter opens (not the empty screen) and its pages come from the source.
  await poll(async () => (await asked(page, 1)).length > 0 && (await stored(page, c1)) > 0, 'its pages fetched');
  const card = () => until(page, () => {
    const d = document.querySelector('.chapter-divider .chd');
    return d && [d.querySelector('.chd-end').textContent, ...[...d.querySelectorAll('.chd-adj')].map((b) => [b.querySelector('.chd-num').textContent, b.disabled])];
  }, null, { what: 'the chapter\'s end' });
  assert.deepEqual(await card(), ['End of Ch. 2', ['Ch. 1', false], ['Ch. 4', false]], 'on from 2 is 4');
  await page.evaluate(() => document.querySelector('.chapter-divider .chd-adj.next').click());
  await until(page, (gid) => new URLSearchParams(location.search).get('g') === gid, c3, { what: 'chapter 4' });
  await poll(async () => (await stored(page, c3)) > 0, 'chapter 4\'s pages fetched');
  assert.deepEqual(await until(page, () => {
    const d = document.querySelector('.chapter-divider .chd');
    return d?.querySelector('.chd-end').textContent === 'End of Ch. 4' && [...d.querySelectorAll('.chd-adj')].map((b) => [b.querySelector('.chd-num').textContent, b.disabled]);
  }, null, { what: 'chapter 4\'s end' }), [['Ch. 2', false], ['—', true]], 'back from 4 is 2');
  // The list: the three not locked, by their places.
  await page.evaluate(() => document.getElementById('snChLabel').click());
  assert.deepEqual(await until(page, () => { const n = [...document.querySelectorAll('#snChList .sn-ch-num')].map((x) => x.textContent); return n.length && n; }, null, { what: 'the list' }),
    ['Ch. 1', 'Ch. 2', 'Ch. 4']);
  assert.deepEqual(await asked(page, 2), [], 'nothing of the locked one');
  assert.ok(c0);
  // A series of another's source: its empty chapter shown as one page waiting, nothing fetched for it by the app.
  const [h0, h1] = await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const canvas = new OffscreenCanvas(200, 280);
    canvas.getContext('2d').fillRect(0, 0, 200, 280);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    await api.meta.put({ galleryId: '9100', title: { english: 'H one', japanese: '', pretty: '' }, tags: [], numPages: 1, source: 'b.example', sourceId: '1' });
    await api.pages.put('9100', 1, png);
    await api.meta.put({ galleryId: '9101', title: { english: 'H two', japanese: '', pretty: '' }, tags: [], source: 'b.example', sourceId: '2' });
    await api.series.write('9100', [{ id: '9100', title: '' }, { id: '9101', title: '' }]);
    return ['9100', '9101'];
  });
  const before = await page.evaluate(() => globalThis.__standIn.requests.length);
  await go(page, `/reader?g=${h1}`);
  await until(page, () => document.querySelectorAll('#stripView .page-wrap.page-placeholder').length === 1 && document.querySelector('.chapter-divider .chd-end')?.textContent === 'End of Ch. 2',
    null, { what: 'its one waiting page' });
  await sleep(1000);
  assert.deepEqual([await stored(page, h1), await page.evaluate(() => globalThis.__standIn.requests.length)], [0, before], 'nothing fetched');
  assert.ok(h0);
});

test('the layout checklist on the locked row and the dialog: phone widths, a finger\'s size, nothing darker under the pointer, no eased transform, the dialog still from its first frame, a resize final in the next frame', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const { page: first } = await open(t, '/tasks', { context });
  const [c0] = await seed(first, [1]);
  const ready = (page) => until(page, () => document.querySelectorAll('.ch-row').length === 4 && !!document.getElementById('ovDownload'), null, { what: 'the rows' });
  for (const width of [390, 320]) {
    const { page } = await open(t, `/overview?g=${c0}`, { context, viewport: { width, height: 844, hasTouch: true, isMobile: true } });
    await ready(page);
    const row = await page.evaluate(() => {
      const r = document.querySelector('.ch-row[data-locked]');
      const small = [...r.querySelectorAll('button')].filter((b) => { const x = b.getBoundingClientRect(); return x.width && (x.width < 40 || x.height < 40); }).map((b) => b.className);
      // (the hero's buttons are 34 tall under a finger, as 1.3's: the Download as its neighbours)
      const hero = [...new Set(['readStart', 'favToggle', 'ovDownload'].map((id) => document.getElementById(id).getBoundingClientRect().height))];
      const past = [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => e.className);
      return { inner: innerWidth, wide: document.documentElement.scrollWidth - innerWidth, small, past, hero };
    });
    assert.deepEqual(row, { inner: width, wide: 0, small: [], past: [], hero: [34] }, `at ${width}`);
    await page.click('#ovDownload');
    await dialog(page);
    const box = await page.evaluate(() => {
      const b = document.querySelector('[data-notice="dialog"]').getBoundingClientRect();
      const cards = [...document.querySelectorAll('[data-notice="dialog"] [data-slot="option-card"]')].map((c) => c.getBoundingClientRect().height);
      return { inside: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight, short: cards.filter((h) => h < 44).length };
    });
    assert.deepEqual(box, { inside: true, short: 0 }, `the dialog at ${width}: in the window, each choice a finger's size`);
    await page.close();
  }
  const { page } = await open(t, `/overview?g=${c0}`, { context });
  await ready(page);
  // The dialog's box from its first frame to a second later, under a slowed processor: never moves or grows.
  const cdp = await page.createCDPSession();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await page.evaluate(() => {
    globalThis.__boxes = [];
    const watch = () => { const b = document.querySelector('[data-notice="dialog"]')?.getBoundingClientRect(); if (b) globalThis.__boxes.push([b.top, b.height, b.left, b.width].join()); if (globalThis.__boxes.length < 60) requestAnimationFrame(watch); };
    requestAnimationFrame(watch);
    document.getElementById('ovDownload').click();
  });
  await until(page, () => globalThis.__boxes.length >= 60, null, { what: 'sixty frames', timeout: 30000 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const boxes = await page.evaluate(() => globalThis.__boxes);
  assert.equal(new Set(boxes.slice(boxes.length - 50)).size, 1, `still once settled (${[...new Set(boxes)].join(' | ')})`);
  // (a dialog opening scales in from its first frame: its box read from the frame it has its size)
  const settled = boxes[boxes.length - 1].split(',').map(Number);
  assert.equal(boxes.filter((b) => b.split(',').map(Number)[1] > settled[1] + 0.5).length, 0, 'never taller than it stays');
  await press(page, 'Cancel');
  await closed(page);
  await page.mouse.move(2, 2);
  await sleep(400);
  await page.setViewport({ width: 700, height: 900 });
  assert.deepEqual(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(document.getAnimations().map((a) => a.effect?.target?.className))))), [], 'nothing moving after a resize');
  await page.setViewport({ width: 1280, height: 900 });
  const { changes } = await hoverChanges(page);
  assert.deepEqual(changes.filter((c) => c.darker).map((c) => `${c.element}: ${c.what} ${c.from} → ${c.to}`), [], 'nothing darker under the pointer');
  assert.deepEqual(await easedTransforms(page, '.ch-face'), [], 'no transform eased but the row buttons\' faces (overview-layers)');
});
