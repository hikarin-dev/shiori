// reader-text-frames.browser.mjs — a translation shown as text comes with its page (plans/reader-spec.md §3, §4):
// in single page, double page and the strip, turned or scrolled fast, no frame shows a page's picture without its
// text (the text built, shown in its face, at its scale), and on a first visit the first page waits for its text's
// face rather than showing without it. Single and double page load as the strip does: each page read once and
// decoded once (a decode under way is joined, never asked again), at most a few at a time, nearest first in the
// direction of travel, and what was not begun is dropped when the reader moves on.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const GID = '1790000000951';   // 40 pages translated as text: a cleaned page and three balloons each
const PAGES = 40;
let server, origin, browser;

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ gid, pages }) => {
    const api = await import('/app/js/api.js');
    // A page of its own width (1600 + its number: which page a picture is, read from its size), busy enough
    // that a decode takes a moment.
    const picture = async (n, tint) => {
      const w = 1600 + n, h = 2300, canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext('2d');
      ctx.fillStyle = tint; ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 3000; i++) { ctx.fillStyle = `hsl(${(i * 47 + n * 13) % 360} 60% ${30 + (i * 7) % 50}%)`; ctx.fillRect((i * 97 + n * 31) % w, (i * 61) % h, 24 + (i % 5) * 9, 18 + (i % 7) * 5); }
      return canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
    };
    await api.meta.put({ galleryId: gid, title: { english: 'Text frames fixture' }, numPages: pages, translated: true });
    for (let n = 1; n <= pages; n++) {
      await api.pages.put(gid, n, await picture(n, '#cba'));
      const bubbles = [0, 1, 2].map((i) => {
        const b = { x: 0.1 + i * 0.25, y: 0.1 + i * 0.2, w: 0.22, h: 0.12 };
        return { id: i, box: b, region: b, tr: `Page ${n}, balloon ${i + 1}`, src: 'ことば', style: { fg: [0, 0, 0], bg: [255, 255, 255], strokeWidth: 3, fontSize: 28 } };
      });
      await api.derived.putStudy(gid, n, { bg: await picture(n, '#fff'), page: { w: 1600 + n, h: 2300 }, bubbles });
    }
  }, { gid: GID, pages: PAGES });
  await page.close();
});

after(async () => { await browser?.close(); server?.close(); });

