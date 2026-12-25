// browse-download.test.mjs — downloading a built-in source's gallery (browse-download.js), on either library, over a
// stand-in engine: kept first, only the pages not stored asked for, stored in order, its progress said; stopped, it
// keeps what it stored and, run again, carries on from there; one job a source at a time, two sources together; a
// source asking for slower requests holds the job, not fails it; a page that still fails ends it saying how many
// pages are left; overwrite fetches all again. The library's guard: a page for a gallery deleted meanwhile never makes
// it again (api.pages.put `existing`), in reading and downloading alike. The one question (browse.js builtIn): a
// built-in source's download is the app's, stopped where it runs, and nothing about it goes over the bridge; a
// helper's source is forwarded as before. A waiting download is left where nothing can fetch for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

// (Run against a desktop library, the library's connection is a way to the sources: the cases of a context
// with none are npm test's alone.)
const nothingFetches = !!globalThis.__desktopLibrary && 'run by npm test';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const posted = [];
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, postMessage: (m) => posted.push(m.msg) };
globalThis.location ??= new URL('http://localhost:5500/browse');

const api = await import('../js/api.js');
const platform = await import('../js/platform.js');
const { createBrowse, builtIn } = await import('../js/browse.js');
const { createReading } = await import('../js/browse-read.js');
const { createDownloads } = await import('../js/browse-download.js');
const { services } = await import('../js/services.js');
const { send, onSent, request } = await import('../js/ext-bridge.js');
const { pollActiveTranslations } = await import('../js/submit-job.js');
const { SOURCES } = await import('../js/sources/registry.js');

// The id of a source the app has built in, read from its registry (no source is named outside app/js/sources/).
const OWN = SOURCES[0].id;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what) {
  for (let i = 0; i < 400; i++) { const v = await fn(); if (v) return v; await sleep(10); }
  assert.fail(`timed out waiting for ${what}`);
}

// A stand-in engine over sources `ids` (`pages` per ref, each value "<ref>|<n>"), asked calls kept in `asked`.
// hold(id): that source's pictures wait until release(id); fail(fn): page(value) fails as unavailable where fn(value).
function standIn({ ids = ['alpha', 'beta'], pages = 6 } = {}) {
  const asked = { pages: [], page: [] };
  const held = new Map();
  let fails = () => false;
  const engine = {
    sources: () => ids.map((id) => ({ id, name: id.toUpperCase(), lists: [], search: false, signIn: false })),
    pages: async (source, ref) => { asked.pages.push(ref); return Array.from({ length: pages }, (_, i) => `${ref}|${i + 1}`); },
    page: async (source, value) => {
      asked.page.push(value);
      if (held.has(source)) await held.get(source).promise;
      if (fails(value)) throw Object.assign(new Error('no answer'), { code: 'unavailable' });
      return { bytes: new Uint8Array([Number(value.split('|').at(-1)), 7]).buffer, type: 'image/webp' };
    },
    cover: async () => ({ bytes: new Uint8Array([9]).buffer, type: 'image/png' }),
    link: async (source, ref) => `https://example.com/${source}/${ref}`,
  };
  return {
    engine, asked,
    hold: (id) => { let release; held.set(id, { promise: new Promise((r) => { release = r; }), release: () => release() }); },
    release: (id) => { held.get(id)?.release(); held.delete(id); },
    fail: (fn) => { fails = fn; },
  };
}
const pageNums = (values) => values.map((v) => Number(v.split('|').at(-1)));

// The job over `engine`, its news kept in `news` (gid → [status…]).
function downloads(engine, { publish } = {}) {
  const news = [];
  const signals = [];
  const reading = createReading({ engine, signal: (e) => signals.push(e), observe: () => () => {} });
  const jobs = createDownloads({ engine, reading, publish: publish ?? (async (job) => { news.push(job); }) });
  const said = (gid) => news.filter((n) => n.gid === gid).map(({ status, done, total, skipped, labelKey, errorKey, errorArgs }) =>
    ({ status, ...(done != null ? { done, total, skipped } : {}), ...(labelKey ? { labelKey } : {}), ...(errorKey ? { errorKey, errorArgs } : {}) }));
  return { ...jobs, reading, news, said, signals };
}
// A temporary gallery of `source`, read from Browse (browse-read.js open).
async function temporary(reading, source, ref) {
  return reading.open(source, { ref, title: `Work ${ref}`, cover: null });
}
const picture = (n) => new Blob([new Uint8Array([n])], { type: 'image/webp' });

