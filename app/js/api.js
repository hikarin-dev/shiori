// api.js — the library interface: everything the app reads from or writes to its library goes
// through here, never to a backend directly. Two backends offer the same operations: db.js, the
// library kept in this browser's IndexedDB, and desktop-backend.js, the library the desktop app
// keeps as files (used in the desktop app's window, and by a site that chose it: library-location.js).
//
// The rules every operation keeps:
//   • async, and its arguments and results are plain data plus Blobs for images;
//   • a write commits whole or not at all, and has announced what it changed once it resolves
//     (unless asked to be `silent`) — callers never announce a change themselves, except to end
//     a run of silent writes (events.announce);
//   • the library works out page counts, sizes, sort times, cover pages and series totals itself
//     (gallery-model.js DERIVED_FIELDS); a change naming one is refused, as is one naming a personal
//     mark (storage/personal.js: those are `personal`'s);
//   • pages are addressed by (gallery id, page number); a page's `url` is the key it is stored
//     under, a name for it, not its address;
//   • a refused command rejects with a BackendError whose `code` says why (backend-error.js);
//   • a temporary gallery (galleries.create's `temp`: storage/temporary.js) is a gallery like any other to
//     read and write by its id, but none of the library's until it is kept: out of its lists, counts, search,
//     tags, totals, places, backups and moves, in no library folder, and deleted once it expires (temporary).

import * as browserLibrary from './db.js';
import * as desktopLibrary from './desktop-backend.js';
import * as platform from './platform.js';
import { BackendError } from './backend-error.js';
import { DERIVED_FIELDS } from './gallery-model.js';
import { PERSONAL_FIELDS } from './storage/personal.js';

export { BackendError };

const own = !desktopLibrary.active;
// A write to a gallery whose folder is hidden or being removed (out of the library meanwhile) is
// refused by the library itself, as it commits (BackendError 'invalid', reason 'hidden'); so is a change
// that would reach a gallery's folder while another app is using it, the gallery published there (one
// app changes a folder's galleries at a time: BackendError 'unavailable', reason 'not-owned') — the
// person's own marks are no such change.
const backend = own ? browserLibrary : desktopLibrary;

// What this library can do beyond the common interface; surfaces hide what it lacks.
// `browserLibrary`: it is this browser's own (its one-time repairs and storage upgrades apply).
// `desktopWindow`: this page is the desktop app's own window. `archive`: it keeps galleries as files
// and can pack one into an archive (galleries.archive).
// `folders`: how folders are added to this library — 'pick' (a browser library: the person picks one
// with the browser's folder picker), 'path' (the desktop app's window: its own folder picker hands
// a path), or null (this browser can't keep a library in folders; a site using the desktop library
// manages its folders in the desktop app).
export const capabilities = { storageLayout: own, browserLibrary: own,
  desktopWindow: !!globalThis.shioriDesktop?.shell, archive: typeof backend.archiveGallery === 'function',
  folders: own ? (browserLibrary.foldersSupported() ? 'pick' : null)
    : globalThis.shioriDesktop?.shell ? 'path' : null };

// Whether this page's library can be reached now — always, for this browser's — and, for the
// desktop app's, being told when the connection to it is lost.
export const connection = {
  reachable: () => backend.reachable?.() ?? Promise.resolve(true),
  refused: () => backend.refused?.() ?? false,
  onUnavailable: (cb) => backend.onUnavailable?.(cb) ?? (() => {}),
};

