// browse-read.test.mjs — reading a built-in source's item (browse-read.js) over a stand-in engine, on either library:
// the same item opened twice is one gallery, and one the library holds is opened as it is, never made temporary; the
// library's lookup of a source's refs makes nothing; open makes a temporary gallery with a source's metadata and the
// item's cover. Fetching as read: the pages a position asks for, nearest first; none stored twice; work not started
// dropped when the position moves; nothing once stopped; nothing for a source the engine doesn't list; a page not found
// with values kept a while asked once more with fresh ones; the library's own gallery of a source filled within its
// numPages, nothing asked when it is whole. A source the desktop app runs installed: its gallery made keeping the
// source's own data and the versions that read it, nothing of its pages fetched here, the desktop app told each place and
// the leaving. The reader's position is heard as the reader sends it (ext-bridge.js send), through onSent.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, postMessage() {} };
globalThis.location ??= new URL('http://localhost:5500/reader');

const api = await import('../js/api.js');
const { send } = await import('../js/ext-bridge.js');
const { createReading, around, preload } = await import('../js/browse-read.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what) {
  for (let i = 0; i < 400; i++) { const v = await fn(); if (v) return v; await sleep(10); }
  assert.fail(`timed out waiting for ${what}`);
}

// A stand-in engine: source 'alpha' (`pages` per ref, each value "<ref>|<n>|v<version>"), asked calls kept in `asked`.
// `hold()`: pictures wait until release(); `missing(fn)`: page(value) fails as not-found where fn(value).
function standIn({ pages = 20 } = {}) {
  const asked = { pages: [], page: [], cover: [] };
  let version = 1, held = null, missing = () => false;
  const waiting = [];
  const engine = {
    sources: () => [{ id: 'alpha', name: 'Alpha', lists: [], search: false, signIn: false }],
    pages: async (source, ref) => { asked.pages.push(ref); return Array.from({ length: pages }, (_, i) => `${ref}|${i + 1}|v${version}`); },
    page: async (source, value) => {
      asked.page.push(value);
      if (held) await new Promise((r) => waiting.push(r));
      if (missing(value)) throw Object.assign(new Error('gone'), { code: 'not-found' });
      return { bytes: new Uint8Array([Number(value.split('|')[1]), 7]).buffer, type: 'image/webp' };
    },
    cover: async (source, value) => { asked.cover.push(value); return { bytes: new Uint8Array([9, 9]).buffer, type: 'image/png' }; },
    link: async (source, ref) => (ref.startsWith('single') ? null : `https://example.com/${ref}`),
    runsInstalled: async () => false,
  };
  return {
    engine, asked,
    hold: () => { held = true; },
    release: () => { held = false; waiting.splice(0).forEach((r) => r()); },
    renew: () => { version++; },
    missing: (fn) => { missing = fn; },
  };
}
const pageNums = (values) => values.map((v) => Number(v.split('|')[1]));
const item = (ref, extra = {}) => ({ ref, title: `Series ${ref}`, cover: `cover:${ref}`, tags: ['Action'], chapters: [{ ref: `${ref}#1`, title: 'Chapter 1' }], ...extra });

test('the pages a position asks for: the one shown, then nearest first, as many each way as chosen, or all of them', () => {
  assert.deepEqual(around(1, 20, 3), [1, 2, 3, 4]);
  assert.deepEqual(around(5, 20, 3), [5, 6, 4, 7, 3, 8, 2]);
  assert.deepEqual(around(19, 20, 3), [19, 20, 18, 17, 16]);
  assert.deepEqual(around(7, 20, 0), [7]);
  assert.deepEqual(around(2, 5, 'all'), [2, 3, 1, 4, 5]);
  assert.deepEqual(around(1, 1, 'all'), [1]);
});

test('how many each way is Settings\' word: three unless chosen', async () => {
  const { kv } = await import('../js/platform.js');
  assert.equal(await preload(), 3);
  kv.set({ browsePreload: '10' });
  assert.equal(await preload(), 10);
  kv.set({ browsePreload: 'all' });
  assert.equal(await preload(), 'all');
  kv.set({ browsePreload: '3' });
});

