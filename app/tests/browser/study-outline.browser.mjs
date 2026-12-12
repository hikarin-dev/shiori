// study-outline.browser.mjs — a study text's outline, in Chrome. It is the text again as SVG beneath
// the DOM text, with round joins, so a thick outline never covers a neighbouring line's glyphs (an
// HTML text stroke covered the line above with the line below's ring, and mitred corners into
// spikes). Its box is inert, so find-in-page finds the text once. It follows the page's zoom, waits
// for hidden text to be shown, and gets narrower strokes beneath when it is thick enough to fold open
// around dots and curls. And an original's emphasis group (!!, ??) paints in its face.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

let server, origin, browser;

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

// Runs in the page: a page-sized layer holding study texts built by the reader's own builders —
// red text on two lines with a thick outline in the page's own grey (so it shows only where it
// covers), a vertical original with furigana and a ?? group, and black text with its thin white halo —
// plus one hidden translation.
async function mount() {
  const study = await import('/app/js/reader-study.js');
  const layer = document.createElement('div');
  layer.className = 'bubble-layer';
  layer.style.setProperty('--pgscale', '1');
  const fg = layer.appendChild(document.createElement('div'));
  fg.className = 'bubble-fg';
  const wrap = document.createElement('div');
  wrap.className = 'page-wrap';
  Object.assign(wrap.style, { position: 'fixed', left: '0', top: '0', width: '900px', height: '600px', zIndex: 1000, background: '#ccc' });
  wrap.appendChild(layer);
  document.body.appendChild(wrap);
  const box = (x, y, w, h) => ({ x: x / 900, y: y / 600, w: w / 900, h: h / 600 });
  const thick = study._buildStudyText({ tr: 'MANY\nVIVID WAYS', box: box(20, 20, 400, 200),
    style: { fg: [255, 0, 0], bg: [204, 204, 204], strokeWidth: 20, fontSize: 30 } }, true, 900);
  const original = study._buildStudySrc({ src: '悪いんだ\nから??', box: box(450, 20, 200, 300),
    furi: [[['悪', 'わる'], ['いんだ', '']], [['から??', '']]],
    style: { dir: 'v', fg: [0, 0, 0], bg: [255, 255, 255], strokeWidth: 6, srcFontSize: 40 } }, true, { w: 900 }, { furi: true, lang: 'ja' });
  const thin = study._buildStudyText({ tr: 'Thin halo', box: box(20, 300, 300, 80),
    style: { fg: [0, 0, 0], bg: [0, 0, 0], fontSize: 30 } }, true, 900);
  const hidden = study._buildStudyText({ tr: 'Later', box: box(20, 420, 300, 80),
    style: { fg: [0, 0, 0], bg: [255, 255, 255], strokeWidth: 4, fontSize: 30 } }, true, 900);
  hidden.style.display = 'none';
  thick.id = 'thick'; original.id = 'original'; thin.id = 'thin'; hidden.id = 'hidden';
  fg.append(thick, original, thin, hidden);
  await document.fonts.ready;
}

// Runs in the page: how many of a screenshot's pixels are the text's pure red.
async function redPixels(png) {
  const img = new Image();
  img.src = `data:image/png;base64,${png}`;
  await img.decode();
  const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d');
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 230 && d[i + 1] < 25 && d[i + 2] < 25) n++;
  return n;
}

