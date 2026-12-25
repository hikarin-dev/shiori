// browse-safe.browser.mjs — Safe Mode on the Browse page (src/routes/browse.tsx, ./browse/parts.tsx SafeWords), over
// made-up sources run by the app's own engine (stand-in-sources.mjs). The header has the library's Safe Mode button over
// the front, a search and a list's grid, none over an item; it is one choice with the library's (the same stored key,
// so the library opens with it on). On, a card's cover is blurred unless the item is rated safe or suggestive (one
// rated erotica, or not rated at all, is blurred), and its title, id and tags show stand-in words; off again, every
// card is as it was. No card of the page has a tip.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

// Items 0 and 2 rated safe and suggestive, 4 erotica, 1 and 3 with no details (so no rating).
const ALPHA = { id: 'alpha', name: 'Alpha', lists: { popular: { total: 6, part: 20 } }, search: { cats: 2 }, details: true,
  ratings: { 0: 'safe', 2: 'suggestive', 4: 'erotica' } };

async function open(t, path) {
  const ctx = await browser.createBrowserContext();
  t.after(() => ctx.close().catch(() => {}));
  const page = await openPage(ctx, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, { sources: [ALPHA] });
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);
// The cards shown (`selector`), once each has its cover: its ref, its words, whether it is blurred.
const cards = (page, selector) => until(page, (selector) => {
  const all = [...document.querySelectorAll(selector)];
  if (all.length !== 6 || !all.every((c) => c.querySelector('img.card-thumb')?.complete)) return null;
  return all.map((c) => ({
    ref: c.dataset.ref,
    title: c.querySelector('.card-title').textContent,
    id: c.querySelector('.card-id')?.textContent ?? null,
    tags: [...c.querySelectorAll('.card-tag')].map((x) => x.textContent),
    blurred: getComputedStyle(c.querySelector('img.card-thumb')).filter.includes('blur'),
    tip: c.dataset.tip ?? null,
    // The id line's icon: the app's (the tab's) on a blurred card, the source's on any other.
    appIcon: c.querySelector('.card-id-row img')?.src === document.querySelector('link[rel="icon"]').href,
  }));
}, selector, { what: `six cards with covers (${selector})` });
const button = (page) => page.evaluate(() => {
  const b = document.getElementById('safeBtn');
  return b && { pressed: b.getAttribute('aria-pressed'), tip: b.dataset.tip, stored: localStorage.getItem('shiori-safe-mode') };
});
const blurredRefs = (list) => list.filter((c) => c.blurred).map((c) => c.ref.split('-').at(-1));

test('Safe Mode on the front and a grid: covers not rated safe or suggestive blurred, words stood in for; off, all as it was; no card has a tip', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse');
  const tiles = '.browse-row[data-row="alpha:popular"] a.browse-card';
  const plain = await cards(page, tiles);
  assert.deepEqual(blurredRefs(plain), [], 'nothing blurred while it is off');
  assert.deepEqual(plain.map((c) => c.tip), [null, null, null, null, null, null], 'no tip on a card');
  assert.deepEqual(await button(page), { pressed: 'false', tip: 'Enable Safe Mode\n(blur content for sharing)', stored: null });

  await press(page, true);
  assert.deepEqual(await button(page), { pressed: 'true', tip: 'Disable Safe Mode', stored: '1' });
  const front = await cards(page, tiles);
  assert.deepEqual(blurredRefs(front), ['1', '3', '4', '5'], 'erotica and the unrated blurred; safe and suggestive not');
  for (const [i, c] of front.entries()) assert.notEqual(c.title, plain[i].title, `tile ${i}'s title stood in for`);

  // A list's grid: the same, its ids and tags stood in for too (flags and the category's chip keep theirs).
  await go(page, '/browse?source=alpha&list=popular');
  const grid = await cards(page, '.browse-grid > .browse-card[data-ref]');
  assert.deepEqual(blurredRefs(grid), ['1', '3', '4', '5']);
  assert.deepEqual(await button(page), { pressed: 'true', tip: 'Disable Safe Mode', stored: '1' });
  assert.ok(grid.every((c) => !c.title.startsWith('Alpha popular')), 'titles stood in for');
  assert.ok(!grid[0].tags.includes('action') && !grid[0].tags.includes('artist 0'), `tags stood in for (${grid[0].tags})`);
  assert.deepEqual(grid.map((c) => c.tip), [null, null, null, null, null, null]);
  assert.deepEqual(grid.map((c) => c.appIcon), grid.map((c) => c.blurred), "the app's icon in place of the source's on a blurred card");

  // Off: every card as it was.
  await press(page, false);
  const off = await cards(page, '.browse-grid > .browse-card[data-ref]');
  assert.deepEqual(blurredRefs(off), []);
  assert.ok(off.every((c) => !c.appIcon), "the source's icon back");
  assert.ok(off.every((c) => c.title.startsWith('Alpha popular')));
  // (An id's digits are drawn anew, as the library's: one digit is kept one time in ten.)
  assert.ok(grid.some((c, i) => c.id !== off[i].id), 'ids stood in for');
  assert.equal((await button(page)).stored, '0');
});

// The button's box and its gap to Settings, as the page draws them.
const placed = (page) => until(page, () => {
  const sb = document.getElementById('safeBtn'), gb = document.getElementById('settingsBtn');
  if (!sb || !gb) return null;
  const s = sb.getBoundingClientRect(), g = gb.getBoundingClientRect();
  return { width: s.width, height: s.height, top: s.top, gap: g.left - s.right, right: innerWidth - g.right };
}, null, { what: 'Safe Mode and Settings' });
// Pressed, once the page shows it as on or off (`on`).
async function press(page, on) {
  await page.click('#safeBtn');
  await until(page, (on) => document.getElementById('safeBtn')?.getAttribute('aria-pressed') === String(on)
    && (document.querySelector('main.browse-page')?.dataset.cardModes === 'safe') === on, on, { what: `Safe Mode ${on ? 'on' : 'off'}` });
}

test("Safe Mode is the library's choice: on in Browse, the library opens with it on; the button shows over a search, not over an item; drawn as the library's", async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?q=cats');
  await until(page, () => !!document.getElementById('safeBtn') && document.querySelectorAll('.browse-row a.browse-card').length === 2, null, { what: 'the search' });
  const browseBox = await placed(page);
  await press(page, true);
  await go(page, '/browse?source=alpha&item=alpha-popular-0');
  await until(page, () => !!document.querySelector('.browse-item h1'), null, { what: 'the item' });
  assert.equal(await page.$('#safeBtn'), null, 'none over an item');
  await go(page, '/');
  await until(page, () => !!document.querySelector('#grid') && !!document.getElementById('safeBtn'), null, { what: 'the library' });
  assert.deepEqual(await button(page), { pressed: 'true', tip: 'Disable Safe Mode', stored: '1' });
  assert.match(await page.$eval('#grid', (g) => g.dataset.cardModes), /(^| )safe( |$)/);
  assert.deepEqual(browseBox, await placed(page), "the button's box and its gap to Settings the library's");
  // A phone's bar has no button for it: there it stands aside, the choice kept (the owner, 2026-12-25).
  await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true });
  await until(page, () => !document.getElementById('safeBtn') && !/(^| )safe( |$)/.test(document.getElementById('grid').dataset.cardModes ?? ''), null, { what: 'off on a phone' });
  await page.setViewport({ width: 1280, height: 900 });
  await until(page, () => document.getElementById('safeBtn')?.getAttribute('aria-pressed') === 'true', null, { what: 'on again, wider' });
});
