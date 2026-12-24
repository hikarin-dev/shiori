// version-folders.test.mjs — the folders of a series' versions on the desktop (series-members.js versionFolders): none
// while a series has one version; from its second on, each version's chapters in a folder of its own in the series'
// folder ("The Series/English/Ch. 001"), the ones it had moved there (renamed, never written again) once the command
// that made it is published. A check finds nothing to do there, a library that never saw the folder reads the series
// back from it, a version's folder goes once empty while its series.json names it, what is the person's stays, and a
// name something else has is let be.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { scanLibrary } = await import('../server/scan.js');
const { content } = await import('../server/shared.js');
const { checkInvariants } = await import('../../app/js/library-check.js');

const png = (n) => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, n])], { type: 'image/png' });
const title = (english) => ({ english, japanese: '', pretty: '' });
const id = (n) => `17900000008${String(n).padStart(2, '0')}`;
const [E1, E2, S1, S2, F1, LONE] = [1, 2, 3, 4, 5, 6].map(id);
const at = (library, gid) => library._s('SELECT path FROM files WHERE gid = ?').get(gid)?.path;
const paths = (library, ...ids) => ids.map((g) => at(library, g));
const until = async (ok, what) => { for (let i = 0; i < 100; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`timed out: ${what}`); };
// Settled, published, and what that set going settled too.
const flush = async (library) => { for (let i = 0; i < 3; i++) await library.files.flush(); };

