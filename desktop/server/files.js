// files.js — where each gallery lives in the library folder: a folder in the Shiori gallery format
// (gallery-files.js — the same layout as its export, unzipped): images/0001.webp… for its original
// pages, translated/, study/, pipeline/ and covers/ for what was made from them (written there by
// library.js), and its descriptions (metadata.json, image_records.json, study/bubbles.json,
// covers/manifest.json). A series keeps its members' folders in a folder of its own, with
// series.json. Pages are staged as they arrive (.shiori/staging/<gid>/ in the library folder); once
// they stop changing for a moment (placeDelay) the gallery is settled: its staged pages are moved
// (renamed, never copied) into images/. The gallery's other pages are never written again.
//
// The index (library.db) is where everything about a gallery lives, updated as it happens: a change
// is committed there. Its folder catches up by publications (describe): a publication commits a new
// generation of the gallery there, at once after a change made by hand (its metadata, tags, cover,
// series), when a job writing its pages ends or the reader leaves the gallery, and otherwise a moment
// after its last change (describeDelay) — every PUBLISH_EVERY pages during a download — and whatever
// is left when the app closes (D12). A gallery kept in an archive publishes only at those lifecycle
// points, never on the timer. A gallery's folder in staging goes once nothing is staged in it.
//
// A gallery's place is chosen when it first needs one (its first settle, or a file of its own
// written before that): a folder named after it at the top of the library folder, or "<Series>
// Ch. 001" in its series' folder. A gallery that joins or leaves a series has its folder moved
// there (renamed: nothing in it is written); a changed title moves nothing. Renaming or moving
// folders by hand is left to the person (the full check, scan.js, finds them again by their id).
// A gallery's folder or archive that goes is deleted outright, not put in the recycle bin (where it
// would look like something important thrown away) — in the desktop app the way Explorer deletes
// (remove.js), so an Explorer window showing it steps back out of it on its own. A folder Windows
// won't move (a window shows a folder inside it) moves once that is left: tried again a little later.
//
// A gallery left alone a while — neither changed nor opened in the reader for `archiveAfter` (a day,
// a week or a month; never unless chosen: Settings → System) — or archived by hand (the overview), is
// archived: its folder's files written once into one ZIP
// or CBZ beside it (`archiveFormat`), stored uncompressed — its export, so other programs open it
// too — which takes the folder's place; the folder is deleted. An archived gallery is
// read in place, straight from the archive into memory. What changes is added to the archive at its
// end, with a new directory, without writing again what it holds: a description at once; a picture
// (a page, a translation, a cover of its own) staged first and added when the gallery settles. A
// change that would leave more than a quarter of the archive unused (pictures replaced or removed)
// writes it whole once instead — unpacked into a folder when pictures wait in staging (they then
// move in without being written again), else rewritten as a fresh archive. A gallery kept in an
// archive from before, or added by hand, is read alike, but unpacked on its first change: it is
// never added to. Nothing here walks the library folder: a gallery is reached by
// its known path, and one whose folder or archive is found gone when read is marked missing until
// it reads again. Every file call goes through the folder store adapter (folder-store.js `disk`).
//
// A folder is in format v2 (the app's js/storage/gallery-manifest.js): its saved state one generation,
// committed by one atomic write of its manifest (.shiori/gallery.json), which names every picture's
// file. A picture is written once, under a name no file has (folder-store.js writeNewIn) — a page
// moved in from staging likewise — never renamed into place over another, and never written again to
// save a description. The files a change lets go (a page replaced or removed, a translation made
// again) are deleted only once a publication no longer naming them has committed, and only while they
// are still as written (`retiring`, principle 4). An archive holds its manifest too, appended with the
// descriptions it names.

import { disk, physicallyIn, containedWhole, replaceFile, tempBeside, writeNewIn, deleteNamedIn, deleteGalleryIn, galleryIn, whoseIn, placeIn, reserveIn, publishIn, undescribedAt, bindIn, ioFailures, gone, holdsFile, filesIn, ownedIn, textsIn, statIn, statNow, entriesIn, textIn, ownDirIn, manifestIn } from './folder-store.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { readDirectory, directoryEnd, readEntry, writeZip, appendZip } from './zip.js';
import { files as layout, galleryExport, linked as linkedSource, content, members, titles, contract, manifest as format, lifecycle, BackendError } from './shared.js';

