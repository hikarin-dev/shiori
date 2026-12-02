// temporary.test.mjs — where the desktop keeps a temporary gallery (storage/temporary.js): its pages and its own
// pictures staged in the library's own staging under the data folder, nothing of it in any library folder, and no
// place or folder of its own — so a flush, a restart, a check, hiding or removing another folder and a change of the
// default leave it as it is. Kept, it is placed where new galleries go and settled there as any new gallery is: its
// pages renamed into its folder (no page written again on the same drive), then published. Deleted, nothing of it
// is left in staging. The library sweeps the expired ones by itself, a moment after it opens and then hourly.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { checkInvariants } = await import('../../app/js/library-check.js');

const png = (...bytes) => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...bytes])], { type: 'image/png' });
const title = (english) => ({ english, japanese: '', pretty: '' });
const bytesOf = async (blob) => (blob ? [...new Uint8Array(await blob.arrayBuffer())] : null);
async function until(fn, what) {
  for (const end = Date.now() + 3000; !await Promise.resolve().then(fn).catch(() => false);) {
    if (Date.now() > end) assert.fail(`timed out: ${what}`);
    await new Promise(r => setTimeout(r, 20));
  }
}

// A library in a temporary folder, a second folder beside it to add; `reopen()` closes it and opens it again.
async function open(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-temporary-'));
  const where = { dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'first'), placeDelay: 0, describeDelay: 600_000 };
  const ctx = { dir, where, other: path.join(dir, 'second'), library: await new Library(where).open() };
  ctx.reopen = async () => { ctx.library.close(); ctx.library = await new Library(where).open(); return ctx.library; };
  fs.mkdirSync(ctx.other);
  t.after(() => { try { ctx.library.close(); } catch {} fs.rmSync(dir, { recursive: true, force: true }); });
  return ctx;
}
// Every file under `dir` (relative paths, sorted).
const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
  .map(e => path.relative(dir, path.join(e.parentPath, e.name))).sort() : []);
const row = (library, table, gid) => library._s(`SELECT * FROM ${table} WHERE gid = ?`).get(gid);
// A temporary gallery with two pages and a cover of its own (a picture its folder would take: covers/).
async function temporary(library, name) {
  const gid = library.nextGalleryId();
  await library.galleryCreate(gid, { title: title(name) }, { temp: true });
  for (let n = 1; n <= 2; n++) await library.pagePut(gid, n, png(n, 7));
  await library.coverPut(gid, png(9, 9, 9));
  return gid;
}
// Where it is: its staged files, and that it has no place nor folder.
function stagedOnly(library, gid) {
  const files = library._pageRows(gid).map(r => JSON.parse(r.orig));
  assert.equal(files.length, 2);
  for (const orig of files) {
    assert.equal(orig.at, 's');
    assert.ok(orig.file.startsWith(`~data/${gid}/`), orig.file);
    assert.ok(fs.existsSync(path.join(library.dataDir, 'staging', orig.file.slice('~data/'.length))), orig.file);
  }
  const own = library._s('SELECT file FROM staged_own WHERE gid = ?').all(gid);
  assert.equal(own.length, 1, 'its cover of its own, staged');
  assert.ok(own[0].file.startsWith(`~data/${gid}/`), own[0].file);
  for (const table of ['places', 'files', 'stamps']) assert.equal(row(library, table, gid), undefined, table);
  assert.equal(library.files.rootFor(gid), null);
}
async function whole(library) {
  const errors = checkInvariants(await library.integritySnapshot()).violations.filter(v => v.severity === 'error');
  assert.deepEqual(errors.map(v => `${v.id} ${v.detail}`), []);
}
async function readable(library, gid) {
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 2)), [0x89, 0x50, 0x4e, 0x47, 2, 7]);
  assert.deepEqual(await bytesOf(await library.coverGet(gid)), [0x89, 0x50, 0x4e, 0x47, 9, 9, 9]);
  const entity = await library.getGallery(gid);
  assert.equal(entity.temp, true);
  assert.equal(entity.folder, null, 'in no library folder');
}

test('a temporary gallery\'s files are staged under the data folder alone, and nothing of it is in a library folder', async (t) => {
  const { library } = await open(t);
  await library.files.flush();
  const before = walk(library.libraryDir);
  const gid = await temporary(library, 'Browsed');
  await library.files.place(gid);
  await library.files.flush();
  stagedOnly(library, gid);
  await readable(library, gid);
  assert.deepEqual(walk(library.libraryDir), before, 'the library folder as it was');
  assert.equal(library.files.folderOf(gid), null);
  await whole(library);
});

test('a flush, a restart, a start\'s resume and a check leave it as it is', async (t) => {
  const ctx = await open(t);
  await ctx.library.files.flush();
  const before = walk(ctx.library.libraryDir);
  const gid = await temporary(ctx.library, 'Kept through a restart');
  await ctx.library.files.flush();
  const library = await ctx.reopen();
  library.files.resume();
  await library.folderScan(library.primaryId);
  await library.files.flush();
  stagedOnly(library, gid);
  await readable(library, gid);
  assert.deepEqual(walk(library.libraryDir), before);
});

