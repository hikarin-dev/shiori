// installed-app.browser.mjs — Shiori as an app a phone or a computer installs (the owner, 2026-12-25: installing had
// gone since the pages became one, whose head did not name the manifest). Chrome finds nothing against installing it,
// from any page. It keeps the phone's status bar, on the page's own ground (2026-12-29). And where the page has the
// screen's edges too, grounds and pictures run under a camera at the top and the
// system's bar at the bottom, and every control stands clear of them, in the phone's bar, the header and the reader
// (the screen's edges stood in for by Chrome's own override of the safe areas).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const GID = '1790000000951';
const EDGES = { top: 48, topMax: 48, bottom: 34, bottomMax: 34, left: 0, leftMax: 0, right: 0, rightMax: 0 };
const PHONE = { width: 390, height: 844, hasTouch: true, isMobile: true };
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'A gallery', japanese: '', pretty: '' }, tags: [], numPages: 6 });
    for (let n = 1; n <= 6; n++) { const c = new OffscreenCanvas(300, 430), x = c.getContext('2d'); x.fillStyle = '#7a5'; x.fillRect(0, 0, 300, 430); await api.pages.put(gid, n, await c.convertToBlob({ type: 'image/png' })); }
  }, GID);
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

async function open(t, path, { viewport = PHONE, edges = EDGES, keep = {} } = {}) {
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument((keep) => { for (const [k, v] of Object.entries(keep)) localStorage.setItem(k, v); }, { 'shiori-dock': 'bottom', 'shiori-nav': 'full', ...keep });
  page.cdp = await page.createCDPSession();
  if (edges) await page.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: edges });
  await page.goto(origin + path, { waitUntil: 'load' });
  return page;
}
const box = (page, sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: innerHeight - r.bottom, left: r.left, right: innerWidth - r.right, height: r.height }; });

