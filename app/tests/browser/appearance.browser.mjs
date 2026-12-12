// appearance.browser.mjs — Settings → Appearance in a real browser. With nothing chosen the page is
// Classic, dark, in the default accent, with the full-width bar, solid borders and covers to the edge:
// the first value of each choice, on <html> from the first frame (start.js; v1.4.2, e5ea7ec: before
// it Classic was the absence of a theme). A theme chosen in Settings shows at once, is kept, and after a
// reload is on <html> before the first frame (the first script's doing), with its typeface and its
// palette; the tab's icon is the mascot in every theme (icons/shiori-logo.svg); dark or light is a
// choice of its own, which every theme has, Classic too; the reader keeps to the theme's dark palette in
// light mode. An accent is a choice every theme takes, Classic too. The floating navigation bar (a
// choice of its own: html[data-nav="floating"]) is a round bar 16px under the window's top and 24px
// from its sides (8 and 8 on a phone), held there as the page scrolls with nothing of the page showing
// over it or beside it, the same on every page, unmoved by a page scrollbar coming or going (at 1 and
// 1.25 device pixels a pixel, real scrollbars shown) or by a resize; Settings' side nav stands under
// it. And a library card is as tall as the next in every theme, and a page no taller than its window
// does not scroll. A card's tags are told apart by kind, in every theme: each on a ground of its own
// that is not the card's, its words readable on it; a female or male tag plain, with its mark in pink
// or blue; under the pointer a tag keeps its ground and is framed in its words' colour, and with Shift
// held it is the removal preview, mark and all. The focused search box's ring (an outline in the ring
// colour) is whole in every look, as thick above and below as at its sides. And in a theme's rounded
// boxes (one set of corners for every theme: themes.css) what scrolls still ends where the corners
// begin to curve (a dialog's contents, a select's rows), so the browser's scrollbar keeps to the
// straight side.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

let server, origin, browser;
const scaled = {};
const IDS = Array.from({ length: 12 }, (_, i) => String(1790000007001 + i));

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  for (const scale of [1, 1.25]) {
    scaled[scale] = await puppeteer.launch({ executablePath: chromePath(), headless: true, ignoreDefaultArgs: ['--hide-scrollbars'],
      args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions', `--force-device-scale-factor=${scale}`] });
  }
});
after(async () => { await browser?.close(); for (const b of Object.values(scaled)) await b.close(); server?.close(); });

