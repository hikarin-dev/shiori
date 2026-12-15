// reader-engine-x-browse.browser.mjs — the Browse page's reader under the experimental engine (round 7), over made-up
// sources run by the app's own engine (stand-in-sources.mjs), as browse-read.browser.mjs reads it under the reader's
// own: a chapter pressed opens in the reader as a temporary gallery, X draws it (never handed over), its pages
// still to come show their places, the pages come around where it is read as it is turned (the position X tells),
// and only those, and each is drawn as it comes.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const SPEC = { sources: [{ id: 'alpha', name: 'Alpha', lists: { popular: { total: 6, part: 20 } }, search: false, chapters: 3, pages: 30 }] };
const asked = (page) => page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/page/'))
  .map((u) => Number(decodeURIComponent(u.split('/page/')[1]).split('/')[1]))).then((l) => l.sort((a, b) => a - b));

for (const mode of ['strip', 'single']) {
  test(`a chapter read from Browse under the experimental engine, ${mode === 'strip' ? 'the strip' : 'single page'}: drawn by it, its pages coming around where it is read, and only those`, { skip: !chromePath() }, async (t) => {
    const ctx = await browser.createBrowserContext();
    t.after(() => ctx.close().catch(() => {}));
    const page = await openPage(ctx, origin, { browse: STAND_IN });
    t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
    await page.evaluateOnNewDocument((mode) => {
      localStorage.setItem('shiori:readerEngineX', 'true');
      localStorage.setItem('shiori:readerMode', JSON.stringify(mode));
      localStorage.setItem('shiori:readerFitMode', '"height"');
      localStorage.setItem('shiori:readerThumbsOpen', 'false');
    }, mode);
    await standIn(page, SPEC);
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(`${origin}/browse?source=alpha&item=alpha-popular-0`, { waitUntil: 'load' });
    await until(page, () => document.querySelectorAll('.browse-item li').length === 3, null, { what: 'its chapters' });
    await page.click('.browse-item li:first-child button.browse-chapter');
    await until(page, () => location.pathname === '/reader' && document.documentElement.classList.contains('reader-engine-x') && !!window.__rx, null, { what: 'the reader, under the experimental engine' });
    assert.equal(await page.evaluate(() => __rx.count), 30, 'its thirty pages laid out from its metadata');
    await until(page, () => __rx.drawn(1), null, { what: 'page 1 drawn as it came' });
    await sleep(800);
    const first = await asked(page);
    assert.deepEqual(first, [1, 2, 3, 4, 5, 6, 7, 8, 9], 'the pages around page 1, and no more');
    await page.evaluate(() => __rx.goTo(15));
    await until(page, () => __rx.cur === 15 && __rx.drawn(15), null, { what: 'page 15 drawn as it came' });
    await sleep(1000);
    const turned = await asked(page);
    assert.equal(new Set(turned).size, turned.length, 'no page asked for twice');
    assert.ok(turned.every((n) => n <= 9 || (n >= 13 && n <= 23)), `only pages near where it is read (${turned})`);
    for (let n = 15; n <= 22; n++) assert.ok(turned.includes(n), `page ${n} asked for (${turned})`);
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('reader-engine-x')), 'still the experimental engine');
  });
}
