// temporary-galleries.test.mjs — a temporary gallery (storage/temporary.js), on either library: read and written by
// its id like any other, but none of the library's — out of its list, count, search, tags, totals and places'
// counts, out of both backups and of a library's move — until it is kept (by hand, or by a favorite), when it is the
// library's with its pages as they were. A restore of one is the library's. Its metadata can't carry the mark. A
// sweep deletes every expired one no reader shows, and none other — nor one kept as it deletes it; the setting moves
// every one at once. This browser's library is swept by its page. (Where the desktop keeps
// its files, and its own sweep: desktop/tests/temporary.test.mjs.) The website's library from IndexedDB 20 opens as 21
// with the mark's index and every record as it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
// localStorage with its keys enumerable, as a full backup's settings snapshot walks them.
const ls = {};
Object.defineProperties(ls, {
  getItem: { value: (k) => (Object.hasOwn(ls, k) ? ls[k] : null) },
  setItem: { value: (k, v) => { ls[k] = String(v); } },
  removeItem: { value: (k) => { delete ls[k]; } },
});
globalThis.localStorage = ls;
const desktop = globalThis.__desktopLibrary || null;

// The website's library as IndexedDB 20 left it (before temporary galleries): one gallery, its page, picture,
// cover, marks and a folder record — each a record no upgrade step rewrites.
const G20 = '1700000000020';
const V20 = {
  metadata: [{ galleryId: G20, title: { english: 'Twenty', japanese: '', pretty: '' }, tags: [{ type: 'tag', name: 'old', url: '' }], tagNames: ['tag:old'] }],
  galleries: [{ galleryId: G20, count: 1, size: 3, latestAt: 1700000000500, addedAt: 1700000000020, uploadDate: 0, coverPage: 1, born: 'b20' }],
  images: [{ url: `local://${G20}/1.webp`, blob: { $blob: `local://${G20}/1.webp|page`, size: 3, type: 'image/webp' }, mediaId: G20, galleryId: G20, cachedAt: 1700000000500, size: 3 }],
  blobs: [{ id: `local://${G20}/1.webp|page`, blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }) }],
  covers: [{ galleryId: G20, cover: { $blob: `local://${G20}/1.webp|page`, size: 3, type: 'image/webp' } }],
  personal: [{ gid: G20, favorite: true }],
  folders: [{ id: '$instance', instance: '0123456789abcdef' }],
};
if (!desktop) {
  await new Promise((resolve, reject) => {
    const open = indexedDB.open('shiori-cache', 20);
    open.onupgradeneeded = () => {
      const db = open.result;
      const images = db.createObjectStore('images', { keyPath: 'url' });
      for (const i of ['mediaId', 'galleryId']) images.createIndex(i, i, { unique: false });
      const meta = db.createObjectStore('metadata', { keyPath: 'galleryId' });
      meta.createIndex('sourceId', 'sourceId', { unique: false });
      meta.createIndex('tagNames', 'tagNames', { unique: false, multiEntry: true });
      const gal = db.createObjectStore('galleries', { keyPath: 'galleryId' });
      for (const i of ['addedAt', 'latestAt', 'size', 'count', 'uploadDate', 'parentId', 'spilled']) gal.createIndex(i, i, { unique: false });
      db.createObjectStore('covers', { keyPath: 'galleryId' });
      db.createObjectStore('sourceIcons', { keyPath: 'source' });
      db.createObjectStore('blobs', { keyPath: 'id' });
      db.createObjectStore('changes', { keyPath: 'rev', autoIncrement: true });
      db.createObjectStore('folders', { keyPath: 'id' });
      db.createObjectStore('dormant', { keyPath: 'gid' }).createIndex('folder', 'folder', { unique: false });
      db.createObjectStore('undescribed', { keyPath: 'gid' });
      db.createObjectStore('personal', { keyPath: 'gid' });
      for (const [store, records] of Object.entries(V20)) for (const r of records) open.transaction.objectStore(store).put(r);
    };
    open.onsuccess = () => { open.result.close(); resolve(); };
    open.onerror = () => reject(open.error);
  });
}