// The libraries a move reads from and writes to, whichever this page uses: this browser's (its
// galleries as stored, and clearing it once moved) and the desktop library `config` names
// ({ url, token }), opened for the move and closed after it.
export function browserLibraryForMove() {
  return _typed({
    // Every gallery it holds: { gid, isStub, addedAt, count, temp }, read without any page (`temp`: a temporary
    // gallery, which never moves).
    async list() {
      const [ids, metas, entries, temporary] = await Promise.all([browserLibrary.transferIds(), browserLibrary.metaGetAllMap(),
        browserLibrary.galleriesPage({ sort: 'id', limit: Infinity, merge: false }), browserLibrary.temporaryList()]);
      const byId = new Map(entries.map(e => [e.id, e]));
      const temp = new Set(temporary.map(e => e.id));
      return ids.map(gid => ({ gid, isStub: !!metas.get(gid)?.isStub, addedAt: byId.get(gid)?.addedAt ?? (Number(gid) || 0),
        count: byId.get(gid)?.count || 0, temp: temp.has(gid) }));
    },
    ids: () => browserLibrary.transferIds(),
    // A picture in a library folder that can't be read now is given as false, never none (db.js
    // transferRead `unread`): library-move.js leaves such a gallery for a later move.
    read: (gid) => browserLibrary.transferRead(gid, { unread: false }),
    clear: () => browserLibrary.clearAll(),
  });
}
// Whether the desktop library `config` names can be reached now (a site continuing without it asks).
export async function desktopReachable(config) {
  const client = desktopLibrary.createClient(config);
  try { return await client.reachable(); } finally { client.close(); }
}
export function desktopLibraryForMove(config) {
  const client = desktopLibrary.createClient(config);
  return {
    ..._typed({
      write: (bundle, opts) => client.transferWrite(bundle, opts),
      pages: (gid) => client.pageList(gid),
      integritySnapshot: () => client.integritySnapshot(),
    }),
    close: () => client.close(),
  };
}

// A new gallery's id: its creation time, minted by the caller so it is known before anything is
// written. Monotonic within one window.
export const newGalleryId = () => backend.nextGalleryId();

const _gid = (v) => String(v);

// A failure reaches the app as a BackendError: out of space is `quota`, a value the library can't
// hold is `invalid`, anything else that kept a write from committing is `aborted` (the original
// error is its `cause`).
function _asBackendError(e) {
  if (e instanceof BackendError) return e;
  const name = e?.name || '';
  const code = name === 'QuotaExceededError' ? 'quota' : (name === 'DataError' || name === 'DataCloneError') ? 'invalid' : 'aborted';
  const err = new BackendError(code, e?.message || String(e));
  err.cause = e;
  return err;
}
function _typed(group) {
  for (const [key, value] of Object.entries(group)) {
    if (typeof value === 'function') {
      group[key] = (...args) => {
        try {
          const out = value(...args);
          return out && typeof out.then === 'function' ? out.then(undefined, (e) => { throw _asBackendError(e); }) : out;
        } catch (e) { return Promise.reject(_asBackendError(e)); }
      };
    } else if (value && typeof value === 'object') _typed(value);
  }
  return group;
}
// A temporary gallery's mark is the library's (galleries.create, galleries.keep), never a field of its metadata.
function _noMark(record) {
  if (record && typeof record === 'object' && 'temp' in record) throw new BackendError('invalid', 'temp is the library\'s own mark (galleries.create, galleries.keep)');
}
function _metadataOnly(patch) {
  _noMark(patch);
  const derived = Object.keys(patch || {}).filter(k => DERIVED_FIELDS.has(k));
  if (derived.length) throw new BackendError('invalid', `the library works out ${derived.join(', ')} itself`);
  const marks = Object.keys(patch || {}).filter(k => PERSONAL_FIELDS.includes(k));
  if (marks.length) throw new BackendError('invalid', `${marks.join(', ')} is a personal mark (api.personal)`);
}

