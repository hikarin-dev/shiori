// reader-engine-x-fastzoom.browser.mjs — zoomed fast, every frame (the owner, 2026-12-18: flicker while zooming fast,
// and a horizontal scrollbar coming and going). The pages' zoom by held keys (Q and E, the key's own repeat, some 30
// steps a second) and the browser's own zoom, 25 % to 500 % and back at 30 steps a second (chrome.tabs.setZoom, from a
// test-only extension: the browser's zoom, not an emulated pixel ratio); the strip, single and double page; the
// translation off, on as pictures (the owner's choice) and on as text. Every frame the window shows (the screencast)
// is read, and every animation frame's scroll: none blank, none at a size the zoom never settles at, none with pages
// at two sizes, no text at another size than its page's, no horizontal scrollbar or overflow. The reader's own engine
// is run the same way and its figures told beside engine X's.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { startServer, chromePath, openPage, until } from './harness.mjs';

const GID = '1790000000986', N = 14;
const EXT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/zoom-extension');
const W = 1280, H = 900;
let server, origin, browser, zoomer;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, enableExtensions: [EXT], ignoreDefaultArgs: ['--hide-scrollbars'], defaultViewport: null,
    args: ['--no-first-run', '--no-default-browser-check'] });
  zoomer = await (await browser.waitForTarget((t) => t.type() === 'service_worker', { timeout: 15000 })).worker();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ GID, N }) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(GID)) return;
    // (the page orange; translated, green, its line of text in blue (told from the reader's ground and the pages'):
    // lettered into the picture, and as the study's text. Its left and right edges magenta, 8 px: a page's width read
    // from edge to edge, whatever lies over it or however thin the gap between two)
    const pic = async (colour, text) => {
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
      g.fillStyle = colour; g.fillRect(0, 0, 800, 1150);
      g.fillStyle = '#f0f'; g.fillRect(0, 0, 8, 1150); g.fillRect(792, 0, 8, 1150);
      if (text) { g.fillStyle = '#00f'; g.font = '40px sans-serif'; g.fillText(text, 170, 270); }
      return c.convertToBlob({ type: 'image/png' });
    };
    const pg = await pic('#c84'), bg = await pic('#4a4');
    await api.meta.put({ galleryId: GID, title: { english: 'Engine X fast zoom fixture' }, numPages: N, translated: true });
    for (let k = 1; k <= N; k++) {
      await api.pages.put(GID, k, pg);
      await api.derived.putTranslation(GID, k, { image: await pic('#4a4', `Hello ${k}`), pipeline: { job: 'j1', lines: [], read: [], regions: [] } });
      await api.derived.putStudy(GID, k, { bg, page: { w: 800, h: 1150 }, bubbles: [{ box: { x: 0.2, y: 0.2, w: 0.6, h: 0.1 }, region: { x: 0.15, y: 0.15, w: 0.7, h: 0.2 }, tr: `Hello ${k}`, src: 'やあ', style: { fontSize: 40, fg: [0, 0, 255] } }] });
    }
  }, { GID, N });
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

async function open(t, { x, mode, view, display }) {
  const page = await openPage(browser, origin);
  t.after(async () => { await zoomer.evaluate(() => globalThis.zoomTo(1)).catch(() => {}); await page.close(); });
  await page.evaluateOnNewDocument((o) => {
    localStorage.setItem('shiori:devMode', '1');   // (the experimental engine is developer mode's)
    localStorage.setItem('shiori:readerEngineX', String(o.x));
    localStorage.setItem('shiori-reader-nav', 'side');
    localStorage.setItem('shiori:readerMode', JSON.stringify(o.mode));
    localStorage.setItem('shiori:readerFitMode', o.mode === 'strip' ? '"off"' : '"height"');
    localStorage.setItem('shiori:readerPageZoom', '1');
    localStorage.setItem('shiori:readerThumbsOpen', 'false');
    localStorage.setItem('shiori:readerView', JSON.stringify(o.view));
    localStorage.setItem('shiori:readerTranslateDisplay', JSON.stringify(o.display));
    localStorage.setItem('shiori:readerProgressPosition', '"bottom"');
    localStorage.setItem('shiori-reader-pin', '0');
    localStorage.setItem('shiori:readerDim', '0');
    localStorage.setItem('shiori:readerSmoothScroll', 'false');
    localStorage.setItem('shiori:customScrollbar', 'false');
    globalThis.__rxTest = true;
  }, { x, mode, view, display });
  // (the window's own size: the browser's zoom resizes the page's view of it)
  const cdp = await page.createCDPSession();
  const { windowId } = await cdp.send('Browser.getWindowForTarget');
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: W, height: H } });
  await page.goto(`${origin}/reader?g=${GID}&page=3`, { waitUntil: 'load' });
  await until(page, () => getComputedStyle(document.getElementById('loadingScreen')).display === 'none'
    && document.getElementById('pageCounter')?.textContent.trim().length > 0, null, { what: 'the reader' });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('reader-engine-x')), x, x ? 'engine X runs' : 'the reader\'s own engine runs');
  await page.bringToFront();
  await page.mouse.move(W / 2, H / 2);
  await sleep(2500);
  return { page, cdp };
}

