import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { KnownDevices } from 'puppeteer-core';
import { startServer, chromePath, launch, openPage, pageShown, until } from './harness.mjs';

const gid = '1790000000796';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(origin + '/library');
  await page.evaluate(async gid => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Turns' }, numPages: 8, translated: true });
    const canvas = new OffscreenCanvas(600, 860), ctx = canvas.getContext('2d');
    for (let n = 1; n <= 8; n++) {
      canvas.width = n === 7 ? 300 : 600;   // a narrow page beside the final one
      ctx.fillStyle = ['#cd3322', '#23994c', '#2244ce', '#eab922'][(n - 1) % 4];
      ctx.fillRect(0, 0, 600, 860);
      const blob = await canvas.convertToBlob();
      await api.pages.put(gid, n, blob);
      await api.derived.putStudy(gid, n, { bg: blob, page: { w: canvas.width, h: 860 }, bubbles: [
        { box: { x: .2, y: .12, w: .6, h: .16 }, region: { x: .15, y: .1, w: .7, h: .2 },
          src: '文', tr: 'Page ' + n, style: { fontSize: 36, fg: [255,255,255] } },
      ] });
    }
  }, gid);
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

async function open(t, engine, mode, extra = {}, device = null) {
  const p = await openPage(browser, origin);
  t.after(() => p.close());
  if (device?.userAgent) await p.emulate(device);
  else await p.setViewport(device?.viewport || { width: 900, height: 800, hasTouch: true });
  await p.evaluateOnNewDocument(({ engine, mode, extra }) => {
    window.__rxTest = 'geometry';
    const settings = {
      devMode: 1, readerEngineX: engine !== 'classic', readerEngineXBackend: engine, readerMode: mode, readerCoverOffset: false,
      readerNavDirection: 'ltr', readerPageDirection: 'ltr', readerFitMode: mode === 'strip' ? 'width' : 'height',
      readerThumbsOpen: false, readerDim: 0, readerSmoothScroll: true, readerView: 'off',
      readerStudyOriginal: 'text', readerStudyDisplay: 'text', readerTranslateDisplay: 'text',
      readerTapPages: {}, readerTapStrip: {}, readerTapOverlay: false, ...extra,
    };
    for (const [key, value] of Object.entries(settings)) localStorage.setItem('shiori:' + key, JSON.stringify(value));
  }, { engine, mode, extra });
  await p.goto(origin + '/reader?g=' + gid + '&page=1');
  await pageShown(p);
  if (engine !== 'classic') {
    await until(p, () => window.__rx?.drawn(1), null, { what: 'first page' });
    await p.evaluate(() => __rx.dump());
    await until(p, () => window.__rxDump?.backend, null);
    assert.equal(await p.evaluate(() => __rxDump.backend), engine);
  }
  await wait(500);
  if (extra.readerView) await p.waitForSelector(extra.readerView === 'study' ? '.bubble-box' : '.study-text.plain', { timeout: 4000 });
  return p;
}

async function counter(p, n) {
  await until(p, n => parseInt(document.getElementById('pageCounter').textContent) === n, n, { timeout: 3000, what: 'page ' + n });
}
async function colours(p, withInk = false) {
  const shot = await p.screenshot({ captureBeyondViewport: false, encoding: 'base64' });
  return p.evaluate(async ({ data, withInk }) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]));
    const g = new OffscreenCanvas(900, 400).getContext('2d');
    g.drawImage(image, 0, 0);
    if (withInk) {
      for (const x of [130, 580]) {
        const data = g.getImageData(x, 155, 190, 100).data;
        let white = 0;
        for (let i = 0; i < data.length; i += 4) if (Math.min(data[i], data[i+1], data[i+2]) > 230) white++;
        if (white < 60) throw new Error('missing translated text around x=' + x);
      }
    }
    return [120, 285, 615, 780].map(x => {
      const [r, g1, b] = g.getImageData(x, 399, 1, 1).data;
      return Math.min(r, g1, b) > 235 ? 'white' : r > 175 && g1 > 130 ? 'yellow' : r > 165 ? 'red' : g1 > 120 ? 'green' : b > 165 ? 'blue' : 'empty';
    });
  }, { data: shot, withInk });
}

