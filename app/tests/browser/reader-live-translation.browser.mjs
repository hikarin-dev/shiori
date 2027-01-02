// reader-live-translation.browser.mjs — a translation still under way, read in both engines (the reader's own and
// the experimental one): its view is offered from the start, translated pages show their translation and the rest
// their original, and each page finished while the gallery is read shows its translation in place: no reload, no
// page moved, no frame without the page.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const GID = '1790000000981', N = 6;
let server, origin, browser;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

// a gallery of orange pages, none translated, with its translation under way (as the library keeps a job's place)
async function seed(gid, study = false, studyPage = 1) {
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ gid, N, study, studyPage }) => {
    const api = await import('/app/js/api.js'), platform = await import('/app/js/platform.js');
    const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
    g.fillStyle = '#c84'; g.fillRect(0, 0, 800, 1150);
    const orange = await c.convertToBlob({ type: 'image/png' });
    await api.meta.put({ galleryId: gid, title: { english: 'Live translation fixture' }, numPages: N, translated: false });
    for (let n = 1; n <= N; n++) await api.pages.put(gid, n, orange);
    if (study) await api.derived.putStudy(gid, studyPage, { bg: orange, page: { w: 800, h: 1150 }, bubbles: [
      { box: { x: .2, y: .2, w: .6, h: .1 }, region: { x: .15, y: .15, w: .7, h: .2 }, tr: 'Ready', src: '一' },
    ] });
    // (its pages still being sent: nothing polls a server for it)
    await platform.translateResume.set({ gid, token: 'live-test', cursor: 0, phase: 'uploading', live: false });
  }, { gid, N, study, studyPage });
  await page.close();
}

async function reader(t, { engineX, gid, view, display, displaySize = true, mode = 'single', inspect = false }) {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); });
  await page.setViewport({ width: 1280, height: 900 });
  await page.evaluateOnNewDocument((o) => {
    if (o.inspect) window.__rxTest = 'geometry';
    localStorage.setItem('shiori:devMode', '1');   // (the experimental engine is developer mode's)
    localStorage.setItem('shiori:readerEngineX', String(o.engineX));
    localStorage.setItem('shiori:readerDisplaySize', String(o.displaySize));
    localStorage.setItem('shiori:readerMode', JSON.stringify(o.mode));
    localStorage.setItem('shiori:readerCoverOffset', 'false');
    localStorage.setItem('shiori:readerFitMode', '"height"');
    localStorage.setItem('shiori:readerThumbsOpen', 'false');
    localStorage.setItem('shiori:readerView', JSON.stringify(o.view));
    localStorage.setItem('shiori:readerStudyOriginal', '"text"');
    localStorage.setItem('shiori:readerStudyDisplay', '"text"');
    localStorage.setItem('shiori:readerTranslateDisplay', JSON.stringify(o.display));
    localStorage.setItem('shiori:readerDim', '0');
    window.__loads = (window.__loads || 0) + 1;
  }, { engineX, view, display, displaySize, mode, inspect });
  await page.goto(`${origin}/reader?g=${gid}&page=2`, { waitUntil: 'load' });
  await until(page, () => getComputedStyle(document.getElementById('loadingScreen')).display === 'none'
    && document.getElementById('pageCounter')?.textContent.trim().length > 0, null, { what: 'the reader' });
  await sleep(800);
  await page.evaluate(() => { window.__same = true; });   // (gone if the page loads again)
  return page;
}

// Sample the centre of the requested page, away from the binding.
async function middle(page, x = 640) {
  const shot = await page.screenshot({ encoding: 'base64', clip: { x: x - 10, y: 440, width: 20, height: 20 }, captureBeyondViewport: false });
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const o = new OffscreenCanvas(1, 1).getContext('2d');
    o.drawImage(bmp, 10, 10, 1, 1, 0, 0, 1, 1);
    return [...o.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, shot);
}
const near = (c, [r, g, b]) => Math.abs(c[0] - r) < 30 && Math.abs(c[1] - g) < 30 && Math.abs(c[2] - b) < 30;
const ORANGE = [0xcc, 0x88, 0x44], BLUE = [0x44, 0x88, 0xcc], GREEN = [0x44, 0xaa, 0x44];

