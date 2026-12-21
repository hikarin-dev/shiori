// reader-display-size.browser.mjs — pages at screen size (plans/reader-spec.md §1): each page shown smaller
// than its pixels is drawn from a copy decoded at its box's size in device pixels, never larger than the
// page, in the strip, single and double page, at any pixel ratio; the copy lies exactly where the page does,
// and a translation's text on it where it was. Zooming in never shows a frame of a copy drawn larger than it
// was made (the original shows until a copy at the new size is made). The Debug switch off decodes every page
// in full, as before.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { layerWatch } from './layers.mjs';

const BIG = '1790000000961';     // 8 pages of 2400 × 3200, busy to the pixel, the last two with a translation
const SMALL = '1790000000962';   // 4 pages of 500 × 700: smaller than any box they are shown in
let server, origin, browser;

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ big, small }) => {
    const api = await import('/app/js/api.js');
    const picture = async (w, h, n) => {
      const canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext('2d');
      ctx.fillStyle = '#eee'; ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 4000; i++) { ctx.fillStyle = `hsl(${(i * 47 + n * 13) % 360} 60% ${30 + (i * 7) % 50}%)`; ctx.fillRect((i * 97 + n * 31) % w, (i * 61) % h, 6 + (i % 5) * 9, 4 + (i % 7) * 5); }
      return canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
    };
    await api.meta.put({ galleryId: big, title: { english: 'Display size fixture' }, numPages: 8, translated: true });
    for (let n = 1; n <= 8; n++) {
      await api.pages.put(big, n, await picture(2400, 3200, n));
      if (n < 7) continue;
      const bubbles = [0, 1, 2].map((i) => {
        const b = { x: 0.1 + i * 0.25, y: 0.1 + i * 0.2, w: 0.22, h: 0.12 };
        return { id: i, box: b, region: b, tr: `Page ${n}, balloon ${i + 1}`, src: 'ことば', style: { fg: [0, 0, 0], bg: [255, 255, 255], strokeWidth: 3, fontSize: 28 } };
      });
      await api.derived.putStudy(big, n, { bg: await picture(2400, 3200, n + 100), page: { w: 2400, h: 3200 }, bubbles });
    }
    await api.meta.put({ galleryId: small, title: { english: 'Small pages fixture' }, numPages: 4 });
    for (let n = 1; n <= 4; n++) await api.pages.put(small, n, await picture(500, 700, n));
  }, { big: BIG, small: SMALL });
  await page.close();
});

