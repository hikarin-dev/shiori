// reader-engine-x.browser.mjs — the experimental reader engine (src/reader-x/, plans/reader-engine-x.md): the
// switch in the reader's settings shows the setting, whichever navigation and whichever engine runs (the owner,
// 2026-12-14: on in Settings, it showed off with the side navigation); the debug view's loaded pages are purple
// while it draws (blue: the reader's own engine); it draws with WebGL2 where WebGPU isn't had; a translation
// shown as an image is its own, not handed over.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const GID = '1790000000971', TR = '1790000000972', ST = '1790000000973', N = 8, LONG = '1790000000974', NL = 60, BIG = '1790000000975';
let server, origin, browser;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ GID, TR, ST, N, LONG, NL, BIG }) => {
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
    // text over the pages: a clean background (green) with one balloon a page, as a translation shown as text and
    // as study mode shows it
    const bg = await png('#4a4');
    await api.meta.put({ galleryId: ST, title: { english: 'Engine X text fixture' }, numPages: N, translated: true });
    for (let n = 1; n <= N; n++) {
      await api.pages.put(ST, n, page);
      await api.derived.putStudy(ST, n, { bg, page: { w: 800, h: 1150 }, bubbles: [
        { box: { x: 0.2, y: 0.2, w: 0.6, h: 0.1 }, region: { x: 0.15, y: 0.15, w: 0.7, h: 0.2 }, tr: `Hello ${n}`, src: 'やあ', style: { fontSize: 40, fg: [0, 0, 0] } },
      ] });
    }
    // a longer gallery, its pages in turns of colour, for the strip moved through
    // pages larger than a phone shows them, for a pinch drawn sharp
    await api.meta.put({ galleryId: BIG, title: { english: 'Engine X large pages fixture' }, numPages: 4 });
    { const c = new OffscreenCanvas(2400, 3450), g = c.getContext('2d'); g.fillStyle = '#c84'; g.fillRect(0, 0, 2400, 3450); const b = await c.convertToBlob({ type: 'image/png' }); for (let n = 1; n <= 4; n++) await api.pages.put(BIG, n, b); }
    await api.meta.put({ galleryId: LONG, title: { english: 'Engine X long fixture' }, numPages: NL });
    for (let n = 1; n <= NL; n++) await api.pages.put(LONG, n, await png(['#c84', '#8c4', '#48c'][n % 3]));
  }, { GID, TR, ST, N, LONG, NL, BIG });
  await page.close();
});

after(async () => { await browser?.close(); server?.close(); });

async function reader(t, { nav = 'top', gid = GID, view = 'off', extra = {}, size = [1280, 900], beforeOpen } = {}) {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.setViewport({ width: size[0], height: size[1] });
  if (beforeOpen) await page.evaluateOnNewDocument(beforeOpen);
  await page.evaluateOnNewDocument((o) => {
    // A previous test may have forced a small atlas, a different study display or a
    // zoom. The profile shares settings between tabs, including with the reference engine.
    // Run once per new test tab. Reloading the same tab must retain choices
    // made inside the test, including the advanced GPU budget.
    if (!sessionStorage.getItem('readerFixture')) {
      for (const k of Object.keys(localStorage)) if (k.startsWith('shiori:reader') || k.startsWith('shiori-reader-')) localStorage.removeItem(k);
      sessionStorage.setItem('readerFixture', '1');
    }
    localStorage.setItem('shiori:devMode', '1');   // (the experimental engine is developer mode's)
    localStorage.setItem('shiori:readerEngineX', 'true');
    localStorage.setItem('shiori-reader-nav', o.nav);
    localStorage.setItem('shiori:readerMode', '"single"');
    localStorage.setItem('shiori:readerFitMode', '"height"');
    localStorage.setItem('shiori:readerThumbsOpen', 'false');
    localStorage.setItem('shiori:readerView', JSON.stringify(o.view));
    localStorage.setItem('shiori:readerTranslateDisplay', '"image"');
    // (as each test starts: one test's bar place or pinned top bar stays in the browser for the next)
    localStorage.setItem('shiori:readerProgressPosition', '"bottom"');
    localStorage.setItem('shiori-reader-pin', '0');
    localStorage.setItem('shiori:readerDim', '0');
    localStorage.removeItem('shiori:readerEngineXBackend'); localStorage.removeItem('shiori:readerEngineXThread'); localStorage.removeItem('shiori:readerEngineXDecoder');
    for (const [k, v] of Object.entries(o.extra)) localStorage.setItem(k, v);
    // the text layers over the pages shown (.rx-layers: unseen, the GPU draws their text; placed where their pages are
    // at rest, for the pointer)
    window.__shownWraps = () => [...document.querySelectorAll('.rx-layers > .page-wrap:not(.rx-unplaced)')];
  }, { nav, view, extra });
  await page.goto(`${origin}/reader?g=${gid}&page=2`, { waitUntil: 'load' });
  await until(page, () => getComputedStyle(document.getElementById('loadingScreen')).display === 'none'
    && document.getElementById('pageCounter')?.textContent.trim().length > 0, null, { what: 'the reader' });
  await sleep(600);
  return page;
}
const runsX = (page) => page.evaluate(() => document.documentElement.classList.contains('reader-engine-x'));
// The colour on screen at the window's middle (the page: drawn there in single page, fit height).
async function middle(page, screenY = 450) {
  const y = await page.evaluate(y => scrollY + y - 10, screenY);   // a strip uses the document's native scroll position
  const shot = await page.screenshot({ encoding: 'base64', clip: { x: 630, y, width: 20, height: 20 }, captureBeyondViewport: false });   // (beyond the viewport, the page is resized for the shot)
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const o = new OffscreenCanvas(1, 1).getContext('2d');
    o.drawImage(bmp, 10, 10, 1, 1, 0, 0, 1, 1);
    return [...o.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, shot);
}

async function seedMovingPages() {
  const seed = await openPage(browser, origin);
  await seed.goto(origin + '/tasks');
  const id = await seed.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const gid = '1790000001241';
    await api.meta.put({ galleryId: gid, title: { english: 'Moving pages' }, numPages: 4, translated: true });
    const c = new OffscreenCanvas(1200, 1800), g = c.getContext('2d');
    g.fillStyle = '#00ff00'; g.fillRect(0, 0, 1200, 1800);
    const still = await c.convertToBlob();
    await api.pages.put(gid, 1, still);
    await api.pages.put(gid, 4, still);
    // A GIF with two 180 ms frames, deliberately missing its MIME type.
    const frame = pixel => [33, 249, 4, 0, 18, 0, 0, 0, 44, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, pixel, 1, 0];
    const gif = new Blob(['GIF89a', new Uint8Array([1, 0, 1, 0, 128, 0, 0, 255, 0, 0, 0, 0, 255]),
      new Uint8Array([33, 255, 11]), 'NETSCAPE2.0', new Uint8Array([3, 1, 0, 0, 0, ...frame(68), ...frame(76), 59])]);
    await api.pages.put(gid, 2, gif);
    await api.derived.putTranslation(gid, 2, { image: still, pipeline: { job: 'moving', lines: [], read: [], regions: [] } });
    // Multiplex two real WebP frames, large enough for both screen-size paths.
    const bytes = (...a) => new Uint8Array(a);
    const length = n => bytes(n, n >> 8, n >> 16, n >> 24);
    const dimensions = bytes(1199, 1199 >> 8, 0, 1799, 1799 >> 8, 0);
    const chunk = (tag, ...parts) => {
      const data = new Blob(parts);
      return new Blob([tag, length(data.size), data, bytes(...(data.size % 2 ? [0] : []))]);
    };
    const parts = ['WEBP', chunk('VP8X', bytes(2, 0, 0, 0), dimensions), chunk('ANIM', bytes(0, 0, 0, 0, 0, 0))];
    for (const fill of ['#ff0000', '#0000ff']) {
      g.fillStyle = fill; g.fillRect(0, 0, 1200, 1800);
      const image = await c.convertToBlob({ type: 'image/webp' });
      const data = new DataView(await image.arrayBuffer());
      let p = 12;
      // Colour profiles and the still container's VP8X stay outside ANMF.
      while (data.getUint32(p) !== 0x56503820 && data.getUint32(p) !== 0x5650384c) {
        const size = data.getUint32(p + 4, true);
        p += 8 + size + size % 2;
      }
      parts.push(chunk('ANMF', bytes(0, 0, 0, 0, 0, 0), dimensions, bytes(180, 0, 0, 2),
        image.slice(p, p + 8 + data.getUint32(p + 4, true) + data.getUint32(p + 4, true) % 2)));
    }
    await api.pages.put(gid, 3, new Blob([chunk('RIFF', ...parts)], { type: 'image/webp' }));
    return gid;
  });
  await seed.close();
  return id;
}

async function checkMovingPage(page, label) {
  const seen = new Set();
  for (let n = 0; n < 22 && seen.size < 2; n++) {
    const [r, , b] = await middle(page);
    if (r > 200 && b < 50) seen.add('red');
    if (b > 200 && r < 50) seen.add('blue');
    await sleep(55);
  }
  assert.equal(seen.size, 2, label + ' showed ' + [...seen]);
}

for (const backend of ['webgpu', 'webgl2', 'none']) test(backend + ' animates GIF and fitted WebP pages only while visible',
  { skip: !chromePath() }, async t => {
    const page = await reader(t, { gid: await seedMovingPages(), extra: {
      'shiori:readerEngineXBackend': JSON.stringify(backend), 'shiori:readerSmoothScroll': 'false',
    } });
    if (!await page.evaluate(() => !!window.ImageDecoder)) return t.skip('requires ImageDecoder');
    const tier = await page.evaluate(() => window.__rx?.tier);
    assert.ok(tier, 'still running Engine X');
    if (!tier.startsWith((backend === 'none' ? 'canvas2d' : backend) + '/')) return t.skip('requires ' + backend);
    await checkMovingPage(page, 'GIF');
    if (backend === 'webgpu') {
      for (const hide of [true, false]) {
        await page.evaluate(hide => {
          if (hide) Object.defineProperty(document, 'hidden', { configurable: true, value: true });
          else delete document.hidden;
          window.__rxDump = null;
          document.dispatchEvent(new Event('visibilitychange'));
        }, hide);
        await until(page, hide => {
          __rx.dump();
          return window.__rxDump?.animating.join() === (hide ? '' : '1');
        }, hide, { what: hide ? 'stop playback when hidden' : 'restart playback when shown' });
      }
      await checkMovingPage(page, 'resumed GIF');
    }
    for (const n of [3, 4, 2]) {
      await page.evaluate(n => { window.__rxDump = null; __rx.goTo(n); }, n);
      await until(page, n => {
        __rx.dump();
        return __rx.drawn(n) && window.__rxDump?.animating.join() === (n === 4 ? '' : String(n - 1));
      }, n, { what: 'animation follows the visible texture on page ' + n });
      if (n === 4) assert.ok((await middle(page))[1] > 220);
      else await checkMovingPage(page, 'page ' + n);
    }
    assert.equal(await page.evaluate(() => window.__rx?.tier), tier);
  });

test('a static translation replaces a playing original until the view switches back', { skip: !chromePath() }, async t => {
  const page = await reader(t, { gid: await seedMovingPages() });
  if (!await page.evaluate(() => !!window.ImageDecoder)) return t.skip('requires ImageDecoder');
  await checkMovingPage(page, 'original');
  for (const original of [false, true]) {
    await page.keyboard.press('t');
    await until(page, original => {
      __rx.dump();
      const d = window.__rxDump;
      return d && !d.flip && __rx.drawn(2) && d.picKey === (original ? 'o' : 't') &&
        d.animating.join() === (original ? '1' : '');
    }, original, { what: original ? 'resume the cached original' : 'stop playback on the translated picture' });
    if (original) await checkMovingPage(page, 'restored original');
    else {
      await sleep(450);
      assert.ok((await middle(page))[1] > 220, 'late animation frames cannot overwrite the translation');
    }
  }
});

test('a finite animated PNG finishes on its last frame and releases its decoder', { skip: !chromePath() }, async t => {
  const num = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const chunk = (key, ...parts) => {
    const data = Buffer.concat([Buffer.from(key), ...parts]);
    return Buffer.concat([num(data.length - 4), data, num(crc32(data))]);
  };
  const control = index => chunk('fcTL', num(index), num(1), num(1), num(0), num(0), Buffer.from([0, 1, 0, 5, 0, 0]));
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', num(1), num(1), Buffer.from([8, 6, 0, 0, 0])),
    chunk('acTL', num(2), num(1)),
    control(0), chunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
    control(1), chunk('fdAT', num(2), deflateSync(Buffer.from([0, 0, 0, 255, 255]))),
    chunk('IEND'),
  ]);
  const gid = '1790000001242';
  const seed = await openPage(browser, origin);
  await seed.goto(origin + '/tasks');
  await seed.evaluate(async ({ gid, data }) => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Play once' }, numPages: 2 });
    const blob = new Blob([new Uint8Array(data)], { type: 'image/png' });
    for (const n of [1, 2]) await api.pages.put(gid, n, blob);
  }, { gid, data: [...png] });
  await seed.close();
  const page = await reader(t, { gid });
  if (!await page.evaluate(() => !!window.ImageDecoder)) return t.skip('requires ImageDecoder');
  await until(page, () => {
    __rx.dump();
    return __rx.drawn(2) && window.__rxDump?.animating.length === 0;
  }, null, { what: 'finished animation' });
  for (let i = 0; i < 5; i++) {
    assert.ok((await middle(page))[2] > 220, 'holds the final blue frame');
    await sleep(95);
  }
});

test('Classic keeps a fitted animation on the native image when playback falls back', { skip: !chromePath() }, async t => {
  const page = await reader(t, { gid: await seedMovingPages(), extra: {
    'shiori:readerEngineXThread': '"main"', 'shiori:readerSmoothScroll': 'false',
  }, beforeOpen: () => Object.defineProperty(window, 'ImageDecoder', { value: undefined }) });
  await until(page, () => !window.__rx && !document.documentElement.classList.contains('reader-engine-x'),
    null, { what: 'Classic fallback for the visible animation' });
  await checkMovingPage(page, 'native GIF');
  await page.keyboard.press('ArrowRight');
  await until(page, () => document.querySelector('#pageCounter').textContent.trim().startsWith('3'), null, { what: 'fitted animated WebP' });
  await sleep(800);
  await checkMovingPage(page, 'native WebP');
});

for (const mode of ['double', 'double-strip']) test(mode + ' keeps both animated pages playing across a resize', { skip: !chromePath() }, async t => {
  const page = await reader(t, { gid: await seedMovingPages(), extra: {
    'shiori:readerMode': JSON.stringify(mode), 'shiori:readerCoverOffset': 'true',
  } });
  if (!await page.evaluate(() => !!window.ImageDecoder)) return t.skip('requires ImageDecoder');
  for (const width of [1280, 1100]) {
    await page.setViewport({ width, height: 900 });
    await until(page, () => {
      __rx.dump();
      return __rx.drawn(2) && __rx.drawn(3) && window.__rxDump?.animating.slice().sort().join() === '1,2';
    }, null, { what: 'both visible animations active' });
    const points = await page.evaluate(() => [2, 3].map(n => { const b = __rx.box(n); return [b.x + b.w / 2, b.y + b.h / 2]; }));
    const seen = [new Set(), new Set()];
    for (let n = 0; n < 20 && seen.some(s => s.size < 2); n++) {
      (await colourAt(page, points)).forEach(([r, , b], i) => {
        if (r > 200 && b < 50) seen[i].add('red');
        if (b > 200 && r < 50) seen[i].add('blue');
      });
      await sleep(60);
    }
    assert.deepEqual(seen.map(s => s.size), [2, 2]);
  }
});

test('a transferred picture returns to the cache for another decode after resizing', { skip: !chromePath() }, async t => {
  const page = await reader(t, { gid: LONG });
  await page.evaluate(async n => {
    const { pages } = await import('/app/js/api.js');
    const { encode, decode } = await import('/app/js/desktop-wire.js');
    const get = pages.forDecoder;
    window.sentPictures = [];
    pages.forDecoder = async (...args) => {
      const record = await get(...args);
      if (args[1] !== n) return record;
      const frame = await encode({ id: 1, ok: true, result: record });
      const { result } = decode(frame, () => 'blob');
      sentPictures.push(result.blob.data);
      return result;
    };
    __rx.goTo(n);
  }, NL);
  const size = () => until(page, n => {
    __rx.dump();
    const d = window.__rxDump;
    return d?.sizes[n - 1] && __rx.drawn(n) && !d.busy.includes(n - 1) && d.sizes[n - 1][1];
  }, NL, { what: 'the last page decoded at the window height' });
  const before = await size();
  await page.setViewport({ width: 1280, height: 680 });
  await until(page, ({ n, before }) => {
    __rx.dump();
    return __rxDump.sizes[n - 1]?.[1] < before && __rx.drawn(n);
  }, { n: NL, before }, { what: 'the same compressed file decoded at the new size' });
  const result = await page.evaluate(() => ({
    sent: sentPictures.map(bytes => bytes.byteLength),
    failed: __rxDump.textEv.filter(e => e[1] === 'decodeFail'),
  }));
  assert.deepEqual(result, { sent: [0], failed: [] });
});

for (const backend of ['webgpu', 'webgl2']) test(backend + ' strip prefetch keeps native page coordinates and loads the rest before showing lower rows or a spread', { skip: !chromePath() }, async t => {
  const gid = backend === 'webgpu' ? '1790000000942' : '1790000000899';
  const seed = await openPage(browser, origin);
  await seed.goto(origin + '/tasks');
  await seed.evaluate(async gid => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Strip prefetch' }, numPages: 8 });
    const c = new OffscreenCanvas(1280, 2400), g = c.getContext('2d');
    for (let n = 1; n <= 8; n++) {
      c.width = n === 6 || n === 7 ? 1279 : 1280;
      c.height = n === 7 ? 2399 : 2400;
      g.fillStyle = '#111'; g.fillRect(0, 0, 1280, 2400);
      g.fillStyle = '#eee'; g.fillRect(0, 480, 1280, 580);
      g.fillStyle = '#787878'; g.fillRect(0, 1200, 1280, 1200);
      if (n !== 6 && n !== 7) {
        await api.pages.put(gid, n, await c.convertToBlob({ type: 'image/png' }));
        continue;
      }
      // Two odd widths, one odd height, distinct colours above and below
      // the prefetch boundary. Keep the opaque VP8 chunk of the sRGB canvas.
      g.fillStyle = '#df5527'; g.fillRect(0, 480, 1280, 580);
      g.fillStyle = '#4272db'; g.fillRect(0, 1200, 1280, 1200);
      const bytes = await (await c.convertToBlob({ type: 'image/webp', quality: 0.9 })).arrayBuffer();
      const view = new DataView(bytes);
      let at = 12;
      while (at + 8 <= bytes.byteLength && view.getUint32(at) !== 0x56503820) {
        const size = view.getUint32(at + 4, true);
        at += 8 + size + (size & 1);
      }
      if (at + 8 > bytes.byteLength) throw Error('no VP8 payload');
      const size = view.getUint32(at + 4, true), length = 8 + size + (size & 1);
      view.setUint32(4, 4 + length, true);
      await api.pages.put(gid, n, new Blob([bytes.slice(0, 12), bytes.slice(at, at + length)], { type: 'image/webp' }));
    }
  }, gid);
  await seed.close();
  const page = await reader(t, { gid, extra: {
    'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '1',
    'shiori:readerSmoothScroll': 'false', 'shiori:readerEngineXMemory': '8',
    'shiori:readerEngineXBackend': JSON.stringify(backend),
  } });
  await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 }));
  await page.reload({ waitUntil: 'load' });
  await until(page, () => window.__rx?.drawn(2), null, { what: 'opening page' });
  if (!await page.evaluate(b => __rx.tier.startsWith(b + '/') && !!window.ImageDecoder, backend)) return t.skip('requires ' + backend + ' and ImageDecoder');
  const state = await until(page, () => {
    __rx.dump();
    const d = window.__rxDump;
    return d?.tex.length === 8 && { rows: d.topRows, indexed: d.indexed, bytes: d.texBytes, sizes: d.sizes };
  }, null, { what: 'neighbouring native strip images' });
  assert.ok(state.rows[5] && !state.rows[1], JSON.stringify(state));
  assert.deepEqual(state.sizes[5], [1279, 2400]);
  assert.deepEqual(state.sizes[6], [1279, 2399]);
  assert.ok(state.rows[6], 'a partial texture also fits the odd height');
  if (backend === 'webgl2') assert.ok(state.indexed.includes(2), 'the plain PNG uses its exact palette');
  let expected = 0;
  for (const [i, [w, h]] of Object.entries(state.sizes)) {
    const rows = state.rows[i] || h;
    if (state.rows[i]) assert.ok(rows >= 902 && rows < 930 && !(rows % 2), JSON.stringify(state));
    // Both chroma planes together need 1280 columns even for odd widths.
    if (backend === 'webgl2') expected += state.indexed.includes(+i) ? w * (rows + 1) : w * rows * 4;
    else expected += 1280 * (rows + (+i === 5 || +i === 6 ? Math.ceil(rows / 2) : 1));
  }
  assert.equal(state.bytes, expected);
  await page.evaluate(() => __rx.goTo(6));
  await until(page, () => __rx.drawn(6), null, { what: 'prefetched page' });
  const band = await middle(page, 650);
  assert.ok([223, 85, 39].every((v, k) => Math.abs(band[k] - v) <= 5), 'orange band at full page coordinate ' + band);
  await page.evaluate(() => { window.__rxDump = null; scrollBy(0, 1160); });
  await until(page, () => {
    __rx.dump();
    return __rx.drawn(6) && window.__rxDump && !__rxDump.topRows[5];
  }, null, { what: 'full picture after a scroll into the lower half' });
  const lower = await middle(page);
  assert.ok([66, 114, 219].every((v, k) => Math.abs(lower[k] - v) <= 5), JSON.stringify(lower));
  await page.keyboard.press('1');
  await until(page, () => __rx.mode === 'single', null, { what: 'single page' });
  await page.evaluate(() => __rx.goTo(8));
  await until(page, () => __rx.drawn(8), null, { what: 'whole last page' });
  assert.equal(await page.evaluate(() => __rx.losses), 0);
});

for (const backend of ['webgpu', 'webgl2']) test(backend + ' resized JPEG strip pages retain the exact grey row count and keep colour below the fold', { skip: !chromePath() }, async t => {
  const gid = backend === 'webgpu' ? '1790000000944' : '1790000001199';
  const seed = await openPage(browser, origin);
  await seed.goto(origin + '/tasks');
  await seed.evaluate(async gid => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Resized JPEG' }, numPages: 8 });
    const c = new OffscreenCanvas(1920, 2852), g = c.getContext('2d');
    g.fillStyle = '#444'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#ccc'; g.fillRect(0, 1500, c.width, 1400);
    const jpeg = () => c.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
    const grey = await jpeg();
    for (let n = 1; n <= 7; n++) await api.pages.put(gid, n, grey);
    g.fillStyle = '#cc4422'; g.fillRect(0, 1500, c.width, 1400);
    await api.pages.put(gid, 8, await jpeg());
  }, gid);
  await seed.close();
  const page = await reader(t, { gid, extra: {
    'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '1',
    'shiori:readerSmoothScroll': 'false', 'shiori:readerEngineXMemory': '8', 'shiori:readerEngineXBackend': JSON.stringify(backend),
  } });
  await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 }));
  await page.reload({ waitUntil: 'load' });
  await until(page, () => window.__rx?.drawn(2), null, { what: 'opening JPEG' });
  if (!await page.evaluate(b => __rx.tier.startsWith(b + '/') && !!window.ImageDecoder, backend)) return t.skip('requires ' + backend + ' and ImageDecoder');
  const d = await until(page, () => {
    __rx.dump();
    const d = window.__rxDump;
    return d?.tex.length === 8 && { rows: d.topRows, sizes: d.sizes, bytes: d.texBytes, mono: d.monoPages };
  }, null, { what: 'all resized pictures' });
  assert.ok(d.mono >= 7 && Object.keys(d.rows).some(i => d.rows[i] && d.sizes[i][1] % 2), JSON.stringify(d));
  assert.ok(d.rows[7] >= 902 && d.rows[7] < d.sizes[7][1] / 2, 'prefetch just the neutral top of the colour page');
  // Every retained row is grey. The full replacement must check again.
  const bytes = Object.values(d.sizes).reduce((sum, [w, h], i) => sum + w * (d.rows[i] || h), 0);
  assert.equal(d.bytes, bytes);
  // Grow the viewport far enough to expose rows that were never uploaded.
  // The page must be promoted before it can cover the new view.
  await page.setViewport({ width: 1280, height: 1150 });
  await page.evaluate(() => { window.__rxDump = null; __rx.goTo(8); });
  await until(page, () => {
    __rx.dump();
    return __rx.drawn(8) && window.__rxDump && !__rxDump.topRows[7];
  }, null, { what: 'colour page promoted after the viewport grows' });
  const resized = await middle(page, 1100);
  assert.ok([204, 68, 34].every((v, k) => Math.abs(resized[k] - v) <= 4), JSON.stringify(resized));
  await page.setViewport({ width: 1280, height: 900 });
  for (const [n, colour] of [[6, [204, 204, 204]], [8, [204, 68, 34]]]) {
    await page.evaluate(n => __rx.goTo(n), n);
    await until(page, n => __rx.drawn(n), n, { what: 'the top of the requested JPEG' });
    assert.ok((await middle(page)).every(v => Math.abs(v - 68) <= 2));
    await page.evaluate(() => scrollBy(0, 940));
    await until(page, n => {
      __rx.dump();
      return __rx.drawn(n) && !__rxDump?.topRows[n - 1] && __rowRect(n).top < -850;
    }, n, { what: 'whole JPEG after scrolling' });
    const lower = await middle(page);
    assert.ok(colour.every((v, i) => Math.abs(lower[i] - v) <= 4), JSON.stringify(lower));
  }
});

for (const backend of ['webgpu', 'webgl2']) test(backend + ' fitted pages keep green and restore all channels when red and blue differ', { skip: !chromePath() }, async t => {
  const gid = backend === 'webgpu' ? '1790000001197' : '1790000001198';
  const seed = await openPage(browser, origin);
  await seed.goto(origin + '/tasks');
  await seed.evaluate(async gid => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Fitted channels' }, numPages: 3 });
    const canvas = new OffscreenCanvas(1800, 2400), g = canvas.getContext('2d');
    for (const [i, colour] of ['#424242', '#c463c4', '#c46336'].entries()) {
      g.fillStyle = colour;
      g.fillRect(0, 0, canvas.width, canvas.height);
      await api.pages.put(gid, i + 1, await canvas.convertToBlob());
    }
  }, gid);
  await seed.close();
  const page = await reader(t, { gid, size: [1280, 1344], extra: {
    'shiori:readerEngineXBackend': JSON.stringify(backend), 'shiori:readerEngineXMemory': '8',
  } });
  await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 }));
  await page.reload({ waitUntil: 'load' });
  await until(page, () => window.__rx?.drawn(2), null, { what: 'paired channels' });
  if (!await page.evaluate(b => __rx.tier.startsWith(b + '/') && !!window.VideoFrame, backend)) return t.skip('requires ' + backend + ' and VideoFrame');
  const d = await until(page, () => {
    __rx.dump();
    const d = window.__rxDump;
    return d?.tex.length === 3 && { sizes: d.sizes, bytes: d.texBytes };
  }, null, { what: 'two RG8 and one RGBA8 picture' });
  const expected = Object.values(d.sizes).reduce((sum, [w, h], i) => sum + w * h * (i === 2 ? 4 : 2), 0);
  assert.equal(d.bytes, expected);
  for (const [n, blue] of [[2, 196], [3, 54], [2, 196]]) {
    await page.evaluate(n => __rx.goTo(n), n);
    await until(page, n => __rx.drawn(n), n, { what: 'page ' + n });
    const rgb = await middle(page);
    assert.ok([196, 99, blue].every((v, c) => Math.abs(v - rgb[c]) <= 2), 'page ' + n + ' showed ' + rgb);
  }
});