test('open: a temporary gallery with a source\'s metadata and the item\'s cover; the same item again is the same gallery', async () => {
  const s = standIn({ pages: 12 });
  const { open } = createReading({ engine: s.engine, signal: () => {}, observe: () => () => {} });
  const series = item('open-1');
  const [a, b] = await Promise.all([open('alpha', series, series.chapters[0]), open('alpha', series, series.chapters[0])]);
  assert.equal(a, b, 'opened twice at once: one gallery');
  assert.equal(await open('alpha', series, series.chapters[0]), a, 'and again later');
  assert.deepEqual(s.asked.pages, ['open-1#1'], 'its pages asked for once');
  const gallery = await api.galleries.get(a);
  assert.equal(gallery.temp, true);
  const meta = await api.meta.get(a);
  assert.deepEqual({ source: meta.source, sourceId: meta.sourceId, sourceUrl: meta.sourceUrl, numPages: meta.numPages, title: meta.title, tags: meta.tags.map((t) => [t.type, t.name]),
    seriesSourceId: meta.seriesSourceId, seriesTitle: meta.seriesTitle, seriesSourceCover: meta.seriesSourceCover, stub: !!meta.isStub }, {
    source: 'alpha', sourceId: 'open-1#1', sourceUrl: 'https://example.com/open-1#1', numPages: 12, title: { english: 'Series open-1 - Chapter 1', japanese: '', pretty: '' }, tags: [['tag', 'Action']],
    seriesSourceId: 'open-1', seriesTitle: { english: 'Series open-1', japanese: '', pretty: '' }, seriesSourceCover: 'cover:open-1', stub: false,
  });
  assert.deepEqual(s.asked.cover, ['cover:open-1']);
  assert.ok(await api.covers.get(a), 'its cover is the item\'s');
  assert.deepEqual(await api.pages.list(a), [], 'no page yet');
  assert.ok(!(await api.galleries.page({ limit: 1000 })).some((g) => g.id === a), 'not in the library');
  assert.deepEqual(await api.galleries.findSource(['open-1#1'], 'alpha'), [{ ref: 'open-1#1', gid: a, temp: true }]);
  // A single work: the item itself, no series.
  const single = { ref: 'single-1', title: 'One Shot', cover: null };
  const one = await open('alpha', single);
  const oneMeta = await api.meta.get(one);
  assert.deepEqual([oneMeta.sourceId, oneMeta.title.english, oneMeta.numPages, 'seriesSourceId' in oneMeta, 'sourceUrl' in oneMeta], ['single-1', 'One Shot', 12, false, false],
    'a source that gives no link for it: none');
});

test('open: the cover the page already holds is the gallery\'s, not asked for again; one it couldn\'t get is asked for', async () => {
  const s = standIn({ pages: 3 });
  const { open } = createReading({ engine: s.engine, signal: () => {}, observe: () => () => {} });
  const shown = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
  const a = await open('alpha', { ref: 'held-cover-1', title: 'Shown', cover: 'cover:held-cover-1' }, null, { cover: Promise.resolve(shown) });
  assert.deepEqual(s.asked.cover, [], 'nothing asked');
  assert.ok(await api.covers.get(a), 'its cover the one shown');
  await open('alpha', { ref: 'held-cover-2', title: 'Failed', cover: 'cover:held-cover-2' }, null, { cover: Promise.resolve(null) });
  assert.deepEqual(s.asked.cover, ['cover:held-cover-2']);
});

test('a gallery the library holds is opened as it is: not made temporary, nothing asked of the source', async () => {
  const s = standIn();
  const { open } = createReading({ engine: s.engine, signal: () => {}, observe: () => () => {} });
  const gid = await api.galleries.resolveSource('held-1#1', 'alpha');
  await api.meta.put({ galleryId: gid, source: 'alpha', sourceId: 'held-1#1', title: { english: 'Kept', japanese: '', pretty: '' }, numPages: 2 });
  await api.pages.put(gid, 1, new Blob([new Uint8Array([1])], { type: 'image/webp' }));
  assert.deepEqual(await api.galleries.findSource(['held-1#1', 'held-1#2'], 'alpha'), [{ ref: 'held-1#1', gid, temp: false }]);
  const series = item('held-1');
  assert.equal(await open('alpha', series, series.chapters[0]), gid);
  assert.deepEqual([s.asked.pages, s.asked.cover], [[], []]);
  assert.ok(!(await api.galleries.get(gid)).temp);
  // Another source's same ref is another gallery.
  assert.deepEqual(await api.galleries.findSource(['held-1#1'], 'beta'), []);
});

