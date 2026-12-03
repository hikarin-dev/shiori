// browse-series.test.mjs — a built-in source's chapters the library holds, as one series of the library (browse-series.js),
// on either library, over a stand-in engine. Kept, a chapter joins its series (made once two are kept), at its place in
// the source's order whatever the order of keeping; a series reached by several refs is one, by the lasting ref its
// source answers (through the engine itself); two pages settling at once end in one series; a favorite and a
// translation keep, and join, as a download does; a temporary chapter is in no series; a chapter is titled in its series
// as the source titles it, the series by the source's title and cover; one that couldn't join (the source unreachable)
// joins at the next settle; taking one out, deleting, ordering by hand and dissolving work as for any series. A whole
// series downloaded from Browse: every chapter not locked the library's (none made temporary, a temporary one kept),
// grouped, a job each for those lacking pages, in order; a chapter made so is given its page count by its download.
// The library's series Download (services.js CACHE_ALL_PAGES `series`) starts a job only for chapters lacking pages;
// a series' Stop stops the running chapter and the waiting ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, postMessage() {} };
globalThis.location ??= new URL('http://localhost:5500/browse');
// This context fetches for the built-in sources (as a window of the desktop app does): every answer a 404.
globalThis.shioriDesktop = { ...(globalThis.shioriDesktop || {}), sourceFetch: async (id, { url }) => ({ status: 404, url, headers: {}, body: new ArrayBuffer(0) }) };

const api = await import('../js/api.js');
const platform = await import('../js/platform.js');
const { createReading } = await import('../js/browse-read.js');
const { createDownloads } = await import('../js/browse-download.js');
const { createSeries } = await import('../js/browse-series.js');
const { createBrowse } = await import('../js/browse.js');
const { services } = await import('../js/services.js');
const { submitJob } = await import('../js/submit-job.js');
const { SOURCES } = await import('../js/sources/registry.js');

// The id of a source the app has built in, read from its registry (no source is named outside app/js/sources/).
const OWN = SOURCES[0].id;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what) {
  for (let i = 0; i < 500; i++) { const v = await fn(); if (v) return v; await sleep(10); }
  assert.fail(`timed out waiting for ${what}`);
}

// A stand-in engine: source 'alpha', each item a series of `chapters` ("Chapter <i + 1>", ref "<ref>#<i>", `locked`
// by index), each chapter two pages. fail(true): item() fails as unavailable.
function standIn({ chapters = 5, locked = [] } = {}) {
  const asked = { item: 0, pages: [], cover: 0 };
  let failing = false;
  const engine = {
    sources: () => [{ id: 'alpha', name: 'Alpha', lists: [], search: false, signIn: false }],
    item: async (source, ref) => {
      asked.item++;
      if (failing) throw Object.assign(new Error('no answer'), { code: 'unavailable' });
      return { ref, title: `Series ${ref}`, cover: `cover:${ref}`, tags: ['Action'],
        chapters: Array.from({ length: chapters }, (_, i) => ({ ref: `${ref}#${i}`, title: `Chapter ${i + 1}`, locked: locked.includes(i) })) };
    },
    pages: async (source, ref) => { asked.pages.push(ref); return [`${ref}|1`, `${ref}|2`]; },
    page: async (source, value) => ({ bytes: new Uint8Array([Number(value.split('|').at(-1)), 7]).buffer, type: 'image/webp' }),
    cover: async () => { asked.cover++; return { bytes: new Uint8Array([9]).buffer, type: 'image/png' }; },
    link: async (source, ref) => `https://example.com/${source}/${ref}`,
  };
  return { engine, asked, fail: (on) => { failing = on; } };
}

