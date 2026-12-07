// ui-scroll-box.browser.mjs — ScrollBox (the scroll-box class, src/styles/scroll-box.css) as
// /components shows it: its content scrolls inside it; a wheel at its end does not pass on to the
// page; its bar is the browser's, thin (10px) with no arrows, the page's own keeping its arrows; a box that scrolls
// sideways has no arrows either, and with the drawn scrollbars asked for (Settings → Experimental, Chromium) its bar is
// the browser's in Firefox's shape, as the drawn ones' horizontal bars are; scrollbar.js takes a box and draws its bar.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { startServer, chromePath, openPage, until } from './harness.mjs';
import { spec, centreOf, tokens } from './specimens.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  // Scrollbars as a window shows them (puppeteer hides them in headless by default).
  browser = await puppeteer.launch({ executablePath: chromePath(), headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--force-device-scale-factor=1'] });
});
after(async () => { await browser?.close(); server?.close(); });

async function components(t, { drawn = false } = {}) {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return null; }
  const page = await openPage(browser, origin);
  t.after(() => page.close());
  await page.evaluateOnNewDocument((drawn) => { if (drawn) localStorage.setItem('shiori:customScrollbar', 'true'); else localStorage.removeItem('shiori:customScrollbar'); }, drawn);
  await page.goto(`${origin}/components`, { waitUntil: 'load' });
  await until(page, () => !!document.querySelector('[data-section="scroll-box"] [data-specimen]'), undefined, { what: 'the components page' });
  return page;
}

const BOX = spec('scroll', 'box');

// The colours the window shows in `clip` (window coordinates, at scale 1), by how many pixels each. (The whole window
// is taken, its page scrollbar with it: a clip is held to the page's content.)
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
// The two ends of a box's bar, where arrows would be (its thumb scrolled to the middle, away from both): one
// colour each, the box's ground, when there are none.
async function barEnds(page, sel, axis) {
  const r = await page.$eval(sel, (el, axis) => {
    if (axis === 'y') el.scrollTop = (el.scrollHeight - el.clientHeight) / 2; else el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    const b = el.getBoundingClientRect(), s = getComputedStyle(el);
    const bl = parseFloat(s.borderLeftWidth), bt = parseFloat(s.borderTopWidth);
    return { x: b.left + bl, y: b.top + bt, w: el.clientWidth, h: el.clientHeight, bar: axis === 'y' ? el.offsetWidth - el.clientWidth - 2 * bl : el.offsetHeight - el.clientHeight - 2 * bt };
  }, axis);
  const end = (x, y, w, h) => colours(page, { x, y, width: w, height: h });
  return axis === 'y'
    ? { bar: r.bar, ends: [await end(r.x + r.w, r.y, r.bar, r.bar), await end(r.x + r.w, r.y + r.h - r.bar, r.bar, r.bar)] }
    : { bar: r.bar, ends: [await end(r.x, r.y + r.h, r.bar, r.bar), await end(r.x + r.w - r.bar, r.y + r.h, r.bar, r.bar)] };
}
// Two plain boxes added to the page, in its window: one scrolling up and down (as a list or a dialog's body does), one
// sideways only (as a row of Browse does).
const addBoxes = (page) => page.evaluate(() => {
  const box = (id, css, inner) => {
    const el = document.createElement('div');
    el.id = id;
    el.style.cssText = `position:fixed;width:300px;height:120px;background:#0d0d0f;z-index:9999;${css}`;
    el.innerHTML = inner;
    document.body.append(el);
  };
  box('col', 'left:40px;top:40px;overflow-y:auto', '<div style="height:1200px"></div>');
  box('run', 'left:40px;top:200px;display:flex;overflow-x:auto', '<div style="flex:none;width:1200px;height:40px"></div>');
});

test('it scrolls inside itself, its bar the browser\'s and thin, and keeps a wheel at its end', async (t) => {
  const page = await components(t);
  if (!page) return;
  // (No standard properties: Chromium draws arrows on every bar they style; the legacy pseudo-elements draw it.)
  const box = await page.$eval(BOX, (el) => { const s = getComputedStyle(el); return [s.display, s.overflowY, s.overscrollBehaviorY, s.scrollbarWidth, s.scrollbarColor, el.scrollHeight > el.clientHeight]; });
  assert.deepEqual(box, ['block', 'auto', 'contain', 'auto', 'auto', true]);
  const at = await centreOf(page, BOX);
  const pageY = await page.evaluate(() => scrollY);
  await page.mouse.move(at.x, at.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel({ deltaY: 400 });
  await until(page, (sel) => { const el = document.querySelector(sel); return el.scrollTop + el.clientHeight >= el.scrollHeight - 1; }, BOX, { what: 'the box at its end' });
  await page.mouse.wheel({ deltaY: 400 });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await page.evaluate(() => scrollY), pageY, 'the page stayed where it was');
  assert.deepEqual(page.problems, []);
});

