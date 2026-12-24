// browse-download.browser.mjs — downloading a built-in source's gallery (browse-download.js; Download on Browse's
// grid cards and a single work's view, the library card's) over made-up sources run by the app's own engine
// (stand-in-sources.mjs). Add to library on a Recently read card: the gallery leaves the row for the library as it is,
// its series whole, with no job and no page asked for. The library card's Download: the Tasks page shows the job
// (the app's own, run by this tab), it gets all its pages, and only the pages it lacked are asked of the source, each once. Its library card names the source, links to the item's own page and downloads; Stop there
// ends the job after the page under way, and Download again finishes it, asking for no page twice. A download waiting
// to be resumed (a replay entry) is carried on. A single work's Download on its view puts it in the library. A grid
// card's Download (the library card's quick action) does as the item's view's does, asked at once, and the card follows its job as the
// library card does.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';
import { STAND_IN, standIn } from './stand-in-sources.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server, origin, browser;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

const ALPHA = { id: 'alpha', name: 'Alpha', lists: { popular: { total: 4, part: 20 } }, search: false, chapters: 3, pages: 12 };

// A page over the stand-in source at `path`, in a browser context of its own; its pictures each `delay` ms.
async function open(t, path, { delay = 0 } = {}) {
  const ctx = await browser.createBrowserContext();
  t.after(() => ctx.close().catch(() => {}));
  const page = await openPage(ctx, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, { sources: [ALPHA], delays: delay ? { 'alpha:page': delay } : {} });
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return page;
}
// The pages of `ref` the stand-in was asked for, by number, in the order asked.
const asked = (page, ref) => page.evaluate((ref) => globalThis.__standIn.requests.filter((u) => u.includes('/page/'))
  .map((u) => decodeURIComponent(u.split('/page/')[1]).split('/')).filter(([r]) => r === ref).map(([, n]) => Number(n)), ref);
const go = (page, path) => page.evaluate((path) => { const a = document.createElement('a'); a.href = path; document.body.append(a); a.click(); a.remove(); }, path);
const stored = (page, gid) => page.evaluate(async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).map((p) => p.pageNum), gid);
// A chapter read from Browse (a temporary gallery), with pages `pages` stored as reading stores them.
const read = (page, ref, pages = []) => page.evaluate(async (ref, pages) => {
  const { open, fetchPage } = await import('/app/js/browse-read.js');
  const series = ref.split('#')[0];
  const gid = await open('alpha', { ref: series, title: series, cover: `standin://x/alpha/cover/${series}` }, { ref, title: `Chapter ${Number(ref.split('#')[1]) + 1}` });
  for (const n of pages) await fetchPage(gid, 'alpha', ref, n);
  return gid;
}, ref, pages);