// A library of twelve galleries (more than a window's height of cards), titles of one and of several lines.
async function seed(page) {
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async (ids) => {
    const api = await import('/app/js/api.js');
    for (const [i, gid] of ids.entries()) {
      const c = new OffscreenCanvas(300, 424); const x = c.getContext('2d'); x.fillStyle = `hsl(${i * 30} 60% 60%)`; x.fillRect(0, 0, 300, 424);
      const tags = [{ type: 'category', name: 'manga', url: '' }, ...(i % 2 ? [{ type: 'artist', name: 'someone', url: '' }] : []), ...Array.from({ length: i % 4 * 3 }, (_, n) => ({ type: 'tag', name: `tag ${n}`, url: '' }))];
      await api.meta.put({ galleryId: gid, title: { english: i % 3 ? `Gallery ${i}` : `Gallery ${i} with a long title that runs over more than the two lines a card shows at rest, whatever the typeface`, japanese: '', pretty: '' }, tags, numPages: 1 });
      await api.pages.put(gid, 1, await c.convertToBlob({ type: 'image/png' }));
    }
  }, IDS);
}
// A page of `browserOf` opened on `path` with `look` stored ({ theme, mode }; none: nothing stored).
async function open(browserOf, path, look = null, size = { width: 1280, height: 900 }, stored = null) {
  const page = await openPage(browserOf, origin);
  await page.setViewport(size);
  // (Settings kept in this browser before the page starts: the drawn scrollbars, for one.)
  if (stored) await page.evaluateOnNewDocument((stored) => { for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value); }, stored);
  if (look) await page.evaluateOnNewDocument((look) => { if (!sessionStorage.getItem('look-set')) { sessionStorage.setItem('look-set', '1'); localStorage.setItem('shiori-theme', look.theme); localStorage.setItem('shiori-mode', look.mode); } }, look);
  // What <html> carries in the page's first frame.
  await page.evaluateOnNewDocument(() => requestAnimationFrame(() => { window.__firstFrame = { ...document.documentElement.dataset }; }));
  await page.goto(origin + path, { waitUntil: 'load' });
  return page;
}
const library = (page, n = 12) => until(page, (n) => document.querySelectorAll('#grid > .card .card-thumb[src]').length === n && !!document.querySelector('.app-header .page-nav'), n, { what: 'the library' });
const settings = (page) => until(page, () => !!document.getElementById('navAppearance') && !!document.getElementById('aboutBtn'), null, { what: 'Settings' });
const look = () => {
  const html = document.documentElement, style = getComputedStyle(document.body);
  return { theme: html.dataset.theme ?? null, mode: html.dataset.mode ?? null, stored: [localStorage.getItem('shiori-theme'), localStorage.getItem('shiori-mode')],
    font: style.fontFamily.split(',')[0].replace(/["']/g, ''), ground: style.backgroundColor, scheme: getComputedStyle(html).colorScheme,
    icon: document.querySelector('link[rel="icon"]').getAttribute('href') };
};
const box = (selector) => { const b = document.querySelector(selector).getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map((v) => Math.round(v * 100) / 100); };
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
async function pick(page, label) {
  await page.click('#themeSelect');
  await page.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  await new Promise((r) => setTimeout(r, 300));   // (a press in the list's first moments is not taken as a choice)
  await (await page.evaluateHandle((label) => [...document.querySelectorAll('[data-slot="select-list"] [data-slot="select-option"]')].find((o) => o.textContent === label), label)).click();
  await until(page, () => !document.getElementById('themeSelect').hasAttribute('data-popup-open'), null, { what: 'the list closed' });
}

// What <html> carries with nothing chosen: the first value of each choice (start.js, appearance.ts).
const FIRST = { accent: 'default', nav: 'full', border: 'solid', cover: 'full' };
const ICON = 'icons/shiori-logo.svg';
// The floating bar, kept (a page opened with it in a shared browser leaves it there for the next test: a
// context of its own where that browser is shared).
const FLOATING = { 'shiori-nav': 'floating' };

test('nothing chosen: Classic, dark, the first of each choice on <html>; a theme chosen in Settings shows at once, is kept, and is there before the first frame of the next load', { skip: !chromePath() }, async () => {
  const page = await open(browser, '/settings');
  await settings(page);
  const classic = { theme: 'classic', mode: 'dark', stored: [null, null], font: 'Nunito', ground: 'rgb(13, 13, 15)', scheme: 'dark', icon: ICON };
  assert.deepEqual(await page.evaluate(look), classic);
  assert.deepEqual(await page.evaluate(() => window.__firstFrame), { frame: 'header', theme: 'classic', mode: 'dark', ...FIRST }, 'the first frame: the header\'s frame and the first of each choice');
  await page.click('#navAppearance');
  const mode = () => page.evaluate(() => ({ value: document.getElementById('modeToggle').dataset.value, disabled: [...document.querySelectorAll('#modeToggle [data-slot="toggle-group-item"]')].map((b) => b.disabled) }));
  assert.deepEqual(await mode(), { value: 'dark', disabled: [false, false] }, 'Classic has both modes');

  await pick(page, 'Marshmallow');
  assert.deepEqual(await page.evaluate(look), { theme: 'marshmallow', mode: 'dark', stored: ['marshmallow', 'dark'], font: 'Nunito', ground: 'rgb(16, 16, 16)', scheme: 'dark', icon: ICON });
  assert.deepEqual(await mode(), { value: 'dark', disabled: [false, false] });
  await page.click('#modeToggle [data-slot="toggle-group-item"]:nth-of-type(2)');
  await until(page, () => document.documentElement.dataset.mode === 'light', null, { what: 'light' });
  const marshmallow = { theme: 'marshmallow', mode: 'light', stored: ['marshmallow', 'light'], font: 'Nunito', ground: 'rgb(255, 241, 244)', scheme: 'light', icon: ICON };
  assert.deepEqual(await page.evaluate(look), marshmallow);

  await page.reload({ waitUntil: 'load' });
  await settings(page);
  assert.deepEqual(await page.evaluate(() => window.__firstFrame), { frame: 'header', theme: 'marshmallow', mode: 'light', ...FIRST }, 'on <html> in the first frame');
  assert.deepEqual(await page.evaluate(look), marshmallow);
  assert.equal(await page.evaluate(() => document.fonts.check('13px Nunito')), true, 'its typeface has come');

  await page.click('#navAppearance');
  await pick(page, 'Mochi');
  assert.deepEqual(await page.evaluate(look), { theme: 'mochi', mode: 'light', stored: ['mochi', 'light'], font: 'Nunito', ground: 'rgb(245, 242, 249)', scheme: 'light', icon: ICON }, 'the mode is its own choice: kept across themes');
  await pick(page, 'Classic');
  assert.deepEqual(await page.evaluate(look), { ...classic, mode: 'light', stored: ['classic', 'light'], ground: 'rgb(244, 244, 245)', scheme: 'light' }, 'back to Classic: in the mode kept, its light palette');
  // (The browser is the other tests' too: nothing of this choice is left in it.)
  await page.evaluate(() => { localStorage.removeItem('shiori-theme'); localStorage.removeItem('shiori-mode'); });
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('an accent chosen in Settings shows at once in everything of the brand\'s tone, the header\'s tile and the tab\'s icon; it is kept, there before the first frame of the next load, and every theme takes it', { skip: !chromePath() }, async () => {
  const page = await open(browser, '/settings', { theme: 'marshmallow', mode: 'dark' });
  await settings(page);
  await page.click('#navAppearance');
  const seen = () => page.evaluate(() => {
    const html = document.documentElement, probe = document.createElement('i'); document.body.append(probe);
    const colour = (value) => { probe.style.color = ''; probe.style.color = value; return getComputedStyle(probe).color; };
    const s = getComputedStyle(html), href = document.querySelector('link[rel="icon"]').getAttribute('href');
    const out = { attr: html.dataset.accent ?? null, stored: localStorage.getItem('shiori-accent'), primary: colour('var(--primary)'), words: colour('var(--primary-foreground)'), ring: colour('var(--ring)'), line: colour('var(--primary-line)'),
      tile: getComputedStyle(document.querySelector('.app-header .brand-icon')).backgroundColor, icon: href.startsWith('data:') ? decodeURIComponent(href).match(/<rect[^>]*fill="([^"]+)"/)?.[1] : href,
      select: document.getElementById('accentSelect').dataset.value, disabled: document.getElementById('accentSelect').matches(':disabled, [data-disabled]'), tint: s.getPropertyValue('--primary-tint').trim() };
    probe.hidden = true;
    return out;
  });
  const own = await seen();
  assert.deepEqual([own.attr, own.primary, own.tile, own.icon, own.select, own.disabled], ['default', 'rgb(237, 39, 84)', 'rgb(237, 39, 84)', ICON, 'default', false], 'none chosen: the default accent, the icon\'s own file');
  await page.click('#accentSelect');
  await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  await new Promise((r) => setTimeout(r, 300));
  await (await page.evaluateHandle(() => [...document.querySelectorAll('[data-slot="select-list"][data-open] [data-slot="select-option"]')].find((o) => /^Crimson/.test(o.textContent.trim())))).click();
  await until(page, () => document.documentElement.dataset.accent === 'crimson' && document.querySelector('link[rel="icon"]').getAttribute('href').startsWith('data:'), null, { what: 'the accent shown, the icon with it' });
  const crimson = { attr: 'crimson', stored: 'crimson', primary: 'rgb(209, 38, 95)', words: 'rgb(255, 255, 255)', tile: 'rgb(209, 38, 95)', icon: '#d1265f', select: 'crimson', disabled: false };
  const picked = await seen();
  assert.deepEqual(Object.fromEntries(Object.keys(crimson).map((k) => [k, picked[k]])), crimson, 'chosen');
  assert.ok(picked.ring !== own.ring && picked.line !== own.line && picked.tint.includes('#d1265f'), `its ring, line and tint are worked out from it (${picked.ring}, ${picked.line}, ${picked.tint})`);
  await page.reload({ waitUntil: 'load' });
  await settings(page);
  assert.equal(await page.evaluate(() => window.__firstFrame.accent), 'crimson', 'on <html> in the first frame of the next load');
  await until(page, () => document.querySelector('link[rel="icon"]').getAttribute('href').startsWith('data:'), null, { what: 'the icon in the accent' });
  const again = await seen();
  assert.deepEqual(Object.fromEntries(Object.keys(crimson).map((k) => [k, again[k]])), crimson, 'kept');
  // Classic takes it too.
  await page.evaluate(() => { localStorage.setItem('shiori-theme', 'classic'); dispatchEvent(new StorageEvent('storage', { key: null })); });
  await until(page, () => document.documentElement.dataset.theme === 'classic', null, { what: 'Classic' });
  const classic = await seen();
  assert.deepEqual(Object.fromEntries(Object.keys(crimson).map((k) => [k, classic[k]])), crimson, 'Classic');
  // (The browser is the other tests' too: nothing of this choice is left in it.)
  await page.evaluate(() => { localStorage.removeItem('shiori-accent'); localStorage.removeItem('shiori-theme'); localStorage.removeItem('shiori-mode'); });
  await page.close();
});

test('the reader keeps to the theme\'s dark palette in light mode', { skip: !chromePath() }, async () => {
  const page = await open(browser, '/tasks', { theme: 'mochi', mode: 'light' });
  await seed(page);
  await page.goto(`${origin}/reader?g=${IDS[0]}`, { waitUntil: 'load' });
  await until(page, () => document.documentElement.hasAttribute('data-reader') && !!document.querySelector('#topbar'), null, { what: 'the reader' });
  const read = await page.evaluate(() => { const s = getComputedStyle(document.documentElement); return { first: window.__firstFrame, ground: s.backgroundColor, scheme: s.colorScheme, card: s.getPropertyValue('--card').trim(), font: s.fontFamily.split(',')[0].replace(/["']/g, '') }; });
  // (The reader's frame is painted from the page on a hard load, its names on <html> with it: src/start.js, 5199407.)
  assert.deepEqual(read, { first: { frame: 'reader', theme: 'mochi', mode: 'light', ...FIRST, reader: '', snPos: 'right', snAlign: 'start' }, ground: 'rgb(12, 10, 16)', scheme: 'dark', card: '#1c1924', font: 'Nunito' });
  await page.close();
});

for (const scale of [1, 1.25]) {
  test(`the floating bar floats (Marshmallow, light), held as the page scrolls, and a page scrollbar or a resize moves nothing (${scale} device pixels a pixel)`, { skip: !chromePath() }, async () => {
    const page = await open(scaled[scale], '/tasks', { theme: 'marshmallow', mode: 'light' }, undefined, FLOATING);
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: scale });
    await seed(page);
    await page.goto(`${origin}/library`, { waitUntil: 'load' });
    await library(page);
    const view = await page.evaluate(() => ({ scrolls: document.documentElement.scrollHeight > innerHeight, client: document.documentElement.clientWidth, inner: innerWidth }));
    assert.equal(view.scrolls, true, 'the page scrolls');
    const header = await page.evaluate(box, '.app-header');
    assert.deepEqual(header.slice(1), [16, header[2], 56], '16px under the top, 56px high');
    assert.equal(header[0], 24, '24px from the left');
    const right = await page.evaluate(() => document.body.getBoundingClientRect().right - parseFloat(getComputedStyle(document.body).paddingRight) - document.querySelector('.app-header').getBoundingClientRect().right);
    assert.ok(Math.abs(right - 24) < 0.01, `24px from the body's right edge (${right})`);
    const parts = () => page.evaluate((box) => Object.fromEntries(['.app-header', '.brand-icon', '.brand-text', '.app-header .page-nav', '.header-right'].map((s) => [s, new Function(`return (${box})`)()(s)])), box.toString());
    const before = await parts();
    // Scrolled: held where it stands.
    await page.evaluate(() => scrollTo(0, 600));
    await page.evaluate(frames);
    assert.deepEqual(await parts(), before, 'scrolled 600px');
    await page.evaluate(() => scrollTo(0, 0));
    // No scrollbar: the grid gone, the page a window high.
    await page.evaluate(() => { document.getElementById('grid').style.display = 'none'; });
    await until(page, () => document.documentElement.scrollHeight <= innerHeight, null, { what: 'a page that does not scroll' });
    await page.evaluate(frames);
    // (The room the body keeps for a scrollbar is the bar's width to a hundredth: scrollbar.js's own measure.)
    const bare = await parts();
    for (const [part, place] of Object.entries(before)) place.forEach((v, i) => assert.ok(Math.abs(bare[part][i] - v) <= 0.02, `with no page scrollbar: ${part} ${bare[part]} for ${place}`));
    await page.evaluate(() => { document.getElementById('grid').style.display = ''; });
    await page.evaluate(frames);
    // A resize: in place in the next frame, nothing easing.
    await page.setViewport({ width: 1100, height: 800, deviceScaleFactor: scale });
    const resized = await page.evaluate(async (frames) => { await new Function(`return (${frames})`)()(); const h = document.querySelector('.app-header'); const b = h.getBoundingClientRect(); return { left: b.left, top: b.top, height: b.height, easing: h.getAnimations().length }; }, frames.toString());
    assert.deepEqual(resized, { left: 24, top: 16, height: 56, easing: 0 });
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: scale });
    // Last (taking a picture changes the page's width for a moment, and the room kept for a scrollbar with it): scrolled until
    // a cover crosses the band the bar is in, none of it shows over the bar or beside it: every pixel there is the page's ground. Under the bar they show again.
    const scrolled = await page.evaluate(async (frames) => {
      scrollTo(0, document.querySelector('#grid .card-thumb-wrap').getBoundingClientRect().top + scrollY + 120);
      await new Function(`return (${frames})`)()();
      return { y: scrollY, under: [...document.querySelectorAll('#grid .card-thumb-wrap')].some((c) => { const b = c.getBoundingClientRect(); return b.top < 0 && b.bottom > 140; }) };
    }, frames.toString());
    assert.equal(scrolled.under, true, 'a cover crosses the band the bar is in');
    const png = await page.screenshot({ clip: { x: 0, y: scrolled.y, width: 1280, height: 140 }, encoding: 'base64' });
    // (The bar's own soft shadow tints the ground by a few levels; a cover is tens away. The picture is taken with no page
    // scrollbar, so the bar ends 24px from its right edge there.)
    const seen = await page.evaluate(async (png) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(bmp.width, bmp.height); const ctx = canvas.getContext('2d'); ctx.drawImage(bmp, 0, 0);
      const k = bmp.width / 1280;
      const at = (x, y) => [...ctx.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data.slice(0, 3)];
      const GROUND = [255, 241, 244];
      const off = (points) => Math.max(...points.map(([x, y]) => Math.max(...at(x, y).map((v, i) => Math.abs(v - GROUND[i])))));
      const across = Array.from({ length: 60 }, (_, i) => 10 + i * 21), down = [16, 30, 44, 58, 70];
      return { over: off(across.map((x) => [x, 7])), left: off(down.map((y) => [10, y])), right: off(down.map((y) => [1270, y])),
        below: new Set(across.map((x) => String(at(x, 130)))).size };
    }, png);
    assert.ok(seen.over <= 10 && seen.left <= 10 && seen.right <= 10, `the ground alone over and beside the bar (off it by ${seen.over}, ${seen.left}, ${seen.right})`);
    assert.ok(seen.below > 1, 'and the cards again under it');
    assert.deepEqual(page.problems, []);
    await page.close();
  });
}

// A gallery whose cover is a strong red, with tags and pages enough that its overview scrolls well past its backdrop.
const COVERED = '1790000008001';
async function seedCovered(page) {
  await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    const tags = [{ type: 'category', name: 'manga', url: '' }, ...Array.from({ length: 40 }, (_, n) => ({ type: 'tag', name: `tag ${n}`, url: '' }))];
    await api.meta.put({ galleryId: gid, title: { english: 'A red cover', japanese: '', pretty: '' }, tags, numPages: 24 });
    for (let i = 1; i <= 24; i++) {
      const c = new OffscreenCanvas(300, 424); const x = c.getContext('2d');
      x.fillStyle = i === 1 ? 'rgb(255, 40, 40)' : `hsl(${i * 37} 70% 55%)`; x.fillRect(0, 0, 300, 424);
      await api.pages.put(gid, i, await c.convertToBlob({ type: 'image/png' }));
    }
  }, COVERED);
}
// Under a floating bar the overview's backdrop starts at the window's top: above the bar and beside it the window shows
// the page's ground and backdrop, at rest and as the page scrolls (the backdrop where the page has it), and nothing else
// of the page, as the page drawn with nothing but its backdrop shows there. Leaving the page, the bar's own fade is back.
for (const [name, look, scale, size, stored] of [
  ['Classic, dark', null, 1, { width: 1280, height: 800 }, {}],
  ['Marshmallow, light, soft edges', { theme: 'marshmallow', mode: 'light' }, 1.25, { width: 1280, height: 800 }, { 'shiori-border': 'shadow' }],
  ['a phone', null, 1, { width: 390, height: 844, isMobile: true, hasTouch: true }, {}],
]) {
  test(`under a floating bar the overview's backdrop reaches the window's top, and round the bar shows it alone as the page scrolls (${name})`, { skip: !chromePath() }, async () => {
    const page = await open(scaled[scale], '/tasks', look, size, { 'shiori-nav': 'floating', ...stored });
    await page.setViewport({ ...size, deviceScaleFactor: scale });
    await seedCovered(page);
    await page.goto(`${origin}/overview?g=${COVERED}`, { waitUntil: 'load' });
    await until(page, () => !!document.querySelector('#readStart') && /^url\(/.test(getComputedStyle(document.getElementById('ovBackdrop')).backgroundImage), null, { what: 'the overview and its backdrop' });
    await page.evaluate(() => document.fonts.ready);
    const placed = await page.evaluate(() => {
      const back = document.getElementById('ovBackdrop'), header = document.querySelector('.app-header'), h = header.getBoundingClientRect();
      return { top: back.getBoundingClientRect().top, fade: /-1996px/.test(getComputedStyle(header).boxShadow), room: Math.round(h.bottom), scrolls: document.documentElement.scrollHeight - innerHeight };
    });
    assert.deepEqual([placed.top, placed.fade], [0, false], 'the backdrop from the window\'s top, the bar with no fade of its own over it');
    assert.ok(placed.scrolls > 600, `the page scrolls past its backdrop (${placed.scrolls})`);
    // What the window shows round the bar (above it, and beside it down to 6px short of its foot, where the band is
    // whole), drawn as it is, and drawn with nothing of the page but its ground and backdrop.
    const round = async () => {
      await page.evaluate(frames);
      const y = await page.evaluate(() => scrollY);
      const png = await page.screenshot({ clip: { x: 0, y, width: size.width, height: placed.room }, captureBeyondViewport: false, encoding: 'base64' });
      return page.evaluate(async (png) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const canvas = new OffscreenCanvas(bmp.width, bmp.height); const ctx = canvas.getContext('2d'); ctx.drawImage(bmp, 0, 0);
        const k = bmp.width / innerWidth, h = document.querySelector('.app-header').getBoundingClientRect(), right = document.documentElement.clientWidth;
        const at = (x, y) => [...ctx.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data.slice(0, 3)];
        const points = [...Array.from({ length: 24 }, (_, i) => [8 + i * (right - 16) / 23, h.top / 2]),
          // (On the right, short of a phone's overlay scrollbar, which shows and fades as it likes.)
          ...Array.from({ length: 6 }, (_, i) => h.top + i * (h.height - 6) / 5).flatMap((y) => [[h.left / 2, y], [Math.min((h.right + right) / 2, right - 6), y]])];
        return points.map(([x, y]) => at(x, y));
      }, png);
    };
    const alone = async () => {
      await page.evaluate(() => { document.querySelector('.ov-wrap').style.visibility = 'hidden'; document.getElementById('ovBackdrop').style.visibility = 'visible'; document.querySelector('.ov-band').style.display = 'none'; });
      const seen = await round();
      await page.evaluate(() => { document.querySelector('.ov-wrap').style.visibility = ''; document.getElementById('ovBackdrop').style.visibility = ''; document.querySelector('.ov-band').style.display = ''; });
      return seen;
    };
    const ground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number));
    for (const y of [0, 180, 400, 700]) {
      await page.evaluate((y) => scrollTo(0, y), y);
      const shown = await round(), only = await alone();
      const off = Math.max(...shown.flatMap((p, i) => p.map((v, c) => Math.abs(v - only[i][c]))));
      assert.ok(off <= 2, `scrolled ${y}: round the bar, the ground and backdrop alone (off by ${off})`);
      if (y === 0) {
        const tint = Math.max(...shown.slice(0, 24).map((p) => Math.max(...p.map((v, c) => Math.abs(v - ground[c])))));
        assert.ok(tint >= 8, `at rest the backdrop shows above the bar (${tint} levels off the ground)`);
      }
    }
    // Away from the overview (a tag's link to the library): the bar's fade is its own again.
    await page.evaluate(() => scrollTo(0, 0));
    await page.click('.ov-chip[href]');
    await until(page, () => !!document.getElementById('grid') && !document.querySelector('.ov-band'), null, { what: 'the library' });
    assert.deepEqual(await page.evaluate(() => ['backdrop' in document.documentElement.dataset, /-1996px/.test(getComputedStyle(document.querySelector('.app-header')).boxShadow)]), [false, true]);
    assert.deepEqual(page.problems, []);
    await page.close();
  });
}

