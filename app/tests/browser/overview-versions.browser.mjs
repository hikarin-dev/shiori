// overview-versions.browser.mjs — a series' versions on its overview, in Chrome: the dropdown at the end of the list's
// heading names each by its language and groups; one picked is shown, counted, read from the start and remembered; one with
// nothing here is said to be so; a version made by hand takes what is added while it is
// shown; one version alone has nothing to choose; and in edit mode a version is added, and one pressed is renamed.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

const id = (n) => `17900000003${String(n).padStart(2, '0')}`;
const A1 = id(1), A2 = id(2), A3 = id(3), B2 = id(4), B3 = id(5), J1 = id(6), LONE = id(7), OTHER = id(8), BARE = id(9);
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
      [g.LONE, 'Alone', [{ type: 'language', name: 'english', url: '' }, { type: 'group', name: 'Harbor', url: '' }]], [g.OTHER, 'Other upload'], [g.BARE, 'No language']]) {
      await api.meta.put({ galleryId: gid, title: { english: name, japanese: '', pretty: '' }, tags, numPages: 1 });
      await api.pages.put(gid, 1, png);
    }
    const en = (gid, number, group) => ({ id: gid, title: `Chapter ${number}`, number, language: 'en', groups: [group] });
    await api.series.write(g.A1, [en(g.A1, 1, 'Alpha Scans'), en(g.A2, 2, 'Alpha Scans'), en(g.B2, 2, 'Beta'), en(g.A3, 3, 'Alpha Scans'), en(g.B3, 3, 'Beta'),
      { id: g.J1, title: 'Chapter 1', number: 1, language: 'ja', groups: ['Raws'] }], { seriesTitle: { english: 'Series', japanese: '', pretty: '' }, seriesTags: [], versions: [{ language: 'fr' }] });
  }, { A1, A2, A3, B2, B3, J1, LONE, OTHER, BARE });
  await page.close();
});
after(async () => { await browser?.close(); server?.close(); });

async function visit(t, gid, rows, view) {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return null; }
  const page = await openPage(browser, origin);
  t.after(() => page.close().catch(() => {}));
  if (view) await page.setViewport(view);
  // (Listed from the first: chapter-order.browser.mjs has the order.)
  await page.evaluateOnNewDocument(() => localStorage.setItem('shiori:chapterOrder', '"asc"'));
  await page.goto(`${origin}/overview?g=${gid}`, { waitUntil: 'load' });
  await until(page, (n) => !!document.getElementById('ovSection') && document.querySelectorAll('.ch-row').length === n, rows, { what: `${rows} rows and the dropdown` });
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
// The question open, `text` typed over what is in it, Enter.
async function answer(page, text) {
  const box = '[role="dialog"] input, [role="alertdialog"] input';
  await until(page, (b) => !!document.querySelector(b), box, { what: 'the name asked' });
  const was = await page.$eval(box, (i) => [i.value, i.placeholder]);
  await page.click(box);
  await page.keyboard.down('Control');
  await page.keyboard.press('a');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  if (text) await page.type(box, text);
  await page.keyboard.press('Enter');
  await until(page, (b) => !document.querySelector(b), box, { what: 'answered' });
  return was;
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
  assert.deepEqual(await openList(page), ['English - All groups', 'English - Alpha Scans', 'English - Beta', 'Japanese - Raws', 'Frenchnot loaded'], 'none added but in edit mode');
  const list = () => page.evaluate(() => {
    const l = document.querySelector('[data-slot="select-list"]').getBoundingClientRect(), b = document.getElementById('versionPick').getBoundingClientRect();
    const rows = [...document.querySelectorAll('[role="option"]')].map((o) => o.getBoundingClientRect().height);
    return { off: Math.min(Math.abs(l.top - b.bottom - 4), Math.abs(b.top - l.bottom - 4)) < 0.6, ends: Math.abs(l.right - b.right) < 0.6, asWide: l.width >= b.width - 0.6, inside: l.left >= 8 && l.right <= innerWidth, oneLine: new Set(rows.map(Math.round)).size === 1 };
  });
  const STANDS = { off: true, ends: true, asWide: true, inside: true, oneLine: true };
  assert.deepEqual(await list(), STANDS, 'a list of its own, 4px off its box, from its end, a line a version');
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
  await until(page, async (g) => (await (await import('/app/js/api.js')).personal.get(g))?.version?.startsWith('every:'), A1, { what: 'kept' });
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
  assert.equal(await page.$('#versionPick, #versionAdd'), null, 'one version: nothing to choose');
  const below = () => page.$eval('#ovBody', (b) => b.getBoundingClientRect().top + scrollY);
  const top = await below();
  await page.click('#editToggle');
  await page.waitForSelector('#versionAdd');
  assert.equal(await below(), top, 'its button moves nothing below');
  assert.deepEqual(await page.$eval('#versionAdd', (b) => [b.textContent, b.dataset.tip]), ['', 'Add version']);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/versions-one.png` });
  await page.click('#versionAdd');
  assert.deepEqual(await answer(page, 'Spanish'), ['', 'English']);
  await shows(page, 'Spanish');
  await until(page, () => !!document.getElementById('versionEmpty'), null, { what: 'nothing in it yet' });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/versions-empty.png` });
  assert.equal((await state(page)).shown, 'Spanish');
  await page.evaluate(async ({ LONE, OTHER }) => (await import('/app/js/series.js')).mergeIntoSeries(LONE, OTHER, { version: 'Spanish' }), { LONE, OTHER });
  await until(page, (g) => document.querySelector('.ch-row')?.dataset.chapterId === g && !document.getElementById('versionEmpty'), OTHER, { what: 'the gallery merged into it' });
  assert.equal((await state(page)).count, '1');
  assert.deepEqual(await openList(page), ['English', 'Spanish', 'Add version…'], 'named by its language, not its group');
  await page.keyboard.press('Escape');
  await page.click('#editToggle');
  await until(page, () => !document.querySelector('.ov-editing'), null, { what: 'editing ended' });
  assert.deepEqual(await openList(page), ['English', 'Spanish']);
  assert.deepEqual(page.problems, []);
});

