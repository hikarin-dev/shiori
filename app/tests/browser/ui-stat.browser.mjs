// ui-stat.browser.mjs — Stat (src/components/ui/stat.tsx) as /components shows it: a header's total,
// its figure in the brand colour over its name in tiny capitals, on the page's ground; the
// inline figure, bold tabular on the subtle ground, as Settings' total disk writes. Since v1.4.2
// (e5ea7ec) the sizes are the look's tokens (--text-14, --text-16: half a pixel over 1.3's in every
// theme) and the frames its lines (--border, --input: Classic dark's retoned), so each box is held to
// its parts (1.3's 38 and 33.2px were the same sums in JetBrains Mono): the header's 5px padding and
// 1px frame round its figure's line, 2px, and its name; the inline's 6px and 1px round a 1.2 line.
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

test('a header total and an inline figure, each as 1.3 drew it', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const look = await tokens(page, { line: '--border', strong: '--input', value: ['font-size', '--text-14'], inline: ['font-size', '--text-16'] });
  const header = await page.$eval(spec('stat', 'header'), (el) => {
    const v = getComputedStyle(el.querySelector('[data-slot="stat-value"]')), l = getComputedStyle(el.querySelector('[data-slot="stat-label"]')), s = getComputedStyle(el);
    const parts = el.querySelector('[data-slot="stat-value"]').getBoundingClientRect().height + 2 + el.querySelector('[data-slot="stat-label"]').getBoundingClientRect().height + 2 * (5 + 1);
    return { h: el.getBoundingClientRect().height - parts, ground: s.backgroundColor, frame: s.borderTopColor, value: [v.fontSize, v.lineHeight, v.fontWeight, v.color], label: [l.fontSize, l.textTransform, l.color], text: el.innerText.replace(/\s+/g, ' ') };
  });
  assert.deepEqual(header, { h: 0, ground: 'rgb(13, 13, 15)', frame: look.line, value: [look.value, look.value, '700', 'rgb(237, 39, 84)'], label: ['8px', 'uppercase', 'rgb(161, 161, 170)'], text: '6 RUNNING' });
  const inline = await page.$eval(spec('stat', 'inline'), (el) => { const s = getComputedStyle(el); return [+(el.getBoundingClientRect().height - 1.2 * parseFloat(s.fontSize) - 2 * (6 + 1)).toFixed(1), s.fontSize, s.fontWeight, s.fontVariantNumeric, s.backgroundColor, s.borderTopColor]; });
  assert.deepEqual(inline, [0, look.inline, '700', 'tabular-nums', 'rgb(17, 17, 20)', look.strong]);
  assert.deepEqual(page.problems, []);
});