test('a box\'s bar has no arrows, up and down or sideways; the page\'s own keeps them', async (t) => {
  const page = await components(t);
  if (!page) return;
  assert.equal(await page.$eval(BOX, (el) => el.offsetWidth - el.clientWidth - 2), 10, 'as thick as thin');
  await addBoxes(page);
  for (const [sel, axis] of [['#col', 'y'], ['#run', 'x']]) {
    const box = await barEnds(page, sel, axis);
    assert.equal(box.bar, 10, `${sel}: as thick as thin`);
    for (const end of box.ends) assert.deepEqual(end, { '13,13,15': 100 }, `${sel}: no arrow at an end of its bar`);
  }
  // The page's: its up arrow, in the 15px at the window's top right.
  const page15 = await page.evaluate(() => [innerWidth - document.documentElement.clientWidth, document.documentElement.clientWidth]);
  assert.equal(page15[0], 15, 'the page scrolls, its bar the browser\'s full one');
  assert.ok(Object.keys(await colours(page, { x: page15[1], y: 0, width: 15, height: 15 })).length > 1, 'the page\'s bar has its arrow');
});

test('with the drawn scrollbars asked for, a box that scrolls sideways has its bar in Firefox\'s shape, with no arrows', async (t) => {
  const page = await components(t, { drawn: true });
  if (!page) return;
  await until(page, () => document.documentElement.classList.contains('custom-scrollbars'), undefined, { what: 'the drawn scrollbars on' });
  await addBoxes(page);
  const unit = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--scrollbar-unit')));
  const run = await barEnds(page, '#run', 'x');
  assert.equal(run.bar, Math.round(12 * unit * 100) / 100 || 12, 'Firefox\'s 12px bar');
  for (const end of run.ends) assert.equal(Object.keys(end).length, 1, `no arrow at an end of a sideways bar: ${JSON.stringify(end)}`);
  // At rest its thumb is Firefox's 2px line, in the drawn bars' colour, on no track.
  const mid = await page.$eval('#run', (el) => { const b = el.getBoundingClientRect(); return { x: b.left + el.clientWidth / 2 - 5, y: b.top + el.clientHeight, width: 10, height: el.offsetHeight - el.clientHeight }; });
  const seen = await colours(page, mid);
  assert.deepEqual(Object.keys(seen).sort(), ['13,13,15', '149,149,149'], `the line and the ground only: ${JSON.stringify(seen)}`);
  assert.equal(seen['149,149,149'], 20, 'a 2px line');
});

test('with the drawn scrollbars asked for, scrollbar.js takes it', async (t) => {
  const page = await components(t, { drawn: true });
  if (!page) return;
  await until(page, () => document.documentElement.classList.contains('custom-scrollbars'), undefined, { what: 'the drawn scrollbars on' });
  await until(page, (sel) => document.querySelector(sel).classList.contains('overlay-scroll-target'), BOX, { what: 'the box taken by scrollbar.js' });
  // Its drawn bar, under the pointer, has no arrows; its thumb's track runs the box's length less the
  // frame's corners at each end (corner-clear: a box rounded by --radius-8, that less 2px each, the
  // box's line and its 1px off it: lists.css); the page's has both arrows.
  await page.$eval(BOX, (el) => el.scrollIntoView({ block: 'center' }));
  const bar = await page.$eval(`${BOX} > .scrollbar-host .scrollbar-overlay`, (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(bar.x, bar.y);
  const arrows = (sel) => page.$eval(sel, (el) => ({
    shown: [...el.querySelectorAll('.scrollbar-arrow')].filter((a) => getComputedStyle(a).display !== 'none' && getComputedStyle(a).opacity === '1').length,
    short: el.getBoundingClientRect().height - el.querySelector('.os-scrollbar-track').getBoundingClientRect().height,
  }));
  const rounding = parseFloat((await tokens(page, { r: ['width', '--radius-8'] })).r);
  assert.deepEqual(await arrows(`${BOX} > .scrollbar-host .scrollbar-overlay`), { shown: 0, short: 2 * (rounding - 2) }, "a box's bar");
  await page.mouse.move(await page.evaluate(() => innerWidth - 6), 300);
  const ofPage = await arrows('.page-scrollbar .scrollbar-overlay');
  assert.deepEqual([ofPage.shown, ofPage.short > 0], [2, true], "the page's bar");
});
