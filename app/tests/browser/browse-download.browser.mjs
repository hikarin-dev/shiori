// browse-download.browser.mjs — downloading a built-in source's gallery (browse-download.js; Download on Browse's
// Recently read cards and a single work's view, the library card's) over made-up sources run by the app's own engine
// (stand-in-sources.mjs). Download on a Recently read card: the gallery leaves the row, the Tasks page shows the job
// (the app's own, run by this tab), it lands in the library with all its pages, and only the pages it lacked were asked
// of the source, each once. Its library card names the source, links to the item's own page and downloads; Stop there
// ends the job after the page under way, and Download again finishes it, asking for no page twice. A download waiting
// to be resumed (a replay entry) is carried on. A single work's Download on its view puts it in the library.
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

test('Download on a Recently read card: it leaves the row, the Tasks page shows the job, and it is in the library whole, only the pages it lacked asked for', async (t) => {
  if (!browser) return t.skip('Chrome not found (set CHROME_PATH)');
  const page = await open(t, '/tasks', { delay: 120 });
  const ref = 'alpha-popular-0#0';
  const gid = await read(page, ref, [1, 2, 3]);
  await go(page, '/browse');
  await until(page, () => document.querySelectorAll('[data-row="recent"] .browse-card').length === 1, null, { what: 'Recently read' });
  assert.equal(await page.$eval('[data-row="recent"] .browse-download', (b) => b.getAttribute('aria-label')), 'Download');
  await page.click('[data-row="recent"] .browse-download');
  await until(page, () => !document.querySelector('[data-row="recent"]'), null, { what: 'the row gone: kept' });
  await go(page, '/tasks');
  const row = `[data-key="${gid}:download"]`;
  await until(page, (row) => !!document.querySelector(row), row, { what: 'the job on the Tasks page' });
  assert.deepEqual(await page.$eval(row, (r) => [r.querySelector('.tk-kind').dataset.kind, r.querySelector('.run-tag').dataset.runner, r.querySelector('.run-tag').textContent]),
    ['download', 'tab', 'This tab'], 'the app\'s own job, run by this tab');
  await until(page, (row) => /^Done — 12\/12 \(3 already cached\)$/.test(document.querySelector(`${row} .tk-label`)?.textContent || ''), row, { what: 'done, 3 already stored' });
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
  await page.click(button);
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
  await page.click(button);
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
