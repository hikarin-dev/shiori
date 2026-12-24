// browse-read.js — reading a built-in source's item (browse.js) in the reader: the gallery it is, made temporary
// when the library has none (storage/temporary.js), and its pages fetched around where the reader is as it reads.
// Knows no source.
//
// An item with pages (a chapter, or a single work) is one gallery, found by (source id, ref) through the library's
// own mapping: api.galleries.resolveSource, which makes a placeholder the first time it is asked, so the same item
// opened twice, in this window or another, is one gallery; api.galleries.findSource only reads which refs have one.
//
// open(source, item, chapter?, { cover }?) → the gallery's id, ready for the reader: the gallery the library has for it
// as it is (its own, or a temporary one); else a temporary gallery made with the metadata a gallery from a source
// carries (source, sourceId: the ref, sourceUrl: its own page when the source's module gives one, numPages, title,
// tags; a chapter also what its series is at the source: seriesSourceId, seriesTitle, seriesSourceCover, and
// `joinsSeries`, the mark of a chapter still to join its series in the library: browse-series.js) and the item's cover
// as served: `cover`, the picture the page already holds (a Blob, or its promise), else asked for.
// `item` is the engine's item() with its `ref`. A helper's item (browse-helper.js) is made the same way, its page count
// the one it gives (`length`: the work's, or the chapter's; a chapter that gives none, the one item() of the chapter's
// own ref gives) and nothing fetched here: its pages are the helper's to supply, as for any gallery of a source that
// isn't the app's. So is an installed source's (one the desktop app runs: browse.js runsInstalled), its page count,
// where its item or chapter gives none, the desktop app's length(); its gallery also keeps what the source keeps of
// its own answer as it gave it (`extra`: a chapter's own as `sourceMetadata`, its series' item's as
// `seriesSourceMetadata`; a work's as `sourceMetadata`), and the versions of the source and the spec that read it
// (`versions`, as `sourceVersions`).
//
// hold(source, item, chapter) → the id of the library's own gallery for a chapter being downloaded: the one the library
// has (a temporary one kept), else one made now as a library gallery, never temporary, with the same metadata less its
// page count (the download learns it) and asking the source nothing. holdAll(source, item, chapters): the same for many,
// those the library has none of made in one write.
//
// follow() → stop: while a reader in this window shows a gallery of a source the engine lists now, the pages around the
// one shown that aren't stored (as many each way as Settings says, nearest first, within its numPages) are fetched
// through the engine and stored as any page arriving is (api.pages.put, then PAGE_STORED); the library's own gallery
// of such a source as much as a temporary one. It observes the reader's one-way position fact (ext-bridge.js
// onSent), as any supplier of a source's pages would; when the position moves, work not started for pages no longer
// near is dropped; stopped, nothing more is asked or stored. A chapter's page values are kept in memory for the
// session, and asked for only when a page near is missing; a page the source no longer finds, its values kept a
// while, is asked once more with fresh values. A gallery of a source the desktop app runs installed has its pages
// fetched there: the desktop app is told each position of it (read), and that the reader left it (leave) when stopped.
// A gallery of any other source is left to whoever supplies it.
//
// values(source, ref) and fetchPage(gid, source, ref, n) are the same page values and the same storing for the
// download job (browse-download.js).
import * as api from './api.js';
import * as platform from './platform.js';
import * as browse from './browse.js';
import { BackendError } from './backend-error.js';
import { onSent } from './ext-bridge.js';
import { SETTINGS_PREFS } from './settings-prefs.js';
import { extOfType } from './storage/gallery-files.js';

// The pages fetched around the one shown: as many each way as Settings → Browse says (browsePreload: 'all', the whole of
// the gallery being read, never another chapter). At most AT_ONCE are asked of the engine at a time (its gate spaces the pictures themselves), so work for
// pages no longer near can still be dropped.
const AT_ONCE = 3;
// Page values kept longer than this are asked for again when a page isn't found with them.
const FRESH = 5 * 60_000;

const titleOf = (english, japanese = '') => ({ english: String(english ?? ''), japanese: String(japanese ?? ''), pretty: '' });
const keyOf = (source, ref) => JSON.stringify([String(source), String(ref)]);
// A source's reference (one that looks like a gallery's id would be taken for one: api.galleries.resolveSource).
function refOf(ref) {
  const s = String(ref ?? '');
  if (!s || /^\d{13,}$/.test(s)) throw new BackendError('changed', `not a source's reference: ${s}`);
  return s;
}

