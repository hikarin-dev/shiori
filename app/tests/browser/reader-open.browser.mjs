// reader-open.browser.mjs — what the reader's first page waits for (plans/reader-spec.md §4 "Opening"): each
// row takes its page's shape from the page's header before anything loads, the missing pages' from the
// chapter's median page, with no page decoded to learn a shape (it used to decode up to five); and a
// translated gallery's study data comes without its pictures, each page's pictures with the page, shown
// wherever the view draws them. From the overview, the reader's opening is read ahead as the pointer rests on a
// link to it, taken by the reader (nothing read twice, its first page shown as it draws), and let go when the
// person goes elsewhere.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const SHAPES = '1790000000701';     // 12 declared, 10 stored (7 and 12 missing), page 3 a spread
const LAYERS = '1790000000702';     // 6 pages kept as study layers only: a background and a balloon's text layer each
let server, origin, browser;

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ shapes, layers }) => {
    const api = await import('/app/js/api.js');
    const picture = async (w, h, tint) => {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = tint; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#000'; for (let i = 0; i < 40; i++) ctx.fillRect((i * 37) % w, (i * 53) % h, 20, 6);
      return canvas.convertToBlob({ type: 'image/png' });
    };
    await api.meta.put({ galleryId: shapes, title: { english: 'Shapes fixture' }, numPages: 12 });
    for (const n of [1, 2, 3, 4, 5, 6, 8, 9, 10, 11]) await api.pages.put(shapes, n, await picture(n === 3 ? 1200 : 600, 900, '#9ab'));
    await api.meta.put({ galleryId: layers, title: { english: 'Layers fixture' }, numPages: 6, translated: true });
    const b = { x: 0.1, y: 0.2, w: 0.5, h: 0.2 };
    for (let n = 1; n <= 6; n++) {
      await api.pages.put(layers, n, await picture(600, 900, '#cba'));
      await api.derived.putStudy(layers, n, { bg: await picture(600, 900, '#fff'), page: { w: 600, h: 900 },
        bubbles: [{ id: 0, box: b, region: b, tr: 'Hello there', src: 'こんにちは', text: await picture(600, 900, '#f00') }] });
    }
  }, { shapes: SHAPES, layers: LAYERS });
  await page.close();
});

after(async () => { await browser?.close(); server?.close(); });

async function reader(t, gid, settings) {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.evaluateOnNewDocument((settings) => {
    for (const [key, value] of Object.entries(settings)) localStorage.setItem(`shiori:${key}`, JSON.stringify(value));
    // Full decodes on the page's own thread (createImageBitmap of a page), and each strip row's shape as
    // it is put in the page (a mutation observer: before any frame, and before a read of its page can end).
    const w = globalThis;
    w.__bitmaps = [];
    const cib = w.createImageBitmap;
    w.createImageBitmap = function (src, ...rest) { if (src instanceof Blob) w.__bitmaps.push(performance.now()); return cib.call(this, src, ...rest); };
    const seen = new MutationObserver(() => {
      const rows = [...document.querySelectorAll('#stripView > .page-wrap')];
      if (!rows.length) return;
      seen.disconnect();
      w.__firstRows = rows.map((r) => ({ page: Number(r.dataset.page), ratio: r.querySelector('img.page-img').style.aspectRatio, loaded: !!r.querySelector('img.page-img').getAttribute('src')?.startsWith('blob:') }));
      w.__firstRowsAt = performance.now();
    });
    seen.observe(document, { childList: true, subtree: true });
  }, settings);
  await page.goto(`${origin}/reader?g=${gid}&page=1`, { waitUntil: 'load' });
  return page;
}

