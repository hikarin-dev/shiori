// reader-x/glyph-worker.ts — the glyphs, made here off the render thread and the page: the render thread asks for
// those its pages' text needs (over its port). A word or character of a face HarfBuzz has is shaped here (shaper.ts)
// and its glyphs' curves sent once (glyphs.ts packCurves); small text and the faces not had are drawn by the browser at
// the size they show (glyphs.ts glyphBits). The faces are the page's own, told by the render thread before the asks
// that need them (text-scene.ts faceSources): a worker has none of the document's web fonts.
import { glyphBits, setsLcd, bitmapOf, addFace, glyphKey, GID, type GlyphBits, type Face } from './glyphs';
import { shapeWord, glyphCurves, knowFace, setHarfbuzz } from './shaper';

const scope = self as unknown as { fonts: FontFaceSet; onmessage: ((e: MessageEvent) => void) | null };
const ctx = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
// (opaque: the browser sets text by subpixels only on an opaque canvas, where its system does (ClearType))
const lcdCtx = new OffscreenCanvas(256, 256).getContext('2d', { alpha: false, willReadFrequently: true })!, lcd = setsLcd(lcdCtx);
const known = new Set<string>(), loading: Promise<unknown>[] = [], sent = new Set<string>();
function add(f: Face) {
  const id = `${f.family}|${f.src || f.url}|${JSON.stringify(f.desc || {})}`;
  if (known.has(id)) return;
  known.add(id);
  loading.push(addFace(scope.fonts, f));
  knowFace(f);
}

async function draw(keys: string[]): Promise<GlyphBits[]> {
  await Promise.all(loading);
  // Request the union of codepoints for each face once per batch. This
  // still loads unicode-range subsets, without an async pause per word.
  const fonts = new Map<string, string>();
  for (const k of keys) {
    const { font, ch } = bitmapOf(k);
    fonts.set(font, (fonts.get(font) || '') + ch);
  }
  await Promise.all([...fonts].map(([font, text]) => scope.fonts.load(font, text).catch(() => {})));
  return keys.map(k => glyphBits(ctx, k, lcdCtx));
}

scope.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.hb) setHarfbuzz(m.hb);
  if (m.port) {
    const port = m.port as MessagePort;
    port.postMessage({ lcd });   // (whether small text's bitmaps are by subpixels, as the DOM's text here)
    port.onmessage = async (q: MessageEvent) => {
      if (q.data.faces) { for (const f of q.data.faces as Face[]) add(f); return; }   // (told in order with the asks)
      if (q.data.shape) {   // (words, each its glyphs as its face shapes it, and their curves not sent yet: null, a word left to the browser)
        await Promise.all(loading);
        const shaped: [string, Float32Array | null][] = [], curves: [string, Float32Array][] = [], own: string[] = [];
        for (const k of q.data.shape as string[]) {
          const c = k.indexOf('\u0001'), font = k.slice(0, c), r = await shapeWord(font, k.slice(c + 1)), a = r?.at;
          let ok = !!a;
          for (let j = 0; a && ok && j < a.length; j += 3) {
            const gk = glyphKey(font, GID + a[j]);
            if (sent.has(gk)) continue;
            const d = await glyphCurves(font, a[j]);
            if (d) { sent.add(gk); curves.push([gk, d]); } else ok = false;
          }
          shaped.push([k, ok ? a! : null]);
          if (ok && !r!.canvas) own.push(k);
        }
        port.postMessage({ shaped, curves, own }, curves.map(([, d]) => d.buffer));
        return;
      }
      const t0 = performance.now(), glyphs = await draw(q.data.keys);
      port.postMessage({ glyphs, ms: performance.now() - t0 }, glyphs.flatMap((g) => (g.data ? [g.data.buffer] : [])));
    };
  }
};
