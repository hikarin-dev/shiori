// study-fonts.browser.mjs — a translation the reader sets as text itself takes the face the server
// lettered it in. The study data names the face and where it is fetched from; the reader fetches it
// once, keeps it for good, holds the text unseen until the face is there (never shown in another
// face first), and puts on the weight and slant the server did. A face that can't be had leaves the
// reader's own face, and an original never takes a translation's face.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

let server, origin, browser;

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

const MONO = '/app/fonts/JetBrainsMono-Regular.woff2';

// Runs in the page: a study text built by the reader's own builder, in a page-sized layer, and
// whether it was held unseen the moment it was built.
async function mount(id, style, tr = 'iiiii\nMMMMM') {
  const study = await import('/app/js/reader-study.js');
  let fg = document.querySelector('.bubble-fg');
  if (!fg) {
    const wrap = document.createElement('div');
    wrap.className = 'page-wrap';
    Object.assign(wrap.style, { position: 'fixed', left: '0', top: '0', width: '900px', height: '600px', zIndex: 1000 });
    const layer = wrap.appendChild(document.createElement('div'));
    layer.className = 'bubble-layer';
    layer.style.setProperty('--pgscale', '1');
    fg = layer.appendChild(document.createElement('div'));
    fg.className = 'bubble-fg';
    document.body.appendChild(wrap);
  }
  const el = study._buildStudyText({ tr, box: { x: 0.02, y: 0.02 + 0.3 * fg.children.length, w: 0.6, h: 0.25 },
    style: { fg: [0, 0, 0], bg: [255, 255, 255], fontSize: 40, ...style } }, true, 900);
  el.id = id;
  fg.appendChild(el);
  return { heldUnseen: el.style.visibility === 'hidden' };
}

// Runs in the page: the text as drawn — whether it shows, its face, weight and slant, and the
// widths of its two lines (equal only in a face whose glyphs are all one width).
function drawn(id) {
  const el = document.getElementById(id), cs = getComputedStyle(el);
  const node = el.querySelector('.study-text-content').firstChild;
  const range = document.createRange();
  const width = (from, to) => { range.setStart(node, from); range.setEnd(node, to); return range.getBoundingClientRect().width; };
  return { visible: cs.visibility === 'visible', family: cs.fontFamily, weight: cs.fontWeight, slant: cs.fontStyle,
    narrow: width(0, 5), wide: width(6, 11) };
}

test('the text takes the lettered face, fetched once and held unseen until it is there', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/reader`, { waitUntil: 'load' });
  const fetched = [];
  page.on('request', (req) => { if (req.url().endsWith(MONO)) fetched.push(req.url()); });
  const font = { name: 'Test-Mono', url: origin + MONO };

  const first = await page.evaluate(mount, 'first', { font });
  assert.equal(first.heldUnseen, true, 'unseen while its face is fetched');
  await until(page, () => getComputedStyle(document.getElementById('first')).visibility === 'visible', null, { what: 'the text shown' });
  const shown = await page.evaluate(drawn, 'first');
  assert.match(shown.family, /^"?shiori-face-\d+/, 'its face comes first');
  assert.ok(Math.abs(shown.narrow - shown.wide) < 0.5, `drawn in the lettered face: lines ${shown.narrow} and ${shown.wide} wide`);
  assert.equal(shown.weight, '400');
  assert.equal(shown.slant, 'normal');

  const second = await page.evaluate(mount, 'second', { font, bold: true, italic: true });
  assert.equal(second.heldUnseen, false, 'a face already there shows at once');
  const styled = await page.evaluate(drawn, 'second');
  assert.equal(styled.family, shown.family);
  assert.equal(styled.weight, '700', 'the weight the server put on');
  assert.equal(styled.slant, 'italic', 'the slant the server put on');
  assert.equal(fetched.length, 1, 'fetched once');

  const kept = await page.evaluate(async (url) => !!(await (await caches.open('shiori-study-fonts')).match(url)), font.url);
  assert.ok(kept, 'kept for good');
  await page.close();
});

test('a face kept before is had without the network', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const font = { name: 'Test-Mono-Kept', url: `${origin}${MONO}?kept` };
  const warm = await openPage(browser, origin);
  await warm.goto(`${origin}/reader`, { waitUntil: 'load' });
  await warm.evaluate(mount, 'warm', { font });
  await until(warm, () => getComputedStyle(document.getElementById('warm')).visibility === 'visible', null, { what: 'the face fetched' });
  await warm.close();

  const page = await openPage(browser, origin);
  await page.goto(`${origin}/reader`, { waitUntil: 'load' });
  await page.setOfflineMode(true);
  await page.evaluate(mount, 'cold', { font });
  await until(page, () => getComputedStyle(document.getElementById('cold')).visibility === 'visible', null, { what: 'the text shown' });
  const shown = await page.evaluate(drawn, 'cold');
  await page.setOfflineMode(false);
  assert.match(shown.family, /^"?shiori-face-\d+/);
  assert.ok(Math.abs(shown.narrow - shown.wide) < 0.5, 'drawn in the kept face');
  await page.close();
});

test('a face that can not be had leaves the reader\'s own, and an original never takes one', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/reader`, { waitUntil: 'load' });
  await page.evaluate(mount, 'missing', { font: { name: 'Gone', url: `${origin}/app/fonts/no-such-face.otf` } });
  await until(page, () => getComputedStyle(document.getElementById('missing')).visibility === 'visible', null, { what: 'the text shown' });
  const own = await page.evaluate(() => {
    const el = document.getElementById('missing');
    return { family: getComputedStyle(el).fontFamily, set: el.style.getPropertyValue('--study-face') };
  });
  assert.doesNotMatch(own.family, /shiori-face/, 'the reader\'s own face');

  const again = await page.evaluate(mount, 'again', { font: { name: 'Gone', url: `${origin}/app/fonts/no-such-face.otf` } });
  assert.equal(again.heldUnseen, false, 'a face known missing holds nothing back');
  assert.doesNotMatch(await page.evaluate(() => getComputedStyle(document.getElementById('again')).fontFamily), /shiori-face/);

  const original = await page.evaluate(async (url) => {
    const study = await import('/app/js/reader-study.js');
    const el = study._buildStudySrc({ src: 'ことば', box: { x: 0.7, y: 0.1, w: 0.2, h: 0.4 },
      style: { dir: 'v', fg: [0, 0, 0], bg: [255, 255, 255], srcFontSize: 30, font: { name: 'Test-Mono', url } } }, true, { w: 900 }, {});
    document.querySelector('.bubble-fg').appendChild(el);
    return getComputedStyle(el).fontFamily;
  }, origin + MONO);
  assert.doesNotMatch(original, /shiori-face/, 'the original keeps its own face');
  await page.close();
});
