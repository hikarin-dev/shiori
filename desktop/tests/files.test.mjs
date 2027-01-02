// files.test.mjs — a desktop library keeps each gallery as a folder in the Shiori gallery format,
// the same layout as its export unzipped: pages staged as they arrive are moved into images/,
// translations, study layers and masks are written under their layout names, a custom cover in
// covers/ (a cover that is the first page is no copy), and the descriptions (metadata.json,
// image_records.json, …) follow: at once after an edit, in due course after pages arrive. Adding a
// page or changing metadata never writes the gallery's other pages again; a replaced or removed
// page's file goes at the next settle, even across a restart. A series keeps its members in "<Series> Ch. 001" folders with series.json; a
// gallery that joins or leaves a series has its folder moved, not rewritten. Folders are deleted
// outright, a file browser showing them moved out first. A gallery kept in an
// archive is read in place and unpacked into a folder once it changes. The library folder carries
// its own id. A zip some other program wrote, with deflated entries, reads as well.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import * as wire from '../../app/js/desktop-wire.js';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { libraryId } = await import('../server/files.js');
const { readDirectory, readEntry, writeZip } = await import('../server/zip.js');
const { checkInvariants } = await import('../../app/js/library-check.js');
const { exportFiles } = await import('../../app/js/gallery-export.js');

const pngBytes = (...bytes) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...bytes]);
const png = (...bytes) => new Blob([pngBytes(...bytes)], { type: 'image/png' });
const jpeg = (...bytes) => new Blob([new Uint8Array([0xff, 0xd8, 0xff, ...bytes])], { type: 'image/jpeg' });
const webp = (...bytes) => new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, ...bytes])], { type: 'image/webp' });
const title = (english) => ({ english, japanese: '', pretty: '' });
const bytesOf = async (blob) => (blob ? [...new Uint8Array(await blob.arrayBuffer())] : null);

function folders() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-files-'));
  return { dir, dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'library'), placeDelay: 60_000, describeDelay: 600_000 };
}
async function open(t, opts = {}, where = folders()) {
  const library = await new Library({ ...where, ...opts }).open();
  t.after(() => { library.close(); fs.rmSync(where.dir, { recursive: true, force: true }); });
  return library;
}
const fileOf = (library, gid) => library._s('SELECT * FROM files WHERE gid = ?').get(gid);
const dirOf = (library, gid) => path.join(library.libraryDir, ...fileOf(library, gid).path.split('/'));
// Every file under `dir`, as relative paths — but those of a gallery's own .shiori/ (its manifest and
// stored descriptions, format v2), which a gallery's folder holds beside its export's files.
function tree(dir) {
  const out = [];
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else out.push(r); } };
  walk(dir, '');
  return out.filter(n => !/(^|\/)\.shiori\//.test(n)).sort();
}
// Gallery `gid`'s manifest (format v2), as its folder has it.
const manifestOf = (library, gid) => JSON.parse(fs.readFileSync(path.join(dirOf(library, gid), '.shiori', 'gallery.json'), 'utf8'));
const pagesIn = (library, gid) => fs.readdirSync(path.join(dirOf(library, gid), 'images')).sort();
const stagedAt = (library, gid) => path.join(library._ownStagingOf(library.primaryId), gid);   // its own staging there (review 7 B1)
const staged = (library, gid) => (fs.existsSync(stagedAt(library, gid)) ? fs.readdirSync(stagedAt(library, gid)).length : 0);
const retiring = (library) => library._s('SELECT dir, name FROM retiring').all();
const json = (library, gid, name) => JSON.parse(fs.readFileSync(path.join(dirOf(library, gid), ...name.split('/')), 'utf8'));
const derived = (dir) => tree(dir).filter(n => !n.startsWith('images/') && !n.endsWith('.json'));
// What identifies a file's bytes on disk: unchanged unless the file was written again.
const identity = (file) => { const s = fs.statSync(file, { bigint: true }); return [s.ino, s.mtimeNs, s.size]; };
const settle = () => new Promise(r => setTimeout(r, 60));   // files dropped by a commit go just after it
// `fn()` once it holds (what an edit writes follows it at once, in the background).
async function until(fn, what) {
  for (const end = Date.now() + 3000; !await Promise.resolve().then(fn).catch(() => false);) {
    if (Date.now() > end) assert.fail(`timed out: ${what}`);
    await new Promise(r => setTimeout(r, 20));
  }
}
async function whole(library) {
  const errors = checkInvariants(await library.integritySnapshot()).violations.filter(v => v.severity === 'error');
  assert.deepEqual(errors.map(v => `${v.id} ${v.detail}`), []);
}
// The export's file names for gallery `gid` (the library card's export, src/routes/library/actions.ts exportGallery → exportFiles).
async function exportNames(library, gid) {
  const { files } = await exportFiles(gid, { read: (id) => library.transferRead(id), metaGet: (id) => library.metaGet(id) });
  return files.map(f => f.name).sort();
}

