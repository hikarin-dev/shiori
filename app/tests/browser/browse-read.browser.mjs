// browse-read.browser.mjs — reading from Browse (browse-read.js, src/routes/browse/item.tsx, recent.tsx) over made-up
// sources run by the app's own engine (stand-in-sources.mjs). A chapter pressed opens in the reader as a temporary
// gallery, its pages placeholders until they come; the pages come around where it is read as it is turned, and only
// those (the stand-in's picture requests counted); the library page doesn't show it; Browse shows it under Recently
// read with when it expires, opening it again asks for no page stored, and its remove button deletes it. Settings →
// Storage's row changes the expiry shown, and its Clear empties the row. A chapter the library holds (whole) is
// marked In library and opens the library's copy, asking the source nothing. And the layout checklist on what this added:
// phone widths, nothing darker under the pointer, no eased transform, nothing moving after a resize.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';
import { hoverChanges } from './hover-audit.mjs';
import { easedTransforms } from './layers.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const ALPHA = { id: 'alpha', name: 'Alpha', lists: { popular: { total: 6, part: 20 } }, search: false, chapters: 3, pages: 30 };
const SPEC = { sources: [ALPHA] };

// A page over the stand-in source, at `path`, in a browser context of its own (its own library) unless `context`.
async function open(t, path, { context = null, viewport = { width: 1280, height: 900 } } = {}) {
  let ctx = context;
  if (!ctx) { ctx = await browser.createBrowserContext(); t.after(() => ctx.close().catch(() => {})); }
  const page = await openPage(ctx, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, SPEC);
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return { page, context: ctx };
}
// The pictures of pages the stand-in was asked for, as "<chapter ref> <n>", and the page numbers alone.
const asked = (page) => page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/page/'))
  .map((u) => { const [ref, n] = decodeURIComponent(u.split('/page/')[1]).split('/'); return `${ref} ${n}`; }));
