// reader-settings.browser.mjs — Reader settings (the top bar's gear, or the rail's): what each of the
// reader's keys does while it is open, how it opens and closes and where the focus goes, the tab it
// opens on, its box under a slow CPU (its top never moves; what shows never changes after its first
// frame), and that leaving the reader with it open, or a picker open, leaves nothing; a step of a
// slider, or of the page zoom they show, draws again only what changed. Whether it is open is read from
// what draws it (S below).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const GALLERY = '1790000000991';
const COUNT = 8;
let server, origin, browser;

// What draws the dialog.
const S = {
  open: '[data-reader-part="settings"]',
  top: '[data-rs="top"]',
  close: '#readerSettingsClose',
  tab: (name) => `[role="tab"][data-rs-tab="${name}"]`,
  panel: (name) => `[data-rs-panel="${name}"]`,
  heading: '[data-rs-panel="reading"] [data-rs="heading"]',
  picker: '#rsPicker',
  cell: '#rsPicker [data-edge]',
};

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ gid, count }) => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Settings fixture' }, numPages: count });
    const canvas = new OffscreenCanvas(600, 900);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#89a';
    ctx.fillRect(0, 0, 600, 900);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    for (let n = 1; n <= count; n++) await api.pages.put(gid, n, blob);
  }, { gid: GALLERY, count: COUNT });
  await page.close();
});

after(async () => { await browser?.close(); server?.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reader(t, { mode = 'single', nav = 'top', at = 2, fit = 'height', commits = false } = {}) {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.setViewport({ width: 1280, height: 900 });
  if (commits) await page.evaluateOnNewDocument(countCommits);
  await page.evaluateOnNewDocument((o) => {
    if (sessionStorage.getItem('fixture-set')) return;
    sessionStorage.setItem('fixture-set', '1');
    sessionStorage.setItem('fixture', JSON.stringify(o));
    localStorage.setItem('shiori-reader-nav', o.nav);
    localStorage.setItem('shiori-reader-pin', '1');
    localStorage.setItem('shiori-reader-side-pin', '1');
    localStorage.setItem('shiori:readerMode', JSON.stringify(o.mode));
    localStorage.setItem('shiori:readerFitMode', JSON.stringify(o.fit));
    localStorage.setItem('shiori:readerPageZoom', '1');
    localStorage.setItem('shiori:readerThumbsOpen', 'false');
    localStorage.setItem('shiori:readerView', '"off"');
    localStorage.setItem('shiori:readerCoverOffset', 'false');
  }, { mode, nav, fit });
  await page.goto(`${origin}/reader?g=${GALLERY}&page=${at}`, { waitUntil: 'load' });
  await until(page, () => [...document.querySelectorAll('#stripView img[src], #mainImg, .dImg')].some((img) => img.naturalWidth > 0)
    && getComputedStyle(document.getElementById('loadingScreen')).display === 'none', null, { what: 'a page drawn' });
  await sleep(300);
  return page;
}
// React's commits, as its devtools see them (a stand-in for their hook, installed before the app starts:
// React reports every commit to it, production builds included): for each, how many components drew
// again (function, class, forwardRef and memo fibers that did work, walked only where the commit went).
function countCommits() {
  const COMPONENT = new Set([0, 1, 11, 14, 15]), PERFORMED = 1;
  globalThis.__commits = [];
  const count = (root) => {
    let rendered = 0;
    const stack = [root.current];
    while (stack.length) {
      const f = stack.pop();
      if (!f) continue;
      if (COMPONENT.has(f.tag) && (f.flags & PERFORMED)) rendered++;
      if (f.sibling) stack.push(f.sibling);
      if (f.child && (!f.alternate || f.child !== f.alternate.child)) stack.push(f.child);
    }
    return rendered;
  };
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map(), supportsFiber: true, isDisabled: false,
    inject(r) { const id = this.renderers.size + 1; this.renderers.set(id, r); return id; },
    onCommitFiberRoot(_id, root) { globalThis.__commits.push(count(root)); },
    onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, onScheduleFiberRoot() {}, checkDCE() {},
  };
}
// The commits a step makes: what `act` sets off, up to a frame after it and a little more.
async function commitsOf(page, act) {
  const from = await page.evaluate(() => globalThis.__commits.length);
  await act();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))));
  return page.evaluate((from) => globalThis.__commits.slice(from), from);
}
const isOpen = (page) => page.evaluate((sel) => !!document.querySelector(sel), S.open);
// Opened by a press of the pointer on its button, as a person opens it.
async function openSettings(page, tab) {
  const button = await page.evaluate(() => (document.body.classList.contains('reader-side-nav') ? '#snSettings' : '#readerSettingsBtn'));
  await page.click(button);
  await until(page, (sel) => !!document.querySelector(sel), S.open, { what: 'reader settings' });
  if (tab) await page.click(S.tab(tab));
}
test('double strip can be picked in settings, persists and returns to the pair containing the page', { skip: !chromePath() }, async t => {
  const page = await reader(t, { at: 4, fit: 'width' });
  await openSettings(page, 'reading');
  await page.click('[data-reader-mode="double-strip"]');
  await page.click(S.close);
  const paired = () => until(page, () => {
    if (document.querySelector('#modeToggle').dataset.state !== 'double-strip') return false;
    const a = __rowRect(3), b = __rowRect(4);
    return a && b && a.top === b.top && a.right <= b.left && a.top > -1 && a.top < 80;
  }, null, { what: 'the third and fourth pages sharing a row' });
  await paired();
  await page.reload({ waitUntil: 'load' });
  await paired();
  await page.click('#modeStrip');
  await until(page, () => __rowRect(3).bottom <= __rowRect(4).top, null, { what: 'separate rows' });
  await page.click('#modeDoubleStrip');
  await paired();
});