test('a gallery is settled into a folder of its own in the gallery format, and its pages are read back from it', async (t) => {
  const library = await open(t);
  const gid = '1790000000001';
  await library.metaPut({ galleryId: gid, title: title('My: Gallery?'), tags: [{ type: 'artist', name: 'someone' }], numPages: 3 });
  for (const n of [1, 2, 3]) await library.pagePut(gid, n, png(n));
  assert.equal(staged(library, gid), 3, 'staged until settled');
  await library.files.flush();

  const row = fileOf(library, gid);
  assert.deepEqual([row.path, row.format, row.state, row.pending], ['My Gallery', 'folder', 'packed', 0], 'one folder, named after it, safely');
  assert.deepEqual(tree(dirOf(library, gid)), ['image_records.json', 'images/0001.png', 'images/0002.png', 'images/0003.png', 'metadata.json']);
  assert.equal(json(library, gid, 'metadata.json').galleryId, gid, 'the folder carries its id');
  assert.deepEqual(json(library, gid, 'image_records.json').map(r => r.url), [1, 2, 3].map(n => `local://${gid}/${n}.png`));
  assert.equal(fs.existsSync(stagedAt(library, gid)), false, 'nothing is left staged, nor its folder in staging');
  assert.deepEqual(await bytesOf((await library.pageGet(gid, 2)).blob), [...pngBytes(2)]);
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 3)), [...pngBytes(3)]);
  assert.deepEqual(tree(dirOf(library, gid)), await exportNames(library, gid), 'the folder is its export, unzipped');
  const m = manifestOf(library, gid);
  // Generation 0 is its reservation's (the folder bound to it, no pages yet: S12); its pages are in the next.
  assert.deepEqual([m.galleryId, m.generation, Object.values(m.files.pages).map(p => p.original)], [gid, 1, ['images/0001.png', 'images/0002.png', 'images/0003.png']],
    'and its manifest names each page\'s file, its generation committed');
  await whole(library);
});

test('adding a page or changing metadata never writes the other pages again; the descriptions follow pages in due course, edits at once', async (t) => {
  const library = await open(t);
  const gid = '1790000000005';
  await library.metaPut({ galleryId: gid, title: title('Growing'), numPages: 3 });
  for (const n of [1, 2]) await library.pagePut(gid, n, png(n));
  await library.files.place(gid);
  const dir = dirOf(library, gid);
  assert.deepEqual(tree(dir), ['images/0001.png', 'images/0002.png'], 'pages moved in at once; descriptions not yet (its reservation\'s manifest binds the folder to it from the start: S12)');
  await library.files.flush();
  assert.ok(fs.existsSync(path.join(dir, 'image_records.json')), 'written when the app closes (or after a quiet while)');
  const before = ['0001.png', '0002.png'].map(f => identity(path.join(dir, 'images', f)));

  await library.pagePut(gid, 3, png(3));
  await library.files.flush();
  assert.deepEqual(pagesIn(library, gid), ['0001.png', '0002.png', '0003.png']);
  assert.deepEqual(['0001.png', '0002.png'].map(f => identity(path.join(dir, 'images', f))), before, 'pages 1 and 2 untouched');
  assert.equal(json(library, gid, 'image_records.json').length, 3);

  await library.mutateGallery(gid, { title: title('Grown') });
  await until(() => json(library, gid, 'metadata.json').title.english === 'Grown' && fileOf(library, gid).pending === 0,
    'the description follows its metadata at once');
  assert.deepEqual(['0001.png', '0002.png'].map(f => identity(path.join(dir, 'images', f))), before, 'still untouched');
  assert.equal(fileOf(library, gid).pending, 0);
  await whole(library);
});

test('a replaced or removed page’s file goes once the change is published', async (t) => {
  const library = await open(t);
  const gid = '1790000000002';
  await library.metaPut({ galleryId: gid, title: title('Replace'), numPages: 3 });
  for (const n of [1, 2, 3]) await library.pagePut(gid, n, png(n));
  await library.files.flush();
  const dir = dirOf(library, gid);

  await library.pagePut(gid, 2, png(22, 22));
  assert.deepEqual(await bytesOf((await library.pageGet(gid, 2)).blob), [...pngBytes(22, 22)], 'the new page reads at once');
  await library.files.flush();
  const two = JSON.parse(library._pageRow(gid, 2).orig).entry;
  assert.match(two, /^images\/0002-[0-9a-f]{10}\.png$/,'the new page under a name of its own, never written over the old one (principle 3)');
  assert.deepEqual([...fs.readFileSync(path.join(dir, ...two.split('/')))], [...pngBytes(22, 22)]);
  assert.deepEqual(pagesIn(library, gid), ['0001.png', two.slice('images/'.length), '0003.png'], 'the old file gone once that was published');
  assert.equal(manifestOf(library, gid).files.pages['2'].original, two);

  await library.pagePut(gid, 1, jpeg(1));   // another type: another name
  await library.files.flush();
  assert.deepEqual(pagesIn(library, gid), ['0001.jpg', two.slice('images/'.length), '0003.png'], 'the old file of page 1 is gone');

  await library.deleteStaleGalleryImages(gid, [`local://${gid}/1.jpg`, `local://${gid}/2.png`]);
  assert.ok(fs.existsSync(path.join(dir, 'images', '0003.png')), 'kept until the change is published');
  await library.files.flush();
  assert.deepEqual(pagesIn(library, gid), ['0001.jpg', two.slice('images/'.length)]);
  assert.equal((await library.getGallery(gid)).count, 2);
  assert.deepEqual(retiring(library), []);
  await whole(library);
});

