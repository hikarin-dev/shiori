// settings-browse.browser.mjs — Settings → Browse (src/routes/settings/browse.tsx), over stand-in sources
// (stand-in-sources.mjs) and a made-up helper (stand-in-browse-helper.mjs): every source the page could list, the app's
// own then the helper's, each with its icon's box and a switch; a source turned off is gone from a Browse page open in
// another tab at once (its row, and no pasted address of it read), and back when turned on; every source off, Browse has
// nothing to browse and no Browse button; where nothing could be listed the panel's nav entry is not there. Galleries per
// page for Browse: its choices, saved, following another tab. The sources sorted by a row's grip (the mouse, a finger, the
// arrow keys), the order followed by an open Browse page and kept; a new source last. And the
// layout checklist on the section: desktop and phone widths, nothing darker under the pointer, nothing eased, a resize.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';
import { helperSays } from './stand-in-browse-helper.mjs';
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

const ALPHA = { id: 'alpha', name: 'Alpha', lists: { popular: { total: 6, part: 20 } }, search: false };
const BETA = { id: 'beta', name: 'Beta Comics', lists: { popular: { total: 6, part: 20 } }, search: false };
const SIDE = { id: 'side', name: 'Side Shelf', lists: ['latest'], search: true };
const SHOTS = process.env.SHOTS_DIR;

// A page of `context` at `path`: with the stand-in sources `own` (none: no source of the app's own) and the helper
// announcing `helper` (none: no helper).
async function open(t, context, path, { own = [ALPHA, BETA], helper = [SIDE], viewport = { width: 1280, height: 900 } } = {}) {
  const page = await openPage(context, origin, own ? { browse: STAND_IN } : {});
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  if (own) await standIn(page, { sources: own });
  if (helper) await helperSays(page, { sources: helper });
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
async function fresh(t) {
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  return context;
}
// Settings with its Browse panel shown, once it lists `n` sources.
async function browsePanel(page, n) {
  await until(page, () => !!document.getElementById('navBrowse'), null, { what: 'the Browse panel\'s entry' });
  await until(page, () => { const p = document.getElementById('panelBrowse'); if (!p.classList.contains('active')) document.getElementById('navBrowse').click(); return p.classList.contains('active'); }, null, { what: 'Browse shown' });
  await until(page, (n) => document.querySelectorAll('#browseSources [data-source]').length === n, n, { what: `${n} sources` });
}
// Each source's row: [id, its name, whether its icon's box is there, its switch on].
const switches = (page) => page.$$eval('#browseSources [data-source]', (rows) => rows.map((r) => [r.dataset.source, r.textContent,
  !!r.querySelector('[data-slot="source-icon"]'), r.querySelector('[role="switch"]').getAttribute('aria-checked') === 'true']));
const flip = (page, id) => page.click(`#browseSources [data-source="${id}"] [role="switch"]`);
const frontRows = (page) => page.$$eval('.browse-row[data-row]', (rs) => rs.map((r) => r.dataset.row.split(':')[0]));

test('every source the page could list, each with a switch; one turned off leaves an open Browse page at once, and comes back', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await fresh(t);
  const browse = await open(t, context, '/browse');
  await until(browse, () => document.querySelectorAll('.browse-row[data-row]').length === 3, null, { what: 'three rows' });
  assert.deepEqual(await frontRows(browse), ['alpha', 'beta', 'side']);
  const settings = await open(t, context, '/settings');
  await browsePanel(settings, 3);
  assert.deepEqual(await switches(settings), [['alpha', 'Alpha Legacy', true, true], ['beta', 'Beta Comics Legacy', true, true], ['side', 'Side Shelf Legacy', true, true]]);
  assert.equal(await settings.$eval('#browseSources [data-slot="card-title"]', (h) => h.textContent), 'Sources');
  assert.deepEqual(await settings.$$eval('#panelBrowse > [data-slot="card"]', (cs) => cs.map((c) => c.id)), ['browseSources', 'browseSearching', 'browseCards', 'browseReading', 'browseSection'], 'the sources first, the search, the cards, the reader, then the pages kept');

  await flip(settings, 'beta');
  await flip(settings, 'side');
  await until(settings, () => document.getElementById('browseSourcesStatus')?.textContent === 'Saved.', null, { what: 'Saved.' });
  assert.deepEqual((await switches(settings)).map(([id, , , on]) => [id, on]), [['alpha', true], ['beta', false], ['side', false]]);
  assert.equal(await settings.evaluate(() => localStorage.getItem('shiori:browseSourcesOff')), '["beta","side"]');
  await until(browse, () => document.querySelectorAll('.browse-row[data-row]').length === 1, null, { what: 'the Browse page following, no reload' });
  assert.deepEqual(await frontRows(browse), ['alpha']);
  // A pasted address of a source turned off is searched as words, not opened as its item.
  const asked = () => browse.evaluate(() => globalThis.__helper.asked.filter((m) => m.type === 'EXT_BROWSE').length);
  const before = await asked();
  await browse.type('#browseSearch', 'https://helper.test/side/w1');
  await browse.keyboard.press('Enter');
  await until(browse, () => new URLSearchParams(location.search).get('q') === 'https://helper.test/side/w1', null, { what: 'a search' });
  assert.equal(await asked(), before, 'nothing asked of it');

  // On again: back where it was, the open page following.
  await flip(settings, 'side');
  await browse.goBack();
  await until(browse, () => document.querySelectorAll('.browse-row[data-row]').length === 2, null, { what: 'Side back' });
  assert.deepEqual(await frontRows(browse), ['alpha', 'side']);
  // Shown again (a reload): as it was left.
  await settings.reload({ waitUntil: 'load' });
  await browsePanel(settings, 3);
  assert.deepEqual((await switches(settings)).map(([id, , , on]) => [id, on]), [['alpha', true], ['beta', false], ['side', true]]);
});

