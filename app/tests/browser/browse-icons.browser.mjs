// browse-icons.browser.mjs — a source's icon on Browse and on the library's cards, over made-up sources run by the app's
// own engine (stand-in-sources.mjs). Each row's head shows its source's icon left of its name, at the library card's
// 16px, in a box held from the first frame with a quiet ground until the icon comes, nothing in the head moving as it
// does; the engine is asked once a source, the icon kept in the library and shown from there after a reload, asking
// nothing; a search's rows and See all's head show it too, asking nothing more; a source whose module offers none keeps
// the ground. A library card of a built-in source shows its icon. And the layout checklist on the head with its Select:
// a finger's sizes, nothing darker under the pointer, no eased transform, a resize final in the next frame.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';
import { hoverChanges } from './hover-audit.mjs';
import { easedTransforms } from './layers.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const ALPHA = { id: 'alpha', name: 'Alpha', icon: true, lists: { popular: { total: 25, part: 20 }, latest: { total: 8, part: 20 } }, search: { cat: 2 } };
const BETA = { id: 'beta', name: 'Beta Comics', icon: true, lists: { popular: { total: 20, part: 20 } }, search: false };
const GAMMA = { id: 'gamma', name: 'Gamma', lists: { popular: { total: 4, part: 20 } }, search: { cat: 1 } };
const SPEC = { sources: [ALPHA, BETA, GAMMA] };

// A page over the stand-in sources at `path`, in a browser context of its own (a library of its own), recording from
// its first frame the layout shifts and where each part of each row's head stood in its row, each frame.
async function open(t, path, spec = SPEC, viewport = { width: 1280, height: 900 }) {
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const page = await openPage(context, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, spec);
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument(() => {
    window.__seen = { shifts: 0, heads: {} };
    new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__seen.shifts += e.value; }).observe({ type: 'layout-shift', buffered: true });
    const tick = () => {
      for (const r of document.querySelectorAll('.browse-row[data-row]')) {
        const top = r.getBoundingClientRect().top;
        for (const part of ['.browse-source-icon', '.browse-row-title', '.browse-row-pick']) {
          const b = r.querySelector(part)?.getBoundingClientRect();
          (window.__seen.heads[`${r.dataset.row} ${part}`] ??= new Set()).add(b ? [b.left, b.top - top, b.width, b.height].join() : '');
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const iconAsks = (page) => page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/icon/')));
// A change of route as a link in the app makes it (no load).
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);
// Each row's icon box: its size, whether it shows a picture (loaded) or its ground, and its place against the name.
const heads = (page) => page.$$eval('.browse-row[data-row]', (rs) => rs.map((r) => {
  const box = r.querySelector('.browse-source-icon'), img = box.querySelector('img');
  const b = box.getBoundingClientRect(), title = r.querySelector('.browse-row-title').getBoundingClientRect();
  return {
    row: r.dataset.row, size: [b.width, b.height], shows: img ? (img.complete && img.naturalWidth ? 'icon' : 'loading') : 'ground',
    ground: getComputedStyle(box).backgroundColor !== 'rgba(0, 0, 0, 0)', gap: title.left - b.right, centred: Math.abs((b.top + b.bottom) / 2 - (title.top + title.bottom) / 2) < 0.5,
  };
}));
const shown = (page, rows) => until(page, (rows) => rows.every((row) => document.querySelector(`[data-row="${row}"] .browse-source-icon img`)?.naturalWidth), rows, { what: `the icons of ${rows}` });

test('a row\'s head: the source\'s icon left of its name, its box from the first frame, nothing moving as it comes; asked once, kept, and shown after a reload asking nothing', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse', { ...SPEC, holds: ['alpha:icon', 'beta:icon'] });
  await until(page, () => document.querySelectorAll('.browse-row[data-row]').length === 3 && document.querySelectorAll('.browse-row a.browse-card').length === 44, null, { what: 'the rows' });
  const ground = { size: [16, 16], shows: 'ground', ground: true, gap: 8, centred: true };
  assert.deepEqual(await heads(page), [{ row: 'alpha:popular', ...ground }, { row: 'beta:popular', ...ground }, { row: 'gamma:popular', ...ground }],
    'the icon\'s box at the library card\'s 16px, its quiet ground, left of the name, centred on its line');
  await page.evaluate(() => { globalThis.__standIn.release('alpha:icon'); globalThis.__standIn.release('beta:icon'); });
  await shown(page, ['alpha:popular', 'beta:popular']);
  const icon = { size: [16, 16], shows: 'icon', ground: false, gap: 8, centred: true };
  assert.deepEqual(await heads(page), [{ row: 'alpha:popular', ...icon }, { row: 'beta:popular', ...icon }, { row: 'gamma:popular', ...ground }],
    'the icons come into their boxes; a source whose module has none keeps the ground');
  const seen = await page.evaluate(() => ({ shifts: window.__seen.shifts, moved: Object.entries(window.__seen.heads).filter(([, s]) => s.size > 1).map(([k, s]) => `${k}: ${[...s].join(' | ')}`) }));
  assert.deepEqual(seen, { shifts: 0, moved: [] }, 'nothing in a head moved, from its first frame');
  assert.deepEqual(await iconAsks(page), ['standin://x/alpha/icon/', 'standin://x/beta/icon/'], 'each source with one asked once');
  assert.deepEqual(await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    return Promise.all(['alpha', 'beta', 'gamma'].map(async (s) => (await api.icons.get(s))?.dataUrl?.slice(0, 22) ?? null));
  }), ['data:image/png;base64,', 'data:image/png;base64,', null], 'kept in the library');

  // A search's rows and See all's head: the icon at once, nothing asked again.
  await go(page, '/browse?q=cat');
  await until(page, () => document.querySelectorAll('.browse-row[data-row]').length === 2, null, { what: 'the search' });
  await shown(page, ['alpha']);
  assert.deepEqual((await heads(page)).map((h) => [h.row, h.shows, h.gap]).sort(), [['alpha', 'icon', 8], ['gamma', 'ground', 8]], 'a search\'s rows (in the order they answered)');
  await go(page, '/browse?source=alpha&list=popular');
  await until(page, () => document.querySelector('#browseSourceNav .browse-source-icon img')?.naturalWidth, null, { what: 'See all' });
  assert.deepEqual(await page.evaluate(() => {
    const box = document.querySelector('#browseSourceNav .browse-source-icon').getBoundingClientRect(), title = document.querySelector('#browseSourceNav .truncate').getBoundingClientRect();
    return [box.width, box.height, title.left - box.right, Math.abs((box.top + box.bottom) / 2 - (title.top + title.bottom) / 2) < 0.5];
  }), [16, 16, 8, true], 'See all\'s head: the icon before the source\'s name, in its Select');
  assert.equal((await iconAsks(page)).length, 2, 'nothing asked again');

  // A reload: the library's icon, the source asked nothing.
  await page.reload({ waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length >= 20, null, { what: 'See all again' });
  await go(page, '/browse');
  await shown(page, ['alpha:popular', 'beta:popular']);
  assert.deepEqual(await iconAsks(page), [], 'kept icons shown, nothing asked');
});

test('a library card of a built-in source shows its icon on its open button, the source asked once', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/tasks', { sources: [ALPHA] });
  const gid = await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const gid = await api.galleries.resolveSource('alpha-popular-2#1', 'alpha');
    await api.meta.put({ galleryId: gid, source: 'alpha', sourceId: 'alpha-popular-2#1', title: { english: 'Kept chapter', japanese: '', pretty: '' }, numPages: 1 });
    const c = new OffscreenCanvas(60, 86);
    c.getContext('2d').fillRect(0, 0, 60, 86);
    await api.pages.put(gid, 1, await c.convertToBlob({ type: 'image/png' }));
    return gid;
  });
  await go(page, '/library');
  const button = `#grid > .card .card-btn-open[data-id="${gid}"]`;
  await until(page, (b) => document.querySelector(`${b} img`)?.naturalWidth, button, { what: 'its icon' });
  assert.deepEqual(await page.$eval(`${button} img`, (i) => [i.dataset.fav, i.src.slice(0, 22), i.getBoundingClientRect().width]), ['alpha', 'data:image/png;base64,', 16]);
  assert.deepEqual(await iconAsks(page), ['standin://x/alpha/icon/']);
});

