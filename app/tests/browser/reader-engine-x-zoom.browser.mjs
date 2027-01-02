// reader-engine-x-zoom.browser.mjs — the experimental reader engine sizes and places the pages as the reader's own
// engine does at every zoom step (the owner, 2026-12-15: "at 100% the page no longer fills the reading area edge to
// edge in width"): fitted to the height and to the width, zoomed from a fit by the keys and the side's − and +,
// Ctrl+0 back to 100 %, Ctrl and + or −; in the strip, single and double page; the progress bar on each edge; the
// window's own scrollbar and the drawn one; at a pixel ratio of 1 and 1.25. The same page boxes, to a CSS pixel,
// and the same % on the side.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { startServer, chromePath, openPage, until } from './harness.mjs';

const GID = '1790000000981', N = 8;
const SCALES = [1, 1.25];
let server, origin;
const browsers = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  for (const scale of SCALES) {
    browsers[scale] = await puppeteer.launch({ executablePath: chromePath(), headless: true, ignoreDefaultArgs: ['--hide-scrollbars'],
      args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions', `--force-device-scale-factor=${scale}`] });
  }
  for (const scale of SCALES) await seed(browsers[scale]);   // (each browser its own profile, its own library)
});
async function seed(browser) {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ GID, N }) => {
    const api = await import('/app/js/api.js');
    const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
    g.fillStyle = '#c84'; g.fillRect(0, 0, 800, 1150);
    const png = await c.convertToBlob({ type: 'image/png' });
    await api.meta.put({ galleryId: GID, title: { english: 'Engine X zoom fixture' }, numPages: N });
    for (let n = 1; n <= N; n++) await api.pages.put(GID, n, png);
  }, { GID, N });
  await page.close();
}
after(async () => { for (const b of Object.values(browsers)) await b.close(); server?.close(); });

// The reader opened at page 1 in `mode`, fitted to the height, under one engine.
async function open(t, scale, { x, mode, bar, custom, backend = 'auto' }) {
  const page = await openPage(browsers[scale], origin);
  t.after(() => page.close());
  await page.setViewport({ width: 2000, height: 1000, deviceScaleFactor: scale });   // (the browser's own scale kept: a viewport set alone resets it to 1)
  await page.evaluateOnNewDocument((o) => {
    localStorage.setItem('shiori:devMode', '1');   // (the experimental engine is developer mode's)
    localStorage.setItem('shiori:readerEngineX', String(o.x));
    localStorage.setItem('shiori:readerEngineXBackend', JSON.stringify(o.backend));
    localStorage.setItem('shiori-reader-nav', 'side');
    localStorage.setItem('shiori:readerMode', JSON.stringify(o.mode));
    localStorage.setItem('shiori:readerFitMode', '"height"');
    localStorage.setItem('shiori:readerPageZoom', '1');
    localStorage.setItem('shiori:readerFitMaxWidth', '1');
    localStorage.setItem('shiori:readerThumbsOpen', 'false');
    localStorage.setItem('shiori:readerView', '"off"');
    localStorage.setItem('shiori:readerProgressPosition', JSON.stringify(o.bar));
    localStorage.setItem('shiori-reader-pin', '0');
    localStorage.setItem('shiori:customScrollbar', String(o.custom));
  }, { x, mode, bar, custom, backend });
  await page.goto(`${origin}/reader?g=${GID}&page=1`, { waitUntil: 'load' });
  await until(page, () => getComputedStyle(document.getElementById('loadingScreen')).display === 'none'
    && document.getElementById('pageCounter')?.textContent.trim().length > 0, null, { what: 'the reader' });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('reader-engine-x')), x, x ? 'engine X runs' : 'the reader\'s own engine runs');
  assert.equal(await page.evaluate(() => devicePixelRatio), scale);
  await sleep(500);
  return page;
}
// The boxes of the pages shown (CSS px; their tops in the document: where a page taller than the room is scrolled to
// after a zoom is each engine's own (the reader's own engine scrolls its top under a top bar's line); in the strip
// page 1's left, width and height, its top following the reading line) and the side's %.
const boxes = (page) => page.evaluate(() => {
  const w = globalThis, r = (b) => ({ x: b.x, y: b.y, w: b.width ?? b.w, h: b.height ?? b.h });
  const strip = w.__rx ? w.__rx.mode === 'strip' : document.getElementById('stripView').classList.contains('active');
  let list;
  if (w.__rx) list = strip ? [w.__rx.box(1)] : w.__rx.pages();
  else if (strip) list = [document.querySelector('#stripView > .page-wrap').getBoundingClientRect()];
  else list = [...document.querySelectorAll('#singleInner > #mainImg, #singleInner > .page-wrap, #doubleInner > .dImg, #doubleInner > .page-wrap')]
    .map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0);
  return { pages: list.map(r).map((b) => ({ ...b, y: strip ? 0 : b.y + scrollY })).sort((a, b) => a.x - b.x), zoom: document.getElementById('snZoomValue')?.textContent, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight };
});
const settle = (page) => page.evaluate(() => new Promise((done) => { let n = 0; const tick = () => (++n < 12 ? requestAnimationFrame(tick) : done()); tick(); }));

