// Verify the benchmark's independent picture and text markers against real
// encoded pages. A stale layer must remain distinguishable from a missing one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromePath, launch, openPage, startServer } from './harness.mjs';
import { seed, decode } from '../performance/reader-fixture.mjs';
import { textStages } from '../performance/reader-text.mjs';
import { clock, drive, markReady } from '../performance/reader-trace.mjs';

test('a delayed first wheel event keeps the scheduled deadline and the pages ready at that deadline',
  { skip: !chromePath(), timeout: 20000 }, async t => {
    const { server, origin } = await startServer();
    t.after(() => server.close());
    const browser = await launch();
    t.after(() => browser.close());
    const page = await openPage(browser, origin, { fixtureWorker: clock });
    await page.evaluateOnNewDocument(markReady);
    await page.goto(origin + '/tasks');
    await page.evaluate(async () => {
      const screen = document.createElement('div'), counter = document.createElement('div');
      screen.id = 'loadingScreen';
      counter.id = 'pageCounter';
      counter.textContent = '- / -';
      document.body.append(screen, counter);
      const worker = window.inputClock = new Worker('/fixture-worker.js');
      await new Promise((resolve, reject) => { worker.onmessage = resolve; worker.onerror = reject; });
      screen.style.display = 'none';
      await new Promise(requestAnimationFrame);
    });
    assert.equal(await page.evaluate(() => window.readerReady), undefined);
    await page.evaluate(() => { document.getElementById('pageCounter').textContent = '1 / 2'; });
    await page.waitForFunction(() => Number.isFinite(window.readerReady));
    const startAt = await page.evaluate(async () => {
      const cutoff = window.readerReady - performance.timeOrigin;
      window.__rx = { loaded: '1,2', loadLog: [[cutoff, 0, '1'], [cutoff + 1, 0, '1,2']] };
      await new Promise(resolve => setTimeout(resolve, 30));
      return window.readerReady;
    });
    const result = await page.evaluate(drive, [{ due: 0, end: 10, back: false }], false, false, startAt);
    assert.equal(result.t0, startAt);
    assert.equal(result.loaded, '1');
    assert.ok(result.trace[0].sent > 10);
    assert.deepEqual(page.problems, []);
  });

test('the built reader sheet keeps every CSS rule and its line numbers', { skip: !chromePath() }, async t => {
  const { server, origin } = await startServer();
  t.after(() => server.close());
  const browser = await launch();
  t.after(() => browser.close());
  const page = await openPage(browser, origin);
  await page.goto(origin + '/tasks');
  const source = await readFile(new URL('../../reader.css', import.meta.url), 'utf8');
  const built = await page.evaluate(async () => (await fetch('/app/reader.css')).text());
  assert.ok(built.length < source.length);
  assert.equal(built.split('\n').length, source.split('\n').length);
  const rules = text => page.evaluate(css => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return Array.from(sheet.cssRules, rule => rule.cssText);
  }, text);
  const expected = await rules(source);
  assert.ok(expected.length > 0);
  assert.deepEqual(await rules(built), expected);
});

test('a timed reader can load late fonts and a worker with network recording off while other origins stay blocked',
  { skip: !chromePath(), timeout: 20000 }, async t => {
    const site = await startServer(), other = await startServer();
    t.after(() => { site.server.close(); other.server.close(); });
    const browser = await launch();
    t.after(() => browser.close());
    const page = await openPage(browser, site.origin, { fixtureWorker: () => postMessage('ready') });
    await page.goto(site.origin + '/tasks');
    await page._client().send('Network.disable');
    const result = await page.evaluate(async remote => {
      // Retire obsolete reads while the interception commands are in
      // flight. Neither a late font nor the next worker may be stranded.
      await Promise.all(Array.from({ length: 16 }, (_, i) => {
        const controller = new AbortController();
        const pending = fetch('/tasks?obsolete=' + i, { signal: controller.signal });
        setTimeout(() => controller.abort(), 0);
        return pending.catch(e => { if (e.name !== 'AbortError') throw e; });
      }));
      const face = new FontFace('LateReaderFont', 'url(/app/fonts/Nunito-Bold.woff2?late)');
      await face.load();
      const worker = new Worker('/fixture-worker.js');
      const status = await new Promise(resolve => { worker.onmessage = e => resolve(e.data); });
      worker.terminate();
      const blocked = await fetch(remote, { mode: 'no-cors' }).then(() => false, () => true);
      return { font: face.status, status, blocked };
    }, other.origin + '/tasks');
    assert.deepEqual(result, { font: 'loaded', status: 'ready', blocked: true });
    assert.ok(page.refused.includes(other.origin + '/tasks'));
    assert.deepEqual(page.problems, []);
  });