// page n finished by the translation: stored as a job stores it, then the job's progress told
async function finish(page, gid, n, kind) {
  await page.evaluate(async ({ gid, n, kind, N }) => {
    const api = await import('/app/js/api.js'), platform = await import('/app/js/platform.js');
    const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
    g.fillStyle = kind === 'replacement' ? '#959' : kind === 'image' ? '#48c' : '#4a4'; g.fillRect(0, 0, 800, 1150);
    const blob = await c.convertToBlob({ type: 'image/png' });
    if (kind === 'replacement') {
      const { storeTranslatedPage } = await import('/app/js/translate.js');
      await storeTranslatedPage(gid, n, new Uint8Array(await blob.arrayBuffer()), null, { job: 'replacement' });
      return;   // No progress event. This may be a one-page batch.
    }
    const study = { bg: blob, page: { w: 800, h: 1150 }, bubbles: [
      { box: { x: 0.2, y: 0.2, w: 0.6, h: 0.1 }, region: { x: 0.15, y: 0.15, w: 0.7, h: 0.2 }, tr: `Live ${n}`, src: 'やあ', style: { fontSize: 40, fg: [0, 0, 0] } },
    ] };
    if (kind === 'study-replacement') {
      const { storeTranslatedPage, storeStudyPage } = await import('/app/js/translate.js');
      await storeTranslatedPage(gid, n, new Uint8Array(), null, { job: 'revision' });
      await storeStudyPage(gid, n, study, 'revision');
      return;
    }
    if (kind === 'image') await api.derived.putTranslation(gid, n, { image: blob, pipeline: { job: 'live', lines: [], read: [], regions: [] } });
    else await api.derived.putStudy(gid, n, study);
    platform.jobs.publish({ gid, kind: 'translate', status: 'progress', done: n, total: N });
  }, { gid, n, kind, N });
}

for (const mode of ['single', 'double']) {
  test(`Classic ${mode} reuses unchanged text across views and retires it on reveal or replacement`, { skip: !chromePath() }, async t => {
    const gid = String(Number(GID) + (mode === 'single' ? 14 : 15));
    await seed(gid, true, 2);
    const page = await reader(t, { engineX: false, gid, view: 'study', display: 'text', mode });
    const study = () => document.querySelector('[data-feedback-page="2"] .bubble-box');
    const translated = () => document.querySelector('[data-feedback-page="2"] .study-text.plain');
    await until(page, study, null, { what: 'first study layer' });
    await page.evaluate(() => {
      window.firstBox = document.querySelector('.bubble-box');
      window.firstScale = firstBox.parentElement.style.getPropertyValue('--pgscale');
      document.getElementById('translateSeg').click();
    });
    await until(page, translated, null, { what: 'text translation' });
    await page.evaluate(() => { window.firstText = document.querySelector('.study-text.plain'); });
    await page.setViewport({ width: 1152, height: 640 });
    await page.keyboard.press('b');
    await until(page, study, null, { what: 'restored study layer' });
    assert.equal(await page.evaluate(() => firstBox.isConnected), true);
    await until(page, () => {
      const layer = firstBox.parentElement, scale = layer.style.getPropertyValue('--pgscale');
      return scale && scale !== firstScale && Math.abs(800 * scale - layer.parentElement.clientWidth) < 1;
    }, null, { what: 'updated page scale after a resize while detached' });
    await page.evaluate(() => firstBox.click());
    assert.equal(await page.evaluate(() => firstBox.classList.contains('revealed')), true);
    await page.keyboard.press('t');
    await until(page, translated, null, { what: 'restored translation' });
    assert.equal(await page.evaluate(() => firstText.isConnected), true);
    await page.keyboard.press('b');
    await until(page, study, null, { what: 'unrevealed study layer' });
    assert.equal(await page.evaluate(() => !!document.querySelector('.bubble-box.revealed')), false);
    await finish(page, gid, 2, 'study-replacement');
    await until(page, () => document.querySelector('[data-feedback-page="2"]')?.textContent.includes('Live 2'), null, { what: 'new record' });
    await page.keyboard.press('t');
    await until(page, translated, null, { what: 'new text translation' });
    assert.equal(await page.evaluate(() => firstText.isConnected), false);
    assert.match(await page.evaluate(() => document.querySelector('.study-text.plain').textContent), /Live 2/);
    assert.deepEqual(page.problems, []);
  });
}

