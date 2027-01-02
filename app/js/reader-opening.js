// reader-opening.js — what the reader reads before it shows a gallery's first page (its opening): its settings,
// the gallery's chapters (a series is read as one), each chapter's page list and metadata, each page's pixel size
// in the chapter opened, where the person left off, the study data when the view draws from it, and the first
// page itself, read and decoded. All of it read together, each read as soon as what it needs is known
// (reader-spec §4, "Opening").
//
// Read by the reader as it starts, or ahead of it (`warmOpening`), from a page the reader is about to be opened
// from: a link to it pressed, or rested on (the overview's Read, its cover, a chapter, a page tile). The reader
// then takes what was read (`takeOpening`) instead of asking the library again, and shows its first page as it
// draws. Only one opening is held at a time, in memory only (the first page's picture, its object URL and its
// decode): it is let go when the reader takes it, when another is read ahead, when the person goes elsewhere
// (`dropOpening`), when the page is hidden, after OPENING_KEEP_MS not taken, and when its gallery changes in a way
// the opening shows (a page stored, a translation done).
//
// The reader's rules for its opening are here, once: which chapters a gallery is read with, how many pages each
// has, the view it opens in, and which picture of a page that view shows.
import * as api from './api.js';
import * as platform from './platform.js';
import { getLang } from './i18n.js';
import { resolveSeries, chapterNumberLabel, shownMembers } from './series.js';
import { memberKind } from './gallery-model.js';
import { canDownload } from './sites.js';
import { resumeAt } from './storage/personal.js';
import { translationView } from './page-image.js';
import { imageToBlob } from './image-util.js';
import { studyFace, studyOriginalFace } from './study-fonts.js';

// The reader's settings, read as it starts.
export const READER_SETTINGS = ['readerMode', 'readerLastPageMode', 'readerThumbsOpen', 'readerThumbHeight', 'readerPageZoom', 'readerFitMode', 'readerFitMaxWidth', 'readerDirection', 'readerNavDirection', 'readerPageDirection', 'readerCoverOffset', 'readerDebugLoaded', 'readerDisplaySize', 'readerAutoScrollSpeed', 'readerDim', 'readerPageGap', 'readerProgressPosition', 'readerView', 'readerTranslateDisplay', 'readerStudyDisplay', 'readerStudyOriginal', 'readerStudySrcFont', 'readerFurigana', 'readerChapterDivider', 'readerStripMode', 'readerAutoBarPosition', 'readerAutoPauseOnUp', 'readerSkipOverview', 'readerSmoothScroll', 'readerTapPages', 'readerTapStrip', 'readerTapOverlay'];

// An opening read ahead and not taken is let go after this long.
export const OPENING_KEEP_MS = 20000;

// The chapters gallery `gid` is read with: a series is read one version at a time (series.js shownMembers: the one
// shown, or the one `gid` is of), and one kind of member at a time (the chapters, or the
// volumes: whichever `gid` is), a locked chapter never (it keeps its number, as in the overview, but is in neither
// the list nor the way on or back); a gallery of its own alone.
// `members`: how many the series has of that kind, locked ones included (the "of N" in the reader's labels).
export function chapterRefs(series, gid) {
  gid = String(gid);
  if (!series) return { refs: [{ id: gid, num: 1, title: '' }], members: 1 };
  const list = shownMembers(series, getLang(), gid);
  const readKind = memberKind(list.find(c => String(c.id) === gid));
  const members = list.filter(c => memberKind(c) === readKind);
  const refs = members.map((c, i) => ({ id: String(c.id), num: chapterNumberLabel(c) ?? i + 1, title: c.title || '', kind: readKind }))
    .filter((c, i) => !members[i].locked);
  return { refs, members: members.length };
}