test('one header on every page of a theme; Settings\' side nav stands under the floating bar', { skip: !chromePath() }, async () => {
  for (const [theme, stored] of [['marshmallow', FLOATING], ['mochi', null]]) {
    const places = {};
    for (const [path, ready] of [['/library', (p) => until(p, () => !!document.querySelector('.app-header .page-nav'), null, { what: 'the library' })], ['/settings', settings], ['/tasks', (p) => until(p, () => !!document.getElementById('tkList'), null, { what: 'Tasks' })]]) {
      const context = await browser.createBrowserContext();
      const page = await open(context, path, { theme, mode: 'dark' }, undefined, stored);
      await ready(page);
      await page.evaluate(() => document.fonts.ready);
      places[path] = await page.evaluate((box) => ['.app-header', '.brand-icon', '.brand-text', '.app-header .page-nav'].map((s) => { const b = new Function(`return (${box})`)()(s); return s === '.app-header' ? b.filter((_, i) => i !== 2) : b.slice(0, 2).concat(b[3]); }), box.toString());
      if (path === '/settings' && stored) {
        assert.equal(await page.evaluate(() => document.getElementById('settingsNav').getBoundingClientRect().top), 108, 'the nav 36px under the header\'s 72');
        await page.evaluate(() => { document.querySelector('.settings-page').style.minHeight = '3000px'; scrollTo(0, 900); });
        await page.evaluate(frames);
        assert.equal(await page.evaluate(() => document.getElementById('settingsNav').getBoundingClientRect().top), 108, 'and stays there as the page scrolls');
      }
      if (path === '/tasks') places.fits = await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight);
      await context.close();
    }
    assert.deepEqual(places['/settings'], places['/library'], `${theme}: Settings' header as the library's`);
    assert.equal(places.fits, true, `${theme}: a page no taller than its window does not scroll`);
    assert.deepEqual(places['/tasks'], places['/library'], `${theme}: Tasks' header as the library's`);
  }
});

