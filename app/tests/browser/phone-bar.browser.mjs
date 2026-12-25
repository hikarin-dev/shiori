// phone-bar.browser.mjs — the phone's navigation (src/phone-bar.tsx, src/styles/phone-bar.css; the owner, 2026-12-25):
// at 600px or less it stands in the header's place on every page that has it. One inset for all that stands in it, at
// every width; the same ground behind every item; the search ring opening from the magnifier, turned back from where it
// is, and closed by Escape, Enter, a press outside; the sources as rows, a grid, and a grid that scrolls; Import; the
// bar at the window's top; nothing hidden under it, nothing sideways.
// SHOTS=<folder>: a picture of each state kept there.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const blobOf = (hue) => { const c = new OffscreenCanvas(300, 430), x = c.getContext('2d'); x.fillStyle = `hsl(${hue} 45% 45%)`; x.fillRect(0, 0, 300, 430); return c.convertToBlob({ type: 'image/png' }); };
    for (let k = 1; k <= 12; k++) {
      const gid = `17900000009${String(k).padStart(2, '0')}`;
      await api.meta.put({ galleryId: gid, title: { english: `${k % 2 ? 'Lantern' : 'Harbour'} story ${k}`, japanese: '', pretty: '' }, tags: [{ type: 'language', name: 'english' }], numPages: 2 });
      for (let n = 1; n <= 2; n++) await api.pages.put(gid, n, await blobOf(k * 30));
    }
  });
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const many = (n) => ({ sources: [...'abcdefghijklmnopqrstuvwxyz'.slice(0, n)].map((l) => ({ id: `s${l}`, name: `Source ${l.toUpperCase()}`, lists: { latest: { total: 12, part: 12 } }, search: { cat: 2 } })) });
const GID = '1790000000901';

