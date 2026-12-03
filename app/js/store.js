// store.js — Reactive, windowed gallery store (see ARCHITECTURE.md).
//
// The single client-side view over the durable library. Surfaces read one page at a
// time, subscribe per-gallery, and re-render from a pure function of state; they never
// keep their own divergent copy or hand-patch fields. Reads/writes and the change feed go
// through api.js, the library interface.

import { galleries, personal, events } from './api.js';
import { normalizeTitle } from './titles.js';

// Windowed cache: only entities currently referenced (the visible page + explicit
// get/load calls). Off-screen galleries are never materialized — memory is bounded by
// what has been visited recently, not by library size.
const _cache = new Map();          // gid -> entity (insertion-ordered: front = least recent)
const _subs  = new Map();          // gid (or '*') -> Set<cb>
const _seenFeedTokens = new Set();
const FEED_TOKEN_LIMIT = 256;

// Retain several pages' worth so paging back and forth stays instant, then evict oldest-first.
// Without this the cache grew for the whole session — every gallery ever scrolled past stayed
// resident, which is exactly what a windowed store is supposed to avoid.
const RETAIN_ENTITIES = 300;

function _cachePut(gid, entity) {
  if (_cache.has(gid)) _cache.delete(gid);   // re-insert so recency is the Map's own order
  _cache.set(gid, entity);
}

function _evictCache() {
  if (_cache.size <= RETAIN_ENTITIES) return;
  for (const gid of [..._cache.keys()]) {
    if (_cache.size <= RETAIN_ENTITIES) break;
    if (_subs.has(gid)) continue;            // something on screen is watching this one
    _cache.delete(gid);
  }
}

function _emit(gid) {
  const direct = _subs.get(gid);
  if (direct) for (const cb of [...direct]) { try { cb(gid); } catch {} }
  const all = _subs.get('*');
  if (all) for (const cb of [...all]) { try { cb(gid); } catch {} }
}

// Subscribe to changes for one gallery, or '*' for any change. Returns an unsubscribe.
export function subscribe(gid, cb) {
  const key = String(gid);
  if (!_subs.has(key)) _subs.set(key, new Set());
  _subs.get(key).add(cb);
  return () => {
    const s = _subs.get(key);
    if (s) { s.delete(cb); if (!s.size) _subs.delete(key); }
  };
}

// Synchronous read of a cached entity (undefined if not loaded/visible).
export function get(gid) {
  return _cache.get(String(gid));
}

// Re-read one gallery from the database into the cache. Reads of one gallery can overlap (two
// changes in quick succession); only the newest one started may land, so a slower, older read can
// never put back what a newer one replaced.
const _loads = new Map();   // gid → number of the newest read started
export async function load(gid) {
  const key = String(gid);
  const n = (_loads.get(key) || 0) + 1;
  _loads.set(key, n);
  const entity = await galleries.get(key);
  if (_loads.get(key) !== n) return _cache.get(key) ?? entity ?? null;   // a newer read is on its way
  _loads.delete(key);
  if (entity) { _cachePut(key, entity); _evictCache(); } else _cache.delete(key);
  return entity || null;
}

// Lightweight projection used for search filtering (no cover, no stats — just what a
// search predicate needs). Keeps the filter pass off the heavy data. The favorite is the person's
// mark (`marks`), not metadata.
function _lite(id, meta, marks) {
  const m = meta || {};
  const tt = normalizeTitle(m);
  const isSeries = Array.isArray(m.chapters) && m.chapters.length > 1;
  const tags = isSeries && Array.isArray(m.seriesTags) ? m.seriesTags : (m.tags || []);
  // All title variants are searchable, so a query matches whichever language the user typed.
  const title = [tt.english, tt.japanese, tt.pretty].filter(Boolean).join(' ');
  // A partly translated gallery counts as translated.
  return { id: String(id), title, tags, translated: !!m.translated, source: m.source || '', favorite: !!marks?.favorite };
}

// One page of galleries. Without `match`, sorting + pagination happen in the database
// (index cursor, O(pageSize)). With `match`, ids are sorted in the DB, filtered against
// metadata (no covers loaded), then only the visible window is hydrated.
export async function getPage({ sort = 'updated', dir, page = 1, pageSize = 60, match = null, merge = true } = {}) {
  if (!match) {
    const offset = (page - 1) * pageSize;
    const [items, total] = await Promise.all([
      galleries.page({ sort, dir, offset, limit: pageSize, merge }),
      galleries.count({ merge }),
    ]);
    for (const e of items) _cachePut(e.id, e);
    _evictCache();
    return { items, total };
  }

  const matched = await orderedIds({ sort, dir, match, merge });
  const start = (page - 1) * pageSize;
  return { items: await byIds(matched.slice(start, start + pageSize)), total: matched.length };
}

// The ids of the galleries a list shows, in its order (sorted in the DB, keys only), filtered against
// metadata (no covers loaded) when `match` narrows it: a list read a window at a time from one order.
export async function orderedIds({ sort = 'updated', dir, match = null, merge = true } = {}) {
  const [ids, metaMap, marks] = await Promise.all([galleries.idsSorted({ sort, dir }), merge || match ? galleries.searchIndex() : new Map(), match ? personal.all() : new Map()]);
  // Child chapters surface as their own search hit only in the unmerged view; merged, they live
  // inside their series.
  return ids.filter(id => (!merge || !metaMap.get(id)?.parentId) && (!match || match(_lite(id, metaMap.get(id), marks.get(id)))));
}

// The galleries of `ids` the library still has, in that order.
export async function byIds(ids) {
  const items = (await galleries.byIds(ids)).filter(Boolean);
  for (const e of items) _cachePut(e.id, e);
  _evictCache();
  return items;
}

export async function mutate(gid, patch, opts) {
  return galleries.mutate(gid, patch, opts);
}

export async function remove(gid) {
  _cache.delete(String(gid));
  return galleries.delete(gid);
}

// Change listener: re-read just the changed gallery and notify its subscribers. Galleries nobody
// is watching (and not cached) are ignored — the lazy path that keeps a large library cheap.
// api.events.watch also hands over, when this window comes back, what changed while it wasn't
// listening; '*' (too much to list) re-reads everything cached.
events.watch((changed, beacon) => {
  if (beacon) {
    const token = beacon.context ? `${beacon.context}:${beacon.n}` : `${beacon.gid}:${beacon.n}:${beacon.at}`;
    if (_seenFeedTokens.has(token)) return;
    _seenFeedTokens.add(token);
    if (_seenFeedTokens.size > FEED_TOKEN_LIMIT) _seenFeedTokens.delete(_seenFeedTokens.values().next().value);
  }
  const ids = changed === '*' ? [...new Set([..._cache.keys(), ..._subs.keys()])].filter(k => k !== '*') : [String(changed)];
  for (const gid of ids) {
    if (!_subs.has(gid) && !_subs.has('*') && !_cache.has(gid)) continue;
    load(gid).then(() => _emit(gid)).catch(() => _emit(gid));
  }
  // Too much changed to list (a folder's galleries set aside or brought back, a resync): those
  // watching every gallery hear '*', to read what they show again (galleries may have come or gone).
  if (changed === '*') for (const cb of [...(_subs.get('*') || [])]) { try { cb('*'); } catch {} }
});