for (const engine of ['classic', 'webgpu', 'webgl2']) for (const rtl of [false, true]) {
  test(engine + ' double strip turns by paired rows, keeps the cover and its blank ' + (rtl ? 'RTL' : 'LTR'), { skip: !chromePath() }, async t => {
    const p = await open(t, engine, rtl ? 'double-strip' : 'single', { readerPageDirection: rtl ? 'rtl' : 'ltr',
      readerView: rtl ? 'translate' : 'study', readerFitMode: 'width', readerSmoothScroll: false });
    if (!rtl) await p.keyboard.press('4');
    const check = async (n, a, b) => {
      await counter(p, n);
      await until(p, ({ n, rtl, blank }) => {
        if (document.getElementById('modeToggle').dataset.state !== 'double-strip') return false;
        if (window.__rx && (!__rx.drawn(n) || (!blank && !__rx.drawn(n + 1)))) return false;
        const left = __rowRect(n), right = __rowRect(n + 1);
        return left && left.top > -2 && left.top < 65 && (blank ? right.top > left.top + 200 :
          Math.abs(left.top - right.top) < 1 && (rtl ? right.right < left.left : left.right < right.left));
      }, { n, rtl, blank: b === 'white' }, { timeout: 4000, what: 'row at ' + n });
      await wait(130);
      assert.deepEqual(await colours(p), rtl ? [b, b, a, a] : [a, a, b, b]);
    };
    await check(1, 'red', 'green');
    await p.keyboard.press('ArrowRight');
    await check(3, 'blue', 'yellow');
    await p.mouse.move(555, 440);
    await p.mouse.down();
    await p.mouse.wheel({ deltaY: 120 });
    await check(5, 'red', 'green');
    await p.mouse.wheel({ deltaY: -120 });
    await p.mouse.up();
    await check(3, 'blue', 'yellow');
    await p.keyboard.press('c');
    await check(2, 'green', 'blue');
    await p.keyboard.press('c');
    await check(3, 'blue', 'yellow');
    await p.keyboard.press('Home');
    await check(1, 'red', 'green');
    await p.keyboard.press('c');
    await check(1, 'red', 'white');
    await p.keyboard.press('ArrowRight');
    await check(2, 'green', 'blue');
    await p.keyboard.press('3');
    await counter(p, 2);
    await p.keyboard.press('4');
    await check(2, 'green', 'blue');
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('shiori:readerMode'))), 'double-strip');
    assert.deepEqual(p.problems, []);
  });
}

for (const engine of ['webgpu', 'webgl2']) {
  test(engine + ' double strip splits odd widths at the shared pixel edge', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'double-strip', {
      readerFitMode: 'width', readerPageGap: 0, readerProgressPosition: 'bottom',
    }, { viewport: { width: 901, height: 600 } });
    await until(p, () => __rx.drawn(1) && __rx.drawn(2), null);
    await p.evaluate(() => { window.__rxDump = null; __rx.dump(); });
    await until(p, () => window.__rxDump?.quads.length >= 2, null);
    const widths = await p.evaluate(() => __rxDump.quads.slice(0, 2).map(([i, w]) => [w, __rxDump.sizes[i][0]]));
    assert.deepEqual(widths, [[451, 451], [450, 450]]);
    assert.deepEqual(p.problems, []);
  });
}

// Watch for a preview or a frame containing pages from both spreads.
// The counter alone changes before the picture even on an animated turn.
async function checkTransition(p, action, page, animated) {
  await p.evaluate(() => {
    window.sawSlide = false;
    const sample = () => {
      const pages = window.__rx?.drawnList();
      const per = window.__rx?.mode === 'double' ? 2 : 1;
      if (pages ? pages.some(n => n <= per) && pages.some(n => n > per) : document.querySelector('.turn-preview'))
        window.sawSlide = true;
      window.sampleFrame = requestAnimationFrame(sample);
    };
    sample();
  });
  await action();
  await counter(p, page);
  await wait(350);
  const slide = await p.evaluate(() => {
    cancelAnimationFrame(window.sampleFrame);
    return window.sawSlide;
  });
  assert.equal(slide, animated, 'transition to page ' + page);
}