test('looking a source\'s refs up makes nothing', async () => {
  const before = (await api.meta.all()).length;
  assert.deepEqual(await api.galleries.findSource(['nothing-1', 'nothing-2', 'nothing-1'], 'alpha'), []);
  assert.deepEqual(await api.galleries.findSource([], 'alpha'), []);
  assert.equal((await api.meta.all()).length, before);
  // A placeholder alone (resolveSource's) is no gallery yet.
  await api.galleries.resolveSource('placeholder-1', 'alpha');
  assert.deepEqual(await api.galleries.findSource(['placeholder-1'], 'alpha'), []);
});

// A reader in this window: positions sent as the reader sends them.
const at = (gid, ref, page, source = 'alpha') => send({ type: 'EXT_READER_POSITION', galleryId: gid, source, sourceRef: ref, page });

test('many chapters held at once: those with no gallery made the library own in one write, a temporary one kept, a held one and a placeholder answered', async () => {
  const s = standIn();
  const { open, holdAll } = createReading({ engine: s.engine, signal: () => {}, observe: () => () => {} });
  const series = item('many-1', { chapters: [0, 1, 2, 3].map((i) => ({ ref: `many-1#${i}`, title: `Chapter ${i + 1}` })) });
  const read = await open('alpha', series, series.chapters[1]);
  const stub = await api.galleries.resolveSource('many-1#2', 'alpha');
  const gids = await holdAll('alpha', series, series.chapters);
  assert.equal(gids[1], read, 'the one read: its own gallery');
  assert.equal(gids[2], stub, 'a placeholder: made the gallery');
  assert.equal(new Set(gids).size, 4);
  for (const [i, gid] of gids.entries()) {
    const [g, meta] = [await api.galleries.get(gid), await api.meta.get(gid)];
    assert.ok(g && !g.temp, `chapter ${i + 1} the library's`);
    assert.deepEqual([meta.source, meta.sourceId, meta.isStub ?? false, meta.title.english, meta.joinsSeries, meta.seriesSourceId], ['alpha', `many-1#${i}`, false, `Series many-1 - Chapter ${i + 1}`, true, 'many-1']);
  }
  assert.deepEqual((await api.galleries.findSource(series.chapters.map((c) => c.ref), 'alpha')).map((f) => f.gid).sort(), [...gids].sort());
  assert.deepEqual(await holdAll('alpha', series, series.chapters), gids, 'held again: the same, nothing made');
  assert.deepEqual(s.asked.pages, ['many-1#1'], 'nothing asked of the source but the one read');
});