test('the one question: a built-in source is the app\'s, by its registry; another is not', { skip: nothingFetches }, () => {
  assert.deepEqual(builtIn(OWN), { id: OWN, name: SOURCES[0].name, reachable: false }, 'named wherever the app runs; nothing fetches for it here');
  assert.equal(builtIn('a-helper-source'), null);
  assert.equal(builtIn(undefined), null);
  const reachable = createBrowse({ registry: [{ id: 'x', name: 'X', hosts: [], lists: [], search: false, signIn: false, pace: { interval: 0, jitter: 0, images: 1 }, load: async () => ({}) }], transport: async () => ({}) });
  assert.deepEqual(reachable.builtIn('x'), { id: 'x', name: 'X', reachable: true });
});

test('a download keeps first, asks only for the pages not stored, in order, stores and announces each, and says how far it is', async () => {
  const s = standIn({ pages: 6 });
  const d = downloads(s.engine);
  const gid = await temporary(d.reading, 'alpha', 'keep-1');
  assert.equal((await api.galleries.get(gid)).temp, true);
  assert.equal((await api.meta.get(gid)).sourceUrl, 'https://example.com/alpha/keep-1', 'its own page, as the source gives it');
  await api.pages.put(gid, 2, picture(2));
  await api.pages.put(gid, 5, picture(5));
  await d.run({ galleryId: gid });
  assert.ok(!(await api.galleries.get(gid)).temp, 'kept: the library\'s now');
  assert.deepEqual(pageNums(s.asked.page), [1, 3, 4, 6], 'only the missing pages, in order');
  assert.deepEqual((await api.pages.list(gid)).map((p) => p.pageNum), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...new Uint8Array(await (await api.pages.blob(gid, 3)).arrayBuffer())], [3, 7], 'stored as served');
  assert.deepEqual(d.signals.map((e) => [e.type, e.pageNum, e.url]), [1, 3, 4, 6].map((n) => ['PAGE_STORED', n, `local://${gid}/${n}.webp`]));
  assert.deepEqual(d.said(gid), [
    { status: 'started', labelKey: 'prog.starting' },
    { status: 'progress', done: 2, total: 6, skipped: 2 },
    ...[3, 4, 5, 6].map((done) => ({ status: 'progress', done, total: 6, skipped: 2 })),
    { status: 'done', done: 6, total: 6, skipped: 2 },
  ]);
  assert.ok(d.news.every((n) => n.kind === 'download'));
});

test('from a page on: only that page and those after it, counted as the whole job; the gallery\'s own page count is all of them', async () => {
  const s = standIn({ pages: 6 });
  const d = downloads(s.engine);
  const gid = await temporary(d.reading, 'alpha', 'rest-1');
  await api.pages.put(gid, 2, picture(2));
  await api.pages.put(gid, 5, picture(5));
  await d.run({ galleryId: gid, from: 4 });
  assert.deepEqual(pageNums(s.asked.page), [4, 6]);
  assert.equal((await api.meta.get(gid)).numPages, 6);
  assert.deepEqual(d.said(gid).at(-1), { status: 'done', done: 3, total: 3, skipped: 1 });
});

test('stopped, a download ends after the page it is storing and keeps it; run again it asks only for the rest', async () => {
  const s = standIn({ pages: 6 });
  const d = downloads(s.engine);
  const gid = await temporary(d.reading, 'alpha', 'stop-1');
  s.hold('alpha');
  const running = d.run({ galleryId: gid });
  await until(() => s.asked.page.length === 1, 'page 1 asked');
  d.stop(gid);
  s.release('alpha');
  await running;
  assert.equal(d.said(gid).at(-1).status, 'cancelled');
  assert.deepEqual((await api.pages.list(gid)).map((p) => p.pageNum), [1], 'the page under way stored, nothing after');
  await d.run({ galleryId: gid });
  assert.deepEqual(pageNums(s.asked.page), [1, 2, 3, 4, 5, 6], 'the rest, each once');
  assert.deepEqual(d.said(gid).at(-1), { status: 'done', done: 6, total: 6, skipped: 1 });
});