// ── Galleries ──
export const galleries = _typed({
  page:        (opts) => backend.galleriesPage(opts),          // { sort, dir, offset, limit, merge } → Gallery[]
  count:       (opts) => backend.galleriesCount(opts),
  idsSorted:   (opts) => backend.galleryIdsSorted(opts),       // { sort, dir } → gid[] (keys only)
  get:         (gid) => backend.getGallery(gid),
  byIds:       (gids) => backend.getGalleriesByIds(gids),
  stats:       () => backend.getStats(),
  tagCounts:   (opts) => backend.tagCounts(opts),
  searchIndex: () => backend.metaGetAllMap(),                  // gid → metadata, for search
  // The gallery a source and reference stand for, a placeholder created on first sight; the first one
  // added when several galleries share it.
  resolveSource: (ref, source) => backend.resolveGalleryId(ref, source),
  // Which of a source's references already stand for a gallery (the one resolveSource answers, when it is
  // more than a placeholder): [{ ref, gid, temp }], `temp` for a temporary gallery. Nothing is made.
  findSource: (refs, source) => backend.findSourceGalleries((Array.isArray(refs) ? refs : []).map(String), String(source || '')),
  // A gallery under a minted id with this metadata merged in (an import reserving its card); an
  // empty stat record when it has none yet — with `temp`, a temporary gallery's (a gallery that has one
  // already keeps it as it is).
  // Galleries for many of a source's references in one write ([{ ref, meta }], each meta as create's): one that
  // stands for a gallery already answers it; the rest are made, not temporary. Resolves their ids, in order.
  makeSource: (source, entries) => { for (const e of entries || []) _metadataOnly(e.meta || {}); return backend.makeSourceGalleries(String(source || ''), (entries || []).map((e) => ({ ref: String(e.ref), meta: e.meta || {} }))); },
  create: (gid, meta = {}, { temp = false } = {}) => { _metadataOnly(meta); return backend.galleryCreate(_gid(gid), meta, ...(temp ? [{ temp: true }] : [])); },
  // A temporary gallery kept: the library's from now on, where new galleries go — its pictures carried there
  // as they are stored, in the background (setting a favorite on it does the same). Resolves whether it was
  // temporary. Told to onKept.
  keep: async (gid) => {
    const kept = await backend.galleryKeep(_gid(gid));
    if (kept) _told(gid);
    return kept;
  },
  mutate: (gid, patch, opts) => { _metadataOnly(patch); return backend.mutateGallery(_gid(gid), patch, opts); },
  recount: (gid, opts) => backend.rebuildGalleryEntry(_gid(gid), opts),
  // Refused (BackendError 'unavailable', `reason` its folder's refusal) while the library folder the
  // gallery is kept in can't be changed now; a series command that deletes galleries likewise.
  delete:  (gid) => backend.deleteGallery(_gid(gid)),
  // The gallery this page's reader shows (null: none). A library that writes a gallery's files in
  // the background writes them once the reader leaves it — for another, or by closing.
  reading: async (gid) => backend.reading?.(gid == null ? null : _gid(gid)),
  // The gallery — a series owner: its whole series — packed into an archive now (capabilities.archive):
  // { archived, kept } (gallery ids; kept: one in use, or holding files of someone else's).
  archive: async (gid) => backend.archiveGallery?.(_gid(gid)) ?? { archived: [], kept: [String(gid)] },
  // The gallery — a series owner: its whole series — moved to another of the library's places
  // (folders.list ids): its files copied there, then switched over, then the old copies deleted.
  // `onProgress(done, total)` follows its pictures where the library can say. Resolves { moved }.
  move: (gid, to, opts) => backend.moveGallery(_gid(gid), String(to), opts),
});

// ── Kept ──
// Every temporary gallery this page makes the library's — galleries.keep, or a favorite set on one — told to each
// `cb(gid)` given here, once it is: what follows a keep is planned above the library (browse-series.js: a chapter
// joins its series). Returns an unsubscribe.
const _keptBy = new Set();
function _told(gid) { for (const cb of _keptBy) { try { cb(_gid(gid)); } catch {} } }
export function onKept(cb) {
  _keptBy.add(cb);
  return () => { _keptBy.delete(cb); };
}

