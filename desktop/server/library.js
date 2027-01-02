// library.js — a library kept by the desktop app: the library interface (app/js/api.js) over SQLite
// and files instead of IndexedDB. It answers the operations db.js answers, by the same names and
// with the same results, so the app reaches either one through api.js and the same tests hold for
// both. SQLite's transactions are synchronous: each operation reads and writes everything it
// touches in one of them, which is what db.js does with IndexedDB's callbacks.
//
// What is kept where:
//   library.db (SQLite)  every record db.js keeps — metadata, gallery entry (stat record), page and
//                        cover records, source icons, the change log, the person's own marks — as
//                        JSON, with a column for each thing it is looked up or sorted by;
//   cache/<gid>/         cover thumbnails (on this computer, beside the index);
//   thumbs/              each page's stored thumbnail (app/js/page-thumb-store.js), beside the index:
//                        one file a page, recorded in page_thumbs, which goes with its page row (its
//                        triggers) — a page deleted or replaced by another picture lets its thumbnail go;
//   the library folders  each gallery's folder in the Shiori gallery format (files.js,
//                        gallery-files.js): its original pages — staged as they arrive
//                        (.shiori/staging/<gid>/), then moved into images/ — and what was made
//                        from them under their layout names: translated/, study/, pipeline/, and a
//                        cover that is a picture of its own in covers/. Which folders, and each
//                        one's lifecycle: folders.js;
//   staging/             what waits for a folder that can't be written to now (another app's, out
//                        of reach), beside the index — and a temporary gallery's pages and pictures
//                        (storage/temporary.js), which never go into a library folder until it is kept.
// Where db.js keeps a Blob, a record here keeps a reference: { $file, size, type } for a cache file,
// { $own: 'translated/0001.png', size, type } for a file in the gallery's folder, { $orig, size,
// type } for the page's original, { $page: n, size, type } for a cover that is its gallery's page n.
// A file of the gallery's own is written under a temporary name and renamed into place once the
// index has recorded it, so the file a record names is always the one it describes. Records go back
// to the app with their Blobs in place.

// Every file call in a library folder goes through the folder store adapter (folder-store.js `disk`;
// `store`, the contract over it); fs here reaches the data folder alone: the index's write-ahead log,
// the thumbnail cache.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import { plans, model, titles, pageSize, files as galleryFilesModule, galleryExport, lifecycle, linked as linkedSource, personal, manifest as format, temporary, members, BackendError } from './shared.js';
import { disk, folderStore, replaceFile, writeNewIn } from './folder-store.js';
import { FileLibrary, libraryId, sourceToken, pictureBlob } from './files.js';
import { Folders } from './folders.js';
import { WriteMeter } from './writes.js';
import * as linked from './linked.js';
import { folderStands, followUnpacked } from './scan.js';