test('the layout checklist on a row\'s head with its icon and Select: a finger\'s sizes, nothing darker under the pointer, no eased transform, a resize final in the next frame', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  for (const width of [390, 320]) {
    const page = await open(t, '/browse', SPEC, { width, height: 844, hasTouch: true, isMobile: true });
    await shown(page, ['alpha:popular', 'beta:popular']);
    const phone = await page.evaluate(() => {
      const head = document.querySelector('[data-row="alpha:popular"] .browse-row-head');
      const [icon, title, select, all] = ['.browse-source-icon', '.browse-row-title', 'select', '.browse-see-all'].map((s) => head.querySelector(s).getBoundingClientRect());
      // (Middles to the half pixel: since v1.4.2, e5ea7ec, the title's line is 1.4 of --text-14, 20.3px,
      // laid out in 64ths of a pixel, so its middle is 134.99 where the others' are 135.)
      const mid = (b) => Math.round(b.top + b.bottom) / 2;
      return {
        inner: innerWidth, wide: document.documentElement.scrollWidth - innerWidth, head: head.getBoundingClientRect().height, icon: [icon.width, icon.height], select: select.height, all: all.height,
        line: new Set([mid(icon), mid(title), mid(select), mid(all)]).size, order: icon.right <= title.left && title.right <= select.left && select.right <= all.left,
      };
    });
    assert.deepEqual(phone, { inner: width, wide: 0, head: 40, icon: [16, 16], select: 40, all: 40, line: 1, order: true }, `${width}: the head a finger's height, its parts on one line, in order, nothing past the side`);
    const seen = await page.evaluate(() => ({ shifts: window.__seen.shifts, moved: Object.entries(window.__seen.heads).filter(([, s]) => s.size > 1).map(([k]) => k) }));
    assert.deepEqual(seen, { shifts: 0, moved: [] }, `${width}: nothing in a head moved`);
  }
  const page = await open(t, '/browse');
  await shown(page, ['alpha:popular', 'beta:popular']);
  await page.mouse.move(2, 2);
  await page.setViewport({ width: 700, height: 900 });
  assert.deepEqual(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(document.getAnimations().map((a) => a.effect?.target?.className))))), [], 'nothing moving after a resize');
  await page.setViewport({ width: 1280, height: 900 });
  const { changes } = await hoverChanges(page);
  assert.deepEqual(changes.filter((c) => c.darker).map((c) => `${c.element}: ${c.what} ${c.from} → ${c.to}`), [], 'nothing darker under the pointer');
  assert.deepEqual(await easedTransforms(page), [], 'no transform eased');
});