// ── Where the library is kept ──
// The places a library keeps galleries in, the same for both: this browser's own storage and the
// folders the person added (a browser library), or the desktop app's library folders —
// [{ id, kind: 'browser'|'folder', name, path?, isDefault, access, galleries, size, removable, hidden?,
// attention? }]. New galleries go to the default place; a gallery stays where it is kept unless moved.
// `access`: 'granted', 'prompt' (the browser asks the person once a visit: allow), 'unavailable' (it
// can't be reached now — a folder gone, a drive away), 'other-library' (another library folder is at
// its place: never read or written as it) or 'taken' (another app took it over, or its claim can't be
// read — `owner` says which app, when it can: { app, host | browser, site, active, at } — so this
// library only reads it; claim takes it back; see folder-owner.js). `attention`: a folder's Needs
// attention list, [{ reason, path, gid? }] — what its last check found (scan's `problems`, and
// 'conflict': a gallery's folder holding something else now; 'unreferenced': a picture nothing refers
// to) and what happened since ('changed-both': a gallery another app changed while this library had
// changes of it waiting, which were dropped — the folder's version stands; 'left': files a gallery's deletion left
// in its folder, not Shiori's, which never join the library); dismiss puts one away. Removing a place takes
// its galleries out of the library at once, writes back what only the library has of them, then
// forgets them, leaving their files where they are: adding it again checks it from scratch. Hiding
// one takes them out but keeps it listed, nothing written to it: showing it brings them back.
export const folders = _typed({
  list: async () => backend.foldersList?.() ?? [],
  // capabilities.folders 'pick': a folder's handle; 'path': its full path. A folder removed before
  // comes back with the galleries it held. Resolves { id, restored } (or `existed`); checking it for
  // galleries put there meanwhile is scan's. One another app holds is refused (reason 'claimed',
  // `owner` who) unless `force`: this library takes it over.
  add: (target, { force = false } = {}) => backend.folderAdd(target, force ? { force: true } : {}),
  // A folder another app took over held by this library again. Resolves its access.
  claim: (id) => backend.folderClaim(String(id)),
  // Off the list at once, its galleries out of the library — moved to place `moveTo` first, when
  // given; what it still owes the folder is a task (setAside, or the desktop app's): everything the
  // library has of them written there, then the folder and its galleries' records forgotten (their
  // files stay; added again, it is checked from scratch). Refused (reason 'unsaved', `galleries` how
  // many) while it can't be written to and galleries of it have what only this library has — unless
  // `discard`: that is lost. Resolves { id, galleries } (how many leave).
  remove: (id, { moveTo, discard = false } = {}) => backend.folderRemove(String(id), { ...(moveTo ? { moveTo: String(moveTo) } : {}), ...(discard ? { discard: true } : {}) }),
  setDefault: (id) => backend.folderSetDefault(String(id)),
  // Listed still, its galleries out of the library at once (not the default place's): nothing of
  // theirs moves. Resolves { id, galleries } (how many left). Shown again: they come back at once
  // ({ id, restored }).
  hide: (id) => backend.folderHide(String(id)),
  show: (id) => backend.folderShow(String(id)),
  // Asks the person to let this page use the folder (from a click); resolves its access then.
  allow: async (id) => backend.folderAllow?.(String(id)) ?? 'granted',
  // An item of a folder's Needs attention list ({ reason, path }) put away; a check that finds it
  // again lists it again.
  dismiss: async (id, item) => backend.folderDismiss?.(String(id), { reason: String(item?.reason ?? ''), path: String(item?.path ?? '') }),
  // Galleries put in it from outside the app join the library — those it kept are known already, and
  // their folders aren't looked into; those another app published anew there are read again. A browser
  // library's: `onProgress(done, total, added, step)` and `stopped()` (folder-scan.js runs it as a
  // job); the desktop app's runs it as a job of its own. Resolves { added, updated, problems, stopped }
  // — `problems`: what couldn't be read, [{ path, reason }] (reason a short word: 'unreadable',
  // 'corrupt', 'missing-file' (a file its manifest names isn't there), 'unsupported', 'adopt-failed');
  // the desktop app's also lists `unreferenced`: [{ path }], pictures in its galleries' folders nothing
  // refers to, left as they are.
  scan: (id, opts) => backend.folderScan(String(id), opts),
  // What waits in this browser for a folder it couldn't reach is moved out to it: how many galleries.
  settle: async () => backend.settleFolders?.() ?? 0,
  // A browser library: what a folder removed still owes it — its galleries moved (when asked),
  // everything the library has of them written there, the folder let go and forgotten (remove only
  // marks it; folder-scan.js runs this as a task). `onProgress(done, total)`, `stopped()`. Resolves
  // { removed, moved, left, stopped } (`left`: galleries a move couldn't take, written back with the
  // rest); throws (`errorKey` 'lf.task_kept', `unsaved`) when what it owes couldn't be written and it
  // stays. (The desktop app does it as a task of its own.)
  setAside: async (id, opts) => backend.folderSetAside?.(String(id), opts) ?? { removed: 0, moved: 0, left: 0, stopped: false },
  // The PDFs the library's folders hold, waiting for a page to draw their pages (linked-source.js):
  // [{ folder, gid, path, name }]; one's file and the token of the version read ({ file, token }); its
  // pages drawn from it (Blobs, in order), kept with it as it joins the library (resolves its id); or,
  // when they can't be drawn, noted so that it isn't tried again until its file changes (pdfFailed).
  // Both take the token back, and are refused (BackendError 'conflict') once the file is another version.
  pdfsWaiting: async () => backend.pdfsWaiting?.() ?? [],
  pdfSource: (folder, gid) => backend.pdfSource(String(folder), String(gid)),
  addRendered: (folder, gid, pages, token) => backend.addRendered(String(folder), String(gid), pages, token),
  pdfFailed: (folder, gid, token) => backend.pdfFailed(String(folder), String(gid), token),
  // What a page should carry on with (a removal cut short): { setAside: [{ id, name, moving }] }.
  pending: async () => backend.foldersPending?.() ?? { setAside: [] },
  // The folders holding galleries that wait for this page's permission (allow): [{ id, name }].
  waiting: async () => backend.foldersWaiting?.() ?? [],
});

