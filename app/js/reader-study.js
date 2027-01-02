// reader-study.js — study mode's own data and rendering primitives, owned here rather than
// mixed into the reader's page-loading state.
//
// This module holds the per-page study records and their object-URL lifecycle, and builds the
// DOM for a bubble's source/translation text (fonts, furigana ruby, outline, geometry,
// selection containment). It knows nothing about page mounting, zoom, spreads or navigation —
// the reader keeps that orchestration and calls in.
//
// Preferences (Settings -> Reader) live here too, pushed in by the reader when they load or
// change, so every builder reads one copy instead of threading four arguments everywhere.

import * as api from './api.js';
import { textOutline } from './page-image.js';
import { studyFace, studyOriginalFace } from './study-fonts.js';

// page url -> { bg:true|null, bubbles:[{box,region,tr,src,rbox?,style?,furi?,shape?,text?:true}], page:{w,h}|null }
// The library's study list carries no pictures: `bg` and a bubble's `text` only say the page has one.
const _pageStudy     = new Map();
const _loadingLists  = new Set();
// page url -> { bg:Blob|null, texts:[Blob|null] }: a page's study pictures, from its record as the
// reader reads it to show it (notePictures), held while its page is (dropPictures).
const _pagePictures  = new Map();
// page url -> { bgUrl, textUrls:[] } object URLs, revoked on teardown
const _pageLayerUrls = new Map();

let studyDisplay  = 'hardcoded_images'; // translation display: 'hardcoded_images' | 'text'
let studyOriginal = 'image';            // original display: 'image' (untouched page) | 'text'
let studySrcFont  = 'yasashisa';        // original text face: 'yasashisa' | 'kiwi'
let furiganaOn    = false;              // applies only to Japanese-tagged galleries

export function setStudyPrefs(prefs = {}) {
  if (prefs.display  !== undefined) studyDisplay  = prefs.display;
  if (prefs.original !== undefined) studyOriginal = prefs.original;
  if (prefs.srcFont  !== undefined) studySrcFont  = prefs.srcFont;
  if (prefs.furigana !== undefined) furiganaOn    = !!prefs.furigana;
}
export const studyPrefs = () => ({ display: studyDisplay, original: studyOriginal, srcFont: studySrcFont, furigana: furiganaOn });

// Every study record for a page, or null when that page has none.
export const studyFor = (pageUrl) => _pageStudy.get(pageUrl) || null;
export const hasAnyStudy = () => _pageStudy.size > 0;

// Keep the same picture-free metadata as studyList, even when a browser
// library returns every Blob. Only the active view retains picture bytes.
export function studyRecord(url, rec) {
  if (!rec?.bubbles?.length) return null;
  return { url, bg: rec.studyBg != null ? true : null,
    bubbles: rec.bubbles.map(b => b?.text != null && b.text !== true ? { ...b, text: true } : b),
    page: rec.studyPage, job: rec.pipeline?.job, translated: rec.translated != null };
}

export const studyPictures = () => studyDisplay === 'text' ? ['studyBg'] : ['studyBg', 'texts'];
export function livePictures(part, study, display) {
  if (part === 'image') return study ? [] : ['translated'];
  if (part !== 'study') return [];
  if (study) return studyPictures();
  return display === 'text' ? ['studyBg'] : ['studyBg', 'texts'];
}

// A page can gain an image and then its study layers in separate writes.
// Include the visible picture with the metadata when the writer identifies
// it. The stored record still decides which layers are usable.
/** @param {(url: string, part: string) => string[]} [pictures] */
export function liveStudyPages(apply, pictures = () => []) {
  const pending = new Map();
  return async (gid, n, url, job, part) => {
    if (!url) return;
    const key = `${gid}:${n}`;
    const state = pending.get(key) || { reading: 0, issued: 0, applied: 0 };
    pending.set(key, state);
    const order = ++state.issued;
    state.reading++;
    const fields = pictures(url, part);
    const rec = await api.pages.get(gid, n, url, fields).catch(() => null);
    if (!--state.reading) pending.delete(key);
    // Only a newer usable result supersedes an outstanding read. A late
    // notification from another job may have arrived while this read ran.
    if (!rec || order < state.applied || (job != null && rec.pipeline?.job !== job)) return;
    if (!rec.bubbles?.length && rec.translated == null) return;
    state.applied = order;
    await apply(gid, n, url, studyRecord(url, rec), fields.length ? rec : null);
  };
}

// Load every chapter's stored study layers: their balloons and page sizes, one cursor pass per
// chapter, no picture read (a gallery's every background, read and sent up front, held the desktop
// library's first page for seconds). A page's pictures come with its record (notePictures), turned
// into object URLs lazily when a layer first shows them.
// `lists`: the study lists already read (chapter id → list; reader-opening.js), where they were: a chapter's is
// read here where it has none.
/** @param {Map<string, any[]> | null} [lists] */
export async function loadStudyRecords(chapterIds, lists = null) {
  for (const id of chapterIds) {
    let records = lists?.get(id);
    const changed = new Set();
    if (!records) {
      _loadingLists.add(changed);
      try { records = await api.derived.studyList(id); }
      finally { _loadingLists.delete(changed); }
      if (changed.has(null)) return false;   // the reader closed
    }
    for (const rec of records) {
      if (changed.has(rec.url)) continue;
      _pageStudy.set(rec.url, { bg: rec.bg, bubbles: rec.bubbles, page: rec.page, job: rec.job, translated: rec.translated });
      // The faces of what the reader sets as text itself, made ready before a bubble is first shown.
      for (const b of rec.bubbles || []) if (studyDisplay === 'text' || !b.text) studyFace(b.style && b.style.font);
    }
  }
  return _pageStudy.size > 0;
}

