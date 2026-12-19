// reader-x/layers.ts — the pages' text layers under engine X's text: a translation shown as text (or kept as its
// balloons' text pictures), and study mode's balloons, each page's layer built by reader-layers.js as the current
// engine builds it, in a wrap (.page-wrap) of its own, sized to its page's box. The render thread draws the text,
// from each layer's own layout (text-scene.ts), and it draws a page that has text only once that page's text is
// in (reader spec §3); the layers themselves are unseen (reader.css .rx-layers), kept for selection, the pointer and
// feedback: placed where their pages are at rest, and taking no pointer while the pages move (rx-unplaced). Layers
// are built for the pages near those shown, a few a frame, and let go beyond; a layout changing (a page's size
// learnt, a zoom, a resize) keeps them: each wrap takes its page's new size, and its text scales with it
// (_syncLayerScale).
import { buildPageLayer } from '@lib/reader-layers.js';
import { studyFor, loadStudyRecords, setStudyPrefs, startStudy, stopStudy, picturesMissing, facesReady, _removeWrapBubbleLayer, _setStudyTextSelectable, _setOutlineTracing } from '@lib/reader-study.js';
import { translationView } from '@lib/page-image.js';
import type { Mode } from './layout';

export type TextView = { study: boolean; display: 'image' | 'text' };
type Rect = { x: number; y: number; w: number; h: number };
export const NEAR = 2;           // pages either side of those shown whose layers are built ahead
// (layers built a frame: as many as fit in BUILD_FRAME_MS by their measured cost, at least one. A layer is some DOM, a
// few ms for a page of translated text now its outlines are the GPU's (they were most of its 50-80 ms))
const BUILD_FRAME_MS = 6;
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
  built?: (i: number) => void;                             // a page's layer built (its text read from it, its latency counted from here)
  pictures?: (i: number) => Promise<void> | null;          // its study pictures read (a view switched in place: its file was read before), or null: they come with its file
}) {
  const { host, urls, view } = o;
  const wraps = new Map<number, HTMLDivElement>();
  const waiting = new Set<number>();   // faces on their way
  let need: Set<number> | null = null, stopped = false, more = false, builtIn = 0, sizedIn = 0;
  let buildMs = 20;   // (a layer's build and its first layout, ms: an average leaning on the latest)
  setStudyPrefs({ display: o.prefs.readerStudyDisplay === 'text' ? 'text' : 'hardcoded_images', original: o.prefs.readerStudyOriginal === 'text' ? 'text' : 'image',
    srcFont: o.prefs.readerStudySrcFont === 'kiwi' ? 'kiwi' : 'yasashisa', furigana: o.prefs.readerFurigana === 'on' });
  startStudy();
  _setOutlineTracing(false);   // (each outline drawn by the GPU from its width: the layer's own never drawn)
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
    wrap.classList.add('rx-unplaced');
    wrap.style.cssText = `position:absolute;left:0;top:0;width:${r.w}px;height:${r.h}px`;
    buildPageLayer(wrap, urls[i], { study: view.study, translateDisplay: view.display, mode: o.mode(), srcMeta: o.srcMeta(i), zones: null, pageW: o.pageW(i),
      cleanPageDrawn: view.study && o.prefs.readerStudyOriginal === 'text' && o.prefs.readerStudyDisplay === 'text' });
    // (its text's scale set now, from the box it is built in: left to the layer's resize observer, as the current
    // engine leaves it, the text was laid out twice, at no scale and then at its own)
    const layer = wrap.querySelector<HTMLElement>('.bubble-layer'), pw = o.pageW(i);
    if (layer && pw > 0 && !layer.style.getPropertyValue('--pgscale')) layer.style.setProperty('--pgscale', String(r.w / pw));
    host.appendChild(wrap);
    wraps.set(i, wrap);
    o.built?.(i);
  }

  // Layers built for `near`, in its order, and let go beyond `near` and `keepToo`, each wrap sized to its page's box
  // (`rects`: where each page with a picture on screen is). A wrap let go keeps its text in the render thread:
  // only the DOM goes.
  function again() { if (!more) { more = true; requestAnimationFrame(() => { more = false; if (!stopped) o.again(); }); } }
  function frame(rects: Map<number, Rect>, near: number[], keepToo: number[] = []) {
    for (const i of new Set([...rects.keys(), ...near, ...keepToo, ...wraps.keys()])) {
      const wrap = wraps.get(i), r = wrap && (rects.get(i) || o.box(i)), s = wrap?.style;
      // (by its number: a width of many decimals reads back shortened (883.1999999999999px as 883.2px), so the page shown
      // was sized again on every call, the one resize a frame spent on it, and the pages near never came to be sized: their
      // text read at the size before a zoom, again and again)
      if (!r || !s || sameW(s, r)) continue;
      if (sizedIn >= RESIZES_A_FRAME) { again(); break; }   // (by the frame, as builds are)
      sizeTo(wrap, r);
      if (!sizedIn++) requestAnimationFrame(() => { sizedIn = 0; });
    }
    if (!need) return;
    let changed = false;
    const keep = new Set([...near, ...keepToo]);
    // (its pictures' addresses kept: the render thread holds its text, and reads its balloons' patches of the clean page
    // from them whenever the page comes back. Let go with the layer, they were gone by then, and the text was drawn over
    // the original's lettering, without its patches, till the layer was built and read again (study, the original as
    // text: half a second after the strip stopped). They cost nothing more: the pictures are held till the page's
    // study is (reader-study.js _pagePictures; the reader's stop, a translation come in))
    for (const [i, wrap] of wraps) if (!keep.has(i)) { _removeWrapBubbleLayer(wrap); wrap.remove(); wraps.delete(i); changed = true; }
    for (const i of near) {
      if (wraps.has(i) || waiting.has(i) || !need.has(i)) continue;
      // (a frame's share built: the rest on the next, whether or not anything moves meanwhile)
      // (counted by the frame, not by the call: called several times in a frame, it built a dozen layers in one, and their
      // outlines, drawn as each first took its scale, laid the page out again for each: a 230 ms task after a zoom step)
      if (builtIn && builtIn * buildMs + buildMs > BUILD_FRAME_MS) { again(); break; }
      if (picturesMissing(urls[i])) {   // its pictures come with its file (engine.ts readFile), or are read for it
        const read = o.pictures?.(i);
        if (read) { waiting.add(i); read.finally(() => { waiting.delete(i); if (!stopped) o.again(); }); }
        continue;
      }
      const faces = facesReady(urls[i]);
      if (faces) { waiting.add(i); faces.then(() => { waiting.delete(i); if (!stopped) o.again(); }); continue; }
      const r = o.box(i);
      if (!r) continue;
      const t0 = performance.now();
      build(i, r); changed = true;
      void wraps.get(i)?.offsetWidth;   // (its layout now, counted in its cost, as it would be in the frame's)
      buildMs = buildMs * 0.8 + (performance.now() - t0) * 0.2;
      if (!builtIn++) requestAnimationFrame(() => { builtIn = 0; });
    }
    if (changed) tell();
  }

  // (a wrap sized, its text's scale with it at once: left to the layer's own observer (reader-layers.js), a text read
  // in between was laid out at the old size in the new box, drawn so, then read again a few px elsewhere (the owner,
  // 2026-12-18: after a zoom, text off by a few px on pages scrolled to, then jumping))
  const sameW = (s: CSSStyleDeclaration, r: Rect) => Math.abs(parseFloat(s.width) - r.w) < 0.01 && Math.abs(parseFloat(s.height) - r.h) < 0.01;
  function sizeTo(wrap: HTMLElement, r: Rect) {
    const s = wrap.style, was = parseFloat(s.width);
    s.width = `${r.w}px`; s.height = `${r.h}px`;
    const layer = wrap.querySelector<HTMLElement>('.bubble-layer'), k = layer && parseFloat(layer.style.getPropertyValue('--pgscale'));
    if (layer && k && was) layer.style.setProperty('--pgscale', String(k * r.w / was));
  }
  // The wraps of `rects` sized to them now, their text's scale with them (reader-layers.js sets it as the wrap is next
  // laid out): a zoom's pages shown, their text read at the new size before they are drawn at it. Those sized.
  function size(rects: Map<number, Rect>) {
    const out: number[] = [];
    for (const [i, r] of rects) {
      const wrap = wraps.get(i), s = wrap?.style;
      if (!wrap || !s || !parseFloat(s.width) || sameW(s, r)) continue;
      sizeTo(wrap, r);
      out.push(i);
    }
    return out;
  }
  // At rest: each wrap placed where its page is drawn, for the pointer, selection and feedback; moving (null): none
  // takes the pointer (its place kept: nothing of it is seen)
  function place(rects: Map<number, Rect> | null) {
    for (const [i, wrap] of wraps) {
      const r = rects?.get(i), s = wrap.style;
      if (r) { if (s.left !== `${r.x}px`) s.left = `${r.x}px`; if (s.top !== `${r.y}px`) s.top = `${r.y}px`; }
      if (wrap.classList.contains('rx-unplaced') !== !r) wrap.classList.toggle('rx-unplaced', !r);
    }
  }
  // the page a wrap is of
  const pageOf = (el: Element) => (wraps.get(Number((el as HTMLElement).dataset?.feedbackPage) - 1) === el ? Number((el as HTMLElement).dataset.feedbackPage) - 1 : -1);
  // pages translated since they were read (engine.ts live): their layers built again, those near; which need text now
  function refresh(list: number[]) {
    for (const i of list) { const w = wraps.get(i); if (w) { _removeWrapBubbleLayer(w, urls[i]); w.remove(); wraps.delete(i); } }
    if (need) {
      for (const i of list) { if (has(i)) need.add(i); else need.delete(i); }
      tell();
    }
    return list.filter((i) => need?.has(i));
  }
  return {
    load, frame, size, place, pageOf, refresh, wraps: () => wraps, buildMs: () => buildMs, needs: (i: number) => !!need?.has(i),
    stop() {
      stopped = true;
      for (const [i, wrap] of wraps) { _removeWrapBubbleLayer(wrap, urls[i]); wrap.remove(); }
      wraps.clear();
      stopStudy(); _setOutlineTracing(true);
      document.body.classList.remove('study-mode');
      _setStudyTextSelectable(false);
    },
  };
}
