// reader-x/glyphs.ts — the pages' text as the GPU draws it: each glyph once, as a signed distance field (a texel's
// distance to the glyph's edge, kept `range` texels either side), drawn by the glyph worker by the browser's own
// rasterizer; and a page's text as its glyphs' places, read once from the text's own layout (text-scene.ts). The
// render thread draws a page's glyphs over it in the same pass, by the same camera, and the outline is the same field
// at a second distance (the stroke's half width, in px: the DOM's outline is a stroke with round joins, a true
// distance). A field is drawn at a size of its own, a tier: the one of TIERS nearest the size its glyph shows at,
// magnified 1.5 times at most (a field magnified more shows its edges waving: 4 times, at a title's size); with room for its
// outline (its spread: SPREAD_EM, the first at or above the outline's half width), so an outline never reaches past
// its field (past it, its glyph's whole cell took the outline's colour).

export const REF = 64;      // (the size a scene names its faces at, px: a tier's font is that font at the tier's size)
export const SPREAD = 12;   // (the shaders' unit of range, texels: a glyph's own range is given as its px a texel × range / SPREAD)
export const TIERS = [64, 128, 256, 512];
export const SPREAD_EM = [0.19, 0.3, 0.45, 0.65];   // (an outline's half width, ems; wider ones are drawn at 0.65)
// (the atlas's side, texels: 16 MB at most, each glyph's fields kept once for every word (heavytext's 16 pages,
// zoomed: 163 fields, 3.3 MB), the longest undrawn let go when full; a sixth of the pages' GPU budget at most, its
// share taken from theirs while text is on, a power of two from 1024)
export const ATLAS = 4096;
export const atlasFor = (textureBytes: number) => Math.max(1024, Math.min(ATLAS, 2 ** Math.floor(Math.log2(Math.sqrt(textureBytes / 6)))));
export const FIELD_MOST = 768;   // (a field's side at most, texels: a tier that would draw one larger isn't used for it)

// A glyph asked for: its key (glyphKey), as `font` (a CSS font at REF px) draws `ch`; its field asked for at a tier,
// with `range` texels of distance either side of its edge (tierKey)
export const glyphKey = (font: string, ch: string) => `${font}\u0001${ch}`;
export const tierKey = (tier: number, range: number, key: string) => `${tier}\u0002${range}\u0002${key}`;
// (a tier key's font, at its tier's size)
export function tierFont(tk: string) {
  const a = tk.indexOf('\u0002'), b = tk.indexOf('\u0002', a + 1), key = tk.slice(b + 1);
  return { tier: +tk.slice(0, a), range: +tk.slice(a + 1, b), key, font: key.slice(0, key.indexOf('\u0001')).replace(` ${REF}px `, ` ${tk.slice(0, a)}px `), ch: key.slice(key.indexOf('\u0001') + 1) };
}
// What the glyph worker gives back: the field (w × h, one byte a texel, 128 the edge, more inside), and where its cell's
// top left is from the pen (its tier's px, y down); no data for a glyph with nothing to draw (a space)
export type GlyphBits = { key: string; w: number; h: number; ox: number; oy: number; data: Uint8Array | null };

// A page's text (text-scene.ts): its glyphs, each GLYPH floats, in the page's width (1 = the page's width), y down
// from its top. Each: [key's index, pen x, pen y (the baseline), em, turn (1: a quarter turn clockwise, a sideways
// glyph in a column), x scale (text set upright in a column, squeezed), fill r g b a, outline half width (0: none),
// outline r g b a]. Outlines go under every glyph of the page (all are drawn first).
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
export type Scene = { keys: string[]; g: Float32Array; pics?: Pic[]; cards?: Float32Array; w?: number };