// The faces a page's translations are lettered in, asked for: null when every one is ready (or has
// failed, or none is named), else the promise of their being so. The reader shows a page's picture
// and its text together, the text in its face (_buildStudyText).
export function facesReady(pageUrl, study = false) {
  let waits = null;
  const rec = _pageStudy.get(pageUrl);
  if (study && studyOriginal === 'text' && rec?.bg && rec.bubbles?.some(b => b?.src)) {
    const face = studyOriginalFace(studySrcFont);
    if (face && !face.done) waits = new Set([face.ready]);
  }
  for (const b of rec?.bubbles || []) {
    const face = b?.tr ? studyFace(b.style && b.style.font) : null;
    if (face && !face.done) (waits ||= new Set()).add(face.ready);
  }
  return waits && Promise.all(waits);
}

// Drop what is held for these pages (translated again: loadStudyRecords reads them back).
export function forgetStudy(pageUrls) {
  for (const url of pageUrls) {
    for (const changed of _loadingLists) changed.add(url);
    _pageStudy.delete(url);
    _pagePictures.delete(url);
    _releaseLayerUrls(url);
  }
}

// A page's study pictures, from its record as the library gives it (pageGet): its background and
// each balloon's text layer. A page with study data whose record has none (or can't be read: null)
// holds none, so nothing waits on them again. A study view using fonts can
// retain the background alone and request the sprites if the view changes.
export function notePictures(pageUrl, record) {
  if (record?.studyBg === true) return;
  const partial = record?.bubbles?.some(b => b?.text === true);
  const previous = _pagePictures.get(pageUrl);
  if (partial && (!record.studyBg || previous)) return;
  const has = !!record && (record.studyBg != null || (record.bubbles || []).some(b => b?.text));
  if (!pageUrl || (!has && !_pageStudy.has(pageUrl))) return;
  if (previous?.partial) _releaseLayerUrls(pageUrl);
  _pagePictures.set(pageUrl, { bg: record?.studyBg || null, partial, texts: partial ? [] : (record?.bubbles || []).map(b => b?.text || null) });
}
// Whether a page has study pictures that aren't held yet.
export function picturesMissing(pageUrl, needTexts = true) {
  const study = _pageStudy.get(pageUrl);
  const pics = _pagePictures.get(pageUrl);
  return !!study && (pics ? !!(needTexts && pics.partial) : !!study.bg || (needTexts && study.bubbles.some(b => b?.text)));
}
// Let a page's pictures go with its page (its URLs revoked far from where the reader is), unless a
// layer still shows them.
export function dropPictures(pageUrl) {
  if (!_pageLayerUrls.has(pageUrl)) _pagePictures.delete(pageUrl);
}

export function _ensureWrap(imgEl) {
  const parent = imgEl.parentElement;
  if (parent && parent.classList.contains('page-wrap')) return parent;
  const wrap = document.createElement('div');
  wrap.className = 'page-wrap';
  const ratio = imgEl.style.getPropertyValue('--page-ratio');
  if (ratio) wrap.style.setProperty('--page-ratio', ratio);
  imgEl.replaceWith(wrap);
  wrap.appendChild(imgEl);
  return wrap;
}

// Drop every bubble layer and free the page layers' object URLs — except those of the pages in
// `keep` (page urls), which the caller is about to show again: their images stay decoded under the
// same URLs, so the rebuilt layers paint complete instead of loading all over again.
export function _removeBubbleLayers(keep) {
  document.querySelectorAll('.bubble-layer').forEach(l => { if (l._ro) l._ro.disconnect(); l.remove(); });
  for (const pageUrl of [..._pageLayerUrls.keys()]) {
    if (!keep?.has(pageUrl)) _releaseLayerUrls(pageUrl);
  }
  document.body.classList.remove('study-bubbles-active');
}

function _releaseLayerUrls(pageUrl) {
  const u = _pageLayerUrls.get(pageUrl);
  if (!u) return;
  try {
    if (u.bgUrl) URL.revokeObjectURL(u.bgUrl);
    (u.textUrls || []).forEach(t => t && URL.revokeObjectURL(t));
  } catch {}
  _pageLayerUrls.delete(pageUrl);
}

// `pageUrl` is resolved by the caller — which page a wrap holds is the reader's knowledge.
export function _removeWrapBubbleLayer(wrap, pageUrl) {
  const layer = wrap && wrap.querySelector(':scope > .bubble-layer');
  if (layer) { if (layer._ro) layer._ro.disconnect(); layer.remove(); }
  if (pageUrl) _releaseLayerUrls(pageUrl);
}