// A settled screenshot misses the frame before the browser reports its new scrollbar width.
for (const [scale, bar, custom] of [[1, 'bottom', false], [1.25, 'right', false], [1, 'left', true]]) {
  for (const backend of ['classic', 'webgpu', 'webgl2']) test(`${backend} keeps the page centered through single/strip switches at ${scale}x with progress ${bar}`, { skip: !chromePath() }, async t => {
    const x = backend !== 'classic';
    const page = await open(t, scale, { x, mode: 'single', bar, custom, backend: x ? backend : 'auto' });
    if (x) assert.equal(await page.evaluate(() => __rx.tier.split('/')[0]), backend);
    const samples = await page.evaluate(async () => {
      const frames = [];
      function sample() {
        const strip = window.__rx ? __rx.mode === 'strip' : document.getElementById('stripView').classList.contains('active');
        const box = window.__rx ? __rx.box(1) : document.querySelector(strip ? '#stripView .page-wrap' : '#mainImg').getBoundingClientRect();
        const width = box.width ?? box.w;
        const root = document.documentElement;
        frames.push({ center: box.x + width / 2, width, gutter: innerWidth - root.clientWidth, overflow: root.scrollWidth - root.clientWidth, strip });
      }
      sample();
      for (const id of ['modeStrip', 'modeSingle', 'modeStrip', 'modeSingle']) {
        document.getElementById(id).click();
        sample();
        for (let i = 0; i < 4; ++i) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          sample();
        }
      }
      return frames;
    });
    assert.ok(samples.some(s => s.strip) && !samples.at(-1).strip);
    if (!custom && samples.some(s => s.gutter)) {
      assert.ok(samples.some(s => s.strip && s.gutter > 0));
      assert.ok(samples.some(s => !s.strip && s.gutter === 0));
    }
    for (const s of samples) {
      assert.equal(s.overflow, 0, 'no horizontal scrollbar during a switch');
      assert.ok(Math.abs(s.center - samples[0].center) < .05, `page center moved from ${samples[0].center} to ${s.center}`);
      assert.ok(Math.abs(s.width - samples[0].width) < .05, `page width changed from ${samples[0].width} to ${s.width}`);
    }
    assert.deepEqual(page.problems, []);
  });
}

// Each step: what is pressed, then the boxes read.
const STEPS = [
  ['fit height', async () => {}],
  ['fit width (Shift+E)', async (p) => { await p.keyboard.down('Shift'); await p.keyboard.press('KeyE'); await p.keyboard.up('Shift'); }],
  ['− from the fit', async (p) => { await p.keyboard.press('Minus'); }],
  ['the side\'s −', async (p) => { await p.click('#snZoomOut'); }],
  ['Ctrl+0 (100 %)', async (p) => { await p.keyboard.down('Control'); await p.keyboard.press('Digit0'); await p.keyboard.up('Control'); }],
  ['Ctrl and −', async (p) => { await p.keyboard.down('Control'); await p.keyboard.press('Minus'); await p.keyboard.up('Control'); }],
  ['+ (Q / E)', async (p) => { await p.keyboard.press('KeyE'); await p.keyboard.press('KeyE'); }],
  ['the side\'s +', async (p) => { await p.click('#snZoomIn'); }],
  ['fit height (Shift+Q) then −', async (p) => { await p.keyboard.down('Shift'); await p.keyboard.press('KeyQ'); await p.keyboard.up('Shift'); await settle(p); await p.keyboard.press('Minus'); }],
];
async function walk(t, scale, o) {
  const page = await open(t, scale, o), out = [];
  for (const [name, act] of STEPS) {
    await page.mouse.move(1000, 500);
    await act(page); await settle(page); await sleep(250);
    out.push([name, await boxes(page)]);
  }
  return out;
}
const close = (a, b) => Math.abs(a - b) <= 1;

