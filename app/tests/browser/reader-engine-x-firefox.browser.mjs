// reader-engine-x-firefox.browser.mjs — the experimental reader engine in Firefox (round 7: capability tiers, no
// hand-off for the browser's name): it runs at the best tier Firefox gives (its render thread in a worker or on the
// page; WebGPU, WebGL2 or a 2D canvas), draws the page, turns pages, and scrolls the strip. Each tier it is asked
// for runs too. Firefox in a profile of its own (puppeteer's), headless.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { startServer } from './harness.mjs';

const firefox = [process.env.FIREFOX_PATH, 'C:/Program Files/Mozilla Firefox/firefox.exe',
  '/Applications/Firefox.app/Contents/MacOS/firefox', '/usr/bin/firefox'].find((path) => path && existsSync(path));
const GID = '1790000000991', N = 8;
let server, origin, browser;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (!firefox) return;
  ({ server, origin } = await startServer());
  browser = await puppeteer.launch({ browser: 'firefox', executablePath: firefox, headless: true });
  const page = await open();
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ GID, N }) => {
    const api = await import('/app/js/api.js');
    const png = async (fill) => { const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = fill; g.fillRect(0, 0, 800, 1150); return c.convertToBlob({ type: 'image/png' }); };
    await api.meta.put({ galleryId: GID, title: { english: 'Engine X Firefox fixture' }, numPages: N });
    for (let n = 1; n <= N; n++) await api.pages.put(GID, n, await png(n % 2 ? '#c84' : '#48c'));
  }, { GID, N });
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

async function open() {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', (r) => (r.url().startsWith(origin) ? r.continue() : r.abort()));
  await page.setViewport({ width: 1280, height: 900 });
  return page;
}
async function until(page, fn, arg, what, timeout = 15000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) { last = await page.evaluate(fn, arg).catch((e) => `evaluate failed: ${e.message}`); if (last && !(typeof last === 'string' && last.startsWith('evaluate failed'))) return last; await sleep(200); }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
// the colour on screen at (x, y)
async function colourAt(page, x, y) {
  const shot = await page.screenshot({ encoding: 'base64', clip: { x: x - 10, y: y - 10, width: 20, height: 20 } });
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const o = new OffscreenCanvas(1, 1).getContext('2d');
    o.drawImage(bmp, 10, 10, 1, 1, 0, 0, 1, 1);
    return [...o.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, shot);
}
const near = (px, rgb) => px && rgb.every((v, k) => Math.abs(px[k] - v) < 14);
const ORANGE = [0xcc, 0x88, 0x44], BLUE = [0x44, 0x88, 0xcc];

async function reader(t, settings) {
  const page = await open();
  t.after(() => page.close());
  const problems = [];
  page.on('pageerror', (e) => problems.push(String(e?.message || e)));
  t.after(() => assert.deepEqual(problems, []));
  await page.evaluateOnNewDocument((s) => {
    globalThis.__rxTest = true;
    localStorage.setItem('shiori:devMode', '1');   // (the experimental engine is developer mode's)
    localStorage.setItem('shiori:readerEngineX', 'true');
    localStorage.setItem('shiori:readerFitMode', '"height"');
    localStorage.setItem('shiori:readerThumbsOpen', 'false');
    localStorage.setItem('shiori:readerView', '"off"');
    for (const k of ['shiori:readerEngineXBackend', 'shiori:readerEngineXThread', 'shiori:readerEngineXDecoder']) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
  }, settings);
  await page.goto(`${origin}/reader?g=${GID}&page=1`, { waitUntil: 'load' });
  await until(page, () => document.documentElement.classList.contains('reader-engine-x') && !!window.__rx?.tier && !window.__rx.tier.startsWith('/'), null, 'the experimental engine drawing');
  return page;
}