// Object URLs for a page's study layers: one shared bg + one per bubble text, created once; null
// until its pictures are held (picturesMissing).
export function _layerUrls(pageUrl) {
  let u = _pageLayerUrls.get(pageUrl);
  if (u) return u;
  const study = _pageStudy.get(pageUrl);
  if (!study) return null;
  const pics = _pagePictures.get(pageUrl);
  if (!pics && (study.bg || study.bubbles.some(b => b?.text))) return null;
  u = {
    bgUrl:    pics?.bg ? URL.createObjectURL(pics.bg) : '',
    textUrls: study.bubbles.map((b, i) => (pics?.texts[i] ? URL.createObjectURL(pics.texts[i]) : '')),
  };
  _pageLayerUrls.set(pageUrl, u);
  return u;
}

// A box in page fractions cut to the page: a backend may give a line or a bubble that runs past an edge, and
// nothing of a translation is ever drawn outside its page (in fit height it would make the page scroll).
export function _onPage(r) {
  if (r.x >= 0 && r.y >= 0 && r.w >= 0 && r.h >= 0 && r.x + r.w <= 1 && r.y + r.h <= 1) return r;
  const x0 = Math.max(0, Math.min(1, r.x)), y0 = Math.max(0, Math.min(1, r.y));
  const x1 = Math.max(x0, Math.min(1, r.x + r.w)), y1 = Math.max(y0, Math.min(1, r.y + r.h));
  return { ...r, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// CSS clip-path inset that exposes only region r of a full-page (100%) layer image.
export function _clipInset(r) {
  const top = r.y * 100, left = r.x * 100;
  const right = (1 - (r.x + r.w)) * 100, bottom = (1 - (r.y + r.h)) * 100;
  return `inset(${top}% ${right}% ${bottom}% ${left}%)`;
}

// The outline scales with the page; _traceOutline draws it beneath the text. Returns whether there is one.
function _applyTextOutline(el, st) {
  const outline = textOutline(st);
  if (!outline) return false;
  el.style.setProperty('--outline-w', outline.px != null ? `calc(${outline.px}px * var(--pgscale, 1))` : `${outline.em}em`);
  el.style.setProperty('--outline-c', `rgb(${outline.color.join(',')})`);
  return true;
}

// A bubble's outline is SVG text under its DOM text, each line drawn where the DOM laid it out,
// rather than a stroke on the DOM text: an HTML text stroke always mitres, so sharp corners grow
// spikes, and each line paints its stroke over the line before it. In the SVG every stroke lies
// under every glyph, with round joins. It spans the text's box, so it zooms with the page; it is
// drawn again whenever the text's box or its lines' box changes, or where it falls on the screen's
// pixels (_buildOutline), and once its fonts arrive.
// Drawing one costs a layout of its SVG text (each narrower stroke beneath a thick one, another), so
// each is drawn once for what it is drawn for: a text in a layer not scaled yet waits for its scale
// (_syncLayerScale; drawn before it, every text was drawn twice as its page came), and a text away
// from the screen isn't drawn, nor drawn again with every step of a zoom: it waits, and is drawn as it
// comes within NEAR screens of it (a zoom step had drawn every text of every page the strip holds,
// 224 of them: 80–230 ms frames with thin to thickest outlines).
const SVG_NS = 'http://www.w3.org/2000/svg';
const NEAR = 1.5;   // screens above and below the screen
let _outlined = null, _outlineIds = 0, _nearby = null;
let _traced = new WeakSet();    // texts with an outline
let _waiting = new WeakSet();   // texts away from the screen whose outline is to be drawn once near
// Whether texts' outlines are drawn here: not where the text is drawn from its layout by another (the experimental
// engine draws each outline from its width, --outline-w)
let _tracing = true;
export function _setOutlineTracing(on) { _tracing = on; }
function _traceOutline(content) {
  if (!_tracing) return;
  if (!_outlined && typeof ResizeObserver === 'function') {
    _outlined = new ResizeObserver(entries => _drawOutlines(entries.flatMap(({ target }) => {
      if (target.isConnected) return [target.parentNode];
      _outlined.unobserve(target);
      return [];
    })));
    // Its reports come in a task after the frame a text came within its margin, which is wider than any
    // wheel moves in a frame (45 screens a second: under a screen a frame at 60 Hz). The margin is a
    // little inside the one a text waits beyond, so one waiting is never already within it unreported.
    if (typeof IntersectionObserver === 'function') {
      _nearby = new IntersectionObserver((entries) => {
        const due = [];
        for (const { target, isIntersecting } of entries) {
          if (!target.isConnected) { _nearby.unobserve(target); _waiting.delete(target); continue; }
          if (isIntersecting && _waiting.has(target)) due.push(target);
        }
        if (due.length) _drawOutlines(due);
      }, { rootMargin: `${NEAR * 100 - 10}% 0px` });
    }
    const all = () => [...document.querySelectorAll('.study-text > .study-outline')].map(outline => outline.parentNode);
    // A face that came in draws again the texts set in it (not every text, whatever the face).
    const unquoted = (family) => family.trim().replace(/^["']|["']$/g, '');
    document.fonts?.addEventListener('loadingdone', (e) => {
      const families = new Set([...(e.fontfaces || [])].map(face => unquoted(face.family)));
      _drawOutlines(all().filter(el => !families.size || getComputedStyle(el).fontFamily.split(',').some(f => families.has(unquoted(f)))), true);
    }, { signal: _running?.signal });
    window.addEventListener('resize', () => requestAnimationFrame(() => _drawOutlines(all())), { signal: _running?.signal });
  }
  if (!_outlined) return;
  _traced.add(content.parentNode);
  _outlined.observe(content);
  _nearby?.observe(content.parentNode);
}

// Every text is measured before any outline goes in, so the page is laid out once for them all. One
// already drawn for what it is now isn't drawn again, unless `again` (a face came in).
function _drawOutlines(els, again = false) {
  const h = innerHeight, due = [];
  for (const el of els) {
    if (!el.isConnected) continue;
    const layer = el.closest('.bubble-layer');
    if (layer && !layer.style.getPropertyValue('--pgscale')) continue;
    const box = el.getBoundingClientRect();
    if (_nearby && (box.bottom < -NEAR * h || box.top > (1 + NEAR) * h)) { _waiting.add(el); continue; }
    _waiting.delete(el);
    const at = _drawnFor(el, box);
    if (!again && el.querySelector(':scope > .study-outline')?.dataset.at === at) continue;
    due.push([el, box, at]);
  }
  const outlines = due.map(([el, box, at]) => _buildOutline(el, box, at));
  due.forEach(([el], i) => {
    if (!outlines[i]) return;
    el.querySelector(':scope > .study-outline')?.remove();
    el.prepend(outlines[i]);
  });
}
// A layer's texts, drawn once it has its scale.
const _drawLayerOutlines = (layer) => _drawOutlines([...layer.querySelectorAll('.study-text')].filter(el => _traced.has(el)));

// What a text's outline is drawn for: the pixel ratio, the text's box and where it falls on the
// screen's pixels (its fraction of a device pixel), and its lines' box.
function _drawnFor(el, box) {
  const dpr = devicePixelRatio || 1;
  const lines = el.querySelector(':scope > .study-text-content')?.getBoundingClientRect();
  return [dpr, box.width, box.height, (box.left * dpr) % 1, (box.top * dpr) % 1, lines?.width, lines?.height]
    .map(v => Math.round((v || 0) * 1000) / 1000).join(':');
}

// How far Chrome moves a box at `at` (CSS px) to draw it from a whole device pixel: it lays out in 64ths of a
// device pixel and rounds halves up.
const _snap = (at) => {
  const dpr = devicePixelRatio || 1, units = Math.round(at * dpr * 64) / 64;
  return (Math.floor(units + 0.5) - units) / dpr;
};

// A text's outline, or null while it is hidden (it is drawn when shown). The SVG sits in an inert
// box, which keeps its copy of the text out of find-in-page; an SVG element can't be inert itself.
// Chrome draws an SVG's box from the nearest whole device pixel while the DOM text is drawn where it
// falls, so at most zooms and pixel ratios every glyph of the outline sat up to 1.6 device pixels off
// its text (3.4 under ruby): each run is moved back by what the box was moved.
function _buildOutline(el, box, at) {
  if (!box.width) return null;
  const snapX = _snap(box.left), snapY = _snap(box.top);
  const outline = document.createElement('div');
  outline.className = 'study-outline';
  outline.inert = true;
  outline.dataset.at = at;
  const svg = outline.appendChild(document.createElementNS(SVG_NS, 'svg'));
  svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const runs = svg.appendChild(document.createElementNS(SVG_NS, 'g'));
  const range = document.createRange();
  const walker = document.createTreeWalker(el.querySelector(':scope > .study-text-content'), NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const cs = getComputedStyle(node.parentElement);
    // Text combined upright sits across its column.
    const combined = cs.textCombineUpright === 'all';
    const vertical = !combined && cs.writingMode.startsWith('vertical');
    for (const [from, to] of combined ? [[0, node.length]] : _lineRuns(node, range, vertical)) {
      range.setStart(node, from); range.setEnd(node, to);
      const r = range.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const text = document.createElementNS(SVG_NS, 'text');
      text.textContent = node.data.slice(from, to);
      Object.assign(text.style, {
        fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle,
        letterSpacing: cs.letterSpacing, textTransform: cs.textTransform, textOrientation: cs.textOrientation,
        writingMode: vertical ? cs.writingMode : 'horizontal-tb',
      });
      const x = r.left - box.left - snapX, y = r.top - box.top - snapY;
      // Ruby centres a reading over its base (or a base under a longer reading) with room at its
      // ends, which the run's box takes in: such text is placed by its middle.
      const middle = combined || !!node.parentElement.closest('ruby');
      if (middle) text.style.textAnchor = 'middle';
      if (combined) {
        text.style.dominantBaseline = 'central';
        // Squeezed only when it's wider than its box, as the DOM squeezed it: the box is the glyphs
        // (Chrome) or the whole cell (Firefox).
        if (_textWidth(text.textContent, cs) > r.width) {
          text.setAttribute('textLength', r.width);
          text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
        }
        text.setAttribute('x', x + r.width / 2); text.setAttribute('y', y + r.height / 2);
      } else if (vertical) {   // a column's glyphs centre on it
        text.setAttribute('x', x + r.width / 2); text.setAttribute('y', middle ? y + r.height / 2 : y);
      } else {                 // a line's glyph boxes start at its top
        text.style.dominantBaseline = 'text-before-edge';
        text.setAttribute('x', middle ? x + r.width / 2 : x); text.setAttribute('y', y);
      }
      runs.appendChild(text);
    }
  }
  // The width in the page's pixels of the moment (--outline-w is a registered length); fixed, it
  // zooms with the rest of the SVG.
  const cs = getComputedStyle(el);
  const width = parseFloat(cs.getPropertyValue('--outline-w'));
  svg.style.strokeWidth = width + 'px';
  // A stroke much wider than a dot or a curl folds back on itself around it and leaves thin rings
  // open; narrower strokes of the same runs, a tenth of an em apart, close them.
  const steps = Math.ceil(width / 2 / (0.1 * parseFloat(cs.fontSize)));
  if (steps > 1) {
    runs.id = `study-outline-${++_outlineIds}`;
    for (let k = steps - 1; k > 0; k--) {
      const layer = svg.appendChild(document.createElementNS(SVG_NS, 'use'));
      layer.setAttribute('href', '#' + runs.id);
      layer.style.strokeWidth = (width * k / steps) + 'px';
    }
  }
  return outline;
}

let _measure = null;
function _textWidth(text, cs) {
  _measure ??= document.createElement('canvas').getContext('2d');
  _measure.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return _measure.measureText(text).width;
}

// A text node's stretches that each sit on one line, as [from, to) offsets: its line breaks split
// it, and a stretch that wraps is split where its characters move to the next line.
function _lineRuns(node, range, vertical) {
  const runs = [], data = node.data;
  for (let from = 0; from < data.length;) {
    let to = data.indexOf('\n', from);
    if (to < 0) to = data.length;
    range.setStart(node, from); range.setEnd(node, to);
    if (to > from && range.getClientRects().length > 1) {
      let start = from, line = null;
      for (let i = from, len; i < to; i += len) {
        len = data.codePointAt(i) > 0xffff ? 2 : 1;
        range.setStart(node, i); range.setEnd(node, i + len);
        const r = range.getBoundingClientRect();
        if (!r.width && !r.height) continue;
        const at = vertical ? r.left + r.width / 2 : r.top + r.height / 2;
        if (line && (at < line[0] || at > line[1])) { runs.push([start, i]); start = i; line = null; }
        line ??= vertical ? [r.left, r.right] : [r.top, r.bottom];
      }
      runs.push([start, to]);
    } else if (to > from) runs.push([from, to]);
    from = to + 1;
  }
  return runs;
}

// A DOM-text block for one bubble's translation, positioned at the rect the renderer actually
// drew its glyph canvas at (tbox; older records fall back to the layout box) and scaled with
// the page via the layer's --pgscale. Style comes from the stored renderer hints; anything
// missing falls back to a deterministic reader style (never inferred from the image).
export function _buildStudyText(b, hasBg, pageW) {
  if (!b.tr) return null;
  const r = _onPage(b.tbox || b.rbox || b.region || b.box);
  const el = document.createElement('div');
  el.className = 'study-text' + (hasBg ? '' : ' boxed') + (_hasShape(b) ? ' on-shape' : '');
  el.style.left   = (r.x * 100) + '%';
  el.style.top    = (r.y * 100) + '%';
  el.style.width  = (r.w * 100) + '%';
  el.style.height = (r.h * 100) + '%';
  const st = b.style || {};
  el.style.setProperty('--fs', (st.fontSize || Math.max(12, Math.round((pageW || 1000) * 0.022))) + 'px');
  if (Array.isArray(st.fg)) el.style.color = `rgb(${st.fg.join(',')})`;
  // The face it was lettered in, with the weight and slant put on it. Held unseen while the face
  // is first fetched, so the text never shows in another face first; a face that can't be had
  // leaves the reader's own.
  const face = studyFace(st.font);
  if (face && !(face.done && !face.ok)) {
    el.style.setProperty('--study-face', `"${face.family}",`);
    if (!face.done) {
      el.style.visibility = 'hidden';
      face.ready.then((ok) => {
        el.style.visibility = '';
        if (!ok) el.style.removeProperty('--study-face');
        if (outlined && el.isConnected) _drawOutlines([el], true);
      });
    }
  }
  if (st.bold) el.style.fontWeight = '700';
  if (st.italic) el.style.fontStyle = 'italic';
  const outlined = _applyTextOutline(el, st);
  // manga2eng typesets in comic caps with a tight line advance — mirror both, then prefer the
  // exact pitch the renderer drew at when the pipeline recorded it.
  if (st.caps) { el.style.textTransform = 'uppercase'; el.style.lineHeight = '1.0'; }
  if (st.lineH) el.style.lineHeight = String(st.lineH);
  if (st.align === 'left' || st.align === 'right') el.style.textAlign = st.align;
  // Renderer-preserved line breaks live directly in `tr`; pre-wrap keeps them while still
  // allowing a safe additional wrap if browser font metrics need one.
  const body = document.createElement('span');
  body.className = 'study-text-content';
  body.textContent = b.tr;
  el.appendChild(body);
  if (outlined) _traceOutline(body);
  return el;
}

// The bubble's ORIGINAL text as DOM text, typeset like the source. OCR line breaks live directly
// in `src`; native horizontal/vertical flow lays them out as rows or right-to-left columns.
// Optional <ruby> furigana comes from the pipeline's per-line segments.
export function _buildStudySrc(b, hasBg, pg, srcOpts) {
  const srcText = String(b.src || '').trim();
  if (!srcText) return null;
  const st = b.style || {};
  const vertical = String(st.dir || '').startsWith('v');
  const lines = srcText.split(/\r?\n/);
  const furi = (srcOpts && srcOpts.furi && Array.isArray(b.furi) && b.furi.length === lines.length) ? b.furi : null;

  // In vertical CJK text, leave native scripts and punctuation to Unicode's mixed orientation.
  // Stand isolated letters upright, along with numbers and symbols such as a percent sign;
  // multi-letter horizontal-script words keep their normal sideways run.
  const appendText = (target, text) => {
    if (!vertical) { target.appendChild(document.createTextNode(text)); return; }
    const nativeVertical = /^(?:\p{Script_Extensions=Han}|\p{Script_Extensions=Hiragana}|\p{Script_Extensions=Katakana}|\p{Script_Extensions=Hangul}|\p{Script_Extensions=Bopomofo}|\p{Script_Extensions=Mongolian})$/u;
    const letter = /^\p{Letter}$/u;
    const mark = /^\p{Mark}$/u;
    const numberOrSymbol = /^(?:\p{Number}|\p{Symbol}|[%％])$/u;
    let run = '';
    let runType = null;
    let letterCount = 0;
    const flush = () => {
      if (!run) return;
      if (runType === 'upright' || (runType === 'letter' && letterCount === 1)) {
        const upright = document.createElement('span');
        upright.className = 'study-upright';
        upright.textContent = run;
        target.appendChild(upright);
      } else {
        target.appendChild(document.createTextNode(run));
      }
      run = '';
      runType = null;
      letterCount = 0;
    };
    for (const glyph of text.match(/[.．・･·…‥⋯⋮︙:：]+|[!！?？‼⁇⁈⁉]+|./gsu) || []) {
      if (/^[.．・･·…‥⋯⋮︙:：]+$/u.test(glyph) && /[.．・･·…‥⋯⋮︙]/u.test(glyph)
          && (glyph.length > 1 || /[…‥⋯⋮︙]/u.test(glyph))) {
        flush();
        // Draw every dot alike: font ellipsis glyphs can mix round and square dots,
        // and two-/three-dot glyphs give arbitrary-length runs uneven spacing.
        // OCR can read two adjoining dots as a colon; ordinary colons stay outside this branch.
        const count = glyph.replace(/[…⋯⋮︙]/gu, '...').replace(/[‥:：]/gu, '..').length;
        const ellipsis = document.createElement('span');
        ellipsis.className = 'study-ellipsis';
        Object.assign(ellipsis.style, {
          display: 'inline-flex', flexDirection: 'column', writingMode: 'horizontal-tb', verticalAlign: 'baseline',
        });
        for (let i = 0; i < count; i++) {
          const cell = document.createElement('span');
          Object.assign(cell.style, {
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: '1em', height: 'calc(1em / 3)', flex: 'none',
          });
          const dot = document.createElement('span');
          Object.assign(dot.style, { fontFamily: 'Arial, sans-serif', fontSize: '0.5em', lineHeight: '1' });
          dot.textContent = '•';
          cell.appendChild(dot);
          ellipsis.appendChild(cell);
        }
        target.appendChild(ellipsis);
        continue;
      }
      // Emphasis such as !!, !!! and !? shares one upright character cell.
      if (/^[!！?？‼⁇⁈⁉]+$/u.test(glyph)) {
        flush();
        const combined = document.createElement('span');
        combined.className = 'study-combined';
        combined.style.textCombineUpright = 'all';
        // Fitting two characters, a browser asks the face for half-width forms (Firefox always,
        // Chrome when they're too wide), and Yasashisa Antique's are blank: the group vanished.
        combined.style.fontFeatureSettings = '"hwid" 0';
        // Use narrow punctuation before fitting the group, so full-width marks do not
        // get squeezed into hairlines (and compatibility pairs use supported glyphs).
        combined.textContent = glyph.normalize('NFKC');
        target.appendChild(combined);
        continue;
      }
      let type = 'plain';
      if (mark.test(glyph) && runType) type = runType;
      else if (!nativeVertical.test(glyph) && letter.test(glyph)) type = 'letter';
      else if (numberOrSymbol.test(glyph)) type = 'upright';
      if (runType !== null && type !== runType) flush();
      runType = type;
      run += glyph;
      if (type === 'letter' && letter.test(glyph)) letterCount++;
    }
    flush();
  };

  // Fill one line's content (plain text or ruby-annotated segments) into `target`.
  const lineContent = (target, i) => {
    const segs = furi && Array.isArray(furi[i]) ? furi[i] : null;
    if (!segs) { appendText(target, lines[i]); return; }
    let plain = '';
    for (const seg of segs) {
      if (!seg || !seg[0]) continue;
      if (seg[1]) {
        if (plain) { appendText(target, plain); plain = ''; }
        const ruby = document.createElement('ruby');
        appendText(ruby, seg[0]);
        const rt = document.createElement('rt');
        rt.textContent = seg[1];
        ruby.appendChild(rt);
        target.appendChild(ruby);
      } else {
        // A punctuation run can span several unannotated segments.
        plain += seg[0];
      }
    }
    if (plain) appendText(target, plain);
  };

  const r = _onPage(b.box || b.region);
  const el = document.createElement('div');
  el.className = 'study-text src' + (hasBg ? '' : ' boxed') + (studySrcFont === 'kiwi' ? ' font-kiwi' : '') +
    (_hasShape(b) ? ' on-shape' : '');
  if (furi) el.classList.add('with-ruby');
  el.style.left   = (r.x * 100) + '%';
  el.style.top    = (r.y * 100) + '%';
  el.style.width  = (r.w * 100) + '%';
  el.style.height = (r.h * 100) + '%';
  if (Array.isArray(st.fg)) el.style.color = `rgb(${st.fg.join(',')})`;
  const outlined = _applyTextOutline(el, st);
  // Language drives the appropriate Han glyph forms when source metadata identifies it.
  if (srcOpts && srcOpts.lang) el.lang = srcOpts.lang;
  if (vertical) el.classList.add('vert');
  el.style.setProperty('--fs', (st.srcFontSize || st.fontSize || Math.max(12, Math.round(((pg && pg.w) || 1000) * 0.022))) + 'px');
  const body = document.createElement('span');
  body.className = 'study-src-body study-text-content';
  lines.forEach((ln, i) => {
    const line = document.createElement('span');
    line.className = 'study-src-line';
    lineContent(line, i);
    body.appendChild(line);
    if (i < lines.length - 1) body.appendChild(document.createElement('br'));
  });
  el.appendChild(body);
  if (outlined) _traceOutline(body);
  return el;
}

// Original-as-text display (Settings → Reader): a bubble opens ALREADY revealed — the
// inpainted bg with the ORIGINAL text on top as DOM text — and clicking cycles it between the
// original and the translation (DOM text or the typeset PNG, per the translation display
// setting). DOM text stays selectable; a plain click with no selection cycles it. Escape returns
// every bubble to its original text.
export function _studySourceRect(b) {
  return b.box || b.region;
}

export function _studyTranslationRect(b) {
  return b.tbox || b.rbox || b.region || b.box;
}

export function _positionBubbleIndicator(box, r) {
  if (!box || !r) return;
  r = _onPage(r);
  box.style.left   = (r.x * 100) + '%';
  box.style.top    = (r.y * 100) + '%';
  box.style.width  = (r.w * 100) + '%';
  box.style.height = (r.h * 100) + '%';
  // A shape is drawn in page fractions: undo the box's offset and size so it spans the page.
  const shape = box.querySelector(':scope > .bubble-shape');
  if (!shape) return;
  shape.style.left   = (-r.x / r.w * 100) + '%';
  shape.style.top    = (-r.y / r.h * 100) + '%';
  shape.style.width  = (100 / r.w) + '%';
  shape.style.height = (100 / r.h) + '%';
}

// The area the renderer laid a bubble's text into (`shape`, a page-fraction polygon) as a
// page-sized SVG for the bubble's box: a dashed outline over a light halo, drawn at a fixed screen
// width. Nesting it in the box keeps hover, clicks and feedback tags the box's own. The bubble's
// DOM text is marked `on-shape` so it leaves hover and clicks to the shape beneath it.
const _hasShape = b => Array.isArray(b.shape) && b.shape.length >= 3;
export function _buildBubbleShape(b) {
  if (!_hasShape(b)) return null;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'bubble-shape');
  svg.setAttribute('viewBox', '0 0 1 1');
  svg.setAttribute('preserveAspectRatio', 'none');
  const points = b.shape.map(p => p.join(',')).join(' ');
  for (const part of ['halo', 'line']) {
    const polygon = document.createElementNS(ns, 'polygon');
    polygon.setAttribute('class', 'bubble-shape-' + part);
    polygon.setAttribute('points', points);
    svg.appendChild(polygon);
  }
  return svg;
}

// Texts a renderer gave the very same area (a balloon it didn't divide between them) share one
// outline, so each keeps its own region as the click target. Returns those bubbles.
export function _sharedShapes(bubbles) {
  const byShape = new Map();
  for (const b of bubbles) {
    if (!Array.isArray(b.shape)) continue;
    const key = JSON.stringify(b.shape);
    byShape.set(key, [...(byShape.get(key) || []), b]);
  }
  return new Set([...byShape.values()].filter(group => group.length > 1).flat());
}

export function _wireSelectableText(el, onPlainClick) {
  if (!el || !el.classList.contains('study-text')) return false;
  const content = el.querySelector('.study-text-content');
  if (!content) return false;
  content.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.ctrlKey) return;
    if (!String(window.getSelection() || '')) onPlainClick();
  });
  return true;
}