// What a step does: a key held (its press, then its own repeat every 33 ms: n in all), or the browser's zoom set
const hold = async (page, key, n) => {
  await page.keyboard.down(key);
  for (let k = 1; k < n; k++) { await sleep(33); await page.keyboard.down(key); }
  await page.keyboard.up(key);
};
const LEVELS = [1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 4, 3, 2.5, 2, 1.75, 1.5, 1.25, 1.1, 1, 0.9, 0.8, 0.75, 0.67, 0.5, 0.33, 0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1];
const RUNS = {
  // (from the zoom's least (where the slow walk leaves it), each held to the zoom's end, and some steps past it (a step
  // a press); the pages never wider than the window)
  keys: { strip: [['e', 27], ['q', 27]], single: [['e', 12], ['q', 4], ['e', 4]], double: [['e', 12], ['q', 4], ['e', 4]] },
};
async function act(page, input, mode, slow) {
  // (slowly: a step at a time, each settled, read as the sizes the zoom settles at: up to the zoom's most, then down to
  // its least, every step it has (its whole range is 7 steps))
  if (input === 'keys' && slow) for (const key of ['e', 'q']) for (let k = 0; k < 8; k++) { await page.keyboard.press(key); await sleep(700); await slow(); }
  else if (input === 'keys') for (const [key, n] of RUNS.keys[mode]) await hold(page, key, n);
  else for (const z of LEVELS) { await zoomer.evaluate((z) => globalThis.zoomTo(z), z); if (slow) { await sleep(900); await slow(); } else await sleep(33); }
}

// A frame read: in rows at 40, 50 and 60 % of its height, the pages whole on it (from a left edge to a right edge,
// both seen), their widths; whether any page shows at all (a run of the page's colour, orange or green translated);
// and the text's lines on the page (blue rows over green), each its height and the width of the page it lies on.
async function read(an, frames) {
  return an.evaluate(async (frames) => {
    const isPage = (d, i) => { const r = d[i], g = d[i + 1], b = d[i + 2]; return (Math.abs(r - 204) < 45 && Math.abs(g - 136) < 45 && Math.abs(b - 68) < 45) || (Math.abs(r - 68) < 45 && Math.abs(g - 170) < 45 && Math.abs(b - 68) < 45); };
    const out = [];
    for (const b64 of frames) {
      const bmp = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob());
      const w = bmp.width, h = bmp.height, o = new OffscreenCanvas(w, h).getContext('2d'); o.drawImage(bmp, 0, 0);
      const d = o.getImageData(0, 0, w, h).data, rows = [];
      const isText = (i) => d[i + 2] - Math.max(d[i], d[i + 1]) > 50;
      // (a run: the page's colour, at least 100 px of it, broken by anything else: a page seen at all)
      const runsAt = (y) => {
        let n = 0, k = 0;
        for (let x = 0; x < w; x++) { if (isPage(d, (y * w + x) * 4)) { if (++k === 100) n++; } else k = 0; }
        return n;
      };
      // (a page whole on the row: a left edge (magenta, the page's colour to its right) to the next right edge (the
      // page's colour to its left), no left edge between; a page cut by the frame's edges, or by what lies over its
      // edge (a bar of buttons, the window's scrollbar), not counted)
      const edge = (i) => d[i] > 120 && d[i + 2] > 120 && d[i + 1] < d[i] - 60 && d[i + 1] < d[i + 2] - 60;
      const pagesAt = (y) => {
        const segs = [];
        for (let x = 0; x < w; x++) if (edge((y * w + x) * 4)) { const a = x; while (x + 1 < w && edge((y * w + x + 1) * 4)) x++; segs.push([a, x]); }
        const pageNear = (x0, dir) => { for (let k = 1; k <= 3; k++) { const x = x0 + dir * k; if (x >= 0 && x < w && isPage(d, (y * w + x) * 4)) return true; } return false; };
        const out = [];
        let from = -1;
        for (const [a, b] of segs) {
          if (pageNear(b, 1) && !pageNear(a, -1)) from = a;
          else if (pageNear(a, -1) && !pageNear(b, 1) && from >= 0) { if (b - from + 1 >= 100) out.push([from, b]); from = -1; }
        }
        return out;
      };
      let shown = 0;
      for (const f of [0.4, 0.5, 0.6]) { const y = Math.round(h * f); shown += runsAt(y); rows.push(pagesAt(y).map(([p, q]) => q - p + 1)); }
      // (text: rows with the text's blue; a line, such rows one after another, whole (clear of the frame's edges and of
      // what lies over the pages there: the bar along the bottom): its height for the width of the page it lies on, that
      // page's, whole, through the line's middle)
      const lines = [];
      let from = -1;
      for (let y = 0; y <= h; y++) {
        let dark = false;
        for (let x = 0; y < h && x < w && !dark; x++) dark = isText((y * w + x) * 4);
        if (dark && from < 0) from = y;
        if (!dark && from >= 0) {
          if (from > 0 && y < h - 8) {
            const m = (from + y) >> 1;
            let tx = -1;
            for (let x = 0; x < w && tx < 0; x++) if (isText((m * w + x) * 4)) tx = x;
            const pg = pagesAt(m).find(([p, q]) => p <= tx && tx <= q);
            if (pg) lines.push([y - from, pg[1] - pg[0] + 1]);
          }
          from = -1;
        }
      }
      out.push({ w, h, rows, lines, shown });
    }
    return out;
  }, frames);
}

