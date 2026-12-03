// browse-sign-in.browser.mjs — signing in to the built-in sources, over stand-in sources (stand-in-sources.mjs) and a
// stand-in for the desktop app's sign-in (stand-in-sign-in.mjs). Settings → Storage shows a line per source with
// accounts only where this window can sign in (none in a browser), in its three states (Sign in; Signed in as {name};
// Signed in, the site naming no one), and asks only the sources kept as signed in as it shows (one that now answers no
// one signed out); Sign in waits for its window to close, then asks that source; Sign out removes what is kept. On the
// Browse page an item or a chapter that wants a sign-in offers Sign in beside its line (where this window can), and
// tries again once the window closes. And the layout checklist on the new lines: desktop and phone widths, a finger's
// size, nothing darker under the pointer, nothing eased, a resize final in the next frame.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';
import { signInStandIn } from './stand-in-sign-in.mjs';
import { hoverChanges } from './hover-audit.mjs';
import { easedTransforms } from './layers.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const ALPHA = { id: 'alpha', name: 'Alpha', lists: { popular: { total: 4, part: 20 } }, search: false, chapters: 3 };
const BETA = { id: 'beta', name: 'Beta Comics', lists: { popular: { total: 4, part: 20 } }, search: false };
const GAMMA = { id: 'gamma', name: 'Gamma', lists: { popular: { total: 4, part: 20 } }, search: false };

// A page over the stand-in sources, the sign-in offered for `signing` (none: a browser's page), what the app keeps as
// signed in (`kept`, set once, before the first load) and who is signed in at the sites (`signedIn`).
async function open(t, path, { signing = ['alpha', 'beta'], kept = null, signedIn = {}, fail = [], codes = {}, viewport = { width: 1280, height: 900 } } = {}) {
  const page = await openPage(browser, origin, { browse: STAND_IN });
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await standIn(page, { sources: [ALPHA, BETA, GAMMA], fail, codes });
  if (signing) await signInStandIn(page, { sources: signing, signedIn });
  // (Set as the tab first loads, a reload keeping what the page made of it; the browser's storage is every test's.)
  await page.evaluateOnNewDocument((kept) => {
    try {
      if (window !== window.top || sessionStorage.getItem('kept-set')) return;
      sessionStorage.setItem('kept-set', '1');
      if (kept) localStorage.setItem('shiori:sourceAccounts', JSON.stringify(kept)); else localStorage.removeItem('shiori:sourceAccounts');
    } catch { /* a document with no storage of its own */ }
  }, kept);
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
async function storagePanel(page) {
  await until(page, () => !!document.getElementById('navStorage') && !!document.getElementById('clearAllBtn'), null, { what: 'the Storage panel' });
  await until(page, () => { const panel = document.getElementById('panelStorage'); if (!panel.classList.contains('active')) document.getElementById('navStorage').click(); return panel.classList.contains('active'); }, null, { what: 'Storage shown' });
}
// Each line: [source, what it says, its button, the button's accessible name].
const lines = (page) => page.$$eval('#browseAccounts [data-source]', (rows) => rows.map((r) => {
  const b = r.querySelector('button');
  return [r.dataset.source, r.querySelector('[id$="-desc"]')?.textContent ?? '', b.textContent, b.getAttribute('aria-label')];
}));
const signs = (page) => page.evaluate(() => ({ calls: globalThis.__signIn.calls, asked: globalThis.__signIn.asked, kept: JSON.parse(localStorage.getItem('shiori:sourceAccounts') || 'null') }));

test('in a browser\'s page no line is shown and no site asked; the Browse page\'s line stands alone', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/settings', { signing: null, kept: { alpha: { name: 'a' } } });
  await storagePanel(page);
  await until(page, () => !!document.getElementById('browseSection'), null, { what: 'the Browse section' });
  assert.equal(await page.$('#browseAccounts'), null);
  assert.deepEqual(await page.evaluate(() => globalThis.__standIn.requests), []);
  const item = await open(t, '/browse?source=alpha&item=alpha-popular-0', { signing: null, fail: ['alpha:item'], codes: { 'alpha:item': 'sign-in' } });
  await until(item, () => document.querySelector('.browse-info .browse-failure')?.textContent === 'Sign-in required.', null, { what: 'the sign-in line' });
  assert.equal(await item.$('[data-action="sign-in"]'), null);
});

