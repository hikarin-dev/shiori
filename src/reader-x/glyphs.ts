// reader-x/glyphs.ts — the pages' text as the GPU draws it, two ways. A glyph of a face whose bytes HarfBuzz has
// (shaper.ts) is its outline's curves (quadratic, a cubic split), drawn by the Slug method (Lengyel's; public domain
// since 2026-03-17): each pixel covered by what the rays across and down it cross, exactly at any size, an outline (a
// stroke with round joins, as the DOM's) by the exact distance to the curves; its curves kept once, a few KB, nothing
// let go. Text under SMALL_PX, where the browser's rasterizer fits its glyphs to the pixel grid (hinting: 16 to 27 %
// of their ink placed otherwise at 10 to 16 px, measured), and a face whose bytes aren't had (a system face, a split
// or variable one), are drawn by the browser itself at the size they show, a bitmap kept in an atlas: the small text
// by its curves till its bitmaps are in, a page's at once. And a page's text as its glyphs' places, read once from
// the text's own layout (text-scene.ts): the render thread draws a page's glyphs over it in the same pass, by the
// same camera.

export const REF = 64;      // (the size a scene names its faces at, px)
// (the size, device px an em, under which text is drawn by the browser's rasterizer once its bitmaps are in: the
// curves' edge darkened (gpu.ts), their ink and the DOM's are within 2 % either side of it, so the swap shows no change
// of weight; the hinting's shapes 12 to 15 % of the ink apart at it, 16 to 22 % at 16 px, 7 to 12 % at 32)
export const SMALL_PX = 24;
// (the bitmaps' atlas side as it starts, texels: only small text and the faces not had, 4 MB; grown, twice as wide,
// up to what the GPU's budget allows (render-thread.ts atlasCap))
export const ATLAS = 2048;
// (the curves' store, float4s: 1 MB at first, some 300 glyphs, made twice as large when a frame's own don't fit, up to
// 8 MB; at most, filled again with a frame's own when full)
export const STORE_FIRST = 2048 * 32, STORE_MOST = 2048 * 256;

// A glyph asked for: its key, as `font` (a CSS font at REF px) draws `ch` (a word, a character, or GID and a glyph's
// ID in a shaped word)
export const glyphKey = (font: string, ch: string) => `${font}\u0001${ch}`;
export const GID = '\u0003';
// (before a character set upright in a column: shaped top to bottom (shaper.ts), drawn by the canvas as the character)
export const VERT = '\u0004';
// A bitmap asked for: a glyph key at `px` device px an em (to a 16th), its pen `q` quarters of a px into its pixel,
// its outline's half width `r` px (0: its fill; else the outline, round joined, with the fill), its x scale `sx`
// (text set upright in a column, squeezed: drawn so by the browser, never the bitmap scaled), and `lcd`, the fill's
// lightness in eighths (0 to 7) where the browser sets text by its LCD's subpixels (ClearType), as it would the DOM's:
// its coverage a channel each, as the browser's own for text that light (its masks differ by lightness); '' in grey
export const bitmapKey = (px: number, q: number, r: number, key: string, sx = 1, lcd = '') => `${Math.round(px * 16) / 16}\u0002${q}\u0002${Math.round(r * 16) / 16}\u0002${Math.round(sx * 64) / 64}\u0002${lcd}\u0002${key}`;
export function bitmapOf(bk: string) {
  const [px, q, r, sx, lcd] = bk.split('\u0002', 5), key = bk.slice(px.length + q.length + r.length + sx.length + lcd.length + 5), c = key.indexOf('\u0001');
  return { px: +px, q: +q, r: +r, sx: +sx, lcd, key, font: key.slice(0, c).replace(` ${REF}px `, ` ${px}px `), ch: key.slice(c + 1).replace(VERT, '') };
}
// What the glyph worker gives back for a bitmap: its coverage (w × h, a byte a pixel; with `lcd`, three, red, green and
// blue, a pixel), where its top left is from the pen (px, y down); no data for a glyph with nothing to draw (a space)
export type GlyphBits = { key: string; w: number; h: number; ox: number; oy: number; data: Uint8Array | null; lcd?: boolean };
// Whether the browser sets text by subpixels here (ClearType on, as the DOM's text over an opaque page is): an opaque
// canvas's text then has colour at its edges (`ctx`: an opaque 2D context)
export function setsLcd(ctx: OffscreenCanvasRenderingContext2D): boolean {
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 40, 20); ctx.fillStyle = '#000'; ctx.font = '13px sans-serif'; ctx.textBaseline = 'alphabetic';
  ctx.fillText('mwl', 2, 15);
  const d = ctx.getImageData(0, 0, 40, 20).data;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - d[i + 2]) > 24) return true;
  return false;
}

