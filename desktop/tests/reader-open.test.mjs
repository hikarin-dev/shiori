// reader-open.test.mjs — a translated gallery opened in the reader from the desktop library, in a browser,
// as the desktop app's window has it (the app served at the library's server, its `shioriDesktop` handed
// to the page): the first page waits on the study data's balloons only, never on the gallery's every
// picture. The study list used to read every file of every studied page and send every background to the
// window before the first page showed (plans/reader-optimization.md P1a: 1.2–3.7 s, 66 MB for 150 pages).
// Its text still shows with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { builtSite } from '../../build/built.mjs';
import { chromePath, launch, openPage, until } from '../../app/tests/browser/harness.mjs';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { startServer } = await import('../server/server.js');

const GALLERY = '1790000000801', PAGES = 20;

test('a translated gallery\'s first page comes before its study pictures, with its text', { skip: !chromePath() }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-reader-open-'));
  const library = await new Library({ dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'library'), placeDelay: 0 }).open();
  const token = 'window-token-0123456789abcdef';
  const server = await startServer({ library, token, ports: [0], webRoot: builtSite() });
  const browser = await launch();
  let problems = [];
  t.after(async () => { await browser.close(); await server.close(); library.close(); fs.rmSync(dir, { recursive: true, force: true }); assert.deepEqual(problems.filter((p) => p.startsWith('uncaught')), []); });
  const open = async () => {
    const page = await openPage(browser, server.url);
    await page.evaluateOnNewDocument((d) => {
      globalThis.shioriDesktop = d;
      // The bytes the window receives over its library connection, each with when it came.
      globalThis.__got = [];
      window.WebSocket = new Proxy(window.WebSocket, { construct(Socket, args) {
        const ws = new Socket(...args);
        ws.addEventListener('message', (e) => globalThis.__got.push([performance.now(), e.data?.byteLength ?? 0]));
        return ws;
      } });
    }, { url: server.url, token });
    return page;
  };

  const seeding = await open();
  await seeding.goto(`${server.url}/tasks`, { waitUntil: 'load' });
  const bgBytes = await seeding.evaluate(async ({ gid, count }) => {
    const api = await import('/app/js/api.js');
    // Noise: a background as large as a busy page's, so a list that carried them would be seen.
    const picture = async (tint, noisy) => {
      const canvas = new OffscreenCanvas(500, 700);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = tint; ctx.fillRect(0, 0, 500, 700);
      if (noisy) {
        const img = ctx.getImageData(0, 0, 500, 700);
        let x = 2463534242;
        for (let i = 0; i < img.data.length; i += 4) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; img.data[i] = img.data[i + 1] = img.data[i + 2] = x & 255; }
        ctx.putImageData(img, 0, 0);
      }
      return canvas.convertToBlob({ type: 'image/png' });
    };
    await api.meta.put({ galleryId: gid, title: { english: 'Reader open fixture' }, numPages: count, translated: true });
    const b = { x: 0.1, y: 0.2, w: 0.6, h: 0.2 };
    let bytes = 0;
    for (let n = 1; n <= count; n++) {
      await api.pages.put(gid, n, await picture('#cba', false));
      const bg = await picture('#fff', true);
      bytes += bg.size;
      await api.derived.putStudy(gid, n, { bg, page: { w: 500, h: 700 }, bubbles: [{ id: 0, box: b, region: b, tr: `Page ${n} says hello`, src: 'こんにちは' }] });
    }
    return bytes;
  }, { gid: GALLERY, count: PAGES });
  await seeding.close();
  assert.ok(bgBytes > PAGES * 500e3, `the backgrounds are large (${bgBytes} bytes)`);

  // The translation shown as text: the first page is its cleaned background, its text over it.
  const page = await open();
  problems = page.problems;
  await page.evaluateOnNewDocument(() => {
    for (const [k, v] of Object.entries({ readerMode: 'strip', readerView: 'translate', readerTranslateDisplay: 'text' })) localStorage.setItem(`shiori:${k}`, JSON.stringify(v));
    // The first frame page 1's picture is drawn: when, and whether its text is there with it.
    const tick = () => {
      const wrap = document.querySelector('#stripView > .page-wrap[data-page="1"]');
      const img = wrap?.querySelector('img.page-img');
      if (img?.getAttribute('src')?.startsWith('blob:') && img.complete && img.naturalWidth > 0) {
        globalThis.__shown = { at: performance.now(), text: !!wrap.querySelector(':scope > .bubble-layer .study-text') };
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(`${server.url}/reader?g=${GALLERY}&page=1`, { waitUntil: 'load' });
  await until(page, () => globalThis.__shown, null, { what: 'the first page drawn' });
  const got = await page.evaluate(() => ({ shown: globalThis.__shown,
    before: globalThis.__got.filter(([at]) => at <= globalThis.__shown.at).reduce((s, [, n]) => s + n, 0) }));
  assert.ok(got.shown.text, 'the first page\'s text is there in the frame its picture is drawn');
  assert.ok(got.before < bgBytes / 4, `the window had ${got.before} bytes before the first page; the backgrounds are ${bgBytes}`);
});