test('a removed page’s file goes even when the app closed before settling', async (t) => {
  const where = folders();
  const first = await new Library(where).open();
  const gid = '1790000000006';
  await first.metaPut({ galleryId: gid, title: title('Restart'), numPages: 2 });
  for (const n of [1, 2]) await first.pagePut(gid, n, png(n));
  await first.files.flush();
  await first.deleteStaleGalleryImages(gid, [`local://${gid}/1.png`]);
  first.close();

  const library = await open(t, {}, where);
  await library.files.flush();
  assert.deepEqual(pagesIn(library, gid), ['0001.png']);
  assert.deepEqual(retiring(library), []);
  assert.equal(json(library, gid, 'image_records.json').length, 1, 'its description caught up too');
  await whole(library);
});

test('a page moved into its folder just before an interruption is found there', async (t) => {
  const library = await open(t);
  const gid = '1790000000007';
  await library.metaPut({ galleryId: gid, title: title('Interrupted'), numPages: 2 });
  await library.pagePut(gid, 1, png(1));
  await library.files.flush();
  await library.pagePut(gid, 2, png(2));
  const orig = JSON.parse(library._pageRow(gid, 2).orig);
  fs.renameSync(path.join(library.stagingDir, orig.file), path.join(dirOf(library, gid), 'images', '0002.png'));   // moved; its row not yet
  await library.files.flush();
  const { mtime, ...found } = JSON.parse(library._pageRow(gid, 2).orig);
  assert.deepEqual(found, { at: 'p', entry: 'images/0002.png', size: orig.size, type: 'image/png' });
  assert.ok(mtime > 0, 'with the time it has there');
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 2)), [...pngBytes(2)]);
  await whole(library);
});

test('a series keeps its members in "<Series> Ch. 001" folders with series.json; joining or leaving moves a folder, never rewrites it', async (t) => {
  const library = await open(t);
  const [o, a, v] = ['1790000000010', '1790000000011', '1790000000012'];
  for (const [gid, name] of [[o, 'One'], [a, 'Two'], [v, 'Vol']]) {
    await library.metaPut({ galleryId: gid, title: title(name), numPages: 1, ...(gid === v ? { kind: 'volume' } : {}) });
    await library.pagePut(gid, 1, png(1));
  }
  await library.files.flush();
  assert.deepEqual([o, a, v].map(gid => fileOf(library, gid).path), ['One', 'Two', 'Vol'], 'each on its own at first');
  const page = identity(path.join(dirOf(library, a), 'images', '0001.png'));

  await library.seriesCommand('write', o, [{ id: o, title: 'One', number: 1 }, { id: a, title: 'Two', number: 2.5 }, { id: v, title: 'Vol', number: 3, kind: 'volume' }],
    { seriesTitle: title('The Series') });
  await library.files.flush();
  assert.deepEqual([o, a, v].map(gid => fileOf(library, gid).path),
    ['The Series/The Series Ch. 001', 'The Series/The Series Ch. 002.5', 'The Series/The Series Vol. 003'], 'moved into the series\' folder');
  assert.deepEqual(identity(path.join(dirOf(library, a), 'images', '0001.png')), page, 'moved, not written again');
  const series = JSON.parse(fs.readFileSync(path.join(library.libraryDir, 'The Series', 'series.json'), 'utf8'));
  assert.deepEqual(series.chapters.map(c => [c.id, c.folder]),
    [[o, 'The Series Ch. 001'], [a, 'The Series Ch. 002.5'], [v, 'The Series Vol. 003']]);
  assert.deepEqual(tree(path.join(library.libraryDir, 'The Series')), await exportNames(library, o), 'the series\' folder is its export, unzipped');

  await library.seriesCommand('remove', o, a);
  await library.files.flush();
  assert.equal(fileOf(library, a).path, 'Two', 'a gallery that left the series is on its own again');
  assert.deepEqual(identity(path.join(dirOf(library, a), 'images', '0001.png')), page);
  await whole(library);
});

// S14's rule on a series' folder (S16): emptied of its members, it goes only while its series.json is
// Shiori's; one the person wrote over stays, and the folder is reported ('left'). One holding a temporary a
// kill left (a member's copy beside its place) stays as it is, as such a leftover does anywhere (review 5 O3).
test('a series\' folder emptied of its members goes with its series.json only while that is Shiori\'s, and never with a leftover temporary', async (t) => {
  const library = await open(t);
  const series = async (ids, name) => {
    for (const gid of ids) {
      await library.metaPut({ galleryId: gid, title: title(`${name} ${gid.slice(-1)}`), numPages: 1 });
      await library.pagePut(gid, 1, png(1));
    }
    await library.seriesCommand('write', ids[0], ids.map((id, i) => ({ id, title: `${name} ${id.slice(-1)}`, number: i + 1 })), { seriesTitle: title(name) });
    await library.files.flush();
    assert.ok(fs.existsSync(path.join(library.libraryDir, name, 'series.json')));
  };
  await series(['1790000000013', '1790000000014'], 'Kept');
  await series(['1790000000015', '1790000000016'], 'Plain');
  await series(['1790000000017', '1790000000018'], 'Leftover');
  const mine = path.join(library.libraryDir, 'Kept', 'series.json');
  fs.writeFileSync(mine, 'my reading notes');
  const leftover = path.join(library.libraryDir, 'Leftover', 'Leftover 7.1a2b3c4d.shiori-tmp');
  fs.writeFileSync(leftover, 'a copy a kill left');
  for (const gid of ['1790000000013', '1790000000014', '1790000000015', '1790000000016', '1790000000017', '1790000000018']) await library.deleteGallery(gid);
  await until(() => !fs.existsSync(path.join(library.libraryDir, 'Plain')), 'Shiori\'s series.json goes with its folder');
  await until(() => fs.readdirSync(path.join(library.libraryDir, 'Leftover')).sort().join() === [path.basename(leftover), 'series.json'].join(),
    'a leftover temporary keeps its folder, its members gone');
  await settle();
  assert.equal(fs.readFileSync(mine, 'utf8'), 'my reading notes', 'the person\'s stays');
  assert.ok(fs.existsSync(leftover));
  assert.deepEqual((await library.foldersList())[0].attention.filter(a => a.reason === 'left').map(a => a.path), ['Kept'], 'and is reported');
});