after(async () => { await browser?.close(); server?.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reader(t, { mode = 'strip', at = 2, gallery = BIG, scale = 1, displaySize = true, view = 'off', viewport = { width: 1280, height: 900 } } = {}) {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.setViewport({ ...viewport, deviceScaleFactor: scale });
  await page.evaluateOnNewDocument((settings) => {
    for (const [key, value] of Object.entries(settings)) if (value !== undefined) localStorage.setItem(`shiori:${key}`, JSON.stringify(value));
    globalThis.__decodes = [];
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () { globalThis.__decodes.push(this.src); return decode.call(this); };
  }, { readerMode: mode, readerFitMode: 'height', readerThumbsOpen: false, readerView: view, readerTranslateDisplay: 'text', readerDisplaySize: displaySize });
  await page.goto(`${origin}/reader?g=${gallery}&page=${at}`, { waitUntil: 'load' });
  return page;
}

// Each page on screen: its box (CSS px), the pixel ratio, its copy's canvas (its pixels, where it lies) if one
// shows, whether the <img> is hidden under it, the page's own pixels.
function shown(mode) {
  const imgs = mode === 'strip'
    ? [...document.querySelectorAll('#stripView img.page-img')].filter((img) => { const r = img.getBoundingClientRect(); return img.getAttribute('src') && r.bottom > 0 && r.top < innerHeight; })
    : (mode === 'single' ? [document.getElementById('mainImg')] : [document.getElementById('imgLeft'), document.getElementById('imgRight')]).filter((img) => img?.getAttribute('src') && img.offsetWidth);
  return imgs.map((img) => {
    const r = img.getBoundingClientRect();
    const canvas = img.classList.contains('page-rendered') ? img.parentElement.querySelector(':scope > .page-rendition > canvas') : null;
    const c = canvas?.getBoundingClientRect();
    // The device pixels the browser paints the box at: its edges in the document rounded to the screen's pixels
    // (laid out in 64ths of a device pixel, halves up; a CSS figure read back is put on that grid first).
    const d = devicePixelRatio, x = r.left + scrollX, y = r.top + scrollY;
    const grid = (v) => Math.round(v * d * 64), edge = (v) => Math.round(grid(v) / 64);
    const device = [edge(x + r.width) - edge(x), edge(y + r.height) - edge(y)];
    return { box: [r.left, r.top, r.width, r.height], device, dpr: d, natural: [img.naturalWidth, img.naturalHeight],
      opacity: getComputedStyle(img).opacity, canvas: canvas ? { px: [canvas.width, canvas.height], at: [c.left, c.top, c.width, c.height], settling: canvas.classList.contains('settling') } : null };
  });
}
// A copy fits its page: its pixels the device pixels the browser paints the box at, exactly, drawn in the
// box itself (so 1:1), never more pixels than the page has.
function fitsProblem(s) {
  const [left, top, w, h] = s.box, d = s.dpr;
  const c = s.canvas;
  if (!c) return 'no copy';
  if (c.settling) return 'drawn at another size';
  if (c.px[0] !== s.device[0] || c.px[1] !== s.device[1]) return `copy ${c.px} for a box painted at ${s.device} device px (${w * d}×${h * d})`;
  if (c.px[0] > s.natural[0] || c.px[1] > s.natural[1]) return `copy ${c.px} larger than the page ${s.natural}`;
  if (Math.abs(c.at[0] - left) > 0.01 || Math.abs(c.at[1] - top) > 0.01) return `copy at ${c.at.slice(0, 2)}, page at ${left},${top}`;
  if (Math.abs(c.at[2] - w) > 0.01 || Math.abs(c.at[3] - h) > 0.01) return `copy drawn at ${c.at.slice(2)}, page ${w}×${h}`;
  if (s.opacity !== '0') return 'the page under its copy is shown';
  return null;
}
const allCopies = (page, mode, count) => until(page, ({ mode, count }) => {
  const list = (0, eval)(`(${globalThis.__shown})`)(mode);
  return list.length >= count && list.every((s) => s.canvas && !s.canvas.settling) && list;
}, { mode, count }, { what: `${count} pages on screen drawn from copies` });

async function install(page) {
  await page.evaluate((src) => { globalThis.__shown = src; }, shown.toString());
}

for (const scale of [1, 1.25, 1.5]) {
  for (const [mode, count] of [['strip', 1], ['single', 1], ['double', 2]]) {
    test(`${mode}, pixel ratio ${scale}: each page is drawn from a copy at its box's device size, where the page lies`, { skip: !chromePath() }, async (t) => {
      const page = await reader(t, { mode, scale });
      await install(page);
      const list = await allCopies(page, mode, count);
      for (const s of list) assert.equal(fitsProblem(s), null, JSON.stringify(s));
      // Pages are read and decoded ahead as copies, not in full: the original of a page not on screen is
      // never decoded.
      await sleep(800);
      const decodedAway = await page.evaluate(() => {
        const onScreen = new Set([...document.querySelectorAll('#stripView img.page-img, #mainImg, .dImg')].filter((img) => { const r = img.getBoundingClientRect(); return img.offsetWidth && r.bottom > 0 && r.top < innerHeight; }).map((img) => img.src));
        return globalThis.__decodes.filter((src) => src.startsWith('blob:') && !onScreen.has(src)).length;
      });
      assert.equal(decodedAway, 0, 'no page off screen decoded in full');
    });
  }
}

test('a phone (384 px wide at a pixel ratio of 3.75): the strip\'s pages drawn from copies at their device size', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { mode: 'strip', scale: 3.75, viewport: { width: 384, height: 800 } });
  await install(page);
  const list = await allCopies(page, 'strip', 1);
  for (const s of list) assert.equal(fitsProblem(s), null, JSON.stringify(s));
});