test('one job a source at a time, first come first served; another source\'s runs alongside', async () => {
  const s = standIn({ pages: 2 });
  const d = downloads(s.engine);
  const [a1, a2, b1] = [await temporary(d.reading, 'alpha', 'line-a1'), await temporary(d.reading, 'alpha', 'line-a2'), await temporary(d.reading, 'beta', 'line-b1')];
  s.hold('alpha');
  const runs = [d.run({ galleryId: a1 }), d.run({ galleryId: a2 }), d.run({ galleryId: b1 })];
  await until(async () => (await api.pages.list(b1)).length === 2, 'beta\'s job done while alpha\'s is held');
  assert.deepEqual(d.said(a2), [{ status: 'started', labelKey: 'prog.waiting_download' }], 'the second of a source waits for the first');
  assert.deepEqual(s.asked.page.filter((v) => v.startsWith('line-a')), ['line-a1|1'], 'nothing of the second asked yet');
  s.release('alpha');
  await Promise.all(runs);
  assert.deepEqual(s.asked.page.filter((v) => v.startsWith('line-a')), ['line-a1|1', 'line-a1|2', 'line-a2|1', 'line-a2|2'], 'one after the other');
  // Stopped while it waits, a job leaves the line at once and the next goes on.
  const [w1, w2, w3] = [await temporary(d.reading, 'alpha', 'line-w1'), await temporary(d.reading, 'alpha', 'line-w2'), await temporary(d.reading, 'alpha', 'line-w3')];
  s.hold('alpha');
  const more = [d.run({ galleryId: w1 }), d.run({ galleryId: w2 }), d.run({ galleryId: w3 })];
  await until(() => d.said(w3).length === 1, 'the third waiting');
  d.stop(w2);
  await until(() => d.said(w2).at(-1)?.status === 'cancelled', 'the second stopped as it waits');
  s.release('alpha');
  await Promise.all(more);
  assert.deepEqual([d.said(w1).at(-1).status, d.said(w3).at(-1).status], ['done', 'done']);
  assert.deepEqual(await api.pages.list(w2), []);
});

// The engine itself (browse.js) over a stand-in source and transport, on a clock that moves only as it waits.
function realEngine(answer) {
  let clock = 0;
  const asked = [];
  const entry = { id: 'gamma', name: 'Gamma', hosts: [], lists: [], search: false, signIn: false, pace: { interval: 1000, jitter: 0, images: 2 },
    load: async () => ({ default: ({ fetch }) => ({
      pages: async (ref) => Array.from({ length: 4 }, (_, i) => `https://example.com/${ref}/${i + 1}`),
      page: (value) => fetch(value, { image: true }),
      cover: (value) => fetch(value, { image: true }),
    }) }) };
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
  const engine = createBrowse({
    registry: [entry], now: () => clock, random: () => 0,
    // A pause for pace, a hold or back-off passes at once; a request's deadline (20 s, 60 s) never comes.
    wait: (ms) => (ms === 20_000 || ms === 60_000 ? new Promise(() => {}) : ((clock += ms), Promise.resolve())),
    transport: async (id, { url }) => {
      asked.push([url, clock]);
      const got = answer(url, asked.filter(([u]) => u === url).length);
      return { url, headers: {}, ...got, body: got.body ?? new Uint8Array(PNG).buffer };
    },
  });
  return { engine, asked, now: () => clock };
}

test('a source asking for slower requests holds the job until the time it names: it waits, it does not fail', async () => {
  const g = realEngine((url, tries) => (url.endsWith('/2') && tries === 1 ? { status: 429, headers: { 'retry-after': '120' } } : { status: 200 }));
  const d = downloads(g.engine);
  const gid = await temporary(d.reading, 'gamma', 'slow-1');
  await d.run({ galleryId: gid });
  assert.deepEqual(d.said(gid).at(-1), { status: 'done', done: 4, total: 4, skipped: 0 });
  assert.ok(!d.said(gid).some((n) => n.status === 'error'));
  const second = g.asked.filter(([u]) => u.endsWith('/2'));
  assert.equal(second.length, 2);
  assert.ok(second[1][1] - second[0][1] >= 120_000, 'asked again once the time named had passed');
});

