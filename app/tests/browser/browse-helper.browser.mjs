// browse-helper.browser.mjs — sources a helper adds to the Browse page (app/js/browse-helper.js), from a made-up helper
// answering over the real bridge (stand-in-browse-helper.mjs). As a website (no source of the app's own): Browse
// appears once the helper names a source, its rows alone; a page opened straight at Browse shows nothing until the
// helper's word, never the line saying there is nothing; the next load has Browse from its first frame; the helper gone,
// Browse goes. With the app's own sources (stand-in-sources.mjs): the helper's listed after them, a list, a search, an
// item, a pasted address and a failure's line through the helper, nothing of one source asked of the other. Reading a
// helper's work: its gallery made from the item, the reader's position told, its Download the intent forwarded, no
// page fetched by the app.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';
import { helperSays } from './stand-in-browse-helper.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const SIDE = { id: 'side', name: 'Side Shelf', lists: ['latest', { id: 'top-week', name: 'Top this week' }], search: true };
const ALPHA = { id: 'alpha', name: 'Alpha', lists: { popular: { total: 6, part: 20 } }, search: { 'cat ears': 3 } };

// A page in `context` (a new one unless given: its own storage and library) at `path`: with the app's own stand-in
// sources where `own` names them, and the made-up helper where `helper` is its spec. Each frame, from the first, whether
// the header's Browse button, Browse's rows and its line saying there is nothing were on screen.
async function open(t, path, { own = null, helper = null, context = null } = {}) {
  let ctx = context;
  if (!ctx) { ctx = await browser.createBrowserContext(); t.after(() => ctx.close().catch(() => {})); }
  const page = await openPage(ctx, origin, own ? { browse: STAND_IN } : {});
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  if (own) await standIn(page, own);
  if (helper) await helperSays(page, helper);
  await page.evaluateOnNewDocument(() => {
    window.__frames = [];
    const tick = () => {
      if (document.getElementById('safeBtn') || document.querySelector('main.browse-page')) {
        window.__frames.push(`${document.getElementById('browseBtn') ? 'B' : '-'}${document.querySelector('.browse-row') ? 'R' : '-'}${document.getElementById('browseEmpty') ? 'E' : '-'}`);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return { page, context: ctx };
}
const rows = (page) => page.$$eval('.browse-row', (rs) => rs.map((r) => {
  const box = r.querySelector('[data-slot="select-trigger"]'), pick = box && (box.querySelector('.truncate') ?? box).textContent;
  return `${r.querySelector('.browse-row-title').textContent}${pick ? ` [${pick}]` : ''}: ${r.querySelectorAll('a.browse-card').length}`;
}));
const said = (page, type) => page.evaluate((type) => globalThis.__helper.asked.filter((m) => m.type === type), type);
const frames = (page) => page.evaluate(() => [...new Set(window.__frames)]);
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);
async function submit(page, text) {
  await page.$eval('#browseSearch', (i) => { i.focus(); getSelection().selectAllChildren(i); });
  await page.keyboard.press('Backspace');
  await page.type('#browseSearch', text);
  await page.keyboard.press('Enter');
}

test('as a website: Browse appears once a helper names a source, its rows alone; kept for the next load from its first frame; the helper gone, Browse goes', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page, context } = await open(t, '/', { helper: { sources: [SIDE], readyAfter: 150, wordAfter: 200 } });
  await until(page, () => !!document.getElementById('browseBtn') && window.__frames.at(-1) === 'B--', null, { what: 'Browse, in a frame' });
  const seen = await frames(page);
  // (A slow first load draws its header only once the helper's word is in: Browse from its first frame.)
  assert.ok(seen.join() === '---,B--' || seen.join() === 'B--', `no Browse, then Browse: never the other way (${seen})`);
  await page.click('#browseBtn');
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length === 6, null, { what: 'the helper\'s row' });
  assert.deepEqual(await rows(page), ['Side Shelf [Latest]: 6'], 'its row alone, its lists in its Select');
  // Its own name for a list, as given.
  await page.click('[data-row^="side:"] [data-slot="select-trigger"]');
  await page.waitForSelector('[data-slot="select-list"] [data-slot="select-option"]');
  assert.deepEqual(await page.$$eval('[data-slot="select-list"] [data-slot="select-option"]', (os) => os.map((o) => o.textContent)), ['Latest', 'Top this week']);
  await page.keyboard.press('Escape');

  // The next load: Browse from the first frame the header is drawn in.
  const again = (await open(t, '/', { helper: { sources: [SIDE], readyAfter: 150, wordAfter: 200 }, context })).page;
  await until(again, () => globalThis.__helper.asked.some((m) => m.type === 'EXT_BROWSE_SOURCES'), null, { what: 'asked again' });
  await sleep(400);
  assert.deepEqual(await frames(again), ['B--'], 'Browse in every frame');
  // Opened straight at a list of the helper's: its cards.
  await go(again, '/browse?source=side&list=top-week');
  await until(again, () => document.querySelectorAll('.browse-grid .browse-card[data-ref]').length === 6, null, { what: 'the list' });
  assert.equal(await again.$eval('main h1', (h) => h.textContent), 'Side Shelf · Top this week');

  // No helper any more: Browse is there from what was kept, until no word comes.
  const gone = (await open(t, '/', { context })).page;
  await until(gone, () => !document.getElementById('browseBtn') && window.__frames.length > 0, null, { what: 'Browse gone', timeout: 12000 });
  assert.deepEqual(await frames(gone), ['B--', '---']);
});

