// overview-versions.browser.mjs — a series' versions on its overview, in Chrome: the dropdown at the end of the list's
// heading names each by its language and groups; one picked is shown, counted, read from the start and remembered; one with
// nothing here is said to be so; and a version made by hand takes what is added while it is shown.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const id = (n) => `17900000003${String(n).padStart(2, '0')}`;
const A1 = id(1), A2 = id(2), A3 = id(3), B2 = id(4), B3 = id(5), J1 = id(6), LONE = id(7), OTHER = id(8);
let server, origin, browser;

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  const page = await openPage(browser, origin);
  await page.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async (g) => {
    const api = await import('/app/js/api.js');
    const canvas = new OffscreenCanvas(300, 450);
    canvas.getContext('2d').fillRect(0, 0, 300, 450);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    for (const [gid, name, tags = []] of [[g.A1, 'A one'], [g.A2, 'A two'], [g.A3, 'A three'], [g.B2, 'B two'], [g.B3, 'B three'], [g.J1, 'J one'],
      [g.LONE, 'Alone', [{ type: 'language', name: 'english', url: '' }, { type: 'group', name: 'Harbor', url: '' }]], [g.OTHER, 'Other upload']]) {
      await api.meta.put({ galleryId: gid, title: { english: name, japanese: '', pretty: '' }, tags, numPages: 1 });
      await api.pages.put(gid, 1, png);
    }
    const en = (gid, number, group) => ({ id: gid, title: `Chapter ${number}`, number, language: 'en', groups: [group] });
    await api.series.write(g.A1, [en(g.A1, 1, 'Alpha Scans'), en(g.A2, 2, 'Alpha Scans'), en(g.B2, 2, 'Beta'), en(g.A3, 3, 'Alpha Scans'), en(g.B3, 3, 'Beta'),
      { id: g.J1, title: 'Chapter 1', number: 1, language: 'ja', groups: ['Raws'] }], { seriesTitle: { english: 'Series', japanese: '', pretty: '' }, seriesTags: [], versions: [{ language: 'fr' }] });
  }, { A1, A2, A3, B2, B3, J1, LONE, OTHER });
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

async function visit(t, gid, rows, view) {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return null; }
  const page = await openPage(browser, origin);
  t.after(() => page.close().catch(() => {}));
  if (view) await page.setViewport(view);
  await page.goto(`${origin}/overview?g=${gid}`, { waitUntil: 'load' });
  await until(page, (n) => !!document.querySelector('#versionPick') && document.querySelectorAll('.ch-row').length === n, rows, { what: `${rows} rows and the dropdown` });
  return page;
}
// (Every label is in the box, to hold its width: the one not hidden is the one shown.)
const SHOWN = "#versionPick [aria-hidden='false']";
const state = (page) => page.evaluate((shown) => ({
  shown: document.querySelector(shown).textContent.trim(),
  count: document.querySelector('#ovSection .ov-count').textContent,
  rows: [...document.querySelectorAll('.ch-row')].map((r) => r.dataset.chapterId),
  whose: [...document.querySelectorAll('.ch-release')].map((r) => r.textContent),
}), SHOWN);
async function openList(page) {
  await page.click('#versionPick');
  await until(page, () => document.querySelectorAll('[role="option"]').length > 1, null, { what: 'the list open' });
  await new Promise((r) => setTimeout(r, 350));
  return page.evaluate(() => [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent.trim()));
}
async function pick(page, name) {
  await openList(page);
  const at = await page.evaluate((n) => { const b = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.trim() === n).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, name);
  await page.mouse.click(at.x, at.y);
}
const shows = (page, name) => until(page, ([n, s]) => document.querySelector(s)?.textContent.trim() === n && document.getElementById('versionPick').getAttribute('aria-expanded') !== 'true', [name, SHOWN], { what: `${name} shown` });