test('full size and resized WebP pages preserve greys and colour when switching formats', { skip: !chromePath() }, async t => {
  const gid = '1790000000959';
  const seed = await openPage(browser, origin);
  await seed.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await seed.evaluate(async gid => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Engine X monochrome and colour' }, numPages: 6 });
    const canvas = new OffscreenCanvas(1280, 1664), ctx = canvas.getContext('2d');
    for (const [k, fill] of ['#222', '#888', '#d12e20', '#eee'].entries()) {
      ctx.fillStyle = fill; ctx.fillRect(0, 0, canvas.width, canvas.height);
      // Canvas exports an extended file with a colour profile. Use the
      // simple VP8 payload of these opaque sRGB swatches, as in a scan.
      const encoded = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
      const bytes = new Uint8Array(await encoded.arrayBuffer()), view = new DataView(bytes.buffer);
      let at = 12;
      while (at + 8 <= bytes.length && view.getUint32(at) !== 0x56503820) {
        const size = view.getUint32(at + 4, true);
        at += 8 + size + (size & 1);
      }
      if (at + 8 > bytes.length) throw Error('no VP8 payload');
      const size = view.getUint32(at + 4, true);
      const frame = bytes.subarray(at, at + 8 + size + (size & 1));
      view.setUint32(4, 4 + frame.length, true);
      await api.pages.put(gid, k + 1, new Blob([bytes.subarray(0, 12), frame], { type: 'image/webp' }));
    }
    // Two RGB pages. Even a small patch of colour away from the corners
    // must keep all its channels after the profile has been applied.
    ctx.fillStyle = '#57b483'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await api.pages.put(gid, 5, await canvas.convertToBlob({ type: 'image/webp' }));
    ctx.fillStyle = '#304bef'; ctx.fillRect(620, 430, 40, 40);
    ctx.fillStyle = '#30ef4b'; ctx.fillRect(670, 430, 40, 40);
    await api.pages.put(gid, 6, await canvas.convertToBlob({ type: 'image/png' }));
  }, gid);
  await seed.close();
  const sample = async decoder => {
    const page = await reader(t, { gid, extra: { 'shiori:readerEngineXDecoder': JSON.stringify(decoder) } });
    const pixels = [];
    for (const height of [900, 1664]) {
      await page.setViewport({ width: 1280, height });
      await sleep(450);
      for (const n of [2, 3, 1, 4]) {
        await page.evaluate(n => __rx.goTo(n), n);
        await until(page, n => __rx.drawn(n), n, { what: 'the new full-resolution picture' });
        await sleep(60);
        pixels.push(await middle(page));
      }
    }
    await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
    const count = await until(page, () => window.__rxDump && [__rxDump.monoPages, __rx.losses], null, { what: 'decode path' });
    assert.equal(count[1], 0, 'device stayed available');
    t.diagnostic(`${decoder} decoded ${count[0]} monochrome pages including resizes, colours ${JSON.stringify(pixels)}`);
    if (decoder === 'bitmap') assert.equal(count[0], 0);
    else assert.ok(count[0] >= 3, 'three monochrome pages took the one-channel path');
    return pixels;
  };
  const rgb = await sample('bitmap'), mono = await sample('auto');
  for (let k = 0; k < rgb.length; k++) {
    if (k % 4 === 1) assert.ok(mono[k][0] > mono[k][1] + 100, 'a colour page stays red');
    assert.ok(rgb[k].every((v, j) => Math.abs(mono[k][j] - v) <= 2), `sample ${k} was ${mono[k]}, expected ${rgb[k]}`);
  }
  const strip = await reader(t, { gid, extra: {
    'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '1',
    'shiori:readerSmoothScroll': 'false',
  } });
  const state = await until(strip, () => {
    __rx.dump();
    const d = window.__rxDump;
    return d?.tex.length === 6 && { bytes: d.texBytes, sizes: d.texSizes, losses: __rx.losses };
  }, null, { what: 'six full-size strip textures' });
  assert.equal(state.losses, 0);
  assert.equal(state.bytes, 1280 * 1664 * (3 + 1.5 + 1 + 4) + 1280, `three greys, I420, indexed and RGBA, ${state.sizes}`);
  const colours = { 2: mono[4], 3: mono[5], 5: [87, 180, 131], 6: [48, 75, 239] };
  for (const n of [3, 5, 6, 3, 2]) {
    await strip.evaluate(n => __rx.goTo(n), n);
    await until(strip, n => __rx.cur === n && __rx.drawn(n), n, { what: 'the requested strip picture' });
    await sleep(60);
    const sample = await middle(strip);
    const expected = colours[n];
    assert.ok(sample.every((v, i) => Math.abs(v - expected[i]) <= 3), `page ${n} was ${sample}, expected ${expected}`);
  }
});

// (handed over: no way to draw at all (a test knob), which hands the gallery to the reader's own engine)
for (const [nav, handed] of [['top', false], ['side', false], ['side', true]]) {
  test(`${nav === 'side' ? 'the side' : 'the top'} navigation${handed ? ', handed to the reader\'s own engine' : ''}: the reader's settings show the experimental engine on, as Settings has it`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { nav, extra: { 'shiori-reader-pin': '1', ...(handed ? { 'shiori:readerEngineXBackend': '"fail"' } : {}) } });   // (the top bar pinned: its button on screen)
    if (handed) {
      await until(page, () => !document.documentElement.classList.contains('reader-engine-x') && getComputedStyle(document.getElementById('loadingScreen')).display === 'none', null, { what: 'handed over' });
    }
    const button = await page.evaluate(() => (document.body.classList.contains('reader-side-nav') ? '#snSettings' : '#readerSettingsBtn'));
    await page.click(button);
    await until(page, () => !!document.getElementById('readerEngineX'), null, { what: 'the switch' });
    assert.equal(await page.$eval('#readerEngineX', (el) => el.getAttribute('aria-checked') ?? String(el.checked)), 'true');
  });
}

test('without developer mode the reader\'s own engine draws, though the experimental one was turned on, and its switch isn\'t offered', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { extra: { 'shiori:devMode': '0', 'shiori-reader-pin': '1' } });
  await until(page, () => getComputedStyle(document.getElementById('loadingScreen')).display === 'none', null, { what: 'the first page' });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('reader-engine-x') || !!window.__rx), false);
  await page.click('#readerSettingsBtn');
  await until(page, () => !!document.getElementById('readerDisplaySize'), null, { what: 'the reader\'s settings' });
  assert.equal(await page.$('#readerEngineX'), null, 'in the reader\'s settings');
  await page.goto(`${origin}/settings#reader`, { waitUntil: 'load' });
  await until(page, () => !!document.getElementById('readerStudyOriginal'), null, { what: 'Settings → Reader' });
  assert.equal(await page.$('#readerEngineX'), null, 'in Settings');
});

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

// Dim pages is a percentage, as the current engine keeps it, and stops at 80 % (a page darker reads as one not
// loaded): one kept at 100 from before the cap draws at 80 %, and the slider goes no further.
test('dim pages under the experimental engine: the page darkened by the amount kept, never past 80 %', { skip: !chromePath() }, async (t) => {
  for (const [kept, brightness] of [['40', 0.6], ['100', 0.2]]) {
    const page = await reader(t, { extra: { 'shiori:readerDim': kept } });
    assert.ok(await runsX(page), 'the experimental engine draws');
    const px = await middle(page);
    const want = [0xcc, 0x88, 0x44].map((v) => v * brightness);
    assert.ok(px.every((v, k) => Math.abs(v - want[k]) < 12), `dim ${kept}: the page's colour ${px}, not ${want.map(Math.round)}`);
    await page.evaluate(() => document.getElementById('readerSettingsBtn').click());
    await page.waitForSelector('[data-reader-part="settings"]');
    await page.$eval('[role="tab"][data-rs-tab="display"]', (tab) => tab.click());
    assert.deepEqual(await page.$eval('#readerDim input[type="range"]', (el) => [el.max, el.value]), ['80', kept === '100' ? '80' : kept]);
  }
});

// A gallery still downloading (reader spec §5): the experimental engine reads it, its pages still to come shaped as
// its median page with a spinner where they will be, each drawn as it is stored; one of no declared length grows as
// pages past its end come. (Stored here as a download stores them: the page put, then PAGE_STORED.)
for (const declared of [true, false]) {
  test(`a gallery still downloading${declared ? '' : ', of no declared length'}: drawn by the experimental engine, its pages as they come`, { skip: !chromePath() }, async (t) => {
    const gid = declared ? '1790000000981' : '1790000000982';
    const setup = await openPage(browser, origin);
    await setup.goto(`${origin}/tasks`, { waitUntil: 'load' });
    await setup.evaluate(async ({ gid, declared }) => {
      const api = await import('/app/js/api.js');
      await api.meta.put({ galleryId: gid, title: { english: 'Downloading' }, ...(declared ? { numPages: 6 } : {}) });
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
      g.fillStyle = '#c84'; g.fillRect(0, 0, 800, 1150);
      const blob = await c.convertToBlob({ type: 'image/png' });
      for (const n of [1, 2]) await api.pages.put(gid, n, blob, { key: `local://${gid}/${n}.png`, mediaId: gid });
    }, { gid, declared });
    await setup.close();
    const page = await openPage(browser, origin);
    t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('shiori:devMode', '1');   // (the experimental engine is developer mode's)
      localStorage.setItem('shiori:readerEngineX', 'true');
      localStorage.setItem('shiori:readerMode', '"single"');
      localStorage.setItem('shiori:readerFitMode', '"height"');
      localStorage.setItem('shiori:readerThumbsOpen', 'false');
      localStorage.setItem('shiori:readerView', '"off"');
      localStorage.setItem('shiori:readerDim', '0');
    });
    await page.goto(`${origin}/reader?g=${gid}&page=2`, { waitUntil: 'load' });
    await until(page, () => getComputedStyle(document.getElementById('loadingScreen')).display === 'none', null, { what: 'the reader' });
    assert.ok(await runsX(page), 'the experimental engine reads it');
    const bar = () => page.evaluate(() => [...document.querySelectorAll('.scrub-segment')].map((s) => (s.classList.contains('cached') ? 1 : 0)).join(''));
    assert.equal(await bar(), declared ? '110000' : '11', 'the bar marks the pages stored');
    if (!declared) {   // a page past its end grows it
      await page.evaluate(async (gid) => {
        const api = await import('/app/js/api.js'), platform = await import('/app/js/platform.js');
        const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = '#48c'; g.fillRect(0, 0, 800, 1150);
        const url = `local://${gid}/4.png`;
        await api.pages.put(gid, 4, await c.convertToBlob({ type: 'image/png' }), { key: url, mediaId: gid });
        platform.jobs.signal({ type: 'PAGE_STORED', galleryId: gid, pageNum: 4, url });
      }, gid);
      await until(page, () => document.querySelectorAll('.scrub-segment').length === 4, null, { what: 'the gallery grown to 4 pages' });
      assert.equal(await bar(), '1101');
    }
    await page.keyboard.press('ArrowRight');   // page 3, still to come
    await until(page, () => document.getElementById('pageCounter').textContent.trim().startsWith('3'), null, { what: 'page 3' });
    await until(page, () => [...document.querySelectorAll('.rx-spin')].filter((s) => s.style.display !== 'none' && getComputedStyle(s).animationName === 'spin').length === 1, null, { what: 'a spinner over page 3' });
    const spin = await page.evaluate(() => { const s = [...document.querySelectorAll('.rx-spin')].find((x) => x.style.display !== 'none').getBoundingClientRect(); return [s.left + s.width / 2, s.top + s.height / 2]; });
    assert.ok(Math.abs(spin[0] - 640) < 20 && Math.abs(spin[1] - 450) < 40, `the spinner in the page's middle: ${spin}`);
    const before = await middle(page);
    assert.ok(Math.abs(before[0] - 0xcc) > 30 || Math.abs(before[2] - 0x44) > 30, `nothing of a page drawn yet: ${before}`);
    await page.evaluate(async (gid) => {   // page 3 comes
      const api = await import('/app/js/api.js'), platform = await import('/app/js/platform.js');
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = '#c84'; g.fillRect(0, 0, 800, 1150);
      const url = `local://${gid}/3.png`;
      await api.pages.put(gid, 3, await c.convertToBlob({ type: 'image/png' }), { key: url, mediaId: gid });
      platform.jobs.signal({ type: 'PAGE_STORED', galleryId: gid, pageNum: 3, url });
    }, gid);
    await until(page, () => [...document.querySelectorAll('.rx-spin')].every((s) => s.style.display === 'none'), null, { what: 'the spinner gone' });
    await until(page, () => document.querySelector('.scrub-segment:nth-child(3)').classList.contains('cached'), null, { what: 'page 3 marked stored' });
    let px;
    for (let k = 0; k < 20; k++) { px = await middle(page); if (Math.abs(px[0] - 0xcc) < 12 && Math.abs(px[2] - 0x44) < 12) break; await sleep(150); }
    assert.ok(Math.abs(px[0] - 0xcc) < 12 && Math.abs(px[1] - 0x88) < 12 && Math.abs(px[2] - 0x44) < 12, `page 3 drawn once stored: ${px}`);
  });
}

test('with WebGL2 alone (no WebGPU), the experimental engine draws the page', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { extra: { 'shiori:readerEngineXBackend': '"webgl2"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  const px = await middle(page);
  assert.ok(px && Math.abs(px[0] - 0xcc) < 12 && Math.abs(px[1] - 0x88) < 12 && Math.abs(px[2] - 0x44) < 12, `the page's colour at the middle: ${px}`);
});

// (round 7) the best way the browser allows, never the reader's own engine: the render thread in a worker, else on the
// page (no canvas handed to a worker); WebGPU, else WebGL2, else the 2D canvas; ImageDecoder, else createImageBitmap.
// Each draws the page, turns to the next, and (a GPU) has its context lost and rebuilt, the page drawn again.
for (const [name, extra, tier] of [
  ['the render thread on the page, WebGPU', { 'shiori:readerEngineXThread': '"main"' }, /^webgpu\/page$/],
  ['the render thread on the page, WebGL2', { 'shiori:readerEngineXThread': '"main"', 'shiori:readerEngineXBackend': '"webgl2"' }, /^webgl2\/page$/],
  ['the render thread on the page, no GPU: a 2D canvas', { 'shiori:readerEngineXThread': '"main"', 'shiori:readerEngineXBackend': '"none"' }, /^canvas2d\/page$/],
  ['the render worker with no GPU: a 2D canvas', { 'shiori:readerEngineXBackend': '"none"' }, /^canvas2d\/worker$/],
  ['pages decoded by createImageBitmap alone (no ImageDecoder)', { 'shiori:readerEngineXDecoder': '"bitmap"' }, /^webgpu\/worker$/],
  ['WebGL2 in the worker', { 'shiori:readerEngineXBackend': '"webgl2"' }, /^webgl2\/worker$/],
]) {
  test(`a capability tier: ${name}, under the experimental engine, draws and turns pages${/canvas2d/.test(tier.source) ? '' : ', and rebuilds a lost GPU'}`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { extra });
    assert.ok(await runsX(page), 'the experimental engine draws');
    await until(page, () => window.__rx?.tier && !window.__rx.tier.startsWith('/'), null, { what: 'its renderer' });
    assert.match(await page.evaluate(() => window.__rx.tier), tier);
    await until(page, () => __rx.drawn(2), null, { what: 'page 2 drawn' });
    const px = await middle(page);
    assert.ok(px && Math.abs(px[0] - 0xcc) < 12 && Math.abs(px[1] - 0x88) < 12 && Math.abs(px[2] - 0x44) < 12, `the page's colour at the middle: ${px}`);
    await page.keyboard.press('ArrowRight');
    await until(page, () => __rx.cur === 3 && __rx.drawn(3), null, { what: 'page 3 drawn' });
    if (/canvas2d/.test(tier.source)) return;
    await page.evaluate(() => __rx.lose());
    await until(page, () => __rx.losses >= 1, null, { what: 'the GPU lost' });
    let again = null;
    for (const end = Date.now() + 15000; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) {
      again = await middle(page);
      if (again && Math.abs(again[0] - 0xcc) < 12 && Math.abs(again[1] - 0x88) < 12) break;
    }
    assert.ok(again && Math.abs(again[0] - 0xcc) < 12 && Math.abs(again[1] - 0x88) < 12, `the page drawn again: ${again}`);
    assert.ok(await runsX(page), 'still the experimental engine');
  });
}

// (round 7) a touch screen (emulated: a phone's size, touch, a coarse pointer): the experimental engine reads it as the
// reader's own does, never handing it over: a tap on the page's right or left half turns it, a long press opens the
// page menu, a pinch zooms what is seen (the pages drawn sharp at the zoom, the canvas over what is seen) and a swipe
// in the strip scrolls it through its pages
async function touchReader(t, mode, gid = GID) {
  const page = await reader(t, { gid, extra: { 'shiori:readerMode': JSON.stringify(mode), ...(mode === 'strip' ? { 'shiori:readerFitMode': '"width"' } : {}) } });
  await page.setViewport({ width: 412, height: 860, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.reload({ waitUntil: 'load' });
  await until(page, () => matchMedia('(pointer: coarse)').matches && document.documentElement.classList.contains('reader-engine-x') && !!window.__rx?.drawn(window.__rx.cur), null, { what: 'drawn by the experimental engine, on touch' });
  return page;
}
test('a touch screen under the experimental engine, single page: taps turn, a long press opens the page menu, a pinch zooms sharp', { skip: !chromePath() }, async (t) => {
  const page = await touchReader(t, 'single', BIG);
  const cdp = await page.createCDPSession();
  const box = await page.evaluate(() => __rx.pages()[0]);
  const mid = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const at = await page.evaluate(() => __rx.cur);
  await page.touchscreen.tap(box.x + box.w * 0.8, mid.y);
  await until(page, (n) => __rx.cur === n + 1, at, { what: 'a tap on the right half turns on' });
  await page.touchscreen.tap(box.x + box.w * 0.2, mid.y);
  await until(page, (n) => __rx.cur === n, at, { what: 'a tap on the left half turns back' });
  // (a long press: the browser's contextmenu, which headless Chrome doesn't make of a held touch; sent as it comes)
  await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })), mid);
  await until(page, () => [...document.querySelectorAll('[role="menuitem"]')].some((m) => /Page properties/.test(m.textContent)), null, { what: 'the page menu on a long press' });
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('[role="menuitem"]'), null, { what: 'the menu closed' });
  // (the page's picture before: its shown size)
  const texOf = async () => { await page.evaluate(() => { window.__rxDump = null; __rx.dump(); }); return until(page, () => window.__rxDump?.sizes?.[__rx.cur - 1], null, { what: 'its picture\'s size' }); };
  const before = await texOf();
  // two fingers moved apart (headless Chrome zooms on these, not on a synthesized pinch)
  const tp = (d) => [{ x: mid.x - d, y: mid.y, id: 1 }, { x: mid.x + d, y: mid.y, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(30) });
  for (let k = 1; k <= 12; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(30 + k * 5) }); await new Promise((r) => setTimeout(r, 16)); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const zoom = await until(page, () => visualViewport.scale > 1.3 && { k: visualViewport.scale, x: visualViewport.offsetLeft, y: visualViewport.offsetTop, w: parseFloat(document.querySelector('.rx-canvas').style.width), l: parseFloat(document.querySelector('.rx-canvas').style.left), t: parseFloat(document.querySelector('.rx-canvas').style.top), vw: innerWidth }, null, { what: 'pinch-zoomed' });
  assert.ok(Math.abs(zoom.w - zoom.vw / zoom.k) < 2 && Math.abs(zoom.l - zoom.x) < 1 && Math.abs(zoom.t - zoom.y) < 1, `the canvas covers what is seen (${JSON.stringify(zoom)})`);
  // drawn sharp: the page's picture made again at the zoom (its size times it)
  // (never past the page's own 2400 px)
  const want = Math.min(2400, before[0] * zoom.k);
  let after = before;
  for (const end = Date.now() + 10000; Date.now() < end && after[0] < want * 0.95; await new Promise((r) => setTimeout(r, 300))) after = await texOf();
  assert.ok(Math.abs(after[0] - want) <= want * 0.05, `the page's picture ${before} -> ${after} at ${zoom.k.toFixed(2)}x`);
  assert.equal(await page.evaluate(() => __rx.cur), at, 'no page turned by the pinch');
  assert.ok(await runsX(page), 'still the experimental engine');
  await cdp.detach();
});
test('a touch screen under the experimental engine, the strip: a swipe scrolls it through its pages', { skip: !chromePath() }, async (t) => {
  const page = await touchReader(t, 'strip');
  const from = await page.evaluate(() => __rx.cur);
  const ys = [];
  for (let k = 0; k < 3; k++) {
    await page.touchscreen.touchStart(200, 760);
    for (let j = 1; j <= 12; j++) { await page.touchscreen.touchMove(200, 760 - j * 50); ys.push(await page.evaluate(() => scrollY)); }
    await page.touchscreen.touchEnd();
  }
  await until(page, (n) => __rx.cur > n && __rx.drawn(__rx.cur), from, { what: 'a later page drawn after swipes' });
  assert.ok(ys.every((y, k) => !k || y >= ys[k - 1]), `the document follows the finger, never pulled back (${ys})`);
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
  await until(page, () => /^\d+ \/ \d+$/.test(document.querySelectorAll('.rx-stats dd')[12]?.textContent || ''), null, { what: 'the decoders figure' });
  const rows = await page.$$eval('.rx-stats dd', (dds) => dds.map((d) => d.textContent));
  assert.match(rows[0], /\S/, 'the engine named');
  assert.match(rows[1], /WebGPU|WebGL2/, 'the renderer named');
  assert.match(rows[2], /^\d+$/, 'frames a second');
  assert.match(await page.$eval('.rx-stats [data-field="changes"]', el => el.textContent), /^\d+ \/ \d+$/, 'shelves evicted and small words switched in the last second');
  assert.equal(await page.evaluate(() => localStorage.getItem('shiori:readerStats')), 'true');
  for (const width of [1280, 360]) {
    await page.setViewport({ width, height: 900 });
    const overflow = await page.$eval('.rx-stats', el => {
      const bounds = el.getBoundingClientRect();
      const sample = el.querySelector('[data-field="page"]');
      const saved = sample.textContent;
      sample.firstChild.data = '436 / 1183 · 16 kept';
      const clipped = [...el.querySelectorAll('dt, dd, .rx-spark')].filter(node => {
        const r = node.getBoundingClientRect();
        return r.width && (r.right > bounds.right - 8 || r.right > innerWidth || node.scrollWidth > node.clientWidth + 1);
      }).map(node => node.dataset.field || node.tagName);
      sample.firstChild.data = saved;
      return clipped;
    });
    assert.deepEqual(overflow, [], 'labels, values and graphs fit inside the stats panel');
  }
  await page.setViewport({ width: 1280, height: 900 });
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
  // with its key beside it (the keys list keeps to the current engine's rows: it fits a window 900px tall)
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].some((m) => /Stats for nerds/.test(m.textContent) && m.querySelector('kbd')?.textContent.trim() === 'Y')), 'Y beside it');
});

// The side navigation is the experimental engine's too (the owner reads with it): its rail, pill, fit and zoom,
// hidden and shown again (X, N, a menu tap), wherever it stands; and the progress bar on any edge.
test('the side navigation under the experimental engine: its buttons, hidden and shown, wherever it stands', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { nav: 'side', extra: { 'shiori-reader-nav-place': 'left-center', 'shiori:readerProgressPosition': '"left"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  const seen = await page.evaluate(() => {
    const r = document.getElementById('snRail').getBoundingClientRect();
    return { nav: getComputedStyle(document.getElementById('sideNav')).display, top: getComputedStyle(document.getElementById('topbar')).display,
      pill: document.getElementById('snChNum').textContent, railLeft: r.left, railMid: (r.top + r.bottom) / 2, bar: document.body.dataset.bar };
  });
  assert.equal(seen.nav, 'block'); assert.equal(seen.top, 'none');
  assert.match(seen.pill, /^2 \/ 8$/, 'the pill shows the page');
  assert.ok(seen.railLeft < 120 && Math.abs(seen.railMid - 450) < 60, `the rail at the left, centred (${seen.railLeft}, ${seen.railMid})`);
  assert.equal(seen.bar, 'left');
  // the mode button steps single → double
  await page.click('#snMode');
  await until(page, () => localStorage.getItem('shiori:readerMode') === '"double"', null, { what: 'double page' });
  assert.ok(await runsX(page), 'still the experimental engine');
  // X and the menu zone toggle the controls, including in double page.
  await page.keyboard.press('x');
  await until(page, () => document.body.classList.contains('reader-side-hidden'), null, { what: 'hidden by X' });
  await page.keyboard.press('x');
  await until(page, () => !document.body.classList.contains('reader-side-hidden'), null, { what: 'shown by X' });
  await page.mouse.click(640, 450);
  await until(page, () => document.body.classList.contains('reader-side-hidden'), null, { what: 'hidden by the menu zone' });
  await page.keyboard.press('n');
  await until(page, () => !document.body.classList.contains('reader-side-hidden'), null, { what: 'shown by N' });
  // the bar on the left runs down: a press near its foot goes to the last pages
  const at = await page.$eval('#scrubSegments', (el) => { const r = el.getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: r.top + r.height * 0.95 }; });
  await page.mouse.click(at.x, at.y);
  await until(page, () => /^[78](-8)? \/ 8$|^7 \/ 8$/.test(document.getElementById('snChNum').textContent) || document.getElementById('snChNum').textContent.startsWith('7'), null, { what: 'the last pages' });
  // settings and keys from the rail
  await page.click('#snKeys');
  await until(page, () => document.querySelectorAll('[data-kb="row"]').length > 0, null, { what: 'the keys list' });
  await page.keyboard.press('Escape');
  assert.ok(await runsX(page), 'nothing handed over');
});

// Text over the pages is the experimental engine's too: a translation shown as text, and study mode. A page with
// text shows only with its text (reader spec §3), placed over the page as it is drawn.
const layerAt = (page) => page.evaluate(() => {
  const wraps = window.__shownWraps();
  return wraps.map((w) => { const r = w.getBoundingClientRect(); return { page: w.dataset.feedbackPage, text: w.textContent.trim(), x: r.x, y: r.y, w: r.width, h: r.height }; });
});
test('a translation shown as text: the experimental engine draws the clean page and lays its text over it', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { gid: ST, view: 'translate', extra: { 'shiori:readerTranslateDisplay': '"text"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  await until(page, () => window.__shownWraps().some((w) => /Hello 2/.test(w.textContent)), null, { what: 'page 2\'s text' });
  // drawn (a headless screenshot may show the canvas's first picture a moment late, though the canvas holds it),
  // and then it stays drawn: nothing takes the page off again while its text shows (its size learnt, layers built near)
  for (let k = 0; k < 10 && (await middle(page))[1] < 140; k++) await sleep(100);
  for (let k = 0; k < 10; k++) {
    const c = await middle(page);
    assert.ok(c[1] > 140 && c[0] < 110, `the clean background drawn, look ${k + 1} (${c})`);
    await sleep(100);
  }
  const [l] = await layerAt(page);
  // the page fitted under the top bar, centred: its text's page there too
  const top = await page.$eval('#topbar', (el) => el.getBoundingClientRect().bottom);
  assert.ok(Math.abs(l.y - top) <= 1 && l.h > 800 && Math.abs(l.x + l.w / 2 - 640) <= 1, `the text's page where the page is (${JSON.stringify(l)}, top bar ${top})`);
  // turned: the next page's text, and only it
  await page.keyboard.press('ArrowRight');
  await until(page, () => { const w = window.__shownWraps(); return w.length === 1 && /Hello 3/.test(w[0].textContent); }, null, { what: 'page 3\'s text alone' });
});

test('study mode under the experimental engine: balloons over the page, revealed on a click; B leaves it', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { gid: ST, view: 'study' });
  assert.ok(await runsX(page), 'the experimental engine draws');
  await until(page, () => window.__shownWraps().some((w) => w.querySelector('.bubble-box')), null, { what: 'a balloon' });
  assert.ok(await page.evaluate(() => document.body.classList.contains('study-mode')));
  await (await page.evaluateHandle(() => window.__shownWraps().map((w) => w.querySelector('.bubble-box')).find(Boolean))).click();
  await until(page, () => !!document.querySelector('.page-wrap .bubble-box.revealed'), null, { what: 'revealed' });
  await page.keyboard.press('b');
  await until(page, () => !document.querySelector('.rx-layers') && !document.body.classList.contains('study-mode'), null, { what: 'study mode left' });
  await until(page, () => document.documentElement.classList.contains('reader-engine-x'), null, { what: 'the experimental engine again' });
  assert.equal(await page.evaluate(() => localStorage.getItem('shiori:readerView')), '"off"');
});

// (round 7) a text layer is placed for the pointer where its page is, and only there: a balloon of the page beside, or
// of a page not shown, never takes the pointer over the page shown
for (const mode of ['single', 'double']) {
  test(`study mode under the experimental engine, ${mode} page: the pointer finds each balloon of the pages shown, after turns, and nothing of a page beside the pages`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { gid: ST, view: 'study', extra: { 'shiori:readerMode': JSON.stringify(mode) } });
    assert.ok(await runsX(page), 'the experimental engine draws');
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft']) {
      await page.keyboard.press(key);
      await page.mouse.move(640, 450); await page.mouse.move(650, 460);
      await until(page, () => {
        const wraps = [...document.querySelectorAll('.rx-layers > .page-wrap:not(.rx-unplaced)')];
        const boxes = wraps.flatMap((w) => [...w.querySelectorAll('.bubble-box')].map((b) => [w, b]));
        if (!boxes.length) return false;
        for (const [w, b] of boxes) {
          const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          if (!e?.closest('.bubble-box') || e.closest('.page-wrap') !== w) return false;
        }
        return true;
      }, null, { what: `each balloon shown hit at its place (${key})` });
      const beside = await page.evaluate(() => {
        const xs = [...document.querySelectorAll('.rx-layers > .page-wrap:not(.rx-unplaced)')].map((w) => w.getBoundingClientRect());
        const left = Math.min(...xs.map((r) => r.left)), right = Math.max(...xs.map((r) => r.right));
        return [left - 8, right + 8].filter((x) => x > 0 && x < innerWidth).map((x) => document.elementFromPoint(x, innerHeight / 2)?.closest('.page-wrap')?.dataset.feedbackPage || '');
      });
      assert.ok(beside.every((s) => !s), `nothing of a page's text beside the pages (${beside})`);
    }
  });
}