test('deleting a gallery deletes its folder, emptied by name, with the library\'s own delete', async (t) => {
  const removed = [];
  const library = await open(t, { remove: async (p) => { removed.push(p); fs.rmSync(p, { recursive: true, force: true }); } });
  const gid = '1790000000030';
  await library.metaPut({ galleryId: gid, title: title('Gone'), numPages: 1 });
  await library.pagePut(gid, 1, png(1));
  await library.files.flush();
  const dir = dirOf(library, gid);
  removed.length = 0;
  await library.deleteGallery(gid);
  await library.files.applyDeletions();   // after the one its deletion set going (one at a time)
  assert.deepEqual(removed, [dir], 'the folder, whole, through the library\'s delete (the desktop app\'s: remove.js)');
  assert.equal(fs.existsSync(dir), false, 'gone, not kept anywhere');
  assert.ok(fs.existsSync(library.libraryDir), 'the library folder itself stays');
  assert.equal(fileOf(library, gid), undefined);
});

// Windows won't rename a folder while a process has a folder inside it as its current directory,
// just as while an Explorer window shows one.
test('a folder Windows won\'t move while a folder inside it is in use moves once that is left', { skip: process.platform !== 'win32' && 'Windows\' rule' }, async (t) => {
  const library = await open(t);
  const [o, a] = ['1790000000050', '1790000000051'];
  for (const [gid, name] of [[o, 'One'], [a, 'Two']]) {
    await library.metaPut({ galleryId: gid, title: title(name), numPages: 1 });
    await library.pagePut(gid, 1, png(1));
  }
  await library.files.flush();
  const inside = path.join(dirOf(library, a), 'images');
  const holder = spawn(process.execPath, ['-e', 'process.stdout.write("in"); setTimeout(() => {}, 60000)'], { cwd: inside, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => holder.kill());
  await new Promise((resolve) => holder.stdout.once('data', resolve));   // running, in the folder

  await library.seriesCommand('write', o, [{ id: o, title: 'One', number: 1 }, { id: a, title: 'Two', number: 2 }], { seriesTitle: title('The Series') });
  await library.files.place(o);
  await library.files.place(a);
  assert.equal(fileOf(library, a).path, 'Two', 'stays where it is while in use');
  assert.ok(fs.existsSync(path.join(inside, '0001.png')), 'untouched');
  assert.ok(library.files._regroupRetries.has(a), 'tried again later, on a timer of its own');
  library.files.schedule(a);   // a change to the gallery puts its settle off: not its next try
  assert.ok(library.files._regroupRetries.has(a), 'still tried again in a little while');

  holder.kill();
  await new Promise((resolve) => holder.once('exit', resolve));
  // Windows lets go of the folder a moment after the process ends; each try is another settle.
  for (let i = 0; i < 30 && fileOf(library, a).path === 'Two'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await library.files.flush();
  }
  assert.equal(fileOf(library, a).path, 'The Series/The Series Ch. 002', 'moved once left');
  assert.deepEqual(pagesIn(library, a), ['0001.png']);
  await whole(library);
});

test('a page stored while its gallery is being settled is settled next', async (t) => {
  const library = await open(t);
  const gid = '1790000000040';
  await library.metaPut({ galleryId: gid, title: title('Busy'), numPages: 2 });
  await library.pagePut(gid, 1, png(1));
  const placing = library.files.place(gid);
  await library.pagePut(gid, 2, png(2));   // lands while the first settle runs
  await placing;
  await library.files.flush();
  await library.files.place(gid);
  assert.deepEqual(pagesIn(library, gid), ['0001.png', '0002.png']);
  await whole(library);
});

// An archive gallery as an earlier version saved it: the scan adds it under the id it carries.
async function archived(library, gid, pages) {
  const rel = 'Old/Old Ch. 001.cbz';
  fs.mkdirSync(path.join(library.libraryDir, 'Old'), { recursive: true });
  await writeZip(path.join(library.libraryDir, rel), [
    ...pages.map(n => ({ name: `${String(n).padStart(4, '0')}.png`, data: pngBytes(n) })),
    { name: 'shiori.json', data: Buffer.from(JSON.stringify({ format: 'shiori-gallery', version: 1, id: gid,
      meta: { galleryId: gid, title: title('Old'), tags: [], numPages: pages.length },
      pages: pages.map(n => ({ n, file: `${String(n).padStart(4, '0')}.png`, key: `local://${gid}/${n}.png` })) })) },
  ]);
  assert.deepEqual((await library.rescan()).added, [gid]);
  assert.deepEqual([fileOf(library, gid).path, fileOf(library, gid).format], [rel, 'cbz']);
  return path.join(library.libraryDir, rel);
}

test('a gallery kept in an archive is read in place, and unpacked into a folder once its pages change', async (t) => {
  const removed = [];
  const library = await open(t, { remove: async (p) => { removed.push(p); fs.rmSync(p, { force: true }); } });
  const gid = '1790000000050';
  const archive = await archived(library, gid, [1, 2]);
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 2)), [...pngBytes(2)], 'read from the archive');

  await library.mutateGallery(gid, { futureField: 'kept' }, { touch: false });
  await library.files.flush();
  assert.equal(fileOf(library, gid).format, 'cbz', 'a metadata change leaves the archive as it is');

  await library.pagePut(gid, 3, png(3));
  await library.files.flush();
  const row = fileOf(library, gid);
  assert.deepEqual([row.path, row.format, row.pending], ['Old/Old Ch. 001', 'folder', 0]);
  assert.deepEqual(tree(dirOf(library, gid)), ['image_records.json', 'images/0001.png', 'images/0002.png', 'images/0003.png', 'metadata.json']);
  assert.deepEqual(removed, [archive], 'the archive is deleted');
  for (const n of [1, 2, 3]) assert.deepEqual(await bytesOf(await library.getPageBlob(gid, n)), [...pngBytes(n)]);
  assert.equal(json(library, gid, 'metadata.json').futureField, 'kept');
  await whole(library);
});