test('Chrome finds nothing against installing it, from any page; it opens in a window of its own, the status bar kept', { skip: !chromePath() }, async (t) => {
  for (const path of ['/', '/settings', `/overview?g=${GID}`, `/reader?g=${GID}`]) {
    const page = await open(t, path, { edges: null });
    const { url, errors, data } = await page.cdp.send('Page.getAppManifest');
    assert.equal(url, `${origin}/app/manifest.webmanifest`, path);
    assert.deepEqual(errors, [], path);
    const app = JSON.parse(data);
    assert.equal(app.display, 'standalone');
    assert.equal(new URL(app.start_url, url).href, `${origin}/`);
    const { installabilityErrors } = await page.cdp.send('Page.getInstallabilityErrors');
    // (A test's window is a private one, which nothing installs from.)
    assert.deepEqual(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito'), [], path);
  }
});

test('installed, the status bar is on the page\'s own ground, in the look chosen and in the reader; a browser\'s bars are left alone', { skip: !chromePath() }, async (t) => {
  const colour = (page) => page.evaluate(() => document.querySelector('meta[name="theme-color"]')?.content ?? null);
  const ground = (page, name) => page.evaluate((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), name);
  const page = await openPage(browser, origin);
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await page.setViewport(PHONE);
  // (Installed: stood in for by the one question the app asks of it.)
  await page.evaluateOnNewDocument(() => { const asked = window.matchMedia.bind(window); window.matchMedia = (q) => (q === '(display-mode: standalone)' ? { matches: true } : asked(q)); });
  await page.goto(`${origin}/library`, { waitUntil: 'load' });
  await page.waitForSelector('.phone-title');
  const dark = await colour(page);
  assert.ok(dark);
  assert.equal(dark, await ground(page, '--background'));
  await page.evaluate(() => { localStorage.setItem('shiori-mode', 'light'); dispatchEvent(new StorageEvent('storage', { key: 'shiori-mode' })); });
  await until(page, (dark) => document.querySelector('meta[name="theme-color"]').content !== dark, dark, { what: 'the light ground' });
  assert.equal(await colour(page), await ground(page, '--background'));
  await page.goto(`${origin}/reader?g=${GID}`, { waitUntil: 'load' });
  await until(page, () => 'reader' in document.documentElement.dataset, null, { what: 'the reader' });
  assert.equal(await colour(page), await ground(page, '--reader-background'));
  const tab = await open(t, '/library', { edges: null });
  await tab.waitForSelector('.phone-title');
  assert.equal(await colour(tab), null);
});

test('on a phone the bar and the pages\' names clear the screen\'s edges, the overview\'s backdrop runs under them', { skip: !chromePath() }, async (t) => {
  const library = await open(t, '/library');
  await library.waitForSelector('#phoneSearch');
  await library.waitForSelector('.phone-title');
  assert.equal((await box(library, '.phone-bar')).bottom, 34);
  assert.equal((await box(library, '.phone-title')).top, 48 + 14);
  assert.equal(await library.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  if (process.env.SHOTS) await library.screenshot({ path: `${process.env.SHOTS}/edges-library.png` });
  const overview = await open(t, `/overview?g=${GID}`);
  await overview.waitForSelector('#readStart');
  assert.deepEqual([(await box(overview, '#ovBackdrop')).top, (await box(overview, '.series-cover')).top], [0, 48 + 24]);
  if (process.env.SHOTS) await overview.screenshot({ path: `${process.env.SHOTS}/edges-overview.png` });
  const top = await open(t, '/library', { keep: { 'shiori-dock': 'top' } });
  await top.waitForSelector('#phoneSearch');
  await top.waitForSelector('.phone-title');
  assert.equal((await box(top, '.phone-bar')).top, 48);
  assert.ok((await box(top, '.phone-title')).top >= 48 + 60);
});

test('wider, the header\'s band runs under the edges and what is in it stands clear', { skip: !chromePath() }, async (t) => {
  // A phone on its side: the camera at the left.
  const side = { top: 0, topMax: 0, bottom: 21, bottomMax: 21, left: 44, leftMax: 44, right: 44, rightMax: 44 };
  const page = await open(t, '/settings', { viewport: { width: 844, height: 390, hasTouch: true, isMobile: true }, edges: side });
  await page.waitForSelector('#aboutBtn');
  const band = await box(page, '.app-header'), logo = await box(page, '.brand-wrap'), about = await box(page, '#aboutBtn');
  assert.deepEqual([band.left, band.right, band.height, logo.left, about.right], [0, 0, 54, 64, 64]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  // A tablet: the edge at its top.
  for (const [nav, at] of [['full', [0, 54 + 48]], ['floating', [16 + 48, 56]]]) {
    const tablet = await open(t, '/library', { viewport: { width: 900, height: 1200, hasTouch: true, isMobile: true }, keep: { 'shiori-nav': nav } });
    await tablet.waitForSelector('#settingsBtn');
    const header = await box(tablet, '.app-header');
    assert.deepEqual([header.top, header.height], at, nav);
    assert.ok((await box(tablet, '.app-header .brand-wrap')).top >= 48, nav);
    const under = (await box(tablet, '.toolbar')).top;
    assert.equal(under, nav === 'full' ? 102 : 48 + 16 + 56 + 0, `${nav}: the page under it`);
    await tablet.evaluate(() => scrollTo(0, 400));
    assert.equal((await box(tablet, '.app-header')).top, at[0], `${nav}: held there`);
  }
});

test('the reader\'s controls clear the edges in both navigations; its pages run under them', { skip: !chromePath() }, async (t) => {
  for (const [nav, sel] of [['top', '#topbar :is(.brand-wrap, #autoBtn)'], ['side', '#snRail']]) {
    const page = await open(t, `/reader?g=${GID}`, { keep: { 'shiori-reader-nav': nav, 'shiori-reader-pin': '1', 'shiori-reader-side-pin': '1' } });
    await until(page, () => !!document.querySelector('#topbar') && !!document.querySelector('.page-wrap img, #singleInner img, #stripView img'), null, { what: 'the reader' });
    await until(page, () => !document.getAnimations().some((a) => a.playState === 'running'), null, { what: 'the reader still' });
    const seen = await page.evaluate(() => {
      const shown = [...document.querySelectorAll('#topbar :is(a, button, select), #snRail button, #snChapter button, #sideZoom button')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 0);
      const at = shown.map((el) => el.getBoundingClientRect());
      return { count: at.length, high: Math.min(...at.map((r) => r.top)), low: innerHeight - Math.max(...at.map((r) => r.bottom)), bar: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')) };
    });
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/edges-reader-${nav}.png` });
    assert.ok(seen.count > 0 && seen.high >= 48 && seen.low >= 34, `${nav} (${sel}): ${JSON.stringify(seen)}`);
    assert.equal(seen.bar, 102, 'the bar\'s height, in pixels, as reader.js reads it');
  }
});
