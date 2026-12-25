import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { startServer, chromePath, openPage } from './harness.mjs';

const GALLERY = '1790000000301';
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await puppeteer.launch({ executablePath: chromePath(), headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--force-device-scale-factor=1'] });
  await seed(browser);
});
after(async () => { await browser?.close(); server?.close(); });

async function seed(instance) {
  const page = await openPage(instance, origin);
  await page.goto(origin + '/tasks');
  await page.evaluate(async gid => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Scrollbar layout fixture' }, numPages: 2 });
    for (const [index, height] of [200, 1500].entries()) {
      const canvas = new OffscreenCanvas(600, height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#789';
      ctx.fillRect(0, 0, canvas.width, height);
      await api.pages.put(gid, index + 1, await canvas.convertToBlob({ type: 'image/png' }));
    }
  }, GALLERY);
  await page.close();
}

async function fresh(t, route, instance = browser) {
  const page = await openPage(instance, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.evaluateOnNewDocument(() => {
    localStorage.removeItem('shiori:customScrollbar');
    localStorage.setItem('shiori-reader-pin', '1');
    for (const [key, value] of Object.entries({ readerMode: 'single', readerFitMode: 'off', readerPageZoom: 1 })) {
      localStorage.setItem('shiori:' + key, JSON.stringify(value));
    }
  });
  await page.goto(origin + route);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function overflow(page, value) {
  await page.evaluate(async value => {
    document.body.style.minHeight = '300vh';
    document.documentElement.style.overflowY = value;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, value);
}

const geometry = (page, selectors) => page.evaluate(selectors => {
  const root = document.documentElement;
  return {
    content: selectors.map(selector => {
      const { x, width } = document.querySelector(selector).getBoundingClientRect();
      return { x, width };
    }),
    padding: parseFloat(getComputedStyle(document.body).paddingRight),
    nativeWidth: parseFloat(getComputedStyle(root).getPropertyValue('--page-scrollbar-width')),
    occupied: innerWidth - root.clientWidth,
    clientWidth: root.clientWidth, scrollWidth: root.scrollWidth,
    // (A phone's bar floats: the strip it stands in, its gap kept.)
    headerRight: document.querySelector('header, #topbar')?.getBoundingClientRect().right ?? root.clientWidth,
  };
}, selectors);

for (const [route, selectors] of [
  ['/library', ['.header-right', '.toolbar', '#grid']],
  ['/settings', ['.settings-page', '.content']],
  [`/overview?g=${GALLERY}`, ['.header-right', '.ov-wrap', '.series-cover']],
]) {
  test(`${route.split('?')[0]} content stays aligned while the navbar reaches the edge`, { skip: !chromePath() }, async t => {
    const page = await fresh(t, route);
    await page.waitForSelector(selectors.at(-1));
    for (const width of route === '/settings' ? [1280, 480] : [1280]) {
      await page.setViewport({ width, height: 900 });
      await overflow(page, 'hidden');
      const short = await geometry(page, selectors);
      assert.equal(short.padding, short.nativeWidth);
      assert.ok(short.nativeWidth > 0);
      assert.equal(short.headerRight, short.clientWidth, 'navbar background fills the compensation');
      assert.equal(short.scrollWidth, short.clientWidth, 'compensation must not cause horizontal overflow');
      await overflow(page, 'auto');
      const tall = await geometry(page, selectors);
      assert.equal(tall.padding, 0);
      assert.equal(tall.occupied, short.nativeWidth);
      assert.deepEqual(tall.content, short.content, 'content must not move or reflow');
      assert.equal(tall.headerRight, tall.clientWidth);
      assert.equal(tall.scrollWidth, tall.clientWidth);
      await overflow(page, 'hidden');
      assert.deepEqual(await geometry(page, selectors), short, 'removing the scrollbar restores padding');
    }
  });
}

test('reader images and controls stay aligned across page sizes, modes and pinning', { skip: !chromePath() }, async t => {
  const page = await fresh(t, `/reader?g=${GALLERY}&page=1`);
  await page.waitForFunction(() => document.querySelector('#mainImg').naturalWidth > 0);
  const selectors = ['#modeToggle', '#bottombar', '#mainImg'];
  const short = await geometry(page, selectors);
  assert.equal(short.occupied, 0);
  assert.equal(short.padding, short.nativeWidth);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('#mainImg').naturalHeight === 1500);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const tall = await geometry(page, selectors);
  assert.equal(tall.occupied, short.nativeWidth);
  assert.deepEqual(tall.content, short.content);
  assert.equal(tall.scrollWidth, tall.clientWidth, 'default page width must fit beside the scrollbar');
  for (const pinned of [false, true]) {
    await page.evaluate(pinned => {
      if (document.body.classList.contains('reader-unpinned') === pinned) document.getElementById('readerPinBtn').click();
    }, pinned);
    for (const mode of ['single', 'double', 'strip']) {
      await page.evaluate(mode => document.getElementById('mode' + mode[0].toUpperCase() + mode.slice(1)).click(), mode);
      const image = mode === 'single' ? '#mainImg' : mode === 'double' ? '#doubleInner .dImg' : '#stripView .page-img';
      await overflow(page, 'hidden');
      const before = await geometry(page, ['#modeToggle', '#bottombar', image]);
      await overflow(page, 'auto');
      const after = await geometry(page, ['#modeToggle', '#bottombar', image]);
      assert.deepEqual(after.content, before.content, `${mode}, pinned ${pinned}`);
      assert.equal(before.headerRight, before.clientWidth);
      assert.equal(after.headerRight, after.clientWidth);
    }
  }
});

test('at a fractional display scale the side controls and the reader dialogs stay put as the scrollbar comes and goes', { skip: !chromePath() }, async t => {
  // At 1.25 the scrollbar is 15.2px wide, which the window's whole-pixel sizes read as 15 or 16.
  const scaled = await puppeteer.launch({ executablePath: chromePath(), headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--force-device-scale-factor=1.25'] });
  await seed(scaled);
  const page = await fresh(t, `/reader?g=${GALLERY}&page=1`, scaled);
  t.after(() => scaled.close());
  await page.evaluate(() => localStorage.setItem('shiori-reader-nav', 'side'));
  await page.reload();
  await page.waitForFunction(() => document.body.classList.contains('reader-side-nav') && document.querySelector('#mainImg').naturalWidth > 0);
  // Reader settings and the keys list are drawn beside the frame by the one page, once opened (their
  // button, then their box).
  const shortcuts = async () => {
    await page.evaluate(() => document.getElementById('snKeys').click());
    await page.waitForSelector('[data-reader-part="keys"]');
    const at = await page.$eval('#keybindBox', (box) => { const { left, right } = box.getBoundingClientRect(); return [left, right]; });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-reader-part="keys"]'));
    return at;
  };
  const settings = async () => {
    await page.evaluate(() => document.getElementById('snSettings').click());
    await page.waitForSelector('[data-reader-part="settings"]');
    const at = await page.$eval('#readerSettingsBox', (box) => { const { left, right } = box.getBoundingClientRect(); return [left, right]; });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-reader-part="settings"]'));
    return at;
  };
  const edges = async () => ({ ...(await page.evaluate(() => {
    const rect = sel => document.querySelector(sel).getBoundingClientRect();
    // The rail across the top, centred: in the width the pages keep, a scrollbar beside them or not.
    const root = document.documentElement.dataset;
    [root.snPos, root.snAlign] = ['top', 'center'];
    const topCentre = rect('#snRail').left;
    [root.snPos, root.snAlign] = ['right', 'start'];
    return {
      scrollbar: innerWidth > document.documentElement.clientWidth,
      edges: { pill: rect('#snChapter').right, rail: rect('#snRail').right, topCentre, sideZoom: rect('#sideZoom').right },
    };
  })), settings: await settings(), shortcuts: await shortcuts() });
  await overflow(page, 'hidden');
  const short = await edges();
  await overflow(page, 'auto');
  const tall = await edges();
  assert.deepEqual([short.scrollbar, tall.scrollbar], [false, true]);
  // Within a layout unit (1/64 px): what's left is rounding, not a shift.
  [short.edges.settingsLeft, short.edges.settingsRight] = short.settings;
  [tall.edges.settingsLeft, tall.edges.settingsRight] = tall.settings;
  [short.edges.shortcutsLeft, short.edges.shortcutsRight] = short.shortcuts;
  [tall.edges.shortcutsLeft, tall.edges.shortcutsRight] = tall.shortcuts;
  for (const [name, edge] of Object.entries(short.edges)) {
    assert.ok(Math.abs(edge - tall.edges[name]) < 1 / 64, `${name} moved from ${edge} to ${tall.edges[name]}`);
  }
});

// Short, the reader settings once scrolled as a whole, the scrollbar down the box's outside on the
// backdrop. The tab shown scrolls under the header now, its scrollbar inside its frame; beside that
// scrollbar a place button still stands in only as far as its picker needs.
test("in a short window the reader settings' tab scrolls inside its frame, and a place button keeps its picker's room beside the scrollbar", { skip: !chromePath() }, async t => {
  const page = await fresh(t, `/reader?g=${GALLERY}&page=1`);
  await page.evaluate(() => localStorage.setItem('shiori-reader-nav', 'side'));
  await page.reload();
  await page.waitForFunction(() => document.body.classList.contains('reader-side-nav'));
  await page.evaluate(() => document.getElementById('snSettings').click());
  await page.waitForSelector('[data-reader-part="settings"]');
  await page.$eval('[data-rs-tab="display"]', el => el.click());
  for (const [width, moves] of [[900, false], [420, true]]) {
    await page.setViewport({ width, height: 420 });
    const at = await page.evaluate(() => {
      const rect = el => el.getBoundingClientRect();
      const box = document.getElementById('readerSettingsBox'), panel = document.querySelector('[role="tabpanel"]:not([data-hidden])');
      const btn = document.getElementById('readerNavPlace');
      btn.scrollIntoView({ block: 'center' });
      const b = rect(btn);
      return { boxScrolls: box.scrollHeight > box.clientHeight, panelScrolls: panel.scrollHeight > panel.clientHeight,
        scrollbar: panel.offsetWidth - panel.clientWidth - 2,   // less its borders
        rights: [rect(box).right, rect(document.querySelector('[data-rs="top"]')).right, rect(panel).right],
        room: document.documentElement.clientWidth - (b.left + b.right) / 2,   // the dialog's layer: the window less its scrollbar
        inset: rect(btn.closest('[data-rs="section"]')).right - b.right };
    });
    assert.deepEqual([at.boxScrolls, at.panelScrolls], [false, true], `${width}px: the tab scrolls, not the box`);
    assert.ok(at.scrollbar > 0, `${width}px: a scrollbar shows`);
    assert.ok(at.rights.every(r => r === at.rights[0]), `${width}px: the header and the tab reach the box's edge, the scrollbar inside them: ${at.rights}`);
    assert.equal(at.inset > 0.01, moves, `${width}px: moved in by ${at.inset}px with ${at.room}px of room`);
    if (moves) assert.ok(Math.abs(at.room - 71) < 0.02, `${width}px: just the picker's room beside the scrollbar, ${at.room}px`);
  }
});

test('custom overlays clear compensation and disabling them restores it',{ skip: !chromePath() }, async t => {
  const page = await fresh(t, '/library');
  // (The one page draws the library's toolbar once the route's chunk has come, after `load`: under the
  // whole suite's load the test read it before it was there.)
  await page.waitForSelector('.toolbar');
  await overflow(page, 'hidden');
  const native = await geometry(page, ['.toolbar']);
  await page.evaluate(async () => {
    localStorage.setItem('shiori:customScrollbar', 'true');
    (await import('/app/js/scrollbar.js')).applyScrollbarPreference();
  });
  await overflow(page, 'hidden');
  const short = await geometry(page, ['.toolbar']);
  assert.equal(short.padding, 0);
  assert.equal(short.nativeWidth, 0);
  await overflow(page, 'auto');
  assert.deepEqual((await geometry(page, ['.toolbar'])).content, short.content);
  await page.evaluate(async () => {
    localStorage.setItem('shiori:customScrollbar', 'false');
    (await import('/app/js/scrollbar.js')).applyScrollbarPreference();
  });
  await overflow(page, 'hidden');
  assert.deepEqual(await geometry(page, ['.toolbar']), native);
});

test('zero-width native scrollbars use the full page without compensation', { skip: !chromePath() }, async t => {
  // Chrome's headless hidden-scrollbar mode provides the same zero-width geometry as overlays.
  const overlayBrowser = await puppeteer.launch({ executablePath: chromePath(), headless: true });
  const page = await fresh(t, '/library', overlayBrowser);
  t.after(() => overlayBrowser.close());
  await overflow(page, 'hidden');
  const short = await geometry(page, ['.toolbar', '#grid']);
  assert.equal(short.padding, 0);
  assert.equal(short.nativeWidth, 0);
  await overflow(page, 'auto');
  const tall = await geometry(page, ['.toolbar', '#grid']);
  assert.equal(tall.occupied, 0);
  assert.equal(tall.padding, 0);
  assert.deepEqual(tall.content, short.content);
});
