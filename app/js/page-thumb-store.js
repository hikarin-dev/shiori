// page-thumb-store.js — each page's thumbnail as the library keeps it: one copy STORED_THUMB_W wide, made once
// from the page's original and stored with the library (api.pages.thumb / putThumb), shared by the overview's
// page grid (src/lib/page-thumbs.ts) and the reader's thumbnail strip (reader.js). Every byte of it is on the
// write meters (the browser's disk-writes.js, the desktop's writes.js), it is counted in its gallery's size, and
// it goes with its page or its gallery; Settings → Storage clears them all (they are made again as needed).
//
// A thumbnail shown wider than the stored copy (a tall strip, a large tile, zoomed in) is made in memory at the
// size it needs, as before, and never stored: thumbFits says which.

import * as api from './api.js';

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

// Page `key` (number `n`) of gallery `gid`: its stored thumbnail (a Blob), or one made now from its original —
// `original()` resolves the original's Blob, `resize(blob, width)` makes the copy (a worker's) — and stored. null
// when the page can't be read.
export function storedThumb(gid, n, key, { original, resize }) {
  const id = `${gid}\n${key}`;
  let job = _asked.get(id);
  if (job) return job;
  let storing = null;
  job = (async () => {
    const kept = await api.pages.thumb(gid, n, key).catch(() => null);
    if (kept) return kept;
    const source = await original();
    if (!source) return null;
    const made = await resize(source, STORED_THUMB_W);
    // Stored only while the page is still the one it was made from (its original's size: `from`).
    if (made) storing = api.pages.putThumb(gid, n, key, made, source.size).catch(() => false);
    return made || null;
  })().catch(() => null);
  _asked.set(id, job);
  job.then(() => (storing || Promise.resolve()).finally(() => { if (_asked.get(id) === job) _asked.delete(id); }));
  return job;
}