test('Classic keeps only recent spare copies that fit the return allowance and releases them at rest',
  { skip: !chromePath() }, async t => {
    const { server, origin } = await startServer();
    t.after(() => server.close());
    const browser = await launch();
    t.after(() => browser.close());
    const page = await openPage(browser, origin);
    await page.goto(origin + '/tasks');
    const result = await page.evaluate(async () => {
      const { createRenditions, KEEP } = await import('/app/js/reader-renditions.js');
      const copies = createRenditions({ Worker, ResizeObserver, setTimeout, clearTimeout });
      const canvas = new OffscreenCanvas(200, 200);
      canvas.getContext('2d').fillRect(0, 0, 200, 200);
      const image = await canvas.convertToBlob();
      const urls = Array.from({ length: 4 }, () => URL.createObjectURL(image));
      try {
        const box = copies.boxAt(0, 0, 100, 100);
        const size = box.dw * box.dh * 4;
        for (const url of [...urls, urls[1]]) {
          if (!await copies.make(url, box)) throw Error('Could not prepare a copy');
        }
        const keep = url => url === urls[0];
        const snapshot = () => [urls.map(copies.holds), copies.heldBytes() / size];
        copies.keepOnly(keep, 3 * size - 1);
        const moving = snapshot();
        copies.keepOnly(keep);
        const resting = snapshot();
        // A page decoded well ahead can be older than all the pages behind.
        // Filling the cache must evict a spare before this still-needed page.
        await copies.make(urls[1], box);
        copies.keepOnly(keep, size);
        for (let i = 0; i < KEEP - 1; i++) {
          const url = URL.createObjectURL(image);
          urls.push(url);
          if (!await copies.make(url, box)) throw Error('Could not fill the cache');
        }
        return [moving, resting, [copies.holds(urls[0]), copies.holds(urls[1]), copies.heldBytes() === KEEP * size]];
      } finally {
        copies.close();
        urls.forEach(url => URL.revokeObjectURL(url));
      }
    });
    assert.deepEqual(result, [[[true, true, false, true], 3], [[true, false, false, false], 1], [true, false, true]]);
    assert.deepEqual(page.problems, []);
  });

test('a local change in a dense interactive wrap preserves the exact glyphs of the other bubbles',
  { skip: !chromePath() }, async t => {
    const { server, origin } = await startServer();
    t.after(() => server.close());
    const browser = await launch();
    t.after(() => browser.close());
    const page = await openPage(browser, origin);
    const id = '1790000000921';
    await page.goto(origin + '/tasks');
    await page.evaluate(seed, { id, first: 1, last: 2, count: 2, codec: 'jpeg', varied: true });
    await page.evaluateOnNewDocument(() => {
      window.__rxTest = 'geometry';
      const prefs = { devMode: 1, readerMode: 'single', readerEngineX: true, readerEngineXBackend: 'webgl2', readerFitMode: 'height',
        readerStudyOriginal: 'text', readerStudyDisplay: 'text', readerTranslateDisplay: 'text' };
      for (const [k, v] of Object.entries(prefs)) localStorage.setItem('shiori:' + k, JSON.stringify(v));
    });
    for (const view of ['translate', 'study']) {
      await page.evaluate(v => localStorage.setItem('shiori:readerView', JSON.stringify(v)), view);
      await page.goto(origin + '/reader?g=' + id + '&page=1');
      await page.waitForFunction(v => window.__rx?.key === v && __rx.drawn(1) && document.querySelector('.rx-layers .study-text'),
        { timeout: 15000 }, view === 'translate' ? 'tr-text' : 'study');
      const box = await page.evaluate(() => __pageRects()[0]);
      const result = await page.evaluate(textStages, { id, view, box, mode: 'single', iterations: 3 });
      assert.equal(result.bubbles, 72);
      assert.ok(result.glyphs > result.bubbles && result.edited > result.bubbles);
    }
    assert.deepEqual(page.problems, []);
  });

test('captured markers detect a mixed picture and lettering, missing ink and an original flash',
  { skip: !chromePath() }, async t => {
    const { server, origin } = await startServer();
    t.after(() => server.close());
    const browser = await launch();
    t.after(() => browser.close());
    const page = await openPage(browser, origin);
    await page.goto(origin + '/tasks');
    const id = '1790000000920';
    await page.evaluate(seed, { id, first: 1, last: 2, count: 2, rendered: true, codec: 'webp' });
    const frames = await page.evaluate(async id => {
      const api = await import('/app/js/api.js');
      const a = await api.pages.get(id, 1), b = await api.pages.get(id, 2);
      const canvas = document.createElement('canvas');
      canvas.width = 300;
      canvas.height = 425;
      const ctx = canvas.getContext('2d');
      const frames = [];
      const capture = () => frames.push({ time: frames.length, data: canvas.toDataURL().split(',')[1] });
      const draw = async blob => {
        const image = await createImageBitmap(blob);
        ctx.drawImage(image, 0, 0, 300, 425);
        image.close();
      };
      await draw(a.translated);
      capture();
      // Keep the ink on the first page. Replace its grayscale bars with the
      // second page's background, as could happen during an out-of-order update.
      const other = await createImageBitmap(b.studyBg);
      for (let col = 0; col < 12; col++) {
        ctx.drawImage(other, 48 + 192 * col, 0, 54, 3400, 6 + 24 * col, 0, 6.75, 425);
      }
      other.close();
      capture();
      await draw(a.studyBg);
      capture();
      await draw(a.blob);
      capture();
      ctx.fillStyle = 'red';
      ctx.fillRect(16, 35, 5, 5);
      capture();
      return frames;
    }, id);
    const boxes = [{ left: 0, top: 0, width: 300, height: 425 }];
    const observed = await page.evaluate(decode, { frames, boxes, view: 'rendered', viewport: boxes[0] });
    assert.deepEqual(observed.map(f => f.slots[0]), [
      { image: 1, text: 1 }, { image: 2, text: 1 }, { image: 1, text: 0 }, { image: 0, text: 0 }, { image: 0, text: 0 },
    ]);
    const swaps = await page.evaluate(decode, { frames, boxes, view: 'swaps', viewport: boxes[0] });
    assert.deepEqual(swaps.map(f => f.slots[0].rendered), [true, true, false, false, false]);
    assert.deepEqual(swaps.slice(-2).map(f => f.slots[0]), [
      { image: 1, text: 0, original: true, rendered: false, hasInk: false },
      { image: 1, text: 0, original: true, rendered: false, hasInk: true },
    ]);
    assert.deepEqual(page.problems, []);
  });