// Contain a text selection to the single study bubble it began in — like a textbox, so a Ctrl-drag
// inside one bubble's text never bleeds into another bubble or the page. Chrome has no CSS
// `user-select: contain`, so the moment a drag starts inside a bubble we make every OTHER bubble
// unselectable for the duration (study-sel-lock on the body + study-sel-host on that bubble): the
// native selection then physically can't extend past it. The selectionchange handler backstops any
// residual overrun by pinning the moving end back to the bubble's edge. Keyed purely on the bubble's
// text wrapper, so only study-text selections are affected.
let _clampingStudySelection = false;
let _studySelHost = null;
function _studyTextHost(node) {
  const el = node && (node.nodeType === 3 ? node.parentElement : node);
  return el ? el.closest('.study-text-content') : null;
}
function _lockSelectionToHost(host) {
  if (_studySelHost === host) return;
  if (_studySelHost) _studySelHost.classList.remove('study-sel-host');
  _studySelHost = host;
  host.classList.add('study-sel-host');
  document.body.classList.add('study-sel-lock');
}
function _unlockSelectionHost() {
  if (_studySelHost) _studySelHost.classList.remove('study-sel-host');
  _studySelHost = null;
  document.body.classList.remove('study-sel-lock');
}
// A drag beginning inside a bubble locks the selection to it before the pointer can move (so the
// confinement is in place before the browser extends the range). Releasing the pointer frees it.
// Listened for from the reader's start to its stop (startStudy, stopStudy).
let _running = null;   // the running reader's AbortController
export function startStudy() {
  _running = new AbortController();
  const { signal } = _running;
  document.addEventListener('pointerdown', (e) => {
    if (!document.body.classList.contains('study-text-selecting')) return;
    const host = _studyTextHost(e.target);
    if (host) _lockSelectionToHost(host); else _unlockSelectionHost();
  }, { signal });
  document.addEventListener('pointerup', _unlockSelectionHost, { signal });
  document.addEventListener('pointercancel', _unlockSelectionHost, { signal });
  document.addEventListener('selectionchange', () => {
    if (_clampingStudySelection) return;
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const host = _studyTextHost(sel.anchorNode);
    if (!host || host.contains(sel.focusNode)) return;   // not a bubble selection, or still inside it
    const after = !!(host.compareDocumentPosition(sel.focusNode) & Node.DOCUMENT_POSITION_FOLLOWING);
    const r = document.createRange();
    r.selectNodeContents(host);
    _clampingStudySelection = true;
    try { sel.extend(after ? r.endContainer : r.startContainer, after ? r.endOffset : r.startOffset); } catch {}
    _clampingStudySelection = false;
  }, { signal });
}