test('a page removed from an archive gallery unpacks it without that page', async (t) => {
  const library = await open(t);
  const gid = '1790000000051';
  const archive = await archived(library, gid, [1, 2, 3]);
  await library.deleteStaleGalleryImages(gid, [`local://${gid}/1.png`, `local://${gid}/3.png`]);
  await library.files.flush();
  assert.equal(fileOf(library, gid).format, 'folder');
  assert.deepEqual(pagesIn(library, gid), ['0001.png', '0003.png']);
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 3)), [...pngBytes(3)]);
  await until(() => !fs.existsSync(archive), 'the archive goes: the page left out is one its shiori.json lists');
  await whole(library);
});

test('a gallery whose folder is gone reads as missing, waits, and reads again when it is back', async (t) => {
  const where = folders();
  const library = await open(t, {}, where);
  const gid = '1790000000060';
  await library.metaPut({ galleryId: gid, title: title('Away'), numPages: 2 });
  await library.pagePut(gid, 1, png(1));
  await library.files.flush();
  const dir = dirOf(library, gid);
  const away = path.join(where.dir, 'away');
  fs.renameSync(dir, away);

  assert.equal(await library.getPageBlob(gid, 1), null, 'its missing page shows as a placeholder');
  assert.equal((await library.getGallery(gid)).missing, true, 'marked missing once read');
  await library.pagePut(gid, 2, png(2));
  await library.files.flush();
  assert.equal(fs.existsSync(dir), false, 'no new folder is started in its old place');
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 2)), [...pngBytes(2)], 'the new page reads from staging');

  fs.renameSync(away, dir);
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 1)), [...pngBytes(1)]);
  assert.equal((await library.getGallery(gid)).missing, undefined, 'readable again');
  await library.files.place(gid);
  assert.deepEqual(pagesIn(library, gid), ['0001.png', '0002.png'], 'what waited is settled');
  await whole(library);
});

test('large page delivery can send the file buffer directly and keeps the same message and picture selection', async t => {
  const library = await open(t);
  const gid = '1790000000070', at = { galleryId: gid, pageNum: 1 };
  const data = Buffer.alloc(300000, 81);
  data.set(pngBytes(10));
  await library.metaPut({ galleryId: gid, title: title('Page delivery'), numPages: 1 });
  await library.pagePut(gid, 1, new Blob([data], { type: 'image/png' }));
  async function check(fields, picture) {
    const normal = await library.pageGet(gid, 1, undefined, fields);
    const reads = [];
    const result = await library.pageGet(gid, 1, undefined, fields, (bytes, type) => {
      reads.push(bytes);
      return wire.pageBytes(bytes, type);
    });
    const parts = await wire.encodePage({ id: 3, ok: true, result });
    const together = Buffer.concat(parts);
    assert.deepEqual(together, Buffer.from(await wire.encode({ id: 3, ok: true, result: normal })));
    if (picture) {
      assert.equal(reads.length, 1);
      assert.equal(parts[1], reads[0], 'the attachment is the original view');
      assert.equal(wire.decode(together).result[picture].size, data.length);
    } else assert.equal(parts.length, 1, 'small or mixed replies stay together');
  }
  await check(['blob'], 'blob');
  await library.files.flush();
  await library.putPageStudy(at, { bg: new Blob([data], { type: 'image/png' }), page: { w: 10, h: 10 },
    bubbles: [{ box: [0, 0, 1, 1], text: png(8) }] });
  await check(['blob'], 'blob');
  await check(['studyBg'], 'studyBg');
  await check([]);
  await check(['texts']);
  await check(undefined);
});