const api = await import('../js/api.js');
const db = await import('../js/db.js');
const { exportFull, exportMetadata, openBackup } = await import('../js/backup.js');
const { browserGalleries } = await import('../js/library-move.js');

const DAY = 86_400_000;
const title = (english) => ({ english, japanese: '', pretty: '' });
const webp = (...bytes) => new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, ...bytes])], { type: 'image/webp' });
const TAG = (name) => [{ type: 'tag', name, url: '' }];

// A temporary gallery under `gid` with its metadata and `pages` pages.
async function temporary(gid, name, pages = 2) {
  await api.galleries.create(gid, { title: title(name), tags: TAG(`t-${gid}`), numPages: pages }, { temp: true });
  for (let n = 1; n <= pages; n++) await api.pages.put(gid, n, webp(n, Number(gid.slice(-2))));
  return gid;
}
async function pagesOf(gid) {
  const recs = (await api.pages.all(gid)).sort((a, b) => a.url.localeCompare(b.url));
  return Promise.all(recs.map(async (r) => [r.url, r.blob.type, [...new Uint8Array(await r.blob.arrayBuffer())]]));
}
// Where the library lists galleries: whether `gid` is in each.
async function listedIn(gid) {
  const tag = `tag:t-${gid}`;
  return {
    page: (await api.galleries.page({ limit: 100000, merge: false })).some(g => g.id === gid),
    pageMerged: (await api.galleries.page({ limit: 100000 })).some(g => g.id === gid),
    ids: (await api.galleries.idsSorted({})).includes(gid),
    idsById: (await api.galleries.idsSorted({ sort: 'id' })).includes(gid),
    search: (await api.galleries.searchIndex()).has(gid),
    tags: ((await api.galleries.tagCounts({ keys: [tag] })).get(tag) || 0) > 0,
    allTags: (await api.galleries.tagCounts()).has(tag),
    stats: gid in (await api.galleries.stats()).galleries,
  };
}
const NOWHERE = { page: false, pageMerged: false, ids: false, idsById: false, search: false, tags: false, allTags: false, stats: false };
const EVERYWHERE = { page: true, pageMerged: true, ids: true, idsById: true, search: true, tags: true, allTags: true, stats: true };
const placesCount = async () => (await api.folders.list()).reduce((n, p) => n + p.galleries, 0);