// (round 6) original, translation and study switched in place, where the browser draws HTML into a canvas: the
// engine isn't started again (its canvas stays), and no look at the page while switching finds it blank
test('views switch in place under the experimental engine: original, translation and study, never a blank page', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { gid: ST, view: 'translate', extra: { 'shiori:readerTranslateDisplay': '"text"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  await until(page, () => window.__shownWraps().some((w) => /Hello 2/.test(w.textContent)), null, { what: 'page 2\'s text' });
  await page.evaluate(() => { window.__canvasBefore = document.querySelector('.rx-canvas'); });
  const blank = (c) => c[0] < 40 && c[1] < 40 && c[2] < 45;   // (the ground or a page's card: no picture)
  for (const [key, view] of [['t', 'off'], ['b', 'study'], ['b', 'off'], ['t', 'translate']]) {
    await page.keyboard.press(key);
    for (let k = 0; k < 8; k++) { const c = await middle(page); assert.ok(!blank(c), `switched to ${view}, look ${k + 1}: a picture (${c})`); }
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('shiori:readerView'))), view);
  }
  assert.ok(await page.evaluate(() => document.querySelector('.rx-canvas') === window.__canvasBefore), 'the same canvas: not started again');
  await until(page, () => window.__shownWraps().some((w) => /Hello 2/.test(w.textContent)), null, { what: 'the translation\'s text again' });
});

test('auto-scroll in the strip under the experimental engine: K runs it, the wheel turned up stops it', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { nav: 'side', extra: { 'shiori:readerMode': '"strip"', 'shiori:readerAutoScrollSpeed': '3000' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  const before = await page.$eval('#snChNum', (el) => el.textContent);
  await page.keyboard.press('k');
  await until(page, () => document.getElementById('snAuto').classList.contains('is-on'), null, { what: 'running' });
  await until(page, (b) => document.getElementById('snChNum').textContent !== b, before, { what: 'the strip moving on' });
  await page.mouse.move(640, 450);
  await page.mouse.wheel({ deltaY: -100 });
  await until(page, () => !document.getElementById('snAuto').classList.contains('is-on'), null, { what: 'stopped by the wheel' });
  assert.ok(await runsX(page), 'nothing handed over');
});

test('the page menu, page properties and the I key under the experimental engine', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { nav: 'side' });
  assert.ok(await runsX(page), 'the experimental engine draws');
  await page.mouse.click(640, 450, { button: 'right' });
  await until(page, () => [...document.querySelectorAll('[role="menuitem"]')].some((m) => /Page properties/.test(m.textContent)), null, { what: 'the page menu' });
  const items = await page.$$eval('[role="menuitem"]', (ms) => ms.map((m) => m.textContent));
  assert.ok(items.some((x) => /Translate/.test(x)) && items.some((x) => /Stats for nerds/.test(x)), `its items (${items})`);
  await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((m) => /Page properties/.test(m.textContent)).click());
  await until(page, () => !!document.querySelector('[data-reader-part="properties"]'), null, { what: 'page properties' });
  await page.keyboard.press('i');
  await until(page, () => !document.querySelector('[data-reader-part="properties"]'), null, { what: 'closed by I' });
  await page.keyboard.press('i');
  await until(page, () => !!document.querySelector('[data-reader-part="properties"]'), null, { what: 'opened by I' });
  assert.ok(await runsX(page), 'nothing handed over');
});

// ── Input as the reader's own engine reads it (the owner, 2026-12-14: "no feature regressions"): each test runs on
// both engines and asks the same of each ──
const ENGINES = [['the reader\'s own engine', 'false'], ['the experimental engine', 'true']];
const counter = (page) => page.$eval('#pageCounter', (el) => el.textContent.trim());
// scrollY, read each frame for `ms`
const scrollTrace = (page, ms) => page.evaluate((ms) => new Promise((done) => {
  const out = [], end = performance.now() + ms;
  const step = () => { out.push(Math.round(scrollY)); if (performance.now() < end) requestAnimationFrame(step); else done(out); };
  requestAnimationFrame(step);
}), ms);

for (const [name, x] of ENGINES) {
  for (const smooth of [true, false]) {
    test(`${name}, the strip: a wheel notch with the button held goes to the next page's top, ${smooth ? 'gliding there (smooth page scrolling on)' : 'at once (smooth page scrolling off)'}`, { skip: !chromePath() }, async (t) => {
      const page = await reader(t, { extra: { 'shiori:readerEngineX': x, 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"width"', 'shiori:readerSmoothScroll': String(smooth) } });
      assert.equal(await runsX(page), x === 'true');
      const start = await page.evaluate(() => Math.round(scrollY));
      await page.mouse.move(640, 450);
      await page.mouse.down();
      const trace = scrollTrace(page, 600);
      await page.mouse.wheel({ deltaY: 100 });
      const ys = await trace;
      await page.mouse.up();
      const end = ys[ys.length - 1], between = ys.filter((y) => y > start + 2 && y < end - 2);
      assert.ok(end > start + 300, `the strip moved on a page (${start} → ${end})`);
      if (smooth) assert.ok(between.length >= 3, `it glided: ${between.length} frames on the way (${ys.join(' ')})`);
      else assert.ok(between.length <= 1, `it was there at once: ${between.length} frames on the way (${ys.join(' ')})`);
    });
  }

  test(`${name}, single page: the wheel turns pages only with the page all on screen; zoomed in, it scrolls the page and turns none`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { extra: { 'shiori:readerEngineX': x } });
    assert.equal(await runsX(page), x === 'true');
    await page.mouse.move(640, 450);
    const c0 = await counter(page);
    await page.mouse.wheel({ deltaY: 100 });
    await until(page, (c) => document.getElementById('pageCounter').textContent.trim() !== c, c0, { what: 'fitted to the height, a notch turns a page' });
    // zoomed in: the page runs off the screen, and the wheel scrolls it, down to its foot and no further
    await page.keyboard.press('e'); await page.keyboard.press('e'); await page.keyboard.press('e');
    await sleep(400);
    const c1 = await counter(page), y0 = await page.evaluate(() => scrollY);
    for (let k = 0; k < 40; k++) { await page.mouse.wheel({ deltaY: 100 }); await sleep(30); }
    await sleep(500);
    const y1 = await page.evaluate(() => scrollY);
    assert.ok(y1 > y0 + 200, `the page scrolled (${y0} → ${y1})`);
    assert.equal(await counter(page), c1, 'no page turned by the wheel on a page that runs off the screen');
  });
}

// A series read as one (reader spec §3, §5, §7): the experimental engine draws every chapter back to back; the
// counter, the bar, the title and the address are the chapter's being read; the strip leaves each chapter's end card
// under its last page; single page shows the transition page between chapters, [ and ] step through them, and a held
// key stops at a chapter's edge where transitions are off.
const SER = ['1790000000991', '1790000000992', '1790000000993'];
async function seedSeries() {
  const setup = await openPage(browser, origin);
  await setup.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await setup.evaluate(async (ids) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(ids[0])) return;
    const title = (english) => ({ english, japanese: '', pretty: '' });
    for (const [k, gid] of ids.entries()) {
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
      g.fillStyle = ['#c84', '#48c', '#4a4'][k]; g.fillRect(0, 0, 800, 1150);
      const blob = await c.convertToBlob({ type: 'image/png' });
      await api.meta.put({ galleryId: gid, title: title(`Chapter ${k + 1}`), tags: [], numPages: 4, translated: true });
      for (let n = 1; n <= 4; n++) {
        await api.pages.put(gid, n, blob);
        // (each page a translation shown as text: its words name the chapter and the page)
        await api.derived.putStudy(gid, n, { bg: blob, page: { w: 800, h: 1150 }, bubbles: [{ box: { x: 0.2, y: 0.2, w: 0.6, h: 0.1 }, region: { x: 0.2, y: 0.2, w: 0.6, h: 0.1 }, tr: `Ch${k + 1} p${n}`, src: 'あ', style: { fontSize: 40, fg: [0, 0, 0] } }] });
      }
    }
    await api.series.write(ids[0], ids.map((id, k) => ({ id, title: `Part ${k + 1}`, number: k + 1 })), { seriesTitle: title('X series'), seriesTags: [] });
  }, SER);
  await setup.close();
}
async function seriesReader(t, { at, mode, transitions = true, view = 'off', flow = 'series' }) {
  await seedSeries();
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.setViewport({ width: 1280, height: 900 });
  await page.evaluateOnNewDocument((o) => {
    for (const [k, v] of Object.entries({ devMode: 1, readerEngineX: true, readerMode: o.mode, readerFitMode: 'height', readerThumbsOpen: false, readerView: o.view, readerTranslateDisplay: 'text', readerDim: 0,
      readerChapterDivider: o.transitions, readerStripMode: o.flow, readerSmoothScroll: false, readerProgressPosition: 'bottom' })) localStorage.setItem(`shiori:${k}`, JSON.stringify(v));
    localStorage.setItem('shiori-reader-nav', 'top');
  }, { mode, transitions, view, flow });
  await page.goto(`${origin}/reader?g=${at[0]}&page=${at[1]}`, { waitUntil: 'load' });
  await until(page, () => getComputedStyle(document.getElementById('loadingScreen')).display === 'none' && !!globalThis.__rx, null, { what: 'the reader' });
  assert.ok(await runsX(page), 'the experimental engine reads the series');
  return page;
}
const where = (page) => page.evaluate(() => [new URLSearchParams(location.search).get('g'), document.getElementById('pageCounter').textContent.trim(),
  document.querySelectorAll('.scrub-segment').length, document.getElementById('tbTitle').textContent.trim()]);

test('cover offset at a chapter boundary keeps the transition card and the next cover', { skip: !chromePath() }, async t => {
  const page = await seriesReader(t, { at: [SER[0], 1], mode: 'double' });
  const spread = async (...pages) => {
    await until(page, ns => !document.body.classList.contains('page-divider') &&
      __rx.pages().length === ns.length && ns.every(n => __rx.drawn(n)), pages, { what: 'spread ' + pages });
  };
  await spread(1, 2);
  await page.keyboard.press('c');
  await spread(1);
  await page.keyboard.press('Space');
  await spread(2, 3);
  await page.keyboard.press('Space');
  await spread(4);
  await page.keyboard.press('Space');
  await page.waitForSelector('body.page-divider #dividerPage .chd-adj.next');
  for (let k = 0; k < 2; k++) {
    await page.keyboard.press('c');
    assert.ok(await page.$('body.page-divider #dividerPage .chd-adj.next'));
    assert.deepEqual(await where(page), [SER[0], '4 / 4', 4, 'Chapter 1']);
  }
  await page.keyboard.press('Space');
  await spread(5);
  await until(page, id => new URLSearchParams(location.search).get('g') === id, SER[1]);
  assert.deepEqual(await where(page), [SER[1], '1 / 4', 4, 'Chapter 2']);
  await page.keyboard.press('Space');
  await spread(6, 7);
  await page.keyboard.press('c');
});

test('a series under the experimental engine, read as one strip: the chapter\'s counter, bar, title and address, and its end card under its last page', { skip: !chromePath() }, async (t) => {
  const page = await seriesReader(t, { at: [SER[1], 1], mode: 'strip' });
  assert.deepEqual(await where(page), [SER[1], '1 / 4', 4, 'Chapter 2']);
  const gapUnder = await page.evaluate(() => __rowRect(5).top - __rowRect(4).bottom);   // (chapter 1's end, before chapter 2)
  await page.evaluate(() => scrollTo(0, scrollY + __rowRect(5).top - 300));   // (chapter 1's end on screen)
  await until(page, () => !!document.querySelector('.rx-divider .chd-end'), null, { what: 'the end card' });
  const card = await page.evaluate(() => { const c = document.querySelector('.rx-divider .chd-end'); return c && [c.textContent.trim(), c.getBoundingClientRect().top, __rowRect(4).bottom, __rowRect(5).top]; });
  assert.ok(gapUnder > 40, `room for the card under chapter 1's last page: ${gapUnder}px`);
  assert.ok(card && card[1] > card[2] && card[1] < card[3], `the card in that room: ${card}`);
  await page.evaluate(() => scrollTo(0, scrollY + __rowRect(10).top));   // chapter 3, page 2
  await until(page, (g) => new URLSearchParams(location.search).get('g') === g && new URLSearchParams(location.search).get('page') === '2', SER[2], { what: 'the address on chapter 3, page 2' });
  assert.deepEqual(await where(page), [SER[2], '2 / 4', 4, 'Chapter 3']);
});

test('a series in a translation view under the experimental engine: each chapter\'s text over its pages, the view turned off in place', { skip: !chromePath() }, async (t) => {
  const page = await seriesReader(t, { at: [SER[1], 2], mode: 'single', view: 'translate' });
  await page.evaluate(() => { window.__shownWraps = () => [...document.querySelectorAll('.rx-layers > .page-wrap:not(.rx-unplaced)')]; });
  await until(page, () => window.__shownWraps().some((w) => /Ch2 p2/.test(w.textContent)), null, { what: 'chapter 2\'s page 2 text' });
  await page.keyboard.press(']');
  await until(page, () => window.__shownWraps().some((w) => /Ch3 p1/.test(w.textContent)), null, { what: 'chapter 3\'s text' });
  assert.ok(await runsX(page), 'nothing handed over');
});

test('a series under the experimental engine, in single page: the transition page between chapters, [ and ], and a held key stopping at a chapter\'s edge', { skip: !chromePath() }, async (t) => {
  let page = await seriesReader(t, { at: [SER[0], 4], mode: 'single' });
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('body.page-divider #dividerPage .chd-adj.next');
  assert.deepEqual(await where(page), [SER[0], '4 / 4', 4, 'Chapter 1'], 'the transition page stands on the chapter\'s last page');
  await page.keyboard.press('ArrowRight');
  await until(page, (g) => new URLSearchParams(location.search).get('g') === g, SER[1], { what: 'chapter 2' });
  assert.equal(await page.evaluate(() => document.body.classList.contains('page-divider')), false);
  assert.deepEqual(await where(page), [SER[1], '1 / 4', 4, 'Chapter 2']);
  await page.keyboard.press(']');
  await until(page, (g) => new URLSearchParams(location.search).get('g') === g, SER[2], { what: 'chapter 3 by ]' });
  await page.keyboard.press('[');
  await until(page, (g) => new URLSearchParams(location.search).get('g') === g, SER[1], { what: 'chapter 2 by [' });
  // transitions off: a held key stops on the chapter's last page; a fresh press goes on
  page = await seriesReader(t, { at: [SER[0], 3], mode: 'single', transitions: false });
  await page.keyboard.down('ArrowRight');
  for (let k = 0; k < 4; k++) { await sleep(60); await page.keyboard.down('ArrowRight'); }   // (the key's own repeats)
  await page.keyboard.up('ArrowRight');
  await sleep(200);
  assert.deepEqual(await where(page), [SER[0], '4 / 4', 4, 'Chapter 1'], 'held, it stops at the chapter\'s edge');
  await page.keyboard.press('ArrowRight');
  await until(page, (g) => new URLSearchParams(location.search).get('g') === g, SER[1], { what: 'chapter 2 on a fresh press' });
});

// (round 7) a series read a chapter at a time in the strip (Settings → Reader): under the experimental engine, never
// handed over: the strip is the chapter alone, its whole card under its last page; the card's next chapter, ] and the
// pill's list open the chapter picked in its place; single page reads the series through
test('a series read a chapter at a time in the strip under the experimental engine: the chapter alone, its card, the next chapter opened in its place', { skip: !chromePath() }, async (t) => {
  const page = await seriesReader(t, { at: [SER[1], 1], mode: 'strip', flow: 'chapter', transitions: false });
  assert.deepEqual(await where(page), [SER[1], '1 / 4', 4, 'Chapter 2']);
  assert.equal(await page.evaluate(() => __rx.count), 4, 'the strip is the chapter alone');
  await page.keyboard.press('End');
  await until(page, () => !!document.querySelector('.rx-divider .chd-adj.next:not([disabled])'), null, { what: 'its card, whole, under its last page' });
  await page.evaluate(() => document.querySelector('.rx-divider .chd-adj.next').click());
  await until(page, (g) => new URLSearchParams(location.search).get('g') === g && !!window.__rx && __rx.count === 4 && document.getElementById('tbTitle').textContent.trim() === 'Chapter 3', SER[2], { what: 'chapter 3 opened in its place' });
  assert.ok(await runsX(page), 'still the experimental engine');
  await page.keyboard.press('[');
  await until(page, (g) => new URLSearchParams(location.search).get('g') === g && document.getElementById('tbTitle').textContent.trim() === 'Chapter 2', SER[1], { what: '[ opens chapter 2' });
  assert.ok(await runsX(page), 'still the experimental engine');
  await page.keyboard.press('1');   // single page: the series read through
  await until(page, () => window.__rx?.mode === 'single' && __rx.count === 12, null, { what: 'single page, the whole series' });
  assert.ok(await runsX(page), 'still the experimental engine');
});

// (round 7) a series with a chapter of no declared length, still growing, under the experimental engine: its last
// chapter grows in place as its pages come; one before others starts the engine again, on the same page
test('a series still growing under the experimental engine: a page past a chapter\'s end grows it, never handed over', { skip: !chromePath() }, async (t) => {
  const G = ['1790000000995', '1790000000996'];
  const setup = await openPage(browser, origin);
  await setup.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await setup.evaluate(async (ids) => {
    const api = await import('/app/js/api.js');
    const title = (english) => ({ english, japanese: '', pretty: '' });
    const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = '#c84'; g.fillRect(0, 0, 800, 1150);
    const blob = await c.convertToBlob({ type: 'image/png' });
    for (const [k, gid] of ids.entries()) {
      await api.meta.put({ galleryId: gid, title: title(`Growing ${k + 1}`), tags: [] });   // (no numPages)
      for (let n = 1; n <= 2; n++) await api.pages.put(gid, n, blob, { key: `local://${gid}/${n}.png`, mediaId: gid });
    }
    await api.series.write(ids[0], ids.map((id, k) => ({ id, title: `Part ${k + 1}`, number: k + 1 })), { seriesTitle: title('Growing series'), seriesTags: [] });
  }, G);
  await setup.close();
  const page = await seriesReader(t, { at: [G[0], 2], mode: 'single' });
  assert.equal(await page.evaluate(() => __rx.count), 4);
  const grow = (gid, n) => page.evaluate(async ({ gid, n }) => {
    const api = await import('/app/js/api.js'), platform = await import('/app/js/platform.js');
    const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = '#48c'; g.fillRect(0, 0, 800, 1150);
    const url = `local://${gid}/${n}.png`;
    await api.pages.put(gid, n, await c.convertToBlob({ type: 'image/png' }), { key: url, mediaId: gid });
    platform.jobs.signal({ type: 'PAGE_STORED', galleryId: gid, pageNum: n, url });
  }, { gid, n });
  await grow(G[1], 3);   // the last chapter: grown in place
  await until(page, () => __rx.count === 5, null, { what: 'the last chapter grown in place' });
  assert.deepEqual((await where(page)).slice(0, 2), [G[0], '2 / 2']);
  await grow(G[0], 3);   // the first: the engine started again, on the same page
  await until(page, (g) => !!window.__rx && __rx.count === 6 && new URLSearchParams(location.search).get('g') === g, G[0], { what: 'the first chapter grown' });
  assert.deepEqual((await where(page)).slice(0, 2), [G[0], '2 / 3']);
  assert.ok(await runsX(page), 'still the experimental engine');
});

// (round 6, the owner) the page under the pointer on the progress bar is read and kept ahead, in a small budget of its
// own (its spread in page modes), so a press far along the bar shows it at once: on a small machine's budget too,
// where it used to be let go as the farthest page; the page on screen stays drawn meanwhile
for (const mode of ['single', 'double']) {
  test(`a far press on the bar after resting there, ${mode} page under the experimental engine: the page shown in the next frames, on a small machine's budget`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { gid: LONG, extra: { 'shiori:readerMode': JSON.stringify(mode), 'shiori:readerEngineXMemory': '2' } });
    // (a large window: pages held at their own 800 x 1150, some 6 of them in the budget, fewer than the camera asks)
    await page.setViewport({ width: 2560, height: 1440 });
    assert.ok(await runsX(page), 'the experimental engine draws');
    await until(page, () => __rx.drawn(__rx.cur), null, { what: 'the page drawn' });
    const at = await page.evaluate(() => __rx.cur);
    const seg = await page.evaluate(() => { const s = [...document.querySelectorAll('.scrub-segment')]; const r = s[44].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.move(seg.x, seg.y - 200);
    await page.mouse.move(seg.x, seg.y, { steps: 3 });
    await sleep(1500);
    assert.ok(await page.evaluate((n) => __rx.drawn(n), at), 'the page on screen still drawn while resting');
    // frames from the press until page 45 is drawn
    await page.evaluate(() => { window.__fr = 0; const tick = () => { window.__fr++; if (!__rx.drawn(45) || __rx.cur !== 45) requestAnimationFrame(tick); }; window.__tick = tick; });
    await page.mouse.down(); await page.evaluate(() => requestAnimationFrame(window.__tick)); await page.mouse.up();
    await until(page, () => __rx.cur === 45 && __rx.drawn(45), null, { what: 'page 45 drawn' });
    const frames = await page.evaluate(() => window.__fr);
    assert.ok(frames <= 3, `drawn ${frames} frames after the press`);
  });
}

test('the first turn after a pause asks for the actual spread before predicting a run', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { gid: LONG });
  await until(page, () => __rx.drawn(__rx.cur), null, { what: 'first page' });
  await page.evaluate(() => { window.__rxDump = null; __rx.goTo(__rx.cur + 1); __rx.dump(); });
  const d = await until(page, () => window.__rxDump && { here: __rxDump.here, first: __rxDump.want.order[0] }, null, { what: 'first turn' });
  assert.equal(d.first, d.here, 'a single step supplies no measured turn rate');
});

test('rapid strip page steps with smoothing off draw only whole page stops, including on reversal', { skip: !chromePath() }, async t => {
  const page = await reader(t, { gid: LONG, extra: {
    'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"width"', 'shiori:readerSmoothScroll': 'false',
  } });
  await until(page, () => __rx.drawn(2), null, { what: 'the starting row' });
  await page.mouse.move(640, 450);
  await page.mouse.down();
  const trace = await page.evaluate(async () => {
    const origin = __rowRect(1).top;
    const stops = Array.from({ length: 16 }, (_, i) => __rowRect(i + 1).top - origin);
    const now = () => performance.timeOrigin + performance.now();
    const start = now(), offset = __rx.log.length, turns = [];
    for (const deltaY of [120, -120]) {
      for (let i = 0; i < 12; i++) {
        document.elementFromPoint(640, 450).dispatchEvent(new WheelEvent('wheel',
          { deltaY, buttons: 1, bubbles: true, cancelable: true, clientX: 640, clientY: 450 }));
        await new Promise(resolve => setTimeout(resolve, 12));
      }
      turns.push({ page: __rx.cur, time: now() });
    }
    await new Promise(resolve => setTimeout(resolve, 400));
    const frames = [];
    for (const buf of __rx.log.slice(offset)) for (let k = 0; k < buf.length; k += 3 + 3 * buf[k + 1]) {
      if (buf[k] < start) continue;
      const row = buf[k + 3], y = buf[k + 2];
      frames.push({ back: buf[k] >= turns[0].time, row, aligned: buf[k + 1] === 1 && Math.abs(y - stops[row]) < 0.5 });
    }
    return { turns, frames };
  });
  await page.mouse.up();
  assert.deepEqual(trace.turns.map(t => t.page), [14, 2]);
  for (const back of [false, true]) {
    const rows = new Set(trace.frames.filter(f => f.back === back && f.row > 1 && f.row < 13).map(f => f.row));
    assert.ok(rows.size >= 2, 'intermediate pages appeared in each direction');
  }
  assert.ok(trace.frames.every(f => f.aligned), 'each frame must start at the top of its row, even if grey');
  assert.equal(trace.frames.at(-1).row, 1);
  await until(page, () => {
    __rx.dump();
    const d = window.__rxDump;
    return d?.here === 1 && !d.vel && [0, 1, 2].every(i => d.tex.includes(i) && !d.topRows[i]);
  }, null, { what: 'both neighbours ready after the reversal' });
});

test('late strip decodes near the start of a burst are reused on immediate return', { skip: !chromePath() }, async t => {
  // Keep the page below two screens tall. A first-screen texture
  // legitimately needs a full replacement once the reader stops.
  const page = await reader(t, {
    gid: GID, size: [1100, 900],
    extra: {
      'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"width"', 'shiori:readerSmoothScroll': 'false',
      'shiori:readerEngineXMemory': '8', 'shiori:readerEngineXThread': '"main"',
    },
    beforeOpen: () => {
      window.__rxTest = 'frames';
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 16 });
      const send = MessagePort.prototype.postMessage, delayed = [];
      MessagePort.prototype.postMessage = function (...args) {
        const m = args[0];
        if (m?.blob && m.tw && (m.id === 2 || m.id === 3)) {
          this.addEventListener('message', event => {
            event.stopImmediatePropagation();
            delayed.push(() => this.onmessage(event));
          }, { capture: true, once: true });
        }
        send.apply(this, args);
      };
      window.__held = () => delayed.length;
      window.__resume = () => { MessagePort.prototype.postMessage = send; delayed.forEach(deliver => deliver()); };
    },
  });
  const held = await until(page, () => {
    __rx.dump();
    const jobs = window.__rxDump?.decodeLog;
    return __held() === 2 && jobs?.length >= 3 && jobs.slice(1, 3).map(([i]) => i);
  }, null, { what: 'two delayed startup requests' });
  assert.ok(held.every(i => i < 5), 'the withheld pages are near the start');
  await page.mouse.move(640, 450);
  await page.mouse.down();
  const result = await page.evaluate(async held => {
    const turn = deltaY => document.elementFromPoint(640, 450).dispatchEvent(new WheelEvent('wheel',
      { deltaY, buttons: 1, bubbles: true, cancelable: true, clientX: 640, clientY: 450 }));
    for (let i = 0; i < 6; i++) turn(120);
    await new Promise(requestAnimationFrame);
    __resume();
    const timeout = performance.now() + 2000;
    let before = [];
    do {
      __rx.dump();
      await new Promise(requestAnimationFrame);
      before = __rxDump.tex.filter(i => held.includes(i));
    } while (before.length < held.length && performance.now() < timeout);
    for (let i = 0; i < 6; i++) turn(-120);
    return before;
  }, held);
  await page.mouse.up();
  assert.deepEqual(result.sort(), held.sort(), 'both late decodes reached the GPU before reversing');
  await until(page, () => __rx.cur === 2 && __rx.drawn(2), null, { what: 'the starting page on return' });
  await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
  const jobs = await until(page, () => window.__rxDump?.decodeLog, null, { what: 'decode jobs' });
  for (const i of held) assert.equal(jobs.filter(([k]) => k === i).length, 1, 'no repeat decode for page ' + (i + 1));
});