// A chapter's pages, from its page list (key-only, no image bytes) and its metadata. Metadata gives the true
// total; the pages the library holds fill their fixed slots (the first of two keys for one page answers, as in
// the library), every gap a placeholder until its page arrives. With no declared total, a chapter holds up to its
// highest page held. With nothing held either, a chapter of a series reads as one loading page (where something
// fetches for it), a gallery of its own does when it can still be downloaded, and has nothing to show if not (nor
// has a chapter whose gallery is gone): `count` 0.
export function chapterPages(list, meta, inSeries) {
  const held = new Map();
  let highest = 0;
  for (const { pageNum, url } of list || []) {
    if (!held.has(pageNum)) held.set(pageNum, url);
    highest = Math.max(highest, pageNum);
  }
  const declared = Number(meta?.numPages);
  const total = Number.isSafeInteger(declared) && declared > 0 ? declared : 0;
  const count = Math.max(highest, total) || ((inSeries && meta) || canDownload(meta) ? 1 : 0);
  return { held, total, count };
}

// The view the reader opens in, from its settings and whether any chapter has a translation: the one saved (a
// translation view of a gallery with none opens off), else the translation where there is one. A view that draws
// from the study data (study, or a translation) reads it before the first page, so the page's text comes with it.
export function openingView(saved, translated) {
  let view = saved?.readerView;
  if (view === 'translate' && !translated) view = 'off';
  if (!view) view = translated ? 'translate' : 'off';
  const display = saved?.readerTranslateDisplay === 'text' ? 'text' : 'image';
  const studyFirst = saved?.readerView === 'study' || saved?.readerView === 'translate' || (!saved?.readerView && translated);
  return { view, display, studyFirst };
}

// Which picture of a page the view shows: 'o' its original; 't' its translation (`translated`: the translation
// view, and not study, which shows the clean original), as an image; 'b' its translation as text, over the
// text-free page. `pageSource` is that picture of the page's record: a page without a translation of either kind
// falls back to its original rather than showing nothing.
export const pageVariant = (translated, display) => (translated && display === 'text' ? 'b' : translated ? 't' : 'o');
export function pageSource(record, translated, display) {
  const original = record.blob ?? record.dataUrl;
  if (!translated) return original;
  const { source } = translationView({ translated: record.translated != null, bg: record.studyBg, bubbles: record.bubbles }, display);
  return source === 'translated' ? record.translated : source === 'bg' ? record.studyBg : original;
}

// The opening of gallery `gid` at `page` (the address's ?page: a number, 'last', or '' for where the person left
// off), read now. `opened`: whether the library has the gallery (its metadata read). `ready`: everything but the
// first page's decode, or null where the library hasn't the gallery:
//   { saved, series, refs and members (chapterRefs), lists, metas, pages (each chapter's chapterPages), dims (the
//     opened gallery's page sizes), start (index into refs of the chapter opened, -1: nothing to show), within (its
//     page number), view (openingView), study (chapter id → its study list, where the view reads it first; else
//     null), first (the first page: { gid, pageNum, url, variant, record, src (its object URL, '' where it has
//     none), decoded (a promise of the decoded <img>, null where it couldn't be) }, or null), translating (by
//     chapter: its translation under way, not yet finished) }.
// What is the gallery's, not the page's, may come from another opening of the same gallery (`gallery`: its
// `gallery`). The first page's object URL and decode are the opening's until a reader takes them, and are let go
// with it otherwise.
export function readOpening(gid, page = '', gallery = readGallery(String(gid))) {
  gid = String(gid);
  page = String(page || '');
  const opening = { gid, page, gallery, opened: gallery.opened, ready: null, src: '', img: null, taken: false, dropped: false };
  opening.ready = (async () => {
    const g = await gallery.base;
    if (!g) return null;
    let within = 1, first = null;
    if (g.start >= 0) {
      const count = g.pages[g.start].count;
      within = page.toLowerCase() === 'last' ? count
        : page ? Math.max(1, Math.min(count, parseInt(page, 10) || 1))
        : resumeAt(await api.personal.get(g.refs[g.start].id).catch(() => null), count);
      const url = g.pages[g.start].held.get(within);
      const study = g.view.view === 'study';
      const clean = study && g.saved.readerStudyOriginal === 'text' && g.saved.readerStudyDisplay === 'text';
      if (url) first = readFirst(opening, g.refs[g.start].id, within, url, g.view.view === 'translate', g.view.display, study, clean);
    }
    const [study, dims, firstPage] = await Promise.all([g.study, g.dims, first]);
    return { ...g, study, dims, within, first: firstPage };
  })();
  return opening;
}

