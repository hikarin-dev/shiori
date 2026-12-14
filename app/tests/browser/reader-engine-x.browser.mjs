// reader-engine-x.browser.mjs — the experimental reader engine (src/reader-x/, plans/reader-engine-x.md): the
// switch in the reader's settings shows the setting, whichever navigation and whichever engine runs (the owner,
// 2026-12-14: on in Settings, it showed off with the side navigation); the debug view's loaded pages are purple
// while it draws (blue: the reader's own engine); it draws with WebGL2 where WebGPU isn't had; a translation
// shown as an image is its own, not handed over.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const GID = '1790000000971', TR = '1790000000972', N = 8;
let server, origin, browser;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ GID, TR, N }) => {
    const api = await import('/app/js/api.js');
    const png = async (colour) => {
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
      g.fillStyle = colour; g.fillRect(0, 0, 800, 1150);
      return c.convertToBlob({ type: 'image/png' });
    };
    const page = await png('#c84'), tr = await png('#48c');
    for (const [gid, translated] of [[GID, false], [TR, true]]) {
      await api.meta.put({ galleryId: gid, title: { english: 'Engine X fixture' }, numPages: N, translated });
      for (let n = 1; n <= N; n++) {
        await api.pages.put(gid, n, page);
        if (translated) await api.derived.putTranslation(gid, n, { image: tr, pipeline: { job: 'j1', lines: [], read: [], regions: [] } });
      }
    }
  }, { GID, TR, N });
  await page.close();
});

after(async () => { await browser?.close(); server?.close(); });

async function reader(t, { nav = 'top', gid = GID, view = 'off', extra = {} } = {}) {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.setViewport({ width: 1280, height: 900 });
  await page.evaluateOnNewDocument((o) => {
    localStorage.setItem('shiori:readerEngineX', 'true');
    localStorage.setItem('shiori-reader-nav', o.nav);
    localStorage.setItem('shiori:readerMode', '"single"');
    localStorage.setItem('shiori:readerFitMode', '"height"');
    localStorage.setItem('shiori:readerThumbsOpen', 'false');
    localStorage.setItem('shiori:readerView', JSON.stringify(o.view));
    localStorage.setItem('shiori:readerTranslateDisplay', '"image"');
    for (const [k, v] of Object.entries(o.extra)) localStorage.setItem(k, v);
  }, { nav, view, extra });
  await page.goto(`${origin}/reader?g=${gid}&page=2`, { waitUntil: 'load' });
  await until(page, () => getComputedStyle(document.getElementById('loadingScreen')).display === 'none'
    && document.getElementById('pageCounter')?.textContent.trim().length > 0, null, { what: 'the reader' });
  await sleep(600);
  return page;
}
const runsX = (page) => page.evaluate(() => document.documentElement.classList.contains('reader-engine-x'));
// The colour on screen at the window's middle (the page: drawn there in single page, fit height).
async function middle(page) {
  const shot = await page.screenshot({ encoding: 'base64', clip: { x: 630, y: 440, width: 20, height: 20 } });
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const o = new OffscreenCanvas(1, 1).getContext('2d');
    o.drawImage(bmp, 10, 10, 1, 1, 0, 0, 1, 1);
    return [...o.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, shot);
}

// (with a translation shown as text, which the experimental engine still hands to the reader's own engine)
for (const [nav, handed] of [['top', false], ['side', false], ['side', true]]) {
  test(`${nav === 'side' ? 'the side' : 'the top'} navigation${handed ? ', handed to the reader\'s own engine' : ''}: the reader's settings show the experimental engine on, as Settings has it`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, handed ? { nav, gid: TR, view: 'translate', extra: { 'shiori:readerTranslateDisplay': '"text"' } } : { nav });
    if (handed) assert.ok(!await runsX(page), 'handed over');
    const button = await page.evaluate(() => (document.body.classList.contains('reader-side-nav') ? '#snSettings' : '#readerSettingsBtn'));
    await page.click(button);
    await until(page, () => !!document.getElementById('readerEngineX'), null, { what: 'the switch' });
    assert.equal(await page.$eval('#readerEngineX', (el) => el.getAttribute('aria-checked') ?? String(el.checked)), 'true');
  });
}