test('translations, study layers and masks are written under their layout names, and go with the folder', async (t) => {
  const removed = [];
  const library = await open(t, { remove: async (p) => {
    await new Promise(r => setTimeout(r, 30));   // deleting a folder takes a moment; anything deleted meanwhile is gone
    removed.push([p, derived(p)]);
    fs.rmSync(p, { recursive: true, force: true });
  } });
  const gid = '1790000000070';
  await library.metaPut({ galleryId: gid, title: title('Translated'), numPages: 2 });
  for (const n of [1, 2]) await library.pagePut(gid, n, png(n));
  await library.files.flush();
  const at = { galleryId: gid, pageNum: 1 };
  const dir = dirOf(library, gid);

  await library.putTranslatedPage(at, png(9), { job: 'j1', lines: [], read: [], regions: [], masks: { raw: webp(4), text: webp(5) } });
  await library.putPageStudy(at, { bg: webp(7), page: { w: 10, h: 10 }, bubbles: [{ box: [0, 0, 1, 1], text: png(8) }] });
  const rec = JSON.parse(library._pageRow(gid, 1).record);
  assert.deepEqual([rec.translated.$own, rec.studyBg.$own, rec.bubbles[0].text.$own, rec.pipeline.masks.raw.$own],
    ['translated/0001.png', 'study/bg/0001.webp', 'study/text/0001-0.png', 'pipeline/0001-raw.webp']);
  assert.deepEqual(derived(dir),
    ['pipeline/0001-raw.webp', 'pipeline/0001-text.webp', 'study/bg/0001.webp', 'study/text/0001-0.png', 'translated/0001.png'], 'nothing temporary left');
  assert.ok(!fs.existsSync(path.join(library.cacheDir, gid)), 'nothing of it in this computer’s cache');
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 1, 'translated')), [...pngBytes(9)]);
  const hints = await library.pageGet(gid, 1, undefined, []);
  assert.deepEqual([hints.blob, hints.translated, hints.studyBg, hints.bubbles[0].text], [true, true, true, true]);
  assert.deepEqual(hints.pipeline.masks, { raw: true, text: true });
  const lettering = await library.pageGet(gid, 1, undefined, ['texts']);
  assert.deepEqual(await bytesOf(lettering.bubbles[0].text), [...pngBytes(8)]);
  assert.deepEqual(lettering.bubbles[0].box, [0, 0, 1, 1]);
  assert.deepEqual(lettering.pipeline.masks, { raw: true, text: true });
  assert.equal(lettering.studyBg, true);
  assert.deepEqual(await bytesOf((await library.pageGet(gid, 1)).pipeline.masks.raw), await bytesOf(webp(4)));
  assert.deepEqual(await bytesOf((await library.pageGet(gid, 1)).studyBg), await bytesOf(webp(7)));
  await library.files.flush();
  assert.deepEqual(tree(dir), await exportNames(library, gid), 'the folder is its export, unzipped');
  await whole(library);

  // Translated again: its new picture under a name of its own, never over the one its folder's
  // published generation names (principle 3); that one, the study layers and the masks go once the
  // change is published.
  await library.putTranslatedPage(at, png(10), null);
  const again = JSON.parse(library._pageRow(gid, 1).record).translated.$own;
  assert.match(again, /^translated\/0001-[0-9a-f]{10}\.png$/);
  assert.ok(fs.existsSync(path.join(dir, 'translated', '0001.png')), 'the old one kept until then');
  await library.files.flush();
  assert.deepEqual(derived(dir), [again]);
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 1, 'translated')), [...pngBytes(10)]);
  await library.clearGalleryTranslations(gid);
  await library.files.flush();
  assert.deepEqual(derived(dir), []);

  // A deletion takes each file the gallery recorded writing by name (principle 4) — the translation not
  // published yet among them — then the folder, left with no file, whole.
  await library.putTranslatedPage(at, png(11), null);
  await library.deleteGallery(gid);
  await library.files.applyDeletions();   // after the one its deletion set going (one at a time): its folder's removal awaited
  assert.deepEqual(removed, [[dir, []]], 'the folder goes once its translation has, by name');
  assert.equal(fs.existsSync(dir), false);
});

test('a translation written before its gallery settles gives the gallery its folder', async (t) => {
  const library = await open(t);
  const gid = '1790000000071';
  await library.metaPut({ galleryId: gid, title: title('Early'), numPages: 2 });
  for (const n of [1, 2]) await library.pagePut(gid, n, png(n));
  assert.equal(fileOf(library, gid), undefined, 'not settled yet');
  await library.putTranslatedPage({ galleryId: gid, pageNum: 2 }, png(9), null);
  assert.equal(fileOf(library, gid).path, 'Early', 'its folder, named as a settle would');
  await library.files.flush();
  assert.deepEqual(tree(dirOf(library, gid)), ['image_records.json', 'images/0001.png', 'images/0002.png', 'metadata.json', 'translated/0002.png']);
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 2, 'translated')), [...pngBytes(9)]);
  await whole(library);
});

test('a translation of a gallery kept in an archive unpacks it first', async (t) => {
  const library = await open(t);
  const gid = '1790000000072';
  await archived(library, gid, [1, 2]);
  await library.putTranslatedPage({ galleryId: gid, pageNum: 1 }, png(9), null);
  assert.equal(fileOf(library, gid).format, 'folder');
  assert.deepEqual(tree(dirOf(library, gid)).filter(n => !n.endsWith('.json')), ['images/0001.png', 'images/0002.png', 'translated/0001.png']);
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 1, 'translated')), [...pngBytes(9)]);
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 2)), [...pngBytes(2)]);
  await whole(library);
});