async function run(t, an, o) {
  const { page, cdp } = await open(t, o);
  // the sizes the zoom settles at: walked slowly first, each step settled (a frame read off a screenshot)
  const settled = new Set();
  let wide = false;   // (a size settled at wider than the window: scrolled across, as it should be)
  const shoot = async () => {
    wide ||= await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    const f = (await read(an, [await page.screenshot({ type: 'jpeg', quality: 90, encoding: 'base64', captureBeyondViewport: false })]))[0];
    for (const r of f.rows) for (const v of r) settled.add(v);
  };
  await shoot();
  await act(page, o.input, o.mode, shoot);
  await sleep(1200);
  // then fast, every frame
  const frames = [];
  cdp.on('Page.screencastFrame', async (e) => { frames.push(e.data); try { await cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }); } catch {} });
  await page.evaluate(() => {
    const w = globalThis; w.__fz = []; w.__fzOn = true;
    // (the point of the pages on the reading line (the window's top, where both engines keep it through a zoom): its
    // page, how far into it, the page's height; the strip's alone)
    const anchor = () => {
      if (w.__rx) {
        if (w.__rx.mode !== 'strip') return null;
        for (let n = Math.max(1, w.__rx.cur - 3); n <= w.__rx.cur + 3; n++) { const b = w.__rx.box(n); if (b && b.y <= 0 && b.y + b.h > 0) return [n, -b.y / b.h, b.h]; }
        return null;
      }
      const wraps = [...document.querySelectorAll('#stripView > .page-wrap')];
      if (!document.getElementById('stripView')?.classList.contains('active')) return null;
      for (let k = 0; k < wraps.length; k++) { const r = wraps[k].getBoundingClientRect(); if (r.top <= 0 && r.bottom > 0) return [k + 1, -r.top / r.height, r.height]; }
      return null;
    };
    const tick = () => {
      const de = document.documentElement;
      w.__fz.push([de.scrollWidth > de.clientWidth ? 1 : 0, innerHeight - de.clientHeight > 2 ? 1 : 0, anchor(), document.getElementById('pageCounter')?.textContent.trim(), scrollY / Math.max(1, de.scrollHeight - innerHeight), devicePixelRatio]);
      if (w.__fzOn) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1 });
  await sleep(300);
  await act(page, o.input, o.mode, null);
  await sleep(1500);
  await cdp.send('Page.stopScreencast');
  const scroll = await page.evaluate(() => { globalThis.__fzOn = false; return globalThis.__fz; });
  const got = await read(an, frames);
  const near = (v) => [...settled].some((s) => Math.abs(s - v) <= 2);
  const bad = { blank: 0, between: 0, mixed: 0, text: 0, overflow: wide ? 0 : scroll.filter((s) => s[0]).length, bar: wide ? 0 : scroll.filter((s) => s[1]).length };
  const hs = got.flatMap((f) => f.lines.map(([l, pw]) => l / pw)).sort((a, b) => a - b), med = hs[hs.length >> 1];
  // the point on the reading line: each frame's against where it settles, in device px of its page's height at that frame
  // (a rubber band: moved away and back); the counter going to a page and back
  const pts = scroll.filter((s) => s[2]), end = pts.at(-1);
  bad.anchor = 0; bad.counter = 0;
  let off = 0;
  if (end) for (const s of pts) { const o = Math.abs((s[2][0] + s[2][1]) - (end[2][0] + end[2][1])) * s[2][2] * s[5]; off = Math.max(off, o); if (o > 1) bad.anchor++; }
  if (process.env.FZ_OUT) t.diagnostic(`anchor: ${pts.map((s) => `${(s[2][0] + s[2][1]).toFixed(3)}@${Math.round(s[2][2])}`).filter((v, k, a) => v !== a[k - 1]).join(' ')}`);
  const seen = [];
  for (const s of scroll) if (s[3] && s[3] !== seen.at(-1)) { if (seen.includes(s[3])) bad.counter++; seen.push(s[3]); }
  for (const f of got) {
    const all = f.rows.flat();
    if (!f.shown) { bad.blank++; continue; }
    if (!all.length) continue;   // (a page as wide as the window)
    if (all.some((v) => !near(v))) { bad.between++; f.bad = `between ${all.join(',')}`; }
    if (Math.max(...all) - Math.min(...all) > 3) { bad.mixed++; f.bad = `mixed ${all.join(',')}`; }
    if (o.view === 'translate' && f.lines.some(([l, pw]) => Math.abs(l - med * pw) > med * pw * 0.15 + 2)) { bad.text++; f.bad = `text ${f.lines.map(([l, pw]) => (l / pw / med).toFixed(2)).join(',')}`; }
  }
  if (process.env.FZ_OUT) { const fs = await import('node:fs'); got.forEach((f, k) => { if (!f.shown || f.bad) fs.writeFileSync(`${process.env.FZ_OUT}/${o.x ? 'x' : 'own'}-${o.input}-${o.mode}-${o.view}-${o.display}-${k}${f.bad ? `-${f.bad}` : ''}.jpg`, Buffer.from(frames[k], 'base64')); }); }
  t.diagnostic(`${o.x ? 'engine X' : 'the reader\'s own engine'}: ${frames.length} frames, ${scroll.length} animation frames; blank ${bad.blank}, at a size never settled at ${bad.between}, pages at two sizes ${bad.mixed}, text at another size ${bad.text}, overflowing across ${bad.overflow}, a scrollbar across ${bad.bar}, the reading line's point off where it settles ${bad.anchor} (${pts.length} read, at most ${off.toFixed(1)} device px), the counter back to a page left ${bad.counter} (${seen.join(' ')})${wide ? ' (a size settled at is wider than the window)' : ''} (settled sizes ${[...settled].sort((a, b) => a - b).join(' ')})`);
  return { bad, frames: frames.length };
}

let an;
for (const input of ['keys', 'browser']) for (const mode of ['strip', 'single', 'double']) for (const [view, display] of [['off', 'image'], ['translate', 'image'], ['translate', 'text']]) {
  test(`zoomed fast by ${input === 'keys' ? 'held keys' : 'the browser\'s zoom'}, ${mode}, ${view === 'off' ? 'the translation off' : `the translation as ${display === 'text' ? 'text' : 'pictures'}`}: every frame whole, at one size the zoom settles at, its text at its page's, no scrollbar across`, { skip: !chromePath() }, async (t) => {
    an ??= await browser.newPage();
    const own = await run(t, an, { x: false, mode, view, display, input });
    const x = await run(t, an, { x: true, mode, view, display, input });
    assert.ok(x.frames > 20, `${x.frames} frames read`);
    assert.deepEqual(x.bad, { blank: 0, between: 0, mixed: 0, text: 0, overflow: 0, bar: 0, anchor: 0, counter: 0 }, `engine X (the reader's own: ${JSON.stringify(own.bad)})`);
  });
}