// Runs in the page before anything else: what the test watches.
//   __frames   every frame, each page whose picture is on screen: [page by its picture, its text: 'shown',
//              'none' (no layer, or another page's), 'held' (unseen while its face loads)]; and __unscaled, the
//              frames painted with a page's text not scaled yet: a layer unscaled as the frame begins is looked at
//              again in a task after it (its scale is set by a ResizeObserver, after the frame's layout and before
//              its paint).
//   __decodes  each img.decode() asked: its picture, when, when it ended.
//   __copies   each page asked of the workers that decode pages at screen size (spec §1): its picture (the
//              blob: address read for it).
//   __reads    each page read from the library: its page, when, when it ended (api.pages.get).
//   A face named by the test (__face) is answered 300 ms late, as a first visit fetches it.
function watch({ face, mode }) {
  const w = globalThis;
  w.__frames = []; w.__unscaled = 0; w.__decodes = []; w.__reads = []; w.__copies = [];
  const read = w.fetch;
  w.fetch = function (url, ...rest) {
    if (String(url).startsWith('blob:') && new Error().stack.includes('reader-renditions')) w.__copies.push(String(url));
    return read.call(this, url, ...rest);
  };
  const decode = HTMLImageElement.prototype.decode;
  HTMLImageElement.prototype.decode = function () {
    const d = { src: this.src, t: performance.now(), end: 0 };
    w.__decodes.push(d);
    const p = decode.call(this);
    p.then(() => { d.end = performance.now(); }, () => { d.end = -performance.now(); });
    return p;
  };
  if (face) {
    const fetch = w.fetch;
    w.fetch = (url, ...rest) => (String(url).includes(face) ? new Promise((r) => setTimeout(r, 300)).then(() => fetch(url, ...rest)) : fetch(url, ...rest));
  }
  import('/app/js/api.js').then((api) => {
    const get = api.pages.get;
    api.pages.get = (gid, n, ...rest) => {
      const r = { page: n, t: performance.now(), end: 0 };
      w.__reads.push(r);
      const p = get(gid, n, ...rest);
      p.then(() => { r.end = performance.now(); }, () => { r.end = performance.now(); });
      return p;
    };
  });
  // The strip's rows on screen, as an intersection observer reports them (no layout read in a frame).
  // (The frame drawn before the app's own is drawn again by it: the strip watched is the one in the page.)
  const onScreen = new Set();
  let rows = null, watched = null;
  const pageOf = (img) => img.naturalWidth - 1600;
  const shown = (img) => img.getAttribute('src')?.startsWith('blob:') && img.complete && img.naturalWidth > 1;
  const textOf = (wrap, n) => {
    const layer = wrap?.querySelector(':scope > .bubble-layer');
    if (!layer || (wrap.dataset.feedbackPage && wrap.dataset.feedbackPage !== String(n))) return 'none';
    const texts = [...layer.querySelectorAll('.study-text')];
    if (!texts.length) return 'none';
    return texts.some((t) => t.style.visibility === 'hidden') ? 'held' : 'shown';
  };
  const tick = () => {
    const strip = document.getElementById('stripView');
    if (strip && strip !== watched) {
      watched = strip;
      rows?.disconnect();
      onScreen.clear();
      rows = new IntersectionObserver((entries) => entries.forEach((e) => (e.isIntersecting ? onScreen.add(e.target) : onScreen.delete(e.target))));
      const each = () => strip.querySelectorAll(':scope > .page-wrap').forEach((r) => rows.observe(r));
      new MutationObserver(each).observe(strip, { childList: true });
      each();
    }
    const imgs = mode === 'strip' ? [...onScreen].map((r) => r.querySelector('img.page-img'))
      : (mode === 'single' ? ['mainImg'] : ['imgLeft', 'imgRight']).map((id) => document.getElementById(id));
    const frame = [];
    for (const img of imgs) if (img && shown(img)) frame.push([pageOf(img), textOf(img.parentElement, pageOf(img))]);
    w.__frames.push(frame);
    const unscaled = imgs.map((img) => img?.parentElement?.querySelector(':scope > .bubble-layer'))
      .filter((layer) => layer?.querySelector('.study-text') && !layer.style.getPropertyValue('--pgscale'));
    if (unscaled.length) setTimeout(() => {
      if (unscaled.some((layer) => layer.isConnected && !layer.style.getPropertyValue('--pgscale'))) w.__unscaled++;
    }, 0);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

async function reader(t, settings, { face = '' } = {}) {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.evaluateOnNewDocument((settings) => {
    for (const [key, value] of Object.entries(settings)) localStorage.setItem(`shiori:${key}`, JSON.stringify(value));
  }, { readerView: 'translate', readerTranslateDisplay: 'text', readerFitMode: 'height', ...settings });
  await page.evaluateOnNewDocument(watch, { face, mode: settings.readerMode });
  return page;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function holdKey(page, key, ms, hz = 30) {
  const end = Date.now() + ms;
  while (Date.now() < end) { await page.keyboard.down(key); await sleep(1000 / hz); }
  await page.keyboard.up(key);
}
// The frames that showed a page's picture without its text, and the frames painted with it unscaled.
const bare = (page) => page.evaluate(() => ({
  frames: globalThis.__frames.length,
  shown: globalThis.__frames.filter((f) => f.length).length,
  bare: globalThis.__frames.filter((f) => f.some(([, text]) => text !== 'shown')).map((f) => JSON.stringify(f)).slice(0, 5),
  bareCount: globalThis.__frames.filter((f) => f.some(([, text]) => text !== 'shown')).length,
  unscaled: globalThis.__unscaled,
}));
// Decodes of a picture asked again while one of it was under way.
const askedAgain = (page) => page.evaluate(() => {
  const open = new Map(); let again = 0;
  for (const d of globalThis.__decodes) {
    const end = open.get(d.src);
    if (end != null && (end === 0 || Math.abs(end) > d.t)) again++;
    open.set(d.src, d.end);
  }
  const copies = globalThis.__copies;
  return { asked: globalThis.__decodes.length + copies.length, again, copiesAgain: copies.length - new Set(copies).size };
});

for (const mode of ['single', 'double']) {
  test(`${mode} page, a held key at 30 a second: every page shown comes with its text; each picture decoded once`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { readerMode: mode });
    await page.goto(`${origin}/reader?g=${GID}&page=1`, { waitUntil: 'load' });
    await until(page, () => globalThis.__frames.some((f) => f.length && f.every(([, text]) => text === 'shown')), null, { what: 'the first page and its text' });
    await sleep(500);
    await page.evaluate(() => { globalThis.__frames.length = 0; globalThis.__decodes.length = 0; globalThis.__copies.length = 0; });
    await holdKey(page, 'ArrowRight', 1500);
    await sleep(800);
    const got = await bare(page);
    assert.ok(got.shown > 30, `pages were on screen (${got.shown} of ${got.frames} frames)`);
    assert.deepEqual(got.bare, [], `no frame shows a picture without its text (${got.bareCount} did)`);
    assert.equal(got.unscaled, 0, 'no frame painted a text before its scale');
    const decodes = await askedAgain(page);
    assert.ok(decodes.asked > 10, `pages were decoded ahead (${decodes.asked})`);
    assert.equal(decodes.again, 0, 'no decode asked again while one of the same picture was under way');
    assert.equal(decodes.copiesAgain, 0, 'no page asked twice of the workers that decode at screen size');
  });
}

test('the strip, wheeled fast: every page on screen comes with its text', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { readerMode: 'strip' });
  await page.goto(`${origin}/reader?g=${GID}&page=1`, { waitUntil: 'load' });
  await until(page, () => globalThis.__frames.some((f) => f.length && f.every(([, text]) => text === 'shown')), null, { what: 'the first page and its text' });
  await sleep(500);
  await page.evaluate(() => { globalThis.__frames.length = 0; });
  await page.mouse.move(640, 450);
  const cdp = await page.createCDPSession();
  const end = Date.now() + 1500;
  while (Date.now() < end) {   // 20 screens a second
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 450, deltaX: 0, deltaY: 20 * 900 / 60 });
    await sleep(1000 / 60);
  }
  await cdp.detach();
  await sleep(800);
  const got = await bare(page);
  assert.ok(got.shown > 30, `pages were on screen (${got.shown} of ${got.frames} frames)`);
  assert.deepEqual(got.bare, [], `no frame shows a picture without its text (${got.bareCount} did)`);
  assert.equal(got.unscaled, 0, 'no frame painted a text before its scale');
});