test('a cold strip row shows its own placeholder and the visible part of a ready neighbour', { skip: !chromePath() }, async (t) => {
  // Hold the file from the start. The strip may prefetch page 49 before
  // the opening picture reaches the test.
  const hold = () => {
    const send = Worker.prototype.postMessage, pending = [];
    Worker.prototype.postMessage = function (...args) {
      if (args[0]?.type === 'file' && args[0].i === 48) pending.push(() => send.apply(this, args));
      else send.apply(this, args);
    };
    window.__releasePage = () => { Worker.prototype.postMessage = send; pending.forEach(f => f()); };
    window.__pageWaiting = () => pending.length > 0;
  };
  const page = await reader(t, { gid: LONG, beforeOpen: hold, extra: {
    'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"width"', 'shiori:readerSmoothScroll': 'false',
  } });
  await until(page, () => __rx.drawn(2), null, { what: 'the second page' });
  const card = await page.evaluate(() => {
    const row = document.createElement('div');
    row.className = 'page-wrap';
    document.getElementById('stripView').appendChild(row);
    const background = getComputedStyle(row).backgroundColor;
    row.remove();
    const ctx = new OffscreenCanvas(1, 1).getContext('2d');
    ctx.fillStyle = background === 'rgba(0, 0, 0, 0)' ? getComputedStyle(document.documentElement).getPropertyValue('--card') : background;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  });
  await page.evaluate(() => __rx.goTo(49));
  await until(page, () => __rx.cur === 49 && __pageWaiting(), null, { what: 'the cold page requested' });
  await sleep(90);
  assert.deepEqual(await middle(page), card, 'the previous page must not follow the camera');
  await page.evaluate(() => scrollBy(0, -250));
  await until(page, () => __rx.drawn(48) && __rowRect(49).top > 200, null, { what: 'the neighbouring page above the gap' });
  assert.deepEqual(await middle(page, 150), [204, 136, 68], 'the exposed bottom of page 48');
  assert.deepEqual(await middle(page), card, 'page 49 stays grey while missing');
  await page.evaluate(() => __rx.goTo(48));
  await until(page, () => __rx.cur === 48 && __rx.drawn(48), null, { what: 'the preceding page' });
  await page.mouse.move(640, 450);
  await page.mouse.down();
  await page.mouse.wheel({ deltaY: 120 });
  await page.mouse.up();
  await until(page, () => __rx.cur === 49 && !__rx.drawn(48), null, { what: 'the held-button page step' });
  assert.deepEqual(await middle(page), card, 'discrete turns use the same row placeholder');
  await page.evaluate(() => __releasePage());
  await until(page, () => __rx.drawn(49), null, { what: 'the new page drawn' });
  assert.deepEqual(await middle(page), [136, 204, 68], 'page 49 fills its own slot on delivery');
});

for (const mode of ['strip', 'single', 'double']) {
  test(`a rapid round trip in ${mode} holds its starting picture under cache pressure`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { gid: LONG, extra: {
      'shiori:readerMode': JSON.stringify(mode), 'shiori:readerFitMode': '"width"',
      'shiori:readerSmoothScroll': 'false', 'shiori:readerEngineXMemory': '2',
    } });
    const start = await until(page, () => __rx.drawn(2) && __rx.drawnList(), null, { what: 'the starting picture' });
    if (mode === 'double') assert.equal(start.length, 2);
    await page.mouse.move(640, 450);
    await page.mouse.down();
    await page.evaluate(async () => {
      for (const deltaY of [120, -120]) {
        for (let n = 0; n < 24; n++) {
          document.elementFromPoint(640, 450).dispatchEvent(new WheelEvent('wheel',
            { deltaY, buttons: 1, bubbles: true, cancelable: true, clientX: 640, clientY: 450 }));
          await new Promise(r => setTimeout(r, 18));
        }
      }
    });
    await page.mouse.up();
    await until(page, pages => pages.includes(__rx.cur) && pages.every(n => __rx.drawn(n)), start, { what: 'back on the starting pages' });
    await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
    const puts = await until(page, () => window.__rxDump?.putLog.map(e => e[0] + 1), null, { what: 'uploads' });
    assert.equal(await page.evaluate(() => __rxDump.burstPeak), 0, 'the small profile never borrows more space');
    assert.ok(puts.some(n => n >= 20), 'the reader reached cold pages');
    for (const i of start) assert.equal(puts.filter(n => n === i).length, 1, `the return needs no second upload of page ${i}`);
  });
}

for (const [total, backend] of [[28, 'webgpu'], [40, 'webgpu'], [40, 'webgl2']]) test(
  `a tall strip of ${total} pages gives back borrowed memory during a pen stroke on ${backend}`, { skip: !chromePath() }, async t => {
  const gid = String(1790000001000 + total * 2 + Number(backend === 'webgl2'));
  const seed = await openPage(browser, origin);
  await seed.goto(origin + '/tasks');
  await seed.evaluate(async ({ gid, big, total }) => {
    const api = await import('/app/js/api.js');
    const { blob } = await api.pages.get(big, 1, undefined, ['blob']);
    await api.meta.put({ galleryId: gid, title: { english: 'Tall strip' }, numPages: total });
    for (let n = 1; n <= total; n++) await api.pages.put(gid, n, blob);
  }, { gid, big: BIG, total });
  await seed.close();
  const page = await reader(t, { gid, size: [2560, 1440], extra: {
    'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '1',
    'shiori:readerEngineXMemory': '8', 'shiori:readerEngineXBackend': JSON.stringify(backend),
  } });
  await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 }));
  await page.reload({ waitUntil: 'load' });
  await until(page, () => window.__rx?.drawn(2), null, { what: 'opening strip page' });
  if (!await page.evaluate(b => __rx.tier.startsWith(b + '/') && !!window.ImageDecoder, backend)) return t.skip('requires ' + backend + ' and ImageDecoder');
  const full = await until(page, total => {
    __rx.dump();
    const d = window.__rxDump;
    return d?.tex.length === total && !d.busy.length && [d.pageBudgetMB, d.fileBudgetMB, d.texBytes, d.extra];
  }, total, { what: 'the compact pages fitting together at rest' });
  const loan = total === 28 ? 0 : 32;
  assert.deepEqual(full.slice(0, 2), [128 + loan, 96]);
  assert.ok(full[2] > (96 + loan) * 2 ** 20 && full[2] <= (128 + loan) * 2 ** 20);
  assert.equal(full[3], loan * 2 ** 20);
  await until(page, () => {
    window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'pen', buttons: 1 }));
    __rx.dump();
    const d = window.__rxDump;
    return d?.pageBudgetMB === 96 && d.fileBudgetMB === 128 && d.texBytes <= 96 * 2 ** 20 && __rx.drawn(2);
  }, null, { what: 'space released while editing, visible page still drawn' });
});

test('a starved double strip extends its decode lead only on a sustained turn and resets it on reversal',
  { skip: !chromePath() }, async t => {
    const page = await reader(t, { gid: LONG, extra: {
      'shiori:readerMode': '"double-strip"', 'shiori:readerFitMode': '"width"', 'shiori:readerCoverOffset': 'false',
      'shiori:readerSmoothScroll': 'false', 'shiori:readerEngineXThread': '"main"', 'shiori:readerEngineXMemory': '8',
      'shiori:readerEngineXThreads': '4',
    }, beforeOpen: () => {
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 });
      // Hold every decode for the lifetime of this tab so each row misses.
      const send = MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage = function (...args) {
        if (!args[0]?.blob || !args[0].tw) send.apply(this, args);
      };
    } });
    await page.mouse.move(640, 450);
    await page.mouse.down();
    const leads = await page.evaluate(async () => {
      // The main-thread renderer processes each input in a microtask.
      // Step its clock so the test is independent of the display cadence.
      let now = performance.now();
      performance.now = () => now;
      try {
        const step = async (deltaY, elapsed, count) => {
          for (let n = 0; n < count; n++) {
            now += elapsed;
            document.elementFromPoint(640, 450).dispatchEvent(new WheelEvent('wheel',
              { deltaY, buttons: 1, bubbles: true, cancelable: true, clientX: 640, clientY: 450 }));
            await Promise.resolve();
          }
          __rx.dump();
          await Promise.resolve();
          await Promise.resolve();
          const { here, want: { order } } = __rxDump;
          return Math.sign(deltaY) * (order[0] - here);
        };
        const short = await step(120, 16, 5);
        await step(120, 145, 7);
        const sustained = await step(120, 16, 8);
        const reversed = await step(-120, 16, 3);
        return { short, sustained, reversed, threads: __rxDump.threads };
      } finally { delete performance.now; }
    });
    await page.mouse.up();
    assert.equal(leads.threads, 4);
    assert.ok(leads.short > 0 && leads.short <= 8, JSON.stringify(leads));
    assert.ok(leads.sustained > 8 && leads.sustained <= 16, JSON.stringify(leads));
    assert.ok(leads.reversed > 0 && leads.reversed <= 8, JSON.stringify(leads));
  });

for (const backend of ['webgpu', 'webgl2']) test(backend + ' paired strip budgets the full resize and can refill a short two-channel page in colour',
  { skip: !chromePath() }, async t => {
    const gid = backend === 'webgpu' ? '1790000001217' : '1790000001218';
    const seed = await openPage(browser, origin);
    await seed.goto(origin + '/tasks');
    await seed.evaluate(async gid => {
      const api = await import('/app/js/api.js');
      await api.meta.put({ galleryId: gid, title: { english: 'Paired resize' }, numPages: 10 });
      const c = new OffscreenCanvas(2401, 3451), g = c.getContext('2d');
      g.fillStyle = '#c463c4'; g.fillRect(0, 0, c.width, c.height);
      const bg = await c.convertToBlob();
      for (let n = 1; n <= 9; n++) await api.pages.put(gid, n, bg);
      g.fillStyle = '#c46336'; g.fillRect(0, 2770, c.width, 681);
      await api.pages.put(gid, 10, await c.convertToBlob());
    }, gid);
    await seed.close();
    const page = await reader(t, { gid, size: [2560, 1440], extra: {
      'shiori:readerMode': '"double-strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '1',
      'shiori:readerSmoothScroll': 'false', 'shiori:readerCoverOffset': 'false', 'shiori:readerEngineXMemory': '8',
      'shiori:readerEngineXThread': '"main"', 'shiori:readerEngineXBackend': JSON.stringify(backend),
    }, beforeOpen: () => {
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 16 });
      // Hold the jobs before decode to observe admission without relying on decoder speed.
      const send = MessagePort.prototype.postMessage, held = [];
      MessagePort.prototype.postMessage = function (...args) {
        if (args[0]?.blob && args[0].tw) held.push(() => send.apply(this, args));
        else send.apply(this, args);
      };
      window.releaseDecodes = () => {
        MessagePort.prototype.postMessage = send;
        for (const deliver of held) deliver();
      };
    } });
    if (!await page.evaluate(b => window.__rx?.tier.startsWith(b + '/') && !!window.VideoFrame, backend)) return t.skip('requires ' + backend + ' and VideoFrame');
    await until(page, () => {
      __rx.dump();
      const d = window.__rxDump;
      return d?.busy.length === 6 && d.fileBudgetMB === 96;
    }, null, { what: 'six full sources within the adjusted allowance' });
    const duringEdit = await until(page, () => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'pen', buttons: 1 }));
      __rx.dump();
      const d = window.__rxDump;
      return d?.limited && [d.busy.length, d.fileBudgetMB];
    }, null, { what: 'a pen stroke with the six decodes still in flight' });
    assert.deepEqual(duringEdit, [6, 96], 'in-flight pages still own the borrowed bytes');
    await page.evaluate(() => { window.__rxDump = null; window.releaseDecodes(); });
    const state = await until(page, () => {
      __rx.dump();
      const d = window.__rxDump;
      return d?.tex.length === 10 && !d.busy.length && d.fileBudgetMB === 128 &&
        { bytes: d.texBytes, rows: d.topRows, sizes: d.sizes };
    }, null, { what: 'ten fitted pages and the restored file cache' });
    assert.ok(state.rows[9] >= 1442 && state.rows[9] < state.sizes[9][1]);
    const pairs = Object.values(state.sizes).reduce((sum, [w, h], i) => sum + w * (state.rows[i] || h) * 2, 0);
    assert.equal(state.bytes, pairs);
    await page.evaluate(() => { window.__rxDump = null; __rx.goTo(10); });
    await until(page, () => {
      __rx.dump();
      return __rx.drawn(10) && window.__rxDump && !__rxDump.topRows[9];
    }, null, { what: 'the complete last row' });
    await page.evaluate(() => scrollBy(0, __rowRect(10).top + 330));
    await until(page, () => __rx.drawn(10) && __rowRect(10).top < -300, null, { what: 'lower part of the last row' });
    const [top, bottom] = await colourAt(page, [[1920, 200], [1920, 1300]]);
    assert.ok(Math.abs(top[2] - 196) < 3 && Math.abs(bottom[2] - 54) < 3, JSON.stringify({ top, bottom }));
  });

for (const backend of ['webgpu', 'webgl2']) test(backend + ' keeps a full paired strip ready for reversal and releases the extra space during editing',
  { skip: !chromePath() }, async t => {
    const gid = backend === 'webgpu' ? '1790000001227' : '1790000001228';
    const seed = await openPage(browser, origin);
    await seed.goto(origin + '/tasks');
    await seed.evaluate(async gid => {
      const api = await import('/app/js/api.js');
      await api.meta.put({ galleryId: gid, title: { english: 'Full paired strip' }, numPages: 48 });
      const c = new OffscreenCanvas(2401, 3451), g = c.getContext('2d');
      g.fillStyle = '#c463c4'; g.fillRect(0, 0, c.width, c.height);
      const blob = await c.convertToBlob();
      for (let n = 1; n <= 48; n++) await api.pages.put(gid, n, blob);
    }, gid);
    await seed.close();
    const page = await reader(t, { gid, size: [2560, 1440], extra: {
      'shiori:readerMode': '"double-strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '1',
      'shiori:readerSmoothScroll': 'false', 'shiori:readerCoverOffset': 'false', 'shiori:readerEngineXMemory': '8',
      'shiori:readerEngineXBackend': JSON.stringify(backend),
    }, beforeOpen: () => Object.defineProperty(navigator, 'hardwareConcurrency', { value: 16 }) });
    if (!await page.evaluate(b => window.__rx?.tier.startsWith(b + '/') && !!window.VideoFrame, backend)) return t.skip('requires ' + backend + ' and VideoFrame');
    const full = await until(page, () => {
      __rx.dump();
      const d = window.__rxDump;
      return d?.tex.length === 48 && !d.busy.length && d.fileBudgetMB === 96 &&
        [d.pageBudgetMB, d.extra, d.texBytes];
    }, null, { what: 'all 24 spreads resident after the decoders finish' });
    assert.equal(full[0], 192);
    assert.equal(full[1], 64 * 2 ** 20);
    assert.ok(full[2] > 160 * 2 ** 20 && full[2] <= 192 * 2 ** 20);
    await until(page, () => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'pen', buttons: 1 }));
      __rx.dump();
      const d = window.__rxDump;
      return d?.limited && d.pageBudgetMB === 96 && d.fileBudgetMB === 128 && d.extra === 0 &&
        d.texBytes <= 96 * 2 ** 20 && __rx.drawn(1) && __rx.drawn(2);
    }, null, { what: 'both pages retained on the regular budget during a pen stroke' });
  });

test('automatic cache reserve is temporary under sustained held turns', { skip: !chromePath() }, async t => {
  const page = await reader(t, { gid: LONG, extra: {
    'shiori:readerMode': '"single"', 'shiori:readerFitMode': '"width"',
    'shiori:readerSmoothScroll': 'false', 'shiori:readerEngineXMemory': '8',
  } });
  await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 }));
  await page.reload({ waitUntil: 'load' });
  await until(page, () => window.__rx?.drawn(2), null, { what: 'opening page' });
  await page.mouse.move(640, 450);
  await page.mouse.down();
  await page.evaluate(async () => {
    for (let k = 0; k < 42; k++) {
      document.elementFromPoint(640, 450).dispatchEvent(new WheelEvent('wheel',
        { deltaY: 120, buttons: 1, bubbles: true, cancelable: true, clientX: 640, clientY: 450 }));
      await new Promise(r => setTimeout(r, 25));
    }
  });
  await page.mouse.up();
  await sleep(750);
  await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
  const d = await until(page, () => window.__rxDump, null, { what: 'settled budgets' });
  assert.equal(d.burstPeak / 2 ** 20, 32);
  assert.equal(d.extra, 0);
  assert.ok(d.texBytes <= d.texBudgetMB * 2 ** 20, 'the temporary space is released at rest');
});

test('two opening strip decodes can overlap adapter setup and reach a WebGL2 fallback', { skip: !chromePath() }, async t => {
  const page = await reader(t, {
    extra: { 'shiori:readerMode': '"strip"', 'shiori:readerEngineXThread': '"main"', 'shiori:readerEngineXMemory': '8' },
    beforeOpen: () => {
      window.__rxTest = 'frames';
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 });
      Object.defineProperty(navigator, 'gpu', { value: { async requestAdapter() {
        const until = performance.now() + 3000;
        while (performance.now() < until) {
          window.__rx?.dump();
          await new Promise(done => setTimeout(done, 10));
          if (window.__rxDump?.decodeLog.length >= 2) break;
        }
        window.__early = window.__rxDump?.decodeLog.map(([i]) => i);
        return null;
      } } });
    },
  });
  await until(page, () => __rx.drawn(2), null, { what: 'the first picture on the fallback' });
  assert.equal(await page.evaluate(() => __rx.tier), 'webgl2/page');
  assert.deepEqual(await page.evaluate(() => window.__early?.sort()), [1, 2]);
  const px = await middle(page);
  assert.ok(Math.abs(px[0] - 0xcc) < 12 && Math.abs(px[1] - 0x88) < 12 && Math.abs(px[2] - 0x44) < 12);
});

test('file latency measures reads in progress without charging each page for the entire queue', { skip: !chromePath() }, async t => {
  const page = await reader(t, { gid: LONG });
  await until(page, () => __rx.drawn(2), null, { what: 'the opening page' });
  await page.evaluate(async () => {
    const { pages } = await import('/app/js/api.js');
    const get = pages.get;
    window.__reads = 0;
    pages.get = async (...args) => {
      await new Promise(r => setTimeout(r, 40));
      const result = await get(...args);
      window.__reads++;
      return result;
    };
    __rx.goTo(34);
  });
  await until(page, () => window.__reads >= 20, null, { what: 'five batches of delayed reads' });
  await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
  const ms = await until(page, () => window.__rxDump?.fileLat, null, { what: 'estimate of file latency' });
  assert.ok(ms >= 30 && ms < 120, `each read takes about 40 ms, estimated ${Math.round(ms)} ms`);
});

test('a rapid wheel reversal aims the next decodes back immediately while the button stays down', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { gid: LONG });
  await until(page, () => __rx.drawn(__rx.cur), null, { what: 'the first spread' });
  await page.mouse.move(640, 450);
  await page.mouse.down();
  const run = await page.evaluate(async () => {
    const wheel = deltaY => document.elementFromPoint(640, 450).dispatchEvent(new WheelEvent('wheel',
      { deltaY, buttons: 1, bubbles: true, cancelable: true, clientX: 640, clientY: 450 }));
    const start = __rx.cur;
    for (let i = 0; i < 12; i++) { wheel(120); await new Promise(r => setTimeout(r, 8)); }
    const far = __rx.cur;
    wheel(-120);
    window.__rxDump = null;
    __rx.dump();
    return [far - start, far - __rx.cur];
  });
  await page.mouse.up();
  assert.deepEqual(run, [12, 1], 'the camera accepted every notch');
  const d = await until(page, () => window.__rxDump && { v: __rxDump.vel, here: __rxDump.here, first: __rxDump.want.order[0] }, null, { what: 'the first reverse input' });
  await sleep(95);
  await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
  const aim = await until(page, () => window.__rxDump && [__rxDump.want.order[0], __rxDump.here], null, { what: 'after the last notch' });
  assert.ok(d.v < 0 && d.first <= d.here, `camera at ${d.here}, aiming at ${d.first} at ${d.v} pages per second`);
  assert.equal(aim[0], aim[1], 'the landing page is first once input stops');
});

// (item 4, 2026-12-17) a cold far press in page modes took ~310 ms against the current engine's 80-160: the jump, from
// rest, was read as 16 ms of turning (thousands of spreads a second), the decodes aimed past the gallery's end until
// the camera counted as stopped 200 ms later. Pressed far from rest, the camera isn't moving, and the spread pressed
// is the first asked.
for (const mode of ['single', 'double']) {
  test(`a far press from rest, ${mode} page under the experimental engine: read as a jump, the spread pressed decoded first`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { gid: LONG, extra: { 'shiori:readerMode': JSON.stringify(mode), 'shiori:readerEngineXMemory': '8' } });
    assert.ok(await runsX(page), 'the experimental engine draws');
    await until(page, () => __rx.drawn(__rx.cur), null, { what: 'the page drawn' });
    await sleep(800);
    await page.evaluate(() => { window.__rxDump = null; __rx.goTo(45); __rx.dump(); });
    const d = await until(page, () => window.__rxDump && { vel: window.__rxDump.vel, order: window.__rxDump.want.order.slice(0, 2) }, null, { what: 'the dump' });
    assert.equal(d.vel, 0, 'not moving');
    assert.ok(d.order.includes(44), `page 45 asked first (${d.order.map((i) => i + 1)})`);
  });
}

// A small machine (simulated: shiori:readerEngineXMemory 2 GB, a quarter of the budgets) with WebGL2 alone: the strip
// run through to its end and back draws its pages, with no error, inside the smaller budget.
test('a small machine\'s budget with WebGL2 alone: the strip run through and back draws its pages, within the budget', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { extra: { 'shiori:readerEngineXMemory': '2', 'shiori:readerEngineXBackend': '"webgl2"', 'shiori:readerMode': '"strip"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  assert.equal(await page.evaluate(() => __rx.budget.textureBytes), 24 * 2 ** 20, 'a quarter of the budget');
  for (const k of [N, 1, N]) {
    await page.evaluate((k) => __rx.goTo(k), k);
    await until(page, (k) => __rx.cur === k && __rx.drawn(k), k, { what: `page ${k} drawn` });
  }
});

// The debug view's loaded pages, under the experimental engine, are those it draws now or would draw the frame they
// came on screen: told each frame they change. While the strip moves, every page drawn is marked by the next frame,
// and a page isn't let go and marked again within the second (marks that flicker as the strip moves).
test('the debug view\'s loaded pages follow what the experimental engine draws, frame by frame, as the strip moves', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { gid: LONG, extra: { 'shiori:readerDebugLoaded': 'true', 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"width"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  await page.mouse.move(640, 450);
  const rec = page.evaluate(() => new Promise((done) => {
    const out = [], t0 = performance.now();
    const tick = () => {
      const marks = [...document.querySelectorAll('.scrub-segment')].map((s, k) => (s.classList.contains('debug-loaded') ? k + 1 : 0)).filter(Boolean);
      out.push([performance.now(), window.__rx.drawnList(), marks]);
      if (performance.now() - t0 < 2500) requestAnimationFrame(tick); else done(out);
    };
    requestAnimationFrame(tick);
  }));
  for (let k = 0; k < 60; k++) { await page.mouse.wheel({ deltaY: 400 }); await sleep(25); }
  const frames = await rec;
  let unmarked = 0, flicker = 0;
  const off = new Map();
  for (let f = 0; f < frames.length; f++) {
    const [at, drawn, marks] = frames[f], next = frames[f + 1]?.[2] || marks;
    for (const n of drawn) if (!marks.includes(n) && !next.includes(n)) unmarked++;
    const prev = frames[f - 1]?.[2] || [];
    for (const n of prev) if (!marks.includes(n)) off.set(n, at);
    for (const n of marks) if (!prev.includes(n) && off.has(n) && at - off.get(n) < 1000) flicker++;
  }
  assert.ok(frames.some(([, d]) => d.some((n) => n > 10)), 'the strip moved on');
  assert.equal(unmarked, 0, 'pages drawn but not marked');
  if (flicker) {
    await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
    const logs = await until(page, () => window.__rxDump && ({
      evictions: __rxDump.evictLog.map(([i, t, row, n, v, used, cap]) => [i + 1, Math.round(t - performance.timeOrigin), row + 1, n, v, used, cap]),
      puts: __rxDump.putLog.map(([i, t]) => [i + 1, Math.round(t - performance.timeOrigin)]),
    }), null, { what: 'page residency' });
    t.diagnostic(JSON.stringify(logs));
  }
  assert.equal(flicker, 0, 'marks let go and back within a second');
});

// Stats for nerds stands at the top left, as near the corner as the panels around it let it (the same distance from
// the window's edges as the side navigation's panels), and over none of them: the top bar, the side navigation's
// chapter pill, rail and zoom, the progress bar however far it grows, in every navigation and place.
test('stats for nerds at the top left, clear of the bars and panels, in every navigation and bar place', { skip: !chromePath() }, async (t) => {
  const cases = [];
  for (const bar of ['bottom', 'top', 'left', 'right']) {
    for (const pin of ['1', '0']) cases.push({ nav: 'top', bar, pin });
    for (const place of ['right-start', 'left-start', 'left-center', 'top-start', 'top-center', 'top-end', 'bottom-start']) cases.push({ nav: 'side', bar, place, pin: '1' });
  }
  const page = await reader(t, { extra: { 'shiori:readerStats': 'true' } });
  const bad = [];
  for (const c of cases) {
    // (set as each document starts, after the reader's own defaults: the last one set is this case's)
    await page.evaluateOnNewDocument((c) => {
      localStorage.setItem('shiori-reader-nav', c.nav); localStorage.setItem('shiori-reader-pin', c.pin); localStorage.setItem('shiori-reader-side-pin', c.pin);
      localStorage.setItem('shiori:readerProgressPosition', JSON.stringify(c.bar)); localStorage.setItem('shiori-reader-nav-place', c.place || 'right-start');
    }, c);
    await page.reload({ waitUntil: 'load' });
    await until(page, () => !!document.querySelector('.rx-stats') && getComputedStyle(document.getElementById('loadingScreen')).display === 'none', null, { what: 'the stats' });
    await sleep(400);
    const r = await page.evaluate(() => {
      const box = (el) => { if (!el || getComputedStyle(el).display === 'none' || getComputedStyle(el).visibility === 'hidden') return null; const b = el.getBoundingClientRect(); return b.width && b.height ? { x: b.left, y: b.top, r: b.right, b: b.bottom } : null; };
      const bar = document.getElementById('bottombar');
      const zone = parseFloat(getComputedStyle(bar).getPropertyValue('--bar-zone')) || 0, at = bar.dataset.position;
      // (the bar as far as it grows: its zone, from its edge)
      const bb = box(bar), grown = bb && { x: bb.x, y: bb.y, r: at === 'left' ? bb.x + zone : bb.r, b: at === 'top' ? bb.y + zone : bb.b };
      const others = { topbar: box(document.getElementById('topbar')), pill: box(document.getElementById('snChapter')), rail: box(document.getElementById('snRail')), zoom: box(document.getElementById('sideZoom')), bar: grown };
      return { stats: box(document.querySelector('.rx-stats')), others };
    });
    const s = r.stats, hit = Object.entries(r.others).filter(([, o]) => o && s && s.x < o.r && o.x < s.r && s.y < o.b && o.y < s.b).map(([k]) => k);
    if (!s || hit.length) bad.push(`${JSON.stringify(c)}: over ${hit.join(', ')} ${JSON.stringify(s)}`);
    c.at = s && [Math.round(s.x * 10) / 10, Math.round(s.y * 10) / 10];
  }
  console.log(cases.map((c) => `${c.nav} ${c.bar} ${c.place || 'pin ' + c.pin}: ${c.at}`).join('\n'));
  assert.deepEqual(bad, []);
});

// A translation (as text, and as its picture: here the clean page with its text, the fixture having no translated
// picture) in every mode: at rest every page on screen has its picture and its text; moving fast, no frame shows a
// page without its text (reader spec §3; the owner, 2026-12-15: text didn't appear, at times nor pages). From the
// engine's own frame log: each frame, each page on screen as drawn, its picture and its text.
const frameLog = (page, from) => page.evaluate((from) => {
  const out = [];
  for (const buf of window.__rx.log) for (let k = 0; k < buf.length;) {
    const t = buf[k] - performance.timeOrigin, n = buf[k + 1]; k += 3;
    const rows = []; for (let j = 0; j < n; j++, k += 3) rows.push([buf[k] + 1, buf[k + 1], buf[k + 2]]);
    if (t >= from) out.push(rows);
  }
  return out;
}, from);
async function restShows(page) {
  await page.evaluate(() => window.__rx.dump()); await sleep(150);
  return page.evaluate(() => window.__rxDump.shows.map(([i, , pic, , text]) => ({ page: i + 1, pic, text })));
}
for (const mode of ['strip', 'single', 'double', 'double-strip']) for (const display of ['text', 'image']) {
  test(`a translation shown as ${display === 'text' ? 'text' : 'its picture'} in ${mode === 'strip' ? 'the strip' : `${mode} page`}: every page on screen with its picture and its text at rest, and never a page without its text moving`, { skip: !chromePath() }, async (t) => {
    const page = await reader(t, { gid: ST, view: 'translate', extra: { 'shiori:readerTranslateDisplay': JSON.stringify(display), 'shiori:readerMode': JSON.stringify(mode), 'shiori:readerSmoothScroll': 'false' } });
    assert.ok(await runsX(page), 'the experimental engine draws');
    const rested = async (what) => {
      let shows = [];
      for (let k = 0; k < 30; k++) { shows = await restShows(page); if (shows.length && shows.every((s) => s.pic && s.text)) return; await sleep(100); }
      assert.fail(`${what}: every page on screen with its picture and its text (${JSON.stringify(shows)})`);
    };
    await rested('opened');
    // moving: a notch every 30 ms (more than 6 pages a second in every mode), to the end and back
    await page.mouse.move(640, 450);
    const from = await page.evaluate(() => performance.now());
    for (const dy of [600, -600]) for (let k = 0; k < 14; k++) { await page.mouse.wheel({ deltaY: dy }); await sleep(30); }
    await sleep(400);
    const bare = (await frameLog(page, from)).flatMap((rows) => rows.filter(([, pic, text]) => pic > 0 && !text).map(([p]) => p));
    assert.deepEqual([...new Set(bare)], [], 'no frame drew a page without its text');
    await rested('come to rest');
  });
}

// A translation's pictures in exactly the original's box (the owner, 2026-12-15: the clean page sometimes didn't
// line up with the original and looked a bit blurry): the original 800×1150, its clean page 560×812 (fewer pixels and
// a hair another shape), its translated picture 640×900, each a black square on white at the same fraction of the
// page. Its edges, found on screen to a fraction of a pixel, are where the original's are, and as sharp.
const ALIGN = '1790000000976';
async function seedAlign() {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(gid)) return;
    const pic = (w, h, type) => {
      const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#000'; g.fillRect(0.25 * w, 0.25 * h, 0.25 * w, 0.25 * h);
      return c.convertToBlob({ type });
    };
    await api.meta.put({ galleryId: gid, title: { english: 'Engine X alignment fixture' }, numPages: 3, translated: true });
    for (let n = 1; n <= 3; n++) {
      await api.pages.put(gid, n, await pic(800, 1150, 'image/png'));
      await api.derived.putTranslatedImage(gid, n, await pic(640, 900, 'image/webp'));
      await api.derived.putStudy(gid, n, { bg: await pic(560, 812, 'image/png'), page: { w: 800, h: 1150 }, bubbles: [
        { box: { x: 0.85, y: 0.9, w: 0.1, h: 0.05 }, region: { x: 0.85, y: 0.9, w: 0.1, h: 0.05 }, tr: '.', src: '.', style: { fontSize: 20, fg: [0, 0, 0] } }] });
    }
  }, ALIGN);
  await page.close();
}
// The square's four edges on screen (CSS px, where the grey crosses half way, along the square's middle row and
// column), and how many pixels each edge's ramp takes from 10 % to 90 % (its blur)
async function squareEdges(page) {
  const shot = await page.screenshot({ encoding: 'base64', captureBeyondViewport: false });
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); c.drawImage(bmp, 0, 0);
    const d = c.getImageData(0, 0, bmp.width, bmp.height).data, W = bmp.width;
    const at = (x, y) => d[(y * W + x) * 4];
    const b = window.__rx.box(window.__rx.cur), k = bmp.width / innerWidth;
    const cx = Math.round((b.x + b.w * 0.375) * k), cy = Math.round((b.y + b.h * 0.375) * k);
    // a ramp from white (outside) to black (inside), along a line of n samples
    const edge = (vals) => {
      let j = 0; while (j < vals.length - 1 && !(vals[j] >= 128 && vals[j + 1] < 128)) j++;
      const at50 = j + (vals[j] - 128) / Math.max(1, vals[j] - vals[j + 1]);
      const n10 = vals.findIndex((v) => v < 255 * 0.9), n90 = vals.findIndex((v) => v < 255 * 0.1);
      return { at: at50, ramp: n90 - n10 };
    };
    const line = (x0, y0, dx, dy, n) => Array.from({ length: n }, (_, j) => at(x0 + dx * j, y0 + dy * j));
    const r = Math.round(b.w * 0.15 * k), x0 = Math.round((b.x + b.w * 0.25) * k), x1 = Math.round((b.x + b.w * 0.5) * k), y0 = Math.round((b.y + b.h * 0.25) * k), y1 = Math.round((b.y + b.h * 0.5) * k);
    const L = edge(line(x0 - r, cy, 1, 0, 2 * r)), R = edge(line(x1 + r, cy, -1, 0, 2 * r)), T = edge(line(cx, y0 - r, 0, 1, 2 * r)), B = edge(line(cx, y1 + r, 0, -1, 2 * r));
    return { left: (x0 - r + L.at) / k, right: (x1 + r - R.at) / k, top: (y0 - r + T.at) / k, bottom: (y1 + r - B.at) / k, ramps: [L.ramp, R.ramp, T.ramp, B.ramp] };
  }, shot);
}
for (const mode of ['single', 'strip']) for (const dpr of [1, 1.25]) {
  test(`a translation's clean page and translated picture, of other sizes than the original, in ${mode === 'strip' ? 'the strip' : 'single page'} at a pixel ratio of ${dpr}: drawn in exactly the original's box, as sharp`, { skip: !chromePath() }, async (t) => {
    await seedAlign();
    const seen = {};
    for (const [view, display] of [['off', 'image'], ['translate', 'text'], ['translate', 'image']]) {
      const page = await reader(t, { gid: ALIGN, view, extra: { 'shiori:readerTranslateDisplay': JSON.stringify(display), 'shiori:readerMode': JSON.stringify(mode), 'shiori:readerPageZoom': '0.37', 'shiori:readerFitMode': JSON.stringify(mode === 'strip' ? 'off' : 'height') } });
      if (dpr !== 1) { await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: dpr }); await sleep(800); }
      assert.ok(await runsX(page), 'the experimental engine draws');
      await sleep(600);
      seen[`${view}/${display}`] = await squareEdges(page);
      // its picture made the size it is drawn, pixel for pixel (or, smaller than its box, its own size, stretched once)
      await page.evaluate(() => window.__rx.dump()); await sleep(150);
      const { quads, sizes } = await page.evaluate(() => window.__rxDump);
      for (const [i, w, h] of quads) {
        const s = sizes[i];
        if (s) assert.ok((s[0] === w && s[1] === h) || (s[0] <= w && s[1] <= h && (s[0] < w || s[1] < h)), `${view}/${display}: page ${i + 1}'s picture ${s} drawn into ${w}×${h} device px`);
      }
    }
    const o = seen['off/image'];
    for (const v of ['translate/text', 'translate/image']) {
      const s = seen[v];
      for (const e of ['left', 'right', 'top', 'bottom']) assert.ok(Math.abs(s[e] - o[e]) <= 0.35, `${v}: its ${e} edge where the original's is (${s[e].toFixed(2)} against ${o[e].toFixed(2)})`);
      s.ramps.forEach((r, j) => assert.ok(r <= o.ramps[j] + 1, `${v}: edge ${j} as sharp as the original's (${r} px against ${o.ramps[j]})`));
    }
  });
}
// Each page's picture made the size it is drawn, pixel for pixel, at every zoom step and window height (a box a
// fraction of a pixel off its picture had the GPU stretch it by a pixel: every line soft, 2026-12-15)
async function pixelForPixel(page, what) {
  await sleep(700);
  await page.evaluate(() => window.__rx.dump()); await sleep(150);
  const { quads, sizes } = await page.evaluate(() => window.__rxDump);
  assert.ok(quads.length, `${what}: pages drawn`);
  for (const [i, w, h] of quads) { const s = sizes[i]; if (s) assert.deepEqual([s[0], s[1]], [w, h], `${what}: page ${i + 1}'s picture the size it is drawn`); }
}
test('the strip and single page under the experimental engine: each page\'s picture drawn pixel for pixel at every zoom step and window height', { skip: !chromePath() }, async (t) => {
  await seedAlign();
  const strip = await reader(t, { gid: BIG, extra: { 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '0.37' } });
  for (let k = 0; k < 6; k++) { await pixelForPixel(strip, `the strip, zoom step ${k}`); await strip.keyboard.down('Control'); await strip.keyboard.press('Equal'); await strip.keyboard.up('Control'); }
  const single = await reader(t, { gid: BIG });
  for (const h of [900, 887, 873, 861]) { await single.setViewport({ width: 1280, height: h }); await pixelForPixel(single, `single page, a window ${h} px high`); }
});

