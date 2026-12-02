// temporary.js — temporary galleries' expiry. A temporary gallery is an ordinary gallery whose stat record
// carries `temp: 1` (what is read from a source without being kept): out of the library's lists, counts, search,
// totals, backups and moves, in no library folder, until it is kept (the mark cleared) or it expires — `keepFor`
// after it was last read (the person's mark `readAt`: storage/personal.js), or after it was made when it never
// was — and a sweep deletes it, unless a reader shows it. Each library keeps it (db.js, the desktop's library.js)
// and one setting, `keepFor`, for all of them: a change of it applies to every one at once. Pure.

/** How long a temporary gallery is kept after its last read where the library sets nothing: a day, in ms. */
export const KEEP_FOR = 86_400_000;

/** A setting as stored, read: a whole number of milliseconds above 0, else the default.
 * @param {unknown} ms @returns {number} */
export const keepForOf = (ms) => (typeof ms === 'number' && Number.isSafeInteger(ms) && ms > 0 ? ms : KEEP_FOR);

/** @typedef {{ galleryId?: unknown, addedAt?: unknown }} Stat a gallery's stat record (what is read of it here)
 * @typedef {{ readAt?: unknown }} Marks the person's marks on it */

/** When a gallery was last read: its marks' `readAt`, else when it was made (its stat record's `addedAt`, its id's time).
 * @param {Stat | null | undefined} stat @param {Marks | null | undefined} marks @returns {number} */
export function lastRead(stat, marks) {
  const at = [marks?.readAt, stat?.addedAt, Number(stat?.galleryId)].find(v => typeof v === 'number' && Number.isFinite(v) && v > 0);
  return /** @type {number | undefined} */ (at) ?? 0;
}

/** When a temporary gallery expires: last read, plus `keepFor` (keepForOf).
 * @param {Stat | null | undefined} stat @param {Marks | null | undefined} marks @param {unknown} keepFor @returns {number} */
export const expiresAt = (stat, marks, keepFor) => lastRead(stat, marks) + keepForOf(keepFor);

/** The temporary galleries a sweep deletes at `now` (Infinity: every one): those expired then that no reader shows
 * (`open`: their ids). In the order given.
 * @param {{ gid: string, stat: Stat | null, marks: Marks | null }[]} entries
 * @param {{ keepFor: unknown, now: number, open: Set<string> }} at @returns {string[]} */
export function dueOf(entries, { keepFor, now, open }) {
  return entries.filter(e => !open.has(String(e.gid)) && expiresAt(e.stat, e.marks, keepFor) <= now).map(e => String(e.gid));
}
