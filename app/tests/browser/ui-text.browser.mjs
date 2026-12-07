// ui-text.browser.mjs — the text styles (src/components/ui/text.tsx) as /components shows them: an
// Eyebrow is a block heading in capitals, one weight (600) and one spacing (.1em) in its three sizes
// and tones (F18), rendered as the element its place needs (a label, a heading); a card's title is
// --text-13 bold drawn tight on a 1.35 line; a dialog's title --text-15 bold (F28). The sizes are the
// look's type tokens (a theme sets them, Classic too: half a pixel over 1.3's 9, 10, 11, 13 and 15
// where its typeface asks for it, themes/classic.css), so they are held to the tokens, not figures.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch } from './harness.mjs';
import { componentsPage, spec, tokens } from './specimens.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const read = (page, sel) => page.$eval(sel, (el) => { const s = getComputedStyle(el); return [el.localName, s.display, s.fontSize, s.fontWeight, s.letterSpacing, s.textTransform, s.color]; });

test('eyebrows: one weight and spacing, three sizes, three tones, each the element its place needs', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const size = await tokens(page, { xs: ['font-size', '--text-9'], sm: ['font-size', '--text-10'], md: ['font-size', '--text-11'] });
  // (Its spacing a tenth of its size.)
  const spaced = (px) => `${Math.round(parseFloat(px) * 0.1 * 1000) / 1000}px`;
  assert.deepEqual(await read(page, spec('eyebrow', 'modal-label')), ['label', 'block', size.xs, '600', spaced(size.xs), 'uppercase', 'rgb(161, 161, 170)']);
  assert.deepEqual(await read(page, spec('eyebrow', 'rs-heading')), ['h3', 'block', size.xs, '600', spaced(size.xs), 'uppercase', 'rgb(124, 124, 140)']);
  assert.deepEqual(await read(page, spec('eyebrow', 'tcfg')), ['h3', 'block', size.sm, '600', spaced(size.sm), 'uppercase', 'rgb(255, 209, 102)']);
  assert.deepEqual(await read(page, spec('eyebrow', 'ov-section')), ['h2', 'block', size.md, '600', spaced(size.md), 'uppercase', 'rgb(161, 161, 170)']);
  // A heading keeps no browser margin (the document's reset): its place spaces it.
  assert.equal(await page.$eval(spec('eyebrow', 'ov-section'), (el) => getComputedStyle(el).marginBlockStart), '0px');
  assert.deepEqual(page.problems, []);
});

test('a card\'s title and a dialog\'s', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const size = await tokens(page, { card: ['font-size', '--text-13'], dialog: ['font-size', '--text-15'] });
  const card = await page.$eval(spec('titles', 'card'), (el) => { const s = getComputedStyle(el); return [el.localName, s.fontSize, s.fontWeight, s.letterSpacing, parseFloat(s.lineHeight), el.getBoundingClientRect().height]; });
  const line = parseFloat(size.card) * 1.35;
  assert.deepEqual(card.slice(0, 4), ['h2', size.card, '700', '-0.15px'], 'a card\'s title: --text-13, bold, drawn tight');
  assert.ok(Math.abs(card[4] - line) < 0.01 && Math.abs(card[5] - line) < 0.1, `on a 1.35 line, one line high (${card[4]}, ${card[5]} for ${line})`);
  const dialog = await page.$eval(spec('titles', 'dialog'), (el) => { const s = getComputedStyle(el); return [s.fontSize, s.fontWeight, s.color]; });
  assert.deepEqual(dialog, [size.dialog, '700', 'rgb(244, 244, 245)']);
});