// Text on, the pages loaded around the one read as near as the text's budget lets them be to text off's, and no
// pages let go as the strip stops (the owner, 2026-12-15: with translate or study on the bar showed fewer pages
// loaded, and pages loaded and unloaded in spikes as scrolling started or stopped)
const TXL = '1790000000977', NTXL = 30;
async function seedTextLong() {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ gid, n }) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(gid)) return;
    const png = async (colour) => { const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, 800, 1150); return c.convertToBlob({ type: 'image/png' }); };
    const pg = await png('#c84'), bg = await png('#4a4');
    await api.meta.put({ galleryId: gid, title: { english: 'Engine X long text fixture' }, numPages: n, translated: true });
    for (let k = 1; k <= n; k++) {
      await api.pages.put(gid, k, pg);
      await api.derived.putStudy(gid, k, { bg, page: { w: 800, h: 1150 }, bubbles: [{ box: { x: 0.2, y: 0.2, w: 0.6, h: 0.1 }, region: { x: 0.15, y: 0.15, w: 0.7, h: 0.2 }, tr: `Hello ${k}`, src: 'やあ', style: { fontSize: 40, fg: [0, 0, 0] } }] });
    }
  }, { gid: TXL, n: NTXL });
  await page.close();
}
// Count each direction separately. A page left on screen during a hold,
// a completed upload or a picture without its lettering cannot fill a gap.
for (const mode of ['single', 'double', 'strip', 'double-strip']) for (const view of ['translate', 'study']) {
  test(`${mode} ${view} paints the pages passed during held wheel turns in both directions`, { skip: !chromePath() }, async t => {
    await seedTextLong();
    const page = await reader(t, { gid: TXL, view, extra: {
      'shiori:readerMode': JSON.stringify(mode), 'shiori:readerFitMode': mode.endsWith('strip') ? '"width"' : '"height"',
      'shiori:readerTranslateDisplay': '"text"', 'shiori:readerStudyOriginal': '"text"',
      'shiori:readerStudyDisplay': '"text"', 'shiori:readerSmoothScroll': 'false',
    } });
    await until(page, () => __rx.drawn(2), null, { what: 'the starting page' });
    await page.mouse.move(640, 450);
    await page.mouse.down();
    const result = await page.evaluate(async step => {
      const now = () => performance.timeOrigin + performance.now(), wait = ms => new Promise(r => setTimeout(r, ms));
      const legs = [], start = __rx.cur, offset = __rx.log.length;
      for (const deltaY of [120, -120]) {
        const leg = { at: now(), passed: new Set(), painted: new Set(), frames: 0, missing: 0 };
        for (let n = 0; n < 20 / step; n++) {
          document.elementFromPoint(640, 450).dispatchEvent(new WheelEvent('wheel',
            { deltaY, buttons: 1, bubbles: true, cancelable: true, clientX: 640, clientY: 450 }));
          for (let j = 0; j < step; j++) leg.passed.add(__rx.cur - 1 + j);
          await wait(32 * step);
        }
        leg.end = now();
        legs.push(leg);
      }
      await wait(400); // the render worker sends its frame log every 250 ms
      for (const buf of __rx.log.slice(offset)) for (let k = 0; k < buf.length;) {
        const leg = legs.find(l => buf[k] >= l.at && buf[k] < l.end), count = buf[k + 1];
        k += 3;
        if (leg) {
          leg.frames++;
          if (!count) leg.missing++;
          for (let j = k; j < k + 3 * count; j += 3) {
            if (!buf[j + 1] || !buf[j + 2]) leg.missing++;
            else if (leg.passed.has(buf[j])) leg.painted.add(buf[j]);
          }
        }
        k += 3 * count;
      }
      return { start, end: __rx.cur, legs: legs.map(l => ({
        passed: l.passed.size, painted: l.painted.size, missing: l.missing, frames: l.frames,
      })) };
    }, mode === 'double' || mode === 'double-strip' ? 2 : 1);
    await page.mouse.up();
    assert.equal(result.end, result.start);
    for (const leg of result.legs) {
      t.diagnostic(`${leg.painted}/${leg.passed} pages with text in ${leg.frames} frames`);
      assert.equal(leg.passed, 20);
      assert.equal(leg.missing, 0);
      assert.ok(leg.painted >= 14, 'most intermediate pages were painted with lettering');
    }
  });
}

for (const backend of ['webgpu', 'webgl2']) {
  test(backend + ' double strip keeps the landing text in place after a fast burst', { skip: !chromePath() }, async t => {
    await seedTextLong();
    const page = await reader(t, { gid: TXL, view: 'translate', size: [721, 500], extra: {
      'shiori:readerEngineXBackend': JSON.stringify(backend),
      'shiori:readerMode': '"double-strip"', 'shiori:readerFitMode': '"width"',
      'shiori:readerSmoothScroll': 'false', 'shiori:readerTranslateDisplay': '"text"',
    } });
    await until(page, () => __rx.drawn(1) && __rx.drawn(2), null, { what: 'initial pair' });
    await page.mouse.move(360, 245);
    await page.mouse.down();
    const since = await page.evaluate(async () => {
      __rx.wordsAt(true);
      for (let n = 0; n < 10; n++) {
        document.elementFromPoint(360, 245).dispatchEvent(new WheelEvent('wheel', {
          deltaY: 120, buttons: 1, clientX: 360, clientY: 245, bubbles: true, cancelable: true,
        }));
        if (n < 9) await new Promise(resolve => setTimeout(resolve, 16));
      }
      return performance.now();
    });
    await page.mouse.up();
    await until(page, () => __rx.drawn(21) && __rx.drawn(22), null, { what: 'landing pair' });
    await sleep(550);
    const frames = await frameLog(page, since);
    for (const p of [21, 22]) {
      const seen = frames.map(rows => rows.find(([i]) => i === p));
      const first = seen.findIndex(row => row?.[1] === 2 && row[2]);
      assert.ok(first >= 0 && seen.length - first >= 2, 'complete page ' + p);
      assert.ok(seen.slice(first).every(row => row?.[1] === 2 && row[2]), 'no flash after page ' + p);
    }
    await page.evaluate(() => { window.__rxWords = null; __rx.wordsAt(); __rx.dump(); });
    const state = await until(page, () => window.__rxWords && window.__rxDump && ({
      ...__rxWords, phase: __rxDump.wrongPhase, stale: __rxDump.staleDrawn, missing: __rxDump.missingFrames,
    }), null, { what: 'glyph positions' });
    assert.deepEqual([state.phase, state.stale, state.missing], [0, 0, 0]);
    const last = new Map(state.last);
    const landing = state.first.filter(([k]) => /^(20|21):/.test(k));
    assert.ok(landing.length >= 2);
    for (const [key, [x, y]] of landing) {
      const [u, v] = last.get(key);
      assert.ok(Math.abs(x - u) <= .25 && Math.abs(y - v) <= .25, 'position of ' + key);
    }
  });
}

async function rangeOf(t, view, memory = '2') {
  const page = await reader(t, { gid: TXL, view, extra: { 'shiori:readerEngineXMemory': memory, 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '0.5', 'shiori:readerSmoothScroll': 'false', 'shiori:readerTranslateDisplay': '"text"' } });
  await page.mouse.move(640, 450);
  for (let k = 0; k < 8; k++) { await page.mouse.wheel({ deltaY: 300 }); await sleep(60); }
  const stop = await page.evaluate(() => performance.now());
  await sleep(1500);
  return page.evaluate((stop) => {
    const r = window.__rx, list = r.loaded ? r.loaded.split(',').map((x) => +x + 1) : [];
    // pages let go within a second of stopping
    let gone = 0, prev = null;
    const goneList = [];
    for (const [t, , l] of r.loadLog) { const s = new Set(l ? l.split(',') : []); if (prev && t > stop && t < stop + 1000) for (const p of prev) if (!s.has(p)) { gone++; goneList.push(`${+p + 1} at ${Math.round(t - stop)} ms`); } prev = s; }
    return { cur: r.cur, ahead: list.filter((p) => p > r.cur).length, behind: list.filter((p) => p < r.cur).length, gone, goneList, list };
  }, stop);
}
test('the strip with a translation\'s text or study on, under the experimental engine: pages loaded ahead near text off\'s, none let go as it stops', { skip: !chromePath() }, async (t) => {
  await seedTextLong();
  const off = await rangeOf(t, 'off');
  for (const view of ['translate', 'study']) {
    const on = await rangeOf(t, view);
    assert.ok(on.ahead >= Math.min(off.ahead, 2) && on.ahead >= off.ahead - 4, `${view}: ${on.ahead} pages loaded ahead, text off ${off.ahead}`);
    assert.ok(on.behind >= 1, `${view}: pages behind kept (${on.behind})`);
    assert.equal(on.gone, 0, `${view}: no page let go as the strip stops (${on.goneList}; at ${on.cur}, loaded ${on.list})`);
  }
});
// (the owner, 2026-12-18: with study or a translation on, the pages loaded were a third to a quarter of text off's. A
// page's glyphs were readied only within three pages of the screen: the pages further ahead had their pictures but
// not their text, showed as not loaded, and turned to, waited for it. The bar: as many pages loaded ahead as text off,
// at the budget a machine of 8 GB has: the whole gallery)
test('the strip with a translation\'s text or study on, under the experimental engine, 8 GB: as many pages loaded ahead as text off', { skip: !chromePath() }, async (t) => {
  await seedTextLong();
  const off = await rangeOf(t, 'off', '8');
  for (const view of ['translate', 'study']) {
    const on = await rangeOf(t, view, '8');
    t.diagnostic(`${view}: ${on.ahead} ahead, ${on.behind} behind (${on.list}); text off: ${off.ahead}, ${off.behind} (${off.list})`);
    assert.ok(on.ahead >= off.ahead, `${view}: ${on.ahead} pages loaded ahead, text off ${off.ahead}`);
  }
});
// (read on a page at a time, at a budget the pages fill: text's share of the GPU's budget leaves the pages less; the
// pages behind give way first, the page just behind kept, so as many pages are held ahead as with text off)
async function readOn(t, view, mode) {
  const page = await reader(t, { gid: TXL, view, extra: { 'shiori:readerEngineXMemory': '4', 'shiori:readerMode': JSON.stringify(mode), 'shiori:readerFitMode': mode === 'strip' ? '"off"' : '"height"', 'shiori:readerPageZoom': '1', 'shiori:readerSmoothScroll': 'false', 'shiori:readerTranslateDisplay': '"text"' } });
  await page.mouse.move(640, 450);
  for (let k = 0; k < 8; k++) { if (mode === 'strip') { for (let j = 0; j < 6; j++) { await page.mouse.wheel({ deltaY: 200 }); await sleep(40); } } else await page.keyboard.press('ArrowRight'); await sleep(1200); }
  await sleep(2500);
  return page.evaluate(() => { const list = __rx.loaded ? __rx.loaded.split(',').map((x) => +x + 1) : [], cur = __rx.cur; return { cur, ahead: list.filter((p) => p > cur).length, behind: list.filter((p) => p < cur).length, list }; });
}
for (const mode of ['strip', 'single']) test(`${mode === 'strip' ? 'the strip' : 'single page'} with a translation's text or study on, under the experimental engine, read on at a budget the pages fill: as many pages ahead as text off, the page behind kept`, { skip: !chromePath() }, async (t) => {
  await seedTextLong();
  const off = await readOn(t, 'off', mode);
  for (const view of ['translate', 'study']) {
    const on = await readOn(t, view, mode);
    t.diagnostic(`${view}: ${on.ahead} ahead, ${on.behind} behind (${on.list}); text off: ${off.ahead}, ${off.behind} (${off.list})`);
    assert.ok(on.ahead >= off.ahead, `${view}: ${on.ahead} pages loaded ahead, text off ${off.ahead}`);
    assert.ok(on.behind >= 1, `${view}: the page behind kept (${on.list})`);
  }
});
// (study mode with the original as text, every balloon revealed: its patches of the clean page are on the GPU with the
// pages, in the pages' budget. The pages asked for were more than the budget left them: the farthest let go, decoded
// again, let go again, a page put on the GPU some 20 times a second (the browser's copy of each on its way there: 1-2
// GB in the renderer, 260 MB in the GPU process, double page at 2560x1440, 2026-12-18). A translation, as text and as
// its picture, read the same way)
for (const mode of ['double', 'strip']) test(`study mode with the original as text and a translation as text or picture, under the experimental engine, ${mode === 'strip' ? 'the strip' : 'double page'} at a budget the pages fill: no page put on the GPU over and over, at rest none again`, { skip: !chromePath() }, async (t) => {
  await seedTextLong();
  for (const [view, display] of [['study', 'text'], ['translate', 'text'], ['translate', 'image']]) {
    const page = await reader(t, { gid: TXL, view, extra: { 'shiori:readerEngineXMemory': '4', 'shiori:readerMode': JSON.stringify(mode), 'shiori:readerFitMode': mode === 'strip' ? '"off"' : '"height"', 'shiori:readerPageZoom': '1', 'shiori:readerSmoothScroll': 'false', 'shiori:readerStudyOriginal': '"text"', 'shiori:readerTranslateDisplay': JSON.stringify(display) } });
    await page.mouse.move(640, 450);
    for (let k = 0; k < 4; k++) { if (mode === 'strip') { for (let j = 0; j < 6; j++) { await page.mouse.wheel({ deltaY: 200 }); await sleep(40); } } else await page.keyboard.press('ArrowRight'); await sleep(1200); }
    await sleep(2500);
    const puts = async () => { await page.evaluate(() => { window.__rxDump = null; __rx.dump(); }); return until(page, () => window.__rxDump && window.__rxDump.putLog.map((p) => p[0] + 1), null, { what: 'the dump' }); };
    const settled = await puts();
    await sleep(3000);
    const all = await puts(), later = all.slice(settled.length), times = new Map();
    for (const n of all) times.set(n, (times.get(n) || 0) + 1);
    const most = Math.max(...times.values()), again = [...times].filter(([, k]) => k > 2).map(([n, k]) => `${n}×${k}`);
    t.diagnostic(`${view} (${display}): ${settled.length} pages put on the GPU reading on (${times.size} pages, one ${most} times), ${later.length} in 3 s at rest (${later.slice(0, 20)})`);
    assert.equal(later.length, 0, `${view} (${display}): pages put on the GPU again at rest: ${later.slice(0, 20)}`);
    assert.deepEqual(again.slice(0, 10), [], `${view} (${display}): pages put on the GPU over and over reading on`);
  }
});
// The browser's own account of its memory (memory-infra): the renderers' decoded-picture caches (cc/image_memory) and,
// in the GPU process, its cache of pictures uploaded (gpu/transfer_cache) and Skia's textures, MB
async function memoryOf() {
  const cdp = await browser.target().createCDPSession();
  await cdp.send('Tracing.start', { transferMode: 'ReturnAsStream', traceConfig: { includedCategories: ['disabled-by-default-memory-infra'], excludedCategories: ['*'], memoryDumpConfig: { triggers: [] } } });
  await cdp.send('Tracing.requestMemoryDump', { deterministic: true, levelOfDetail: 'detailed' });
  const done = new Promise((ok) => cdp.once('Tracing.tracingComplete', (e) => ok(e.stream)));
  await cdp.send('Tracing.end');
  const stream = await done;
  let text = '';
  for (;;) { const r = await cdp.send('IO.read', { handle: stream, size: 1 << 22 }); text += r.base64Encoded ? Buffer.from(r.data, 'base64').toString('utf8') : r.data; if (r.eof) break; }
  await cdp.send('IO.close', { handle: stream }).catch(() => {});
  await cdp.detach().catch(() => {});
  const json = JSON.parse(text), events = Array.isArray(json) ? json : json.traceEvents, gpu = new Set();
  for (const e of events) if (e.ph === 'M' && e.name === 'process_name' && /GPU/i.test(String(e.args?.name || ''))) gpu.add(e.pid);
  const out = { cc: 0, transfer: 0, skia: 0 }, size = (v) => parseInt(v?.attrs?.size?.value || '0', 16) / 2 ** 20;
  for (const e of events) {
    const a = e.ph === 'v' && e.args?.dumps?.allocators;
    if (!a) continue;
    if (!gpu.has(e.pid)) out.cc += size(a['cc/image_memory']);
    else { out.transfer += size(a['gpu/transfer_cache']); out.skia += size(a['skia/gpu_resources']); }
  }
  return out;
}
// (2026-12-19, desk path: a page handed to WebGPU as an image (copyExternalImageToTexture) went through the browser's
// own cache of decoded pictures, every page turned to kept in it: single or double page read to the end, the renderer's
// cc 1.2 GB and the GPU process 765-779 MB, study 1.15-1.55 GB. Study's patches, in the pages' budget but kept their 3 s
// idle, left the pages three. Each now goes as its bytes, and a page's pictures with the page)
// (study: 30 pages of 24 balloons each, every balloon's patch of the clean page on the GPU, some 4 MB a page)
const TXP = '1790000000997';
async function seedStudyMany() {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ gid, n }) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(gid)) return;
    const png = async (colour) => { const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, 800, 1150); return c.convertToBlob({ type: 'image/png' }); };
    const pg = await png('#c84'), bg = await png('#4a4'), bubbles = [];
    for (let r = 0; r < 6; r++) for (let c = 0; c < 4; c++) bubbles.push({ box: { x: 0.02 + c * 0.245, y: 0.02 + r * 0.163, w: 0.2, h: 0.05 }, region: { x: 0.01 + c * 0.245, y: 0.01 + r * 0.163, w: 0.235, h: 0.15 }, tr: `Hi ${r}${c}`, src: 'やあ', style: { fontSize: 20, fg: [0, 0, 0] } });
    await api.meta.put({ galleryId: gid, title: { english: 'Engine X study pictures fixture' }, numPages: n, translated: true });
    for (let k = 1; k <= n; k++) { await api.pages.put(gid, k, pg); await api.derived.putStudy(gid, k, { bg, page: { w: 800, h: 1150 }, bubbles }); }
  }, { gid: TXP, n: NTXL });
  await page.close();
}
for (const mode of ['single', 'double']) for (const view of ['off', 'study']) test(`${mode} page${view === 'study' ? ', study mode with the original as text' : ''}, under the experimental engine, read to the end as fast as the keys go: the browser keeps no copy of the pages turned to, and study's pictures no more than the pages' budget`, { skip: !chromePath() }, async (t) => {
  if (view === 'study') await seedStudyMany(); else await seedTextLong();
  const page = await reader(t, { gid: view === 'study' ? TXP : TXL, view, extra: { 'shiori:readerEngineXMemory': '4', 'shiori:readerMode': JSON.stringify(mode), 'shiori:readerStudyOriginal': '"text"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  assert.match(await page.evaluate(() => __rx.tier), /webgpu/);
  await page.mouse.move(640, 450);
  await sleep(1500);
  const m0 = await memoryOf();
  for (let k = 0; k < NTXL + 5; k++) { await page.keyboard.press('ArrowRight'); await sleep(33); }
  await sleep(1500);
  const m = await memoryOf();
  await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
  const d = await until(page, () => window.__rxDump && { tex: window.__rxDump.texBytes / 2 ** 20, pic: window.__rxDump.picMB, budget: window.__rxDump.pageBudgetMB, cur: __rx.cur }, null, { what: 'the dump' });
  const f = (o) => Object.entries(o).map(([k, v]) => `${k} ${typeof v === 'number' ? v.toFixed(1) : v}`).join(', ');
  t.diagnostic(`at rest: ${f(m0)}; read to the end: ${f(m)}; the engine's: ${f(d)}`);
  assert.ok(d.cur >= NTXL - 2, `read to the end (${d.cur + 1})`);
  // (each page 800x1150, 3.5 MB decoded: some 30 of them, 100 MB, were kept)
  assert.ok(m.cc - m0.cc < 15, `the renderers' decoded pictures grew ${(m.cc - m0.cc).toFixed(1)} MB`);
  assert.ok(m.transfer + m.skia - m0.transfer - m0.skia < 15, `the GPU process's uploaded pictures grew ${(m.transfer + m.skia - m0.transfer - m0.skia).toFixed(1)} MB`);
  assert.ok(d.tex <= d.budget + 1, `the pages and their pictures within the pages' budget (${d.tex.toFixed(1)} MB, pictures ${d.pic.toFixed(1)}, budget ${d.budget.toFixed(1)})`);
});
// A page's pixels as each backend puts them on the GPU (WebGPU: its bytes, converted to sRGB by the decode threads;
// WebGL2: the image; no GPU: the browser's canvas) and shown: the same colours, for a page in sRGB, in Display P3 (its
// ICC profile, PNG and JPEG), all an odd width (a row not a multiple of 256 bytes); a page with see-through parts, as
// WebGL2 shows it (both GPUs draw a page opaque, its colours as they are where it is half see-through; the canvas
// blends them over the ground: so before the bytes too, 2026-12-19)
const COL = '1790000000998';
test('a page\'s colours under the experimental engine, WebGPU and WebGL2, as the browser\'s own canvas shows them: sRGB, Display P3 (PNG and JPEG), an odd width; see-through parts as WebGL2 shows them', { skip: !chromePath() }, async (t) => {
  {
    const page = await openPage(browser, origin);
    await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
    await page.evaluate(async (gid) => {
      const api = await import('/app/js/api.js');
      if (await api.meta.get(gid)) return;
      const W = 801, H = 1151, cols = ['#e01010', '#10c020', '#1030e0', '#f0d020', '#20d0d0', '#d020c0', '#808080', '#f4a6c0', '#203040', '#ffffff', '#000000', '#c88040'];
      const draw = async (space, type, alpha) => {
        const c = new OffscreenCanvas(W, H), g = c.getContext('2d', { colorSpace: space });
        if (!alpha) { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); }
        cols.forEach((col, k) => {
          const x = (k % 3) * W / 3, y = Math.floor(k / 3) * H / 4;
          g.fillStyle = space === 'display-p3' && k < 3 ? ['color(display-p3 1 0 0)', 'color(display-p3 0 1 0)', 'color(display-p3 0 0 1)'][k] : col;
          g.globalAlpha = alpha && k % 2 ? 0.5 : 1;
          g.fillRect(x, y, W / 3 + 1, H / 4 + 1);
        });
        return c.convertToBlob({ type, quality: 0.95 });
      };
      const pages = [await draw('srgb', 'image/jpeg'), await draw('display-p3', 'image/png'), await draw('display-p3', 'image/jpeg'), await draw('srgb', 'image/png', true)];
      await api.meta.put({ galleryId: gid, title: { english: 'Engine X colours fixture' }, numPages: pages.length });
      for (let k = 0; k < pages.length; k++) await api.pages.put(gid, k + 1, pages[k]);
    }, COL);
    await page.close();
  }
  const seen = {};
  for (const b of ['webgpu', 'webgl2', 'none']) {
    const page = await reader(t, { gid: COL, extra: { 'shiori:readerEngineXBackend': JSON.stringify(b) } });
    assert.ok(await runsX(page), 'the experimental engine draws');
    assert.match(await page.evaluate(() => __rx.tier), b === 'none' ? /canvas2d/ : new RegExp(b));
    await page.mouse.move(5, 450);
    await page.evaluate(() => __rx.goTo(1));   // (the reader opens on page 2)
    const got = [];
    for (let n = 0; n < 4; n++) {
      await until(page, (n) => __rx.cur === n + 1 && __rx.drawnList().includes(n + 1), n, { what: `page ${n + 1}` });
      await sleep(600);
      const box = await page.evaluate(() => __rx.box(__rx.cur)), pts = [];
      for (let k = 0; k < 12; k++) pts.push([box.x + box.w * ((k % 3) + 0.5) / 3, box.y + box.h * (Math.floor(k / 3) + 0.5) / 4]);
      got.push(await colourAt(page, pts));
      await page.keyboard.press('ArrowRight');
    }
    seen[b] = got;
  }
  const names = ['sRGB JPEG', 'Display P3 PNG', 'Display P3 JPEG', 'see-through PNG'];
  for (const backend of ['webgpu', 'webgl2']) for (let n = 0; n < 4; n++) {
    const ref = n === 3 ? 'webgl2' : 'none', a = seen[backend][n], r = seen[ref][n], off = a.map((c, k) => Math.max(...c.map((v, j) => Math.abs(v - r[k][j]))));
    t.diagnostic(`${backend}, ${names[n]}: ${JSON.stringify(a)} against ${ref}'s ${JSON.stringify(r)}`);
    assert.ok(Math.max(...off) <= 3, `${backend}, ${names[n]}: each colour within 3 of ${ref}'s (off by ${off})`);
  }
  // (P3's red, green and blue are outside sRGB: shown as sRGB's most, not as the P3 numbers read as sRGB, nor greyed)
  assert.ok(seen.webgpu[1][0][0] > 240 && seen.webgpu[1][0][1] < 40, `Display P3's red shown red (${seen.webgpu[1][0]})`);
});
// (the owner, 2026-12-18: in the strip, back on pages read before, text showed a few px off, then jumped into place.
// Study mode with the original as text: a page's layer let go far off has its pictures' addresses let go with it,
// but the render thread kept the page's text, its pictures named by those addresses. Back on it, they could not be
// read; a picture that could not be read counted as in, and the text was drawn over the original, the original's
// own lettering showing round it, till the layer was built again and its pictures came, some 0.5 s after the strip
// stopped. A balloon's patch of the clean page (green) is under its text in every frame its text shows)
test('study mode with the original as text, under the experimental engine, the strip read past and back by the wheel: a balloon\'s text never shows without its patch of the clean page', { skip: !chromePath() }, async (t) => {
  await seedTextLong();
  const page = await reader(t, { gid: TXL, view: 'study', extra: { 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '1', 'shiori:readerStudyOriginal': '"text"' } });
  await page.mouse.move(640, 450);
  await sleep(2500);
  const box = await page.evaluate(() => __rx.box(__rx.cur));
  const notches = async (n, dy) => { for (let k = 0; k < n; k++) { await page.mouse.wheel({ deltaY: dy }); await sleep(30); } };
  await notches(70, 200);
  await sleep(4500);   // (past the pictures' idle time: let go on the GPU)
  const cdp = await page.createCDPSession(), frames = [];
  cdp.on('Page.screencastFrame', async (e) => { frames.push(e.data); try { await cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }); } catch {} });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  await notches(66, -200);
  await sleep(2000);
  await cdp.send('Page.stopScreencast');
  // each frame, row by row down the page's column: text's ink (dark) across the text's box (0.2-0.8 of the page's
  // width), and the ground beside it inside the balloon's region (0.17): the patch (green) or the original (orange)
  const bad = [];
  for (let k = 0; k < frames.length; k++) {
    const r = await page.evaluate(async (b64, box) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); c.drawImage(bmp, 0, 0);
      const d = c.getImageData(0, 0, bmp.width, bmp.height).data, W = bmp.width, x0 = Math.round(box.x + box.w * 0.2), x1 = Math.round(box.x + box.w * 0.8), xg = Math.round(box.x + box.w * 0.17);
      let n = 0, rows = 0;
      for (let y = 0; y < bmp.height; y++) {
        let ink = false;
        for (let x = x0; x < x1 && !ink; x += 2) { const o = (y * W + x) * 4; ink = d[o] + d[o + 1] + d[o + 2] < 150; }
        if (!ink) continue;
        rows++;
        const o = (y * W + xg) * 4, orange = d[o] > 170 && d[o + 1] > 100 && d[o + 1] < 160 && d[o + 2] < 100;
        if (orange) n++;
      }
      return { rows, n };
    }, frames[k], box);
    if (r.n) bad.push(`frame ${k}: ${r.n} of ${r.rows} rows of text over the original`);
  }
  t.diagnostic(`${frames.length} frames; ${bad.length} with text over the original`);
  assert.ok(frames.length > 20, `the screencast (${frames.length} frames)`);
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} frames with a balloon's text over the original`);
});
// (the owner, 2026-12-18, "Show loaded pages" in single page with a translation or study on: the marks scattered, a
// page loaded, a few not, another loaded. A page without text showed at once; a page with text waited for its glyphs'
// shapes, asked only within three pages of the screen. Some pages here have no text)
const SPK = '1790000000988', NSPK = 24;
async function seedSpeckle() {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ gid, n }) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(gid)) return;
    const png = async (colour) => { const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, 800, 1150); return c.convertToBlob({ type: 'image/png' }); };
    const pg = await png('#c84'), bg = await png('#4a4');
    await api.meta.put({ galleryId: gid, title: { english: 'Engine X some pages without text fixture' }, numPages: n, translated: true });
    for (let k = 1; k <= n; k++) {
      await api.pages.put(gid, k, pg);
      if (k % 3) await api.derived.putStudy(gid, k, { bg, page: { w: 800, h: 1150 }, bubbles: [{ box: { x: 0.2, y: 0.2, w: 0.6, h: 0.1 }, region: { x: 0.15, y: 0.15, w: 0.7, h: 0.2 }, tr: `Hello there ${k}`, src: 'やあ', style: { fontSize: 40, fg: [0, 0, 0] } }] });
    }
  }, { gid: SPK, n: NSPK });
  await page.close();
}
test('single page with a translation\'s text or study on, under the experimental engine: the pages loaded one run around the page read, as with text off', { skip: !chromePath() }, async (t) => {
  await seedSpeckle();
  const runOf = async (view) => {
    const page = await reader(t, { gid: SPK, view, extra: { 'shiori:readerEngineXMemory': '8', 'shiori:readerTranslateDisplay': '"text"' } });
    // (read on from page 2, a page every half second, then a rest)
    for (let k = 0; k < 10; k++) { await page.keyboard.press('ArrowRight'); await sleep(500); }
    await until(page, () => __rx.cur === 12 && __rx.drawn(12), null, { what: 'page 12' });
    await sleep(3000);
    return page.evaluate(() => {
      const list = __rx.loaded ? __rx.loaded.split(',').map((x) => +x + 1) : [], has = new Set(list);
      // (the run of pages loaded around the page read)
      let a = __rx.cur, b = __rx.cur;
      if (!has.has(a)) return { cur: __rx.cur, list, run: [] };
      while (has.has(a - 1)) a--;
      while (has.has(b + 1)) b++;
      return { cur: __rx.cur, list: list.sort((x, y) => x - y), run: [a, b] };
    });
  };
  const off = await runOf('off');
  for (const view of ['translate', 'study']) {
    const on = await runOf(view);
    t.diagnostic(`${view}: loaded ${on.list}, the run ${on.run}; text off ${off.list}, the run ${off.run}`);
    assert.ok(on.run.length && on.run[0] <= off.run[0] && on.run[1] >= off.run[1], `${view}: one run around page ${on.cur} as long as text off's (${on.list}; off ${off.list})`);
  }
});

