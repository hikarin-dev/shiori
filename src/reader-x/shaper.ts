// reader-x/shaper.ts — a word of the page's text as its face shapes it (HarfBuzz, as the browser shapes it: the same
// face's bytes, its default features, kerning), and each glyph of it drawn by its ID, in the glyph worker. A word of a
// face that changes letters by their neighbours (contextual alternates) or joins them (ligatures) was a field of its
// own, the whole word: at a translation's density (some 190 distinct words a page) a page's fields filled half the
// atlas or more. Shaped, a word is its glyphs, each a field kept once for every word: a face's few dozen. A word the
// face can't shape whole here (a glyph it lacks, a face whose bytes aren't to be had, a variable or split face) is
// left to the canvas, a field the whole word, as before.
import { REF, type Face } from './glyphs';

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
// A word's glyphs in `font` (a CSS font at REF px): [glyph ID, pen x, pen y (down)] each, in REF px from the word's
// pen; null for a word left to the canvas
export async function shapeWord(font: string, word: string): Promise<Float32Array | null> {
  const f = await fontFor(font), H = f && await harfbuzz();
  if (!f || !H) return null;
  const buf = new H.Buffer();
  try {
    buf.addText(word); buf.guessSegmentProperties(); H.shape(f.font, buf);
    const info = buf.getGlyphInfos(), pos = buf.getGlyphPositions(), s = REF / f.upem, out = new Float32Array(info.length * 3);
    let x = 0;
    for (let j = 0; j < info.length; j++) {
      if (info[j].codepoint === 0) return null;   // (a glyph the face lacks: the browser falls back to another face)
      out[j * 3] = info[j].codepoint; out[j * 3 + 1] = (x + pos[j].xOffset) * s; out[j * 3 + 2] = -pos[j].yOffset * s;
      x += pos[j].xAdvance;
    }
    return out;
  } finally { buf.destroy?.(); }
}
// A glyph by its ID in `font` (a CSS font at its tier's px), as the browser draws it: its outline at that size, its
// slant and bold synthesized as Skia does (a skew of a quarter; the outline stroked a 32nd of the size wide, a 24th
// at 9 px, between them in steps); its box from the pen, px, y down. Null when its face isn't had
export async function glyphOutline(font: string, gid: number) {
  const f = await fontFor(font);
  if (!f) return null;
  const px = +(/\s([\d.]+)px\s/.exec(font)?.[1] || REF), s = px / f.upem;
  const m = new DOMMatrix([s, 0, f.skew ? s / 4 : 0, -s, 0, 0]);
  const path = new Path2D();
  path.addPath(new Path2D(f.font.glyphToPath(gid)), m);
  const e = f.font.glyphExtents(gid);
  if (!e || !e.width || !e.height) return { path, x0: 0, y0: 0, x1: 0, y1: 0, stroke: 0 };
  const stroke = f.bold ? px * (px >= 36 ? 1 / 32 : px <= 9 ? 1 / 24 : 1 / 24 + (1 / 32 - 1 / 24) * (px - 9) / 27) : 0;
  // (its box: the extents' corners through the skew, and the stroke's half width round it)
  const xs: number[] = [], ys: number[] = [];
  for (const X of [e.xBearing, e.xBearing + e.width]) for (const Y of [e.yBearing, e.yBearing + e.height]) { const p = m.transformPoint({ x: X, y: Y }); xs.push(p.x); ys.push(p.y); }
  const h = stroke / 2 + 1;
  return { path, x0: Math.min(...xs) - h, y0: Math.min(...ys) - h, x1: Math.max(...xs) + h, y1: Math.max(...ys) + h, stroke };
}
