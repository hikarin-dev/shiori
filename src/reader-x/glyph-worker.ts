// reader-x/glyph-worker.ts — the glyphs' fields (glyphs.ts), drawn here off the render thread and the page: the
// render thread asks for those its pages' text needs (over its port) and puts them in its atlas as they come. The
// faces are the page's own, told by the main thread (text-scene.ts faceSources): a worker has none of the
// document's web fonts. A word its face shapes (a lettered face's alternates, its ligatures) is shaped here
// (shaper.ts) and drawn a glyph at a time, by their IDs.
import { glyphBits, outlineBits, addFace, tierFont, GID, type GlyphBits, type Face } from './glyphs';
import { shapeWord, glyphOutline, knowFace, setHarfbuzz } from './shaper';

const scope = self as unknown as { fonts: FontFaceSet; onmessage: ((e: MessageEvent) => void) | null };
const ctx = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
const known = new Set<string>(), loading: Promise<unknown>[] = [];
function add(f: Face) {
  const id = `${f.family}|${f.src || f.url}|${JSON.stringify(f.desc || {})}`;
  if (known.has(id)) return;
  known.add(id);
  loading.push(addFace(scope.fonts, f));
  knowFace(f);
}

async function draw(keys: string[]): Promise<GlyphBits[]> {
  await Promise.all(loading);
  const byFont = new Map<string, string[]>();
  for (const k of keys) { const font = tierFont(k).font; (byFont.get(font) || byFont.set(font, []).get(font)!).push(k); }
  const out: GlyphBits[] = [];
  for (const [font, ks] of byFont) {
    await scope.fonts.load(font, ks.map((k) => tierFont(k).ch).join('')).catch(() => {});
    for (const k of ks) {
      const ch = tierFont(k).ch;
      out.push(ch[0] === GID ? outlineBits(ctx, k, await glyphOutline(font, +ch.slice(1))) : glyphBits(ctx, k));
    }
  }
  return out;
}

scope.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.hb) setHarfbuzz(m.hb);
  if (m.port) {
    const port = m.port as MessagePort;
    port.onmessage = async (q: MessageEvent) => {
      if (q.data.faces) { for (const f of q.data.faces as Face[]) add(f); return; }   // (told in order with the asks)
      if (q.data.shape) {   // (words, each its glyphs as its face shapes it: null, a word left to the canvas)
        await Promise.all(loading);
        const shaped: [string, Float32Array | null][] = [];
        for (const k of q.data.shape as string[]) { const c = k.indexOf('\u0001'); shaped.push([k, await shapeWord(k.slice(0, c), k.slice(c + 1))]); }
        port.postMessage({ shaped });
        return;
      }
      const t0 = performance.now(), glyphs = await draw(q.data.keys);
      port.postMessage({ glyphs, ms: performance.now() - t0 }, glyphs.flatMap((g) => (g.data ? [g.data.buffer] : [])));
    };
  }
};