// Same words and size at different horizontal positions. A cold turn can
// find a bitmap from a previous page at another quarter of a device pixel.
const PHASES = '1790000000962';
async function seedPhases() {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async gid => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(gid)) return;
    const w = 800, h = 1150, c = new OffscreenCanvas(w, h), g = c.getContext('2d');
    g.fillStyle = '#ddd'; g.fillRect(0, 0, w, h);
    const bg = await c.convertToBlob();
    await api.meta.put({ galleryId: gid, title: { english: 'Engine X fractional pens' }, numPages: 60, translated: true });
    for (let k = 1; k <= 60; k++) {
      await api.pages.put(gid, k, bg);
      await api.derived.putStudy(gid, k, { bg, page: { w, h }, bubbles: Array.from({ length: 6 }, (_, j) => {
        const box = { x: 0.1 + Math.floor(k / 20) * (j + 1) * 0.001, y: 0.1 + j * 0.12, w: 0.75, h: 0.1 };
        return { box, region: box, tr: '안녕 가나다라마', src: '가나다 안녕하세요', style: { fontSize: 28, fg: [0, 0, 0] } };
      }) });
    }
  }, PHASES);
  await page.close();
}
for (const mode of ['single', 'double']) for (const view of ['translate', 'study']) {
  test(`${mode} ${view} draws the final lettering position on the first frame of a turn`, { skip: !chromePath() }, async t => {
    await seedPhases();
    const page = await reader(t, { gid: PHASES, view, extra: {
      'shiori:readerMode': JSON.stringify(mode), 'shiori:readerTranslateDisplay': '"text"',
      'shiori:readerStudyOriginal': '"text"', 'shiori:readerStudyDisplay': '"text"',
    } });
    for (const n of [26, 52, 28, 2]) {
      await page.evaluate(n => __rx.goTo(n), n);
      await until(page, n => __rx.drawn(n), n, { what: 'a complete turn' });
      await sleep(120);
    }
    await page.evaluate(() => { __rx.wordsAt(); __rx.dump(); });
    const { first, last, wrong, misses, unshaped } = await until(page, () => window.__rxWords && window.__rxDump && {
      ...__rxWords, wrong: __rxDump.wrongPhase, misses: __rxDump.missingFrames, unshaped: __rxDump.unshapedN,
    }, null, { what: 'lettering positions' });
    const end = new Map(last);
    const changed = first.filter(([k, [x, y]]) => Math.abs(x - end.get(k)[0]) > 0.01 || Math.abs(y - end.get(k)[1]) > 0.01);
    assert.ok(first.length && unshaped, 'exercised fallback type');
    assert.equal(misses, 0);
    assert.equal(wrong, 0, `${changed.length} words moved after first paint`);
    assert.deepEqual(changed, []);
  });
}

// (the owner, 2026-12-19: a narrow window (500 × 1235), the strip, study or translate: below the page read the screen
// was empty where the next page was, its picture held; and in single and double page the bar's marks scattered, a page
// loaded, one to three not. A page with text shows once its text is ready, and a word its face lacks is a bitmap: those
// were asked only for the pages within three of the page read (behind counting double), so a narrow window's lower
// rows (three to six pages on screen, landscape ones) and the pages held further off never had theirs; and a bitmap that
// found no room in the atlas was never asked again, its page on screen never drawn. Here every balloon's words hold
// characters the faces lack (Hangul), twelve balloons a page, a quarter of the pages have no text, and pages are landscape and portrait)
const RARE = '1790000000964', RARE3 = '1790000000963', NRARE = 30;
async function seedRare(gid = RARE, balloons = 12) {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ gid, n, n2 }) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(gid)) return;
    const png = async (colour, w, h) => { const c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, w, h); return c.convertToBlob({ type: 'image/png' }); };
    const sizes = [[800, 1150], [1600, 760]];
    await api.meta.put({ galleryId: gid, title: { english: 'Engine X words the faces lack fixture' }, numPages: n, translated: true });
    for (let k = 1; k <= n; k++) {
      const [w, h] = sizes[k % 3 ? 1 : 0];
      await api.pages.put(gid, k, await png(['#c84', '#8c4', '#48c'][k % 3], w, h));
      if (k % 4) await api.derived.putStudy(gid, k, { bg: await png('#ddd', w, h), page: { w, h }, bubbles: Array.from({ length: n2 }, (_, j) => ({ box: { x: 0.05, y: 0.02 + j * 0.08, w: 0.9, h: 0.07 }, region: { x: 0.04, y: 0.02 + j * 0.08, w: 0.92, h: 0.075 }, tr: `안녕${k}다${j}라 마바${k + j}사아 자${j}차카${k}타 파${k * j}하`, src: `가나다${k}라마${j}바사아자${k * 7 + j}차카타`, style: { fontSize: 22 + (j % 3) * 4, fg: [0, 0, 0] } })) });
    }
  }, { gid, n: NRARE, n2: balloons });
  await page.close();
}
for (const view of ['off', 'translate', 'study']) {
  test(`a narrow window (500 × 1240), the strip, ${view === 'off' ? 'text off' : view}, landscape and portrait pages with words the faces lack: no page on screen loses its picture once drawn, none let go on screen, and at rest every page on screen drawn, scrolled down and up`, { skip: !chromePath() }, async (t) => {
    await seedRare();
    // (the atlas small, as one full is: what finds no room asked again)
    const page = await reader(t, { gid: RARE, view, size: [500, 1240], extra: { 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"width"', 'shiori:readerSmoothScroll': 'false', 'shiori:readerTranslateDisplay': '"text"', 'shiori:readerStudyOriginal': '"text"', 'shiori:readerEngineXAtlas': '1024' } });
    assert.ok(await runsX(page), 'the experimental engine draws');
    await page.mouse.move(250, 600);
    const t0 = await page.evaluate(() => performance.now()), bad = [];
    const rested = async (what) => {
      let shows = [];
      for (let k = 0; k < 40; k++) { shows = await restShows(page); if (shows.length && shows.every((s) => s.pic)) return; await sleep(100); }
      bad.push(`${what}: a page on screen not drawn ${JSON.stringify(shows)}`);
    };
    await rested('opened');
    for (const [dy, n, what] of [[100, 30, 'down'], [-100, 30, 'up'], [400, 15, 'fast down'], [-400, 15, 'fast up']]) {
      for (let k = 0; k < n; k++) { await page.mouse.wheel({ deltaY: dy }); await sleep(Math.abs(dy) > 100 ? 20 : 80); }
      await rested(`at rest after ${what}`);
    }
    await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
    const d = await until(page, () => window.__rxDump, null, { what: 'the dump' });
    const frames = await frameLog(page, t0), lost = [];
    let prev = new Map();
    for (const rows of frames) { for (const [i, st] of rows) if (!st && prev.get(i)) lost.push(i); prev = new Map(rows.map((r) => [r[0], r[1]])); }
    // (a page let go while on screen: in the frame drawn before it was let go)
    const onAt = await page.evaluate(() => { const out = []; for (const buf of window.__rx.log) for (let k = 0; k < buf.length;) { const tt = buf[k], n = buf[k + 1]; k += 3; const rows = []; for (let j = 0; j < n; j++, k += 3) rows.push(buf[k]); out.push([tt, rows]); } return out; });
    const evictedOn = d.evictLog.filter((e) => { const f = onAt.filter((x) => x[0] <= e[1]).at(-1); return f && f[1].includes(e[0]); }).map((e) => e[0] + 1);
    const most = Math.max(...frames.map((r) => r.length));
    t.diagnostic(`${await page.evaluate(() => __rx.tier)}: ${frames.length} frames, at most ${most} pages on screen; lost ${lost.length}; let go on screen ${evictedOn.length}; atlas ${d.atlasSide}, ${d.glyphs} bitmaps, ${d.unshapedN} words not shaped, ${d.textEv.filter((e) => e[1] === 'shelf').length} shelves let go`);
    assert.ok(most >= 3, 'three pages or more on screen');
    assert.deepEqual(lost.slice(0, 8), [], `${lost.length} frames with a page on screen that lost its picture once drawn`);
    assert.deepEqual(evictedOn, [], 'pages let go while on screen');
    assert.equal(d.missingFrames, 0, 'no frame loses letters when the bitmap atlas fills');
    assert.equal(d.staleDrawn, 0, 'drawn glyphs point to live shelves at the correct texel positions');
    assert.deepEqual(bad, []);
  });
}
for (const mode of ['single', 'double']) {
  test(`${mode} page with words the faces lack, under the experimental engine: the pages loaded one run around the page read, from the page behind to the pages ahead asked for, after opening, reading on, the fastest turns, a zoom and a jump`, { skip: !chromePath() }, async (t) => {
    await seedRare(RARE3, 3);   // (three balloons a page: the pages asked for all fit the atlas)
    // (at rest the pages asked for and kept, the page or spread behind to three pages ahead in single page, two spreads
    // in double: each held and its text ready, the bar's marks one run over them all)
    const want = mode === 'single' ? [-1, 3] : [-2, 5];
    const span = (o) => [Math.max(want[0], 1 - o.cur), Math.min(want[1], NRARE - o.cur)];
    const whole = (o) => o.run.length && o.run[0] <= span(o)[0] && o.run[1] >= span(o)[1];
    const runs = async (view) => {
      const page = await reader(t, { gid: RARE3, view, extra: { 'shiori:readerMode': JSON.stringify(mode), 'shiori:readerTranslateDisplay': '"text"', 'shiori:readerStudyOriginal': '"text"' } });
      const run = () => page.evaluate(() => {
        const list = __rx.loaded ? __rx.loaded.split(',').map((x) => +x + 1) : [], has = new Set(list);
        let a = __rx.cur, b = __rx.cur;
        if (!has.has(a)) return { cur: __rx.cur, list, run: [] };
        while (has.has(a - 1)) a--;
        while (has.has(b + 1)) b++;
        return { cur: __rx.cur, list: list.sort((x, y) => x - y), run: [a - __rx.cur, b - __rx.cur] };
      });
      // (at rest: the run read once it is whole, at most 8 s after)
      const out = {}, rest = async (k) => {
        let o; for (let n = 0; n < 40; n++) { await sleep(200); o = await run(); if (whole(o)) break; }
        // (not whole: which pages have their picture held, and which their text read at the size drawn)
        if (!whole(o)) { await page.evaluate(() => { window.__rxDump = null; __rx.dump(); }); const d = await until(page, () => window.__rxDump, null, { what: 'the dump' }); o.held = d.tex.map((i) => i + 1).join(','); o.text = d.scenes.split(',').filter(Boolean).map((i) => +i + 1).sort((a, b) => a - b).join(','); }
        out[k] = o;
      };
      await sleep(1500); await rest('open');
      for (let k = 0; k < 4; k++) { await page.keyboard.press('ArrowRight'); await sleep(500); }
      await rest('reading');
      for (let k = 0; k < 12; k++) { await page.keyboard.press('ArrowRight'); await sleep(33); }
      await rest('fast');
      await page.keyboard.down('Control'); await page.keyboard.press('Equal'); await page.keyboard.up('Control');
      await rest('zoom');
      await page.evaluate(() => __rx.goTo(8)); await rest('jump');
      return out;
    };
    for (const view of ['off', 'translate', 'study']) {
      const on = await runs(view);
      for (const [k, o] of Object.entries(on)) {
        const [from, to] = span(o);
        t.diagnostic(`${view} ${k}: at ${o.cur}, the run ${o.run} (${o.list})${o.held ? `; pictures held ${o.held}; text held ${o.text}` : ''}`);
        assert.ok(whole(o), `${view}, ${k}: one run around page ${o.cur} from ${from} to +${to} (${o.list}; pictures held ${o.held}; text held ${o.text})`);
      }
    }
  });
}

// The advanced settings (plans/reader-engine-x.md §3b) in the reader's own settings, as in Settings → Reader:
// decode threads, the pages' GPU memory and their files' RAM; one chosen is kept and taken as the next gallery opens
test('the experimental engine\'s advanced settings in the reader\'s settings: a larger GPU budget chosen is taken as the next gallery opens', { skip: !chromePath() }, async (t) => {
  const page = await reader(t, { extra: { 'shiori-reader-pin': '1', 'shiori:readerEngineXMemory': '8' } });
  const auto = await page.evaluate(() => window.__rx.budget.textureBytes / 2 ** 20);
  await page.click('#readerSettingsBtn');
  await until(page, () => !!document.querySelector('[role="tab"][data-rs-tab="display"]'), null, { what: 'the dialog' });
  await page.$eval('[role="tab"][data-rs-tab="display"]', (el) => el.click());
  await until(page, () => !!document.getElementById('readerEngineXGpu') && !!document.getElementById('readerEngineXRam') && !!document.getElementById('readerEngineXThreads'), null, { what: 'the three settings' });
  await page.$eval('#readerEngineXGpu', (el) => el.scrollIntoView({ block: 'center' }));
  await page.click('#readerEngineXGpu');
  await until(page, () => document.querySelectorAll('[data-slot="select-list"][data-open] [role="option"]').length > 1, null, { what: 'its choices' });
  await sleep(400);   // (unrolled: a press as it opens is the opening press's)
  const choice = await page.evaluate(() => { const o = document.querySelectorAll('[data-slot="select-list"][data-open] [role="option"]')[1]; const r = o.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, mb: parseInt(o.textContent, 10) }; });
  await page.mouse.click(choice.x, choice.y);
  await until(page, () => /^\d+$/.test(localStorage.getItem('shiori:readerEngineXGpu') || ''), null, { what: 'kept' });
  assert.ok(choice.mb > auto, `a choice above Automatic's ${auto} MB (${choice.mb})`);
  await page.reload({ waitUntil: 'load' });
  await until(page, () => !!window.__rx, null, { what: 'the engine again' });
  assert.equal(await page.evaluate(() => window.__rx.budget.textureBytes / 2 ** 20), choice.mb);
  await page.evaluate(() => localStorage.removeItem('shiori:readerEngineXGpu'));
});

// D (the owner, 2026-12-15, on the views switched in place): a view switched to far into a gallery left the pages
// around without it (its text built from the gallery's start: where the pages were wasn't followed with no text on),
// and at rest each layer was taken again as it was placed for the pointer, some 300 a second, the text worker a
// thousand behind and drawing the view left for seconds. Every page loaded before the switch has the new view, its
// picture and its text, soon after; at rest, nearly no layer is taken again.
for (const mode of ['strip', 'single', 'double']) {
  test(`a view switched far into a gallery, ${mode === 'strip' ? 'the strip' : `${mode} page`}, under the experimental engine: the pages around have it, their text taken once`, { skip: !chromePath() }, async (t) => {
    await seedTextLong();
    const page = await reader(t, { gid: TXL, extra: { 'shiori:readerMode': JSON.stringify(mode), 'shiori:readerFitMode': mode === 'strip' ? '"off"' : '"height"', 'shiori:readerPageZoom': '0.5', 'shiori:readerSmoothScroll': 'false', 'shiori:readerTranslateDisplay': '"text"', 'shiori:readerEngineXMemory': '2' } });
    assert.ok(await runsX(page), 'the experimental engine draws');
    await page.evaluate(() => __rx.goTo(22));
    await until(page, () => __rx.cur >= 21 && __rx.drawn(__rx.cur), null, { what: 'page 22 drawn' });
    await sleep(1200);
    await page.keyboard.press('t');
    await until(page, () => { const r = window.__rx, have = new Set(r.textPlan.textured), on = r.drawnList(); return on.length > 0 && on.every((n) => have.has(n - 1)); }, null, { what: 'the pages on screen with their text', timeout: 4000 });
    await sleep(2500);
    // the page read, the one before it and the two after (the pages around, in every mode), with the translation's
    // picture and its text
    const after = await page.evaluate(() => ({ cur: __rx.cur, loaded: __rx.loaded ? __rx.loaded.split(',').map(Number) : [], textured: __rx.textPlan.textured }));
    const around = [-1, 0, 1, 2].map((d) => after.cur - 1 + d);
    const missing = around.filter((i) => !after.loaded.includes(i) || !after.textured.includes(i)).map((i) => i + 1);
    assert.deepEqual(missing, [], `the pages around page ${after.cur} with the translation and its text (loaded ${after.loaded.map((i) => i + 1)}, text ${after.textured.map((i) => i + 1)})`);
    const caps = await page.evaluate(async () => { const a = __rx.textPlan.reads; await new Promise((r) => setTimeout(r, 2000)); return __rx.textPlan.reads - a; });
    assert.ok(caps <= 6, `at rest, ${caps} layers taken again in 2 s`);
  });
}

// The speed bar (2026-12-17): with a page's text read only as it came, the main thread (a layer's layout and its read,
// some 10 ms a heavy page) held a fast turn to half text off's pages painted. At rest from the opening on, the text of
// the pages further on is read in background tasks, a few layers at a time, each layer's DOM let go once its text is
// in: soon every page of a 30-page gallery has its text, with no more layers kept than those around the one read.
for (const mode of ['strip', 'single', 'double']) {
  test(`a translation's text under the experimental engine, ${mode === 'strip' ? 'the strip' : `${mode} page`}: read ahead at rest from the opening, its layers let go`, { skip: !chromePath() }, async (t) => {
    await seedTextLong();
    const page = await reader(t, { gid: TXL, view: 'translate', extra: { 'shiori:readerMode': JSON.stringify(mode), 'shiori:readerFitMode': mode === 'strip' ? '"off"' : '"height"', 'shiori:readerPageZoom': '0.5', 'shiori:readerSmoothScroll': 'false', 'shiori:readerTranslateDisplay': '"text"' } });
    assert.ok(await runsX(page), 'the experimental engine draws');
    await until(page, (n) => window.__rx.textPlan.textured.length >= n, NTXL, { what: 'every page\'s text', timeout: 8000 });
    await sleep(500);
    const plan = await page.evaluate(() => ({ wraps: __rx.textPlan.wraps.length, idle: __rx.textPlan.idle.length }));
    assert.equal(plan.idle, 0, 'none still on its way');
    assert.ok(plan.wraps <= 8, `${plan.wraps} layers kept at rest`);
  });
}

// A line's words read a box a word, each glyph placed from the word's start by the face's own widths (text-scene.ts
// offsetsOf), where a box a letter was read: in a face that changes no letter by its neighbours (so drawn a glyph at
// a time), every glyph where the box a letter puts it, within a twentieth of a device px
test('a translation\'s text under the experimental engine: each glyph placed from its word\'s box where its own box puts it', { skip: !chromePath() }, async (t) => {
  await seedTextLong();
  const page = await reader(t, { gid: TXL, view: 'translate', extra: { 'shiori:readerTranslateDisplay': '"text"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  await until(page, () => window.__rx.textPlan.textured.includes(0), null, { what: 'page 1\'s text' });
  await page.addStyleTag({ content: '.study-text, .study-text * { font-family: Georgia, serif !important }' });
  await sleep(600);
  const r = await page.evaluate(() => {
    const a = __rx.scene(1, false), l = __rx.scene(1, true), W = document.querySelector('.rx-layers .page-wrap').getBoundingClientRect().width;
    let worst = 0;
    for (let o = 0; o < a.g.length; o += 15) worst = Math.max(worst, Math.abs(a.g[o + 1] - l.g[o + 1]) * W * devicePixelRatio, Math.abs(a.g[o + 2] - l.g[o + 2]) * W * devicePixelRatio);
    return { n: a.g.length / 15, same: a.g.length === l.g.length && a.keys.join() === l.keys.join(), worst, words: a.keys.filter((k) => [...k.slice(k.indexOf('\u0001') + 1)].length > 1).length };
  });
  assert.ok(r.n >= 5 && r.same, `the same glyphs both ways (${r.n})`);
  assert.equal(r.words, 0, 'drawn a glyph at a time');
  assert.ok(r.worst < 0.05, `each glyph within ${r.worst.toFixed(3)} device px of its own box's place`);
});

// (study mode's clean pictures large, slow to decode as a large page's are: 24 MP, in noise)
const TXB = '1790000000978', NTXB = 4;
async function seedTextBig() {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ gid, n }) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(gid)) return;
    const png = async (w, h, colour, noise) => {
      const c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, w, h);
      if (noise) { const d = g.getImageData(0, 0, w, h); for (let p = 0; p < d.data.length; p += 4) d.data[p + 1] = 160 + ((p * 2654435761) >>> 28); g.putImageData(d, 0, 0); }
      return c.convertToBlob({ type: 'image/png' });
    };
    const pg = await png(800, 1150, '#c84'), bg = await png(4080, 5865, '#4a4', true);
    await api.meta.put({ galleryId: gid, title: { english: 'Engine X large clean pictures fixture' }, numPages: n, translated: true });
    for (let k = 1; k <= n; k++) {
      await api.pages.put(gid, k, pg);
      await api.derived.putStudy(gid, k, { bg, page: { w: 800, h: 1150 }, bubbles: [{ box: { x: 0.2, y: 0.2, w: 0.6, h: 0.1 }, region: { x: 0.15, y: 0.15, w: 0.7, h: 0.2 }, tr: `Hello ${k}`, src: 'やあ', style: { fontSize: 40, fg: [0, 0, 0] } }] });
    }
  }, { gid: TXB, n: NTXB });
  await page.close();
}
for (const view of ['study', 'translate']) {
  test(`Engine X prepares ${view} text while the clean page is still being read`, { skip: !chromePath() }, async t => {
    const page = await reader(t, { gid: ST, view, extra: {
      'shiori:readerStudyOriginal': '"text"', 'shiori:readerStudyDisplay': '"text"', 'shiori:readerTranslateDisplay': '"text"',
    }, beforeOpen: () => {
      const gate = new Promise(resolve => { window.releasePage = resolve; });
      window.heldReads = 0;
      import('/app/js/api.js').then(({ pages }) => {
        const get = pages.forDecoder;
        pages.forDecoder = async (...args) => {
          if (args[1] === 3 && args[3].includes('studyBg')) { window.heldReads++; await gate; }
          return get(...args);
        };
      });
    } });
    await until(page, () => window.heldReads && __rx.drawn(2), null, { what: 'a pending background for the next page' });
    await until(page, () => __rx.textPlan.textured.includes(2), null, { what: 'page 3 lettering before its picture' });
    assert.equal(await page.evaluate(() => __rx.loaded.split(',').includes('2')), false);
    await page.evaluate(() => { window.releasePage(); __rx.goTo(3); });
    await until(page, () => __rx.drawn(3), null, { what: 'page 3 with its lettering' });
    assert.equal(await page.evaluate(() => window.heldReads), 1);
    const [r, g] = await middle(page);
    assert.ok(r < 100 && g > 140, 'the clean green page is behind the lettering');
  });
}

