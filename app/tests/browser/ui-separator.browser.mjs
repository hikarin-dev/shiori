// ui-separator.browser.mjs — Separator (src/components/ui/separator.tsx) as /components shows it: a
// separator to a screen reader in a menu, presentation inside a listbox (where ARIA allows only
// options and groups); one line of the border colour, 1px, held 6px 4px off its neighbours (F30).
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

test('a separator in a menu, presentation in a listbox; one 1px line, held 6px 4px off in a list and 4px 2px in a menu', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const read = (sel) => page.$eval(sel, (el) => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect(), p = el.parentElement.getBoundingClientRect();
    return { role: el.getAttribute('role'), orientation: el.getAttribute('aria-orientation'), height: r.height, ground: s.backgroundColor,
      margin: [s.marginTop, s.marginRight, s.marginBottom, s.marginLeft].join(' '), inset: [r.left - p.left, p.right - r.right] };
  });
  const menu = await read(spec('separator', 'menu'));
  assert.deepEqual([menu.role, menu.orientation], ['separator', 'horizontal']);
  const list = await read(spec('separator', 'list'));
  assert.deepEqual([list.role, list.orientation], ['presentation', null], 'inside a listbox: no separator role');
  const { border } = await tokens(page, { border: '--border' });
  assert.deepEqual([list.height, list.ground, list.margin], [1, border, '6px 4px 6px 4px']);
  assert.deepEqual([menu.height, menu.ground, menu.margin], [1, border, '4px 2px 4px 2px'], 'a menu\'s: 1.3\'s 4px 2px');
  // The frame's line and the 4px every dropdown keeps its rows in (dropdown.ts), plus its own margin:
  // 1 + 4 + 4 in the list, 1 + 4 + 2 in the menu.
  assert.deepEqual(list.inset, [9, 9]);
  assert.deepEqual(menu.inset, [7, 7]);
  // Nothing in the menu and list is focusable because of it.
  assert.equal(await page.$eval(spec('separator', 'menu'), (el) => el.tabIndex), -1);
  assert.deepEqual(page.problems, []);
});