// What an opening reads of the gallery itself, whichever page it opens at: `base` the gallery's chapters and the
// settings (its page sizes and study lists still promises), or null where the library hasn't it.
function readGallery(gid) {
  const saved = platform.kv.get(READER_SETTINGS);
  const meta = api.meta.get(gid);   // (answering whether the library opens, and the gallery's own metadata)
  const opened = meta.then(() => true, () => false);
  const base = (async () => {
    if (!await opened) return null;
    let series = null;
    try { series = await resolveSeries(gid); } catch {}
    const { refs, members } = chapterRefs(series, gid);
    const dims = api.pages.dimensions(gid).catch(() => ({}));
    const [lists, metas] = await Promise.all([
      Promise.all(refs.map(c => api.pages.list(c.id).catch(() => []))),
      Promise.all(refs.map(c => (c.id === String(gid) ? meta : api.meta.get(c.id)).catch(() => null))),
    ]);
    const pages = refs.map((c, i) => chapterPages(lists[i], metas[i], !!series));
    // The chapter ?g asks for; one with nothing to show falls back to the first that has.
    let start = refs.findIndex((c, i) => c.id === gid && pages[i].count);
    if (start < 0) start = pages.findIndex(p => p.count);
    const shown = refs.filter((c, i) => pages[i].count).map(c => c.id);
    // a chapter whose translation is still under way: its view offered, showing what is translated so far
    const [settings, translating] = await Promise.all([saved, Promise.all(refs.map((c, i) => (metas[i]?.translated || !pages[i].count ? false
      : platform.translateResume.get(c.id).then(r => !!r).catch(() => false))))]);
    const view = openingView(settings, refs.some((c, i) => pages[i].count && (!!metas[i]?.translated || translating[i])));
    const study = view.studyFirst && shown.length ? readStudy(shown) : null;
    study?.then(lists => askFaces(lists, view, settings));
    return { saved: settings, series, refs, members, lists, metas, pages, dims, start, view, study, translating };
  })();
  return { opened, base };
}

// Every study list of these chapters, by chapter id (each may fail: a gallery whose layers can't be read is
// read without them).
async function readStudy(ids) {
  const lists = await Promise.all(ids.map(id => api.derived.studyList(id).catch(() => null)));
  return new Map(ids.map((id, i) => [id, lists[i]]));
}

// The faces the reader's own text is lettered in (study-fonts.js), asked for as soon as the study lists name them:
// on a first visit a face is fetched while the first page is read, which shows with its text in that face.
// Translations shown as text, and in the study view those the reader sets as text itself (reader-study.js
// loadStudyRecords).
function askFaces(lists, view, settings) {
  let original = view.view === 'study' && settings?.readerStudyOriginal === 'text';
  for (const list of lists.values()) {
    for (const rec of list || []) {
      if (original && rec.bg && rec.bubbles?.some(b => b?.src)) {
        studyOriginalFace(settings.readerStudySrcFont);
        original = false;
      }
      const asText = view.view === 'study' ? null : view.view === 'translate' && translationView(rec, view.display).overlay === 'text';
      if (asText === false) continue;
      for (const b of rec.bubbles || []) {
        if (b?.tr && (asText || settings?.readerStudyDisplay === 'text' || !b.text)) studyFace(b.style && b.style.font);
      }
    }
  }
}

// The first page: its record read, the picture the view shows made an object URL, and that decoded (beside the
// rest of the opening, never waited for by it). Of its pictures only those the view may show are read (the
// study list, which says which, is read beside it): the original, and the study layers in study mode; in the
// translation view its translation's, as text the text-free page first. A page whose picture is not among
// them (one not translated) is read again whole.
const firstPictures = (translated, display, study) => (study ? ['blob', 'studyBg', 'texts'] : !translated ? ['blob']
  : display === 'text' ? ['studyBg', 'translated'] : ['translated', 'studyBg', 'texts']);