/** The languages a single work's source has it in besides its own (`item.others`), as its gallery lists its versions:
 * { versions }, or nothing. One picked is loaded by browse-series.js load. */
export function versionsIn(item) {
  const languages = new Set((item.others || []).map((o) => o.language).filter((l) => l && l !== item.language));
  return languages.size ? { versions: [...languages].map((language) => ({ language })) } : {};
}

/** The pages to fetch for page `page` of `total`, `ahead` each way ('all': every one), nearest first (after before
 * before, at one distance).
 * @param {number} page @param {number} total @param {number | 'all'} ahead @returns {number[]} */
export function around(page, total, ahead) {
  const out = [];
  for (let d = 0; d <= (ahead === 'all' ? total : Math.min(ahead, total)); d++) {
    for (const n of d ? [page + d, page - d] : [page]) if (n >= 1 && n <= total) out.push(n);
  }
  return out;
}
const { read: preloadOf } = SETTINGS_PREFS.browsePreload;
/** How many pages each way are kept ready, as Settings has it. @returns {Promise<number | 'all'>} */
export async function preload() {
  const { browsePreload } = await platform.kv.get(['browsePreload']);
  const chosen = preloadOf(browsePreload);
  return chosen === 'all' ? chosen : Number(chosen);
}

// Reading over `engine` (browse.js's calls) into `library` (api.js), PAGE_STORED told through `signal`, the reader's
// facts heard through `observe` (onSent's shape).
export function createReading({ engine, library = api, signal = (event) => platform.jobs.signal(event), observe = onSent, now = Date.now, ahead = preload }) {
  const kept = new Map();      // keyOf(source, ref) → { at, values: Promise<value[]> }
  const opening = new Map();   // keyOf(source, ref) → open's promise

  // A chapter's page values, kept for the session; asked again when `stale` is the entry kept.
  function valuesOf(source, ref, stale = null) {
    const key = keyOf(source, ref);
    let entry = kept.get(key);
    if (!entry || entry === stale) {
      entry = { at: now(), values: Promise.resolve().then(() => engine.pages(source, ref)) };
      const made = entry;
      made.values.catch(() => { if (kept.get(key) === made) kept.delete(key); });
      kept.set(key, made);
    }
    return entry;
  }

  async function make(source, ref, item, chapter, held) {
    const [found] = await library.galleries.findSource([ref], source);
    if (found) return found.gid;
    // A helper's item (a source the engine lists that isn't the app's own) gives its page count; its pages are the helper's.
    const own = engine.sources().some((s) => s.id === source);
    if (own && !chapter && Array.isArray(item.pages) && !kept.has(keyOf(source, ref))) kept.set(keyOf(source, ref), { at: now(), values: Promise.resolve(item.pages) });
    // (a helper's chapter that gives no length — a source whose chapter list doesn't say — is asked by its own ref; an
    // installed source's item or chapter, the desktop app)
    const given = Number((chapter ?? item).length) || 0;
    const installed = !own && !given && await engine.runsInstalled(source);
    const [count, cover, link] = await Promise.all([own ? valuesOf(source, ref).values.then((v) => v.length)
      : given ? given : installed ? engine.length(source, ref) : !chapter ? 0 : engine.item(source, ref).then((it) => Number(it?.length) || 0),
      Promise.resolve(held).catch(() => null).then((blob) => blob ?? (item.cover ? engine.cover(source, item.cover).then(({ bytes, type }) => new Blob([bytes], { type })) : null)).catch(() => null),
      engine.link(source, ref).catch(() => null)]);
    if (!count) throw new BackendError('changed', `${source} ${ref}: no pages`);
    const gid = await library.galleries.resolveSource(ref, source);
    if (await made(gid)) return gid;   // made meanwhile, in another window
    await library.galleries.create(gid, { ...metaOf(source, ref, link, item, chapter), numPages: count }, { temp: true });
    if (cover) await library.covers.put(gid, cover, { role: 'gallery' }).catch(() => {});
    return gid;
  }

  // The metadata a gallery read from a source carries (its page count apart): its tags, title in Japanese and when it
  // was posted as the item's details give them in the library's terms, else its tags as plain tags.
  const metaOf = (source, ref, link, item, chapter) => ({
    isStub: false,   // (the placeholder resolveSource made is the gallery now)
    source, sourceId: ref, ...(link ? { sourceUrl: String(link) } : {}),
    title: titleOf(chapter ? `${item.title} - ${chapter.title}` : item.title, chapter ? '' : item.details?.japanese),
    tags: Array.isArray(item.details?.tags)
      ? item.details.tags.filter((tg) => tg?.type && tg?.name).map((tg) => ({ type: String(tg.type), name: String(tg.name) }))
      : (item.tags || []).map((name) => ({ type: 'tag', name: String(name) })),
    ...(!chapter ? versionsIn(item) : {}),
    ...(chapter?.kind === 'volume' ? { kind: 'volume' } : {}),
    ...(!chapter && Number(item.details?.posted) > 0 ? { uploadDate: Number(item.details.posted) } : {}),
    ...(chapter?.language ? { seriesSourceLanguage: String(chapter.language) } : {}),
    ...(chapter ? { seriesSourceId: String(item.ref), seriesTitle: titleOf(item.title), seriesSourceCover: item.cover ?? null, joinsSeries: true } : {}),
    ...((chapter ?? item).extra !== undefined ? { sourceMetadata: (chapter ?? item).extra } : {}),
    ...(chapter && item.extra !== undefined ? { seriesSourceMetadata: item.extra } : {}),
    ...(item.versions ? { sourceVersions: item.versions } : {}),
  });
  const made = async (gid) => {
    const [meta, stat] = await Promise.all([library.meta.get(gid), library.galleries.get(gid)]);
    return !!(meta && !meta.isStub && stat);
  };

  async function holdNow(source, ref, item, chapter) {
    const [found] = await library.galleries.findSource([ref], source);
    let gid = found?.gid;
    if (!gid) {
      const link = await engine.link(source, ref).catch(() => null);
      gid = await library.galleries.resolveSource(ref, source);
      if (!await made(gid)) await library.galleries.create(gid, metaOf(source, ref, link, item, chapter));
    }
    // (one read meanwhile, made temporary, is the library's all the same)
    await library.galleries.keep(gid);
    return gid;
  }

  // Page `n` of gallery `gid` (item `ref` of `source`) fetched through the engine and stored as any page arriving is
  // (api.pages.put under local://<gid>/<n>.<type>, then PAGE_STORED): resolves its key, or null when `live()` says
  // no more once the picture came, or the gallery is gone (deleted meanwhile: the put is refused, `existing`, so a
  // page late for it never makes it again). A page not found with values kept FRESH or longer is asked once more
  // with fresh ones.
  async function fetchPage(gid, source, ref, n, live = () => true) {
    let entry = valuesOf(source, ref);
    let picture;
    try { picture = await engine.page(source, (await entry.values)[n - 1]); } catch (e) {
      if (e?.code !== 'not-found' || now() - entry.at < FRESH) throw e;
      entry = valuesOf(source, ref, entry);
      picture = await engine.page(source, (await entry.values)[n - 1]);
    }
    if (!live()) return null;
    const url = `local://${gid}/${n}.${extOfType(picture.type) || 'jpg'}`;
    try {
      await library.pages.put(gid, n, new Blob([picture.bytes], { type: picture.type }), { key: url, mediaId: gid, existing: true });
    } catch (e) {
      if (e?.code === 'not-found') return null;
      throw e;
    }
    signal({ type: 'PAGE_STORED', galleryId: gid, pageNum: n, url });
    return url;
  }

  // The gallery `chapter` of `item` (or `item` itself, a single work) is, made temporary when the library has none.
  function open(source, item, chapter = null, { cover = null } = {}) {
    let ref;
    try { ref = refOf(chapter ? chapter.ref : item.ref); } catch (e) { return Promise.reject(e); }
    const key = keyOf(source, ref);
    if (!opening.has(key)) opening.set(key, make(String(source), ref, item, chapter, cover).finally(() => opening.delete(key)));
    return opening.get(key);
  }

  // The library's own gallery for `chapter` of `item`, made when there is none (a series downloaded).
  function hold(source, item, chapter) {
    let ref;
    try { ref = refOf(chapter.ref); } catch (e) { return Promise.reject(e); }
    const key = keyOf(source, ref);
    const before = opening.get(key) || Promise.resolve();
    const mine = before.catch(() => {}).then(() => holdNow(String(source), ref, item, chapter));
    opening.set(key, mine);
    mine.finally(() => { if (opening.get(key) === mine) opening.delete(key); }).catch(() => {});
    return mine;
  }

  // hold for many chapters of `item` at once: those the library has no gallery of made in ONE write (api.galleries
  // makeSource), a temporary one kept, one held already answered. Resolves their ids, in order.
  async function holdAll(source, item, chapters) {
    source = String(source);
    const refs = chapters.map((c) => refOf(c.ref));
    const found = new Map((await library.galleries.findSource(refs, source)).map((f) => [String(f.ref), f]));
    for (const f of found.values()) if (f.temp) await library.galleries.keep(f.gid);
    const fresh = chapters.filter((c, i) => !found.has(refs[i]));
    const metas = await Promise.all(fresh.map(async (c) => ({ ref: refOf(c.ref), meta: metaOf(source, refOf(c.ref), await engine.link(source, refOf(c.ref)).catch(() => null), item, c) })));
    const made = new Map(metas.length ? (await library.galleries.makeSource(source, metas)).map((gid, i) => [metas[i].ref, String(gid)]) : []);
    return refs.map((ref) => String(found.get(ref)?.gid ?? made.get(ref)));
  }

  // Fetching around the reader in this window, until the returned stop.
  function follow() {
    let at = null, stopped = false, busy = 0, queue = [], told = null;
    // gid → { stored: Promise<Set<page>>, total: Promise<its numPages, or 0>, asked: Set<page> (this reader's, fetched or
    // tried), broken (its page values couldn't be read) }
    const galleries = new Map();
    const galleryOf = (gid) => {
      if (!galleries.has(gid)) {
        galleries.set(gid, { asked: new Set(), broken: false,
          stored: library.pages.list(gid).then((list) => new Set(list.map((p) => p.pageNum)), () => new Set()),
          total: library.meta.get(gid).then((meta) => Number(meta?.numPages) || 0, () => 0) });
      }
      return galleries.get(gid);
    };

    async function fetchOne({ gid, source, ref, n }, g) {
      const stored = await g.stored;
      if (await library.pages.has(gid, n)) { stored.add(n); return; }
      const url = await fetchPage(gid, source, ref, n, () => !stopped);
      if (url) stored.add(n);
    }
    function pump() {
      while (!stopped && busy < AT_ONCE && queue.length) {
        const job = queue.shift(), g = galleryOf(job.gid);
        g.asked.add(job.n);
        busy++;
        fetchOne(job, g).catch(() => {}).finally(() => { busy--; pump(); });
      }
    }
    async function moved({ galleryId, source, sourceRef, page }) {
      queue = [];
      // (asked at each position: a site's page learns only after it starts that the sources are reached)
      if (!engine.sources().some((s) => s.id === source)) {
        at = null;
        if (!await engine.runsInstalled(source) || stopped) return;
        told = { source: String(source), gid: String(galleryId) };
        engine.read(source, galleryId, page, await ahead()).catch(() => {});
        return;
      }
      const here = at = { gid: String(galleryId), source: String(source), ref: String(sourceRef), page: Number(page) };
      const g = galleryOf(here.gid);
      if (g.broken) return;
      // The pages its reader lays out (its numPages), or as many as the source lists; the values are asked for only
      // when one near is missing.
      const [stored, total, each] = await Promise.all([g.stored, g.total, ahead()]);
      const missing = (count) => around(here.page, count, each).filter((n) => !stored.has(n) && !g.asked.has(n));
      if (stopped || at !== here || (total && !missing(total).length)) return;
      let values;
      try { values = await valuesOf(here.source, here.ref).values; } catch { g.broken = true; return; }
      if (stopped || at !== here) return;
      queue = missing(Math.min(total || Infinity, values.length)).map((n) => ({ gid: here.gid, source: here.source, ref: here.ref, n }));
      pump();
    }

    const off = observe((msg) => { if (!stopped && msg?.type === 'EXT_READER_POSITION') moved(msg); });
    return () => {
      stopped = true; queue = []; off();
      if (told) engine.leave(told.source, told.gid).catch(() => {});
    };
  }

  return { open, hold, holdAll, follow, fetchPage, values: (source, ref) => valuesOf(String(source), String(ref)).values };
}

export const { open, hold, holdAll, follow, fetchPage, values } = createReading({ engine: browse });