test('the outline is SVG text under the DOM text, with round joins, covering none of it', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/reader`, { waitUntil: 'load' });
  await page.evaluate(mount);
  await until(page, () => ['thick', 'original', 'thin'].every(id => document.querySelector(`#${id} > .study-outline`)),
    null, { what: 'the shown texts\' outlines' });

  const look = await page.evaluate(() => [...document.querySelectorAll('.study-text:not(#hidden)')].map(el => {
    const outline = el.firstElementChild, svg = outline.firstElementChild, cs = getComputedStyle(svg);
    return { id: el.id, first: outline.classList.contains('study-outline'), inert: outline.inert,
      domStroke: getComputedStyle(el).webkitTextStrokeWidth,
      join: cs.strokeLinejoin, stroke: cs.stroke, fill: cs.fill, width: parseFloat(svg.style.strokeWidth),
      runs: svg.querySelectorAll('text').length, narrower: svg.querySelectorAll('use').length };
  }));
  assert.deepEqual(look.map(l => [l.id, l.first, l.inert, l.domStroke, l.join]), [
    ['thick', true, true, '0px', 'round'], ['original', true, true, '0px', 'round'], ['thin', true, true, '0px', 'round']]);
  assert.deepEqual(look.map(l => [l.stroke, l.fill]), [['rgb(204, 204, 204)', 'rgb(204, 204, 204)'],
    ['rgb(255, 255, 255)', 'rgb(255, 255, 255)'], ['rgb(255, 255, 255)', 'rgb(255, 255, 255)']]);
  assert.deepEqual(look.map(l => [l.width, l.runs]), [[40, 2], [12, 5], [3, 1]],
    'the ring doubled into a stroke; a run per line, column, reading and group');
  // 20 px out on 30 px text is 6.7 tenths of an em: six narrower strokes beneath; a thin halo needs none.
  assert.deepEqual(look.map(l => l.narrower), [6, 1, 0]);

  // The outline, the page's grey, changes no pixel unless it covers text: the lower line's ring lies
  // under the upper line, not over it.
  const clip = await page.evaluate(() => { const r = document.getElementById('thick').getBoundingClientRect();
    return { x: r.x - 20, y: r.y - 20, width: r.width + 40, height: r.height + 40 }; });
  const withOutline = await page.evaluate(redPixels, await page.screenshot({ clip, encoding: 'base64' }));
  const hideOutline = await page.addStyleTag({ content: '.study-outline { visibility: hidden }' });
  const withoutOutline = await page.evaluate(redPixels, await page.screenshot({ clip, encoding: 'base64' }));
  assert.ok(withoutOutline > 1000, `the text is on screen (${withoutOutline} red pixels)`);
  assert.equal(withOutline, withoutOutline, 'the outline covers no text');
  await hideOutline.evaluate(tag => tag.remove());

  // The outline's copy of the text is out of find-in-page (window.find searches as it does): with
  // the text itself hidden, only the copy could be found — and it is once its box isn't inert.
  const find = () => page.evaluate(() => ['VIVID', 'いんだ', 'halo'].map(word => {
    getSelection().removeAllRanges();
    return window.find(word, false, false, true);
  }));
  await page.addStyleTag({ content: '.study-text-content { visibility: hidden }' });
  assert.deepEqual(await find(), [false, false, false], 'the outline\'s copy is not found');
  await page.evaluate(() => document.querySelectorAll('.study-outline').forEach(o => { o.inert = false; }));
  assert.deepEqual(await find(), [true, true, true], 'not inert, it would be');

  const problems = [...page.problems];
  await page.close();
  assert.deepEqual(problems, [], 'the page left nothing unhandled');
});

test('the outline follows the page\'s zoom and waits for hidden text to be shown', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/reader`, { waitUntil: 'load' });
  await page.evaluate(mount);
  await until(page, () => document.querySelector('#thick > .study-outline'), null, { what: 'the outline' });
  assert.equal(await page.evaluate(() => document.querySelector('#hidden > .study-outline')), null, 'hidden text has no outline yet');

  await page.evaluate(() => {
    document.querySelector('.bubble-layer').style.setProperty('--pgscale', '1.5');
    document.getElementById('hidden').style.display = '';
  });
  await until(page, () => parseFloat(document.querySelector('#thick > .study-outline > svg').style.strokeWidth) === 60,
    null, { what: 'the outline drawn again at the new zoom' });
  const fit = await page.evaluate(() => {
    const el = document.getElementById('thick'), r = el.getBoundingClientRect();
    return { viewBox: el.querySelector('.study-outline > svg').getAttribute('viewBox'), box: `0 0 ${r.width} ${r.height}`,
      shown: !!document.querySelector('#hidden > .study-outline') };
  });
  assert.equal(fit.viewBox, fit.box, 'the outline spans its text\'s box at the new size');
  assert.equal(fit.shown, true, 'shown text gets its outline');

  const problems = [...page.problems];
  await page.close();
  assert.deepEqual(problems, [], 'the page left nothing unhandled');
});

// Runs in the page: how many of a screenshot's pixels are dark, as black text is.
async function darkPixels(png) {
  const img = new Image();
  img.src = `data:image/png;base64,${png}`;
  await img.decode();
  const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d');
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 240) n++;
  return n;
}

test('an emphasis group in the original\'s face paints in its column', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/reader`, { waitUntil: 'load' });
  await page.evaluate(mount);
  // Fitting ?? into one cell, Chrome asked Yasashisa Antique for half-width forms, which are blank
  // (Firefox did so for every pair, !! included).
  const clip = await page.evaluate(() => { const r = document.querySelector('#original .study-combined').getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  const dark = await page.evaluate(darkPixels, await page.screenshot({ clip, encoding: 'base64' }));
  assert.ok(dark > 40, `the ?? group is drawn (${dark} dark pixels in its cell)`);

  const problems = [...page.problems];
  await page.close();
  assert.deepEqual(problems, [], 'the page left nothing unhandled');
});