// ── Jobs the library's keeper runs itself ──
// A library kept by the desktop app runs a job it is handed (a translation, and collecting what the
// translation server has done: 'poll') in the app itself, so it goes on whatever this page does
// next. Resolves its answer ({ ok, busy }), or null when the library can't take jobs (this
// browser's own) or the app didn't answer.
export const keeperJobs = {
  run: (kind, payload = {}) => Promise.resolve(backend.runJob?.(kind, payload)).then((r) => r ?? null, () => null),
  stop: (kind, payload = {}) => Promise.resolve(backend.stopJob?.(kind, payload)).then((r) => r ?? null, () => null),
};

// ── What the library's keeper fetches for this page ──
// A request of one of the app's built-in sources (browse.js), where the desktop app carries them out for this page
// over its library connection: `sourceFetch(sourceId, { url, headers })` → { status, url, headers, body }. Null
// where it does not (desktop-backend.js says which pages). `sourceFetching.offered()`: whether the keeper makes them for
// this page now, true or false, or null while that is still asked (a site's page asks the desktop app it uses); its
// `watch(cb)` tells of every change, until the stop it returns.
export const sourceFetch = backend.sourceFetch ?? null;
export const sourceFetching = {
  offered: () => backend.sourceFetchOffered?.() ?? false,
  watch: (cb) => backend.watchSourceFetch?.(cb) ?? (() => {}),
};
// The sources installed in the desktop app, where it keeps this page's library (desktop-backend.js installed:
// sources(), call(source, call, args)); null elsewhere. `onReconnect(cb)`: told whenever that connection comes back.
export const installed = backend.installed ?? null;
export const onReconnect = (cb) => backend.onReconnect?.(cb) ?? (() => {});

// ── A gallery's metadata record ──
export const meta = _typed({
  get: (gid) => backend.metaGet(gid),
  all: () => backend.metaGetAll(),
  put: (record, opts) => { _noMark(record); return backend.metaPut(record, opts); },
});

// ── Temporary galleries (storage/temporary.js) ──
// What is read without being kept: galleries.create's `temp`. Each expires `keepFor` after it was last read
// (personal.read; never read: after it was made), and a sweep deletes it then, unless a reader shows it.
export const temporary = _typed({
  // [Gallery] as cards show them, last read first, each with `temp` and `expiresAt` (ms).
  list: () => backend.temporaryList(),
  // Every one expired now that no reader shows, deleted: resolves their ids.
  sweep: () => backend.temporarySweep(),
  // The bytes they take now.
  size: () => backend.temporarySize(),
  // Every one no reader shows, deleted: resolves their ids.
  clear: () => backend.temporaryClear(),
  // How long one is kept after it was last read (ms; a day unless set), the library's setting for them all.
  keepFor: () => backend.temporaryKeepFor(),
  setKeepFor: (ms) => backend.temporarySetKeepFor(Number(ms)),
});