test('fetching as read: the pages around the position, nearest first, each stored once and announced; more as it moves on', async () => {
  const s = standIn({ pages: 20 });
  const signals = [];
  const reading = createReading({ engine: s.engine, signal: (e) => signals.push(e) });
  const series = item('read-1');
  const gid = await reading.open('alpha', series, series.chapters[0]);
  await api.pages.put(gid, 7, new Blob([new Uint8Array([7])], { type: 'image/webp' }));   // one stored already
  const stop = reading.follow();
  try {
    at(gid, 'read-1#1', 5);
    await until(async () => (await api.pages.list(gid)).length === 7, 'pages 2 to 8 stored');
    assert.deepEqual(pageNums(s.asked.page), [5, 6, 4, 3, 8, 2], 'nearest first, not the stored one');
    assert.deepEqual((await api.pages.list(gid)).map((p) => p.pageNum), [2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(signals.map((e) => [e.type, e.galleryId, e.pageNum, e.url]).sort((a, b) => a[2] - b[2]),
      [2, 3, 4, 5, 6, 8].map((n) => ['PAGE_STORED', gid, n, `local://${gid}/${n}.webp`]));
    assert.deepEqual([...new Uint8Array(await (await api.pages.blob(gid, 5)).arrayBuffer())], [5, 7], 'stored as served');
    at(gid, 'read-1#1', 5);
    await sleep(100);
    assert.equal(s.asked.page.length, 6, 'nothing stored is asked for again');
    at(gid, 'read-1#1', 7);
    await until(async () => (await api.pages.list(gid)).length === 9, 'pages 9 and 10');
    assert.deepEqual(pageNums(s.asked.page.slice(6)), [9, 10]);
    assert.deepEqual(s.asked.pages, ['read-1#1'], 'the chapter\'s pages asked for once');
  } finally { stop(); }
});

test('all of them chosen: the whole of the chapter being read, nearest first, and none of another', async () => {
  const s = standIn({ pages: 12 });
  const reading = createReading({ engine: s.engine, signal: () => {}, ahead: async () => 'all' });
  const series = item('all-1', { chapters: [{ ref: 'all-1#1', title: 'Chapter 1' }, { ref: 'all-1#2', title: 'Chapter 2' }] });
  const gid = await reading.open('alpha', series, series.chapters[0]);
  const stop = reading.follow();
  try {
    at(gid, 'all-1#1', 10);
    await until(async () => (await api.pages.list(gid)).length === 12, 'every page');
    await sleep(50);
    assert.deepEqual(pageNums(s.asked.page), [10, 11, 9, 12, 8, 7, 6, 5, 4, 3, 2, 1]);
    assert.deepEqual(s.asked.pages, ['all-1#1'], 'the other chapter not asked about');
  } finally { stop(); }
});

test('the position moving drops what wasn\'t started; stopped, nothing more is asked or stored', async () => {
  const s = standIn({ pages: 40 });
  const reading = createReading({ engine: s.engine, signal: () => {} });
  const series = item('move-1');
  const gid = await reading.open('alpha', series, series.chapters[0]);
  const stop = reading.follow();
  s.hold();
  at(gid, 'move-1#1', 1);
  await until(() => s.asked.page.length === 3, 'three asked at once');
  at(gid, 'move-1#1', 30);
  await sleep(50);
  s.release();
  await until(async () => (await api.pages.list(gid)).length === 10, 'the three, then 27 to 33');
  assert.deepEqual(pageNums(s.asked.page), [1, 2, 3, 30, 31, 29, 32, 28, 33, 27], 'page 4 dropped');
  // Stopped with pictures under way: none of them stored, nothing more asked.
  s.hold();
  at(gid, 'move-1#1', 20);
  await until(() => s.asked.page.length === 13, 'three more asked');
  stop();
  s.release();
  at(gid, 'move-1#1', 25);
  await sleep(100);
  assert.equal(s.asked.page.length, 13);
  assert.equal((await api.pages.list(gid)).length, 10);
});

test('nothing is fetched for a gallery of a source the engine doesn\'t list, or where it lists none', async () => {
  const s = standIn();
  const reading = createReading({ engine: s.engine, signal: () => {} });
  const gid = await reading.open('alpha', item('other-1'), item('other-1').chapters[0]);
  const stop = reading.follow();
  at(gid, 'other-1#1', 1, 'a-helper-source');
  await sleep(100);
  stop();
  const none = createReading({ engine: { ...s.engine, sources: () => [] }, signal: () => {} });
  const stopNone = none.follow();
  at(gid, 'other-1#1', 1);
  await sleep(100);
  stopNone();
  assert.deepEqual([s.asked.pages, s.asked.page], [['other-1#1'], []]);
});

test('a reader started before this page reaches the sources fetches from the first position after it does', async () => {
  const s = standIn({ pages: 3 });
  let reached = true;
  const reading = createReading({ engine: { ...s.engine, sources: () => (reached ? s.engine.sources() : []) }, signal: () => {} });
  const series = item('late-1');
  const gid = await reading.open('alpha', series, series.chapters[0]);
  reached = false;   // (a site's page, still asking the desktop app whether it fetches for it)
  const stop = reading.follow();
  try {
    at(gid, 'late-1#1', 1);
    await sleep(100);
    assert.deepEqual(s.asked.page, [], 'nothing while none is reached');
    reached = true;
    at(gid, 'late-1#1', 1);
    await until(async () => (await api.pages.list(gid)).length === 3, 'pages 1 to 3');
  } finally { stop(); }
});

test('the library\'s own gallery of a source: only the pages it lacks, within its numPages; whole, nothing is asked', async () => {
  const s = standIn({ pages: 20 });
  const reading = createReading({ engine: s.engine, signal: () => {} });
  const page = (n) => new Blob([new Uint8Array([n])], { type: 'image/webp' });
  const whole = await api.galleries.resolveSource('whole-1#1', 'alpha');
  await api.meta.put({ galleryId: whole, source: 'alpha', sourceId: 'whole-1#1', title: { english: 'Whole', japanese: '', pretty: '' }, numPages: 3 });
  for (const n of [1, 2, 3]) await api.pages.put(whole, n, page(n));
  const part = await api.galleries.resolveSource('part-1#1', 'alpha');
  await api.meta.put({ galleryId: part, source: 'alpha', sourceId: 'part-1#1', title: { english: 'Part', japanese: '', pretty: '' }, numPages: 5 });
  for (const n of [1, 2]) await api.pages.put(part, n, page(n));
  const stop = reading.follow();
  try {
    at(whole, 'whole-1#1', 1);
    await sleep(100);
    assert.deepEqual([s.asked.pages, s.asked.page], [[], []]);
    at(part, 'part-1#1', 2);
    await until(async () => (await api.pages.list(part)).length === 5, 'pages 3 to 5');
    await sleep(50);
    assert.deepEqual(pageNums(s.asked.page), [3, 4, 5]);
    assert.ok(!(await api.galleries.get(part)).temp, 'still the library\'s');
  } finally { stop(); }
});

test('a source the desktop app runs installed: its gallery keeps what the source keeps and the versions that read it, its page count asked where none is given; its pages the desktop app\'s, told each place and the leaving', async () => {
  const s = standIn();
  const told = [];
  const engine = { ...s.engine, runsInstalled: async (source) => source === 'beta',
    length: async (source, ref) => { told.push(['length', ref]); return 7; },
    read: async (source, gid, page, ahead) => { told.push(['read', source, gid, page, ahead]); return null; },
    leave: async (source, gid) => { told.push(['leave', source, gid]); return null; } };
  const reading = createReading({ engine, signal: () => {} });
  const versions = { source: 3, spec: '1.0' };
  const series = { ref: 'inst-s', title: 'Installed', cover: null, extra: { token: 'series' }, versions,
    chapters: [{ ref: 'inst-s~1', title: '#1', locked: false, extra: { token: 'one' } }, { ref: 'inst-s~2', title: '#2', locked: false, length: 4 }] };
  const first = await reading.open('beta', series, series.chapters[0]);
  const second = await reading.open('beta', series, series.chapters[1]);
  const work = await reading.open('beta', { ref: 'inst-w', title: 'Work', length: 5, extra: { token: 'work' }, versions });
  const fields = async (gid) => { const m = await api.meta.get(gid); return [m.numPages, m.sourceMetadata, m.seriesSourceMetadata, m.sourceVersions, m.seriesSourceId]; };
  assert.deepEqual(await fields(first), [7, { token: 'one' }, { token: 'series' }, versions, 'inst-s'], 'a chapter: its own extra, its series\' beside it');
  assert.deepEqual(await fields(second), [4, undefined, { token: 'series' }, versions, 'inst-s']);
  assert.deepEqual(await fields(work), [5, { token: 'work' }, undefined, versions, undefined]);
  assert.deepEqual(told, [['length', 'inst-s~1']], 'a count asked only where none was given');
  assert.deepEqual(s.asked.pages, [], 'nothing of its pages asked here');
  assert.equal(await reading.open('beta', series, series.chapters[0]), first, 'opened again: the same gallery');
  const stop = reading.follow();
  at(first, 'inst-s~1', 1, 'beta');
  at(first, 'inst-s~1', 2, 'beta');
  await until(() => told.length === 3, 'two places told');
  stop();
  await until(() => told.length === 4, 'the leaving told');
  assert.deepEqual(told.slice(1), [['read', 'beta', first, 1, 3], ['read', 'beta', first, 2, 3], ['leave', 'beta', first]]);
  assert.deepEqual(s.asked.page, [], 'no page fetched here');
});

test('a page not found with values kept a while is asked once more with fresh values; with fresh ones, not again', async () => {
  let clock = 1_000_000;
  const s = standIn({ pages: 3 });
  const reading = createReading({ engine: s.engine, signal: () => {}, now: () => clock });
  const series = item('stale-1');
  const gid = await reading.open('alpha', series, series.chapters[0]);
  const stop = reading.follow();
  try {
    // Values just read: a page not found stays missing.
    s.missing((v) => v.endsWith('|v1') && v.includes('|2|'));
    at(gid, 'stale-1#1', 1);
    await until(async () => (await api.pages.list(gid)).length === 2, 'pages 1 and 3');
    assert.deepEqual([s.asked.page.filter((v) => v.includes('|2|')), s.asked.pages.length], [['stale-1#1|2|v1'], 1]);
  } finally { stop(); }
  // Kept a while: the values are asked for again once, and the page with its fresh value.
  clock += 6 * 60_000;
  s.renew();
  const again = reading.follow();
  try {
    at(gid, 'stale-1#1', 2);
    await until(async () => (await api.pages.list(gid)).length === 3, 'page 2');
    assert.deepEqual([s.asked.page.filter((v) => v.includes('|2|')), s.asked.pages.length], [['stale-1#1|2|v1', 'stale-1#1|2|v1', 'stale-1#1|2|v2'], 2]);
  } finally { again(); }
});
