// browse-versions.browser.mjs — a series of a source in several versions, on Browse (made-up sources: stand-in-sources.mjs):
// the overview's dropdown at the end of its chapters' heading; its other languages listed as not loaded, and asked of the
// source only as one is picked; the version picked is what is listed, read from the start and downloaded, and kept on Back;
// a chapter kept from it puts the series in the library with its versions. A series of one version has no dropdown. A single
// work's versions, works of their own at the source, are chosen at the end of its pages' heading, on its own overview too.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const L = { popular: { total: 4, part: 4 } };
const SPEC = { sources: [
  { id: 'alpha', name: 'Alpha', lists: L, pages: 2, versions: { en: { North: [1, 2, 3], South: [2, 3] }, fr: { Est: [1] } } },
  { id: 'beta', name: 'Beta', lists: L, pages: 2, chapters: 3 },
  { id: 'gamma', name: 'Gamma', lists: L, pages: 4, thumbs: { part: 4 }, works: { 'single-1': 'ja', 'single-2': 'en', 'single-3': 'en' } },
] };
const SHOWN = "#versionPick [aria-hidden='false']";

async function open(t, path, viewport = { width: 1280, height: 900 }, fail, ready = 'li[data-ref]') {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return null; }
  const context = await browser.createBrowserContext();
  t.after(() => context.close().catch(() => {}));
  const page = await openPage(context, origin, { browse: STAND_IN });
  await standIn(page, { ...SPEC, ...(fail ? { fail } : {}) });
  await page.setViewport(viewport);
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  await until(page, (r) => document.querySelectorAll(r).length > 0, ready, { what: 'its chapters or pages' });
  return page;
}
const state = (page) => page.evaluate((s) => ({ shown: document.querySelector(s)?.textContent.trim() ?? null,
  refs: [...document.querySelectorAll('li[data-ref]')].map((l) => l.dataset.ref.split('#')[1]), whose: [...document.querySelectorAll('.browse-release')].map((r) => r.textContent) }), SHOWN);
const asked = (page) => page.evaluate(() => globalThis.__standIn.requests.filter((u) => u.includes('/item/')).length);
async function pick(page, name) {
  await page.click('#versionPick');
  await until(page, () => document.querySelectorAll('[role="option"]').length > 1, null, { what: 'the list open' });
  await new Promise((r) => setTimeout(r, 350));
  const names = await page.evaluate(() => [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent.trim()));
  const at = await page.evaluate((n) => { const b = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.trim() === n).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, name);
  await page.mouse.click(at.x, at.y);
  return names;
}
const shows = (page, name) => until(page, ([n, s]) => document.querySelector(s)?.textContent.trim() === n && document.getElementById('versionPick').getAttribute('aria-expanded') !== 'true', [name, SHOWN], { what: `${name} shown` });