test('a library card is as tall as the next in every theme, and a phone\'s header keeps to the window', { skip: !chromePath() }, async () => {
  for (const [theme, mode] of [['marshmallow', 'light'], ['marshmallow', 'dark'], ['mochi', 'dark'], ['mochi', 'light']]) {
    const page = await open(browser, '/tasks', { theme, mode }, { width: 1440, height: 900 });
    await seed(page);
    await page.goto(`${origin}/library`, { waitUntil: 'load' });
    await library(page);
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(frames);
    // (A card's cover follows its column's width, which the grid rounds a hundredth either way: the body under it is what is held.)
    const bodies = await page.evaluate(() => [...document.querySelectorAll('#grid > .card .card-body')].map((b) => Math.round(b.getBoundingClientRect().height * 100) / 100));
    assert.equal(new Set(bodies).size, 1, `${theme} ${mode}: every card's body one height (${[...new Set(bodies)].join(' | ')})`);
    const inside = await page.evaluate(() => [...document.querySelectorAll('#grid > .card')].every((card) => { const c = card.getBoundingClientRect(); return [...card.querySelectorAll('.card-title, .card-meta, .card-tags, .card-id-row')].every((el) => { const b = el.getBoundingClientRect(); return b.left >= c.left && b.right <= c.right + 0.01 && b.bottom <= c.bottom + 0.01; }); }));
    assert.equal(inside, true, `${theme} ${mode}: a card's lines inside it`);
    await page.close();
  }
  const context = await browser.createBrowserContext();
  const phone = await open(context, '/tasks', { theme: 'marshmallow', mode: 'light' }, { width: 390, height: 844, hasTouch: true, isMobile: true }, FLOATING);
  await seed(phone);
  await phone.goto(`${origin}/library`, { waitUntil: 'load' });
  await library(phone);
  const small = await phone.evaluate(() => { const h = document.querySelector('.app-header').getBoundingClientRect(); return { inner: innerWidth, left: h.left, right: innerWidth - h.right, top: h.top, wide: document.documentElement.scrollWidth,
    targets: [...document.querySelectorAll('.app-header .header-right button')].map((b) => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); }) }; });
  assert.deepEqual({ inner: small.inner, left: small.left, right: small.right, top: small.top, wide: small.wide }, { inner: 390, left: 8, right: 8, top: 8, wide: 390 });
  assert.ok(small.targets.length > 0 && small.targets.every((size) => size >= 40), `the header's buttons a finger's size, as Classic's are (${small.targets})`);
  await context.close();
});