export const pictureBlob = (bytes, type) => new Blob([bytes], type ? { type } : {});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS files (
  gid TEXT PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  format TEXT NOT NULL CHECK (format IN ('cbz', 'zip', 'folder')),
  state TEXT NOT NULL CHECK (state IN ('packed', 'missing')),
  packed_at REAL,
  pending INTEGER NOT NULL DEFAULT 0,
  unpack INTEGER NOT NULL DEFAULT 0,
  used_at REAL,
  tail REAL
);
CREATE TABLE IF NOT EXISTS staged_own (
  gid TEXT NOT NULL,
  rel TEXT NOT NULL,
  file TEXT NOT NULL,
  size INTEGER NOT NULL,
  PRIMARY KEY (gid, rel)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS retiring (
  dir TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER,
  mtime REAL,
  gid TEXT,
  PRIMARY KEY (dir, name)
);
CREATE TABLE IF NOT EXISTS deleting (
  dir TEXT PRIMARY KEY,
  gid TEXT NOT NULL,
  files TEXT
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS together (
  gid TEXT PRIMARY KEY,
  grp TEXT NOT NULL
) WITHOUT ROWID;
`;
// `together` (S32, review 9 B1): the galleries one series command changed together (library.js seriesCommand),
// while a change of any of them waits to be published — weighed as one before anything of them is written at
// their places (_weighGroup): never one's part published while another's is dropped. A gallery leaves it once
// published (describe), dropped (scan.js folderStands) or deleted; `dropped` (S37): its group's drop left it to stand by
// the folder's version, it couldn't be read again as the first stood — it stands at its next settle or publication,
// before anything of it is written (hold), never published with its part of the command. `retiring.held` (S32, review 9 A3): for a
// folder an archiving let go, { gid, token } — the gallery and the publication the folder held then; its files
// go only while it still holds that one (_retire).
// `files`: one row per gallery with a place in the library folder; `state` 'packed' when it is
// there, 'missing' when it was found gone; `pending` when its folder lacks changes the index has (its
// next publication: describe); `unpack` when pictures were removed from its archive (its next settle
// adds to or rewrites it); `used_at` when it was last changed or opened in the reader (kept to the
// hour); `tail` the length its archive had while descriptions are being added to it (cut back to it
// should the app stop half way, while nothing of the archive lies past it: cutBack). `staged_own`: a picture of its own (`rel`) waiting in staging
// (`file`) to be added to its gallery's archive — or moved into its folder, written while that
// couldn't be (folders.js writable). `retiring`: a file to delete, as Shiori recorded writing it (its
// `size` and modification time, `mtime`: either null when it wasn't recorded) — `name` in gallery
// folder `dir` (a path as `files` has them), or `dir` itself, an archive, when `name` is '' — once gallery
// `gid` has published a generation that no longer names it (its rowid tells which publications began
// after it was recorded); `gid` null once nothing waits for that. Recorded by the transaction that let
// the file go (a page replaced or removed, a picture made again, an archived gallery's old folder),
// so the intent survives a restart. `deleting`: a gallery's own folder or archive (`dir`, a path as
// `files` has them) to delete for gallery `gid` — deleted, moved out of it by a copy, or unpacked out of
// its archive (F10) — with the files the index recorded writing there (`files`: [{ name, size, mtime }];
// for an archive, deleted whole, { size, mtime } as Shiori last wrote it, or null when it has no record
// of that; { size, mtime, unpacked: true, took } as an unpack read one not in the gallery format, with
// the entries it took), recorded by the transaction that let it go and deleted by name once that commits
// (applyDeletions), or at the next start; a check meanwhile leaves it alone (N2, N4). `unfound`: its
// folder or archive wasn't where it has it (renamed or moved by hand: F4) — kept until a look at its
// library folder (a check, its removal's) rules it out, or meets the folder naming the gallery and deletes
// it there, never adopting it; `misses`, the looks it waited through that couldn't rule it out
// (folder-lifecycle.js unfoundEnd: given up after a few); `stamp`, the token the gallery was last published
// or read at there, and `epoch`, the claim's counter its library folder was held at (both null in a row
// from before S29a): a deletion made before another app took the folder over that finds a generation that
// app published since is dropped there — that app's version stands (_deleteOne) — while one made since
// the take-back takes the gallery whatever generation its folder holds (S25b). `zip_size`, `zip_mtime` (`files`): an
// archive's size and modification time as Shiori
// last wrote it (F6). `moving` (`files`): where its folder or archive is being renamed to (a move within
// a drive: moveTo, _regroup), set before the rename and cleared by the transaction that switches it
// over, so a rename the app stopped in is finished, or found not done, at the next start (finishMoves;
// review 4 F8). `source`: for a
// linked gallery (linked-source.js) — files Shiori didn't make, used as they are — where they are
// ({ kind, path in its library folder, inner?, fingerprint }): its row's `path` is then its overlay
// (.shiori/linked/<gid>), a folder in the gallery format for everything Shiori adds, and a page whose
// original is in the source is at 'x' ({ at: 'x', entry: its name there }). A linked gallery's
// source is read only: never written, moved, archived, unpacked or deleted.
//
// The library may be kept in several folders (folders.js): the first one (the one it started with)
// and any added. A gallery's `path` is relative to the first folder, or `@<id>/<path>` in another one
// (its id: libraryId) — the folder it is placed in (folders.js `places`). A gallery stays in its
// folder: only moving it (moveTo) takes it to another, and a series' members are kept together only
// within one folder. Nothing here changes a folder's files unless the folder may be written to now
// (folders.js writable: reachable, this library's, shown — or being removed, for the removal's own
// write-back, `work` 'removal'); what can't be written waits, staged in the library's own staging.
const ROOTED = /^@([0-9a-f]{16})\/(.*)$/;   // a path in another library folder than the first
const UNUSED_AT_MOST = 0.25;   // the share of an archive left unused before it is written whole again
const REGROUP_RETRY = 10_000;  // how soon a folder Windows wouldn't move is tried again
const PUBLISH_EVERY = 20;      // pages stored before a gallery being downloaded is published (D12)
const NAMED_TTL = 2000;        // how long a gallery's folder found to name it is taken to, for reads (_namesIt)
const COLUMNS = { files: { unpack: 'INTEGER NOT NULL DEFAULT 0', used_at: 'REAL', tail: 'REAL', source: 'TEXT', zip_size: 'INTEGER', zip_mtime: 'REAL', moving: 'TEXT',
  converting: 'INTEGER NOT NULL DEFAULT 0' }, deleting: { unfound: 'INTEGER NOT NULL DEFAULT 0', misses: 'INTEGER NOT NULL DEFAULT 0', stamp: 'TEXT', epoch: 'INTEGER', ruled: 'TEXT' },
  retiring: { held: 'TEXT' }, together: { dropped: 'INTEGER' } };
const HOUR = 60 * 60_000, DAY = 24 * HOUR;
// How long a series command's group weighed whole is taken as it is (_weighGroup): its galleries settle and
// publish one after another a moment later, each weighing the rest.
const GROUP_WEIGHED_MS = 2000;
// Files Windows puts in a folder on its own: not the gallery's, and not worth keeping it a folder for.
const WINDOWS_FILES = new Set(['desktop.ini', 'thumbs.db']);
const TYPE_OF_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };
// The stamp (gallery-files.js descriptionStamp) of descriptions `listed` ([{ name, data }]).
export const descriptionStampOf = (listed) => layout.descriptionStamp(Object.fromEntries(DESCRIPTIONS.map(name =>
  [name, listed.find(f => f.name === name)?.data.toString('utf8') ?? null])));

// The descriptions a gallery's folder may hold (gallery-files.js writes them).
const DESCRIPTIONS = layout.DESCRIPTION_FILES;
const parse = (s) => (s == null ? null : JSON.parse(s));
// The source picture a linked gallery's page shows (`orig` at 'x'), as its descriptions record it:
// name, size and content signal (linked-source.js provenanceOf, principle 7).
const provenance = (orig) => linkedSource.provenanceOf({ name: orig.entry, size: orig.size ?? 0, crc: orig.crc, mtime: orig.mtime });
// A page's source token (linked-source.js pageToken) from where its original is (`orig`) and its record.
export const sourceToken = (orig, record) => linkedSource.pageToken(orig?.at === 'x' ? provenance(orig) : null, record);
const extOfName = (name) => String(name ?? '').match(/\.(\w+)$/)?.[1]?.toLowerCase();
// The files of a gallery's own that its records name in its folder, as the index recorded writing
// them: path → [size, mtime] (mtime 0 where none was recorded) — each page there (`orig` at 'p') and
// what was made from it, and its covers' (`rows`: its pages' rows; `cover`: its cover record). The
// owner's dry run reads an index's alike.
export function recordedFiles(rows, cover) {
  const known = new Map();
  const note = (v) => {
    if (v == null || typeof v !== 'object') return;
    if (typeof v.$own === 'string') { known.set(v.$own, [v.size ?? 0, v.mtime ?? 0]); return; }
    for (const x of Array.isArray(v) ? v : Object.values(v)) note(x);
  };
  for (const r of rows) {
    note(parse(r.record));
    const orig = parse(r.orig);
    if (orig?.at === 'p') known.set(orig.entry, [orig.size ?? 0, orig.mtime ?? 0]);
  }
  note(cover);
  return known;
}
// `value` (a gallery's record) without the references to its own files that `gone(rel)` leaves out — an
// object's field, an array's element — as a picture removed leaves its slot.
function withoutOwn(value, gone) {
  const leaves = (v) => v != null && typeof v === 'object' && typeof v.$own === 'string' && gone(v.$own);
  if (value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.filter(x => !leaves(x)).map(x => withoutOwn(x, gone));
  return Object.fromEntries(Object.entries(value).filter(([, x]) => !leaves(x)).map(([k, x]) => [k, withoutOwn(x, gone)]));
}
// The files of the gallery's own a value refers to ({ $own: 'translated/0001.png', size }): rel → size.
function ownFiles(value, into = new Map()) {
  if (value == null || typeof value !== 'object') return into;
  if (typeof value.$own === 'string') { into.set(value.$own, value.size ?? null); return into; }
  for (const v of Array.isArray(value) ? value : Object.values(value)) ownFiles(v, into);
  return into;
}
// What `abs` holds as it is now, as `retiring` records it: a file as itself (name ''), a folder as each
// file under it (its path there), each with its size and modification time.
async function asWritten(abs) {
  const of = (name, st) => ({ name, size: st.size, mtime: st.mtimeMs });
  const st = await disk.stat(abs);
  if (!st.isDirectory()) return [of('', st)];
  return Promise.all((await filesIn(abs)).map(async (name) => of(name, await disk.stat(path.join(abs, ...name.split('/'))))));
}

// The bytes of a file, or of every file in a folder.
async function bytesIn(abs) {
  const stat = await disk.stat(abs);
  if (!stat.isDirectory()) return stat.size;
  let n = 0;
  for (const rel of await filesIn(abs)) n += (await disk.stat(path.join(abs, ...rel.split('/')))).size;
  return n;
}

// What a folder of a library folder is (folder-content.js classifyFolder), from the descriptions its
// listing (`items`: its entries) shows (folder-store.js textsIn). Rejects when one can't be read now.
export const classifyAt = async (dir, items) => content.classifyFolder(await textsIn(dir, items, content.OWN_FILES));
// Folder `dir`'s listing (its entries, with their types) when it is gallery `gid`'s own by what it holds
// (folder-store.js galleryIn: its manifest, else its description; a linked gallery's overlay, its
// source.json), else null — so that a folder the index took for a gallery's on another rule is never
// tidied (R01) nor deleted with it (F01), and what is looked for in it goes by the listing that told it
// so. One that can't be read isn't known to be.
export const ownedBy = async (dir, gid) => { const whose = await galleryIn(dir, String(gid)); return whose.kind === 'ok' ? whose.items : null; };

// The library folder's own id, kept in its .shiori/library.json and made the first time: this
// computer's data for the library (its index and thumbnails) is found by it, so the folder keeps
// them whatever drive letter or path it is reached by. A file that can't be read, or names no library,
// is an error, never a reason to start over under a new id.
export const libraryId = (libraryDir) => idIn(libraryDir) ?? writeId(libraryDir, freshId());
const freshId = () => crypto.randomBytes(8).toString('hex');
const idFile = (libraryDir) => path.join(libraryDir, ...content.LIBRARY_FILE.split('/'));
// Folder `libraryDir`'s library.json as it is; null when it has none.
function idText(libraryDir) {
  try { return disk.readFileSync(idFile(libraryDir), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
// The id folder `libraryDir`'s library.json names (folder-content.js libraryIdOf); null when it has none,
// or one holding nothing (holdsNothing: the website's first write of it cut short).
function idIn(libraryDir) {
  const text = idText(libraryDir);
  if (text == null || content.holdsNothing(text)) return null;
  const id = content.libraryIdOf(text);
  if (!id) throw new Error(`${idFile(libraryDir)} names no library id`);
  return id;
}
// `id` written as folder `libraryDir`'s library.json, whole: written beside it, then renamed into place,
// so a kill leaves none there, never an empty one that stops every start (review 5 F4). Never over one
// naming a library: one found there meanwhile (a read that answered "not found" for a moment) is the
// folder's id. One there naming none is written over only when it holds nothing, or when the caller has
// told the folder for the library's (`over`); else it is an error, and stays. Returns the folder's id.
function writeId(libraryDir, id, { over = false } = {}) {
  const file = idFile(libraryDir);
  ownDirIn(libraryDir);
  const temp = tempBeside(file);
  const drop = () => { try { disk.rmSync(temp, { force: true }); } catch {} };
  try {
    disk.writeFileSync(temp, JSON.stringify({ format: 'shiori-library', version: 1, id }, null, 2), { flush: true });
    const now = idText(libraryDir);
    const found = now == null ? null : content.libraryIdOf(now);
    if (found) { drop(); return found; }
    if (now != null && !content.holdsNothing(now) && !over) throw new Error(`${file} names no library id`);
    disk.renameSync(temp, file);
  } catch (e) { drop(); throw e; }
  return id;
}

// Which library the first library folder `libraryDir` holds, as the app's start opens it (main.js): its
// id, its index and thumbnails in `librariesDir/<id>` on this computer. A folder without a library.json
// is never started over as a new, empty library while it may hold one: that would leave the library's
// other folders and the person's marks out of reach (review 4 F5), or link whatever another drive at its
// letter holds (O1). So each library notes in its data folder the folder it was last opened from
// (FIRST_NOTE: its path, and the number the system gives that folder on its volume, which a folder keeps
// when renamed and no other folder shares). A library.json that names no library — empty (what a kill
// inside an earlier version's write of it left) or not a library's — is told as a missing one is:
// - the folder's library.json names a library: that one;
// - it has none, and one library's note names this very folder: that library, its library.json written
//   back (the person deleted it, or a kill emptied it), over one naming none;
// - it has none, and it was `chosen` by the person just now, or nothing on this computer may have been
//   kept there (no note names its path, no index is older than the notes; one v1.0.13 or v1.0.14 made
//   is not, see earlierIndex): a new library, its folder made if need be — unless a library.json naming
//   none and holding something is there: the person's, never written over;
// - otherwise refused, nothing written (BackendError 'unavailable'): reason 'missing' when no folder is
//   at the path (its drive not connected, or the folder gone), 'unknown' when a folder is there that
//   can't be told to be the library's (another drive at its letter, a copy of the folder, one an index
//   older than the notes may have been kept in, or one holding a library.json of the person's).
const FIRST_NOTE = 'first-folder.json';
export async function firstLibrary(librariesDir, libraryDir, { chosen = false } = {}) {
  const dir = path.resolve(libraryDir);
  const text = idText(dir);
  const named = text == null ? null : content.libraryIdOf(text);
  if (named) return noteFirst(librariesDir, named, dir);
  const notes = await notesIn(librariesDir);
  const st = await disk.stat(dir, { bigint: true }).catch((e) => { if (e?.code === 'ENOENT') return null; throw e; });
  const number = st?.isDirectory() ? folderNumber(st) : null;
  const same = notes.filter(n => n.path && samePath(n.path, dir) && number && n.folder === number);
  if (same.length === 1) return noteFirst(librariesDir, writeId(dir, same[0].id, { over: true }), dir);
  if ((!chosen && (same.length || notes.some(n => !n.path || samePath(n.path, dir)))) || text?.trim()) {
    throw Object.assign(new BackendError('unavailable', `${dir} can't be told to hold this computer's library`), { reason: st ? 'unknown' : 'missing' });
  }
  disk.mkdirSync(dir, { recursive: true });
  return noteFirst(librariesDir, writeId(dir, freshId()), dir);
}
// Folder `dir`'s number on its volume: null where the system gives none.
const folderNumber = (st) => (st.ino ? `${st.dev}:${st.ino}` : null);
// Every library's note on this computer: { id, path, folder }, or { id, path: null } for an index
// without a note that can be read (one older than the notes), unless v1.0.13 or v1.0.14 made it.
async function notesIn(librariesDir) {
  const ids = await disk.readdir(librariesDir).catch((e) => { if (e?.code === 'ENOENT') return []; throw e; });
  const out = [];
  for (const id of ids.filter(n => /^[0-9a-f]{16}$/.test(n))) {
    const note = await disk.readFile(path.join(librariesDir, id, FIRST_NOTE), 'utf8').then(JSON.parse).catch(() => null);
    const index = path.join(librariesDir, id, 'library.db');
    if (typeof note?.path === 'string') out.push({ id, path: note.path, folder: note.folder ?? null });
    else if (disk.existsSync(index) && !earlierIndex(index)) out.push({ id, path: null });
  }
  return out;
}
// Whether index `file` was made by v1.0.13 or v1.0.14. Those named an index by a hash of its folder's
// path and never wrote a library.json, and v1.1.0 started a new index for every folder rather than carry
// theirs over: no library can be opened from one, so a folder it was kept in starts a library, as it
// has since v1.1.0. Told by its change log, which only those versions had SQLite number (AUTOINCREMENT;
// library.js numbers it itself since v1.1.0, the version that brought library ids). Read as it is on
// disk (`immutable`: SQLite makes no -wal or -shm beside it), so one whose tables never left its -wal
// (those versions killed every time before their first checkpoint) isn't told; it counts, as does one
// that can't be read.
function earlierIndex(file) {
  const url = pathToFileURL(file);
  url.search = 'immutable=1';
  let db = null;
  try {
    db = new DatabaseSync(url, { readOnly: true });
    return /AUTOINCREMENT/i.test(db.prepare(`SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'changes'`).get()?.sql ?? '');
  } catch { return false; } finally { db?.close(); }
}
// Library `id` noted as opened from folder `dir` (written only when that changed); resolves `id`.
async function noteFirst(librariesDir, id, dir) {
  const file = path.join(librariesDir, id, FIRST_NOTE);
  const text = JSON.stringify({ path: dir, folder: folderNumber(await disk.stat(dir, { bigint: true })) });
  if (await disk.readFile(file, 'utf8').catch(() => null) !== text) {
    await disk.mkdir(path.dirname(file), { recursive: true });
    await replaceFile(file, text);
  }
  return id;
}
// Whether paths `a` and `b` name one place (Windows' are told apart without case).
export const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
// Whether path `dir` holds library folder `id` at this moment (principle 1): 'ok' when its
// .shiori/library.json names it (folder-content.js libraryIdOf); 'other-library' when a folder is there
// whose library.json names another id, or none, or isn't there; 'unavailable' when no folder is there,
// or its library.json can't be read now (nothing can be told). Read only, never written: a folder's id
// is made once, when it first joins a library (libraryId).
export function identityAt(dir, id) {
  let text;
  try { text = disk.readFileSync(path.join(dir, ...content.LIBRARY_FILE.split('/')), 'utf8'); } catch (e) {
    if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR' && e?.reason !== 'outside') return 'unavailable';
    let st = null;
    try { st = disk.statSync(dir, { throwIfNoEntry: false }); } catch {}
    return st?.isDirectory() ? 'other-library' : 'unavailable';
  }
  return content.libraryIdOf(text) === id ? 'ok' : 'other-library';
}

// Staged `file` as it is now: its stat, or null when it isn't there (as the shared rule takes it,
// folder-store.js statIn — an answer it doesn't take, the drive away, is thrown, the settle tried again:
// review 5 T-D). A picture is never flushed on its own (folder-store.js writeNewIn): power loss is outside
// the fault model, and only the small manifest and descriptions are flushed.
const stagedNow = async (file) => { const st = await statIn(file); return st?.isFile() ? st : null; };

// A file moved to `to` where nothing is, synchronously — never over a file (principle 3: the caller
// chose a name no file has, and a file put there since is left as it is: EEXIST) — across drives (a
// junction inside the library folder), copied and the original deleted. Nothing is at `to` only as the
// shared rule takes it (folder-store.js statNow): a look that fails, or answers "not found" while the
// drive is away for a moment, fails the move — Windows' rename replaces a file (found in S22). Returns
// whether it was copied (written again).
function moveSync(from, to) {
  if (statNow(to)) throw Object.assign(new Error(`${to} is taken`), { code: 'EEXIST' });
  try { disk.renameSync(from, to); return false; } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    disk.copyFileSync(from, to, disk.constants.COPYFILE_EXCL);
    disk.rmSync(from, { force: true });
    return true;
  }
}
// Staged picture `from` — as it was looked at (`was`: stagedNow), or null when it isn't there any more —
// moved into its gallery's folder at `to`, a name its caller picked so that a move tried again picks the
// same one (_nameFor, _ownNameFor). Returns { size, mtime, copied } as its record takes them, with no file
// call between the rename and that record that could part them (review 6 F12, review 7 A4): a rename keeps
// the picture's size and time, so they are `was`'s; a copy across drives is looked at as written. One
// moved before an interruption (`was` null) is looked for at `to` under the rule (statNow): null when
// nothing is there.
function movedInto(from, was, to) {
  if (!was) { const st = statNow(to); return st && { size: st.size, mtime: st.mtimeMs, copied: false }; }
  const copied = moveSync(from, to);
  const st = copied ? disk.statSync(to) : was;
  return { size: st.size, mtime: st.mtimeMs, copied };
}

export class FileLibrary {
  // `library` is the Library whose pages these are. `placeDelay`: how long a gallery's pages must
  // stay unchanged before they are moved into its folder; `describeDelay`: how long a gallery must
  // be left alone before its changes are published in its folder (D12: about 5 s, and at once every
  // PUBLISH_EVERY changes, when a job ends, the reader leaves it, the app closes, or before a removal
  // forgets its folder — an archived gallery only at those, so publications don't fill its archive
  // with dead space); `archiveAfter`: how long before it is archived (0: never), in `archiveFormat`
  // ('zip' or 'cbz').
  constructor(library, { placeDelay = 5000, describeDelay = 5000, archiveAfter = 0, archiveFormat = 'zip' } = {}) {
    this.library = library;
    this.placeDelay = placeDelay;
    this.describeDelay = describeDelay;
    this.archiveAfter = archiveAfter;
    this.archiveFormat = archiveFormat;
    this._sweepTimer = null;
    this._sweeping = null;
    this._timers = new Map();
    this._placing = new Map();         // gid → the settle running for it
    this._again = new Set();           // settled again once the running settle ends
    this._describeTimers = new Map();
    this._describing = new Map();      // gid → the descriptions' write running for it
    this._touched = new Set();         // galleries changed since their descriptions' write began
    this._regroupWanted = new Set();   // galleries that joined or left a series, to move at their next settle
    this._regroupRetries = new Map();  // gid → the settle trying again a folder Windows wouldn't move
    this._reserved = new Set();        // folders chosen by unpacks still running
    this._dirs = new Map();            // archive path → { mtimeMs, size, entries }
    this._reading = new Map();         // archive path → reads in flight
    this._named = new Map();           // `${path}\0${gid}` → { at, failures }: when its folder was found to name it (_namesIt)
    this._failures = new Map();        // gid → settles that failed in a row
    this._writing = new Map();         // gid → the write to its archive under way (_exclusive)
    this._changes = new Map();         // gid → changes since its last publication (D12)
    this._unpacks = 0;                 // unpacks done (_unpack): a settle or flush that made one waits for its archive's deletion
    this._before = new Set();          // galleries with files staged before S29b, found at the start (resume)
    this.keep = new Set();             // galleries being forgotten: deleted from the index, their files kept
    this._weighed = new Map();         // group → when it was last weighed whole (_weighGroup)
    this._standing = new Map();        // gid → its stand under way (_standOnce)
    this._ends = new Map();            // gid → galleries of that id ended in this process (life)
    this._era = 0;                     // the library cleared, so many times (life)
    this._endedWork = new Map();       // gid → what was under way for galleries of that id that ended (_end)
    this._ownWrites = new Map();       // gid → writes of pictures of its own under way (ownWrite)
    this._deletions = new Map();       // library folder → its deletions under way (_queued)
  }

  // The tables (the library's folders are read next: folders.js), then — start — what was left to do.
  init() {
    const lib = this.library;
    lib._db.exec(SCHEMA);
    // An index made before archiving (or before S10): its columns added, and every gallery counted as
    // used now.
    for (const [table, columns] of Object.entries(COLUMNS)) {
      const have = new Set(lib._db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
      for (const [name, type] of Object.entries(columns)) if (!have.has(name)) lib._db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
    lib._s('UPDATE files SET used_at = ? WHERE used_at IS NULL').run(Date.now());
    lib._db.exec(`CREATE INDEX IF NOT EXISTS files_used ON files (used_at, gid) WHERE format = 'folder'`);
  }
  // The moves the app stopped in finished first, the additions to archives it stopped in cut off, and the
  // conversions from the oldest format it stopped in picked up where they stopped (toFormat `converting`:
  // killed just as a picture's rename returned, a page's row would name its old place until the next check —
  // S26a), before anything reads a gallery (finishMoves, cutBack).
  async start() {
    await this.finishMoves();
    await this.cutBack();
    for (const { gid } of this.library._s('SELECT gid FROM files WHERE converting = 1').all()) await this.toFormat(gid).catch(() => {});
    this.resume();
    this._sweepLater(60_000);
  }

  // What an earlier build's tables still hold, carried over to format v2 (D13) — each row once its
  // library folder may be written to (else it waits for the next start, or the folder shown or taken
  // back), each table dropped once empty:
  // - `leftovers` (files of pages a gallery no longer has) and `retired` (a folder or archive no gallery
  //   has: an archived gallery's old folder) become `retiring` rows, each file as it is now — the index
  //   kept only its name. A retired folder is taken only while its description still says it is a
  //   gallery's: one put at its path since is no one's to delete (T03);
  // - `unplaced` (a picture of its own written beside its place, to be renamed into it once committed:
  //   F03, T06) is settled as format v2 has it: the picture keeps the name it was written under, made a
  //   layout name's (translated/0001-<hex>.png, gallery-files.js layoutOf), its records point at it, and
  //   the file at its old place retires. One whose file is gone leaves its records as they are, and is
  //   reported;
  // - a gallery's folder an earlier version never described is given its identity (_bindUndescribed).
  async _carryOver() {
    const lib = this.library;
    const has = (table) => !!lib._s(`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?`).get(table);
    const writable = (rel) => lib.folders.writable(this._split(rel).root);
    const statOf = (abs) => { const st = disk.statSync(abs, { throwIfNoEntry: false }); return st?.isFile() ? st : null; };
    if (has('leftovers')) {
      for (const { gid, entry } of lib._s('SELECT gid, entry FROM leftovers').all()) {
        const row = this._row(gid);
        if (row && !writable(row.path)) continue;
        const st = row?.format === 'folder' && statOf(path.join(this._abs(row.path), ...entry.split('/')));
        lib._tx(() => {
          if (st) { this._retireIn(row.path, entry, { size: st.size, mtime: st.mtimeMs }, gid); this._pend(gid); }
          lib._s('DELETE FROM leftovers WHERE gid = ? AND entry = ?').run(gid, entry);
        });
      }
    }
    if (has('retired')) {
      for (const { path: rel } of lib._s('SELECT path FROM retired').all()) {
        if (!writable(rel)) continue;
        const abs = this._abs(rel);
        const st = disk.statSync(abs, { throwIfNoEntry: false });
        const named = [];
        if (st?.isFile()) named.push({ name: '', size: st.size, mtime: st.mtimeMs });
        else if (st?.isDirectory() && (await classifyAt(abs, await disk.readdir(abs, { withFileTypes: true })).catch(() => null))?.kind === 'gallery') {
          for (const name of await filesIn(abs)) { const f = statOf(path.join(abs, ...name.split('/'))); if (f) named.push({ name, size: f.size, mtime: f.mtimeMs }); }
        }
        lib._tx(() => {
          for (const f of named) this._retireIn(rel, f.name, f, null);
          lib._s('DELETE FROM retired WHERE path = ?').run(rel);
        });
      }
    }
    if (has('unplaced')) {
      for (const { gid, rel, temp } of lib._s('SELECT gid, rel, temp FROM unplaced').all()) {
        const row = this._row(gid);
        if (row && !writable(row.path)) continue;
        const dir = row?.format === 'folder' ? this._abs(row.path) : null;
        const from = dir && path.join(dir, ...temp.split('/'));
        const st = from && statOf(from);
        if (st) {
          const hex = /\.([0-9a-f]{8,10})\.shiori-new$/.exec(temp)?.[1] || crypto.randomBytes(5).toString('hex');
          let name = rel.replace(/(\.[^./]*)$/, `-${hex}$1`);
          while (disk.existsSync(path.join(dir, ...name.split('/')))) name = rel.replace(/(\.[^./]*)$/, `-${crypto.randomBytes(5).toString('hex')}$1`);
          moveSync(from, path.join(dir, ...name.split('/')));
          const old = statOf(path.join(dir, ...rel.split('/')));
          lib._tx(() => {
            this._retarget(gid, rel, { $own: name, size: st.size, mtime: st.mtimeMs });
            if (old) this._retireIn(row.path, rel, { size: old.size, mtime: old.mtimeMs }, gid);
            this._pend(gid);
          });
        } else if (row) console.warn(`[shiori] the picture written for ${rel} of gallery ${gid} is gone: it keeps the one its folder has`);
        lib._s('DELETE FROM unplaced WHERE gid = ? AND rel = ?').run(gid, rel);
      }
    }
    for (const table of ['leftovers', 'retired', 'unplaced']) {
      if (has(table) && !lib._s(`SELECT 1 FROM ${table} LIMIT 1`).get()) lib._db.exec(`DROP TABLE ${table}`);
    }
    if (!lib._kvGet('undescribedBound')) {
      let all = true;
      for (const row of lib._s(`SELECT f.* FROM files f LEFT JOIN stamps s ON s.gid = f.gid WHERE f.format = 'folder' AND f.source IS NULL AND s.gid IS NULL`).all()) {
        if (!writable(row.path) || !await this._bindUndescribed(row).catch(() => false)) all = false;
      }
      if (all) lib._kvSet('undescribedBound', true);
    }
  }
  // A gallery's own folder that an earlier version made but never described (pictures only, which
  // principle 2 refuses every change to) given its identity — at the first start that can write to its
  // library folder, kv `undescribedBound` once every folder could be looked at: only a folder the index
  // made (its `files` row, its own, never published: no stamp), naming no gallery, holding no
  // description and exactly the pictures the index recorded writing there (folder-store.js
  // undescribedAt 'match'), its whole generation published there then (bindIn). Any other stays a
  // conflict, reported on its folder's Needs attention list by the check. Resolves false when it
  // couldn't be looked at now (tried again at the next start).
  async _bindUndescribed(row) {
    const lib = this.library;
    const life = this.life(row.gid);   // (a gallery deleted meanwhile, or made again since, is no longer bound here)
    const ours = () => this.still(life) && this._row(row.gid)?.path === row.path;
    const abs = this._abs(row.path);
    const named = new Map([...recordedFiles(lib._pageRows(row.gid), lib._coverGet(row.gid))].map(([name, [size, mtime]]) => [name, { size, mtime }]));
    for (const r of this._retiring(row.gid)) if (r.dir === row.path && r.name) named.set(r.name, { size: r.size, mtime: r.mtime });
    const found = await undescribedAt(abs, row.gid, named);
    if (found === 'unreadable') return false;
    if (found !== 'match' || !ours()) return true;
    const { next, texts } = this._generation(row.gid);
    const token = await bindIn(abs, next, texts, { hide: (dir) => lib._hide(dir) });
    if (ours()) lib._tx(() => lib._s('INSERT OR REPLACE INTO stamps (gid, stamp) VALUES (?, ?)').run(row.gid, token));
    return true;
  }

  // Inside the caller's transaction: file `name` of gallery folder `dir` (a path as `files` has them;
  // '' for `dir` itself, an archive) to delete as `recorded` ({ size, mtime }: as Shiori wrote it) —
  // once gallery `gid` has published a generation that no longer names it, or (`gid` null) at the
  // next retirement (_retire).
  _retireIn(dir, name, recorded, gid, held = null) {
    this.library._s('INSERT OR REPLACE INTO retiring (dir, name, size, mtime, gid, held) VALUES (?, ?, ?, ?, ?, ?)')
      .run(dir, name, recorded?.size ?? null, recorded?.mtime ?? null, gid == null ? null : String(gid), held ? JSON.stringify(held) : null);
  }

  // Inside the caller's transaction: every reference gallery `gid`'s records hold to its own file
  // `from` pointed at `to` instead ({ $own, size, mtime }: the file it is now) — a picture that took
  // another name than the one it was staged or written for.
  _retarget(gid, from, to) {
    const lib = this.library;
    const swap = (v) => {
      if (v == null || typeof v !== 'object') return v;
      if (v.$own === from) return { ...v, ...to };
      if (Array.isArray(v)) return v.map(swap);
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)]));
    };
    for (const r of lib._pageRows(gid)) {
      const next = JSON.stringify(swap(parse(r.record)));
      if (next !== r.record) lib._s('UPDATE pages SET record = ? WHERE gid = ? AND n = ?').run(next, r.gid, r.n);
    }
    const cover = lib._coverGet(gid);
    if (cover && JSON.stringify(cover).includes(JSON.stringify(from))) lib._coverPut(swap(cover));
  }

  // Galleries left with work to do (the app closed before settling them, or their files were away)
  // are settled now, and out-of-date descriptions written in due course. Folders in staging nothing
  // is staged in any more (the app closed before clearing them) go. Again whenever a folder can be
  // written to again (shown, taken back) — what waited for it then goes there, a move it was in
  // finished. `roots`: after a check of those folders (scan.js), whose staging alone is looked through — a check of
  // one folder makes no call on another's drive (S42 B); the galleries' work is each its own folder's, in the
  // background, as ever.
  resume({ roots = null } = {}) {
    const lib = this.library;
    this.finishMoves().catch(() => {});
    this.cutBack().catch(() => {});
    const ids = new Set();
    // (Those with files staged before S29b, at the top of a folder's staging, have their folders there
    // removed once empty too: _unstage.)
    for (const r of lib._s(`SELECT gid, json_extract(orig, '$.file') AS file FROM pages WHERE json_extract(orig, '$.at') = 's'`).all()) { ids.add(r.gid); if (lib._stagedBefore(r.file)) this._before.add(r.gid); }
    for (const r of lib._s('SELECT gid FROM files WHERE unpack = 1').all()) ids.add(r.gid);
    for (const r of lib._s('SELECT gid, file FROM staged_own').all()) { ids.add(r.gid); if (lib._stagedBefore(r.file)) this._before.add(r.gid); }
    for (const r of lib._s('SELECT gid FROM files WHERE pending = 1').all()) this.scheduleDescribe(r.gid);
    for (const id of ids) this.schedule(id);
    this._carryOver().catch((e) => console.warn('[shiori] carrying the index over to format v2 failed:', String(e?.message || e)))
      .then(async () => {
        // Files a publication let go before the app stopped, or that couldn't be deleted then; galleries'
        // folders a deletion let go likewise (N2).
        for (const { gid } of lib._s('SELECT DISTINCT r.gid FROM retiring r JOIN files f ON f.gid = r.gid WHERE f.pending = 0').all()) await this._letGo(gid).catch(() => {});
        await this._retire();
        await this.applyDeletions();
      }).catch(() => {});
    for (const dir of roots ? lib.stagingDirs([...roots]) : lib.stagingDirs()) {
      disk.readdir(dir).then(async (names) => {
        for (const name of names) if (!ids.has(name)) await this._unstage(name, [dir]);
      }).catch(() => {});
    }
  }
  // What was being added to an archive when the app stopped (`tail`: the length it had before), once its
  // folder may be written to: cut back to that length only while nothing of the archive lies past it —
  // its directory, as readers find it, ends there, so what follows is the addition cut short, which no
  // reader takes — then added again. An archive changed since (edited by the person, or the addition
  // finished) is left as it is (review 4 F6), as is one that can't be read now.
  cutBack() {
    const lib = this.library;
    return Promise.all(lib._s('SELECT gid FROM files WHERE tail IS NOT NULL').all().map(({ gid }) => this._exclusive(gid, async () => {
      const life = this.life(gid);
      const r = lib._s('SELECT path, tail FROM files WHERE gid = ? AND tail IS NOT NULL').get(gid);
      if (!r || !lib.folders.writable(this._split(r.path).root)) return;
      const file = this._abs(r.path);
      try { if ((await disk.stat(file)).size > r.tail && await directoryEnd(file) === r.tail) disk.truncateSync(file, r.tail); } catch {}
      if (!this.still(life)) return;
      lib._s('UPDATE files SET tail = NULL, pending = 1 WHERE gid = ?').run(gid);
      this.scheduleDescribe(gid);
    })));
  }

  close() {
    for (const timers of [this._timers, this._describeTimers, this._regroupRetries]) {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    }
    clearTimeout(this._sweepTimer);
  }

  // Each move within a drive the app stopped in (`moving`), told by what is on disk (_whose, principle
  // 2): one whose folder or archive is gone from where the index has it, its destination naming the
  // gallery, was renamed and is switched over as its move would have been (_renamedIn) — one still where
  // the index has it wasn't, and its record goes. One that can't be told now (a folder out of reach or
  // unreadable, or the switch refused: a folder hidden meanwhile) waits for the next start, its folder
  // shown or taken back, or a read of the gallery (_namesIt).
  async finishMoves() {
    const lib = this.library;
    for (const row of lib._s('SELECT * FROM files WHERE moving IS NOT NULL').all()) {
      try {
        const life = this.life(row.gid);
        const here = await this._whose(row.path, row.gid);
        const renamed = here.kind === 'missing' && (await this._whose(row.moving, row.gid)).kind === 'ok';
        if (here.kind !== 'ok' && !renamed) continue;
        lib._ownTx(() => {
          const now = this._row(row.gid);
          if (!this.still(life) || now?.path !== row.path || now.moving !== row.moving) return;   // changed meanwhile
          if (!renamed) lib._s('UPDATE files SET moving = NULL WHERE gid = ?').run(row.gid);
          else { lib._logIn(row.gid); this._renamedIn(row, row.moving); }
        });
        if (!renamed) continue;
        this._forget(row.path);
        this.scheduleDescribe(row.gid, 0);
        if (lib.folders.writable(this._split(row.path).root)) await this._tidy(path.dirname(this._abs(row.path)));
      } catch {}
    }
  }
  // Gallery `gid`'s folder or archive about to be renamed to `rel` within its drive, recorded before the
  // rename (`moving`); null once it wasn't.
  _moving(gid, rel) { this.library._s('UPDATE files SET moving = ? WHERE gid = ?').run(rel, String(gid)); }
  // Inside the caller's transaction: gallery `row`'s folder or archive renamed to `rel` — its row switched
  // over (and found there), its files waiting to retire with it, it and its series' series.json to publish.
  _renamedIn(row, rel) {
    this.library._s(`UPDATE files SET path = ?, moving = NULL, state = 'packed' WHERE gid = ?`).run(rel, row.gid);
    this.library._s('UPDATE retiring SET dir = ? WHERE dir = ?').run(rel, row.path);
    this._pend(row.gid);
    this._pendOwner(row.gid);
  }

  _row(gid) { return this.library._s('SELECT * FROM files WHERE gid = ?').get(String(gid)); }
  // Where path `rel` (a path in a library folder as the index keeps it: _split) is on disk, for I/O:
  // through its library folder's path while that holds it (library.js rootDir, principle 1) — refused
  // (BackendError 'unavailable', its `reason`) while another library folder is at that path, or it
  // can't be reached. `_at` is the same, null instead of refused; `_key`, where the index has it,
  // whatever is there now — for telling files apart (a cache's keys), never for I/O.
  _abs(rel) {
    const { root, rest } = this._split(rel);
    return path.join(this.library.rootDir(root), ...rest.split('/'));
  }
  _at(rel) { try { return this._abs(rel); } catch (e) { if (e?.code === 'unavailable') return null; throw e; } }
  _key(rel) {
    const { root, rest } = this._split(rel);
    return this.library.folders.has(root) ? path.join(this.library.folders.path(root), ...rest.split('/')) : null;
  }
  // A path as { root (the folder's id), rest (the path in it) }, and back.
  _split(rel) {
    const m = ROOTED.exec(String(rel));
    return m ? { root: m[1], rest: m[2] } : { root: this.library.primaryId, rest: String(rel) };
  }
  _join(root, rest) { return !root || root === this.library.primaryId ? rest : `@${root}/${rest}`; }

  // The library folder gallery `gid` is kept in: its place (folders.js `places`, the folder its files
  // are in) — never wherever new galleries go now, so a gallery with no files yet (a series not
  // downloaded) stays in its folder when the default changes, and is hidden or removed with it. One
  // with files but no place yet (a record with metadata only that had a cover of its own) is where its
  // files are; one with neither goes where new galleries go. A temporary gallery (storage/temporary.js) is
  // in none (null): no folder of the library's is written for it — what it has waits in the library's own
  // staging (library.js _stagedName, stageOwn), never settled, claimed or archived (each asks writable here).
  rootFor(gid) {
    const id = String(gid);
    const place = this.library._s('SELECT root FROM places WHERE gid = ?').get(id)?.root;
    if (place) return place;
    const row = this._row(id);
    if (row) return this._split(row.path).root;
    return this.library._s('SELECT temp FROM stats WHERE gid = ?').get(id)?.temp ? null : this.library.defaultRoot();
  }

  // Gallery `gid`'s folder, or null when it has none (not placed yet, kept in an archive, or its library
  // folder can't be reached as itself: _at).
  folderOf(gid) {
    const row = this._row(gid);
    return row?.format === 'folder' ? this._at(row.path) : null;
  }
  // The same, for a read of its pictures that needn't load them (a backup's): only while the folder
  // names the gallery (_namesIt).
  async folderToRead(gid) {
    const row = this._row(gid);
    return row?.format === 'folder' && await this._namesIt(row) ? this._at(row.path) : null;
  }

  // Gallery `gid`'s folder, for a file of its own about to be written there: claimed now if the
  // gallery has none yet (`meta` names it when its metadata isn't stored yet), unpacked first if it
  // is kept in an archive added by hand (an archive in the gallery format takes its pictures staged:
  // stageOwn). A gallery whose folder is gone, or can't be written to now, has nowhere to write; nor
  // has one whose folder no longer names it (principle 2: a folder put at its place by hand —
  // refused, reason 'conflict', and reported). Its place is held first (hold): where another app's
  // publication is there, the folder's version stands, and the file is written on it. `life`: the gallery the
  // write is for (its caller's, taken before its own awaits), which none is given once it has ended.
  async home(gid, meta, life = this.life(gid)) {
    const id = String(gid);
    const gone = () => new BackendError('aborted', `gallery ${id} was deleted meanwhile`);
    if (!this.still(life)) throw gone();
    this.library.folders.assertWritable(this.rootFor(id));
    for (let tries = 0; tries < 3; tries++) {
      const row = this.claim(id, meta);
      if (row.format !== 'folder') {
        this.library._tx(() => this._toUnpack(id));
        await this.place(id);
        if (!this.still(life)) throw gone();
        continue;
      }
      const dir = this._abs(row.path);
      if (!await this._writesIn(row)) throw Object.assign(new BackendError('invalid', `the overlay of gallery ${id} leads out of its library folder`), { reason: 'outside' });
      if (!this.still(life)) throw gone();
      const whose = await this.hold(id);
      if (!this.still(life)) throw gone();
      if (whose.kind === 'ok') return dir;
      if (whose.kind === 'conflict') throw this._conflict(row);
      if (whose.kind === 'missing') await this._seen(row, false);
      throw new BackendError('aborted', `the folder of gallery ${id} is ${whose.kind === 'missing' ? 'missing' : 'unreadable'}`);
    }
    throw new BackendError('aborted', `gallery ${id} couldn't be unpacked into a folder`);
  }

  // The refusal of a change to gallery `row`'s folder, which no longer names it (principle 2: a folder
  // put at its place by hand): noted on its library folder's Needs attention list (folders.js note)
  // until a check finds otherwise.
  _conflict(row) {
    const { root, rest } = this._split(row.path);
    this.library.folders.note(root, { reason: 'conflict', path: rest, gid: row.gid });
    return Object.assign(new BackendError('conflict', `the folder of gallery ${row.gid} doesn't name it any more`), { reason: 'conflict' });
  }

  // Whether gallery `row`'s folder may be written to as it is on disk: a linked gallery's overlay only
  // while it is physically inside its library folder (physicallyIn, F09) — otherwise nothing is written
  // there, and what waits for it stays staged.
  async _writesIn(row) {
    if (!row?.source) return true;
    return physicallyIn(this.library.rootDir(this._split(row.path).root), this._abs(row.path)).then(() => true, () => false);
  }

  // Gallery `gid`'s folder chosen in the library folder it is placed in, made, and recorded — in one
  // synchronous step, so two claims can't pick different places — when that library folder may be
  // written to (`work` as folders.js writable). A folder that can't be made leaves the gallery as it
  // was: placed where it was, with no folder yet. The folder is bound to the gallery from its first
  // moment (folder-store.js reserveIn, principle 2: the only way a folder becomes a gallery's): its
  // first generation is published there, naming it as reserved, with its metadata.json (as much of it
  // as is known) stored, as the website's reserveDir does — and the token it is published at recorded. Nothing is
  // written to, or deleted from, a folder that doesn't name its gallery (_whose), and its full
  // descriptions follow in due course. `root`: the library folder, when it is given (a reservation
  // through the folder store: folder-store.js). Returns its row.
  _claim(gid, meta, work = null, root = this.rootFor(gid)) {
    const lib = this.library;
    lib.folders.assertWritable(root, work);
    const rel = this._choosePath(gid, meta, root);
    const { token } = this._reserveAt(this._abs(rel), gid, meta);
    lib._s(`INSERT INTO files (gid, path, format, state, packed_at, pending, used_at) VALUES (?, ?, 'folder', 'packed', ?, 1, ?)`)
      .run(gid, rel, Date.now(), Date.now());
    lib._s('INSERT OR REPLACE INTO stamps (gid, stamp) VALUES (?, ?)').run(String(gid), token);
    this._pendOwner(gid);
    return this._row(gid);
  }
  // Gallery `gid`'s row, its folder claimed now when it has none (_claim, `how` its arguments: the metadata to
  // name it by first) — only for a gallery the library has, or is given with it (a picture written for a gallery
  // that is gone claims nothing: review 11 A5).
  claim(gid, ...how) {
    const lib = this.library;
    if (this._row(gid)) return this._row(gid);
    if (!how[0] && !lib._metaGet(gid) && !lib._statGet(gid)) throw new BackendError('not-found', `gallery ${gid} isn't in the library`);
    return this._claim(gid, ...how);
  }

  // ── Which gallery of an id (S34, review 11) ──
  // A gallery deleted — or forgotten with its folder — and made again under its id (an export imported again, a
  // download asked again, a backup restored) is another gallery with the same key, and everything the index holds of
  // either is keyed by that id: rows, pages, staging, pictures staged, descriptions, stamps, what retires. So work
  // that runs across an await for a gallery knows which gallery of the id it began for — its life, taken as it begins
  // (life) and handed to the steps it calls — and after every await, before it reads or writes anything by id, asks
  // whether that one is still the id's (still), ending otherwise, having written nothing more. A row's being there is
  // no answer (a later gallery of the id has one), nor its place alone (a later one can be given the same). A
  // gallery's lives are counted in this process, ended as its deletion or forgetting commits (_end; a clearing of the
  // library ends every one) — after a restart nothing is under way. What is under way for the gallery (its settle,
  // publication, a write to its archive: `_placing`, `_describing`, `_writing`) is the id's only while that gallery is:
  // its end sets it aside (`_endedWork`), so a gallery made again never joins it nor waits for it, on whatever drive
  // it hangs — only the deleted one's own folder does, before it is deleted (_deleteOne, underWay). The website has the
  // same rule in its gallery lock (db.js _describe, _described).
  life(gid) { const id = String(gid); return { gid: id, n: this._ends.get(id) ?? 0, era: this._era }; }
  still(life) { return life.era === this._era && (this._ends.get(life.gid) ?? 0) === life.n; }
  // Inside the transaction deleting or forgetting gallery `gid`: its life ends as that commits.
  _end(gid) {
    const id = String(gid);
    this.library._afterCommit(() => { this._ends.set(id, (this._ends.get(id) ?? 0) + 1); this._setAside(id); });
  }
  // What is under way for the gallery of id `id`, which has ended, set aside until it is over.
  _setAside(id) {
    for (const runs of [this._placing, this._describing, this._writing]) {
      const run = runs.get(id);
      if (!run) continue;
      runs.delete(id);
      this._endedWork.set(id, [...(this._endedWork.get(id) ?? []), run]);
      run.catch(() => {}).then(() => {
        const left = (this._endedWork.get(id) ?? []).filter(r => r !== run);
        if (left.length) this._endedWork.set(id, left); else this._endedWork.delete(id);
      });
    }
  }
  // A write of pictures of gallery `gid`'s own under way (`run`: library.js _derive), or of its overlay's source.json
  // (linked.js overlayFor), as long as it is: what it leaves in the gallery's folder or overlay — a picture written
  // that it couldn't record, the gallery deleted meanwhile — is gone before that folder or overlay is deleted
  // (_underWay). Resolves as `run` does.
  ownWrite(gid, run) {
    const id = String(gid);
    const runs = this._ownWrites.get(id) ?? new Set();
    this._ownWrites.set(id, runs.add(run));
    run.catch(() => {}).then(() => { runs.delete(run); if (!runs.size && this._ownWrites.get(id) === runs) this._ownWrites.delete(id); });
    return run;
  }
  // Everything under way for galleries of id `gid` — the one the id has now, and those that ended — over, done or
  // failed: a deleted gallery's folder, archive or overlay, or the place a gallery left, is deleted only after it.
  async _underWay(gid) {
    const id = String(gid);
    await Promise.all([this._placing.get(id), this._describing.get(id), this._writing.get(id), ...(this._endedWork.get(id) ?? []),
      ...(this._ownWrites.get(id) ?? [])].filter(Boolean).map(r => r.catch(() => {})));
  }
  // Folder `abs`, made now, reserved for gallery `gid` (folder-store.js reserveIn) with its metadata as
  // the index has it (or `meta`, when it isn't stored yet): its place, held as the reservation made it
  // (`token` the publication of its first generation).
  _reserveAt(abs, gid, meta = null) {
    const lib = this.library;
    const named = titles.migrateTitle({ ...(meta || lib._metaGet(gid) || {}), galleryId: String(gid) });
    return reserveIn(abs, String(gid), lib.folders._me(), JSON.stringify(named, null, 2), { hide: (dir) => lib._hide(dir) });
  }

  // ── Hooks the library calls ──
  // A page stored: settled once its pages stop changing for a moment — at once every PUBLISH_EVERY
  // pages, so a download in progress is published as it goes (D12). An archived gallery's wait in
  // staging for its lifecycle points (settle, flush): each addition to it is a new directory.
  pageStored(gid) {
    const n = this._changed(gid);
    if (!this._archived(gid)) this.schedule(gid, n % PUBLISH_EVERY === 0 ? 0 : this.placeDelay);
  }
  // Gallery `gid` changed once more since its last publication: how many times, now.
  _changed(gid) { const n = (this._changes.get(String(gid)) || 0) + 1; this._changes.set(String(gid), n); return n; }

  // Inside the library's transaction dropping a page whose original was `orig` (in the gallery's
  // folder or archive): a file in the folder retires (deleted once a publication no longer names it:
  // _retireIn); an archive loses it at its next settle (a new directory without it, or rewritten whole).
  pageRemoved(gid, orig) {
    const row = this._row(gid);
    if (!row) return;
    if (orig?.at === 'x') { this._pend(row.gid); this._later(() => this.scheduleDescribe(row.gid)); return; }   // its source keeps it
    if (row.format !== 'folder') this._toUnpack(row.gid);
    else if (orig?.entry) this._retireIn(row.path, String(orig.entry), orig, row.gid);
    this._pend(row.gid);
    this._later(() => this.schedule(row.gid));
  }

  // Inside the library's transaction dropping a file of the gallery's own (`rel`: its name in the
  // gallery's folder; `recorded` { size, mtime } as its reference had it): one staged for it goes once
  // that commits; one in its folder retires (deleted once a publication no longer names it); its archive
  // loses it at its next settle.
  ownDropped(gid, rel, recorded = null) {
    const lib = this.library;
    const id = String(gid);
    const staged = lib._s('SELECT file FROM staged_own WHERE gid = ? AND rel = ?').get(id, rel);
    if (staged) {
      lib._s('DELETE FROM staged_own WHERE gid = ? AND rel = ?').run(id, rel);
      lib._dropStaged(staged.file);
    }
    const row = this._row(id);
    if (!row) return;
    if (row.format !== 'folder') {
      this._toUnpack(id);
      this._later(() => this.schedule(id));
    } else if (!staged) {
      this._retireIn(row.path, rel, recorded, id);
      this._pend(id);
    }
  }

  // A picture of its own for gallery `gid` (`rel`: translated/0001.png…) written to staging when the
  // gallery is kept in an archive in the gallery format, or its library folder can't be written to now
  // — added to the archive or moved into its folder at its next settle, read from staging until then:
  // its staging file (`<gid>/own-<random>.<ext>`). Null for a gallery whose pictures go in its folder
  // now (or an archive added by hand, unpacked first: home()).
  async stageOwn(gid, rel, blob) {
    const id = String(gid);
    const row = this._row(id);
    const archived = row && row.format !== 'folder' && await this._inFormat(row) !== false;   // staged too when it can't be told
    if (!archived && this.library.folders.writable(this.rootFor(id))) return null;
    const file = this.library._stagedName(id, `own-${crypto.randomBytes(5).toString('hex')}${path.posix.extname(rel)}`);
    await this.library._writeStaged(file, new Uint8Array(await blob.arrayBuffer()), 'pictures');
    return file;
  }

  // A name for a picture of gallery `gid`'s own at `rel` (translated/0001.png…) to be staged under: `rel`
  // itself unless one of its records, a file retiring, or one staged already has it (its folder can't
  // be checked now: the move into it chooses again should a file be there by then, _moveOwnIn); an
  // archive's entries are replaced by name, so there it is always `rel`.
  stagedName(gid, rel) {
    const lib = this.library, id = String(gid);
    const row = this._row(id);
    if (!row || row.format !== 'folder') return rel;
    const taken = (name) => lib._s('SELECT 1 FROM retiring WHERE dir = ? AND name = ?').get(row.path, name)
      || lib._s('SELECT 1 FROM staged_own WHERE gid = ? AND rel = ?').get(id, name)
      || lib._pageRows(id).some(r => r.record.includes(JSON.stringify(name))) || JSON.stringify(lib._coverGet(id) ?? null).includes(JSON.stringify(name));
    let name = rel;
    while (taken(name)) name = rel.replace(/(\.[^./]*)$/, `-${crypto.randomBytes(5).toString('hex')}$1`);
    return name;
  }

  // Inside the library's transaction recording a picture stageOwn staged: it takes the place of one
  // staged for the same file before (whose staging file goes), and the gallery settles in due course.
  ownStaged(gid, rel, file, size) {
    const lib = this.library;
    const old = lib._s('SELECT file FROM staged_own WHERE gid = ? AND rel = ?').get(String(gid), rel);
    if (old && old.file !== file) lib._dropStaged(old.file);
    lib._s('INSERT OR REPLACE INTO staged_own (gid, rel, file, size) VALUES (?, ?, ?, ?)').run(String(gid), rel, file, size);
    this._pend(gid);
    if (!this._archived(gid)) this._later(() => this.schedule(gid));
  }

  _stagedOwn(gid) { return this.library._s('SELECT rel, file, size FROM staged_own WHERE gid = ?').all(String(gid)); }
  // Gallery `gid`'s files waiting to retire: [{ dir, name, size, mtime, seq }].
  _retiring(gid) { return this.library._s('SELECT rowid AS seq, dir, name, size, mtime FROM retiring WHERE gid = ?').all(String(gid)); }

  // Inside a transaction writing a gallery's metadata: its descriptions follow in due course, and —
  // when it joined or left a series (`grouping`) — its folder or archive moves at its next settle. A
  // folder placed by hand otherwise stays where it is.
  metaChanged(gid, { grouping = false } = {}) {
    const id = String(gid);
    const row = this._row(id);
    if (!row) return;
    this._pend(id);
    if (grouping) this._regroupWanted.add(id);
    this._later(() => { if (grouping) this.schedule(id); this.scheduleDescribe(id); });
  }

  // Inside a transaction changing what was made from a gallery's pages (a translation, study
  // layers) or its cover: its descriptions follow in due course.
  describeLater(gid) {
    const id = String(gid);
    if (!this._row(id)) return;
    this._pend(id);
    this._later(() => this.scheduleDescribe(id));
  }

  // Gallery `gid` has something to catch up on (inside the caller's transaction when there is one, which
  // then passes the commit gate for it — library.js _heldCheck — unless it is the library's own placement
  // of what was committed before: _ownTx).
  _pend(gid) {
    if (!this.library._inTx?.own) this.library._inTx?.changed.add(String(gid));
    this.library._s('UPDATE files SET pending = 1 WHERE gid = ? AND pending = 0').run(String(gid));
    this._touched.add(String(gid));
    this.used(gid);
  }
  // Pictures were removed from its archive: its next settle adds to it or rewrites it.
  _toUnpack(gid) { this.library._s('UPDATE files SET unpack = 1 WHERE gid = ? AND unpack = 0').run(String(gid)); }
  // Gallery `gid` was used just now — changed, or opened in the reader (library.js): its archiving
  // waits another archiveAfter. Written at most once an hour.
  used(gid) {
    const now = Date.now();
    this.library._s('UPDATE files SET used_at = ? WHERE gid = ? AND (used_at IS NULL OR used_at < ?)').run(now, String(gid), now - HOUR);
  }
  // Its series' series.json too (the series' first gallery keeps it).
  _pendOwner(gid) {
    const owner = this._ownerOf(gid);
    if (!owner || String(owner.galleryId) === String(gid)) return;
    this._pend(owner.galleryId);
    this._later(() => this.scheduleDescribe(owner.galleryId));
  }
  // `fn` once the caller's transaction commits (at once outside one).
  _later(fn) { if (this.library._inTx) this.library._afterCommit(fn); else fn(); }

  // Inside the library's transaction deleting `gid` — before its pages and cover go: what it recorded
  // writing is read from them. Refused, with the transaction, while the library folder its files are in
  // can't be written to now (plan D3, principle 8: folders.js reach for 'write' — BackendError
  // 'unavailable', `reason` the folder store's refusal, 'unavailable', 'other-library' or 'not-owned';
  // `folder` its id), so a deletion is never left for a folder that comes back (T12). Its own folder or
  // archive is recorded for deletion by the same transaction (_deletingIn) and deleted by name once that
  // commits (applyDeletions). A linked gallery's source is never deleted: it is noted as removed
  // (folders.js removedIn), and its overlay deleted once that note is in removed.json (folders.js
  // publishRemoved). A gallery forgotten (`keep`: its library folder removed from the library) keeps
  // its files. `refuse` false: the library's own clean-up (a transfer that came to nothing), never
  // refused — its folder is deleted once it can be.
  deleteIn(gid, { refuse = true } = {}) {
    const lib = this.library;
    const id = String(gid);
    const row = this._row(id);
    const keep = this.keep.has(id);
    if (row && !keep && refuse) {
      const { root } = this._split(row.path);
      const opened = lib.folders.reach(root, 'write');
      if (opened.status !== 'ok') {
        throw Object.assign(new BackendError('unavailable', `the library folder of gallery ${id} can't be written to now`), { reason: opened.status, folder: root });
      }
    }
    if (!keep) this._end(id);   // a gallery forgotten with its folder ends there too (folders.js _forget); one read again doesn't
    for (const s of this._stagedOwn(id)) lib._dropStaged(s.file);
    lib._s('DELETE FROM staged_own WHERE gid = ?').run(id);
    const linked = !keep && !!row?.source;
    if (row && !keep && !linked) this._deletingIn(row);
    const stamp = this._stamp(id);   // what its overlay's deletion is weighed by (folders.js removedIn)
    lib._s('DELETE FROM stamps WHERE gid = ?').run(id);
    this._ungroup(id);
    lib._s('DELETE FROM retiring WHERE gid = ?').run(id);   // those of its folder go with it; the rest stay with what holds them
    if (!row) return;
    lib._s('DELETE FROM files WHERE gid = ?').run(id);
    const { root } = this._split(row.path);
    if (linked) lib.folders.removedIn(root, id, row.path, this.sourceOf(row), stamp);
    lib._afterCommit(() => {
      this._forget(row.path);
      if (linked) lib.folders.publishRemoved(root).catch(() => {});
      else if (!keep) this.applyDeletions({ root }).catch(() => {});
    });
  }

  // Whether `row` is a folder claimed for a gallery the library hasn't — no metadata, stat record, page or picture of
  // it — with nothing under way for it, nor a gallery arriving under its id (a transfer claims first): what a picture
  // of its own written as its gallery was deleted claimed before S34 (review 11 A5: "Gallery <id>", its descriptions
  // only), which a check lets go as a deletion does (scan.js).
  stray(row) {
    const lib = this.library, id = String(row.gid);
    return !row.source && !lib._metaGet(id) && !lib._statGet(id) && !lib._pageCount(id) && !this._stagedOwn(id).length
      && ![this._placing, this._describing, this._writing, this._ownWrites].some(m => m.has(id)) && ![...lib._transfers.values()].some(s => s.gid === id);
  }

  // Inside the caller's transaction: gallery `row`'s own folder or archive (as `files` has it) recorded
  // for deletion (`deleting`) — a folder with the files the index recorded writing there (its records',
  // and those waiting to retire), an archive whole, with its size and modification time as Shiori last
  // wrote it (F6), or as an unpack read it (`unpacked`: { size, mtime, took }, one not in the gallery
  // format, with the entries the unpack took: _unpack) — so the intent outlives a close or a crash (N2).
  _deletingIn(row, unpacked = null) {
    const lib = this.library;
    let named = unpacked ? JSON.stringify({ size: unpacked.size, mtime: unpacked.mtime, unpacked: true, took: unpacked.took })
      : row.zip_size != null ? JSON.stringify({ size: row.zip_size, mtime: row.zip_mtime }) : null;
    if (row.format === 'folder') {
      const files = new Map(this._recorded(row.gid).map(f => [f.name, f]));
      for (const r of lib._s(`SELECT name, size, mtime FROM retiring WHERE dir = ? AND name <> ''`).all(row.path)) files.set(r.name, { name: r.name, size: r.size, mtime: r.mtime });
      named = JSON.stringify([...files.values()]);
    }
    const stamp = lib._s('SELECT stamp FROM stamps WHERE gid = ?').get(String(row.gid))?.stamp ?? null;
    const epoch = lib._s('SELECT epoch FROM roots WHERE id = ?').get(this._split(row.path).root)?.epoch ?? null;
    lib._s('INSERT OR REPLACE INTO deleting (dir, gid, files, unfound, stamp, epoch) VALUES (?, ?, ?, 0, ?, ?)').run(row.path, String(row.gid), named, stamp, epoch);
  }
  // The files gallery `gid`'s records name in its folder (its pages, what was made from them, its
  // covers), as the index recorded writing them (recordedFiles): [{ name, size, mtime }].
  _recorded(gid) {
    const lib = this.library;
    return [...recordedFiles(lib._pageRows(gid), lib._coverGet(gid))].map(([name, [size, mtime]]) => ({ name, size, mtime: mtime || null }));
  }
  // The galleries' folders and archives waiting to be deleted (`deleting`), of library folder `root`
  // alone when it is given: [{ dir, gid }], `dir` a path as `files` has them — those `unfound` aside,
  // which are looked for where they are (F4), not at their place (a removal is owed them too: folders.js).
  deletingIn(root = null) { return this._deletingRows(root).filter(d => !d.unfound); }
  // The folders and archives of library folder `root` waiting to retire that no gallery has any more
  // (`retiring` rows without one: _retire), as [{ dir }].
  retiringIn(root) { return this.library._s('SELECT DISTINCT dir FROM retiring WHERE gid IS NULL').all().filter(r => this._split(r.dir).root === root); }
  _deletingRows(root = null) {
    return this.library._s('SELECT dir, gid, files, unfound, misses, stamp, epoch, ruled FROM deleting').all().filter(d => root == null || this._split(d.dir).root === root);
  }
  // What waits to be deleted (`deleting`) deleted, one at a time — of library folder `root` alone, when
  // given — each while its library folder may be written to (`work` as folders.js writable): a folder by
  // name (folder-store.js deleteGalleryIn), then — once it holds no file — whole, with the library's own
  // delete (Windows', so an Explorer window showing it steps out); an archive whole while its
  // descriptions name the gallery (_whose: never one describing none, added by hand) and it is as Shiori
  // wrote it (_archiveUnchanged: one the person added to stays, theirs — F6); then its series' folder,
  // once nothing but series.json is left there (_tidy). A row goes once that is done, or once its
  // folder or archive is found another's or no one's (nothing deleted then); one found gone is kept
  // `unfound` until a check of its library folder, or its removal, has ended (F4: deletedFound,
  // forgetUnfound; scan.js finishUnfound); one that
  // can't be done now stays — tried again at the next start, when its folder is shown or taken back, at
  // its folder's next check, and by its removal, which doesn't forget a folder still owed one. Resolves
  // whether none of `root`'s waits. One at a time in each library folder (_queued): a deletion waiting for its
  // gallery's work there (_deleteOne) keeps no other folder's deletions waiting, nor a check of another folder
  // (S34: never on the deleted gallery's drive).
  applyDeletions({ root = null, work = null } = {}) {
    const roots = root != null ? [root] : [...new Set([...this._deletions.keys(), ...this._deletingRows().map(d => this._split(d.dir).root)])];
    return Promise.all(roots.map(r => this._queued(r, () => this._applyDeletions(r, work)))).then(done => done.every(Boolean));
  }
  async _applyDeletions(root, work) {
    for (const d of this._deletingRows(root)) await this._deleteOne(d, d.dir, work);
    return !this.deletingIn(root).length;
  }
  // `fn` once the deletions under way in library folder `root` are over, and the next of them meanwhile.
  _queued(root, fn) {
    const run = (this._deletions.get(root) ?? Promise.resolve()).then(fn);
    const settled = run.catch(() => {});
    this._deletions.set(root, settled);
    settled.then(() => { if (this._deletions.get(root) === settled) this._deletions.delete(root); });
    return run;
  }
  // Every deletion under way, over.
  async _deleted() { await Promise.all(this._deletions.values()); }
  // Deletion `d` (its `deleting` row) done at `rel` (a path as `files` has them: where the row has it, or
  // where a check met a folder or archive naming its gallery — `folder`: whether that is a folder), while
  // that library folder may be written to.
  async _deleteOne(d, rel, work, folder = null) {
    const lib = this.library;
    const at = this._split(rel).root;
    const abs = lib.folders.writable(at, work) && this._at(rel);
    if (!abs) return;
    // A publication or settle of the gallery begun before its deletion lands first: what was under way
    // for it ends at its next question (still), so its folder isn't written again once it is deleted (S8: a
    // deleted gallery came back from a manifest its publication under way wrote after the deletion).
    await this._underWay(d.gid);
    // Its record as it is once that is over: a write of the gallery's own that landed after the deletion recorded
    // the archive recorded what it left there (_wroteArchive).
    d = this._deletingRows().find(r => r.dir === d.dir);
    if (!d) return;
    // Never the place a gallery's row points at now: that is the gallery's (S34; review 11 A3 had a check under way
    // point a gallery made again at its deleted predecessor's folder) — the deletion recorded there is let go.
    if (lib._s('SELECT 1 FROM files WHERE path = ?').get(rel)) {
      if (rel === d.dir) lib._s('DELETE FROM deleting WHERE dir = ?').run(d.dir);
      return;
    }
    const recorded = d.files == null ? null : JSON.parse(d.files);
    // Met at the other kind of place than its row's — the other app unpacked the archive the gallery was
    // in into a folder beside it (D17), or archived its folder — whose files the row never recorded: done
    // there by that place's own manifest alone (gallery-manifest.js galleryDeletion, foreignEntries `met`).
    const met = folder != null && folder !== Array.isArray(recorded);
    const named = met ? null : recorded;
    const archive = met ? !folder : !Array.isArray(named);
    // Its place held, at the token the deletion recorded (hold, S29a's rule 3): one made before another app
    // took the folder over, which published the gallery there since (one app changes a folder's galleries at a
    // time), is dropped — that app's version stands, nothing of it is deleted, the folder's next check joins it
    // again, reported once ('changed-both') — and so is one of the place a moved gallery left, should a
    // publication have reached it since.
    const whose = await this.hold(d.gid, { rel, known: d.stamp ?? null,
      deletion: { epoch: d.epoch ?? null, forget: () => lib._s('DELETE FROM deleting WHERE dir = ?').run(d.dir) } });
    if (whose.kind === 'dropped') return;
    let done;
    if (archive) {
      // An archive: not there only as the shared rule takes it (_whose: not while its drive is away); one
      // that can't be read now, or told as Shiori left it, tried again (S21) — but one reached through a link
      // (a link to a file: the person's, never read through) is left as it is and reported, and that ends it
      // (S30, as a folder holding a link: deleteGalleryIn).
      if (whose.kind === 'missing' || (whose.kind === 'conflict' && whose.found != null)) done = 'missing';
      else if (whose.kind === 'unreadable') done = whose.link ? await this._leftBehind(at, d, rel, work) : false;
      else if (whose.kind !== 'ok' || (whose.place.undescribed && !named?.unpacked)) done = true;
      else {
        const own = await this._archiveUnchanged(abs, named, met);
        done = own == null ? false : own ? await this._discard(abs) : await this._leftBehind(at, d, rel, work);
      }
    } else {
      done = await deleteGalleryIn(abs, d.gid, named).catch(() => false);
      // Left with nothing but empty folders, it goes whole, as Explorer deletes (remove.js); one still
      // holding files Shiori didn't name keeps them, and is left — theirs (_leftBehind). Whether it holds
      // any, and whether it is gone, are told as the shared rule takes "not found" (holdsFile, _delete):
      // with its drive away, nothing is concluded, and the deletion is tried again (review 5 F2).
      if (done === 'left') done = await this._leftBehind(at, d, rel, work);
      else if (done === true) done = await holdsFile(abs).then((held) => held || this._delete(abs), () => false);
    }
    // Gone for a gallery still in the library — the place it left (an archive it was unpacked from, which
    // the other app may have deleted first: review 7 B6) — is done: only a deleted gallery's is looked for.
    if (done === 'missing' && !this._row(d.gid)) {
      if (!d.unfound) lib._s('UPDATE deleting SET unfound = 1 WHERE dir = ?').run(d.dir);
      return;
    }
    if (!done) return;
    lib._s('DELETE FROM deleting WHERE dir = ?').run(d.dir);
    await this._tidy(path.dirname(abs)).catch(() => {});
  }
  // Deletion `d`, its gallery's folder or archive not where its row has it, done at `rel`, where a check
  // met one naming the gallery (F4; `folder`: whether it is a folder): deleted as it would have been where
  // it was, never adopted.
  deletedFound(d, rel, work, folder) {
    return this._queued(this._split(rel).root, () => this._deleteOne(d, rel, work, folder));
  }
  // What waited `unfound` in library folder `root` once a look at it ended (a check, or its removal's:
  // scan.js finishUnfound), as folder-lifecycle.js unfoundEnd weighs each: those it met (`met`: their
  // `dir`s) kept until they are done where it met them; the rest forgotten when it ruled them out
  // (`whole`), else counted, and given up after a few such looks (review 7 A1).
  // Every deletion waiting `unfound` is weighed at every folder's look (S41): another folder's whole look that didn't meet
  // it rules that folder out (`ruled`, kept with the deletion's row, written only when it changes), and it is given up only
  // once its own folder and every other it may still be in ruled it out — which those are is told without a call on any
  // of them (folders.js unfoundMayBeIn, S42 B), and only when one waits so.
  // A folder's removal looks as a check does (scan.js finishUnfound) and rules its own folder out as its whole look
  // does, and no more (S42 C; S41's removal gave its own folder's deletions up by that look alone, and a deleted gallery
  // moved by hand into another folder came back at that folder's check): one every other folder it may be in ruled out
  // is forgotten, any other stays recorded — the removal doesn't wait for it, its folder leaves the library — and is
  // weighed by the other folders' looks, its own folder counted only while it is the library's.
  endUnfound(root, met, whole) {
    const waiting = this._deletingRows().filter(d => d.unfound);
    if (!waiting.length) return;
    const need = this.library.folders.unfoundMayBeIn().map(String);
    for (const d of waiting) {
      const at = this._split(d.dir).root, own = at === root;
      const end = lifecycle.unfoundEnd({ met: met.has(d.dir), whole, misses: d.misses, own, at: root, ruledOut: d.ruled ? JSON.parse(d.ruled) : [],
        need: [...new Set([...(this.library.folders.has(at) ? [String(at)] : []), ...need])] });
      if (end === 'forget') this.library._s('DELETE FROM deleting WHERE dir = ?').run(d.dir);
      else if (typeof end === 'number') this.library._s('UPDATE deleting SET misses = ? WHERE dir = ?').run(end, d.dir);
      else if (end !== 'keep') this.library._s('UPDATE deleting SET ruled = ? WHERE dir = ?').run(JSON.stringify(end.ruledOut), d.dir);
    }
  }
  // Whether archive `abs` may be deleted whole (F6): as Shiori last wrote it (`recorded`: its size and
  // modification time; none for an archive written before S10), and holding nothing of the person's
  // (_foreignIn) — a file they added stays theirs even once Shiori has added to the archive since; or,
  // one an unpack let go (`recorded.unpacked`), as the unpack read it and holding nothing but what it
  // took (`recorded.took`) — a file the person put in it stays theirs (review 5 F1); `met`, one a folder's
  // deletion met in its place, by its manifest alone (_foreignIn). Null when that can't be told now (a read
  // of it failed: principle 6 — never taken for the person's edit, S21).
  async _archiveUnchanged(abs, recorded, met = false) {
    try {
      if (recorded) {
        const st = await disk.stat(abs);
        if (!format.unchanged(recorded, { size: st.size, mtime: st.mtimeMs })) return false;
      }
      const dir = await this._directory(abs);
      if (recorded?.unpacked) {
        const took = new Set(recorded.took);
        return [...dir.keys()].every(name => took.has(name));
      }
      return !(await this._foreignIn(abs, dir, met)).length;
    } catch { return null; }
  }
  // The entries of archive `file` (its directory `dir`) that aren't Shiori's, by its own manifest
  // (gallery-manifest.js foreignEntries; `met`: one a folder's deletion met in its place): the person's.
  // One whose manifest is damaged holds nothing known to be Shiori's.
  async _foreignIn(file, dir, met = false) {
    const at = dir.get(content.MANIFEST_FILE);
    const read = at ? format.parseManifest(String(await readEntry(file, at)), { archive: true }) : null;
    return read?.kind === 'corrupt' ? [...dir.keys()] : format.foreignEntries(dir, read?.kind === 'ok' ? read.value : null, { met });
  }
  // Whether gallery `gid`'s archive `file` is as Shiori last wrote it, by the size and modification time
  // it noted then (_wroteArchive; one written before S10, with none noted, counts as such).
  _asRecorded(gid, file) {
    const r = this._row(gid);
    if (r?.zip_size == null) return true;
    const st = disk.statSync(file, { throwIfNoEntry: false });
    return !!st && format.unchanged({ size: r.zip_size, mtime: r.zip_mtime }, { size: st.size, mtime: st.mtimeMs });
  }
  // An archive's size and modification time noted as Shiori has just written it (F6; `st`: as read
  // before a rename that put it in place): on its gallery's row (`row`, as the write read it) — or, that gallery
  // deleted while the write was under way (`life`), on its deletion's, which waits for the write (_deleteOne): the
  // archive it deletes is as Shiori left it.
  _wroteArchive(gid, row, life, st = disk.statSync(this._abs(row.path))) {
    const lib = this.library;
    if (this.still(life)) { lib._s('UPDATE files SET zip_size = ?, zip_mtime = ? WHERE gid = ?').run(st.size, st.mtimeMs, String(gid)); return; }
    const was = JSON.parse(lib._s('SELECT files FROM deleting WHERE dir = ? AND gid = ?').get(row.path, String(gid))?.files ?? 'null');
    if (was && !Array.isArray(was) && !was.unpacked) lib._s('UPDATE deleting SET files = ? WHERE dir = ?').run(JSON.stringify({ size: st.size, mtime: st.mtimeMs }), row.path);
  }
  // What a deletion left in its gallery's folder or archive (`d`, its `deleting` row, or `{ gid: null }`
  // for a folder a retirement left: _retire; `rel`, where it was done, in library folder `root`) — files
  // Shiori didn't make, or changed since it wrote them; an archive the person added to, whole — stays
  // the person's, never joining the library as a gallery of its own: every title a check would find
  // there (an archive: itself) is noted as removed in the folder's removed.json, as it is now (folders.js
  // noteRemovedIn), and the place is reported once on its Needs attention list ('left', an item kept
  // until dismissed). Resolves whether that is done (false: tried again with the deletion or retirement,
  // which a check meanwhile leaves alone).
  async _leftBehind(root, d, rel, work) {
    const lib = this.library;
    const { rest } = this._split(rel);
    try {
      await lib.folders.noteRemovedIn(root, rest, { work });
    } catch { return false; }
    lib.folders.note(root, { reason: 'left', path: rest, gid: d.gid }, { event: true });
    lib._push('control', { type: 'FOLDERS_CHANGED' });
    return true;
  }
  // Inside the transaction forgetting library folder `root`: what waited to be deleted there stays — but a deletion
  // waiting `unfound`, which stays recorded: the gallery's folder may be in another library folder, whose looks weigh it
  // (S42 C).
  forgetDeletionsIn(root) {
    for (const d of this.deletingIn(root)) this.library._s('DELETE FROM deleting WHERE dir = ?').run(d.dir);
  }

  // Folder or archive `rel` deleted for gallery `gid` (_remove) only when it is the gallery's own by
  // what it holds: never one another gallery's description names, or none does — a folder put at the
  // gallery's old place by hand, or another library's on a drive given the same letter (F01). A linked
  // gallery's overlay its removal note owes (`note`: { stamp, epoch }, as the deletion or move recorded it),
  // and a linked gallery's left as the library is cleared (no note: the person's, whatever it holds) — once what was
  // under way for its gallery is over (_underWay: a check writing its overlay's source.json, a publication, a picture
  // of its own), as a deleted gallery's folder is (_deleteOne), so what that wrote goes with it (S35). Its
  // place held as that recorded it (hold, S29a's rule 3): one holding a publication made since — another
  // app's, before which the gallery was let go — stays, reported.
  async _removeOwn(rel, gid, work = null, { stamp = null, epoch = null } = {}) {
    await this._underWay(gid);
    const whose = await this.hold(gid, { rel, known: stamp, deletion: { epoch, forget: () => {} } });
    // Never the place a gallery's row points at now (one joined from it again meanwhile: S34).
    if (this.library._s('SELECT 1 FROM files WHERE path = ?').get(rel)) return;
    if (whose.kind === 'ok' && !whose.place.undescribed) await this._remove(rel, work);
  }
  // Whose `rel` (a gallery's folder or archive, as the index keeps it) is now, by what it holds (principle
  // 2: folder-store.js whoseIn, through this library's cache of archives' directories and its removal
  // notes; it, or its library folder as itself, can't be reached now: 'unreadable'). For what reads a
  // gallery's place, or finds one; every change there holds it first (hold).
  async _whose(rel, gid) {
    const abs = this._at(rel);
    if (!abs) return contract.unreadable('its library folder can\'t be reached as itself');
    return whoseIn(abs, String(gid), this._looks(rel));
  }
  // How this library reads place `rel`: an archive's directory through its cache (_directory), a removal note
  // from its reading of removed.json (folders.js noted).
  _looks(rel) {
    const { root, rest } = this._split(rel);
    return { directory: (f) => this._directory(f), noted: () => this.library.folders.noted(root, rest) };
  }
  // This library's stamp of gallery `gid`: the token it last published or read it at there (null for none).
  _stamp(gid) { return this.library._s('SELECT stamp FROM stamps WHERE gid = ?').get(String(gid))?.stamp ?? null; }

  // ── A gallery's place held (S31) ──
  // Gallery `gid`'s place held for a change there: the gateway every operation that writes into, moves, unpacks,
  // archives into or deletes at a gallery's place passes first (and a check meeting another publication of a
  // gallery with something waiting here), the only caller of the adapter's folder-store.js placeIn — where whose
  // version the place holds is weighed (gallery-manifest.js whoseVersion). `rel`: the place, as the index keeps
  // it (the gallery's own by default); `known`: this library's stamp of it (the gallery's: _stamp); `ask(view)`:
  // how the place is asked — placeIn by default, a publication's through the folder store contract (its
  // Root.gallery: folder-store.js). Where another publication is there — another app's since this library last
  // read it, or any where it has no stamp — the folder's version stands (_stands): what waited here for the
  // gallery is dropped and reported once, or, nothing of it waiting, it is read again from there, nothing
  // reported — and the place is held again, so the operation goes on from the folder's version. One read there and
  // found damaged ('corrupt', 'missing-file') is no version to stand (T08): held over it (`over`; `damaged` its
  // reason, for a check to report), what waits is published over it. Resolves the answer — 'ok' (with `place`, or through the contract its `dir`), 'missing',
  // 'conflict', 'unreadable' — 'unreadable' too where the folder's version can't be read now: nothing is decided,
  // the operation waits or is refused, and is tried again. `deletion`: the place is to be deleted — a deletion's
  // `deleting` row, a linked gallery's overlay its removal note owes (`epoch`: the claim's counter its folder was
  // held at as the deletion was made, null for one recorded before S29a; `forget()`: its record dropped, inside
  // the transaction that reports it). That is S29a's rule 3: one made before another app took the folder over that
  // meets a publication made there since is dropped ('dropped': nothing deleted, reported once, the gallery joins
  // again as the folder has it); one made since the take-back takes the gallery whatever its place holds; and a
  // place a gallery left (a move's old folder, archive or overlay: the gallery still in the library) that holds a
  // publication made since the move read it is never deleted ('dropped'). `standing`: asked by the gallery's own stand
  // under way (scan.js folderStands, letting go what it retired) — where the folder's version would stand again, it
  // answers 'unreadable' instead: a stand never waits for itself (S39: _standOnce).
  async hold(gid, { rel = this._row(gid)?.path, known, deletion = null, ask = null, standing = false } = {}) {
    const lib = this.library;
    const id = String(gid);
    const life = this.life(id);
    const abs = rel != null && this._at(rel);
    if (!abs) return contract.unreadable('its library folder can\'t be reached as itself');
    const asked = ask ?? ((view) => placeIn(abs, id, { ...view, writer: lib.folders._me(), ...this._looks(rel) }));
    const at = await asked({ known: known === undefined ? this._stamp(id) : known });
    // One its series command's drop left to stand (S37: dropIn) stands by the folder's version first, whatever its place holds.
    if (at.kind !== 'theirs' && !(at.kind === 'ok' && !deletion && this._dropped(id))) return at;
    if (!deletion && !this.still(life)) return contract.unreadable(`gallery ${id} was deleted meanwhile`);
    if (deletion) {
      const { root, rest } = this._split(rel);
      const before = deletion.epoch != null && deletion.epoch !== lib._s('SELECT epoch FROM roots WHERE id = ?').get(root)?.epoch;
      if (!before && !this._row(id)) return { ...at, kind: 'ok' };   // the person's, since the take-back
      lib._tx(() => {
        deletion.forget();
        lib.folders.note(root, { reason: 'changed-both', path: rest, gid: id }, { event: true });
      });
      return { kind: 'dropped' };
    }
    if (standing) return contract.unreadable(`gallery ${id} is standing by its folder's version now`);
    // What the first look saw (S40): a manifest at the place, whoever's (`seen`), and whether another writer's (`theirs`).
    // (Asked through the folder store contract — a publication — the answer carries the token itself: S41.)
    const look = { seen: at.kind === 'theirs' || !!at.place?.token || !!at.token, theirs: at.kind === 'theirs' };
    const stood = await this._stands(id, look).catch(() => false);
    if (!this.still(life)) return contract.unreadable(`gallery ${id} was deleted meanwhile`);
    if (stood?.damaged) return { ...await asked({ known: this._stamp(id), over: at.token }), damaged: stood.damaged };
    const again = stood ? await asked({ known: this._stamp(id) }) : null;
    // A hold whose first look saw a manifest never goes on over a place that shows none when it asks again, whoever's
    // stand answered it (S40: a second asker takes the first stand's answer, _standOnce, though that stand may have seen
    // less).
    if (again?.kind === 'ok' && look.seen && (again.place ? !again.place.token : again.token === null)) return contract.unreadable(`the manifest of gallery ${id} seen a moment ago isn't found now`);
    return again && again.kind !== 'theirs' ? again : contract.unreadable(`the folder's version of gallery ${id} can't be read now`);
  }
  // ── A series command weighed as one (S32, review 9 B1) ──
  // Inside the command's transaction (library.js seriesCommand): the galleries it changed that have a place in a
  // library folder (`gids`) made one group — with every gallery of a group one of them is in already, so two
  // commands sharing a gallery are weighed together.
  groupIn(gids) {
    const lib = this.library;
    const placed = [...new Set(gids.map(String))].filter(g => this._row(g));
    if (placed.length < 2) return;
    const grp = crypto.randomBytes(6).toString('hex');
    for (const old of new Set(placed.map(g => this._groupOf(g)).filter(Boolean))) {
      for (const { gid } of lib._s('SELECT gid FROM together WHERE grp = ?').all(old)) placed.push(gid);
    }
    // (One its group's drop left to stand keeps that: `dropped`.)
    for (const g of new Set(placed)) lib._s('INSERT OR REPLACE INTO together (gid, grp, dropped) VALUES (?, ?, (SELECT dropped FROM together WHERE gid = ?))').run(g, grp, g);
  }
  _groupOf(gid) { return this.library._s('SELECT grp FROM together WHERE gid = ?').get(String(gid))?.grp ?? null; }
  // A series command's drop is whole (S37). Inside the transaction that drops gallery `first`'s waiting change for the
  // folder's version (scan.js folderStands), before its own row goes: every other gallery of its group still waiting
  // (`gids`) left to stand by the folder's version too — read again then, or, where it can't be now, at its next
  // settle, publication or check (hold; scan.js refreshGallery holds every one left so). Only one still of `first`'s
  // group as the transaction reads it (S38): one published since and grouped again by a new command is that command's
  // (a group merged by a later command is `first`'s still, and stands with it).
  dropIn(gids, first) {
    for (const g of gids) this.library._s('UPDATE together SET dropped = 1 WHERE gid = ? AND grp = (SELECT grp FROM together WHERE gid = ?)').run(String(g), String(first));
  }
  // Whether gallery `gid` was left to stand so.
  _dropped(gid) { return !!this.library._s('SELECT dropped FROM together WHERE gid = ?').get(String(gid))?.dropped; }
  // Gallery `gid`, left to stand with no version there to stand by (S38: gallery-manifest.js dropBasis 'none' — an
  // earlier version's folder never republished, an overlay never described), settled: out of its group, its flag with
  // it, its series links and those of the galleries it links tidied against the galleries as they now stand (library.js
  // _tidyLinks), and what waits of it published as any change to its place is — in due course, and at once by the work
  // under way that held it. Its publication is due whatever the tidy meets (S39: one gallery's tidy refused is passed
  // over, never failing the settlement).
  settleLeft(gid) {
    const id = String(gid);
    const meta = this.library._metaGet(id);
    const links = [...(meta?.parentId ? [String(meta.parentId)] : []), ...(Array.isArray(meta?.chapters) ? meta.chapters.map(c => String(c?.id ?? '')) : [])];
    this.library._tx(() => this._ungroup(id));
    this.scheduleDescribe(id);
    this.library._tidyLinks([id, ...links.filter(g => g && g !== id)], { publish: true });
  }
  // Inside a transaction: gallery `gid` out of its group (published, dropped, deleted).
  _ungroup(gid) { this.library._s('DELETE FROM together WHERE gid = ?').run(String(gid)); }
  // The other galleries of gallery `gid`'s group whose change still waits here.
  groupWaiting(gid) {
    const grp = this._groupOf(gid);
    return grp ? this.library._s('SELECT t.gid FROM together t JOIN files f ON f.gid = t.gid WHERE t.grp = ? AND t.gid <> ? AND f.pending = 1').all(grp, String(gid)).map(r => r.gid) : [];
  }
  // Gallery `gid`, of a group, weighed with it before anything of it is written at its place (its settle, its
  // publication): every other gallery of the group whose change waits here holds its place first (hold) — one
  // whose place holds another publication has the folder's version stand, which drops the whole group (scan.js
  // folderStands: never one's part published while another's is dropped); one whose place can't be held now
  // keeps the whole group waiting, as does one whose folder can't be written now — another app's, being handed over, out
  // of reach (S33, review 10 B3). A group weighed whole is taken as it is for GROUP_WEIGHED_MS (each gallery's
  // own place is still held as it is written) — opened only by a weighing that weighed it whole itself, once the
  // weigher's own place was held 'ok' (_groupWeighed: S41 A, S42 A), never by one that passed through it (2 seconds from
  // a real weighing, never carried forward from member to member). Resolves what the weighing did (S42 A): { go —
  // whether `gid` goes on: false while the group waits, and once it was dropped; grp — the group it was about (null:
  // none); how — 'weighed' (every other gallery of it waiting held 'ok' by this weighing itself), 'window' (passed
  // through the window), 'none' (no group to weigh) or 'left' (left to stand by its group's drop: its own place held
  // next stands it, hold) }.
  async _weighGroup(gid) {
    const id = String(gid);
    const grp = this._groupOf(id) ?? null;
    if (!grp) return { go: true, grp, how: 'none' };
    if (this._dropped(id)) return { go: true, grp, how: 'left' };
    if (Date.now() - (this._weighed.get(grp) ?? -Infinity) < GROUP_WEIGHED_MS) return { go: true, grp, how: 'window' };
    for (const m of this.groupWaiting(id)) {
      if (!this.library.folders.writable(this.rootFor(m), 'publish')) return { go: false, grp, how: 'weighed' };
      const held = await this.hold(m);
      if (held.kind !== 'ok' || this._groupOf(id) !== grp) return { go: false, grp, how: 'weighed' };
    }
    return { go: this._groupOf(id) === grp, grp, how: 'weighed' };   // (dropped meanwhile, with the group: no)
  }
  // Whether gallery `gid`, its own place held 'ok', acts for what its weighing `weighed` (_weighGroup's answer) was about
  // (S42 A): its group now the one weighed — that group still, or still none. A series command made since the weighing
  // (a group formed or changed in between: each command groups its galleries afresh, groupIn) is none of this work's:
  // it does nothing more of it, and the gallery is asked again. One left to stand goes on: its own hold stood or settled
  // it, and what it then is, it is.
  _weighedStill(gid, weighed) { return weighed.how === 'left' || (this._groupOf(String(gid)) ?? null) === weighed.grp; }
  // Gallery `gid`'s group taken as weighed whole from now on — weighed whole by this weighing itself (`weighed`), its
  // own place held 'ok' by its caller, the group still that one (S41 A, S42 A).
  _groupWeighed(gid, weighed) {
    const id = String(gid);
    if (weighed.how === 'weighed' && this._groupOf(id) === weighed.grp && !this._dropped(id)) this._weighed.set(weighed.grp, Date.now());
  }

  // The folder's version of gallery `gid` stands (scan.js folderStands): what waited here for it dropped,
  // reported once — or, nothing of it waiting, the gallery read again from there. Resolves true when that is
  // done, false when it can't be now (its place can't be read now: tried again later) — or { damaged }, its
  // reason ('corrupt', 'missing-file'), when the publication there was read and is damaged (a description that
  // doesn't parse, a file it names not there): no version to stand, so what waits is published over it, as a
  // change to a damaged folder always was (T08), never left waiting for good. `look`: what the hold asking saw (S39,
  // S40) — `seen`, a manifest there, whoever's; `theirs`, another writer's publication.
  _stands(gid, { seen = false, theirs = false } = {}) {
    const id = String(gid);
    return this._standOnce(id, async () => {
      try { return await this.library._folderStands(id, { seen, theirs }); } catch (e) {
        if (['corrupt', 'missing-file'].includes(e?.reason)) return { damaged: e.reason };
        throw e;
      }
    });
  }
  // One stand of gallery `id` at a time (S39): where one is under way — a check's hold and another gallery's weighing
  // of its command at once — the second asker takes the first's answer instead of standing it again (a second stand,
  // a moment later, could drop a change the person made once the first stood). A stand never waits for itself: its
  // own holds (_letGo) are `standing`, and the others it stands with it pass over one whose stand is under way
  // (scan.js folderStands).
  _standOnce(id, stand) {
    const under = this._standing.get(id);
    if (under) return under;
    const p = stand().finally(() => { if (this._standing.get(id) === p) this._standing.delete(id); });
    this._standing.set(id, p);
    return p;
  }

  // Inside the transaction clearing the library (library.js clearAll), before its pages and covers go:
  // every gallery's own folder or archive recorded for deletion, as a deletion does (_deletingIn), and
  // deleted by name once that commits; a linked gallery's overlay deleted (its source joins again at
  // the folder's next check).
  clearIn() {
    const lib = this.library;
    const rows = lib._s('SELECT * FROM files').all();
    for (const r of rows) if (!r.source) this._deletingIn(r);
    for (const table of ['files', 'staged_own', 'retiring', 'together']) lib._s(`DELETE FROM ${table}`).run();
    lib._afterCommit(() => {
      this._era++;   // every gallery's life ends (life)
      for (const id of new Set([...this._placing.keys(), ...this._describing.keys(), ...this._writing.keys()])) this._setAside(id);
      for (const r of rows) {
        this._forget(r.path);
        if (r.source) this._removeOwn(r.path, r.gid).catch(() => {});
      }
      this.applyDeletions().catch(() => {});
    });
  }

  // A deleted gallery's folder or archive deleted, and its series' folder too once nothing but
  // series.json is left in it — when its library folder may be written to (`work` as folders.js
  // writable): one another app keeps, hidden or out of reach keeps its files.
  async _remove(rel, work = null) {
    if (!this.library.folders.writable(this._split(rel).root, work)) return;
    const file = this._abs(rel);
    await this._delete(file);
    await this._tidy(path.dirname(file));
  }

  // A folder or file deleted outright — never one reached through a link, or holding one (folder-store.js
  // containedWhole: the library's `remove` may be Windows' own file operation). Resolves whether it is
  // gone, as the shared rule takes it (folder-store.js gone: not while its drive is away).
  async _delete(file) {
    try { containedWhole(file); await this.library.remove(file); } catch {}
    return gone(file);
  }

  // A series' folder left with nothing but its series.json (its members moved out or deleted):
  // deleted too, while that series.json is Shiori's, told by its content as a gallery's descriptions
  // are (folder-content.js seriesOf; gallery-manifest.js isOwnDescription). One that isn't — the
  // person's — stays with the folder, which is reported once on its library folder's Needs attention
  // list ('left', review 4 F4's rule); one that can't be read just stays. So does a folder holding no
  // series.json — empty, or with Windows' own files alone: nothing proves it a series' (a folder the
  // person made, a gallery's moved into it by hand: review 6 F11) — and one holding a temporary a kill left
  // (a member's copy beside its place: nothing proves it Shiori's, review 5 O3). The library folder itself
  // never is deleted. A version's folder in it (series-members.js versionFolders), empty, is Shiori's by the
  // series.json beside it, which names it.
  async _tidy(dir) {
    const lib = this.library;
    const root = lib.folders.ids().find(id => { const r = path.relative(lib.folders.path(id), dir); return r && !r.startsWith('..') && !path.isAbsolute(r); });
    if (root == null) return;
    const spare = (name) => ['series.json', 'desktop.ini', 'thumbs.db'].includes(name.toLowerCase());
    let text;
    try {
      const left = (await entriesIn(dir))?.map(e => e.name);
      const series = left?.find(name => name.toLowerCase() === 'series.json');
      if (!left?.every(spare)) return;
      if (!series) {
        const above = path.dirname(dir);
        if (above === path.resolve(lib.folders.path(root)) || !content.isVersionFolder(await textIn(path.join(above, 'series.json')), path.basename(dir))) return;
        if (await this._delete(dir)) await this._tidy(above);
        return;
      }
      text = await textIn(path.join(dir, series));
    } catch { return; }
    if (text == null) return;
    if (!content.seriesOf(text)) {
      lib.folders.note(root, { reason: 'left', path: path.relative(lib.folders.path(root), dir).split(path.sep).join('/') }, { event: true });
      lib._push('control', { type: 'FOLDERS_CHANGED' });
      return;
    }
    await this._delete(dir);
  }

  _forget(rel) { this._dirs.delete(this._key(rel)); }

  // ── Reading originals ──
  async readOriginal(gid, orig, picture = pictureBlob) {
    const row = this._row(gid);
    if (row && orig?.at === 'x') {
      const bytes = await this._readSource(row, orig.entry).catch(() => null);
      await this._seen(row, !!bytes);
      return bytes ? picture(bytes, orig.type) : null;
    }
    if (!row || orig?.at !== 'p') return null;
    const bytes = await this._read(row, orig.entry).catch(() => null);
    await this._seen(row, !!bytes);
    return bytes ? picture(bytes, orig.type) : null;
  }

  // A file of the gallery's own (`rel`: its name in the gallery's folder, translated/0001.png…), from
  // staging while it waits there, else from its folder or archive; null when it can't be read.
  async readOwn(gid, rel) {
    const staged = this.library._s('SELECT file FROM staged_own WHERE gid = ? AND rel = ?').get(String(gid), rel);
    const row = this._row(gid);
    const placed = () => (row ? this._read(row, rel).catch(() => null) : null);
    return staged ? disk.readFile(this.library._staged(staged.file)).catch(placed) : placed();
  }

  // The pictures of its own gallery `gid`'s folder or archive holds (translated/, study/, pipeline/,
  // covers/), as paths in it — and those staged for it (one with no folder: a temporary gallery's).
  async ownNames(gid) {
    const row = this._row(gid);
    const derived = /^(translated|study\/bg|study\/text|pipeline|covers)\/[^/]+$/;
    if (!row) return this._stagedOwn(gid).map(s => s.rel).filter(n => derived.test(n));
    const at = this._at(row.path);
    const names = !at ? []
      : row.format === 'folder' ? await filesIn(at).catch(() => [])
      : [...(await this._directory(at).catch(() => new Map())).keys()];
    return [...new Set([...names, ...this._stagedOwn(gid).map(s => s.rel)])].filter(n => derived.test(n) && !n.endsWith('.json'));
  }

  async hasOriginal(gid, orig) {
    const row = this._row(gid);
    if (row && !this._at(row.path)) return false;   // its library folder can't be reached as itself
    if (row && orig?.at === 'x') {
      const src = this.sourceOf(row);
      if (src?.kind === 'dir') return disk.access(path.join(this._sourceAbs(row), orig.entry)).then(() => true, () => false);
      return !!(await this._directory(this._sourceAbs(row)).catch(() => null))?.has(orig.entry);
    }
    if (!row || orig?.at !== 'p') return false;
    if (row.format === 'folder') return disk.access(path.join(this._abs(row.path), orig.entry)).then(() => true, () => false);
    return !!(await this._directory(this._abs(row.path)).catch(() => null))?.has(orig.entry);
  }

  // A linked gallery's source ({ kind, path, inner?, fingerprint }), or null; where it is — in its
  // library folder (the pictures at its top: the folder itself), always: a path that would lead out of
  // it (R12) is a path that isn't there.
  sourceOf(row) { try { return row?.source ? JSON.parse(row.source) : null; } catch { return null; } }
  _sourceAbs(row) {
    const root = this.library.rootDir(this._split(row.path).root);
    const abs = path.resolve(root, ...String(this.sourceOf(row)?.path ?? '').split('/'));
    const rel = path.relative(root, abs);
    const out = rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
    return out ? path.join(this.library.dataDir, 'gone', 'outside') : abs;
  }
  // The file linked gallery `row`'s source is (`entry`: a picture of a folder of pictures), as long as
  // it is physically inside its library folder (physicallyIn: F09).
  _sourceIn(row, entry = null) {
    const abs = this._sourceAbs(row);
    return physicallyIn(this.library.rootDir(this._split(row.path).root), entry == null ? abs : path.join(abs, entry));
  }
  // A page of a linked gallery's source (its name in the folder, or in the archive), as bytes.
  async _readSource(row, entry) {
    const src = this.sourceOf(row);
    if (!src) return null;
    if (src.kind === 'dir') return disk.readFile(await this._sourceIn(row, entry));
    const abs = await this._sourceIn(row);
    const found = (await this._directory(abs)).get(entry);
    return found ? readEntry(abs, found) : null;
  }
  // The file a linked gallery's page is, when it is one on its own (a folder of pictures), for a
  // read that needn't load it; null for one that leads out of its folder (its read is refused).
  async sourceFile(gid, orig) {
    const row = this._row(gid);
    return this.sourceOf(row)?.kind === 'dir' && orig?.at === 'x' ? this._sourceIn(row, orig.entry).catch(() => null) : null;
  }

  // Whether gallery `row`'s pictures may be read from its folder or archive now (_whose, principle 2):
  // not while it names another gallery — a folder swapped by hand for another gallery's never serves that
  // gallery's pictures as this one's, which the library folder's identity alone (folders.js reach) doesn't
  // tell — nor while what it holds can't be read. One naming no gallery (an earlier version's, not
  // described yet) is read as the index says. Found so, taken as it is for NAMED_TTL (a page read costs a
  // Map lookup; the first read after, one small file read) and until a disk call in a library folder
  // fails (folder-store.js ioFailures), as a library folder's identity is for reads.
  async _namesIt(row) {
    const key = `${row.path}\0${row.gid}`;
    const hit = this._named.get(key);
    if (hit && hit.failures === ioFailures() && Date.now() - hit.at < NAMED_TTL) return true;
    const whose = await this._whose(row.path, row.gid);
    if (whose.kind === 'unreadable' || (whose.kind === 'conflict' && whose.found != null)) { this._named.delete(key); return false; }
    // Not there: the read finds nothing there itself (files.js _seen) — unless a move within its drive
    // is recorded, which is finished first when it can be told (finishMoves), the read then going where
    // the gallery is: one whose rename back couldn't be made, its drive gone just after the rename (S18,
    // the sweeps' drive away), is so found as soon as the drive is back.
    if (whose.kind === 'missing') { if (row.moving) await this.finishMoves(); return true; }
    this._named.set(key, { at: Date.now(), failures: ioFailures() });
    if (this._named.size > 4096) this._named.delete(this._named.keys().next().value);
    return true;
  }

  // Entry `entry` of gallery `row`'s folder or archive, as bytes — only while it names the gallery
  // (_namesIt, asked once the read counts as under way: nothing deletes what it reads meanwhile): else
  // null, as for a file that isn't there. A gallery moved while its folder was asked (a rename takes
  // what the folder holds along) is read where it is now.
  async _read(row, entry) {
    const file = this._abs(row.path);
    this._reading.set(file, (this._reading.get(file) || 0) + 1);
    try {
      if (!(await this._namesIt(row))) return null;
      const now = this._row(row.gid);
      if (now && now.path !== row.path) return await this._read(now, entry);
      if (row.format === 'folder') return await disk.readFile(path.join(file, entry));
      const found = (await this._directory(file)).get(entry);
      return found ? await readEntry(file, found) : null;
    } finally {
      const left = this._reading.get(file) - 1;
      if (left) this._reading.set(file, left); else this._reading.delete(file);
    }
  }

  // What a read says about the gallery's files: one that read is there (no longer missing); one
  // that didn't is missing when its folder or archive is found not there, as the shared rule takes it
  // (folder-store.js gone) — not when only a page is,
  // nor when its library folder can't be reached as itself or the folder can't be looked at (principle
  // 6: only what is found not there changes what the index has). Only a change is written.
  async _seen(row, readable) {
    if (readable ? row.state !== 'missing' : row.state === 'missing') return;
    const life = this.life(row.gid);
    if (!readable) {
      if (!this._at(row.path) || !await gone(row.source ? this._sourceAbs(row) : this._abs(row.path))) return;
    }
    const lib = this.library;
    const state = readable ? 'packed' : 'missing';
    const changed = lib.asFolderWork(this.rootFor(row.gid), () => lib._tx(() => {
      const now = this._row(row.gid);
      if (!this.still(life) || !now || now.path !== row.path || now.state === state) return false;   // moved, unpacked or deleted meanwhile
      lib._s('UPDATE files SET state = ? WHERE gid = ?').run(state, row.gid);
      lib._logIn(row.gid);
      return true;
    }));
    if (changed) lib.publishFeed(row.gid);
  }

  // An archive's directory, read once per version of the file.
  async _directory(file) {
    const stat = await disk.stat(file);
    const cached = this._dirs.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.entries;
    const entries = await readDirectory(file);
    this._dirs.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, entries });
    if (this._dirs.size > 64) this._dirs.delete(this._dirs.keys().next().value);
    return entries;
  }

  // ── Settling ──
  schedule(gid, delay = this.placeDelay) {
    const id = String(gid);
    clearTimeout(this._timers.get(id));
    const t = setTimeout(() => { this._timers.delete(id); this.place(id).catch(() => {}); }, delay);
    t.unref?.();
    this._timers.set(id, t);
  }

  // A folder Windows wouldn't move, settled again in a little while — on a timer of its own, as a
  // change to the gallery puts its settle off again.
  _retryRegroup(gid) {
    const id = String(gid);
    clearTimeout(this._regroupRetries.get(id));
    const t = setTimeout(() => { this._regroupRetries.delete(id); this.place(id).catch(() => {}); }, REGROUP_RETRY);
    t.unref?.();
    this._regroupRetries.set(id, t);
  }

  // Settle everything waiting, and publish every gallery with changes its folder lacks (the app is
  // closing): an archived gallery's staged pictures too, which wait for this.
  async flush() {
    const lib = this.library;
    const unpacks = this._unpacks;
    const waiting = [...lib._s(`SELECT DISTINCT gid FROM pages WHERE json_extract(orig, '$.at') = 's'`).all(), ...lib._s('SELECT DISTINCT gid FROM staged_own').all()].map(r => r.gid);
    const ids = [...new Set([...this._timers.keys(), ...this._regroupRetries.keys(), ...waiting])];
    for (const timers of [this._timers, this._regroupRetries]) {
      for (const id of ids) { clearTimeout(timers.get(id)); timers.delete(id); }
    }
    // What is under way ends first, a failure (tried again later) as well as a success.
    await Promise.all([...this._placing.values()].map(p => p.catch(() => {})));
    for (const id of ids) await this.place(id).catch(() => {});
    for (const t of this._describeTimers.values()) clearTimeout(t);
    this._describeTimers.clear();
    await Promise.all([...this._describing.values()].map(p => p.catch(() => {})));
    for (const { gid } of this.library._s('SELECT gid FROM files WHERE pending = 1').all()) {
      await this.describe(gid).catch(() => {});
    }
    if (this._unpacks !== unpacks) await this._deleted();   // the archives its unpacks let go deleted too
  }

  // Gallery `gid` settled: what waits in staging moved into its folder (_place) — when its library
  // folder may be written to (`work` as folders.js writable: 'removal', its removal's write-back,
  // which waits for a settle under way rather than joining it; by default 'publish', what was
  // committed before its folder was hidden carrying on there). Failures are tried again later.
  async place(gid, { work = null } = {}) {
    const id = String(gid);
    while (work && this._placing.has(id)) await this._placing.get(id);
    if (this._placing.has(id)) { this._again.add(id); return this._placing.get(id); }
    const run = this._place(id, work ?? 'publish').then((done) => {
      this._failures.delete(id);
      if (!done) this.schedule(id, 1000);   // changed meanwhile: once it settles again
    }, (e) => {
      const n = (this._failures.get(id) || 0) + 1;
      this._failures.set(id, n);
      console.warn(`[shiori] saving gallery ${id} to the library folder failed (${n}):`, String(e?.message || e));
      if (n < 6) this.schedule(id, Math.min(60000, 2000 * 2 ** n));
    }).finally(() => {
      if (this._placing.get(id) === run) this._placing.delete(id);   // (not a settle of a gallery made again since: _end)
      if (this._again.delete(id)) this.schedule(id);
    });
    this._placing.set(id, run);
    return run;
  }

  _staged(gid) { return this.library._pageRows(gid).filter(r => parse(r.orig).at === 's').sort((a, b) => a.n - b.n); }

  // Whether an archive is in the gallery format (one Shiori made — it describes itself), so it can be
  // added to; one added by hand isn't. Null when its directory can't be read now (principle 6: never
  // taken for one outside the format, whose unpack records only what it took — S21) — its library folder out
  // of reach among it (`_at`: S30, a start with the drive away refused a translation of such a gallery).
  async _inFormat(row) {
    const abs = this._at(row.path);
    const dir = abs && await this._directory(abs).catch(() => null);
    return dir ? dir.has('metadata.json') || dir.has('image_records.json') : null;
  }

  // One settle of gallery `gid`. Resolves true when done (or nothing was needed, or its library folder
  // can't be written to now: what waits stays staged until it can — or the gallery it began for was deleted
  // meanwhile: life), false when its archive's pages changed while it was being unpacked.
  async _place(gid, work = null) {
    const lib = this.library;
    const life = this.life(gid);
    if (!lib.folders.writable(this.rootFor(gid), work)) return true;
    const weighed = await this._weighGroup(gid);
    if (!weighed.go) return true;   // its series command weighed as one first (S32): it waits, or was dropped
    if (!this.still(life)) return true;
    let row = this._row(gid), unpacked = false;
    if (row) {
      // A gallery whose folder or archive is gone (moved outside the app, or its drive away), or no
      // longer names it (principle 2: put there by hand — reported), waits, its new pages staged, until
      // it reads again or the full check finds it — rather than starting a new folder in its old place,
      // or writing into someone else's. Its place held (hold): nothing of this library's goes into another
      // app's publication there — what waited for it is dropped instead, the folder's version stands — and
      // what this settle does next (a placement, an unpack, an addition to an archive, a regroup) is done
      // from that version.
      const whose = await this.hold(gid);
      if (!this.still(life)) return true;
      if (whose.kind === 'conflict') this._conflict(row);
      if (whose.kind === 'ok' || whose.kind === 'missing') await this._seen(row, whose.kind === 'ok');
      if (whose.kind !== 'ok' || !this.still(life)) return true;
      // Only for the command it weighed (S42 A): one made since its weighing is none of this settle's — nothing of it
      // done here (its regroup), asked again, when its next settle weighs it. Only now, its own place held 'ok', is its
      // command taken as weighed whole (S41 A).
      if (!this._weighedStill(gid, weighed)) return false;
      this._groupWeighed(gid, weighed);
      row = this._row(gid);
      if (!await this._writesIn(row) || !this.still(life)) return true;
      if (row.format !== 'folder' && (row.unpack || this._staged(gid).length || this._stagedOwn(gid).length)) {
        const inFormat = await this._inFormat(row);
        if (inFormat == null || !this.still(life)) return true;   // its archive can't be read now: what waits stays staged, tried again
        // A folder beside the archive naming the gallery at a later generation — the other app's unpack of
        // it, published before its records took it (review 7 B6) — is where it is now: taken (scan.js
        // followUnpacked), never a second copy unpacked beside them; what waits settles there next.
        const beside = await this._unpackedBeside(gid, row);
        if (!this.still(life)) return true;
        if (beside) return false;
        const how = inFormat ? await this._settleArchive(gid, row, life) : 'unpack';
        if (!this.still(life)) return true;
        if (how === 'unpack') {
          const done = await this._unpack(gid, row, !inFormat || whose.place.undescribed, life);
          if (!this.still(life)) return true;
          if (!done) return false;
          unpacked = true;
        }
      }
      // (A command made since the hold, the same: its regroup waits for a settle that weighs it — what this one placed or
      // unpacked goes on as ever, published by a publication that weighs for itself.)
      if (this._regroupWanted.has(gid) && !this._weighedStill(gid, weighed)) this.schedule(gid, 1000);
      else if (this._regroupWanted.delete(gid)) await this._regroup(gid);
      if (!this.still(life)) return true;
      row = this._row(gid);
      if (row.format !== 'folder' || (!this._staged(gid).length && !this._stagedOwn(gid).length)) {
        if (unpacked) await this.describe(gid);
        else if (row.pending) this.scheduleDescribe(gid);
        return true;
      }
    } else {
      if (!this._staged(gid).length && !this._stagedOwn(gid).length) return true;
      row = this._claim(gid, null, work);   // its folder, kept from now on, recorded before any file moves there
    }
    const dir = this._abs(row.path);
    await disk.mkdir(path.join(dir, 'images'), { recursive: true });
    if (!this.still(life)) return true;
    for (const r of this._staged(gid)) if (!await this._moveIn(gid, dir, r, life)) return true;
    if (!await this._moveOwnIn(gid, dir, life) || !this.still(life)) return true;
    this._pend(gid);   // its pages changed: its descriptions follow, in due course
    // — at once after an unpack: what it moved in published before the archive it took them from goes
    // (its deletion waits for this settle: _deleteOne), so a kill between leaves nothing of it waiting.
    if (unpacked) await this.describe(gid); else this.scheduleDescribe(gid);
    return true;
  }

  // Whether gallery `gid` is kept in a folder of the desktop's oldest format: its pages' pictures at the
  // folder's top, beside a shiori.json.
  _legacy(gid) {
    return this._row(gid)?.format === 'folder' && !!this.library._s(`SELECT 1 FROM pages WHERE gid = ? AND json_extract(orig, '$.at') = 'p'
      AND instr(json_extract(orig, '$.entry'), '/') = 0 LIMIT 1`).get(String(gid));
  }
  // Gallery `gid`, kept in a folder of the desktop's oldest format, brought to the gallery format (D18),
  // so the website reads it too: each page's picture renamed into images/ (_nameFor; no picture written
  // again) and its row pointed at it, then the gallery published there. Its shiori.json is left as it
  // is: the manifest names the gallery now. Only while its library folder may be written to. A picture's
  // rename and its row's change are one synchronous step, no file call between them (the size and time
  // its row takes are the picture's before the rename, which keeps them): a failed call or a kill never
  // parts them. One parted all the same (a kill just as the rename returns) picks up where it stopped at
  // the next start — the conversion is noted under way (`converting`) before its first rename — or check:
  // a picture no longer at its old place (as the shared rule takes it) whose name in images/ holds a file
  // of the size its row records has only its row brought up to date, as _moveIn does (review 6 F12).
  async toFormat(gid) {
    const lib = this.library, id = String(gid);
    const life = this.life(id);
    const row = this._row(id);
    if (!this._legacy(id) || !lib.folders.writable(this.rootFor(id))) return false;
    if ((await this.hold(id)).kind !== 'ok' || !this.still(life) || !this._legacy(id)) return false;   // its folder doesn't name it now (principle 2), or another app's version of it is there
    const dir = this._abs(row.path);
    lib._s('UPDATE files SET converting = 1 WHERE gid = ?').run(id);
    await disk.mkdir(path.join(dir, 'images'), { recursive: true });
    if (!this.still(life)) return false;
    for (const r of lib._pageRows(id)) {
      const orig = parse(r.orig);
      if (orig.at !== 'p' || orig.entry.includes('/')) continue;
      const from = path.join(dir, orig.entry), was = await statIn(from), there = !!was?.isFile();
      if (!this.still(life)) return false;
      const name = this._nameFor(id, r, orig, dir, there);
      const to = path.join(dir, ...name.split('/'));
      const st = !there ? disk.statSync(to) : moveSync(from, to) ? disk.statSync(to) : was;   // copied across drives: as it is now
      if (!there && st.size !== orig.size) throw Object.assign(new Error(`page ${r.n} of gallery ${id} is at neither of its places`), { reason: 'unreadable' });
      lib._ownTx(() => {
        lib._s('UPDATE pages SET orig = ? WHERE gid = ? AND n = ?').run(JSON.stringify({ ...orig, entry: name, size: st.size, mtime: st.mtimeMs }), id, r.n);
        this._pend(id);
      });
    }
    lib._s('UPDATE files SET converting = 0 WHERE gid = ?').run(id);
    return (await this.describe(id)).ok;
  }

  // Staged page `r` moved into the gallery's folder `dir`: in one synchronous step,
  // so no other operation sees the file in one place and its row naming the other — renamed into
  // images/ under a name no file has (_nameFor) and its row pointed at it, with the size and
  // modification time it has there (movedInto). A page replaced or removed meanwhile is left alone (its
  // staged file goes with its row). One already renamed before an interruption only has its row brought
  // up to date. Resolves false, nothing moved, when the gallery of the settle's `life` was deleted meanwhile.
  async _moveIn(gid, dir, r, life) {
    const lib = this.library;
    const orig = parse(r.orig);
    const from = lib._staged(orig.file);
    const was = await stagedNow(from);
    if (!this.still(life)) return false;
    const now = lib._pageRow(gid, r.n);
    if (!now || now.orig !== r.orig) return true;
    const name = this._nameFor(gid, r, orig, dir, !!was);
    const moved = movedInto(from, was, path.join(dir, ...name.split('/')));
    if (moved?.copied) lib.writes.add('pages', orig.size);
    if (!was && moved?.size !== orig.size) { this._stagedMissing(gid, `page ${r.n}`); return true; }
    lib._tx(() => {
      lib._s('UPDATE pages SET orig = ? WHERE gid = ? AND n = ?').run(JSON.stringify({ at: 'p', entry: name, size: orig.size, type: orig.type, mtime: moved.mtime }), gid, r.n);
    });
    return true;
  }

  // Pictures of its own staged while the gallery was kept in an archive (unpacked since), or while its
  // folder couldn't be written to: renamed into its folder as _moveIn moves a page — under the name they
  // were staged for, or, when a file is there by now (the other app's picture of the same page, say),
  // another its records are pointed at (_retarget) — never over a file; one staged again meanwhile waits
  // for the next settle. One already moved before an interruption only has its records brought up to
  // date (review 7 A4: one parted from its records that way showed the other app's picture as its own).
  // Resolves false as _moveIn does.
  async _moveOwnIn(gid, dir, life) {
    const lib = this.library;
    if (!this.still(life)) return false;
    for (const s of this._stagedOwn(gid)) {
      const from = lib._staged(s.file);
      const was = await stagedNow(from);
      if (!this.still(life)) return false;
      if (lib._s('SELECT file FROM staged_own WHERE gid = ? AND rel = ?').get(gid, s.rel)?.file !== s.file) continue;
      const name = this._ownNameFor(s, dir, !!was);
      const to = path.join(dir, ...name.split('/'));
      disk.mkdirSync(path.dirname(to), { recursive: true });
      const moved = movedInto(from, was, to);
      if (moved?.copied) lib.writes.add('pictures', s.size);
      if (!was && moved?.size !== s.size) { this._stagedMissing(gid, s.rel); continue; }
      lib._tx(() => {
        this._retarget(gid, s.rel, { $own: name, size: moved.size, mtime: moved.mtime });
        lib._s('DELETE FROM staged_own WHERE gid = ? AND rel = ?').run(gid, s.rel);
      });
    }
    return true;
  }
  // A picture staged for gallery `gid` (`what`: its page, or its own picture's name), never placed, found
  // gone from staging as it was to be (by the shared rule: stagedNow) — deleted outside Shiori, or, staged
  // before S29b, by an earlier version's check of another library sharing the folder (review 7 B1):
  // reported on its library folder's Needs attention ('missing-file', the gallery's place; once — a note
  // kept until dismissed), never dropped unsaid (principle 3). What refers to it is left as it is, still
  // waiting: a "not found" can be judged after the drive is back from a moment away (S29a's "found, not
  // fixed"), and one that wasn't true is placed at the next settle. Nothing names it meanwhile (a
  // publication leaves out what is still staged: _generation `without`), and it waits until the person
  // replaces or deletes it (or its gallery), or removes the folder with what can't be saved.
  _stagedMissing(gid, what) {
    const row = this._row(gid);
    console.warn(`[shiori] ${what} of gallery ${gid} isn't in staging`);
    this.library.folders.note(this.rootFor(gid), { reason: 'missing-file', path: row ? this._split(row.path).rest : '', gid: String(gid) }, { event: true });
  }

  // Where page `r` goes in its folder `dir`: images/0012.webp for page 12 (gallery-files.js) — or, when
  // a file is there already (the page it replaces, still to retire; a folder named by hand) or another
  // page of the gallery has that name, the number and the staged file's random part, so a retried move
  // picks the same name. `fresh`: the staged file is still there to move (else the move happened before
  // an interruption, and the name it would have taken is the one it has: looked for under the rule,
  // statNow — one a look missed for a moment would be taken for the other's).
  _nameFor(gid, r, orig, dir, fresh = true) {
    const ext = layout.originalExt(orig.type, r.key);
    const name = layout.layoutPath.original(r.n, ext);
    const taken = (n) => !!this.library._s(`SELECT 1 FROM pages WHERE gid = ? AND n != ? AND json_extract(orig, '$.at') = 'p'
      AND json_extract(orig, '$.entry') = ?`).get(gid, r.n, n) || (fresh && dir != null && disk.existsSync(path.join(dir, ...n.split('/'))));
    const suffixed = name.replace(/\.(\w+)$/, `-${String(orig.file).match(/-([0-9a-f]+)\.\w+$/)?.[1] || 'x'}.$1`);
    if (!fresh) return dir != null && statNow(path.join(dir, ...suffixed.split('/'))) ? suffixed : name;
    if (!taken(name)) return name;
    let out = suffixed;
    while (taken(out)) out = name.replace(/\.(\w+)$/, `-${crypto.randomBytes(5).toString('hex')}.$1`);
    return out;
  }
  // Where picture `s` of a gallery's own, staged (its staged_own row: `rel` the name it was staged for,
  // `file` its staging file), goes in the gallery's folder `dir`, as _nameFor has it for a page: `rel` while
  // no file has it, else `rel` with the staging file's random part (translated/0001-3fa2c9e10b.png), so a
  // move tried again picks the same name; `fresh` as there.
  _ownNameFor(s, dir, fresh) {
    const at = (rel) => path.join(dir, ...rel.split('/'));
    const suffixed = s.rel.replace(/(\.[^./]*)$/, `-${String(s.file).match(/-([0-9a-f]+)\.\w+$/)?.[1] || 'x'}$1`);
    if (!fresh) return statNow(at(suffixed)) ? suffixed : s.rel;
    if (!disk.existsSync(at(s.rel))) return s.rel;
    let name = suffixed;
    while (disk.existsSync(at(name))) name = s.rel.replace(/(\.[^./]*)$/, `-${crypto.randomBytes(5).toString('hex')}$1`);
    return name;
  }

  // ── Series ──
  // The series gallery `gid` belongs to (its first gallery's metadata, which lists the members), or
  // null.
  _ownerOf(gid) {
    const lib = this.library;
    const meta = lib._metaGet(gid);
    if (!meta) return null;
    if (meta.parentId) return lib._metaGet(meta.parentId);
    return Array.isArray(meta.chapters) && meta.chapters.length > 1 ? meta : null;
  }

  // The folder a series' members are in (the first one placed in a folder of its own) — in library
  // folder `root` when given — or null. One in its version's folder (a series of several versions:
  // series-members.js versionFolders) is a folder further in.
  _seriesFolder(owner, root = null) {
    const versions = new Set(Object.values(owner.versionFolders || {}).map(name => name.toLowerCase()));
    for (const id of [owner.galleryId, ...(owner.chapters || []).map(c => c.id)]) {
      const rel = this._row(id)?.path;
      if (!rel) continue;
      const at = this._split(rel);
      if (!at.rest.includes('/') || (root != null && at.root !== root)) continue;
      const dir = path.posix.dirname(at.rest);
      return this._join(at.root, dir.includes('/') && versions.has(path.posix.basename(dir).toLowerCase()) ? path.posix.dirname(dir) : dir);
    }
    return null;
  }

  // Where member `gid` goes in its series' folder `folder`: { dir, name } — in the folder of its version, once the
  // series has several, else in the series' folder itself. So too where that name is taken by something no chapter can
  // go into: a gallery's own folder (all it holds is that gallery's), a file.
  _memberPlace(owner, gid, folder) {
    const at = members.memberPlaces(owner).get(String(gid)) ?? { folder: '', index: 0, at: 0, entry: null };
    const dir = at.folder ? `${folder}/${at.folder}` : folder, versioned = dir !== folder && this._takesChapters(dir);
    return { dir: versioned ? dir : folder, name: layout.memberName(owner, at.entry, versioned ? at.index : at.at, versioned) };
  }
  _takesChapters(rel) {
    if (this.library._s('SELECT 1 FROM files WHERE path = ?').get(rel)) return false;
    // (A look that can't be made now says nothing: it stops what asked, which is tried again. statNow.)
    const abs = this._abs(rel), there = statNow(abs);
    return !there || (there.isDirectory() && !content.OWN_FILES.some(name => statNow(path.join(abs, ...name.split('/')))));
  }

  // Gallery `gid`'s folder (or archive) where its series says: a member inside its series' folder,
  // any other gallery at the top of the library folder. One that joined or left a series is moved
  // there — renamed, so nothing in it is written.
  async _regroup(gid) {
    const lib = this.library;
    const row = this._row(gid);
    if (!row || row.source) return;   // a linked gallery's overlay stays where it is
    const ext = row.format === 'folder' ? '' : `.${row.format}`;
    // Within the library folder it is in: a gallery is only ever moved to another one by moveTo.
    const { root, rest } = this._split(row.path);
    const parent = this._join(root, path.posix.dirname(rest));
    const top = path.posix.dirname(rest) === '.';
    const owner = this._ownerOf(gid);
    let rel;
    if (owner) {
      const place = this._memberPlace(owner, gid, this._seriesFolder(owner, root) || this._freePath(this._join(root, layout.seriesName(owner))));
      if (place.dir === parent) return;
      rel = this._freePath(`${place.dir}/${place.name}`, ext);
    } else {
      if (top) return;
      rel = this._freePath(this._join(root, layout.galleryName(lib._metaGet(gid) || { galleryId: gid })), ext);
    }
    const from = this._abs(row.path), to = this._abs(rel);
    // One synchronous step from here.
    if (this._row(gid)?.path !== row.path) return;
    const made = disk.mkdirSync(path.dirname(to), { recursive: true });
    this._moving(gid, rel);
    try { disk.renameSync(from, to); } catch (e) {
      // Windows won't move a folder while something shows or uses a folder inside it (an Explorer
      // window): it stays where it is until then, tried again a little later — and a series' folder
      // made for it goes again at once, so no other member takes it for one already there.
      this._moving(gid, null);
      if (made) try { for (let dir = path.dirname(to); dir.length >= made.length; dir = path.dirname(dir)) disk.rmdirSync(dir); } catch {}
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e?.code)) throw e;
      this._regroupWanted.add(gid);
      this._retryRegroup(gid);
      return;
    }
    lib._ownTx(() => {
      this._renamedIn(row, rel);
      if (owner) this._pend(owner.galleryId);
    });
    this._forget(row.path);
    if (owner) this.scheduleDescribe(owner.galleryId);
    await this._tidy(path.dirname(from));
  }

  // ── Unpacking an archive ──
  // An archive gallery unpacked into a folder (one added by hand, on its first change; one in the
  // gallery format when adding to it would leave too much of it unused): the pages its rows still
  // refer to are copied out one at a time into images/, and the pictures of its own its records
  // name (translations, study layers, masks, a cover) where they were; the folder takes the
  // archive's place in one synchronous step, which records the archive for deletion (deleted as a
  // deletion does once that commits, or at the next start: F10). One not in the gallery format, or
  // describing no gallery (`byHand`: added by hand, or an earlier version's shiori.json), whose entries a
  // deletion's rules wouldn't take for Shiori's, is recorded with its size and modification time as the
  // unpack began reading it and the entries it took — those it copied out, and what an earlier version
  // put there beside them (_earlierOwn) — and deleted whole while it is still so and holds nothing else
  // (S16); one holding anything else, a file the person put in it, is left and reported (review 5 F1).
  // Its descriptions are written afresh. Resolves false when its pages changed meanwhile (tried again once
  // they settle), or the gallery of its settle's `life` was deleted (nothing of it left).
  async _unpack(gid, row, byHand = false, life = this.life(gid)) {
    const lib = this.library;
    const archived = () => lib._pageRows(gid).filter(r => parse(r.orig).at === 'p').sort((a, b) => a.n - b.n);
    const before = archived();
    const signature = JSON.stringify(before.map(r => [r.n, r.orig]));
    const read = byHand ? await disk.stat(this._abs(row.path)) : null;
    if (!this.still(life)) return false;
    const ended = new Error('the gallery was deleted meanwhile');
    const ask = () => { if (!this.still(life)) throw ended; };
    const rel = this._freePath(String(row.path).replace(/\.(cbz|zip)$/i, ''));
    const target = this._abs(rel);
    const temp = tempBeside(target);
    this._reserved.add(rel);
    try {
      const place = this._reserveAt(temp, gid);   // the gallery's from its first moment (principle 2), held as reserved
      await disk.mkdir(path.join(temp, 'images'), { recursive: true });
      const out = [];
      const took = [];   // the archive's entries copied out
      for (const r of before) {
        const orig = parse(r.orig);
        const data = await this._read(row, orig.entry);
        if (!data) throw new Error(`page ${r.n} can't be read from ${row.path}`);
        const ext = layout.originalExt(orig.type || TYPE_OF_EXT[extOfName(orig.entry)], orig.entry);
        const entry = layout.layoutPath.original(r.n, ext);
        await disk.writeFile(path.join(temp, ...entry.split('/')), data);
        lib.writes.add('pages', data.length);
        out.push({ n: r.n, orig: { at: 'p', entry, size: data.length, type: orig.type || TYPE_OF_EXT[ext] || '' } });
        took.push(orig.entry);
      }
      ask();
      const own = ownFiles(lib._coverGet(gid), ownFiles(before.map(r => parse(r.record))));
      const staged = new Set(this._stagedOwn(gid).map(s => s.rel));   // moved in after, as they are
      // A picture its records name that the archive doesn't hold is passed over; one it holds that can't
      // be read now fails the unpack, tried again — never left behind in an archive about to go (S21).
      const entries = await this._directory(this._abs(row.path));
      const copied = new Map();   // a picture of its own copied out → its size and time as written (its records take them)
      for (const rel of own.keys()) {
        if (staged.has(rel) || !entries.has(rel)) continue;
        const data = await this._read(row, rel);
        if (!data) throw new Error(`${rel} can't be read from ${row.path}`);
        const file = path.join(temp, ...rel.split('/'));
        await disk.mkdir(path.dirname(file), { recursive: true });
        await disk.writeFile(file, data);
        lib.writes.add('pictures', data.length);
        const st = await disk.stat(file);
        copied.set(rel, { size: st.size, mtime: st.mtimeMs });
        took.push(rel);
      }
      if (byHand) took.push(...await this._earlierOwn(row, gid, entries));
      ask();
      // Published there, whole — naming what it holds as the index has it, the pictures of its own still
      // staged left out (they move in after, as they are: _moveOwnIn) — before it takes the archive's
      // place: whatever a kill stops, what comes into place is a gallery any reader takes for this one's,
      // never a reservation beside the archive, which the other app passes over and unpacks a second copy
      // beside (review 7 B6). Its sizes and times as written here (a rename keeps them).
      this._touched.delete(gid);
      const { next, texts } = this._generation(gid, { placing: new Map(out.map(p => [p.n, p.orig.entry])), without: staged });
      const done = await publishIn(place, { ...next, sizes: {} }, texts, { hide: (d) => lib._hide(d) });
      lib.writes.add('descriptions', done.bytes);
      // One synchronous step from here.
      ask();
      if (JSON.stringify(archived().map(r => [r.n, r.orig])) !== signature || this._row(gid)?.path !== row.path) {
        await disk.rm(temp, { recursive: true, force: true });
        return false;
      }
      disk.renameSync(temp, target);
      // Recorded as it now is on disk, whether or not the gallery is still in the library.
      lib.asFolderWork(this.rootFor(gid), () => lib._tx(() => {
        this._deletingIn(this._row(gid), read && { size: read.size, mtime: read.mtimeMs, took });
        for (const p of out) lib._s('UPDATE pages SET orig = ? WHERE gid = ? AND n = ?').run(JSON.stringify(p.orig), gid, p.n);
        // Its pictures of its own as written here (a deletion takes them by name, size and time: principle 4).
        for (const [rel, f] of copied) this._retarget(gid, rel, { $own: rel, ...f });
        lib._s(`UPDATE files SET path = ?, format = 'folder', pending = ?, unpack = 0, used_at = ? WHERE gid = ?`).run(rel, this._touched.has(gid) ? 1 : 0, Date.now(), gid);
        lib._s('INSERT OR REPLACE INTO stamps (gid, stamp) VALUES (?, ?)').run(String(gid), format.tokenOf(done.manifest));
        lib._logIn(gid);
      }));
      lib.publishFeed(gid);
      this._forget(row.path);
      this._unpacks++;
      this.applyDeletions({ root: this._split(row.path).root }).catch(() => {});
      return true;
    } catch (e) {
      await disk.rm(temp, { recursive: true, force: true }).catch(() => {});
      if (e === ended) return false;
      throw e;
    } finally {
      this._reserved.delete(rel);
    }
  }
  // Whether archived gallery `gid` (`row`) was followed to a folder beside its archive naming it at a later
  // generation than the one this library last published or read (gallery-manifest.js supersedes): an
  // unpack of it published there and cut short before the archive went — the other app's, or this
  // library's own (review 7 B6). Looked for at an unpack's names, as both apps pick them (the archive's
  // name without its extension, then " (2)" and on: _freePath, the website's reserveDir), as far as one is
  // there (_whose, under the shared rule); one that can't be told now fails the settle, tried again
  // (principle 6). The gallery is then where that folder is (library.js _followUnpacked), and nothing is
  // unpacked a second time.
  async _unpackedBeside(gid, row) {
    const base = String(row.path).replace(/\.(cbz|zip)$/i, '');
    for (let i = 1; ; i++) {
      const rel = `${base}${i > 1 ? ` (${i})` : ''}`;
      const whose = await this._whose(rel, gid);
      if (whose.kind === 'missing') return false;
      if (whose.kind === 'unreadable') throw Object.assign(new Error(`${rel} can't be read now`), { reason: 'unreadable' });
      if (whose.kind === 'ok' && this._newer(whose.manifest, gid)) return this.library._followUnpacked(gid, rel);
    }
  }
  // Whether a folder's manifest (its text) names gallery `gid` at a generation past the one this library
  // keeps it at (gallery-manifest.js supersedes).
  _newer(text, gid) {
    const read = text == null ? null : format.parseManifest(String(text), { galleryId: String(gid) });
    return read?.kind === 'ok' && format.supersedes(format.tokenOf(read.value), this.library._s('SELECT stamp FROM stamps WHERE gid = ?').get(String(gid))?.stamp);
  }

  // What an earlier desktop version put in archive `row` beside the pages, while its shiori.json names
  // gallery `gid` (gallery-manifest.js isOwnDescription): that shiori.json, the pictures it lists and
  // ComicInfo.xml, written with them — Shiori's own, which may go with the archive once it is unpacked.
  // None for an archive (its entries `entries`) describing no gallery; one whose shiori.json can't be read
  // now fails the unpack, tried again (S21: taken for none, the archive was left beside the gallery's
  // folder for good).
  async _earlierOwn(row, gid, entries) {
    if (!entries.has('shiori.json')) return [];
    const data = await this._read(row, 'shiori.json');
    if (!data) throw new Error(`shiori.json can't be read from ${row.path}`);
    const text = String(data);
    if (!await format.isOwnDescription('shiori.json', text, String(gid), '')) return [];
    const { pages } = JSON.parse(text);
    return ['shiori.json', 'ComicInfo.xml', ...(Array.isArray(pages) ? pages.map(p => p?.file).filter(f => typeof f === 'string') : [])];
  }

  // An archive whose pages are now in a folder — or whose gallery is deleted — deleted once nothing
  // reads it (or after a few seconds' wait for that), so a converted gallery doesn't take its space
  // twice. Resolves whether it is gone.
  async _discard(file) {
    for (let i = 0; i < 3 && this._reading.get(file); i++) await new Promise(r => setTimeout(r, 1000));
    return this._delete(file);
  }

  // ── Descriptions ──
  // Gallery `gid` brought up to date on disk now: its staged pages moved in, then its descriptions —
  // and its series' — written when out of date. After a change made by hand, when a job writing its
  // pages ends, and when the reader leaves it.
  async settle(gid) {
    const id = String(gid);
    const unpacks = this._unpacks;
    clearTimeout(this._timers.get(id));
    this._timers.delete(id);
    await this.place(id);
    await this.describe(id);
    const owner = this._ownerOf(id);
    if (owner) await this.describe(owner.galleryId);
    if (this._unpacks !== unpacks) await this._deleted();   // the archive its unpack let go, once what it held is published (_place)
  }

  // In due course, when nothing settles the gallery sooner: once it has been left alone a while — at
  // once after PUBLISH_EVERY changes since its last publication (D12). An archived gallery waits for its
  // lifecycle points (settle, flush), so a later `delay` changes nothing for it.
  scheduleDescribe(gid, delay = this.describeDelay) {
    const id = String(gid);
    if ((this._changes.get(id) || 0) >= PUBLISH_EVERY) delay = 0;
    if (delay > 0 && this._archived(id)) return;
    clearTimeout(this._describeTimers.get(id));
    const t = setTimeout(() => { this._describeTimers.delete(id); this.describe(id).catch(() => {}); }, delay);
    t.unref?.();
    this._describeTimers.set(id, t);
  }
  // Whether gallery `gid` is kept in an archive.
  _archived(gid) { const f = this._row(gid)?.format; return !!f && f !== 'folder'; }

  // Gallery `gid`'s changes published in its folder (or archive) — and, for a series' first gallery,
  // its series.json written — when it has changes its folder lacks, its folder is there and its library
  // folder may be written to (`work` as folders.js writable; by default 'publish', which a hidden folder
  // takes too, plan §3.4): one that can't be now waits, still pending (another app's folder until it is
  // taken back, one out of reach until it is back). Once the publication has committed, the files
  // waiting for it retire (_retire). `all`: brought up to date even when nothing waits to be (a folder
  // being removed from the library: a folder that has the generation published or read here already
  // is left as it is). Resolves { ok }: whether the folder now has what the index has — false when it
  // couldn't be written (tried again later) or was waiting to be and wasn't.
  async describe(gid, { all = false, work = null } = {}) {
    const id = String(gid);
    if (this._describing.has(id)) { await this._describing.get(id).catch(() => {}); return this.describe(id, { all, work }); }
    clearTimeout(this._describeTimers.get(id));
    this._describeTimers.delete(id);
    const lib = this.library;
    const may = work ?? 'publish';
    const life = this.life(id);
    const run = (async () => {
      const row = this._row(id);
      if (!row || row.unpack) return false;
      if (!row.pending && !all) return true;
      if (!lib.folders.writable(this.rootFor(id), may) || !await this._writesIn(row) || !this.still(life)) return false;
      if (!disk.existsSync(this._abs(row.path))) return false;
      const weighed = await this._weighGroup(id);
      if (!weighed.go || !this.still(life)) return false;   // its series command weighed as one first (S32): it waits, or was dropped
      this._touched.delete(id);
      const upTo = lib._s('SELECT max(rowid) AS n FROM retiring WHERE gid = ?').get(id)?.n ?? 0;
      const done = row.format === 'folder' ? await this._publish(id, row, may, life, weighed) : await this._describeArchive(id, row, life, weighed);
      if (!done?.token || !this.still(life)) return false;
      const { token, waited } = done;
      await this._describeSeries(id);
      if (!this.still(life)) return false;
      // Dropped as it landed (S42 D): written from what waited here (`waited`), it finds nothing waiting — a stand dropped
      // what waited after this publication read it (the others of a dropped command are stood by the stand that drops
      // it, scan.js folderStands, which doesn't wait for this publication), its rows read again from the folder's
      // version before this one landed (a change since would have left it waiting: _pend). The stamp kept is still the
      // token of what is in the folder (this publication), and the gallery waits again: its record as it stands is
      // published next, so the folder says what the library says. (Before, the stamp was written and nothing waited:
      // the library kept the stood rows, the folder this publication, the stamps equal — no check read it again.)
      let dropped = false;
      lib._tx(() => {
        lib._s('INSERT OR REPLACE INTO stamps (gid, stamp) VALUES (?, ?)').run(id, token);
        dropped = waited && !this._row(id)?.pending;
        if (dropped) lib._s('UPDATE files SET pending = 1 WHERE gid = ?').run(id);
        else if (!this._touched.has(id)) { lib._s('UPDATE files SET pending = 0, packed_at = ? WHERE gid = ?').run(Date.now(), id); this._ungroup(id); }
      });
      if (dropped) { this.scheduleDescribe(id); return false; }
      this._changes.delete(id);
      await this._letGo(id, upTo, may, life);
      return true;
    })();
    this._describing.set(id, run);
    let ok = false;
    try {
      ok = await run;
    } catch (e) {
      console.warn(`[shiori] describing gallery ${id} in the library folder failed:`, String(e?.message || e));
      if (this.still(life)) this.scheduleDescribe(id);
    } finally {
      if (this._describing.get(id) === run) this._describing.delete(id);   // (not a publication of a gallery made again since: _end)
    }
    await this._unstage(id);
    return { ok };
  }

  // Gallery `gid`'s folder in staging (inside the library folder's hidden .shiori: this library's own
  // there, library.js stagingDirs — and the folder's staging itself for one with files staged there
  // before S29b, `_before`), once nothing is staged in it: removed — only while empty, so a page staged
  // meanwhile is never lost with it (it makes the folder again: library.js _stage). Then this library's
  // own folder in that staging, once nothing is left in it either: a check looks into every folder of
  // .shiori/ (scan.js sweepLeftovers), which would cost it a look each (a page being staged as it goes
  // makes it again: library.js _writeStaged). Neither folder goes while a file is on its way into it: each
  // is removed through library.js _clearStaging. Looked for in the library's own staging and its own in the gallery's
  // folder — where its pages are staged (library.js _stagedName) — or `where` (the staging folders a start lists):
  // never another folder's, so a publication makes no call on another folder's drive (S42 B; one left there is that
  // folder's check's to clear, scan.js removeOrphans).
  async _unstage(gid, where = null) {
    const lib = this.library;
    const own = where ?? lib.stagingDirs([this.rootFor(gid)]);
    const before = this._before.has(String(gid)) ? lib.folders.ids().filter(id => lib.folders.writable(id)).map(id => lib._stagingOf(id)) : [];
    const emptyIn = async (dir) => (await disk.readdir(dir).catch(() => null))?.length === 0;
    for (const staging of [...own, ...before]) {
      const dir = path.join(staging, String(gid));
      const empty = async () => !this._staged(gid).length && !this._stagedOwn(gid).length && await emptyIn(dir);
      try {
        // Looked at twice: a page whose file was on its way in when it was first looked at has landed
        // by the second.
        if (!await empty()) continue;
        if (!await empty()) continue;
        await lib._clearStaging(dir);
        if (own.includes(staging) && staging !== lib.dataStagingDir && await emptyIn(staging)) await lib._clearStaging(staging);
      } catch {}
    }
    if (before.length && !this._staged(gid).length && !this._stagedOwn(gid).length) this._before.delete(String(gid));
  }

  // Gallery `gid`'s descriptions as the index holds it (gallery-files.js; its pages in its folder or
  // archive, and those about to be: `placing`, page number → the name each takes there; `without`, its
  // own pictures not there yet, as _generation has them): [{ name, data }] — and ComicInfo.xml,
  // for a CBZ, as its export has. They name the file each picture is in where it isn't the layout name
  // (a page whose layout name another page has: _nameFor), and a linked gallery's page the source
  // picture it shows (galleryFiles `fileOf`, `sourceOf`): each record's original is its `orig` here.
  _descriptions(gid, { comicInfo = false, placing = null, without = null } = {}) {
    const lib = this.library;
    const meta = lib._metaGet(gid);
    const left = (v) => (without ? withoutOwn(v, (rel) => without.has(rel)) : v);
    const records = lib._pageRows(gid).map(r => ({ ...left(lib._rowRecord(r)), blob: placing?.has(r.n) ? { at: 'p', entry: placing.get(r.n), size: parse(r.orig).size } : parse(r.orig) }))
      .filter(r => ['p', 'x'].includes(r.blob.at));
    const cover = left(lib._coverGet(gid));
    const fileOf = (src) => src?.$own ?? (src?.at === 'p' ? src.entry : null);
    const sourceOf = (rec) => (rec.blob.at === 'x' ? provenance(rec.blob) : null);
    const out = layout.galleryFiles({ meta, records, covers: { gallery: cover?.cover, series: cover?.seriesCover } }, '', { fileOf, sourceOf })
      .filter(f => DESCRIPTIONS.includes(f.name)).map(f => ({ name: f.name, data: Buffer.from(f.source) }));
    if (comicInfo) {
      const owner = meta?.parentId ? lib._metaGet(meta.parentId) : null;
      out.push({ name: 'ComicInfo.xml', data: Buffer.from(galleryExport.comicInfoXml(meta, { owner, pageCount: records.length })) });
    }
    return out;
  }

  // Gallery `gid`'s next generation as the index has it (gallery-manifest.js): { next — its manifest but
  // the descriptions: every slot's file, the size and time each was recorded written with, a linked
  // page's source picture, the generation after the one last published or read here, this app as its
  // writer — and texts, its descriptions by name (_descriptions) }. `placing`: pages about to be put where
  // they aren't yet (staged pages added to its archive, an archive's pages unpacked into a folder), page
  // number → the name each takes there; `without`: pictures of its own its records name that aren't
  // there yet (still staged, as an unpack goes), named by neither.
  _generation(gid, { placing = null, without = null } = {}) {
    const lib = this.library;
    const left = (v) => (without ? withoutOwn(v, (rel) => without.has(rel)) : v);
    const rows = lib._pageRows(gid), cover = left(lib._coverGet(gid));
    const known = recordedFiles(rows, cover);   // path → [size, mtime]: as the index recorded them
    const records = rows.map((r) => {
      const rec = left(lib._rowRecord(r)), orig = parse(r.orig), name = placing?.get(r.n);
      return { ...rec, blob: name ? { at: 'p', entry: name, size: orig.size } : orig };
    });
    const files = format.slotFiles({ records, covers: { gallery: cover?.cover, series: cover?.seriesCover } },
      (src) => src.$own ?? (src.at === 'p' ? src.entry : null));
    const sources = Object.fromEntries(records.filter(r => r.blob.at === 'x').map(r => [String(r.pageNum), provenance(r.blob)]));
    const texts = Object.fromEntries(this._descriptions(gid, { placing, without }).map(f => [f.name, f.data.toString('utf8')]));
    const sizes = Object.fromEntries([...known].filter(([f]) => format.isPicturePath(f)));
    const generation = format.generationOf(lib._s('SELECT stamp FROM stamps WHERE gid = ?').get(String(gid))?.stamp) + 1;
    return { next: { format: 'shiori-gallery', version: 2, galleryId: String(gid), generation, writer: lib.folders._me(), files, sizes,
      ...(Object.keys(sources).length ? { sources } : {}) }, texts };
  }

  // Gallery `gid`'s generation published in its folder (`row`) through the folder store (folder-store.js:
  // the folder opened for `work` — a removal's write-back, else 'publish' — and the gallery's directory
  // there): resolves { token: the one it is published at (gallery-manifest.js tokenOf), waited: whether it wrote
  // a generation of what waited here (describe: S42 D) }, or null when the folder can't take it now. A gallery with nothing waiting (a removal's write-back) writes nothing
  // where its folder has a generation already — the one last published or read here, or another app's
  // since, which a check reads (D4) — nor where none was ever published that this library knew of
  // (gallery-manifest.js nothingToWrite: an earlier version's folder, an overlay not described yet), and is
  // published only where the folder's manifest is lost or damaged. Its place is held through the folder store
  // (hold, its Root.gallery): another app's publication there stands — what waited here for it is dropped,
  // reported, and nothing of this library's is published over it.
  // Only the gallery whose place it held (`life`, its publication's) is published there: one deleted meanwhile
  // isn't — its deletion, waiting for this, takes the folder — nor a gallery made again under its id since. And only for
  // the command its weighing was about (`weighed`, _weighGroup's answer: S42 A): one made since is none of this
  // publication's — nothing published, the gallery asked again.
  async _publish(gid, row, work, life, weighed) {
    const lib = this.library;
    const { root, rest } = this._split(row.path);
    const opened = await lib.store.open({ id: root, location: lib.rootDir(root) }, { purpose: work === 'removal' ? 'removal' : 'publish' });
    if (opened.status !== 'ok' || !this.still(life)) return null;
    const found = await this.hold(gid, { rel: row.path, ask: (view) => opened.root.gallery(rest, gid, view) });
    if (!this.still(life)) return null;
    if (found.kind === 'conflict') this._conflict(row);
    if (found.kind !== 'ok') return null;
    const now = this._row(gid);
    const had = this._stamp(gid);
    if (!now.pending) {
      const there = (await found.dir.manifest()).kind;
      if (!this.still(life)) return null;
      if (format.nothingToWrite(had, there)) return { token: had, waited: false };
    }
    // Its group as its generation is read (one synchronous step to the write): only now, its own place held 'ok', is its
    // command taken as weighed whole (S41 A).
    if (!this._weighedStill(gid, weighed)) { this.scheduleDescribe(gid); return null; }
    this._groupWeighed(gid, weighed);
    const waited = !!this._row(gid)?.pending;
    // Pictures of its own still staged (not moved in yet, or not in staging: _stagedMissing) named by none.
    const { next, texts } = this._generation(gid, { without: new Set(this._stagedOwn(gid).map(s => s.rel)) });
    const done = await found.dir.publish({ manifest: next, descriptions: texts });
    lib.writes.add('descriptions', done.bytes);
    return { token: done.token, waited };
  }

  // An archive's changes published: the descriptions that changed and its manifest (format v2, naming
  // the entries it is appended with) added at its end with one new directory (zip.js appendZip —
  // nothing else in it is written again), the length it had kept first, so an addition the app didn't
  // finish is cut off again (resume). An archive not in the gallery format (added by hand) is left as
  // it is: resolves null (its descriptions are only the index's), else { token, waited } as _publish does.
  // (`weighed`: as _publish's.)
  async _describeArchive(gid, row, life, weighed) {
    return this._exclusive(gid, () => this._describeArchiveNow(gid, row, life, weighed));
  }
  async _describeArchiveNow(gid, row, life, weighed) {
    const lib = this.library;
    if (!this.still(life)) return null;
    const file = this._abs(row.path);
    // Its place held (hold): a generation another app appended there since stands — what waited here for it
    // dropped — and nothing of this library's is added over it (one damaged is: T08).
    const had = this._stamp(gid);
    const held = await this.hold(gid, { rel: row.path });
    if (held.kind !== 'ok' || !this.still(life)) return null;
    if (this._stamp(gid) !== had) return { token: this._stamp(gid), waited: false };   // the archive's version read here: nothing of this library's to add
    const dir = await this._directory(file);
    if (!this.still(life) || !this._formatted(dir)) return null;
    const changes = await this._archiveChanges(gid, row, dir, { life });
    if (!changes) return null;
    // Its group once what it adds is read (S42 A, as _publish's) — and its command taken as weighed whole (S41 A).
    if (!this._weighedStill(gid, weighed)) { this.scheduleDescribe(gid); return null; }
    this._groupWeighed(gid, weighed);
    const waited = !!this._row(gid)?.pending;
    const { add, drop, token } = changes;
    if (!add.length && !drop.length) return { token, waited: false };
    const { size } = await disk.stat(file);
    if (!this.still(life)) return null;
    lib._s('UPDATE files SET tail = ? WHERE gid = ?').run(size, gid);
    lib.writes.addArchive(await appendZip(file, add, { drop }));
    this._wroteArchive(gid, row, life);
    this._dirs.delete(file);
    if (!this.still(life)) return null;
    lib._s('UPDATE files SET tail = NULL WHERE gid = ?').run(gid);
    return { token, waited };
  }
  // Whether an archive's directory (`dir`) is in the gallery format: it describes itself.
  _formatted(dir) { return dir.has(content.MANIFEST_FILE) || dir.has('metadata.json') || dir.has('image_records.json'); }

  // What publishing gallery `gid` adds to its archive (`row`, its directory `dir`): { add, drop, token }
  // — its descriptions that differ from the archive's (and ComicInfo.xml, for a CBZ, as its export has),
  // its manifest unless the archive's names the same files and descriptions already, and the
  // descriptions it no longer has. `placing` and `without` as for _generation — by default, every picture of
  // its own still staged (only a settle adds them: _settleArchive).
  // `adding`: pictures the caller adds to the archive with these (name → size, a settle's staged pages and pictures):
  // a generation of their own — one replacing an entry by its name changes no description, yet the archive holds
  // another picture, which a generation must say (S30: none was, so no app saw the change, and its recorded size
  // was the old picture's).
  // `life`: the gallery of the publication or settle asking — resolves null, nothing to add, once it was deleted.
  async _archiveChanges(gid, row, dir, { placing = null, without = new Set(this._stagedOwn(gid).map(s => s.rel)), adding = new Map(), life } = {}) {
    const file = this._abs(row.path);
    const differs = async (name, data) => { const e = dir.get(name); return !e || e.size !== data.length || !(await readEntry(file, e)).equals(data); };
    const listed = this._descriptions(gid, { comicInfo: row.format === 'cbz', placing, without });
    const { next, texts } = this._generation(gid, { placing, without });
    const add = [];
    for (const f of listed) if (await differs(f.name, f.data)) add.push(f);
    const drop = DESCRIPTIONS.filter(name => dir.has(name) && !listed.some(f => f.name === name));
    const had = dir.get(content.MANIFEST_FILE) ? format.parseManifest(String(await readEntry(file, dir.get(content.MANIFEST_FILE))), { galleryId: gid, archive: true }) : null;
    if (!this.still(life)) return null;
    const prev = had?.kind === 'ok' ? had.value : null;
    const fresh = format.archiveManifest({ ...next, generation: Math.max(next.generation, (prev?.generation ?? 0) + 1) }, texts);
    const same = prev && JSON.stringify([prev.files, prev.descriptions, prev.sources ?? null]) === JSON.stringify([fresh.files, fresh.descriptions, fresh.sources ?? null]);
    if (same && !adding.size && !add.length && !drop.length) return { add, drop, token: format.tokenOf(prev) };
    fresh.sizes = Object.fromEntries(format.namedPictures(fresh.files).map(f => [f, [adding.get(f) ?? dir.get(f)?.size ?? next.sizes[f]?.[0] ?? 0, 0]]));
    add.push({ name: content.MANIFEST_FILE, data: Buffer.from(format.manifestText(fresh)) });
    return { add, drop, token: format.tokenOf(fresh) };
  }

  // `fn` once nothing else writes to gallery `gid`'s archive, and nothing else does until it is done.
  _exclusive(gid, fn) {
    const id = String(gid);
    const run = (this._writing.get(id) || Promise.resolve()).then(fn, fn);
    const settled = run.catch(() => {});
    this._writing.set(id, settled);
    settled.then(() => { if (this._writing.get(id) === settled) this._writing.delete(id); });
    return run;
  }

  // An archive in the gallery format settled: what waits in staging for it (pages, pictures of its
  // own) and its out-of-date descriptions added at its end with one new directory listing what it
  // holds now (and no longer what was removed) — nothing in it written again. Unless that would
  // leave more than UNUSED_AT_MOST of it unused: with pictures waiting, 'unpack' (into a folder, where
  // they move in by renaming, so it writes least); with none, it is rewritten as a fresh archive — never
  // one holding the person's files (_foreignIn: F6), which keep their place in its directory, nor one
  // changed since Shiori last wrote it (_asRecorded: S14), which is added to as it is.
  // Resolves 'done' or 'unpack' — 'done', nothing more written, once the gallery of the settle's `life` was deleted.
  async _settleArchive(gid, row, life) {
    return this._exclusive(gid, async () => {
      const lib = this.library;
      if (!this.still(life)) return 'done';
      const file = this._abs(row.path);
      const dir = await this._directory(file);
      if (!this.still(life)) return 'done';
      const rows = lib._pageRows(gid);
      // What waits staged that isn't in staging is reported (_stagedMissing) and left out of this addition,
      // still waiting, named by none; a look that fails fails the settle, tried again (principle 6).
      const absent = new Set();
      for (const f of [...rows.map(r => parse(r.orig)).filter(o => o.at === 's').map(o => o.file), ...this._stagedOwn(gid).map(s => s.file)]) {
        if (!await stagedNow(lib._staged(f))) absent.add(f);
      }
      if (!this.still(life)) return 'done';
      const live = new Map();       // name → { size, from? (staging), data? (a description) }
      const placing = new Map();    // page number → { name, row } staged pages to add
      for (const r of rows) {
        const orig = parse(r.orig);
        if (orig.at === 's') {
          if (absent.has(orig.file)) { this._stagedMissing(gid, `page ${r.n}`); continue; }
          const name = this._nameFor(gid, r, orig, null);
          placing.set(r.n, { name, row: r });
          live.set(name, { size: orig.size, from: lib._staged(orig.file) });
        } else if (orig.at === 'p') live.set(orig.entry, { size: dir.get(orig.entry)?.size ?? orig.size });
      }
      const left = new Set(this._stagedOwn(gid).filter(s => absent.has(s.file)).map(s => { this._stagedMissing(gid, s.rel); return s.rel; }));
      const stagedOwn = this._stagedOwn(gid).filter(s => !absent.has(s.file));
      const staged = new Map(stagedOwn.map(s => [s.rel, s]));
      for (const [rel, size] of ownFiles(lib._coverGet(gid), ownFiles(rows.map(r => parse(r.record))))) {
        if (left.has(rel)) { if (dir.has(rel)) live.set(rel, { size: dir.get(rel).size }); continue; }   // what it replaces stays
        const s = staged.get(rel);
        live.set(rel, s ? { size: s.size, from: lib._staged(s.file) } : { size: dir.get(rel)?.size ?? size ?? 0 });
      }
      this._touched.delete(gid);
      // Its descriptions, and its manifest last (_archiveChanges): each kept as the archive has it unless
      // it changed.
      const names = new Map([...placing].map(([n, p]) => [n, p.name]));
      const adding = new Map([...live].filter(([, v]) => v.from).map(([name, v]) => [name, v.size]));
      const described = await this._archiveChanges(gid, row, dir, { placing: names, without: left, adding, life });
      if (!described || !this.still(life)) return 'done';
      for (const d of this._descriptions(gid, { comicInfo: row.format === 'cbz', placing: names, without: left })) live.set(d.name, { size: d.data.length });
      if (dir.has(content.MANIFEST_FILE)) live.set(content.MANIFEST_FILE, { size: dir.get(content.MANIFEST_FILE).size });
      for (const d of described.add) { live.delete(d.name); live.set(d.name, { size: d.data.length, data: d.data }); }
      const add = [...live].filter(([, v]) => v.from || v.data).map(([name, v]) => (v.from ? { name, from: v.from } : { name, data: v.data }));
      const foreign = new Set(await this._foreignIn(file, dir).catch(() => [...dir.keys()]));
      if (!this.still(life)) return 'done';
      const drop = [...dir.keys()].filter(name => !live.has(name) && !foreign.has(name));
      // Its rows pointed at what it now holds; the staging files that held it deleted at once after
      // (so the gallery's folder in staging can go when it is next described).
      const finish = () => {
        const gone = [];
        lib.asFolderWork(this.rootFor(gid), () => lib._tx(() => {
          for (const [n, { name, row: r }] of placing) {
            const now = lib._pageRow(gid, n);
            if (now?.orig !== r.orig) continue;   // replaced meanwhile: its new page waits for the next settle
            const orig = parse(r.orig);
            lib._s('UPDATE pages SET orig = ? WHERE gid = ? AND n = ?').run(JSON.stringify({ at: 'p', entry: name, size: orig.size, type: orig.type }), gid, n);
            gone.push(lib._staged(orig.file));
          }
          for (const s of stagedOwn) {
            if (lib._s('SELECT file FROM staged_own WHERE gid = ? AND rel = ?').get(gid, s.rel)?.file !== s.file) continue;
            lib._s('DELETE FROM staged_own WHERE gid = ? AND rel = ?').run(gid, s.rel);
            gone.push(lib._staged(s.file));
          }
          lib._s('UPDATE files SET tail = NULL WHERE gid = ?').run(gid);
          lib._s('INSERT OR REPLACE INTO stamps (gid, stamp) VALUES (?, ?)').run(gid, described.token);
          if (!this._touched.has(gid)) lib._s('UPDATE files SET unpack = 0, pending = 0, packed_at = ? WHERE gid = ?').run(Date.now(), gid);
          lib._logIn(gid);
        }));
        for (const f of gone) disk.rmSync(f, { force: true });
      };
      if (!add.length && !drop.length) { finish(); return 'done'; }
      // How much of it would be unused once added to: all it would hold, but what it then lists.
      const { size } = await disk.stat(file);
      if (!this.still(life)) return 'done';
      const head = (name) => 30 + Buffer.byteLength(name);
      const directory = [...live.keys()].reduce((sum, name) => sum + 46 + Buffer.byteLength(name), 22);
      const after = size + add.reduce((sum, e) => sum + head(e.name) + live.get(e.name).size, 0) + directory;
      const used = [...live].reduce((sum, [name, v]) => sum + head(name) + v.size, 0) + directory;
      if (!foreign.size && (after - used) / after > UNUSED_AT_MOST) {
        if (placing.size || stagedOwn.length) return 'unpack';
        if (this._asRecorded(gid, file)) {
          await this._compact(gid, row, live, dir, life);
          if (this.still(life)) finish();
          return 'done';
        }
      }
      lib._s('UPDATE files SET tail = ? WHERE gid = ?').run(size, gid);
      lib.writes.addArchive(await appendZip(file, add, { drop }));
      this._wroteArchive(gid, row, life);
      this._dirs.delete(file);
      if (!this.still(life)) return 'done';
      finish();
      lib.publishFeed(gid);
      return 'done';
    });
  }

  // An archive with too much of it unused and nothing waiting in staging, written whole once as a
  // fresh archive of what it holds (`live`, as _settleArchive lists it), which takes its place — unless
  // it changed while that was written (the person's edit is never replaced: S14), when it rejects — or the
  // gallery of the settle's `life` was deleted meanwhile, when it is left as it was.
  async _compact(gid, row, live, dir, life) {
    const lib = this.library;
    const file = this._abs(row.path), temp = `${file}.shiori-tmp`;
    const entries = [...live].map(([name, v]) => (v.data ? { name, data: v.data } : { name, read: () => readEntry(file, dir.get(name)) }));
    try {
      lib.writes.addArchive(await writeZip(temp, entries));
      if ((await readDirectory(temp)).size !== entries.length) throw new Error('the archive did not read back');
      for (let i = 0; i < 3 && this._reading.get(file); i++) await new Promise(r => setTimeout(r, 1000));
      // One synchronous step from here: its size and time, which the rename keeps, recorded as soon as it
      // is in place, with no file call between that a kill could stop in.
      const st = disk.statSync(temp);
      if (!this.still(life)) { await disk.rm(temp, { force: true }).catch(() => {}); return; }
      if (this._row(gid)?.path !== row.path || !this._asRecorded(gid, file)) throw new Error('moved or changed meanwhile');
      disk.renameSync(temp, file);
      this._wroteArchive(gid, row, life, st);
      this._dirs.delete(file);
    } catch (e) {
      await disk.rm(temp, { force: true }).catch(() => {});
      throw e;
    }
  }

  // A series' series.json in its folder (written for the series' first gallery): the members in
  // order and the folders they are in.
  async _describeSeries(gid) {
    const life = this.life(gid);
    const owner = this._ownerOf(gid);
    if (!owner || String(owner.galleryId) !== String(gid)) return;
    const folder = this._seriesFolder(owner);
    if (!folder) return;
    const folders = owner.chapters.map(c => {
      const rel = this._row(c.id)?.path;
      const inside = rel?.startsWith(`${folder}/`) ? rel.slice(folder.length + 1).replace(/\.(cbz|zip)$/i, '') : null;
      return inside && inside.split('/').length <= (owner.versionFolders ? 2 : 1) ? inside : undefined;
    });
    const manifest = layout.seriesManifest(owner, { folders });
    const data = Buffer.from(JSON.stringify(manifest, null, 2));
    await replaceFile(path.join(this._abs(folder), 'series.json'), data);
    this.library.writes.add('descriptions', data.length);
    // Its second version made: the chapters it had, in the series' folder itself, go into their version's folder. Only now
    // that the command that made it is published, and each by a settle of its own, which holds its place first (_regroup).
    // A chapter kept anywhere else (by hand) stays there. The series as it is now, not as it was described.
    if (!this.still(life)) return;
    this._groupVersions(this._ownerOf(gid), folder);
  }

  // The members of series `owner` that are in its folder `folder` but not in their version's folder there: moved at
  // their next settle.
  _groupVersions(owner, folder) {
    if (!owner?.versionFolders) return;
    const takes = new Map();   // a version's folder → whether chapters can go into it
    for (const [id, at] of members.memberPlaces(owner)) {
      const row = this._row(id), parent = row && path.posix.dirname(row.path), dir = at.folder ? `${folder}/${at.folder}` : folder;
      if (!row || row.source || parent === dir || (parent !== folder && path.posix.dirname(parent) !== folder)) continue;
      if (!takes.has(dir)) takes.set(dir, dir === folder || this._takesChapters(dir));
      if (!takes.get(dir)) continue;
      this._regroupWanted.add(id);
      this.schedule(id);
    }
  }

  // ── Moving a gallery to another library folder ──
  // Gallery `gid` moved to library folder `root`: what waits in staging is settled into its folder
  // first; its folder (or archive) is renamed there under a free name — a series member into its
  // series' folder there, when it has one — and its row switched over in the same synchronous step
  // (D25). Where it can't be renamed (another drive), and for a linked gallery, it is copied there,
  // its row switched over in one synchronous step, and the old copy deleted. If the gallery changed
  // while it was being copied, the copy goes and it is copied again. A gallery with no files yet only
  // changes where it goes; a record with metadata
  // only belongs to no folder (nothing moves). A linked gallery becomes the library's own in its new
  // place, its source noted as removed in the folder it left (A11). Both folders must take the change
  // (folders.js: `root` shown, held and reachable; the one it leaves writable — `work` 'removal' for
  // a folder's removal moving its galleries out). Resolves whether it moved.
  async moveTo(gid, root, { work = null } = {}) {
    const lib = this.library;
    const id = String(gid);
    const life = this.life(id);   // a move asked for a gallery deleted meanwhile moves none made again since (review 11 B7)
    lib.folders.dir(root);
    const leaving = this.rootFor(id);
    if (leaving === root) return false;
    lib.folders.assertMoveTo(root);
    lib.folders.assertWritable(leaving, work);
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.place(id, { work });
      if (!this.still(life)) return false;
      // The settle a settle that joined this one set going again isn't wanted: this one has just settled
      // the gallery, and the move would only find it busy again (each attempt the same).
      clearTimeout(this._timers.get(id));
      this._timers.delete(id);
      await this._describing.get(id)?.catch(() => {});   // descriptions being written land first
      if (!this.still(life)) return false;
      // Its place held (hold): another app's publication there since this library read it stands — what
      // waited here for it dropped, reported — and the move carries the gallery as the folder has it.
      const held = this._row(id) && this._row(id).state !== 'missing' ? await this.hold(id) : contract.MISSING;
      if (!this.still(life)) return false;
      const row = this._row(id);
      if (!row) {
        if (!lib._s('SELECT 1 FROM places WHERE gid = ?').get(id)) return false;
        lib._tx(() => { lib._logIn(id); lib._s('UPDATE places SET root = ? WHERE gid = ?').run(root, id); });
        return true;
      }
      const from = this._abs(row.path);
      const whose = row.state === 'missing' ? contract.MISSING : held;
      if (whose.kind === 'conflict') throw this._conflict(row);
      if (whose.kind !== 'ok') throw new BackendError('unavailable', `the files of gallery ${id} can't be found`);
      const ext = row.format === 'folder' ? '' : `.${row.format}`;
      const owner = this._ownerOf(id);
      const place = owner && !row.source ? this._memberPlace(owner, id, this._seriesFolder(owner, root) || this._freePath(this._join(root, layout.seriesName(owner)))) : null;
      const rel = row.source ? this._freePath(this._join(root, layout.galleryName(lib._metaGet(id) || { galleryId: id }))) : place
        ? this._freePath(`${place.dir}/${place.name}`, ext)
        : this._freePath(this._join(root, path.posix.basename(this._split(row.path).rest).replace(/\.(cbz|zip)$/i, '')), ext);
      const to = this._abs(rel), temp = tempBeside(to);
      const linkedPlaced = new Map();   // page → where a linked gallery's page from its source is now
      let token = null;                 // a linked gallery's copy: the generation its reservation published
      const signature = () => JSON.stringify([this._row(id), lib._pageRows(id).map(r => [r.n, r.orig, r.record]),
        lib._s('SELECT record FROM covers WHERE gid = ?').get(id)?.record ?? null, this._stagedOwn(id)]);
      const before = signature();
      const leftAt = this._stamp(id);   // the version the move carries: what the place it leaves is weighed by as it goes
      // Its row switched over to `rel` in the library's transaction, and only into a folder that can
      // still take it (shown, held and reachable — not one hidden, removed or taken over meanwhile:
      // F02) — its place with it (library.js _placesIn). What it leaves is let go by the same step: a
      // copy's old folder or archive recorded for deletion (_deletingIn), a linked gallery's source
      // noted as removed where it was (folders.js removedIn). Throws when it is refused.
      const switchOver = (renamed = false) => lib._tx(() => {
        lib.folders.assertMoveTo(root);
        lib._logIn(id);
        if (renamed) return this._renamedIn(row, rel);
        if (!row.source) this._deletingIn(row);
        lib._s('UPDATE files SET path = ?, source = NULL WHERE gid = ?').run(rel, id);
        lib._s('DELETE FROM retiring WHERE dir = ? AND gid IS NULL').run(rel);   // the copy, recorded as it was renamed there
        if (token) lib._s('INSERT OR REPLACE INTO stamps (gid, stamp) VALUES (?, ?)').run(id, token);
        for (const [n, orig] of linkedPlaced) lib._s('UPDATE pages SET orig = ? WHERE gid = ? AND n = ?').run(JSON.stringify(orig), id, n);
        if (row.source) lib.folders.removedIn(leaving, id, row.path, this.sourceOf(row), leftAt);
        this._pend(id);
        this._pendOwner(id);
      });
      this._reserved.add(rel);
      // The library's own gallery is moved by renaming its folder or archive there (D25): no picture
      // written again. Renamed and switched over in one synchronous step — while nothing else writes
      // to its archive (_exclusive), and only when nothing changed, is being settled or described
      // since it was looked at — then renamed back should the switch be refused. The rename is
      // recorded first (`moving`): one the app stops in is finished at the next start (F8), as is one
      // whose rename back can't be made (its drive gone meanwhile), or as soon as a read of the gallery
      // can tell (finishMoves). A rename the disk won't do (another drive; Windows holding a file in it
      // for a moment) leaves it to the copy.
      let renamed = 'copy';
      if (!row.source) {
        try {
          await disk.mkdir(path.dirname(to), { recursive: true });
          renamed = await this._exclusive(id, () => {
            if (!this.still(life)) return 'gone';
            if (signature() !== before || this._placing.has(id) || this._describing.has(id)) return 'changed';
            this._moving(id, rel);
            try { disk.renameSync(from, to); } catch (e) {
              this._moving(id, null);
              if (['EXDEV', 'EPERM', 'EBUSY', 'EACCES'].includes(e?.code)) return 'copy';
              throw e;
            }
            try { switchOver(true); } catch (e) { disk.renameSync(to, from); this._moving(id, null); throw e; }
            return 'moved';
          });
        } catch (e) { this._reserved.delete(rel); throw e; }
      }
      if (renamed !== 'copy') this._reserved.delete(rel);
      if (renamed === 'gone') return false;
      if (renamed === 'changed') continue;
      if (renamed === 'moved') {
        this._forget(row.path);
        if (lib.folders.writable(leaving, work)) await this._tidy(path.dirname(from)).catch(() => {});
        this.scheduleDescribe(id, 0);
        return true;
      }
      try {
        await disk.mkdir(path.dirname(to), { recursive: true });
        // Not what a write under way holds aside, nor its files waiting to retire (its descriptions are
        // published again in its new place).
        const retiring = new Set(lib._s('SELECT name FROM retiring WHERE dir = ?').all(row.path).map(r => path.join(from, ...r.name.split('/'))));
        // A linked gallery's copy is a folder of the library's own: reserved — so it names the gallery
        // from its first moment (principle 2) — then given its overlay's pictures alone (its
        // descriptions are published afresh, from the index, in the copy's own .shiori/: D7).
        // Each file keeps its modification time (Windows' copy does so itself), so the size and time the
        // gallery's records keep of it still name it there (principle 4): a file let go later is deleted.
        const taken = (src) => !src.endsWith('.shiori-tmp') && !retiring.has(src);
        const copy = { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true };
        if (row.source) {
          ({ token } = this._reserveAt(temp, id));
          for (const d of format.PICTURE_DIRS) {
            const at = path.join(from, ...d.split('/')), into = path.join(temp, ...d.split('/'));
            if (!(await statIn(at))) continue;   // none there, as the shared rule takes it; a look that fails fails the move
            await disk.mkdir(path.dirname(into), { recursive: true });
            await disk.cp(at, into, { ...copy, filter: (src) => src === at || (taken(src) && format.isPictureName(src)) });
          }
        } else if (row.format === 'folder') await disk.cp(from, temp, { ...copy, filter: taken });
        else await disk.copyFile(from, temp, disk.constants.COPYFILE_EXCL);
        // A linked gallery's pages in its source: written into it as the gallery format puts them.
        if (row.source && this.still(life)) {
          for (const r of lib._pageRows(id)) {
            const orig = parse(r.orig);
            if (orig.at !== 'x') continue;
            const name = layout.layoutPath.original(r.n, layout.originalExt(orig.type, r.key));
            await disk.mkdir(path.join(temp, 'images'), { recursive: true });
            await disk.writeFile(path.join(temp, ...name.split('/')), await this._readSource(row, orig.entry));
            linkedPlaced.set(r.n, { at: 'p', entry: name, size: orig.size, type: orig.type });
          }
        }
        lib.writes.add(row.format === 'folder' ? 'pages' : 'archive', await bytesIn(temp));
        const copied = await asWritten(temp);
        // One synchronous step from here: renamed into place and switched over only when nothing changed
        // while it was copied — the copy recorded first, each file as written, to retire (_retire) should
        // the app stop before the switch (F8) — and deleted again should the switch be refused, the
        // gallery left where it was.
        if (!this.still(life) || signature() !== before) {
          await disk.rm(temp, { recursive: true, force: true });
          if (!this.still(life)) return false;
          continue;
        }
        lib._tx(() => { for (const f of copied) this._retireIn(rel, f.name, f, null); });
        disk.renameSync(temp, to);
      } catch (e) {
        lib._s('DELETE FROM retiring WHERE dir = ? AND gid IS NULL').run(rel);   // it never took its place
        await disk.rm(temp, { recursive: true, force: true }).catch(() => {});
        throw e;
      } finally {
        this._reserved.delete(rel);
      }
      try {
        switchOver();
      } catch (e) {
        await disk.rm(to, { recursive: true, force: true }).catch(() => {});
        throw e;
      }
      this._forget(row.path);
      await (row.source ? lib.folders.publishRemoved(leaving, { work }) : this.applyDeletions({ root: leaving, work })).catch(() => {});
      this.scheduleDescribe(id, 0);
      return true;
    }
    throw new BackendError('conflict', `gallery ${id} kept changing while it was being moved`);
  }

  // ── Places ──
  // A folder (or, with `ext`, an archive) no gallery has, nothing is being written to (`_reserved`: a
  // write making it whole beside it, tempBeside) and nothing on disk holds: `base`, or `base (2)`,
  // `base (3)`… A temporary a kill left beside it takes no name (review 4 O2).
  _freePath(base, ext = '') {
    const lib = this.library;
    for (let i = 1; ; i++) {
      const rel = `${base}${i > 1 ? ` (${i})` : ''}${ext}`;
      const taken = this._reserved.has(rel) || lib._s('SELECT 1 FROM files WHERE path = ?').get(rel)
        || lib._s('SELECT 1 FROM retiring WHERE dir = ?').get(rel) || disk.existsSync(this._abs(rel));
      if (!taken) return rel;
    }
  }

  // Where a gallery is first placed: a folder named after it at the top of the library folder, or —
  // a series member — "<Series> Ch. 001" in its series' folder (where its other members are, or a
  // new one named after the series), or "Ch. 001" in its version's folder there (_memberPlace). `given`: its metadata when it isn't stored yet.
  _choosePath(gid, given, root = this.rootFor(gid)) {
    const lib = this.library;
    const owner = this._ownerOf(gid) || (given?.parentId ? lib._metaGet(given.parentId) : null);
    if (!owner) return this._freePath(this._join(root, layout.galleryName(lib._metaGet(gid) || given || { galleryId: gid })));
    const place = this._memberPlace(owner, gid, this._seriesFolder(owner, root) || this._freePath(this._join(root, layout.seriesName(owner))));
    return this._freePath(`${place.dir}/${place.name}`);
  }

  // ── Archiving ──
  // Galleries left alone for archiveAfter, archived one at a time: looked for a minute after the
  // app starts, then every hour, and soon after the setting changes.
  _sweepLater(delay = HOUR) {
    clearTimeout(this._sweepTimer);
    this._sweepTimer = setTimeout(() => { this.sweep().catch(() => {}).finally(() => this._sweepLater()); }, delay);
    this._sweepTimer.unref?.();
  }
  sweepSoon() { this._sweepLater(5000); }

  sweep() {
    if (this._sweeping) return this._sweeping;
    this._sweeping = (async () => {
      await this._retire();
      if (!(this.archiveAfter > 0)) return;
      const before = Date.now() - this.archiveAfter;
      let after = [-1, ''];   // the last gallery looked at: (used_at, gid), in the order they are due
      for (;;) {
        const due = this.library._s(`SELECT gid, used_at FROM files WHERE format = 'folder' AND used_at < ?
          AND (used_at > ? OR (used_at = ? AND gid > ?)) ORDER BY used_at, gid LIMIT 32`).all(before, after[0], after[0], after[1]);
        if (!due.length) return;
        for (const { gid, used_at } of due) {
          after = [used_at, gid];
          await this.archive(gid).catch((e) => console.warn(`[shiori] archiving gallery ${gid} failed:`, String(e?.message || e)));
        }
      }
    })().finally(() => { this._sweeping = null; });
    return this._sweeping;
  }

  // Whether gallery `gid` (its files row `row`) can be archived now: a folder that is there, its
  // descriptions written, nothing staged, left to delete, to move or under way, and not open in a
  // reader.
  _idle(gid, row) {
    return row?.format === 'folder' && !row.source && row.state === 'packed' && !row.pending && !row.unpack
      && !this._staged(gid).length && !this._retiring(gid).length && !this._stagedOwn(gid).length && !this._regroupWanted.has(gid)
      && !this.library.reading.has(gid) && !this._placing.has(gid) && !this._describing.has(gid);
  }

  // What gallery `gid`'s files are made from, to tell whether it changed while being archived.
  _signature(gid) {
    const lib = this.library;
    return JSON.stringify([lib._pageRows(gid).map(r => [r.n, r.orig, r.record]),
      lib._s('SELECT record FROM covers WHERE gid = ?').get(gid)?.record ?? null,
      lib._s('SELECT record FROM meta WHERE gid = ?').get(gid)?.record ?? null]);
  }

  // What archiving gallery `gid` writes — its folder's files, each under the name it has there: its
  // descriptions, pages and pictures of its own (ComicInfo.xml too, for a CBZ), and its manifest last
  // (format v2, naming those entries) — as { entries, token: the token it is published at }, or null
  // when the folder holds anything else (put there by hand, or a write under way) or lacks one of them.
  // Its own .shiori/ (the folder's manifest and stored descriptions) is Shiori's, and not copied: the
  // archive's manifest takes its place; so are the browser's swap files a website write left (SWAP_FILE),
  // which go with the folder.
  async _archiveEntries(gid, dir, archiveFormat, life) {
    const lib = this.library;
    const rows = lib._pageRows(gid).sort((a, b) => a.n - b.n);
    const pictures = new Map();   // name → size
    for (const r of rows) {
      const orig = parse(r.orig);
      if (orig.at !== 'p') return null;
      pictures.set(orig.entry, orig.size ?? null);
    }
    const own = ownFiles(lib._coverGet(gid), ownFiles(rows.map(r => parse(r.record))));
    for (const [rel, size] of [...own].sort(([a], [b]) => (a < b ? -1 : 1))) pictures.set(rel, size);
    const descriptions = this._descriptions(gid, { comicInfo: archiveFormat === 'cbz' });
    const named = new Set([...pictures.keys(), ...DESCRIPTIONS]);
    for (const name of await filesIn(dir)) {
      if (!named.has(name) && !name.startsWith('.shiori/') && !WINDOWS_FILES.has(name.toLowerCase()) && !content.SWAP_FILE.test(name)) return null;
    }
    if (!this.still(life)) return null;
    const sizes = {};
    for (const [name, size] of pictures) {
      const stat = disk.statSync(path.join(dir, ...name.split('/')), { throwIfNoEntry: false });
      if (!stat?.isFile() || (size != null && stat.size !== size)) return null;
      sizes[name] = [stat.size, 0];
    }
    const { next, texts } = this._generation(gid);
    const manifest = format.archiveManifest({ ...next, sizes }, texts);
    return { token: format.tokenOf(manifest), entries: [
      ...descriptions.filter(d => d.name !== 'ComicInfo.xml'),
      ...[...pictures.keys()].map(name => ({ name, from: path.join(dir, ...name.split('/')) })),
      ...descriptions.filter(d => d.name === 'ComicInfo.xml'),
      { name: content.MANIFEST_FILE, data: Buffer.from(format.manifestText(manifest)) },
    ] };
  }

  // Gallery `gid` archived: its folder's files written once into one archive beside it (stored, in
  // archiveFormat), read back, then — in one synchronous step, when the gallery hasn't changed
  // meanwhile — put in the folder's place. The folder retires: each file of it Shiori wrote, named as
  // it is now (what an archiving let go is deleted by name, never whatever holds its path later: T03),
  // and the archive is named there too until the gallery has it (an archiving cut short leaves it to
  // delete).
  // Resolves whether it was archived.
  async archive(gid) {
    const id = String(gid);
    const lib = this.library;
    const life = this.life(id);
    if (!this._idle(id, this._row(id)) || !lib.folders.writable(this.rootFor(id))) return false;
    // Its place held (hold): its folder must name it (principle 2), and another app's publication there since
    // this library read it stands — read here first, so what is archived is the folder's version.
    if ((await this.hold(id)).kind !== 'ok' || !this.still(life)) return false;
    const row = this._row(id);
    if (!this._idle(id, row)) return false;
    // The publication the folder holds as it is let go: its files retire only while it still holds that one (_retire).
    const held = { gid: id, token: this._stamp(id) };
    const archiveFormat = this.archiveFormat === 'cbz' ? 'cbz' : 'zip';
    const dir = this._abs(row.path);
    const signature = this._signature(id);
    const made = await this._archiveEntries(id, dir, archiveFormat, life).catch(() => null);
    if (!this.still(life)) return false;
    if (!made) {   // left as a folder: looked at again after another while
      lib._s('UPDATE files SET used_at = ? WHERE gid = ?').run(Date.now(), id);
      return false;
    }
    const { entries, token } = made;
    const recorded = this._recorded(id);   // what its folder lets go (below), as the gallery has it now
    const rel = this._freePath(row.path, `.${archiveFormat}`);
    const file = this._abs(rel), temp = tempBeside(file);
    this._reserved.add(rel);
    try {
      lib.writes.addArchive(await writeZip(temp, entries));
      const written = await readDirectory(temp);
      const sizeOf = (e) => e.data?.length ?? disk.statSync(e.from).size;
      if (written.size !== entries.length || entries.some(e => written.get(e.name)?.size !== sizeOf(e))) throw new Error('the archive did not read back');
      // What the folder lets go: what its deletion would take, each while it is as Shiori wrote it
      // (ownedIn), and Windows' own files at its top (O3; one gone meanwhile as the shared rule takes it,
      // statNow — a look that fails stops the archiving, tried again later, never leaving that file to be
      // reported as the person's) — never a file the person put there, before or while the archive was
      // written (review 4 F4), which stays, and is reported (_retire).
      const leaving = await ownedIn(dir, id, recorded);
      for (const name of (await disk.readdir(dir)).filter(n => WINDOWS_FILES.has(n.toLowerCase()))) {
        const st = statNow(path.join(dir, name));
        if (st?.isFile()) leaving.push({ name, size: st.size, mtime: st.mtimeMs });
      }
      // One synchronous step from here.
      const now = this._row(id);
      if (!this.still(life) || now?.path !== row.path || !this._idle(id, now) || this._signature(id) !== signature) {
        await disk.rm(temp, { force: true });
        return false;
      }
      const st = disk.statSync(temp);
      this._retireIn(rel, '', { size: st.size, mtime: st.mtimeMs }, null);
      disk.renameSync(temp, file);
      lib._tx(() => {
        lib._s('UPDATE files SET path = ?, format = ?, zip_size = ?, zip_mtime = ? WHERE gid = ?').run(rel, archiveFormat, st.size, st.mtimeMs, id);
        lib._s(`DELETE FROM retiring WHERE dir = ? AND name = ''`).run(rel);
        for (const f of leaving) this._retireIn(row.path, f.name, f, null, held.token ? held : null);
        lib._s('INSERT OR REPLACE INTO stamps (gid, stamp) VALUES (?, ?)').run(id, token);
        lib._logIn(id);
      });
      lib.publishFeed(id);
    } catch (e) {
      await disk.rm(temp, { force: true }).catch(() => {});
      throw e;
    } finally {
      this._reserved.delete(rel);
    }
    this._forget(row.path);
    await this._retire();
    return true;
  }

  // What waits to retire with nothing more to wait for (`gid` null: a folder or archive no gallery has
  // any more — an archived gallery's old folder, an archive an archiving cut short left), deleted by
  // name, each file only while it is still as Shiori recorded it (folder-store.js deleteNamedIn: one
  // changed since is left, and reported; a folder left empty goes too). A row is forgotten once its file
  // is gone or found changed, or once a gallery has its path again (found there by a check); one that
  // couldn't be deleted now is tried again at the next sweep. Only where its library folder may be
  // written to (`work` as folders.js writable).
  async _retire({ work = null } = {}) {
    const lib = this.library;
    const byDir = new Map();
    for (const r of lib._s('SELECT rowid AS seq, dir, name, size, mtime, held FROM retiring WHERE gid IS NULL').all()) {
      if (!byDir.has(r.dir)) byDir.set(r.dir, []);
      byDir.get(r.dir).push(r);
    }
    for (const [rel, rows] of byDir) {
      if (!lib.folders.writable(this._split(rel).root, work)) continue;
      const abs = this._abs(rel);
      if (lib._s('SELECT 1 FROM files WHERE path = ?').get(rel)) {
        lib._tx(() => { for (const r of rows) lib._s('DELETE FROM retiring WHERE rowid = ?').run(r.seq); });
        continue;
      }
      // A folder an archiving let go is deleted from only while it holds the publication it held then (S32, review
      // 9 A3): another one there since — another app used the folder while this one was down, and published the
      // gallery there — is not this library's to delete; the check weighs it as any folder naming that gallery
      // (scan.js: the later publication stands). One that can't be read now waits.
      if (await this._retiredOver(rel, rows) !== false) continue;
      const whole = rows.find(r => r.name === '');
      if (whole && this._reading.get(abs)) continue;
      const list = whole ? [{ name: path.basename(abs), size: whole.size, mtime: whole.mtime }] : rows.map(r => ({ name: r.name, size: r.size, mtime: r.mtime }));
      const { kept } = await deleteNamedIn(whole ? path.dirname(abs) : abs, list, { emptied: false });
      if (whole) { this._forgetRetired(rel, [{ ...whole, name: path.basename(abs) }], kept); continue; }
      // A folder left with nothing but empty folders goes whole, as Explorer deletes (remove.js) — its
      // rows kept until it has; one still holding files Shiori didn't name, or changed since it wrote
      // them, keeps them, and is left: the person's, never joining the library as a gallery of its own,
      // and reported once on its Needs attention list ('left', review 4 F4), as a deletion leaves one
      // (_leftBehind: review 5 F3) — its rows kept until that is done. Whether it holds any is told as the
      // shared rule takes "not found", the browser's swap files aside (holdsFile: review 7 A3); one that
      // can't be listed now keeps its rows, tried again at the next sweep.
      const held = await holdsFile(abs).catch(() => null);
      if (held == null || (!held && !await this._delete(abs))) continue;
      if (held && !kept.some(k => k.why === 'unreadable') && !await this._leftBehind(this._split(rel).root, { gid: null }, rel, work)) continue;
      this._forgetRetired(rel, rows, kept);
    }
  }
  // Whether retiring folder `rel` (`rows`: its rows) holds another publication of the gallery its archiving let go
  // than the one it held then (S32, review 9 A3): true — marked so on its rows (`held.over`), for the check to weigh —
  // false (the same, none at all, or none recorded), null where it can't be told now.
  async _retiredOver(rel, rows) {
    const held = rows.map(r => r.held && JSON.parse(r.held)).find(Boolean);
    if (!held) return false;
    if (held.over) return true;
    const at = await manifestIn(this._abs(rel), held.gid);
    if (at.kind === 'unreadable' || at.kind === 'corrupt') return null;
    if (at.kind !== 'ok' || format.tokenOf(at.value) === held.token) return false;
    this.library._tx(() => this.library._s('UPDATE retiring SET held = ? WHERE dir = ? AND gid IS NULL').run(JSON.stringify({ ...held, over: true }), rel));
    return true;
  }
  // The folders of library folder `root` an archiving let go that hold another publication of their gallery since
  // (_retiredOver): Map path → the gallery's id.
  retiredOver(root) {
    const out = new Map();
    for (const r of this.library._s(`SELECT DISTINCT dir, held FROM retiring WHERE gid IS NULL AND held IS NOT NULL`).all()) {
      const held = JSON.parse(r.held);
      if (held.over && this._split(r.dir).root === root) out.set(r.dir, String(held.gid));
    }
    return out;
  }

  // Gallery `gid`'s files that waited for its publication (recorded up to `retiring` row `upTo`; all of
  // them by default, one having committed since), deleted from its folder by name while each is still
  // as written — while the folder may be written to (`work`) — a row kept only for one that couldn't be
  // deleted now (tried again after its next publication, or at the next start). Rows of a folder it has
  // left (moved by a copy, whose old folder went) are forgotten.
  // `life`: the gallery the files were let go by (its publication's) — none of one made again since. `standing`: let go
  // by the gallery's own stand (scan.js folderStands), whose hold never stands it again (hold).
  async _letGo(gid, upTo = Number.MAX_SAFE_INTEGER, work = null, life = this.life(gid), standing = false) {
    const lib = this.library;
    if (!this.still(life)) return;
    const row = this._row(gid);
    const rows = lib._s('SELECT rowid AS seq, dir, name, size, mtime FROM retiring WHERE gid = ? AND rowid <= ?').all(String(gid), upTo);
    if (!rows.length || !row || !lib.folders.writable(this._split(row.path).root, work)) return;
    if ((await this.hold(gid, { standing })).kind !== 'ok' || !this.still(life)) return;   // its folder doesn't name it now, or holds a version not read here yet: they wait
    const here = rows.filter(r => r.dir === row.path);
    const { kept } = await deleteNamedIn(this._abs(row.path), here.map(r => ({ name: r.name, size: r.size, mtime: r.mtime })));
    this._forgetRetired(row.path, here, kept);
    lib._tx(() => { for (const r of rows) if (r.dir !== row.path) lib._s('DELETE FROM retiring WHERE rowid = ?').run(r.seq); });
  }
  // The rows (`rows`: { seq, name }) of folder `rel` deleteNamedIn went through forgotten — all but those
  // of files it couldn't delete now (`kept` 'unreadable'); one changed outside Shiori is reported.
  _forgetRetired(rel, rows, kept) {
    const again = new Set(kept.filter(k => k.why === 'unreadable').map(k => k.name));
    for (const k of kept) if (k.why === 'changed') console.warn(`[shiori] ${rel}/${k.name} changed since Shiori wrote it: left as it is`);
    this.library._tx(() => { for (const r of rows) if (!again.has(r.name)) this.library._s('DELETE FROM retiring WHERE rowid = ?').run(r.seq); });
  }
}