test('every source turned off: nothing to browse, no Browse button; the panel stays to turn them on; nothing to list: no panel', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await fresh(t);
  const library = await open(t, context, '/', { own: [ALPHA], helper: null });
  await until(library, () => !!document.getElementById('browseBtn'), null, { what: 'the Browse button' });
  const settings = await open(t, context, '/settings', { own: [ALPHA], helper: null });
  await browsePanel(settings, 1);
  await flip(settings, 'alpha');
  // (Each tab looked at in front: a hidden one's page is throttled.)
  await library.bringToFront();
  await until(library, () => !document.getElementById('browseBtn'), null, { what: 'the Browse button gone, no reload' });
  assert.equal(await settings.evaluate(() => document.getElementById('panelBrowse').classList.contains('active')), true, 'the panel still shows');
  const browse = await open(t, context, '/browse', { own: [ALPHA], helper: null });
  await until(browse, () => !!document.getElementById('browseEmpty'), null, { what: 'nothing to browse' });
  await settings.bringToFront();
  await flip(settings, 'alpha');
  await library.bringToFront();
  await until(library, () => !!document.getElementById('browseBtn'), null, { what: 'the Browse button back' });

  // Nothing the page could list (no source of the app's own, no helper): no Browse entry.
  const plain = await open(t, await fresh(t), '/settings', { own: null, helper: null });
  await until(plain, () => !!document.getElementById('navStorage'), null, { what: 'Settings' });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await plain.$('#navBrowse'), null);
});