test('a page that still fails after the engine\'s tries ends the job, saying how many pages are left; what it stored stays', async () => {
  const g = realEngine((url) => (url.endsWith('/3') ? { status: 503 } : { status: 200 }));
  const d = downloads(g.engine);
  const gid = await temporary(d.reading, 'gamma', 'fail-1');
  await d.run({ galleryId: gid });
  assert.equal(g.asked.filter(([u]) => u.endsWith('/3')).length, 4, 'tried, then three more times');
  assert.deepEqual(d.said(gid).at(-1), { status: 'error', errorKey: 'err.download_left', errorArgs: { n: 2 } });
  assert.deepEqual((await api.pages.list(gid)).map((p) => p.pageNum), [1, 2]);
  // Its page values unread: the engine's own line.
  const none = standIn();
  none.engine.pages = async () => { throw Object.assign(new Error('gone'), { code: 'not-found' }); };
  const n = downloads(none.engine);
  const other = await api.galleries.resolveSource('values-1', 'alpha');
  await api.galleries.create(other, { source: 'alpha', sourceId: 'values-1', numPages: 2 });
  await n.run({ galleryId: other });
  assert.deepEqual(n.said(other).at(-1), { status: 'error', errorKey: 'browse.err.not-found', errorArgs: undefined });
});

