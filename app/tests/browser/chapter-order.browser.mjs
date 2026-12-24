// chapter-order.browser.mjs — which way a series' chapters are listed, in Chrome: the last first, on its overview and on an
// item of Browse, until the button beside their heading turns them round, for every series at once and from then on. What
// is seen alone: reading starts at the first chapter either way, and a row moved in edit mode is moved as it is seen.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

const id = (n) => `17900000004${String(n).padStart(2, '0')}`;
const ALL = [1, 2, 3, 4].map(id), [A1, A2, A3, A4] = ALL;
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async (ids) => {
    const api = await import('/app/js/api.js');
    const canvas = new OffscreenCanvas(300, 450);
    canvas.getContext('2d').fillRect(0, 0, 300, 450);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    for (const gid of ids) { await api.meta.put({ galleryId: gid, title: { english: gid, japanese: '', pretty: '' }, tags: [], numPages: 1 }); await api.pages.put(gid, 1, png); }
    await api.series.write(ids[0], ids.map((gid) => ({ id: gid, title: '' })), { seriesTitle: { english: 'Series', japanese: '', pretty: '' }, seriesTags: [] });
  }, ALL);
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

const rows = (page) => page.evaluate(() => [...document.querySelectorAll('.ch-row')].map((r) => [r.dataset.chapterId, r.querySelector('.ch-num').textContent.trim()]));
const kept = (page) => page.evaluate(async (g) => (await (await import('/app/js/api.js')).series.resolve(g)).chapters.map((c) => String(c.id)), A1);
const listed = (page, ids) => until(page, (want) => [...document.querySelectorAll('.ch-row')].map((r) => r.dataset.chapterId).join() === want, ids.join(), { what: `listed ${ids}` });

test('the overview: the last first, numbered as they are read; turned round, and so from then on; a row moved as it is seen', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  t.after(() => page.close().catch(() => {}));
  await page.goto(`${origin}/overview?g=${A1}`, { waitUntil: 'load' });
  await listed(page, [A4, A3, A2, A1]);
  assert.deepEqual((await rows(page)).map((r) => r[1]), ['4', '3', '2', '1']);
  assert.match(await page.$eval('#readStart', (a) => a.getAttribute('href')), new RegExp(`g=${A1}&`), 'read from the first');
  assert.equal(await page.$eval('#chapterOrder', (b) => b.getAttribute('aria-label')), 'Descending');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/order-desc.png` });

  // Up is up as seen: the third moves over the fourth, so it is read last.
  await page.click('#editToggle');
  const press = (gid, which) => page.evaluate(([g, w]) => document.querySelector(`.ch-row[data-chapter-id="${g}"] [data-${w}]`).click(), [gid, which]);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.ch-row')].map((r) => [r.querySelector('[data-up]').disabled, r.querySelector('[data-down]').disabled])), [[true, false], [false, false], [false, false], [false, true]]);
  await press(A3, 'up');
  await listed(page, [A3, A4, A2, A1]);
  await until(page, async ([g, want]) => (await (await import('/app/js/api.js')).series.resolve(g)).chapters.map((c) => String(c.id)).join() === want, [A1, [A1, A2, A4, A3].join()], { what: 'saved' });
  await press(A3, 'down');
  await listed(page, [A4, A3, A2, A1]);

  // The grip: the row at the end dragged to the top is read last.
  const at = async (gid) => page.evaluate((g) => { const r = document.querySelector(`.ch-row[data-chapter-id="${g}"]`), b = r.querySelector('.ch-grip').getBoundingClientRect(), box = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, top: box.top, h: box.height }; }, gid);
  await new Promise((r) => setTimeout(r, 400));
  const from = await at(A2), to = await at(A4);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await new Promise((r) => setTimeout(r, 200));
  await page.mouse.move(from.x, (from.y + to.top) / 2, { steps: 8 });
  await page.mouse.move(from.x, to.top - 4, { steps: 8 });
  await page.mouse.up();
  await listed(page, [A2, A4, A3, A1]);
  await until(page, async ([g, want]) => (await (await import('/app/js/api.js')).series.resolve(g)).chapters.map((c) => String(c.id)).join() === want, [A1, [A1, A3, A4, A2].join()], { what: 'the drop saved' });

  // Turned round: just there (no row slides across the page), and kept. (The drop's own slide has ended.)
  await until(page, () => ![...document.querySelectorAll('.ch-row')].some((x) => x.getAnimations().length), null, { what: 'the drop settled' });
  const sliding = await page.evaluate(() => { document.getElementById('chapterOrder').click(); return new Promise((r) => requestAnimationFrame(() => r([...document.querySelectorAll('.ch-row')].flatMap((x) => x.getAnimations()).length))); });
  assert.equal(sliding, 0);
  await listed(page, [A1, A3, A4, A2]);
  assert.deepEqual(await kept(page), [A1, A3, A4, A2], 'the series itself is as it was');
  await page.reload({ waitUntil: 'load' });
  await listed(page, [A1, A3, A4, A2]);
  assert.equal(await page.$eval('#chapterOrder', (b) => b.getAttribute('aria-label')), 'Ascending');
  assert.deepEqual(page.problems, []);
});

test('an item of Browse: the same, by the same choice', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const page = await openPage(context, origin, { browse: STAND_IN });
  await standIn(page, { lastFirst: true, sources: [{ id: 'beta', name: 'Beta', lists: { popular: { total: 4, part: 4 } }, pages: 2, chapters: 3 }] });
  await page.goto(`${origin}/browse?source=beta&item=series-one`, { waitUntil: 'load' });
  const shows = (want) => until(page, (w) => [...document.querySelectorAll('li[data-ref]')].map((l) => l.dataset.ref.split('#')[1]).join() === w, want, { what: `listed ${want}` });
  await shows('2,1,0');
  if (process.env.SHOTS) { await page.setViewport({ width: 390, height: 844 }); await page.screenshot({ path: `${process.env.SHOTS}/order-browse-phone.png` }); await page.setViewport({ width: 1280, height: 900 }); }
  await page.click('#chapterOrder');
  await shows('0,1,2');
  assert.equal(await page.evaluate(() => localStorage.getItem('shiori:chapterOrder')), '"asc"');
  await page.click('#chapterOrder');
  await shows('2,1,0');
  await page.click('#browseRead');
  await until(page, () => location.pathname === '/reader', null, { what: 'the reader' });
  assert.equal(await page.evaluate(async () => (await (await import('/app/js/api.js')).meta.get(new URLSearchParams(location.search).get('g'))).sourceId), 'series-one#0', 'read from the first');
  assert.deepEqual(page.problems, []);
});
