// upgrade.test.mjs — Library upgrades in the desktop library: a library an earlier version left, brought to
// today's form gallery by gallery (library.js upgradePending, upgradeGallery): every page measured, every
// folder described by a manifest, no picture written, nothing moved in "Last updated"; stopped and gone on with; and
// a gallery picked up from a folder measured by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { GALLERY_FORMAT } = await import('../../app/js/gallery-model.js');
const { checkInvariants } = await import('../../app/js/library-check.js');
const { DESKTOP_FIXTURES, desktopLibrary } = await import('../../app/tests/fixtures/storage-fixtures.mjs');

const PICTURE = /\.(webp|png|jpe?g|gif|avif)$/i;
// Every picture under `dir` outside the app's own staging: path → its bytes' hash and when it was written.
function pictures(dir, out = {}, base = dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, e.name);
    if (e.isDirectory()) pictures(at, out, base);
    else if (PICTURE.test(e.name)) out[path.relative(base, at)] = [crypto.createHash('sha1').update(fs.readFileSync(at)).digest('hex'), fs.statSync(at).mtimeMs];
  }
  return out;
}
const until = async (ok, ms = 5000) => { for (const end = Date.now() + ms; !(await ok()); await new Promise(r => setTimeout(r, 20))) if (Date.now() > end) throw new Error('waited too long'); };
const errorsOf = async (library) => checkInvariants(await library.integritySnapshot()).violations.filter(v => v.severity === 'error').map(v => `${v.id} ${v.detail}`);
async function opened(t, name) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-upgrade-'));
  const { dataDir, libraryDir } = await desktopLibrary(name, base);
  const open = () => new Library({ dataDir, libraryDir, placeDelay: 0, measureAfter: 0 }).open();
  const lib = { now: await open(), async again() { this.now.close(); this.now = await open(); return this.now; } };
  t.after(() => { try { lib.now.close(); } catch {} fs.rmSync(base, { recursive: true, force: true }); });
  // Every gallery's folder settled first, so what the upgrade itself writes is what is compared.
  for (const r of lib.now._s('SELECT gid FROM files').all()) await lib.now.files.settle(r.gid);
  return { base, lib };
}
// As a gallery picked up from a folder by an earlier version was kept: no page size, a typical page of 0x0.
const unmeasure = (library) => {
  library._s('UPDATE pages SET w = NULL, h = NULL').run();
  for (const r of library._s('SELECT gid, record FROM stats').all()) {
    const stat = JSON.parse(r.record);
    if (stat.medianPage) library._s('UPDATE stats SET record = ? WHERE gid = ?').run(JSON.stringify({ ...stat, medianPage: { ...stat.medianPage, w: 0, h: 0 }, pageSizes: [] }), r.gid);
  }
};

for (const name of DESKTOP_FIXTURES) {
  test(`${name}: every gallery is brought to today's form, its pictures untouched`, async (t) => {
    const { base, lib } = await opened(t, name);
    let library = lib.now;
    unmeasure(library);
    const pending = await library.upgradePending();
    assert.ok(pending.length > 1, 'an earlier library has galleries to upgrade');
    const before = pictures(base), order = await library.galleryIdsSorted({ sort: 'latestAt' });
    const latest = library._s('SELECT gid, latest_at FROM stats ORDER BY gid').all();

    // Stopped after one, the app closed: the rest is what is left.
    assert.equal(await library.upgradeGallery(pending[0]), true);
    library = await lib.again();
    assert.deepEqual(await library.upgradePending(), pending.slice(1), 'it goes on from where it stopped');
    for (const gid of pending.slice(1)) assert.equal(await library.upgradeGallery(gid), true, `gallery ${gid}`);

    assert.deepEqual(await library.upgradePending(), [], 'nothing is left');
    for (const gid of pending) {
      assert.equal((await library.metaGet(gid)).format, GALLERY_FORMAT);
      const row = library.files._row(gid);
      if (library._pageCount(gid)) assert.ok(library._statGet(gid).medianPage.w > 0, `${gid} has a typical page`);
      if (row?.format === 'folder') {
        const at = library.files._abs(row.path), linked = path.basename(path.dirname(at)) === 'linked';   // (one over a person's own files: gallery-manifest.js areaOf)
        const manifest = linked ? path.join(at, 'gallery.json') : path.join(at, '.shiori', 'gallery.json');
        assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).version, 2, `${gid}'s folder is in today's format`);
      }
    }
    assert.deepEqual(pictures(base), before, 'no picture written, moved or removed');
    assert.deepEqual(library._s('SELECT gid, latest_at FROM stats ORDER BY gid').all(), latest, 'no gallery is newer');
    assert.deepEqual(await library.galleryIdsSorted({ sort: 'latestAt' }), order);
    assert.deepEqual(await errorsOf(library), []);

    // Asked again it writes nothing, and an open of the library finds nothing to do.
    const manifests = () => library._s('SELECT gid, stamp FROM stamps ORDER BY gid').all();
    const stamps = manifests();
    for (const gid of pending) assert.equal(await library.upgradeGallery(gid), true);
    assert.deepEqual(manifests(), stamps, 'run twice, it changes nothing');
    library = await lib.again();
    assert.deepEqual(await library.upgradePending(), []);
  });
}

