// reader-x/layout.ts — where engine X puts the pages: one world for the strip (pages one under another) and one
// spread at a time for single and double page, in CSS pixels, as the current engine's stylesheet sizes them
// (app/reader.css: a page 1280px wide at 100 % unfitted, the window's width at its widest fitted to the width,
// the room under the header fitted to the height; a spread two pages of at most 900px). Pure: the main thread
// and the render worker each work it out from the same numbers, so neither waits on the other to know where
// a page is.

export type Mode = 'single' | 'double' | 'strip';
export type Fit = 'off' | 'width' | 'height';
export type Dim = { w: number; h: number };

export type View = {
  mode: Mode; fit: Fit; zoom: number; gap: number; fitMax: number;   // fitMax: the widest a page fitted to the width is, of the window
  rtl: boolean; cover: boolean;                                       // a spread's pages right to left; the first page alone
  vw: number; vh: number; top: number; bottom: number;                // the window, and what the header and the bar take of it
};

// What a page is drawn as before its size is known: the A4 shape the current engine falls back to.
export const FALLBACK_RATIO = 1.414;
const ratioOf = (d: Dim | undefined) => (d && d.w > 0 && d.h > 0 ? d.h / d.w : FALLBACK_RATIO);
const roomH = (v: View) => Math.max(100, v.vh - v.top - v.bottom);

// A page's width in the strip and in single page.
function pageWidth(v: View, d: Dim | undefined, double: boolean) {
  const r = ratioOf(d);
  if (v.fit === 'height') return Math.min(double ? v.vw / 2 : v.vw, v.vw * v.fitMax, roomH(v) / r);
  if (v.fit === 'width') return Math.min(double ? v.vw / 2 : v.vw, v.vw * v.fitMax);
  return (double ? Math.min(v.vw / 2, 900) : Math.min(1280, v.vw)) * v.zoom;
}

// A page's box (its width and height) in the view's mode.
export function pageBox(v: View, d: Dim | undefined): { w: number; h: number } {
  const w = Math.round(pageWidth(v, d, v.mode === 'double'));
  return { w, h: Math.round(w * ratioOf(d)) };
}

// ── The strip: every page's top and height in the world, the world starting under the header ──
export type Strip = { y: Float64Array; h: Float64Array; w: Float64Array; total: number };
export function strip(v: View, dims: (Dim | undefined)[]): Strip {
  const n = dims.length, y = new Float64Array(n), h = new Float64Array(n), w = new Float64Array(n);
  let at = 0;
  for (let i = 0; i < n; i++) {
    const pw = Math.round(pageWidth(v, dims[i], false));
    w[i] = pw; h[i] = Math.round(pw * ratioOf(dims[i])); y[i] = at;
    at += h[i] + (i < n - 1 ? v.gap : 0);
  }
  return { y, h, w, total: at };
}
// The row at world y (the last whose top is at or above it).
export function rowAt(s: Strip, y: number) {
  let lo = 0, hi = s.y.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s.y[m] <= y) lo = m; else hi = m - 1; }
  return Math.max(0, lo);
}
// How far the strip scrolls: its last page's foot at the bottom of the room.
export const stripMax = (v: View, s: Strip) => Math.max(0, s.total - roomH(v));
// The page being read: the one under the reading line, a third of the way down the room.
export const stripPage = (v: View, s: Strip, y: number) => rowAt(s, y + roomH(v) / 3);

// ── Single and double page: spreads ──
// Page indices (0-based) shown together: one each in single page; in double page pairs, the first alone with
// the cover offset on.
export function spreads(v: View, n: number): number[][] {
  if (v.mode !== 'double') return Array.from({ length: n }, (_, i) => [i]);
  const out: number[][] = [];
  let i = 0;
  if (v.cover && n) out.push([i++]);
  for (; i < n; i += 2) out.push(i + 1 < n ? [i, i + 1] : [i]);
  return out;
}
export const spreadOf = (list: number[][], page: number) => {
  let lo = 0, hi = list.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (list[m][0] <= page) lo = m; else hi = m - 1; }
  return lo;
};
// A spread's boxes: each page's x, y (from the top of the room) and size; the whole's height. A spread shorter
// than the room stands in its middle; a taller one starts at the top and scrolls (`scroll` the most it can).
export type Box = { i: number; x: number; y: number; w: number; h: number };
export function spreadBoxes(v: View, pagesOf: number[], dims: (Dim | undefined)[]): { boxes: Box[]; height: number; scroll: number } {
  const double = v.mode === 'double';
  const sized = pagesOf.map((i) => { const w = Math.round(pageWidth(v, dims[i], double)); return { i, w, h: Math.round(w * ratioOf(dims[i])) }; });
  const order = double && v.rtl ? [...sized].reverse() : sized;
  const total = order.reduce((a, b) => a + b.w, 0), height = Math.max(...order.map((b) => b.h));
  let x = Math.round((v.vw - total) / 2);
  const room = roomH(v);
  const top = height < room ? Math.round((room - height) / 2) : 0;
  const boxes = order.map((b) => { const box = { i: b.i, x, y: top + Math.round((height - b.h) / 2), w: b.w, h: b.h }; x += b.w; return box; });
  return { boxes, height, scroll: Math.max(0, height - room) };
}
export const room = roomH;
