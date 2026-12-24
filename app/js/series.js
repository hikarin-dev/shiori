// series.js — grouping standalone galleries into an ordered series of chapters.
//
// Each chapter stays a fully self-contained gallery (its own images, metadata, translation, study
// layers, cover). A "series" is a thin layer on top: the FIRST chapter's gallery owns the series
// and keeps its galleryId. The owner's metadata carries the ordered `chapters` list (the single
// source of truth for order + titles, chapters[0] being the owner itself) plus `seriesTags`, the
// searchable/display tag rollup for the series. Every chapter's own `tags` remain untouched; every
// other member's metadata carries `parentId` pointing back at the owner. db.js keeps a denormalized
// aggregate (chapterCount / aggPages / aggSize) on the owner's stat record for O(1) card rendering.
// A chapter with no pages is an empty chapter (it can still be downloaded); one whose list entry says
// `locked` (its source won't let it be read: series-plan.js planChapterFields) only keeps its place and
// name — never read, never downloaded, not counted among the series' chapters.
//
// What each change does is planned in series-plan.js and applied by the library in one
// transaction, so `chapters`, every `parentId` and the series totals change together or not at all.

import * as api from './api.js';
import { memberKind } from './gallery-model.js';
import { membersOf, shownVersion, versionKey, versionsOf } from './storage/series-members.js';
import { normalizeTitle, seriesTitleObject, editKeyForLang } from './titles.js';
export { RATINGS, unionTags, canDetachChapter } from './series-plan.js';

const _id = (v) => String(v);

// Resolve the series any gallery belongs to. Returns null for a standalone gallery.
// { ownerId, chapters:[{id,title,…series-members.js memberFields}], versions, version, seriesTitle, currentId } — `currentId` is the queried gallery.
export function resolveSeries(galleryId) {
  return api.series.resolve(galleryId);
}

// A chapter's own number from its source (a chapter-list entry's `number`: 23.5, "10.5", 0) as a
// label, decimals kept; null when the source gave none — a series merged by hand — so callers fall
// back to the chapter's position. Never a position: an extra (23.5) would shift every later one.
export function chapterNumberLabel(chapter) {
  const raw = chapter?.number;
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : (String(raw).trim() || null);
}

// How many chapters a series has, counted as readers count them: each whole-numbered chapter once,
// the extras apart — the decimal ones (23.5) and a chapter 0 (a prologue or one-shot ahead of the
// story). A chapter without a number counts as a chapter (of the version with the most of them, where there are several:
// storage/series-members.js); volumes and locked chapters aren't chapters.
export function chapterTally(chapters) {
  const wholes = new Set(), extras = new Set(), unnumbered = new Map();
  for (const c of chapters || []) {
    if (memberKind(c) === 'volume' || c?.locked) continue;
    const n = c?.number == null || c.number === '' ? NaN : Number(c.number);
    if (!Number.isFinite(n)) unnumbered.set(versionKey(c), (unnumbered.get(versionKey(c)) || 0) + 1);
    else if (Number.isInteger(n) && n !== 0) wholes.add(n);
    else extras.add(n);
  }
  return { chapters: wholes.size + Math.max(0, ...unnumbered.values()), extras: extras.size };
}

// The members of `series` (resolveSeries) that are read, downloaded or listed together: those of the version the person
// chose of it, else of its first, in the language `lang` where there is one. With `gid`, a member another version has: that
// version's.
export function shownMembers(series, lang, gid = null) {
  const order = [lang], versions = versionsOf(series.chapters, series.versions, order);
  const shown = membersOf(series.chapters, shownVersion(versions.filter((v) => !v.empty), series.version), order);
  if (gid == null || shown.some((c) => _id(c.id) === _id(gid))) return shown;
  return versions.filter((v) => !v.every).map((v) => membersOf(series.chapters, v, order)).find((list) => list.some((c) => _id(c.id) === _id(gid))) ?? shown;
}

// Merge `childId` into the series owned by `ownerId` as its next chapter (the owner keeps its id).
// A child that is itself a series is flattened in. `opts.title` overrides the chapter title.
export function mergeIntoSeries(ownerId, childId, opts = {}) {
  return api.series.attach(ownerId, childId, opts);
}

// Remove one chapter from a series: `deleteImages` deletes its gallery, otherwise it becomes a
// standalone gallery again. Resolves false when it can't be detached (a chapter with no pages).
export function removeChapter(ownerId, childId, { deleteImages = false } = {}) {
  return api.series.remove(ownerId, childId, { deleteImages });
}

// A new chapter order (ids in the desired order). If the head changes, ownership moves.
export function reorderChapters(ownerId, orderedIds) {
  return api.series.reorder(ownerId, orderedIds);
}

// One chapter's optional title.
export function setChapterTitle(ownerId, chapterId, title) {
  return api.series.setChapterTitle(ownerId, chapterId, title);
}

// Set the series title for the given app language (Japanese UI edits `japanese`, everything else
// edits `english`). The other languages are preserved, so switching the app language shows/edits
// the matching variant with an English fallback.
export async function setSeriesTitle(ownerId, langCode, value) {
  ownerId = _id(ownerId);
  const meta = await api.meta.get(ownerId);
  const cur = seriesTitleObject(meta?.seriesTitle) || { english: '', japanese: '', pretty: '' };
  cur[editKeyForLang(langCode)] = value || '';
  await api.galleries.mutate(ownerId, { seriesTitle: cur });
}

// Set a standalone gallery's OWN title for the given app language — the mirror of setSeriesTitle
// but writing the gallery's `title` object, so a non-series gallery's title is editable too. Other
// languages are preserved.
export async function setGalleryTitle(galleryId, langCode, value) {
  galleryId = _id(galleryId);
  const meta = await api.meta.get(galleryId);
  const cur = normalizeTitle(meta);
  cur[editKeyForLang(langCode)] = value || '';
  await api.galleries.mutate(galleryId, { title: cur });
}