test('before an upgrade every gallery\'s details are kept in the app\'s own folder, the last three times; it reads as a backup', async (t) => {
  const { lib } = await opened(t, DESKTOP_FIXTURES[0]);
  const library = lib.now, dir = path.join(library.dataDir, 'migration-backup');
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ['shiori-backup-2020-01-01-000000.shi', 'shiori-backup-2020-01-02-000000.shi', 'shiori-backup-2020-01-03-000000.shi', 'mine.txt']) fs.writeFileSync(path.join(dir, name), '[]');
  const file = await library.upgradeBackup();
  assert.deepEqual(fs.readdirSync(dir).sort(), ['mine.txt', 'shiori-backup-2020-01-02-000000.shi', 'shiori-backup-2020-01-03-000000.shi', path.basename(file)].sort());
  const kept = JSON.parse(fs.readFileSync(file, 'utf8')), ids = library._s('SELECT m.gid FROM meta m JOIN stats s ON s.gid = m.gid WHERE s.temp = 0').all().map(r => String(r.gid));
  assert.deepEqual(kept.map(m => String(m.galleryId)).sort(), ids.sort());
  assert.deepEqual(kept[0].title, (await library.metaGet(kept[0].galleryId)).title);
});

test('a page that can\'t be read now is left for another time; one that is no picture is asked once', async (t) => {
  const { lib } = await opened(t, DESKTOP_FIXTURES[0]);
  const library = lib.now;
  unmeasure(library);
  const row = library._s("SELECT p.gid, p.n, p.orig, f.path FROM pages p JOIN files f ON f.gid = p.gid WHERE f.format = 'folder' AND json_extract(p.orig, '$.at') = 'p' LIMIT 1").get();
  const file = path.join(library.files._abs(row.path), ...JSON.parse(row.orig).entry.split('/')), bytes = fs.readFileSync(file);
  fs.rmSync(file);
  assert.equal(await library.upgradeGallery(row.gid), false);
  assert.ok((await library.upgradePending()).includes(row.gid), 'still to do');
  fs.writeFileSync(file, Buffer.alloc(bytes.length, 7));
  assert.equal(await library.upgradeGallery(row.gid), true);
  assert.deepEqual({ ...library._s('SELECT w, h FROM pages WHERE gid = ? AND n = ?').get(row.gid, row.n) }, { w: 0, h: 0 });
  assert.ok(!(await library.upgradePending()).includes(row.gid));
});

test('a gallery made today needs nothing; one picked up from a folder is measured by itself', async (t) => {
  const { lib } = await opened(t, DESKTOP_FIXTURES[0]);
  const library = lib.now;
  await library.galleryCreate('990001', { title: { english: 'New', japanese: '', pretty: 'New' }, tags: [] });
  assert.equal((await library.metaGet('990001')).format, GALLERY_FORMAT);
  await library.metaPut({ galleryId: '990001', title: { english: 'Renamed', japanese: '', pretty: 'Renamed' }, tags: [] });
  assert.equal((await library.metaGet('990001')).format, GALLERY_FORMAT, 'kept by a record that doesn\'t say it');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const [folder] = await library.foldersList(), dir = path.join(folder.path, 'By hand');
  fs.mkdirSync(dir);
  for (const n of [1, 2]) fs.writeFileSync(path.join(dir, `00${n}.png`), png);
  const { added: [gid] } = await library.rescan();
  await until(() => library._s('SELECT count(*) AS n FROM pages WHERE gid = ? AND w = 1 AND h = 1').get(gid).n === 2);
  assert.deepEqual([library._statGet(gid).medianPage.w, library._statGet(gid).pageSizes], [1, [[1, 1, 2]]]);
});