test('Galleries per page for Browse: Continuous unless chosen, its choices, saved as chosen, following another tab', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await fresh(t);
  const settings = await open(t, context, '/settings', { helper: null });
  await browsePanel(settings, 2);
  const shown = () => settings.$eval('#browsePerPage', (s) => [s.dataset.value, s.textContent]);
  assert.deepEqual(await shown(), ['continuous', 'Continuous']);
  assert.equal(await settings.$eval('#browseCards [data-slot="card-title"]', (h) => h.textContent), 'Gallery cards');
  await settings.click('#browsePerPage');
  await settings.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(await settings.$$eval('[data-slot="select-list"] [data-slot="select-option"]', (os) => os.map((o) => o.textContent)), ['25', '50', '75', '100', 'Continuous']);
  await settings.click('[data-slot="select-list"] [data-slot="select-option"]:nth-child(2)');
  await until(settings, () => document.getElementById('browsePerPage').dataset.value === '50', null, { what: '50' });
  assert.equal(await settings.evaluate(() => localStorage.getItem('shiori:browsePerPage')), '"50"');
  assert.equal(await settings.evaluate(() => localStorage.getItem('shiori:libPerPage')), null, 'the library\'s is its own');
  await until(settings, () => document.getElementById('browseCardsStatus')?.textContent === 'Saved.', null, { what: 'Saved.' });
  // Another tab's choice followed; a stored value that is no choice shows Continuous.
  const other = await open(t, context, '/tasks', { own: null, helper: null });
  await other.evaluate(() => localStorage.setItem('shiori:browsePerPage', '"100"'));
  await settings.bringToFront();
  await until(settings, () => document.getElementById('browsePerPage').dataset.value === '100', null, { what: 'the other tab\'s 100' });
  await other.evaluate(() => localStorage.setItem('shiori:browsePerPage', '"30"'));
  await settings.bringToFront();
  await until(settings, () => document.getElementById('browsePerPage').dataset.value === 'continuous', null, { what: 'Continuous' });
});

test('the layout checklist on the section: desktop and phone widths, nothing past its row, hover, nothing eased, a resize', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await fresh(t);
  for (const [width, phone] of [[1280, false], [700, false], [390, true], [320, true]]) {
    const viewport = phone ? { width, height: 844, hasTouch: true, isMobile: true } : { width, height: 900 };
    const page = await open(t, context, '/settings', { viewport });
    await browsePanel(page, 3);
    const fit = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#browseSources [data-source]')].map((r) => {
        const row = r.getBoundingClientRect(), s = r.querySelector('[role="switch"]').getBoundingClientRect();
        const icon = r.querySelector('[data-slot="source-icon"]').getBoundingClientRect(), name = r.querySelector('[id$="-name"]').getBoundingClientRect();
        const mid = (b) => (b.top + b.bottom) / 2;
        return { inside: s.left >= row.left && s.right <= row.right + 0.5, icon: `${icon.width}x${icon.height}`,
          centred: Math.abs(mid(icon) - mid(name)) < 1 && Math.abs(mid(name) - mid(s)) < 1 };
      });
      return { inner: innerWidth, wide: document.documentElement.scrollWidth - innerWidth, rows };
    });
    assert.deepEqual(fit, { inner: width, wide: 0, rows: Array(3).fill({ inside: true, icon: '16x16', centred: true }) }, `${width}: no sideways scroll, the switch in its row, the icon beside the name`);
    if (SHOTS && (width === 1280 || width === 390)) {
      mkdirSync(SHOTS, { recursive: true });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${SHOTS}/settings-browse-${width}.png`, fullPage: true });
    }
    if (!phone) {
      await page.mouse.move(2, 2);
      await page.setViewport({ width: width - 200, height: 900 });
      assert.deepEqual(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(document.getAnimations().map((a) => a.effect?.target?.className))))), [], `${width}: nothing moving after a resize`);
      await page.setViewport({ width, height: 900 });
      const { changes } = await hoverChanges(page);
      assert.deepEqual(changes.filter((c) => c.darker).map((c) => `${c.element}: ${c.what} ${c.from} → ${c.to}`), [], 'nothing darker under the pointer');
      assert.deepEqual(await easedTransforms(page), [], 'no transform eased');
    }
    await page.close();
  }
});

// The rows' ids as listed, and as they show (top to bottom) once their slides have run.
const order = async (page) => { await page.evaluate(() => Promise.all([...document.querySelectorAll('#browseSources [data-source]')].flatMap((r) => r.getAnimations()).map((a) => a.finished.catch(() => {})))); return page.$$eval('#browseSources [data-source]', (rows) => [rows.map((r) => r.dataset.source).join(' '),
  [...rows].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((r) => r.dataset.source).join(' ')]); };
// Source `id`'s row dragged by its grip by the mouse, `by` rows down (up where less than 0), sampled every frame.
async function dragRow(page, id, by) {
  const grip = await page.$(`#browseSources [data-source="${id}"] [data-slot="source-grip"]`);
  const g = await grip.boundingBox();
  const step = await page.$eval('#browseSources [data-source]', (r) => r.getBoundingClientRect().height);
  const x = g.x + g.width / 2, y = g.y + g.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const trail = [];
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(x, y + (by * step * i) / 10);
    trail.push(await page.evaluate(([id, at]) => new Promise((done) => requestAnimationFrame(() => {
      const row = document.querySelector(`#browseSources [data-source="${id}"]`);
      done({ off: Math.abs(row.querySelector('[data-slot="source-grip"]').getBoundingClientRect().top + 14 - at), lifted: row.hasAttribute('data-dragging'), body: document.body.classList.contains('row-dragging') });
    })), [id, y + (by * step * i) / 10]));
  }
  await page.mouse.up();
  return trail;
}
const menuOf = async (page, trigger) => {
  await page.click(trigger);
  await page.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  const listed = await page.$$eval('[data-slot="select-list"][data-open] [data-slot="select-option"]', (os) => os.map((o) => o.textContent.replace(/Legacy$/, '')).join(', '));
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('[data-slot="select-list"][data-open]'), null, { what: 'the menu closed' });
  return listed;
};

