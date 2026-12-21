// page-thumbs.test.mjs — stored page thumbnails in the desktop library (library.js page_thumbs, files in the
// app data's thumbs/): kept across restarts (made once, ever); each file's bytes on the write meter as
// 'pageThumbnails' as it is written, by every way one is written; part of the gallery's size (`thumbSize`) and the
// library's (`totalThumbs`); gone with their page (deleted, or given another picture) and their gallery, file and
// row, none left behind (library-check I15); and Clear thumbnails takes every one out of every count.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { checkInvariants } = await import('../../app/js/library-check.js');

const png = (n, size = 2048) => { const b = new Uint8Array(size); b.set([0x89, 0x50, 0x4e, 0x47, n]); return new Blob([b], { type: 'image/png' }); };
const thumb = (bytes) => new Blob([new Uint8Array(bytes).fill(7)], { type: 'image/webp' });
const title = (english) => ({ english, japanese: '', pretty: '' });

async function open(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-thumbs-'));
  const where = { dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'library'), placeDelay: 0, describeDelay: 600_000 };
  const s = { dir, library: await new Library(where).open() };
  s.restart = async () => { s.library.close(); s.library = await new Library(where).open(); };
  t.after(() => { try { s.library.close(); } catch {} fs.rmSync(dir, { recursive: true, force: true }); });
  return s;
}
async function made(library, gid, sizes) {
  await library.metaPut({ galleryId: gid, title: title(`Gallery ${gid}`) });
  for (const [i, size] of sizes.entries()) await library.pagePut(gid, i + 1, png(i + 1, size));
  await library.files.flush();
  return library.pageList(gid);
}
// The thumbnail files there, once the files a commit let go are deleted (_tx deletes them after it, unawaited).
// One thumbnail stored (pageThumbsPut, which stores many in one write): whether it was.
const put = async (library, gid, n, key, blob, from) => (await library.pageThumbsPut([{ gid, n, key, blob, from }]))[0];
const files = async (library) => {
  await new Promise((resolve) => setTimeout(resolve, 100));
  return fs.readdirSync(library.thumbsDir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
};
const meter = (library) => library.writes.snapshot().by.pageThumbnails || 0;
const leftBehind = async (library) => checkInvariants(await library.integritySnapshot()).violations.filter((v) => v.id === 'I15');

test('a stored thumbnail is read back as written, across a restart, and every byte is on the meter', async (t) => {
  const s = await open(t);
  const list = await made(s.library, '101', [3000, 4000]);
  const before = meter(s.library);
  assert.equal(await put(s.library, '101', 1, list[0].url, thumb(500), 3000), true);
  assert.equal(await put(s.library, '101', 2, list[1].url, thumb(600), 4000), true);
  assert.equal(meter(s.library) - before, 1100, 'each file\'s bytes, as written');
  // Written again (another window made it at once): the new file counted, the old one let go.
  assert.equal(await put(s.library, '101', 2, list[1].url, thumb(650), 4000), true);
  assert.equal(meter(s.library) - before, 1750);
  assert.equal((await files(s.library)).length, 2);
  // One made from a picture the page no longer shows: refused before anything is written.
  assert.equal(await put(s.library, '101', 1, list[0].url, thumb(90), 2999), false);
  assert.equal(meter(s.library) - before, 1750, 'nothing written, nothing counted');
  assert.equal((await files(s.library)).length, 2);
  await s.restart();
  const got = await s.library.pageThumbGet('101', 2, list[1].url);
  assert.equal(got.size, 650);
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()).slice(0, 3), new Uint8Array([7, 7, 7]));
  assert.equal(meter(s.library) - before, 1750, 'the count kept across a restart');
  assert.deepEqual((await s.library.pageThumbKeys('101')).sort(), [list[0].url, list[1].url].sort(), 'the pages that have one, in one read');
  assert.deepEqual(await leftBehind(s.library), []);
});

test('a gallery\'s thumbnails are part of its size and the library\'s', async (t) => {
  const s = await open(t);
  const list = await made(s.library, '201', [3000, 4000]);
  await put(s.library, '201', 1, list[0].url, thumb(500), 3000);
  await put(s.library, '201', 2, list[1].url, thumb(600), 4000);
  const g = await s.library.getGallery('201');
  assert.equal(g.thumbSize, 1100);
  assert.equal((await s.library.getStats()).totalThumbs, 1100);
  assert.deepEqual(await s.library.pageThumbsTotal(), { count: 2, bytes: 1100 });
});

