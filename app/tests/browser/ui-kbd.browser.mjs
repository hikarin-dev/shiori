// ui-kbd.browser.mjs — Kbd (src/components/ui/kbd.tsx) as /components shows it: a <kbd>, in the UI
// font (not the browser's monospace), never broken across lines; the default cap 19px tall on the
// page's ground, the outline cap 15px with no ground; a menu's cap is the keys dialog's (F32). Its
// font, sizes, colours and corner are the look's tokens (a theme sets them, Classic too: themes/),
// so they are held to the tokens, not to 1.3's figures.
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

test('a key cap: a <kbd> in the UI font, whole on one line, in its three sizes', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const read = (sel) => page.$eval(sel, (el) => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    return { tag: el.localName, family: s.fontFamily, size: s.fontSize, height: r.height, ground: s.backgroundColor, frame: s.borderTopColor, color: s.color, radius: s.borderTopLeftRadius };
  });
  const key = await read(spec('kb-key', 'default'));
  const menu = await read(spec('ctx-kbd', 'default'));
  const outline = await read(spec('rs-kbd', 'outline'));
  const look = await tokens(page, { font: ['font-family', '--font-sans'], sm: ['font-size', '--text-10'], xs: ['font-size', '--text-9'], radius: ['border-radius', '--radius-4'],
    ground: '--background', frame: '--border', words: '--foreground', outlineFrame: '--input', outlineWords: '--muted-foreground' });
  for (const k of [key, menu, outline]) {
    assert.equal(k.tag, 'kbd');
    assert.equal(k.family, look.font, 'the UI font');
  }
  assert.deepEqual([key.size, key.height, key.ground, key.frame, key.color, key.radius], [look.sm, 20, look.ground, look.frame, look.words, look.radius], 'the keys dialog\'s: 20 (S14)');
  // A menu's cap: the keys dialog's look (F32), in 1.3's size, set in the menu item's line.
  assert.deepEqual({ ...menu, height: key.height }, key, 'a menu\'s cap looks as the keys dialog\'s');
  // Its height its own line's (the UI font's normal line at --text-10: 17 in 1.3's JetBrains Mono) and
  // its 1px padding and frame above and below.
  const line = await page.evaluate((sel) => {
    const probe = document.querySelector(sel).parentElement.appendChild(document.createElement('span'));
    probe.style.cssText = 'display:inline-block;font-size:var(--text-10);line-height:normal';
    probe.textContent = 'I';
    const height = probe.getBoundingClientRect().height;
    probe.remove();
    return height;
  }, spec('ctx-kbd', 'default'));
  assert.equal(menu.height, line + 4, `a menu's cap: its line (${line}) and 2px above and below it`);
  assert.deepEqual([outline.size, outline.height, outline.ground, outline.frame, outline.color], [look.xs, 16, 'rgba(0, 0, 0, 0)', look.outlineFrame, look.outlineWords], 'reader settings\': 16 (S14)');
  // A long cap in a narrow place stays one cap on one line.
  const lines = await page.evaluate((sel) => {
    const el = document.querySelector(sel).parentElement.querySelector('kbd:last-child');
    el.parentElement.style.width = '20px';
    return el.getClientRects().length;
  }, spec('kb-key', 'default'));
  assert.equal(lines, 1);
  assert.deepEqual(page.problems, []);
});