for (const mode of ['single', 'double', 'strip']) {
  test(`${mode}, a first visit with the text's face on its way: the first page shows with its text in that face, never without`, { skip: !chromePath() }, async (t) => {
    const face = `/app/fonts/JetBrainsMono-Regular.woff2?first-visit-${mode}`;
    const page = await reader(t, { readerMode: mode }, { face });
    // The gallery's balloons lettered in a face (seeded for this test: the fixture's other tests have none).
    await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
    await page.evaluate(() => caches.delete('shiori-study-fonts'));
    await page.evaluateOnNewDocument((url) => {
      // Every balloon named in the face as the study list is read.
      import('/app/js/api.js').then((api) => {
        const list = api.derived.studyList;
        api.derived.studyList = async (...args) => {
          const recs = await list(...args);
          for (const rec of recs || []) for (const b of rec.bubbles || []) b.style = { ...(b.style || {}), font: { name: 'Test-Face', url } };
          return recs;
        };
      });
    }, origin + face);
    await page.goto(`${origin}/reader?g=${GID}&page=1`, { waitUntil: 'load' });
    await until(page, () => globalThis.__frames.some((f) => f.length && f.every(([, text]) => text === 'shown')), null, { what: 'the first page and its text' });
    await sleep(500);
    const got = await bare(page);
    assert.deepEqual(got.bare, [], `the first page never shows without its text (${got.bareCount} frames did)`);
    const family = await page.evaluate(() => getComputedStyle(document.querySelector('.bubble-layer .study-text')).getPropertyValue('--study-face'));
    assert.match(family, /shiori-face-/, 'in its face');
  });
}

test('single page: pages are read ahead at most a few at a time, and what was not begun is dropped when the reader moves on', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { readerMode: 'single' });
  await page.goto(`${origin}/reader?g=${GID}&page=1`, { waitUntil: 'load' });
  await until(page, () => globalThis.__frames.some((f) => f.length && f.every(([, text]) => text === 'shown')), null, { what: 'the first page and its text' });
  await sleep(1000);
  await page.evaluate(() => { globalThis.__reads.length = 0; });
  await holdKey(page, 'ArrowRight', 800);
  const at = await page.evaluate(() => performance.now());
  await page.keyboard.press('Home');
  await sleep(1500);
  const reads = await page.evaluate(() => globalThis.__reads);
  // At once: the reach's four, and the page (or spread) turned to, read beside them.
  let most = 0;
  for (const r of reads) most = Math.max(most, reads.filter((o) => o.t <= r.t && (!o.end || o.end > r.t)).length);
  assert.ok(most <= 6, `at most six pages read at once (${most})`);
  const ahead = reads.filter((r) => r.t < at).map((r) => r.page);
  assert.ok(Math.max(...ahead) > 15, `the held key read ahead (to page ${Math.max(...ahead)})`);
  // (From a quarter of a second at rest on, the thumbnails' warm-up reads the pages it has none of: not the turns'.)
  const after = reads.filter((r) => r.t > at + 5 && r.t < at + 250).map((r) => r.page);
  assert.deepEqual(after.filter((n) => n > 5), [], `after the jump back to page 1 nothing far ahead of the old page was read (${after.join(', ')})`);
});