for (const mode of ['strip', 'double']) {
  test(`Classic ${mode} keeps a new page and lettering together and preserves the neighbouring layer`, { skip: !chromePath() }, async t => {
    const gid = String(Number(GID) + (mode === 'strip' ? 10 : 11));
    await seed(gid, true);
    const page = await reader(t, { engineX: false, gid, view: 'translate', display: 'text', displaySize: false, mode });
    await until(page, () => document.querySelector('[data-feedback-page="1"] .study-text'), null, { what: 'neighbouring page' });
    await page.evaluate(async gid => {
      window.neighbour = document.querySelector('[data-feedback-page="1"] .study-text');
      const decode = HTMLImageElement.prototype.decode;
      const hold = new Promise(resolve => { window.releaseDecode = resolve; });
      HTMLImageElement.prototype.decode = async function () {
        if (!this.isConnected) { window.waiting = true; await hold; }
        return decode.call(this);
      };
      const { storeTranslatedPage, storeStudyPage } = await import('/app/js/translate.js');
      await storeTranslatedPage(gid, 2, new Uint8Array(), null, { job: 'edit' });
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
      g.fillStyle = '#4a4'; g.fillRect(0, 0, 800, 1150);
      await storeStudyPage(gid, 2, { bg: await c.convertToBlob(), page: { w: 800, h: 1150 }, bubbles: [
        { box: { x: .2, y: .2, w: .6, h: .1 }, region: { x: .15, y: .15, w: .7, h: .2 }, tr: 'Edited', src: '二' },
      ] }, 'edit');
    }, gid);
    await until(page, () => window.waiting, null, { what: 'new image decoding' });
    const edited = () => [...document.querySelectorAll('.page-wrap')].some(w => w.textContent.includes('Edited'));
    assert.equal(await page.evaluate(edited), false, 'the old image has no new lettering');
    await page.evaluate(() => window.releaseDecode());
    await until(page, edited, null, { what: 'new lettering' });
    assert.equal(await page.evaluate(() => window.neighbour.isConnected), true);
    assert.deepEqual(page.problems, []);
  });
}