test('Add to library on a Recently read card: the library\'s as it is, its series with it, nothing downloaded; its library card\'s Download then asks only for the pages it lacks', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/tasks', { delay: 120 });
  const ref = 'alpha-popular-0#0';
  const gid = await read(page, ref, [1, 2, 3]);
  await go(page, '/browse');
  await until(page, () => document.querySelectorAll('[data-row="recent"] .browse-card').length === 1, null, { what: 'Recently read' });
  assert.equal(await page.$eval('[data-row="recent"] .browse-add', (b) => b.getAttribute('aria-label')), 'Add to library');
  await page.click('[data-row="recent"] .browse-add');
  await until(page, () => !document.querySelector('[data-row="recent"]'), null, { what: 'the row gone: kept' });
  await until(page, async (gid) => (await (await import('/app/js/api.js')).series.resolve(gid))?.chapters.length === 3, gid, { what: 'its series, every chapter of the source' });
  await sleep(400);
  assert.deepEqual(await page.evaluate(async (gid) => [(await (await import('/app/js/api.js')).galleries.get(gid)).temp ?? null, (await (await import('/app/js/platform.js')).jobs.current()).length], gid), [null, 0], 'the library\'s, and no job');
  assert.deepEqual([(await stored(page, gid)).sort((a, b) => a - b), await asked(page, ref)], [[1, 2, 3], [1, 2, 3]], 'its pages as they were, none asked for');
  await page.evaluate(async (gid) => (await import('/app/js/submit-job.js')).submitJob('download', { galleryId: gid, source: 'alpha' }), gid);
  await go(page, '/tasks');
  const row = `[data-key="${gid}:download"]`;
  await until(page, (row) => !!document.querySelector(row), row, { what: 'the job on the Tasks page' });
  assert.deepEqual(await page.$eval(row, (r) => [r.querySelector('.tk-kind').dataset.kind, r.querySelector('.run-tag').dataset.runner, r.querySelector('.run-tag').textContent]),
    ['download', 'tab', 'This tab'], 'the app\'s own job, run by this tab');
  await until(page, (row) => /^Done — 12\/12 \(3 already in the library\)$/.test(document.querySelector(`${row} .tk-label`)?.textContent || ''), row, { what: 'done, 3 already stored' });
  assert.deepEqual((await stored(page, gid)).sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.deepEqual(await asked(page, ref), Array.from({ length: 12 }, (_, i) => i + 1), 'three as read, then the nine it lacked, in order, each once');
  // In the library: its card names the source, links to its own page, and downloads.
  await go(page, '/library');
  await until(page, (gid) => !!document.querySelector(`#grid > .card [data-id="${gid}"]`), gid, { what: 'its card' });
  const card = await page.evaluate((gid) => {
    const c = document.querySelector(`#grid > .card [data-id="${gid}"]`).closest('.card');
    return [c.querySelector('.card-btn-open').dataset.tip, c.querySelector('a.card-id')?.href, c.querySelector('.card-btn-dl').getAttribute('aria-label')];
  }, gid);
  assert.deepEqual(card, [`Alpha: https://example.com/alpha/${encodeURIComponent(ref)}`, `https://example.com/alpha/${encodeURIComponent(ref)}`, 'Download all 12 pages']);
  assert.equal(await page.evaluate(async (gid) => (await (await import('/app/js/api.js')).galleries.get(gid)).temp, gid), undefined, 'the library\'s');
});

test('the library card\'s Download, stopped: it ends after the page under way and keeps what it stored; Download again finishes it, no page asked twice', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/tasks', { delay: 250 });
  const ref = 'alpha-popular-1#0';
  const gid = await read(page, ref);
  await page.evaluate(async (gid) => (await import('/app/js/api.js')).galleries.keep(gid), gid);
  await go(page, '/library');
  const button = `#grid > .card .card-btn-dl[data-id="${gid}"]`;
  await until(page, (b) => !!document.querySelector(b), button, { what: 'its card' });
  // (Its series asks which chapters: the first, picked.)
  const first = async () => { await page.click(button); await until(page, question, true, { what: 'which chapters' }); await pressIn(page, 'Download'); };
  await first();
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length >= 2, gid, { what: 'two pages stored' });
  await until(page, (b) => document.querySelector(b)?.classList.contains('cancelling'), button, { what: 'its Stop' });
  await page.click(button);
  const kept = await until(page, async (gid) => {
    const rows = await (await import('/app/js/platform.js')).jobs.current();
    return rows.find((r) => String(r.gid) === gid && r.kind === 'download')?.status === 'cancelled' && (await (await import('/app/js/api.js')).pages.list(gid)).length;
  }, gid, { what: 'cancelled' });
  await sleep(800);
  assert.equal((await stored(page, gid)).length, kept, 'nothing stored after the stop');
  assert.ok(kept < 12, `stopped part way (${kept})`);
  assert.deepEqual(await page.evaluate(async (gid) => (await (await import('/app/js/platform.js')).jobsPending.all()).filter((e) => e.key === `${gid}:download`), gid), [], 'not resumed');
  // Download again: the rest.
  await until(page, (b) => !document.querySelector(b)?.classList.contains('cancelling') && !document.querySelector(b)?.disabled, button, { what: 'Download again' });
  await first();
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 12, gid, { what: 'all twelve' });
  const all = await asked(page, ref);
  assert.deepEqual(all.toSorted((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1), `each page asked once (${all})`);
});