// A page's reading and series over `engine`; with `listen`, joining on every keep here (as boot-core.js wires it).
function page(t, engine, { listen = true, start = async () => 'tab' } = {}) {
  const reading = createReading({ engine, signal: () => {}, observe: () => () => {} });
  const series = createSeries({ engine, reading, start });
  if (listen) t.after(api.onKept((gid) => { series.join(gid).catch(() => {}); }));
  return { reading, series };
}
// Chapters `indices` of series `ref` read from Browse (temporary galleries), by index.
async function readAll(p, engine, ref, indices) {
  const item = await engine.item('alpha', ref);
  const out = {};
  for (const i of indices) out[i] = await p.reading.open('alpha', item, item.chapters[i]);
  return out;
}
// The series gallery `gid` is in, as the library says: its chapters' ids and titles, its title and owner.
async function seriesOf(gid) {
  const s = await api.series.resolve(gid);
  return s && { owner: String(s.ownerId), ids: s.chapters.map((c) => String(c.id)), titles: s.chapters.map((c) => c.title) };
}
// Gallery `gid`'s series once it is `ids` and settled: a settle makes a series in several commands (attached, titled,
// placed) and clears its chapters' marks last, so none of them still carries one.
const inSeries = (gid, ids) => until(async () => {
  if ((await seriesOf(gid))?.ids.join() !== ids.join()) return false;
  if ((await Promise.all(ids.map((id) => api.meta.get(id)))).some((m) => m?.joinsSeries)) return false;
  return seriesOf(gid);
}, `series ${ids}`);
const picture = (n) => new Blob([new Uint8Array([n])], { type: 'image/webp' });

test('a kept chapter makes its series with the next; each joins at its place in the source\'s order, whatever the order of keeping', async (t) => {
  const s = standIn();
  const p = page(t, s.engine);
  const c = await readAll(p, s.engine, 'order', [0, 1, 3, 4]);
  await api.galleries.keep(c[3]);
  await sleep(150);
  assert.equal(await seriesOf(c[3]), null, 'one alone is no series');
  assert.equal((await api.meta.get(c[3])).joinsSeries, true, 'still to join');
  await api.galleries.keep(c[1]);
  let series = await inSeries(c[1], [c[1], c[3]]);
  assert.equal(series.owner, c[1], 'the first at the source owns it');
  assert.deepEqual(series.titles, ['Chapter 2', 'Chapter 4'], 'each titled as the source titles it');
  const owner = await api.meta.get(c[1]);
  assert.equal(owner.seriesTitle.english, 'Series order', 'the series\' title at the source');
  assert.equal(owner.title.english, 'Series order - Chapter 2', 'the chapter\'s own title as it was');
  await until(() => api.covers.get(c[1], { seriesOnly: true }), 'the source\'s cover, the series\'');
  assert.ok(!(await api.meta.get(c[1])).joinsSeries && !(await api.meta.get(c[3])).joinsSeries, 'marks cleared');
  await api.galleries.keep(c[4]);
  await inSeries(c[1], [c[1], c[3], c[4]]);
  // One before every other at the source: it heads the series now, which keeps its title and gets its cover.
  await api.galleries.keep(c[0]);
  series = await inSeries(c[0], [c[0], c[1], c[3], c[4]]);
  assert.equal(series.owner, c[0]);
  assert.deepEqual(series.titles, ['Chapter 1', 'Chapter 2', 'Chapter 4', 'Chapter 5']);
  assert.equal((await api.meta.get(c[0])).seriesTitle.english, 'Series order');
  await until(() => api.covers.get(c[0], { seriesOnly: true }), 'the new head\'s series cover');
  assert.equal((await api.galleries.get(c[0])).chapterCount, 4, 'its totals');
});