test('Firefox at phone width shows only the selected reader settings panel', { skip: !firefox }, async t => {
  const p = await reader(t, { 'shiori-reader-nav': 'side', 'shiori:readerMode': '"single"' });
  await p.setViewport({ width: 390, height: 758 });
  await p.evaluate(() => document.getElementById('snSettings').click());
  await p.waitForSelector('#readerSettingsBox');
  for (const tab of ['reading', 'pages', 'display', 'reading', 'pages']) {
    await p.click('[data-rs-tab=' + tab + ']');
    await until(p, tab => document.querySelector('[data-rs-tab=' + tab + ']').getAttribute('aria-selected') === 'true', tab, tab);
    const visible = await p.evaluate(() => [...document.querySelectorAll('[data-rs-panel]')]
      .filter(el => getComputedStyle(el).visibility === 'visible').map(el => el.dataset.rsPanel));
    assert.deepEqual(visible, [tab]);
    if (tab === 'reading') {
      const modes = await p.$$eval('[data-reader-mode]', nodes => nodes.map(node => {
        const r = node.getBoundingClientRect();
        return [r.left, r.top, r.right, r.bottom, node.scrollWidth - node.clientWidth];
      }));
      assert.equal(modes.length, 4);
      assert.ok(modes.every(([left, , right, , overflow]) => left >= 0 && right <= 390 && overflow <= 1), JSON.stringify(modes));
      assert.ok(modes[0][2] <= modes[1][0] && modes[1][3] <= modes[2][1] && modes[2][2] <= modes[3][0]);
    }
  }
  assert.equal(await p.$eval('#readerTapLayout', el => getComputedStyle(el).cursor), 'pointer');
});

const tiers = [];
for (const [name, settings] of [
  ['the best tier Firefox gives', {}],
  ['WebGL2 asked for', { 'shiori:readerEngineXBackend': '"webgl2"' }],
  ['the render thread on the page', { 'shiori:readerEngineXThread': '"main"' }],
  ['no GPU: a 2D canvas', { 'shiori:readerEngineXBackend': '"none"' }],
]) {
  test(`Firefox, ${name}: the experimental engine draws the page and turns pages, never handed over`, { skip: !firefox }, async (t) => {
    const page = await reader(t, { 'shiori:readerMode': '"single"', ...settings });
    const tier = await page.evaluate(() => `${window.__rx.tier}${window.__rx.why ? ` (${window.__rx.why})` : ''}`);
    tiers.push(`${name}: ${tier}`);
    await until(page, () => __rx.drawn(1), null, 'page 1 drawn');
    assert.ok(near(await colourAt(page, 640, 450), ORANGE), 'page 1 at the middle');
    await page.keyboard.press('ArrowRight');
    await until(page, () => __rx.cur === 2 && __rx.drawn(2), null, 'page 2 drawn');
    let px;
    for (const end = Date.now() + 5000; Date.now() < end && !near(px, BLUE); await sleep(150)) px = await colourAt(page, 640, 450);
    assert.ok(near(px, BLUE), `page 2 at the middle: ${px}`);
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('reader-engine-x')), 'still the experimental engine');
  });
}