test('the sources sorted by dragging a row\'s grip or by the arrow keys on it: kept at once, followed by an open Browse page\'s rows and menus, kept across a reload; a new source comes last', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await fresh(t);
  const browse = await open(t, context, '/browse?source=alpha&list=popular');
  await until(browse, () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === 6, null, { what: 'Alpha\'s grid' });
  const settings = await open(t, context, '/settings');
  await browsePanel(settings, 3);
  assert.deepEqual(await order(settings), ['alpha beta side', 'alpha beta side']);

  // By the mouse: Side up two rows, following the pointer, the closed hand everywhere.
  const trail = await dragRow(settings, 'side', -2);
  assert.ok(trail.every((f) => f.lifted && f.body), 'lifted, the closed hand, every frame');
  assert.ok(trail.slice(1).every((f) => f.off <= 1), `the row under the pointer every frame (${trail.map((f) => f.off.toFixed(1))})`);
  await until(settings, () => !document.querySelector('#browseSources [data-dragging]') && !document.body.classList.contains('row-dragging'), null, { what: 'set down' });
  assert.deepEqual(await order(settings), ['side alpha beta', 'side alpha beta']);
  assert.equal(await settings.evaluate(() => localStorage.getItem('shiori:browseSourcesOrder')), '["side","alpha","beta"]');
  await until(settings, () => document.getElementById('browseSourcesStatus')?.textContent === 'Saved.', null, { what: 'Saved.' });
  // Let go where it was: nothing changes.
  await dragRow(settings, 'alpha', 0.2);
  assert.deepEqual(await order(settings), ['side alpha beta', 'side alpha beta']);

  // By the keys on its grip: Beta up one; its grip keeps the focus; the place said.
  await settings.focus('#browseSources [data-source="beta"] [data-slot="source-grip"]');
  await settings.keyboard.press('ArrowUp');
  assert.deepEqual(await order(settings), ['side beta alpha', 'side beta alpha']);
  assert.equal(await settings.evaluate(() => document.activeElement.closest('[data-source]')?.dataset.source), 'beta');
  assert.equal(await settings.$eval('[data-slot="source-moved"]', (s) => s.textContent), 'Beta Comics: 2 of 3');
  await settings.keyboard.press('ArrowUp');
  await settings.keyboard.press('ArrowUp');
  assert.deepEqual((await order(settings))[0], 'beta side alpha', 'at the top it stays');
  assert.equal(await settings.$eval('[data-slot="source-moved"]', (s) => s.textContent), 'Beta Comics: 1 of 3');

  // The open Browse page follows: its menu, then its front's rows.
  await browse.bringToFront();
  await until(browse, () => document.querySelector('#browseSourceNav') && true, null, { what: 'the header' });
  assert.equal(await menuOf(browse, '#browseSourceNav'), 'Beta Comics, Side Shelf, Alpha');
  await browse.goto(`${origin}/browse`, { waitUntil: 'load' });
  await until(browse, () => document.querySelectorAll('.browse-row[data-row]').length === 3, null, { what: 'the front' });
  assert.deepEqual(await frontRows(browse), ['beta', 'side', 'alpha']);

  // A reload: as left. A new source (the helper's second): after the ones placed.
  await settings.reload({ waitUntil: 'load' });
  await browsePanel(settings, 3);
  assert.deepEqual((await order(settings))[0], 'beta side alpha');
  const more = await open(t, context, '/settings', { helper: [SIDE, { id: 'new', name: 'New Shelf', lists: ['latest'], search: false }] });
  await browsePanel(more, 4);
  assert.deepEqual((await order(more))[0], 'beta side alpha new');
});