// One gallery with a tag of every kind (beside whatever the tests before it left in the library).
const KINDS_ID = '1790000007101';
const KINDS = `#grid > .card[data-gallery-id="${KINDS_ID}"]`;
async function seedKinds(page) {
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    const c = new OffscreenCanvas(300, 424); c.getContext('2d').fillRect(0, 0, 300, 424);
    const tags = [['category', 'manga'], ['artist', 'someone'], ['tag', 'plain'], ['tag:female', 'glasses'], ['tag:male', 'beard']].map(([type, name]) => ({ type, name, url: '' }));
    await api.meta.put({ galleryId: gid, title: { english: 'Every kind of tag', japanese: '', pretty: '' }, tags, numPages: 1 });
    await api.pages.put(gid, 1, await c.convertToBlob({ type: 'image/png' }));
  }, KINDS_ID);
}
// In the page: each tag's look by its real name, and the card's ground.
const tagLooks = (selector) => {
  const card = document.querySelector(selector);
  const of = (el) => { const s = getComputedStyle(el); return { ground: s.backgroundColor, words: s.color, frame: s.borderTopColor }; };
  const tags = Object.fromEntries([...card.querySelectorAll('.card-tag[data-original]')].map((tag) => {
    const mark = tag.querySelector('.card-tag-mark');
    return [tag.dataset.original, { ...of(tag), text: tag.textContent, height: tag.getBoundingClientRect().height, mark: mark && { text: mark.textContent, words: getComputedStyle(mark).color } }];
  }));
  // (The card's own ground under its body: --card, below the frame's colour behind the cover's corners, both one
  // gradient of the card's: gallery-card.css.)
  const probe = card.appendChild(document.createElement('i'));
  probe.style.backgroundColor = 'var(--card)';
  const cardOwn = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return { card: getComputedStyle(card.querySelector('.card-body')).backgroundColor, cardOwn, tags };
};
const channels = (colour) => colour.match(/[\d.]+/g).map(Number);
const luminance = (colour) => { const [r, g, b] = channels(colour).slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a card\'s tags are told apart by kind in every theme; hovered, a tag keeps its ground; Shift held, it is the removal preview', { skip: !chromePath() }, async () => {
  const TEXT = { manga: 'manga', someone: 'someone', plain: 'plain', glasses: 'glasses ♀', beard: 'beard ♂' };
  for (const [theme, mode] of [['classic', 'dark'], ['marshmallow', 'light'], ['marshmallow', 'dark'], ['mochi', 'dark'], ['mochi', 'light']]) {
    const at = `${theme} ${mode}`;
    const page = await open(browser, '/tasks', { theme, mode }, { width: 1440, height: 900 });
    await seedKinds(page);
    await page.goto(`${origin}/library`, { waitUntil: 'load' });
    await until(page, (card) => !!document.querySelector(`${card} .card-thumb[src]`), KINDS, { what: 'the card' });
    await page.evaluate(() => document.fonts.ready);
    await page.hover(`${KINDS} .card-title`);   // every tag shown
    await sleep(500);
    const rest = await page.evaluate(tagLooks, KINDS);
    const { manga, someone, plain, glasses, beard } = rest.tags;
    // The words are each tag's own, the mark an element of its own within them.
    assert.deepEqual(Object.fromEntries(Object.entries(rest.tags).map(([name, tag]) => [name, tag.text])), TEXT, `${at}: each tag's words`);
    assert.deepEqual([manga.mark, someone.mark, plain.mark, glasses.mark.text, beard.mark.text], [null, null, null, ' ♀', ' ♂'], `${at}: the marks`);
    assert.equal(new Set(Object.values(rest.tags).map((tag) => tag.height)).size, 1, `${at}: every tag one height, a mark or none`);
    const ground = rest.card === 'rgba(0, 0, 0, 0)' ? rest.cardOwn : rest.card;   // (the card's body, or the card it is clear over)
    const grounds = [manga.ground, someone.ground, plain.ground, glasses.ground, beard.ground];
    assert.equal(new Set(grounds.slice(0, 3)).size, 3, `${at}: a category, an artist and a plain tag, three grounds`);
    assert.deepEqual([glasses.ground, glasses.words, beard.ground, beard.words], [plain.ground, plain.words, plain.ground, plain.words], `${at}: a female or male tag is a plain one`);
    assert.equal(new Set([plain.words, glasses.mark.words, beard.mark.words]).size, 3, `${at}: but for its mark, each in a colour of its own`);
    for (const tag of [glasses, beard]) assert.ok(contrast(tag.mark.words, tag.ground) >= 4.5, `${at}: the mark ${tag.mark.words} on ${tag.ground} is ${contrast(tag.mark.words, tag.ground).toFixed(2)}:1`);
    for (const [name, tag] of Object.entries(rest.tags)) {
      assert.notEqual(tag.ground, ground, `${at}: ${name} on a ground that is not the card's`);
      assert.equal(channels(tag.frame)[3], 0, `${at}: ${name} has no frame at rest`);
      // (A category's tag is on the brand colour, and the words on that are white in every palette: the owner,
      // 2026-12-05, as appearance.test.mjs holds the palettes.)
      if (name === 'manga') assert.equal(tag.words, 'rgb(255, 255, 255)', `${at}: the words on the brand colour`);
      else assert.ok(contrast(tag.words, tag.ground) >= 4.5, `${at}: ${name}'s words ${tag.words} on ${tag.ground} are ${contrast(tag.words, tag.ground).toFixed(2)}:1`);
    }
    // Under the pointer: the same ground and words, framed in the plain tag's words whatever its kind (a
    // tone that shows on the card: a category's white words do not on a white card, nor an artist's dark
    // ones on a dark card).
    assert.ok(contrast(plain.words, ground) >= 4.5, `${at}: the hover frame ${plain.words} shows on the card ${ground}`);
    for (const name of Object.keys(TEXT)) {
      await page.hover(`${KINDS} .card-tag[data-original="${name}"]`);
      await sleep(250);
      const now = (await page.evaluate(tagLooks, KINDS)).tags[name], was = rest.tags[name];
      assert.deepEqual([now.ground, now.words, now.frame, now.mark?.words], [was.ground, was.words, plain.words, was.mark?.words], `${at}: ${name} hovered`);
    }
    // Shift held: the removal preview, the mark in its colour too.
    await page.keyboard.down('Shift');
    await page.hover(`${KINDS} .card-tag[data-original="glasses"]`);
    await sleep(250);
    const removing = (await page.evaluate(tagLooks, KINDS)).tags.glasses;
    const red = await page.evaluate(() => { const probe = document.body.appendChild(document.createElement('i')); probe.style.color = 'var(--destructive)'; const c = getComputedStyle(probe).color; probe.remove(); return c; });
    assert.deepEqual([removing.words, removing.frame, removing.mark.words], [red, red, red], `${at}: Shift held over a tag`);
    assert.notEqual(removing.ground, glasses.ground, `${at}: on the removal's ground`);
    await page.keyboard.up('Shift');
    await page.close();
  }
});

// The ring of a focused box is a 2px outline in the ring colour over its edge (focus.ts, since v1.4.2;
// before, its line and 1px of shadow outside it). The header's left cut the search box's at the box's
// own edge above and below (it is as tall as the box), so the ring was whole at its sides and half
// elsewhere: plain on Marshmallow's round box, and the same on Classic's.
test('the focused search box\'s ring is whole: as thick above and below as at its sides', { skip: !chromePath() }, async () => {
  for (const [theme, mode] of [['classic', 'dark'], ['marshmallow', 'light'], ['mochi', 'dark']]) {
    const page = await open(browser, '/library', { theme, mode });
    await until(page, () => !!document.querySelector('.header-search'), null, { what: 'the search box' });
    await page.focus('.header-search');
    await page.keyboard.press('Shift');   // (a key: the focus is the keyboard's)
    await sleep(400);
    const box = await page.evaluate(() => { const el = document.querySelector('.header-search'), b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, ring: getComputedStyle(el).outlineColor, keyboard: el.matches(':focus-visible') }; });
    assert.equal(box.keyboard, true, `${theme}: focused by the keyboard`);
    const clip = { x: Math.floor(box.x) - 6, y: Math.floor(box.y) - 6, width: 160, height: Math.ceil(box.h) + 12 };
    const png = await page.screenshot({ clip, encoding: 'base64' });
    // How many pixels of the ring's colour a line across each side of the ring passes: above and below
    // (down a column clear of the corners), and at the left (along the box's middle row).
    const thick = await page.evaluate(async (png, ring, clip) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); ctx.drawImage(bmp, 0, 0);
      const k = bmp.width / clip.width, want = ring.match(/[\d.]+/g).slice(0, 3).map(Number);
      const is = (x, y) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)].every((v, i) => Math.abs(v - want[i]) <= 48);
      const column = Math.round(120 * k), row = Math.round(bmp.height / 2), half = Math.round(bmp.height / 2);
      const count = (points) => points.filter(([x, y]) => is(x, y)).length;
      return { k, above: count(Array.from({ length: half }, (_, y) => [column, y])), below: count(Array.from({ length: bmp.height - half }, (_, y) => [column, half + y])),
        left: count(Array.from({ length: Math.round(40 * k) }, (_, x) => [x, row])) };
    }, png, box.ring, clip);
    assert.ok(thick.left >= 2 * thick.k, `${theme}: the ring 2px at its side (${JSON.stringify(thick)})`);
    assert.deepEqual([thick.above, thick.below], [thick.left, thick.left], `${theme}: and as thick above and below (${JSON.stringify(thick)})`);
    await page.close();
  }
});