test('a download waiting to be resumed is carried on; a single work\'s Download puts it in the library', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/tasks', { delay: 120 });
  const ref = 'alpha-popular-2#1';
  const gid = await read(page, ref, [1]);
  // As left by a runner that went: its replay entry, the gallery still temporary.
  await page.evaluate(async (gid) => {
    const platform = await import('/app/js/platform.js');
    await platform.jobsPending.add({ key: `${gid}:download`, kind: 'download', payload: { galleryId: gid } });
    await (await import('/app/js/submit-job.js')).resumeDownloads();
  }, gid);
  await until(page, async (gid) => (await (await import('/app/js/api.js')).pages.list(gid)).length === 12, gid, { what: 'carried on to the end' });
  assert.equal(await page.evaluate(async (gid) => (await (await import('/app/js/api.js')).galleries.get(gid)).temp, gid), undefined, 'kept first');
  assert.deepEqual(await asked(page, ref), Array.from({ length: 12 }, (_, i) => i + 1));
  // A single work, from its view.
  await go(page, '/browse?source=alpha&item=single-9');
  await until(page, () => !!document.getElementById('browseDownload'), null, { what: 'Download' });
  await page.click('#browseDownload');
  // Its download's state beside its buttons: a bar as far as its pages are (the whole bar is theirs), over its line;
  // Download is its Stop meanwhile.
  const under = await until(page, () => {
    const bar = document.querySelector('.browse-item-job'), n = Number((bar?.querySelector('.browse-job')?.textContent ?? '').match(/^(\d+) \/ 12/)?.[1]);
    return n > 0 && n < 12 && { n, now: Number(bar.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')),
      stop: document.getElementById('browseDownload').classList.contains('cancelling') };
  }, null, { what: 'its bar under way' });
  assert.deepEqual([under.now, under.stop], [Math.round((under.n / 12) * 100), true]);
  await until(page, () => !!document.querySelector('.browse-held'), null, { what: 'In library' });
  await until(page, () => !document.getElementById('browseDownload').classList.contains('cancelling'), null, { what: 'Download again once it ended' });
  const one = await until(page, async () => {
    const api = await import('/app/js/api.js');
    const [found] = await api.galleries.findSource(['single-9'], 'alpha');
    return found && !found.temp && (await api.pages.list(found.gid)).length === 12 && found.gid;
  }, null, { what: 'single-9 whole in the library' });
  assert.ok(one);
});