// The reader's stop: nothing of this module's is left. Its listeners go, every bubble layer and its
// object URLs, the records, the outline observers and their fonts and window listeners, the selection
// lock, and the preferences go back to their first values (the next start sets its own).
export function stopStudy() {
  _running?.abort();
  _running = null;
  _unlockSelectionHost();
  _removeBubbleLayers();
  for (const changed of _loadingLists) changed.add(null);
  _pageStudy.clear();
  _pagePictures.clear();
  _outlined?.disconnect();
  _outlined = null;
  _nearby?.disconnect();
  _nearby = null;
  _waiting = new WeakSet();
  _traced = new WeakSet();
  _outlineIds = 0;
  studyDisplay = 'hardcoded_images'; studyOriginal = 'image'; studySrcFont = 'yasashisa'; furiganaOn = false;
}

export function _setStudyTextSelectable(selectable) {
  document.body.classList.toggle('study-text-selecting', !!selectable);
  if (!selectable) _unlockSelectionHost();
}


export function _sourceTextLang(meta) {
  if (!meta) return '';
  const values = [];
  for (const tags of [meta.tags, meta.seriesTags]) {
    if (Array.isArray(tags)) {
      for (const tg of tags) if (tg && tg.type === 'language') values.push(String(tg.name || ''));
    }
  }
  values.push(String(meta.sourceMetadata?.language || ''));
  const language = values.join(' ');
  if (/(^|\W)(japanese|ja|jpn)(\W|$)/i.test(language)) return 'ja';
  if (/chinese\s*\(traditional\)|traditional\s+chinese|zh[-_](tw|hant)/i.test(language)) return 'zh-Hant';
  if (/chinese\s*\(simplified\)|simplified\s+chinese|zh[-_](cn|hans)/i.test(language)) return 'zh-Hans';
  if (/(^|\W)(chinese|zh|zho)(\W|$)/i.test(language)) return 'zh';
  return '';
}