async function open(t, path, { width = 390, height = 844, look = ['marshmallow', 'light'], keep = {}, sources = 0, touch = true } = {}) {
  const page = await openPage(browser, origin, sources ? { browse: STAND_IN } : {});
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  if (sources) await standIn(page, many(sources));
  await page.setViewport({ width, height, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await page.evaluateOnNewDocument((kept) => { for (const [k, v] of Object.entries(kept)) localStorage.setItem(k, v); }, { 'shiori-theme': look[0], 'shiori-mode': look[1], 'shiori-dock': 'bottom', ...keep });
  await page.goto(origin + path, { waitUntil: 'load' });
  await until(page, () => !!document.querySelector('#phoneSearch'), null, { what: 'the bar' });
  return page;
}
const still = (page) => until(page, () => !document.querySelector('.phone-bar').getAnimations({ subtree: true }).some((a) => a.playState === 'running'), null, { what: 'the bar still' });
const search = (page) => page.$eval('.phone-bar', (b) => b.dataset.search ?? null);

test('a window made as narrow as a phone and wide again: what was searched stays in the box, in the bar and in the header', { skip: !chromePath() }, async (t) => {
  const page = await open(t, '/library?q=lantern', { touch: false });
  const cards = () => page.$$eval('.card', (els) => els.length);
  await until(page, () => document.querySelectorAll('.card').length === 6, null, { what: 'six found' });
  await page.setViewport({ width: 1100, height: 800 });
  await until(page, () => document.querySelector('.app-header .header-search')?.textContent === 'lantern', null, { what: 'the words in the header' });
  await page.setViewport({ width: 390, height: 800 });
  await page.waitForSelector('#phoneSearch');
  await page.click('#phoneSearch');
  await until(page, () => document.querySelector('.phone-find .header-search, .phone-find [contenteditable]')?.textContent === 'lantern', null, { what: 'the words in the bar' });
  assert.equal(await cards(), 6);
});

test('one inset for everything in it, 16px off the window, at every phone width; the header gone; no sideways scroll', { skip: !chromePath() }, async (t) => {
  const page = await open(t, '/library');
  await page.waitForSelector('.card');
  for (const width of [320, 360, 390, 412, 600]) {
    await page.setViewport({ width, height: 800, hasTouch: true, isMobile: true });
    const at = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect(), bar = box(document.querySelector('.phone-bar'));
      const items = [...document.querySelectorAll('.phone-item')].map(box);
      const gaps = items.slice(1).map((r, i) => r.left - items[i].right);
      return {
        bar: [bar.left, innerWidth - bar.right, innerHeight - bar.bottom, bar.height],
        size: items.map((r) => [r.width, r.height]), top: items.map((r) => r.top - bar.top), ends: [items[0].left - bar.left, bar.right - items.at(-1).right],
        logo: (() => {
          const el = document.querySelector('.phone-bar .brand-icon'), l = box(el), round = parseFloat(getComputedStyle(el).borderTopLeftRadius);
          const x = l.left - bar.left + round - 30, y = l.top - bar.top + round - 30;   // its corner's centre from the end's own
          return { over: l.top - bar.top, under: bar.bottom - l.bottom, corner: 30 - Math.hypot(x, y) - round };
        })(),
        middle: (items[2].left + items[2].right - bar.left - bar.right) / 2,
        even: Math.max(...gaps) - Math.min(...gaps), wide: document.documentElement.scrollWidth - innerWidth, header: document.querySelectorAll('.app-header').length,
      };
    });
    assert.deepEqual(at.bar, [16, 16, 16, 60], `${width}: where it stands`);
    assert.deepEqual(at.size, Array(5).fill([48, 48]), `${width}: five round items`);
    assert.deepEqual(at.top, Array(5).fill(6), `${width}: 6px in over and under`);
    assert.ok(Math.abs(at.ends[0] - at.ends[1]) < 0.1 && Math.abs(at.middle) < 0.1, `${width}: as far in at both ends, the search in the middle (${at.ends}; ${at.middle})`);
    // The logo, a square in a round end: its corners as far from the bar's curve as it is from the edges over and under it.
    assert.ok(Math.abs(at.logo.over - 16) < 0.1 && Math.abs(at.logo.under - 16) < 0.1 && Math.abs(at.logo.corner - 16) < 0.1, `${width}: 16px round the logo (${JSON.stringify(at.logo)})`);
    assert.ok(at.even < 0.1, `${width}: evenly apart`);
    assert.deepEqual([at.wide, at.header], [0, 0], `${width}: nothing sideways, no header`);
  }
  await shot(page, 'library-600');
  // Wider, the header is back, with what the page gives it.
  await page.setViewport({ width: 601, height: 800 });
  await until(page, () => !document.querySelector('.phone-bar') && !!document.querySelector('.app-header .search-wrap') && !!document.querySelector('#settingsBtn'), null, { what: 'the header back' });
});

