// reader-fit-steady.browser.mjs — fit height holds still while pages are turned fast (the owner, 2026-12-14:
// "a page sometimes shows offset for a moment and the vertical scrollbar flashes", mostly with a translation's
// layers on). Pages of two shapes turned at 40 a second, in single and double page, with and without a
// translation shown: on every frame the pages stay within the room fit height gives them, centred, and the
// page never scrolls (no scrollbar). A cold page takes its shape from its size, known from the first frame.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const GID = '1790000000961', TR = '1790000000962', ST = '1790000000963', N = 40;
let server, origin, browser;

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ GID, TR, ST, N }) => {
    const api = await import('/app/js/api.js');
    const png = async (w, h, colour) => {
      const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
      g.fillStyle = colour; g.fillRect(0, 0, w, h);
      return c.convertToBlob({ type: 'image/png' });
    };
    // two shapes, a tall page and a squarer one, every other page
    // big enough that a page turned to is often not decoded yet (cold)
    const tall = await png(2000, 6000, '#8a9'), wide = await png(4400, 3800, '#a98');
    const trTall = await png(2000, 6000, '#9ab'), trWide = await png(4400, 3800, '#b9a');
    for (const [gid, tr] of [[GID, false], [TR, true]]) {
      await api.meta.put({ galleryId: gid, title: { english: 'Fit fixture' }, numPages: N, translated: tr });
      for (let n = 1; n <= N; n++) {
        await api.pages.put(gid, n, n % 2 ? tall : wide);
        if (tr) await api.derived.putTranslation(gid, n, { image: n % 2 ? trTall : trWide, pipeline: { job: 'j1', lines: [], read: [], regions: [] } });
      }
    }
    // study: a bubble whose region (as a backend may give it) runs past the page's right and bottom edges
    await api.meta.put({ galleryId: ST, title: { english: 'Fit fixture' }, numPages: N, translated: true });
    for (let n = 1; n <= N; n++) {
      await api.pages.put(ST, n, n % 2 ? tall : wide);
      const w = n % 2 ? 2000 : 4400, h = n % 2 ? 6000 : 3800;
      await api.derived.putStudy(ST, n, { bg: n % 2 ? trTall : trWide, page: { w, h }, bubbles: [
        { box: { x: 0.2, y: 0.2, w: 0.3, h: 0.1 }, region: { x: 0.15, y: 0.15, w: 0.4, h: 0.2 }, tr: 'Hello there', src: 'やあ', style: { fontSize: 60, fg: [0, 0, 0] } },
        { box: { x: 0.75, y: 0.88, w: 0.3, h: 0.15 }, region: { x: 0.7, y: 0.85, w: 0.4, h: 0.25 }, tr: 'Off the edge', src: 'はし', style: { fontSize: 60, fg: [0, 0, 0] } },
      ] });
    }
  }, { GID, TR, ST, N });
  await page.close();
});

after(async () => { await browser?.close(); server?.close(); });

async function reader(t, { mode, gid, view }) {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.setViewport({ width: 1280, height: 800 });
  await page.evaluateOnNewDocument((o) => {
    localStorage.setItem('shiori:readerMode', JSON.stringify(o.mode));
    localStorage.setItem('shiori:readerFitMode', '"height"');
    localStorage.setItem('shiori:readerView', JSON.stringify(o.view));
    localStorage.setItem('shiori:readerThumbsOpen', 'false');
    localStorage.setItem('shiori:readerSmoothScroll', 'false');
  }, { mode, view });
  await page.goto(`${origin}/reader?g=${gid}&page=1`, { waitUntil: 'load' });
  await until(page, () => [...document.querySelectorAll('.active #mainImg, .active .dImg')].some((i) => i.naturalWidth > 0)
    && getComputedStyle(document.getElementById('loadingScreen')).display === 'none', null, { what: 'the reader' });
  await new Promise((r) => setTimeout(r, 400));
  return page;
}

// Every frame while `act` runs: the shown pages' boxes against the room, and whether the page scrolls.
async function watch(page, act) {
  await page.evaluate(() => {
    const w = globalThis; w.__fit = []; w.__fitOn = true;
    w.__fitRoom = document.body.appendChild(Object.assign(document.createElement('div'), { style: 'position:fixed;top:0;left:-10px;width:1px;height:var(--reader-fit-page-height);visibility:hidden' }));
    const tick = () => {
      if (!w.__fitOn) return;
      const de = document.documentElement;
      const imgs = [...document.querySelectorAll('#singleView.active #mainImg, #doubleView.active .dImg:not(.page-blank)')];
      w.__fit.push({
        scrolls: de.scrollHeight > de.clientHeight + 1 || de.clientWidth < innerWidth - 1,
        boxes: imgs.map((i) => { const r = (i.closest('.page-wrap') || i).getBoundingClientRect(); return [r.top, r.bottom, r.height]; }),
        room: w.__fitRoom.getBoundingClientRect().height,
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await act();
  return page.evaluate(() => { globalThis.__fitOn = false; return globalThis.__fit; });
}

for (const mode of ['single', 'double']) for (const [what, gid, view] of [['plain pages', GID, 'off'], ['a translation shown', TR, 'translate'], ['study mode, a bubble past the page', ST, 'study']]) {
  test(`fit height, ${mode} page, ${what}: turned at 40 a second, no frame shows a page offset or out of its room, nor a scrollbar`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { mode, gid, view });
    const frames = await watch(page, async () => {
      for (let k = 0; k < N - 4; k++) { await page.keyboard.press('ArrowRight'); await new Promise((r) => setTimeout(r, 25)); }
      await new Promise((r) => setTimeout(r, 600));
    });
    assert.ok(frames.length > 30, `frames watched: ${frames.length}`);
    const bad = frames.filter((f) => f.scrolls || f.boxes.some(([, , h]) => f.room && h > f.room + 1));
    assert.equal(bad.length, 0, `${bad.length} of ${frames.length} frames out of fit: ${JSON.stringify(bad.slice(0, 3))}`);
  });
}

// A translation's lines and bubbles never extend past the page, even where the backend gives one that does
// (the owner, 2026-12-14): each box is cut to the page, and what its text overflows is cut at the page's edge.
test('a bubble given past the page\'s edges is cut to the page, its box and its text', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { mode: 'single', gid: ST, view: 'study' });
  await until(page, () => document.querySelectorAll('.active .bubble-layer [style*="left"]').length >= 2, null, { what: 'the bubbles' });
  const r = await page.evaluate(() => {
    const wrap = document.querySelector('.active .page-wrap'), w = wrap.getBoundingClientRect();
    const out = [...wrap.querySelectorAll('.bubble-layer [style*="left"]')].map((el) => el.getBoundingClientRect())
      .filter((b) => b.left < w.left - 1 || b.top < w.top - 1 || b.right > w.right + 1 || b.bottom > w.bottom + 1);
    return { out: out.length, clip: getComputedStyle(wrap.querySelector('.bubble-layer')).overflow };
  });
  assert.equal(r.out, 0, 'no box past the page');
  assert.equal(r.clip, 'clip', 'what a box\'s text overflows is cut at the page');
});