test('the versions by name, each number once in all of a language; the one picked shown, read and remembered', async (t) => {
  const page = await visit(t, A1, 3);
  if (!page) return;
  assert.deepEqual(await state(page), { shown: 'English - All groups', count: '3', rows: [A1, A2, A3], whose: ['Alpha Scans', 'Alpha Scans', 'Alpha Scans'] });
  assert.deepEqual(await openList(page), ['English - All groups', 'English - Alpha Scans', 'English - Beta', 'Japanese - Raws', 'Frenchnot loaded', 'Add version…']);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/versions-open.png` });
  await page.keyboard.press('Escape');
  await until(page, () => document.getElementById('versionPick').getAttribute('aria-expanded') !== 'true', null, { what: 'the list closed' });
  await pick(page, 'English - Beta');
  await shows(page, 'English - Beta');
  assert.deepEqual(await state(page), { shown: 'English - Beta', count: '2', rows: [B2, B3], whose: [] });
  await until(page, (g) => document.getElementById('readStart')?.getAttribute('href')?.includes(`g=${g}&`), B2, { what: 'read from its first chapter' });
  await page.reload({ waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('.ch-row').length === 2, null, { what: 'remembered' });
  assert.equal((await state(page)).shown, 'English - Beta');
  await pick(page, 'English - All groups');
  await shows(page, 'English - All groups');
  assert.deepEqual(page.problems, []);
});

test('a language its source has can\'t be had with nothing to ask: said, and the version shown stays', async (t) => {
  const page = await visit(t, A1, 3);
  if (!page) return;
  await pick(page, 'Frenchnot loaded');
  await until(page, () => /Couldn’t load this version/.test(document.body.textContent), null, { what: 'said' });
  assert.equal((await state(page)).shown, 'English - All groups');
});

test('a version made by hand of a gallery alone: empty, then what is added is in it, the gallery\'s own version as it was', async (t) => {
  const page = await visit(t, LONE, 0);
  if (!page) return;
  assert.equal((await state(page)).shown, 'English - Harbor', 'named from its own tags');
  await pick(page, 'Add version…');
  await until(page, () => !!document.querySelector('[role="dialog"] input, [role="alertdialog"] input'), null, { what: 'the name asked' });
  await page.type('[role="dialog"] input, [role="alertdialog"] input', 'Spanish - Fans');
  await page.keyboard.press('Enter');
  await shows(page, 'Spanish - Fans');
  await until(page, () => !!document.getElementById('versionEmpty'), null, { what: 'nothing in it yet' });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/versions-empty.png` });
  assert.equal((await state(page)).shown, 'Spanish - Fans');
  await page.evaluate(async ({ LONE, OTHER }) => (await import('/app/js/series.js')).mergeIntoSeries(LONE, OTHER, { version: 'Spanish - Fans' }), { LONE, OTHER });
  await until(page, (g) => document.querySelector('.ch-row')?.dataset.chapterId === g && !document.getElementById('versionEmpty'), OTHER, { what: 'the gallery merged into it' });
  assert.equal((await state(page)).count, '1');
  assert.deepEqual(await openList(page), ['English - Harbor', 'Spanish - Fans', 'Add version…']);
  assert.deepEqual(page.problems, []);
});

for (const [name, width, height] of [['wide', 1280, 800], ['phone', 390, 844], ['narrow', 320, 640]]) {
  test(`the dropdown keeps to the page at ${width}`, async (t) => {
    const page = await visit(t, A1, 3, { width, height });
    if (!page) return;
    await new Promise((r) => setTimeout(r, 400));
    const box = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const pick = r('#versionPick'), head = r('.ov-list-head'), title = r('#ovSection'), row = r('.ch-row');
      return { inside: pick.left >= head.left - 0.5 && pick.right <= head.right + 0.5, overlap: pick.left < title.right && pick.top < title.bottom && pick.bottom > title.top,
        above: pick.bottom <= row.top + 0.5, sideways: document.documentElement.scrollWidth > innerWidth };
    });
    assert.deepEqual(box, { inside: true, overlap: false, above: true, sideways: false });
    if (process.env.SHOTS) { await page.evaluate(() => document.querySelector('.ov-list-head').scrollIntoView({ block: 'center' })); await page.screenshot({ path: `${process.env.SHOTS}/versions-${name}.png` }); }
  });
}
