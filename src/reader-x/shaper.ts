// reader-x/shaper.ts — the page's text as its face shapes it (HarfBuzz, as the browser shapes it: the same face's
// bytes, its default features, kerning), in the glyph worker: a word (or a character) as its glyphs' IDs and pens,
// and each glyph's outline as curves for the shaders (glyphs.ts). A word the face can't shape whole here (a glyph it
// lacks, a face whose bytes aren't to be had, a variable or split face) is left to the browser's own rasterizer, a
// bitmap the whole word at the size it shows.
import { REF, VERT, packCurves, type Face } from './glyphs';

type Hb = { Blob: any; Face: any; Font: any; Buffer: any; shape: (font: any, buf: any) => void };
let hb: Promise<Hb | null> | null = null, hbUrl = '';
// (HarfBuzz, vendor/harfbuzzjs, at the address the page gives (the site's root, served as files), loaded once a word is
// first shaped: only where the GPU draws text)
export const setHarfbuzz = (url: string) => { hbUrl = url; };
const harfbuzz = () => (hb ??= (hbUrl ? import(/* @vite-ignore */ hbUrl) : Promise.reject()).catch(() => null));

type Font = { font: any; upem: number; bold: boolean; skew: boolean };
const faces: Face[] = [];
const bytesOf = new Map<string, Promise<ArrayBuffer | null>>();
const fontOf = new Map<string, Promise<Font | null>>();
export function knowFace(f: Face) { faces.push(f); fontOf.clear(); }

