// browse-series.js — a built-in source's chapters that the library holds, as one series of the library (the library's
// own series, planned by series-plan.js through api.series.*, as any series is), and a series downloaded from Browse.
// A source the desktop app runs installed (browse.js runsInstalled) has its chapters joined the same way. Knows no
// source.
//
// A chapter read or downloaded from Browse carries what its series is at the source (browse-read.js: seriesSourceId,
// seriesTitle, seriesSourceCover) and `joinsSeries`, the mark of a chapter still to join that series here. A temporary
// chapter is in no series: only the library's own chapters join.
//
// settle(source, seriesRef, item?) — the series made whole as the source lists it (item(seriesRef).chapters: asked of
// the engine when not given, kept KEPT), once a chapter of it is marked or the library holds a series of it:
//   - every chapter of the list the library has no gallery of (or only a temporary one) made the library's, marked
//     (browse-read.js holdAll: in one write, a temporary one kept), so a locked one keeps its place and name and an empty one can be
//     downloaded from its row;
//   - the marked ones joined to the library series a held chapter of it is in already, all in one command as any
//     gallery is attached (api.series.attach, each titled as the source titles the chapter, its mark cleared), then
//     moved to their places in the source's order among the series' chapters in one more (api.series.reorder: the
//     rest stay as they are, a hand's order included);
//   - else the marked ones make the series, attached to the first in the source's order (its seriesTitle, the
//     series' title at the source, is the series'; its own chapter titled as the source titles it) and placed as
//     above: one kept chapter makes its series;
//   - each chapter of it listed with the number, language and groups the source says, and locked as it says now
//     (api.series.setFields): a locked one that opened (free
//     now, or the person signed in) is an empty chapter, an empty one the source now locks is locked; one the library
//     holds pages of is never locked, and none is dropped because the source no longer lists it.
// The languages the source has it in (item.languages) are listed as its versions (api.series.setVersions). Its list is the
// chapters in the languages chosen; a marked chapter in another has that language's list joined to it (join).
// The mark is then cleared, so a chapter taken out of its series by hand (or left alone when its series dissolves)
// stays out. A series whose head is one of its chapters and has no cover of its own is given the source's (the
// engine's cover, stored as served, role 'series'). Settles of one series run one at a time in this page; a series
// command another page's settle made meanwhile refuses what no longer applies ('invalid'), and the settle is made
// again from what the library holds then. Nothing it does holds up or fails a keep: a chapter that can't join now
// (the source unreachable) keeps its mark and joins when its series is next settled. A temporary chapter (only read)
// starts nothing.
//
// join(gid) — settle the series of gallery `gid`, when it is a marked chapter: told of every keep (api.onKept). One of a
// source this window reaches neither way has its keep told to whoever supplies that source (EXT_KEPT: which gallery, of
// which source), who may settle it from what they know of the series.
//
// load(owner, language) — the chapters the source has in `language` of the series `owner` is the first gallery of, joined to
// it as a settle joins any: listed empty, no page asked. A single work's version is a work of its own at the source
// (item.others): its gallery made as Read makes it (its cover and page count, no page), kept, and joined. Resolves whether the source could be asked: here, or by whoever
// supplies it (EXT_VERSION).
//
// download(source, item, chapters?, quality?, from?) — chapters of `item` (every one not locked, unless given) made the library's
// (browse-read.js holdAll: those not read yet made as library galleries in one write, temporary ones kept), its series settled, and
// the app's own download job started for each that lacks pages, in the source's order (they run one at a time per
// source, browse-download.js; an installed source's take their turns on its queue; `from`, a page by a chapter's ref, where only its pages from that one on are wanted). Resolves how many were started. A helper's chapters are each made as Read makes them and
// their download's intent forwarded (CACHE_ALL_PAGES), nothing settled or run here.
import * as api from './api.js';
import * as browse from './browse.js';
import { holdAll, open } from './browse-read.js';
import { available, request } from './ext-bridge.js';
import * as platform from './platform.js';
import { memberFields, sameFields } from './storage/series-members.js';
import { submitJob } from './submit-job.js';

// How long an item's chapters, once asked, are taken as the source's (as the engine keeps a list's answer).
const KEPT = 5 * 60_000;
const TRIES = 3;
// How long whoever supplies a source has to list a series in one more language, once it is known to be there.
const LOAD = 120_000;

const _id = (v) => String(v);
const keyOf = (source, ref, language = null) => JSON.stringify([_id(source), _id(ref), ...(language ? [language] : [])]);
// Item `item` with the chapters of `more` it doesn't list after its own.
export const joinedItem = (item, more) => { const has = new Set((item.chapters || []).map((c) => _id(c.ref))); return { ...item, chapters: [...(item.chapters || []), ...(more.chapters || []).filter((c) => !has.has(_id(c.ref)))] }; };
const owns = (meta) => Array.isArray(meta?.chapters) && meta.chapters.length > 1;
// A gallery with every page it should have.
const whole = (g) => Number(g?.numPages) > 0 && (Number(g?.count) || 0) >= Number(g.numPages);