// ── The person's own marks ──
// What the person marked on a gallery for themselves (storage/personal.js): { favorite?, version?, page?,
// pages?, readAt?, finished? }. Kept by this library alone — never in a gallery's folder, so a folder
// another library adds carries none — and carried by backups, a library's move and an export. A
// gallery's entity shows its favorite; a favorite's change is announced as the gallery's, reading
// progress isn't.
export const personal = _typed({
  get: (gid) => backend.personalGet(_gid(gid)),          // its marks, or null
  all: () => backend.personalAll(),                       // Map gid → marks (search reads favorites)
  // (Set on a temporary gallery, it keeps it: told to onKept.)
  async favorite(gid, on) {
    const temp = !!on && !!(await backend.getGallery(_gid(gid)))?.temp;
    const marks = await backend.personalSet(_gid(gid), { favorite: !!on });
    if (temp) _told(gid);
    return marks;
  },
  // The version of series `gid` shown (storage/series-members.js versionKey, or an "every" key); null: its first.
  version: (gid, key) => backend.personalSet(_gid(gid), { version: key }),
  // Page `page` of the `pages` it has read now — where the person left off (the reader resumes there).
  read: (gid, page, pages) => backend.personalSet(_gid(gid), { read: { page: Number(page), pages: Number(pages) } }),
});

// ── Series ──
export const series = _typed({
  resolve:  (gid) => backend.seriesResolve(gid),
  chapters: (ownerId) => backend.seriesChapters(ownerId),
  // `childId` one gallery (`opts`: its title and storage/series-members.js memberFields), or several in one command: [{ id, title?, … }].
  attach:   (ownerId, childId, opts) => backend.seriesCommand('attach', ownerId, childId, opts),
  remove:   (ownerId, childId, opts) => backend.seriesCommand('remove', ownerId, childId, opts),
  reorder:  (ownerId, ids) => backend.seriesCommand('reorder', ownerId, ids),
  setChapterTitle: (ownerId, chapterId, title) => backend.seriesCommand('chapterTitle', ownerId, chapterId, title),
  // What chapters are said to be ({ [chapterId]: memberFields' parts }): a locked one keeps its place and name only, and
  // isn't counted among the series' chapters. Resolves whether anything changed.
  setFields: (ownerId, fields) => backend.seriesCommand('chapterFields', ownerId, fields),
  // Versions listed with no chapter here yet, joined ({ add: [memberFields' parts] }) or taken off ({ remove: [keys] }).
  setVersions: (ownerId, change) => backend.seriesCommand('versions', ownerId, change),
  write:    (ownerId, chapters, opts) => backend.seriesCommand('write', ownerId, chapters, opts),
  delete:   (ownerId) => backend.seriesCommand('deleteSeries', ownerId),
  refreshTotals: (ownerId, opts) => backend.refreshSeriesAggregate(ownerId, opts),
});