test('a cover that is the first page is no copy; one of its own is kept in covers/', async (t) => {
  const library = await open(t);
  const gid = '1790000000080';
  await library.metaPut({ galleryId: gid, title: title('Covers'), numPages: 2 });
  for (const n of [1, 2]) await library.pagePut(gid, n, png(n));
  await library.files.flush();
  await library.coverPut(gid, png(1), { role: 'gallery' });   // the first page, handed over again
  assert.deepEqual(library._coverGet(gid).cover, { $page: 1, size: png(1).size, type: 'image/png' });
  await library.files.flush();
  assert.ok(!fs.existsSync(path.join(dirOf(library, gid), 'covers')), 'no copy');

  await library.coverPut(gid, webp(3, 3), { role: 'gallery' });
  await library.files.flush();
  assert.deepEqual(library._coverGet(gid).cover.$own, 'covers/gallery.webp');
  assert.deepEqual(tree(dirOf(library, gid)).filter(n => n.startsWith('covers/')), ['covers/gallery.webp', 'covers/manifest.json']);
  assert.deepEqual(await bytesOf(await library.coverGet(gid)), await bytesOf(webp(3, 3)));
  assert.deepEqual(tree(dirOf(library, gid)), await exportNames(library, gid), 'the folder is its export, unzipped');
  await whole(library);
});

test('the library folder carries its own id, made once', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-id-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = libraryId(dir);
  assert.match(id, /^[0-9a-f]{16}$/);
  assert.equal(libraryId(dir), id, 'the same id every time');
  const moved = path.join(dir, '..', `${path.basename(dir)}-moved`);
  fs.renameSync(dir, moved);
  t.after(() => fs.rmSync(moved, { recursive: true, force: true }));
  assert.equal(libraryId(moved), id, 'wherever the folder goes');
  fs.writeFileSync(path.join(moved, '.shiori', 'library.json'), '{ broken');
  assert.throws(() => libraryId(moved), 'an unreadable file is an error, not a new library');
  fs.writeFileSync(path.join(moved, '.shiori', 'library.json'), JSON.stringify({ id: '../x' }));
  assert.throws(() => libraryId(moved));
});