// A page's text (text-scene.ts): its glyphs, each GLYPH floats, in the page's width (1 = the page's width), y down
// from its top. Each: [key's index, pen x, pen y (the baseline), em, turn (1: a quarter turn clockwise, a sideways
// glyph in a column), x scale (text set upright in a column, squeezed), fill r g b a, outline half width (0: none),
// outline r g b a]. A balloon's outlines go under its glyphs, balloon after balloon as the DOM draws them (`b`: the
// first glyph of each balloon, when there are more than one).
export const GLYPH = 15;
// Besides its glyphs, a study layer's pictures and cards, drawn under them: `pics`, each a picture of the layer (a
// clean page's patch, a balloon's lettered text) as its part `r` of the page [x, y, w, h] (fractions of the page's
// width and height), in the layer's order; `cards`, CARD floats each, a balloon's text set on a card (reader.css
// .study-text.boxed): [x, y, w, h, corner radius, fill r g b a, ring width, ring r g b a, shadow's drop, blur, its
// r g b a], lengths in the page's width.
export const CARD = 20;
export type Pic = { url: string; r: number[] };
// (w: the width, CSS px, of the box its page's text was laid out in: the text's lines fall on whole pixels of that
// size, so a scene read at another size is up to a device px off at this one)
export type Scene = { keys: string[]; g: Float32Array; b?: number[]; pics?: Pic[]; cards?: Float32Array; w?: number };