const opened = [];
async function open(t, where = null) {
  const dir = where?.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-versions-'));
  const library = await new Library({ dataDir: path.join(dir, where?.data ?? 'data'), libraryDir: path.join(dir, 'library'), placeDelay: 60_000, describeDelay: 600_000 }).open();
  if (!where) t.after(() => { for (const l of opened.splice(0)) l.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  opened.push(library);
  return Object.assign(library, { dir });
}
async function made(library, gid, name, tags = []) {
  await library.metaPut({ galleryId: gid, title: title(name), numPages: 1, tags });
  await library.pagePut(gid, 1, png(Number(gid.slice(-2))));
}
const english = [{ type: 'language', name: 'english', url: '' }];
async function series(library, tags = english) {
  for (const [gid, name] of [[E1, 'One'], [E2, 'Two']]) await made(library, gid, name, tags);
  await library.seriesCommand('write', E1, [{ id: E1, title: 'One', number: 1 }, { id: E2, title: 'Two', number: 2 }], { seriesTitle: title('The Series'), seriesTags: tags });
  await flush(library);
}
async function spanish(library, gid, name) {
  await made(library, gid, name);
  await library.seriesCommand('attach', E1, gid, { version: 'Spanish' });
  await flush(library);
}
const identity = (file) => { const s = fs.statSync(file); return [s.ino, s.mtimeMs, s.birthtimeMs]; };
const whole = async (library) => assert.deepEqual(checkInvariants(await library.integritySnapshot()).violations.filter((v) => v.severity === 'error'), []);

test('one version: the series\' folder holds its chapters; a second one made: a folder each, nothing written again, nothing for a check to do', async (t) => {
  const library = await open(t);
  await series(library);
  assert.deepEqual(paths(library, E1, E2), ['The Series/The Series Ch. 001', 'The Series/The Series Ch. 002']);
  assert.equal((await library.metaGet(E1)).versionFolders ?? null, null);
  await library.seriesCommand('versions', E1, { add: [{ version: 'Spanish' }] });
  await flush(library);
  assert.deepEqual(paths(library, E1, E2), ['The Series/The Series Ch. 001', 'The Series/The Series Ch. 002'], 'an empty version moves nothing');

  const page = path.join(library.libraryDir, ...at(library, E2).split('/'), 'images', '0001.png'), was = identity(page);
  await spanish(library, S1, 'Uno');
  assert.deepEqual(paths(library, E1, E2, S1), ['The Series/English/Ch. 001', 'The Series/English/Ch. 002', 'The Series/Spanish/Ch. 001'], 'numbered in its own version');
  assert.deepEqual(identity(path.join(library.libraryDir, 'The Series', 'English', 'Ch. 002', 'images', '0001.png')), was, 'moved, not written again');
  await spanish(library, S2, 'Dos');
  assert.equal(at(library, S2), 'The Series/Spanish/Ch. 002');
  assert.deepEqual(fs.readdirSync(path.join(library.libraryDir, 'The Series')).sort(), ['English', 'Spanish', 'series.json']);

  const text = fs.readFileSync(path.join(library.libraryDir, 'The Series', 'series.json'), 'utf8'), said = content.seriesOf(text);
  assert.deepEqual([said.version, said.chapters.map((c) => c.folder)], [2, ['English/Ch. 001', 'English/Ch. 002', 'Spanish/Ch. 001', 'Spanish/Ch. 002']]);
  // Renamed by the person: a name, never the folder's.
  await library.seriesCommand('versions', E1, { rename: { of: { version: 'Spanish' }, name: 'Castellano' } });
  await flush(library);
  assert.equal(at(library, S1), 'The Series/Spanish/Ch. 001');
  const check = await scanLibrary(library);
  assert.deepEqual([check.moved, check.missing, check.found, check.added, check.updated, check.removed, check.problems], [[], [], [], [], [], 0, []]);
  await flush(library);
  assert.deepEqual(paths(library, E1, E2, S1, S2), ['The Series/English/Ch. 001', 'The Series/English/Ch. 002', 'The Series/Spanish/Ch. 001', 'The Series/Spanish/Ch. 002']);
  await whole(library);

  // Opened again, and by a library that never saw the folder: the series whole, its next chapter where it belongs.
  library.close();
  const again = await open(t, { dir: library.dir, data: 'data' });
  await flush(again);
  assert.equal(at(again, E2), 'The Series/English/Ch. 002');
  again.close();
  fs.rmSync(path.join(library.dir, 'data'), { recursive: true, force: true });
  const fresh = await open(t, { dir: library.dir, data: 'data2' });
  await scanLibrary(fresh);
  const list = await fresh.seriesResolve(S1);
  assert.deepEqual(list.chapters.map((c) => [c.id, c.version ?? '']), [[E1, ''], [E2, ''], [S1, 'Spanish'], [S2, 'Spanish']]);
  await made(fresh, F1, 'Un');
  await fresh.seriesCommand('attach', E1, F1, { language: 'fr', groups: ['Est'] });
  await flush(fresh);
  assert.deepEqual(paths(fresh, E1, F1, S1), ['The Series/English/Ch. 001', 'The Series/French - Est/Ch. 001', 'The Series/Spanish/Ch. 001'], 'a chapter that says no language stays in its version\'s folder');
  await whole(fresh);
});

test('a single work joined by its version in another language: a folder each, the work in its own, its pages moved and not written again', async (t) => {
  const library = await open(t);
  await made(library, LONE, 'The Work', [{ type: 'language', name: 'japanese', url: '' }]);
  await flush(library);
  const was = identity(path.join(library.libraryDir, ...at(library, LONE).split('/'), 'images', '0001.png'));
  await library.metaPut({ galleryId: E1, title: title('The Work (English)'), numPages: 21, tags: english });
  await library.seriesCommand('attach', LONE, [{ id: E1, title: 'The Work (English)', language: 'en' }]);
  await flush(library);
  assert.deepEqual((await library.seriesResolve(LONE)).chapters.map((c) => [c.id, c.language]), [[LONE, 'ja'], [E1, 'en']]);
  const [work, version] = paths(library, LONE, E1);
  assert.match(work, /^[^/]+\/Japanese\/[^/]+$/);
  if (version) assert.match(version, /^[^/]+\/English\/[^/]+$/);
  assert.deepEqual(identity(path.join(library.libraryDir, ...work.split('/'), 'images', '0001.png')), was);
  await library.pagePut(E1, 1, png(9));
  await flush(library);
  assert.match(at(library, E1), /^[^/]+\/English\/[^/]+$/);
  const check = await scanLibrary(library);
  assert.deepEqual([check.moved, check.missing, check.found, check.added, check.updated, check.removed, check.problems], [[], [], [], [], [], 0, []]);
  await whole(library);
});

test('no language said: "1"; a chapter out of its series is on its own; its versions\' folders go with their last chapter, the series\' with its last', async (t) => {
  const library = await open(t);
  await series(library, []);
  await spanish(library, S1, 'Uno');
  assert.deepEqual(paths(library, E1, E2, S1), ['The Series/1/Ch. 001', 'The Series/1/Ch. 002', 'The Series/Spanish/Ch. 001']);
  await library.seriesCommand('remove', E1, S1);
  await flush(library);
  assert.equal(at(library, S1), 'Uno');
  assert.deepEqual(fs.readdirSync(path.join(library.libraryDir, 'The Series')).sort(), ['1', 'series.json'], 'the emptied version\'s folder gone');
  assert.equal(at(library, E2), 'The Series/1/Ch. 002', 'the others stay where they are');
  // Its first chapter gone, the next heads the series: the folders are its too. Below two, the last is on its own.
  await spanish(library, S2, 'Dos');
  await library.deleteGallery(E1);
  await flush(library);
  assert.deepEqual([(await library.metaGet(E2)).versionFolders, at(library, E2), at(library, S2)], [{ '["",[]]': '1', 'own:Spanish': 'Spanish' }, 'The Series/1/Ch. 002', 'The Series/Spanish/Ch. 001']);
  await library.deleteGallery(S2);
  await flush(library);
  assert.equal(at(library, E2), 'Two');
  await until(() => !fs.existsSync(path.join(library.libraryDir, 'The Series')), 'the series\' folder gone');
  assert.equal((await library.metaGet(E2)).versionFolders ?? null, null);
  await whole(library);
});

test('what is the person\'s in a version\'s folder stays, and a folder of theirs with its name is used, never emptied', async (t) => {
  const library = await open(t);
  await series(library);
  const theirs = path.join(library.libraryDir, 'The Series', 'Spanish');
  fs.mkdirSync(theirs);
  fs.writeFileSync(path.join(theirs, 'notes.txt'), 'mine');
  await spanish(library, S1, 'Uno');
  assert.equal(at(library, S1), 'The Series/Spanish/Ch. 001');
  for (const gid of [S1, E1, E2]) await library.deleteGallery(gid);
  await flush(library);
  await until(() => !fs.existsSync(path.join(library.libraryDir, 'The Series', 'English')), 'Shiori\'s gone');
  assert.deepEqual(fs.readdirSync(theirs), ['notes.txt']);
});

test('a version\'s name something no chapter goes into has (a gallery\'s own folder, a file): its chapters stay in the series\' folder', async (t) => {
  const library = await open(t);
  await series(library);
  const inSeries = (name) => path.join(library.libraryDir, 'The Series', name);
  await made(library, LONE, 'Spanish');
  await flush(library);
  fs.cpSync(path.join(library.libraryDir, 'Spanish'), inSeries('Spanish'), { recursive: true });
  fs.writeFileSync(inSeries('English'), 'a file');
  await spanish(library, S1, 'Uno');
  assert.deepEqual(paths(library, E1, E2, S1), ['The Series/The Series Ch. 001', 'The Series/The Series Ch. 002', 'The Series/The Series Ch. 003']);
  // The names free again: everything goes where it belongs with the series' next publication.
  fs.rmSync(inSeries('Spanish'), { recursive: true });
  fs.rmSync(inSeries('English'));
  await library.seriesCommand('chapterTitle', E1, E2, 'Two, again');
  await flush(library);
  assert.deepEqual(paths(library, E1, E2, S1), ['The Series/English/Ch. 001', 'The Series/English/Ch. 002', 'The Series/Spanish/Ch. 001']);
  await whole(library);
});

test('a chapter placed by hand elsewhere stays there; one moved to another library folder goes into its version\'s folder there', async (t) => {
  const library = await open(t);
  await series(library);
  await spanish(library, S1, 'Uno');
  const other = path.join(library.dir, 'other');
  fs.mkdirSync(other);
  const root = await library.folderAdd(other);
  const to = root.id ?? root;
  for (const gid of [E1, E2, S1]) await library.files.moveTo(gid, to);
  await flush(library);
  assert.deepEqual(paths(library, E1, E2, S1).map((p) => p.replace(/^@[^/]+\//, '')), ['The Series/English/Ch. 001', 'The Series/English/Ch. 002', 'The Series/Spanish/Ch. 001']);
  await until(() => !fs.existsSync(path.join(library.libraryDir, 'The Series')), 'nothing left behind');
  await whole(library);
});