test('the sources card at a phone\'s width: the grip a finger\'s size, a finger on the rows scrolls the page, the grip drags', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, await fresh(t), '/settings', { viewport: { width: 390, height: 844, hasTouch: true, isMobile: true } });
  await browsePanel(page, 3);
  assert.deepEqual(await page.$$eval('#browseSources [data-slot="source-grip"]', (gs) => gs.map((g) => { const r = g.getBoundingClientRect(); return [r.width, r.height, getComputedStyle(g).touchAction]; })),
    Array(3).fill([40, 40, 'none']), 'the grip: 40 square, its drag its own');
  assert.deepEqual(await page.$$eval('#browseSources [data-source]', (rs) => rs.map((r) => getComputedStyle(r).touchAction)), Array(3).fill('auto'), 'elsewhere a finger scrolls');
  // A finger's drag on the grip (touch events through CDP): Alpha down one.
  const g = await (await page.$('#browseSources [data-source="alpha"] [data-slot="source-grip"]')).boundingBox();
  const step = await page.$eval('#browseSources [data-source]', (r) => r.getBoundingClientRect().height);
  const x = g.x + g.width / 2, y = g.y + g.height / 2;
  await page.touchscreen.touchStart(x, y);
  for (let i = 1; i <= 8; i++) await page.touchscreen.touchMove(x, y + (step * 1.2 * i) / 8);
  await page.touchscreen.touchEnd();
  await until(page, () => !document.querySelector('#browseSources [data-dragging]'), null, { what: 'set down' });
  assert.deepEqual((await order(page))[0], 'beta alpha side');
});

test('Search as you type, off until turned on; how many pages are kept ready round the one read, 3 until chosen, All among them, there where the app itself fetches them', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const context = await fresh(t);
  const settings = await open(t, context, '/settings');
  await browsePanel(settings, 3);
  const stored = (key) => settings.evaluate((key) => localStorage.getItem(`shiori:${key}`), key);
  const live = '#browseSearching [role="switch"]';
  assert.equal(await settings.$eval(live, (s) => s.getAttribute('aria-checked')), 'false');
  await settings.click(live);
  await until(settings, () => document.getElementById('browseSearchingStatus')?.textContent === 'Saved.', null, { what: 'Saved.' });
  assert.equal(await stored('browseLiveSearch'), 'true');
  const pick = '#browseReading [data-slot="select-trigger"]';
  assert.equal(await settings.$eval(pick, (b) => (b.querySelector('[aria-hidden="false"]') ?? b).textContent), '3');
  await settings.$eval(pick, (b) => b.scrollIntoView({ block: 'center' }));
  await settings.click(pick);
  await settings.waitForSelector('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  await sleep(300);
  const options = await settings.$$('[data-slot="select-list"][data-open] [data-slot="select-option"]');
  assert.deepEqual(await Promise.all(options.map((o) => o.evaluate((e) => e.textContent))), ['0', '1', '2', '3', '5', '10', '15', '25', 'All']);
  await options.at(-1).click();
  await until(settings, () => localStorage.getItem('shiori:browsePreload') === '"all"', null, { what: 'All kept' });
  // Where only an extension fetches (no source the app reaches itself) it is the extension's to say.
  const other = await open(t, await fresh(t), '/settings', { own: null });
  await browsePanel(other, 1);
  assert.deepEqual(await other.evaluate(() => [!!document.getElementById('browseSearching'), !!document.getElementById('browseReading')]), [true, false]);
});
