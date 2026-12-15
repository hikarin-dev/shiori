// reader-x/layers.ts — the pages' text over engine X's pictures: a translation shown as text (or kept as its
// balloons' text pictures), and study mode's balloons, each page's layer built by reader-layers.js as the current
// engine builds it, in a wrap (.page-wrap) of its own over where the page is drawn. The render worker then sends
// each frame here as a picture (render-worker.ts `synced`), drawn in the same task as the wraps are placed for it,
// so text never trails its page; and it draws a page that has text only once that page's layer is built (reader
// spec §3: a page with text shows only with its text). Layers are built for the pages on screen and those next to
// them, a few a frame, and let go beyond. A layout changing (a page's size learnt, a zoom, a resize) keeps them:
// each wrap takes its page's new box on the next frame, and its text scales with it (_syncLayerScale).
// Where the browser draws HTML into a canvas (drawable: HTML-in-canvas), the wraps are the engine canvas's own
// drawable children instead: never placed per frame, only sized to their page's box; the browser paints each once
// (and again when it changes: a balloon revealed, hovered, selected, a new size), engine.ts hands that picture to
// the render worker, which draws it over its page in the same pass. At rest they are placed where their pages are
// drawn (updateElementGeometry's canvasTransform), so the pointer, selection and feedback find them; moving, they
// take no pointer (clearElementGeometry).
import { buildPageLayer } from '@lib/reader-layers.js';
import { studyFor, loadStudyRecords, setStudyPrefs, startStudy, stopStudy, picturesMissing, facesReady, _removeWrapBubbleLayer, _setStudyTextSelectable } from '@lib/reader-study.js';
import { translationView } from '@lib/page-image.js';
import type { Mode } from './layout';

export type TextView = { study: boolean; display: 'image' | 'text' };
type Rect = { x: number; y: number; w: number; h: number };
export const NEAR = 2;           // pages either side of those shown whose layers are built ahead
const BUILDS_A_FRAME = 1; // (a layer is some DOM, 50-80 ms of the main thread for a page of translated text: one a frame's task)
// (a layer sized again (a zoom step) draws its texts' outlines again, some 1 ms each: 7 pages of balloons at once were a
// 260 ms task. One a frame, the pages shown first; the rest keep their text's picture, scaled, until theirs comes)
const RESIZES_A_FRAME = 1;

