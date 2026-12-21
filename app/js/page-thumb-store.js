// page-thumb-store.js — each page's thumbnail as the library keeps it: one copy STORED_THUMB_W wide, made once
// from the page's original and stored with the library (api.pages.thumb / putThumbs), shared by the overview's
// page grid (src/lib/page-thumbs.ts) and the reader's thumbnail strip (reader.js). Every byte of it is on the
// write meters (the browser's disk-writes.js, the desktop's writes.js), it is counted in its gallery's size, and
// it goes with its page or its gallery; Settings → Storage clears them all (they are made again as needed).
//
// A thumbnail shown wider than the stored copy (a tall strip, a large tile, zoomed in) is made in memory at the
// size it needs, as before, and never stored: thumbFits says which.

import * as api from './api.js';
import { flushWrites } from './disk-writes.js';

export const STORED_THUMB_W = 256;
// The engines' own encoding (page-thumbs.ts PAGE_THUMB_FORMAT, reader.js THUMB_FORMAT), which the stored copy
// is made with.
export const STORED_THUMB_FORMAT = { format: 'image/webp', quality: 0.82 };

// Whether the stored copy shows a thumbnail `devicePx` device pixels wide as sharply as a copy made for it would:
// the engines make a copy THUMB_SCALE times the pixels it covers (stepped up; page-thumbs.ts thumbWidth, reader.js
// _thumbWidth), so the stored one serves while that is no wider than it — never a smaller copy than before
// (at a pixel ratio of 1, the overview's tiles up to 170 px and the reader's strip at its usual heights).
const THUMB_SCALE = 1.5;
export const thumbFits = (devicePx) => devicePx * THUMB_SCALE <= STORED_THUMB_W;

// One read or make per page at a time in this window, whichever engine asks (the overview's making a page's copy
// as the reader opens and asks for it): `${gid}\n${key}` → its promise, kept until what was made is stored.
const _asked = new Map();
// Which of a gallery's pages have a thumbnail stored, read once a window (gid → promise of a Set of keys, null when
// it couldn't be read) and added to as this window stores them: a page with none is made at once, with no read of
// the library first — on a first visit, none of the screen's thumbnails waits on one.
const _keysOf = new Map();
function _storedKeys(gid) {
  let keys = _keysOf.get(gid);
  if (!keys) _keysOf.set(gid, keys = api.pages.thumbKeys(gid).then((list) => new Set(list), () => null));
  return keys;
}

// Thumbnails made are stored together: a moment after they stop coming (STORE_SETTLE_MS), and at least every
// STORE_MAX_MS while they keep coming. A write to the library holds its reads up until it commits, so one write a
// batch (in small writes, storeWaiting), never one a thumbnail, and none while a screen's first thumbnails are being made one after another (each
// shows as soon as it is made, before it is stored). Each write's bytes go on the browser's write meter as soon as
// it has committed (disk-writes.js otherwise hands them over every 2 s and as the window is hidden): a write is
// never started as the window goes, so none is left uncounted by a window closing; what waits then is made again
// next time.
const STORE_SETTLE_MS = 1000, STORE_MAX_MS = 5000;
const _waiting = [];   // { gid, n, key, blob, from, since, done }
let _settle = 0, _latest = 0;
function _store(item) {
  _waiting.push(item);
  clearTimeout(_settle);
  _settle = setTimeout(_flush, STORE_SETTLE_MS);
  _latest ||= setTimeout(_flush, STORE_MAX_MS);
}
// What waits stored now (also what a test calls), STORE_CHUNK at a time: a read of the library asked meanwhile (the
// reader opening, its first page) waits for one small write at most, not for a whole gallery's. Resolves once all is.
const STORE_CHUNK = 8;
export async function storeWaiting() {
  clearTimeout(_settle); clearTimeout(_latest);
  _settle = _latest = 0;
  const items = _waiting.splice(0);
  for (let at = 0; at < items.length; at += STORE_CHUNK) {
    const chunk = items.slice(at, at + STORE_CHUNK);
    try {
      const stored = await api.pages.putThumbs(chunk.map(({ done, ...item }) => item)).catch(() => null);
      for (const [k, item] of chunk.entries()) if (stored?.[k]) (await _keysOf.get(item.gid))?.add(item.key);
      await flushWrites();
    } catch {} finally { for (const item of chunk) item.done(); }
  }
}
const _flush = () => { storeWaiting(); };

// Page `key` (number `n`) of gallery `gid`: its stored thumbnail (a Blob), or one made now from its original —
// `original()` resolves the original's Blob, `resize(blob, width)` makes the copy (a worker's) — and stored. null
// when the page can't be read.
export function storedThumb(gid, n, key, { original, resize }) {
  const id = `${gid}\n${key}`;
  let job = _asked.get(id);
  if (job) return job;
  let storing = null;
  job = (async () => {
    const keys = await _storedKeys(gid);
    const kept = !keys || keys.has(key) ? await api.pages.thumb(gid, n, key).catch(() => null) : null;
    if (kept) return kept;
    const since = Date.now();
    const source = await original();
    if (!source) return null;
    const made = await resize(source, STORED_THUMB_W);
    // Stored only while the page is still the one it was made from: its original's size (`from`), stored no later
    // than it was read (`since`; a page given another picture of the same size meanwhile keeps none).
    if (made) storing = new Promise((done) => _store({ gid, n, key, blob: made, from: source.size, since, done }));
    return made || null;
  })().catch(() => null);
  _asked.set(id, job);
  job.then(() => (storing || Promise.resolve()).finally(() => { if (_asked.get(id) === job) _asked.delete(id); }));
  return job;
}