test('the tap preview paints over the page and under the top bar, side controls and progress', { skip: !chromePath() }, async t => {
  for (const nav of ['top', 'side']) {
    const page = await reader(t, { nav });
    await openSettings(page, 'pages');
    const backdrop = () => page.$eval('[data-slot="dialog-backdrop"]', el => +getComputedStyle(el).opacity);
    const normal = await backdrop();
    await page.hover('.tap-map');
    await page.waitForSelector('.tap-hint', { visible: true });
    // Inspect actual paint order. A negative z-index inside the dialog still covers the reader.
    const session = await page.createCDPSession();
    const { documents: [{ nodes, layout }], strings } = await session.send('DOMSnapshot.captureSnapshot', {
      computedStyles: [], includePaintOrder: true,
    });
    await session.detach();
    const order = name => {
      const i = layout.nodeIndex.findIndex(n => nodes.attributes[n]?.some((a, k, attrs) =>
        (strings[a] === 'id' || strings[a] === 'class') && strings[attrs[k + 1]]?.split(' ').includes(name)));
      assert.ok(i >= 0, name + ' is drawn');
      return layout.paintOrders[i];
    };
    const preview = order('tap-hint');
    assert.ok(preview > order('mainImg'), 'the preview covers the artwork');
    for (const ui of ['bottombar', nav === 'side' ? 'snRail' : 'topbar', 'readerSettingsBox']) {
      assert.ok(order(ui) > preview, ui + ' stays above the preview');
    }
    assert.equal(await backdrop(), 0);
    await page.hover(S.top);
    assert.equal(await backdrop(), normal);
    await page.click(S.close);
    assert.equal(await page.$('.tap-hint'), null);
  }
});