// The owner (2026-11-26): the browser's scrollbar in a rounded box keeps to the straight part of its
// side. A theme rounds its boxes more than 1.3 did, every theme alike since v1.4.2 (themes.css: a dialog
// --radius-12, 26px, --radius-10 in the phone form; a select's list --radius-6, 14; read from the tokens
// here). A dialog's room at its ends is its rounding, so what scrolls in it ends where the curve
// begins, bar and all (dialog.tsx). A select's list is 4px inside its line at each end whatever its
// rounding, so there the bar alone stops short: its track stands off the rows' end by what the curve
// reaches past it (corner-clear: scroll-box.css; ui-dialog.browser and ui-select.browser hold Classic's).
test('in a theme\'s rounder boxes the scrollbar stops where the corners begin to curve: a dialog\'s scrolling box ends there, a select list\'s bar does', { skip: !chromePath() }, async () => {
  // How far a corner's curve has left the side at `from` px along it: 0 past the rounding.
  const leaves = (radius, from) => (radius <= from ? 0 : radius - Math.sqrt(radius * radius - (radius - from) ** 2));
  for (const theme of ['marshmallow', 'mochi']) {
    let rounding;
    // Every dialog the components page draws, in a window too short for them, wide and in the phone's form.
    // (240 tall: room for a sectioned dialog's header and footer whole, with a body between them. In less,
    // its footer runs out of the frame and the body's end is measured against a frame that cuts it.)
    for (const [width, key] of [[1280, 'dialog'], [500, 'phone']]) {
      const page = await open(browser, '/components', { theme, mode: 'dark' }, { width, height: 240 });
      await until(page, () => !!document.querySelector('[data-slot="dialog"][data-specimen]'), null, { what: 'the components page' });
      await page.evaluate(() => document.fonts.ready);
      rounding = await page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement('i'));
        const of = (token) => { probe.style.borderRadius = `var(${token})`; return parseFloat(getComputedStyle(probe).borderTopLeftRadius); };
        const out = { dialog: of('--radius-12'), phone: of('--radius-10'), list: of('--radius-6') };
        probe.remove();
        return out;
      });
      const shapes = await page.evaluate(() => [...document.querySelectorAll('[data-slot="dialog"][data-specimen]')].map((frame) => {
        const f = frame.getBoundingClientRect(), fs = getComputedStyle(frame);
        const scrollers = [frame, ...frame.querySelectorAll('*')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1)
          .map((el) => {
            const r = el.getBoundingClientRect(), s = getComputedStyle(el);
            const track = getComputedStyle(el, '::-webkit-scrollbar-track');
            return { slot: el.dataset.slot, fromTop: r.top + parseFloat(s.borderTopWidth) - f.top, fromBottom: f.bottom - (r.bottom - parseFloat(s.borderBottomWidth)), atSide: f.right - r.right < 2,
              trackTop: parseFloat(track.marginTop) || 0, trackBottom: parseFloat(track.marginBottom) || 0 };
          });
        return { id: `${frame.dataset.specimen}/${frame.dataset.variant}`, layout: frame.dataset.layout, radius: [parseFloat(fs.borderTopRightRadius), parseFloat(fs.borderBottomRightRadius)], frameScrolls: /auto|scroll/.test(fs.overflowY), scrollers };
      }));
      await page.close();
      const scrolling = shapes.filter((s) => s.scrollers.some((box) => box.atSide));
      assert.ok(scrolling.some((s) => s.layout === 'simple') && scrolling.some((s) => s.layout === 'sectioned'), `${theme} ${width}: dialogs of both layouts scroll in this window`);
      assert.ok(shapes.some((s) => s.radius[0] === rounding[s.layout === 'sectioned' ? key : 'dialog']), `${theme} ${width}: the theme's rounding (${[...new Set(shapes.map((s) => s.radius[0]))]})`);
      for (const s of shapes) {
        assert.equal(s.frameScrolls, false, `${theme} ${s.id}: the frame does not scroll`);
        // Its bar keeps out of the curve; the box itself reaches no further into it than a focus ring's 2px
        // (a simple dialog's contents: dialog.tsx), and only with its bar's track shortened that much.
        for (const box of s.scrollers.filter((b) => b.atSide)) {
          assert.ok(box.fromTop + box.trackTop >= s.radius[0] - 0.01 && box.fromTop >= s.radius[0] - 2.01, `${theme} ${width} ${s.id} ${box.slot}: it begins ${box.fromTop}px from the top, its bar ${box.trackTop}px further, the rounding ${s.radius[0]}`);
          assert.ok(box.fromBottom + box.trackBottom >= s.radius[1] - 0.01 && box.fromBottom >= s.radius[1] - 2.01, `${theme} ${width} ${s.id} ${box.slot}: it ends ${box.fromBottom}px from the bottom, its bar ${box.trackBottom}px further, the rounding ${s.radius[1]}`);
        }
      }
    }
    // Settings' language list: twelve languages, eight showing, rounded at its far end. With the browser's
    // bars showing, scrolled to its end: the rows' box to the list's line, the last row 4px inside it, and
    // the bar's thumb, read from the picture, no nearer the list's end than its corner's curve.
    const page = await open(scaled[1], '/settings', { theme, mode: 'light' });
    await settings(page);
    await page.click('#langSelect');
    await until(page, () => !!document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the list open' });
    await sleep(400);
    const list = await page.evaluate(() => {
      const el = document.querySelector('[data-slot="select-list"][data-open]'), rows = el.querySelector('[data-slot="select-rows"]');
      rows.scrollTop = rows.scrollHeight;
      const l = el.getBoundingClientRect(), r = rows.getBoundingClientRect(), ls = getComputedStyle(el), last = [...rows.querySelectorAll('[data-slot="select-option"]')].at(-1).getBoundingClientRect();
      return { scrolls: rows.scrollHeight > rows.clientHeight, listScrolls: /auto|scroll/.test(ls.overflowY), radius: parseFloat(ls.borderBottomRightRadius), end: l.bottom - r.bottom, lastRow: l.bottom - last.bottom,
        track: parseFloat(getComputedStyle(rows, '::-webkit-scrollbar-track').marginBottom), room: rows.offsetWidth - rows.clientWidth, ground: ls.backgroundColor,
        gutter: { x: r.right - (rows.offsetWidth - rows.clientWidth) + scrollX, y: l.top + scrollY, width: rows.offsetWidth - rows.clientWidth, height: l.height } };
    });
    assert.deepEqual([list.scrolls, list.listScrolls, list.radius, list.end, list.lastRow], [true, false, rounding.list, 1, 5], `${theme}: the rows scroll to the line of a list rounded ${rounding.list}px, the last row 4px inside it`);
    assert.ok(leaves(list.radius, list.end + list.track) < 0.25, `${theme}: the bar ends ${list.end + list.track}px from the list's end, where its curve is ${leaves(list.radius, list.end + list.track).toFixed(3)}px off the side`);
    assert.ok(list.room > 0, `${theme}: the bar shows in this browser (${list.room}px)`);
    const png = await page.screenshot({ clip: list.gutter, encoding: 'base64', captureBeyondViewport: false });
    // The rows of the picture, down the bar's middle, that are the thumb's.
    const thumb = await page.evaluate(async (png, ground) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); ctx.drawImage(bmp, 0, 0);
      const want = ground.match(/[\d.]+/g).slice(0, 3).map(Number), x = Math.floor(bmp.width / 2);
      // (The seam at the top and the list's own line across its corner are in the column too: the thumb is
      // the colour most of what is not ground has.)
      const column = Array.from({ length: bmp.height }, (_, y) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)]);
      const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 16);
      const counts = new Map();
      for (const pixel of column) if (!near(pixel, want)) counts.set(pixel.join(), (counts.get(pixel.join()) ?? 0) + 1);
      const colour = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0].split(',').map(Number);
      // Its longest unbroken run (the list's line, where the corner brings it into the column, is of a near colour).
      let run = { first: -1, last: -2 }, from = -1;
      column.forEach((pixel, y) => {
        const is = !!colour && near(pixel, colour);
        if (is && from < 0) from = y;
        if (from >= 0 && (!is || y === column.length - 1)) { const last = is ? y : y - 1; if (last - from > run.last - run.first) run = { first: from, last }; from = -1; }
      });
      return { height: bmp.height, ...run };
    }, png, list.ground);
    const fromEnd = thumb.height - 1 - thumb.last;
    assert.ok(thumb.last > thumb.first && thumb.first > 0, `${theme}: a thumb is drawn (${JSON.stringify(thumb)})`);
    assert.ok(fromEnd >= list.end + list.track && fromEnd <= list.end + list.track + 4, `${theme}: scrolled to the end, the thumb stops ${fromEnd}px from the list's end (its track ${list.end + list.track}px)`);
    await page.close();
  }
});