test('each row has its page\'s shape from the first frame, read from its header; missing pages the median; no page decoded for it', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, SHAPES, { readerMode: 'strip', readerFitMode: 'width', readerFitMaxWidth: 0.3 });
  await until(page, () => {
    const imgs = [...document.querySelectorAll('#stripView > .page-wrap:not(.page-placeholder) img.page-img')].slice(0, 6);
    return imgs.length === 6 && imgs.every((i) => i.complete && i.naturalWidth > 0);
  }, null, { what: 'the first six pages loaded' });
  await new Promise((r) => setTimeout(r, 600));
  const got = await page.evaluate(() => ({
    first: globalThis.__firstRows,
    now: [...document.querySelectorAll('#stripView > .page-wrap')].map((r) => ({ page: Number(r.dataset.page), ratio: r.querySelector('img.page-img').style.aspectRatio })),
    bitmaps: globalThis.__bitmaps.filter((t) => t < globalThis.__firstRowsAt + 2000).length,
  }));
  const want = (n) => (n === 3 ? '1200 / 900' : [7, 12].includes(n) ? '1 / 1.5' : '600 / 900');
  assert.equal(got.first.length, 12);
  assert.deepEqual(got.first.map((r) => [r.page, r.ratio]), got.first.map((r) => [r.page, want(r.page)]), 'every row\'s shape in its first frame');
  // The first page is read beside the rest of the start, so its row may already hold it.
  assert.ok(got.first.filter((r) => r.page > 1).every((r) => !r.loaded), 'before any page after the first had loaded');
  assert.deepEqual(got.now.map((r) => [r.page, r.ratio]), got.first.map((r) => [r.page, r.ratio]), 'and no row took another once its page loaded');
  assert.equal(got.bitmaps, 0, 'no page decoded on the page\'s thread to learn a shape');
});

test('a translated gallery\'s study data comes without its pictures; each page\'s come with it, and show where the view draws them', { skip: !chromePath() }, async (t) => {
  // The translation shown as its pictures: a page kept as study layers is its background, its balloons' text layers over it.
  const page = await reader(t, LAYERS, { readerMode: 'single', readerView: 'translate' });
  const list = await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    const [first] = await api.derived.studyList(gid);
    return { bg: first.bg, text: first.bubbles[0].text };
  }, LAYERS);
  assert.deepEqual(list, { bg: true, text: true }, 'the study list says which pictures a page has, and holds none');
  await until(page, () => {
    const layers = [...document.querySelectorAll('.bubble-layer img.study-layer-img')];
    return layers.length === 1 && layers.every((i) => i.src.startsWith('blob:') && i.complete && i.naturalWidth === 600);
  }, null, { what: 'the first page\'s balloon text layer drawn over it' });
  // Study, the original as text over the cleaned page: the page's background under its text.
  const study = await reader(t, LAYERS, { readerMode: 'single', readerView: 'study', readerStudyOriginal: 'text', readerStudyDisplay: 'text' });
  const cleanPage = n => {
    const wrap = document.querySelector('.bubble-layer')?.closest('.page-wrap');
    const bg = wrap?.querySelector(':scope > img');
    if (wrap?.dataset.feedbackPage !== String(n) || !bg?.src.startsWith('blob:') || !bg.complete || bg.naturalWidth !== 600 ||
        !wrap.querySelector('.bubble-layer .study-text') || wrap.querySelector('.study-page-bg')) return false;
    const ctx = new OffscreenCanvas(1, 1).getContext('2d');
    ctx.drawImage(bg, -599, -899);
    return ctx.getImageData(0, 0, 1, 1).data.slice(0, 3).every(v => v === 255);
  };
  await until(study, cleanPage, 1, { what: 'one decoded clean page under the original text' });
  await study.keyboard.press('ArrowRight');
  await until(study, cleanPage, 2, { what: 'the next clean page after a turn' });
});

// The library reads a reader's opening makes, each with where the page was when it was asked (the overview, or
// the reader), recorded on the app's own api module.
async function recordReads(page) {
  await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const platform = await import('/app/js/platform.js');
    const reads = (globalThis.__reads = []);
    const wrap = (group, name, label) => {
      const real = group[name];
      group[name] = (...args) => { reads.push({ read: label, gid: String(args[0]), page: args[1] ?? null, at: location.pathname.split('/').pop(), t: performance.now() }); return real(...args); };
    };
    wrap(api.meta, 'get', 'meta');
    wrap(api.pages, 'list', 'list');
    wrap(api.pages, 'dimensions', 'dimensions');
    wrap(api.pages, 'get', 'page');
    wrap(api.derived, 'studyList', 'study');
    wrap(api.personal, 'get', 'marks');
    const kv = platform.kv.get;
    platform.kv.get = (keys, ...rest) => { if (Array.isArray(keys) && keys.includes('readerMode')) reads.push({ read: 'settings', at: location.pathname.split('/').pop(), t: performance.now() }); return kv(keys, ...rest); };
  });
}
const firstPageShown = () => {
  const img = document.querySelector('#stripView > .page-wrap[data-page="1"] img.page-img');
  return !!img && img.getAttribute('src')?.startsWith('blob:') && img.complete && img.naturalWidth > 0;
};