// The open question (null: none): its title, what it names (its detail's lines; whether its cover shows), whether a
// spinner shows, its choices ([words, picked, unavailable]), whether OK can be pressed, and its box. `ready`: only once
// OK can be pressed. (In the page.)
const question = (ready) => {
  const box = document.querySelector('[data-notice="dialog"]');
  if (!box || !box.querySelector('[data-slot="notice-thumb"] img')) return null;
  const r = box.getBoundingClientRect(), ok = ![...box.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Download').disabled;
  if (ready && !ok) return null;
  return { title: box.querySelector('[data-slot="dialog-title"]').textContent,
    named: box.querySelector('[data-slot="notice-detail"]').innerText.split(/\n/).map((l) => l.trim()).filter(Boolean),
    spinner: !!box.querySelector('[data-slot="spinner"]'),
    choices: [...box.querySelectorAll('[data-slot="option-card"]')].map((c) => { const radio = c.querySelector('[role="radio"]'); return [c.innerText.replace(/\s+/g, ' ').trim(), radio.getAttribute('aria-checked') === 'true', radio.hasAttribute('data-disabled')]; }),
    ok, box: [r.left, r.top, r.width, r.height].join() };
};
// A grid card's download as it shows (in the page): its job's place shown, its button's face (rest, pending, stop,
// done) and tip, its height, and which of its title, its job's bar, its meta line and its tags are seen (not the room
// the bar holds).
const cardShows = (card) => {
  const c = document.querySelector(card), b = c.querySelector('.card-btn-dl');
  const seen = (s) => { const el = c.querySelector(`${s}:not(.browse-card-room > *)`); return !!el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden'; };
  return { downloading: c.querySelector('.card-body').classList.contains('downloading'),
    face: b.classList.contains('cancelling') ? 'stop' : b.classList.contains('done') ? 'done' : b.textContent === '…' ? 'pending' : 'rest', tip: b.getAttribute('aria-label'),
    height: c.getBoundingClientRect().height, title: seen('.card-title'), bar: seen('.card-progress'), meta: seen('.card-meta'), tags: seen('.card-tags') };
};
// `card`'s download until `ok` says it shows as wanted.
async function whenCard(page, card, ok, what) {
  let last;
  for (let i = 0; i < 100; i++) { last = await page.evaluate(cardShows, card); if (ok(last)) return last; await sleep(150); }
  assert.fail(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
const pressIn = (page, label) => until(page, (label) => {
  const b = [...document.querySelectorAll('[data-notice="dialog"] button')].find((x) => x.textContent.trim() === label);
  return !!b && (b.click(), true);
}, label, { what: `${label} pressed` });

test('a grid card\'s Download, the library card\'s quick action: shown as the library\'s are; asked at once with a spinner while the item is read (a single work\'s question closing itself as its download starts); followed as the library card follows its job (its bar and line where its details\' lines are, or its title is, nothing moving; Stop, ✓, then at rest); a series asked as its view asks', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  // (A ref starting "single" is a single work: Single's items are all. Its cards say nothing of them: no details.)
  const SINGLE = { id: 'single', name: 'Single', lists: { works: { total: 2, part: 20 } }, search: false, pages: 12 };
  // (Counted's cards say how many chapters each series has, as a source's list may.)
  const COUNTED = { id: 'counted', name: 'Counted', lists: { popular: { total: 2, part: 20 } }, search: false, chapters: 3, pages: 12, counted: true };
  const ctx = await browser.createBrowserContext();
  t.after(() => ctx.close().catch(() => {}));
  const page = await openPage(ctx, origin, { browse: STAND_IN });
  t.after(async () => { await page.close().catch(() => {}); assert.deepEqual(page.problems, []); });
  await standIn(page, { sources: [ALPHA, SINGLE, COUNTED] });
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${origin}/browse?source=single&list=works`, { waitUntil: 'load' });
  const work = '.browse-grid > .browse-card[data-ref="single-works-0"]';
  await until(page, (w) => !!document.querySelector(`${w} .card-btn-dl`) && !!document.querySelector(`${w} img.card-thumb`), work, { what: 'the work\'s card, its cover' });
  // Under the pointer, as the library's quick actions are (Settings → Library's own choice): at rest nothing drawn
  // and nothing to press.
  const shown = (card) => {
    const a = document.querySelector(`${card} .card-actions`), s = getComputedStyle(a), b = getComputedStyle(a.querySelector('.card-btn'));
    return s.pointerEvents !== 'none' && s.opacity !== '0' && b.color !== 'rgba(0, 0, 0, 0)';
  };
  await page.mouse.move(2, 2);
  await sleep(400);
  assert.equal(await page.evaluate(shown, work), false, 'hidden at rest');
  const rest = await page.evaluate(cardShows, work);
  assert.deepEqual([rest.downloading, rest.face, rest.tip, rest.title, rest.bar], [false, 'rest', 'Download', true, false]);
  await page.hover(work);
  await until(page, shown, work, { what: 'shown under the pointer' });
  // A work its card says nothing of: asked at once (its title and cover, a spinner, nothing to pick) while it is read;
  // read as a single work, the question closes and its download starts.
  const grid = page.url();
  await page.evaluate(() => globalThis.__standIn.held('single:item'));
  await page.click(`${work} .card-btn-dl`);
  const asking = await until(page, question, null, { what: 'the question, at once' });
  assert.deepEqual([asking.title, asking.named, asking.spinner, asking.choices, asking.ok], ['Download', ['Single works 0'], true, [], false]);
  await page.evaluate(() => globalThis.__standIn.release('single:item'));
  await until(page, () => !document.querySelector('[data-notice="dialog"]'), null, { what: 'the question closed by itself' });
  const gid = await until(page, async () => {
    const api = await import('/app/js/api.js');
    const [found] = await api.galleries.findSource(['single-works-0'], 'single');
    return found && !found.temp && (await api.pages.list(found.gid)).length === 12 && found.gid;
  }, null, { what: 'the work whole in the library' });
  assert.ok(gid);
  assert.equal(page.url(), grid, 'the grid stays');
  // Followed as the library card follows its job: its last word in its title's place (a card without details' lines),
  // the card no taller, its button ✓; under the pointer its title back over it, the card growing over the cards below,
  // nothing of the grid moving; then at rest.
  await page.mouse.move(2, 2);
  const ended = await whenCard(page, work, (s) => s.face === 'done', 'its ✓');
  assert.deepEqual([ended.downloading, ended.bar, ended.title, ended.height], [true, true, false, rest.height], 'its last word in its title\'s place, nothing moving');
  const below = (card) => { const c = document.querySelector(card), r = c.getBoundingClientRect(); return [...c.parentElement.children].filter((x) => x.getBoundingClientRect().top > r.top + 1).map((x) => x.getBoundingClientRect().top).join(); };
  const under = await page.evaluate(below, work);
  await page.hover(work);
  await sleep(400);
  const hovered = await page.evaluate(cardShows, work);
  assert.deepEqual([hovered.bar, hovered.title, hovered.height > rest.height, await page.evaluate(below, work)], [true, true, true, under], 'under the pointer, its title back and its last word still, nothing below moving');
  await page.mouse.move(2, 2);
  await whenCard(page, work, (s) => !s.downloading && s.face === 'rest' && s.title, 'at rest again');
  // Its Stop while it runs (its pages held): the download ends short of whole, and the card is at rest again.
  const other = '.browse-grid > .browse-card[data-ref="single-works-1"]';
  await page.evaluate(() => globalThis.__standIn.held('single:page'));
  await page.hover(other);
  await until(page, shown, other, { what: 'the second\'s, under the pointer' });
  await page.click(`${other} .card-btn-dl`);
  const runs = await whenCard(page, other, (s) => s.face === 'stop', 'its Stop');
  assert.deepEqual([runs.downloading, runs.tip], [true, 'Stop downloading']);
  await page.click(`${other} .card-btn-dl`);
  await page.evaluate(() => globalThis.__standIn.release('single:page'));
  await page.mouse.move(2, 2);
  await whenCard(page, other, (s) => !s.downloading && s.face === 'rest', 'at rest after its Stop');
  assert.ok(await page.evaluate(async () => {
    const api = await import('/app/js/api.js');
    const [found] = await api.galleries.findSource(['single-works-1'], 'single');
    return found && (await api.pages.list(found.gid)).length < 12;
  }), 'stopped short of whole');

  // A series its card says is one (its chapter count): asked at once, named as the library's series questions name
  // one (its cover, its title, its chapters' count), its choices unavailable and a spinner until its chapters are
  // read, the box still as they come; then as its view asks, the one picked downloaded alone, the card following it
  // where its details' lines are.
  await go(page, '/browse?source=counted&list=popular');
  const series = '.browse-grid > .browse-card[data-ref="counted-popular-0"]';
  await until(page, (s) => !!document.querySelector(`${s} .card-btn-dl`) && !!document.querySelector(`${s} img.card-thumb`), series, { what: 'the series\' card, its cover' });
  await page.mouse.move(2, 2);
  const seriesRest = await page.evaluate(cardShows, series);
  await page.hover(series);
  await until(page, shown, series, { what: 'shown under the pointer' });
  await page.evaluate(() => globalThis.__standIn.held('counted:item'));
  await page.click(`${series} .card-btn-dl`);
  const waiting = await until(page, question, null, { what: 'the question, at once' });
  assert.deepEqual([waiting.title, waiting.named, waiting.spinner], ['Download chapters', ['Counted popular 0', '3 chapters'], true]);
  assert.deepEqual(waiting.choices, [['First chapter', false, true], ['Latest chapter', false, true], ['All chapters To download: …', false, true]], 'its choices as they will stand, none to pick');
  assert.equal(waiting.ok, false);
  await page.evaluate(() => globalThis.__standIn.release('counted:item'));
  const come = await until(page, question, true, { what: 'its choices' });
  assert.deepEqual(come.choices, [['First chapter', true, false], ['Latest chapter', false, false], ['All chapters To download: 3', false, false]]);
  assert.equal(come.spinner, false, 'no spinner once they came');
  assert.deepEqual(come.box, waiting.box, 'the box still');
  await until(page, () => {
    const card = [...document.querySelectorAll('[data-notice="dialog"] [data-slot="option-card"]')].find((c) => c.textContent.includes('Latest chapter'));
    return !!card && (card.click(), true);
  }, null, { what: 'Latest chapter picked' });
  await pressIn(page, 'Download');
  const latest = await until(page, async () => {
    const api = await import('/app/js/api.js');
    const [found] = await api.galleries.findSource(['counted-popular-0#2'], 'counted');
    return found && (await api.pages.list(found.gid)).length === 12 && found.gid;
  }, null, { what: 'the latest chapter whole' });
  assert.ok(latest);
  assert.deepEqual(await asked(page, 'counted-popular-0#0'), [], 'nothing of the first');
  assert.equal(page.url(), `${origin}/browse?source=counted&list=popular`, 'the grid stays');
  await page.mouse.move(2, 2);
  const chapterDone = await whenCard(page, series, (s) => s.face === 'done', 'its ✓');
  assert.deepEqual([chapterDone.downloading, chapterDone.bar, chapterDone.meta, chapterDone.tags, chapterDone.title, chapterDone.height], [true, true, false, false, true, seriesRest.height], 'its last word where its details\' lines are, nothing moving');
  await page.hover(series);
  await sleep(400);
  const seriesHovered = await page.evaluate(cardShows, series);
  assert.deepEqual([seriesHovered.bar, seriesHovered.tags, seriesHovered.meta], [true, true, false], 'under the pointer, its tags back and its last word still, as the library card\'s');

  // One its card says nothing of: asked at once, a Download (it may be no series), its title and cover, a spinner
  // and nothing to pick while it is read; read as a series, its choices.
  await go(page, '/browse?source=alpha&list=popular');
  const third = '.browse-grid > .browse-card[data-ref="alpha-popular-0"]';
  await until(page, (s) => !!document.querySelector(`${s} .card-btn-dl`) && !!document.querySelector(`${s} img.card-thumb`), third, { what: 'Alpha\'s card' });
  await page.hover(third);
  await until(page, shown, third, { what: 'shown under the pointer' });
  await page.evaluate(() => globalThis.__standIn.held('alpha:item'));
  await page.click(`${third} .card-btn-dl`);
  const unsure = await until(page, question, null, { what: 'the question, at once' });
  assert.deepEqual([unsure.title, unsure.named, unsure.spinner, unsure.choices, unsure.ok], ['Download', ['Alpha popular 0'], true, [], false]);
  await page.evaluate(() => globalThis.__standIn.release('alpha:item'));
  const read = await until(page, question, true, { what: 'its choices' });
  assert.deepEqual([read.spinner, read.choices.map(([words]) => words)], [false, ['First chapter', 'Latest chapter', 'All chapters To download: 3']]);
  await pressIn(page, 'Cancel');
  await until(page, () => !document.querySelector('[data-notice="dialog"]'), null, { what: 'closed' });
  assert.deepEqual(await page.evaluate((s) => [document.querySelector(`${s} .card-body`).classList.contains('downloading'), document.querySelector(`${s} .card-btn-dl`).textContent === '…'], third), [false, false], 'the card at rest');
});