async function readFirst(opening, gid, pageNum, url, translated, display, study, clean) {
  const fields = clean ? ['studyBg'] : firstPictures(translated, display, study);
  let record = await api.pages.get(gid, pageNum, url, fields).catch(() => null);
  const usesBg = () => clean && record?.studyBg && record.bubbles?.length;
  const picture = () => usesBg() ? record.studyBg : pageSource(record, translated, display);
  if (record && picture() === true) record = await api.pages.get(gid, pageNum, url, clean ? ['blob', 'studyBg'] : undefined).catch(() => null);
  const blob = record ? await imageToBlob(picture()).catch(() => null) : null;
  if (opening.dropped) return null;
  const src = blob ? URL.createObjectURL(blob) : '';
  opening.src = src;
  let decoded = null;
  if (src) {
    const img = new Image();
    img.src = src;
    opening.img = img;
    decoded = img.decode().then(() => (opening.dropped ? null : img), () => null);
  }
  return { gid, pageNum, url, variant: usesBg() ? 'b' : pageVariant(translated, display), record, src, decoded };
}

// ── Read ahead ──
let held = null;          // the opening read ahead, until taken or let go
let heldTimer = 0;
let stopWatching = null;

// Lets an opening go: its object URL revoked and its decode dropped, unless a reader has taken them. A reader that
// stops before it has taken them lets them go itself (`releaseOpening`).
export function releaseOpening(opening) {
  if (!opening || opening.dropped) return;
  opening.dropped = true;
  // (its picture let go once its decode has settled: a decode under way when the src was cleared never settled, and
  // kept the <img> and what waited on it, one a reader visit under the experimental engine, which takes none)
  if (opening.img) { const img = opening.img; opening.img = null; void opening.decoded?.finally(() => { img.src = ''; }); }
  if (opening.src) { URL.revokeObjectURL(opening.src); opening.src = ''; }
}

// The opening held, no longer held (`release`: let go as well).
function unhold(release) {
  const opening = held;
  held = null;
  clearTimeout(heldTimer);
  stopWatching?.();
  stopWatching = null;
  if (release) releaseOpening(opening);
  return opening;
}

// The opening held let go (or only that of `gid`, where named): the person has gone elsewhere.
export function dropOpening(gid) {
  if (held && (gid == null || held.gid === String(gid))) unhold(true);
}

// Gallery `gid` at `page` read ahead for a reader about to open it, replacing any other read ahead (the same one
// asked again is kept; another page of the same gallery keeps what is the gallery's). Returns the opening.
export function warmOpening(gid, page = '') {
  gid = String(gid);
  page = String(page || '');
  if (held && held.gid === gid && held.page === page) return held;
  const same = held?.gid === gid ? held.gallery : undefined;
  unhold(true);
  const opening = held = readOpening(gid, page, same);
  heldTimer = setTimeout(() => dropOpening(gid), OPENING_KEEP_MS);
  // What the opening shows changing under it: a page stored, a translation done, in any of its chapters.
  let chapters = new Set([gid]);
  opening.gallery.base.then((g) => { if (g) chapters = new Set(g.refs.map(c => c.id)); }, () => {});
  const offJobs = platform.jobs.subscribe((event) => {
    const changed = event?.type === 'PAGE_STORED' ? chapters.has(String(event.galleryId))
      : event?.kind === 'translate' && event.status === 'done' && chapters.has(String(event.gid));
    if (changed && held === opening) unhold(true);
  });
  const hidden = () => { if (document.visibilityState === 'hidden' && held === opening) unhold(true); };
  document.addEventListener('visibilitychange', hidden);
  stopWatching = () => { offJobs?.(); document.removeEventListener('visibilitychange', hidden); };
  return opening;
}

// The opening of `gid` at `page`, read ahead, for the reader starting now; null where none is held for it. Taken
// once: whatever else is held is let go.
export function takeOpening(gid, page = '') {
  if (!held) return null;
  if (held.gid !== String(gid) || held.page !== String(page || '')) { unhold(true); return null; }
  const opening = unhold(false);
  opening.taken = true;
  return opening;
}

// What is read ahead now, for a look from outside (the tests): { gid, page, src } or null.
export const openingHeld = () => (held ? { gid: held.gid, page: held.page, src: held.src } : null);