export function createSeries({ engine, reading, library = api, start = (gid, source, quality, from) => submitJob('download', { galleryId: gid, source, ...(quality ? { quality } : {}), ...(from ? { from } : {}) }),
  forward = (gid, source, quality, from) => platform.rpc({ type: 'CACHE_ALL_PAGES', galleryId: gid, source, ...(quality ? { quality } : {}), ...(from ? { from } : {}) }),
  tell = (gid, source) => request({ type: 'EXT_KEPT', galleryId: gid, source }),
  loadElsewhere = async (gid, source, language) => ((await available()) ? request({ type: 'EXT_VERSION', galleryId: gid, source, language }, LOAD) : null), now = Date.now }) {
  const known = new Map();   // keyOf(source, ref) → { at, item }
  const lines = new Map();   // keyOf(source, ref) → the end of its settles (a promise)

  // Whether this window's engine reads source `id` itself: one of the app's own, or one the desktop app runs installed.
  const reached = async (id) => engine.sources().some((s) => s.id === _id(id)) || !!await engine.runsInstalled(id);
  const remember = (source, ref, item, language = null) => { known.set(keyOf(source, ref, language), { at: now(), item }); };
  // The item, its chapters in `language` after its own where one is asked.
  async function itemOf(source, ref, language = null) {
    const kept = known.get(keyOf(source, ref, language));
    if (kept && now() - kept.at < KEPT) return kept.item;
    const item = language ? joinedItem(await itemOf(source, ref), await engine.item(source, ref, { language })) : await engine.item(source, ref);
    remember(source, ref, item, language);
    return item;
  }

  // The chapters of `item` the library holds (not temporary), in the source's order: { gid, at, title, meta, count }.
  async function heldOf(source, ref, item) {
    const listed = item.chapters || [];
    const at = new Map(listed.map((c, i) => [_id(c.ref), i]));
    const found = (await library.galleries.findSource([...at.keys()], source)).filter((f) => !f.temp);
    const shown = await library.galleries.byIds(found.map((f) => f.gid));
    const held = await Promise.all(found.map(async (f, i) => ({ gid: _id(f.gid), at: at.get(_id(f.ref)), title: String(listed[at.get(_id(f.ref))].title ?? ''),
      meta: await library.meta.get(f.gid), count: Number(shown[i]?.count) || 0 })));
    return held.filter((c) => c.meta && _id(c.meta.seriesSourceId ?? '') === ref).sort((a, b) => a.at - b.at);
  }

  // `joined` (held chapters just attached, in the source's order) each moved to its place in the owner's list: after
  // the nearest chapter before it at the source, else before the nearest after it. Resolves the series' owner then.
  async function place(owner, joined, held) {
    const list = ((await library.meta.get(owner))?.chapters || []).map((c) => _id(c.id));
    const at = new Map(held.map((c) => [c.gid, c.at]));
    const moving = new Set(joined.map((c) => c.gid));
    const next = list.filter((id) => !moving.has(id));
    for (const c of joined) {
      const before = next.map((id, i) => [id, i]).filter(([id]) => at.has(id) && at.get(id) < c.at).at(-1);
      const after = next.findIndex((id) => at.has(id) && at.get(id) > c.at);
      next.splice(before ? before[1] + 1 : after >= 0 ? after : next.length, 0, c.gid);
    }
    if (next.every((id, i) => id === list[i])) return owner;
    await library.series.reorder(owner, next);
    return next[0];
  }

  async function settleNow(source, ref, item) {
    const listed = item.chapters || [];
    const inSeries = (c) => !!c.meta.parentId || owns(c.meta);
    let held = await heldOf(source, ref, item);
    if (!held.some((c) => c.meta.joinsSeries || inSeries(c))) return;
    // Every chapter listed that the library has none of made now, marked to join.
    const have = new Set(held.map((c) => c.at));
    const missing = listed.filter((c, i) => !have.has(i));
    if (missing.length) await reading.holdAll(source, item, missing);
    if (missing.length) held = await heldOf(source, ref, item);
    // Locked, as the source says now, unless the library holds pages of it.
    const locked = (c) => !!listed[c.at].locked && !c.count;
    const marked = held.filter((c) => c.meta.joinsSeries);
    const loose = marked.filter((c) => !inSeries(c));
    const first = held.find(inSeries);
    let owner = first ? _id(first.meta.parentId || first.gid) : loose[0]?.gid;
    if (!owner) return;
    const joined = loose.filter((c) => c.gid !== owner);
    // (all in one command: one write of the owner's list, each chapter's own with its mark cleared)
    if (joined.length) await library.series.attach(owner, joined.map((c) => ({ id: c.gid, title: c.title, ...memberFields({ ...listed[c.at], locked: locked(c) }) })));
    if (item.languages?.length) await library.series.setVersions(owner, { add: item.languages.map((language) => ({ language })) });
    // The head's own entry, titled as the source titles it, while it still carries the mark: in a series made now, and in
    // one whose making was cut short before its marks were cleared.
    const head = marked.find((c) => c.gid === owner);
    if (head) await library.series.setChapterTitle(owner, owner, head.title);
    // (in place even in a series just made: another page may have attached a chapter to it meanwhile)
    if (joined.length) owner = await place(owner, joined, held);
    // (its kind stays: the person may have made a chapter a volume)
    // (when it was posted too, once said: a site that says "3 hours ago" says another time each time)
    const said = (c) => { const { kind: _, posted, ...fields } = memberFields(listed[c.at]); return { ...fields, ...(posted && !entries.get(c.gid)?.posted ? { posted } : {}), locked: locked(c) }; };
    const entries = new Map(((await library.meta.get(owner))?.chapters || []).map((c) => [_id(c.id), c]));
    const changed = held.filter((c) => entries.has(c.gid) && !sameFields(entries.get(c.gid), { ...entries.get(c.gid), ...said(c) }));
    if (changed.length) await library.series.setFields(owner, Object.fromEntries(changed.map((c) => [c.gid, said(c)])));
    // (the joined ones' marks went with their attach)
    const attached = new Set(joined.map((c) => c.gid));
    for (const c of marked) if (!attached.has(c.gid)) await library.galleries.mutate(c.gid, { joinsSeries: null }, { touch: false, onlyIfExists: true });
    if (item.cover && held.some((c) => c.gid === owner) && !(await library.covers.get(owner, { seriesOnly: true }))) {
      const cover = await engine.cover(source, item.cover).catch(() => null);
      if (cover) await library.covers.put(owner, new Blob([cover.bytes], { type: cover.type }), { role: 'series' }).catch(() => {});
    }
  }

  function settle(source, ref, item = null, language = null) {
    source = _id(source); ref = _id(ref);
    if (item) remember(source, ref, item);
    const key = keyOf(source, ref);
    const mine = (lines.get(key) || Promise.resolve()).catch(() => {}).then(async () => {
      if (!await reached(source)) return;   // nothing reaches the source here: later
      const chapters = item && !language ? item : await itemOf(source, ref, language);
      for (let tries = 1; ; tries++) {
        try { return await settleNow(source, ref, chapters); } catch (e) {
          if (e?.code !== 'invalid' || tries >= TRIES) throw e;
        }
      }
    });
    lines.set(key, mine);
    mine.finally(() => { if (lines.get(key) === mine) lines.delete(key); }).catch(() => {});
    return mine;
  }

  async function join(gid) {
    const meta = await library.meta.get(gid);
    if (!meta?.joinsSeries || !meta.seriesSourceId) return;
    if (await reached(meta.source)) {
      const listed = await itemOf(meta.source, meta.seriesSourceId);
      const other = meta.seriesSourceLanguage && !listed.chapters?.some((c) => _id(c.ref) === _id(meta.sourceId));
      await settle(meta.source, meta.seriesSourceId, null, other ? meta.seriesSourceLanguage : null);
    }
    else await tell(_id(gid), _id(meta.source));
  }

  async function load(owner, language) {
    const list = (await library.series.resolve(owner))?.chapters ?? [{ id: owner }];
    const metas = await Promise.all(list.map((c) => library.meta.get(c.id)));
    const of = metas.find((m) => m?.seriesSourceId != null);
    const work = of ? null : metas.find((m) => m?.source && m.sourceId != null);
    if (!of && !work) return false;
    const source = _id((of ?? work).source);
    if (!await reached(source)) return !!(await loadElsewhere(_id(owner), source, language))?.ok;
    if (work) {
      const other = (await itemOf(source, _id(work.sourceId))).others?.find((o) => o.language === language);
      if (!other) return false;
      const version = await itemOf(source, _id(other.ref)), gid = _id(await reading.open(source, version));
      await library.galleries.keep(gid);
      await library.series.attach(owner, [{ id: gid, title: version.title, language }]);
      return true;
    }
    await settle(of.source, of.seriesSourceId, null, language);
    return true;
  }

  async function download(source, item, chapters = (item.chapters || []).filter((c) => !c.locked), quality, from = new Map()) {
    source = _id(source);
    // A helper's source: each chapter's gallery made as Read makes it, and the download's intent forwarded, as any
    // download of a gallery not of the app's own sources is (services.js CACHE_ALL_PAGES). One the desktop app runs
    // installed is the app's own.
    if (!await reached(source)) {
      let forwarded = 0;
      for (const chapter of chapters) if ((await forward(await reading.open(source, item, chapter), source, quality, from.get(chapter.ref)))?.ok) forwarded++;
      return forwarded;
    }
    remember(source, _id(item.ref), item);
    const gids = await reading.holdAll(source, item, chapters);
    await settle(source, item.ref, item).catch(() => {});
    const shown = await library.galleries.byIds(gids);
    let started = 0;
    for (const [i, gid] of gids.entries()) {
      if (whole(shown[i])) continue;
      if ((await start(gid, source, quality, from.get(chapters[i].ref))) != null) started++;
    }
    return started;
  }

  return { settle, join, load, download };
}

export const { settle, join, load, download } = createSeries({ engine: browse, reading: { holdAll, open } });