test('a page given another picture, a page deleted and a gallery deleted take their thumbnails, row and file', async (t) => {
  const s = await open(t);
  const list = await made(s.library, '301', [3000, 4000, 5000]);
  // Three in one write, with one made from a picture the page no longer shows: that one alone refused.
  const stored = await s.library.pageThumbsPut([3000, 4000, 5000, 1].map((size, i) => ({ gid: '301', n: (i % 3) + 1, key: list[i % 3].url, blob: thumb(400 + i), from: size })));
  assert.deepEqual(stored, [true, true, true, false]);
  assert.equal((await files(s.library)).length, 3);
  // Page 1 replaced by a picture of another size.
  await s.library.pagePut('301', 1, png(9, 6000), { key: list[0].url });
  await s.library.files.flush();
  assert.equal(await s.library.pageThumbGet('301', 1, list[0].url), null);
  assert.equal((await files(s.library)).length, 2, 'its file deleted');
  // Page 3 dropped.
  await s.library.deleteStaleGalleryImages('301', [list[0].url, list[1].url]);
  assert.equal((await files(s.library)).length, 1);
  assert.deepEqual(await leftBehind(s.library), []);
  await s.library.deleteGallery('301');
  assert.deepEqual((await files(s.library)), [], 'none of the gallery\'s left');
  assert.deepEqual(await s.library.pageThumbsTotal(), { count: 0, bytes: 0 });
  assert.deepEqual(await leftBehind(s.library), []);
});

test('a page given another picture of exactly its size takes its thumbnail; one made from the picture before is refused', async (t) => {
  const s = await open(t);
  const list = await made(s.library, '351', [3000]);
  assert.equal(await put(s.library, '351', 1, list[0].url, thumb(500), 3000), true);
  const since = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 5));
  await s.library.pagePut('351', 1, png(9, 3000), { key: list[0].url });
  await s.library.files.flush();
  assert.equal(await s.library.pageThumbGet('351', 1, list[0].url), null);
  assert.deepEqual(await files(s.library), [], 'its file deleted');
  // Made from the picture read before the page was given its new one: refused, though its size is the page's.
  const item = { gid: '351', n: 1, key: list[0].url, blob: thumb(300), from: 3000 };
  assert.deepEqual(await s.library.pageThumbsPut([{ ...item, since }]), [false]);
  assert.deepEqual(await files(s.library), [], 'nothing left written');
  // Read since: stored.
  assert.deepEqual(await s.library.pageThumbsPut([{ ...item, since: Date.now() }]), [true]);
  assert.equal((await s.library.pageThumbGet('351', 1, list[0].url)).size, 300);
  assert.deepEqual(await leftBehind(s.library), []);
});

test('a thumbnail file no row records is found by the check', async (t) => {
  const s = await open(t);
  await made(s.library, '401', [3000]);
  fs.mkdirSync(s.library.thumbsDir, { recursive: true });
  fs.writeFileSync(path.join(s.library.thumbsDir, '401-1-abcdef.webp'), 'x');
  assert.deepEqual((await leftBehind(s.library)).map((v) => v.gid), ['401']);
});

test('Clear thumbnails deletes every one and takes them out of every size; they can be stored again', async (t) => {
  const s = await open(t);
  const list = await made(s.library, '501', [3000, 4000]);
  await put(s.library, '501', 1, list[0].url, thumb(500), 3000);
  await put(s.library, '501', 2, list[1].url, thumb(600), 4000);
  assert.equal((await s.library.getGallery('501')).thumbSize, 1100);
  const written = meter(s.library);
  assert.deepEqual(await s.library.pageThumbsClear(), { count: 2, bytes: 1100 });
  assert.deepEqual((await files(s.library)), []);
  assert.deepEqual(await s.library.pageThumbsTotal(), { count: 0, bytes: 0 });
  assert.equal((await s.library.getGallery('501')).thumbSize, 0);
  assert.equal((await s.library.getStats()).totalThumbs, 0);
  assert.equal(meter(s.library), written, 'clearing writes no thumbnail');
  assert.equal(await s.library.pageThumbGet('501', 1, list[0].url), null);
  assert.equal(await put(s.library, '501', 1, list[0].url, thumb(500), 3000), true, 'made again on demand');
  assert.equal((await s.library.pageThumbGet('501', 1, list[0].url)).size, 500);
});

test('Delete All Galleries takes every thumbnail', async (t) => {
  const s = await open(t);
  const list = await made(s.library, '601', [3000]);
  await put(s.library, '601', 1, list[0].url, thumb(500), 3000);
  await s.library.clearAll();
  assert.deepEqual((await files(s.library)), []);
  assert.deepEqual(await s.library.pageThumbsTotal(), { count: 0, bytes: 0 });
});