// ── On its glyphs at every zoom ──
// Chrome draws an SVG's box from a whole device pixel and the DOM text where it falls, so at most zooms and pixel
// ratios the outline sat up to 1.1 device pixels off its text (3.4 under ruby; plans/reader-optimization-probes
// outline-align.ts). Measured at true device scales (Chrome launched with --force-device-scale-factor: an emulated
// pixel ratio draws otherwise), at the reader's zoom steps (the page's width × the step), on the screen's pixels: the
// DOM's glyphs (the outline hidden) against the outline's own glyph shapes (its stroke off, the DOM text hidden),
// each one's ink by its darkness-weighted centre.
const ALIGN_SCALES = [1.25, 1.75, 0.67];
const ALIGN_ZOOMS = [0.5, 0.9, 1.1, 2.5, 3];

// Runs in the page: a page-wrap scaled as the reader scales its pages (its layer's scale from its width), centred
// across the window as a page is, with a thin halo, a thick ring, an original and a vertical original with
// furigana, in the reader's own faces.
async function mountScaled() {
  const study = await import('/app/js/reader-study.js');
  const wrap = document.createElement('div');
  wrap.className = 'page-wrap';
  wrap.id = 'wrap';
  Object.assign(wrap.style, { position: 'absolute', left: 'calc(50% - 450px)', top: '0', width: '900px', height: '600px', zIndex: 1000, background: '#fff' });
  const layer = wrap.appendChild(document.createElement('div'));
  layer.className = 'bubble-layer';
  const fg = layer.appendChild(document.createElement('div'));
  fg.className = 'bubble-fg';
  study._syncLayerScale(layer, wrap, 900);
  document.body.appendChild(wrap);
  const box = (x, y, w, h) => ({ x: x / 900, y: y / 600, w: w / 900, h: h / 600 });
  const texts = {
    halo: study._buildStudyText({ tr: 'Where did you go?\nWait for me, I said', box: box(20, 20, 300, 130), style: { fg: [0, 0, 0], fontSize: 22 } }, true, 900),
    thick: study._buildStudyText({ tr: 'REALLY QUIET\nOVER THERE!', box: box(340, 20, 260, 120), style: { fg: [230, 20, 20], bg: [0, 0, 0], strokeWidth: 6, fontSize: 26 } }, true, 900),
    src: study._buildStudySrc({ src: 'いったい何を\n言ってるの？', box: box(340, 170, 260, 110), style: { fg: [0, 0, 0], bg: [255, 255, 255], strokeWidth: 3, srcFontSize: 24 } }, true, { w: 900 }, { lang: 'ja' }),
    vertical: study._buildStudySrc({ src: '悪いんだ\nからね!!', box: box(640, 20, 110, 330), furi: [[['悪', 'わる'], ['いんだ', '']], [['からね!!', '']]],
      style: { dir: 'v', fg: [0, 0, 0], bg: [255, 255, 255], strokeWidth: 3, srcFontSize: 30 } }, true, { w: 900 }, { furi: true, lang: 'ja' }),
  };
  for (const [id, el] of Object.entries(texts)) { el.id = id; fg.appendChild(el); }
  await document.fonts.ready;
}