const { planAttach, planRemove, planReorder, planChapterTitle, planChapterFields, planVersions, planWrite, planDelete, planDeleteSeries, planRelink } = plans;
const { isSeriesMeta, effectiveTagsOf, LANG_NAME_TO_CODE, uploadDateSeconds } = model;
const { normalizeTitle, migrateTitle } = titles;
const { medianPage, describePage, headerSize } = pageSize;
const { galleryFiles, layoutPath, extOfType, originalExt } = galleryFilesModule;
const { exportSize } = galleryExport;
const { madeFromPage } = linkedSource;
const { withoutPersonal, marksOf, withMarks, importMarks, favoriteMoved } = personal;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS meta (
  gid TEXT PRIMARY KEY,
  source_id TEXT,
  is_stub INTEGER NOT NULL DEFAULT 0,
  record TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS meta_source ON meta (source_id, gid) WHERE source_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS meta_tags (
  tag TEXT NOT NULL,
  gid TEXT NOT NULL,
  PRIMARY KEY (tag, gid)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS meta_tags_gid ON meta_tags (gid);
CREATE TABLE IF NOT EXISTS stats (
  gid TEXT PRIMARY KEY,
  latest_at REAL,
  added_at REAL,
  size REAL,
  count REAL,
  upload_date REAL,
  parent_key TEXT,
  child INTEGER NOT NULL DEFAULT 0,
  temp INTEGER NOT NULL DEFAULT 0,
  record TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stats_latest ON stats (latest_at, gid) WHERE latest_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS stats_added ON stats (added_at, gid) WHERE added_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS stats_size ON stats (size, gid) WHERE size IS NOT NULL;
CREATE INDEX IF NOT EXISTS stats_count ON stats (count, gid) WHERE count IS NOT NULL;
CREATE INDEX IF NOT EXISTS stats_upload ON stats (upload_date, gid) WHERE upload_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS stats_parent ON stats (parent_key) WHERE parent_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS pages (
  gid TEXT NOT NULL,
  n INTEGER NOT NULL CHECK (n >= 1),
  key TEXT NOT NULL UNIQUE,
  w INTEGER,
  h INTEGER,
  orig TEXT NOT NULL,
  record TEXT NOT NULL,
  PRIMARY KEY (gid, n)
);
CREATE TABLE IF NOT EXISTS covers (gid TEXT PRIMARY KEY, record TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS icons (source TEXT PRIMARY KEY, record TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS changes (rev INTEGER PRIMARY KEY, gid TEXT NOT NULL, at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stamps (gid TEXT PRIMARY KEY, stamp TEXT NOT NULL);
-- The person's own marks on each gallery — favorite, reading progress (storage/personal.js): this
-- library's alone, never written to a gallery's folder.
CREATE TABLE IF NOT EXISTS personal (gid TEXT PRIMARY KEY, record TEXT NOT NULL);
-- Each page's stored thumbnail (thumbs/<file>): made from an original of \`made_from\` bytes (its row's
-- orig.size). A page row deleted, moved to another key or gallery, or given a picture of another size takes its
-- thumbnail with it, whatever deletes or changes it: the file is named in page_thumbs_gone, and deleted once the
-- transaction has committed (_tx).
CREATE TABLE IF NOT EXISTS page_thumbs (
  gid TEXT NOT NULL,
  key TEXT NOT NULL,
  made_from INTEGER NOT NULL,
  file TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  PRIMARY KEY (gid, key)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS page_thumbs_gone (file TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS page_thumbs_page_deleted AFTER DELETE ON pages BEGIN
  INSERT OR IGNORE INTO page_thumbs_gone (file) SELECT file FROM page_thumbs WHERE gid = old.gid AND key = old.key;
  DELETE FROM page_thumbs WHERE gid = old.gid AND key = old.key;
END;
CREATE TRIGGER IF NOT EXISTS page_thumbs_page_changed AFTER UPDATE OF gid, key, orig ON pages
WHEN old.gid IS NOT new.gid OR old.key IS NOT new.key OR json_extract(old.orig, '$.size') IS NOT json_extract(new.orig, '$.size') BEGIN
  INSERT OR IGNORE INTO page_thumbs_gone (file) SELECT file FROM page_thumbs WHERE gid = old.gid AND key = old.key;
  DELETE FROM page_thumbs WHERE gid = old.gid AND key = old.key;
END;
`;

// A gallery in the library (not one placed in a folder that is hidden or being removed: folders.js
// `unmounted`), in a query.
const MOUNTED = 'gid NOT IN (SELECT gid FROM unmounted)';
// One of the library's galleries, as its lists, counts, search and totals have them: in the library, and not a
// temporary gallery (storage/temporary.js), in a query.
const LISTED = `${MOUNTED} AND gid NOT IN (SELECT gid FROM stats WHERE temp = 1)`;
// The setting how long a temporary gallery is kept after its last read (ms), in `kv`.
const KEEP_FOR = 'temporaryKeepFor';
// When the library sweeps its temporary galleries by itself (temporarySweep): a moment after it opens, then hourly (ms).
const SWEEP_AFTER = 30_000, SWEEP_EVERY = 3_600_000;
// A file staged in the library's own staging (staging/ beside the index), not a folder's.
const DATA_STAGED = '~data/';
// Whether folder `dir` is folder `inner`, or holds it.
const holds = (dir, inner) => inner === dir || inner.startsWith(dir + path.sep);

// A page's number is the one its key ends in ("…/12.webp"), as in db.js.
const PAGE_URL = /\/(\d+)\.(webp|jpg|jpeg|png|gif|avif)$/i;
const keyPage = (key) => { const m = String(key ?? '').match(PAGE_URL); return m ? parseInt(m[1], 10) : null; };
const EXT_OF_TYPE = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
const extOf = (type) => EXT_OF_TYPE[type] || 'bin';
const CHANGES_KEPT = 20000;
// Per-page fields an earlier storage format wrote; dropped whenever a page is translated again.
const RETIRED_FIELDS = ['translatedLang', 'translatedConfig', 'translatedOutputHash', 'translatedJob', 'snapshot',
  'pendingSnapshot', 'studySnapshot', 'priorSnapshot', 'sourceSha256'];
const RESTORABLE = ['pipeline', 'own', 'translatedLayers'];
// Sort orders and the column each reads (db.js's indexes); 'id' sorts by the gallery id itself.
// ('id', Most Recent: when the gallery came into the library, db.js _SORT_INDEX.)
const SORT_COLUMN = { id: 'added_at', updated: 'latest_at', size: 'size', count: 'count', uploadDate: 'upload_date' };

const isRef = (v) => v != null && typeof v === 'object' && !Array.isArray(v) && ('$file' in v || '$own' in v || '$orig' in v || '$page' in v);
// A value as an IndexedDB index holds it: a number (not NaN) or a string; anything else isn't indexed.
const num = (v) => (typeof v === 'number' && !Number.isNaN(v) ? v : null);
const indexKey = (v) => (typeof v === 'string' || (typeof v === 'number' && !Number.isNaN(v)) ? String(v) : null);
const parse = (s) => (s == null ? null : JSON.parse(s));
const sameOrig = (a, b) => a?.at === b?.at && a?.file === b?.file && a?.entry === b?.entry;
const sizeOf = (row) => parse(row.record)?.size || 0;
// The size a page row's original is stored with: what its stored thumbnail was made from (page_thumbs made_from).
const origSizeOf = (row) => parse(row.orig)?.size ?? null;

// Lower-cased `type:name` strings, the tag index's keys.
function tagNamesOf(tags) {
  if (!Array.isArray(tags)) return [];
  return tags.map(t => `${t.type}:${t.name}`.toLowerCase());
}

// Every metadata write converges on the canonical title format and keeps its tag keys (db.js).
function canonicalMeta(meta) {
  const record = migrateTitle(meta);
  if (record?.uploadDate != null) record.uploadDate = uploadDateSeconds(record.uploadDate);
  if (Array.isArray(record.tags) || Array.isArray(record.seriesTags)) return { ...record, tagNames: tagNamesOf(effectiveTagsOf(record)) };
  return record;
}

function deriveLangs(m, tags = effectiveTagsOf(m)) {
  if (!m) return [];
  if (m.translatedLang) return [m.translatedLang];
  const out = [];
  const add = (code) => { if (code && !out.includes(code)) out.push(code); };
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      if (tag.type !== 'language' || !tag.name) continue;
      const name = tag.name.toLowerCase();
      if (name === 'translated') continue;
      add(LANG_NAME_TO_CODE[name]);
    }
  }
  if (!out.length && m.sourceMetadata && m.sourceMetadata.language) {
    add(LANG_NAME_TO_CODE[String(m.sourceMetadata.language).toLowerCase()]);
  }
  return out;
}

// The entity every surface renders: a gallery's stat record and metadata merged (db.js _entityFrom).
function entityFrom(id, gal, meta) {
  const g = gal || {};
  const m = meta || {};
  const tags = effectiveTagsOf(m);
  return {
    id: String(id),
    count: g.count || 0,
    size: g.size || 0,
    origSize: g.origSize ?? (g.size || 0),
    latestAt: g.latestAt || 0,
    addedAt: g.addedAt ?? (Number(id) || g.latestAt || 0),
    uploadDate: g.uploadDate ?? (Number(m.uploadDate) || 0),
    coverPage: g.coverPage,
    title: normalizeTitle(m),
    numPages: m.numPages,
    tags,
    ownTags: m.tags,
    seriesTags: m.seriesTags,
    mediaId: m.mediaId,
    pageExts: m.pageExts,
    isLocalImport: m.isLocalImport || false,
    source: m.source ?? '',
    sourceId: m.sourceId || null,
    sourceUrl: m.sourceUrl || '',
    fetchedAt: m.fetchedAt,
    translated: m.translated || false,
    translatedLang: m.translatedLang || '',
    languages: deriveLangs(m, tags),
    chapters: Array.isArray(m.chapters) ? m.chapters : null,
    parentId: m.parentId || g.parentId || null,
    seriesTitle: m.seriesTitle || null,
    isSeries: isSeriesMeta(m),
    chapterCount: g.chapterCount ?? (Array.isArray(m.chapters) ? members.countOf(m.chapters) : 0),
    aggPages: g.aggPages ?? (g.count || 0),
    aggSize: g.aggSize ?? (g.size || 0),
    aggOrig: g.aggOrig ?? g.aggSize ?? (g.origSize ?? (g.size || 0)),
    thumbSize: g.thumbSize || 0,
    aggThumb: g.aggThumb ?? (g.thumbSize || 0),
    medianPage: describePage(g.medianPage),
    aggMedianPage: describePage(g.aggMedianPage ?? g.medianPage),
  };
}

// A gallery's typical page, kept with what it was measured from (db.js).
const pagesSig = (pages) => ({ n: pages.length, bytes: pages.reduce((sum, p) => sum + (p.size || 0), 0) });
function medianPageStale(stat, records) {
  const stored = stat?.medianPage;
  if (!stored) return records.length > 0;
  if (records.length && !Array.isArray(stat.pageSizes)) return true;
  const sig = pagesSig(records);
  return stored.n !== sig.n || stored.bytes !== sig.bytes;
}
function sizeTally(sizes) {
  const counts = new Map();
  for (const { w, h } of sizes) counts.set(`${w}x${h}`, (counts.get(`${w}x${h}`) || 0) + 1);
  return [...counts].map(([k, n]) => [...k.split('x').map(Number), n]).sort((a, b) => a[0] * a[1] - b[0] * b[1] || a[0] - b[0]);
}
// A page's pixel size from its header; null when it can't be read there.
function measure(bytes) {
  const size = headerSize(bytes.subarray(0, Math.min(bytes.length, 1 << 20)));
  return size?.w > 0 && size?.h > 0 ? size : null;
}

function selectCover(rec, opts = {}) {
  const preferSeries = opts === 'series' || !!opts.preferSeries;
  const seriesOnly = opts === 'seriesOnly' || !!opts.seriesOnly;
  if (seriesOnly || (preferSeries && rec?.seriesCover)) return { role: 'series', source: rec?.seriesCover || null };
  return { role: 'gallery', source: rec?.cover || null };
}
function coverWidthKey(maxW) {
  const width = Math.round(Number(maxW));
  return Number.isFinite(width) && width > 0 ? String(width) : null;
}

// Every cache file a value refers to.
function fileRefs(value, out = new Set()) {
  if (value == null || typeof value !== 'object') return out;
  if (isRef(value)) { if (typeof value.$file === 'string') out.add(value.$file); return out; }
  for (const v of Array.isArray(value) ? value : Object.values(value)) fileRefs(v, out);
  return out;
}

// Every file of the gallery's own a value refers to, by name (into a Map: name → its reference, with
// the size and modification time it was recorded with).
function ownRefs(value, out = new Set()) {
  if (value == null || typeof value !== 'object') return out;
  if (isRef(value)) { if (typeof value.$own === 'string') { if (out instanceof Map) out.set(value.$own, value); else out.add(value.$own); } return out; }
  for (const v of Array.isArray(value) ? value : Object.values(value)) ownRefs(v, out);
  return out;
}
// A path an own-file reference may carry: a picture in one of the gallery format's folders.
const ownName = (rel) => typeof rel === 'string' && /^(translated|study\/bg|study\/text|pipeline|covers)\/[\w.-]+$/.test(rel);

// Where a picture made from page `n` goes in its gallery's folder (gallery-files.js layoutPath), by
// the field it is stored under (`keys`: its path in the record, or in what is stored with it).
function pageFileFor(keys, n, type) {
  const ext = extOfType(type) || 'png';
  const last = keys.at(-1);
  if (last === 'image' || last === 'translated') return layoutPath.translated(n, ext);
  if (last === 'bg' || last === 'studyBg') return layoutPath.studyBg(n, ext);
  const bubbles = keys.indexOf('bubbles');
  if (last === 'text' && bubbles >= 0) return layoutPath.studyText(n, keys[bubbles + 1], ext);
  if (keys.at(-2) === 'masks') return layoutPath.mask(n, last, ext);
  throw new BackendError('invalid', `a picture stored as ${keys.join('.')} has no place in a gallery's folder`);
}

// `fn` over `items`, at most `limit` at a time (a gallery's files written side by side). Once one
// fails no more are started, and it rejects only when those under way have finished, so nothing is
// still being written while its caller cleans up.
async function mapLimit(items, limit, fn) {
  let next = 0, failure = null;
  const worker = async () => {
    while (!failure && next < items.length) {
      try { await fn(items[next++]); } catch (e) { failure ??= { e }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure) throw failure.e;
}

// Two pictures with the same bytes.
async function sameBytes(a, b) {
  if (!a || !b || a.size !== b.size) return false;
  const [x, y] = (await Promise.all([a.arrayBuffer(), b.arrayBuffer()])).map(buf => new Uint8Array(buf));
  return Buffer.compare(x, y) === 0;
}

// A file as a Blob that reads it only when its bytes are read; null when it isn't there.
async function fileBlob(file, type) {
  try {
    const blob = await disk.openAsBlob(file, type ? { type } : {});
    return blob instanceof Blob ? blob : null;
  } catch { return null; }
}

async function imageToBlob(src) {
  if (!src) return null;
  if (src instanceof Blob) return src;
  if (typeof src === 'string') { try { return await (await fetch(src)).blob(); } catch { return null; } }
  return null;
}

export class Library {
  // `dataDir` holds library.db and the cache; `libraryDir` is the library folder. `remove(path)`
  // deletes a gallery's folder or archive outright (not to the recycle bin; the desktop app's,
  // remove.js, as Explorer deletes). `placeDelay`: how long a gallery's pages stay staged
  // after its last change before they are moved into its folder; `describeDelay`: how long it is
  // left alone, when nothing settles it sooner, before its folder's descriptions are rewritten;
  // `archiveAfter` and `archiveFormat`: when and how it is archived (files.js). `hide(dir)` hides a
  // library folder's own .shiori folder (the desktop app's, on Windows). `sweepAfter` and `sweepEvery`: when
  // it sweeps its expired temporary galleries by itself, after it opens and from then on (ms); `measureAfter`: how long
  // after the last page read from a folder the ones with no size are measured (ms).
  constructor({ dataDir, libraryDir, remove, placeDelay, describeDelay, archiveAfter, archiveFormat, hide, sweepAfter = SWEEP_AFTER, sweepEvery = SWEEP_EVERY, measureAfter = 5000 } = {}) {
    this.dataDir = path.resolve(dataDir);
    this.libraryDir = path.resolve(libraryDir);
    this._hide = hide || (() => {});
    // The library's folders, each one's lifecycle and the work on it (folders.js); the first one's id.
    this.primaryId = null;
    this.folders = new Folders(this);
    this._folderWork = new AsyncLocalStorage();
    this.cacheDir = path.join(this.dataDir, 'cache');
    this.thumbsDir = path.join(this.dataDir, 'thumbs');
    this.stagingDir = path.join(this.libraryDir, '.shiori', 'staging');
    this.dataStagingDir = path.join(this.dataDir, 'staging');
    this.remove = remove || ((p) => disk.rm(p, { recursive: true, force: true }));
    this.context = crypto.randomUUID();
    this._subs = new Set();
    this._timers = new Set();
    this._feedTimers = new Map();
    this._sizeTimers = new Map();
    this._aggTimers = new Map();
    this._feedSeq = 0;
    this._lastRev = 0;
    this._lastGid = 0;
    this._inTx = null;
    this._stmts = new Map();
    this._dirs = new Set();
    this._stagingIn = new Map();    // a folder in staging → how many files are on their way into it (_writeStaged)
    this._stagingOut = new Map();   // a folder in staging → its removal under way, a promise (_clearStaging)
    this.reading = new Map();   // gid → how many readers show it (server.js 'reading'): never archived meanwhile
    this._sweepAt = { after: sweepAfter, every: sweepEvery };
    this._measureAt = measureAfter;
    this._transfers = new Map();   // a gallery arriving in parts: transfer id → what its parts wrote so far (transferWrite)
    this.writes = new WriteMeter(path.join(this.dataDir, 'writes.json'));
    this.files = new FileLibrary(this, Object.fromEntries(Object.entries({ placeDelay, describeDelay, archiveAfter, archiveFormat })
      .filter(([, v]) => v != null)));
    // The library folders as the folder store contract has them (folder-store.js).
    this.store = folderStore(this);
  }

  async open() {
    await fsp.mkdir(this.cacheDir, { recursive: true });
    await disk.mkdir(this.stagingDir, { recursive: true });
    this._db = new DatabaseSync(path.join(this.dataDir, 'library.db'));
    this._db.exec(SCHEMA);
    // An index from before temporary galleries: their column added (every gallery the library's).
    if (!this._db.prepare('PRAGMA table_info(stats)').all().some(c => c.name === 'temp')) this._db.exec('ALTER TABLE stats ADD COLUMN temp INTEGER NOT NULL DEFAULT 0');
    this._db.exec('CREATE INDEX IF NOT EXISTS stats_temp ON stats (gid) WHERE temp = 1');
    this.primaryId = libraryId(this.libraryDir);
    // The change log numbered by the library itself (an index made before 2026-10-08 kept a counter
    // of its own, written with every change): taken over as it is.
    if (/AUTOINCREMENT/i.test(this._s(`SELECT sql FROM sqlite_schema WHERE name = 'changes'`).get()?.sql || '')) {
      this._db.exec(`BEGIN; ALTER TABLE changes RENAME TO changes_old;
        CREATE TABLE changes (rev INTEGER PRIMARY KEY, gid TEXT NOT NULL, at REAL NOT NULL);
        INSERT INTO changes SELECT rev, gid, at FROM changes_old; DROP TABLE changes_old; COMMIT;`);
      this._stmts.clear();
    }
    this._lastRev = Math.max(Number(this._s('SELECT max(rev) AS rev FROM changes').get()?.rev || 0), Number(this._kvGet('compactedUpTo')) || 0);
    // The library checkpoints the database itself, so what it writes can be counted (_meterDb).
    this._db.exec('PRAGMA wal_autocheckpoint = 0');
    this._pageSize = this._s('PRAGMA page_size').get().page_size;
    this._walPath = path.join(this.dataDir, 'library.db-wal');
    this._walCounted = fs.statSync(this._walPath, { throwIfNoEntry: false })?.size || 0;
    this._meterTimer = setInterval(() => { try { this._meterDb(); } catch {} }, 5000);
    this._meterTimer.unref?.();
    this.files.init();
    // Its folders, their claims and what earlier versions kept of them (folders.js); then what waited
    // for them is settled, and removals cut short go on.
    await this.folders.open();
    this._personalFromMeta();
    await this.files.start();
    this.folders.resume();
    // Its expired temporary galleries swept by itself (never one a reader shows: `reading`), a moment after it opens and
    // then hourly, never holding the open up; a sweep that fails is tried again at the next.
    const sweep = () => { this.temporarySweep().catch(() => {}); };
    this._sweepFirst = setTimeout(sweep, this._sweepAt.after);
    this._sweepTimer = setInterval(sweep, this._sweepAt.every);
    this._sweepFirst.unref?.();
    this._sweepTimer.unref?.();
    return this;
  }

  close() {
    this._closed = true;
    clearTimeout(this._measureTimer);
    clearInterval(this._meterTimer);
    clearTimeout(this._sweepFirst);
    clearInterval(this._sweepTimer);
    try { this._meterDb({ checkpoint: true }); } catch {}
    this.writes.save();
    this.files.close();
    this.folders?.close();
    for (const t of this._timers) clearTimeout(t);
    this._timers.clear();
    for (const m of [this._feedTimers, this._sizeTimers, this._aggTimers]) m.clear();
    this._stmts.clear();
    this._db?.close();
    this._db = null;
  }

  // What the library announces: ('feed', beacon) for a changed gallery, ('control', message) for
  // cover and deletion notices — the messages db.js sends on platform.feed and platform.control.
  onPush(cb) { this._subs.add(cb); return () => this._subs.delete(cb); }
  _push(channel, msg) { for (const cb of [...this._subs]) { try { cb(channel, msg); } catch {} } }

  // ── Plumbing ──
  _s(sql) {
    let stmt = this._stmts.get(sql);
    if (!stmt) { stmt = this._db.prepare(sql); this._stmts.set(sql, stmt); }
    return stmt;
  }
  _later(ms, fn) {
    const t = setTimeout(() => { this._timers.delete(t); fn(); }, ms);
    this._timers.add(t);
    return t;
  }
  _kvGet(key) { return parse(this._s('SELECT value FROM kv WHERE key = ?').get(key)?.value); }
  _kvSet(key, value) { this._s('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value)); }

  // One transaction: `fn` runs synchronously inside it. Files queued with _drop are deleted once it
  // commits; on a failure the files in `fresh` (written for it beforehand) are deleted instead. Before
  // it commits, every gallery it changed has its place (_placesIn), and those whose folder it gives
  // something to publish (`changed`: files.js _pend, a page staged) pass the commit gate (_heldCheck).
  _tx(fn, fresh = []) {
    if (this._inTx) return fn();
    this._db.exec('BEGIN IMMEDIATE');
    this._inTx = { logged: new Set(), changed: new Set(), drop: [], after: [] };
    let out, drop, after;
    try {
      out = fn();
      this._placesIn(this._inTx.logged);
      for (const gid of this._inTx.changed) this._heldCheck(gid);
      this._thumbsGoneIn();
      this._db.exec('COMMIT');
      ({ drop, after } = this._inTx);
    } catch (e) {
      try { this._db.exec('ROLLBACK'); } catch {}
      this._inTx = null;
      for (const file of fresh) disk.rm(file, { force: true }).catch(() => {});
      throw e;
    }
    this._inTx = null;
    try { this._meterDb(); } catch {}
    for (const file of drop) disk.rm(file, { force: true }).catch(() => {});
    for (const fn of after) { try { fn(); } catch {} }
    return out;
  }

  // `fn` inside a transaction as the library's own placement of what was committed before — a settle, a
  // regroup, a conversion, a rename finished at the start, a drop: what it gives a folder to publish isn't a
  // new change, so the commit gate never weighs it (_heldCheck: a claim read that failed a moment ago
  // would refuse it after its files moved, parting them from the index).
  _ownTx(fn) {
    const own = () => { const was = this._inTx.own; this._inTx.own = true; try { return fn(); } finally { this._inTx.own = was; } };
    return this._inTx ? own() : this._tx(own);
  }

  // The database's writes so far (writes.js). SQLite appends every change to its write-ahead log —
  // a frame per database page a commit touched — and a checkpoint writes the latest copy of each of
  // those pages back into library.db. The log only grows between checkpoints, so its growth is what
  // was written to it; once it holds a thousand pages' worth (when SQLite's own checkpoint would
  // run) or the library closes, the pages it holds are counted, written back, and the log emptied.
  _meterDb({ checkpoint = false } = {}) {
    if (!this._db) return;
    const size = fs.statSync(this._walPath, { throwIfNoEntry: false })?.size || 0;
    if (size > this._walCounted) this.writes.add('database', size - this._walCounted);
    this._walCounted = size;
    const frame = this._pageSize + 24;
    if (size < 32 + frame || (!checkpoint && size < 32 + 1000 * frame)) return;
    const pages = new Set();
    const fd = fs.openSync(this._walPath, 'r');
    try {
      const head = Buffer.alloc(4);
      for (let at = 32; at + frame <= size; at += frame) { fs.readSync(fd, head, 0, 4, at); pages.add(head.readUInt32BE(0)); }
    } finally { fs.closeSync(fd); }
    const done = this._db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    if (!done?.busy) this.writes.add('database', pages.size * this._pageSize);
    this._walCounted = fs.statSync(this._walPath, { throwIfNoEntry: false })?.size || 0;
  }

  // What the library has written to disk (writes.js): { total, by, since }.
  async diskWrites() { this._meterDb(); return this.writes.snapshot(); }
  async resetDiskWrites() { this._meterDb(); this.writes.reset(); return this.writes.snapshot(); }
  _drop(file) { this._inTx.drop.push(file); }
  _afterCommit(fn) { this._inTx.after.push(fn); }
  async _mkdir(dir) {
    if (this._dirs.has(dir)) return;
    await disk.mkdir(dir, { recursive: true });
    this._dirs.add(dir);
  }

  // Inside a transaction: the page thumbnails its page rows let go (page_thumbs' triggers), deleted once it commits.
  _thumbsGoneIn() {
    const gone = this._s('SELECT file FROM page_thumbs_gone').all();
    if (!gone.length) return;
    for (const { file } of gone) this._drop(path.join(this.thumbsDir, file));
    this._s('DELETE FROM page_thumbs_gone').run();
  }

  // ── Images on disk ──
  async _writeCache(gid, label, blob) {
    const dir = path.join(this.cacheDir, gid);
    await this._mkdir(dir);
    const rel = `${gid}/${label}-${crypto.randomBytes(5).toString('hex')}.${extOf(blob.type)}`;
    await fsp.writeFile(path.join(this.cacheDir, rel), new Uint8Array(await blob.arrayBuffer()));
    this.writes.add('thumbnails', blob.size);
    return { $file: rel, size: blob.size, type: blob.type || '' };
  }

  // A picture of the gallery's own — made from its pages (a translation, a study layer, a mask) or
  // its custom cover — written into its folder (claimed now if it has none yet) for `rel`, its layout
  // name, under a name no file has (folder-store.js writeNewIn: `rel` itself when it is free) and never
  // renamed after (T06): { ref, temp, gid, rel } — `ref` naming the file it is (`rel` then its name),
  // with the size and modification time it was written with; `temp`, its full path, deleted should the
  // write it is for not commit. A gallery kept in an archive in the gallery format, or whose folder
  // can't be written to now, has it staged instead ({ ref, temp, staged, gid, rel }), to be added to its
  // archive or moved into its folder when it settles (files.js). `meta`: the gallery's metadata when it
  // isn't stored yet; `life`, the gallery the write is for (files.js life), by default the id's as it begins.
  async _writeOwn(gid, rel, blob, meta, life = this.files.life(gid)) {
    const staged = await this.files.stageOwn(gid, rel, blob);
    if (staged && !this.files.still(life)) {
      await disk.rm(this._staged(staged), { force: true }).catch(() => {});
      throw new BackendError('aborted', `gallery ${gid} was deleted meanwhile`);
    }
    if (staged) {
      const name = this.files.stagedName(gid, rel);
      return { ref: { $own: name, size: blob.size, type: blob.type || '' }, temp: this._staged(staged), staged, gid: String(gid), rel: name };
    }
    const dir = await this.files.home(gid, meta, life);
    const [, slot, ext] = /^(.*)\.([^./]+)$/.exec(rel);
    const made = await writeNewIn(dir, slot, ext, new Uint8Array(await blob.arrayBuffer()));
    this.writes.add('pictures', made.size);
    return { ref: { $own: made.name, size: made.size, type: blob.type || '', mtime: made.mtime }, temp: path.join(dir, ...made.name.split('/')), gid: String(gid), rel: made.name };
  }

  // Inside the transaction recording them, the pictures _writeOwn staged noted where they belong
  // (files.js ownStaged), to settle in with their galleries; those written into a folder are where
  // their references say already.
  _commitOwn(moves) {
    for (const m of moves) if (m.staged) this.files.ownStaged(m.gid, m.rel, m.staged, m.ref.size);
  }

  // Where gallery `gid`'s own file `rel` is, or null when the gallery has no folder.
  _ownPath(gid, rel) {
    const dir = this.files.folderOf(gid);
    return dir && ownName(rel) ? path.join(dir, ...rel.split('/')) : null;
  }

  // `value` with every Blob in it written to the cache and referenced: { value, fresh, moves }
  // (`fresh` the files written, deleted again should the write they were for fail). With `own`, the
  // Blobs are the gallery's own and go into its folder instead, each where `place(keys, blob)` says
  // (keys: its path in `value`), noted with the gallery as it is recorded (`moves`, _commitOwn).
  async _externalize(value, gid, label, { own = false, meta, place, life } = {}) {
    const fresh = [], moves = [];
    const walk = async (v, keys) => {
      if (v instanceof Blob) {
        if (own) {
          const made = await this._writeOwn(gid, place(keys, v), v, meta, life);
          fresh.push(made.temp);
          moves.push(made);
          return made.ref;
        }
        const ref = await this._writeCache(gid, label, v);
        fresh.push(path.join(this.cacheDir, ref.$file));
        return ref;
      }
      if (v == null || typeof v !== 'object') return v;
      if (isRef(v)) throw new BackendError('invalid', 'a stored reference cannot be written');
      if (Array.isArray(v)) { const out = []; for (const [i, x] of v.entries()) out.push(await walk(x, [...keys, i])); return out; }
      const out = {};
      for (const [k, x] of Object.entries(v)) out[k] = await walk(x, [...keys, k]);
      return out;
    };
    try { return { value: await walk(value, []), fresh, moves }; } catch (e) {
      for (const file of fresh) disk.rm(file, { force: true }).catch(() => {});
      throw e;
    }
  }

  // A cover to store for gallery `gid` (`blob`): its first page when it is that picture (`first`:
  // { n, blob } to compare with, else the gallery's own first page) — a reference, no copy — else a
  // picture of its own in covers/. { ref, fresh, moves } as _externalize; `meta` as for _writeOwn.
  async _coverRef(gid, blob, role, { first, meta } = {}) {
    const page = first ?? await this._firstPage(gid);
    if (page && await sameBytes(blob, page.blob)) return { ref: { $page: page.n, size: blob.size, type: blob.type || '' }, fresh: [], moves: [] };
    const made = await this._writeOwn(gid, layoutPath.cover(role, extOfType(blob.type) || 'png'), blob, meta);
    return { ref: made.ref, fresh: [made.temp], moves: [made] };
  }

  // A gallery's first page as stored: { n, blob }, or null.
  async _firstPage(gid) {
    const row = this._s('SELECT * FROM pages WHERE gid = ? ORDER BY n LIMIT 1').get(String(gid));
    const blob = row ? await this._readOrig(row.gid, row.n, parse(row.orig)) : null;
    return blob ? { n: row.n, blob } : null;
  }

  async _readCache(ref, picture = pictureBlob) {
    const file = path.resolve(this.cacheDir, String(ref.$file));
    if (!file.startsWith(this.cacheDir + path.sep)) return null;
    try { return picture(await fsp.readFile(file), ref.type); } catch { return null; }
  }

  // An own file's reference read back, from the gallery's folder or archive.
  async _readOwn(gid, ref, picture = pictureBlob) {
    if (!ownName(ref.$own)) return null;
    const bytes = await this.files.readOwn(gid, ref.$own);
    return bytes ? picture(bytes, ref.type) : null;
  }

  // A cache file's or an own file's reference read back into a Blob.
  _readFile(gid, ref, picture) { return typeof ref.$own === 'string' ? this._readOwn(gid, ref, picture) : this._readCache(ref, picture); }

  // A page's original as a Blob, from where `orig` (its row's) says it is: staged, or in its folder
  // (or archive).
  async _readOrigAt(gid, orig, picture = pictureBlob) {
    if (orig?.at === 's') {
      const file = this._staged(orig.file);
      if (!file) return null;
      try { return picture(await disk.readFile(file), orig.type); } catch { return null; }
    }
    return this.files.readOriginal(gid, orig, picture);
  }

  // Page `n`'s original (`orig`: where its row said it was). Settling moves an original from staging
  // into its folder, and unpacks an archive into one; a read begun before such a move reads the page
  // where its row says it is now.
  async _readOrig(gid, n, orig, picture) {
    const blob = await this._readOrigAt(gid, orig, picture);
    if (blob || n == null) return blob;
    const now = parse(this._pageRow(gid, n)?.orig);
    return now && !sameOrig(now, orig) ? this._readOrigAt(gid, now, picture) : null;
  }

  // `value` with its references read back into Blobs; `gid` the gallery it belongs to, and for a page
  // record its number `n` and where its original is (`orig`). `lazy`: as _lazyRef reads them, for a
  // backup — one that can't be read given as false, not none, so the backup lists it missing
  // (backup-core), never leaves it out saying nothing (S27: a translation's read failing for a moment).
  async _internalize(value, gid, orig = null, n = null, { lazy = false, pictures, picture } = {}) {
    const read = async (v) => {
      if (lazy) return (await this._lazyRef(v, gid, orig, n)) ?? false;
      if (typeof v.$file === 'string' || typeof v.$own === 'string') return this._readFile(gid, v, picture);
      if (v.$orig) return this._readOrig(gid, n, orig, picture);
      if (v.$page != null) {
        const row = this._pageRow(gid, v.$page);
        return row ? this._readOrig(gid, row.n, parse(row.orig), picture) : null;
      }
      return null;
    };
    if (value == null || typeof value !== 'object') return value;
    if (isRef(value)) return read(value);

    // Each caller supplies a freshly parsed record. Resolve its references in place
    // in one pass. Only an actual file read needs a promise, even on pages with
    // thousands of coordinates, style fields and words.
    const pending = [];
    const visit = (parent, key, wanted) => {
      const v = parent[key];
      if (v == null || typeof v !== 'object') return;
      if (isRef(v)) {
        if (wanted) pending.push(read(v).then(blob => { parent[key] = blob; }));
        else parent[key] = true;
        return;
      }
      for (const k of Object.keys(v)) visit(v, k, wanted);
    };
    const want = Array.isArray(pictures) ? new Set(pictures) : null;
    for (const key of Object.keys(value)) {
      if (want && key === 'bubbles' && Array.isArray(value.bubbles)) {
        for (const [i, bubble] of value.bubbles.entries()) {
          if (isRef(bubble)) { value.bubbles[i] = true; continue; }
          if (!bubble || typeof bubble !== 'object') continue;
          for (const k of Object.keys(bubble)) visit(bubble, k, k === 'text' && want.has('texts'));
        }
      } else visit(value, key, !want || want.has(key));
    }
    await Promise.all(pending);
    return value;
  }

  // A reference read back for a backup, which reads a gallery's pictures one after another: a file
  // in the cache or in the gallery's folder as a Blob that reads it only then (so they are never all
  // in memory at once). A picture inside an archive, or staged — moved into the folder when its
  // gallery settles, maybe before it would be read — is read now, as is one not where its record
  // said (moved meanwhile); null when it can't be read, or its folder doesn't name the gallery now
  // (files.js folderToRead).
  async _lazyRef(ref, gid, orig, n) {
    if (typeof ref.$file === 'string') {
      const file = path.resolve(this.cacheDir, ref.$file);
      return file.startsWith(this.cacheDir + path.sep) ? fileBlob(file, ref.type) : null;
    }
    if (typeof ref.$own === 'string') {
      const staged = this._s('SELECT 1 FROM staged_own WHERE gid = ? AND rel = ?').get(String(gid), ref.$own);
      const file = !staged && await this.files.folderToRead(gid) && this._ownPath(gid, ref.$own);
      return (file && await fileBlob(file, ref.type)) || this._readOwn(gid, ref);
    }
    if (ref.$orig) return this._lazyOrig(gid, n, orig);
    if (ref.$page != null) {
      const row = this._pageRow(gid, ref.$page);
      return row ? this._lazyOrig(gid, row.n, parse(row.orig)) : null;
    }
    return null;
  }
  async _lazyOrig(gid, n, orig) {
    const dir = orig?.at === 'p' ? await this.files.folderToRead(gid) : null;
    const file = dir ? path.join(dir, ...String(orig.entry).split('/')) : await this.files.sourceFile(gid, orig);
    return (file && await fileBlob(file, orig.type)) || this._readOrig(gid, n, orig);
  }

  // Page `n`'s original bytes, staged until the gallery is settled.
  async _stage(gid, n, bytes, type) {
    const file = this._stagedName(gid, `${n}-${crypto.randomBytes(5).toString('hex')}.${extOf(type)}`);
    await this._writeStaged(file, bytes, 'pages');
    return { at: 's', file, size: bytes.length, type };
  }

  // `bytes` written to staging as `file` (_stagedName), counted as `kind` (writes.js). A library
  // folder's staging is made only inside the folder as it is there — never the folder made again
  // where one was (a drive away, a folder moved). Its folder there isn't removed while the file is on its
  // way in, and a removal of it under way is over before it is made again (_clearStaging): a file opened
  // in a folder being removed answers EPERM on Windows, not "not found".
  async _writeStaged(file, bytes, kind) {
    const abs = this._staged(file);
    const dir = path.dirname(abs);
    const mkdir = async () => {
      const root = String(file).startsWith(DATA_STAGED) ? this.dataDir : this.folders.dir(this.files._split(file).root);
      if (!disk.existsSync(root)) throw new BackendError('unavailable', `${root} can't be reached`);
      await this._mkdir(dir);
    };
    this._stagingIn.set(dir, (this._stagingIn.get(dir) || 0) + 1);
    try {
      for (let out; (out = [...this._stagingOut].find(([d]) => holds(d, dir)));) await out[1];
      try {
        await mkdir();
        await disk.writeFile(abs, bytes);
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        // Its folder (or the library's own in the folder's staging) went as it was being made or written
        // into: deleted outside the app.
        this._dirs.delete(dir);
        await mkdir();
        await disk.writeFile(abs, bytes);
      }
    } finally {
      const left = this._stagingIn.get(dir) - 1;
      if (left) this._stagingIn.set(dir, left); else this._stagingIn.delete(dir);
    }
    this.writes.add(kind, bytes.length);
  }
  // Folder `dir` in staging, empty, removed — unless a file is on its way into it or below it (_writeStaged),
  // which it then stays for. Rejects as rmdir does (one not empty after all).
  async _clearStaging(dir) {
    if ([...this._stagingIn.keys()].some(d => holds(dir, d))) return;
    this._dirs.delete(dir);
    let over;
    this._stagingOut.set(dir, new Promise((resolve) => { over = resolve; }));
    try { await disk.rmdir(dir); } finally { this._stagingOut.delete(dir); over(); }
  }

  // ── Records ──
  _metaGet(gid) { return parse(this._s('SELECT record FROM meta WHERE gid = ?').get(String(gid))?.record); }
  // A record identical to the one stored writes nothing — not the index, not the gallery's files.
  // Metadata holds no personal mark (storage/personal.js): an earlier version's favorite is the
  // personal table's (_importMarks).
  _metaPutRaw(meta) {
    const record = withoutPersonal(meta);
    const gid = String(record.galleryId);
    const stored = this._s('SELECT record FROM meta WHERE gid = ?').get(gid)?.record;
    const text = JSON.stringify(record);
    if (stored === text) return;
    const before = parse(stored);
    const grouping = (m) => JSON.stringify([m?.parentId ?? null, Array.isArray(m?.chapters) && m.chapters.length > 1 ? m.chapters.map(c => String(c?.id)) : null]);
    this._s(`INSERT INTO meta (gid, source_id, is_stub, record) VALUES (?, ?, ?, ?)
      ON CONFLICT(gid) DO UPDATE SET source_id = excluded.source_id, is_stub = excluded.is_stub, record = excluded.record`)
      .run(gid, indexKey(record.sourceId), record.isStub ? 1 : 0, text);
    this._s('DELETE FROM meta_tags WHERE gid = ?').run(gid);
    const tags = Array.isArray(record.tagNames) ? new Set(record.tagNames.filter(t => typeof t === 'string')) : [];
    for (const tag of tags) this._s('INSERT OR IGNORE INTO meta_tags (tag, gid) VALUES (?, ?)').run(tag, gid);
    this.files.metaChanged(gid, { grouping: grouping(before) !== grouping(record) });
  }
  _metaDel(gid) {
    this._s('DELETE FROM meta WHERE gid = ?').run(String(gid));
    this._s('DELETE FROM meta_tags WHERE gid = ?').run(String(gid));
  }
  _statGet(gid) { return parse(this._s('SELECT record FROM stats WHERE gid = ?').get(String(gid))?.record); }
  // A gallery's stat record stored. Each sort column has an index of its own, so only the columns
  // that changed are set (setting one rewrites its index entry even to the same value); a record
  // identical to the stored one writes nothing. Returns whether it wrote.
  _statPut(rec) {
    const gid = String(rec.galleryId);
    const text = JSON.stringify(rec);
    const cols = { latest_at: num(rec.latestAt), added_at: num(rec.addedAt), size: num(rec.size), count: num(rec.count),
      upload_date: num(rec.uploadDate), parent_key: indexKey(rec.parentId), child: rec.parentId ? 1 : 0, temp: rec.temp ? 1 : 0 };
    const cur = this._s('SELECT latest_at, added_at, size, count, upload_date, parent_key, child, temp, record FROM stats WHERE gid = ?').get(gid);
    if (!cur) {
      this._s(`INSERT INTO stats (gid, latest_at, added_at, size, count, upload_date, parent_key, child, temp, record)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(gid, ...Object.values(cols), text);
      return true;
    }
    if (cur.record === text) return false;
    const set = Object.keys(cols).filter(k => cur[k] !== cols[k]);
    this._s(`UPDATE stats SET ${[...set, 'record'].map(k => `${k} = ?`).join(', ')} WHERE gid = ?`).run(...set.map(k => cols[k]), text, gid);
    return true;
  }
  _statDel(gid) { this._s('DELETE FROM stats WHERE gid = ?').run(String(gid)); }
  _pageRow(gid, n) { return this._s('SELECT * FROM pages WHERE gid = ? AND n = ?').get(String(gid), Number(n)); }
  _pageRowByKey(key) { return this._s('SELECT * FROM pages WHERE key = ?').get(String(key)); }
  _pageRows(gid) { return this._s('SELECT * FROM pages WHERE gid = ? ORDER BY key').all(String(gid)); }
  _pageCount(gid) { return Number(this._s('SELECT count(*) AS c FROM pages WHERE gid = ?').get(String(gid)).c); }
  // A page row put; one whose picture waits in staging gives its gallery's folder something to publish
  // (the commit gate: _heldCheck).
  _pagePutRow({ gid, n, key, w, h, orig, record }) {
    if (orig?.at === 's' && !this._inTx?.own) this._inTx?.changed.add(String(gid));
    this._s(`INSERT INTO pages (gid, n, key, w, h, orig, record) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(gid, n) DO UPDATE SET key = excluded.key, w = excluded.w, h = excluded.h, orig = excluded.orig, record = excluded.record`)
      .run(String(gid), Number(n), String(key), w ?? null, h ?? null, JSON.stringify(orig), JSON.stringify(record));
    if (w == null) this._measureLater(gid);   // (read from a folder, which says no size)
  }
  // A page's record as db.js returns it before its images are read: its number, references in place.
  _rowRecord(row) { return { ...parse(row.record), pageNum: row.n }; }
  // A row's record rewritten; the files it no longer refers to are deleted once committed.
  _pageRewrite(row, rec) {
    const { pageNum, ...stored } = rec;
    const old = parse(row.record);
    const after = fileRefs(stored), afterOwn = ownRefs(stored);
    for (const ref of fileRefs(old)) if (!after.has(ref)) this._drop(path.join(this.cacheDir, ref));
    for (const [name, ref] of ownRefs(old, new Map())) if (!afterOwn.has(name)) this._dropOwn(row.gid, name, ref);
    this._s('UPDATE pages SET record = ? WHERE gid = ? AND n = ?').run(JSON.stringify(stored), row.gid, row.n);
    this.files.describeLater(row.gid);
  }
  // A page row deleted with its staged original and its files. With `whole` (its gallery is being
  // deleted) the files in the gallery's folder are left to go with the folder.
  _pageDrop(row, { whole = false } = {}) {
    this._s('DELETE FROM pages WHERE gid = ? AND n = ?').run(row.gid, row.n);
    const rec = parse(row.record);
    for (const ref of fileRefs(rec)) this._drop(path.join(this.cacheDir, ref));
    const orig = parse(row.orig);
    if (orig?.at === 's' && !this.files.keep.has(row.gid)) this._dropStaged(orig.file);
    if (whole) return;
    for (const [name, ref] of ownRefs(rec, new Map())) this._dropOwn(row.gid, name, ref);
    if (orig?.at !== 's') this.files.pageRemoved(row.gid, orig);   // its file goes when the gallery is next settled
  }
  // A picture of the gallery's own no record names any more (`ref`: its reference, as recorded), let go
  // (files.js ownDropped).
  _dropOwn(gid, rel, ref = null) { if (ownName(rel)) this.files.ownDropped(gid, rel, ref && { size: ref.size, mtime: ref.mtime }); }
  // The page `at` names: { galleryId, pageNum }, or its key.
  _pageAt(at) {
    if (typeof at === 'string') return this._pageRowByKey(at);
    return at ? this._pageRow(at.galleryId, at.pageNum) : null;
  }
  _coverGet(gid) { return parse(this._s('SELECT record FROM covers WHERE gid = ?').get(String(gid))?.record); }
  _coverPut(rec) {
    this._s('INSERT INTO covers (gid, record) VALUES (?, ?) ON CONFLICT(gid) DO UPDATE SET record = excluded.record')
      .run(String(rec.galleryId), JSON.stringify(rec));
  }

  // ── The change log ──
  // Gallery `gid` changed in this transaction ('*': which galleries are in the library changed — a
  // window catching up reads everything again). A gallery placed in a folder that is hidden or being
  // removed is out of the library: nothing changes it — not a series command reaching it, a move, a
  // delete, nor a write that was under way as its folder was hidden — unless the change is that
  // folder's own work (asFolderWork); the transaction is refused (_mountCheck). Checked here, its place
  // as it was, and again as the transaction commits, its place as it will be (_placesIn): a removal's
  // move out of its folder is let through as it leaves, and refused should the folder it goes to be
  // out of the library by then (F02).
  _logIn(gid) {
    const id = String(gid);
    if (this._inTx.logged.has(id)) return;
    if (id !== '*') this._mountCheck(id);
    this._inTx.logged.add(id);
    const rev = ++this._lastRev;
    this._s('INSERT INTO changes (rev, gid, at) VALUES (?, ?, ?)').run(rev, id, Date.now());
    if (rev % 1000 === 0 && rev > CHANGES_KEPT) {
      this._s('DELETE FROM changes WHERE rev <= ?').run(rev - CHANGES_KEPT);
      this._kvSet('compactedUpTo', rev - CHANGES_KEPT);
    }
  }

  // Refused (BackendError 'invalid', reason 'hidden'): gallery `gid` is placed in a folder that isn't
  // shown (folder-lifecycle.js changeRefusal) — or no longer known — and this isn't that folder's own work.
  _mountCheck(gid) {
    const at = this._s('SELECT p.root, r.state FROM places p LEFT JOIN roots r ON r.id = p.root WHERE p.gid = ?').get(gid);
    if (!at || !lifecycle.changeRefusal({ state: at.state, work: at.root === this._folderWork.getStore() })) return;
    throw Object.assign(new BackendError('invalid', `gallery ${gid} is in a hidden library folder`), { reason: 'hidden' });
  }
  // Refused (BackendError 'unavailable', reason 'not-owned', `folder` its id, as a deletion is refused
  // there): a change to what gallery `gid`'s folder holds, while the library knows another app holds that
  // folder (folders.js heldElsewhere: the last claim it read names another app — read again first when
  // that read is older than its time to live) and the gallery is the folder's — it has a place there (its
  // folder or archive: a `files` row), not a reservation no publication made whole, whatever stamp this
  // library keeps of it (gallery-manifest.js inFolder: one carried over from an index before stamps has
  // none, S31) — one app changes a folder's galleries at a time (folder-lifecycle.js changeRefusal; the
  // website's _logIn alike). Asked only of a change that would be weighed (no file call for the folder's own
  // work, nor for a gallery with no place there). A gallery only this library has (made meanwhile, never
  // placed there) keeps working: what it gets waits, staged, as for a folder out of reach. Reading it, and
  // the person's own marks, are no change of its folder. A folder that came (back) to this library and whose
  // check hasn't read it since (folders.js handingOver: its hand-over mark) refuses the same, reason 'handover'
  // (S32): it is to this library as it was while the other app held it — but 'not-owned' where the last claim read
  // names another app (S33: as the folder's row says).
  _heldCheck(gid) {
    const root = this._s('SELECT root FROM places WHERE gid = ?').get(String(gid))?.root;
    if (!root) return;
    const held = format.inFolder(!!this.files._row(gid), this._s('SELECT stamp FROM stamps WHERE gid = ?').get(String(gid))?.stamp);
    const work = root === this._folderWork.getStore();
    const handover = held && !work && this.folders.handingOver(root);   // came (back) to this library, not read yet: no file call (S32)
    // The last claim read naming another app says so whatever the mark (S33) — while handed over, as known: no file call.
    const why = lifecycle.changeRefusal({ state: 'shown', work, change: true, handover, taken: held && !work && this.folders.heldElsewhere(root, { read: !handover }), held });
    if (why === 'handover') this.folders.handOverSoon(root);   // its check comes back where it ended without reading (S33)
    if (why) throw Object.assign(new BackendError('unavailable', why === 'handover' ? `gallery ${gid} is in a library folder still being read`
      : `gallery ${gid} is in a library folder another app is using`), { reason: why, folder: root });
  }

  // Inside a transaction about to commit: the galleries it changed (`logged`) placed. A gallery has a
  // place while it has a stat record: the folder its files are in, else — a gallery just made, with no
  // files yet — where new galleries go; a record with metadata only has none, nor has a temporary gallery
  // (storage/temporary.js: in no library folder, it is never hidden, removed or written back with one). Then
  // none may be left in a folder out of the library (_mountCheck), unless this is that folder's own work.
  _placesIn(logged) {
    for (const gid of logged) {
      if (gid === '*') continue;
      const row = this.files._row(gid);
      const stat = this._s('SELECT temp FROM stats WHERE gid = ?').get(gid);
      if (!stat || stat.temp) this._s('DELETE FROM places WHERE gid = ?').run(gid);
      else if (row) this._s('INSERT INTO places (gid, root) VALUES (?, ?) ON CONFLICT(gid) DO UPDATE SET root = excluded.root WHERE root <> excluded.root')
        .run(gid, this.files._split(row.path).root);
      else this._s('INSERT OR IGNORE INTO places (gid, root) VALUES (?, ?)').run(gid, this.folders.defaultRoot());
      this._mountCheck(gid);
    }
  }

  // The folder's version of gallery `gid` stands, its place holding a publication this library hasn't read
  // (scan.js folderStands: what waited here dropped, reported — else the gallery read again). Resolves
  // whether that was done. `seen`, `theirs`: scan.js folderStands'.
  _folderStands(gid, { seen = false, theirs = false } = {}) { return folderStands(this, gid, { seen, theirs }); }
  // Archived gallery `gid` followed to the folder at `rel` beside its archive, naming it at a later
  // generation (scan.js followUnpacked: an unpack cut short, review 7 B6). Resolves whether it was.
  _followUnpacked(gid, rel) { return followUnpacked(this, gid, rel); }

  // `fn`, and everything it awaits or starts, as folder `root`'s own work (folders.js: a check adopting
  // what it holds, its removal writing back, moving out and forgetting, what earlier versions kept of
  // it taken over; files.js: recording where a gallery's files are in it): its transactions may change
  // galleries placed there while it is out of the library — those alone, never one placed elsewhere
  // (where a removal moves a gallery must be in the library as the move commits: F02). Scoped to that
  // work alone — a window's request is never inside it.
  asFolderWork(root, fn) { return this._folderWork.run(String(root), fn); }

  async changeRevision() { return Number(this._s('SELECT max(rev) AS rev FROM changes').get()?.rev || 0); }

  async changesSince(rev) {
    const since = Number(rev) || 0;
    const out = { rev: since, gids: [], resync: false };
    const upTo = Number(this._kvGet('compactedUpTo')) || 0;
    if (upTo && since < upTo) out.resync = true;
    const gids = new Set();
    for (const row of this._s('SELECT rev, gid FROM changes WHERE rev > ? ORDER BY rev').all(since)) {
      out.rev = Number(row.rev);
      if (row.gid === '*') out.resync = true; else gids.add(row.gid);
    }
    if (!out.resync) out.gids = [...gids];
    return out;
  }

  // ── Announcements (db.js timings) ──
  // A gallery announced while work on many galleries runs (`_bulk`: a folder's check or removal,
  // folders.js) isn't announced on its own: the windows hear once, every half second or
  // so, that much changed ('*': each reads what it shows again) — rather than each reading every
  // gallery that changed, a thousand times over.
  publishFeed(galleryId) {
    const gid = String(galleryId);
    if (this._bulk) (this._quietFeeds ??= new Set()).add(gid);
    if (this._feedTimers.has(gid)) return;
    this._feedTimers.set(gid, this._later(250, async () => {
      this._feedTimers.delete(gid);
      await this.refreshGallerySize(gid).catch(() => {});
      if (this._quietFeeds?.delete(gid) && gid !== '*') { this._feedMuchLater(); return; }
      this._push('feed', { gid, context: this.context, n: ++this._feedSeq, at: Date.now(), rev: this._lastRev });
    }));
  }
  _feedMuchLater() {
    if (this._muchTimer) return;
    this._muchTimer = this._later(500, () => {
      this._muchTimer = null;
      this._push('feed', { gid: '*', context: this.context, n: ++this._feedSeq, at: Date.now(), rev: this._lastRev });
    });
  }
  // `fn` (async) run as work on many galleries (see publishFeed).
  async _bulkRun(fn) {
    this._bulk = (this._bulk || 0) + 1;
    try { return await fn(); } finally { this._bulk--; }
  }

  scheduleGallerySize(galleryId) {
    const gid = String(galleryId);
    if (this._sizeTimers.has(gid)) return;
    this._sizeTimers.set(gid, this._later(1000, () => {
      this._sizeTimers.delete(gid);
      this.refreshGallerySize(gid).then(changed => { if (changed) this.publishFeed(gid); }, () => {});
    }));
  }

  scheduleSeriesAggregate(ownerId) {
    const oid = String(ownerId);
    if (this._aggTimers.has(oid)) return;
    this._aggTimers.set(oid, this._later(400, () => {
      this._aggTimers.delete(oid);
      this.refreshSeriesAggregate(oid).catch(() => {});
    }));
  }

  // A gallery's size is its export archive's (gallery-export.js exportSize), recomputed from what is
  // stored — and, when its pages changed since they were last measured, its typical page and
  // page-size tally (from the sizes measured as each page was stored), in the same save. The galleries asked
  // for at one moment (a series' chapters changed by one command, each told by its own feed) are measured in
  // ONE transaction: each its own written alone cost the database a few pages of its own.
  refreshGallerySize(galleryId) {
    const gid = String(galleryId);
    this._sizeDue ??= new Map();
    if (!this._sizeDue.has(gid)) {
      let settle;
      const done = new Promise((resolve, reject) => { settle = { resolve, reject }; });
      this._sizeDue.set(gid, { done, settle });
    }
    if (!this._sizeFlush) this._sizeFlush = setImmediate(() => this._refreshSizes());
    return this._sizeDue.get(gid).done;
  }
  _refreshSizes() {
    const due = this._sizeDue;
    this._sizeDue = null;
    this._sizeFlush = null;
    let changed;
    try { changed = this._tx(() => [...due.keys()].map(gid => this._sizeIn(gid))); } catch (e) {
      for (const { settle } of due.values()) settle.reject(e);
      return;
    }
    [...due.values()].forEach(({ settle }, i) => {
      const cur = changed[i];
      if (cur?.parentId) this.scheduleSeriesAggregate(cur.parentId);
      if (cur && cur.chapterCount != null) this.scheduleSeriesAggregate([...due.keys()][i]);
      settle.resolve(!!cur);
    });
  }
  // Inside a transaction: gallery `gid`'s size saved when it changed — the stat record it had, else null.
  _sizeIn(gid) {
    const meta = this._metaGet(gid);
    const rows = this._pageRows(gid);
    const records = rows.map(r => this._rowRecord(r));
    const cover = this._coverGet(gid);
    const { total, original } = exportSize(galleryFiles({ meta, records,
      covers: { gallery: cover?.cover, series: cover?.seriesCover } }));
    const cur = this._statGet(gid);
    if (!cur) return null;
    // What its pages' stored thumbnails hold, apart from its size.
    const thumbSize = Number(this._s('SELECT coalesce(sum(size), 0) AS s FROM page_thumbs WHERE gid = ?').get(gid).s) || 0;
    const { thumbSize: _thumbs, ...was } = cur;
    let next = { ...was, size: total, origSize: original, ...(thumbSize ? { thumbSize } : {}) };
    if (medianPageStale(cur, records)) {
      const sizes = rows.filter(r => r.w > 0 && r.h > 0).map(r => ({ w: r.w, h: r.h }));
      const median = medianPage(sizes);
      const { medianPage: _, pageSizes: __, ...rest } = next;
      next = rows.length
        ? { ...rest, medianPage: { w: median?.w || 0, h: median?.h || 0, ...pagesSig(rows.map(r => ({ size: sizeOf(r) }))) }, pageSizes: sizeTally(sizes) }
        : rest;
    }
    if (!this._statPut(next)) return null;
    this._logIn(gid);
    return cur;
  }

  // ── Library upgrades (gallery-model.js GALLERY_FORMAT) ──
  // The galleries of the library not in today's form, or with a page never measured, oldest first.
  async upgradePending() {
    return this._s(`SELECT m.gid FROM meta m JOIN stats s ON s.gid = m.gid
      WHERE m.is_stub = 0 AND s.temp = 0 AND m.gid NOT IN (SELECT gid FROM unmounted)
        AND m.gid NOT IN (SELECT gid FROM files WHERE state = 'missing')
        AND (coalesce(json_extract(m.record, '$.format'), 1) < ? OR EXISTS (SELECT 1 FROM pages p WHERE p.gid = m.gid AND p.w IS NULL))
      ORDER BY s.added_at, m.gid`).all(model.GALLERY_FORMAT).map(r => String(r.gid));
  }
  // Every gallery's details as they are before an upgrade, kept in the app's own folder: a .shi as Export backup makes
  // (app/js/backup.js exportMetadata), which Import backup reads. The last three stay. Resolves its path.
  async upgradeBackup() {
    const dir = path.join(this.dataDir, 'migration-backup');
    const galleries = this._s(`SELECT m.gid FROM meta m JOIN stats s ON s.gid = m.gid WHERE s.temp = 0 ORDER BY m.gid`).all().map(({ gid }) => {
      const { pageExts, ...meta } = this._metaGet(gid), favorite = this._marks(gid)?.favorite;
      return typeof favorite === 'boolean' ? { ...meta, favorite } : meta;
    });
    const data = Buffer.from(JSON.stringify(galleries));
    const now = new Date(), local = new Date(now - now.getTimezoneOffset() * 60_000);
    const file = path.join(dir, `shiori-backup-${local.toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')}.shi`);
    await disk.mkdir(dir, { recursive: true });
    await replaceFile(file, data);
    this.writes.add('exports', data.length);
    const kept = (await disk.readdir(dir)).filter(name => /^shiori-backup-[\d-]+\.shi$/.test(name)).sort();
    for (const name of kept.slice(0, -3)) await disk.rm(path.join(dir, name), { force: true });
    return file;
  }
  // Gallery `galleryId` brought to today's form: its pages measured, then its metadata marked and its folder's
  // description written. No picture is written, and it keeps its place in every order. Refused while its folder
  // can't be changed (the commit gate). Resolves whether nothing of it is left to do.
  async upgradeGallery(galleryId) {
    const gid = String(galleryId);
    const measured = await this.measurePages(gid);
    const done = this._tx(() => {
      const meta = this._metaGet(gid);
      if (!meta || meta.isStub || !model.outdated(meta)) return true;
      if (!measured) return false;
      this._metaPutRaw({ ...meta, format: model.GALLERY_FORMAT });
      this._logIn(gid);
      return true;
    });
    if (!done) return false;
    await this.files.settle(gid).catch(() => {});   // (one that couldn't be written now waits, and is tried again by itself)
    return measured && !this.files._row(gid)?.pending;
  }
  // Gallery `galleryId`'s pages with no size kept (read from a folder, which says none) measured from their
  // first bytes; one that isn't a picture this can read is kept as 0x0, so it isn't asked again. Resolves
  // whether every page has been looked at: one that can't be read now is left for another time.
  async measurePages(galleryId) {
    const gid = String(galleryId), found = [];
    let whole = true;
    for (const r of this._s('SELECT n, orig FROM pages WHERE gid = ? AND w IS NULL ORDER BY n').all(gid)) {
      if (this._closed) return false;
      const dims = await this._sizeOf(gid, r.n, parse(r.orig)).catch(() => null);
      if (dims) found.push({ ...r, w: dims.w || 0, h: dims.h || 0 }); else whole = false;
    }
    if (!found.length || this._closed) return whole;
    const was = this._tx(() => {
      for (const p of found) this._s('UPDATE pages SET w = ?, h = ? WHERE gid = ? AND n = ? AND orig = ? AND w IS NULL').run(p.w, p.h, gid, p.n, p.orig);
      const { medianPage: _, ...stat } = this._statGet(gid) || {};
      if (!stat.galleryId) return null;
      this._statPut(stat);
      return this._sizeIn(gid);
    });
    if (was?.parentId) this.scheduleSeriesAggregate(was.parentId);
    if (was && was.chapterCount != null) this.scheduleSeriesAggregate(gid);
    if (was) this.publishFeed(gid);
    return whole;
  }
  // A page's pixel size from the first bytes of its picture ({ w: 0, h: 0 }: none it can say), or null when it can't
  // be read now. Its file is closed before this resolves: one left open can't be moved or let go with its drive.
  async _sizeOf(gid, n, orig) {
    const dir = orig?.at === 'p' ? await this.files.folderToRead(gid) : null;
    const file = dir ? path.join(dir, ...String(orig.entry).split('/')) : await this.files.sourceFile(gid, orig);
    const open = file && await disk.open(file, 'r').catch(() => null);
    if (!open) {
      const blob = await this._readOrig(gid, n, orig);
      return blob && (measure(new Uint8Array(await blob.arrayBuffer())) ?? { w: 0, h: 0 });
    }
    try {
      for (const most of [1 << 16, 1 << 20]) {
        const { buffer, bytesRead } = await open.read(Buffer.alloc(most), 0, most, 0);
        const size = measure(buffer.subarray(0, bytesRead));
        if (size) return size;
        if (bytesRead < most) break;
      }
      return { w: 0, h: 0 };
    } finally { await open.close(); }
  }
  // Gallery `gid` measured once no more have come for a while (_measureAt: a check done, a folder just added left alone),
  // after the others waiting, one at a time.
  _measureLater(gid) {
    (this._toMeasure ??= new Set()).add(String(gid));
    clearTimeout(this._measureTimer);
    this._measureTimer = setTimeout(() => { this._measuring = (this._measuring || Promise.resolve()).then(() => this._measureWaiting()); }, this._measureAt);
    this._measureTimer.unref?.();
  }
  async _measureWaiting() {
    for (const gid of this._toMeasure) { this._toMeasure.delete(gid); if (!this._closed) await this.measurePages(gid).catch(() => {}); }
  }

  // ── Library folders (folders.js) ──
  // What the windows do with the library's folders (Settings → Storage), by db.js's names.
  foldersList() { return this.folders.list(); }
  folderAdd(dir, opts) { return this.folders.add(dir, opts); }
  folderRemove(id, opts) { return this.folders.remove(id, opts); }
  folderHide(id) { return this.folders.hide(id); }
  folderShow(id) { return this.folders.show(id); }
  folderSetDefault(id) { return this.folders.setDefault(id); }
  folderClaim(id) { return this.folders.claim(id); }
  // An item of folder `id`'s Needs attention list ({ reason, path }) put away (folders.js dismiss).
  async folderDismiss(id, item) { this.folders.path(id); this.folders.dismiss(id, { reason: String(item?.reason ?? ''), path: String(item?.path ?? '') }); }
  // Galleries put in folder `id` outside the app join the library (the full check, for one folder), as
  // a task. Resolves { added, updated, problems, stopped } — `problems`, what couldn't be read or
  // joined: [{ path (in the folder), reason }].
  async folderScan(id) {
    const found = await this.folders.scan(id);
    return { added: found.added.length, updated: found.updated.length, problems: found.problems, stopped: found.stopped };
  }
  // The library's folders and the index brought into agreement (scan.js): only when asked (Settings →
  // Storage), or for an index with no galleries yet (indexEmpty) — files are otherwise opened only when
  // needed. Every folder checked, each as a task. Resolves what scan.js found.
  rescan() { return this.folders.rescan(); }
  // The work on library folder `id` (or 'all': the check of every one) stopped where it is.
  stopFolderScan(id) { this.folders.stop(id); }

  // What the rest of the library (and scan.js, linked.js) asks of its folders.
  rootDir(id) { return this.folders.dir(id); }
  defaultRoot() { return this.folders.defaultRoot(); }
  activeRoots() { return this.folders.activeRoots(); }
  // Library folder `id`'s staging: what libraries sharing the folder set aside there for its galleries —
  // each in a folder of its own, named by its id (_ownStagingOf: review 7 B1), and, staged before S29b,
  // at its top (`<gid>/…`, whose library can't be told).
  _stagingOf(id) { return id === this.primaryId ? this.stagingDir : path.join(this.folders.dir(id), '.shiori', 'staging'); }
  // This library's own in it, named by its id — its first folder's, which is the library's (primaryId):
  // the same however often its index is made again, never another library's.
  _ownStagingOf(id) { return path.join(this._stagingOf(id), this.primaryId); }
  // Where pages this library stages wait as they arrive: its own staging, and its own in each folder it
  // may write to (_ownStagingOf) — never another library's there. `ids`: of those folders alone (S42 B: a check's, a
  // gallery's own — no call on another folder's drive).
  stagingDirs(ids = null) { return [this.dataStagingDir, ...(ids ?? this.folders.ids()).filter(id => this.folders.writable(id)).map(id => this._ownStagingOf(id))]; }
  // Whether gallery `gid` is out of the library (placed in a folder hidden or being removed): nothing
  // reads it meanwhile — pages, counts, search, tags, stats, series — nor writes to it (_logIn); it
  // still counts as one the library has (a source it came from, an import of it).
  unmounted(gid) { return !!this._s('SELECT 1 FROM unmounted WHERE gid = ?').get(String(gid)); }

  // A staged file of gallery `gid` (`name` in its folder in staging): `<library id>/<gid>/<name>` in the
  // staging of the library folder it goes to, in this library's own there (_ownStagingOf) — named
  // `@<id>/<library id>/<gid>/<name>` in another than the first — or, while that folder can't be written to
  // (another app's, out of reach), `~data/<gid>/<name>` in the library's own staging, moved into the
  // folder once it can be. One named before S29b (`<gid>/<name>`, at the top of the folder's staging) is
  // read and placed where its name has it (_staged), as ever.
  _stagedName(gid, name) {
    const root = this.files.rootFor(gid);
    return this.folders.writable(root) ? this.files._join(root, `${this.primaryId}/${gid}/${name}`) : `${DATA_STAGED}${gid}/${name}`;
  }
  // Where a staged file is. (One of a folder no longer in the library, or that can't be reached as
  // itself now — folders.js reach — a path that isn't there.)
  _staged(file) {
    const data = String(file).startsWith(DATA_STAGED);
    const { root, rest } = data ? { root: null, rest: String(file).slice(DATA_STAGED.length) } : this.files._split(file);
    const dir = data ? this.dataStagingDir : this.folders.reach(root).status === 'ok' ? this._stagingOf(root) : path.join(this.dataDir, 'gone');
    const abs = path.resolve(dir, rest);
    return abs.startsWith(dir + path.sep) ? abs : path.join(this.dataDir, 'gone', 'outside');
  }
  // Whether staged file `file` was named before S29b: at the top of its library folder's staging
  // (`<gid>/<name>`), not in this library's own there.
  _stagedBefore(file) { return !String(file).startsWith(DATA_STAGED) && this.files._split(file).rest.split('/').length === 2; }
  // Where a staged file is as the index has it, whatever is there now — for telling files apart (scan.js
  // removeOrphans' files to keep), never for I/O: through its library folder's registered path, so a look
  // that finds the folder away for a moment never takes the file for another (S29b, found by its sweep).
  _stagedKey(file) {
    if (String(file).startsWith(DATA_STAGED)) return path.resolve(this.dataStagingDir, String(file).slice(DATA_STAGED.length));
    const { root, rest } = this.files._split(file);
    if (!this.folders.has(root)) return null;
    const dir = root === this.primaryId ? this.stagingDir : path.join(this.folders.path(root), '.shiori', 'staging');
    return path.resolve(dir, rest);
  }
  // A staged file deleted once the transaction commits — but not one in the staging of a folder that
  // can't be written to now (a check of it, once it can be, finds it left over: scan.js removeOrphans).
  _dropStaged(file) {
    if (String(file).startsWith(DATA_STAGED) || this.folders.writable(this.files._split(file).root)) this._drop(this._staged(file));
  }

  // The PDFs the library's folders hold waiting for a window to draw their pages (linked.js):
  // [{ folder, gid, path, name }]; one's file and the token of its version ({ file, token }); its pages
  // drawn from that version, kept with it as it joins the library; or that they couldn't be drawn (not
  // tried again until its file changes) — each refused once the file is another version (T10).
  async pdfsWaiting() { return linked.pdfsWaiting(this); }
  async pdfSource(folder, gid) { return linked.pdfSource(this, String(folder), String(gid)); }
  async addRendered(folder, gid, pages, token) { return linked.addRendered(this, String(folder), String(gid), pages, token); }
  async pdfFailed(folder, gid, token) { return linked.pdfFailed(this, String(folder), String(gid), token); }

  // Gallery `gid` moved to library folder `to` — a series owner with every chapter of its series,
  // unless `series` is false (a series with a gallery out of the library — its folder hidden or being
  // removed — is refused whole). Resolves { moved } (gallery ids).
  async moveGallery(galleryId, to, { series = true } = {}) {
    const gid = String(galleryId);
    this.folders.path(to);
    const meta = series ? this._metaGet(gid) : null;
    const ids = [gid, ...(Array.isArray(meta?.chapters) ? meta.chapters.map(c => String(c?.id ?? '')).filter(id => id && id !== gid) : [])];
    for (const id of ids) this._mountCheck(id);
    const moved = [];
    for (const id of ids) if (await this.files.moveTo(id, to)) { moved.push(id); this.publishFeed(id); }
    return { moved };
  }
  // Gallery `gid`'s files brought up to date now, in the background (files.js settle): after a
  // change made by hand, when a job writing its pages ends, when the reader leaves it (server.js).
  settle(gid) { this.files.settle(gid).catch(() => {}); }
  // Gallery `gid` archived now, by hand (the overview) — a series owner's whole series, member by
  // member: { archived, kept } (gallery ids). One open in a reader, still being written to, or whose
  // folder holds files put there by hand stays a folder (files.js archive); one archived already is
  // neither.
  async archiveGallery(galleryId) {
    const gid = String(galleryId);
    const meta = this._metaGet(gid);
    const ids = Array.isArray(meta?.chapters) && meta.chapters.length > 1 ? meta.chapters.map(c => String(c.id)) : [gid];
    const out = { archived: [], kept: [] };
    for (const id of ids) {
      const row = this.files._row(id);
      if (row && row.format !== 'folder') continue;
      if (row) await this.files.settle(id);
      const done = !!row && await this.files.archive(id).catch(() => false);
      out[done ? 'archived' : 'kept'].push(id);
    }
    return out;
  }
  // A reader showing gallery `gid` now, or no longer (server.js 'reading'): it counts as used — its
  // archiving waits — and once the last reader leaves it, it is settled.
  openedInReader(gid) {
    const id = String(gid);
    this.reading.set(id, (this.reading.get(id) || 0) + 1);
    try { this.files.used(id); } catch {}
  }
  leftReader(gid) {
    const id = String(gid);
    const left = (this.reading.get(id) || 1) - 1;
    if (left) this.reading.set(id, left); else this.reading.delete(id);
    try { this.files.used(id); } catch {}
    this.settle(id);
  }
  indexEmpty() { return !this._s('SELECT 1 FROM meta LIMIT 1').get() && !this._s('SELECT 1 FROM files LIMIT 1').get(); }

  // ── Gallery ids ──
  nextGalleryId() {
    this._lastGid = Math.max(Date.now(), this._lastGid + 1);
    return String(this._lastGid);
  }

  // The gallery a source and reference stand for; a placeholder is created on first sight. The first
  // one added answers when several share it — a real gallery before a placeholder.
  async resolveGalleryId(id, source = '') {
    const raw = String(id);
    if (/^\d{13,}$/.test(raw)) return raw;
    source = String(source || '');
    return this._tx(() => {
      const held = this._s("SELECT gid, is_stub FROM meta WHERE source_id = ? AND COALESCE(json_extract(record, '$.source'), '') = ? ORDER BY gid").all(raw, source);
      const found = held.find(m => !m.is_stub) || held[0];
      if (found) return String(found.gid);
      const gid = this.nextGalleryId();
      this._metaPutRaw({ galleryId: gid, sourceId: raw, source, isStub: true });
      return gid;
    });
  }

  // The galleries `source`'s references stand for, where there are any (db.js findSourceGalleries): read only.
  async findSourceGalleries(refs, source = '') {
    source = String(source || '');
    const found = [];
    for (const ref of new Set((refs || []).map(String))) {
      const held = this._s("SELECT gid FROM meta WHERE source_id = ? AND is_stub = 0 AND COALESCE(json_extract(record, '$.source'), '') = ? ORDER BY gid LIMIT 1").get(ref, source);
      const stat = held && this._statGet(held.gid);
      if (stat) found.push({ ref, gid: String(held.gid), temp: !!stat.temp });
    }
    return found;
  }

  // ── Galleries ──
  async galleriesPage({ sort = 'updated', dir, offset = 0, limit = 60, merge = true } = {}) {
    const order = dir === 'asc' ? 'ASC' : 'DESC';
    const col = SORT_COLUMN[sort] || 'latest_at';
    const where = [`${col} IS NOT NULL`, merge ? 'child = 0' : '1', LISTED].join(' AND ');
    const rows = this._s(`SELECT gid, record FROM stats WHERE ${where} ORDER BY ${col} ${order}, gid ${order} LIMIT ? OFFSET ?`)
      .all(Math.max(0, Number(limit) || 0), Math.max(0, Number(offset) || 0));
    return rows.map(r => this._entity(r.gid, parse(r.record), this._metaGet(r.gid)));
  }

  async galleriesCount({ merge = true } = {}) {
    const total = Number(this._s(`SELECT count(*) AS c FROM stats WHERE ${LISTED}`).get().c);
    if (!merge) return total;
    return total - Number(this._s(`SELECT count(*) AS c FROM stats WHERE parent_key IS NOT NULL AND ${LISTED}`).get().c);
  }

  async galleryIdsSorted({ sort = 'updated', dir } = {}) {
    const order = dir === 'asc' ? 'ASC' : 'DESC';
    const col = SORT_COLUMN[sort] || 'latest_at';
    return this._s(`SELECT gid FROM stats WHERE ${col} IS NOT NULL AND ${LISTED} ORDER BY ${col} ${order}, gid ${order}`)
      .all().map(r => String(r.gid));
  }

  async getGallery(galleryId) {
    const gid = String(galleryId);
    if (this.unmounted(gid)) return null;   // its folder hidden or removed
    const gal = this._statGet(gid), meta = this._metaGet(gid);
    if (!gal && !meta) return null;
    return this._entity(gid, gal, meta);
  }

  // A gallery as surfaces render it, with the favorite of the person's marks; `missing` when its files
  // can't be found in the library folder, `archived` when it is kept in an archive there.
  _entity(gid, gal, meta) {
    const entity = entityFrom(gid, gal, meta);
    const marks = this._marks(gid);
    entity.favorite = !!marks?.favorite;
    // A temporary gallery (storage/temporary.js): in no library folder (`folder` null), deleted once it expires.
    if (gal?.temp) Object.assign(entity, { temp: true, expiresAt: temporary.expiresAt(gal, marks, this._kvGet(KEEP_FOR)) });
    const row = this.files._row(gid);
    if (row?.state === 'missing') entity.missing = true;
    if (row && row.format !== 'folder') entity.archived = true;
    entity.folder = this.files.rootFor(gid);   // the library folder it is kept in
    // A gallery whose files Shiori didn't make (linked-source.js): where they are, read as they are.
    const src = this.files.sourceOf(row);
    entity.linked = src ? { kind: src.kind, path: src.path, ...(src.inner ? { inner: src.inner } : {}) } : null;
    return entity;
  }

  async getGalleriesByIds(ids) { return Promise.all((ids || []).map(id => this.getGallery(id))); }

  async getStats() {
    const galleries = {};
    let totalImages = 0, totalSize = 0, totalOrig = 0, totalThumbs = 0;
    for (const row of this._s(`SELECT record FROM stats WHERE ${LISTED} ORDER BY gid`).all()) {
      const e = parse(row.record);
      galleries[e.galleryId] = { count: e.count, size: e.size, latestAt: e.latestAt, medianPage: e.medianPage };
      totalImages += e.count;
      totalSize += e.size;
      totalOrig += e.origSize ?? e.size;
      totalThumbs += e.thumbSize || 0;
    }
    return { totalImages, totalSize, totalOrig, totalThumbs, galleries };
  }

  // How many cards carry each tag: a gallery entry that isn't a series' chapter (nor a temporary gallery).
  async tagCounts({ keys, prefix } = {}) {
    const counted = 'EXISTS (SELECT 1 FROM stats s WHERE s.gid = t.gid AND s.parent_key IS NULL AND s.temp = 0) AND t.gid NOT IN (SELECT gid FROM unmounted)';
    const counts = new Map();
    if (keys) {
      for (const key of new Set(keys)) {
        counts.set(key, Number(this._s(`SELECT count(*) AS c FROM meta_tags t WHERE tag = ? AND ${counted}`).get(String(key)).c));
      }
      return counts;
    }
    const rows = prefix
      ? this._s(`SELECT tag, count(*) AS c FROM meta_tags t WHERE substr(tag, 1, length(?)) = ? AND ${counted} GROUP BY tag ORDER BY tag`).all(prefix, prefix)
      : this._s(`SELECT tag, count(*) AS c FROM meta_tags t WHERE ${counted} GROUP BY tag ORDER BY tag`).all();
    for (const r of rows) counts.set(r.tag, Number(r.c));
    return counts;
  }

  async metaGetAllMap() {
    const map = new Map();
    for (const r of this._s(`SELECT gid, record FROM meta WHERE ${LISTED} ORDER BY gid`).all()) map.set(String(r.gid), parse(r.record));
    return map;
  }

  // ── The person's own marks (storage/personal.js, db.js personalGet…) ──
  // What the person marked on a gallery for themselves — favorite, reading progress — in the
  // `personal` table, this library's alone: never in the gallery's folder.
  _marks(gid) { return marksOf(parse(this._s('SELECT record FROM personal WHERE gid = ?').get(String(gid))?.record)); }
  _marksPut(gid, marks) {
    if (marks) this._s('INSERT INTO personal (gid, record) VALUES (?, ?) ON CONFLICT(gid) DO UPDATE SET record = excluded.record').run(String(gid), JSON.stringify(marks));
    else this._s('DELETE FROM personal WHERE gid = ?').run(String(gid));
  }
  // Inside a transaction: the favorite an earlier version's metadata `meta` carries taken into the
  // marks, while there is no favorite of the person's own for gallery `gid` (personal.js importMarks).
  _importMarks(gid, meta) {
    const next = importMarks(this._marks(gid), meta);
    if (next) this._marksPut(gid, next);
  }
  // The favorite an earlier version kept in a gallery's metadata taken into the marks, and the metadata
  // stored without it (_metaPutRaw) — so a gallery kept in a folder publishes its description again,
  // without it. At every start; only such records match.
  _personalFromMeta() {
    const rows = this._s(`SELECT gid, record FROM meta WHERE record LIKE '%"favorite":%'`).all();
    this._tx(() => {
      for (const r of rows) {
        const meta = parse(r.record);
        if (withoutPersonal(meta) === meta) continue;
        this._importMarks(r.gid, meta);
        this._metaPutRaw(meta);
      }
    });
  }
  async personalGet(galleryId) { return this._marks(galleryId); }
  async personalAll() {
    const map = new Map();
    for (const r of this._s('SELECT gid, record FROM personal').all()) { const m = marksOf(parse(r.record)); if (m) map.set(String(r.gid), m); }
    return map;
  }
  // A favorite is shown with the gallery: logged and announced (refused while its folder is hidden), but
  // never a change for its folder. Reading progress is neither. A favorite set on a temporary gallery keeps
  // it, in the same transaction (_keepIn). Resolves the marks.
  async personalSet(galleryId, change) {
    const gid = String(galleryId);
    const shown = typeof change?.favorite === 'boolean';
    let kept = false;
    const next = this._tx(() => {
      const marks = withMarks(this._marks(gid), change);
      this._marksPut(gid, marks);
      if (change?.favorite === true) kept = this._keepIn(gid);
      if (shown) this._logIn(gid);
      return marks;
    });
    if (shown) this.publishFeed(gid);
    if (kept) this.settle(gid);
    return next;
  }

  // ── Metadata ──
  async metaGet(galleryId) { return this._metaGet(galleryId); }
  async metaGetAll() { return this._s('SELECT record FROM meta ORDER BY gid').all().map(r => parse(r.record)); }

  async metaPut(meta, opts = {}) {
    const silent = !!opts.silent;
    const onlyIfExists = !!opts.onlyIfExists;
    const record = canonicalMeta(meta);
    const gid = String(record.galleryId);
    const written = this._tx(() => {
      const had = this._metaGet(gid);
      if (onlyIfExists && !had) return false;
      if (record.format == null && had?.format != null) record.format = had.format;
      this._metaPutRaw(record);
      this._importMarks(gid, record);   // an earlier version's record (an export imported, say)
      this._logIn(gid);
      if (record.isStub) return true;
      const g = this._statGet(gid);
      if (!g) return true;
      g.latestAt = Math.max(g.latestAt || 0, Date.now());
      if (record.uploadDate != null) g.uploadDate = Number(record.uploadDate) || 0;
      else if (g.uploadDate == null) g.uploadDate = 0;
      this._statPut(g);
      return true;
    });
    if (!written) return false;
    if (!record.isStub) { if (silent) this.scheduleGallerySize(gid); else this.publishFeed(gid); }
    this.settle(gid);
    return true;
  }

  // ── The single write path (db.js mutateGallery / galleryCreate) ──
  async mutateGallery(galleryId, patch, opts = {}) {
    const gid = String(galleryId);
    const silent = !!opts.silent;
    if (!patch || !Object.keys(patch).length) { if (!silent) this.publishFeed(gid); return false; }
    if ('parentId' in patch || 'chapters' in patch) {
      return this.seriesCommand('relink', gid, patch, { touch: opts.touch !== false, onlyIfExists: !!opts.onlyIfExists, silent });
    }
    const info = this._tx(() => this._mutateIn(gid, patch, { touch: opts.touch !== false, onlyIfExists: !!opts.onlyIfExists }));
    if (!silent) this.publishFeed(gid);
    else this.scheduleGallerySize(gid);
    if (info.written) this.settle(gid);
    return info.written;
  }

  // `temp`: a stat record made here is a temporary gallery's (storage/temporary.js), which no folder takes.
  async galleryCreate(galleryId, meta = {}, { temp = false } = {}) {
    const gid = String(galleryId);
    const info = this._tx(() => this._mutateIn(gid, meta, { ensureStat: true, temp }));
    this.publishFeed(gid);
    return info.written;
  }

  // Galleries of `source` for many references in ONE transaction (db.js makeSourceGalleries): `entries` [{ ref, meta }];
  // a reference standing for a real gallery answers it untouched, else its placeholder or a new id is made a gallery
  // with `meta`. Resolves the ids, in order.
  async makeSourceGalleries(source, entries = []) {
    source = String(source || '');
    const made = [];
    const gids = this._tx(() => (entries || []).map(({ ref, meta = {} }) => {
      ref = String(ref);
      const held = this._s("SELECT gid, is_stub FROM meta WHERE source_id = ? AND COALESCE(json_extract(record, '$.source'), '') = ? ORDER BY gid").all(ref, source);
      const real = held.find(m => !m.is_stub);
      if (real) return String(real.gid);
      const gid = held[0] ? String(held[0].gid) : this.nextGalleryId();
      this._mutateIn(gid, { ...meta, isStub: false, source, sourceId: ref }, { ensureStat: true });
      made.push(gid);
      return gid;
    }));
    for (const gid of made) this.publishFeed(gid);
    return gids;
  }

  _mutateIn(gid, patch, { touch = true, onlyIfExists = false, ensureStat = false, temp = false } = {}) {
    const metaPatch = {}, galPatch = {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (model.DERIVED_FIELDS.has(k)) galPatch[k] = v; else metaPatch[k] = v;
    }
    if ('parentId' in (patch || {})) galPatch.parentId = patch.parentId;
    const hasMeta = Object.keys(metaPatch).length > 0;
    const hasGal = Object.keys(galPatch).length > 0 || ensureStat;
    if (!hasMeta && !hasGal) return { written: false };
    const curMeta = this._metaGet(gid);
    if (onlyIfExists && !curMeta) return { written: false };
    // (Metadata made here is in today's form; what is read from a folder, an archive or a backup says its own.)
    let merged = curMeta && !curMeta.isStub ? curMeta : { ...(curMeta || { galleryId: gid }), format: model.GALLERY_FORMAT };
    if (hasMeta) {
      merged = migrateTitle({ ...merged, ...metaPatch, galleryId: gid });
      if (merged.uploadDate != null) merged.uploadDate = uploadDateSeconds(merged.uploadDate);
      if (Array.isArray(merged.tags) || Array.isArray(merged.seriesTags)) merged = { ...merged, tagNames: tagNamesOf(effectiveTagsOf(merged)) };
      this._metaPutRaw(merged);
    }
    let cur = this._statGet(gid);
    if (hasMeta && cur && !merged.isStub) {
      cur = touch ? { ...cur, latestAt: Math.max(cur.latestAt || 0, Date.now()) } : { ...cur };
      if (merged.uploadDate != null) cur.uploadDate = Number(merged.uploadDate) || 0;
      else if (cur.uploadDate == null) cur.uploadDate = 0;
    }
    if (hasGal) {
      if (!cur) {
        const now = Date.now();
        cur = { galleryId: gid, count: 0, size: 0, latestAt: now, addedAt: Number(gid) || now, uploadDate: Number(merged?.uploadDate) || 0, ...(temp ? { temp: 1 } : {}) };
      }
      cur = { ...cur, ...galPatch, galleryId: gid };
    }
    if (cur) this._statPut(cur);
    this._logIn(gid);
    return { written: true };
  }

  // Recompute a gallery's stat record from its pages, in one transaction (db.js rebuildGalleryEntry).
  // `mark` false: the gallery was read from its folder just now (a check joining it, or reading it again),
  // which describes it as it is: its cover, the first page, gives the folder nothing to publish — as the
  // website's adoption marks nothing (db.js rebuildGalleryEntry `mark`). Else a check publishing every
  // gallery it read would make a generation of this app's of each, over which the other app's changes
  // waiting for that folder would be dropped (gallery-manifest.js whoseVersion).
  async rebuildGalleryEntry(galleryId, opts = {}) {
    const gid = String(galleryId);
    const silent = !!opts.silent;
    const mark = opts.mark !== false;
    let prev = null, gone = false, coverChanged = false;
    this._tx(() => {
      const rows = this._pageRows(gid);
      const meta = this._metaGet(gid);
      prev = this._statGet(gid);
      this._logIn(gid);
      if (!rows.length) {
        this._coverDeleteIn(gid, 'gallery');
        gone = !prev || !meta || !!meta.isStub;
        if (gone) this._statDel(gid);
        else this._statPut({ ...prev, count: 0, size: 0, coverPage: 9999 });
        return;
      }
      let count = 0, size = 0, latestAt = 0, first = null;
      for (const r of rows) {
        const rec = parse(r.record);
        count++;
        size += rec.size || 0;
        latestAt = Math.max(latestAt, rec.cachedAt || 0);
        if (!first || r.n < first.n) first = r;
      }
      const uploadDate = prev?.uploadDate ?? (Number(meta?.uploadDate) || 0);
      this._statPut({ ...prev, galleryId: gid, count, size, latestAt, addedAt: prev?.addedAt ?? (Number(gid) || latestAt), coverPage: first.n, uploadDate });
      const orig = parse(first.orig);
      this._coverPatchIn(gid, { cover: { $page: first.n, size: orig.size, type: orig.type } }, { mark });
      coverChanged = true;
    });
    if (gone) return;
    if (prev?.parentId) this.scheduleSeriesAggregate(prev.parentId);
    if (prev?.chapterCount != null) this.scheduleSeriesAggregate(gid);
    if (!silent) this.publishFeed(gid);
    else this.scheduleGallerySize(gid);
    void coverChanged;
  }

  // ── Series ──
  async refreshSeriesAggregate(ownerId, opts = {}) {
    const oid = String(ownerId);
    const changed = this._tx(() => this._aggregateIn(oid));
    if (changed && !opts.silent) this.publishFeed(oid);
  }

  _aggregateIn(oid) {
    const owner = this._statGet(oid);
    if (!owner) return false;
    const chapters = Array.isArray(this._metaGet(oid)?.chapters) ? this._metaGet(oid).chapters : null;
    if (!chapters || chapters.length < 2) {
      if (owner.chapterCount != null || owner.aggPages != null || owner.aggSize != null) {
        const { chapterCount, aggPages, aggSize, aggOrig, aggThumb, aggMedianPage, ...rest } = owner;
        if (!this._statPut(rest)) return false;
        this._logIn(oid);
        return true;
      }
      return false;
    }
    const chapterStats = chapters.map(c => this._statGet(String(c.id)));
    let aggPages = 0, aggSize = 0, aggOrig = 0, aggThumb = 0;
    for (const s of chapterStats) {
      if (s) { aggPages += s.count || 0; aggSize += s.size || 0; aggOrig += s.origSize ?? s.size ?? 0; aggThumb += s.thumbSize || 0; }
    }
    const aggMedianPage = medianPage(chapterStats.filter(Boolean).flatMap(s => (Array.isArray(s.pageSizes)
      ? s.pageSizes.map(([w, h, n]) => ({ w, h, n }))
      : [{ ...s.medianPage, n: s.count }])));
    // The owner's record as it is now: it may be among its own chapters, read above.
    const current = this._statGet(oid);
    const { aggMedianPage: _, aggThumb: __, ...base } = current;
    if (!this._statPut({ ...base, chapterCount: members.countOf(chapters), aggPages, aggSize, aggOrig, ...(aggThumb ? { aggThumb } : {}), ...(aggMedianPage ? { aggMedianPage } : {}) })) return false;
    this._logIn(oid);
    return true;
  }

  // Series links among galleries just joined, read again or brought back (a folder's check, galleries
  // an earlier version set aside) that a gallery the library has contradicts — a chapter that names
  // another series, an owner that doesn't list its chapter — dropped (db.js _tidySeriesLinks). A link
  // to a gallery the library doesn't have is kept (R15): it may be in a folder not added back yet. `publish`: each one
  // changed is published in due course (S38: a gallery settled, or the galleries a drop's change linked — files.js
  // settleLeft, scan.js folderStands); a check's are read back, nothing of them to publish. One whose change fails (its
  // folder may not be written now: another app's, hidden, being handed over — or anything else) is passed over, the
  // rest go on — it is tidied by its folder's tidy (_tidyFolder), which follows every such reason: a hidden folder shown
  // again, the take-back's and the hand-over's checks, any later check (S39: a tidy fails no stand, no settlement).
  // The judgement is series-plan.js judgeLinks, both apps'. Returns the ids changed.
  _tidyLinks(gids, { publish = false } = {}) {
    const owners = new Set(), changed = [];
    for (const gid of gids) {
      const meta = this._metaGet(gid);
      if (!meta) continue;
      const judged = plans.judgeLinks(String(gid), meta, (id) => this._metaGet(id));
      for (const oid of judged.owners) owners.add(oid);
      const next = plans.linksTidied(meta, judged);
      if (!next) continue;
      try {
        this._tx(() => {
          this._metaPutRaw(next);
          if (!next.parentId) { const stat = this._statGet(gid); if (stat?.parentId) { delete stat.parentId; this._statPut(stat); } }
          this._logIn(gid);
          if (publish) this.files.metaChanged(gid, { grouping: true });
        });
      } catch { continue; }   // refused: passed over
      changed.push(gid);
    }
    for (const oid of owners) this.refreshSeriesAggregate(oid, { silent: true }).catch(() => {});
    return changed;
  }
  // Library folders `roots`' series links tidied, by their check (`also`: the galleries it joined or read again and
  // their series' members, tidied as read back) and when one is shown again (S40): the galleries they keep whose links
  // another gallery contradicts are told in one pass over the records, each parsed once, and only those are tidied
  // (published in due course). Folders whose links all agree cost two statements, and nothing is written.
  _tidyFolder(roots, { also = [] } = {}) {
    const read = new Set(also.map(String)), at = new Set(roots);
    if (read.size) this._tidyLinks([...read]);
    const metas = new Map(this._s('SELECT gid, record FROM meta').all().map(r => [String(r.gid), parse(r.record)]));
    const here = this._s('SELECT gid, path FROM files').all().filter(r => at.has(this.files._split(r.path).root)).map(r => String(r.gid));
    const off = here.filter(gid => !read.has(gid) && metas.has(gid) && plans.linksOff(plans.judgeLinks(gid, metas.get(gid), (id) => metas.get(String(id)))));
    if (off.length) this._tidyLinks(off, { publish: true });
  }

  async seriesResolve(galleryId) {
    const gid = String(galleryId);
    const meta = this._metaGet(gid);
    if (!meta) return null;
    const ownerId = meta.parentId ? String(meta.parentId) : gid;
    const ownerMeta = meta.parentId ? this._metaGet(ownerId) : meta;
    if (!ownerMeta || !Array.isArray(ownerMeta.chapters) || ownerMeta.chapters.length < 2) return null;
    return { ownerId, chapters: ownerMeta.chapters, versions: ownerMeta.versions || [], version: this._marks(ownerId)?.version ?? null, seriesTitle: ownerMeta.seriesTitle || '', currentId: gid };
  }

  async seriesChapters(ownerId) {
    const meta = this._metaGet(String(ownerId));
    // A chapter whose folder is hidden or removed is out of the library meanwhile: not listed.
    const chapters = (Array.isArray(meta?.chapters) ? meta.chapters : []).filter(c => !this.unmounted(String(c?.id)));
    const entities = await this.getGalleriesByIds(chapters.map(c => c.id));
    return chapters.map((c, i) => ({ id: String(c.id), title: c.title || '', ...members.memberFields(c), entity: entities[i] || null }));
  }

  // A series command (series-plan.js) in one transaction: its plan reads what it needs, then its
  // writes, deletions and the totals of every series it touched commit together, or nothing does.
  async seriesCommand(name, ...args) {
    const planOf = { attach: planAttach, remove: planRemove, reorder: planReorder, chapterTitle: planChapterTitle, chapterFields: planChapterFields, versions: planVersions,
      write: planWrite, delete: planDelete, deleteSeries: planDeleteSeries, relink: planRelink }[name];
    if (!planOf) throw new BackendError('invalid', `no series command ${name}`);
    const metas = new Map(), stats = new Map(), children = new Map();
    const s = {
      meta: (id) => metas.get(String(id)),
      stat: (id) => stats.get(String(id)),
      children: (id) => children.get(String(id)),
      need: (ids = [], childrenOf = []) => ({ need: { ids: ids.map(String), childrenOf: childrenOf.map(String) } }),
    };
    const written = new Set(), deleted = [];
    const plan = this._tx(() => {
      let out;
      for (;;) {
        out = planOf(s, ...args);
        if (!out?.need) break;
        const { ids, childrenOf } = out.need;
        const missing = ids.filter(id => !metas.has(id) || !stats.has(id));
        const kids = childrenOf.filter(id => !children.has(id));
        if (!missing.length && !kids.length) throw new BackendError('aborted', `series plan ${name} asked again for what it has`);
        for (const id of missing) { metas.set(id, this._metaGet(id)); stats.set(id, this._statGet(id)); }
        for (const id of kids) children.set(id, this._s('SELECT gid FROM stats WHERE parent_key = ? ORDER BY gid').all(id).map(r => String(r.gid)));
      }
      const gone = new Set(out.deletes.map(String));
      for (const [gid, patch] of out.writes) {
        if (gone.has(gid)) continue;
        if (this._mutateIn(gid, patch, out.opts.get(gid) || {}).written) written.add(gid);
      }
      // A new head takes the series' favorite over (db.js seriesCommand); a gallery deleted takes the
      // person's marks along.
      if (out.favorite) {
        const { from, to } = out.favorite;
        const moved = favoriteMoved(this._marks(from), this._marks(to));
        for (const [gid, next] of [[from, moved.from], [to, moved.to]]) if (next) { this._marksPut(gid, next); written.add(gid); }
      }
      for (const gid of gone) { this._marksPut(gid, null); deleted.push([gid, this._deleteIn(gid)]); }
      for (const oid of new Set(out.totals.map(String))) {
        if (!gone.has(oid) && this._aggregateIn(oid)) written.add(oid);
      }
      // What it changed of several galleries is weighed as one before any of it is written at their places
      // (files.js groupIn, _weighGroup: S32, review 9 B1).
      this.files.groupIn([...written]);
      return out;
    });
    const totalled = new Set(plan.totals.map(String));
    for (const [gid, meta] of deleted) {
      this._afterDelete(gid, meta);
      if (meta?.parentId && !totalled.has(String(meta.parentId))) this.scheduleSeriesAggregate(meta.parentId);
    }
    for (const gid of written) { if (plan.silent) this.scheduleGallerySize(gid); else this.publishFeed(gid); }
    for (const gid of written) this.settle(gid);
    return plan.result;
  }

  async deleteGallery(galleryId) { await this.seriesCommand('delete', String(galleryId)); }

  // ── Temporary galleries (storage/temporary.js) ──
  // A gallery made with `temp` (galleryCreate) has no place: its pages and pictures are staged in the library's own
  // staging (files.js rootFor: in no library folder), and it is out of the library's lists, counts, search, totals and
  // backups until it is kept or it expires. Kept, it is placed where new galleries go as any new gallery is (_placesIn),
  // and its settle moves what is staged into its folder — renamed on the same drive, copied across — nothing fetched or
  // encoded again.

  // Inside a transaction: temporary gallery `gid` kept (its mark cleared), added to the library now (`addedAt`: Most
  // Recent lists it first). Returns whether it was temporary.
  _keepIn(gid) {
    const stat = this._statGet(gid);
    if (!stat?.temp) return false;
    const { temp, ...rest } = stat;
    this._statPut({ ...rest, addedAt: Date.now() });
    this._logIn(gid);
    return true;
  }
  // Temporary gallery `gid` kept: the library's from now on, its files settled into its folder in the background.
  // Resolves whether it was temporary.
  async galleryKeep(galleryId) {
    const gid = String(galleryId);
    if (!this._tx(() => this._keepIn(gid))) return false;
    this.publishFeed(gid);
    this.settle(gid);
    return true;
  }
  _temporaries() {
    return this._s('SELECT gid, record FROM stats WHERE temp = 1 ORDER BY gid').all()
      .map(r => ({ gid: String(r.gid), stat: parse(r.record), marks: this._marks(r.gid) }));
  }
  // The temporary galleries as cards show them, last read first, each with when it expires (`expiresAt`).
  async temporaryList() {
    const entries = this._temporaries().sort((a, b) => temporary.lastRead(b.stat, b.marks) - temporary.lastRead(a.stat, a.marks));
    return entries.map(e => this._entity(e.gid, e.stat, this._metaGet(e.gid)));
  }
  // The bytes they take now.
  async temporarySize() { return Number(this._s('SELECT sum(size) AS n FROM stats WHERE temp = 1').get()?.n || 0); }
  // Every temporary gallery expired now that no reader shows, deleted (_sweepTemporary); every one, cleared.
  async temporarySweep() { return this._sweepTemporary(Date.now()); }
  async temporaryClear() { return this._sweepTemporary(Infinity); }
  // Every temporary gallery expired at `now` that no reader shows (`reading`), deleted as any gallery is — asked again
  // as its deletion begins, in the same step (still temporary, still shown by none). Resolves the ids deleted.
  async _sweepTemporary(now) {
    const due = temporary.dueOf(this._temporaries(), { keepFor: this._kvGet(KEEP_FOR), now, open: new Set(this.reading.keys()) });
    const gone = [];
    for (const gid of due) {
      if (!this._statGet(gid)?.temp || this.reading.has(gid)) continue;
      try { await this.deleteGallery(gid); gone.push(gid); } catch {}
    }
    return gone;
  }
  // How long a temporary gallery is kept after its last read (ms), and that setting changed — for every one at once.
  async temporaryKeepFor() { return temporary.keepForOf(this._kvGet(KEEP_FOR)); }
  async temporarySetKeepFor(ms) {
    if (!(typeof ms === 'number' && Number.isSafeInteger(ms) && ms > 0)) throw new BackendError('invalid', 'how long to keep is a whole number of milliseconds');
    this._kvSet(KEEP_FOR, ms);
    return ms;
  }

  // Everything a gallery has, deleted inside the caller's transaction — refused, with it, while its
  // library folder can't be written to now (files.js deleteIn, which reads what it recorded writing
  // there before its pages go); returns the metadata it had.
  _deleteIn(gid) {
    this._logIn(gid);
    this.files.deleteIn(gid);
    const meta = this._metaGet(gid);
    this._metaDel(gid);
    this._statDel(gid);
    const cover = this._coverGet(gid);
    if (cover) {
      for (const ref of fileRefs(cover)) this._drop(path.join(this.cacheDir, ref));
      this._s('DELETE FROM covers WHERE gid = ?').run(gid);
    }
    for (const row of this._pageRows(gid)) this._pageDrop(row, { whole: true });
    return meta;
  }

  _afterDelete(gid, meta) {
    this._push('control', { type: 'GALLERY_DELETED', galleryId: gid, sourceId: meta?.sourceId || null });
    this.publishFeed(gid);
  }

  // ── Pages ──
  // `pictures`: original ('blob'), 'translated', 'studyBg', balloon 'texts'. Omitted
  // pictures are marked true. Without a selection all stored pictures are sent.
  async pageGet(galleryId, pageNum, _key, pictures, picture, decoderField) {
    const row = this._pageRow(galleryId, pageNum);
    return row ? this._readRecord(row, pictures, picture, decoderField) : null;
  }
  async _readRecord(row, pictures, picture, decoderField) {
    let record = parse(row.record);
    // A decoder already has the study list. It still selects the picture from
    // this revision, including the fallback when a translation just changed.
    // Keep the presence of each balloon image in its original slot. Skip the
    // second traversal and transmission of lettering, geometry and pipeline data.
    if (Array.isArray(pictures) && pictures.length === 1 && pictures[0] === decoderField &&
        ['blob', 'translated', 'studyBg'].includes(decoderField)) {
      const { blob, dataUrl, translated, studyBg, bubbles } = record;
      record = { blob, dataUrl, translated, studyBg };
      if (Array.isArray(bubbles)) record.bubbles = bubbles.map(b => b?.text ? { text: true } : null);
    }
    const rec = await this._internalize(record, row.gid, parse(row.orig), row.n, { pictures, picture });
    return { ...rec, pageNum: row.n };
  }

  async pageHas(galleryId, pageNum) { return !!this._pageRow(galleryId, pageNum); }

  async pageList(galleryId) {
    return this._s('SELECT n, key FROM pages WHERE gid = ? ORDER BY n').all(String(galleryId))
      .map(r => ({ pageNum: r.n, url: r.key }));
  }

  // Each page's pixel size, { [pageNum]: { w, h } }, as measured from its header when it was stored (db.js's).
  async pageDimensions(galleryId) {
    return Object.fromEntries(this._s('SELECT n, w, h FROM pages WHERE gid = ? AND w > 0 AND h > 0').all(String(galleryId))
      .map(r => [r.n, { w: r.w, h: r.h }]));
  }

  // ── Page thumbnails (db.js's; app/js/page-thumb-store.js) ──
  // Page `key`'s stored thumbnail, or null when it has none of the picture it shows now.
  async pageThumbGet(galleryId, pageNum, key) {
    const gid = String(galleryId);
    const row = typeof key === 'string' ? this._pageRowByKey(key) : null;
    if (!row || row.gid !== gid || row.n !== Number(pageNum)) return null;
    const t = this._s('SELECT made_from, file, type FROM page_thumbs WHERE gid = ? AND key = ?').get(gid, key);
    if (!t || t.made_from !== origSizeOf(row)) return null;
    return this._readThumb(t.file, t.type);
  }

  // The keys of a gallery's pages that have a thumbnail stored (db.js pageThumbKeys).
  async pageThumbKeys(galleryId) {
    return this._s('SELECT key FROM page_thumbs WHERE gid = ?').all(String(galleryId)).map(r => r.key);
  }

  // Thumbnails stored, in one transaction: each item { gid, n, key, blob, from, since } page `key`'s thumbnail, made
  // from an original of `from` bytes read from `since` on (a time; when given), only while the page is still that
  // picture: the same size, stored no later than `since` (db.js pageThumbsPut). A page given another picture once it
  // has one drops its row, and with it its thumbnail (page_thumbs' triggers). Each file is counted on the write meter
  // (writes.js 'pageThumbnails') as it is written, kept or not; their size is worked into their galleries' a moment
  // at once (announced as a change of that size alone). Resolves whether each was stored.
  async pageThumbsPut(items) {
    const list = (Array.isArray(items) ? items : []).map(it => ({ ...it, gid: String(it?.gid) }));
    const still = (row, it) => origSizeOf(row) === it.from && !(Number.isFinite(it.since) && parse(row.record)?.cachedAt > it.since);
    const its = (it) => { const row = this._pageRowByKey(it.key); return !!row && row.gid === it.gid && still(row, it); };
    const written = [];
    for (const [k, it] of list.entries()) {
      if (typeof it.key !== 'string' || !(it.blob instanceof Blob) || !Number.isFinite(it.from)) continue;
      const row = this._pageRowByKey(it.key);
      if (!row || row.gid !== it.gid || row.n !== Number(it.n) || !still(row, it)) continue;
      const file = `${it.gid}-${row.n}-${crypto.randomBytes(5).toString('hex')}.${extOf(it.blob.type)}`;
      written.push({ k, it, file, size: (await this._writeThumb(file, it.blob)).length });
    }
    const stored = list.map(() => false);
    if (!written.length) return stored;
    this._tx(() => {
      for (const { k, it, file, size } of written) {
        if (!its(it)) continue;
        const old = this._s('SELECT file FROM page_thumbs WHERE gid = ? AND key = ?').get(it.gid, it.key);
        if (old) this._drop(path.join(this.thumbsDir, old.file));
        this._s(`INSERT INTO page_thumbs (gid, key, made_from, file, type, size) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(gid, key) DO UPDATE SET made_from = excluded.made_from, file = excluded.file, type = excluded.type, size = excluded.size`)
          .run(it.gid, it.key, it.from, file, it.blob.type || '', size);
        stored[k] = true;
      }
    }, written.map(w => path.join(this.thumbsDir, w.file)));
    for (const w of written) if (!stored[w.k]) await this._dropThumbFile(w.file);
    for (const gid of new Set(written.filter(w => stored[w.k]).map(w => w.it.gid))) {
      if (await this.refreshGallerySize(gid).catch(() => false)) this.publishFeed(gid);
    }
    return stored;
  }

  // Every stored page thumbnail: { count, bytes }.
  async pageThumbsTotal() {
    const r = this._s('SELECT count(*) AS c, coalesce(sum(size), 0) AS b FROM page_thumbs').get();
    return { count: Number(r.c) || 0, bytes: Number(r.b) || 0 };
  }

  // Every stored page thumbnail deleted, with every gallery's (and series') thumbnail size: they are made again as
  // galleries are opened. Resolves { count, bytes } let go.
  async pageThumbsClear() {
    const gone = await this.pageThumbsTotal();
    this._tx(() => {
      for (const { file } of this._s('SELECT file FROM page_thumbs').all()) this._drop(path.join(this.thumbsDir, file));
      this._s('DELETE FROM page_thumbs').run();
      for (const r of this._s(`SELECT record FROM stats WHERE json_extract(record, '$.thumbSize') IS NOT NULL OR json_extract(record, '$.aggThumb') IS NOT NULL`).all()) {
        const { thumbSize, aggThumb, ...rest } = parse(r.record);
        this._statPut(rest);
      }
      this._logIn('*');
    });
    await this._clearThumbs({ recorded: true });
    this.publishFeed('*');
    return gone;
  }
  // The thumbnail folder's files no row records (a write cut short), or with `recorded` false every one.
  async _clearThumbs({ recorded = false } = {}) {
    const kept = recorded ? new Set(this._s('SELECT file FROM page_thumbs').all().map(r => r.file)) : new Set();
    for (const name of await this._thumbFiles()) if (!kept.has(name)) await this._dropThumbFile(name);
  }
  // The thumbnail folder's files (in the data folder, never a library folder's): written (its bytes on the write
  // meter as they are written, resolving how many), read, listed and deleted.
  async _writeThumb(file, blob) {
    await this._mkdir(this.thumbsDir);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await fsp.writeFile(path.join(this.thumbsDir, file), bytes);
    this.writes.add('pageThumbnails', bytes.length);
    return bytes;
  }
  async _readThumb(file, type) {
    try { return new Blob([await fsp.readFile(path.join(this.thumbsDir, file))], { type }); } catch { return null; }
  }
  _thumbFiles() { return fsp.readdir(this.thumbsDir).catch(() => []); }
  _dropThumbFile(file) { return fsp.rm(path.join(this.thumbsDir, file), { force: true }).catch(() => {}); }

  // Each page's source token, { [pageNum]: token } (db.js pageSources).
  async pageSources(galleryId) {
    return Object.fromEntries(this._s('SELECT n, orig, record FROM pages WHERE gid = ?').all(String(galleryId)).map(r => [r.n, sourceToken(parse(r.orig), parse(r.record))]));
  }

  async getGalleryImageRecords(galleryId) {
    return Promise.all(this._pageRows(galleryId).map(r => this._readRecord(r)));
  }

  // A page's image: its original, or with `variant` 'translated' its translated image when it is
  // stored as one (a translation kept as its study layers is composed by the window, which can draw).
  async getPageBlob(galleryId, pageNum, variant) {
    const row = this._pageRow(galleryId, pageNum);
    if (!row) return null;
    const rec = parse(row.record);
    if (variant === 'translated' && rec.translated != null) {
      if (typeof rec.translated === 'string') return imageToBlob(rec.translated);
      if (isRef(rec.translated)) return this._readFile(row.gid, rec.translated);
    }
    if (typeof rec.dataUrl === 'string' && !rec.blob) return imageToBlob(rec.dataUrl);
    return this._readOrig(row.gid, row.n, parse(row.orig));
  }

  // Page `n` of a gallery, under `key` (which must carry that number) or `local://<gid>/<n>.<type>`.
  // `existing`: only into a gallery the library has (its stat record), refused 'not-found' otherwise, in the same
  // transaction: a page late for a gallery deleted meanwhile never makes it again.
  async pagePut(galleryId, pageNum, image, { key, mediaId, meta, existing = false } = {}) {
    const gid = String(galleryId);
    const life = this.files.life(gid);
    const n = pageNum == null && key != null ? keyPage(key) : Number(pageNum);
    if (!Number.isSafeInteger(n) || n < 1) throw new BackendError('invalid', `not a page number: ${pageNum ?? key}`);
    const blob = await imageToBlob(image);
    if (!blob) throw new BackendError('invalid', 'no image');
    const url = key ?? `local://${gid}/${n}.${EXT_OF_TYPE[blob.type] || 'jpg'}`;
    if (keyPage(url) !== n) throw new BackendError('invalid', `key ${url} is not page ${n}`);
    await this._dbPut(url, blob, mediaId ?? gid, gid, { ...(meta ? { meta } : {}), life, ...(existing ? { existing: true } : {}) });
    return n;
  }

  // Store one page and keep its gallery's stat record and cover in step, in one transaction, the
  // metadata given with it too (db.js dbPut). A key another gallery holds moves to this one.
  async _dbPut(url, blob, mediaId, galleryId, opts = {}) {
    const gid = String(galleryId || mediaId);
    const meta = opts.meta ? canonicalMeta({ ...opts.meta, galleryId: gid }) : null;
    const n = keyPage(url);
    // The gallery it is for (files.js life): a page put as its gallery is deleted goes to none made again since (S34).
    const life = opts.life ?? this.files.life(gid);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const size = bytes.length, type = blob.type || '';
    const dims = measure(bytes);
    const orig = await this._stage(gid, n, bytes, type);
    let coverChanged = false, aggParent = null, aggSelf = null, movedFrom = null, aggMovedParent = null;
    this._tx(() => {
      const cachedAt = Date.now();   // as it is stored: no read comes between (pageThumbsPut's `since`)
      if (!this.files.still(life)) throw new BackendError(opts.existing ? 'not-found' : 'aborted', `gallery ${gid} was deleted while its page ${n} was stored`);
      if (opts.existing && !this._statGet(gid)) throw new BackendError('not-found', `gallery ${gid} is not in the library`);
      if (meta) this._metaPutRaw(meta);
      const prev = this._pageRowByKey(url);
      const sameGallery = !!prev && prev.gid === gid;
      const atN = this._pageRow(gid, n);
      // The page this one replaces: the same key, or (stored under another key) the same number.
      const replaced = [prev, atN && atN.key !== url ? atN : null].filter(Boolean);
      for (const row of replaced) this._pageDrop(row);
      this._pagePutRow({ gid, n, key: url, w: dims?.w ?? 0, h: dims?.h ?? 0, orig,
        record: { url, blob: { $orig: 1, size, type }, mediaId: String(mediaId), galleryId: gid, cachedAt, size } });
      this._logIn(gid);
      if (prev && !sameGallery) {
        this._logIn(prev.gid);
        movedFrom = prev.gid;
        const old = this._statGet(prev.gid);
        if (old) {
          if (old.parentId) aggMovedParent = old.parentId;
          this._statPut({ ...old, count: this._pageCount(prev.gid), size: Math.max(0, (Number(old.size) || 0) - sizeOf(prev)) });
        }
      }
      const cur = this._statGet(gid);
      if (cur) {
        if (cur.parentId) aggParent = cur.parentId;
        if (cur.chapterCount != null) aggSelf = gid;
        const replacedHere = replaced.filter(r => r.gid === gid).reduce((sum, r) => sum + sizeOf(r), 0);
        const entry = { ...cur, count: this._pageCount(gid), size: (Number(cur.size) || 0) - replacedHere + size,
          latestAt: Math.max(cur.latestAt || 0, cachedAt) };
        if (entry.addedAt == null) entry.addedAt = Number(gid) || entry.latestAt;
        if (meta?.uploadDate != null) entry.uploadDate = Number(meta.uploadDate) || 0;
        if (n <= (cur.coverPage ?? 9999)) {
          entry.coverPage = n;
          this._coverPatchIn(gid, { cover: { $page: n, size, type } });
          coverChanged = true;
        }
        this._statPut(entry);
      } else {
        const m = this._metaGet(gid);
        if (n < 9999) { this._coverPatchIn(gid, { cover: { $page: n, size, type } }); coverChanged = true; }
        this._statPut({ galleryId: gid, count: this._pageCount(gid), size, latestAt: cachedAt,
          addedAt: Number(gid) || cachedAt, coverPage: n, uploadDate: Number(m?.uploadDate) || 0 });
      }
    }, [this._staged(orig.file)]);
    this.files.pageStored(gid);
    if (coverChanged) this._push('control', { type: 'COVER_INVALIDATED', galleryId: gid });
    if (aggParent) this.scheduleSeriesAggregate(aggParent);
    if (aggSelf) this.scheduleSeriesAggregate(aggSelf);
    if (movedFrom) {
      if (aggMovedParent) this.scheduleSeriesAggregate(aggMovedParent);
      this.publishFeed(movedFrom);
    }
    this.publishFeed(gid);
  }

  // Delete the pages whose keys aren't in `keepUrls` (the tidy-up after an overwrite), then recount.
  async deleteStaleGalleryImages(galleryId, keepUrls) {
    const gid = String(galleryId);
    const keep = new Set(keepUrls || []);
    const removed = this._tx(() => {
      let count = 0;
      for (const row of this._pageRows(gid)) {
        if (keep.has(row.key)) continue;
        this._pageDrop(row);
        count++;
        this._logIn(gid);
      }
      return count;
    });
    if (removed) await this.rebuildGalleryEntry(gid, { silent: true });
    return removed;
  }

  // ── Page-derived data ──
  // A page record changed by `change(rec, stored, row)` (true when it changed it), with `value`'s Blobs
  // written to the gallery's folder first — once `ready(row)` (its row as it is) says to write at all.
  // Resolves whether the page was there and changed.
  // The page's gallery is the one it began for (files.js life): one deleted meanwhile takes nothing, nor does a
  // gallery made again under its id since — and its folder is deleted only once what was written for it is gone
  // again (files.js ownWrite).
  async _derive(at, value, change, { size = true, ready = () => true } = {}) {
    const found = this._pageAt(at);
    if (!found || !ready(found)) return false;
    const life = this.files.life(found.gid);
    return this.files.ownWrite(found.gid, (async () => {
      const made = await this._externalize(value, found.gid, `p${found.n}`, { own: true, life, place: (keys, blob) => pageFileFor(keys, found.n, blob.type) })
        .catch((e) => { if (this.files.still(life)) throw e; return null; });   // its gallery deleted meanwhile: nothing changed
      if (!made) return false;
      const { value: stored, fresh, moves } = made;
      let changed = false;
      this._tx(() => {
        const row = this._pageAt(at);
        if (!row || row.gid !== found.gid || row.n !== found.n || !this.files.still(life)) return;   // gone, or moved meanwhile
        const rec = this._rowRecord(row);
        if (change(rec, stored, row) === false) return;
        this._pageRewrite(row, rec);
        this._logIn(row.gid);
        this._commitOwn(moves);
        changed = row.gid;
      }, fresh);
      if (!changed) { await Promise.all(fresh.map(file => disk.rm(file, { force: true }).catch(() => {}))); return false; }
      if (size) this.scheduleGallerySize(changed);
      return true;
    })());
  }

  // `source`: the page's source token the translation was made from (pageSources); one the page no
  // longer shows is refused (db.js putTranslatedPage). Resolves { stale }: whether it was refused so.
  async putTranslatedPage(at, image, pipeline, own, source) {
    let stale = false;
    const shows = (row) => {
      if (madeFromPage(source, sourceToken(parse(row.orig), parse(row.record)))) return true;
      stale = true;
      return false;
    };
    await this._derive(at, { image, pipeline }, (rec, { image: img, pipeline: pipe }, row) => {
      if (!shows(row)) return false;
      delete rec.studyBg;
      delete rec.studyPage;
      delete rec.bubbles;
      for (const key of RETIRED_FIELDS) delete rec[key];
      if (img) { rec.translated = img; delete rec.translatedLayers; }
      else { delete rec.translated; rec.translatedLayers = true; }
      if (pipe) rec.pipeline = pipe;
      else delete rec.pipeline;
      if (own) rec.own = own;
      else if (own !== undefined) delete rec.own;
    }, { ready: shows });
    return { stale };
  }

  async putPageData(at, data) {
    const restorable = {};
    for (const key of RESTORABLE) if (data?.[key] !== undefined) restorable[key] = data[key];
    await this._derive(at, restorable, (rec, values) => { Object.assign(rec, values); });
  }

  async setPagesOwn(pages, own) {
    for (const at of pages) {
      await this._derive(at, null, (rec) => { if (own) rec.own = own; else delete rec.own; });
    }
  }

  async putTranslatedImage(at, translatedSrc) {
    await this._derive(at, { image: translatedSrc }, (rec, { image }) => { rec.translated = image; });
  }

  async putPageStudy(at, study, job = null) {
    await this._derive(at, { bg: study?.bg || null, bubbles: study?.bubbles, page: study?.page || null }, (rec, s) => {
      if (!(job == null || rec.pipeline?.job === job)) return false;
      rec.studyBg = s.bg || null;
      rec.bubbles = s.bubbles;
      rec.studyPage = s.page || null;
    });
  }

  async clearGalleryTranslations(galleryId, { keepSnapshots = false } = {}) {
    const gid = String(galleryId);
    const cleared = this._tx(() => {
      let count = 0;
      for (const row of this._pageRows(gid)) {
        const v = this._rowRecord(row);
        if (!(v.translated !== undefined || v.translatedLayers || v.bubbles !== undefined || (!keepSnapshots && v.pipeline))) continue;
        const had = v.translated !== undefined || !!v.translatedLayers;
        if (!keepSnapshots) delete v.pipeline;
        delete v.translated;
        delete v.translatedLayers;
        delete v.bubbles;
        delete v.studyBg;
        delete v.studyPage;
        for (const key of RETIRED_FIELDS) delete v[key];
        this._pageRewrite(row, v);
        this._logIn(gid);
        if (had) count++;
      }
      return count;
    });
    this.scheduleGallerySize(gid);
    return cleared;
  }

  // db.js's: no file is read, nor any picture sent (`bg` and a balloon's `text` say only that the page
  // has one): a gallery's every picture, read and sent for this, held a reader's first page for seconds.
  async listGalleryStudyRecords(galleryId) {
    return this._pageRows(galleryId).map(r => parse(r.record)).filter(v => Array.isArray(v.bubbles) && v.bubbles.length)
      .map(v => ({ url: v.url, bg: v.studyBg != null || null, bubbles: v.bubbles.map(b => (b?.text != null ? { ...b, text: true } : b)),
        page: v.studyPage || null, job: v.pipeline?.job || null, translated: v.translated != null }));
  }

  // ── Covers ──
  // Merge `patch` into a gallery's cover record inside the caller's transaction: a replaced image
  // drops that role's thumbnails and gets a new revision (db.js putCoverPatch); its folder publishes it
  // in due course — not with `mark` false (rebuildGalleryEntry's: what its folder was just read as).
  _coverPatchIn(galleryId, patch, { mark = true } = {}) {
    const gid = String(galleryId);
    const current = this._coverGet(gid) || {};
    const coverThumbs = { ...(current.coverThumbs || {}) };
    const coverRevisions = { ...(current.coverRevisions || {}) };
    for (const [role, field] of [['gallery', 'cover'], ['series', 'seriesCover']]) {
      if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
      delete coverThumbs[role];
      coverRevisions[role] = crypto.randomUUID();
    }
    const next = { ...current, galleryId: gid, ...patch, coverRevisions };
    if (Object.keys(coverThumbs).length) next.coverThumbs = coverThumbs;
    else delete next.coverThumbs;
    const kept = fileRefs(next), keptOwn = ownRefs(next);
    for (const ref of fileRefs(current)) if (!kept.has(ref)) this._drop(path.join(this.cacheDir, ref));
    for (const [rel, ref] of ownRefs(current, new Map())) if (!keptOwn.has(rel)) this._dropOwn(gid, rel, ref);
    this._coverPut(next);
    this._logIn(gid);
    if (mark) this.files.describeLater(gid);
  }

  _coverDeleteIn(galleryId, role) {
    const gid = String(galleryId);
    const rec = this._coverGet(gid);
    if (!rec) return;
    this._logIn(gid);
    const before = fileRefs(rec), beforeOwn = ownRefs(rec, new Map());
    const coverRole = role === 'series' ? 'series' : 'gallery';
    if (coverRole === 'series') delete rec.seriesCover;
    else delete rec.cover;
    if (rec.coverThumbs) {
      delete rec.coverThumbs[coverRole];
      if (!Object.keys(rec.coverThumbs).length) delete rec.coverThumbs;
    }
    if (rec.coverRevisions) {
      delete rec.coverRevisions[coverRole];
      if (!Object.keys(rec.coverRevisions).length) delete rec.coverRevisions;
    }
    const keep = rec.cover || rec.seriesCover;
    const after = keep ? fileRefs(rec) : new Set(), afterOwn = keep ? ownRefs(rec) : new Set();
    for (const ref of before) if (!after.has(ref)) this._drop(path.join(this.cacheDir, ref));
    for (const [rel, ref] of beforeOwn) if (!afterOwn.has(rel)) this._dropOwn(gid, rel, ref);
    if (keep) this._coverPut(rec);
    else this._s('DELETE FROM covers WHERE gid = ?').run(gid);
    this.files.describeLater(gid);
  }

  async coverGet(galleryId, opts = {}) {
    const gid = String(galleryId);
    const { source } = selectCover(this._coverGet(gid), opts);
    return source ? this._internalize(source, gid) : null;
  }

  // The selected cover and any thumbnail stored for `maxW`. The cover's own bytes travel only when
  // there is no such thumbnail yet (they are what one is made from); otherwise `source` is `true`.
  async coverThumbnailGet(galleryId, maxW, opts = {}) {
    const gid = String(galleryId);
    const widthKey = coverWidthKey(maxW);
    const rec = this._coverGet(gid);
    const selected = selectCover(rec, opts);
    const thumb = widthKey ? (rec?.coverThumbs?.[selected.role]?.[widthKey] || null) : null;
    const thumbnail = thumb ? await this._internalize(thumb, gid) : null;
    const source = !selected.source ? null : (thumbnail ? true : await this._internalize(selected.source, gid));
    return { role: selected.role, source, thumbnail, revision: rec?.coverRevisions?.[selected.role], hasSeriesCover: !!rec?.seriesCover };
  }

  async coverPreviewGet(galleryId) {
    const gid = String(galleryId);
    const rec = this._coverGet(gid);
    const thumbs = rec?.coverThumbs?.gallery || {};
    const width = Object.keys(thumbs).filter(w => thumbs[w]).sort((a, b) => a - b)[0];
    return this._internalize((width && thumbs[width]) || rec?.cover || null, gid);
  }

  async coverThumbnailPut(galleryId, role, maxW, thumbnail, revision) {
    const gid = String(galleryId);
    const widthKey = coverWidthKey(maxW);
    const blob = await imageToBlob(thumbnail);
    if (!widthKey || !blob || (role !== 'gallery' && role !== 'series')) return false;
    const { value: ref, fresh } = await this._externalize(blob, gid, `thumb-${role}-${widthKey}`);
    const stored = this._tx(() => {
      const rec = this._coverGet(gid);
      const sourceField = role === 'series' ? 'seriesCover' : 'cover';
      if (!rec?.[sourceField] || rec.coverRevisions?.[role] !== revision) return false;
      const old = rec.coverThumbs?.[role]?.[widthKey];
      if (old) for (const r of fileRefs(old)) this._drop(path.join(this.cacheDir, r));
      const roleThumbs = { ...(rec.coverThumbs?.[role] || {}), [widthKey]: ref };
      this._coverPut({ ...rec, coverThumbs: { ...(rec.coverThumbs || {}), [role]: roleThumbs } });
      return true;
    }, fresh);
    if (!stored) for (const file of fresh) disk.rm(file, { force: true }).catch(() => {});
    return stored;
  }

  async coverPut(galleryId, cover, opts = {}) {
    const gid = String(galleryId);
    const role = opts === 'series' ? 'series' : opts.role;
    const silent = opts !== 'series' && !!opts.silent;
    const blob = await imageToBlob(cover);
    if (!blob) throw new BackendError('invalid', 'no cover image');
    const { ref, fresh, moves } = await this._coverRef(gid, blob, role === 'series' ? 'series' : 'gallery');
    this._tx(() => {
      this._coverPatchIn(gid, role === 'series' ? { seriesCover: ref } : { cover: ref });
      this._commitOwn(moves);
    }, fresh);
    if (!silent) {
      this._push('control', { type: 'COVER_INVALIDATED', galleryId: gid });
      this.publishFeed(gid);
    }
    this.settle(gid);
  }

  // ── Source icons ──
  async sourceIconGet(source) { return parse(this._s('SELECT record FROM icons WHERE source = ?').get(String(source || ''))?.record); }
  async sourceIconsAll() { return this._s('SELECT record FROM icons ORDER BY source').all().map(r => parse(r.record)); }
  async sourceIconPut(source, patch) {
    const key = String(source || '');
    if (!key) return;
    this._tx(() => {
      const cur = parse(this._s('SELECT record FROM icons WHERE source = ?').get(key)?.record) || {};
      this._s('INSERT INTO icons (source, record) VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET record = excluded.record')
        .run(key, JSON.stringify({ ...cur, source: key, ...patch }));
    });
  }

  // ── Transfer: a gallery's records exactly as stored ──
  async transferIds() {
    const ids = new Set();
    for (const sql of ['SELECT gid FROM meta ORDER BY gid', 'SELECT gid FROM stats ORDER BY gid', 'SELECT gid FROM covers ORDER BY gid',
      'SELECT DISTINCT gid FROM pages ORDER BY gid']) {
      for (const r of this._s(sql).all()) ids.add(String(r.gid));
    }
    return [...ids];
  }

  // { meta, stat, pages, cover } for one gallery, pictures as Blobs. With `pages: false`, only its
  // metadata and stat record (nothing read from disk). With `lazy` (a backup made here, backup.js),
  // its pictures kept as files are read only as each is used (_lazyRef).
  async transferRead(galleryId, { pages = true, lazy = false } = {}) {
    const gid = String(galleryId);
    const personal = this._marks(gid);
    if (!pages) return { meta: this._metaGet(gid), stat: this._statGet(gid), pages: [], cover: null, personal };
    const cover = this._coverGet(gid);
    if (lazy) {
      const rows = this._pageRows(gid);
      const records = new Array(rows.length);
      await mapLimit(rows.map((row, i) => [row, i]), 8, async ([row, i]) => {
        records[i] = { ...await this._internalize(parse(row.record), row.gid, parse(row.orig), row.n, { lazy: true }), pageNum: row.n };
      });
      return { meta: this._metaGet(gid), stat: this._statGet(gid), pages: records,
        cover: cover ? await this._internalize(cover, gid, null, null, { lazy: true }) : null, personal };
    }
    return {
      meta: this._metaGet(gid),
      stat: this._statGet(gid),
      pages: await this.getGalleryImageRecords(gid),
      cover: cover ? await this._internalize(cover, gid) : null,
      personal,
    };
  }

  // Write one gallery's records as given (a restore, a library moving in): all of it in one
  // transaction, or nothing; sizes are brought up to date after. Refused: a page with no page number
  // or no picture, and a page whose key another gallery's page is stored under (`conflict`: it would
  // be taken from that gallery). Its files are written several at a time; a gallery with no pages
  // yet has its pages written straight into its folder, where they stay — nothing staged to move
  // later. It resolves once its own pictures (translations, study layers, masks, a cover of its own)
  // are in place: { pages } stored.
  // A gallery too big for one message comes in parts (`transfer`: { id, first, last }): each part's
  // files are written as it arrives and the gallery is recorded with the last one; the files of a
  // transfer that never finishes go (transferAbort — server.js calls it when its connection closes),
  // and a part still being written then records nothing. The person's marks (`personal`, with the
  // first part) replace the gallery's; a bundle without them (an earlier version's backup) has the
  // favorite its metadata kept taken in (_importMarks).
  async transferWrite({ galleryId = null, meta = null, stat = null, pages = [], cover = null, personal = undefined } = {}, { silent = false, transfer = null } = {}) {
    const gid = String(galleryId ?? meta?.galleryId ?? stat?.galleryId ?? pages[0]?.galleryId ?? '');
    if (!gid) throw new BackendError('invalid', 'a gallery to restore names no gallery');
    const id = transfer?.id != null ? String(transfer.id) : null;
    let state = id ? this._transfers.get(id) : null;
    if (state && state.gid !== gid) throw new BackendError('invalid', 'a transfer\'s parts name different galleries');
    // A later part of a transfer given up meanwhile (its first parts' files gone) can't be recorded.
    if (id && !state && transfer.first === false) throw new BackendError('aborted', 'the rest of this gallery was given up');
    // Every page checked before anything is written or a folder claimed for it.
    const numbers = new Set(state?.numbers);
    try {
      for (const rec of pages || []) {
        const n = keyPage(rec?.url);
        if (n == null) throw new BackendError('invalid', 'a page to restore has no page number');
        if (!(rec.blob instanceof Blob) && typeof rec.dataUrl !== 'string') throw new BackendError('invalid', `page ${n} to restore has no picture`);
        if (numbers.has(n)) throw new BackendError('invalid', `page ${n} given twice`);
        numbers.add(n);
        const owner = this._pageRowByKey(String(rec.url));
        if (owner && owner.gid !== gid) throw new BackendError('conflict', `page ${n} is stored for gallery ${owner.gid}`);
      }
    } catch (e) {
      if (id && state) await this.transferAbort(id);
      throw e;
    }
    if (!state) {
      state = { gid, meta, stat, personal, fresh: [], moves: [], staged: [], numbers, coverPatch: {}, first: null, dir: null, timer: null,
        writing: 0, aborted: false };
      // A gallery with no pages yet, kept (or to be kept) as a folder that may be written to now, has
      // its pages written there.
      const row = this.files._row(gid);
      if (!this._pageCount(gid) && (!row || row.format === 'folder') && this.folders.writable(this.files.rootFor(gid))) {
        state.claimed = !row;
        state.dir = await this.files.home(gid, meta);
      }
      if (id) this._transfers.set(id, state);
    }
    state.numbers = numbers;
    if (id) {
      clearTimeout(state.timer);
      state.timer = this._later(10 * 60_000, () => { this.transferAbort(id).catch(() => {}); });
    }
    state.writing++;
    try {
      if (state.dir) await this._mkdir(path.join(state.dir, 'images'));
      await mapLimit(pages || [], 6, (rec) => this._transferPage(gid, rec, state));
      for (const [field, role] of [['cover', 'gallery'], ['seriesCover', 'series']]) {
        const blob = cover?.[field] ? await imageToBlob(cover[field]) : null;
        if (!blob) continue;
        const made = await this._coverRef(gid, blob, role, { first: state.first ?? undefined, meta: state.meta });
        state.fresh.push(...made.fresh);
        state.moves.push(...made.moves);
        state.coverPatch[field] = made.ref;
      }
      if (state.aborted) throw new BackendError('aborted', 'this gallery was given up while it was written');
      if (id && !transfer.last) return { pages: 0, pending: true };
      const { staged, moves, coverPatch } = state;
      this._tx(() => {
        this._logIn(gid);
        if (state.meta) this._metaPutRaw(canonicalMeta({ ...state.meta, galleryId: gid }));
        if (state.personal !== undefined) this._marksPut(gid, marksOf(state.personal));
        else this._importMarks(gid, state.meta);
        // (A bundle's temporary mark dropped: a gallery restored is the library's.)
        if (state.stat) { const { temp, ...stat } = state.stat; this._statPut({ ...stat, galleryId: gid, uploadDate: uploadDateSeconds(stat.uploadDate ?? (Number(state.meta?.uploadDate) || 0)) }); }
        for (const p of staged) {
          const prev = this._pageRowByKey(p.key);
          if (prev && prev.gid !== gid) throw new BackendError('conflict', `page ${p.n} is stored for gallery ${prev.gid}`);
          if (prev) this._pageDrop(prev);
          const atN = this._pageRow(gid, p.n);
          if (atN) this._pageDrop(atN);
          this._pagePutRow({ gid, n: p.n, key: p.key, w: p.dims?.w ?? 0, h: p.dims?.h ?? 0, orig: p.orig, record: p.record });
        }
        if (Object.keys(coverPatch).length) this._coverPatchIn(gid, coverPatch);
        // After the replaced pages' pictures went: staged ones are recorded to settle in with the
        // gallery.
        this._commitOwn(moves);
      }, state.fresh);
    } catch (e) {
      if (id) { this._transfers.delete(id); clearTimeout(state.timer); }
      await this._transferDiscard(state);
      throw e;
    } finally {
      state.writing--;
    }
    if (id) { this._transfers.delete(id); clearTimeout(state.timer); }
    if (state.staged.length) this.files.pageStored(gid);
    if (!silent) this.publishFeed(gid);
    else this.scheduleGallerySize(gid);
    return { pages: state.staged.length };
  }

  // One page of a transfer written: its original (into its gallery's folder, or staged) and the
  // pictures made from it (_externalize), noted in `state` for the transaction recording them.
  async _transferPage(gid, rec, state) {
    const n = keyPage(rec.url);
    const { blob, dataUrl, pageNum, ...rest } = rec;
    for (const key of RETIRED_FIELDS) delete rest[key];   // an earlier format's leftovers have no place in a folder
    const original = await imageToBlob(blob ?? dataUrl);
    if (!original) throw new BackendError('invalid', `page ${n}'s picture can't be read`);
    const bytes = new Uint8Array(await original.arrayBuffer());
    const type = original.type || '';
    let orig;
    if (state.dir) {
      const made = await writeNewIn(state.dir, `images/${String(n).padStart(4, '0')}`, originalExt(type, rec.url), bytes);
      state.fresh.push(path.join(state.dir, ...made.name.split('/')));
      this.writes.add('pages', bytes.length);
      orig = { at: 'p', entry: made.name, size: made.size, type, mtime: made.mtime };
    } else {
      orig = await this._stage(gid, n, bytes, type);
      state.fresh.push(this._staged(orig.file));
    }
    const own = await this._externalize(rest, gid, `p${n}`, { own: true, meta: state.meta, place: (keys, b) => pageFileFor(keys, n, b.type) });
    state.fresh.push(...own.fresh);
    state.moves.push(...own.moves);
    if (!state.first || n < state.first.n) state.first = { n, blob: new Blob([bytes]) };
    state.staged.push({ n, key: String(rec.url), dims: measure(bytes), orig,
      record: { ...own.value, galleryId: gid, blob: { $orig: 1, size: bytes.length, type } } });
  }

  // The files a transfer's parts wrote, deleted: it won't finish (its connection went, or it was
  // left unfinished too long).
  async transferAbort(id) {
    const state = this._transfers.get(String(id));
    if (!state) return;
    this._transfers.delete(String(id));
    clearTimeout(state.timer);
    state.aborted = true;
    // A part being written finishes its files, sees it was given up, and deletes them all itself.
    if (state.writing) return;
    await this._transferDiscard(state);
  }

  // What a transfer that came to nothing wrote, deleted — and the folder it claimed for a gallery
  // that has nothing recorded, let go again.
  async _transferDiscard(state) {
    await Promise.all(state.fresh.map(file => disk.rm(file, { force: true }).catch(() => {})));
    const gid = state.gid;
    if (!state.claimed || this._metaGet(gid) || this._statGet(gid) || this._pageCount(gid)) return;
    try { this._tx(() => this.files.deleteIn(gid, { refuse: false })); } catch {}
  }

  // ── Maintenance ──
  // What library-check.js checks (db.js integritySnapshot). An image's id is its cache file, or
  // `orig:<gid>/<n>` for an original page that can be read.
  async integritySnapshot() {
    const title = (m) => { const t = normalizeTitle(m); return String(t.english || t.pretty || t.japanese || '').slice(0, 80); };
    const out = { metas: [], galleries: [], pages: [], covers: [], images: [], thumbs: [], exportSizes: {}, pagesWithoutGallery: 0 };
    const metaById = new Map(), coverById = new Map(), pagesBy = new Map();
    const origIds = [];
    // A gallery out of the library (its folder hidden or removed, maybe away), or one whose files are
    // missing (a linked gallery's source renamed or moved: D5 — every check looks for them), has its
    // files taken as they were: they aren't looked for.
    const away = new Set(this._s(`SELECT gid FROM unmounted UNION SELECT gid FROM files WHERE state = 'missing'`).all().map(r => r.gid));
    const trusted = [];
    this._tx(() => {
      for (const r of this._s('SELECT record FROM meta ORDER BY gid').all()) {
        const m = parse(r.record);
        metaById.set(String(m.galleryId), m);
        out.metas.push({ gid: String(m.galleryId), title: title(m), isStub: !!m.isStub,
          parentId: m.parentId ? String(m.parentId) : null, chapters: Array.isArray(m.chapters) ? m.chapters.map(c => String(c?.id)) : null,
          sourceId: m.sourceId != null && m.sourceId !== '' ? String(m.sourceId) : null, source: m.source || null });
      }
      for (const r of this._s('SELECT record FROM stats ORDER BY gid').all()) {
        const { galleryId, count, size, origSize, latestAt, addedAt, uploadDate, parentId, chapterCount, aggPages, aggSize } = parse(r.record);
        out.galleries.push({ gid: String(galleryId), count, size, origSize, latestAt, addedAt, uploadDate,
          parentId: parentId ? String(parentId) : null, chapterCount, aggPages, aggSize });
      }
      for (const r of this._s('SELECT record FROM covers ORDER BY gid').all()) {
        const c = parse(r.record);
        coverById.set(String(c.galleryId), c);
        const refs = [...fileRefs(c), ...[...ownRefs(c)].map(rel => `own:${c.galleryId}/${rel}`)];
        for (const v of [c.cover, c.seriesCover]) if (v?.$page != null) refs.push(`orig:${c.galleryId}/${v.$page}`);
        out.covers.push({ gid: String(c.galleryId), refs });
        if (away.has(String(c.galleryId))) trusted.push(...refs.filter(ref => ref.startsWith('own:')));
      }
      for (const row of this._s('SELECT * FROM pages ORDER BY gid, key').all()) {
        const rec = this._rowRecord(row);
        if (!pagesBy.has(row.gid)) pagesBy.set(row.gid, []);
        pagesBy.get(row.gid).push(rec);
        const refs = [`orig:${row.gid}/${row.n}`, ...fileRefs(rec), ...[...ownRefs(rec)].map(name => `own:${row.gid}/${name}`)];
        out.pages.push({ url: row.key, gid: row.gid, pageNum: row.n, refs });
        if (away.has(row.gid)) trusted.push(...refs.filter(ref => !fileRefs(rec).has(ref)));
        else origIds.push([row.gid, row.n, parse(row.orig)]);
      }
    });
    const sizeOfGallery = (gid) => {
      const cover = coverById.get(gid);
      out.exportSizes[gid] = exportSize(galleryFiles({ meta: metaById.get(gid) || null, records: pagesBy.get(gid) || [],
        covers: { gallery: cover?.cover, series: cover?.seriesCover } }));
    };
    for (const gid of pagesBy.keys()) sizeOfGallery(gid);
    for (const g of out.galleries) if (!(g.gid in out.exportSizes)) sizeOfGallery(g.gid);
    for (const [gid, n, orig] of origIds) if (await this._origExists(gid, n, orig)) out.images.push(`orig:${gid}/${n}`);
    out.images.push(...await this._cacheFiles(), ...await this._ownFiles(away), ...new Set(trusted));
    // Page thumbnails: each recorded one with whether its page is there as it was made from (and its file there),
    // and a file in the folder none records.
    const files = new Set(await this._thumbFiles());
    for (const t of this._s('SELECT t.gid, t.key, t.made_from, t.file, p.orig FROM page_thumbs t LEFT JOIN pages p ON p.gid = t.gid AND p.key = t.key').all()) {
      out.thumbs.push({ gid: t.gid, url: t.key, page: t.orig != null && parse(t.orig)?.size === t.made_from && files.has(t.file) });
      files.delete(t.file);
    }
    for (const file of files) out.thumbs.push({ gid: String(file).split('-')[0], url: file, page: false });
    return out;
  }

  // Whether page `n`'s original can be read (where its row said, or where it has moved since).
  async _origExists(gid, n, orig) {
    const at = (o) => (o?.at === 's' ? disk.access(this._staged(o.file)).then(() => true, () => false) : this.files.hasOriginal(gid, o));
    if (await at(orig)) return true;
    const now = parse(this._pageRow(gid, n)?.orig);
    return !!now && !sameOrig(now, orig) && at(now);
  }

  // Every own file in every gallery's folder or archive, or staged for one with none, as `own:<gid>/<name>`.
  async _ownFiles(away = new Set()) {
    const out = [];
    for (const { gid } of this._s('SELECT gid FROM files UNION SELECT gid FROM staged_own').all()) {
      if (away.has(gid)) continue;
      for (const name of await this.files.ownNames(gid)) if (ownName(name)) out.push(`own:${gid}/${name}`);
    }
    return out;
  }

  async _cacheFiles() {
    const out = [];
    for (const dir of await fsp.readdir(this.cacheDir).catch(() => [])) {
      for (const name of await fsp.readdir(path.join(this.cacheDir, dir)).catch(() => [])) out.push(`${dir}/${name}`);
    }
    return out;
  }

  // Everything in the library, cleared in one step (Settings → clear everything). Its folders stay
  // its own; what is in them is deleted only where the library may write (files.js clearIn,
  // stagingDirs): not in a folder another app keeps, hidden, or out of reach — and of their staging,
  // only this library's own (another library's there is never its to clear: review 7 B1), and what it
  // staged before S29b by name.
  async clearAll() {
    const named = [...this._s(`SELECT orig FROM pages WHERE json_extract(orig, '$.at') = 's'`).all().map(r => parse(r.orig).file), ...this._s('SELECT file FROM staged_own').all().map(r => r.file)]
      .filter(file => String(file).startsWith(DATA_STAGED) || this.folders.writable(this.files._split(file).root)).map(file => this._staged(file));
    this._tx(() => {
      this.files.clearIn();   // first: what each gallery recorded writing is read from its pages
      for (const table of ['meta', 'meta_tags', 'stats', 'pages', 'covers', 'icons', 'places', 'personal', 'page_thumbs']) this._s(`DELETE FROM ${table}`).run();
      this.folders.clearIn();
      this._logIn('*');
    });
    this._dirs.clear();
    await this._clearCache();
    await this._clearThumbs();
    for (const file of named) await disk.rm(file, { force: true }).catch(() => {});
    for (const dir of this.stagingDirs()) {
      for (const name of await disk.readdir(dir).catch(() => [])) await disk.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
    }
  }
  async _clearCache() {
    for (const name of await fsp.readdir(this.cacheDir).catch(() => [])) await fsp.rm(path.join(this.cacheDir, name), { recursive: true, force: true }).catch(() => {});
  }
}