test('while the experimental engine draws, the debug view\'s loaded pages are purple', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { extra: { 'shiori:readerDebugLoaded': 'true' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  await until(page, () => !!document.querySelector('.scrub-segment.debug-loaded'), null, { what: 'a loaded page on the bar' });
  const [seg, x] = await page.evaluate(() => {
    const probe = document.body.appendChild(Object.assign(document.createElement('div'), { style: 'background: var(--debug-x)' }));
    const want = getComputedStyle(probe).backgroundColor; probe.remove();
    const el = document.querySelector('.scrub-segment.debug-loaded:not(.active):not(.tip)') || document.querySelector('.scrub-segment.debug-loaded');
    return [el.classList.contains('active') || el.classList.contains('tip') ? want : getComputedStyle(el).backgroundColor, want];
  });
  assert.equal(seg, x);
});

test('with WebGL2 alone (no WebGPU), the experimental engine draws the page', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { extra: { 'shiori:readerEngineXBackend': '"webgl2"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  const px = await middle(page);
  assert.ok(px && Math.abs(px[0] - 0xcc) < 12 && Math.abs(px[1] - 0x88) < 12 && Math.abs(px[2] - 0x44) < 12, `the page's colour at the middle: ${px}`);
});

test('a translation shown as an image: the experimental engine draws the translated picture itself', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { gid: TR, view: 'translate' });
  assert.ok(await runsX(page), 'not handed over');
  const px = await middle(page);
  assert.ok(px && Math.abs(px[0] - 0x44) < 12 && Math.abs(px[1] - 0x88) < 12 && Math.abs(px[2] - 0xcc) < 12, `the translation's colour at the middle: ${px}`);
});

// Stats for nerds: Y opens it (and the page menu offers it), it shows the engine's figures, kept open on this
// device, and its close button and Y again close it.
test('stats for nerds: Y opens it with the engine\'s figures, its close button closes it, and it is remembered', { skip: !chromePath() }, async (t) => {
  const page = await reader(t);
  assert.ok(await runsX(page), 'the experimental engine draws');
  await page.keyboard.press('y');
  await until(page, () => !!document.querySelector('.rx-stats'), null, { what: 'the panel' });
  await until(page, () => /^\d+ \/ \d+$/.test(document.querySelectorAll('.rx-stats dd')[11]?.textContent || ''), null, { what: 'the decoders figure' });
  const rows = await page.$$eval('.rx-stats dd', (dds) => dds.map((d) => d.textContent));
  assert.match(rows[0], /\S/, 'the engine named');
  assert.match(rows[1], /WebGPU|WebGL2/, 'the renderer named');
  assert.match(rows[2], /^\d+$/, 'frames a second');
  assert.equal(await page.evaluate(() => localStorage.getItem('shiori:readerStats')), 'true');
  await page.click('.rx-stats-close');
  await until(page, () => !document.querySelector('.rx-stats'), null, { what: 'closed by its button' });
  await page.keyboard.press('y');
  await until(page, () => !!document.querySelector('.rx-stats'), null, { what: 'open again' });
  await page.keyboard.press('y');
  await until(page, () => !document.querySelector('.rx-stats'), null, { what: 'closed by Y' });
  assert.equal(await page.evaluate(() => localStorage.getItem('shiori:readerStats')), 'false');
  // the page menu offers it
  await page.mouse.click(640, 450, { button: 'right' });
  await until(page, () => [...document.querySelectorAll('[role="menuitem"]')].some((m) => /Stats for nerds/.test(m.textContent)), null, { what: 'the menu item' });
  // and the keys list names its key (only while the experimental engine is on)
  await page.keyboard.press('Escape');
  await page.keyboard.press('?');
  await until(page, () => [...document.querySelectorAll('[data-kb="row"]')].some((r) => /Stats for nerds/.test(r.textContent) && /\bY\b/.test(r.textContent)), null, { what: 'Y in the keys list' });
});