test('tap settings preview the layout, save it per reading mode and show a hint on reopen', { skip: !chromePath() }, async t => {
  const page = await reader(t);
  await openSettings(page, 'pages');
  const zones = () => page.$$eval('.tap-map [data-action]', cells => cells.map(c => +c.dataset.action));
  assert.deepEqual(await zones(), [-1, 0, 1]);
  for (const selector of ['#readerTapLayout', '#readerTapInvert']) {
    await page.hover(selector);
    assert.equal(await page.$eval(selector, el => getComputedStyle(el).cursor), 'pointer');
  }
  await page.click('#readerTapLayout');
  await page.waitForSelector('[role="option"]', { visible: true });
  assert.ok(await page.$$eval('[role="option"]', rows => rows.every(el => getComputedStyle(el).cursor === 'pointer')));
  await page.evaluate(() => [...document.querySelectorAll('[role="option"]')].at(-1).click());
  await until(page, () => document.querySelectorAll('.tap-map > *').length === 1, null, { what: 'disabled diagram' });
  assert.deepEqual(await zones(), [0]);
  await page.$eval('#readerTapOverlay', el => el.parentElement.querySelector('[role="switch"]').click());
  await page.click(S.close);
  await page.evaluate(() => document.getElementById('modeStrip').click());
  await openSettings(page, 'pages');
  assert.deepEqual(await zones(), [-1,-1,0,1,1]);
  await page.click('#readerTapInvert');
  await page.waitForSelector('[role="option"]', { visible: true });
  await page.evaluate(() => [...document.querySelectorAll('[role="option"]')].at(-1).click());
  await until(page, () => JSON.parse(localStorage.getItem('shiori:readerTapStrip'))?.invert === 'both', null, { what: 'strip inversion' });
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('shiori:readerTapPages')).layout), 'disabled');
  await page.reload();
  await page.waitForSelector('.tap-hint');
  assert.equal(await page.$$eval('.tap-hint > *', a => a.length), 5);
  await page.waitForSelector('.tap-hint', { hidden: true, timeout: 4000 });
});

// What the reader shows: everything a key below changes.
const state = (page) => page.evaluate(() => ({
  mode: document.getElementById('modeToggle').dataset.state,
  page: document.getElementById('pageCounter').textContent.trim(),
  zoom: document.documentElement.style.getPropertyValue('--page-zoom'),   // (the side controls' figure is set again as they open: A4)
  fit: document.body.classList.contains('reader-fit-width') ? 'width' : document.body.classList.contains('reader-fit-height') ? 'height' : 'off',
  thumbs: document.body.classList.contains('thumbs-open'),
  hidden: document.body.classList.contains('reader-controls-hidden') || document.documentElement.classList.contains('reader-controls-hidden'),
  unpinned: document.body.classList.contains('reader-unpinned') || document.body.classList.contains('reader-nav-auto'),
  cover: localStorage.getItem('shiori:readerCoverOffset'),
  scroll: Math.round(scrollY),
}));