test('Firefox: the strip under the experimental engine scrolls with the wheel through its pages', { skip: !firefox }, async (t) => {
  const page = await reader(t, { 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"width"' });
  await until(page, () => __rx.drawn(1), null, 'page 1 drawn');
  await page.mouse.move(640, 450);
  for (let k = 0; k < 20; k++) { await page.mouse.wheel({ deltaY: 400 }); await sleep(30); }
  await until(page, () => __rx.cur >= 3 && __rx.drawn(__rx.cur), null, 'a later page drawn');
});

// A translation lettered in a face that changes letters by their neighbours: shaped in the glyph worker (HarfBuzz)
// and drawn a field a glyph, where Firefox's own text puts it (reader-engine-x.browser.mjs has the same in Chrome)
test('Firefox: a translation lettered in a face that shapes words by context, a field a glyph, drawn where the DOM draws it', { skip: !firefox }, async (t) => {
  const CTX = '1790000000989', FACE = 'https://fonts.invalid/context-face.ttf';
  const face = readFileSync(new URL('../fixtures/context-face.ttf', import.meta.url)).toString('base64');
  {
    const page = await open();
    await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
    await page.evaluate(async ({ CTX, FACE, face }) => {
      await (await caches.open('shiori-study-fonts')).put(FACE, new Response(Uint8Array.from(atob(face), (c) => c.charCodeAt(0))));
      const api = await import('/app/js/api.js');
      const png = async (fill) => { const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = fill; g.fillRect(0, 0, 800, 1150); return c.convertToBlob({ type: 'image/png' }); };
      const pg = await png('#4a4');
      await api.meta.put({ galleryId: CTX, title: { english: 'Engine X Firefox context face fixture' }, numPages: 2, translated: true });
      const L = 'DIAVOK';
      for (let k = 1; k <= 2; k++) {
        await api.pages.put(CTX, k, pg);
        const words = Array.from({ length: 30 }, (_, j) => { let n = k * 97 + j * 13, w = 'DIAV'; for (let m = 0; m < 3; m++) { w += L[n % 6]; n = Math.floor(n / 6) + j; } return w; });
        await api.derived.putStudy(CTX, k, { bg: pg, page: { w: 800, h: 1150 }, bubbles: [{ box: { x: 0.04, y: 0.05, w: 0.92, h: 0.6 }, region: { x: 0.04, y: 0.05, w: 0.92, h: 0.6 }, tr: words.join(' '), src: 'やあ', style: { fontSize: 44, fg: [255, 0, 0], bg: [74, 170, 68], font: { name: 'Context', url: FACE } } }] });
      }
    }, { CTX, FACE, face });
    await page.close();
  }
  const page = await open();
  t.after(() => page.close());
  await page.evaluateOnNewDocument(() => {
    globalThis.__rxTest = true;
    for (const [k, v] of Object.entries({ devMode: '1', readerEngineX: 'true', readerMode: '"single"', readerFitMode: '"height"', readerThumbsOpen: 'false', readerView: '"translate"', readerTranslateDisplay: '"text"' })) localStorage.setItem(`shiori:${k}`, v);
  });
  await page.goto(`${origin}/reader?g=${CTX}&page=1`, { waitUntil: 'load' });
  await until(page, () => document.documentElement.classList.contains('reader-engine-x') && !!window.__rx?.tier && !window.__rx.tier.startsWith('/'), null, 'the experimental engine drawing');
  await sleep(4000);
  await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
  const d = await until(page, () => window.__rxDump && { tier: __rx.tier, shows: window.__rxDump.shows, glyphs: window.__rxDump.glyphs }, null, 'the dump');
  t.diagnostic(JSON.stringify(d));
  assert.ok(d.shows.length && d.shows.every(([, shows, tex, text]) => shows && tex && text), `the page shown with its text (${JSON.stringify(d.shows)})`);
  assert.ok(d.glyphs <= 16, `a field a glyph, not a word (${d.glyphs} fields)`);
  const red = async () => {
    const b64 = await page.screenshot({ encoding: 'base64' });
    return page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob()), o = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
      o.drawImage(bmp, 0, 0);
      const px = o.getImageData(0, 0, bmp.width, bmp.height).data, m = [];
      for (let i = 0; i < px.length; i += 4) m.push(px[i] > 160 && px[i + 1] < 110 ? 1 : 0);
      return m;
    }, b64);
  };
  const gpu = await red();
  await page.addStyleTag({ content: '.rx-layers .study-text-content { -webkit-text-fill-color: currentColor !important } canvas { opacity: 0 !important }' });
  await sleep(300);
  const dom = await red();
  let both = 0, either = 0;
  for (let i = 0; i < gpu.length; i++) { both += gpu[i] & dom[i]; either += gpu[i] | dom[i]; }
  t.diagnostic(`red overlap ${(both / Math.max(1, either)).toFixed(3)} of ${either}`);
  assert.ok(either > 5000 && both / either > 0.9, `the GPU's text where Firefox's is (${(both / Math.max(1, either)).toFixed(3)} shared)`);
});

after(() => { if (tiers.length) console.log(`# Firefox tiers: ${tiers.join('; ')}`); });