test('Settings: a line per source with accounts, in its three states, asking only the sources kept as signed in', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  // Kept: Alpha (whose site now says no one) and Beta (whose site names the reader).
  const page = await open(t, '/settings', { kept: { alpha: { name: 'old' }, beta: { name: 'reader' } }, signedIn: { beta: { name: 'reader' } } });
  await storagePanel(page);
  await until(page, () => document.querySelectorAll('#browseAccounts [data-source]').length === 2
    && !!document.querySelector('#browseAccounts [data-source="alpha"] [data-action="sign-in"]'), null, { what: 'the lines, Alpha signed out' });
  assert.equal(await page.$eval('#browseAccounts', (s) => s.previousElementSibling.id), 'browseSection', 'after Browse');
  assert.equal(await page.$eval('#browseAccounts h2, #browseAccounts [data-slot="card-title"]', (h) => h.textContent), 'Browse accounts');
  assert.deepEqual(await lines(page), [
    ['alpha', '', 'Sign in', 'Sign in to Alpha'],
    ['beta', 'Signed in as reader', 'Sign out', 'Sign out of Beta Comics'],
  ], 'no line for a source without accounts');
  assert.deepEqual(await signs(page), { calls: [], asked: ['alpha', 'beta'], kept: { beta: { name: 'reader' } } }, 'only the kept ones asked; one answering no one is signed out');

  // Sign in: its window open until it is closed; then the site is asked, and says someone is (naming no one).
  await page.click('#browseAccounts [data-source="alpha"] button');
  await until(page, () => document.querySelector('#browseAccounts [data-source="alpha"] button').disabled, null, { what: 'busy while the window is open' });
  assert.deepEqual((await signs(page)).calls, [['in', 'alpha']]);
  assert.deepEqual((await signs(page)).asked, ['alpha', 'beta'], 'nothing asked while the window is open');
  await page.evaluate(() => globalThis.__signIn.close('alpha', { name: '' }));
  await until(page, () => !!document.querySelector('#browseAccounts [data-source="alpha"] [data-action="sign-out"]'), null, { what: 'Alpha signed in' });
  assert.deepEqual(await lines(page), [
    ['alpha', 'Signed in', 'Sign out', 'Sign out of Alpha'],
    ['beta', 'Signed in as reader', 'Sign out', 'Sign out of Beta Comics'],
  ]);
  assert.deepEqual(await signs(page), { calls: [['in', 'alpha']], asked: ['alpha', 'beta', 'alpha'], kept: { alpha: { name: '' }, beta: { name: 'reader' } } });

  // Sign out: the site's cookies (the desktop app's) and what is kept, asking nothing.
  await page.click('#browseAccounts [data-source="beta"] button');
  await until(page, () => !!document.querySelector('#browseAccounts [data-source="beta"] [data-action="sign-in"]'), null, { what: 'Beta signed out' });
  assert.deepEqual(await signs(page), { calls: [['in', 'alpha'], ['out', 'beta']], asked: ['alpha', 'beta', 'alpha'], kept: { alpha: { name: '' } } });

  // A sign-in window closed without signing in leaves the line as it was.
  await page.click('#browseAccounts [data-source="beta"] button');
  await page.evaluate(() => globalThis.__signIn.close('beta'));
  await until(page, () => !document.querySelector('#browseAccounts [data-source="beta"] button').disabled, null, { what: 'Beta back' });
  assert.deepEqual((await lines(page))[1], ['beta', '', 'Sign in', 'Sign in to Beta Comics']);

  // Shown again (a reload): only the source kept as signed in is asked.
  await page.evaluate(() => { globalThis.__signIn.asked.length = 0; });
  await page.reload({ waitUntil: 'load' });
  await storagePanel(page);
  await until(page, () => document.querySelectorAll('#browseAccounts [data-source]').length === 2, null, { what: 'the lines again' });
  await until(page, () => globalThis.__signIn.asked.length >= 1, null, { what: 'the refresh' });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual((await signs(page)).asked, ['alpha'], 'never the sources not kept as signed in');
});

test('the Browse page: Sign in beside an item\'s or a chapter\'s "Sign-in required.", tried again once its window closes', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&item=alpha-popular-0', { fail: ['alpha:item', 'alpha:pages'], codes: { 'alpha:item': 'sign-in', 'alpha:pages': 'sign-in' } });
  await until(page, () => !!document.querySelector('.browse-info [data-action="sign-in"]'), null, { what: 'the item\'s Sign in' });
  assert.equal(await page.$eval('.browse-info .browse-failure', (f) => f.textContent), 'Sign-in required.');
  await page.click('.browse-info [data-action="sign-in"]');
  await until(page, () => globalThis.__signIn.calls.length === 1, null, { what: 'the window asked' });
  assert.deepEqual((await signs(page)).calls, [['in', 'alpha']]);
  // Signed in there: the item answers now.
  await page.evaluate(() => { globalThis.__standIn.fail.delete('alpha:item'); globalThis.__signIn.close('alpha', { name: 'reader' }); });
  await until(page, () => document.querySelectorAll('.browse-item li').length === 3, null, { what: 'the item read again' });
  assert.deepEqual((await signs(page)).kept, { alpha: { name: 'reader' } }, 'the site asked as the window closed');

  // A chapter: its line and Sign in in its row; once the window closes, read again.
  await page.click('.browse-item li:first-child .browse-chapter');
  await until(page, () => !!document.querySelector('.browse-item li:first-child [data-action="sign-in"]'), null, { what: 'the chapter\'s Sign in' });
  assert.equal(await page.$eval('.browse-item li:first-child .browse-failure', (f) => f.textContent), 'Sign-in required.');
  const pagesAsked = async () => (await page.evaluate(() => globalThis.__standIn.requests)).filter((u) => u.includes('/pages/')).length;
  const before = await pagesAsked();
  await page.click('.browse-item li:first-child [data-action="sign-in"]');
  await page.evaluate(() => { globalThis.__standIn.fail.delete('alpha:pages'); globalThis.__signIn.close('alpha'); });
  await until(page, (before) => globalThis.__standIn.requests.filter((u) => u.includes('/pages/')).length > before, before, { what: 'the chapter tried again' });
  await until(page, () => location.pathname === '/reader', null, { what: 'the reader' });
  assert.ok((await pagesAsked()) > before);
});