// Runs in the page: where two screenshots' ink sits apart, in device pixels (their darkness-weighted centres).
async function inkApart(a, b) {
  const ink = async (png) => {
    const img = new Image(); img.src = `data:image/png;base64,${png}`; await img.decode();
    const c = new OffscreenCanvas(img.width, img.height).getContext('2d'); c.drawImage(img, 0, 0);
    const d = c.getImageData(0, 0, img.width, img.height).data;
    let sx = 0, sy = 0, s = 0;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const v = Math.max(0, 255 - (d[i] + d[i + 1] + d[i + 2]) / 3);
      sx += v * (p % img.width); sy += v * Math.floor(p / img.width); s += v;
    }
    return [sx / s, sy / s];
  };
  const [p, q] = [await ink(a), await ink(b)];
  return Math.hypot(q[0] - p[0], q[1] - p[1]);
}

async function offsets(page, label) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const out = [];
  for (const id of ['halo', 'thick', 'src', 'vertical']) {
    const clip = await page.evaluate((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.x - 12, y: r.y - 12, width: r.width + 24, height: r.height + 24 }; }, id);
    // (captureBeyondViewport off: on, the capture resizes the page for a moment, and the outlines are drawn again under it.)
    const dom = await page.addStyleTag({ content: '#wrap .study-outline { visibility: hidden } #wrap .study-text { color: #000 !important }' });
    const a = await page.screenshot({ clip, encoding: 'base64', captureBeyondViewport: false });
    await dom.evaluate((tag) => tag.remove());
    const svg = await page.addStyleTag({ content: '#wrap .study-text-content { visibility: hidden } #wrap .study-outline > svg { stroke: none !important; fill: #000 !important } #wrap .study-outline use { display: none }' });
    const b = await page.screenshot({ clip, encoding: 'base64', captureBeyondViewport: false });
    await svg.evaluate((tag) => tag.remove());
    out.push([`${label} ${id}`, Math.round(await page.evaluate(inkApart, a, b) * 100) / 100]);
  }
  return out;
}

test('the outline lies on its glyphs at every zoom step and pixel ratio, horizontal and vertical, and after the window moves it', { skip: !chromePath() }, async () => {
  const puppeteer = (await import('puppeteer-core')).default;
  const off = [];
  for (const scale of ALIGN_SCALES) {
    const scaled = await puppeteer.launch({ executablePath: chromePath(), headless: true, defaultViewport: null,
      args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions', `--force-device-scale-factor=${scale}`, '--window-size=1401,900'] });
    try {
      const page = await scaled.newPage();
      const problems = [];
      page.on('pageerror', (e) => problems.push(String(e?.message || e)));
      await page.goto(`${origin}/reader`, { waitUntil: 'load' });
      await page.evaluate(mountScaled);
      for (const zoom of ALIGN_ZOOMS) {
        await page.evaluate((w, h) => { const wrap = document.getElementById('wrap'); wrap.style.width = `${w}px`; wrap.style.height = `${h}px`; wrap.style.left = `calc(50% - ${w / 2}px)`; }, 900 * zoom, 600 * zoom);
        off.push(...await offsets(page, `scale ${scale} zoom ${zoom}`));
      }
      // The window a pixel narrower: the page, centred, moves by half a pixel and keeps its size.
      const cdp = await page.createCDPSession();
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 1400 } });
      await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
      off.push(...await offsets(page, `scale ${scale} zoom 3, the window moved`));
      assert.deepEqual(problems, []);
    } finally { await scaled.close(); }
  }
  const apart = off.filter(([, d]) => d >= 0.9);
  assert.deepEqual(apart, [], 'every outline within 0.9 device pixels of its glyphs');
});