test('every page has it, its own icon in it, and its last line clear of it', { skip: !chromePath() }, async (t) => {
  for (const [path, name] of [['/library', 'Library'], [`/overview?g=${GID}`, 'Overview'], ['/tasks', 'Tasks'], ['/settings', 'Settings']]) {
    const page = await open(t, path);
    await until(page, (name) => document.querySelector('#phoneHere').getAttribute('aria-label').startsWith(`${name}.`), name, { what: `${path}'s name` });
    await sleep(300);
    await shot(page, `page-${name.toLowerCase()}`);
    const clear = await page.evaluate(async () => {
      scrollTo(0, 1e6);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const last = Math.max(...[...document.querySelectorAll('main *, .ov-wrap *')].filter((el) => el.checkVisibility() && !el.children.length).map((el) => el.getBoundingClientRect().bottom));
      return document.querySelector('.phone-bar').getBoundingClientRect().top - last;
    });
    assert.ok(clear >= 0, `${path}: what is last ends ${-clear}px under the bar`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${path}: nothing sideways`);
    if (name === 'Overview') assert.equal(await page.evaluate(() => { scrollTo(0, 0); return document.getElementById('ovBackdrop').getBoundingClientRect().top; }), 0, 'its backdrop from the window\'s top');
  }
});

test('the ring opens into the search box, 6px in all round; turned back half way it goes on from there; Escape, Enter and a press outside close it', { skip: !chromePath() }, async (t) => {
  const page = await open(t, '/library');
  await page.waitForSelector('.card');
  // (Its two ends, drawn apart: phone-bar.css.)
  const ring = () => page.$eval('.phone-find', (el) => { const [l, e] = [...el.querySelectorAll('.phone-ring.out:not(.m)')].map((d) => d.getBoundingClientRect()), r = { left: l.left, top: l.top, right: e.right, bottom: e.bottom, width: e.right - l.left, height: l.height }, b = el.parentElement.getBoundingClientRect(); return { insets: [r.left - b.left, r.top - b.top, b.right - r.right, b.bottom - r.bottom], w: r.width, h: r.height }; });
  const small = await ring();
  assert.deepEqual([small.w, small.h].map(Math.round), [18, 18]);
  await page.click('#phoneSearch');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'searchBox', 'the box is typed in at once');
  await still(page);
  assert.deepEqual((await ring()).insets.map((n) => +n.toFixed(2)), [6, 6, 6, 6]);
  await shot(page, 'search-open');
  assert.equal(await page.$eval('#searchBox', (el) => getComputedStyle(el).fontSize), '16px', 'a phone does not zoom in on it');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.phone-item')].every((el) => !!el.closest('[inert]'))), true, 'what the box covers is out of reach');
  // The library searched as it is typed; its suggestions over the bar.
  await page.type('#searchBox', 'lant');
  await until(page, () => document.querySelectorAll('.card').length === 6, null, { what: 'the library searched' });
  await page.$eval('#searchBox', (el) => { el.textContent = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.type('#searchBox', 'la');
  await until(page, () => !!document.querySelector('#searchSuggest'), null, { what: 'suggestions' });
  const list = await page.evaluate(() => { const l = document.querySelector('#searchSuggest').getBoundingClientRect(), b = document.querySelector('.phone-bar').getBoundingClientRect(); return [b.top - l.bottom, l.left - b.left, b.right - l.right, l.top > 0]; });
  assert.deepEqual(list, [4, 0, 0, true], '4px over the bar, as wide');
  await shot(page, 'search-suggest');
  await page.keyboard.press('Escape');
  assert.equal(await search(page), 'open', 'Escape closes the suggestions first');
  await page.keyboard.press('Escape');
  assert.equal(await search(page), 'shut');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'phoneSearch', 'the focus back on its button');
  await still(page);
  assert.equal(await page.$eval('.phone-dot', (el) => getComputedStyle(el).display), 'block', 'a dot: a search is on');
  await shot(page, 'search-on');
  // Turned back half way.
  await page.click('#phoneSearch');
  await sleep(150);
  const jump = await page.evaluate(() => {
    const [l, r] = document.querySelectorAll('.phone-ring.out:not(.m)'), wide = () => r.getBoundingClientRect().right - l.getBoundingClientRect().left, was = wide();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    return [was, wide(), document.querySelector('.phone-bar').dataset.search];
  });
  assert.equal(jump[2], 'shut', 'a press outside closes it');
  assert.ok(jump[0] > 20 && Math.abs(jump[0] - jump[1]) < 3, `no jump: ${jump}`);
  await still(page);
  // The X, then Enter.
  await page.click('#phoneSearch');
  await still(page);
  await page.click('#searchClear');
  assert.equal(await search(page), 'open');
  await page.type('#searchBox', 'harbour');
  await page.keyboard.press('Enter');
  await until(page, () => document.querySelector('.phone-bar').dataset.search === 'shut', null, { what: 'closed by Enter' });
  await until(page, () => document.querySelectorAll('.card').length === 6, null, { what: 'its result' });
  // The logo, on the library: the search emptied.
  await still(page);
  await page.click('.phone-bar .brand-wrap');
  await until(page, () => document.querySelectorAll('.card').length === 12, null, { what: 'the library whole again' });
});

test('a page without a search of its own searches the library, by the button at the box\'s end', { skip: !chromePath() }, async (t) => {
  const page = await open(t, '/tasks');
  await page.click('#phoneSearch');
  await still(page);
  await page.type('#searchBox', 'lantern');
  await page.click('#phoneGo');
  await until(page, () => location.search === '?q=lantern' && document.querySelectorAll('.card').length === 6, null, { what: 'the library, searched' });
});

test('the pages and the sources: few as rows, more as a grid, more still in a box that scrolls; a source by its icon', { skip: !chromePath() }, async (t) => {
  for (const [n, form] of [[4, 'rows'], [5, 'rows'], [6, 'grid'], [12, 'grid'], [20, 'scrolls']]) {
    const page = await open(t, '/library', { sources: n });
    await page.click('#phoneHere');
    await until(page, () => { const m = document.querySelector('#phonePlaces'); return !!m?.matches('[data-open]') && m.checkVisibility() && !m.getAnimations().length; }, null, { what: 'the list' });
    await sleep(150);
    await shot(page, `places-${n}`);
    const at = await page.evaluate(() => {
      const m = document.querySelector('#phonePlaces'), r = m.getBoundingClientRect(), b = document.querySelector('.phone-bar').getBoundingClientRect(), g = document.querySelector('#phoneSources');
      const items = [...m.querySelectorAll('[role="menuitem"]')].map((i) => i.getBoundingClientRect());
      return { off: b.top - r.bottom, left: r.left - b.left, wide: Math.round((b.width - r.width) * 10) / 10, count: items.length, low: Math.min(...items.map((i) => i.height)), top: r.top,
        grid: g && { columns: getComputedStyle(g).gridTemplateColumns.split(' ').length, more: g.scrollHeight - g.clientHeight > 1, whole: g.clientHeight }, menuMore: m.scrollHeight - m.clientHeight > 1 };
    });
    assert.deepEqual([at.off, at.left, at.count, at.menuMore], [4, 0, n + 4, false], `${n}: over the bar at its left, all listed`);
    assert.ok(at.low >= 44 && at.top >= 8, `${n}: a finger's size, inside the window: ${JSON.stringify(at)}`);
    if (form === 'rows') assert.equal(at.grid, null);
    else assert.deepEqual([at.grid.columns, at.grid.more, at.wide], [4, form === 'scrolls', 0], `${n}: ${form}`);
    if (form === 'scrolls') {
      // Scrolled inside its own box, the list stays open and the page where it is.
      await page.$eval('#phoneSources', (g) => { g.scrollTop = 1e6; });
      await sleep(120);
      assert.equal(await page.evaluate(() => !!document.querySelector('#phonePlaces[data-open]') && scrollY), 0);
      await page.evaluate(() => [...document.querySelectorAll('#phoneSources [role="menuitem"]')].at(-1).click());
      await until(page, () => location.search.includes('source=st') && !!document.querySelector('.phone-here [data-slot="source-icon"]'), null, { what: 'the source, by its icon' });
      assert.equal(await page.$eval('.phone-title', (el) => el.textContent), 'Source T');
      await page.waitForSelector('.browse-card');
      await still(page);
      await shot(page, 'page-source');
      await page.click('#phoneSearch');
      await still(page);
      assert.equal(await page.$eval('.phone-find .header-search', (el) => el.dataset.placeholder), 'Search Source T', 'the source\'s own search');
      // Closed by Escape wherever the focus is.
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press('Escape');
      assert.equal(await search(page), 'shut');
    }
  }
});

test('Import: files or a folder, from any page', { skip: !chromePath() }, async (t) => {
  const page = await open(t, '/settings');
  await page.click('#phoneImport');
  await until(page, () => { const m = document.querySelector('.import-menu'); return !!m?.matches('[data-open]') && m.checkVisibility() && !m.getAnimations().length; }, null, { what: 'the choice' });
  await shot(page, 'import');
  const at = await page.evaluate(() => { const r = document.querySelector('.import-menu').getBoundingClientRect(), b = document.querySelector('.phone-bar').getBoundingClientRect(); return [b.top - r.bottom, b.right - r.right]; });
  assert.deepEqual(at, [4, 0]);
  const [picker] = await Promise.all([page.waitForFileChooser(), page.click('.import-menu [role="menuitem"]')]);
  assert.equal(picker.isMultiple(), true);
  await picker.cancel();
});

test('at the window\'s top, by Settings\' choice: the page under it, its lists below it', { skip: !chromePath() }, async (t) => {
  const page = await open(t, '/settings');
  await page.evaluate(() => document.querySelector('#dockToggle').scrollIntoView({ block: 'center' })).catch(() => {});
  const segment = await page.evaluate(() => [...document.querySelectorAll('#dockToggle button, #dockToggle [role="radio"]')].map((b) => b.textContent));
  assert.deepEqual(segment, ['Bottom', 'Top']);
  await page.evaluate(() => [...document.querySelectorAll('#dockToggle button, #dockToggle [role="radio"]')][1].click());
  await until(page, () => document.documentElement.dataset.dock === 'top', null, { what: 'the choice' });
  await page.evaluate(() => scrollTo(0, 0));
  const at = await page.evaluate(() => { const b = document.querySelector('.phone-bar').getBoundingClientRect(), h = document.querySelector('.phone-title').getBoundingClientRect(); return [b.top, h.top >= b.bottom]; });
  assert.deepEqual(at, [16, true]);
  await page.click('#phoneHere');
  await until(page, () => { const m = document.querySelector('#phonePlaces'); return !!m?.matches('[data-open]') && m.checkVisibility() && !m.getAnimations().length; }, null, { what: 'the list' });
  assert.equal(await page.evaluate(() => document.querySelector('#phonePlaces').getBoundingClientRect().top - document.querySelector('.phone-bar').getBoundingClientRect().bottom), 4);
  await shot(page, 'top');
  await page.evaluate(() => localStorage.setItem('shiori-dock', 'bottom'));
});

test('no motion asked for, none made; Tab reaches every item, its ring whole; a short window still holds the list', { skip: !chromePath() }, async (t) => {
  const page = await open(t, '/library', { sources: 20, height: 360, width: 600 });
  await page.waitForSelector('.card');
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.click('#phoneSearch');
  assert.equal(await page.evaluate(() => document.querySelector('.phone-bar').getAnimations({ subtree: true }).filter((a) => a.animationName).length), 0);
  for (let i = 0; i < 6 && await search(page) === 'open'; i++) await page.keyboard.press('Escape');   // (its suggestions, then it)
  await page.evaluate(() => { document.activeElement.blur(); document.querySelector('.phone-bar .brand-wrap').focus(); });
  const seen = [];
  for (let i = 0; i < 5; i++) { seen.push(await page.evaluate(() => document.activeElement.id || 'logo')); await page.keyboard.press('Tab'); }
  assert.deepEqual(seen, ['logo', 'phoneHere', 'phoneSearch', 'phoneImport', 'phoneSettings']);
  await page.click('#phoneHere');
  await until(page, () => { const m = document.querySelector('#phonePlaces'); return !!m?.matches('[data-open]') && m.checkVisibility() && !m.getAnimations().length; }, null, { what: 'the list' });
  const top = await page.$eval('#phonePlaces', (m) => m.getBoundingClientRect().top);
  assert.ok(top >= 7.9, `inside the window: ${top}`);
  await shot(page, 'short');
});

test('what the page paints first is the bar React draws', { skip: !chromePath() }, async (t) => {
  const page = await open(t, '/settings', { width: 360 });
  const [painted, drawn] = await page.evaluate(async () => {
    const doc = new DOMParser().parseFromString(await (await fetch('/')).text(), 'text/html');
    const link = (root) => { const a = root.querySelector('.phone-bar > .brand-wrap').cloneNode(true); return a.outerHTML.replace(/ vite-ignore(="")?/, ''); };
    return [link(doc), link(document)];
  });
  assert.equal(drawn, painted);
});

for (const look of [['classic', 'dark'], ['mochi', 'dark'], ['marshmallow', 'dark']]) {
  test(`in every look (${look.join(' ')}): the ground under each item the same`, { skip: !chromePath() }, async (t) => {
    const page = await open(t, '/library', { look, touch: false });
    await page.waitForSelector('.card');
    const grounds = [];
    for (const sel of ['.phone-bar .brand-wrap', '#phoneHere', '#phoneSearch', '#phoneImport', '#phoneSettings']) {
      await page.hover(sel);
      await sleep(250);
      grounds.push(await page.$eval(sel, (el) => { const s = getComputedStyle(el); return `${s.backgroundColor} ${s.width} ${s.height}`; }));
    }
    assert.equal(new Set(grounds).size, 1, grounds.join('; '));
    await shot(page, `look-${look.join('-')}`);
  });
}

// The owner (2026-12-25): "the animation of the navbar's search and dropdown are also quite laggy". What moves is moved by
// the graphics chip alone: a transform or an opacity, never a size, a place or a clip, which is laid out or painted again
// every frame; and the lists are built before they are pressed for.
test('the search and the lists move by transform and opacity alone, and the lists are there before the press', { skip: !chromePath() }, async (t) => {
  const page = await open(t, '/library');
  await page.waitForSelector('.card');
  await until(page, () => !!document.querySelector('#phonePlaces') && !!document.querySelector('.import-menu'), null, { what: 'the lists, unopened' });
  assert.equal(await page.$eval('#phonePlaces', (el) => el.checkVisibility()), false);
  const eased = () => page.evaluate(() => [...new Set(document.getAnimations().filter((a) => a.playState === 'running' && a.effect.target.closest('.phone-find, [data-slot="menu"][data-variant^="touch"]') && !a.effect.target.closest('.search-wrap, [data-slot="menu-item"]'))
    .flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))).filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)))].sort());
  await page.evaluate(() => document.querySelector('#phoneSearch').click());
  assert.deepEqual(await eased(), ['opacity', 'transform'], 'the search opening');
  await still(page);
  await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  assert.deepEqual(await eased(), ['opacity', 'transform', 'visibility'], 'and closing (its contents gone at once when faded)');
  await still(page);
  await page.click('#phoneHere');
  await page.waitForSelector('#phonePlaces[data-open]');
  assert.deepEqual(await eased(), ['transform'], 'a list opening');
  await until(page, () => !document.querySelector('#phonePlaces').getAnimations().some((a) => a.playState === 'running'), null, { what: 'the list open' });
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('#phonePlaces').checkVisibility(), null, { what: 'the list gone' });
});