for (const engine of ['classic', 'webgpu', 'webgl2']) {
  for (const dir of ['ltr', 'rtl']) {
    test(engine + ' ' + dir + ' cover offset keeps the cover first and re-pairs around the same page', { skip: !chromePath() }, async t => {
      const p = await open(t, engine, 'double', { readerPageDirection: dir, readerPageGap: 12, readerView: 'study' });
      async function spread(n, first, second) {
        await counter(p, n);
        const expected = [first, first, second, second];
        if (dir === 'rtl') expected.reverse();
        let actual;
        for (let k = 0; k < 10; k++) {
          actual = await colours(p);
          if (actual.every((v, i) => v === expected[i])) break;
          await wait(50);
        }
        assert.deepEqual(actual, expected, 'spread at ' + n);
        assert.equal(await p.evaluate(() => window.__pageRects().length), second === 'white' ? 1 : 2);
      }
      await spread(1, 'red', 'green');
      await p.keyboard.press('c');
      await spread(1, 'red', 'white');
      if (dir === 'ltr') {
        // Halfway through a swipe the cover itself is already offscreen.
        // Its white back still fills the left half of the window.
        await p.mouse.move(690, 400);
        await p.mouse.down();
        await p.mouse.move(240, 400, { steps: 10 });
        await wait(150);
        assert.deepEqual(await colours(p), ['white', 'white', 'green', 'green']);
        await p.mouse.up();
        await wait(330);
      } else await p.keyboard.press('Space');
      await spread(2, 'green', 'blue');
      await p.keyboard.press('Space');
      await spread(4, 'yellow', 'red');
      for (let k = 0; k < 2; k++) {
        await p.keyboard.press('c');
        await spread(3, 'blue', 'yellow');
        await p.keyboard.press('c');
        await spread(4, 'yellow', 'red');
      }
      await p.keyboard.press('End');
      await spread(8, 'yellow', 'white');
      await p.keyboard.press('Home');
      await spread(1, 'red', 'white');
      assert.deepEqual(p.problems, []);
    });
  }
  test(engine + ' cover offset keeps a tall spread at the same scroll position', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'double', { readerCoverOffset: true, readerFitMode: 'width' },
      { viewport: { width: 900, height: 400 } });
    await p.keyboard.press('Space');
    await counter(p, 2);
    await until(p, () => __pageRects().length === 2 && __pageRects()[0].height > 530, null, { what: 'tall second spread' });
    await wait(150);   // Classic lands at the top once the new images have loaded.
    await p.evaluate(() => window.scrollTo(0, 130));
    await until(p, () => scrollY === 130 && (!window.__rx || __rx.box(2)?.y < -90), null, { what: 'scroll into the second spread' });
    const pageTop = () => p.evaluate(() => __pageRects()[0].top);
    const top = await pageTop();
    for (const n of [1, 2, 1, 2]) {
      await p.keyboard.press('c');
      await counter(p, n);
      await wait(100);
      assert.ok(Math.abs(await pageTop() - top) <= 1);
      assert.equal(await p.evaluate(() => scrollY), 130);
    }
  });

  test(engine + ' fit-height hover preview and clicks divide a portrait page into thirds', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'single', {}, { viewport: { width: 1600, height: 800 } });
    const box = await p.evaluate(() => {
      if (window.__rx) return __rx.box(1);
      const r = document.getElementById('mainImg').getBoundingClientRect();
      return { x: r.left, w: r.width };
    });
    const left = Math.round(box.x + box.w / 4), right = Math.round(box.x + box.w * .75);
    assert.ok(left > 1600 / 3 && right < 3200 / 3, 'both clicks are in the middle third of the window');
    await p.evaluate(() => document.getElementById('readerSettingsBtn').click());
    await p.waitForSelector('#readerSettingsBox');
    await p.click('[data-rs-tab="pages"]');
    const hint = '.tap-preview';
    const opacity = () => p.$eval('[data-rs="top"]', el => +getComputedStyle(el).opacity);
    assert.equal(await opacity(), 1);
    await p.hover('.tap-zones h3');
    await p.waitForSelector(hint, { visible: true });
    await until(p, ({ x, w }) => {
      const zone = document.querySelector('.tap-preview [data-action="0"]');
      const r = zone.getBoundingClientRect();
      return Math.abs(r.left - x - w / 3) < 1 && Math.abs(x + w - r.right - w / 3) < 1;
    }, box, { what: 'a third of the artwork on both sides of the menu' });
    assert.ok(await opacity() > 0 && await opacity() < 1);
    assert.deepEqual(await p.$eval(hint, el => [el.offsetWidth, el.offsetHeight, getComputedStyle(el).pointerEvents]), [1600,800,'none']);
    await p.click('#readerTapInvert');
    await p.waitForSelector('[role="option"]', { visible: true });
    const options = await p.$$('[role="option"]');
    await wait(250);   // let the list unroll before clicking a row
    await options[1].hover();
    assert.ok(await opacity() < 1, 'preview stays while using the list');
    await options[1].click();
    await p.hover('.tap-map');
    await until(p, () => document.querySelector('.tap-preview [data-action="1"]').getBoundingClientRect().left === 0,
      null, { what: 'inverted preview' });
    await p.hover('[data-rs="top"]');
    await p.waitForSelector(hint, { hidden: true });
    assert.equal(await opacity(), 1);
    await p.click('#readerSettingsClose');
    await until(p, () => !document.body.classList.contains('tap-settings'), null, { what: 'preview styles inactive' });
    await p.evaluate(() => { window.counterNode = document.getElementById('pageCounter').firstChild; });
    await p.mouse.click(left, 400);
    await counter(p, 2);
    assert.ok(await p.evaluate(() => window.counterNode === document.getElementById('pageCounter').firstChild));
    await p.mouse.click(right, 400);
    await counter(p, 1);
    assert.deepEqual(p.problems, []);
  });
  test(engine + ' mode toast follows actual mode and view changes without intercepting taps', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'single');
    const visible = '.reader-mode-toast [data-slot="status-pill"][data-shown]';
    const check = async text => {
      await until(p, ({ visible, text }) => document.querySelector(visible)?.textContent === text,
        { visible, text }, { what: 'mode toast ' + text, timeout: 2000 });
      assert.equal((await p.$$('[data-slot="status-pill"][data-shown]')).length, 1);
    };
    await p.keyboard.press('1');
    await wait(100);
    assert.equal(await p.$(visible), null, 'startup and repeating the same mode stay quiet');
    await p.keyboard.press('2');
    await check('Double page');
    await p.keyboard.press('3');
    await check('Scroll strip');
    await p.evaluate(() => document.getElementById('modeSingle').click());
    await check('Single page');
    await p.keyboard.press('t');
    await check('Translation');
    await p.keyboard.press('b');
    await check('Study mode');
    await p.evaluate(() => document.getElementById('studySeg').click());
    await check('Original');
    const pos = await p.$eval(visible, el => {
      const r = el.getBoundingClientRect();
      return [(r.left + r.right) / 2, innerHeight - r.bottom, getComputedStyle(el).pointerEvents];
    });
    assert.deepEqual(pos, [450, 28, 'none']);
    await p.evaluate(async () => {
      const { pageStatus } = await import('/app/js/reader-page-menu.js');
      pageStatus('Translating this page…', { busy: true });
    });
    await p.keyboard.press('t');
    await check('Translation');
    await wait(250);
    assert.ok(await p.$eval(visible, el => el.getBoundingClientRect().bottom < document.querySelector('.page-status.busy').getBoundingClientRect().top));
    await p.waitForSelector('.reader-mode-toast [data-slot="status-pill"]:not([data-shown])', { timeout: 2400 });
    assert.ok(await p.$('.has-page-status .page-status.busy.show'), 'the running translation still has its status');
    await p.evaluate(async () => (await import('/app/js/reader-page-menu.js')).clearPageStatus());
    assert.equal(await p.$('body.has-page-status'), null);
    assert.deepEqual(p.problems, []);
  });

  test(engine + ' tap options preview without saving, demo operates the reader and direction follows inversion', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'single', {
      readerTapPages: { layout: 'sides', invert: 'none' }, readerTapStrip: { invert: 'vertical' }, readerNavDirection: 'rtl',
    }, { viewport: { width: 1400, height: 940 } });
    const hint = '.tap-preview';
    const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('shiori:readerTapPages')));
    const direction = () => p.$eval('[data-nav-direction][data-pressed]', el => el.dataset.navDirection);
    const option = '[data-slot="select-list"][data-open] [role="option"]';
    const rows = async id => {
      await p.click(id);
      await p.waitForSelector(option, { visible: true, timeout: 3000 });
      await wait(250);
      return p.$$(option);
    };
    const preview = () => p.$eval(hint, el => Array.from(el.children, c => +c.dataset.action));
    const left = () => p.$eval(hint + ' [data-action="1"]', el => el.getBoundingClientRect().left);
    await p.evaluate(() => document.getElementById('readerSettingsBtn').click());
    await p.waitForSelector('#readerSettingsBox');
    await p.click('[data-rs-tab="pages"]');
    assert.equal(await direction(), 'ltr', 'explicit inversion wins over an old direction setting');
    const layouts = await rows('#readerTapLayout');
    await layouts[2].hover();
    await p.waitForSelector(hint, { visible: true });
    assert.deepEqual(await preview(), [0,-1,1]);
    await layouts[3].hover();
    assert.deepEqual(await preview(), [1,0,-1,1]);
    await p.hover('#readerTapLayout');
    assert.deepEqual(await preview(), [-1,0,1]);
    await layouts[5].hover();
    await p.keyboard.press('Escape');
    await p.waitForSelector(option, { hidden: true, timeout: 3000 });
    await p.hover('.tap-map');
    assert.deepEqual(await preview(), [-1,0,1]);
    assert.deepEqual(await saved(), { layout: 'sides', invert: 'none' });

    const inv = await rows('#readerTapInvert');
    await inv[1].hover();
    assert.equal(await left(), 0);
    assert.equal(await direction(), 'ltr');
    await inv[2].hover();
    assert.ok(await left() > 700);
    await inv[3].click();
    await p.waitForSelector(option, { hidden: true, timeout: 3000 });
    assert.equal(await direction(), 'rtl');
    assert.equal((await saved()).invert, 'both');
    await p.click('[data-nav-direction="rtl"]');
    assert.equal((await saved()).invert, 'horizontal');
    await p.click('[data-nav-direction="ltr"]');
    assert.equal((await saved()).invert, 'none');
    await (await rows('#readerTapInvert'))[2].click();
    await p.waitForSelector(option, { hidden: true, timeout: 3000 });
    assert.equal((await saved()).invert, 'vertical');
    assert.equal(await direction(), 'ltr');
    await p.click('[data-nav-direction="rtl"]');
    assert.equal((await saved()).invert, 'horizontal');
    assert.equal(await direction(), 'rtl');
    assert.equal(await p.$eval('[data-page-direction][data-pressed]', el => el.dataset.pageDirection), 'ltr');
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('shiori:readerTapStrip')).invert), 'vertical');

    await p.click('.tap-map [data-action="1"]');
    await counter(p, 2);
    await p.click('.tap-map [data-action="-1"]');
    await counter(p, 1);
    const hidden = () => p.evaluate(() => document.documentElement.classList.contains('reader-controls-hidden'));
    const start = await hidden();
    await p.click('.tap-map [data-action="0"]');
    assert.equal(await hidden(), !start);
    await p.click('.tap-map [data-action="0"]', { count: 2 });
    assert.equal(await hidden(), !start, 'the demo handles both menu clicks');
    await p.click('.tap-map [data-action="0"]');
    assert.equal(await hidden(), start);
    await p.click('#readerSettingsClose');
    await p.mouse.click(700, 440, { count: 2 });
    assert.equal(await hidden(), start, 'two menu clicks toggle twice');
    await p.keyboard.press('ArrowLeft');
    await counter(p, 2);
    await p.mouse.click(1200, 440);
    await counter(p, 1);
    assert.deepEqual(p.problems, []);
  });

  test(engine + ' the narrowest visible page sets the center zone in spreads and strips', { skip: !chromePath() }, async t => {
    for (const mode of ['double', 'strip']) {
      const p = await open(t, engine, mode, { readerFitMode: 'height', readerSmoothScroll: false },
        { viewport: { width: 1600, height: 800 } });
      await p.keyboard.press('End');
      await counter(p, mode === 'double' ? 7 : 8);
      if (mode === 'strip') {
        // On Engine X the counter leads the render worker and its scrollbar.
        await until(p, () => scrollY + innerHeight >= document.documentElement.scrollHeight - 4,
          null, { what: 'last strip page on screen', timeout: 3000 });
        await p.evaluate(() => window.scrollBy(0, -250));
      }
      const narrow = await until(p, mode => {
        const boxes = window.__rx ? [__rx.box(7), __rx.box(8)] :
          [...document.querySelectorAll(mode === 'double' ? '#doubleInner .dImg' :
            '#stripView .page-wrap[data-page="7"], #stripView .page-wrap[data-page="8"]')].map(el => {
              const r = el.getBoundingClientRect();
              return { y: r.top, w: r.width, h: r.height };
            });
        if (boxes.length !== 2 || !boxes.every(r => r && r.y < innerHeight && r.y + r.h > 0)) return false;
        const sizes = boxes.map(b => b.w);
        return Math.min(...sizes) * 1.5 < Math.max(...sizes) && Math.min(...sizes);
      }, mode, { what: 'two visible page widths in ' + mode, timeout: 4000 });
      await p.evaluate(() => document.getElementById('readerSettingsBtn').click());
      await p.waitForSelector('#readerSettingsBox');
      await p.click('[data-rs-tab="pages"]');
      await p.hover('.tap-map');
      const middle = '.tap-preview [data-action="0"]';
      await p.waitForSelector(middle, { visible: true });
      await until(p, ({ middle, narrow }) => Math.abs(document.querySelector(middle).getBoundingClientRect().width - narrow / 3) < 1,
        { middle, narrow }, { what: 'center third of the thinner page in ' + mode, timeout: 2500 });
      const y = await p.evaluate(() => scrollY);
      await p.click('.tap-map [data-action="-1"]');
      if (mode === 'double') await counter(p, 5);
      else await until(p, y => Math.abs(scrollY - (y - innerHeight * .75)) < 2, y, { what: 'demo strip step', timeout: 3000 });
      await p.click('.tap-map [data-action="1"]');
      if (mode === 'double') await counter(p, 7);
      else await until(p, y => Math.abs(scrollY - y) < 2, y, { what: 'reverse demo strip step', timeout: 3000 });
      assert.deepEqual(p.problems, []);
    }
  });
  test(engine + ' single tracks the cursor, snaps back, commits once and follows touch', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'single', { readerView: 'study' });
    await p.mouse.move(690, 400); await p.mouse.down(); await p.mouse.move(610, 400, { steps: 5 });
    await wait(120); await p.mouse.up(); await wait(280);
    await counter(p, 1);
    await p.mouse.move(690, 400); await p.mouse.down(); await p.mouse.move(240, 400, { steps: 10 });
    await wait(150);
    assert.deepEqual(await colours(p), ['red', 'empty', 'empty', 'green']);
    await p.mouse.up(); await wait(340);
    await counter(p, 2);
    assert.equal((await colours(p))[1], 'green');
    await p.touchscreen.touchStart(200, 400);
    await p.touchscreen.touchMove(380, 400);
    await p.touchscreen.touchMove(650, 400);
    await wait(140);
    assert.deepEqual(await colours(p), ['red', 'empty', 'empty', 'green']);
    await p.touchscreen.touchEnd(); await wait(340);
    await counter(p, 1);
    await checkTransition(p, () => p.touchscreen.tap(780, 400), 2, false);
    await checkTransition(p, () => p.keyboard.press('ArrowLeft'), 1, false);
    await p.mouse.move(440, 400);
    await checkTransition(p, () => p.mouse.wheel({ deltaY: 120 }), 2, false);
    await checkTransition(p, () => p.mouse.click(110, 400), 1, false);
    assert.deepEqual(p.problems, []);
  });
  test(engine + ' double turns by whole spreads with RTL swipes, taps and keys', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'double', { readerView: 'translate', readerNavDirection: 'rtl' });
    await p.mouse.move(160, 410); await p.mouse.down(); await p.mouse.move(610, 410, { steps: 8 });
    await wait(130);
    assert.deepEqual(await colours(p, true), ['yellow', 'yellow', 'red', 'red']);
    await p.mouse.up(); await wait(330);
    await counter(p, 3);
    await checkTransition(p, () => p.keyboard.press('ArrowRight'), 1, false);
    await checkTransition(p, () => p.mouse.click(110, 410), 3, false);
    assert.deepEqual(await colours(p), ['blue','blue','yellow','yellow']);
    assert.deepEqual(p.problems, []);
  });
  test(engine + ' phone taps and keys still slide pages', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'single', {}, KnownDevices['Pixel 5']);
    const { width, height } = p.viewport();
    await checkTransition(p, () => p.touchscreen.tap(Math.round(width * .8), Math.round(height / 2)), 2, true);
    await checkTransition(p, () => p.keyboard.press('ArrowLeft'), 1, true);
    assert.deepEqual(p.problems, []);
  });
  test(engine + ' rapid reversals and a held wheel take over an unfinished turn', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'single', { readerView: 'study' });
    await p.keyboard.press('ArrowRight');
    await wait(50);
    await p.keyboard.press('ArrowLeft');
    await wait(300);
    await counter(p, 1);
    assert.deepEqual(await colours(p), ['empty', 'red', 'red', 'empty']);
    await p.mouse.move(700, 400); await p.mouse.down(); await p.mouse.move(520, 400, { steps: 4 });
    await p.mouse.wheel({ deltaY: 120 });
    await counter(p, 2);
    await p.mouse.move(230, 400, { steps: 4 });
    await p.mouse.up();
    await wait(300);
    await counter(p, 2);
    assert.deepEqual(await colours(p), ['empty', 'green', 'green', 'empty']);
    assert.deepEqual(p.problems, []);
  });
  test(engine + ' disabled zones still allow swipes, with animation off or reduced', { skip: !chromePath() }, async t => {
    for (const reduce of [false, true]) {
      const p = await open(t, engine, 'single', { readerTapPages: { layout: 'disabled' }, readerSmoothScroll: reduce });
      if (reduce) await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await p.mouse.click(780, 410);
      await wait(280);
      await counter(p, 1);
      await p.mouse.move(690, 400); await p.mouse.down(); await p.mouse.move(240, 400, { steps: 6 });
      await wait(130);
      assert.deepEqual(await colours(p), ['empty', 'red', 'red', 'empty']);
      await p.mouse.up();
      await counter(p, 2);
      await wait(280);
      assert.deepEqual(await colours(p), ['empty', 'green', 'green', 'empty']);
      assert.deepEqual(p.problems, []);
    }
  });
  test(engine + ' strip ignores mouse drags including the click on release', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'strip', { readerSmoothScroll: false });
    const y = () => p.evaluate(() => scrollY);
    const hidden = () => p.evaluate(() => document.documentElement.classList.contains('reader-controls-hidden'));
    const start = await hidden();
    const drag = async (from, to) => {
      await p.mouse.move(from, 400);
      await p.mouse.down();
      await p.mouse.move(to, 400, { steps: 6 });
      await p.mouse.up();
      await wait(100);
    };
    await drag(150, 750);
    assert.equal(await y(), 0, 'releasing in Next must not advance the strip');
    await drag(150, 450);
    assert.equal(await hidden(), start, 'releasing in the menu zone must not toggle controls');
    await p.mouse.click(750, 400);
    await until(p, () => Math.abs(scrollY - 600) < 2, null, { what: 'a real click after a drag', timeout: 2500 });
    await drag(750, 150);
    assert.ok(Math.abs(await y() - 600) < 2, 'releasing in Previous must not move back');
    assert.deepEqual(p.problems, []);
  });
  test(engine + ' strip tap steps three quarters of the screen with independent inversion', { skip: !chromePath() }, async t => {
    const p = await open(t, engine, 'strip', { readerSmoothScroll: false, readerTapStrip: { invert: 'vertical' } });
    await p.touchscreen.tap(450, 150);
    await until(p, () => Math.abs(scrollY - 600) <= 2, null, { what: 'one strip tap', timeout: 2500 });
    await p.mouse.click(450, 660);
    await until(p, () => scrollY < 2, null, { what: 'reverse tap', timeout: 2500 });
    assert.deepEqual(p.problems, []);
  });
}