for (const engineX of [false, true]) {
  const name = engineX ? 'the experimental engine' : 'the reader\'s own engine';
  test(`${name}: toggling from study to a cold rendered translation never exposes the original`, { skip: !chromePath() }, async (t) => {
    const gid = String(Number(GID) + (engineX ? 7 : 6));
    await seed(gid, true);
    const setup = await openPage(browser, origin);
    await setup.goto(`${origin}/tasks`, { waitUntil: 'load' });
    await setup.evaluate(async gid => {
      const api = await import('/app/js/api.js');
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
      g.fillStyle = '#48c'; g.fillRect(0, 0, 800, 1150);
      await api.derived.putTranslation(gid, 2, { image: await c.convertToBlob(), pipeline: { job: 'pair' } });
      g.fillStyle = '#4a4'; g.fillRect(0, 0, 800, 1150);
      await api.derived.putStudy(gid, 2, { bg: await c.convertToBlob(), page: { w: 800, h: 1150 }, bubbles: [
        { box: { x: .2, y: .2, w: .6, h: .1 }, region: { x: .15, y: .15, w: .7, h: .2 }, tr: 'Pair', src: '二' },
      ] }, 'pair');
    }, gid);
    await setup.close();
    const page = await reader(t, { engineX, gid, view: 'study', display: 'image', displaySize: false });
    assert.ok(near(await middle(page), GREEN), 'starts in study');
    await page.evaluate(() => {
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = async function () {
        await new Promise(resolve => setTimeout(resolve, 250));
        return decode.call(this);
      };
    });
    await page.keyboard.press('t');
    const seen = [];
    for (let i = 0; i < 40; i++) {
      const colour = await middle(page);
      seen.push(colour);
      if (near(colour, BLUE)) break;
    }
    assert.ok(near(seen.at(-1), BLUE), 'the rendered page replaces the study page');
    assert.ok(seen.every(c => near(c, GREEN) || near(c, BLUE)), `only the two complete views, saw ${JSON.stringify(seen)}`);
    await page.keyboard.press('b');
    for (let k = 0; k < 40 && !near(await middle(page), GREEN); k++) await sleep(30);
    assert.ok(near(await middle(page), GREEN), 'study can be restored');
  });

  for (const mode of ['single', 'double-strip']) test(`${name} ${mode}: study already open takes a one-page batch without waiting for progress`, { skip: !chromePath() }, async (t) => {
    const paired = mode === 'double-strip', x = paired ? 950 : 640;
    const gid = String(Number(GID) + (paired ? 20 : 0) + (engineX ? 5 : 4));
    await seed(gid, true);
    const page = await reader(t, { engineX, gid, mode, view: engineX ? 'off' : 'study', display: 'text', inspect: engineX });
    if (engineX) {
      await page.keyboard.press('b');
      await until(page, () => window.__rx?.key === 'study', null, { what: 'Study view' });
    }
    assert.equal(await page.evaluate(() => document.body.classList.contains('study-mode')), true);
    assert.ok(near(await middle(page, x), ORANGE));
    await page.evaluate(async gid => {
      const { storeTranslatedPage, storeStudyPage } = await import('/app/js/translate.js');
      await storeTranslatedPage(gid, 2, new Uint8Array(), null, { job: 'page' });
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
      g.fillStyle = '#4a4'; g.fillRect(0, 0, 800, 1150);
      await storeStudyPage(gid, 2, { bg: await c.convertToBlob(), page: { w: 800, h: 1150 }, bubbles: [
        { box: { x: .2, y: .2, w: .6, h: .1 }, region: { x: .15, y: .15, w: .7, h: .2 },
          tr: 'Page two', src: '第二', style: { fontSize: 40, fg: [0, 0, 0] } },
      ] }, 'page');
    }, gid);
    const start = performance.now();
    let colour;
    do { colour = await middle(page, x); } while (!near(colour, GREEN) && performance.now() - start < 2500);
    assert.ok(near(colour, GREEN), `study shows the newly stored background, got ${colour}`);
    t.diagnostic(`study write to screen ${Math.round(performance.now() - start)} ms`);
    if (paired) assert.ok(near(await middle(page, 330), ORANGE), 'the other half keeps its original background');
    await until(page, () => document.querySelector('[data-feedback-page="2"]')?.textContent.includes('Page two'), null, { what: 'the new study layer' });
    if (engineX) {
      await page.evaluate(() => { window.__rxDump = null; __rx.dump(); });
      await until(page, () => !!window.__rxDump, null, { what: 'the view cache' });
      const original = await page.evaluate(() => __rxDump.kept.find(v => v.startsWith('o:'))?.slice(2).split(','));
      assert.ok(original?.includes('1'), 'updating the second page preserves its original texture');
      await page.keyboard.press('b');
      for (let i = 0; i < 40 && !near(await middle(page, x), ORANGE); i++) await sleep(30);
      assert.ok(near(await middle(page, x), ORANGE), 'the original returns without the new lettering');
    }
    assert.equal(await page.evaluate(() => window.__same === true), true);
  });

  test(`${name}: a translation under way is offered, and a page finished while it is read shows its translation in place`, { skip: !chromePath() }, async (t) => {
    const gid = String(Number(GID) + (engineX ? 1 : 0));
    await seed(gid);
    const page = await reader(t, { engineX, gid, view: 'translate', display: 'image' });
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('reader-engine-x')), engineX, 'the engine asked for');
    assert.equal(await page.evaluate(() => document.getElementById('translateSeg')?.hasAttribute('data-missing') ?? false), false, 'the translation view offered while it runs');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('shiori:readerView'))), 'translate', 'the view kept');
    assert.ok(near(await middle(page), ORANGE), 'a page not yet translated shows its original');
    const counter = await page.evaluate(() => document.getElementById('pageCounter').textContent.trim());
    await finish(page, gid, 2, 'image');
    // every sample until it shows: the original or the translation, never neither
    const seen = [];
    for (let k = 0; k < 80; k++) {
      const c = await middle(page);
      seen.push(c);
      if (near(c, BLUE)) break;
      await sleep(60);
    }
    assert.ok(near(seen.at(-1), BLUE), `page 2's translation shows: ${JSON.stringify(seen.at(-1))}`);
    assert.ok(seen.every((c) => near(c, ORANGE) || near(c, BLUE)), `nothing but the page meanwhile: ${JSON.stringify(seen.filter((c) => !near(c, ORANGE) && !near(c, BLUE)))}`);
    assert.equal(await page.evaluate(() => window.__same === true), true, 'not loaded again');
    assert.equal(await page.evaluate(() => document.getElementById('pageCounter').textContent.trim()), counter, 'the same page');
    // a page further on, finished: shown translated when turned to
    await finish(page, gid, 3, 'image');
    await sleep(1200);
    await page.keyboard.press('ArrowRight');
    await until(page, () => document.getElementById('pageCounter').textContent.trim().startsWith('3'), null, { what: 'page 3' });
    for (let k = 0; k < 40 && !near(await middle(page), BLUE); k++) await sleep(60);
    assert.ok(near(await middle(page), BLUE), 'page 3 shows its translation');
    await finish(page, gid, 3, 'replacement');
    const start = performance.now();
    let colour;
    do { colour = await middle(page); } while (!near(colour, [153, 85, 153]) && performance.now() - start < 2000);
    assert.ok(near(colour, [153, 85, 153]), 'a replacement appears without waiting for progress or job completion');
    t.diagnostic(`saved replacement to screen ${Math.round(performance.now() - start)} ms`);
  });

  test(`${name}: a translation under way shown as text, each page's text and clean page come together as it is finished`, { skip: !chromePath() }, async (t) => {
    const gid = String(Number(GID) + (engineX ? 3 : 2));
    await seed(gid);
    const page = await reader(t, { engineX, gid, view: 'translate', display: 'text' });
    assert.ok(near(await middle(page), ORANGE), 'the original first');
    await finish(page, gid, 2, 'text');
    for (let k = 0; k < 80 && !near(await middle(page), GREEN); k++) await sleep(60);
    assert.ok(near(await middle(page), GREEN), 'the clean page shows');
    await until(page, () => [...document.querySelectorAll('.page-wrap')].some((w) => /Live 2/.test(w.textContent)), null, { what: 'page 2\'s text' });
    // A layered result arrives in two frames. A job may end after this one page.
    await page.evaluate(async (gid) => {
      const { storeTranslatedPage } = await import('/app/js/translate.js');
      await storeTranslatedPage(gid, 2, new Uint8Array(), null, { job: 'layers' });
    }, gid);
    assert.ok(near(await middle(page), GREEN), 'keeps previous result until layers arrive');
    await page.evaluate(async (gid) => {
      const { storeStudyPage } = await import('/app/js/translate.js');
      const c = new OffscreenCanvas(800, 1150), g = c.getContext('2d');
      g.fillStyle = '#48c'; g.fillRect(0, 0, 800, 1150);
      await storeStudyPage(gid, 2, { bg: await c.convertToBlob(), page: { w: 800, h: 1150 }, bubbles: [
        { box: { x: .2, y: .2, w: .6, h: .1 }, region: { x: .15, y: .15, w: .7, h: .2 },
          tr: 'Updated', src: 'やあ', style: { fontSize: 40, fg: [0, 0, 0] } },
      ] }, 'layers');
    }, gid);
    const started = performance.now();
    for (let k = 0; k < 40 && !near(await middle(page), BLUE); k++) await sleep(40);
    assert.ok(near(await middle(page), BLUE), 'new layers shown without a job status');
    t.diagnostic(`stored layers to screen ${Math.round(performance.now() - started)} ms`);
    await until(page, () => [...document.querySelectorAll('.page-wrap')].some(w => w.textContent.includes('Updated')), null, { what: 'the updated text' });
    await page.keyboard.press('b');
    await page.keyboard.press('t');
    for (let k = 0; k < 40 && !near(await middle(page), BLUE); k++) await sleep(40);
    assert.ok(near(await middle(page), BLUE), 'latest version after a rapid switch');
    assert.equal(await page.evaluate(() => window.__same === true), true, 'not loaded again');
  });
}