// Where Shiori can't be installed (http from another device: Shiori Desktop's library on the home network), a switch
// gives it the whole screen, from the press itself, and at the first press of each visit after; left, it stays left.
test('Settings: Full screen, on a page that no browser would install; taken again at the next visit\'s first press', { skip: !chromePath() }, async (t) => {
  const page = await open(t, '/settings');
  await page.click('#navAppearance');
  await page.waitForSelector('#fullScreen');
  const full = () => page.evaluate(() => !!document.fullscreenElement);
  const press = async () => (await page.evaluateHandle(() => document.querySelector('#fullScreen').parentElement.querySelector('[role="switch"]'))).click();
  const pressed = async (on, what) => { await until(page, (on) => !!document.fullscreenElement === on, on, { what }); };
  await press();
  await pressed(true, 'the whole screen');
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#phoneSearch');
  assert.equal(await full(), false, 'a browser gives it only at a press');
  await page.click('.phone-title');
  await pressed(true, 'taken again');
  await page.evaluate(() => document.exitFullscreen());
  await pressed(false, 'left');
  await page.click('.phone-title');
  await sleep(300);
  assert.equal(await full(), false, 'left by the person, it stays left');
  await page.click('#navAppearance');
  await page.waitForSelector('#fullScreen');
  await press();
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#phoneSearch');
  await page.click('.phone-title');
  await sleep(300);
  assert.equal(await full(), false, 'switched off');
});