for (const view of ['off', 'study']) test(`resting on Read opens the reader with ${view} selected and reuses every prefetched item`, { skip: !chromePath() }, async (t) => {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.evaluateOnNewDocument(view => {
    localStorage.setItem('shiori:readerMode', JSON.stringify('strip'));
    localStorage.setItem('shiori:readerView', JSON.stringify(view));
  }, view);
  await page.goto(`${origin}/overview?g=${SHAPES}`, { waitUntil: 'load' });
  await until(page, () => !!document.getElementById('readStart'), null, { what: 'the overview\'s Read' });
  await recordReads(page);
  const box = await (await page.$('#readStart')).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await until(page, async () => (await import('/app/js/reader-opening.js')).openingHeld()?.src?.startsWith('blob:'), null, { what: 'the opening read ahead, its first page with it' });
  const ahead = await page.evaluate(() => globalThis.__reads.filter((r) => r.at === 'overview').map((r) => r.read));
  // (Read opens at page 1: where the person left off is not read.)
  for (const read of ['settings', 'meta', 'list', 'dimensions', 'page']) assert.ok(ahead.includes(read), `${read} read ahead on the overview (${ahead})`);
  await page.mouse.down();
  await page.mouse.up();
  await until(page, firstPageShown, null, { what: 'the reader\'s first page' });
  // With Study off its list is first requested from an idle callback.
  // That callback can run either side of the first picture becoming visible.
  assert.equal(ahead.filter(read => read === 'study').length, view === 'study' ? 1 : 0);
  if (view === 'off') await until(page, gid => __reads.some(r => r.gid === gid && r.read === 'study'),
    SHAPES, { what: 'the deferred Study list' });
  const again = await page.evaluate((gid) => globalThis.__reads
    .filter((r) => r.at === 'reader' && (r.read === 'settings' || r.gid === gid) && (r.read !== 'page' || r.page === 1)).map((r) => r.read), SHAPES);
  assert.deepEqual(again, view === 'off' ? ['study'] : [], 'the reader read none of its opening again');
  assert.equal(await page.evaluate(async () => (await import('/app/js/reader-opening.js')).openingHeld()), null, 'taken: nothing left held');
});

test('from the overview: a press with no rest before it begins the opening, and the reader takes it as it is still read', { skip: !chromePath() }, async (t) => {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.evaluateOnNewDocument(() => { localStorage.setItem('shiori:readerMode', JSON.stringify('strip')); });
  await page.goto(`${origin}/overview?g=${SHAPES}`, { waitUntil: 'load' });
  await until(page, () => !!document.getElementById('readStart'), null, { what: 'the overview\'s Read' });
  await recordReads(page);
  await page.click('#readStart');
  await until(page, firstPageShown, null, { what: 'the reader\'s first page' });
  const reads = await page.evaluate((gid) => globalThis.__reads.filter((r) => r.read === 'settings' || r.gid === gid), SHAPES);
  assert.ok(reads.some((r) => r.at === 'overview'), `begun on the overview, as the press began (${JSON.stringify(reads)})`);
  // Each read once, wherever the reader was by then: none of them again by the reader.
  const opening = reads.filter((r) => r.read !== 'page' || r.page === 1).map((r) => r.read);
  for (const read of ['settings', 'meta', 'list', 'dimensions', 'page']) assert.equal(opening.filter((x) => x === read).length, 1, `${read} read once (${opening})`);
});

test('from the overview: what was read ahead is let go when the person goes elsewhere, its first page\'s picture with it', { skip: !chromePath() }, async (t) => {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.goto(`${origin}/overview?g=${SHAPES}`, { waitUntil: 'load' });
  await until(page, () => !!document.getElementById('readStart'), null, { what: 'the overview\'s Read' });
  await page.focus('#readStart');
  await until(page, async () => (await import('/app/js/reader-opening.js')).openingHeld()?.src?.startsWith('blob:'), null, { what: 'the opening read ahead as Read took the focus' });
  const src = await page.evaluate(async () => (await import('/app/js/reader-opening.js')).openingHeld().src);
  assert.equal(await page.evaluate((src) => fetch(src).then(() => true, () => false), src), true, 'its picture held');
  // Elsewhere: the library.
  await page.evaluate(() => document.querySelector('#root > header a.brand-wrap').click());
  await until(page, () => location.pathname.endsWith('/') || location.pathname.endsWith('/library'), null, { what: 'the library' });
  await until(page, async () => (await import('/app/js/reader-opening.js')).openingHeld() === null, null, { what: 'the opening let go' });
  assert.equal(await page.evaluate((src) => fetch(src).then(() => true, () => false), src), false, 'its picture let go (its address revoked)');
});