export function textLayers(o: {
  // (gids: the gallery's, or each chapter's of a series; srcMeta: the metadata of page i's gallery)
  host: HTMLElement; gids: string[]; urls: string[]; view: TextView; mode: () => Mode; srcMeta: (i: number) => any; prefs: Record<string, unknown>;
  pageW: (i: number) => number; box: (i: number) => Rect | null;
  tell: (need: number[] | null, ready: number[]) => void;   // to the render worker
  again: () => void;                                       // a page's faces are in: build what waited on them
  moving?: () => boolean;                                  // (moving: one layer built a frame, as most are passed before they show)
  drawable?: HTMLCanvasElement;                            // HTML-in-canvas: the wraps are this canvas's children
  built?: (i: number) => void;                             // a page's layer built (its text's latency counted from here)
  pictures?: (i: number) => Promise<void> | null;          // its study pictures read (a view switched in place: its file was read before), or null: they come with its file
}) {
  const { host, urls, view } = o;
  const wraps = new Map<number, HTMLDivElement>();
  const waiting = new Set<number>();   // faces on their way
  let need: Set<number> | null = null, stopped = false, more = false, builtIn = 0, sizedIn = 0;
  setStudyPrefs({ display: o.prefs.readerStudyDisplay === 'text' ? 'text' : 'hardcoded_images', original: o.prefs.readerStudyOriginal === 'text' ? 'text' : 'image',
    srcFont: o.prefs.readerStudySrcFont === 'kiwi' ? 'kiwi' : 'yasashisa', furigana: o.prefs.readerFurigana === 'on' });
  startStudy();
  if (view.study) document.body.classList.add('study-mode');
  // study text is selectable only while Ctrl is held, as in the current engine (engine.ts's keys): at rest a
  // balloon hovers as its outline alone, the text's own ring kept for Ctrl
  _setStudyTextSelectable(false);

  const has = (i: number) => {
    const s = studyFor(urls[i]);
    if (!s) return false;
    return view.study ? Array.isArray(s.bubbles) && s.bubbles.length > 0 : !!translationView(s, view.display).overlay;
  };
  const tell = () => o.tell(need ? [...need] : null, [...wraps.keys()].filter((i) => wraps.get(i)!.isConnected));

  // the gallery's study records (their balloons and page sizes, no pictures): then which pages have text is known
  async function load(lists: any) {
    try { await loadStudyRecords(o.gids, lists); } catch {}
    if (stopped) return;
    need = new Set(urls.map((_, i) => i).filter(has));
    tell();
    o.again();   // (the layers near built now, not at the next move)
  }

  function build(i: number, r: Rect) {
    const wrap = document.createElement('div');
    wrap.className = 'page-wrap';
    wrap.dataset.feedbackPage = String(i + 1);
    if (o.drawable) { wrap.setAttribute('drawable', ''); wrap.classList.add('rx-unplaced'); wrap.style.cssText = `position:absolute;left:0;top:0;width:${r.w}px;height:${r.h}px`; }
    else wrap.style.cssText = `position:absolute;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;visibility:hidden`;
    buildPageLayer(wrap, urls[i], { study: view.study, translateDisplay: view.display, mode: o.mode(), srcMeta: o.srcMeta(i), zones: null, pageW: o.pageW(i) });
    host.appendChild(wrap);
    wraps.set(i, wrap);
    o.built?.(i);
  }

  // A frame drawn: its pages' wraps placed and shown, the others hidden; layers built for `near`, in its order, and
  // let go beyond `near` and `keepToo` (`rects`: where each page with a picture on screen is). A wrap let go keeps
  // its text's picture in the render worker (drawable): only the DOM goes.
  function again() { if (!more) { more = true; requestAnimationFrame(() => { more = false; if (!stopped) o.again(); }); } }
  function frame(rects: Map<number, Rect>, near: number[], keepToo: number[] = []) {
    if (o.drawable) {   // (sized only: their pictures are drawn by the render worker)
      for (const i of new Set([...rects.keys(), ...near, ...keepToo, ...wraps.keys()])) {
        const wrap = wraps.get(i), r = wrap && (rects.get(i) || o.box(i)), s = wrap?.style;
        if (!r || !s || s.width === `${r.w}px`) continue;
        if (sizedIn >= RESIZES_A_FRAME) { again(); break; }   // (by the frame, as builds are)
        s.width = `${r.w}px`; s.height = `${r.h}px`;
        if (!sizedIn++) requestAnimationFrame(() => { sizedIn = 0; });
      }
    } else for (const [i, wrap] of wraps) {
      const r = rects.get(i);
      if (r) {
        const s = wrap.style;
        if (s.left !== `${r.x}px`) s.left = `${r.x}px`;
        if (s.top !== `${r.y}px`) s.top = `${r.y}px`;
        if (s.width !== `${r.w}px`) { s.width = `${r.w}px`; s.height = `${r.h}px`; }
        if (s.visibility) s.visibility = '';
      } else if (wrap.style.visibility !== 'hidden') wrap.style.visibility = 'hidden';
    }
    if (!need) return;
    let changed = false;
    const keep = new Set([...near, ...keepToo]);
    for (const [i, wrap] of wraps) if (!keep.has(i)) { _removeWrapBubbleLayer(wrap, urls[i]); wrap.remove(); wraps.delete(i); changed = true; }
    for (const i of near) {
      if (wraps.has(i) || waiting.has(i) || !need.has(i)) continue;
      // (a frame's share built: the rest on the next, whether or not anything moves meanwhile)
      // (counted by the frame, not by the call: called several times in a frame, it built a dozen layers in one, and their
      // outlines, drawn as each first took its scale, laid the page out again for each: a 230 ms task after a zoom step)
      if (builtIn >= BUILDS_A_FRAME) { again(); break; }
      if (picturesMissing(urls[i])) {   // its pictures come with its file (engine.ts readFile), or are read for it
        const read = o.pictures?.(i);
        if (read) { waiting.add(i); read.finally(() => { waiting.delete(i); if (!stopped) o.again(); }); }
        continue;
      }
      const faces = facesReady(urls[i]);
      if (faces) { waiting.add(i); faces.then(() => { waiting.delete(i); if (!stopped) o.again(); }); continue; }
      const r = o.box(i);
      if (!r) continue;
      build(i, r); changed = true;
      if (!builtIn++) requestAnimationFrame(() => { builtIn = 0; });
    }
    if (changed) tell();
  }

  // (drawable) at rest: each wrap placed where its page is drawn, for the pointer; moving (null): none takes it
  // (its place for the pointer is the canvas's own (updateElementGeometry's canvasTransform), never a CSS transform:
  // a wrap is painted with its CSS transform, and taken so its text was drawn a page's offset away, mostly off its page)
  function place(rects: Map<number, Rect> | null) {
    if (!o.drawable) return;
    const c = o.drawable as unknown as { updateElementGeometry(e: Element, o?: { canvasTransform: DOMMatrix }): void; clearElementGeometry(e: Element): void };
    for (const [i, wrap] of wraps) {
      const r = rects?.get(i);
      try { if (r) c.updateElementGeometry(wrap, { canvasTransform: new DOMMatrix([1, 0, 0, 1, r.x, r.y]) }); else c.clearElementGeometry(wrap); } catch {}
      // (Chrome 159 hits a drawable child over the whole canvas, where it is placed or not: the wrap itself never
      // takes the pointer, only its balloons and text, and those only while placed: reader.css)
      if (wrap.classList.contains('rx-unplaced') !== !r) wrap.classList.toggle('rx-unplaced', !r);
    }
  }
  // the wrap of page i (drawable: its picture asked for by the canvas's paint event)
  const pageOf = (el: Element) => (wraps.get(Number((el as HTMLElement).dataset?.feedbackPage) - 1) === el ? Number((el as HTMLElement).dataset.feedbackPage) - 1 : -1);
  // pages translated since they were read (engine.ts live): their layers built again, those near; which need text now
  function refresh(list: number[]) {
    for (const i of list) { const w = wraps.get(i); if (w) { _removeWrapBubbleLayer(w, urls[i]); w.remove(); wraps.delete(i); } }
    if (need) { need = new Set(urls.map((_, i) => i).filter(has)); tell(); }
    return list.filter((i) => need?.has(i));
  }
  return {
    load, frame, place, pageOf, refresh, wraps: () => wraps,
    stop() {
      stopped = true;
      for (const [i, wrap] of wraps) { _removeWrapBubbleLayer(wrap, urls[i]); wrap.remove(); }
      wraps.clear();
      stopStudy();
      document.body.classList.remove('study-mode');
      _setStudyTextSelectable(false);
    },
  };
}
