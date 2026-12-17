// reader-x/glyph-worker.ts — the glyphs' fields (glyphs.ts), drawn here off the render thread and the page: the
// render thread asks for those its pages' text needs (over its port) and puts them in its atlas as they come. The
// faces are the page's own, told by the main thread (text-scene.ts faceSources): a worker has none of the
// document's web fonts.
import { glyphBits, addFace, type GlyphBits, type Face } from './glyphs';

const scope = self as unknown as { fonts: FontFaceSet; onmessage: ((e: MessageEvent) => void) | null };
const ctx = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
const known = new Set<string>(), loading: Promise<unknown>[] = [];
function add(f: Face) {
  const id = `${f.family}|${f.src || f.url}|${JSON.stringify(f.desc || {})}`;
  if (known.has(id)) return;
  known.add(id);
  loading.push(addFace(scope.fonts, f));
}

async function draw(keys: string[]): Promise<GlyphBits[]> {
  await Promise.all(loading);
  const byFont = new Map<string, string[]>();
  for (const k of keys) { const font = k.slice(0, k.indexOf('\u0001')); (byFont.get(font) || byFont.set(font, []).get(font)!).push(k); }
  const out: GlyphBits[] = [];
  for (const [font, ks] of byFont) {
    await scope.fonts.load(font, ks.map((k) => k.slice(k.indexOf('\u0001') + 1)).join('')).catch(() => {});
    for (const k of ks) out.push(glyphBits(ctx, k));
  }
  return out;
}

scope.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.faces) for (const f of m.faces as Face[]) add(f);
  if (m.port) {
    const port = m.port as MessagePort;
    port.onmessage = async (q: MessageEvent) => {
      const t0 = performance.now(), glyphs = await draw(q.data.keys);
      port.postMessage({ glyphs, ms: performance.now() - t0 }, glyphs.flatMap((g) => (g.data ? [g.data.buffer] : [])));
    };
  }
};