test('Browse opened straight, the helper\'s word still to come: nothing, never "nothing to browse", then its rows; with no helper at all, the line', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/browse', { helper: { sources: [SIDE], readyAfter: 100, wordAfter: 800 } });
  await until(page, () => document.querySelectorAll('.browse-row a.browse-card').length === 6, null, { what: 'the rows' });
  assert.ok(!(await frames(page)).some((f) => f.endsWith('E')), 'never the line saying there is nothing');
  assert.equal(await page.$('#browseEmpty'), null);
  const bare = (await open(t, '/browse')).page;
  await until(bare, () => !!document.getElementById('browseEmpty'), null, { what: 'the line', timeout: 12000 });
  assert.deepEqual(await frames(bare), ['---', '--E'], 'nothing, then the line, once no word came');
});

test('with the app\'s own sources: the helper\'s after them; its list, search, item, pasted address and failure through the helper; nothing of one asked of the other', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/browse', { own: { sources: [ALPHA] }, helper: { sources: [SIDE], fail: { 'side:item': 'sign-in' } } });
  await until(page, () => document.querySelectorAll('.browse-row').length === 2 && document.querySelectorAll('.browse-row a.browse-card').length === 12, null, { what: 'the rows' });
  assert.deepEqual(await rows(page), ['Alpha · Popular: 6', 'Side Shelf [Latest]: 6'], 'the app\'s own first');
  await submit(page, 'Cat Ears');
  await until(page, () => document.querySelectorAll('[data-searched] .browse-row').length === 2 && !document.querySelector('[data-searched] [data-slot="spinner"]'), null, { what: 'the search' });
  assert.deepEqual((await rows(page)).sort(), ['Alpha: 3', 'Side Shelf: 2']);
  assert.deepEqual((await said(page, 'EXT_BROWSE')).filter((m) => m.call !== 'cover').map(({ source, call, args }) => [source, call, args]), [
    ['side', 'list', ['latest', null]], ['side', 'search', ['Cat Ears', null]],
  ], 'the text as typed (a run of spaces one, as the library\'s box reads it)');
  // An item: through the helper, its line when it wants a sign-in.
  await page.click('[data-row="side"] a.browse-card');
  await until(page, () => !!document.querySelector('.browse-item .browse-failure'), null, { what: 'the item\'s line' });
  assert.equal(await page.$eval('.browse-item .browse-failure', (f) => f.textContent), 'Sign-in required.');
  // A pasted address the helper reads: its item's view.
  await go(page, '/browse');
  await until(page, () => !!document.getElementById('browseSearch') && location.search === '', null, { what: 'the front' });
  await submit(page, 'https://helper.test/side/w-9');
  await until(page, () => location.search === '?source=side&item=w-9', null, { what: 'the item opened' });
  // Nothing of the helper's asked of the app's own fetching; nothing of the app's own asked of the helper.
  assert.deepEqual(await page.evaluate(() => globalThis.__standIn.requests.filter((u) => !u.includes('/alpha/'))), []);
  assert.deepEqual((await said(page, 'EXT_BROWSE')).filter((m) => m.source != null && m.source !== 'side'), []);
  assert.deepEqual((await said(page, 'EXT_BROWSE')).filter((m) => m.call === 'reads').map((m) => m.args), [['https://helper.test/side/w-9']]);
});