test("keys with reader settings open: each of the reader's keys does what it does with them closed, and they stay open", { skip: !chromePath() }, async (t) => {
  // Each key, from the same start, once with the settings closed and once with them open: opened by the
  // pointer, and a press on nothing in the box (its first heading), so that no control has the focus.
  const KEYS = [['2'], ['3'], ['ArrowRight'], ['d'], ['ArrowLeft'], ['a'], [' '], ['End'], ['Home'], ['='], ['-'], ['e'], ['q'],
    ['Shift', 'E'], ['Shift', 'Q'], ['c'], ['g'], ['x'], ['n']];
  const page = await reader(t);
  for (const keys of KEYS) {
    const press = async () => {
      for (const k of keys) await page.keyboard.down(k);
      for (const k of [...keys].reverse()) await page.keyboard.up(k);
      await sleep(250);
      return state(page);
    };
    const reset = async () => {
      await page.evaluate(() => {   // the fixture's settings again: a key's change is saved
        const o = JSON.parse(sessionStorage.getItem('fixture'));
        for (const [k, v] of Object.entries({ 'shiori:readerMode': o.mode, 'shiori:readerFitMode': o.fit, 'shiori:readerPageZoom': 1, 'shiori:readerThumbsOpen': false, 'shiori:readerCoverOffset': false })) localStorage.setItem(k, JSON.stringify(v));
        localStorage.setItem('shiori-reader-pin', '1');
        localStorage.setItem('shiori-reader-side-pin', '1');
      });
      await page.goto(`${origin}/reader?g=${GALLERY}&page=2`, { waitUntil: 'load' });   // (the address follows the page)
      await until(page, () => document.getElementById('mainImg')?.naturalWidth > 0, null, { what: 'the reader' });
      await sleep(300);
    };
    await reset();
    const closed = await press();
    await reset();
    await openSettings(page);
    await page.click(S.heading);
    await sleep(150);
    const open = await press();
    assert.deepEqual(open, closed, `${keys.join('+')}: with the settings open as with them closed`);
    assert.equal(await isOpen(page), true, `${keys.join('+')}: the settings stay open`);
  }
  // K plays and stops in the strip; I opens page properties over them; ? puts the keys list in their place.
  await page.evaluate(() => { localStorage.setItem('shiori:readerMode', '"strip"'); localStorage.setItem('shiori:readerFitMode', '"off"'); localStorage.setItem('shiori-reader-pin', '1'); });
  await page.reload({ waitUntil: 'load' });
  await until(page, () => document.querySelector('#stripView img[src]')?.naturalWidth > 0, null, { what: 'the strip' });
  await sleep(300);
  await openSettings(page, 'reading');
  await page.keyboard.press('k');
  await until(page, () => document.getElementById('snAuto')?.classList.contains('is-on') || document.getElementById('autoBtn').getAttribute('aria-pressed') === 'true', null, { what: 'auto-play' });
  await page.keyboard.press('k');
  await page.keyboard.press('i');
  await until(page, () => !!document.querySelector('[data-reader-part="properties"]'), null, { what: 'page properties' });
  await page.keyboard.press('Escape');
  await until(page, async () => !(await import('/app/js/reader-properties.js')).propertiesOpen(), null, { what: 'page properties closed' });
  assert.equal(await isOpen(page), true, 'Escape closed page properties alone');
  await page.keyboard.press('?');
  await until(page, () => !!document.querySelector('[data-reader-part="keys"]'), null, { what: 'the keys list' });
  assert.equal(await isOpen(page), false, 'the keys list in their place');
});

test('reader settings open on the tab last shown, focus on their close button; closed by the keyboard the focus goes back to their button, after a mouse nowhere', { skip: !chromePath() }, async (t) => {
  for (const nav of ['top', 'side']) {
    const page = await reader(t, { nav });
    const button = nav === 'side' ? 'snSettings' : 'readerSettingsBtn';
    const focus = () => page.evaluate(() => ({ id: document.activeElement?.id || document.activeElement?.tagName, ring: !!document.querySelector(':focus-visible') }));
    await openSettings(page);
    assert.equal(await page.$eval(S.tab('reading'), (tab) => tab.getAttribute('aria-selected')), 'true', `${nav}: Reading first`);
    assert.deepEqual(await focus(), { id: S.close.slice(1), ring: false }, `${nav}: opened by the pointer, the close button has the focus, no ring`);
    await page.click(S.tab('pages'));
    await page.click(S.close);
    await until(page, (sel) => !document.querySelector(sel), S.open, { what: 'closed' });
    assert.deepEqual(await focus(), { id: 'BODY', ring: false }, `${nav}: closed by the pointer, the focus nowhere`);
    await openSettings(page);
    assert.equal(await page.$eval(S.tab('pages'), (tab) => tab.getAttribute('aria-selected')), 'true', `${nav}: open on the tab last shown`);
    await page.keyboard.press('Escape');
    await until(page, (sel) => !document.querySelector(sel), S.open, { what: 'closed by Escape' });
    // From the keyboard: Tab to the button, Enter; Escape closes, the focus back on the button.
    await page.keyboard.press('Tab');
    await page.focus(`#${button}`);
    await page.keyboard.press('Enter');
    await until(page, (sel) => !!document.querySelector(sel), S.open, { what: 'opened by Enter' });
    assert.deepEqual(await focus(), { id: S.close.slice(1), ring: true }, `${nav}: opened by a key, the close button rung`);
    await page.keyboard.press('Escape');
    await until(page, (sel) => !document.querySelector(sel), S.open, { what: 'closed by Escape' });
    assert.equal((await focus()).id, button, `${nav}: the focus back on the button that opened them`);
  }
});

