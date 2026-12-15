// reader-x/layout.ts — where engine X puts the pages: one world for the strip (pages one under another) and one
// spread at a time for single and double page, in CSS pixels, as the current engine's stylesheet sizes them
// (app/reader.css: a page 1280px wide at 100 % unfitted in single page and the strip's whole width in the strip, the window's width at its widest fitted to the width,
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
  left: number; right: number;                                        // what a progress bar down a side takes (page modes)
  dpr?: number;                                                       // the device's pixels a CSS pixel (the strip's rows' edges on them)
  ratio?: number;                                                     // a page of unknown size's height a unit of width:
                                                                      //   the gallery's median page (a page still to come)
  // a series read as one: each chapter's first page (from 0); single and double page pair within a chapter, and
  // with `cards` a chapter's transition page (an empty spread) follows it; the strip leaves `divider` px (its
  // card) under a chapter's last page
  chapters?: number[]; cards?: boolean; divider?: number;
};
// Each chapter's end (one past its last page), of n pages.
const endsOf = (v: View, n: number) => { const s = v.chapters?.length ? v.chapters : [0]; return s.map((_, k) => (k + 1 < s.length ? s[k + 1] : n)); };

// What a page is drawn as before its size is known: the gallery's median page where it has pages, else the A4 shape
// the current engine falls back to.
export const FALLBACK_RATIO = 1.414;
let unknownRatio = FALLBACK_RATIO;
const ratioOf = (d: Dim | undefined) => (d && d.w > 0 && d.h > 0 ? d.h / d.w : unknownRatio);
const known = (v: View) => { unknownRatio = v.ratio && v.ratio > 0 ? v.ratio : FALLBACK_RATIO; };
const roomH = (v: View) => Math.max(100, v.vh - v.top - v.bottom);
// the width the pages have: the window's, less a side bar's line in single and double page (as reader.css pads them)
const roomW = (v: View) => (v.mode === 'strip' ? v.vw : Math.max(100, v.vw - v.left - v.right));

// A page's width in the strip and in single page.
function pageWidth(v: View, d: Dim | undefined, double: boolean) {
  known(v);
  const r = ratioOf(d), aw = roomW(v), half = (aw - v.gap) / 2;   // (a spread's pages fitted: half the width less the gap between them)
  // the strip: a share of its width, the window's (100 % edge to edge); fitted to the width, its whole width whatever
  // the fit's widest (reader.css #stripView > .page-wrap)
  if (v.mode === 'strip') return v.fit === 'height' ? Math.min(aw, roomH(v) / r) : v.fit === 'width' ? aw : aw * Math.min(1, v.zoom);
  if (v.fit === 'height') return Math.min(double ? half : aw, aw * v.fitMax, roomH(v) / r);
  if (v.fit === 'width') return Math.min(double ? half : aw, aw * v.fitMax);
  return (double ? Math.min(aw / 2, 900) : Math.min(1280, v.vw)) * v.zoom;
}

// A page's box (its width and height) in the view's mode. Not rounded: a page fitted to the room fills it exactly
// (rounded in CSS px, at a pixel ratio or zoom other than 1 it ran past the room by a fraction, and the wheel
// scrolled that instead of turning); the render worker draws each box its size rounded to the device's pixels, its
// picture made that size (render-thread.ts onScreen, target).
export function pageBox(v: View, d: Dim | undefined): { w: number; h: number } {
  const w = pageWidth(v, d, v.mode === 'double');
  return { w, h: w * ratioOf(d) };
}
const SLACK = 0.5;   // less than this past the room (a float's error) scrolls nothing