test('a helper\'s work read: its gallery made from the item, the reader\'s position told the helper; its Download the intent forwarded; no page fetched by the app', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const { page } = await open(t, '/browse?source=side&item=w-1', { helper: { sources: [SIDE] } });
  await until(page, () => document.querySelector('.browse-item h1')?.textContent === 'w-1' && !!document.getElementById('browseRead'), null, { what: 'the work' });
  await page.click('#browseRead');
  await until(page, () => location.pathname === '/reader', null, { what: 'the reader' });
  const gid = await page.evaluate(() => new URLSearchParams(location.search).get('g'));
  await until(page, (gid) => globalThis.__helper.asked.some((m) => m.type === 'EXT_READER_POSITION' && m.galleryId === gid), gid, { what: 'the position told' });
  const position = (await said(page, 'EXT_READER_POSITION')).at(-1);
  assert.deepEqual([position.source, position.sourceRef], ['side', 'w-1']);
  const meta = await page.evaluate(async (gid) => {
    const api = await import('/app/js/api.js');
    const m = await api.meta.get(gid);
    return { source: m.source, sourceId: m.sourceId, sourceUrl: m.sourceUrl, numPages: m.numPages, temp: (await api.galleries.get(gid)).temp, pages: (await api.pages.list(gid)).length };
  }, gid);
  assert.deepEqual(meta, { source: 'side', sourceId: 'w-1', sourceUrl: 'https://helper.test/side/w-1', numPages: 5, temp: true, pages: 0 });
  await page.goBack();
  await until(page, () => !!document.getElementById('browseDownload'), null, { what: 'Download' });
  await page.click('#browseDownload');
  await until(page, () => globalThis.__helper.asked.some((m) => m.type === 'EXT_DOWNLOAD'), null, { what: 'the intent' });
  assert.deepEqual((await said(page, 'EXT_DOWNLOAD')).map((m) => [m.galleryId, m.source]), [[gid, 'side']]);
  assert.deepEqual((await said(page, 'EXT_BROWSE')).map((m) => m.call).filter((c) => c !== 'item' && c !== 'cover' && c !== 'link'), [], 'nothing asked of it but the item, its cover and its link');
});

test('a helper\'s source whose site asks the person something first: Open site opens that page in a tab of this browser, and come back to, what failed is read again; a page that is no https address offers nothing', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const fail = (page) => ({ helper: { sources: [SIDE], fail: { 'side:list': { code: 'check', page } } } });
  const { page: odd } = await open(t, '/browse?source=side&list=latest', fail('javascript:alert(1)'));
  await until(odd, () => window.__helper.asked.some((m) => m.type === 'EXT_BROWSE'), null, { what: 'the list asked' });
  await sleep(200);
  assert.equal(await odd.$('[data-action="open-site"]'), null);
  const { page } = await open(t, '/browse?source=side&list=latest', fail('https://helper.test/read/1'));
  await until(page, () => !!document.querySelector('[data-action="open-site"]'), null, { what: 'its button' });
  await page.evaluate(() => { window.__opened = []; window.open = (...args) => { window.__opened.push(args); return null; }; });
  await page.click('[data-action="open-site"]');
  assert.deepEqual(await page.evaluate(() => window.__opened), [['https://helper.test/read/1', '_blank', 'noopener']]);
  assert.equal(await page.$eval('[data-action="open-site"]', (b) => b.disabled), true, 'till the person is back');
  await page.evaluate(() => { window.__helper.spec.fail = {}; window.dispatchEvent(new Event('focus')); });
  await until(page, () => document.querySelectorAll('a.browse-card, .card').length >= 6 && !document.querySelector('[data-action="open-site"]'), null, { what: 'the list, read again' });
});