// The owner (2026-12-05, after rows run flush to a theme's list ends had too little room): a
// select list is drawn as a menu is, "the default dropdown from shadcn with how they do padding and
// rounded hovered selection": its rows 4px inside its line all round, each rounded with the list's
// corners, the one under the pointer a rounded block, in every look ("the classic theme didnt change to
// the rounded hover like the new themes too"). The joined list keeps its seam and its words stay under
// the box's. With the bars scrollbar.js draws (the owner's own setting) the last row is as near the
// list's end as with no bar at all, and the drawn bar's track stops short of the corner. And "the padding for
// modal": the room at a dialog's ends is its rounding wherever that is more than Classic's 21px, at
// rest too; a panel's list ends its rounding less 4px short of the panel.
test('a select list is a menu in every look: its rows 4px inside it all round and rounded with its corners, their words under the box\'s; drawn bars: the last row as near the end, the bar short of the corner; a dialog keeps its rounding clear at its ends', { skip: !chromePath() }, async () => {
  const LOOKS = [['classic', 'dark', 4], ['marshmallow', 'dark', 4], ['mochi', 'dark', 4]];
  const words = {};
  for (const [theme, mode, inset] of LOOKS) {
    // The page menu (a list of its own, rounded at both ends) and the language list (joined to its box,
    // square at the seam): every row showing in the first, the first eight in the second.
    let page = await open(browser, '/settings', { theme, mode });
    await settings(page);
    // A row's rounding: the list's (--radius-6, every theme's own: themes.css) less the 4px it stands in and the
    // line, 5px at least (lists.css's list-row).
    const rounded = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.borderRadius = 'var(--radius-6)';
      const list = parseFloat(getComputedStyle(probe).borderTopLeftRadius);
      probe.remove();
      return Math.max(5, list - 4 - 1);
    });
    words[theme] = {};
    for (const [name, opener] of [['menu', '.app-header .page-nav'], ['joined', '#langSelect']]) {
      await page.click(opener);
      await until(page, () => !!document.querySelector('[data-slot="select-list"][data-open]'), null, { what: `the ${name}'s list open` });
      await sleep(400);
      await page.hover('[data-slot="select-list"][data-open] [data-slot="select-option"]:first-child');
      await sleep(300);
      const list = await page.evaluate(() => {
        const el = document.querySelector('[data-slot="select-list"][data-open]'), rows = el.querySelector('[data-slot="select-rows"]');
        const options = [...rows.querySelectorAll('[data-slot="select-option"]')], first = options[0], fs = getComputedStyle(first);
        const l = el.getBoundingClientRect(), r = rows.getBoundingClientRect(), f = first.getBoundingClientRect(), bar = rows.offsetWidth - rows.clientWidth;
        const round = (v) => Math.round(v * 100) / 100;
        return { above: round(f.top - r.top - parseFloat(getComputedStyle(rows).borderTopWidth)), left: round(f.left - l.left), right: round(l.right - f.right - bar), radius: parseFloat(fs.borderTopLeftRadius),
          words: round(f.left + parseFloat(fs.paddingLeft) - l.left), lit: fs.backgroundColor !== 'rgba(0, 0, 0, 0)' && fs.backgroundColor !== getComputedStyle(el).backgroundColor, cut: getComputedStyle(el).overflowY,
          under: rows.scrollHeight > rows.clientHeight ? null : round(l.bottom - options.at(-1).getBoundingClientRect().bottom) };
      });
      words[theme][name] = list.words;
      assert.deepEqual({ ...list, words: null }, { above: 4, left: 1 + inset, right: 1 + inset, radius: rounded, words: null, lit: true, cut: 'hidden', under: name === 'menu' ? 5 : null },
        `${theme}, ${name}: its rows 4px from its ends and ${inset}px inside its line at the sides, rounded ${rounded}px, the one under the pointer lit`);
      assert.equal(list.words, name === 'menu' ? 11 : words.classic[name], `${theme}, ${name}: a row's words as far from the list's side as in Classic, 10px inside its line`);
      await page.keyboard.press('Escape');
      await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: `the ${name}'s list closed` });
    }

    // The bars scrollbar.js draws (Settings → Experimental), really installed: scrolled to its end, the
    // language list's rows' box still runs to the list's line and its last row is 4px inside it; the
    // drawn track ends where the list's corner begins to curve, and the thumb with it.
    page = await open(scaled[1], '/settings', { theme, mode }, undefined, { 'shiori:customScrollbar': 'true' });
    await settings(page);
    await page.click('#langSelect');
    await until(page, () => !!document.querySelector('[data-slot="select-list"][data-open] .scrollbar-thumb'), null, { what: 'the list open, its bar drawn' });
    await sleep(400);
    await page.evaluate(() => { const rows = document.querySelector('[data-slot="select-list"][data-open] [data-slot="select-rows"]'); rows.scrollTop = rows.scrollHeight; });
    await sleep(200);   // (the drawn thumb follows the scroll's event)
    const drawn = await page.evaluate(() => {
      const el = document.querySelector('[data-slot="select-list"][data-open]'), rows = el.querySelector('[data-slot="select-rows"]');
      const l = el.getBoundingClientRect(), round = (v) => Math.round(v * 100) / 100;
      const from = (node) => round(l.bottom - node.getBoundingClientRect().bottom);
      return { installed: document.documentElement.classList.contains('custom-scrollbars'), scrolls: rows.scrollHeight > rows.clientHeight, radius: parseFloat(getComputedStyle(el).borderBottomRightRadius),
        end: from(rows), lastRow: from([...rows.querySelectorAll('[data-slot="select-option"]')].at(-1)), track: from(rows.querySelector('.os-scrollbar-track')), thumb: from(rows.querySelector('.scrollbar-thumb')) };
    });
    assert.deepEqual([drawn.installed, drawn.scrolls, drawn.end], [true, true, 1], `${theme}: drawn bars: the rows' box to the list's line`);
    assert.ok(Math.abs(drawn.lastRow - 5) < 1, `${theme}: drawn bars: the last row ${drawn.lastRow}px from the list's end, as with no bar`);   // (a scroll offset is a whole pixel)
    assert.ok(drawn.track >= drawn.radius - 1 && drawn.track < drawn.radius, `${theme}: the drawn track ends ${drawn.track}px from the end of a list rounded ${drawn.radius}px`);
    assert.ok(Math.abs(drawn.thumb - drawn.track) < 1, `${theme}: scrolled to the end, the thumb is at its track's end (${drawn.thumb}, ${drawn.track})`);
    await page.close();

    // The dialogs and panels of the components page, in a window with room for them: how far inside its
    // frame each has its contents, at the top (a simple dialog's alone: the others stand under a header)
    // and at the bottom.
    page = await open(browser, '/components', { theme, mode });
    await until(page, () => !!document.querySelector('[data-slot="dialog"][data-specimen]') && !!document.querySelector('[data-slot="popover-list"]'), null, { what: 'the components page' });
    await page.evaluate(() => document.fonts.ready);
    const boxes = await page.evaluate(() => [...document.querySelectorAll('[data-slot="dialog-contents"], [data-slot="dialog-body"], [data-slot="popover-list"]')].filter((box) => box.dataset.slot !== 'dialog-body' || box === box.parentElement.lastElementChild).map((box) => {
      const frame = box.closest('[data-slot="dialog"], [data-slot="popover"]') ?? box.parentElement;
      const b = box.getBoundingClientRect(), f = frame.getBoundingClientRect(), s = getComputedStyle(box);
      const round = (v) => Math.round(v * 100) / 100;
      return { slot: box.dataset.slot, radius: parseFloat(getComputedStyle(frame).borderBottomRightRadius), top: round(b.top + parseFloat(s.paddingTop) - f.top), bottom: round(f.bottom - (b.bottom - parseFloat(s.paddingBottom))), ends: round(f.bottom - b.bottom), track: parseFloat(getComputedStyle(box, '::-webkit-scrollbar-track').marginBottom) || 0 };
    }));
    await page.close();
    for (const slot of ['dialog-contents', 'dialog-body', 'popover-list']) assert.ok(boxes.some((box) => box.slot === slot), `${theme}: a ${slot} is on the page`);
    for (const box of boxes) {
      if (box.slot === 'popover-list') { assert.equal(box.ends, box.radius - 3, `${theme}: a panel's list ends ${box.radius - 3}px inside a panel rounded ${box.radius}px`); continue; }
      const room = Math.max(21, box.radius);
      if (box.slot === 'dialog-contents') assert.equal(box.top, room, `${theme}: a dialog's contents ${room}px under its top, rounded ${box.radius}px`);
      assert.equal(box.bottom, room, `${theme} ${box.slot}: what it holds ${room}px above the bottom of a frame rounded ${box.radius}px`);
      // A simple dialog's contents keep 2px at least, a focus ring's room, taken from the frame's: the box reaches
      // that far into the curve, and its bar is kept out of it (corner-clear). A sectioned body ends at the curve.
      const ring = box.slot === 'dialog-contents' ? Math.max(2, 21 - box.radius) : 0, into = Math.max(0, box.radius - (room - ring));
      assert.equal(box.ends, box.radius - into, `${theme} ${box.slot}: the box itself ends ${into}px past where the frame's corner begins to curve`);
      assert.equal(box.track, into, `${theme} ${box.slot}: its bar keeps to the straight side`);
    }
  }

  // A dialog that scrolls, opened (Settings' About, in a window shorter than it): its body ends at the
  // frame's rounding, whichever bar it has.
  for (const drawn of [false, true]) {
    const page = await open(browser, '/settings', { theme: 'marshmallow', mode: 'dark' }, { width: 1280, height: 600 });
    await settings(page);
    await page.evaluate((drawn) => document.documentElement.classList.toggle('custom-scrollbars', drawn), drawn);
    await page.click('#aboutBtn');
    await until(page, () => !!document.querySelector('[data-slot="dialog"] [data-slot="dialog-body"]'), null, { what: 'About open' });
    await sleep(400);
    const about = await page.evaluate(() => {
      const box = document.querySelector('[data-slot="dialog"] [data-slot="dialog-body"]'), frame = box.closest('[data-slot="dialog"]');
      return { scrolls: box.scrollHeight > box.clientHeight, radius: parseFloat(getComputedStyle(frame).borderBottomRightRadius), end: Math.round((frame.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom) * 100) / 100 };
    });
    assert.deepEqual(about, { scrolls: true, radius: 26, end: 26 }, `${drawn ? 'drawn bars' : 'the browser\'s bar'}: About's body ends at the rounding of its frame`);
    await page.close();
  }
});