const unq = (s: string) => s.trim().replace(/^["']|["']$/g, '');
const weightOf = (w: string | undefined) => (w == null || w === 'normal' ? 400 : w === 'bold' ? 700 : /^\d+$/.test(w.trim()) ? +w : NaN);
// (CSS font matching's weight order: the face nearest `want` the way CSS looks for it)
function weightRank(want: number, has: number) {
  if (has === want) return 0;
  if (want > 500) return has > want ? has - want : 1000 + want - has;
  if (want < 400) return has < want ? want - has : 1000 + has - want;
  if (want === 400 && has === 500) return 1;
  if (want === 500 && has === 400) return 1;
  return has < want ? 100 + want - has : 1000 + has - want;
}
async function bytes(f: Face): Promise<ArrayBuffer | null> {
  const url = f.url || /url\("([^"]+)"\)/.exec(f.src || '')?.[1];
  if (!url) return null;
  let b = bytesOf.get(url);
  if (!b) {
    b = (async () => {
      const store = f.url ? await caches.open('shiori-study-fonts').catch(() => null) : null;
      const res = (store && await store.match(url).catch(() => null)) || await fetch(url, { mode: 'cors', credentials: 'omit' });
      const buf = await res.arrayBuffer(), tag = new Uint8Array(buf, 0, 4).reduce((a, c) => a + String.fromCharCode(c), '');
      return ['\0\u0001\0\0', 'OTTO', 'true'].includes(tag) ? buf : null;   // (a compressed face, WOFF: left to the canvas)
    })().catch(() => null);
    bytesOf.set(url, b);
  }
  return b;
}
// (a face's own style, as its file has it: bold by its weight class (600 or more), OS/2's bold bit or head's; slanted
// by OS/2's italic or oblique bit or head's italic. A face's file bold by its bits alone (a weight class of 400) is
// drawn by the browser as it is, unsynthesized)
function ownStyle(face: any) {
  const os2 = face.referenceTable('OS/2') as Uint8Array | undefined, head = face.referenceTable('head') as Uint8Array | undefined;
  const sel = os2 && os2.length >= 64 ? (os2[62] << 8) | os2[63] : 0, mac = head && head.length >= 46 ? (head[44] << 8) | head[45] : 0;
  return { bold: (os2 && os2.length >= 6 ? (os2[4] << 8) | os2[5] : 400) >= 600 || !!(sel & 0x20) || !!(mac & 1), slant: !!(sel & 0x201) || !!(mac & 2) };
}
// The face a CSS font (`style weight Npx families`) draws in, as the browser picks it from the page's faces, and what
// it synthesizes on it: bold asked for 600 or more on a face lighter (by its rule and by its own weight, OS/2's: a
// bold face's file under a rule of none is drawn as it is), a slant asked for on an upright face (by its rule and by
// its own, OS/2's italic or oblique bit); null when it isn't one HarfBuzz is given here
function fontFor(css: string): Promise<Font | null> {
  css = css.replace(/\s[\d.]+px\s/, ' 1px ');   // (one font for every size)
  let p = fontOf.get(css);
  if (!p) {
    p = (async () => {
      const m = /^(.*?)\s+(\d+)\s+[\d.]+px\s+(.*)$/.exec(css);
      if (!m) return null;
      const style = m[1], want = +m[2], family = unq(m[3].split(',')[0]);
      const list = faces.filter((f) => f.family === family);
      if (!list.length || list.some((f) => f.desc?.unicodeRange)) return null;
      const slanted = (f: Face) => /italic|oblique/.test(f.desc?.style || '');
      let best: Face | null = null, rank = Infinity;
      for (const f of list) {
        const w = weightOf(f.desc?.weight);
        if (!Number.isFinite(w)) return null;   // (a weight range: a variable face)
        const r = (slanted(f) === (style !== 'normal') ? 0 : 10000) + weightRank(want, w);
        if (r < rank) { rank = r; best = f; }
      }
      const buf = best && await bytes(best), H = buf && await harfbuzz();
      if (!buf || !H || !best) return null;
      const face = new H.Face(new H.Blob(buf)), own = ownStyle(face);
      return { font: new H.Font(face), upem: face.upem, bold: want >= 600 && weightOf(best.desc?.weight) < 600 && !own.bold, skew: style !== 'normal' && !slanted(best) && !own.slant };
    })().catch(() => null);
    fontOf.set(css, p);
  }
  return p;
}
// A word's glyphs in `font` (a CSS font at REF px): `at`, [glyph ID, pen x, pen y (down)] each, in REF px from the
// word's pen; null for a word left to the canvas. A word set upright in a column (VERT before it) is shaped top to
// bottom, as the browser shapes it there: its vertical forms (、。「」ー), each glyph hung from its vertical origin
// (VORG, or its vertical metrics), its pen as text-scene.ts puts it (the advance's left and the face's ascent, as a
// canvas reads it, from the top of its advance). `canvas`: the browser's canvas draws it as shaped (a canvas sets text
// across only: not a word whose glyphs a column changes)
let meas: OffscreenCanvasRenderingContext2D | null = null;
export async function shapeWord(font: string, word: string): Promise<{ at: Float32Array; canvas: boolean } | null> {
  const f = await fontFor(font), H = f && await harfbuzz();
  if (!f || !H) return null;
  const vert = word[0] === VERT, text = vert ? word.slice(1) : word;
  const run = (ttb: boolean) => {
    const buf = new H.Buffer();
    try {
      buf.addText(text); buf.guessSegmentProperties(); if (ttb) buf.setDirection(6); H.shape(f.font, buf);   // (6: HB_DIRECTION_TTB)
      return { info: buf.getGlyphInfos() as { codepoint: number }[], pos: buf.getGlyphPositions() as { xAdvance: number; yAdvance: number; xOffset: number; yOffset: number }[] };
    } finally { buf.destroy?.(); }
  };
  const { info, pos } = run(vert), s = REF / f.upem, out = new Float32Array(info.length * 3);
  let canvas = true, x = 0, y = 0;
  if (vert) {
    const across = run(false);
    canvas = across.info.length === info.length && across.info.every((g, j) => g.codepoint === info[j].codepoint);
    await ((globalThis as any).fonts as FontFaceSet | undefined)?.load(font, 'H').catch(() => {});   // (its face in, for its metrics)
    meas ??= new OffscreenCanvas(1, 1).getContext('2d')!;
    meas.font = font;
    x = f.font.glyphHAdvance(info[0]?.codepoint ?? 0) / 2;   // (from the advance's left to the column's middle, font units)
    y = -meas.measureText('H').fontBoundingBoxAscent / s;   // (from the face's ascent up to the top of the advance)
  }
  for (let j = 0; j < info.length; j++) {
    if (info[j].codepoint === 0) return null;   // (a glyph the face lacks: the browser falls back to another face)
    out[j * 3] = info[j].codepoint; out[j * 3 + 1] = (x + pos[j].xOffset) * s; out[j * 3 + 2] = (y - pos[j].yOffset) * s;
    x += pos[j].xAdvance; y -= pos[j].yAdvance;
  }
  return { at: out, canvas };
}
// A glyph by its ID in `font` (a CSS font), as the shaders draw it (glyphs.ts packCurves): its outline's curves in ems,
// y up, a cubic split in quadratics within a 4000th of an em of it, slanted as Skia slants (a quarter), its bold to be
// synthesized marked (the shaders widen it as Skia strokes it); null when its face isn't had
export async function glyphCurves(font: string, gid: number): Promise<Float32Array | null> {
  const f = await fontFor(font);
  if (!f) return null;
  const c = quads(f.font.glyphToPath(gid), f.upem);
  if (f.skew) for (let k = 0; k < c.length; k += 2) c[k] += c[k + 1] / 4;
  return packCurves(c, f.bold);
}
// (HarfBuzz's path, an SVG path in font units, as quadratics [x1 y1 x2 y2 x3 y3] in ems: a cubic split till each
// piece's quadratic (its control where the piece's tangents meet, halfway) is within `tol` ems)
export function quads(d: string, upem: number, tol = 1 / 4000): Float32Array {
  const out: number[] = [], s = 1 / upem, tok = d.match(/[MLQCZ]|-?[\d.]+(?:e-?\d+)?/g) || [];
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = '';
  const n = () => +tok[i++] * s;
  const line = (X: number, Y: number) => { if (X !== x || Y !== y) out.push(x, y, (x + X) / 2, (y + Y) / 2, X, Y); x = X; y = Y; };
  while (i < tok.length) {
    if (/[MLQCZ]/.test(tok[i])) cmd = tok[i++];
    if (cmd === 'M') { line(sx, sy); x = sx = n(); y = sy = n(); }
    else if (cmd === 'L') line(n(), n());
    else if (cmd === 'Q') { const a = n(), b = n(), X = n(), Y = n(); out.push(x, y, a, b, X, Y); x = X; y = Y; }
    else if (cmd === 'C') {
      const ax = n(), ay = n(), bx = n(), by = n(), X = n(), Y = n(), x0 = x, y0 = y;
      const k = Math.max(1, Math.ceil(Math.cbrt(Math.sqrt(3) / 36 * Math.hypot(X - 3 * bx + 3 * ax - x0, Y - 3 * by + 3 * ay - y0) / tol)));
      const P = (t: number, a: number, b: number, c: number, e: number) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * e; };
      const D = (t: number, a: number, b: number, c: number, e: number) => { const u = 1 - t; return 3 * u * u * (b - a) + 6 * u * t * (c - b) + 3 * t * t * (e - c); };
      for (let j = 0; j < k; j++) {
        const t0 = j / k, t1 = (j + 1) / k, h = 1 / k;
        const px = P(t0, x0, ax, bx, X), py = P(t0, y0, ay, by, Y), qx = P(t1, x0, ax, bx, X), qy = P(t1, y0, ay, by, Y);
        out.push(px, py, (px + D(t0, x0, ax, bx, X) * h / 2 + qx - D(t1, x0, ax, bx, X) * h / 2) / 2, (py + D(t0, y0, ay, by, Y) * h / 2 + qy - D(t1, y0, ay, by, Y) * h / 2) / 2, qx, qy);
      }
      x = X; y = Y;
    } else if (cmd === 'Z') { line(sx, sy); cmd = ''; }
    else i++;
  }
  line(sx, sy);
  return new Float32Array(out);
}