// The field of a glyph drawn white on clear (`rgba`, w × h): Felzenszwalb's distance transform, each pixel's own
// coverage taken as its distance from the edge within it (as Mapbox's TinySDF does).
const INF = 1e20;
export function field(rgba: Uint8ClampedArray, w: number, h: number, range: number): Uint8Array {
  const n = w * h, outer = new Float64Array(n), inner = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = rgba[i * 4 + 3] / 255;
    outer[i] = a === 1 ? 0 : a === 0 ? INF : Math.max(0, 0.5 - a) ** 2;
    inner[i] = a === 1 ? INF : a === 0 ? 0 : Math.max(0, a - 0.5) ** 2;
  }
  const len = Math.max(w, h), f = new Float64Array(len), v = new Uint16Array(len), z = new Float64Array(len + 1);
  edt(outer, w, h, f, v, z); edt(inner, w, h, f, v, z);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const d = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);   // (texels, outside positive)
    out[i] = Math.max(0, Math.min(255, Math.round(255 * (0.5 - d / (2 * range)))));
  }
  return out;
}
function edt(g: Float64Array, w: number, h: number, f: Float64Array, v: Uint16Array, z: Float64Array) {
  for (let x = 0; x < w; x++) edt1(g, x, w, h, f, v, z);
  for (let y = 0; y < h; y++) edt1(g, y * w, 1, w, f, v, z);
}
function edt1(g: Float64Array, at: number, stride: number, n: number, f: Float64Array, v: Uint16Array, z: Float64Array) {
  v[0] = 0; z[0] = -INF; z[1] = INF; f[0] = g[at];
  for (let q = 1, k = 0, s = 0; q < n; q++) {
    f[q] = g[at + q * stride];
    const q2 = q * q;
    do { const r = v[k]; s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2; } while (s <= z[k] && --k > -1);
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k], d = q - r;
    g[at + q * stride] = f[r] + d * d;
  }
}

// A glyph drawn on `ctx` (a 2D context of a canvas at least as large) and made a field, as its tier key asks
export function glyphBits(ctx: OffscreenCanvasRenderingContext2D, key: string): GlyphBits {
  const { font, ch, range } = tierFont(key), PAD = range + 2;
  ctx.font = font;
  const m = ctx.measureText(ch);
  // (the pen on a whole pixel: the canvas sets a glyph's origin on its pixel grid, a fraction of a pixel off where
  // it was asked, by up to half a texel at a tier above the size the text shows at, half a px on screen)
  const left = Math.ceil(m.actualBoundingBoxLeft), asc = Math.ceil(m.actualBoundingBoxAscent);
  const gw = left + Math.ceil(m.actualBoundingBoxRight), gh = asc + Math.ceil(m.actualBoundingBoxDescent);
  if (!(gw > 0 && gh > 0)) return { key, w: 0, h: 0, ox: 0, oy: 0, data: null };
  const w = gw + 2 * PAD, h = gh + 2 * PAD;
  if (ctx.canvas.width < w || ctx.canvas.height < h) { ctx.canvas.width = Math.max(ctx.canvas.width, w); ctx.canvas.height = Math.max(ctx.canvas.height, h); ctx.font = font; }
  ctx.clearRect(0, 0, w, h);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
  ctx.fillText(ch, PAD + left, PAD + asc);
  const data = field(ctx.getImageData(0, 0, w, h).data, w, h, range);
  return { key, w, h, ox: -(PAD + left), oy: -(PAD + asc), data };
}

// A glyph by its ID, a part of a word its face shapes (shaper.ts): its key's text is GID and the ID. Drawn from its
// outline (shaper.ts glyphOutline: a path in its tier's px from the pen, y down, and its box) and made a field
export const GID = '\u0003';
export type Outline = { path: Path2D; x0: number; y0: number; x1: number; y1: number; stroke: number };
export function outlineBits(ctx: OffscreenCanvasRenderingContext2D, key: string, o: Outline | null): GlyphBits {
  const { range } = tierFont(key), PAD = range + 2;
  if (!o || !(o.x1 > o.x0 && o.y1 > o.y0)) return { key, w: 0, h: 0, ox: 0, oy: 0, data: null };
  const left = Math.ceil(-o.x0), asc = Math.ceil(-o.y0), w = left + Math.ceil(o.x1) + 2 * PAD, h = asc + Math.ceil(o.y1) + 2 * PAD;
  if (ctx.canvas.width < w || ctx.canvas.height < h) { ctx.canvas.width = Math.max(ctx.canvas.width, w); ctx.canvas.height = Math.max(ctx.canvas.height, h); }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
  ctx.setTransform(1, 0, 0, 1, PAD + left, PAD + asc);
  ctx.fillStyle = '#fff'; ctx.fill(o.path);
  if (o.stroke) { ctx.strokeStyle = '#fff'; ctx.lineWidth = o.stroke; ctx.lineJoin = 'miter'; ctx.miterLimit = 4; ctx.stroke(o.path); }   // (bold synthesized)
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { key, w, h, ox: -(PAD + left), oy: -(PAD + asc), data: field(ctx.getImageData(0, 0, w, h).data, w, h, range) };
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