// A canvas the compositor draws is a layer of its own, and lifts what is painted over it (the bars, the side
// controls, a translation's text) onto layers too: their words smoothed otherwise (rule 29, reader-layers).
test('the copies are painted with the page: none is a layer of its own, nothing over them lifted', { skip: !chromePath() }, async (t) => {
  const layersOf = async (displaySize) => {
    const page = await reader(t, { mode: 'strip', displaySize });
    await install(page);
    if (displaySize !== false) await allCopies(page, 'strip', 1);
    else await until(page, () => document.querySelector('#stripView img.page-img[src]')?.naturalWidth > 0, null, { what: 'the pages' });
    await sleep(500);
    const watch = await layerWatch(page);
    const list = (await watch.read()).map((l) => `${l.who} [${l.why.join(', ')}]`);
    await watch.close();
    return list;
  };
  const copies = await layersOf(true), originals = await layersOf(false);
  assert.deepEqual(copies.filter((l) => /canvas/i.test(l)), [], 'no copy on a layer');
  assert.deepEqual(copies, originals, 'the same layers as with the originals');
});

test('pages smaller than their box are shown from the original: never a copy larger than the page', { skip: !chromePath() }, async (t) => {
  for (const mode of ['strip', 'single']) {
    const page = await reader(t, { mode, gallery: SMALL });
    await install(page);
    await until(page, (mode) => { const l = (0, eval)(`(${globalThis.__shown})`)(mode); return l.length && l.every((s) => s.natural[0] > 0) && l; }, mode, { what: 'the pages shown' });
    await sleep(800);
    const list = await page.evaluate((mode) => (0, eval)(`(${globalThis.__shown})`)(mode), mode);
    for (const s of list) {
      assert.ok(s.box[3] * s.dpr > s.natural[1], `${mode}: the page is shown larger than its pixels (${s.box[3]} for ${s.natural[1]})`);
      assert.equal(s.canvas, null, `${mode}: no copy`);
      assert.equal(s.opacity, '1', `${mode}: the original shows`);
    }
    assert.equal(await page.evaluate(() => document.querySelectorAll('.page-rendition').length), 0, `${mode}: no copy made`);
  }
});

// After each frame (a task after its animation frame: the box observers have run, as for the frame painted),
// every page on screen is either its original or a copy that fits its box as it is then.
function watchFrames(mode) {
  const w = globalThis;
  w.__soft = []; w.__frames = 0; w.__watching = true;
  const list = (0, eval)(`(${w.__shown})`);
  const tick = () => {
    if (!w.__watching) return;
    setTimeout(() => {
      w.__frames++;
      for (const s of list(mode)) {
        if (!s.canvas) continue;
        if (s.canvas.settling || s.canvas.px[0] !== s.device[0] || s.canvas.px[1] !== s.device[1]) w.__soft.push({ frame: w.__frames, device: s.device, px: s.canvas.px, settling: s.canvas.settling });
      }
    }, 0);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

for (const mode of ['single', 'strip']) {
  test(`${mode}: zooming in never shows a copy drawn larger than it was made; a copy at the new size follows`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { mode, scale: 1.25 });
    await install(page);
    await allCopies(page, mode, 1);
    await sleep(1200);   // at rest: the originals of the pages on screen decoded, as a zoom finds them
    await page.evaluate(watchFrames, mode);
    for (let k = 0; k < 3; k++) { await page.keyboard.press('e'); await sleep(120); }
    const after = await allCopies(page, mode, 1);
    await page.evaluate(() => { globalThis.__watching = false; });
    const soft = await page.evaluate(() => globalThis.__soft);
    assert.deepEqual(JSON.stringify(soft.slice(0, 5)), '[]', `no frame showed a copy at another size (${soft.length} did)`);
    for (const s of after) assert.equal(fitsProblem(s), null, JSON.stringify(s));
    assert.ok(await page.evaluate(() => globalThis.__frames) > 5, 'frames were watched');
  });
}