test('a series reached by two refs that answer one lasting ref is one series: a chapter kept from each joins it', async (t) => {
  // The engine itself (browse.js) over a module whose series is reached by any of its chapters ("by:<n>") and answers
  // its own lasting ref ("lasting"), and is asked by it too.
  const asked = [];
  const chapters = Array.from({ length: 4 }, (_, i) => ({ ref: `lasting#${i}`, title: `Chapter ${i + 1}`, locked: false }));
  const engine = createBrowse({
    registry: [{ id: 'alpha', name: 'Alpha', hosts: [], lists: [], search: false, signIn: false, pace: { interval: 0, jitter: 0, images: 1 },
      load: async () => ({ default: () => ({
        item: async (ref) => {
          asked.push(ref);
          if (ref !== 'lasting' && !ref.startsWith('by:')) throw Object.assign(new Error('no such series'), { code: 'not-found' });
          return { ref: 'lasting', title: 'Series lasting', cover: 'cover:lasting', chapters };
        },
        pages: async (ref) => [`${ref}|1`, `${ref}|2`],
        page: async (value) => ({ bytes: new Uint8Array([Number(value.split('|').at(-1))]).buffer, type: 'image/webp' }),
        cover: async () => ({ bytes: new Uint8Array([9]).buffer, type: 'image/png' }),
      }) }) }],
    transport: async () => { throw new Error('nothing is fetched'); },
  });
  const p = page(t, engine);
  const [first, third] = [await engine.item('alpha', 'by:1'), await engine.item('alpha', 'by:3')];
  assert.deepEqual([first.ref, third.ref], ['lasting', 'lasting'], 'one ref, whichever way it was reached');
  const a = await p.reading.open('alpha', first, first.chapters[0]);
  const b = await p.reading.open('alpha', third, third.chapters[2]);
  assert.deepEqual([(await api.meta.get(a)).seriesSourceId, (await api.meta.get(b)).seriesSourceId], ['lasting', 'lasting']);
  asked.length = 0;
  await api.galleries.keep(b);
  await api.galleries.keep(a);
  const series = await inSeries(a, [a, b]);
  assert.deepEqual(series.titles, ['Chapter 1', 'Chapter 3']);
  assert.ok(asked.length && asked.every((ref) => ref === 'lasting'), `the series settled by its lasting ref (${asked})`);
  // One more, reached the third way: by the lasting ref itself.
  const own = await engine.item('alpha', 'lasting');
  const c = await p.reading.open('alpha', own, own.chapters[1]);
  await api.galleries.keep(c);
  await inSeries(a, [a, c, b]);
});

