// page-thumb-store.test.mjs — stored page thumbnails (app/js/page-thumb-store.js) in the browser library
// (db.js, BLOB_STORE 'thumb|' records): each page's is made once, ever, and every later ask (the overview's or
// the reader's, at once or on a later visit) reads it; it goes with its page and its gallery, leaving none
// behind (library-check I15); every byte written is on the write meter as 'thumbnails'; each gallery's
// thumbnails are part of its size (`thumbSize`, a series' `aggThumb`); and clearing them all takes them out of
// every count, after which they are made again on demand.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} addEventListener() {} removeEventListener() {} };
globalThis.Storage = class {
  #values = new Map();
  getItem(key) { return this.#values.has(key) ? this.#values.get(key) : null; }
  setItem(key, value) { this.#values.set(key, String(value)); }
  removeItem(key) { this.#values.delete(key); }
};
globalThis.localStorage = new Storage();

const api = await import('../js/api.js');
const platform = await import('../js/platform.js');
const { flushWrites, valueBytes } = await import('../js/disk-writes.js');
// Run against the desktop library too (npm run test:desktop): its meter (desktop/server/writes.js) names them
// 'pageThumbnails' and counts each file's bytes; the browser's counts each record as stored.
const desktop = globalThis.__desktopLibrary;
const KIND = desktop ? 'pageThumbnails' : 'thumbnails';
// The library's write meter: the desktop's, or platform.writes, which disk-writes.js hands its counts to.
const meter = async () => (desktop ? desktop.writes.snapshot() : (await flushWrites(), platform.writes.get()));
// What the write meter gained by kind since last asked.
let _seen = {};
const counted = async () => {
  const { by = {} } = await meter();
  const out = {};
  for (const [kind, bytes] of Object.entries(by)) if (bytes - (_seen[kind] || 0)) out[kind] = bytes - (_seen[kind] || 0);
  _seen = { ...by };
  return out;
};
const db = await import('../js/db.js');
const { storedThumb, storeWaiting, STORED_THUMB_W } = await import('../js/page-thumb-store.js');
const { checkInvariants } = await import('../js/library-check.js');

// A page of `bytes` bytes (its size is what tells one picture from another).
const page = (bytes, fill = 1) => new Blob([new Uint8Array(bytes).fill(fill)], { type: 'image/webp' });
// What stands in for the thumbnail worker: a thumbnail of `n` bytes per page, each one counted.
function maker(bytes = 700) {
  const made = [];
  const resize = async (source, width) => { made.push({ from: source.size, width }); return new Blob([new Uint8Array(bytes)], { type: 'image/webp' }); };
  return { made, resize };
}
async function gallery(sizes) {
  const gid = api.newGalleryId();
  for (const [i, size] of sizes.entries()) await api.pages.put(gid, i + 1, page(size));
  const list = await api.pages.list(gid);
  return { gid, list };
}
// One ask for page `n`'s thumbnail, as the overview and the reader ask (page-thumbs.ts, reader.js).
const ask = (gid, list, n, { resize }) => storedThumb(gid, n, list[n - 1].url, { original: () => api.pages.blob(gid, n), resize });
// Every thumbnail made stored now (they wait to be stored together), and the asks in flight let go.
const settled = async () => { await storeWaiting(); await new Promise((resolve) => setTimeout(resolve, 20)); };
const leftBehind = async (gid) => checkInvariants(await api.maintenance.integritySnapshot()).violations.filter((v) => v.id === 'I15' && v.gid === gid);

test('a page\'s thumbnail is made once, at the stored width, and read on every later visit', async () => {
  const { gid, list } = await gallery([5000, 6000, 7000]);
  const m = maker();
  for (const n of [1, 2, 3]) assert.ok((await ask(gid, list, n, m)) instanceof Blob);
  await settled();
  assert.deepEqual(m.made, [{ from: 5000, width: STORED_THUMB_W }, { from: 6000, width: STORED_THUMB_W }, { from: 7000, width: STORED_THUMB_W }]);
  // A later visit (another window, another session: nothing in memory) makes none.
  const again = maker();
  for (const n of [1, 2, 3]) {
    const blob = await ask(gid, list, n, again);
    assert.equal(blob.size, 700);
  }
  assert.equal(again.made.length, 0, 'none made again');
  assert.deepEqual((await api.pages.thumbKeys(gid)).sort(), list.map((p) => p.url).sort(), 'the pages that have one, in one read');
  assert.equal(STORED_THUMB_W, 256);
});

test('the overview and the reader asking at once share one thumbnail', async () => {
  const { gid, list } = await gallery([5100, 6100]);
  const m = maker();
  const [overview, reader] = await Promise.all([ask(gid, list, 1, m), ask(gid, list, 1, m)]);
  assert.equal(overview, reader, 'the same thumbnail');
  assert.equal(m.made.length, 1, 'made once');
  await settled();
  assert.ok(await api.pages.thumb(gid, 1, list[0].url), 'and stored');
});

test('a page replaced by another picture has no thumbnail until its own is made; the old one is let go', async () => {
  const { gid, list } = await gallery([5200, 6200]);
  const m = maker();
  await ask(gid, list, 1, m); await ask(gid, list, 2, m);
  await settled();
  await api.pages.put(gid, 1, page(9999, 3), { key: list[0].url });
  assert.equal(await api.pages.thumb(gid, 1, list[0].url), null, 'the old picture\'s thumbnail is not the page\'s');
  await db.refreshGallerySize(gid);
  assert.deepEqual(await leftBehind(gid), [], 'none left behind');
  const after = maker();
  await ask(gid, list, 1, after);
  await ask(gid, list, 2, after);
  assert.deepEqual(after.made.map((x) => x.from), [9999], 'only the replaced page is made again');
  // A thumbnail made from the old picture, arriving after the page was replaced, is not stored.
  assert.deepEqual(await api.pages.putThumbs([{ gid, n: 2, key: list[1].url, blob: new Blob([new Uint8Array(10)]), from: 1234 }]), [false]);
});

test('a page given another picture of exactly its size has no thumbnail until its own is made; one made from the picture before is not stored', async () => {
  const { gid, list } = await gallery([5300, 6300]);
  const m = maker();
  await ask(gid, list, 1, m);
  await settled();
  assert.ok(await api.pages.thumb(gid, 1, list[0].url), 'stored');
  await new Promise((resolve) => setTimeout(resolve, 5));
  await api.pages.put(gid, 1, page(5300, 4), { key: list[0].url });
  assert.equal(await api.pages.thumb(gid, 1, list[0].url), null, 'the old picture\'s thumbnail is not the page\'s, though its size is');
  await db.refreshGallerySize(gid);
  assert.deepEqual(await leftBehind(gid), [], 'none left behind');
  assert.deepEqual(await api.pages.thumbKeys(gid), [], 'and let go');
  const after = maker();
  await ask(gid, list, 1, after);
  assert.deepEqual(after.made.map((x) => x.from), [5300], 'made again from the new picture');
  await settled();
  assert.ok(await api.pages.thumb(gid, 1, list[0].url), 'and stored');
  // A thumbnail made from page 2's picture as it was when read, the page given another of the same size before it is
  // stored: not stored, and the next ask makes the new picture's.
  let replaced;
  const late = maker();
  const reading = storedThumb(gid, 2, list[1].url, { resize: late.resize, original: async () => {
    const old = await api.pages.blob(gid, 2);
    await new Promise((resolve) => setTimeout(resolve, 5));
    replaced = api.pages.put(gid, 2, page(6300, 5), { key: list[1].url });
    await replaced;
    return old;
  } });
  assert.ok((await reading) instanceof Blob, 'shown meanwhile');
  await settled();
  assert.equal(await api.pages.thumb(gid, 2, list[1].url), null, 'not stored');
  assert.deepEqual(await api.pages.thumbKeys(gid), [list[0].url]);
  const next = maker();
  await ask(gid, list, 2, next);
  assert.equal(next.made.length, 1, 'made from the new picture');
});

test('a page deleted and a gallery deleted take their thumbnails with them', async () => {
  const { gid, list } = await gallery([5300, 6300, 7300]);
  const m = maker();
  for (const n of [1, 2, 3]) await ask(gid, list, n, m);
  await settled();
  // Page 3 dropped (the tidy-up after an overwrite).
  await api.pages.prune(gid, [list[0].url, list[1].url]);
  await db.refreshGallerySize(gid);
  assert.deepEqual(await leftBehind(gid), []);
  assert.equal((await api.maintenance.integritySnapshot()).thumbs.filter((t) => t.gid === gid).length, 2);
  await api.galleries.delete(gid);
  assert.equal((await api.maintenance.integritySnapshot()).thumbs.filter((t) => t.gid === gid).length, 0, 'none of the gallery\'s left');
});

test('the integrity check finds a thumbnail left behind', async () => {
  const snap = { metas: [], galleries: [], pages: [], covers: [], images: [], exportSizes: {}, thumbs: [{ gid: '1', url: 'local://1/1.webp', page: false }] };
  const report = checkInvariants(snap);
  assert.deepEqual(report.violations.filter((v) => v.id === 'I15').map((v) => v.gid), ['1']);
});

test('every thumbnail byte written is on the write meter, as thumbnails', async () => {
  const { gid, list } = await gallery([5400, 6400, 7400, 8400]);
  await counted();
  const m = maker(900);
  // Every way a thumbnail is written: asked by the overview or the reader (storedThumb), and kept directly.
  for (const n of [1, 2, 3]) await ask(gid, list, n, m);
  await settled();
  const blob = new Blob([new Uint8Array(1100)]);
  assert.deepEqual(await api.pages.putThumbs([{ gid, n: 4, key: list[3].url, blob, from: 8400 }]), [true]);
  const got = await counted();
  // Each record as stored: its thumbnail, and the size and time of the original it was made from.
  const at = await Promise.all([1, 2, 3, 4].map(async (n) => (await api.pages.get(gid, n)).cachedAt));
  assert.ok(at.every(Number.isFinite));
  const records = [1, 2, 3].map((n) => ({ id: `thumb|${gid}|${list[n - 1].url}`, blob: new Blob([new Uint8Array(900)]), from: 5400 + (n - 1) * 1000, at: at[n - 1] }))
    .concat({ id: `thumb|${gid}|${list[3].url}`, blob, from: 8400, at: at[3] });
  assert.equal(got[KIND], desktop ? 3 * 900 + 1100 : records.reduce((sum, r) => sum + valueBytes(r), 0), 'each record counted in full');
  assert.ok(got[KIND] >= 3 * 900 + 1100, 'at least every thumbnail\'s bytes');
  assert.equal(got.pages, undefined, 'none counted as pages');
  // The settings' split names them.
  const { browserWrites } = await import('../js/storage-settings.js');
  assert.match(browserWrites({ total: got[KIND], by: { thumbnails: got[KIND] } }).tip, /^Page thumbnails: /);
});

test('a gallery\'s thumbnails are part of its size, and the library\'s', async () => {
  const { gid, list } = await gallery([5500, 6500]);
  const m = maker(800);
  await ask(gid, list, 1, m); await ask(gid, list, 2, m);
  await settled();
  const g = await api.galleries.get(gid);
  assert.equal(g.thumbSize, 1600);
  assert.ok(g.size > 0 && g.size < 5500 + 6500 + 5000, 'apart from its size');
  const stats = await api.galleries.stats();
  assert.ok(stats.totalThumbs >= 1600);
  const total = await api.maintenance.thumbnails.total();
  assert.ok(total.count >= 2 && total.bytes >= 1600);
});

test('Clear thumbnails clears them all and every count; they come back on demand', async () => {
  const { gid, list } = await gallery([5600, 6600]);
  const m = maker(800);
  await ask(gid, list, 1, m); await ask(gid, list, 2, m);
  await settled();
  assert.equal((await api.galleries.get(gid)).thumbSize, 1600);
  await counted();
  const gone = await api.maintenance.thumbnails.clear();
  assert.ok(gone.count >= 2);
  assert.deepEqual(await api.maintenance.thumbnails.total(), { count: 0, bytes: 0 });
  assert.equal((await api.galleries.get(gid)).thumbSize, 0, 'the gallery\'s size no longer counts them');
  assert.equal((await api.galleries.stats()).totalThumbs, 0);
  assert.equal((await counted()).thumbnails, undefined, 'clearing writes no thumbnail');
  const again = maker(800);
  assert.ok(await ask(gid, list, 1, again));
  assert.equal(again.made.length, 1, 'made again when next shown');
  await settled();
  assert.deepEqual(await api.maintenance.thumbnails.total(), { count: 1, bytes: 800 });
});

test('thumbnails made are stored together, a moment after they stop coming', async () => {
  const { gid, list } = await gallery([5800, 6800, 7800]);
  const m = maker(800);
  for (const n of [1, 2, 3]) await ask(gid, list, n, m);
  assert.equal(await api.pages.thumb(gid, 1, list[0].url), null, 'not yet: they wait while more come');
  await new Promise((resolve) => setTimeout(resolve, 1300));
  assert.ok(await api.pages.thumb(gid, 1, list[0].url), 'stored once they stopped coming');
  const total = await counted();
  assert.ok(total[KIND] >= 3 * 800, 'all three, on the meter');
});

test('a gallery\'s size takes its thumbnails as they are stored, and its stat write is on the meter at once', async () => {
  const { gid, list } = await gallery([5700, 6700, 7700]);
  await counted();
  const m = maker(800);
  await ask(gid, list, 1, m); await ask(gid, list, 2, m);
  await storeWaiting();
  assert.equal((await api.galleries.get(gid)).thumbSize, 1600);
  // (counted() flushes too: what storeWaiting handed over is already there.)
  const { by } = await meter();
  assert.ok((by[KIND] || 0) - (_seen[KIND] || 0) >= 1600, 'the thumbnails, handed to the meter as they committed');
  await ask(gid, list, 3, m); await storeWaiting();
  assert.equal((await api.galleries.get(gid)).thumbSize, 2400);
});