test('IndexedDB 20 opens as 21: the temporary mark\'s index made, every record as it was', { skip: !!desktop }, async () => {
  const idb = await db.openDB();
  assert.equal(idb.version, 21);
  const tx = idb.transaction(Object.keys(V20));
  assert.ok(tx.objectStore('galleries').indexNames.contains('temp'));
  for (const [store, records] of Object.entries(V20)) {
    const all = await new Promise((resolve, reject) => { const r = tx.objectStore(store).getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    if (store === 'blobs') {
      assert.deepEqual(all.map(r => [r.id, r.blob.size, r.blob.type]), records.map(r => [r.id, r.blob.size, r.blob.type]), store);
    } else assert.deepEqual(all, records, store);
  }
  assert.equal(await new Promise((resolve) => { const r = idb.transaction('galleries').objectStore('galleries').index('temp').count(); r.onsuccess = () => resolve(r.result); }), 0,
    'no gallery of before is temporary');
});

test('a temporary gallery is read and written by its id, and none of the library\'s', async () => {
  const before = { count: await api.galleries.count(), unmerged: await api.galleries.count({ merge: false }), places: await placesCount(),
    totals: (await api.galleries.stats()).totalImages };
  const gid = await temporary(api.newGalleryId(), 'Read once');
  const entity = await api.galleries.get(gid);
  assert.equal(entity.temp, true);
  assert.equal(entity.expiresAt, Number(gid) + DAY, 'a day after it was made, never read');
  assert.equal(entity.count, 2);
  assert.equal(entity.title.english, 'Read once');
  assert.deepEqual((await api.pages.list(gid)).map(p => p.pageNum), [1, 2]);
  assert.equal((await api.pages.blob(gid, 2)).size, 6);
  assert.ok((await api.transfer.ids()).includes(gid), 'the library holds it: a check never takes its pages for another\'s');
  assert.deepEqual(await listedIn(gid), NOWHERE);
  assert.equal(await api.galleries.count(), before.count);
  assert.equal(await api.galleries.count({ merge: false }), before.unmerged);
  assert.equal((await api.galleries.stats()).totalImages, before.totals);
  assert.equal(await placesCount(), before.places, 'no place counts it');
  assert.deepEqual((await api.temporary.list()).filter(g => g.id === gid).map(g => [g.temp, g.expiresAt]), [[true, Number(gid) + DAY]]);
  assert.ok(await api.temporary.size() >= 12);
  await api.galleries.delete(gid);
  assert.equal(await api.galleries.get(gid), null);
  assert.ok(!(await api.transfer.ids()).includes(gid), 'deleted whole');
  assert.ok(!(await api.temporary.list()).some(g => g.id === gid));
});

test('neither backup carries a temporary gallery', async () => {
  const kept = api.newGalleryId();
  await api.galleries.create(kept, { title: title('In the library') });
  await api.pages.put(kept, 1, webp(9));
  const gid = await temporary(api.newGalleryId(), 'Not backed up');
  const { blob } = await exportMetadata();
  const shi = JSON.parse(await blob.text()).map(m => m.galleryId);
  assert.ok(shi.includes(kept) && !shi.includes(gid));
  const { archive } = await exportFull();
  const opened = await openBackup(new File([archive], 'backup.shioridb'));
  const full = opened.inspection.galleries.map(g => g.gid);
  assert.ok(full.includes(kept) && !full.includes(gid));
  await api.galleries.delete(gid);
});

test('a library\'s move leaves this browser\'s temporary galleries behind', async () => {
  // (This browser's library, whichever this page uses: what a move reads.)
  const gid = api.newGalleryId(), kept = api.newGalleryId();
  await db.galleryCreate(gid, { title: title('Browsed') }, { temp: true });
  await db.pagePut(gid, 1, webp(1));
  await db.galleryCreate(kept, { title: title('Kept') });
  await db.pagePut(kept, 1, webp(2));
  const picked = await browserGalleries();
  assert.ok(picked.includes(kept));
  assert.ok(!picked.includes(gid));
  assert.equal((await api.browserLibraryForMove().list()).find(g => g.gid === gid)?.temp, true);
});

test('the mark is the library\'s: no metadata change or record sets it', async () => {
  const gid = api.newGalleryId();
  await api.galleries.create(gid, { title: title('Plain') });
  await assert.rejects(api.galleries.mutate(gid, { temp: 1 }), { name: 'BackendError', code: 'invalid' });
  await assert.rejects(api.galleries.create(api.newGalleryId(), { temp: 1 }), { name: 'BackendError', code: 'invalid' });
  await assert.rejects(api.meta.put({ galleryId: gid, title: title('Plain'), temp: true }), { name: 'BackendError', code: 'invalid' });
  // A gallery made already stays as it is: never made temporary after.
  await api.galleries.create(gid, { title: title('Plain') }, { temp: true });
  assert.equal((await api.galleries.get(gid)).temp, undefined);
  assert.equal(await api.galleries.keep(gid), false, 'nothing to keep');
});

test('kept, it is the library\'s with its pages as they were; a favorite keeps it too', async () => {
  const gid = await temporary(api.newGalleryId(), 'Kept by hand');
  const pages = await pagesOf(gid);
  const count = await api.galleries.count();
  assert.equal(await api.galleries.keep(gid), true);
  await desktop?.files.settle(gid);
  const entity = await api.galleries.get(gid);
  assert.equal(entity.temp, undefined);
  assert.equal(entity.expiresAt, undefined);
  assert.deepEqual(await listedIn(gid), EVERYWHERE);
  assert.equal(await api.galleries.count(), count + 1);
  assert.deepEqual(await pagesOf(gid), pages, 'every page\'s bytes as they were');
  assert.equal(await api.galleries.keep(gid), false, 'kept once');

  const liked = await temporary(api.newGalleryId(), 'Kept by a favorite');
  await api.personal.favorite(liked, true);
  await desktop?.files.settle(liked);
  const after = await api.galleries.get(liked);
  assert.equal(after.temp, undefined);
  assert.equal(after.favorite, true);
  assert.deepEqual(await listedIn(liked), EVERYWHERE);
  const unliked = await temporary(api.newGalleryId(), 'A favorite unset');
  await api.personal.favorite(unliked, false);
  assert.equal((await api.galleries.get(unliked)).temp, true, 'unsetting a favorite keeps nothing');
  await api.galleries.delete(unliked);
});

test('kept, it is added to the library then: Most Recent lists it before a gallery made after it was read', async () => {
  const read = await temporary(api.newGalleryId(), 'Read first, kept last');
  const newer = api.newGalleryId();
  await api.galleries.create(newer, { title: title('Made after the read'), numPages: 1 });
  await api.pages.put(newer, 1, webp(9));
  // (Kept later than that one was made: within one millisecond the two would tie.)
  for (const made = Date.now(); Date.now() === made;) await new Promise((r) => setTimeout(r, 1));
  const before = Date.now();
  await api.galleries.keep(read);
  await desktop?.files.settle(read);
  assert.ok((await api.galleries.get(read)).addedAt >= before, 'added when kept');
  const ids = await api.galleries.idsSorted({ sort: 'id' });
  assert.equal(ids[0], read);
  assert.ok(ids.indexOf(newer) > 0);
  assert.equal((await api.galleries.page({ sort: 'id', limit: 1 }))[0].id, read);
  await api.galleries.delete(read);
  await api.galleries.delete(newer);
});

test('a restored temporary gallery is the library\'s', async () => {
  const gid = await temporary(api.newGalleryId(), 'Restored');
  const bundle = await api.transfer.read(gid);
  assert.equal(bundle.stat.temp, 1, 'read as stored');
  await api.galleries.delete(gid);
  await api.transfer.write(bundle);
  const entity = await api.galleries.get(gid);
  assert.equal(entity.temp, undefined);
  assert.equal(entity.count, 2);
  assert.deepEqual(await listedIn(gid), EVERYWHERE);
});

test('a sweep deletes every expired temporary gallery no reader shows, and none other; the setting moves them all', async (t) => {
  t.after(async () => { await api.galleries.reading(null); await api.temporary.setKeepFor(DAY); });
  assert.equal(await api.temporary.keepFor(), DAY, 'a day unless set');
  // Made long ago (their ids' time): expired a day after, unless read since.
  const old = await temporary('1700000000101', 'Expired');
  const shown = await temporary('1700000000102', 'Expired, in a reader');
  const read = await temporary('1700000000103', 'Read just now');
  const fresh = await temporary(api.newGalleryId(), 'Made just now');
  const library = '1700000000104';
  await api.galleries.create(library, { title: title('The library\'s, old') });
  await api.pages.put(library, 1, webp(4));
  await api.personal.read(read, 1, 2);
  await api.galleries.reading(shown);
  const listed = (await api.temporary.list()).map(g => g.id);
  assert.deepEqual(listed.filter(id => [old, shown, read, fresh].includes(id)), [read, fresh, shown, old], 'last read first');

  assert.deepEqual((await api.temporary.sweep()).sort(), [old]);
  assert.equal(await api.galleries.get(old), null);
  assert.deepEqual(await api.pages.list(old), []);
  for (const gid of [shown, read, fresh, library]) assert.ok(await api.galleries.get(gid), gid);

  // A minute: every one not read in the last minute is due — the one a reader shows still kept.
  await api.temporary.setKeepFor(60_000);
  assert.equal(await api.temporary.keepFor(), 60_000);
  assert.equal((await api.galleries.get(fresh)).expiresAt, Number(fresh) + 60_000, 'its expiry moved with the setting');
  await assert.rejects(api.temporary.setKeepFor(0), { name: 'BackendError', code: 'invalid' });
  await api.temporary.setKeepFor(1);
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual((await api.temporary.sweep()).filter(id => [shown, read, fresh].includes(id)).sort(), [read, fresh].sort());
  assert.ok(await api.galleries.get(shown), 'never one a reader shows');
  assert.ok(await api.galleries.get(library), 'never the library\'s');

  await api.galleries.reading(null);
  await new Promise(r => setTimeout(r, 20));   // (the desktop hears the reader leave a moment after)
  assert.ok((await api.temporary.sweep()).includes(shown), 'deleted once the reader left it');
});

test('clearing deletes every temporary gallery but one a reader shows', async (t) => {
  t.after(() => api.galleries.reading(null));
  const a = await temporary(api.newGalleryId(), 'Clear A');
  const b = await temporary(api.newGalleryId(), 'Clear B');
  await api.galleries.reading(b);
  const cleared = await api.temporary.clear();
  assert.ok(cleared.includes(a) && !cleared.includes(b));
  assert.deepEqual((await api.temporary.list()).map(g => g.id), [b]);
  await api.galleries.reading(null);
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(await api.temporary.clear(), [b]);
  assert.equal(await api.temporary.size(), 0);
});

test('a gallery kept while a sweep deletes it stays, kept: its deletion asks again in its own transaction', { skip: !!desktop && 'the website\'s (the desktop asks and deletes in one synchronous step)' }, async () => {
  await api.temporary.sweep();   // (none other due: the keep lands in this one's deletion)
  const gid = await temporary('1700000000105', 'Kept as it is swept');
  const pages = await pagesOf(gid);
  // The keep lands as the deletion begins: when it first reads the gallery, before its own transaction.
  const transaction = IDBDatabase.prototype.transaction;
  let keeping = null;
  IDBDatabase.prototype.transaction = function (stores, mode) {
    const tx = transaction.call(this, stores, mode);
    if (!keeping && mode === 'readonly' && [].concat(stores).join() === 'metadata,galleries') keeping = api.galleries.keep(gid);
    return tx;
  };
  let swept;
  try { swept = await api.temporary.sweep(); } finally { IDBDatabase.prototype.transaction = transaction; }
  assert.equal(await keeping, true, 'kept between the sweep\'s read and its deletion');
  assert.deepEqual(swept, []);
  const entity = await api.galleries.get(gid);
  assert.ok(entity, 'not deleted');
  assert.equal(entity.temp, undefined);
  assert.deepEqual(await listedIn(gid), EVERYWHERE);
  assert.deepEqual(await pagesOf(gid), pages);
});

test('this browser\'s library is swept by the page (as it starts, then hourly: boot-core.js); a sweep that fails says nothing, and the next sweeps', { skip: !!desktop && 'the website\'s (the desktop sweeps its own: desktop/tests/temporary.test.mjs)' }, async () => {
  const { sweepTemporary } = await import('../js/migrations.js');
  await api.temporary.sweep();
  const first = await temporary('1700000000106', 'Swept as the page starts');
  await sweepTemporary();
  assert.equal(await api.galleries.get(first), null);
  const later = await temporary('1700000000107', 'Swept at the next');
  // A sweep that fails (the readers can't be asked): it resolves, nothing said, nothing deleted.
  const locks = navigator.locks;
  let failed = 0;
  Object.defineProperty(locks, 'query', { configurable: true, value: () => { failed++; throw new Error('no answer'); } });
  try { await sweepTemporary(); } finally { delete locks.query; }
  assert.equal(failed, 1, 'it ran');
  assert.ok(await api.galleries.get(later), 'a failed sweep deletes nothing');
  await sweepTemporary();
  assert.equal(await api.galleries.get(later), null, 'the next sweeps it');
});