test('a translation\'s text lies on the page as it does with the originals', { skip: !chromePath() }, async (t) => {
  const where = async (displaySize) => {
    const page = await reader(t, { mode: 'single', at: 7, view: 'translate', displaySize });
    await install(page);
    if (displaySize !== false) await allCopies(page, 'single', 1);
    await until(page, () => document.getElementById('mainImg').parentElement.querySelectorAll(':scope > .bubble-layer .study-text').length === 3, null, { what: 'the page\'s text' });
    await sleep(500);
    return page.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map((x) => Math.round(x * 100) / 100); };
      const img = document.getElementById('mainImg');
      const canvas = img.parentElement.querySelector(':scope > .page-rendition > canvas');
      return { img: r(img), canvas: canvas ? r(canvas).slice(0, 2) : null, layer: r(img.parentElement.querySelector(':scope > .bubble-layer')), texts: [...img.parentElement.querySelectorAll('.study-text')].map(r) };
    });
  };
  const copies = await where(true), originals = await where(false);
  assert.deepEqual(copies.canvas, copies.img.slice(0, 2), 'the copy lies where the page does');
  assert.equal(originals.canvas, null, 'switched off: no copy');
  assert.deepEqual(copies.img, originals.img, 'the page lies where it did');
  assert.deepEqual(copies.layer, originals.layer, 'the text layer lies where it did');
  assert.deepEqual(copies.texts, originals.texts, 'every text lies where it did');
});

test('the Debug switch off: every page decoded in full, as before; switched on and off again in place', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { mode: 'double', displaySize: false });
  await install(page);
  await until(page, () => { const l = (0, eval)(`(${globalThis.__shown})`)('double'); return l.length === 2 && l.every((s) => s.natural[0] > 0) && l; }, null, { what: 'the spread' });
  await sleep(800);
  assert.equal(await page.evaluate(() => document.querySelectorAll('.page-rendition').length), 0, 'no copy made');
  const decoded = await page.evaluate(() => globalThis.__decodes.filter((s) => s.startsWith('blob:')).length);
  assert.ok(decoded >= 2, `the pages are decoded in full (${decoded})`);
  // Reader settings → Display → Debug → "Pages at screen size", pressed as a person presses it.
  const flip = async (on) => {
    await page.evaluate(() => (document.body.classList.contains('reader-side-nav') ? document.getElementById('snSettings') : document.getElementById('readerSettingsBtn')).click());
    await page.waitForSelector('[data-reader-part="settings"]');
    await page.$eval('[role="tab"][data-rs-tab="display"]', (tab) => tab.click());
    assert.equal(await page.$eval('#readerDisplaySize', (input) => input.checked), !on);
    await (await page.evaluateHandle(() => document.getElementById('readerDisplaySize').parentElement.querySelector('[role="switch"]'))).click();
    await page.$eval('#readerSettingsClose', (button) => button.click());
    await until(page, () => !document.querySelector('[data-reader-part="settings"]'), null, { what: 'reader settings closed' });
  };
  await flip(true);
  for (const s of await allCopies(page, 'double', 2)) assert.equal(fitsProblem(s), null, JSON.stringify(s));
  assert.equal(await page.evaluate(() => localStorage.getItem('shiori:readerDisplaySize')), 'true');
  await flip(false);
  await until(page, () => !document.querySelector('.page-rendition') && !document.querySelector('img.page-rendered'), null, { what: 'the copies gone, the originals shown' });
});