test('overwrite fetches every page again, and what an earlier download stored under other keys goes', async () => {
  const s = standIn({ pages: 3 });
  const d = downloads(s.engine);
  const gid = await temporary(d.reading, 'alpha', 'again-1');
  await api.pages.put(gid, 1, new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' }), { key: `local://${gid}/1.jpg` });
  await api.pages.put(gid, 2, picture(2));
  await d.run({ galleryId: gid, overwrite: true });
  assert.deepEqual(pageNums(s.asked.page), [1, 2, 3]);
  assert.deepEqual((await api.pages.list(gid)).map((p) => p.url), [1, 2, 3].map((n) => `local://${gid}/${n}.webp`));
  assert.deepEqual(d.said(gid).at(-1), { status: 'done', done: 3, total: 3, skipped: 0 });
});

test('a page for a gallery deleted meanwhile never makes it again: the library refuses it, reading and downloading alike', async () => {
  // The library's guard.
  const gone = await api.galleries.resolveSource('deleted-0', 'alpha');
  await api.galleries.create(gone, { source: 'alpha', sourceId: 'deleted-0', numPages: 2 });
  await api.galleries.delete(gone);
  await assert.rejects(api.pages.put(gone, 1, picture(1), { existing: true }), (e) => e.code === 'not-found');
  assert.equal(await api.galleries.get(gone), null);
  assert.equal(await api.meta.get(gone), null);
  // Downloading: deleted while a picture is under way.
  const s = standIn({ pages: 4 });
  const d = downloads(s.engine);
  const gid = await temporary(d.reading, 'alpha', 'deleted-1');
  s.hold('alpha');
  const running = d.run({ galleryId: gid });
  await until(() => s.asked.page.length === 1, 'page 1 asked');
  await api.galleries.delete(gid);
  s.release('alpha');
  await running;
  assert.equal(d.said(gid).at(-1).status, 'cancelled');
  assert.deepEqual([await api.galleries.get(gid), await api.meta.get(gid), await api.pages.list(gid)], [null, null, []]);
  // Reading: deleted while the pages around the reader are under way.
  const r = standIn({ pages: 4 });
  const reading = createReading({ engine: r.engine, signal: () => {} });
  const read = await temporary(reading, 'alpha', 'deleted-2');
  const stop = reading.follow();
  try {
    r.hold('alpha');
    send({ type: 'EXT_READER_POSITION', galleryId: read, source: 'alpha', sourceRef: 'deleted-2', page: 1 });
    await until(() => r.asked.page.length === 3, 'three asked');
    await api.galleries.delete(read);
    r.release('alpha');
    await sleep(150);
    assert.deepEqual([await api.galleries.get(read), await api.meta.get(read), await api.pages.list(read)], [null, null, []]);
  } finally { stop(); }
});

test('a built-in source\'s download is the app\'s: not forwarded, started only where this window can fetch, stopped where it runs', { skip: nothingFetches }, async () => {
  const gid = await api.galleries.resolveSource('own-1', OWN);
  await api.galleries.create(gid, { source: OWN, sourceId: 'own-1', numPages: 2 });
  posted.length = 0;
  // Nothing fetches for it here: no job, nothing forwarded.
  assert.deepEqual(await services.handle({ type: 'CACHE_ALL_PAGES', galleryId: gid, source: OWN }), { ok: false, started: false });
  assert.deepEqual(posted, []);
  assert.ok(!(await platform.jobsPending.all()).some((e) => e.key === `${gid}:download`));
  // Stopped: the word goes to wherever it runs, its replay entry is gone, and nothing is forwarded.
  await platform.jobsPending.add({ key: `${gid}:download`, kind: 'download', payload: { galleryId: gid } });
  const s = standIn({ ids: [OWN], pages: 3 });
  const d = createDownloads({ engine: s.engine, reading: createReading({ engine: s.engine, signal: () => {}, observe: () => () => {} }), publish: async () => {} });
  s.hold(OWN);
  const running = d.run({ galleryId: gid });
  await until(() => s.asked.page.length === 1, 'page 1 asked');
  assert.deepEqual(await services.handle({ type: 'STOP_JOB', galleryId: gid, kind: 'download' }), { ok: true });
  s.release(OWN);
  await running;
  assert.deepEqual((await api.pages.list(gid)).map((p) => p.pageNum), [1], 'stopped after the page under way');
  assert.ok(!(await platform.jobsPending.all()).some((e) => e.key === `${gid}:download`), 'not resumed');
  assert.deepEqual(posted, [], 'nothing went to a helper');
});

test('nothing about a built-in source goes over the bridge; a helper\'s source goes as before', async () => {
  posted.length = 0;
  const heard = [];
  const off = onSent((m) => heard.push(m.page));
  send({ type: 'EXT_READER_POSITION', galleryId: '1', source: OWN, sourceRef: 'r', page: 3 });
  send({ type: 'EXT_READER_POSITION', galleryId: '2', source: 'a-helper-source', sourceRef: 'r', page: 4 });
  off();
  assert.deepEqual(heard, [3, 4], 'both told to this window');
  // (A fact goes out once the desktop app, where it keeps the library, has said it doesn't run that source.)
  await until(() => posted.length, 'the helper source\'s fact sent');
  assert.equal(await request({ type: 'EXT_FETCH_COVER', galleryId: '1', source: OWN }, 50), null);
  await request({ type: 'EXT_FETCH_COVER', galleryId: '2', source: 'a-helper-source' }, 50);
  assert.deepEqual(posted.map((m) => [m.type, m.source]), [['EXT_READER_POSITION', 'a-helper-source'], ['EXT_FETCH_COVER', 'a-helper-source']]);
  // A helper's source's download is forwarded, as before.
  posted.length = 0;
  const gid = await api.galleries.resolveSource('helper-1', 'a-helper-source');
  await api.galleries.create(gid, { source: 'a-helper-source', sourceId: 'helper-1' });
  const answered = services.handle({ type: 'CACHE_ALL_PAGES', galleryId: gid, source: 'a-helper-source' });
  await until(() => posted.length, 'the intent forwarded');
  assert.deepEqual(posted.map((m) => [m.type, m.galleryId, m.source]), [['EXT_DOWNLOAD', gid, 'a-helper-source']]);
  await answered;   // no helper answers: the job ends as before
});

test('a download waiting to be resumed is left where nothing can fetch for it', { skip: nothingFetches }, async () => {
  await platform.jobsPending.add({ key: '1790000000077:download', kind: 'download', payload: { galleryId: '1790000000077' } });
  await pollActiveTranslations();
  await sleep(50);
  assert.ok((await platform.jobsPending.all()).some((e) => e.key === '1790000000077:download'));
  await platform.jobsPending.remove('1790000000077:download');
});