const numbers = (list) => list.map((s) => Number(s.split(' ')[1])).sort((a, b) => a - b);
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);
// The top question's button named `label` pressed.
const answer = (page, label) => until(page, (label) => {
  const b = [...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')].find((x) => x.textContent.trim() === label);
  b?.click();
  return !!b;
}, label, { what: `the question's ${label}` });
// Settings with its Browse panel shown (pressed until it shows).
const browsePanel = (page) => until(page, () => {
  const p = document.getElementById('panelBrowse');
  if (p && !p.classList.contains('active')) document.getElementById('navBrowse')?.click();
  return !!p?.classList.contains('active');
}, null, { what: 'Browse' });
const chapterRows = (page, n) => until(page, (n) => document.querySelectorAll('.browse-item li').length === n, n, { what: `${n} chapters` });
const recent = (page) => page.$$eval('[data-row="recent"] .browse-card', (cs) => cs.map((c) => [c.querySelector('.card-title').textContent, c.querySelector('.browse-expires').textContent]));

test('a chapter pressed opens in the reader; its pages come around where it is read, and only those; Recently read shows it; opened again, nothing stored is asked for; removed, it is gone', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/browse?source=alpha&item=alpha-popular-0');
  await chapterRows(page, 3);
  assert.deepEqual(await page.$$eval('.browse-item li', (ls) => ls.map((l) => [!!l.querySelector('button.browse-chapter'), l.querySelector('.browse-held')?.textContent ?? ''])), [[true, ''], [true, ''], [true, '']]);
  await page.click('.browse-item li:first-child button.browse-chapter');
  const gid = await until(page, () => location.pathname === '/reader' && new URLSearchParams(location.search).get('g'), null, { what: 'the reader' });
  // Its thirty pages laid out from its metadata; the first nine asked for, and no more.
  await until(page, () => document.querySelectorAll('#stripView .page-wrap').length === 30, null, { what: 'thirty places' });
  await until(page, async () => (await (await import('/app/js/api.js')).pages.list(new URLSearchParams(location.search).get('g'))).length === 9, null, { what: 'nine pages stored' });
  await sleep(800);
  assert.deepEqual(numbers(await asked(page)), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.ok((await asked(page)).every((s) => s.startsWith('alpha-popular-0#0 ')), 'the chapter pressed');
  assert.equal(await page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/pages/')).length), 1, 'its pages listed once');
  await until(page, () => document.querySelector('#stripView .page-wrap[data-page="1"] img')?.naturalWidth > 0, null, { what: 'page 1 drawn' });
  // Not the library's: neither listed nor counted.
  assert.deepEqual(await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    return [(await api.galleries.get(gid)).temp, (await api.galleries.page({ limit: 1000 })).some((g) => String(g.id) === gid), await api.galleries.count()];
  }, gid), [true, false, 0]);
  // Turned on to page 15: the pages around it, and only those.
  await page.evaluate(() => document.querySelector('#stripView .page-wrap[data-page="15"]').scrollIntoView({ block: 'start' }));
  await until(page, () => document.querySelector('#stripView .page-wrap[data-page="15"] img')?.naturalWidth > 0, null, { what: 'page 15 drawn' });
  await sleep(1000);
  const shown = await page.evaluate(() => [...document.querySelectorAll('#stripView .page-wrap')].findIndex((w) => w.getBoundingClientRect().bottom > innerHeight / 2) + 1);
  const turned = numbers(await asked(page));
  assert.equal(new Set(turned).size, turned.length, 'no page asked for twice');
  assert.ok(turned.every((n) => n <= 9 || (n >= 13 && n <= shown + 8)), `only pages near where it was read (${turned}; at ${shown})`);
  for (let n = 15; n <= 22; n++) assert.ok(turned.includes(n), `page ${n} asked for`);
  const stored = (await page.evaluate(async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).map((p) => p.pageNum), gid)).sort((a, b) => a - b);
  assert.deepEqual(stored, turned, 'each stored as it came');
  // The library page shows nothing of it.
  await go(page, '/library');
  await until(page, () => !!document.querySelector('#root main.library-page'), null, { what: 'the library' });
  await sleep(500);
  assert.equal(await page.$$eval('#grid > .card', (cs) => cs.length), 0);
  // Browse: under Recently read, with when it expires.
  await go(page, '/browse');
  await until(page, () => document.querySelectorAll('[data-row="recent"] .browse-card').length === 1, null, { what: 'Recently read' });
  assert.deepEqual(await recent(page), [['alpha-popular-0 - Chapter 1', 'Expires in 24 h']]);
  assert.deepEqual(await page.$$eval('.browse-row', (rs) => rs.map((r) => r.dataset.row)), ['recent', 'alpha:popular'], 'above the sources\' rows');
  await until(page, () => document.querySelector('[data-row="recent"] img.card-thumb')?.naturalWidth > 0, null, { what: 'its cover' });
  // Opened again: nothing stored is asked for.
  const before = await asked(page);
  await page.click('[data-row="recent"] a.card-title');
  await until(page, (gid) => location.pathname === '/reader' && new URLSearchParams(location.search).get('g') === gid, gid, { what: 'the reader again' });
  await until(page, () => document.querySelectorAll('#stripView .page-wrap').length === 30, null, { what: 'thirty places' });
  await sleep(1500);
  const again = (await asked(page)).slice(before.length);
  assert.deepEqual(numbers(again).filter((n) => stored.includes(n)), [], `nothing stored asked again (${again})`);
  // Removed from Recently read: deleted, after the library card's question.
  await go(page, '/browse');
  await until(page, () => document.querySelectorAll('[data-row="recent"] .browse-card').length === 1, null, { what: 'Recently read' });
  await page.click('[data-row="recent"] .browse-remove');
  await answer(page, 'Delete');
  await until(page, () => !document.querySelector('[data-row="recent"]'), null, { what: 'the row gone' });
  assert.equal(await page.evaluate(async (gid) => (await import('/app/js/api.js')).galleries.get(gid), gid), null);
});