test('opening directly in study mode uses the clean page once, including on the first frame with text', { skip: !chromePath() }, async (t) => {
  await seedTextBig();
  const page = await reader(t, { gid: TXB, view: 'study', extra: { 'shiori:readerStudyOriginal': '"text"', 'shiori:readerStudyDisplay': '"text"' } });
  await until(page, () => __rx.drawn(2) && window.__shownWraps().some(w => w.querySelector('.study-text.src')), null, { what: 'first study page with its text' });
  const [rgb] = await colourAt(page, [[640, 610]]);
  assert.ok(rgb[0] < 100 && rgb[1] > 140, `the clean green page behind the text, got ${rgb}`);
  assert.equal(await page.$$eval('.rx-layers .study-page-bg', a => a.length), 0, 'no duplicate full-page backgrounds in the interaction layer');
});

// D (the owner, 2026-12-15): switching study mode on and off flickered, the original page and the study text shown
// at once for a moment. Each frame across study on, off, on and the translation on and off is either view whole:
// the page's original (orange) with no text, or its clean picture (green) with its text; never one with the other,
// nor a page blank. (The study layer's clean picture made slow to come in, as a large one is: taken before it was in,
// the layer's text showed over the original.)
test('views switched in place under the experimental engine: no frame shows one view\'s picture with another\'s text, nor a blank page', { skip: !chromePath() }, async (t) => {
  await seedTextBig();
  const page = await reader(t, { gid: TXB, extra: { 'shiori:readerTranslateDisplay': '"text"', 'shiori:readerStudyOriginal': '"text"', 'shiori:readerStudyDisplay': '"text"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  await until(page, () => __rx.drawn(__rx.cur), null, { what: 'the page drawn' });
  const cdp = await page.createCDPSession();
  const frames = [];
  cdp.on('Page.screencastFrame', async (e) => { frames.push(e.data); try { await cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }); } catch {} });
  const box = await page.evaluate(() => __rx.box(__rx.cur));
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 640, maxHeight: 450 });
  for (const key of ['b', 'b', 'b', 't', 't']) { await page.keyboard.press(key); await sleep(1500); }
  await cdp.send('Page.stopScreencast'); await cdp.detach();
  // each frame: the page's colour (below its balloon) and whether its balloon shows text (dark pixels in it)
  const seen = await page.evaluate(async ({ frames, box }) => {
    const out = [];
    for (const b64 of frames) {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const k = bmp.width / innerWidth, o = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
      o.drawImage(bmp, 0, 0);
      const at = (fx, fy) => [...o.getImageData(Math.round((box.x + box.w * fx) * k), Math.round((box.y + box.h * fy) * k), 1, 1).data.slice(0, 3)];
      const [r, g, bl] = at(0.5, 0.7), colour = r > 150 && g > 100 && g < 170 && bl < 110 ? 'original' : g > 140 && r < 110 && bl < 110 ? 'clean' : `other ${r},${g},${bl}`;
      const bx = Math.round((box.x + box.w * 0.22) * k), by = Math.round((box.y + box.h * 0.2) * k), bw = Math.round(box.w * 0.56 * k), bh = Math.round(box.h * 0.1 * k);
      const d = o.getImageData(bx, by, bw, bh).data; let dark = 0;
      for (let p = 0; p < d.length; p += 4) if (d[p] < 70 && d[p + 1] < 70 && d[p + 2] < 70) dark++;
      out.push(`${colour}${dark > 6 ? '+text' : ''}`);
    }
    return out;
  }, { frames, box });
  const bad = seen.filter((s) => s !== 'original' && s !== 'clean+text');
  assert.ok(seen.includes('original') && seen.includes('clean+text'), `both views seen (${[...new Set(seen)]})`);
  assert.deepEqual(bad, [], `${seen.length} frames, each one view whole`);
  assert.equal(await page.evaluate(async () => { __rx.dump(); await new Promise((r) => setTimeout(r, 200)); return window.__rxDump.mixed; }), 0, 'no frame drawn with one view\'s picture and another\'s text');
});

// Text throughput (round 8): a zoom step with text on was a 230-280 ms task. Every text layer built was sized again at
// once (each draws its texts' outlines again as it is) and a dozen were built in one frame (a call's limit, called
// several times a frame). Now at most one layer is built and one sized again in each frame, the pages shown first.
test('a zoom step with a translation\'s text on, under the experimental engine: text layers built a frame as their measured cost fits (6 ms, one at least) and one sized again', { skip: !chromePath() }, async (t) => {
  await seedTextLong();
  const page = await reader(t, { gid: TXL, view: 'translate', extra: { 'shiori:readerTranslateDisplay': '"text"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  await until(page, () => __rx.textPlan.wraps.length >= 3, null, { what: 'the layers near built' });
  await sleep(1500);
  await page.mouse.move(640, 450);
  await page.evaluate(() => {
    const w = globalThis, c = document.querySelector('.rx-layers');
    w.__per = []; let added = 0, sized = 0;
    new MutationObserver((list) => { for (const r of list) { if (r.type === 'childList') added += [...r.addedNodes].filter((n) => n.classList?.contains('page-wrap')).length; else if (r.target.parentElement === c && r.oldValue && !r.oldValue.includes(r.target.style.width)) sized++; } }).observe(c, { childList: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true, subtree: true });
    const tick = () => { w.__per.push([added, sized, globalThis.__rx.textPlan.buildMs]); added = 0; sized = 0; if (w.__per.length < 90) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  for (const key of ['Minus', 'Minus', 'Equal']) { await page.keyboard.down('Control'); await page.keyboard.press(key); await page.keyboard.up('Control'); await sleep(450); }
  const per = await page.evaluate(() => globalThis.__per);
  assert.ok(per.some(([, s]) => s > 0), 'layers sized again');
  // (layers.ts: as many built a frame as fit in 6 ms by their measured cost, at least one; the cost read before and after)
  assert.deepEqual(per.filter(([a, s, ms], k) => a > Math.max(1, Math.floor(6 / Math.min(ms, per[k - 1]?.[2] ?? ms))) || s > 1), [], 'layers built within the budget of their frame, and at most one sized again a frame');
});

// Text kept (2026-12-17): a page's text is its glyphs' places (a few KB) and the glyphs, each once, in one atlas the
// GPU holds; a page left and come back to draws its text again from them, as it was (WebGPU and WebGL2).
for (const backend of ['webgpu', 'webgl2']) {
  test(`a translation's text drawn by the GPU, ${backend}: a page left and come back to looks the same`, { skip: !chromePath() }, async (t) => {
    await seedTextLong();
    const page = await reader(t, { gid: TXL, extra: { 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '0.5', 'shiori:readerSmoothScroll': 'false', 'shiori:readerView': '"translate"', 'shiori:readerTranslateDisplay': '"text"', 'shiori:readerEngineXMemory': '8', 'shiori:readerEngineXBackend': JSON.stringify(backend) } });
    assert.ok(await runsX(page), 'the experimental engine draws');
    const shot = () => page.screenshot({ encoding: 'base64', captureBeyondViewport: false });
    await page.evaluate(() => __rx.goTo(10));
    await until(page, () => __rx.drawn(10) && __rx.textPlan.textured.includes(9), null, { what: 'page 10 with its text' });
    await sleep(1500);
    const a = await shot();
    await page.evaluate(() => __rx.goTo(16));
    await until(page, () => __rx.drawn(16), null, { what: 'page 16' });
    await sleep(1500);
    await page.evaluate(() => __rx.goTo(10));
    await until(page, () => __rx.drawn(10), null, { what: 'page 10 again' });
    await sleep(1500);
    const b = await shot();
    const diff = await page.evaluate(async (a, b) => {
      const px = async (s) => { const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob()); const o = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); o.drawImage(bmp, 0, 0); return o.getImageData(0, 0, bmp.width, bmp.height).data; };
      const x = await px(a), y = await px(b);
      // (the text: dark pixels across the page's green, row by row between its first and last green pixel)
      const W = 1280, green = (d, p) => d[p + 1] > 140 && d[p] < 110;
      const dark = (d) => {
        let n = 0;
        for (let r = 0; r < d.length / 4 / W; r++) {
          let a = -1, b = -1;
          for (let c = 0; c < W; c++) if (green(d, (r * W + c) * 4)) { if (a < 0) a = c; b = c; }
          for (let c = a + 1; a >= 0 && c < b; c++) { const p = (r * W + c) * 4; if (d[p] + d[p + 1] + d[p + 2] < 150) n++; }
        }
        return n;
      };
      let off = 0;
      for (let p = 0; p < x.length; p += 4) if (Math.abs(x[p] - y[p]) > 40 || Math.abs(x[p + 1] - y[p + 1]) > 40 || Math.abs(x[p + 2] - y[p + 2]) > 40) off++;
      return { off, darkA: dark(x), darkB: dark(y), n: x.length / 4 };
    }, a, b);
    t.diagnostic(JSON.stringify(diff));
    assert.ok(diff.darkA > 200, `its text drawn at first (${diff.darkA} dark pixels)`);
    assert.ok(diff.darkB > diff.darkA * 0.8 && diff.off < diff.n * 0.003, `back on screen as it was: ${diff.off} pixels apart, text ${diff.darkB} dark pixels against ${diff.darkA}`);
  });
}

// GPU text (the owner, 2026-12-17: in translate and study, zooming or scrolling showed the text twice, a sharp copy over
// a smeared one, and flickered). The text is drawn by the GPU with its page, from the glyphs' places read off its
// layer: where the reader's own engine draws it (its ink within half a pixel of the same place in its layout, at
// three sizes), and in every frame while zoomed and scrolled, each line of text once, at its size.
const inkAt = async (page, clip) => {
  const b64 = await page.screenshot({ encoding: 'base64', captureBeyondViewport: false });   // (the window, cut here: a clip is the document's)
  return page.evaluate(async (b64, c) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const o = new OffscreenCanvas(c.width, c.height).getContext('2d'); o.drawImage(bmp, -c.x, -c.y);
    const d = o.getImageData(0, 0, c.width, c.height).data;
    let m = 0, mx = 0, my = 0;   // (darkness over the page's green, the text's white outline left out)
    for (let p = 0; p < d.length; p += 4) { const w = Math.max(0, 150 - d[p + 1]); if (!w || d[p] > 150) continue; const i = p / 4; m += w; mx += w * (i % c.width); my += w * Math.floor(i / c.width); }
    return { m, x: mx / m, y: my / m };
  }, b64, clip);
};
test('a translation\'s text under the experimental engine is drawn where the reader\'s own engine draws it, at three sizes', { skip: !chromePath() }, async (t) => {
  await seedTextLong();
  const at = {};
  for (const x of [false, true]) {
    for (const zoom of [0.5, 0.8, 1.1]) {
      const page = await reader(t, { gid: TXL, view: 'translate', extra: { 'shiori:readerEngineX': String(x), 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': String(zoom), 'shiori:readerSmoothScroll': 'false', 'shiori:readerTranslateDisplay': '"text"' } });
      assert.equal(await runsX(page), x);
      await page.mouse.move(5, 450);
      const sel = x ? '.rx-layers > .page-wrap:not(.rx-unplaced) .study-text' : '.page-wrap .study-text';
      // (page 2's balloon, wholly in the window; its text's box in its layout, as each engine lays it out)
      const box = await until(page, (sel) => {
        for (const el of document.querySelectorAll(sel)) { const r = el.getBoundingClientRect(); if (/Hello 2$/.test(el.textContent.trim()) && r.width > 20 && r.height > 10 && r.top > 60 && r.bottom < innerHeight - 20) return { x: r.left, y: r.top, w: r.width, h: r.height }; }
        return null;
      }, sel, { what: 'a balloon\'s text' });
      await sleep(1200);
      const clip = { x: Math.floor(box.x) - 12, y: Math.floor(box.y) - 12, width: Math.ceil(box.w) + 24, height: Math.ceil(box.h) + 24 };
      const ink = await inkAt(page, clip);
      assert.ok(ink.m > 2000, `text drawn (${x ? 'X' : 'own'}, ${zoom}: ${ink.m})`);
      at[`${x}:${zoom}`] = { dx: clip.x + ink.x - box.x, dy: clip.y + ink.y - box.y, m: ink.m };
    }
  }
  for (const zoom of [0.5, 0.8, 1.1]) {
    const a = at[`false:${zoom}`], b = at[`true:${zoom}`];
    t.diagnostic(`zoom ${zoom}: ink off by ${(b.dx - a.dx).toFixed(2)}, ${(b.dy - a.dy).toFixed(2)} px, ink ${(b.m / a.m).toFixed(3)}×`);
    assert.ok(Math.abs(b.dx - a.dx) <= 0.5 && Math.abs(b.dy - a.dy) <= 0.5, `zoom ${zoom}: the text within half a pixel of the reader's own (${(b.dx - a.dx).toFixed(2)}, ${(b.dy - a.dy).toFixed(2)})`);
    assert.ok(Math.abs(b.m / a.m - 1) < 0.15, `zoom ${zoom}: as much ink (${(b.m / a.m).toFixed(3)}×)`);
  }
});

test('a translation\'s text under the experimental engine, zoomed and scrolled fast: every frame shows each line once, at its size', { skip: !chromePath() }, async (t) => {
  await seedTextLong();
  const page = await reader(t, { gid: TXL, view: 'translate', extra: { 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '0.5', 'shiori:readerSmoothScroll': 'false', 'shiori:readerTranslateDisplay': '"text"' } });
  assert.ok(await runsX(page), 'the experimental engine draws');
  await until(page, () => __rx.textPlan.textured.length >= 3, null, { what: 'the text of the pages shown' });
  await sleep(1000);
  const cdp = await page.createCDPSession(), frames = [];
  cdp.on('Page.screencastFrame', async (e) => { frames.push(e.data); try { await cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }); } catch {} });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 1280, maxHeight: 900 });
  await page.mouse.move(640, 450);
  for (const key of ['Equal', 'Equal', 'Minus', 'Minus']) { await page.keyboard.down('Control'); await page.keyboard.press(key); await page.keyboard.up('Control'); await sleep(250); }
  for (let k = 0; k < 16; k++) { await page.mouse.wheel({ deltaY: k < 8 ? 900 : -900 }); await sleep(30); }
  await sleep(800);
  await cdp.send('Page.stopScreencast'); await cdp.detach();
  // each frame: each line of text (dark rows across the page's green), its width and height for the page's width
  const lines = await page.evaluate(async (frames) => {
    const out = [];
    for (const b64 of frames) {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const W = bmp.width, H = bmp.height, o = new OffscreenCanvas(W, H).getContext('2d'); o.drawImage(bmp, 0, 0);
      const d = o.getImageData(0, 0, W, H).data, row = [], green = [];
      let gl = W, gr = -1;
      for (let y = 0; y < H; y++) {
        let a = -1, b = -1, l = -1, r = -1;
        for (let x = 0; x < W; x++) { const p = (y * W + x) * 4; if (d[p + 1] > 140 && d[p] < 110 && d[p + 2] < 110) { if (l < 0) l = x; r = x; } }
        if (l >= 0) { gl = Math.min(gl, l); gr = Math.max(gr, r); }
        green.push(l >= 0);
        for (let x = l + 1; l >= 0 && x < r; x++) { const p = (y * W + x) * 4; if (d[p] + d[p + 1] + d[p + 2] < 150) { if (a < 0) a = x; b = x; } }   // (on the page only)
        row.push(a < 0 ? null : [a, b]);
      }
      const pw = gr - gl + 1, found = [];
      for (let y = 0; y < H;) {
        if (!row[y]) { y++; continue; }
        const y0 = y; let l = W, r = 0;
        while (y < H && row[y]) { l = Math.min(l, row[y][0]); r = Math.max(r, row[y][1]); y++; }
        if (green[y0 - 1] && green[y] && pw > 100) found.push([(r - l + 1) / pw, (y - y0) / pw]);   // (a line cut by the window's edge left out)
      }
      out.push(found);
    }
    return out;
  }, frames);
  const all = lines.flat();
  assert.ok(lines.length > 30 && all.length > 30, `${lines.length} frames, ${all.length} lines of text`);
  // (each line: "Hello N", one or two digits: its width for the page's width one of two, its height one)
  const hs = all.map((l) => l[1]).sort((a, b) => a - b), h = hs[hs.length >> 1];
  const bad = all.filter(([w, hh]) => Math.abs(hh - h) > h * 0.12 + 2 / 640 || w > 0.6);
  t.diagnostic(`${lines.length} frames, ${all.length} lines, height ${(h * 100).toFixed(2)}% of the page's width`);
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} lines doubled or stretched`);
});

// Study mode's pictures and cards drawn by the GPU with the page (2026-12-17): a balloon revealed shows its patch of
// the clean page under its text, and a balloon of a page with no clean page its text on a card (white, its ring and
// shadow) over the original; the layer's own pictures and cards unseen. WebGPU, WebGL2 and the 2D canvas.
// The hovered shape crosses the middle of the revealed lettering. Its dashes must
// change the surrounding pixels while leaving solid ink in front of them.
for (const backend of ['webgpu', 'webgl2', 'none']) test(`hover outline stays behind lettering on ${backend}`, { skip: !chromePath() }, async (t) => {
  const gid = '1790000000960';
  const seed = await openPage(browser, origin);
  await seed.goto(`${origin}/tasks`);
  await seed.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(gid)) return;
    const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
    g.fillStyle = '#eee'; g.fillRect(0, 0, 800, 1150);
    const bg = await c.convertToBlob({ type: 'image/png' });
    await api.meta.put({ galleryId: gid, numPages: 2, translated: true, title: { english: 'Hover' } });
    for (const n of [1, 2]) {
      await api.pages.put(gid, n, bg);
      await api.derived.putStudy(gid, n, { bg, page: { w: 800, h: 1150 }, bubbles: [{
        tr: 'MMMMMMM', src: 'X', region: { x: 0.1, y: 0.3, w: 0.8, h: 0.4 }, box: { x: 0.1, y: 0.4, w: 0.8, h: 0.2 },
        shape: [[0.1, 0.3], [0.9, 0.3], [0.9, 0.5], [0.1, 0.5]], style: { fontSize: 90, fg: [0, 0, 0] },
      }] });
    }
  }, gid);
  await seed.close();
  const page = await reader(t, { gid, view: 'study', extra: { 'shiori:readerEngineXBackend': JSON.stringify(backend), 'shiori:readerStudyDisplay': '"text"' } });
  assert.match(await page.evaluate(() => __rx.tier), new RegExp(backend === 'none' ? 'canvas2d' : backend));
  const box = await until(page, () => {
    const r = window.__shownWraps()[0]?.querySelector('.bubble-shape')?.getBoundingClientRect();
    return r?.width && { x: Math.floor(r.x + r.width * .5), y: Math.floor(r.y + r.height * .5) };
  }, null, { what: 'visible shape' });
  await page.mouse.click(box.x, box.y - 50);
  await page.mouse.move(20, 420);
  await until(page, () => !!document.querySelector('.bubble-box.revealed'), null, { what: 'revealed' });
  const pixels = async () => {
    await sleep(400);
    const clip = { x: box.x - 200, y: box.y - 5, width: 400, height: 10 };
    const data = await page.screenshot({ clip, encoding: 'base64', captureBeyondViewport: false });
    return page.evaluate(async (data) => {
      const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const ctx = new OffscreenCanvas(400, 10).getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      return Array.from(ctx.getImageData(0, 0, 400, 10).data.filter((_, i) => i % 4 === 1));
    }, data);
  };
  const before = await pixels();
  await page.mouse.move(box.x, box.y - 50);
  const after = await pixels();
  assert.ok(before.filter(v => v < 20).length > 100, 'the outline crosses ink');
  assert.ok(before.filter((v, i) => v > 200 && after[i] < 190).length > 50, 'dashes visible');
  assert.equal(before.filter((v, i) => v < 20 && after[i] > 35).length, 0, 'no dash covers a letter');
});

const STC = '1790000000979';
async function seedNoBg() {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(gid)) return;
    const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = '#c84'; g.fillRect(0, 0, 800, 1150);
    const pg = await c.convertToBlob({ type: 'image/png' });
    await api.meta.put({ galleryId: gid, title: { english: 'Engine X cards fixture' }, numPages: 3, translated: true });
    for (let k = 1; k <= 3; k++) {
      await api.pages.put(gid, k, pg);
      await api.derived.putStudy(gid, k, { page: { w: 800, h: 1150 }, bubbles: [{ box: { x: 0.2, y: 0.2, w: 0.6, h: 0.1 }, region: { x: 0.15, y: 0.15, w: 0.7, h: 0.2 }, tr: `Hello ${k}`, src: 'やあ', style: { fontSize: 40, fg: [0, 0, 0] } }] });
    }
  }, STC);
  await page.close();
}
const colourAt = async (page, pts) => {
  const b64 = await page.screenshot({ encoding: 'base64', captureBeyondViewport: false });
  return page.evaluate(async (b64, pts) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const o = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); o.drawImage(bmp, 0, 0);
    return pts.map(([x, y]) => [...o.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)]);
  }, b64, pts);
};
for (const backend of ['webgpu', 'webgl2', 'none']) {
  test(`study mode under the experimental engine, ${backend === 'none' ? 'no GPU' : backend}: a balloon revealed shows its patch of the clean page and its text; with no clean page, its text on a card`, { skip: !chromePath() }, async (t) => {
    await seedNoBg();
    for (const [gid, card] of [[ST, false], [STC, true]]) {
      // (study's own settings at their defaults: another test's stay in the browser)
      const page = await reader(t, { gid, view: 'study', extra: { 'shiori:readerEngineXBackend': JSON.stringify(backend), 'shiori:readerStudyOriginal': '"image"', 'shiori:readerStudyDisplay': '"hardcoded_images"' } });
      assert.ok(await runsX(page), 'the experimental engine draws');
      await until(page, () => window.__shownWraps().some((w) => w.querySelector('.bubble-box')), null, { what: 'a balloon' });
      const box = await page.evaluate(() => __rx.box(__rx.cur));
      const at = (fx, fy) => [box.x + box.w * fx, box.y + box.h * fy];
      // (the region's corner, inside the patch (or the card: a card is the text's box, here the region), away from the
      // text; the page below the region; the card's middle row, left of the text; left of the region, outside both)
      const pts = [at(0.16, 0.16), at(0.5, 0.6), at(0.17, 0.25), at(0.1, 0.25)];
      const before = await colourAt(page, pts);
      await (await page.evaluateHandle(() => window.__shownWraps().map((w) => w.querySelector('.bubble-box')).find(Boolean))).click();
      await until(page, () => !!document.querySelector('.page-wrap .bubble-box.revealed'), null, { what: 'revealed' });
      await page.mouse.move(5, 450);
      // (its picture read and drawn: within a few frames, at most a few seconds on a busy machine)
      const t0 = Date.now(); let after;
      do { await sleep(200); after = await colourAt(page, pts); } while (Date.now() - t0 < 6000 && !(card ? after[0][0] > 235 : after[0][1] > 150));
      t.diagnostic(`shown after ${Date.now() - t0} ms`);
      const dark = await inkAt(page, { x: Math.floor(box.x + box.w * 0.2), y: Math.floor(box.y + box.h * 0.2), width: Math.floor(box.w * 0.6), height: Math.floor(box.h * 0.1) });
      t.diagnostic(`${card ? 'card' : 'patch'}: before ${JSON.stringify(before)} after ${JSON.stringify(after)} ink ${Math.round(dark.m)}`);
      const orange = (c) => c[0] > 180 && c[1] > 110 && c[1] < 150 && c[2] < 90, green = (c) => c[1] > 150 && c[0] < 90 && c[2] < 90;
      assert.ok(orange(before[0]) && orange(before[1]), `the original before (${JSON.stringify(before)})`);
      assert.ok(orange(after[1]), `the page below the balloon still its original (${after[1]})`);
      if (!card) assert.ok(green(after[0]), `the patch of the clean page in the balloon's region (${after[0]})`);
      else {
        assert.ok(after[0].every((v) => v > 235) && after[2].every((v) => v > 235), `the card's white (${after[0]}, ${after[2]})`);
        assert.ok(orange(after[3]), `outside the card, the original (${after[3]})`);
      }
      // (text drawn over the patch or the card: dark, as the GPU draws it; the card's ink over white counted as dark too)
      assert.ok(dark.m > 1500, `its text drawn (${Math.round(dark.m)})`);
    }
  });
}

test('a page whose file can\'t be decoded under the experimental engine: read again once, then left, the pages around shown', { skip: !chromePath() }, async (t) => {
  const BAD = '1790000000966';
  {
    const page = await openPage(browser, origin);
    await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
    await page.evaluate(async (BAD) => {
      const api = await import('/app/js/api.js');
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
      g.fillStyle = '#c84'; g.fillRect(0, 0, 800, 1150);
      const good = await c.convertToBlob({ type: 'image/png' });
      // (its header whole, its picture cut off: its size read, its decode failing)
      const cut = new Blob([await good.slice(0, 120).arrayBuffer()], { type: 'image/png' });
      await api.meta.put({ galleryId: BAD, title: { english: 'Engine X bad file fixture' }, numPages: 4 });
      for (let n = 1; n <= 4; n++) await api.pages.put(BAD, n, n === 2 ? cut : good);
    }, BAD);
  }
  const page = await reader(t, { gid: BAD });
  assert.equal(await runsX(page), true);
  await sleep(2500);
  await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
  const fails = await until(page, () => window.__rxDump && window.__rxDump.textEv.filter((e) => e[1] === 'decodeFail' && e[2] === 1).length, null, { what: 'the dump' });
  // (kept and decoded again every frame, it failed some 150 times in these 2.5 s, a decode thread taken each time)
  assert.ok(fails >= 1 && fails <= 2, `its decode tried at most twice (${fails})`);
  await page.keyboard.press('ArrowRight');
  await sleep(800);
  assert.deepEqual(await middle(page), [204, 136, 68], 'the next page shown');
});