test('hiding or removing another folder, and a change of the default, leave it alone', async (t) => {
  const { library, other } = await open(t);
  const gid = await temporary(library, 'Not in any folder');
  const { id } = await library.folderAdd(other);
  await library.folderSetDefault(id);
  await library.files.flush();
  stagedOnly(library, gid);
  await library.folderHide(library.primaryId);   // the first folder, no longer the default
  await readable(library, gid);
  await library.folderShow(library.primaryId);
  await library.folderSetDefault(library.primaryId);
  await library.folderHide(id);
  await readable(library, gid);
  await library.folderShow(id);
  await library.folderRemove(id);
  await library.folders.job(id)?.catch(() => {});
  stagedOnly(library, gid);
  await readable(library, gid);
  assert.deepEqual(walk(other).filter(f => !f.startsWith('.shiori')), [], 'nothing of it went to the folder removed');
});

test('kept, its pages are renamed into a folder of its own — none written again — and published there', async (t) => {
  const { library } = await open(t);
  const gid = await temporary(library, 'Kept');
  const staged = library._pageRows(gid).map(r => path.join(library.dataDir, 'staging', JSON.parse(r.orig).file.slice('~data/'.length)));
  const written = { ...library.writes.snapshot().by };
  assert.equal(await library.galleryKeep(gid), true);
  assert.equal(row(library, 'places', gid)?.root, library.primaryId, 'placed where new galleries go');
  await library.files.settle(gid);
  await library.files.flush();
  const folder = library.files.folderOf(gid);
  assert.ok(folder && folder.startsWith(library.libraryDir + path.sep));
  for (const r of library._pageRows(gid)) assert.equal(JSON.parse(r.orig).at, 'p', `page ${r.n} in its folder`);
  for (const file of staged) assert.equal(fs.existsSync(file), false, 'moved, not copied');
  assert.equal(library._s('SELECT count(*) AS c FROM staged_own WHERE gid = ?').get(gid).c, 0);
  const after = library.writes.snapshot().by;
  assert.equal(after.pages || 0, written.pages || 0, 'no page written again');
  assert.equal(after.pictures || 0, written.pictures || 0, 'nor its own picture');
  const manifest = fs.readFileSync(path.join(folder, '.shiori', 'gallery.json'), 'utf8');
  for (const r of library._pageRows(gid)) assert.ok(manifest.includes(JSON.parse(r.orig).entry), `the publication names page ${r.n}`);
  assert.deepEqual(await bytesOf(await library.getPageBlob(gid, 2)), [0x89, 0x50, 0x4e, 0x47, 2, 7]);
  const entity = await library.getGallery(gid);
  assert.equal(entity.temp, undefined);
  assert.equal(entity.folder, library.primaryId);
  assert.equal(await library.galleriesCount(), 1);
  await whole(library);
});

test('deleted, nothing of it is left in staging; a sweep deletes it the same way', async (t) => {
  const { library } = await open(t);
  const gid = await temporary(library, 'Deleted');
  await library.deleteGallery(gid);
  await until(() => !walk(path.join(library.dataDir, 'staging', gid)).length, 'its staged files deleted once it committed');
  for (const table of ['stats', 'meta', 'pages', 'staged_own', 'places']) assert.equal(row(library, table, gid), undefined, table);
  const swept = await temporary(library, 'Swept');
  library.openedInReader(swept);
  assert.deepEqual(await library.temporaryClear(), [], 'not while a reader shows it');
  library.leftReader(swept);
  assert.deepEqual(await library.temporaryClear(), [swept]);
  await until(() => !walk(path.join(library.dataDir, 'staging', swept)).length, 'its staged files deleted');
});

test('the library sweeps by itself: a moment after it opens, never holding the open up, then hourly; a sweep that fails is tried at the next; none once closed', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const HOUR = 3_600_000;
  const ctx = await open(t);
  // Expired: made long ago (their ids' time), never read.
  const expired = async (gid, name) => { await ctx.library.galleryCreate(gid, { title: title(name) }, { temp: true }); return gid; };
  const first = await expired('1700000000301', 'Swept as it opens');
  ctx.library.close();
  const library = ctx.library = await new Library({ ...ctx.where, sweepAfter: 20 }).open();
  assert.ok(library._statGet(first), 'not swept within the open');
  await until(() => !library._statGet(first), 'swept a moment after it opened');
  const later = await expired('1700000000302', 'Swept at the next hour');
  const settled = () => new Promise(r => setTimeout(r, 50));
  let failed = 0;
  library._temporaries = () => { failed++; throw new Error('no answer'); };
  try { t.mock.timers.tick(HOUR); await settled(); } finally { delete library._temporaries; }
  assert.equal(failed, 1, 'the hour\'s sweep ran');
  assert.ok(library._statGet(later), 'a failed sweep deletes nothing');
  t.mock.timers.tick(HOUR - 1);
  await settled();
  assert.ok(library._statGet(later), 'not before the hour');
  t.mock.timers.tick(1);
  await until(() => !library._statGet(later), 'swept at the next hour');
  let swept = 0;
  library.temporarySweep = async () => { swept++; return []; };
  library.close();
  t.mock.timers.tick(2 * HOUR);
  await settled();
  assert.equal(swept, 0, 'none once closed');
});