test('chapters kept at the same moment, settled by two pages at once, end in one series in the source\'s order', async (t) => {
  const s = standIn({ chapters: 4 });
  const a = page(t, s.engine, { listen: false }), b = page(t, s.engine, { listen: false });
  const c = await readAll(a, s.engine, 'twice', [0, 1, 2, 3]);
  await Promise.all([
    api.galleries.keep(c[2]).then(() => a.series.join(c[2])),
    api.galleries.keep(c[0]).then(() => b.series.join(c[0])),
    api.galleries.keep(c[3]).then(() => a.series.join(c[3])),
    api.galleries.keep(c[1]).then(() => b.series.join(c[1])),
  ]);
  const series = await inSeries(c[0], [c[0], c[1], c[2], c[3]]);
  assert.deepEqual(series.titles, ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
  for (const gid of Object.values(c)) assert.ok(!(await api.meta.get(gid)).joinsSeries);
});

test('a favorite and a translation keep a chapter, and it joins as a download\'s does; a temporary chapter is in no series', async (t) => {
  const s = standIn({ chapters: 3 });
  const p = page(t, s.engine);
  const c = await readAll(p, s.engine, 'ways', [0, 1, 2]);
  // Read, not kept: in no series, whatever is settled.
  await p.series.settle('alpha', 'ways');
  for (const gid of Object.values(c)) assert.equal(await seriesOf(gid), null);
  assert.ok((await api.galleries.get(c[0])).temp);
  await api.personal.favorite(c[0], true);
  assert.ok(!(await api.galleries.get(c[0])).temp, 'a favorite keeps it');
  // A translation keeps its gallery first (submit-job.js), whatever becomes of it after.
  await submitJob('translate', { galleryId: c[2], settings: {} }).catch(() => {});
  assert.ok(!(await api.galleries.get(c[2])).temp, 'a translation keeps it');
  await inSeries(c[0], [c[0], c[2]]);
  assert.equal(await seriesOf(c[1]), null, 'the one still temporary stays out');
  await platform.jobsPending.remove(`${c[2]}:translate`).catch(() => {});
});

test('a chapter that can\'t join now (the source unreachable) joins at the next settle of its series', async (t) => {
  const s = standIn({ chapters: 3 });
  const p = page(t, s.engine);
  const c = await readAll(p, s.engine, 'later', [0, 1, 2]);
  s.fail(true);
  await api.galleries.keep(c[1]);
  await api.galleries.keep(c[0]);
  await sleep(200);
  assert.equal(await seriesOf(c[0]), null);
  assert.ok((await api.meta.get(c[0])).joinsSeries && (await api.meta.get(c[1])).joinsSeries, 'both still to join');
  assert.ok(!(await api.galleries.get(c[0])).temp, 'the keep itself went through');
  s.fail(false);
  await api.galleries.keep(c[2]);
  await inSeries(c[0], [c[0], c[1], c[2]]);
});

test('taking a chapter out, deleting, ordering by hand and dissolving work as for any series: what the hand did stays', async (t) => {
  const s = standIn({ chapters: 6 });
  const p = page(t, s.engine);
  const c = await readAll(p, s.engine, 'hand', [0, 1, 2, 3, 4, 5]);
  // (a chapter with no pages can't be taken out of its series: series-plan.js canDetachChapter)
  for (const gid of Object.values(c)) await api.pages.put(gid, 1, picture(1));
  for (const i of [0, 1, 2]) await api.galleries.keep(c[i]);
  await inSeries(c[0], [c[0], c[1], c[2]]);
  // Taken out by hand: it stays out when another joins.
  await api.series.remove(c[0], c[1]);
  await api.galleries.keep(c[3]);
  await inSeries(c[0], [c[0], c[2], c[3]]);
  assert.equal(await seriesOf(c[1]), null, 'out stays out');
  // The head deleted: the next heads it.
  await api.galleries.delete(c[0]);
  assert.equal((await seriesOf(c[2])).owner, c[2]);
  // Ordered by hand: a chapter joining takes its place after the one before it at the source, the rest as ordered.
  await api.series.reorder(c[2], [c[3], c[2]]);
  await api.galleries.keep(c[4]);
  await inSeries(c[3], [c[3], c[2], c[4]]);
  // Dissolved: one kept after joins nothing of it.
  await api.series.remove(c[3], c[2]);
  await api.series.remove(c[3], c[4]);
  assert.equal(await seriesOf(c[3]), null);
  await api.galleries.keep(c[5]);
  await sleep(200);
  for (const i of [2, 3, 4, 5]) assert.equal(await seriesOf(c[i]), null);
});

test('a whole series downloaded: every chapter not locked the library\'s (none made temporary), grouped, a job each lacking pages, in order', async (t) => {
  const s = standIn({ chapters: 5, locked: [3] });
  const started = [];
  const p = page(t, s.engine, { start: async (gid, source) => { started.push([gid, source]); return 'tab'; } });
  const item = await s.engine.item('alpha', 'whole');
  const read = await p.reading.open('alpha', item, item.chapters[1]);
  // One the library holds whole already.
  const done = await p.reading.open('alpha', item, item.chapters[2]);
  await api.galleries.keep(done);
  for (const n of [1, 2]) await api.pages.put(done, n, picture(n));
  s.asked.pages.length = 0;
  const made = [];
  const off = api.onKept((gid) => made.push(gid));
  t.after(off);
  assert.equal(await p.series.download('alpha', item), 3);
  const [c0, c4] = (await api.galleries.findSource(['whole#0', 'whole#4'], 'alpha')).map((f) => f.gid);
  assert.deepEqual(started, [[c0, 'alpha'], [read, 'alpha'], [c4, 'alpha']], 'the ones lacking pages, in the source\'s order');
  assert.deepEqual(s.asked.pages, [], 'nothing asked of the source to make them');
  for (const gid of [c0, c4]) assert.equal((await api.galleries.get(gid)).temp, undefined, 'made the library\'s');
  assert.deepEqual(made, [read], 'none made temporary: only the one read was kept');
  assert.deepEqual((await api.galleries.findSource(['whole#3'], 'alpha')), [], 'the locked one left');
  const series = await inSeries(c0, [c0, read, done, c4]);
  assert.deepEqual(series.titles, ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 5']);
  // A chapter made so is given its page count by its download.
  assert.equal((await api.meta.get(c4)).numPages, undefined);
  const jobs = createDownloads({ engine: s.engine, reading: p.reading, publish: async () => {} });
  await jobs.run({ galleryId: c4, source: 'alpha' });
  assert.equal((await api.meta.get(c4)).numPages, 2);
  assert.deepEqual((await api.pages.list(c4)).map((x) => x.pageNum), [1, 2]);
});

test('downloads started one after another with their source run in that order', async () => {
  const s = standIn({ chapters: 3 });
  const reading = createReading({ engine: s.engine, signal: () => {}, observe: () => () => {} });
  const order = [];
  const item = await s.engine.item('alpha', 'line');
  const gids = [];
  for (const chapter of item.chapters) gids.push(await reading.hold('alpha', item, chapter));
  // The first slowest to read: each still takes its place as started.
  const library = { ...api, galleries: { ...api.galleries, keep: async (gid) => { if (gid === gids[0]) await sleep(80); return api.galleries.keep(gid); } } };
  const jobs = createDownloads({ engine: s.engine, reading, library, publish: async (job) => { if (job.status === 'done') order.push(job.gid); } });
  await Promise.all(gids.map((gid) => jobs.run({ galleryId: gid, source: 'alpha' })));
  assert.deepEqual(order, gids);
});

// A gallery of the built-in source OWN, in the library, with `pages` of `numPages` stored.
async function own(ref, { numPages = 2, pages = 0 } = {}) {
  const gid = await api.galleries.resolveSource(ref, OWN);
  await api.galleries.create(gid, { source: OWN, sourceId: ref, numPages, title: { english: ref, japanese: '', pretty: '' } });
  for (let n = 1; n <= pages; n++) await api.pages.put(gid, n, picture(n));
  return gid;
}

test('the library\'s series Download starts a job only for the chapters lacking pages, in the series\' order', async () => {
  const [a, b, c] = [await own('lib-0', { pages: 2 }), await own('lib-1', { pages: 1 }), await own('lib-2')];
  await api.series.attach(a, c);
  await api.series.attach(a, b);
  // Where the jobs go: the desktop app's runner (desktop library), else this page (its replay entries).
  const queued = [];
  globalThis.__keeperJobs = async (op, kind, payload) => {
    if (op === 'run' && kind === 'download') { queued.push(String(payload.galleryId)); return { ok: true }; }
    return null;
  };
  const add = platform.jobsPending.add;
  platform.jobsPending.add = async (entry) => { if (entry.kind === 'download' && !queued.includes(String(entry.payload.galleryId))) queued.push(String(entry.payload.galleryId)); return add(entry); };
  try {
    assert.deepEqual(await services.handle({ type: 'CACHE_ALL_PAGES', galleryId: a, source: OWN, series: true }), { ok: true, started: true });
    assert.deepEqual(queued, [c, b], 'the whole one left out');
  } finally {
    platform.jobsPending.add = add;
    delete globalThis.__keeperJobs;
  }
  await sleep(300);   // (a job this page ran meets the stand-in's 404 and ends)
});

test('a series\' Stop stops the chapter running and the ones waiting; one chapter\'s Stop stops it alone', async () => {
  const s = standIn();
  const engine = { ...s.engine, sources: () => [{ id: OWN, name: 'Own', lists: [], search: false, signIn: false }] };
  let release;
  const held = new Promise((r) => { release = r; });
  const asked = [];
  engine.page = async (source, value) => { asked.push(value); await held; return s.engine.page(source, value); };
  const [a, b, c, d] = [await own('stop-0'), await own('stop-1'), await own('stop-2'), await own('stop-3')];
  await api.series.attach(a, b);
  await api.series.attach(a, c);
  await api.series.attach(a, d);
  const jobs = createDownloads({ engine, reading: createReading({ engine, signal: () => {}, observe: () => () => {} }) });
  const runs = [a, b, c].map((gid) => jobs.run({ galleryId: gid, source: OWN }));
  await until(() => asked.length === 1, 'the first chapter\'s first page asked');
  const status = async (gid) => (await platform.jobs.current()).find((j) => String(j.gid) === gid && j.kind === 'download')?.status;
  await until(async () => (await status(c)) === 'started', 'the third waiting');
  // One chapter's Stop: the waiting one alone.
  await services.handle({ type: 'STOP_JOB', galleryId: c, kind: 'download' });
  await until(async () => (await status(c)) === 'cancelled', 'the third stopped');
  assert.equal(await status(b), 'started', 'the second still waits');
  // The series': the running one, after its page, and the one waiting.
  await services.handle({ type: 'STOP_JOB', galleryId: a, kind: 'download', series: true });
  release();
  await Promise.all(runs);
  assert.deepEqual([await status(a), await status(b)], ['cancelled', 'cancelled']);
  assert.deepEqual(asked.map((v) => v.split('|')[0]), ['stop-0'], 'nothing of the waiting ones asked');
  assert.deepEqual((await api.pages.list(a)).map((x) => x.pageNum), [1], 'the page under way stored');
});