// ── The strip: every page's top and height in the world, the world starting under the header ──
export type Strip = { y: Float64Array; h: Float64Array; w: Float64Array; total: number };
export function strip(v: View, dims: (Dim | undefined)[]): Strip {
  const n = dims.length, y = new Float64Array(n), h = new Float64Array(n), w = new Float64Array(n);
  const ends = new Set(v.divider ? endsOf(v, n) : []);
  // (each row's top and bottom the exact layout's, rounded to the device's pixels: no row drifts from the reader's own
  // engine's place, and the rows meet with no seam, a row's height (its picture's, drawn pixel for pixel) its two
  // edges' difference)
  const k = v.dpr || 1, snap = (x: number) => Math.round(x * k) / k;
  let at = 0;
  for (let i = 0; i < n; i++) {
    const pw = pageWidth(v, dims[i], false), eh = pw * ratioOf(dims[i]);
    w[i] = pw; y[i] = snap(at); h[i] = snap(at + eh) - y[i];
    at += eh + (i < n - 1 ? v.gap : 0) + (ends.has(i + 1) ? v.divider! : 0);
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
export const stripMax = (v: View, s: Strip) => (s.total - roomH(v) > SLACK ? s.total - roomH(v) : 0);
// The page being read, as the current engine has it (_setCurrentPageFromProportion): the room's top line, in rows
// (fractions of a page from one page's top to the next's), rounded; but the next page takes over only once it shows
// at least as much of the screen as the one before it, so the current page is always one the screen shows.
export function stripPage(v: View, s: Strip, y: number) {
  const n = s.y.length;
  if (!n) return 0;
  const i = rowAt(s, y), next = i + 1 < n ? s.y[i + 1] : s.y[i] + s.h[i];
  const at = i + Math.max(0, Math.min(1, (y - s.y[i]) / Math.max(1, next - s.y[i])));
  let row = Math.min(n - 1, Math.round(at));
  const shows = (k: number) => Math.max(0, Math.min(y + roomH(v), s.y[k] + s.h[k]) - Math.max(y, s.y[k]));
  if (row > Math.floor(at) && shows(row) < shows(row - 1)) row--;
  return row;
}

// ── Single and double page: spreads ──
// Page indices (0-based) shown together: one each in single page; in double page pairs, the first alone with
// the cover offset on.
export function spreads(v: View, n: number): number[][] {
  const out: number[][] = [];
  let i = 0;
  for (const end of endsOf(v, n)) {
    if (v.mode !== 'double') for (; i < end; i++) out.push([i]);
    else {
      if (v.cover && i < end) out.push([i++]);
      for (; i < end; i += 2) out.push(i + 1 < end ? [i, i + 1] : [i]);
    }
    if (v.cards) out.push([]);
  }
  return out;
}
export const spreadOf = (list: number[][], page: number) => {
  let lo = 0, hi = list.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if ((list[m][0] ?? list[m - 1]?.at(-1) ?? 0) <= page) lo = m; else hi = m - 1; }
  while (lo > 0 && !list[lo].length) lo--;   // (a page is never on a transition page: the chapter's last before it)
  return lo;
};
// A spread's boxes: each page's x, y (from the top of the room) and size; the whole's height. A spread shorter
// than the room stands in its middle; a taller one starts at the top and scrolls (`scroll` the most it can). One
// wider than the window stands in its middle too, and pans `pan` px either way, half what runs off at most (`over`).
export type Box = { i: number; x: number; y: number; w: number; h: number };
export function spreadBoxes(v: View, pagesOf: number[], dims: (Dim | undefined)[], pan = 0): { boxes: Box[]; height: number; scroll: number; over: number } {
  const double = v.mode === 'double';
  const sized = pagesOf.map((i) => { const w = pageWidth(v, dims[i], double); return { i, w, h: w * ratioOf(dims[i]) }; });
  const order = double && v.rtl ? [...sized].reverse() : sized;
  const gap = double && order.length > 1 ? v.gap : 0;
  const total = order.reduce((a, b) => a + b.w, 0) + gap, height = Math.max(0, ...order.map((b) => b.h));
  const aw = roomW(v), over = total - aw > SLACK ? total - aw : 0;
  let x = v.left + (aw - total) / 2 - Math.max(-over / 2, Math.min(over / 2, pan));
  const room = roomH(v);
  const top = height < room ? (room - height) / 2 : 0;
  const boxes = order.map((b) => { const box = { i: b.i, x, y: top + (height - b.h) / 2, w: b.w, h: b.h }; x += b.w + gap; return box; });
  return { boxes, height, scroll: height - room > SLACK ? height - room : 0, over };
}
export const room = roomH;
