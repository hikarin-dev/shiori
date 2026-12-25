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
        even: Math.max(...gaps) - Math.min(...gaps), wide: document.documentElement.scrollWidth - innerWidth, header: document.querySelectorAll('.app-header').length,
      };
    });
    assert.deepEqual(at.bar, [16, 16, 16, 60], `${width}: where it stands`);
    assert.deepEqual(at.size, Array(5).fill([48, 48]), `${width}: five round items`);
    assert.deepEqual([...at.top, ...at.ends], Array(7).fill(6), `${width}: 6px in on every side`);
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
  const ring = () => page.$eval('.phone-find', (el) => { const r = el.getBoundingClientRect(), b = el.parentElement.getBoundingClientRect(); return { insets: [r.left - b.left, r.top - b.top, b.right - r.right, b.bottom - r.bottom], w: r.width, h: r.height }; });
  const small = await ring();
  assert.deepEqual([small.w, small.h], [18, 18]);
  await page.click('#phoneSearch');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'searchBox', 'the box is typed in at once');
  await still(page);
  assert.deepEqual((await ring()).insets, [6, 6, 6, 6]);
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
    const el = document.querySelector('.phone-find'), was = el.getBoundingClientRect().width;
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    return [was, el.getBoundingClientRect().width, document.querySelector('.phone-bar').dataset.search];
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
    await until(page, () => { const m = document.querySelector('#phonePlaces'); return m && !m.getAnimations().length; }, null, { what: 'the list' });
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
  await until(page, () => { const m = document.querySelector('.import-menu'); return m && !m.getAnimations().length; }, null, { what: 'the choice' });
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
  await until(page, () => { const m = document.querySelector('#phonePlaces'); return m && !m.getAnimations().length; }, null, { what: 'the list' });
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
  await until(page, () => { const m = document.querySelector('#phonePlaces'); return m && !m.getAnimations().length; }, null, { what: 'the list' });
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