// A glyph drawn by the browser at the size it shows (`ctx`, a 2D context; `lcdCtx`, an opaque one, for the subpixels'),
// as its bitmap key asks: the DOM's own pixels (the same rasterizer: 0 % apart, measured)
export function glyphBits(ctx: OffscreenCanvasRenderingContext2D, bk: string, lcdCtx?: OffscreenCanvasRenderingContext2D): GlyphBits {
  const { font, ch, q, r, sx, lcd } = bitmapOf(bk);
  if (lcd && lcdCtx && !r) return lcdBits(lcdCtx, bk, font, ch, q, sx, lcd);
  ctx.font = font;
  const m = ctx.measureText(ch), PAD = 2 + Math.ceil(r);
  const left = Math.max(0, Math.ceil(m.actualBoundingBoxLeft * sx - q / 4)), asc = Math.ceil(m.actualBoundingBoxAscent);
  const gw = left + Math.ceil(m.actualBoundingBoxRight * sx + q / 4), gh = asc + Math.ceil(m.actualBoundingBoxDescent);
  if (!(gw > 0 && gh > 0)) return { key: bk, w: 0, h: 0, ox: 0, oy: 0, data: null };
  const w = gw + 2 * PAD, h = gh + 2 * PAD;
  if (ctx.canvas.width < w || ctx.canvas.height < h) { ctx.canvas.width = Math.max(ctx.canvas.width, w); ctx.canvas.height = Math.max(ctx.canvas.height, h); ctx.font = font; }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
  ctx.setTransform(sx, 0, 0, 1, PAD + left + q / 4, PAD + asc);   // (the pen at its place, the glyph squeezed as set)
  if (r) { ctx.lineWidth = 2 * r; ctx.lineJoin = 'round'; ctx.strokeStyle = '#fff'; ctx.strokeText(ch, 0, 0); }
  ctx.fillText(ch, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const px = ctx.getImageData(0, 0, w, h).data, data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = px[i * 4 + 3];
  return { key: bk, w, h, ox: -(PAD + left), oy: -(PAD + asc), data };
}
// (by its subpixels: drawn in a grey of its lightness over black or white, whichever is farther, its coverage a channel
// each read back from how far the ground moved toward the grey)
function lcdBits(ctx: OffscreenCanvasRenderingContext2D, bk: string, font: string, ch: string, q: number, sx: number, lcd: string): GlyphBits {
  ctx.font = font;
  const m = ctx.measureText(ch), PAD = 3;   // (a px more: the subpixels' filter reaches a px either side)
  const left = Math.max(0, Math.ceil(m.actualBoundingBoxLeft * sx - q / 4)), asc = Math.ceil(m.actualBoundingBoxAscent);
  const gw = left + Math.ceil(m.actualBoundingBoxRight * sx + q / 4), gh = asc + Math.ceil(m.actualBoundingBoxDescent);
  if (!(gw > 0 && gh > 0)) return { key: bk, w: 0, h: 0, ox: 0, oy: 0, data: null };
  const w = gw + 2 * PAD, h = gh + 2 * PAD;
  if (ctx.canvas.width < w || ctx.canvas.height < h) { ctx.canvas.width = Math.max(ctx.canvas.width, w); ctx.canvas.height = Math.max(ctx.canvas.height, h); ctx.font = font; }
  const v = Math.round((+lcd + 0.5) * 255 / 8), fg = [v, v, v], bg = fg.map((c) => (c > 127 ? 0 : 255));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = `rgb(${bg.join(',')})`; ctx.fillRect(0, 0, w, h);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.fillStyle = `rgb(${fg.join(',')})`;
  ctx.setTransform(sx, 0, 0, 1, PAD + left + q / 4, PAD + asc);
  ctx.fillText(ch, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const px = ctx.getImageData(0, 0, w, h).data, data = new Uint8Array(w * h * 3), span = fg.map((v, k) => Math.abs(v - bg[k]) || 1);
  for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) data[i * 3 + k] = Math.min(255, Math.round(Math.abs(px[i * 4 + k] - bg[k]) * 255 / span[k]));
  return { key: bk, w, h, ox: -(PAD + left), oy: -(PAD + asc), data, lcd: true };
}

// A glyph's curves as the shaders read them, float4s: [x0 y0 x1 y1: its box, ems, y up] [the index's place, the
// curves' place, bold synthesized (1), how many curves] [NB bands across (by y), then NB down (by x): each its start and count in
// the index, two a float4] [the index: each band's curves, four a float4] [the curves: x1 y1 x2 y2, x3 y3 0 0]. A band
// holds the curves within MARGIN ems of it (an outline's or a bold's distance looks that far; past it, at every curve)
export const NB = 8, MARGIN = 0.25;
export function packCurves(c: Float32Array, bold: boolean): Float32Array {
  const n = c.length / 6;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = 0; k < c.length; k += 2) { x0 = Math.min(x0, c[k]); x1 = Math.max(x1, c[k]); y0 = Math.min(y0, c[k + 1]); y1 = Math.max(y1, c[k + 1]); }
  if (!n) x0 = y0 = x1 = y1 = 0;
  const index: number[] = [], bands: number[] = [];
  for (const axis of [1, 0]) {
    const lo = axis ? y0 : x0, step = ((axis ? y1 : x1) - lo) / NB || 1;
    for (let b = 0; b < NB; b++) {
      const a = lo + b * step - MARGIN, z = lo + (b + 1) * step + MARGIN, start = index.length;
      for (let j = 0; j < n; j++) {
        const p = c[j * 6 + axis], q = c[j * 6 + 2 + axis], r = c[j * 6 + 4 + axis];
        if (Math.max(p, q, r) >= a && Math.min(p, q, r) <= z) index.push(j);
      }
      bands.push(start, index.length - start);
    }
  }
  const at = 2 + NB, cv = at + Math.ceil(index.length / 4), out = new Float32Array((cv + 2 * n) * 4);
  out.set([x0, y0, x1, y1, at, cv, bold ? 1 : 0, n]); out.set(bands, 8); out.set(index, at * 4);
  for (let j = 0; j < n; j++) out.set(c.subarray(j * 6, j * 6 + 6), (cv + 2 * j) * 4);
  return out;
}

// A face of the page's text, as a worker can load it (text-scene.ts faceSources): its @font-face rule's sources, or
// its bytes' address (a lettered face, kept by study-fonts.js)
export type Face = { family: string; src?: string; url?: string; desc?: Record<string, string> };
const FACE_CACHE = 'shiori-study-fonts';
// The face added to `fonts` (a worker's own, or the page's)
export async function addFace(fonts: FontFaceSet, f: Face): Promise<void> {
  try {
    if (!f.url) { fonts.add(new FontFace(f.family, f.src!, f.desc)); return; }
    const store = await caches.open(FACE_CACHE).catch(() => null);
    const res = (store && await store.match(f.url).catch(() => null)) || await fetch(f.url, { mode: 'cors', credentials: 'omit' });
    const face = new FontFace(f.family, await res.arrayBuffer(), f.desc);
    await face.load();
    fonts.add(face);
  } catch { /* the face as the browser falls back from it */ }
}
