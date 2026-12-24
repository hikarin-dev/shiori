// upgrade.test.mjs — Library upgrades in the website's own library: each database an earlier version left, its
// galleries brought to today's form (db.js upgradePending, upgradeGallery): measured, marked, not one newer in "Last
// updated", no picture changed; what is made today needs nothing. Each database opens in a process of its own (as
// storage-fixtures.test.mjs). The desktop library's: desktop/tests/upgrade.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { INDEXEDDB_FIXTURES, indexedDBLibrary } from './fixtures/storage-fixtures.mjs';

if (process.env.SHIORI_IDB_FIXTURE) {
  await import('fake-indexeddb/auto');
  globalThis.BroadcastChannel = class { postMessage() {} close() {} };
  await indexedDBLibrary(process.env.SHIORI_IDB_FIXTURE);
  const api = await import('../js/api.js');
  const { GALLERY_FORMAT } = await import('../js/gallery-model.js');
  const db = await import('../js/db.js');
  const picturesOf = async (gid) => Promise.all((await api.pages.list(gid)).map(async (p) => [...new Uint8Array(await (await api.pages.blob(gid, p.pageNum)).arrayBuffer())].join()));
  const { pending, run } = api.maintenance.upgrades;
  const first = await pending(), stats = async () => (await db.galleryGetAll()).map(g => [g.galleryId, g.latestAt, g.count]).sort();
  const before = { stats: await stats(), pictures: await Promise.all(first.map(picturesOf)) };
  const done = [await run(first[0])], after1 = await pending();
  for (const gid of first.slice(1)) done.push(await run(gid));
  const after = { stats: await stats(), pictures: await Promise.all(first.map(picturesOf)) };
  await api.galleries.create('1799999999999', { title: { english: 'New', japanese: '', pretty: 'New' }, tags: [] });
  await api.meta.put({ galleryId: '1799999999999', title: { english: 'Renamed', japanese: '', pretty: 'Renamed' }, tags: [] });
  // A description an earlier version's archive carries says no form of its own: none is made up for it.
  await api.meta.put({ galleryId: '1799999999998', title: { english: 'Old', japanese: '', pretty: 'Old' }, tags: [] });
  process.stdout.write(JSON.stringify({ first, after1, done, before, after, left: await pending(), now: GALLERY_FORMAT,
    formats: await Promise.all([...first, '1799999999999', '1799999999998'].map(async (g) => (await api.meta.get(g)).format ?? null)),
    typical: (await db.galleryGetAll()).filter(g => g.count > 0).map(g => g.medianPage?.w > 0) }));
  process.exit(0);
}

for (const name of INDEXEDDB_FIXTURES) {
  test(`${name}: every gallery is brought to today's form, its pictures as they were`, () => {
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, SHIORI_IDB_FIXTURE: name }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    const r = JSON.parse(child.stdout);
    assert.ok(r.first.length > 1);
    assert.deepEqual(r.after1, r.first.slice(1), 'stopped after one, the rest is what is left');
    assert.deepEqual(r.done, r.first.map(() => true));
    assert.deepEqual(r.left, []);
    assert.deepEqual(r.formats, [...r.first.map(() => r.now), r.now, null]);
    assert.ok(r.typical.every(Boolean), 'each has a typical page');
    assert.deepEqual(r.after, r.before, 'no picture changed, none newer');
  });
}