test('a step of a slider draws again only its row, in one commit; a step of the page zoom only the zoom\'s field', { skip: !chromePath() }, async (t) => {
  // The whole box is about 310 components: a step that drew it again (as every step did before) is far
  // past these bounds. A slider's row is 9; the zoom's field 16 over two commits, the second Base UI's
  // number field setting its own text after the value it is given.
  const page = await reader(t, { commits: true });
  await openSettings(page, 'reading');
  const slider = '#readerGap input[type="range"]';
  await until(page, (sel) => !!document.querySelector(sel), slider, { what: 'a slider' });
  await page.focus(slider);
  for (let k = 0; k < 6; k++) {
    const was = await page.$eval(slider, (i) => i.value);
    const got = await commitsOf(page, () => page.keyboard.press(k < 3 ? 'ArrowRight' : 'ArrowLeft'));
    assert.notEqual(await page.$eval(slider, (i) => i.value), was, `step ${k + 1} moved the slider`);
    assert.equal(got.length, 1, `step ${k + 1}: one commit (${got.join(', ')})`);
    assert.ok(got[0] <= 12, `step ${k + 1}: ${got[0]} components drawn again, not the box`);
  }
  await page.click(S.heading);
  const fitShown = () => page.$eval('[data-reader-fit][data-pressed]', (b) => b.dataset.readerFit).catch(() => 'none');
  for (const key of ['=', '=', '-']) {
    const [zoom, fit] = [await page.evaluate(() => document.documentElement.style.getPropertyValue('--page-zoom')), await fitShown()];
    const got = await commitsOf(page, () => page.keyboard.press(key));
    assert.notEqual(await page.evaluate(() => document.documentElement.style.getPropertyValue('--page-zoom')), zoom, `${key} zoomed`);
    assert.ok(got.length >= 1 && got.length <= 2, `${key}: ${got.length} commits`);
    // The first step from a fit also sets the fit to none (its cards about 20 more).
    const drawn = got.reduce((a, b) => a + b, 0), bound = (await fitShown()) === fit ? 24 : 44;
    assert.ok(drawn <= bound, `${key}: ${drawn} components drawn again (fit ${fit}), not the box`);
  }
});

test('the box under a CPU six times slower, the first opening and the next: its top never moves and what shows never changes after its first frame, at each tab', { skip: !chromePath() }, async (t) => {
  for (const nav of ['top', 'side']) {
    const page = await reader(t, { nav });
    await (await page.createCDPSession()).send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const watch = () => page.evaluate((S) => new Promise((resolve) => {
      const seen = []; const t0 = performance.now();
      const tick = () => {
        const top = document.querySelector(S.top), panel = document.querySelector('[data-rs-panel]:not([inert])');
        if (top && panel && top.getBoundingClientRect().height) {
          const key = `${top.getBoundingClientRect().top},${top.getBoundingClientRect().height},${panel.getBoundingClientRect().bottom}`;
          if (seen.at(-1) !== key) seen.push(key);
        }
        if (performance.now() - t0 < 1500) requestAnimationFrame(tick); else resolve(seen);
      };
      requestAnimationFrame(tick);
    }), S);
    const tops = [];
    for (const time of ['first', 'next']) {
      const seen = watch();
      await openSettings(page);
      const frames = await seen;
      assert.equal(frames.length, 1, `${nav}, ${time} opening: the box changed after it showed: ${frames.join(' → ')}`);
      tops.push(frames[0].split(',')[0]);
      for (const tab of ['pages', 'display', 'reading']) {
        const shown = watch();
        await page.click(S.tab(tab));
        const at = await shown;
        assert.ok(at.length <= 2, `${nav}, ${time}, ${tab}: more than one change: ${at.join(' → ')}`);
        tops.push(...at.map((k) => k.split(',')[0]));
      }
      await page.keyboard.press('Escape');
      await until(page, (sel) => !document.querySelector(sel), S.open, { what: 'closed' });
    }
    assert.equal(new Set(tops).size, 1, `${nav}: the top stayed: ${[...new Set(tops)]}`);
  }
});