test('the layout checklist on the new lines and buttons: desktop and phone widths, a finger\'s size, hover, nothing eased, a resize', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const kept = { beta: { name: 'a reader with a rather long name that has to wrap somewhere' } };
  const signedIn = { beta: kept.beta };
  const ready = (page) => until(page, () => document.querySelectorAll('#browseAccounts [data-source]').length === 2, null, { what: 'the lines' });
  for (const [width, phone] of [[1280, false], [700, false], [390, true], [320, true]]) {
    const viewport = phone ? { width, height: 844, hasTouch: true, isMobile: true } : { width, height: 900 };
    const page = await open(t, '/settings', { kept, signedIn, viewport });
    await storagePanel(page);
    await ready(page);
    const fit = await page.evaluate((phone) => {
      const section = document.getElementById('browseAccounts').getBoundingClientRect();
      const rows = [...document.querySelectorAll('#browseAccounts [data-source]')].map((r) => {
        const b = r.querySelector('button').getBoundingClientRect(), row = r.getBoundingClientRect();
        return { inside: b.left >= row.left - 0.5 && b.right <= row.right + 0.5 && b.top >= row.top - 0.5 && b.bottom <= row.bottom + 0.5, h: b.height, w: b.width, full: Math.abs(b.width - (row.width - 30)) < 1 };
      });
      return { inner: innerWidth, wide: document.documentElement.scrollWidth - innerWidth, within: section.left >= 0 && section.right <= innerWidth + 0.5,
        rows: rows.map((r) => ({ inside: r.inside, finger: !phone || r.h >= 36, full: !phone || r.full })) };
    }, phone);
    assert.deepEqual(fit, { inner: width, wide: 0, within: true, rows: [{ inside: true, finger: true, full: true }, { inside: true, finger: true, full: true }] }, `${width}: in its section, no sideways scroll, a phone's button its row's width`);
    if (!phone) {
      await page.mouse.move(2, 2);
      await page.setViewport({ width: width - 200, height: 900 });
      assert.deepEqual(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(document.getAnimations().map((a) => a.effect?.target?.className))))), [], `${width}: nothing moving after a resize`);
      await page.setViewport({ width, height: 900 });
      const { changes } = await hoverChanges(page);
      assert.deepEqual(changes.filter((c) => c.darker).map((c) => `${c.element}: ${c.what} ${c.from} → ${c.to}`), [], 'nothing darker under the pointer');
      assert.deepEqual(await easedTransforms(page), [], 'no transform eased');
    }
  }
  // Beside the Browse page's lines, at a phone's width: a finger's size, in the row, nothing past the window.
  for (const width of [390, 320]) {
    // (Another item than the test above read: its chapter is the library's now.)
    const page = await open(t, '/browse?source=alpha&item=alpha-popular-1', { fail: ['alpha:pages'], codes: { 'alpha:pages': 'sign-in' }, viewport: { width, height: 844, hasTouch: true, isMobile: true } });
    await until(page, () => document.querySelectorAll('.browse-item li').length === 3, null, { what: 'the item' });
    await page.$eval('.browse-item li:first-child .browse-chapter', (b) => b.click());
    await until(page, () => !!document.querySelector('.browse-item li:first-child [data-action="sign-in"]'), null, { what: 'the chapter\'s Sign in' });
    const row = await page.evaluate(() => {
      const li = document.querySelector('.browse-item li:first-child'), b = li.querySelector('[data-action="sign-in"]').getBoundingClientRect(), r = li.getBoundingClientRect();
      const past = [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => e.className);
      return { finger: b.height >= 40 && b.width >= 40, inside: b.left >= r.left && b.right <= r.right + 0.5, wide: document.documentElement.scrollWidth - innerWidth, past };
    });
    assert.deepEqual(row, { finger: true, inside: true, wide: 0, past: [] }, `a chapter's Sign in at ${width}`);
  }
});
