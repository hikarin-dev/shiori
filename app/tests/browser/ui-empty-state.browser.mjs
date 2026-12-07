// ui-empty-state.browser.mjs — EmptyState (src/components/ui/empty-state.tsx) as /components shows it:
// each variant's type and spacing as 1.3's (the library's lines 2× apart, Tasks' at the normal line,
// the overview's 13px: F23), the full screen's icon over its message and links 12px apart, the
// icon hidden from a screen reader, a loading line a status. The sizes are the look's tokens (--text-13,
// --text-12, --text-11, --text-10), which since v1.4.2 (e5ea7ec) every theme, Classic too, sets half a
// pixel over 1.3's; the line spacings are held as the same multiples of them. (Since v1.4.3, 7918a63,
// an empty library shows its welcome, library-welcome.browser.mjs; the loose variant, 1.3's two lines,
// is now only the specimen's.)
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

const TEXT = (page) => tokens(page, { t13: ['font-size', '--text-13'], t12: ['font-size', '--text-12'], t11: ['font-size', '--text-11'], t10: ['font-size', '--text-10'] });
const times = (size, k) => `${+(parseFloat(size) * k).toFixed(4)}px`;

const read = (page, sel) => page.$eval(sel, (el) => { const s = getComputedStyle(el); return [s.fontSize, s.lineHeight, s.padding, s.textAlign, s.color]; });

test('each empty as its place had it', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const MUTED = 'rgb(161, 161, 170)';
  const { t13, t12, t10 } = await TEXT(page);
  assert.deepEqual(await read(page, spec('empty', 'library')), [t13, times(t13, 2), '80px 20px', 'center', MUTED]);
  assert.deepEqual(await read(page, spec('empty', 'tasks')), [t13, 'normal', '80px 20px', 'center', MUTED]);
  assert.deepEqual(await read(page, spec('loading-text', 'page')), [t13, 'normal', '80px 20px', 'center', MUTED], 'the overview\'s 14 → --text-13 (F23)');
  assert.deepEqual(await read(page, spec('small-empty', 'md')), [t12, 'normal', '24px 0px', 'center', MUTED]);
  assert.deepEqual(await read(page, spec('small-empty', 'sm')), [t12, 'normal', '10px', 'center', MUTED]);
  assert.deepEqual(await read(page, spec('loading-text', 'note')), [t10, times(t10, 1.55), '0px', 'left', MUTED]);
  assert.equal(await page.$eval(spec('loading-text', 'page'), (el) => el.getAttribute('role')), 'status');
  assert.deepEqual(page.problems, []);
});

test('the full screen: an icon over its message and links, 12px apart, the icon hidden from a screen reader', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const { t12, t11 } = await TEXT(page);
  const screen = await page.$eval(spec('reader-empty', 'screen'), (el) => {
    const icon = el.querySelector('[data-slot="empty-icon"]'), msg = el.querySelector('[data-slot="empty-message"]'), link = el.querySelector('a');
    const i = icon.getBoundingClientRect(), m = msg.getBoundingClientRect(), l = link.getBoundingClientRect();
    return { gaps: [Math.round(m.top - i.bottom), Math.round(l.top - m.bottom)], hidden: icon.getAttribute('aria-hidden'), sizes: [getComputedStyle(icon).fontSize, getComputedStyle(msg).fontSize, getComputedStyle(msg).lineHeight, getComputedStyle(link).fontSize, getComputedStyle(link).color],
      ground: getComputedStyle(el).backgroundColor };
  });
  assert.deepEqual(screen, { gaps: [12, 12], hidden: 'true', sizes: ['48px', t12, times(t12, 1.8), t11, 'rgb(237, 39, 84)'], ground: 'rgb(10, 10, 12)' });
});