test('Settings → Storage: how long they are kept changes the expiry shown; Clear empties Recently read', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/browse');
  await until(page, () => document.querySelectorAll('.browse-row').length === 1, null, { what: 'the front' });
  assert.equal(await page.$('[data-row="recent"]'), null, 'no row with nothing read');
  // Two read (opened as the page opens them).
  await page.evaluate(async () => {
    const { open } = await import('/app/js/browse-read.js');
    const item = { ref: 'alpha-popular-1', title: 'alpha-popular-1', cover: 'standin://x/alpha/cover/alpha-popular-1' };
    await open('alpha', item, { ref: 'alpha-popular-1#0', title: 'Chapter 1' });
    await open('alpha', { ref: 'single-2', title: 'single-2', cover: null });
  });
  await until(page, () => document.querySelectorAll('[data-row="recent"] .browse-card').length === 2, null, { what: 'two read' });
  assert.deepEqual((await recent(page)).map(([, e]) => e), ['Expires in 24 h', 'Expires in 24 h']);
  await go(page, '/settings');
  await browsePanel(page);
  await until(page, () => !!document.getElementById('browseKeepFor'), null, { what: 'the row' });
  assert.deepEqual(await page.evaluate(() => [document.getElementById('browseKeepFor').dataset.value, document.querySelector('#browseSection [data-slot="card-header"]').textContent,
    /^Space used: /.test(document.getElementById('browseSize').textContent)]), ['86400000', 'Storage', true]);
  const box = await page.evaluate(() => {
    const el = document.getElementById('browseKeepFor');
    el.scrollIntoView({ block: 'center' });
    const r = (el.closest('[data-slot="select"]') || el).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(box.x, box.y);
  await page.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  await sleep(300);
  assert.deepEqual(await page.$$eval('[data-slot="select-list"] [data-slot="select-option"]', (os) => os.map((o) => o.textContent)), ['1 day', '3 days', '1 week', '1 month']);
  await page.click('[data-slot="select-list"] [data-slot="select-option"]:nth-child(2)');
  await until(page, () => document.getElementById('browseKeepFor').dataset.value === String(3 * 86400000), null, { what: 'three days' });
  await go(page, '/browse');
  await until(page, () => document.querySelectorAll('[data-row="recent"] .browse-card').length === 2, null, { what: 'Recently read' });
  assert.deepEqual((await recent(page)).map(([, e]) => e), ['Expires in 3 d', 'Expires in 3 d']);
  // Clear, asked first: the row goes.
  await go(page, '/settings');
  await browsePanel(page);
  await until(page, () => !!document.getElementById('browseClearBtn'), null, { what: 'Clear' });
  await page.click('#browseClearBtn');
  await answer(page, 'Clear');
  await until(page, () => document.getElementById('browseStatus')?.textContent === 'Cleared.', null, { what: 'Cleared.' });
  await go(page, '/browse');
  await until(page, () => document.querySelectorAll('.browse-row').length === 1, null, { what: 'the front' });
  assert.equal(await page.$('[data-row="recent"]'), null);
  assert.deepEqual(await page.evaluate(async () => (await import('/app/js/api.js')).temporary.list()), []);
});

test('a chapter the library holds is marked In library and opens the library\'s copy, asking the source nothing', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/tasks');
  const gid = await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const gid = await api.galleries.resolveSource('alpha-popular-2#1', 'alpha');
    await api.meta.put({ galleryId: gid, source: 'alpha', sourceId: 'alpha-popular-2#1', title: { english: 'Kept chapter', japanese: '', pretty: '' }, numPages: 3 });
    const c = new OffscreenCanvas(60, 86);
    c.getContext('2d').fillRect(0, 0, 60, 86);
    for (const n of [1, 2, 3]) await api.pages.put(gid, n, await c.convertToBlob({ type: 'image/png' }));
    return gid;
  });
  await go(page, '/browse?source=alpha&item=alpha-popular-2');
  await chapterRows(page, 3);
  await until(page, () => !!document.querySelector('.browse-held'), null, { what: 'the mark' });
  assert.deepEqual(await page.$$eval('.browse-item li', (ls) => ls.map((l) => [l.dataset.ref, l.querySelector('.browse-held')?.textContent ?? ''])),
    [['alpha-popular-2#0', ''], ['alpha-popular-2#1', 'In library'], ['alpha-popular-2#2', '']]);
  await page.click('.browse-item li:nth-child(2) button.browse-chapter');
  await until(page, (gid) => location.pathname === '/reader' && new URLSearchParams(location.search).get('g') === gid, gid, { what: 'the library\'s copy' });
  await sleep(800);
  assert.deepEqual(await page.evaluate(() => globalThis.__standIn.requests.filter((u) => /\/(pages|page)\//.test(u))), [], 'nothing asked of the source');
  assert.equal(await page.evaluate(async () => (await (await import('/app/js/api.js')).temporary.list()).length), 0, 'nothing made temporary');
});

test('the layout checklist on what reading added: phone widths, nothing darker under the pointer, no eased transform, a resize final in the next frame', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  // One chapter read and one kept (with a page), so the front has its row and the item its mark. (Of two series: a
  // chapter kept makes its whole series the library's, a chapter read of it too.)
  const { page: seed } = await open(t, '/tasks', { context });
  await seed.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const { open, fetchPage } = await import('/app/js/browse-read.js');
    await open('alpha', { ref: 'alpha-popular-1', title: 'alpha-popular-1', cover: 'standin://x/alpha/cover/alpha-popular-1' }, { ref: 'alpha-popular-1#0', title: 'Chapter 1' });
    const gid = await open('alpha', { ref: 'alpha-popular-0', title: 'alpha-popular-0', cover: null }, { ref: 'alpha-popular-0#1', title: 'Chapter 2' });
    await fetchPage(gid, 'alpha', 'alpha-popular-0#1', 1);
    await api.galleries.keep(gid);
  });
  const views = ['/browse', '/browse?source=alpha&item=alpha-popular-0', '/browse?source=alpha&item=single-1', '/settings'];
  const ready = (path) => (path === '/settings' ? !!document.getElementById('browseKeepFor')
    : path === '/browse' ? document.querySelectorAll('[data-row="recent"] .browse-card img.card-thumb').length === 1
      : path.endsWith('single-1') ? !!document.getElementById('browseDownload')
        : !!document.querySelector('.browse-held'));
  for (const width of [390, 320]) {
    for (const path of views) {
      const { page } = await open(t, path, { context, viewport: { width, height: 844, hasTouch: true, isMobile: true } });
      if (path === '/settings') await browsePanel(page);
      await until(page, ready, path, { what: path });
      const phone = await page.evaluate((path) => {
        // (Settings' buttons are its one size, 36, as every other of its sections has them.)
        const [scope, least] = path === '/settings' ? ['#browseSection', 36] : ['main', 40];
        const small = [...document.querySelectorAll(`${scope} :is(a[data-slot="button"], button)`)].filter((b) => !b.closest('.series-actions')).filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.width < least || r.height < least); }).map((b) => b.id || b.className);
        const past = [...document.querySelectorAll(`${scope} *`)].filter((e) => !e.closest('.browse-run') && e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => e.className);
        return { inner: innerWidth, wide: document.documentElement.scrollWidth - innerWidth, small, past };
      }, path);
      assert.deepEqual(phone, { inner: width, wide: 0, small: [], past: [] }, `${path} at ${width}: no sideways scroll, every button a finger's size`);
      await page.close();
    }
  }
  for (const path of views) {
    const { page } = await open(t, path, { context });
    if (path === '/settings') await browsePanel(page);
    await until(page, ready, path, { what: path });
    if (path === '/browse') {
      // The card's foot: its words on a line of their own, then Download and remove side by side at its end, inside it.
      const foot = await page.$eval('[data-row="recent"] .browse-card', (c) => {
        const [card, words, download, button] = [c, c.querySelector('.browse-expires'), c.querySelector('.browse-download'), c.querySelector('.browse-remove')].map((e) => e.getBoundingClientRect());
        return [button.right <= card.right + 0.5 && words.left >= card.left - 0.5 && words.right <= card.right + 0.5, download.right <= button.left && Math.abs(download.top - button.top) < 0.5,
          words.bottom <= download.top];
      });
      assert.deepEqual(foot, [true, true, true]);
    }
    await page.mouse.move(2, 2);
    await page.setViewport({ width: 700, height: 900 });
    assert.deepEqual(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(document.getAnimations().map((a) => a.effect?.target?.className))))), [], `${path}: nothing moving after a resize`);
    await page.setViewport({ width: 1280, height: 900 });
    const { changes } = await hoverChanges(page);
    assert.deepEqual(changes.filter((c) => c.darker).map((c) => `${c.element}: ${c.what} ${c.from} → ${c.to}`), [], `${path}: nothing darker under the pointer`);
    assert.deepEqual(await easedTransforms(page), [], `${path}: no transform eased`);
    await page.close();
  }
});