test('leaving the reader with reader settings open, a picker open, or after both were opened and closed, leaves nothing of them', { skip: !chromePath() }, async (t) => {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('shiori-reader-nav', 'side');
    localStorage.setItem('shiori-reader-side-pin', '1');
    localStorage.setItem('shiori:readerMode', JSON.stringify('single'));
    localStorage.setItem('shiori:readerThumbsOpen', 'false');
  });
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await until(page, () => !!document.getElementById('tkList'), null, { what: 'Tasks' });
  for (const how of ['open', 'picker', 'closed']) {
    await page.evaluate((href) => { const a = Object.assign(document.createElement('a'), { href }); document.body.append(a); a.click(); a.remove(); }, `/reader?g=${GALLERY}&page=2`);
    await until(page, () => document.getElementById('mainImg')?.naturalWidth > 0, null, { what: 'the reader' });
    await sleep(300);
    await openSettings(page, 'display');
    if (how !== 'open') {
      await page.click('#readerNavPlace');
      await until(page, (sel) => document.querySelectorAll(sel).length > 0, S.cell, { what: 'the picker' });
    }
    if (how === 'closed') {
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await until(page, (sel) => !document.querySelector(sel), S.open, { what: 'closed' });
    }
    await page.goBack();
    await until(page, () => !document.querySelector('.reader-frame') && !!document.getElementById('tkList'), null, { what: 'Tasks again' });
    await sleep(300);
    const left = await page.evaluate((S) => ({
      dialog: document.querySelectorAll(`${S.open}, ${S.picker}, [data-reader-part], [data-slot="dialog-backdrop"], [data-slot="dialog-viewport"]`).length,
      cells: document.querySelectorAll('[data-edge]').length,
    }), S);
    assert.deepEqual(left, { dialog: 0, cells: 0 }, `left ${how}`);
  }
});

// On a phone the reader's settings are a sheet at the window's foot (plans/reader-spec.md), where a
// thumb reaches them: as tall as their tallest tab, so their top stays where it is from tab to tab and
// every tab reaches the sheet's foot. (Made the one page's Dialog, they stood in the window's middle,
// 85px from its foot at 390×844: the Dialog's own phone form.)
test('on a phone reader settings are a sheet at the window\'s foot: its top where it was from tab to tab, every tab reaching its foot', { skip: !chromePath() }, async (t) => {
  const page = await reader(t);
  await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true });
  await sleep(400);
  await page.tap('#readerSettingsBtn').catch(() => page.evaluate(() => document.getElementById('readerSettingsBtn').click()));
  await until(page, (sel) => !!document.querySelector(sel), S.open, { what: 'reader settings' });
  const seen = {};
  for (const tab of ['reading', 'pages', 'display']) {
    await page.evaluate((sel) => document.querySelector(sel).click(), S.tab(tab));
    await until(page, (sel) => document.querySelector(sel)?.getAttribute('aria-selected') === 'true', S.tab(tab), { what: `the ${tab} tab` });
    await sleep(150);
    seen[tab] = await page.evaluate((top, panel) => {
      const a = document.querySelector(top).getBoundingClientRect(), b = document.querySelector(panel).getBoundingClientRect();
      return { top: Math.round(a.top), left: Math.round(a.left), right: Math.round(innerWidth - a.right), foot: Math.round(innerHeight - b.bottom), joined: Math.abs(b.top - a.bottom) < 1 };
    }, S.top, S.panel(tab));
  }
  const { reading } = seen;
  assert.deepEqual([reading.left, reading.right, reading.foot, reading.joined], [8, 8, 8, true], 'the sheet 8px from the window\'s sides and its foot');
  assert.ok(reading.top > 100, `its top ${reading.top}px down: not the whole window`);
  assert.deepEqual([seen.pages, seen.display], [reading, reading], 'the same box at every tab');
});