test('its versions: each number once at first, another language asked for as it is picked, the one picked read and kept on Back', async (t) => {
  const page = await open(t, '/browse?source=alpha&item=series-one');
  if (!page) return;
  assert.deepEqual(await state(page), { shown: 'English - All groups', refs: ['en-North-1', 'en-North-2', 'en-North-3'], whose: ['North', 'North', 'North'] });
  assert.equal(await asked(page), 1);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/browse-versions.png` });
  assert.deepEqual(await pick(page, 'Frenchnot loaded'), ['English - All groups', 'English - North', 'English - South', 'Frenchnot loaded']);
  await shows(page, 'French - Est');
  assert.deepEqual((await state(page)).refs, ['fr-Est-1']);
  assert.equal(await asked(page), 2, 'the one language asked for, once');
  await pick(page, 'English - South');
  await shows(page, 'English - South');
  assert.deepEqual(await state(page), { shown: 'English - South', refs: ['en-South-2', 'en-South-3'], whose: [] });
  await page.click('#browseRead');
  await until(page, () => location.pathname === '/reader', null, { what: 'the reader' });
  const read = await page.evaluate(async () => (await (await import('/app/js/api.js')).meta.get(new URLSearchParams(location.search).get('g'))).sourceId);
  assert.equal(read, 'series-one#en-South-2', 'read from the version\'s first chapter');
  await page.goBack();
  await shows(page, 'English - South');
  assert.deepEqual(page.problems, []);
});

test('a chapter downloaded: the series is the library\'s with every release, and its languages listed', async (t) => {
  const page = await open(t, '/browse?source=alpha&item=series-one');
  if (!page) return;
  await page.click('li[data-ref] .browse-chapter-download');
  const kept = await until(page, async () => {
    const api = await import('/app/js/api.js');
    const [held] = await api.galleries.findSource(['series-one#en-North-1'], 'alpha');
    const series = held && await api.series.resolve(held.gid);
    return series?.chapters.length === 5 && series.versions?.length ? { members: series.chapters.map((c) => `${c.language} ${c.groups} ${c.number}`), versions: series.versions } : null;
  }, null, { what: 'the series in the library', timeout: 15000 });
  assert.deepEqual([...kept.members].sort(), ['en North 1', 'en North 2', 'en North 3', 'en South 2', 'en South 3']);
  assert.deepEqual(kept.versions, [{ language: 'en' }, { language: 'fr' }]);
});

test('a language that can\'t be had: said, and the version shown stays', async (t) => {
  const page = await open(t, '/browse?source=alpha&item=series-one');
  if (!page) return;
  await page.evaluate(() => { globalThis.__standIn.fail ??= []; globalThis.__standIn.fail.push?.('alpha:item'); globalThis.__standIn.fail.add?.('alpha:item'); });
  await pick(page, 'Frenchnot loaded');
  await until(page, () => /Couldn’t load this version/.test(document.body.textContent), null, { what: 'said' });
  assert.equal((await state(page)).shown, 'English - All groups');
});

test('a series of one version has no dropdown; on a phone the dropdown keeps to the page', async (t) => {
  const one = await open(t, '/browse?source=beta&item=series-one');
  if (!one) return;
  assert.equal((await state(one)).shown, null);
  const page = await open(t, '/browse?source=alpha&item=series-one', { width: 390, height: 844 });
  await page.evaluate(() => document.getElementById('versionPick').scrollIntoView({ block: 'center' }));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/browse-versions-phone.png` });
  const box = await page.evaluate(() => { const p = document.getElementById('versionPick').getBoundingClientRect(), row = document.querySelector('li[data-ref]').getBoundingClientRect();
    return { inside: p.left >= row.left - 0.5 && p.right <= row.right + 0.5, above: p.bottom <= row.top, sideways: document.documentElement.scrollWidth > innerWidth }; });
  assert.deepEqual(box, { inside: true, above: true, sideways: false });
});

test('a single work\'s versions: listed by language, the one picked shown in its place, Back past it; kept, its overview lists and loads them', async (t) => {
  const page = await open(t, '/browse?source=gamma&item=single-1', undefined, undefined, '#versionPick');
  if (!page) return;
  assert.equal((await state(page)).shown, 'Japanese');
  const heading = await page.evaluate(() => { const h = document.querySelector('.browse-thumbs').previousElementSibling, a = h.querySelector('h2').getBoundingClientRect(), b = document.getElementById('versionPick').getBoundingClientRect(), g = document.querySelector('.browse-thumbs').getBoundingClientRect();
    return { inLine: Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) <= 1, atEnd: Math.abs(b.right - g.right) <= 1 }; });
  assert.deepEqual(heading, { inLine: true, atEnd: true });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/browse-work-versions.png` });
  const entries = await page.evaluate(() => history.length);
  assert.deepEqual(await pick(page, 'English (2)'), ['English', 'English (2)', 'Japanese']);
  await shows(page, 'English (2)');
  assert.deepEqual(await page.evaluate(() => [new URLSearchParams(location.search).get('item'), history.length]), ['single-3', entries]);
  await pick(page, 'Japanese');
  await shows(page, 'Japanese');
  await page.click('#browseRead');
  await until(page, () => location.pathname === '/reader', null, { what: 'the reader' });
  const gid = await page.evaluate(async () => { const g = new URLSearchParams(location.search).get('g'), api = await import('/app/js/api.js'); await api.galleries.keep(g); return g; });
  await page.goto(`${origin}/overview?g=${gid}`, { waitUntil: 'load' });
  await until(page, () => !!document.getElementById('versionPick'), null, { what: 'its versions on its overview' });
  assert.deepEqual(await pick(page, 'Englishnot loaded'), ['Japanese', 'Englishnot loaded']);
  await shows(page, 'English');
  const kept = await page.evaluate(async (g) => (await (await import('/app/js/api.js')).series.resolve(g)).chapters.map((c) => c.language), gid);
  assert.deepEqual(kept, ['ja', 'en']);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/overview-work-versions.png` });
  assert.deepEqual(page.problems, []);
});