// The owner (2026-12-05): Marshmallow's dark fields were black boxes in thin bright frames on their
// sections ("especially harsh there with the thin borders and dark textbox and dropdown"). Its greys are
// now the Vesper scheme's: every field a step lighter than what it stands on, in a frame barely lighter
// again. That holds for a Settings select, the header's search box, and the fields that take the page's
// ground in the other looks (the tag editor's, a prompt's, the feedback note), which Mochi keeps so.
test('Marshmallow, dark: a field is lighter than what it stands on in a soft frame, whichever field it is; Mochi\'s are as they were', { skip: !chromePath() }, async () => {
  // (Each at rest: the page also shows them hovered, focused and off.)
  const INSETS = ['modal-input"] input', 'notice-input"] input', 'feedback-textarea"] textarea'].map((field) => `[data-shape="${field}:not([data-force], :disabled)`).join(', ');
  const grounds = (selector, under) => [...document.querySelectorAll(selector)].map((el) => {
    const style = getComputedStyle(el);
    return { ground: style.backgroundColor, frame: style.borderTopColor, under: getComputedStyle(under ? el.closest(under) : document.body).backgroundColor };
  });
  const FIELD = 'rgb(28, 28, 28)', FRAME = 'rgb(40, 40, 40)';
  const look = { theme: 'marshmallow', mode: 'dark' };

  let page = await open(browser, '/settings', look);
  await settings(page);
  const [select] = await page.evaluate(grounds, '#langSelect', '[data-slot="card"]');
  assert.deepEqual([select.ground, select.frame, select.under], [FIELD, FRAME, 'rgb(22, 22, 22)'], 'a Settings select on its section');
  assert.ok(luminance(select.ground) > luminance(select.under) && luminance(select.frame) > luminance(select.ground), 'lighter than the section, the frame lighter again');
  assert.ok(contrast(select.frame, select.ground) < 1.5, `the frame is soft on the field (${contrast(select.frame, select.ground).toFixed(2)}:1)`);
  await page.close();

  page = await open(browser, '/library', look);
  await until(page, () => !!document.querySelector('.header-search'), null, { what: 'the search box' });
  const [search] = await page.evaluate(grounds, '.header-search', '.app-header');
  assert.deepEqual([search.ground, search.under], [FIELD, 'rgb(22, 22, 22)'], 'the search box on the header');
  await page.close();

  page = await open(browser, '/components', look);
  await until(page, (selector) => document.querySelectorAll(selector).length >= 3, INSETS, { what: 'the fields of the components page' });
  const insets = await page.evaluate(grounds, INSETS, null);
  assert.ok(insets.length >= 3, 'the tag editor\'s, the prompt\'s and the feedback note\'s fields are there');
  for (const inset of insets) assert.deepEqual([inset.ground, inset.frame], [FIELD, FRAME], 'a field of a dialog is drawn as the others');
  await page.close();

  page = await open(browser, '/components', { theme: 'mochi', mode: 'dark' });
  await until(page, (selector) => document.querySelectorAll(selector).length >= 3, INSETS, { what: 'the fields of the components page' });
  for (const inset of await page.evaluate(grounds, INSETS, null)) assert.equal(inset.ground, inset.under, 'Mochi: such a field keeps the page\'s ground');
  await page.close();
});

// Nunito has no arrows, marks or shapes, so M PLUS Rounded 1c answers for them in Marshmallow too: from its two
// small files of signs alone (app/font-init.js), never its megabyte-sized ones (each of which laid the page out
// again as it came), unless there is Japanese to draw.
test('Marshmallow draws a sign (a tag\'s mark, an arrow) from the small files of signs, and asks for no other file of that typeface', { skip: !chromePath() }, async () => {
  const context = await browser.createBrowserContext();
  const page = await open(context, '/tasks', { theme: 'marshmallow', mode: 'dark' }, { width: 1440, height: 900 });
  await seedKinds(page);
  await page.goto(`${origin}/library`, { waitUntil: 'load' });
  await until(page, (card) => !!document.querySelector(`${card} .card-thumb[src]`), KINDS, { what: 'the card' });
  await page.hover(`${KINDS} .card-title`);   // every tag shown, the marks with them
  await sleep(500);
  const faces = await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => setTimeout(r, 300));
    await document.fonts.ready;
    const mark = document.querySelector('.card-tag-mark');
    return {
      mark: mark?.textContent.trim(),
      used: [...document.fonts].filter((f) => /M PLUS Rounded 1c/.test(f.family) && f.status !== 'unloaded').map((f) => f.unicodeRange).sort(),
      asked: performance.getEntriesByType('resource').map((r) => r.name.split('/').pop()).filter((n) => /^MPLUSRounded1c/.test(n)).sort(),
    };
  });
  assert.ok(['♀', '♂'].includes(faces.mark), 'a mark is on the page');
  assert.ok(faces.used.length > 0 && faces.used.every((range) => range === 'U+2000-2BFF'), `only the files of signs are in use: ${faces.used.join(' | ')}`);
  assert.ok(faces.asked.length > 0 && faces.asked.every((name) => /-Symbols\.woff2$/.test(name)), `only they were asked for: ${faces.asked.join(', ')}`);
  await context.close();
});