test('a zip another program wrote, with deflated entries, is read', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-zip-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'other.zip');
  await writeZip(file, [{ name: 'a.txt', data: Buffer.from('stored') }]);
  // Rewrite the one entry deflated, as most zip tools write text.
  const data = Buffer.from('hello hello hello hello');
  const packed = zlib.deflateRawSync(data);
  const name = Buffer.from('b.txt');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(zlib.crc32(data), 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(zlib.crc32(data), 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
  const body = Buffer.concat([local, name, packed]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(body.length, 16);
  fs.writeFileSync(path.join(dir, 'deflated.zip'), Buffer.concat([body, central, name, end]));
  const entries = await readDirectory(path.join(dir, 'deflated.zip'));
  assert.equal(String(await readEntry(path.join(dir, 'deflated.zip'), entries.get('b.txt'))), 'hello hello hello hello');
  assert.equal(String(await readEntry(file, (await readDirectory(file)).get('a.txt'))), 'stored');
});

// S31's close-out: a series' first chapter regrouped (its folder renamed into the series' folder) while a publication
// of it was under way made its folder again at the old name, holding that publication — a manifest a generation past
// the one at the gallery's place, which then read as an older copy of it: the gallery's waiting series dropped. A
// publication whose gallery's folder is moved away after its place was held fails now, making nothing there.
test('a publication whose gallery folder is moved away after its place was held fails, making nothing at the old name', async (t) => {
  const { reserveIn, publishIn } = await import('../server/folder-store.js');
  const faults = await import('./fs-faults.mjs');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-files-'));
  t.after(() => { faults.reset(); fs.rmSync(base, { recursive: true, force: true }); });
  const gid = '1790000000099', dir = path.join(base, 'One'), to = path.join(base, 'Saga', 'Saga Ch. 001');
  const place = reserveIn(dir, gid, '0123456789abcdef', JSON.stringify({ galleryId: gid, title: title('One') }));
  fs.mkdirSync(path.dirname(to));
  let moved = false;
  faults.failNext((c) => { if (!moved && c.op === 'mkdir') { fs.renameSync(dir, to); moved = true; } return false; }, 'EIO', { times: Infinity });
  const { descriptions, ...m } = place.manifest;
  await assert.rejects(publishIn(place, { ...m, generation: m.generation + 1 }, { 'metadata.json': JSON.stringify({ galleryId: gid, title: title('One two') }) }));
  assert.ok(moved, 'moved as the publication wrote');
  assert.equal(fs.existsSync(dir), false, 'nothing made at the old name');
  assert.equal(JSON.parse(fs.readFileSync(path.join(to, '.shiori', 'gallery.json'), 'utf8')).generation, m.generation, 'the gallery\'s own publication as it was');
});

// S32's verification: the "EPERM … staging" the fault sweeps and the model met under load (S31's and S32's
// close-outs) was the app's own race, not Windows': a gallery's folder in staging, empty, removed as its settle
// or publication ended (_unstage) while a picture was on its way into it. A write finding the folder gone made
// it again; one finding its removal under way failed — on Windows a file opened in a folder being removed
// answers EPERM, not "not found". A folder in staging isn't removed while a picture is on its way into it, and
// a picture arriving while one is being removed waits for that.
test('a gallery\'s folder in staging is not removed while a picture is on its way into it', async (t) => {
  const faults = await import('./fs-faults.mjs');
  const library = await open(t);
  t.after(() => faults.reset());
  await library.metaPut({ galleryId: 'g1', title: title('One') });
  const dir = stagedAt(library, 'g1'), at = dir.split(path.sep).join('/');
  const calls = [];
  faults.failNext((c) => { if (c.path === at) calls.push(c.op); return false; }, 'EIO', { times: Infinity });
  // The folder made for the picture, its file not written yet: the gallery's staging is cleared just then.
  const mkdir = library._mkdir.bind(library);
  let cleared = false;
  library._mkdir = async (d) => { await mkdir(d); if (d === dir && !cleared) { cleared = true; await library.files._unstage('g1'); } };
  await library.pagePut('g1', 1, png(1));
  assert.ok(cleared, 'cleared as the picture arrived');
  assert.deepEqual(calls.filter(op => op === 'rmdir'), [], 'its folder in staging was not removed under the picture');
  assert.equal(calls.filter(op => op === 'mkdir').length, 1, 'nor made a second time');
  assert.equal(staged(library, 'g1'), 1, 'the picture is staged');
});

test('a picture arriving as its gallery\'s folder in staging is being removed waits for the removal', async (t) => {
  const faults = await import('./fs-faults.mjs');
  const library = await open(t);
  t.after(() => faults.reset());
  await library.metaPut({ galleryId: 'g1', title: title('One') });
  const dir = stagedAt(library, 'g1'), at = dir.split(path.sep).join('/');
  fs.mkdirSync(dir, { recursive: true });   // left empty, as by a page placed before
  library._dirs.add(dir);
  // As the folder's removal is asked for, a picture arrives: was the folder still there as its folders began to
  // be made for it (a folder below a library folder is made a level at a time)?
  let arrived = false, write = null, there = null;
  faults.failNext((c) => {
    if (c.op === 'rmdir' && c.path === at && !arrived) { arrived = true; write = library._writeStaged(library._stagedName('g1', '2-0123456789.png'), pngBytes(2), 'pages'); }
    else if (c.op === 'mkdir' && arrived && there == null) there = fs.existsSync(dir);
    return false;
  }, 'EIO', { times: Infinity });
  await library.files._unstage('g1');
  assert.ok(write, 'a picture arrived as the folder was removed');
  await write;
  assert.equal(there, false, 'the folder was made again only once its removal had ended');
  assert.deepEqual(fs.readdirSync(dir), ['2-0123456789.png'], 'and the picture is in it');
});

// The verification after S33: a gallery deleted and made again at once under its id (an export imported again, a
// download asked again) lost everything it held — its pages too — and was listed as changed in two places; the
// app's library tests run against the desktop (npm run test:desktop) failed on it in half their runs. A
// publication begun for the deleted gallery went on for the new one: it published the new gallery into the deleted
// one's folder and kept that publication's token as the new one's, by which the new gallery's own folder read as an
// older copy put back (S31's gate), and what the library held of it was dropped. What is under way for the deleted
// gallery acts on nothing of the one made again (S34: files.js life), which is given its folder at once — by its
// settle, or by a picture of its own (how an import's pages arrive) — never waiting for that work (review 11 A4: on a
// drive that stops answering, for ever).
for (const [how, give] of [['its settle', (library, gid) => library.files.place(gid)], ['a picture of its own', (library, gid) => library.files.home(gid)]]) {
  test(`a gallery made again under the id of one just deleted is given its folder, by ${how}, at once, and keeps what it holds`, async (t) => {
    const { tokenOf } = await import('../../app/js/storage/gallery-manifest.js');
    const library = await open(t);
    const gid = '1790000000001';
    await library.metaPut({ galleryId: gid, title: title('First') });
    await library.pagePut(gid, 1, png(1));
    await library.files.flush();
    const old = dirOf(library, gid);
    await library.metaPut({ galleryId: gid, title: title('First, renamed') });
    // Its publication held as it opens its folder: the gallery is deleted and made again meanwhile.
    const opens = library.store.open;
    let reached, release;
    const under = new Promise((resolve) => { reached = resolve; }), go = new Promise((resolve) => { release = resolve; });
    library.store.open = async (...args) => { library.store.open = opens; reached(); await go; return opens(...args); };
    const published = library.files.describe(gid);
    await under;
    await library.deleteGallery(gid);
    await library.metaPut({ galleryId: gid, title: title('Second') });
    await library.pagePut(gid, 1, png(2));
    const given = give(library, gid);
    const first = await Promise.race([given.then(() => 'given'), new Promise((resolve) => setTimeout(() => resolve('waited'), 2000))]);
    assert.equal(first, 'given', 'given its folder while the deleted one\'s publication is still under way');
    assert.ok(fileOf(library, gid), 'its folder');
    release();
    assert.deepEqual(await published, { ok: false }, 'which finds its gallery gone, and publishes nothing');
    await library.files.flush();
    await library.files.applyDeletions();
    assert.equal(fs.existsSync(old), false, 'the deleted one\'s folder is gone');
    assert.equal(library.files._stamp(gid), tokenOf(manifestOf(library, gid)), 'the token the new one keeps is its own folder\'s');
    // Its next change is published — not dropped for a folder taken for an older copy.
    await library.metaPut({ galleryId: gid, title: title('Second, renamed') });
    await library.files.flush();
    assert.equal((await library.metaGet(gid)).title.english, 'Second, renamed');
    assert.equal(json(library, gid, 'metadata.json').title.english, 'Second, renamed', 'in its folder too');
    assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 1)), [...pngBytes(2)], 'its page is its own');
    assert.deepEqual((await library.foldersList())[0].attention, [], 'nothing reported');
  });
}
