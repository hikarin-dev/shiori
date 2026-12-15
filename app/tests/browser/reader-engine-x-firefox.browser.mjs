// reader-engine-x-firefox.browser.mjs — the experimental reader engine in Firefox (round 7: capability tiers, no
// hand-off for the browser's name): it runs at the best tier Firefox gives (its render thread in a worker or on the
// page; WebGPU, WebGL2 or a 2D canvas), draws the page, turns pages, and scrolls the strip. Each tier it is asked
// for runs too. Firefox in a profile of its own (puppeteer's), headless.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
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

after(() => { if (tiers.length) console.log(`# Firefox tiers: ${tiers.join('; ')}`); });