// ── Drawn once, near the screen ──
// An outline costs a layout of its SVG text, a thick one a layout for each narrower stroke beneath it, so each is
// drawn once for its size: a zoom step draws the texts within a screen and a half of the screen, the rest as they come
// near; and a text whose layer gets its scale after it is built is drawn once, at that scale.
async function mountTall() {
  const study = await import('/app/js/reader-study.js');
  // The texts' face in first, its arrival told (a face arriving draws the outlines set in it again).
  await document.fonts.load('26px "CC Victory Speech"', 'Text 0123456789');
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const wrap = document.createElement('div');
  wrap.className = 'page-wrap';
  wrap.id = 'tall';
  const h = innerHeight * 6;
  Object.assign(wrap.style, { position: 'absolute', left: '0', top: '0', width: '900px', height: `${h}px`, background: '#fff' });
  const layer = wrap.appendChild(document.createElement('div'));
  layer.className = 'bubble-layer';
  const fg = layer.appendChild(document.createElement('div'));
  fg.className = 'bubble-fg';
  // One text every half a screen down the page, thick enough for narrower strokes beneath.
  const count = 12;
  for (let i = 0; i < count; i++) {
    const el = study._buildStudyText({ tr: `Text ${i}`, box: { x: 0.1, y: (i * innerHeight / 2 + 40) / h, w: 0.4, h: 80 / h },
      style: { fg: [0, 0, 0], bg: [255, 255, 255], strokeWidth: 14, fontSize: 26 } }, true, 900);
    el.id = `t${i}`;
    fg.appendChild(el);
  }
  globalThis.__drawn = {};
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.classList?.contains('study-outline')) globalThis.__drawn[n.parentNode.id] = (globalThis.__drawn[n.parentNode.id] || 0) + 1;
  }).observe(fg, { childList: true, subtree: true });
  document.body.appendChild(wrap);
  study._syncLayerScale(layer, wrap, 900);
  await document.fonts.ready;
}

test('an outline is drawn once for its size, and only near the screen; the rest as they come near', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/reader`, { waitUntil: 'load' });
  await page.evaluate(mountTall);
  const frames = (n) => page.evaluate((n) => new Promise((r) => { const step = () => (n-- ? requestAnimationFrame(step) : r()); step(); }), n);
  await frames(4);
  // Built before its layer had its scale: each near one drawn once, at that scale; within a screen and a half of
  // the screen (0.9 screens is 1.8 texts a screen: t0–t4), the rest not yet.
  const drawn = () => page.evaluate(() => { const d = globalThis.__drawn; globalThis.__drawn = {}; return d; });
  const first = await drawn();
  const near = ['t0', 't1', 't2', 't3', 't4'];
  assert.deepEqual(Object.keys(first).sort(), near, 'the texts within a screen and a half drawn, none further');
  assert.ok(Object.values(first).every((n) => n === 1), `each drawn once (${JSON.stringify(first)})`);
  // Four zoom steps: each draws the near texts once more, and none further.
  for (const w of [990, 1080, 1170, 1260]) {
    await page.evaluate((w) => { document.getElementById('tall').style.width = `${w}px`; }, w);
    await frames(2);
    const step = await drawn();
    assert.deepEqual(Object.keys(step).sort(), near, `a zoom step draws the near texts only (${JSON.stringify(step)})`);
    assert.ok(Object.values(step).every((n) => n === 1), `each once (${JSON.stringify(step)})`);
  }
  // Scrolled down to the far ones: each drawn as it comes near, at the page's size now.
  await page.evaluate(() => scrollTo(0, innerHeight * 4));
  await frames(4);
  await until(page, () => ['t9', 't10', 't11'].every((id) => document.querySelector(`#${id} > .study-outline`)), null, { what: 'the far texts drawn' });
  const far = await page.evaluate(() => ['t9', 't10', 't11'].map((id) => {
    const el = document.getElementById(id), r = el.getBoundingClientRect();
    return el.querySelector('.study-outline > svg').getAttribute('viewBox') === `0 0 ${r.width} ${r.height}`;
  }));
  assert.deepEqual(far, [true, true, true], 'drawn for the size they have now');
  const problems = [...page.problems];
  await page.close();
  assert.deepEqual(problems, [], 'the page left nothing unhandled');
});
