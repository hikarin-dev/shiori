// reader-fit-room.browser.mjs — fit height takes the window's whole height, less only what stands on its edges
// (the owner, 2026-12-14: "a small gap below the page" in single and double page, both engines). The page is found
// on screen by its colour, down the window's middle, and its top and foot are compared with the room: from the
// pinned header's foot (or the window's top) to the progress bar's top where it stands at the bottom (or the
// window's foot), for each place of the bar, two window sizes and two pixel ratios, in both engines.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const GID = '1790000000981', N = 4;
const COLOUR = [204, 136, 68];   // #c84
let server, origin, browser;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ GID, N }) => {
    const api = await import('/app/js/api.js');
    const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
    g.fillStyle = '#c84'; g.fillRect(0, 0, 800, 1150);
    const png = await c.convertToBlob({ type: 'image/png' });
    await api.meta.put({ galleryId: GID, title: { english: 'Fit room fixture' }, numPages: N });
    for (let n = 1; n <= N; n++) await api.pages.put(GID, n, png);
  }, { GID, N });
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

// Where the page is on screen, by its colour down the window's middle column and along its middle row (CSS px),
// and the room it should fill: the window, less a pinned top bar and the progress bar's line on the edge it stands on.
async function measure(page) {
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  // (down a column beside the middle: a spread's two pages have a gap between them there)
  const col = await page.screenshot({ encoding: 'base64', clip: { x: Math.floor(w / 2) - 24, y: 0, width: 2, height: h } });
  const row = await page.screenshot({ encoding: 'base64', clip: { x: 0, y: Math.floor(h / 2) - 1, width: w, height: 2 } });
  return page.evaluate(async ({ col, row, COLOUR }) => {
    const span = async (b64, across) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
      c.drawImage(bmp, 0, 0);
      const px = c.getImageData(0, 0, bmp.width, bmp.height).data, n = across ? bmp.width : bmp.height, k = n / (across ? innerWidth : innerHeight);
      let first = -1, last = -1;
      for (let j = 0; j < n; j++) {
        const i = (across ? j : j * bmp.width) * 4;
        if (Math.abs(px[i] - COLOUR[0]) <= 12 && Math.abs(px[i + 1] - COLOUR[1]) <= 12 && Math.abs(px[i + 2] - COLOUR[2]) <= 12) { if (first < 0) first = j; last = j; }
      }
      return first < 0 ? null : [first / k, (last + 1) / k];
    };
    const bar = document.getElementById('bottombar').dataset.position, line = 3 / devicePixelRatio;
    const pinned = localStorage.getItem('shiori-reader-pin') === '1';
    const de = document.documentElement;
    return {
      v: await span(col, false), h: await span(row, true),
      room: { top: pinned ? 54 : bar === 'top' ? line : 0, foot: innerHeight - (bar === 'bottom' ? line : 0), left: bar === 'left' ? line : 0, right: de.clientWidth - (bar === 'right' ? line : 0) },
      overflow: { down: de.scrollHeight - innerHeight, across: de.scrollWidth - de.clientWidth },
      counter: document.getElementById('pageCounter')?.textContent.trim(),
    };
  }, { col, row, COLOUR });
}

// a window (its CSS size) at a pixel ratio: the browser's zoom is the window's device size at a larger ratio
const WINDOWS = [[1280, 900, 1], [1600, 1000, 1], [1024, 720, 1.25], [1422, 1000, 0.9], [1280, 900, 1.5], [853, 600, 1.5]];
const PLACES = [['bottom', '0'], ['bottom', '1'], ['top', '0'], ['top', '1'], ['left', '0'], ['right', '0'], ['off', '0']];
// (within a device pixel and a quarter of a CSS one: a window of a fractional width in device pixels can't be filled to the last)
let near;
for (const engine of ['current', 'x']) {
  for (const mode of ['single', 'double']) for (const fit of ['height', 'width']) {
    test(`${engine === 'x' ? 'the experimental engine' : 'the reader\'s own engine'}, ${mode} page fitted to the ${fit}: the page fills the room exactly, nothing scrolls ${fit === 'height' ? 'and the wheel turns' : 'across'}, whatever the bar's place, the window's size, its zoom and pixel ratio`, { skip: !chromePath() }, async (t) => {
      const page = await openPage(browser, origin);
      t.after(async () => { await page.close(); });
      const misses = [];
      for (const [width, height, dpr] of WINDOWS) for (const [pos, pin] of PLACES) {
        await page.setViewport({ width, height, deviceScaleFactor: dpr });
        await page.evaluateOnNewDocument((o) => {
          localStorage.setItem('shiori:devMode', '1');   // (the experimental engine is developer mode's)
          localStorage.setItem('shiori:readerEngineX', String(o.engine === 'x'));
          localStorage.setItem('shiori-reader-nav', 'top');
          localStorage.setItem('shiori-reader-pin', o.pin);
          localStorage.setItem('shiori:readerMode', JSON.stringify(o.mode));
          localStorage.setItem('shiori:readerFitMode', JSON.stringify(o.fit));
          localStorage.setItem('shiori:readerFitMaxWidth', '1');
          localStorage.setItem('shiori:readerThumbsOpen', 'false');
          localStorage.setItem('shiori:readerProgressPosition', JSON.stringify(o.pos));
          localStorage.setItem('shiori:readerView', '"off"');
        }, { engine, mode, fit, pos, pin });
        await page.goto(`${origin}/reader?g=${GID}&page=1`, { waitUntil: 'load' });
        await until(page, () => getComputedStyle(document.getElementById('loadingScreen')).display === 'none', null, { what: 'the reader' });
        await page.mouse.move(width / 2, height / 2);
        // (a headless screenshot may miss a canvas's picture now and then, though the canvas holds it: looked again)
        let m;
        await sleep(300);
        for (let k = 0; k < 30 && (!(m = await measure(page)).v || !m.h); k++) await sleep(100);
        near = (a, b) => Math.abs(a - b) <= 1 / dpr + 0.25;
        const where = `${width}x${height} @${dpr} bar ${pos}${pin === '1' ? ', top bar pinned' : ''}`;
        if (process.env.FIT_ROOM_LOG) console.log(engine, mode, fit, where, JSON.stringify(m));
        if (!m.v || !m.h) { misses.push(`${where}: no page on screen`); continue; }
        const { room } = m;
        if (fit === 'height') {
          if (!near(m.v[0], room.top) || !near(m.v[1], room.foot)) misses.push(`${where}: page ${m.v.map((x) => x.toFixed(1)).join('–')} down, room ${room.top.toFixed(1)}–${room.foot.toFixed(1)}`);
          if (m.overflow.down > 0 || m.overflow.across > 0) misses.push(`${where}: the window scrolls (${m.overflow.down} down, ${m.overflow.across} across)`);
          await page.mouse.wheel({ deltaY: 100 });
          await sleep(250);
          const after = await page.evaluate(() => document.getElementById('pageCounter')?.textContent.trim());
          if (after === m.counter) misses.push(`${where}: a notch of the wheel turned no page (${after})`);
        } else {
          // fitted to the width: the page (single) or the spread (double) spans the room across, less the gap
          // between a spread's pages
          if (!near(m.h[0], room.left) || !near(m.h[1], room.right)) misses.push(`${where}: page ${m.h.map((x) => x.toFixed(1)).join('–')} across, room ${room.left.toFixed(1)}–${room.right.toFixed(1)}`);
          if (m.overflow.across > 0) misses.push(`${where}: the window scrolls across (${m.overflow.across})`);
        }
      }
      assert.deepEqual(misses, []);
    });
  }
}