// ── Pages ──
export const pages = _typed({
  list: (gid) => backend.pageList(gid),                         // [{ pageNum, url }] by page number
  // Each page's pixel size, { [pageNum]: { w, h } }, from its header (no decode); a page whose size
  // can't be read is left out.
  dimensions: (gid) => backend.pageDimensions(gid),
  has:  (gid, n) => backend.pageHas(gid, n),
  // key: its url from list, read directly. pictures: the pictures of the record the caller uses ('blob' its
  // original, 'translated', 'studyBg', 'texts' its balloons' text layers); a library that reads a page's
  // pictures to send them (the desktop library's) sends only those, each other one it has as true. All of
  // them when not given. (The browser's library hands every one: its Blobs are read only when used.)
  get:  (gid, n, key, pictures) => backend.pageGet(gid, n, key, pictures),
  // A single decoder image may carry owned bytes and only bubble text flags.
  // Use get for editing or lettering.
  forDecoder: (gid, n, key, pictures) => own ? pages.get(gid, n, key, pictures)
    : desktopLibrary.pageForDecoder(gid, n, key, pictures),
  all:  (gid) => backend.getGalleryImageRecords(gid),           // every page with its data
  // { [pageNum]: token } of what each page shows, read before the pictures for work done away from
  // the library (a translation), which hands each back with its result (derived.putTranslation `source`).
  sources: (gid) => backend.pageSources(gid),
  blob: (gid, n, variant) => backend.getPageBlob(gid, n, variant),
  // What an <img> loads; the caller releases it with releaseUrl when done.
  async url(gid, n, variant) {
    const blob = await backend.getPageBlob(gid, n, variant);
    return blob ? URL.createObjectURL(blob) : '';
  },
  releaseUrl: (url) => { if (url) URL.revokeObjectURL(url); },
  // Page `n` of a gallery; `meta` (its first page's) is committed with it. With `existing`, only into a gallery the
  // library has: refused (BackendError 'not-found') in the write itself when it has none — deleted meanwhile — so a
  // page arriving late for a deleted gallery never makes it again.
  put:(gid, n, image, opts) => backend.pagePut(gid, n, image, opts),
  // Drop the gallery's pages whose keys aren't in `keepUrls` (the tidy-up after an overwrite).
  prune: (gid, keepUrls) => backend.deleteStaleGalleryImages(_gid(gid), keepUrls),
  // A page's stored thumbnail (page-thumb-store.js): a Blob, or null when it has none of the picture it shows now.
  thumb: (gid, n, key) => backend.pageThumbGet(_gid(gid), n, key),
  // The keys of a gallery's pages that have a thumbnail stored, read in one go (keys only).
  thumbKeys: (gid) => backend.pageThumbKeys(_gid(gid)),
  // Thumbnails kept, in one write: each { gid, n, key, blob, from } page `n`'s thumbnail, made from an original of
  // `from` bytes, only while the page is still that picture. Resolves whether each was stored. Counted on the write
  // meters and in its gallery's size, never announced.
  putThumbs: (items) => backend.pageThumbsPut((items || []).map((it) => ({ ...it, gid: _gid(it.gid) }))),
});

// ── Page-derived data: translations and study layers, by (gallery, page number) ──
const _at = (gid, n) => ({ galleryId: _gid(gid), pageNum: Number(n) });
export const derived = _typed({
  // `source`: the page's token (pages.sources) the translation was made from; kept only while the page
  // still shows that picture. Resolves { stale }: true when it was refused for that (nothing written).
  putTranslation:     (gid, n, { image, pipeline, own, source } = {}) => backend.putTranslatedPage(_at(gid, n), image, pipeline, own, source),
  putTranslatedImage: (gid, n, image) => backend.putTranslatedImage(_at(gid, n), image),
  putStudy:           (gid, n, study, job) => backend.putPageStudy(_at(gid, n), study, job),
  setOwn:             (list, own) => backend.setPagesOwn(list.map(p => _at(p.galleryId, p.pageNum)), own),
  clear:              (gid, opts) => backend.clearGalleryTranslations(gid, opts),
  // Every studied page's layers, no picture: [{ url, bg, bubbles, page, job, translated }], `bg` and a
  // balloon's `text` true where the page has one (its pictures come with the page: pages.get).
  studyList:          (gid) => backend.listGalleryStudyRecords(gid),
  // A page's pipeline data as an export kept it: { pipeline, own, translatedLayers }.
  restore:            (gid, n, data) => backend.putPageData(_at(gid, n), data),
});

// ── Covers and source icons ──
export const covers = _typed({
  get:          (gid, opts) => backend.coverGet(gid, opts),
  thumbnail:    (gid, maxW, opts) => backend.coverThumbnailGet(gid, maxW, opts),
  preview:      (gid) => backend.coverPreviewGet(gid),
  putThumbnail: (gid, role, maxW, blob, revision) => backend.coverThumbnailPut(gid, role, maxW, blob, revision),
  put:          (gid, image, opts) => backend.coverPut(gid, image, opts),
});
export const icons = _typed({
  get: (source) => backend.sourceIconGet(source),
  all: () => backend.sourceIconsAll(),
  put: (source, patch) => backend.sourceIconPut(source, patch),
});

// ── Disk writes of a library that keeps galleries as files (capabilities.archive) ──
// { total, by: { pages, pictures, descriptions, archive, database, thumbnails }, since } in bytes,
// or null for this browser's own library (platform.writes counts what the browser stores).
export const diskWrites = _typed({
  get: async () => backend.diskWrites?.() ?? null,
  reset: async () => backend.resetDiskWrites?.() ?? null,
});

