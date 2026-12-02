// temporary-hidden-browser.test.mjs — the website keeps a temporary gallery in this browser whatever the default place
// (storage/temporary.js), so it is read, written, swept and kept while this browser is hidden — a library folder the
// default — though the library's own galleries kept here are out of the library meanwhile. Kept, it goes where new
// galleries go: that folder, its pictures waiting here for it (`spilled`) while it can't be reached. (No folder is
// reached here: Node has no File System Access.)
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
// The browser library's own places: run against the desktop library (npm run test:desktop), there are none.
const desktop = !!globalThis.__desktopLibrary;

const FOLDER = 'a000000000000001';
const HERE = '1700000000301';   // a gallery of the library's kept in this browser
if (!desktop) {
  await new Promise((resolve, reject) => {
    const open = indexedDB.open('shiori-cache', 20);   // (the library makes the rest as it opens it)
    open.onupgradeneeded = () => {
      const folders = open.result.createObjectStore('folders', { keyPath: 'id' });
      folders.put({ id: FOLDER, name: 'A', handle: null, addedAt: 1, epoch: 1, state: 'shown' });
      folders.put({ id: '$default', folder: FOLDER });
      folders.put({ id: 'browser', state: 'hidden' });
      open.result.createObjectStore('galleries', { keyPath: 'galleryId' }).put({ galleryId: HERE, count: 0, size: 0, addedAt: 1, latestAt: 1 });
    };
    open.onsuccess = () => { open.result.close(); resolve(); };
    open.onerror = () => reject(open.error);
  });
}

const api = await import('../js/api.js');
const db = await import('../js/db.js');
const title = (english) => ({ english, japanese: '', pretty: '' });
const webp = (...bytes) => new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, ...bytes])], { type: 'image/webp' });

test('with this browser hidden, a temporary gallery is read, written and swept here; kept, it goes to the default folder', { skip: desktop }, async () => {
  assert.equal(await api.galleries.get(HERE), null, 'the library\'s gallery kept here is out of the library');
  const gid = api.newGalleryId();
  await api.galleries.create(gid, { title: title('Browsed') }, { temp: true });
  await api.pages.put(gid, 1, webp(1));
  await api.pages.put(gid, 2, webp(2));
  const entity = await api.galleries.get(gid);
  assert.equal(entity.temp, true);
  assert.equal(entity.folder, 'browser', 'kept in this browser, not the default folder');
  assert.equal((await api.pages.blob(gid, 2)).size, 5);
  await api.personal.read(gid, 2, 2);
  assert.deepEqual((await api.temporary.list()).map(g => g.id), [gid]);

  const old = '1700000000302';
  await api.galleries.create(old, { title: title('Expired') }, { temp: true });
  await api.pages.put(old, 1, webp(3));
  assert.deepEqual(await api.temporary.sweep(), [old]);
  assert.equal(await api.galleries.get(old), null);

  assert.equal(await api.galleries.keep(gid), true);
  const kept = await api.galleries.get(gid);
  assert.equal(kept.temp, undefined);
  assert.equal(kept.folder, FOLDER, 'where new galleries go');
  assert.ok((await api.galleries.page({ limit: 100 })).some(g => g.id === gid));
  const stat = await db.galleryGet(gid);
  assert.equal(stat.folder, FOLDER);
  assert.equal(stat.spilled, 1, 'its pictures wait here for the folder');
  assert.equal((await api.pages.blob(gid, 2)).size, 5, 'and are read from here meanwhile');
});