// Source metadata doesn't always carry a language tag. Kana in the OCR'd text — or a ruby
// reading, which is kana by definition — is unambiguous evidence of Japanese, so fall back to
// what the page itself says.
export function _sniffSourceLang(bubbles) {
  const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
  for (const b of bubbles) if (b.furi || kana.test(b.src || '')) return 'ja';
  return '';
}

// Keep a layer's DOM text sized in page pixels × --pgscale (wrap width ÷ page width), so it
// tracks zoom/resize exactly like the image layers do. The observer's first report comes before the
// layer is first painted, with the width layout already worked out: reading the wrap's width here
// instead forced a layout for every page mounted, several a frame while the strip scrolls fast.
export function _syncLayerScale(layer, wrap, pageW) {
  if (!pageW) { layer.style.setProperty('--pgscale', '1'); return; }
  layer._ro = new ResizeObserver(([entry]) => {
    const first = !layer.style.getPropertyValue('--pgscale');
    layer.style.setProperty('--pgscale', String((entry.contentRect.width / pageW) || 1));
    if (first) _drawLayerOutlines(layer);   // its texts' outlines waited for it (_drawOutlines)
  });
  layer._ro.observe(wrap);
}

// A detached text layer can miss a resize. Reconnect the text observers
// too, as they stop watching nodes that leave the document.
export function restoreTextLayer(layer, wrap) {
  layer.style.removeProperty('--pgscale');
  wrap.appendChild(layer);
  layer._ro.observe(wrap);
  for (const el of layer.querySelectorAll('.study-text-content')) {
    if (_traced.has(el.parentNode)) _traceOutline(el);
  }
}

// Translate-as-text: the page image is ALREADY the inpainted bg, so the overlay is only the
// translations as DOM text — no per-bubble backgrounds, no reveal targets, and no page-flip zones
// (the reader's own click zones stay in charge). A page that kept no bg is showing its untouched
// original, so it gets no text rather than translations stacked over the source.