// ── Transfer: a gallery's records exactly as stored (backup, restore, moving a library) ──
export const transfer = _typed({
  ids:   () => backend.transferIds(),
  // { meta, stat, pages, cover, personal }; with { pages: false } only its metadata, stat record and
  // marks. Written, `personal` replaces the gallery's marks (left out: an earlier version's bundle,
  // whose metadata's favorite is taken in).
  read:  (gid, opts) => backend.transferRead(gid, opts),
  // The gallery whole or not at all → { pages } stored. Refuses a page with no number or picture,
  // and (`conflict`) one whose key another gallery's page is stored under.
  write: (bundle, opts) => backend.transferWrite(bundle, opts),
});

// ── Change feed ──
// Every change is logged under a revision of the library, so a window that slept through the
// announcements can ask what changed since the revision it last saw.
export const events = _typed({
  // cb receives the beacon `{ gid, context, n, at, rev }` for each change. Returns an unsubscribe.
  onChange(cb) { return platform.feed.subscribe(cb); },
  // Ends a run of silent writes.
  announce: (gid) => backend.publishFeed(gid),
  revision: () => backend.changeRevision(),
  // { rev, gids } changed after `rev`, or { rev, resync: true } when the log can't say.
  since: (rev) => backend.changesSince(rev),
  watch: (cb) => _watch(cb),
});

// Every gallery that changes, as it changes — cb(gid, beacon) — and, whenever this window comes
// back (visible again, focused, restored from the back/forward cache, back online), each one that
// changed while it wasn't listening: cb(gid, null), or cb('*', null) when too much changed to list,
// meaning everything shown should be read again. Returns an unsubscribe.
function _watch(cb) {
  let seen = null;        // the revision this watcher has caught up to
  let running = null;
  const catchUp = () => {
    running ??= (async () => {
      try {
        if (seen == null) { seen = await backend.changeRevision(); return; }
        const { rev, gids, resync } = await backend.changesSince(seen);
        seen = rev;
        if (resync) cb('*', null);
        else for (const gid of gids) cb(gid, null);
      } catch {} finally { running = null; }
    })();
    return running;
  };
  catchUp();
  const off = platform.feed.subscribe((beacon) => { if (beacon?.gid != null) cb(String(beacon.gid), beacon); });
  const offReconnect = backend.onReconnect?.(catchUp);
  const onVisible = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') catchUp(); };
  const target = typeof window !== 'undefined' && window.addEventListener ? window : null;
  const doc = typeof document !== 'undefined' && document.addEventListener ? document : null;
  for (const type of ['focus', 'pageshow', 'online']) target?.addEventListener(type, onVisible);
  doc?.addEventListener('visibilitychange', onVisible);
  return () => {
    off();
    offReconnect?.();
    for (const type of ['focus', 'pageshow', 'online']) target?.removeEventListener(type, onVisible);
    doc?.removeEventListener('visibilitychange', onVisible);
  };
}

// ── Maintenance ──
export const maintenance = _typed({
  integritySnapshot: () => backend.integritySnapshot(),
  // `folders`: forget the library's folders too (a factory reset of a browser library).
  clearAll: (opts) => (opts ? backend.clearAll(opts) : backend.clearAll()),
  storageLayout: {
    status:  () => backend.storageLayoutStatus(),
    convert: (opts) => backend.convertStorage(opts),
  },
  // The galleries not in today's form (gallery-model.js GALLERY_FORMAT), and one brought to it: whether nothing of it is left.
  // `backup`: every gallery's details kept in the desktop app's own folder first (its migration-backup); a library this
  // browser keeps has no such folder.
  upgrades: {
    pending: () => backend.upgradePending(),
    backup: async () => backend.upgradeBackup?.(),
    run: (galleryId) => backend.upgradeGallery(String(galleryId)),
  },
  // Every stored page thumbnail: { count, bytes }; and all of them deleted (they are made again as needed),
  // resolving what was let go.
  thumbnails: {
    total: () => backend.pageThumbsTotal(),
    clear: () => backend.pageThumbsClear(),
  },
});
