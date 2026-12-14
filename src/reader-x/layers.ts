// reader-x/layers.ts — the pages' text over engine X's pictures: a translation shown as text (or kept as its
// balloons' text pictures), and study mode's balloons, each page's layer built by reader-layers.js as the current
// engine builds it, in a wrap (.page-wrap) of its own over where the page is drawn. The render worker then sends
// each frame here as a picture (render-worker.ts `synced`), drawn in the same task as the wraps are placed for it,
// so text never trails its page; and it draws a page that has text only once that page's layer is built (reader
// spec §3: a page with text shows only with its text). Layers are built for the pages on screen and those next to
// them, a few a frame, and let go beyond. A layout changing (a page's size learnt, a zoom, a resize) keeps them:
// each wrap takes its page's new box on the next frame, and its text scales with it (_syncLayerScale).
import { buildPageLayer } from '@lib/reader-layers.js';
import { studyFor, loadStudyRecords, setStudyPrefs, startStudy, stopStudy, picturesMissing, facesReady, _removeWrapBubbleLayer, _setStudyTextSelectable } from '@lib/reader-study.js';
import { translationView } from '@lib/page-image.js';
import type { Mode } from './layout';

export type TextView = { study: boolean; display: 'image' | 'text' };
type Rect = { x: number; y: number; w: number; h: number };
export const NEAR = 2;           // pages either side of those shown whose layers are built ahead
const BUILDS_A_FRAME = 2; // (a layer is some DOM: at most this many built in one frame's task)

export function textLayers(o: {
  host: HTMLElement; gid: string; urls: string[]; view: TextView; mode: () => Mode; srcMeta: any; prefs: Record<string, unknown>;
  pageW: (i: number) => number; box: (i: number) => Rect | null;
  tell: (need: number[] | null, ready: number[]) => void;   // to the render worker
  again: () => void;                                       // a page's faces are in: build what waited on them
}) {
  const { host, urls, view } = o;
  const wraps = new Map<number, HTMLDivElement>();
  const waiting = new Set<number>();   // faces on their way
  let need: Set<number> | null = null, stopped = false;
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
    try { await loadStudyRecords([o.gid], lists); } catch {}
    if (stopped) return;
    need = new Set(urls.map((_, i) => i).filter(has));
    tell();
  }

  function build(i: number, r: Rect) {
    const wrap = document.createElement('div');
    wrap.className = 'page-wrap';
    wrap.dataset.feedbackPage = String(i + 1);
    wrap.style.cssText = `position:absolute;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;visibility:hidden`;
    buildPageLayer(wrap, urls[i], { study: view.study, translateDisplay: view.display, mode: o.mode(), srcMeta: o.srcMeta, zones: null, pageW: o.pageW(i) });
    host.appendChild(wrap);
    wraps.set(i, wrap);
  }

  // A frame drawn: its pages' wraps placed and shown, the others hidden; layers built for the pages near, and let
  // go beyond them (`rects`: where each page with a picture on screen is, `near`: the pages wanted built).
  function frame(rects: Map<number, Rect>, near: number[]) {
    for (const [i, wrap] of wraps) {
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
    let changed = false, built = 0;
    const keep = new Set(near);
    for (const [i, wrap] of wraps) if (!keep.has(i)) { _removeWrapBubbleLayer(wrap, urls[i]); wrap.remove(); wraps.delete(i); changed = true; }
    for (const i of near) {
      if (built >= BUILDS_A_FRAME || wraps.has(i) || waiting.has(i) || !need.has(i)) continue;
      if (picturesMissing(urls[i])) continue;   // its pictures come with its file (engine.ts readFile)
      const faces = facesReady(urls[i]);
      if (faces) { waiting.add(i); faces.then(() => { waiting.delete(i); if (!stopped) o.again(); }); continue; }
      const r = o.box(i);
      if (!r) continue;
      build(i, r); built++; changed = true;
    }
    if (changed) tell();
  }

  return {
    load, frame,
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