test('a gallery that says no language is version "1"', async (t) => {
  const page = await visit(t, BARE, 0);
  if (!page) return;
  await page.click('#editToggle');
  await page.waitForSelector('#versionAdd');
  await page.click('#versionAdd');
  await answer(page, 'Spanish');
  await shows(page, 'Spanish');
  assert.deepEqual(await openList(page), ['1', 'Spanish', 'Add version…']);
});

test('in edit mode a version pressed, the one shown too, is renamed; emptied it is named as before; a name taken is refused', async (t) => {
  const page = await visit(t, A1, 3);
  if (!page) return;
  await pick(page, 'English - Beta');
  await shows(page, 'English - Beta');
  await page.click('#editToggle');
  await pick(page, 'English - Beta');
  if (process.env.SHOTS) { await until(page, () => !!document.querySelector('[role="dialog"] input, [role="alertdialog"] input'), null, { what: 'asked' }); await page.screenshot({ path: `${process.env.SHOTS}/versions-rename.png` }); }
  assert.deepEqual(await answer(page, 'Beta\'s'), ['English - Beta', 'English - Beta']);
  await shows(page, 'Beta\'s');
  assert.deepEqual((await state(page)).rows, [B2, B3], 'the same version, still shown');
  await pick(page, 'Japanese - Raws');
  await answer(page, 'Beta\'s');
  await until(page, () => /Another version already has this name/.test(document.body.textContent), null, { what: 'refused' });
  await page.keyboard.press('Escape');
  await page.reload({ waitUntil: 'load' });
  await shows(page, 'Beta\'s');
  await page.click('#editToggle');
  await pick(page, 'Beta\'s');
  assert.deepEqual(await answer(page, ''), ['Beta\'s', 'English - Beta']);
  await shows(page, 'English - Beta');
  await page.click('#editToggle');
  await pick(page, 'English - All groups');
  await shows(page, 'English - All groups');
  await until(page, async (g) => (await (await import('/app/js/api.js')).personal.get(g))?.version?.startsWith('every:'), A1, { what: 'kept' });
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