const CASES = [];
for (const scale of SCALES) for (const bar of ['bottom', 'top', 'left', 'right']) for (const mode of ['strip', 'single', 'double']) CASES.push({ scale, bar, mode, custom: false });
for (const bar of ['bottom', 'right']) for (const mode of ['strip', 'single', 'double']) CASES.push({ scale: 1, bar, mode, custom: true });

for (const c of CASES) {
  test(`${c.mode}, the bar ${c.bar === 'bottom' || c.bar === 'top' ? 'at the' : 'down the'} ${c.bar}, ${c.custom ? 'the drawn scrollbar' : 'the window\'s scrollbar'}, at ${c.scale * 100}%: engine X's pages are the reader's own at every zoom step`, { skip: !chromePath() }, async (t) => {
    const cur = await walk(t, c.scale, { ...c, x: false });
    const x = await walk(t, c.scale, { ...c, x: true });
    const wrong = [];
    for (let k = 0; k < STEPS.length; k++) {
      const [name, a] = cur[k], [, b] = x[k];
      // (the %: from the first step on; opening fitted to the height, the reader's own engine tells it before its page
      // has come, and shows 100 % until the zoom changes)
      const same = b.pages.length === a.pages.length && a.pages.every((p, i) => ['x', 'y', 'w', 'h'].every((key) => close(p[key], b.pages[i][key])))
        && (k === 0 || b.zoom === a.zoom);
      if (!same) wrong.push(`${name}: the reader's own ${JSON.stringify(a)}, engine X ${JSON.stringify(b)}`);
    }
    assert.deepEqual(wrong, []);
  });
}

// E (the owner, 2026-12-15): a zoom step moves the scrollbar in the same frame as the pages, with no jump and back.
// The document was resized with the new zoom but scrolled to the camera a frame or two later: the drawn thumb showed
// the new length at the old place (64.5 -> 75 -> 64.5 px). Each animation frame after a step: the thumb moves at most
// once, one way, and the window's scroll moves in the frame the document's length does.
// (the drawn bar's thumb is measured by OverlayScrollbars' observers a frame after the scroll: scrollbar.js measures it
// with the scroll when the length changed, in both engines)
for (const x of [true, false]) for (const custom of [true, false]) {
  test(`the strip under ${x ? 'engine X' : 'the reader\'s own engine'}, ${custom ? 'the drawn scrollbar' : 'the window\'s scrollbar'}: a zoom step moves the scrollbar once, with the pages`, { skip: !chromePath() }, async (t) => {
    const page = await open(t, 1, { x, mode: 'strip', bar: 'bottom', custom });
    await page.keyboard.press('End'); await sleep(300);
    for (let k = 0; k < 4; k++) { await page.keyboard.press('PageUp'); await sleep(120); }
    await sleep(800);
    await page.mouse.move(1000, 500);
    const wrong = [];
    for (const key of ['Minus', 'Minus', 'Equal']) {
      await page.evaluate(() => {
        const w = globalThis; w.__zs = [];
        const tick = () => { const th = document.querySelector('.page-scrollbar .scrollbar-thumb'); w.__zs.push([scrollY, document.documentElement.scrollHeight, th ? th.getBoundingClientRect().top : null]); if (w.__zs.length < 40) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      await sleep(50);
      await page.keyboard.press(key);
      await sleep(900);
      const zs = await page.evaluate(() => globalThis.__zs);
      if (custom && zs.some((z) => z[2] === null)) { wrong.push(`${key}: no drawn thumb`); continue; }
      // (the length changed and the scroll not in the same frame; the thumb going one way and back)
      for (let k = 1; k < zs.length; k++) if (zs[k][1] !== zs[k - 1][1] && zs[k][0] === zs[k - 1][0] && zs[k][0] > 0) wrong.push(`${key}: frame ${k}, the length ${zs[k - 1][1]} -> ${zs[k][1]} with the scroll left at ${zs[k][0]}`);
      if (custom) {
        const dirs = [];
        for (let k = 1; k < zs.length; k++) { const d = Math.sign(Math.round(zs[k][2] - zs[k - 1][2])); if (d && d !== dirs.at(-1)) dirs.push(d); }
        if (dirs.length > 1) wrong.push(`${key}: the thumb went ${zs.map((z) => z[2].toFixed(1)).filter((v, k, a) => v !== a[k - 1]).join(' -> ')}`);
      }
    }
    assert.deepEqual(wrong, []);
  });
}