const WORDS = '1790000000967', NW = 40;
async function seedWords() {
  {
    const page = await openPage(browser, origin);
    await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
    await page.evaluate(async ({ WORDS, NW }) => {
      const api = await import('/app/js/api.js');
      if (await api.meta.get(WORDS)) return;
      const png = async (colour) => { const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, 800, 1150); return c.convertToBlob({ type: 'image/png' }); };
      const pg = await png('#c84'), bg = await png('#4a4');
      await api.meta.put({ galleryId: WORDS, title: { english: 'Engine X many glyphs fixture' }, numPages: NW, translated: true });
      for (let k = 1; k <= NW; k++) {
        await api.pages.put(WORDS, k, pg);
        // (each page its own 24 characters: a field each, some 960 in all, as a translation's words in a lettered face;
        // a word each: in a face whose bytes aren't had, a word of 12 was one field of some 2160 px at zoom 2, wider than
        // the full atlas test's atlas)
        const tr = [0, 1].map((l) => Array.from({ length: 12 }, (_, j) => String.fromCodePoint(0x4e00 + (k * 24 + l * 12 + j) * 7)).join(' ')).join(' ');
        await api.derived.putStudy(WORDS, k, { bg, page: { w: 800, h: 1150 }, bubbles: [{ box: { x: 0.05, y: 0.1, w: 0.9, h: 0.2 }, region: { x: 0.05, y: 0.1, w: 0.9, h: 0.2 }, tr, src: 'やあ', style: { fontSize: 56, fg: [0, 0, 0] } }] });
      }
    }, { WORDS, NW });
  }
}
test('a translation\'s text of many different glyphs under the experimental engine: the pages on screen get their text, fields asked only for the pages near', { skip: !chromePath() }, async (t) => {
  await seedWords();
  const page = await reader(t, { gid: WORDS, view: 'translate', extra: { 'shiori:readerEngineXMemory': '2', 'shiori:readerMode': '"strip"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '1', 'shiori:readerTranslateDisplay': '"text"' } });
  assert.equal(await runsX(page), true);
  await sleep(4000);   // (the text of the pages ahead read meanwhile, from the opening)
  await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
  const d = await until(page, () => window.__rxDump && { shows: window.__rxDump.shows, n: window.__rxDump.glyphWork.n, evictions: window.__rxDump.evictions, atlas: window.__rxDump.atlasMB, reads: __rx.textPlan.reads }, null, { what: 'the dump' });
  t.diagnostic(JSON.stringify(d));
  assert.ok(d.shows.length && d.shows.every(([, shows, tex, text]) => shows && tex && text), `the pages on screen shown with their text (${JSON.stringify(d.shows)})`);
  // (asked for every page whose text was read, the fields filled the atlas over and over: thousands drawn, the pages on
  // screen never whole)
  // (at rest the pages asked for count as near: some ten in the strip, 2026-12-19)
  assert.ok(d.n <= 12 * 24 && d.evictions === 0, `fields drawn for the pages near only (${d.n} drawn, ${d.evictions} let go)`);
});

// A full atlas (the fields large, zoomed in): the pages near the screen kept theirs as firmly as the pages on screen,
// so a page on screen's letters not yet had (the owner's B, G, P and Y, 2026-12-18) found no room, were drawn without
// and never asked for again at rest; in single page the page turned to, not yet drawn, could let none go and never
// showed. A test's atlas of 1024 (shiori:readerEngineXAtlas) fills as the owner's 4096 did at their sizes
test('a full glyph atlas under the experimental engine: every page turned to shows, with every glyph of its text', { skip: !chromePath() }, async (t) => {
  await seedWords();
  const page = await reader(t, { gid: WORDS, view: 'translate', extra: { 'shiori:readerEngineXAtlas': '4096', 'shiori:readerMode': '"single"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '2', 'shiori:readerTranslateDisplay': '"text"' } });
  assert.equal(await runsX(page), true);
  await sleep(2500);
  for (let k = 0; k < 6; k++) {
    for (let j = 0; j < 2; j++) { await page.keyboard.press('ArrowRight'); await sleep(200); }
    await sleep(1500);
    await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
    const d = await until(page, () => window.__rxDump && { cur: __rx.cur, drawn: __rx.drawnList(), lacks: window.__rxDump.lacks, shows: window.__rxDump.shows, evictions: window.__rxDump.evictions, atlasMB: window.__rxDump.atlasMB, glyphs: window.__rxDump.glyphs, side: window.__rxDump.atlasSide, grows: window.__rxDump.atlasGrows, swaps: window.__rxDump.swaps, ev: window.__rxDump.textEv.filter((e) => e[1] !== 'blank').slice(-6) }, null, { what: 'the dump' });
    t.diagnostic(JSON.stringify(d));
    assert.ok(d.drawn.includes(d.cur), `page ${d.cur} shown (drawn ${d.drawn})`);
    assert.deepEqual(d.lacks, [], `page ${d.cur}: every glyph drawn (${JSON.stringify(d.lacks.slice(0, 4))})`);
  }
});

// The atlas grows before it lets anything go (the coordinator, 2026-12-18: each field let go swapped a page's small text
// from its bitmaps to its curves and back as the page came near again, a change of weight in motion; 1564 shelves let
// go on the owner-shaped fixture, double page at zoom 2, in an atlas of 2048). The atlas as it starts (2048), the
// fields large (zoomed in, single page): pages turned on and back, the pages near holding more than 2048 holds: it
// grows to the side the GPU's budget allows (4096 at 96 MB: the machine's memory said, a test before set less), and
// nothing is let go.
for (const backend of ['webgpu', 'webgl2']) test(`a glyph atlas under the experimental engine grows before it lets go, ${backend}: pages turned on and back, nothing let go`, { skip: !chromePath() }, async (t) => {
  await seedWords();
  const page = await reader(t, { gid: WORDS, view: 'translate', extra: { 'shiori:readerEngineXAtlas': '0', 'shiori:readerEngineXMemory': '8', 'shiori:readerMode': '"single"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '2', 'shiori:readerTranslateDisplay': '"text"', ...(backend === 'webgpu' ? {} : { 'shiori:readerEngineXBackend': JSON.stringify(backend) }) } });
  assert.equal(await runsX(page), true);
  if (backend !== 'webgpu') assert.match(await page.evaluate(() => __rx.tier), /webgl2/);
  const state = async () => { await page.evaluate(() => { window.__rxDump = null; __rx.dump(); }); return until(page, () => window.__rxDump && { cur: __rx.cur, drawn: __rx.drawnList(), evictions: window.__rxDump.evictions, side: window.__rxDump.atlasSide, grows: window.__rxDump.atlasGrows, atlasMB: window.__rxDump.atlasMB }, null, { what: 'the dump' }); };
  await until(page, () => __rx.drawnList().includes(__rx.cur), null, { what: 'the page' });
  await sleep(300);
  const first = await state();
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft']) { await page.keyboard.press(key); await sleep(1500); }
  const d = await state(), shot1 = await page.screenshot({ encoding: 'base64', captureBeyondViewport: false });
  t.diagnostic(JSON.stringify({ first, d }));
  // (and as an atlas of 4096 from the start draws it: what the atlas held kept in its place as it grew)
  const ref = await reader(t, { gid: WORDS, view: 'translate', extra: { 'shiori:readerEngineXAtlas': '4096', 'shiori:readerEngineXMemory': '8', 'shiori:readerMode': '"single"', 'shiori:readerFitMode': '"off"', 'shiori:readerPageZoom': '2', 'shiori:readerTranslateDisplay': '"text"', ...(backend === 'webgpu' ? {} : { 'shiori:readerEngineXBackend': JSON.stringify(backend) }) } });
  await until(ref, () => __rx.drawnList().includes(__rx.cur), null, { what: 'the page' });
  await sleep(1500);
  assert.ok(shot1 === await ref.screenshot({ encoding: 'base64', captureBeyondViewport: false }), 'the page drawn as an atlas of 4096 from the start draws it');
  assert.ok(d.drawn.includes(d.cur), `page ${d.cur} shown`);
  assert.ok(d.side === 4096 && d.grows >= 1, `the atlas grown to 4096 (${d.side}, ${d.grows} times)`);
  assert.equal(d.evictions, 0, 'nothing let go');
});

// A translation lettered in a face that changes letters by their neighbours (contextual alternates: a lettered face's
// "I" after a "D" takes serifs) was a field a word, the whole word drawn by the canvas: at the owner's density (some
// 190 distinct words a page) a page's fields took half the atlas or more, and the pages near the screen fought over it
// (2026-12-18). Each word is now shaped as its face shapes it (HarfBuzz, the face's own bytes) and drawn a glyph at a
// time, by the glyphs' IDs: a face's few fields for every word, each glyph where the DOM puts its letter, the
// alternates the face picks drawn. (app/tests/fixtures/context-face.ttf: capitals as blocks, I after D with serifs,
// "AV" kerned; put in the faces' cache under an address of its own, as a lettered face fetched before)
for (const backend of ['webgpu', 'webgl2', 'none']) test(`a translation lettered in a face that shapes words by context under the experimental engine, ${backend === 'none' ? 'no GPU' : backend}: ${backend === 'none' ? '' : 'a field a glyph, not a word, '}drawn where the DOM draws it`, { skip: !chromePath() }, async (t) => {
  const CTX = '1790000000983', NC = 6, FACE = 'https://fonts.invalid/context-face.ttf';
  const face = (await import('node:fs')).readFileSync(new URL('../fixtures/context-face.ttf', import.meta.url)).toString('base64');
  {
    const page = await openPage(browser, origin);
    await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
    await page.evaluate(async ({ CTX, NC, FACE, face }) => {
      await (await caches.open('shiori-study-fonts')).put(FACE, new Response(Uint8Array.from(atob(face), (c) => c.charCodeAt(0))));
      const api = await import('/app/js/api.js');
      if (await api.meta.get(CTX)) return;
      const png = async (colour) => { const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, 800, 1150); return c.convertToBlob({ type: 'image/png' }); };
      const pg = await png('#4a4'), bg = await png('#4a4');
      await api.meta.put({ galleryId: CTX, title: { english: 'Engine X context face fixture' }, numPages: NC, translated: true });
      const L = 'DIAVOK';
      for (let k = 1; k <= NC; k++) {
        await api.pages.put(CTX, k, pg);
        // (each page some 30 words of its own, every one with a D before an I and an AV)
        const words = Array.from({ length: 30 }, (_, j) => { let n = k * 97 + j * 13, w = 'DIAV'; for (let m = 0; m < 3; m++) { w += L[n % 6]; n = Math.floor(n / 6) + j; } return w; });
        await api.derived.putStudy(CTX, k, { bg, page: { w: 800, h: 1150 }, bubbles: [{ box: { x: 0.04, y: 0.05, w: 0.92, h: 0.6 }, region: { x: 0.04, y: 0.05, w: 0.92, h: 0.6 }, tr: words.join(' '), src: 'やあ', style: { fontSize: 44, fg: [255, 0, 0], bg: [74, 170, 68], font: { name: 'Context', url: FACE } } }] });
      }
    }, { CTX, NC, FACE, face });
    await page.close();
  }
  const page = await reader(t, { gid: CTX, view: 'translate', extra: { 'shiori:readerMode': '"single"', 'shiori:readerFitMode': '"height"', 'shiori:readerTranslateDisplay': '"text"', ...(backend === 'webgpu' ? {} : { 'shiori:readerEngineXBackend': JSON.stringify(backend) }) } });
  assert.equal(await runsX(page), true);
  await sleep(3000);
  if (backend !== 'webgpu') assert.match(await page.evaluate(() => __rx.tier), backend === 'none' ? /canvas2d/ : /webgl2/);
  await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
  const d = await until(page, () => window.__rxDump && { shows: window.__rxDump.shows, glyphs: window.__rxDump.glyphs, evictions: window.__rxDump.evictions, family: getComputedStyle(document.querySelector('.rx-layers .study-text-content') || document.body).fontFamily }, null, { what: 'the dump' });
  t.diagnostic(JSON.stringify(d));
  assert.ok(d.shows.length && d.shows.every(([, shows, tex, text]) => shows && tex && text), `the page shown with its text (${JSON.stringify(d.shows)})`);
  assert.match(d.family, /shiori-face/, 'the text in the lettered face');
  // (a field a word: 30 a page and more, for the pages near; a field a glyph: the face's 7 used, at a tier or two)
  if (backend !== 'none') assert.ok(d.glyphs <= 16, `a field a glyph, not a word (${d.glyphs} fields)`);   // (the 2D canvas draws a word from its face)
  // the text as the GPU draws it vs as the DOM draws it (its layer's text shown, the canvas hidden): the same red
  const red = async () => {
    const b64 = await page.screenshot({ encoding: 'base64', captureBeyondViewport: false });
    return page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob()), o = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
      o.drawImage(bmp, 0, 0);
      const px = o.getImageData(0, 0, bmp.width, bmp.height).data, m = new Uint8Array(bmp.width * bmp.height);
      for (let i = 0; i < m.length; i++) m[i] = px[i * 4] > 160 && px[i * 4 + 1] < 110 ? 1 : 0;
      return Array.from(m);
    }, b64);
  };
  const gpu = await red();
  await page.addStyleTag({ content: '.rx-layers .study-text-content { -webkit-text-fill-color: currentColor !important } canvas { opacity: 0 !important }' });
  await sleep(300);
  const dom = await red();
  let both = 0, either = 0;
  for (let i = 0; i < gpu.length; i++) { both += gpu[i] & dom[i]; either += gpu[i] | dom[i]; }
  t.diagnostic(`red: gpu ${gpu.reduce((a, v) => a + v, 0)}, dom ${dom.reduce((a, v) => a + v, 0)}, overlap ${(both / either).toFixed(3)}`);
  assert.ok(either > 5000 && both / either > 0.9, `the GPU's text where the DOM's is, glyph for glyph (${(both / Math.max(1, either)).toFixed(3)} of its pixels shared)`);
});

// Small vertical Japanese with an outline (the owner, 2026-12-18: a narrow balloon of a dozen columns of small text,
// black with a white outline over a pink page, looked blurry and showed thin lines between its characters). The
// original shown as text in study mode, its columns tight, at 10 to 16 px, over a pink page: the GPU's text against
// the reader's own engine's (its DOM text over its SVG outline), pixel for pixel. No ink of the GPU's where the own
// engine's has none within a px (a line at a glyph's cell edge is such ink), none of the own engine's missing, and
// the GPU's as sharp: its strokes as dark at their core.
const VJP = '1790000000984';
async function seedVjp() {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async (VJP) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(VJP)) return;
    const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
    g.fillStyle = 'rgb(244,166,192)'; g.fillRect(0, 0, 800, 1150);
    const pg = await c.convertToBlob({ type: 'image/png' });
    const K = '生徒会長書記読日本語学校先輩後あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんっゃー、。「」！？';
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const col = (n) => Array.from({ length: n }, () => K[Math.floor(rnd() * K.length)]).join('');
    await api.meta.put({ galleryId: VJP, title: { english: 'Engine X vertical text fixture' }, numPages: 3, translated: true });
    for (let k = 1; k <= 3; k++) {
      await api.pages.put(VJP, k, pg);
      // (three balloons: 12 columns of 7 at 14 page px, 12 of 6 at 17, 9 of 5 at 21: some 10, 13 and 16 px on screen)
      const bubbles = [[0.03, 14, 12, 7], [0.36, 17, 12, 6], [0.7, 21, 9, 5]].map(([x, fs, cols, per]) => ({
        box: { x, y: 0.1, w: 0.28, h: 0.5 }, region: { x, y: 0.1, w: 0.28, h: 0.5 }, tr: 'Hello', src: Array.from({ length: cols }, () => col(per)).join('\n'),
        style: { fontSize: fs, srcFontSize: fs, strokeWidth: fs * 0.11, dir: 'v', fg: [0, 0, 0], bg: [255, 255, 255] } }));
      await api.derived.putStudy(VJP, k, { bg: pg, page: { w: 800, h: 1150 }, bubbles });
    }
  }, VJP);
  await page.close();
}
for (const backend of ['webgpu', 'webgl2']) test(`small vertical Japanese with an outline under the experimental engine, ${backend}: no line between its characters, none of its ink missing, as sharp as the reader's own, by subpixels as its text is`, { skip: !chromePath() }, async (t) => {
  await seedVjp();
  const PINK = [244, 166, 192], shots = {};
  for (const x of [false, true]) {
    const page = await reader(t, { gid: VJP, view: 'study', extra: { 'shiori:readerEngineX': String(x), 'shiori:readerStudyOriginal': '"text"', 'shiori:readerStudyDisplay': '"text"', 'shiori:readerFurigana': '"off"', ...(backend === 'webgpu' ? {} : { 'shiori:readerEngineXBackend': JSON.stringify(backend) }) } });
    assert.equal(await runsX(page), x);
    if (x && backend !== 'webgpu') assert.match(await page.evaluate(() => __rx.tier), /webgl2/);
    await page.mouse.move(1275, 450);
    await until(page, () => document.querySelectorAll('.study-text.src').length >= 3, null, { what: 'the balloons' });
    await sleep(2500);
    const b64 = await page.screenshot({ encoding: 'base64', captureBeyondViewport: false });
    if (x) { await page.evaluate(() => { window.__rxDump = null; __rx.dump(); }); t.diagnostic(JSON.stringify(await until(page, () => window.__rxDump && { smallBy: window.__rxDump.smallBy, glyphs: window.__rxDump.glyphs, curves: window.__rxDump.curves, words: window.__rxDump.words, unshapedN: window.__rxDump.unshapedN, curvesOnlyN: window.__rxDump.curvesOnlyN, tier: __rx.tier }, null, { what: 'the dump' }))); }
    if (x) assert.deepEqual(await page.evaluate(() => window.__rxDump.swaps), [0, 0], 'no visible change from curves to bitmaps or back on opening');
    if (process.env.VJP_OUT) (await import('node:fs')).writeFileSync(`${process.env.VJP_OUT}/vjp-${x ? backend : 'own'}.png`, Buffer.from(b64, 'base64'));
    shots[x] = await page.evaluate(async (b64, x) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob()), o = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
      o.drawImage(bmp, 0, 0);
      const sel = x ? '.rx-layers > .page-wrap:not(.rx-unplaced) .study-text.src' : '.page-wrap .study-text.src';
      const boxes = [...document.querySelectorAll(sel)].filter((e) => e.checkVisibility()).map((e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e.querySelector('.study-text-content')); return { x: r.left, y: r.top, w: r.width, h: r.height, px: parseFloat(cs.fontSize), mode: cs.writingMode }; }).sort((a, b) => a.x - b.x);
      return { w: bmp.width, h: bmp.height, px: Array.from(o.getImageData(0, 0, bmp.width, bmp.height).data), boxes };
    }, b64, x);
  }
  const A = shots.true, B = shots.false, W = A.w;
  assert.equal(A.boxes.length, 3); assert.equal(B.boxes.length, 3);
  const off = (P, i) => Math.max(Math.abs(P.px[i] - PINK[0]), Math.abs(P.px[i + 1] - PINK[1]), Math.abs(P.px[i + 2] - PINK[2]));
  const lum = (P, i) => (P.px[i] + P.px[i + 1] + P.px[i + 2]) / 3;
  for (let k = 0; k < 3; k++) {
    const a = A.boxes[k], b = B.boxes[k];
    assert.ok(a.mode.startsWith('vertical') && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1, `balloon ${k}: vertical, laid out alike (${JSON.stringify([a, b])})`);
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x)) - 6), y0 = Math.max(0, Math.floor(Math.min(a.y, b.y)) - 6), x1 = Math.min(W, Math.ceil(Math.max(a.x + a.w, b.x + b.w)) + 6), y1 = Math.min(A.h, Math.ceil(Math.max(a.y + a.h, b.y + b.h)) + 6);
    const w = x1 - x0, h = y1 - y0, ink = (P) => { const m = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = off(P, ((y0 + y) * W + x0 + x) * 4) > 12 ? 1 : 0; return m; };
    const ia = ink(A), ib = ink(B), near = (m, x, y) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < h && xx >= 0 && xx < w && m[yy * w + xx]) return true; } return false; };
    let extra = 0, lost = 0, lines = 0, inkA = 0, inkB = 0;
    const ex = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      inkA += ia[y * w + x]; inkB += ib[y * w + x];
      if (ia[y * w + x] && !near(ib, x, y)) { ex[y * w + x] = 1; extra++; }
      if (ib[y * w + x] && !near(ia, x, y)) lost++;
    }
    for (let y = 0; y < h; y++) { let run = 0; for (let x = 0; x < w; x++) { run = ex[y * w + x] ? run + 1 : 0; if (run === 5) lines++; } }
    if (process.env.VJP_OUT) (await import('node:fs')).writeFileSync(`${process.env.VJP_OUT}/extra-${backend}-${k}.pgm`, Buffer.concat([Buffer.from(`P5 ${w} ${h} 255\n`), Buffer.from(ex.map((v, i) => (v ? 0 : ia[i] ? 200 : ib[i] ? 120 : 255)))]));
    for (let x = 0; x < w; x++) { let run = 0; for (let y = 0; y < h; y++) { run = ex[y * w + x] ? run + 1 : 0; if (run === 5) lines++; } }
    // (sharpness: the share of the text's dark pixels (a stroke's core, under a third of the page's light) among those
    // darker than the outline: a blurred stroke has fewer at its core and more half dark)
    const sharp = (P) => { let core = 0, all = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const l = lum(P, ((y0 + y) * W + x0 + x) * 4); if (l < 200) { all++; if (l < 70) core++; } } return core / Math.max(1, all); };
    const sa = sharp(A), sb = sharp(B);
    // (per channel: the GPU's text against the own engine's where either has ink, the mean difference; their ink (the
    // darkness over the page's, a channel each, summed); and their pixels in colour (a subpixel's edge: channels apart))
    let err = 0, n = 0, inkGa = 0, inkGb = 0, colA = 0, colB = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = ((y0 + y) * W + x0 + x) * 4;
      if (!ia[y * w + x] && !ib[y * w + x]) continue;
      n++;
      for (let c = 0; c < 3; c++) { err += Math.abs(A.px[i + c] - B.px[i + c]); inkGa += Math.max(0, PINK[c] - A.px[i + c]); inkGb += Math.max(0, PINK[c] - B.px[i + c]); }
      const spread = (P) => Math.max(P.px[i], P.px[i + 1], P.px[i + 2]) - Math.min(P.px[i], P.px[i + 1], P.px[i + 2]) > 40 && Math.abs(P.px[i] - P.px[i + 2]) > 30;
      colA += spread(A); colB += spread(B);
    }
    t.diagnostic(`balloon ${k}: per channel off by ${(err / n / 3).toFixed(1)} of 255, ink ${(inkGa / inkGb).toFixed(3)}x, subpixel edges ${colA} vs ${colB}`);
    // (grey, the GPU's small text was a quarter to a third heavier (1.26x to 1.36x the ink) and 44 to 47 off a channel)
    assert.ok(Math.abs(inkGa / inkGb - 1) < 0.08 && err / n / 3 < 36, `balloon ${k}: its ink and colour as the own engine's, a channel each (${(inkGa / inkGb).toFixed(3)}x, ${(err / n / 3).toFixed(1)} off)`);
    assert.ok(colB < 100 || colA > colB * 0.7, `balloon ${k}: by subpixels where the own engine's text is (${colA} vs ${colB} pixels at a subpixel's edge)`);
    const cen = (P, f) => { let m = 0, cx = 0, cy = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((y0 + y) * W + x0 + x) * 4; if (f(P, i)) { m++; cx += x; cy += y; } } return [cx / m, cy / m, m]; };
    { const dk = (P, i) => lum(P, i) < 100, wh = (P, i) => lum(P, i) > 235; const [ax, ay] = cen(A, dk), [bx, by] = cen(B, dk), [awx, awy, awm] = cen(A, wh), [bwx, bwy, bwm] = cen(B, wh); t.diagnostic(`balloon ${k}: fill off by ${(ax - bx).toFixed(2)}, ${(ay - by).toFixed(2)}; outline off by ${(awx - bwx).toFixed(2)}, ${(awy - bwy).toFixed(2)}, ${awm} vs ${bwm} px`); }
    t.diagnostic(`balloon ${k} (${a.px.toFixed(1)} px): ink ${inkA} vs ${inkB}, extra ${extra}, lost ${lost}, lines ${lines}, sharp ${sa.toFixed(3)} vs ${sb.toFixed(3)}`);
    assert.equal(lines, 0, `balloon ${k}: no line of ink where the reader's own engine has none (${lines})`);
    assert.ok(extra <= inkB * 0.002 && lost <= inkB * 0.002, `balloon ${k}: no ink beyond the own engine's, none of it missing (${extra}, ${lost} of ${inkB})`);
    assert.ok(sa >= sb - 0.05, `balloon ${k}: as sharp as the reader's own (${sa.toFixed(3)} vs ${sb.toFixed(3)})`);
  }
});

// Balloons overlapping (the owner-shaped fixture's first turn, 2026-12-18: a balloon's outline drawn under the
// balloon before's text): the DOM draws each balloon's outline under its own text, one balloon after another, so a
// later balloon's outline lies over an earlier one's text. Two balloons of the same text a few px apart, outlined
// thick in white over black text: the GPU's text against the own engine's, where one is white and the other black.
const OVL = '1790000000985';
async function seedOverlap() {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async (OVL) => {
    const api = await import('/app/js/api.js');
    if (await api.meta.get(OVL)) return;
    const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
    g.fillStyle = 'rgb(244,166,192)'; g.fillRect(0, 0, 800, 1150);
    const pg = await c.convertToBlob({ type: 'image/png' });
    await api.meta.put({ galleryId: OVL, title: { english: 'Engine X overlapping balloons fixture' }, numPages: 2, translated: true });
    for (let k = 1; k <= 2; k++) {
      await api.pages.put(OVL, k, pg);
      const bubbles = [[0.1, 0.1], [0.115, 0.112]].map(([x, y]) => ({ box: { x, y, w: 0.6, h: 0.12 }, region: { x, y, w: 0.6, h: 0.12 }, tr: 'Hello', src: '書記会長書記会長',
        style: { fontSize: 44, srcFontSize: 44, strokeWidth: 8, fg: [0, 0, 0], bg: [255, 255, 255] } }));
      await api.derived.putStudy(OVL, k, { bg: pg, page: { w: 800, h: 1150 }, bubbles });
    }
  }, OVL);
  await page.close();
}
test('balloons overlapping under the experimental engine: a later balloon\'s outline over an earlier one\'s text, as the DOM draws them', { skip: !chromePath() }, async (t) => {
  await seedOverlap();
  const shots = {};
  for (const x of [false, true]) {
    const page = await reader(t, { gid: OVL, view: 'study', extra: { 'shiori:readerEngineX': String(x), 'shiori:readerStudyOriginal': '"text"', 'shiori:readerStudyDisplay': '"text"', 'shiori:readerFurigana': '"off"' } });
    assert.equal(await runsX(page), x);
    await page.mouse.move(1275, 450);
    await until(page, () => document.querySelectorAll('.study-text.src').length >= 2, null, { what: 'the balloons' });
    await sleep(2500);
    const b64 = await page.screenshot({ encoding: 'base64', captureBeyondViewport: false });
    shots[x] = await page.evaluate(async (b64, x) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob()), o = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
      o.drawImage(bmp, 0, 0);
      const sel = x ? '.rx-layers > .page-wrap:not(.rx-unplaced) .study-text.src' : '.page-wrap .study-text.src';
      const r = [...document.querySelectorAll(sel)].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect());
      const x0 = Math.floor(Math.min(...r.map((q) => q.left))) - 8, y0 = Math.floor(Math.min(...r.map((q) => q.top))) - 8, x1 = Math.ceil(Math.max(...r.map((q) => q.right))) + 8, y1 = Math.ceil(Math.max(...r.map((q) => q.bottom))) + 8;
      return { n: r.length, box: [x0, y0, x1, y1], w: bmp.width, px: Array.from(o.getImageData(0, 0, bmp.width, bmp.height).data) };
    }, b64, x);
  }
  const A = shots.true, B = shots.false;
  assert.equal(A.n, 2); assert.equal(B.n, 2);
  const [x0, y0, x1, y1] = B.box, lum = (P, i) => (P.px[i] + P.px[i + 1] + P.px[i + 2]) / 3;
  let flipped = 0, white = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * B.w + x) * 4, a = lum(A, i), b = lum(B, i);
    if (b > 235) white++;
    if ((a < 80 && b > 200) || (a > 200 && b < 80)) flipped++;
  }
  t.diagnostic(`${flipped} px black in one and white in the other, of ${white} white in the own engine's`);
  assert.ok(white > 2000, 'the outlines drawn');
  assert.ok(flipped < white * 0.01, `the balloons drawn in the DOM's order (${flipped} px black in one, white in the other)`);
});
