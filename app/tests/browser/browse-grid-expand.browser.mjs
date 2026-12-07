// browse-grid-expand.browser.mjs — a source's grid's cards grow under the pointer as the library's do
// (gallery-card.css), over made-up sources (stand-in-sources.mjs): a card with many tags grows to show its whole title
// and every tag, drawn over the cards below, and no other card moves; one whose details fit does not grow; it shrinks
// back once the pointer leaves it, by a move or by a scroll (it is the pointer's :hover alone). As in the library, keyboard
// focus rings a card and does not grow it.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const SPEC = { sources: [{ id: 'alpha', name: 'Alpha', lists: { popular: { total: 24, part: 24 } }, details: true, manyTags: [2] }] };

async function open(t, path) {
  const page = await openPage(browser, origin, { browse: STAND_IN });
  t.after(async () => { await page.close(); assert.deepEqual(page.problems, []); });
  await standIn(page, SPEC);
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
// Every card's box (in the page's terms), and whether its tags all show.
const layout = (page) => page.$$eval('.browse-grid > .browse-card', (cs) => cs.map((c) => {
  const r = c.getBoundingClientRect(), tags = c.querySelector('.card-tags');
  return { ref: c.dataset.ref, box: [r.left, r.top + scrollY, r.width].map((n) => +n.toFixed(1)).join(','), height: +r.height.toFixed(1),
    tagsAll: !!tags && tags.scrollHeight <= tags.clientHeight + 1, z: getComputedStyle(c).zIndex };
}));
const rect = (page, ref) => page.$eval(`.browse-grid > .browse-card[data-ref="${ref}"]`, (c) => { const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
const settle = () => sleep(600);   // the card's 0.3s growth and its 0.3s step back, whole

test('a grid card with many tags grows over the cards below as the library\'s, nothing else moving; one whose tags fit does not; it shrinks back as the pointer leaves', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid > .browse-card:not(.browse-placeholder)').length === 24, null, { what: '24 cards' });
  await page.mouse.move(5, 5);
  await settle();
  const rest = await layout(page);
  const many = rest.find((c) => c.ref === 'alpha-popular-2'), few = rest.find((c) => c.ref === 'alpha-popular-0');
  assert.ok(many && few, 'both cards listed');
  assert.equal(many.tagsAll, false, 'at rest, its tags are cut to a row');
  assert.equal(few.height, many.height, 'at rest, every card as tall');
  const unmoved = (now, what) => {
    for (const [i, c] of now.entries()) assert.equal(c.box, rest[i].box, `${what}: ${c.ref} unmoved`);
    for (const [i, c] of now.entries()) if (c.ref !== 'alpha-popular-2') assert.equal(c.height, rest[i].height, `${what}: ${c.ref} as tall`);
  };

  // Hovered: it grows (every tag shown), over the card below it (drawn above it), nothing else moving.
  const m = await rect(page, 'alpha-popular-2');
  await page.mouse.move(m.x + m.w / 2, m.y + 60);
  await settle();
  const hovered = await layout(page);
  const grown = hovered.find((c) => c.ref === 'alpha-popular-2');
  assert.ok(grown.height > many.height + 40, `it grows (${many.height} → ${grown.height})`);
  assert.equal(grown.tagsAll, true, 'every tag shown');
  unmoved(hovered, 'hovered');
  // (Read at its foot, or at the window's foot where it grows past it: since v1.4.2's 20px tags, e5ea7ec,
  // it reaches 929px in a 900px window, and nothing is found at a point outside the window. That point
  // is still on the card below, past this card's foot at rest.)
  const below = await page.evaluate((ref, restBottom) => {
    const c = document.querySelector(`.browse-grid > .browse-card[data-ref="${ref}"]`), r = c.getBoundingClientRect();
    const y = Math.min(r.bottom, innerHeight) - 8;
    return y > restBottom + 16 ? document.elementFromPoint(r.left + r.width / 2, y)?.closest('.browse-card')?.dataset.ref : `not over the card below (${y})`;
  }, 'alpha-popular-2', m.y + m.h);
  assert.equal(below, 'alpha-popular-2', 'drawn over the card below');

  // Away: back to rest.
  await page.mouse.move(5, 5);
  await settle();
  assert.deepEqual(await layout(page), rest, 'shrunk back');

  // One whose tags fit: under the pointer it stays as it was.
  const f = await rect(page, 'alpha-popular-0');
  await page.mouse.move(f.x + f.w / 2, f.y + 60);
  await settle();
  const fewHovered = (await layout(page)).find((c) => c.ref === 'alpha-popular-0');
  assert.equal(fewHovered.height, few.height, 'a card whose tags fit does not grow');
  assert.equal(fewHovered.tagsAll, true);

  // Grown, then scrolled out from under the pointer: it shrinks back, nothing left grown.
  await page.mouse.move(m.x + m.w / 2, m.y + 60);
  await settle();
  assert.ok((await rect(page, 'alpha-popular-2')).h > many.height + 40);
  await page.mouse.wheel({ deltaY: 900 });
  await until(page, () => scrollY >= 800, null, { what: 'scrolled' });
  await page.mouse.move(m.x + m.w / 2 + 1, m.y + 61);
  await settle();
  const after = await page.$eval('.browse-grid > .browse-card[data-ref="alpha-popular-2"]', (c) => [c.matches(':hover'), +c.getBoundingClientRect().height.toFixed(1)]);
  assert.deepEqual(after, [false, many.height], 'not left grown after a scroll');
});

test('keyboard focus rings a grid card and does not grow it, as the library\'s', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid > .browse-card:not(.browse-placeholder)').length === 24, null, { what: '24 cards' });
  await page.mouse.move(5, 5);
  const before = +(await rect(page, 'alpha-popular-2')).h.toFixed(1);
  // (Its cover is its link to the item, as the library card's is.)
  await page.$eval('.browse-grid > .browse-card[data-ref="alpha-popular-2"] .card-thumb-wrap', (a) => a.focus());
  await page.keyboard.press('Shift');
  await settle();
  assert.deepEqual(await page.$eval('.browse-grid > .browse-card[data-ref="alpha-popular-2"]', (c) => [c.matches(':has(:focus-visible)') || c.matches(':focus-within'), +c.getBoundingClientRect().height.toFixed(1)]),
    [true, before]);
});

test('the pointer crossing a whole row quickly moves no card: a row keeps its height while its cards shrink back, and no card has a tip of its title', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/browse?source=alpha&list=popular');
  await until(page, () => document.querySelectorAll('.browse-grid > .browse-card:not(.browse-placeholder)').length === 24, null, { what: '24 cards' });
  await page.mouse.move(5, 5);
  await settle();
  const rest = await layout(page);
  // The second row's cards (those at the second top), each hovered for a frame, one after another: all are out of
  // their row's height at once (each stays out until it has shrunk back).
  const tops = [...new Set(rest.map((c) => c.box.split(',')[1]))];
  const row = rest.filter((c) => c.box.split(',')[1] === tops[1]);
  assert.ok(row.length >= 2 && tops.length >= 3, 'a row of several cards, rows below it');
  for (const c of row) {
    const r = await rect(page, c.ref);
    await page.mouse.move(r.x + r.w / 2, r.y + 60);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  const crossed = await layout(page);
  for (const [i, c] of crossed.entries()) assert.equal(c.box, rest[i].box, `${c.ref} unmoved`);
  await page.mouse.move(5, 5);
  await settle();
  assert.deepEqual(await layout(page), rest, 'at rest again');
  assert.equal(await page.$$eval('.browse-grid > .browse-card[data-tip]', (cs) => cs.length), 0, 'no title tip on a grid card');
});
