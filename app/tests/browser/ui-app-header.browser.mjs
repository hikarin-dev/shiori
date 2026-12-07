// ui-app-header.browser.mjs — AppHeader (src/components/ui/app-header.tsx, styles/frame.css) as
// /components shows it: 1.3's band (54px, 20px in, 16 between its parts, 10 in the left, 8 in the
// right, sticky on the header's layer), the "/" and the page menu placed as 1.3's, Settings' form
// (its parts held apart, its taller line, 12px in at 520px or less) opaque by default and 1.3's
// see-through blur one prop away (F33), and the frame the route draws still index.html's own markup.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch } from './harness.mjs';
import { componentsPage, spec, textMotion, tokens } from './specimens.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const look = (page, sel) => page.$eval(sel, (el) => {
  const s = getComputedStyle(el), r = el.getBoundingClientRect();
  const at = (q) => { const p = el.querySelector(q)?.getBoundingClientRect(); return p && [+(p.left - r.left).toFixed(2), +(p.top - r.top).toFixed(2), +p.width.toFixed(2), +p.height.toFixed(2)]; };
  return {
    height: r.height, position: s.position, z: s.zIndex, padding: s.padding, gap: s.gap, justify: s.justifyContent, line: s.lineHeight,
    ground: s.backgroundColor, blur: s.backdropFilter, rule: `${s.borderBottomWidth} ${s.borderBottomColor}`,
    leftGap: getComputedStyle(el.querySelector('.header-left')).gap, rightGap: el.querySelector('.header-right') && getComputedStyle(el.querySelector('.header-right')).gap,
    brand: at('.brand-wrap'), text: at('.brand-text'), sep: at('.brand-sep'), menu: at('.page-nav'),
    sepColour: el.querySelector('.brand-sep') && getComputedStyle(el.querySelector('.brand-sep')).color,
    nameLine: getComputedStyle(el.querySelector('.brand-text')).lineHeight,
    // The name's words as its font sets them: what it takes when shown whole.
    nameWords: (() => { const n = el.querySelector('.brand-text'), s = getComputedStyle(n), c = document.createElement('canvas').getContext('2d'); c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; return c.measureText(n.textContent).width; })(),
    middle: (r.height - parseFloat(s.borderBottomWidth)) / 2,
  };
});
const near = (a, b) => Math.abs(a - b) < 0.01;

// The band, its sides and gaps are 1.3's; the brand is the look's (v1.4.2: every theme, Classic too, draws a
// 28px tile and a 19px name, and Classic dark's lines in --border, the "/" in --input), so where 1.3's
// Tasks header had its parts at figures they are held as relations: on the middle of the band's room
// above its rule, each the header's gap after the one before, the page menu 5px into its gap.
test('the page header: 1.3\'s band, brand, "/" and page menu, its right part', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const tk = await tokens(page, { line: '--border', sep: '--input' });
  const tasks = await look(page, spec('app-header', 'default'));
  assert.deepEqual([tasks.height, tasks.position, tasks.z, tasks.padding, tasks.gap, tasks.leftGap, tasks.rightGap], [54, 'sticky', '30', '0px 20px', '16px', '10px', '8px']);
  assert.deepEqual([tasks.ground, tasks.rule, tasks.line], ['rgb(22, 22, 26)', `1px ${tk.line}`, 'normal']);
  const centred = (b) => near(b[1] + b[3] / 2, tasks.middle);
  const end = (b) => b[0] + b[2];
  assert.ok(tasks.brand[0] === 20 && centred(tasks.brand), `the brand 20px in, on the band's middle: ${tasks.brand}`);
  assert.ok(near(tasks.sep[0], end(tasks.brand) + parseFloat(tasks.leftGap)) && centred(tasks.sep), `the "/" the gap after the brand, on the middle: ${tasks.sep}`);
  assert.ok(near(tasks.menu[0], end(tasks.sep) + 5) && tasks.menu[3] === 26 && centred(tasks.menu), `the page menu 5px into the gap, 26 tall, centred: ${tasks.menu}`);
  assert.equal(tasks.sepColour, tk.sep);
  // The frame alone is index.html's markup to the letter.
  assert.equal(await page.$eval(spec('app-header', 'frame'), (el) => { const c = el.cloneNode(true); for (const a of [...c.attributes]) if (a.name !== 'class') c.removeAttribute(a.name); return c.outerHTML; }),
    await page.$eval('#root > header', (el) => el.outerHTML));
  assert.deepEqual(await textMotion(page, '[data-section="header"]'), []);
  assert.deepEqual(page.problems, []);
});

test('Settings\' header: the common one, opaque by default (F33) and 1.3\'s blur one prop away', async (t) => {
  const page = await componentsPage(t, browser, origin);
  if (!page) return;
  const opaque = await look(page, spec('settings-header', 'opaque'));
  const glass = await look(page, spec('settings-header', 'translucent'));
  // No form of its own: the line, the sides and the brand's line are every page's (1.3's Settings page
  // had space-between, a 1.5 line and the brand on 1.2, which moved the header's words by a fraction of
  // a pixel when the page changed).
  const common = await look(page, spec('app-header', 'default'));
  assert.deepEqual([opaque.justify, opaque.line, opaque.padding, opaque.text], [common.justify, common.line, common.padding, common.text], 'as the page header');
  assert.ok(opaque.nameLine.endsWith('px') && opaque.text[3] === parseFloat(opaque.nameLine), `the brand on its own line, set in pixels: ${opaque.nameLine}, ${opaque.text[3]}`);
  assert.deepEqual([opaque.ground, opaque.blur], ['rgb(22, 22, 26)', 'none']);
  assert.deepEqual([glass.ground, glass.blur], ['color(srgb 0.0862745 0.0862745 0.101961 / 0.94)', 'blur(10px)']);
  assert.deepEqual(opaque.brand, glass.brand);
  assert.deepEqual(page.problems, []);
});

test('on a phone: the page header keeps its band, 12px in on every page', async (t) => {
  const page = await componentsPage(t, browser, origin, { width: 390, height: 844, isMobile: true, hasTouch: true });
  if (!page) return;
  const overview = await look(page, spec('app-header', 'overview'));
  assert.deepEqual([overview.height, overview.padding, overview.brand[0]], [54, '0px 12px', 12]);
  assert.ok(Math.abs(overview.text[2] - overview.nameWords) < 0.5, `the name shown whole: ${overview.text[2]} for ${overview.nameWords}`);
  const settings = await look(page, spec('settings-header', 'opaque'));
  assert.deepEqual([settings.height, settings.padding, settings.brand[0]], [54, '0px 12px', 12]);
  // At 601px the desktop's 20 again (inclusive at 600, as the library's header was).
  await page.setViewport({ width: 601, height: 844, isMobile: true, hasTouch: true });
  for (const name of [['app-header', 'overview'], ['settings-header', 'opaque']]) assert.equal((await look(page, spec(...name))).padding, '0px 20px');
  await page.setViewport({ width: 600, height: 844, isMobile: true, hasTouch: true });
  for (const name of [['app-header', 'overview'], ['settings-header', 'opaque']]) assert.equal((await look(page, spec(...name))).padding, '0px 12px');
  assert.deepEqual(page.problems, []);
});
