// ui-dropdowns.browser.mjs — every dropdown in the app is one of two kinds, drawn one way
// (src/components/ui/dropdown.ts; the owner, 2026-12-07: "there are only 2 types of dropdown in the app,
// connected and unconnected"). Each is opened where it is used and measured against the header's page
// menu's list, in every look:
//   standing (the Import menu, a menu under its button, a right-click's menu, a checklist, the search's
//     suggestions): the same frame (line, rounding, ground, shadow), rows as far inside it and rounded
//     the same, the row under the pointer lit the same, as far off what opened it; and, opened by a
//     press, unrolling as the page menu's does as it opens and as it closes (the suggestions show with
//     the typing, at once);
//   joined (Settings' language): the same line and shadow, rows and lit row, and unrolling.
// The motion is read with the page's animations slowed tenfold (CDP), so a frame of it is never missed.
// That no other dropdown can be made: app/tests/dropdowns.test.mjs.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOOKS = [['classic', 'dark'], ['marshmallow', 'light'], ['mochi', 'dark']];
const SEARCH = '[data-specimen="header-search"][data-variant="library"][data-specimen-state="rest"]';

async function open(path, [theme, mode]) {
  const page = await openPage(browser, origin);
  await page.setViewport({ width: 1280, height: 900 });
  await page.evaluateOnNewDocument((theme, mode) => { localStorage.setItem('shiori-theme', theme); localStorage.setItem('shiori-mode', mode); }, theme, mode);
  await page.goto(origin + path, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

// What a list does as it opens or closes: whether its clip runs, and the transition it has for it.
const motion = (page, timeout) => until(page, () => {
  const el = document.querySelector('[data-measured]');
  return !!el?.getAnimations().some((a) => a.transitionProperty === 'clip-path' && a.playState === 'running');
}, undefined, { timeout, what: 'the clip running' }).then(() => true, () => false).then((running) => page.evaluate((running) => {
  const el = document.querySelector('[data-measured]'), s = el && getComputedStyle(el);
  return s ? { running, property: s.transitionProperty, duration: s.transitionDuration, easing: s.transitionTimingFunction } : { running, gone: true };
}, running));

// Opens a dropdown, reads it at rest, lights its first row, closes it.
//   show   what opens it; list: the list, open; row: a row of it; first: what comes first in it (its
//   first row, or a menu's title); opener: what it stands off (null: none, a right-click's); unrolls:
//   whether it is opened by a press.
async function measure(page, { show, list, row, first = row, opener = null, unrolls = true }) {
  const cdp = await page.createCDPSession();
  await cdp.send('Animation.enable');
  const rate = (playbackRate) => cdp.send('Animation.setPlaybackRate', { playbackRate });
  await rate(unrolls ? 0.1 : 1);
  await show();
  await until(page, (sel) => { const el = document.querySelector(sel); el?.setAttribute('data-measured', ''); return !!el; }, list, { what: `${list} shown` });
  const opening = unrolls ? await motion(page, 3000) : null;
  await rate(1);
  await until(page, () => !document.querySelector('[data-measured]').getAnimations().length, undefined, { what: `${list} open, still` });
  const look = await page.evaluate((row, first, opener) => {
    const el = document.querySelector('[data-measured]'), s = getComputedStyle(el), r = el.getBoundingClientRect();
    const f = el.querySelector(first).getBoundingClientRect(), fs = getComputedStyle(el.querySelector(row));
    const o = opener && document.querySelector(opener).getBoundingClientRect();
    const round = (v) => Math.round(v * 100) / 100;
    return {
      line: [s.borderLeftColor, s.borderLeftWidth, s.borderLeftStyle], shadow: s.boxShadow, ground: s.backgroundColor,
      corners: [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius],
      // What comes first: how far inside the list's edge (left, top); a row's rounding, padding and easing.
      inset: [round(f.left - r.left), round(f.top - r.top)],
      row: [fs.borderTopLeftRadius, fs.paddingLeft, fs.paddingTop, fs.transitionProperty, fs.transitionDuration, fs.transitionTimingFunction],
      gap: o ? round(r.top >= o.bottom ? r.top - o.bottom : o.top - r.bottom) : null,
    };
  }, row, first, opener);
  await page.hover(`[data-measured] ${row}`);
  await sleep(350);
  const lit = await page.$eval(`[data-measured] ${row}`, (el) => { const s = getComputedStyle(el); return [s.backgroundColor, s.color]; });
  await rate(unrolls ? 0.1 : 1);
  await page.keyboard.press('Escape');
  const closing = unrolls ? await motion(page, 3000) : null;
  await rate(1);
  // (Gone, or left in the page closed: a select's.)
  await until(page, () => { const el = document.querySelector('[data-measured]'); return !el || (!el.hasAttribute('data-open') && !el.getAnimations().length); }, undefined, { what: `${list} closed`, timeout: 5000 });
  await page.evaluate(() => document.querySelector('[data-measured]')?.removeAttribute('data-measured'));
  await cdp.detach();
  return { ...look, lit, opening, closing };
}

const pick = (m, keys) => Object.fromEntries(keys.map((k) => [k, m[k]]));
const LOOK = ['line', 'shadow', 'ground', 'corners', 'inset', 'row', 'lit'];

// The header's menu in two pieces: the ground each takes under the pointer fills its end of the outline, so
// its corners are the outline's inner ones, whatever a look rounds them to (the owner, 2026-12-24).
for (const look of LOOKS) {
  test(`the page menu's two pieces keep the outline's corners (${look.join(' ')})`, { skip: !chromePath() }, async () => {
    const page = await open('/settings', look);
    await until(page, () => !!document.querySelector('.app-header .page-nav [data-slot="select-trigger"]'), null, { what: 'the page menu' });
    const [outline, name, chevron] = await page.$eval('.app-header .page-nav', (el) => {
      // (A corner as drawn: two of one side share its height.)
      const drawn = (box, side) => { const s = getComputedStyle(box); return ['Top', 'Bottom'].map((v) => Math.min(parseFloat(s[`border${v}${side}Radius`]), box.getBoundingClientRect().height / 2)); };
      const line = parseFloat(getComputedStyle(el).borderLeftWidth);
      return [['Left', 'Right'].map((side) => drawn(el, side).map((r) => r - line)), drawn(el.querySelector('[data-slot="select-press"]'), 'Left'), drawn(el.querySelector('[data-slot="select-trigger"]'), 'Right')];
    });
    assert.deepEqual([name, chevron], outline);
    assert.deepEqual(page.problems, []);
    await page.close();
  });
}

for (const look of LOOKS) {
  test(`every dropdown is the page menu's list: one frame, rows, lit row, distance and unrolling (${look.join(' ')})`, { skip: !chromePath() }, async () => {
    // The reference, and Settings' joined list.
    let page = await open('/settings', look);
    await until(page, () => !!document.querySelector('.app-header .page-nav') && !!document.getElementById('langSelect'), null, { what: 'Settings' });
    const menu = await measure(page, { show: () => page.click('.app-header .page-nav [data-slot="select-trigger"]'), list: '[data-slot="select-list"][data-open]', row: '[data-slot="select-option"]', opener: '.app-header .page-nav' });
    const joined = await measure(page, { show: () => page.click('#langSelect'), list: '[data-slot="select-list"][data-open]', row: '[data-slot="select-option"]' });
    assert.deepEqual(page.problems, []);
    await page.close();

    // The page menu's list itself, as dropdown.ts has it: 4px off its box; it unrolls, and rolls up.
    assert.equal(menu.gap, 4, 'the page menu stands 4px off its box');
    assert.deepEqual([menu.opening.running, menu.closing.running, menu.opening.property], [true, true, 'clip-path'], 'the page menu unrolls as it opens and closes');
    const ROLL = { running: true, property: menu.opening.property, duration: menu.opening.duration, easing: menu.opening.easing };

    // The library's Import, under its button.
    page = await open('/', look);
    await until(page, () => !!document.getElementById('uploadCbzBtn'), null, { what: 'the library' });
    const importMenu = await measure(page, { show: () => page.click('#uploadCbzBtn'), list: '[data-slot="menu"][data-open]', row: '[data-slot="menu-item"]', opener: '#uploadCbzBtn' });
    assert.deepEqual(page.problems, []);
    await page.close();

    // The menus and the suggestions as /components has them working.
    page = await open('/components', look);
    await until(page, () => document.title === 'Shiori — Components' && !!document.querySelector('[data-specimen-open="context"]'), null, { what: 'the components page' });
    const scrollTo = (sel) => page.$eval(sel, (el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await scrollTo('[data-specimen-open="menu"]');
    const folder = await measure(page, { show: () => page.click('[data-specimen-open="menu"]'), list: '[data-specimen-menu="folder"][data-open]', row: '[data-slot="menu-item"]', opener: '[data-specimen-open="menu"]' });
    await scrollTo('[data-specimen-open="checklist"]');
    const checklist = await measure(page, { show: () => page.click('[data-specimen-open="checklist"]'), list: '[data-specimen-menu="checklist"][data-open]', row: '[data-slot="menu-checkbox-item"]', opener: '[data-specimen-open="checklist"]' });
    await scrollTo('[data-specimen-open="context"]');
    const context = await measure(page, {
      show: async () => {
        const at = await page.$eval('[data-specimen-open="context"]', (el) => { const r = el.getBoundingClientRect(); return { x: r.left + 20, y: r.top + 20 }; });
        await page.mouse.move(at.x, at.y);   // (puppeteer's click alone is not taken as a right-click there)
        await page.mouse.click(at.x, at.y, { button: 'right' });
      },
      list: '[data-specimen-menu="context"][data-open]', row: '[data-slot="menu-item"]', first: '[data-slot="menu-title"]',
    });
    await scrollTo(SEARCH);
    const suggestions = await measure(page, { show: () => page.$eval('#searchClear', (b) => b.click()), list: '#searchSuggest', row: '[data-slot="listbox-option"]', first: '[data-slot="eyebrow"]', opener: SEARCH, unrolls: false });
    assert.deepEqual(page.problems, []);
    await page.close();

    const standing = { 'the Import menu': importMenu, 'a menu under its button': folder, 'a checklist': checklist, 'a right-click\'s menu': context, 'the search\'s suggestions': suggestions };
    for (const [name, m] of Object.entries(standing)) {
      assert.deepEqual(pick(m, LOOK), pick(menu, LOOK), `${look.join(' ')}: ${name} drawn as the page menu's list`);
      // (Base UI places a menu on a whole device pixel, floating-ui's rounding: off a box that stands on half a
      // pixel, half a pixel further at most. The page menu's list is placed by CSS, on its box's own fraction.)
      if (m.gap !== null) assert.ok(Math.abs(m.gap - menu.gap) <= 0.5, `${look.join(' ')}: ${name} as far off what opened it (${m.gap}, the page menu's ${menu.gap})`);
      if (m.opening) assert.deepEqual([m.opening, m.closing], [ROLL, ROLL], `${look.join(' ')}: ${name} unrolls and rolls up as the page menu's list`);
    }
    // The suggestions show and go with the typing, at once.
    assert.equal(suggestions.opening, null);
    // Joined: its own ground and the corners its box gives it; the rest as the page menu's list.
    const JOINED = ['line', 'shadow', 'inset', 'row', 'lit'];
    assert.deepEqual(pick(joined, JOINED), pick(menu, JOINED), `${look.join(' ')}: the joined list's line, rows and lit row as the page menu's list`);
    assert.deepEqual([joined.opening, joined.closing], [ROLL, ROLL], `${look.join(' ')}: the joined list unrolls and rolls up as the page menu's list`);
  });
}
