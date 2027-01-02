// reader-x/render-thread.ts — engine X's render thread: the reading area's one canvas, handed over by the main
// thread (transferControlToOffscreen), drawn here in a frame loop of its own, so a busy main thread (React, a
// collection, a menu) never costs a frame of the pages. Pages are quads in one world; the strip is a camera
// sliding down it, single and double page a camera on one spread. The main thread sends where the camera is to
// go (cam) and what the view is (view); this thread moves it there (eased where smooth scrolling is on), and
// decides what to decode, upload and keep:
//   - which pages: those the camera will show when a decode begun now is done (its speed times the time a page
//     takes, measured as it goes), nearest first; a page it will have passed by then is skipped;
//   - files: asked of the main thread (which reads the library) ahead of decoding, kept in memory within their
//     budget, so a page let go from the GPU is a decode away, never a read;
//   - decodes: one at a time on each decode thread (decode-worker.ts), never queued there, so the next one
//     is always chosen for where the camera is then;
//   - uploads: a few milliseconds a frame, a page made its shown size on the GPU (gpu.ts);
//   - the GPU's pages within their budget, the farthest from the camera let go first (behind before ahead).
// Running out of budget, a failed allocation or a lost device shrinks what is kept, never stops the pages:
// a page without its picture shows the reader's card colour, as the current engine's does.
import { webgpu, webgl2, canvas2d, GLYPH_F, type Backend, type Tex, type Quad, type Over } from './gpu';
import { CARD, GLYPH, REF, GID, SMALL_PX, ATLAS, STORE_MOST, glyphKey, bitmapKey, addFace, type Scene, type GlyphBits, type Face, type Pic } from './glyphs';
import { headerSize } from '@lib/page-size.js';
import { playAnimation } from './animation';
import { nextDecode } from './decode-order';
import { DECODE_BYTES, decodeReserveBytes, interactionBudget } from './budget';
import { fileCost, transferFile, type PageFile } from './page-file';
import { isStrip, rowFirst, rowLast, strip, rowAt, spreads, spreadOf, spreadBoxes, pageBox, room, centeredLeft, stripPage, type View, type Dim, type Strip } from './layout';

// Where it runs: a worker of its own (render-worker.ts), or the page itself (engine.ts, where a canvas can't be
// handed to a worker): the messages to and from the main thread, and its frames, go through `scope`.
export type Scope = {
  onmessage: ((e: MessageEvent) => void) | null; postMessage(m: unknown, t?: Transferable[]): void;
  requestAnimationFrame(fn: (t: number) => void): number;
  cancelAnimationFrame?(id: number): void;
};

export function renderThread(scope: Scope) {
  const post = (m: unknown, transfer: Transferable[] = []) => scope.postMessage(m, transfer);

  // (fails: its file's decodes failed in this view: read again once, then left (BAD_FILE), its placeholder shown)
  type Page = { tex: Tex | null; busy: boolean; blob: PageFile | null; used: number; fails?: number; revision?: number; textureCost?: { w: number; h: number; rows: number; bytes: number } };
  const BAD_FILE = 2;
  type Port = { port: MessagePort; job: { id: number; i: number; tw: number; th: number; at: number; trace?: number[]; bytes: number; promoted: boolean } | null };
  type Pixels = { mono?: Uint8Array; i420?: Uint8Array; indexed?: Uint8Array; rg?: Uint8Array; raw?: Uint8Array };
  type Done = { i: number; animation?: string; rows?: number; native?: boolean; image: Pixels & { close(): void }; w: number; h: number; tw: number; th: number; at?: number };

  let be: Backend | null = null;
  let canvas: OffscreenCanvas | HTMLCanvasElement;
  // Text over the pages (a translation as text, study mode): each page's text comes once as its glyphs' places
  // (text-scene.ts, a Scene: some KB a page), kept by view for as long as the reader is open, and drawn over its page
  // in the same pass, by the same camera (gpu.ts): it can't drift, stretch or be drawn twice, and is sharp at any
  // zoom with nothing drawn again. A page that has text shows only once its scene and all its glyphs are in (spec §3):
  // `needText` the pages with text (null: not known yet, all of them).
  let needText: Set<number> | null = null;
  // (t: its box unrounded, [x, y, w] in device px: its text placed as the browser places it, where the picture is put on
  // whole pixels)
  type Q = Quad & { i: number; sc?: Scene | null; t: number[]; paper?: Quad };
  const white = [1, 1, 1];
  let scenes = new Map<number, Scene>();
  const keptScenes = new Map<string, Map<number, Scene>>();   // (the views left's, by view: a switch back has them at once)
  // The glyphs ('gpu' backends: WebGPU, WebGL2; glyphs.ts). A scene's word or character is shaped by the glyph worker
  // (shapes: its glyphs' keys and pens), each glyph's curves coming with it once, kept here for good (a few KB a
  // glyph) and put in the backend's store as a frame draws them (the store full, it is filled again with that frame's
  // own: nothing let go is asked for again, nothing waited for). Small text (under SMALL_PX an em) is drawn as the
  // browser draws it, its bitmaps at the size it shows asked from the glyph worker and kept in the atlas in shelves: a
  // page's small text by its curves till every bitmap of it is in, then by them, in one frame. A word the worker can't
  // shape (a face not had) is a bitmap at every size, its page ready once they are in. The atlas full, the shelves
  // longest undrawn are let go (never one drawn in the last frames: the pages on screen keep theirs). A 'fill' backend
  // (the 2D canvas) draws each from its face instead: a page is ready once its faces are in.
  type Shelf = { y: number; h: number; x: number; used: number; keys: string[]; drawn?: number };
  type Ent = { bk: string; u0: number; v0: number; u1: number; v1: number; ox: number; oy: number; w: number; h: number; shelf: Shelf; lcd: boolean };   // (lcd: three texels a pixel, its subpixels')
  const curves = new Map<string, Float32Array>();   // (by glyph key: its curves, packed)
  const placed = new Map<string, number>();         // (by glyph key: its place in the store, float4s)
  let storeTop = 0, storeFull = false;
  const bitmapAt = new Map<string, Ent>();          // (by bitmap key)
  const blank = new Set<string>();                  // (bitmap keys with nothing to draw: a space)
  const starved = new Set<string>();                // (bitmap keys that found no room: small text drawn by its curves meanwhile)
  let shelves: Shelf[] = [], shelfTop = 0, frameNo = 0, evictions = 0, asks: string[] = [], repackedAt = -Infinity;
  // A held canvas doesn't advance frameNo. Retry on a clock even in that case.
  const REPACK_MS = 500;
  // (probing: a page on screen whose small text went from its bitmaps to its curves since the frame before, or back:
  // its glyphs, summed)
  let lastSmall = new Map<number, boolean>(), swaps = [0, 0];
  let smallBy: [number, string, number][] = [];   // (probing: each page of the last frame, its small text by bitmaps or by curves, and how many glyphs)
  let wrongPhase = 0, missing = 0, missingFrames = 0, staleDrawn = 0, textOff: boolean | 'outline' = false;   // (probing: frames drawn with a glyph of their pages missing; glyphs drawn from a cell let go; the text not drawn (or its outline), to compare the page's own)
  const askedGlyphs = new Set<string>(), lacks = new Map<string, string>();   // (probing: the last frame's glyphs drawn without, and why)
  // (probing: small text drawn by its curves only; and every word's first place drawn, against its page's corner in
  // device px, by its curves or its bitmap ('c', 'b'), across, upright in a column or a quarter turn ('h', 'v', 's'),
  // its size, the frame; and the last frame's)
  let smallAs = '', only: { o?: string; lo?: number; hi?: number } | null = null;   // (and only the words across, upright or turned, of a size)
  const firstAt = new Map<string, [number, number, string, string, number, number]>(), lastAt = new Map<string, [number, number, string, string, number, number]>();
  const logAt = (i: number, j: number, x: number, y: number, src: string, o: string, E: number) => { const k = `${i}:${j}`, v: [number, number, string, string, number, number] = [x, y, src, o, E, frameNo]; if (!firstAt.has(k)) firstAt.set(k, v); lastAt.set(k, v); };
  // (the pages on screen, this frame, and the spread turned to: only their bitmaps may let others go. A page near but
  // off screen has its bitmaps placed only where there is room, those that found none waiting, not asked again, till a
  // shelf is let go)
  let screenIdx = new Set<number>();
  const mayEvict = new Set<string>(), waiting = new Set<string>();
  // (a page near asked for at rest may let go what no frame has drawn since the camera came to rest (restFrame): asked
  // only where there was room, after a fast drive the atlas full of the pages passed, the pages near waited for good,
  // not loaded (the bar's marks: the page read, then one with no text, then gaps; the owner, 2026-12-18/19). What is
  // put in after the rest is never let go so: pages near can't push each other out without end)
  const restAsk = new Set<string>();
  let restFrame = 0;
  const glyphWork = { ms: 0, n: 0 };   // (the glyph worker's time drawing bitmaps, and how many: the dump's)
  let glyphPort: MessagePort | null = null;
  let readyIn = new WeakMap<Scene, number>();   // (a scene found whole, since the last shelf let go)
  let smallAsked = new WeakMap<Scene, number>();
  // (small text's fill set by subpixels, as the DOM's is where the browser does (the glyph worker tells): an upright
  // glyph's, its key carrying its colour's lightness; a sideways one, turned, in grey, as the browser sets turned text;
  // text of SMALL_PX or more in grey: a word not shaped is a bitmap at every size, and three texels a pixel its field at
  // a zoom was wider than the atlas)
  let lcdText = false;
  const lcdIdx: number[] = [], lcdCol: number[] = [];   // (the page's instances by subpixels, in order, and their colours)
  // (the browser's masks differ by the text's lightness alone, in steps: a bitmap a step, its colour put in as drawn)
  const lcdOf = (g: Float32Array, o: number, E: number) => (lcdText && !g[o + 4] && E < SMALL_PX ? String(Math.min(7, Math.floor((0.2126 * g[o + 6] + 0.7152 * g[o + 7] + 0.0722 * g[o + 8]) * 8))) : '');   // (a scene's small text's bitmaps asked, at its page's width)
  const facesIn = new WeakSet<Scene>(), facesAsked = new WeakSet<Scene>();
  // A page's text is ready once its glyphs are, and its layer's pictures (study mode: a balloon revealed)
  // (and read at the size its page is now: one read at another (a zoom since) is never drawn, its page shown as one
  // whose text is still to come, picture and text together once it is read again)
  function textReady(i: number, sc = scenes.get(i)) {
    if (!sc || !be || !sized(i, sc)) return false;
    const p = picsReady(i, sc);
    return glyphsReady(i, sc) && p;
  }
  // (a glyph's place in the store, put there now if it isn't; -1: the store full, filled again for the frame)
  function place(key: string): number {
    const at = placed.get(key);
    if (at !== undefined) return at;
    const d = curves.get(key);
    if (!d || !be) return -1;
    const n = d.length / 4;
    if (storeTop + n > be.storeSize) { storeFull = true; return -1; }
    be.storePut(storeTop, d); placed.set(key, storeTop); storeTop += n;
    return storeTop - n;
  }
  // (a bitmap: had, or asked for; `on`, for a page on screen: kept, and may let others go)
  function bitmap(bk: string, on: boolean): Ent | null {
    const e = bitmapAt.get(bk);
    if (e) { if (on) e.shelf.used = frameNo; return e; }
    if (blank.has(bk)) return null;
    // (one that found no room, asked again for a page on screen once the atlas may be filled again (REPACK_MS): kept
    // from being asked till a shelf was let go, a page on screen waiting for it at rest was never drawn, the screen
    // empty below the page above it (the owner, 2026-12-19, a narrow window, study))
    if (starved.has(bk)) { if (!on || performance.now() - repackedAt <= REPACK_MS) return null; starved.delete(bk); }
    if (on) { mayEvict.add(bk); waiting.delete(bk); } else if (!movingNow()) restAsk.add(bk);
    if (!askedGlyphs.has(bk) && !waiting.has(bk)) { askedGlyphs.add(bk); asks.push(bk); }
    return null;
  }
  // (a place rounded to the device's px, its float's last bits let go first: a word's line falling on a half px (a browser
  // zoom of 125%, a 32 px line) went to the px above in some frames and below in others as the page moved, the sum with
  // the page's place a hair either side of the half)
  const whole = (v: number) => Math.round(Math.round(v * 1024) / 1024);
  const quarter = (x: number) => whole(x * 4) / 4;
  // A reverse turn often asks for exactly the cells just evicted. Retain
  // a bounded set of the worker's coverage bytes, keyed by size, font,
  // colour and fractional position. Repack them between frames.
  const recentBits = new Map<string, GlyphBits>();
  const returnKeys = new Set<string>(), returnBits = new Map<string, GlyphBits>();
  let recentBytes = 0, reused = 0, monoPages = 0;
  function sendAsks() {
    if (asks.length && glyphPort) {
      const keys: string[] = [], hits: GlyphBits[] = [];
      for (const k of asks) {
        const cached = recentBits.get(k) || returnBits.get(k);
        if (!cached) { keys.push(k); continue; }
        recentBits.delete(k); returnBits.delete(k);
        recentBytes -= cached.data!.byteLength;
        hits.push(cached);
      }
      if (keys.length) glyphPort.postMessage({ keys });
      if (hits.length) {
        if (probe) reused += hits.length;
        queueMicrotask(() => { if (!stopped) onGlyphs(hits); });
      }
    }
    if (shapeAsks.length && glyphPort) glyphPort.postMessage({ shape: shapeAsks });
    asks = []; shapeAsks = [];
  }
  // A word as its face shapes it (shaper.ts, in the glyph worker): its glyphs' keys (GID and the glyph's ID) and their
  // pens from the word's [x, y each, REF px]. Null: a word left to the browser, a bitmap (a glyph its face lacks, a face
  // not had). Undefined: asked (only by the pages near)
  type Shaped = { keys: string[]; at: Float32Array; canvas: boolean };   // (canvas: its bitmap the canvas's as shaped (not a column's vertical forms))
  const shapes = new Map<string, Shaped | null>(), shapeAsked = new Set<string>();
  let shapeAsks: string[] = [];
  function partsOf(key: string, ask: boolean): Shaped | null | undefined {
    if (be?.text !== 'gpu') return null;
    const s = shapes.get(key);
    if (s === undefined && ask && !shapeAsked.has(key)) { shapeAsked.add(key); shapeAsks.push(key); }
    return s;
  }
  function onShaped(list: [string, Float32Array | null][], cv: [string, Float32Array][], own: string[]) {
    const curvesOnly = new Set(own);
    for (const [key, d] of cv) curves.set(key, d);
    for (const [key, a] of list) {
      shapeAsked.delete(key);
      if (!a) { shapes.set(key, null); continue; }
      const font = key.slice(0, key.indexOf('\u0001')), n = a.length / 3, keys: string[] = [], at = new Float32Array(n * 2);
      for (let j = 0; j < n; j++) { keys.push(glyphKey(font, GID + a[j * 3])); at[j * 2] = a[j * 3 + 1]; at[j * 2 + 1] = a[j * 3 + 2]; }
      shapes.set(key, { keys, at, canvas: !curvesOnly.has(key) });
    }
    dirty = true; kick();
  }
  // (bitmaps asked for only for the pages within GLYPHS_NEAR of the screen: asked for every page whose text was read
  // (read ahead from the opening, some 200), they filled the atlas over and over. Shapes, the glyphs' curves (once a
  // glyph, in the store), for those and every page whose picture is held: asked near only, a page further ahead had its
  // picture but not its text, not ready (the owner, 2026-12-18: the pages loaded with text on a third to a quarter of
  // text off's), and turned to it waited for its text)
  const GLYPHS_NEAR = 3;
  // During a fast sequence of paired page steps, drawing the shaped
  // outlines can finish before the bitmap worker has rasterised the last
  // row. A word without outlines must still wait for its actual bitmap.
  let deferSmall = false;
  function glyphsReady(i: number, sc: Scene) {
    if (!be) return false;
    if (be.text === 'fill') {
      if (facesIn.has(sc)) return true;
      if (!facesAsked.has(sc)) {
        facesAsked.add(sc);
        const fonts = ((globalThis as any).fonts || (globalThis as any).document?.fonts) as FontFaceSet | undefined, byFont = new Map<string, string>();
        for (const k of sc.keys) { const c = k.indexOf('\u0001'); byFont.set(k.slice(0, c), (byFont.get(k.slice(0, c)) || '') + k.slice(c + 1)); }
        void Promise.all([...byFont].map(([f, chs]) => fonts?.load(f, chs).catch(() => {}))).then(() => { facesIn.add(sc); dirty = true; kick(); });
      }
      return false;
    }
    // (and every page on screen and the spread turned to, however far from the page read: the strip's rows below the
    // first counted from it, and behind (the way last read) counted double, a narrow window's third to sixth row (pages
    // across) was not near, its words not shaped never asked, and it never showed; and at rest the pages asked for
    // (fitNow): a page whose picture is held and whose text was never made ready was not loaded (the bar's marks
    // scattered, the owner, 2026-12-18) and, turned to, waited for its bitmaps)
    const lead = !movingNow() ? 0 : !S ? Math.min(8, Math.ceil(Math.abs(vel) * 0.05) * (SP[cam.s]?.length || 1))
      : S.x && cam.pageStep ? 8 : 0;
    const near = distance(i) <= Math.max(GLYPHS_NEAR, lead) || screenIdx.has(i) || (!movingNow() && fitNow.has(i)), shape = near || !!P[i]?.tex, W = boxOf(i).w * res, g = sc.g;
    let X0 = NaN;
    const phase = (o: number) => { if (Number.isNaN(X0)) X0 = leftOf(i); return quarterOf(sc, o, X0, W); };
    // (the small text's bitmaps asked ahead, once a size: not waited for, its curves drawn till they come. Asked as soon as
    // the text is ready, in the same call: asked on the next, a page near read at rest (a zoom's, read again at the new
    // size) had none asked till something moved, and turned to, its small text came as curves, then as bitmaps)
    const askSmall = () => {
      if (!near || deferSmall || readyIn.get(sc) !== evictions || smallAsked.get(sc) === W) return;
      smallAsked.set(sc, W);
      for (let o = 0; o < g.length; o += GLYPH) { const E = g[o + 3] * W; if (E < SMALL_PX && partsOf(sc.keys[g[o]], false)?.canvas) bitmap(bitmapKey(E, g[o + 4] ? 0 : phase(o), 0, sc.keys[g[o]], g[o + 5], lcdOf(g, o, E)), false); }
      sendAsks();
    };
    if (readyIn.get(sc) === evictions) { askSmall(); return true; }
    const on = screenIdx.has(i);
    let ok = true;
    for (let o = 0; o < g.length; o += GLYPH) {
      const key = sc.keys[g[o]], sh = partsOf(key, shape);
      if (sh === undefined) { ok = false; continue; }
      if (sh) continue;
      // (a word not shaped: its bitmaps, its fill and its outline, at its size)
      if (!near) { ok = false; continue; }
      const E = g[o + 3] * W, q = g[o + 4] ? 0 : phase(o), ow = g[o + 10] * W, sx = g[o + 5];
      // The bitmap contains the fractional part of its pen. Substituting
      // one from a different quarter moves the word when its own arrives.
      for (const r of ow > 0 ? [ow, 0] : [0]) {
        const bk = bitmapKey(E, q, r, key, sx, r ? '' : lcdOf(g, o, E));
        if (!bitmap(bk, on || deferSmall) && !blank.has(bk)) ok = false;
      }
    }
    sendAsks();
    if (ok) { readyIn.set(sc, evictions); askSmall(); }
    return ok;
  }
  // (a word's bitmap made for the quarter px it is drawn on (glyphsFor's bitPen), its page's left edge in: asked for its
  // place in its page alone, a page whose edge falls between px (single page zoomed in: 198.4) had its small text's
  // bitmaps made for the wrong quarters, and turned to, it showed as curves, then as bitmaps)
  function quarterOf(sc: Scene, o: number, X0: number, W: number) {
    const g = sc.g, key = sc.keys[g[o]], sh = partsOf(key, false), v = sh && key.charCodeAt(key.indexOf('\u0001') + 1) === 4;
    const b = quarter(X0 + g[o + 1] * W + (v ? sh.at[0] * (g[o + 3] * W / REF) : 0));
    return (b - Math.floor(b)) * 4;
  }
  // A vertical scroll changes the pen's Y, but a glyph's bitmap depends
  // only on its size, horizontal phase and colour. Hold the atlas entries
  // for a few complete pages and reuse them in both the check and the draw.
  // Atlas growth updates the entries in place. A shelf eviction, zoom,
  // revision or new horizontal origin must force another lookup.
  type SmallText = { entries: (Ent | undefined)[]; used: Set<Shelf>; x: number; width: number; lcd: boolean };
  const ink = new Map<Scene, SmallText>();
  function readyInk(sc: Scene, x: number, width: number) {
    const a = ink.get(sc);
    return a && a.x === x && a.width === width && a.lcd === lcdText ? a : undefined;
  }
  // (a page on screen's small text all in as bitmaps, at the size and the place it is drawn at, or none to wait for;
  // those not in asked for as a page on screen's, which may let others go: asked as a page ahead's, after a zoom they
  // waited for room in an atlas full of the size before's, till the page was drawn by its curves)
  function smallIn(i: number, sc: Scene) {
    if (!be || be.text === 'fill' || smallAs === 'curves' || deferSmall) return true;
    const W = boxOf(i).w * res, g = sc.g, X0 = leftOf(i);
    const saved = readyInk(sc, X0, W);
    if (saved) {
      for (const shelf of saved.used) shelf.used = frameNo;
      return true;
    }
    const n = g.length / GLYPH;
    const save = n <= 4096 && readyIn.get(sc) === evictions;
    const entries = save ? new Array<Ent | undefined>(n) : null;
    const used = new Set<Shelf>();
    let all = true, outOfRoom = false;
    for (let o = 0; o < g.length; o += GLYPH) {
      const E = g[o + 3] * W;
      if (E >= SMALL_PX || !partsOf(sc.keys[g[o]], false)?.canvas) continue;
      const bk = bitmapKey(E, g[o + 4] ? 0 : quarterOf(sc, o, X0, W), 0, sc.keys[g[o]], g[o + 5], lcdOf(g, o, E));
      const entry = bitmap(bk, true);
      if (entry && entries) {
        entries[o / GLYPH] = entry;
        used.add(entry.shelf);
      } else if (!entry && !blank.has(bk)) {
        if (starved.has(bk)) outOfRoom = true;
        else all = false;
      }
    }
    sendAsks();
    if (all && !outOfRoom && entries) {
      if (ink.size >= 8) ink.delete(ink.keys().next().value!);
      ink.set(sc, { entries, used, x: X0, width: W, lcd: lcdText });
    }
    // A turn can transiently exhaust the atlas. Try a complete spread
    // along the way before drawing the landing page in a different weight.
    // The curve fallback remains available once input pauses or stops.
    return all && !(outOfRoom && !S && movingNow() && track.length > 1 && performance.now() - lastMove < 60);
  }
  function letGo(sh: Shelf) {
    if (statsOn) ST.evicted.push(performance.now());
    for (const bk of sh.keys) bitmapAt.delete(bk);
    ink.clear(); sh.keys = []; sh.x = 0; evictions++; starved.clear(); waiting.clear();
    if (probe) textEv.push([performance.timeOrigin + performance.now(), 'shelf', sh.y, sh.h]);
  }
  // The atlas grows (twice the side, what it holds kept in place) before anything is let go, up to a side the GPU's
  // budget for the pages allows a sixth of (the budget of 96 MB: 4096, 16 MB; 48 MB: 2048): let go, a page's small
  // text swapped from its bitmaps to its curves and back as it came near again, a change of weight in motion
  // (double page at zoom 2, the owner-shaped fixture: 1564 shelves let go in 2048). (A test's own side (probing,
  // shiori:readerEngineXAtlas) is its most.)
  const atlasCap = () => { if (atlasSide || !be) return atlasSide; let s = ATLAS; while (s * 2 <= be.atlasMost && (s * 2) ** 2 * 6 <= texBudget) s *= 2; return s; };
  let atlasGrows = 0;
  function grow() {
    if (!be) return false;
    const A = be.atlasSize;
    if (A * 2 > atlasCap() || !be.resizeAtlas(A * 2)) return false;
    for (const e of bitmapAt.values()) { e.u0 /= 2; e.v0 /= 2; e.u1 /= 2; e.v1 /= 2; }
    starved.clear(); waiting.clear(); atlasGrows++;   // (what found no room asked again)
    if (probe) textEv.push([performance.timeOrigin + performance.now(), 'grow', A * 2]);
    return true;
  }
  // (a shelf with room for a field w × h: one of about its height, a new one, the atlas grown, or the neighbouring
  // shelves longest undrawn (none drawn in the last frames) let go and made one as tall as it needs: shelves are by
  // height, a field taller than any let go found no room though most of the atlas was undrawn)
  function shelfFor(w: number, h: number, before: number): Shelf | null {   // (before: shelves last drawn before this frame may be let go; -Infinity none)
    const hh = Math.ceil(h / 8) * 8;
    let best: Shelf | null = null, A = 0;
    for (;;) {
      A = be!.atlasSize;
      for (const sh of shelves) if (sh.h >= hh && sh.h <= hh * 1.5 + 8 && sh.x + w <= A && (!best || sh.h < best.h)) best = sh;
      if (best) return best;
      if (shelfTop + hh <= A && w <= A) { best = { y: shelfTop, h: hh, x: 0, used: frameNo, keys: [] }; shelves.push(best); shelfTop += hh + 1; return best; }
      for (const sh of shelves) if (sh.h >= hh && sh.x + w <= A && (!best || sh.h < best.h)) best = sh;   // (a taller one's room)
      if (best) return best;
      if (!grow()) break;
    }
    if (before === -Infinity || w > A) return null;
    let run: number[] | null = null, runAge = Infinity;
    for (let a = 0; a < shelves.length; a++) {
      let age = -Infinity;
      for (let b = a; b < shelves.length && shelves[b].used < before; b++) {
        age = Math.max(age, shelves[b].used);
        const last = b === shelves.length - 1, tall = (last ? A : shelves[b + 1].y - 1) - shelves[a].y;
        if (tall >= hh) { if (age < runAge || (age === runAge && run && b - a < run[1] - run[0])) { runAge = age; run = [a, b, last ? hh : tall]; } break; }
      }
    }
    if (!run) return null;
    const [a, b, tall] = run;
    for (let k = a; k <= b; k++) letGo(shelves[k]);
    best = { y: shelves[a].y, h: tall, x: 0, used: frameNo, keys: [] };
    if (b === shelves.length - 1) shelfTop = best.y + tall + 1;
    shelves.splice(a, b - a + 1, best);
    return best;
  }
  // Fragmentation can leave enough free rows in total but no contiguous run.
  // Pack the shelves used by the last complete frame at the top, preserving
  // their texels and adjusting vertical UVs only after the copy succeeds.
  function compact(h: number) {
    if (!be) return;
    const side = be.atlasSize;
    const keep = shelves.filter(s => s.drawn === frameNo);
    const rows: [number, number, number][] = [];
    let top = 0;
    for (const s of keep) {
      rows.push([s.y, top, s.h]);
      top += s.h + 1;
    }
    if (top + h > side || !be.resizeAtlas(side, rows)) return;
    for (const s of shelves) if (s.drawn !== frameNo) letGo(s);
    keep.forEach((s, k) => {
      const dy = (rows[k][1] - s.y) / side;
      for (const key of s.keys) {
        const e = bitmapAt.get(key)!;
        e.v0 += dy; e.v1 += dy;
      }
      s.y = rows[k][1];
    });
    shelves = keep;
    shelfTop = top;
  }
  function onGlyphs(list: GlyphBits[]) {
    if (!be || be.text !== 'gpu') return;
    for (const g of list) {
      askedGlyphs.delete(g.key);
      if (!g.data) { mayEvict.delete(g.key); restAsk.delete(g.key); blank.add(g.key); continue; }
      if (bitmapAt.has(g.key)) continue;
      if (burstCapacity && !recentBits.has(g.key)) {
        recentBits.set(g.key, g);
        recentBytes += g.data.byteLength;
        while (recentBits.size && (recentBytes > 8 * 2 ** 20 || recentBits.size + returnBits.size > 4096)) {
          const oldest = recentBits.keys().next().value!;
          const entry = recentBits.get(oldest)!;
          recentBits.delete(oldest);
          // Keep a bounded part of the last settled spread in the same
          // cache. Its exact bitmaps can return without rasterizing again.
          if (returnKeys.has(oldest)) returnBits.set(oldest, entry);
          else recentBytes -= entry.data!.byteLength;
        }
      }
      const evicts = mayEvict.delete(g.key), late = restAsk.delete(g.key), cw = g.lcd ? g.w * 3 : g.w;
      let sh = shelfFor(cw + 1, g.h, evicts ? frameNo - 2 : late ? restFrame : -Infinity);
      if (!sh && !evicts) { waiting.add(g.key); continue; }
      // A fast turn can fill the atlas with three consecutive spreads.
      // Before falling back to curves, reclaim the oldest one. Keep all
      // shelves used on this frame and the preceding frame intact.
      if (!sh && evicts && !S && movingNow()) sh = shelfFor(cw + 1, g.h, frameNo - 1);
      if (!sh && performance.now() - repackedAt > REPACK_MS) {
        repackedAt = performance.now();
        compact(Math.ceil(g.h / 8) * 8);
        sh = shelfFor(cw + 1, g.h, frameNo - 1);
      }
      if (!sh) { starved.add(g.key); if (probe) textEv.push([performance.timeOrigin + performance.now(), 'noroom', g.w, g.h]); continue; }
      be.atlasPut(sh.x, sh.y, cw, g.h, g.data);
      const A = be.atlasSize, e: Ent = { bk: g.key, u0: sh.x / A, v0: sh.y / A, u1: (sh.x + cw) / A, v1: (sh.y + g.h) / A, ox: g.ox, oy: g.oy, w: g.w, h: g.h, shelf: sh, lcd: !!g.lcd };
      bitmapAt.set(g.key, e); sh.keys.push(g.key); sh.x += cw + 1; sh.used = frameNo;
    }
    dirty = true; kick();
  }
  // (with the device: its atlas and store new and empty; the curves and shapes, kept here, put in again as drawn)
  function forgetGlyphs() { ink.clear(); bitmapAt.clear(); blank.clear(); starved.clear(); askedGlyphs.clear(); mayEvict.clear(); waiting.clear(); shelves = []; shelfTop = 0; placed.clear(); storeTop = 0; storeFull = false; evictions++; }
  // (the atlas's texels holding fields, MB: the stats')
  const atlasUsed = () => shelves.reduce((a, sh) => a + sh.x * sh.h, 0) / 2 ** 20;
  // A study layer's pictures (Scene pics: a balloon revealed, its patch of the clean page and its lettered text), each
  // its part of the page, read and decoded here (createImageBitmap: off this thread) at the size its page is drawn, cut
  // to that part (a page's picture of 8 MP for a balloon's patch is not kept); on the GPU while drawn, let go
  // PIC_IDLE_MS after
  type PicT = { tex: Tex | null; r: number[]; pw: number; busy: boolean; failed: boolean; used: number; page: number };
  const pics = new Map<string, PicT>(), PIC_IDLE_MS = 3000;
  const picId = (p: Pic) => `${p.url}#${p.r.join(',')}`;
  function picsReady(i: number, sc: Scene) {
    if (!sc.pics) return true;
    const pw = target(i).tw, now = performance.now();
    let ok = true;
    for (const p of sc.pics) {
      const id = picId(p);
      let e = pics.get(id);
      if (!e) pics.set(id, e = { tex: null, r: p.r, pw: 0, busy: false, failed: false, used: now, page: i });
      e.used = now; e.page = i;
      if (e.failed) continue;
      if (!e.tex) ok = false;
      // (read for the pages asked for and held (fitting), as their pictures are: the scenes of pages far off (read in
      // idle time) had theirs read, all a gallery's in a few seconds, let go PIC_IDLE_MS after)
      if ((P[i]?.tex || fitNow.has(i)) && !e.busy && (!e.tex || pw > e.pw * 1.25)) void loadPic(p, e, pw);   // (made larger as its page is)
    }
    return ok;
  }
  // (a picture's file, read and decoded once at the size its page is drawn, for all its parts asked together: a clean
  // page's patches, some 20 a page, each decoded the whole page again, a patch in 121-138 ms (p50), 73-84 shared)
  const decoded = new Map<string, { at: Promise<{ bmp: ImageBitmap; own: Dim }>; n: number }>();
  function decodeOnce(url: string, pw: number) {
    const key = `${url}@${pw}`;
    let d = decoded.get(key);
    if (!d) {
      d = { n: 0, at: (async () => {
        const blob = await (await fetch(url)).blob();
        let own = headerSize(new Uint8Array(await blob.slice(0, 4096).arrayBuffer())) as Dim | null;
        if (!own?.w) { const whole = await createImageBitmap(blob); own = { w: whole.width, h: whole.height }; whole.close(); }   // (its size not in its header)
        const k = Math.min(1, pw / own.w);
        return { bmp: await createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(own.w * k)), resizeHeight: Math.max(1, Math.round(own.h * k)), resizeQuality: 'high' }), own };
      })() };
      decoded.set(key, d);
    }
    d.n++;
    const done = () => { if (--d!.n === 0) { decoded.delete(key); d!.at.then((x) => x.bmp.close(), () => {}); } };
    return { at: d.at, done };
  }
  async function loadPic(p: Pic, e: PicT, pw: number) {
    const b = be;
    if (!b) return;
    e.busy = true;
    const src = decodeOnce(p.url, pw);
    let held = true;
    const release = () => { if (held) { held = false; src.done(); } };
    try {
      const { bmp: whole, own } = await src.at, k = whole.width / own.w;
      const x0 = Math.floor(p.r[0] * own.w), y0 = Math.floor(p.r[1] * own.h);
      const x1 = Math.min(own.w, Math.ceil((p.r[0] + p.r[2]) * own.w)), y1 = Math.min(own.h, Math.ceil((p.r[1] + p.r[3]) * own.h));
      const sx = Math.floor(x0 * k), sy = Math.floor(y0 * k), w = Math.max(1, Math.min(whole.width, Math.ceil(x1 * k)) - sx), h = Math.max(1, Math.min(whole.height, Math.ceil(y1 * k)) - sy);
      const bmp = await createImageBitmap(whole, sx, sy, w, h);
      release();
      if (be !== b || stopped) { bmp.close(); return; }
      // (WebGPU: as bytes, as the pages are (decode-worker.ts rgba): a patch a few hundred px across, some 0.2 ms)
      let up: unknown = bmp;
      if (b.kind === 'webgpu' && typeof VideoFrame !== 'undefined') {
        const vf = new VideoFrame(bmp, { timestamp: 0 }), raw = new Uint8Array(w * h * 4);
        try { await vf.copyTo(raw, { format: 'RGBA', colorSpace: 'srgb' } as VideoFrameCopyToOptions); up = { raw }; } catch { /* as the image */ } finally { vf.close(); }
        if (be !== b || stopped) { bmp.close(); return; }
      }
      const pr = b.upload(up, w, h, w, h, true);
      bmp.close();
      const t = pr instanceof Promise ? await pr : pr;
      if (be !== b || stopped) return;   // (its backend lost meanwhile: the texture went with it)
      if (e.tex) { texBytes -= e.tex.bytes; b.free(e.tex); }
      e.tex = t; e.pw = pw; e.r = [sx / k / own.w, sy / k / own.h, w / k / own.w, h / k / own.h]; texBytes += t.bytes;
    } catch { e.failed = true; release(); }   // (its address gone, or no room: the page drawn without it)
    e.busy = false; dirty = true; kick();
  }
  // (and with its page: a page let go takes its pictures (they are in the pages' budget, which lets pages go, not
  // pictures): read on fast, those of some 60 pages were kept their 3 s, 78-116 MB, the pages' budget of 60 MB left
  // three pages (desk path, study, single page, 2026-12-19))
  const pageHeld = (i: number) => !!P[i]?.tex || fitNow.has(i) || R.has(i) || [...kept.values()].some((m) => m.has(i));
  function sweepPics() {
    const now = performance.now();
    for (const [id, e] of pics) if (!e.busy && (now - e.used > PIC_IDLE_MS || !pageHeld(e.page))) { if (e.tex) { texBytes -= e.tex.bytes; be?.free(e.tex); } pics.delete(id); }
  }
  // The study balloon whose shape the pointer is on (main: its page, its outline in fractions of the page, the accent):
  // its outline drawn as the DOM's (reader.css .bubble-shape: a dashed line 3 px wide over a halo 7 px wide, both 10
  // on 6 off, screen px), under the page's text as the reader's own engine has it (its region's box between the
  // balloons' patches and their text)
  let hover: { i: number; pts: number[]; col: number[] } | null = null;
  function hoverLines(q: Q, out: Over[]) {
    if (!hover || hover.i !== q.i) return;
    const p = hover.pts, n = p.length / 2, X = (k: number) => q.x + p[(k % n) * 2] * q.w, Y = (k: number) => q.y + p[(k % n) * 2 + 1] * q.h;
    for (const [hw, col] of [[3.5 * res, [1, 1, 1, 0.92]], [1.5 * res, hover.col]] as [number, number[]][]) {
      let along = 0;
      for (let k = 0; k < n; k++) {
        const x0 = X(k), y0 = Y(k), x1 = X(k + 1), y1 = Y(k + 1);
        out.push({ x: 0, y: 0, w: 0, h: 0, line: [x0, y0, x1, y1, hw, 10 * res, 6 * res, along, ...col] });
        along += Math.hypot(x1 - x0, y1 - y0);
      }
    }
  }
  // What goes over a page under its text: its pictures, on its picture's pixels; a balloon's shape hovered; its cards,
  // where its text is
  function oversOf(q: Q, sc: Scene): Over[] | undefined {
    const out: Over[] = [];
    for (const p of sc.pics || []) { const e = pics.get(picId(p)); if (e?.tex) out.push({ x: q.x + e.r[0] * q.w, y: q.y + e.r[1] * q.h, w: e.r[2] * q.w, h: e.r[3] * q.h, tex: e.tex }); }
    hoverLines(q, out);
    const c = sc.cards, [X0, Y0, W] = q.t;
    for (let o = 0; c && o < c.length; o += CARD) {
      out.push({ x: X0 + c[o] * W, y: Y0 + c[o + 1] * W, w: c[o + 2] * W, h: c[o + 3] * W,
        card: [c[o + 4] * W, c[o + 5], c[o + 6], c[o + 7], c[o + 8], c[o + 9] * W, c[o + 10], c[o + 11], c[o + 12], c[o + 13], c[o + 14] * W, c[o + 15] * W, c[o + 16], c[o + 17], c[o + 18], c[o + 19]] });
    }
    return out.length ? out : undefined;
  }
  // The frame's glyph instances (gpu.ts GLYPH_F floats each), for the pages it draws: each page's outlines, then its
  // glyphs, placed by its quad (its page's box in device px; a scene is in the page's width)
  let glyphBuf = new Float32Array(GLYPH_F * 4096), glyphN = 0;
  const slot = () => { if ((glyphN + 1) * GLYPH_F > glyphBuf.length) { const b = new Float32Array(glyphBuf.length * 2); b.set(glyphBuf); glyphBuf = b; } return glyphN * GLYPH_F; };
  function glyphsFor(quads: Q[]): { inst: Float32Array; keys: string[] | null } {
    try {
      const r = glyphsOf(quads);
      if (!storeFull) return r;
      if (be && be.storeSize < STORE_MOST) be.storeResize(be.storeSize * 2);   // (made larger, up to its most; then filled again with this frame's own)
      placed.clear(); storeTop = 0; storeFull = false;
      return glyphsOf(quads);
    } finally { sendAsks(); }
  }
  // (a glyph by its curves: its cell its box and the outline's reach, `rEm` ems, and a px for its edge; `how` 1 its
  // fill, 2 its outline)
  function curveGlyph(k: string, px: number, py: number, E: number, turn: number, sx: number, how: number, rEm: number, c: number[]) {
    const at = place(k), d = curves.get(k);
    if (at < 0 || !d || !(d[2] > d[0])) return;
    const m = (how === 2 ? rEm : 0) + (d[6] ? 1 / 48 : 0) + 1.5 / E, kx = E * sx;
    const ex = turn ? 0 : 1, ey = turn ? 1 : 0, dx = turn ? -1 : 0, dy = turn ? 0 : 1;
    const a0 = (d[0] - m) * kx, d0 = -(d[3] + m) * E, wa = (d[2] - d[0] + 2 * m) * kx, hd = (d[3] - d[1] + 2 * m) * E, b = slot();
    glyphBuf[b] = px + a0 * ex + d0 * dx; glyphBuf[b + 1] = py + a0 * ey + d0 * dy;
    glyphBuf[b + 2] = wa * ex; glyphBuf[b + 3] = wa * ey; glyphBuf[b + 4] = hd * dx; glyphBuf[b + 5] = hd * dy;
    glyphBuf[b + 6] = d[0] - m; glyphBuf[b + 7] = d[3] + m; glyphBuf[b + 8] = d[2] + m; glyphBuf[b + 9] = d[1] - m;
    glyphBuf.set(c, b + 10);
    glyphBuf[b + 14] = E; glyphBuf[b + 15] = how; glyphBuf[b + 16] = at; glyphBuf[b + 17] = rEm; glyphBuf[b + 18] = 0; glyphBuf[b + 19] = 0;
    glyphN++;
  }
  // (a glyph by its bitmap (its x scale drawn into it), its pixel's corner at (px, py), whole px: 1:1, upright or a
  // quarter turn, every pixel of the screen one texel of its cell)
  function bitmapGlyph(e: Ent, px: number, py: number, turn: number, c: number[]) {
    const ex = turn ? 0 : 1, ey = turn ? 1 : 0, dx = turn ? -1 : 0, dy = turn ? 0 : 1, b = slot();
    glyphBuf[b] = px + e.ox * ex + e.oy * dx; glyphBuf[b + 1] = py + e.ox * ey + e.oy * dy;
    glyphBuf[b + 2] = e.w * ex; glyphBuf[b + 3] = e.w * ey; glyphBuf[b + 4] = e.h * dx; glyphBuf[b + 5] = e.h * dy;
    glyphBuf[b + 6] = e.u0; glyphBuf[b + 7] = e.v0; glyphBuf[b + 8] = e.u1; glyphBuf[b + 9] = e.v1;
    glyphBuf.set(c, b + 10);
    glyphBuf[b + 14] = 0; glyphBuf[b + 15] = 0; glyphBuf[b + 16] = 0; glyphBuf[b + 17] = 0; glyphBuf[b + 18] = 0; glyphBuf[b + 19] = 0;
    glyphN++;
  }
  function glyphsOf(quads: Q[]): { inst: Float32Array; keys: string[] | null } {
    glyphN = 0; frameNo++;
    if (textOff === true) return { inst: glyphBuf.subarray(0, 0), keys: be?.text === 'fill' ? [] : null };
    const liveShelves = probe ? new Set(shelves) : null;
    if (probe) { missing = 0; lacks.clear(); smallBy = []; }
    const markReturn = burstCapacity && !vel && !hidden;
    if (markReturn) {
      for (const [key, entry] of returnBits) recentBits.set(key, entry);
      returnBits.clear(); returnKeys.clear();
    }
    let marked = 0;
    const nowSmall = new Map<number, boolean>();
    const fill = be?.text === 'fill', keys: string[] = [], keyIdx = new Map<string, number>(), lit = 1 - dim, col = [0, 0, 0, 0];
    for (const q of quads) {
      const sc = q.sc;
      q.glyphs = undefined; q.over = undefined; q.runs = undefined;
      if (!q.tex || !sc || !textReady(q.i, sc)) continue;
      q.over = oversOf(q, sc);
      const g = sc.g, n = g.length / GLYPH, [X0, Y0, W] = q.t, from = glyphN;
      // (a word's pen, and its bitmap's: on a quarter of a px across, as the browser places it; a sideways one, a px)
      const penOf = (o: number) => [X0 + g[o + 1] * W, whole(Y0 + g[o + 2] * W)];
      // (a word's bitmap's pen: on a quarter of a px across, as the browser places it (a sideways one, a px), a
      // character upright in a column hung from its vertical origin as shaped; and the quarter)
      const bitPen = (o: number, sh: Shaped | null | undefined) => {
        const K = g[o + 3] * W / REF, v = sh && sc.keys[g[o]].charCodeAt(sc.keys[g[o]].indexOf('\u0001') + 1) === 4;
        const x = X0 + g[o + 1] * W + (v ? sh.at[0] * K : 0), b = g[o + 4] ? whole(x) : quarter(x);
        return [b, whole(Y0 + g[o + 2] * W + (v ? sh.at[1] * K : 0)), (b - Math.floor(b)) * 4];
      };
      // (the page's small text as bitmaps once every one of them is in, else by its curves: never some of each)
      let small = !fill && smallAs !== 'curves';
      const saved = small && readyInk(sc, X0, W);
      for (let j = 0; !saved && !fill && j < n; j++) {
        const o = j * GLYPH, E = g[o + 3] * W, key = sc.keys[g[o]], sh = partsOf(key, false);
        if (E >= SMALL_PX || !sh?.canvas) continue;
        const bk = bitmapKey(E, bitPen(o, sh)[2], 0, key, g[o + 5], lcdOf(g, o, E));
        if (!(deferSmall ? bitmapAt.get(bk) : bitmap(bk, true)) && !blank.has(bk)) {
          small = false;
          if (deferSmall) break;
        }
      }
      if (probe || statsOn) {
        let k = 0;
        for (let j = 0; j < n; j++) if (g[j * GLYPH + 3] * W < SMALL_PX) k++;
        if (k) {
          if (probe) smallBy.push([q.i, fill ? 'fill' : small ? 'bitmaps' : 'curves', k]);
          const was = lastSmall.get(q.i);
          if (was !== undefined && was !== small) {
            if (statsOn) ST.switched.push([performance.now(), k]);
            if (probe) {
              swaps[small ? 1 : 0] += k;
              textEv.push([performance.timeOrigin + performance.now(), 'swap', q.i, small ? 'b' : 'c', k, Math.round(performance.now() - viewAt)]);
            }
          }
          nowSmall.set(q.i, small);
        }
      }
      // (balloon after balloon, its outlines under its glyphs: a later balloon's outline over an earlier one's text, as
      // the DOM draws them)
      const bs = sc.b || [0];
      for (let bi = 0; bi < bs.length; bi++) for (const pass of [0, 1]) for (let j = bs[bi], end = bs[bi + 1] ?? n; j < end; j++) {
        const o = j * GLYPH, ow = g[o + 10];
        if (pass === 0 && (!(ow > 0) || textOff === 'outline')) continue;
        const key = sc.keys[g[o]], E = g[o + 3] * W, turn = g[o + 4], sx = g[o + 5], c = pass === 0 ? o + 11 : o + 6;
        const orient = turn ? 's' : key.charCodeAt(key.indexOf('\u0001') + 1) === 4 ? 'v' : 'h';   // (across, upright in a column, or turned)
        if (only && ((only.o && only.o !== orient) || E < (only.lo ?? 0) || E >= (only.hi ?? Infinity))) continue;
        col[0] = g[c] * lit; col[1] = g[c + 1] * lit; col[2] = g[c + 2] * lit; col[3] = g[c + 3];
        const [wx, wy] = penOf(o);
        if (fill) {
          let ki = keyIdx.get(key);
          if (ki == null) { ki = keys.length; keys.push(key); keyIdx.set(key, ki); }
          const b = slot();
          glyphBuf.set([ki, wx, wy, E / REF, turn, sx, col[0], col[1], col[2], col[3], pass === 0 ? ow * W : 0], b);
          glyphN++; continue;
        }
        const sh = partsOf(key, false);
        if (sh && !(pass === 1 && small && E < SMALL_PX && sh.canvas)) {
          const K = E / REF;
          // (a character upright in a column, on the whole px its bitmap is (bitPen): small text's curves stand in for
          // its bitmap till it comes, in its place; a column's characters a px apart either way, each on its own)
          const vy = orient === 'v' && sh.at.length ? whole(Y0 + g[o + 2] * W + sh.at[1] * K) - (wy + sh.at[1] * K) : 0;
          for (let p = 0; p < sh.keys.length; p++) {
            const ax = sh.at[p * 2] * K, ay = sh.at[p * 2 + 1] * K;
            curveGlyph(sh.keys[p], wx + (turn ? -ay : ax * sx), wy + vy + (turn ? ax * sx : ay), E, turn, sx, pass === 0 ? 2 : 1, ow / g[o + 3], col);
          }
          if (probe && pass === 1) logAt(q.i, j, wx + (orient === 'v' ? sh.at[0] * K : 0) - X0, wy + vy + (orient === 'v' ? sh.at[1] * K : 0) - Y0, 'c', orient, E);   // (an upright one in a column: from its first glyph's place, as its bitmap's)
          continue;
        }
        const [bx, by, bq] = bitPen(o, sh), r = pass === 0 ? ow * W : 0, lc = pass === 1 ? lcdOf(g, o, E) : '';
        const e = !sh ? bitmap(bitmapKey(E, bq, r, key, sx, lc), true)
          : saved ? saved.entries[j] : bitmapAt.get(bitmapKey(E, bq, 0, key, sx, lc));
        if (!e) { if (probe && !blank.has(bitmapKey(E, bq, r, key, sx, lc))) { missing++; lacks.set(key, starved.has(bitmapKey(E, bq, r, key, sx, lc)) ? 'starved' : 'bitmap'); } continue; }
        e.shelf.drawn = e.shelf.used = frameNo;
        if (markReturn && returnKeys.size < 1024 && marked + e.w * e.h * (e.lcd ? 3 : 1) <= 4 * 2 ** 20 && !returnKeys.has(e.bk)) {
          marked += e.w * e.h * (e.lcd ? 3 : 1);
          returnKeys.add(e.bk);
        }
        const phase = probe ? +e.bk.split('\u0002', 2)[1] : bq;
        if (liveShelves) {
          if (phase !== bq) wrongPhase++;
          // A lookup in bitmapAt just returned this entry. Check its actual
          // texel range against the current shelf after a grow or compaction.
          const side = be!.atlasSize;
          if (!liveShelves.has(e.shelf) || e.v0 * side !== e.shelf.y || e.u1 * side > e.shelf.x ||
              (e.v1 - e.v0) * side !== e.h || (e.u1 - e.u0) * side !== e.w * (e.lcd ? 3 : 1)) staleDrawn++;
        }
        if (e.lcd) { lcdIdx.push(glyphN); lcdCol.push(((col[0] * 255) << 16 | (col[1] * 255) << 8 | (col[2] * 255)) + col[3] * 16777216); }   // (by subpixels: blended a channel each, in its place in the order)
        bitmapGlyph(e, Math.floor(bx), by, turn, col);   // (its pen's quarter of a px drawn into it: the cell on whole px)
        if (probe && pass === 1) {
          // Include the quarter-pixel origin baked into the bitmap itself.
          logAt(q.i, j, Math.floor(bx) + phase / 4 - X0, by - Y0, 'b', orient, E);
        }
      }
      q.glyphs = [from, glyphN - from];
      // (its instances in runs, each drawn as its kind, in the order they paint: [by subpixels, first, count]. A run by
      // subpixels is drawn twice, the ground let go by all of it, then its colour put in: one colour a run, so text of
      // one colour over another's (balloons overlapping) keeps its place over it)
      if (lcdIdx.length) {
        const runs: [number, number, number][] = [];
        let lastCol = -1;
        for (let i = from, j = 0; i < glyphN; i++) {
          const lcd = lcdIdx[j] === i ? 1 : 0, c = lcd ? lcdCol[j++] : -1, last = runs[runs.length - 1];
          if (last && last[0] === lcd && (!lcd || c === lastCol)) last[2]++; else runs.push([lcd, i, 1]);
          lastCol = c;
        }
        q.runs = runs; lcdIdx.length = 0; lcdCol.length = 0;
      }
    }
    if (probe && missing) missingFrames++;
    if (probe || statsOn) lastSmall = nowSmall;
    return { inst: glyphBuf.subarray(0, glyphN * GLYPH_F), keys: fill ? keys : null };
  }
  // Views switched in place: the pictures of the views left are kept for the pages near the screen (kept: by
  // picture, original 'o', translated 't', clean 'c'; their text by view, keptScenes), so a switch back is a swap in the
  // next frame; and after a switch the screen goes on showing the view before, whole, until every page on it is
  // ready in the new one (flip), never a page blank or half the screen in each view.
  let picKey = 'o', viewKey = 'off';
  // (each view's picture, as told: a frame drawing a page's picture of one view with the text of another is counted,
  // mixed, for the tests: never one)
  const picOfView = new Map<string, string>();
  let mixed = 0;
  const sceneView = new WeakMap<Scene, string>();
  function noteMixed(quads: Q[]) {
    for (const q of quads) if (q.tex && q.glyphs?.[1] && q.sc && q.tex.of && picOfView.get(sceneView.get(q.sc) || '') !== q.tex.of) { mixed++; return; }
  }
  const kept = new Map<string, Map<number, Tex>>();
  let flip: { pic: string; key: string; until: number } | null = null;
  // (FLIP_MS: a stand-by for a view that never comes ready (its text never built): a page's text takes up to a second
  // or two after a switch, its layer built and drawn, and the view before was let go at 1.5 s, the pages on screen
  // showing the new view a page at a time, one with its text and the next without)
  const FLIP_MS = 8000, KEEP_NEAR = 3, SIZE_HOLD_MS = 250;
  // (kept apart from the pages' budget, in their own (keptBytes, within a third of the pages'): the view before stays
  // warm beside the pages ahead, never let go to make room for them, nor they for it; counted in texBytes too)
  let keptBytes = 0;
  const warmBudget = () => texBudget * budgetShare / 3;
  function freeKept(m: Map<number, Tex>, i: number) { const t = m.get(i); if (t) { m.delete(i); texBytes -= t.bytes; keptBytes -= t.bytes; be?.free(t); } }
  function setView(m: { pic: string; key: string; text: boolean }) {
    slide = null;
    if (m.key === viewKey) return;
    hover = null;
    for (const i of R.keys()) {
      dropRefresh(i);
      drop(i);
      scenes.delete(i);
    }
    stopAnimations();
    drawnTex.clear();   // (a page drawn in the view left is held by the flip, never shown with the new view's text by held)
    const near = (i: number) => distance(i) <= KEEP_NEAR;
    // what this view showed, kept for the pages near; the new view's own, kept from before, taken back
    if (picKey !== m.pic) {
      const k = kept.get(picKey) || new Map<number, Tex>(); kept.set(picKey, k);
      residents.clear();
      filesHeld.clear();
      for (let i = 0; i < P.length; i++) {
        const t = P[i].tex; P[i].tex = null;
        if (t) { if (near(i)) { k.set(i, t); keptBytes += t.bytes; } else { texBytes -= t.bytes; be?.free(t); } }
        if (P[i].blob) setFile(i, null);
        P[i].busy = false; P[i].fails = 0; P[i].textureCost = undefined;
      }
      const back = kept.get(m.pic);
      if (back) { for (const [i, t] of back) { P[i].tex = t; residents.add(i); keptBytes -= t.bytes; } kept.delete(m.pic); }
      for (const p of ports) if (p.job) p.job.id = -1;   // (decodes of the view left: let go as they come)
      uploads.splice(0).forEach((u) => u.image.close());
      lastWant = '';
    }
    for (const [i, sc] of nextScene) scenes.set(i, sc);
    nextScene.clear();
    fitNow.clear();
    keptScenes.set(viewKey, scenes); stale.clear();
    scenes = keptScenes.get(m.key) || new Map();
    keptScenes.delete(m.key);
    lastTexted = '';   // the main thread resets its set on every switch
    // The previous interaction layer revoked its picture URLs. A cached scene
    // can be reused only if none of its patches needs to be fetched again.
    for (const [i, sc] of scenes) if (sc.pics?.some(p => !pics.get(picId(p))?.tex)) scenes.delete(i);
    // (a page's text kept from a size since left (a zoom since): not taken, the view before held for it till it is read
    // again at this one. Taken, its lines showed a device px off for some 80 ms, then moved to their place)
    for (const [i, sc] of scenes) if (sc.w && Math.abs(sc.w - boxW(i)) > 0.5) scenes.delete(i);
    flip = { pic: picKey, key: viewKey, until: performance.now() + FLIP_MS };
    picKey = m.pic; viewKey = m.key; picOfView.set(viewKey, picKey);
    needText = m.text ? null : new Set();   // (text: which pages have it is told once the new layers know)
    dirty = true; kick();
  }
  // The view before, on screen until the new one is ready on every page there (flip)
  function flipped(quads: Q[]): Q[] {
    if (!flip) return quads;
    const ready = quads.every((q) => absent.has(q.i) || q.tex);
    if ((ready && quads.every(q => !q.sc || smallIn(q.i, q.sc))) || performance.now() > flip.until) { flip = null; return quads; }
    const op = kept.get(flip.pic), os = keptScenes.get(flip.key);
    return quads.map((q) => {
      const i = idxOf(q), t = flip!.pic === picKey ? P[i].tex : op?.get(i);
      return t && covers(t, q.y, q.h) ? { ...q, tex: t, sc: os?.get(i) ?? null } : q;
    });
  }
  // kept views' textures: only for the pages near, the farthest let go first past their budget
  function pruneKept() {
    const maps = [...kept.values()];
    for (const m of maps) for (const i of [...m.keys()]) if (distance(i) > KEEP_NEAR) freeKept(m, i);
    if (keptBytes <= warmBudget()) return;
    const all = maps.flatMap((m) => [...m.keys()].map((i) => [m, i] as const)).sort((a, b) => distance(b[1]) - distance(a[1]));
    for (const [m, i] of all) { if (keptBytes <= warmBudget()) break; freeKept(m, i); }
  }
  // pages still to come (a gallery downloading): their placeholder is what shows of them, at once, never held back for
  const absent = new Set<number>();
  // Pages whose translation came while the gallery is read (a translation under way, R): each goes on showing its
  // picture until its new one is in, then it is swapped in (its text, read again, replaces the old as it comes).
  type Refresh = { next: Tex | null; text: boolean; scene?: Scene };
  const R = new Map<number, Refresh>();
  // (a page with text waits for it at any speed, so it never shows without it (reader spec §3): the main thread builds
  // the text of the pages it can have in time (engine.ts textPages), the rest show grey; a text is never let go while
  // its page is on screen (keepWithin). A page drawn before kept no pass: drawn again after its text was let go off
  // screen, it showed without it)
  const shows = (i: number) => absent.has(i) || !!P[i]?.tex && (S || !P[i].tex?.topRows) &&
    (R.has(i) || !(needText ? needText.has(i) : true) || textReady(i));
  // Keep the previous complete frame through a resize or a glyph eviction. A held
  // picture alone is never a substitute for its missing text.
  const drawnTex = new Map<number, Tex>();
  const held = (i: number) => !!P[i]?.tex && !P[i].tex?.topRows && drawnTex.get(i) === P[i].tex && screenIdx.has(i);
  function refreshed(i: number) {
    const r = R.get(i);
    if (!r?.next) return;
    if (r.text && (!r.scene || !textReady(i, r.scene))) return;
    if (r.scene) scenes.set(i, r.scene); else scenes.delete(i);
    stale.delete(i);
    R.delete(i);
    const old = P[i].tex; if (old) { texBytes -= old.bytes; be?.free(old); }
    P[i].tex = r.next; residents.add(i); P[i].used = performance.now();
    dirty = true;
  }
  function dropRefresh(i: number) {
    const r = R.get(i);
    if (!r) return;
    if (r.next && r.next !== P[i]?.tex) { texBytes -= r.next.bytes; be?.free(r.next); }
    R.delete(i);
  }
  let view: View;
  let dpr = 1, count = 0, dims: (Dim | undefined)[] = [];
  // pinch-zoomed (engine.ts pinched): what is seen of the window, from (x, y) at k times; drawn at dpr × k
  let pz = { x: 0, y: 0, k: 1 }, res = 1;
  let ground = [0, 0, 0], card = [0.2, 0.2, 0.2], dim = 0;
  let S: Strip | null = null, SP: number[][] = [];
  let P: Page[] = [];
  // The active working set is usually a few dozen pages even for a long
  // series. Avoid scanning every page to schedule every frame.
  const residents = new Set<number>(), filesHeld = new Set<number>();
  function setFile(i: number, blob: PageFile | null) {
    fileBytes += fileCost(blob) - fileCost(P[i].blob);
    P[i].blob = blob;
    if (blob) filesHeld.add(i); else filesHeld.delete(i);
  }
  let hasAnimation = false, animationBytes = 0;
  const playing = new Map<number, { tex: Tex; bytes: number; stop: () => void }>();
  function stopAnimation(i: number) {
    const active = playing.get(i);
    if (!active) return;
    active.stop();
    animationBytes -= active.bytes;
    playing.delete(i);
  }
  function stopAnimations() {
    for (const i of playing.keys()) stopAnimation(i);
  }
  function syncAnimations() {
    for (const [i, active] of playing) {
      if (hidden || drawnTex.get(i) !== active.tex || P[i].tex !== active.tex || R.has(i)) stopAnimation(i);
    }
    if (hidden || flip || movingNow() || !be) return;
    for (const [i, tex] of drawnTex) {
      const p = P[i];
      if (!tex.animation || p.tex !== tex || playing.has(i) || R.has(i) || !p.blob || p.busy) continue;
      const d = ownSize.get(picKey)?.get(i) ?? dims[i] ?? tex;
      const bytes = d.w * d.h * 4;
      const backend = be;
      const current = () => !stopped && !hidden && be === backend && p.tex === tex && !R.has(i) && drawnTex.get(i) === tex;
      const stop = playAnimation(p.blob, tex.animation, tex.w, tex.h, frame => {
        if (!current()) return;
        backend.updateFrame(tex, frame);
        dirty = true;
        kick();
      }, () => { if (current()) post({ type: 'animationFallback' }); }, () => {
        // Keep the final frame of a finite animation until it leaves.
        // Release its decoder allowance without starting another loop.
        const active = playing.get(i);
        if (active?.tex === tex) {
          animationBytes -= active.bytes;
          active.bytes = 0;
          kick();
        }
      });
      playing.set(i, { tex, stop, bytes });
      animationBytes += bytes;
    }
  }
  const ports: Port[] = [];
  const uploads: Done[] = [];
  let nativePlanes = true;
  const stripGpu = () => !!S && nativePlanes && (be?.kind === 'webgpu' || be?.kind === 'webgl2');
  const planarBytes = (w: number, h: number) => (w + w % 2) * (h + Math.ceil(h / 2));
  // (the page being put on the GPU (WebGPU: awaited), not decoded again meanwhile: it was, and put twice; and the pages
  // asked for that the budget holds, fitting)
  const putting = new Set<number>();
  let fitNow = new Set<number>();
  let texBudget = 0, texBytes = 0, fileBudget = 0, fileBytes = 0, budgetShare = 1, filesGot = 0;
  // (the pages' budget: less with a text view on, whose text pictures have their own (budget.ts))
  // (while text is on, the text's share taken: the atlas, and the text layers' own tiles in the GPU process, the
  // window's size and half again (the browser paints them at rest, their text unseen, for selection and the pointer:
  // 23 MB at 2560x1440). With the atlas alone taken, double page at 35-45k px/s reached 803-815 MB with text against
  // 782 without, the ceiling 800)
  const textShare = () => (be?.text === 'gpu' && viewKey !== 'off' ? be.atlasSize ** 2 + be.storeSize * 16 + view.vw * view.vh * dpr * dpr * 4 * 1.5 : 0);
  const interaction = interactionBudget();
  let burstCapacity = 0, extra = 0, limited = false, burstPeak = 0;
  let fileLoanLimit = 0, fileLoan = 0, decodeLoan = 0;
  let resumeTimer: ReturnType<typeof setTimeout> | undefined, visibleShare = 1;
  const pageBudget = () => Math.max(0, texBudget + extra + fileLoan - textShare()) * budgetShare;
  function setFileLoan(bytes: number) {
    fileBudget += fileLoan - bytes;
    fileLoan = bytes;
  }
  function setDecodeLoan(bytes: number) {
    fileBudget += decodeLoan - bytes;
    decodeLoan = bytes;
  }
  // Grow after a run of compact pictures fills the regular budget. Leave
  // enough file space for the next reads. Keep the run through a reversal
  // and release it once those pictures leave or interaction needs room.
  function adaptFileLoan(canGrow: boolean) {
    if (!fileLoanLimit) return;
    if (!nativePlanes || !be || be.kind === 'canvas2d' || hidden || limited || budgetShare < 1 || decodeLoan > fileLoanLimit ||
        fileBudget + fileLoan - fileLoanLimit < avgFile * 12) {
      setFileLoan(0);
      return;
    }
    if (!fileLoan && (!canGrow || vel || !compactRun || texBytes - keptBytes < pageBudget() * 0.7)) return;
    let ready = 0;
    for (const i of residents) {
      const t = P[i].tex;
      if (!t || !(t.paired || (S && (t.topRows || (S.x && t.bytes <= planarBytes(t.w, t.h)))))) continue;
      if (fileLoan || ++ready >= (S?.x ? 2 : 4)) { setFileLoan(fileLoanLimit); return; }
    }
    setFileLoan(0);
  }
  function adaptCache(dt: number) {
    const now = performance.now();
    const running = movingNow() && track.length >= 3 && now - track[0][0] >= 50;
    // Driver validation may span several refreshes while the worker
    // keeps drawing. Charge only the time spent submitting uploads in
    // this interval. A long async batch must not evict a ready run.
    const pressure = interaction.frame(now, running, dt, uploadWork);
    uploadWork = 0;
    limited = pressure.limited;
    if (!burstCapacity) return;
    // Pressure stops new borrowing immediately. Existing workers and queued
    // uploads still own the bytes until they fit back in the regular pool.
    if (decodeLoan && (limited || !stripGpu() || !ports.some(p => p.job)) &&
        heldDecodeBytes() <= DECODE_BYTES - extra - recentBytes) setDecodeLoan(0);
    adaptFileLoan(pressure.canGrow);
    const speed = Math.abs(vel) / (S ? Math.max(1, S.h[rowAt(S, cam.y)]) : 1);
    // A strip that filled even the extended cache can use the same
    // decode reserve before the first turn. Keep it through the start
    // and the reversal. adaptFileLoan releases it under pressure or on exit.
    const filled = S && fileLoan && !flip && texBytes - keptBytes >= (pageBudget() - extra) * (extra ? 0.8 : 0.92);
    if (filled && (extra || (!vel && compactRun && pressure.canGrow))) {
      // A full paired strip otherwise evicts recently passed rows just
      // before a reversal. Move a second 32 MiB from the decode pool
      // only after uploads slow down enough to leave those bytes free.
      const used = texBytes - keptBytes;
      const extend = S?.x && tune.max && (extra > burstCapacity
        ? used >= (pageBudget() - burstCapacity) * 0.8
        : extra && pressure.canGrow && used >= pageBudget() * 0.94 &&
          heldDecodeBytes() <= DECODE_BYTES - 2 * burstCapacity - recentBytes);
      extra = extend ? 2 * burstCapacity : burstCapacity;
    } else if (!running || hidden || budgetShare < 1 || be?.kind !== 'webgpu' || limited || speed < 10) extra = 0;
    else if (pressure.canGrow && speed >= 15 && texBytes >= pageBudget() * 0.7) extra = burstCapacity;
    if (probe) burstPeak = Math.max(burstPeak, extra);
  }
  let probe = false, stopped = false, hidden = false;
  // The camera: strip, a world y; page modes, a spread and a y within it. `t*`: where it is going.
  const cam = { y: 0, ty: 0, s: 0, x: 0, smooth: false, exact: false, pageStep: false };   // (x: a spread wider than the window panned across)
  // How fast it moves (strip: px a second; page modes: spreads a second), signed, and when it last moved.
  let vel = 0, lastMove = 0, wentDir = 1;
  // A glide (a page step, a jump, the wheel): the current engine's _glideStripTo, a critically damped spring at
  // 22/s (some 0.2 s a step) that keeps its speed when the target moves on, so a run of presses gets going at once.
  const GLIDE_K = 22;
  let camV = 0, glideFirst = false;
  function glide(t: number) {
    const x = cam.y - cam.ty, e = Math.exp(-GLIDE_K * t), a = camV + GLIDE_K * x;
    const nx = (x + a * t) * e;
    camV = (camV - GLIDE_K * a * t) * e;
    if (Math.abs(nx) < 0.5 && Math.abs(camV) < 20) { cam.y = cam.ty; camV = 0; } else cam.y = cam.ty + nx;
  }
  // Even out continuous movement when input and display rates differ.
  // Discrete page turns with smooth scrolling off always snap to the
  // requested row, including repeated notches and the first reversal.
  const PACE_LAG = 50, PACE_CATCH = 120;
  let inGap = 16;   // ms between the run's moves, as they come
  function pace(dt: number): boolean {
    if (cam.exact || cam.pageStep) return false;
    const rem = cam.ty - cam.y, v = Math.abs(vel) / 1000, now = performance.now();
    if (!S || !v || track.length < 2 || now - lastMove > 150 || Math.sign(rem) !== Math.sign(vel) || Math.abs(rem) > v * 250) return false;
    // (it keeps two input intervals behind, so input coming unevenly, two at once then none, still moves it evenly;
    // further behind than that, it catches up over PACE_CATCH ms rather than at once)
    const lag = Math.min(PACE_LAG, Math.max(16, 2 * inGap)), ahead = Math.abs(rem) - v * lag;
    const step = Math.min(Math.abs(rem), Math.max(0, v * dt + ahead * Math.min(1, dt / PACE_CATCH)));
    cam.y += Math.sign(rem) * step;
    if (Math.abs(cam.ty - cam.y) < 0.5) cam.y = cam.ty;
    camV = 0;
    return true;
  }
  const track: [number, number][] = [];   // [when, where] of the camera's recent moves
  let turnStarted = 0, missedPairs = 0;
  const PAIR_MISS_LIMIT = 4;
  const sustainedTurn = () => missedPairs >= PAIR_MISS_LIMIT && lastMove - turnStarted >= 1000;
  // What a page takes from its decode beginning to its picture on the GPU (ms), as measured.
  let latency = 90;
  // A read starts when one of the main thread's read slots opens. Counting
  // time queued behind other files made the camera aim dozens of pages too far.
  let fileLat = 60;
  let jobId = 0, losses = 0;
  // greyOn: grey pages kept as one channel (shiori:readerEngineXGrey true). Off: measured 2026-12-14 slower and over
  // the memory caps (a check and a copy for every page, and their textures made and let go), plans/reader-engine-x.md.
  let onlyGl = false, noGpu = false, noDraw = false, greyOn = false, atlasSide = 0;   // WebGL2 even where WebGPU is had, no GPU (the 2D canvas), or nothing to draw with (shiori:readerEngineXBackend = "webgl2" / "none" / "fail": testing the fallbacks)
  let avgFile = 2e6;   // a page's file, bytes, as they come

  // ── The world ──
  function relayout() {
    // The same scene can move horizontally by a fraction of a device
    // pixel, even with unchanged width. Check the new bitmap positions.
    fitNow.clear();
    ink.clear();
    readyIn = new WeakMap();
    smallAsked = new WeakMap();
    S = isStrip(view.mode) ? strip(view, dims) : null;
    SP = isStrip(view.mode) ? [] : spreads(view, count);
    ST.at = null;   // (the pages moved under the camera: none passed by it)
  }
  // The size a page's picture is kept at: its box in device pixels, never more than the page itself.
  const ownSize = new Map<string, Map<number, Dim>>();   // (each view's picture's own size, a page, as decoded)
  const boxOf = (i: number) => (S && S.h[i] ? { w: S.w[i], h: S.h[i] } : pageBox(view, dims[i]));   // (a strip row: its own, its edges rounded)
  const boxW = (i: number) => boxOf(i).w;
  // (the device px a page's left edge is drawn at, as onScreen places it)
  function leftOf(i: number) {
    if (S) return ((S.x?.[i] ?? centeredLeft(view, S.w[i])) - pz.x) * res;
    const sp = SP[spreadOf(SP, i)], b = sp && spreadBoxes(view, sp, dims, Math.round(cam.x * res) / res).boxes.find((x) => x.i === i);
    return b ? (b.x - pz.x) * res : 0;
  }
  // (a page's text read at the size its page is now: its box's width, CSS px, as the text was laid out in)
  const sized = (i: number, sc: Scene) => !sc.w || Math.abs(sc.w - boxW(i)) < 0.5;
  // The two fitted pages can divide an odd number of device pixels.
  // Snap both edges so the texture and the quad fill the same interval.
  function pixelWidth(i: number, w: number, left?: number) {
    const width = w * res;
    if ((!S?.x && (view.mode !== 'double' || view.fit !== 'width')) || pz.k !== 1 || Number.isInteger(width)) return Math.round(width);
    const x = left ?? leftOf(i);
    return Math.round(x + width) - Math.round(x);
  }
  function target(i: number) {
    const b = boxOf(i);
    let tw = Math.max(1, pixelWidth(i, b.w)), th = Math.max(1, Math.round(b.h * res));
    // (a picture smaller than its box is kept its own size, made larger only as it is drawn: once, as the browser
    // does; made its page's size first (or its box's shape), then drawn larger, a translation's clean page of fewer
    // pixels than its original went soft (sharpness 0.80-0.92 of the current engine's at 100 % in the strip,
    // 2026-12-15))
    const d = ownSize.get(picKey)?.get(i) || dims[i];
    if (d && (tw > d.w || th > d.h)) { tw = d.w; th = d.h; }   // (its own size and shape: stretched to its box as drawn, the one resampling)
    const k = be ? Math.min(1, be.maxDim / Math.max(tw, th)) : 1;
    return { tw: Math.max(1, Math.floor(tw * k)), th: Math.max(1, Math.floor(th * k)) };
  }
  const sharp = (i: number) => { const r = R.get(i); if (r) return !!r.next; const t = P[i]?.tex; if (!t) return false; const g = target(i); return Math.abs(t.w - g.tw) <= 1 && Math.abs(t.h - g.th) <= 1; };

  // A partial texture always uses full-page coordinates. Reserve two
  // source rows for chroma filtering and recheck at the actual draw size.
  const topLimit = (h: number, sourceH: number) => Math.round(view.vh * dpr) + Math.max(2, Math.ceil(2 * h / sourceH));
  function covers(t: Tex, y: number, h: number) {
    return !t.topRows || (!!S && y + h * t.topRows / t.h >= topLimit(h, t.h));
  }
  // Keep one screen of a tall page, rounded up to complete chroma rows.
  function screenRows(h: number, th: number) {
    const limit = topLimit(h, th);
    // A paired row can cost two decodes and two textures per turn.
    // Retain its first screen if that saves at least a sixth per page.
    return h < limit * (S?.x ? 1.2 : 2) ? th : 2 * Math.ceil(limit * th / (2 * h));
  }
  // Scrolling continuously or resting on a page needs the whole picture.
  function prefetchRows(i: number, th: number) {
    if (!S || !burstCapacity || !stripGpu() || R.has(i)) return th;
    const row = rowAt(S, cam.y);
    const first = rowFirst(S, i);
    if (!vel ? first <= rowLast(S, row) + 1 && rowLast(S, i) >= row - 1 : !cam.pageStep) return th;
    const h = Math.round(S.h[i] * res), rows = screenRows(h, th);
    if (first === row && Math.round((view.top + S.y[i] - cam.y - pz.y) * res) + h * rows / th < topLimit(h, th)) return th;
    return rows;
  }
  function prepared(i: number) {
    if (!sharp(i)) return false;
    const t = P[i].tex;
    return R.has(i) || !t?.topRows || t.topRows >= prefetchRows(i, t.h);
  }

  // The pages on screen with the camera at (y, s): their quads in device pixels.
  function onScreen(y: number, s: number): Quad[] & { idx?: number[] } {
    const out: Quad[] = [];
    // (the camera on the device's pixels: a page's pictures go on whole pixels, its text where it falls in the page; a
    // camera between pixels put the two a px apart in some frames, the text a px off its page as it moved)
    y = Math.round(y * res) / res;
    const top = view.top, H = view.vh;
    // (each box placed on the device's pixels and drawn its own size, whole device pixels (layout.ts sized): its
    // picture, made that size, is drawn pixel for pixel)
    const ex = (v: number) => (v - pz.x) * res, ey = (v: number) => (v - pz.y) * res, px = (v: number) => Math.round(ex(v)), py = (v: number) => Math.round(ey(v));
    if (S) {
      if (!count) return out;
      for (let i = rowAt(S, Math.max(0, y - top)); i < count; i++) {
        const sy = top + S.y[i] - y;
        if (sy >= H) break;
        if (sy + S.h[i] <= 0) continue;
        const left = (S.x?.[i] ?? centeredLeft(view, S.w[i])), x0 = px(left), y0 = py(sy);
        const h = Math.round(S.h[i] * res), tex = shows(i) ? P[i].tex : null;
        const q: Q = { x: x0, y: y0, w: pixelWidth(i, S.w[i], ex(left)), h, tex: tex && covers(tex, y0, h) ? tex : null,
          sc: scenes.get(i), i, t: [ex(left), ey(sy), S.w[i] * res] };
        if (S.x && rowFirst(S, i) === rowLast(S, i)) {
          const blank = left + (view.rtl ? -1 : 1) * (S.w[i] + view.gap);
          q.paper = { x: px(blank), y: y0, w: pixelWidth(i, S.w[i], ex(blank)), h, tex: null, fill: white };
        }
        out.push(q);
      }
      return out;
    }
    const sp = SP[Math.max(0, Math.min(SP.length - 1, s))];
    if (!sp) return out;
    const { boxes, blankX } = spreadBoxes(view, sp, dims, Math.round(cam.x * res) / res);
    for (const b of boxes) {
      const x0 = px(b.x), y0 = py(top + b.y - y);
      const q: Q = { x: x0, y: y0, w: pixelWidth(b.i, b.w, ex(b.x)), h: Math.round(b.h * res),
        tex: shows(b.i) || held(b.i) ? P[b.i].tex : null, sc: scenes.get(b.i), i: b.i, t: [ex(b.x), ey(top + b.y - y), b.w * res] };
      if (blankX !== undefined) q.paper = { x: px(blankX), y: y0, w: pixelWidth(b.i, b.w, ex(blankX)), h: q.h, tex: null, fill: white };
      out.push(q);
    }
    return out;
  }
  const idxOf = (q: Quad) => (q as Quad & { i: number }).i;

  // ── What to read, decode and keep, nearest first ──
  // Strip: the rows on screen where the camera will be once a decode begun now is done, then on ahead; at rest,
  // those on screen, four ahead, two behind. Page modes: the same in spreads.
  const AHEAD = 6, BEHIND = 2, FILES_AHEAD = 24, FILES_BEHIND = 4;
  // The first eight files stay protected from eviction. On rapid page
  // steps through tall rows, reading farther than that group repeatedly
  // evicts and rereads the same files when the predicted lead changes.
  const FILE_GROUP = 8;
  let restAt = -1;   // the page a press where the pointer rests would show (main thread: rest), till the camera moves
  // (what a press there shows: the page and the row under it in the strip, its spread in page modes)
  const restPages = () => (restAt < 0 || restAt >= count ? [] : S?.x ? stripPair(S, restAt) : S ? [restAt, restAt + 1].filter((i) => i < count) : SP[spreadOf(SP, restAt)] || []);
  // Kept for it in a small budget of its own, apart from the pages' (those two pages at most): what the camera needs
  // never gives way to it, and it is let go (into the pages' budget, farthest first) as the pointer leaves or moves on
  const MOTION_MS = 200;
  const movingNow = () => performance.now() - lastMove < MOTION_MS && Math.abs(vel) > 0;
  let compactRun = false;
  let readGroup: { first: number; dir: number; pages: number[] } | null = null;
  function wanted(): { order: number[]; files: number[] } {
    const order: number[] = [], files: number[] = [];
    const seen = new Set<number>();
    const add = (i: number, list: number[]) => { if (i >= 0 && i < count && !seen.has(i)) { seen.add(i); list.push(i); } };
    // A run can finish well before its velocity sample expires. Once two or
    // three expected notches are missing, prioritise the actual landing spread.
    const moving = movingNow() && track.length > 1 && performance.now() - lastMove < Math.min(80, Math.max(24, inGap * 2.5));
    const dir = vel ? Math.sign(vel) : wentDir;
    // When input outruns the decoders, keep a whole group of adjacent
    // pages in the read queue. Moving its head on every wheel tick can
    // read just one page of each spread and leave every decoder idle.
    const here = S ? rowAt(S, cam.ty) : cam.s;
    const size = S ? 1 : SP[here]?.length || 1;
    const speed = Math.abs(vel) * (S?.x ? 2 : 1) / (S ? Math.max(1, S.h[here]) : 1);
    const batch = Math.max(2, Math.ceil(ports.length / size));
    if (!moving) readGroup = null;
    if (moving && (!S || cam.pageStep) && speed * (latency + fileLat) / 1000 > batch) {
      const end = S ? count - 1 : SP.length - 1;
      const pages = (k: number) => S ? [k] : SP[k] || [];
      // A spread arriving late can still be shown on the way. A strip row
      // is usable only at its own position. Include upload and timing
      // variation in its lead and ask for the file one read earlier.
      const decodeLead = S ? latency + Math.min(75, Math.max(2 * inGap, latency / 3)) : latency / 2;
      const lead = Math.min((S ? 4 : 3) * batch, Math.ceil(speed * (fileLat + decodeLead) / 1000));
      let head = Math.max(0, Math.min(end, here + dir * lead));
      // A long prefetched run can fill the entire prediction window.
      // Read beyond its edge while those rows are being shown. Bound
      // speculation if the user turns back before leaving that run.
      if (fileLoan) {
        const stop = Math.max(0, Math.min(end, here + dir * Math.min(5 * batch, lead + 2 * batch)));
        while (head !== stop && pages(head).every(i => prepared(i))) head += dir;
      }
      if (!readGroup || readGroup.dir !== dir || (readGroup.first - here) * dir < 0 ||
          (readGroup.first - here) * dir > 5 * batch ||
          readGroup.pages.every(i => P[i]?.blob || P[i]?.tex || absent.has(i))) {
        readGroup = { first: head, dir, pages: [] };
        for (let d = 0; d < Math.min(batch, Math.ceil(6 / size)); d++) for (const i of pages(head + dir * d)) {
          if (i >= 0 && i < count) readGroup.pages.push(i);
        }
      }
      for (let d = 0; d < FILES_AHEAD + batch; d++) for (const i of pages(readGroup.first + dir * d)) add(i, files);
      seen.clear();
      // Use the files already in memory while the next group is coming.
      // A double turn needs both halves, even when reads finish out of order.
      if (S) {
        const aim = Math.min(Math.ceil(speed * decodeLead / 1000), dir > 0 ? end - here : here, 4 * batch);
        const predicted = here + dir * aim;
        if (fileLoan && prepared(predicted)) {
          // Fill the first hole in reading order. Keep the predicted
          // pages in the queue so a reversal still finds them ready.
          for (let d = aim + 1; d <= Math.min(5 * batch, aim + 2 * batch); d++) {
            const i = here + dir * d;
            if (i < 0 || i >= count) break;
            if (!prepared(i) && P[i].blob) add(i, order);
          }
        }
        for (let d = aim; d > 0; d--) {
          const i = here + dir * d;
          if (P[i]?.blob || P[i]?.tex) add(i, order);
        }
      }
      for (let d = 0; d <= 6 * batch; d++) {
        const group = pages(here + dir * d);
        if (group.every(i => P[i]?.blob || P[i]?.tex || absent.has(i))) for (const i of group) add(i, order);
      }
      for (const i of files) add(i, order);
      for (let d = 0; d <= batch; d++) for (const i of pages(here + dir * d)) add(i, order);
      for (const i of order) if (!files.includes(i)) files.push(i);
      if (S?.x && burstCapacity && !limited) {
        // A long prediction can jump over one half of a spread, then
        // withdraw its read on every turn. Put up to four nearby missing
        // pages first in both queues, finishing the last pair together.
        const near: number[] = [];
        // Centre the short queue a little over half a decode ahead.
        // At sustained speed, starting at the camera spends all four
        // slots on rows already behind it by the time they finish.
        // A short run can reverse before a distant pair pays off. After a
        // second in one direction with repeated misses, give the next
        // pair time for the entire decode and upload. Keep the same caps.
        const look = sustainedTurn() ? Math.min(4 * batch, Math.ceil(speed * decodeLead / 1000))
          : Math.min(ports.length * 2, Math.floor(speed * latency / 1800));
        const goal = here + dir * look;
        let row = goal > 0 && goal < count ? goal : here;
        for (let n = 0; n < ports.length && row >= 0 && row < count && near.length < 4; n++) {
          const first = rowFirst(S, row), last = rowLast(S, row);
          for (let i = first; i <= last; i++) {
            if (!P[i].busy && !absent.has(i) && !prepared(i) && !putting.has(i) && !uploads.some(u => u.i === i)) near.push(i);
          }
          row = dir > 0 ? last + 1 : first - 1;
        }
        if (near.length) for (const list of [files, order]) {
          for (const i of near) {
            const at = list.indexOf(i);
            if (at >= 0) list.splice(at, 1);
          }
          list.unshift(...near);
        }
      }
    } else if (S) {
      const rm = room(view);
      // A discrete paired turn lands at a row boundary. Leave time for
      // both uploads before the first frame of that row.
      const delay = latency + (S.x && cam.pageStep ? Math.min(24, inGap) : 0);
      const lead = moving ? vel * delay / 1000 : 0;
      const max = Math.max(0, S.total - rm);
      const at = Math.max(0, Math.min(max, cam.ty + lead));
      // files from where the camera will be once a file asked now is read and decoded: rows passed before then are
      // not read at all
      const atF = Math.max(0, Math.min(max, cam.ty + (moving ? vel * (delay + fileLat) / 1000 : 0)));
      const firstF = rowAt(S, atF);
      let lastF = firstF;
      while (lastF + 1 < count && S.y[lastF + 1] < atF + rm) lastF++;
      const first = rowAt(S, at), mid = rowAt(S, at + rm / 2);
      let last = first;
      while (last + 1 < count && S.y[last + 1] < at + rm) last++;
      // on screen at `at`, middle out
      for (let d = 0; first + d <= last || mid - d >= first; d++) { if (mid + d <= last) add(mid + d, order); if (mid - d >= first) add(mid - d, order); }
      if (dir > 0) { for (let k = 1; k <= AHEAD; k++) add(last + k, order); if (!moving) for (let k = 1; k <= BEHIND; k++) add(first - k, order); }
      else { for (let k = 1; k <= AHEAD; k++) add(first - k, order); if (!moving) for (let k = 1; k <= BEHIND; k++) add(last + k, order); }
      // During continuous scrolling, extend a partial texture when
      // it reaches the decode window above. Extending the entire file
      // queue at once evicts the next pages and then reads them again.
      if (moving) for (let k = 1; k <= FILES_AHEAD; k++) {
        const i = dir > 0 ? lastF + k : firstF - k;
        if (cam.pageStep || !P[i]?.tex?.topRows) add(i, order);
      }
      seen.clear();
      if (moving) for (let i = firstF; i <= lastF; i++) add(i, files);
      for (const i of order) add(i, files);
      for (let k = 1; k <= FILES_AHEAD; k++) add(dir > 0 ? last + k : first - k, files);
      for (let k = 1; k <= FILES_BEHIND; k++) add(dir > 0 ? first - k : last + k, files);
      if (moving) for (let i = files.length - 1; i >= 0; i--) if (dir > 0 ? files[i] < firstF : files[i] > lastF) if (!P[files[i]].blob) files.splice(i, 1);
    } else {
      // Keep the work in consecutive spreads. A slow decode can take longer
      // than it takes to traverse the entire cache. In that case target a
      // decoder batch ahead and use the finished spreads along the way.
      const spread = (k: number) => SP[k] || [];
      const len = spread(cam.s).length || 1;
      const batch = Math.max(1, Math.ceil(ports.length / len));
      const lead = moving ? Math.min(batch, Math.abs(vel) * latency / 1000) : 0;
      const s = Math.max(0, Math.min(SP.length - 1, cam.s + (lead >= 1 ? dir * Math.ceil(lead) : 0)));
      const at = (from: number, k: number) => from + dir * k;
      for (const i of spread(s)) add(i, order);
      // A single turn gives no measured speed. Warm a contiguous run at rest
      // instead of decoding a scattered set at an assumed 62.5 spreads/s.
      // Allow up to 100 ms at 140 pages/s, still bounded by fitting().
      const n = spread(s).length || 1;
      const pipeline = Math.max(3, Math.ceil(ports.length * 2 / n));
      // A magnified page is panned before it turns. Its glyphs can occupy
      // several MiB per page, so limit speculative work to the adjacent spreads.
      const panning = !moving && spread(s).some(i => {
        const b = boxOf(i);
        return b.w > view.vw + 1 || b.h > room(view) + 1;
      });
      const ahead = moving ? pipeline : panning ? (view.mode === 'double' ? 2 : 3) : Math.min(pipeline, Math.ceil(14 / n));
      // files from the spread the camera will be on once a file asked now is read and decoded: spreads passed before
      // then are not read at all
      const leadF = moving ? lead + Math.min(batch, Math.abs(vel) * fileLat / 1000) : 0;
      const sF = Math.max(0, Math.min(SP.length - 1, cam.s + (leadF >= 1 ? dir * Math.ceil(leadF) : 0)));
      const spanF = Math.ceil(FILES_AHEAD / n);
      for (let k = 1; k <= ahead; k++) for (const i of spread(at(s, k))) add(i, order);
      if (moving) for (let k = 0; k <= spanF; k++) for (const i of spread(at(sF, k))) add(i, order);
      if (!moving) {
        for (let k = 1; k <= BEHIND; k++) for (const i of spread(s - dir * k)) add(i, order);
        if (!panning) {
          for (let k = ahead + 1; k <= spanF; k++) for (const i of spread(at(s, k))) add(i, order);
          // Fill gaps behind the landing page as well if there is room.
          for (let k = BEHIND + 1; k <= Math.ceil(10 / n); k++) for (const i of spread(s - dir * k)) add(i, order);
        }
      }
      seen.clear();
      if (moving) {
        for (let k = 0; k <= spanF; k++) for (const i of spread(at(sF, k))) add(i, files);
        for (const i of order) add(i, files);
      }
      else {
        for (const i of order) add(i, files);
        for (let k = 1; k <= spanF; k++) for (const i of spread(s + dir * k)) add(i, files);
        for (let k = 1; k <= Math.ceil(FILES_BEHIND / n); k++) for (const i of spread(s - dir * k)) add(i, files);
      }
    }
    // A partial or compact texture can leave most of the
    // texture budget free. Extend the adjacent run only while idle. Pages
    // already sharp need no second read if their file has left RAM.
    compactRun = !vel && order.some(i => {
      const t = P[i]?.tex;
      return t && (t.paired || (S && t.topRows) || ((S || viewKey === 'off') && t.bytes <= planarBytes(t.w, t.h)));
    });
    if (compactRun) {
      const i = S ? rowAt(S, cam.y) : SP[cam.s]?.[0];
      if (i !== undefined) {
        const { tw, th } = target(i);
        const h = S && burstCapacity ? Math.round(S.h[i] * res) : 0;
        const rows = screenRows(h, th);
        const channels = P[i].tex?.paired ? 2 : 1;
        const span = Math.min(64, Math.floor(pageBudget() / (tw * rows * channels)));
        seen.clear();
        for (const k of order) seen.add(k);
        // Preserve the adjacent return spread. Give the remaining slots
        // to the reading direction first, including near either end.
        for (let k = 1; k <= span; k++) add(i + dir * k, order);
        for (let k = 1; k <= span && order.length < span; k++) add(i - dir * k, order);
        const visible = new Set(S ? onScreen(cam.y, cam.s).map(idxOf) : SP[cam.s]);
        const edge = new Set(behindOne(visible));
        const cost = (k: number) => visible.has(k) ? -2 : edge.has(k) ? -1 : (k - i) * dir < 0 ? count + Math.abs(i - k) : Math.abs(k - i);
        order.sort((a, b) => cost(a) - cost(b));
        files.length = 0;
        for (const k of order) {
          if (!prepared(k)) files.push(k);
          if (files.length >= Math.max(8, ports.length * 2)) break;
        }
      }
    }
    // where the pointer rests (the bar, a thumbnail): what a press there shows, after what the camera needs
    if (restAt >= 0 && restAt < count && !moving) {
      // (its files near the front, as the budget cuts the list's end)
      for (const i of restPages()) { if (!order.includes(i)) order.push(i); if (!files.includes(i)) files.splice(Math.min(files.length, 4), 0, i); }
    }
    // no more files asked for than their budget holds (a file asked, kept, let go and asked again is a read wasted)
    const fit = moving && S && cam.pageStep && S.h[here] >= room(view)
      ? FILE_GROUP : Math.max(FILE_GROUP, Math.floor(fileBudget * budgetShare * 0.85 / avgFile));
    if (absent.size) return { order: order.filter((i) => !absent.has(i)), files: files.filter((i) => !absent.has(i)).slice(0, fit) };
    return { order, files: files.slice(0, fit) };
  }

  // The spread a frame shows: never an empty page (the owner, 2026-12-14). A cold spread keeps the picture shown
  // before it on screen, turning, scrubbing or jumping, at rest too, until its pages are in, and each spread that
  // comes ready on the way to the camera's shows (the current engine's rule, reader-spec §3); the counter keeps the
  // camera's. Only with nothing shown yet (the first page) do placeholders show. With text over the pages, the
  // spread held may lose its text before the main thread hears it is held (its layers let go as the camera passed
  // on): then no frame is sent until a spread is ready, and the screen keeps the one it has (heldBack).
  const HOLD_LOOK = 256;   // spreads looked back along the way for one ready
  let shownS = -1, paintedS = -1;
  // Keep both spreads in the ordinary scene. Displace image, patches and
  // lettering by the same whole device pixels, without rerasterizing text.
  type Slide = { from: number; to: number; side: number; offset: number; y: number;
    phase: 'drag' | 'turn' | 'back'; start?: number };
  let slide: Slide | null = null;
  function slidePages(ss: number, quads: Q[], t: number) {
    const p = slide;
    if (!p) return quads;
    if (S || flip || (ss !== p.from && ss !== p.to) || !spreadReady(p.from)) {
      slide = null;
      return quads;
    }
    const forward = p.phase === 'turn';
    // A cold turn holds its starting position until the destination is
    // complete, just as an instantaneous turn holds the previous spread.
    let offset = p.offset;
    if (p.phase !== 'drag' && (!forward || ss === p.to)) {
      p.start ??= t;
      const end = forward ? -p.side : 0;
      const u = (t - p.start) / (90 + 115 * Math.abs(end - offset));
      if (u >= 1) { slide = null; return quads; }
      offset = end + (offset - end) * (1 - u) ** 3;
    }
    const w = Math.round(view.vw * dpr);
    const shift = (qs: Q[], dx: number) => {
      for (const q of qs) { q.x += dx; q.t[0] += dx; if (q.paper) q.paper.x += dx; screenIdx.add(q.i); }
      return qs;
    };
    const dx = Math.round(w * offset);
    const out = shift(onScreen(p.y, p.from) as Q[], dx);
    if (spreadReady(p.to)) {
      const next = onScreen(0, p.to) as Q[];
      if (next.every(q => !q.sc || smallIn(q.i, q.sc))) out.push(...shift(next, dx + p.side * w));
    }
    const visible = (q: Quad) => q.x < w && q.x + q.w > 0;
    return out.filter(q => visible(q) || (q.paper && visible(q.paper)));
  }
  const spreadReady = (k: number) => !!SP[k] && SP[k].every(shows);
  let heldOnce = false;   // a ready spread has been sent (before it, placeholders show: the layers are built from the frames)
  // Keep the last complete canvas when both the destination and the previous
  // spread are cold. The camera and decode queue still follow every input.
  const heldBack = (ss: number) => !S && heldOnce && !spreadReady(ss);
  function shownSpread(): number {
    if (S) return cam.s;
    // A decoded spread can still be waiting for its small lettering.
    // Seek from the last one actually submitted, so a new pending spread
    // cannot hide a complete one between it and the user.
    const ready = (k: number) => {
      if (!SP[k]) return false;
      if (flip || !needText?.size) return spreadReady(k);
      let whole = true;
      for (const i of SP[k]) {
        const sc = scenes.get(i);
        if (!shows(i) || (sc && !R.has(i) && !smallIn(i, sc))) whole = false;
      }
      return whole;
    };
    if (ready(cam.s) || paintedS < 0) return cam.s;
    const dir = Math.sign(cam.s - paintedS);
    for (let k = cam.s - dir, n = 0; k !== paintedS && n < HOLD_LOOK; k -= dir, n++) if (ready(k)) return k;
    return spreadReady(paintedS) ? paintedS : cam.s;
  }

  // Only JPEG can shrink the decode at the DCT stage. A bitmap resize
  // can still hold the full source until the smaller output is ready.
  function decodedBytes(i: number, tw: number, th: number) {
    const d = dims[i];
    if (!d) return tw * th * 4 * 4;
    const file = P[i].blob;
    const jpeg = file instanceof Blob ? file.type === 'image/jpeg' :
      file?.data[0] === 0xff && file.data[1] === 0xd8;
    if (!jpeg) return d.w * d.h * 4;
    let k = 1;
    while (k < 8 && d.w / (k * 2) >= tw && d.h / (k * 2) >= th) k *= 2;
    return Math.ceil(d.w / k) * Math.ceil(d.h / k) * 4;
  }

  function heldDecodeBytes() {
    let bytes = animationBytes;
    for (const p of ports) if (p.job) bytes += p.job.bytes;
    for (const { image, w, h } of uploads) {
      const packed = image.mono || image.i420 || image.indexed || image.rg || image.raw;
      bytes += packed?.buffer.byteLength ?? w * h * 4;
    }
    return bytes;
  }

  let openingGpu: Promise<boolean> | null = null;
  function started(i: number) {
    return P[i].busy || prepared(i) || putting.has(i) || uploads.some(u => u.i === i);
  }
  function eligible(i: number) {
    return !!P[i].blob && !started(i);
  }
  function dispatchDecodes() {
    if ((!be && !openingGpu) || !fitNow.size || stopped || hidden) return;
    const forWebGPU = !be || be.kind === 'webgpu';
    const maxDim = be?.maxDim ?? 8192;
    const available = DECODE_BYTES - extra - recentBytes;
    const borrow = S && (stripGpu() || openingGpu) && budgetShare === 1 && !limited && tune.max > 0 && fileLoanLimit > 0;
    // Account for full sources in flight and actual queued output sizes.
    // Only the unused part of the file reserve can extend this allowance.
    let held = heldDecodeBytes();
    for (const port of ports) {
      if (port.job) continue;
      // At most one job can move ahead of the normal queue. No decoder
      // waits for a partner and a reversal uses the new direction at once.
      const turn = be?.kind === 'webgpu' && S?.x && readGroup && cam.pageStep && !cam.smooth && !limited && !flip && !R.size &&
        sustainedTurn() && movingNow() && !ports.some(p => p.job?.promoted)
        ? { strip: S, y: cam.ty, velocity: vel, latency, visible: screenIdx, started } : undefined;
      const next = nextDecode(fitNow, eligible, turn);
      if (!next) break;
      let { i } = next;
      let { tw, th } = target(i);
      let bytes = decodedBytes(i, tw, th);
      if (i !== next.first) {
        const normal = target(next.first);
        const cost = decodedBytes(next.first, normal.tw, normal.th);
        if (bytes > cost) {
          i = next.first;
          ({ tw, th } = normal);
          bytes = cost;
        }
      }
      if (!be && Math.max(tw, th) > maxDim) break;
      if (borrow && dims[i]) {
        const loan = decodeReserveBytes(bytes, !!S?.x, ports.length, available, fileLoanLimit);
        if (loan > decodeLoan && loan + fileLoan <= fileLoanLimit * 2) setDecodeLoan(loan);
      }
      // Files already in flight can temporarily fill the smaller cache.
      // Don't spend those bytes until they have actually been released.
      const spare = borrow ? Math.max(0, decodeLoan - Math.max(0, fileBytes - fileBudget)) : 0;
      // A playing page can occupy the regular allowance indefinitely.
      // Keep the existing single-job escape so navigation can proceed.
      if (held > animationBytes && held + bytes > (available + spare) * budgetShare) break;
      held += bytes;
      P[i].busy = true;
      port.job = { id: ++jobId, i, tw, th, at: performance.now(), bytes, promoted: i !== next.first };
      if (probe) {
        port.job.trace = [i, performance.timeOrigin + port.job.at];
        decodeLog.push(port.job.trace);
      }
      const rows = P[i].tex ? th : prefetchRows(i, th);
      const gl = !!burstCapacity && nativePlanes && be?.kind === 'webgl2';
      port.port.postMessage({ id: jobId, blob: P[i].blob, tw, th, rows, gl, maxDim, shrink: !!S, raw: forWebGPU, planes: nativePlanes && forWebGPU }, transferFile(P[i].blob));
    }
  }

  let lastWant = '';
  function schedule() {
    if (!be || !count) return;
    let { order, files } = wanted();
    if (hidden) {
      if (lastWant) { lastWant = ''; post({ type: 'want', list: [], got: filesGot }); }
      return;
    }
    if (limited) {
      // Keep input live, finish work already in flight and prioritise the
      // requested viewport. Only speculative work loses slots.
      const visible = onScreen(cam.ty, cam.s).map(idxOf).filter(i => !absent.has(i));
      const near = Math.max(2, Math.ceil(ports.length / 2));
      order = [...new Set([...visible, ...order.slice(0, near)])];
      files = [...new Set([...order, ...files.slice(0, near)])];
    }
    // A view switch can restore a poster without its encoded file.
    // Ask before drawing. The renderer can sleep after this very frame,
    // and drawnTex still describes the view we just left.
    if (hasAnimation && !movingNow()) for (const i of shownNow()) {
      if (P[i].tex?.animation && !playing.has(i) && !R.has(i) && !files.includes(i)) files.unshift(i);
    }
    // files: ask for those not held, in order (the main thread drops what it no longer finds asked)
    const skipReady = S ? cam.pageStep && movingNow() : !!fileLoan;
    const ask = files.filter((i) => !P[i].blob && (P[i].fails || 0) < BAD_FILE && !(skipReady && prepared(i)));
    const key = ask.join(',');
    if (key !== lastWant) { lastWant = key; post({ type: 'want', list: ask, got: filesGot }); }
    fitNow = new Set(fitting(order));
    dispatchDecodes();
    if (needText?.size && movingNow() && !flip && be.text === 'gpu' && (!S || (S.x && cam.pageStep))) {
      // Prepare the next spread while the current one is being drawn. A
      // full atlas rejects speculative work, so the immediate successor
      // needs permission to reuse older shelves before the camera lands.
      const dir = Math.sign(vel);
      const here = S ? rowAt(S, cam.ty) : cam.s;
      const next = (S && dir > 0 ? rowLast(S, here) : here) + dir;
      const pair = S ? stripPair(S, next) : SP[next] || [];
      for (const i of pair) {
        const sc = scenes.get(i);
        if (sc && !R.has(i) && (S || P[i].tex) && textReady(i, sc)) smallIn(i, sc);
      }
      // A paired strip can turn again while this spread is decoding.
      // Request its neighbours' text in parallel with the image work.
      if (S && !limited) for (let k = 2; k < 8; k++) {
        const i = next + dir * k, sc = scenes.get(i);
        if (sc && !R.has(i)) textReady(i, sc);
      }
    }
    tuneBusy();
    keepWithin(order, files);
  }

  // ── Budgets ──
  function distance(i: number) {
    const here = S ? rowAt(S, cam.y) : (SP[cam.s]?.[0] ?? SP[cam.s - 1]?.at(-1) ?? 0);   // (a transition page: its chapter's last)
    const d = i - here;
    if (vel) wentDir = vel < 0 ? -1 : 1;
    return (wentDir < 0 ? -d : d) < 0 ? Math.abs(d) * 2 : Math.abs(d);   // behind (the way last read, at rest too) counts double
  }
  // (the page or spread just behind those shown, the way last read: kept, a turn back shows at once)
  function stripPair(s: Strip, i: number) {
    if (i < 0 || i >= count) return [];
    const first = rowFirst(s, i), last = rowLast(s, i);
    return first === last ? [first] : [first, last];
  }
  function behindOne(shown: Set<number>): number[] {
    if (!shown.size) return [];
    const back = wentDir < 0 ? Math.max(...shown) + 1 : Math.min(...shown) - 1;
    if (back < 0 || back >= count) return [];
    return S ? stripPair(S, back) : SP[spreadOf(SP, back)] || [back];
  }
  const shownNow = () => new Set([...onScreen(cam.y, cam.s), ...(shownS >= 0 ? onScreen(cam.y, shownS) : [])].map(idxOf));
  // A fast run can reverse all the way back before a large page can be
  // decoded again. Reserve both halves of the starting spread from the
  // four protected slots. Never load a page just to keep it here.
  let originPages: number[] = [];
  function keepOf(order: number[], shown: Set<number>) {
    const back = behindOne(shown);
    // Reserve a return slot only when input can cross two screens or
    // spreads before it counts as stopped. At reading speed that slot
    // would push a nearby page out of the cache just as movement ends.
    const fast = Math.abs(vel) * MOTION_MS / 1000 >= 2 * (S ? view.vh : 1);
    const home = fast && movingNow() ? originPages.filter(i => P[i]?.tex && !shown.has(i) && !back.includes(i)) : [];
    const keep = new Set([...shown, ...restPages(), ...back, ...home]);
    // At native strip width a single page may cost nearly 30 MiB. Once
    // stopped, let fitting choose the remaining neighbours by byte cost.
    if (!S || movingNow()) for (const i of order.slice(0, 4 - home.length)) keep.add(i);
    return keep;
  }
  // (the rest let go farthest first: with text's share taken from the pages' budget, every page behind (but the one
  // kept) gives way before any page ahead, as many pages ahead as with text off, fewer kept behind. Text off, the
  // farthest first, behind counting double)
  function farness() {
    const here = S ? rowAt(S, cam.y) : (SP[cam.s]?.[0] ?? 0);
    const first = textShare() > 0 || (!vel && compactRun);
    // Retain a run around the start of a sustained burst for a reversal.
    // Pages close to the current position always come first.
    const home = readGroup && movingNow() && originPages[0];
    return (i: number) => {
      const d = distance(i);
      const priority = first && d > Math.abs(i - here) ? 1e6 + d : d;
      return typeof home === 'number' ? Math.min(priority, 2 * ports.length + Math.abs(i - home)) : priority;
    };
  }
  // Charge patches to their page, both when admitting it and when letting it go. Counting
  // only those already uploaded admits a page again as soon as its patches are discarded.
  function pictureCost(i: number) {
    const list = scenes.get(i)?.pics;
    if (!list?.length) return 0;
    const { tw, th } = target(i);
    let bytes = 0;
    for (const p of list) {
      const t = pics.get(picId(p))?.tex;
      bytes += t?.bytes ?? (Math.ceil(tw * p.r[2]) + 2) * (Math.ceil(th * p.r[3]) + 2) * 4;
    }
    return bytes;
  }
  function pagesRoom(shown: Set<number>) {
    let rb = 0, reserve = 0;
    for (const r of R.values()) rb += r.next?.bytes || 0;
    const rested = new Set<number>();
    for (const i of restPages()) { const t = P[i]?.tex; if (!shown.has(i)) { rested.add(i); if (t) reserve += t.bytes; } }
    return { over: texBytes - rb - keptBytes - reserve - pageBudget(), room: pageBudget(), rested };
  }
  // (the pages asked for that keepWithin would keep, were they in: decoded, they stay. One asked for that it would let
  // go was let go as soon as it was in, and decoded again, over and over: study mode with the original as text, its
  // pictures in the pages' budget, double page, a page put on the GPU some 20 times a second at rest, the browser's
  // copy of each on its way there 1-2 GB in the renderer)
  function fitting(order: number[]): number[] {
    const shown = shownNow(), keep = keepOf(order, shown), far = farness(), { room: had, rested } = pagesRoom(shown);
    const ahead = readGroup && movingNow() ? new Set(order.slice(0, ports.length)) : null;
    const rank = (i: number) => keep.has(i) ? 0 : ahead?.has(i) ? 1 : 2;
    const all = [...new Set([...residents, ...order])].sort((a, b) => rank(a) - rank(b) || far(a) - far(b));
    let room = had;
    const fit = new Set<number>();
    const strip = stripGpu();
    const tryCompact = compactRun && (strip ? be?.kind === 'webgpu' || burstCapacity > 0 : !!fileLoan);
    // A proven run of compact textures can fit several more neighbours
    // while a single worst-case RGBA estimate would stall every decoder.
    // Only predict GPU space. Each job still reserves its full decode
    // allocation, and keepWithin charges the exact texture on arrival.
    let compact = 0, paired = false;
    const predict = tryCompact && burstCapacity && budgetShare === 1 && !limited;
    for (const i of all) {
      const { tw, th } = target(i), page = P[i];
      const rows = strip ? prefetchRows(i, th) : th;
      const last = page.textureCost;
      const known = last && tw === last.w && th === last.h && rows === last.rows ? last.bytes : undefined;
      room -= pictureCost(i);
      const t = page.tex;
      if (predict && t) {
        const h = t.topRows || t.h;
        paired = !!t.paired;
        compact = (paired || (strip && t.bytes <= planarBytes(t.w, h))) ? compact + 1 : 0;
      }
      const estimate = compact >= 2 && !last && (paired || rows < th || S?.x)
        ? (paired ? tw * rows * 2 : planarBytes(tw, rows)) : tw * rows * 4;
      const bytes = rested.has(i) ? 0 : t?.bytes ?? known ?? estimate;
      if (bytes > room && !keep.has(i)) {
        // At rest try one more neighbour if its compact form would fit.
        // Remember the actual cost even after eviction, so a colour page
        // that doesn't fit can't trigger repeated decodes.
        if (tryCompact && !page.tex && !known && room >= tw * rows * (S ? 1 : 2)) fit.add(i);
        break;
      }
      room -= bytes;
      fit.add(i);
    }
    return order.filter((i) => fit.has(i));
  }
  function keepWithin(order: number[], files: number[]) {
    const shown = shownNow();
    if (!flip || budgetShare < 1) pruneKept();   // (while a view is held for a switch, the pictures it shows stay, but under memory pressure)
    let { over } = pagesRoom(shown);
    if (over > 0) {
      const keep = keepOf(order, shown), far = farness();
      const held = [...residents].filter((i) => !keep.has(i)).sort((a, b) => far(b) - far(a));
      for (const i of held) {
        if (over <= 0) break;
        const before = texBytes;
        drop(i);
        for (const [id, p] of pics) if (p.page === i && !p.busy && !R.has(i)) {
          if (p.tex) { texBytes -= p.tex.bytes; be?.free(p.tex); }
          pics.delete(id);
        }
        over -= before - texBytes;
      }
    }
    if (fileBytes > fileBudget * budgetShare) {
      const keep = new Set(files.slice(0, FILE_GROUP));
      const requested = new Set(files);
      const held = [...filesHeld].filter((i) => !keep.has(i) && !P[i].busy).sort((a, b) => +requested.has(a) - +requested.has(b) || distance(b) - distance(a));
      for (const i of held) { if (fileBytes <= fileBudget * budgetShare) break; setFile(i, null); }
    }
  }
  function drop(i: number) {
    const t = P[i].tex;
    if (!t) return;
    if (R.has(i)) {
      // A refresh followed by a turn may never finish its off-screen layer.
      // Discard both old and staged data so a return reads the current page.
      dropRefresh(i); scenes.delete(i); stale.delete(i);
    }
    if (t.animation) stopAnimation(i);
    if (probe) evictLog.push([i, performance.timeOrigin + performance.now(), S ? rowAt(S, cam.y) : cam.s, P.filter((p) => p.tex).length, Math.round(vel), Math.round(texBytes / 2 ** 20), Math.round(pageBudget() / 2 ** 20)]);
    P[i].tex = null; residents.delete(i); texBytes -= t.bytes;
    be?.free(t);
  }

  // ── Decoded pages, put on the GPU a few at a time ──
  // A batch runs up to UPLOAD_MS, yielding to the frame loop at each upload. 6 ms held the strip's pages back: at 8 MP,
  // 45k px/s, the screen was grey 37-44 % with every decode thread busy; 12 ms 25 %, 20 ms 10-14 % (2026-12-14).
  const UPLOAD_MS = 20;
  let uploadWork = 0;
  // A backend whose uploads return at once (WebGL2: texSubImage2D blocks the worker) runs its batch in the frame, before
  // it is drawn, and a shorter one: a 20 ms batch after each frame let one frame in three be drawn, and single page at
  // 35k px/s painted 53-58 pages a second against WebGPU's 147 (heavy-text fixture, 2026-12-15).
  const UPLOAD_SYNC_MS = 8;
  const UPT = { n: 0, ms: 0, px: 0 };
  const unsizedOn = new Map<number, number>(); let unsizedShown = 0, viewAt = 0;
  const textEv: unknown[][] = [], sceneLog: number[] = [];   // (probing: the atlas let go, a page's text read again)
  // Absolute times let the diagnostic runner align both workers with the input clock.
  // Files [page, render arrival, read ms], decodes [page, sent, received, worker ms].
  const fileLog: number[][] = [], decodeLog: number[][] = [];
  const putLog: number[][] = [], evictLog: number[][] = [];   // (probing: each page put on the GPU [page, when, its decode's start], and let go [page, when])   // (dump: uploads, their time, their pixels)

  // A page's text (text-scene.ts), read by the main thread from its layer: kept by its view; its glyphs asked for as
  // it is to be drawn (textReady)
  const stale = new Set<number>();   // (pages whose text is being read again, a translation come in: shown till then, not told held)
  // (a page's text read again (its layer built again, a picture or a face come in, a new size) while the one before is
  // drawn: the one before stays till the new one's glyphs and pictures are in, then it is swapped in. Put in at once,
  // the page went blank for the frames its pictures took: the whole screen for 1-2 frames as translate came on)
  const nextScene = new Map<number, Scene>();
  function sceneIn() { for (const [i, sc] of nextScene) if (textReady(i, sc)) { nextScene.delete(i); scenes.set(i, sc); dirty = true; } }
  function onScene(m: { i: number; key: string; keys: string[]; g: Float32Array | null; b?: number[]; pics?: Pic[]; cards?: Float32Array; w?: number }) {
    const map = m.key === viewKey ? scenes : (keptScenes.get(m.key) || keptScenes.set(m.key, new Map()).get(m.key)!);
    if (!m.g) { map.delete(m.i); if (m.key === viewKey) nextScene.delete(m.i); dirty = true; kick(); return; }
    const sc: Scene = { keys: m.keys, g: m.g, b: m.b, pics: m.pics, cards: m.cards, w: m.w };
    sceneView.set(sc, m.key);
    const refresh = m.key === viewKey && R.get(m.i);
    if (refresh && refresh.text) {
      refresh.scene = sc;
      refreshed(m.i);
      kick();
      return;
    }
    const was = map.get(m.i);
    if (probe && was && m.key === viewKey) {   // (a page's text read again: how far its glyphs moved, in thousandths of its width)
      let d = 0; const n = Math.min(was.g.length, m.g.length);
      for (let o = 0; o + GLYPH <= n; o += GLYPH) d = Math.max(d, Math.abs(was.g[o + 1] - m.g[o + 1]), Math.abs(was.g[o + 2] - m.g[o + 2]), Math.abs(was.g[o + 3] - m.g[o + 3]));
      textEv.push([performance.timeOrigin + performance.now(), 'scene', m.i, was.g.length === m.g.length ? Math.round(d * 1e5) / 100 : -1, m.keys.filter((k) => shapes.get(k) === undefined).length]);
    }
    if (m.key === viewKey && was && textReady(m.i, was) && !textReady(m.i, sc)) { nextScene.set(m.i, sc); stale.delete(m.i); kick(); return; }
    if (m.key === viewKey) nextScene.delete(m.i);
    map.set(m.i, sc);
    if (probe && m.key === viewKey) sceneLog.push(m.i, performance.timeOrigin + performance.now());
    if (m.key === viewKey) { stale.delete(m.i); textReady(m.i, sc); dirty = true; kick(); }
  }
  async function put(u: Done) {
    const backend = be!;
    let tex: Tex;
    const pk = picKey, pending = R.get(u.i), revision = P[u.i].revision;
    try {
      const tu = performance.now();
      // A decoder may already have transferred just the visible rows.
      // Keep their original coordinates even if the camera moved while
      // the decode was in flight. covers() guards every subsequent draw.
      const pixels = u.image;
      const sent = u.rows ?? u.h;
      const rows = !u.animation && u.w === u.tw && u.h === u.th && !P[u.i].tex
        ? Math.min(sent, prefetchRows(u.i, u.h)) : sent;
      const cropped = rows < u.h;
      if (rows < sent) {
        const n = u.w * rows;
        if (pixels.mono) pixels.mono = pixels.mono.subarray(0, n);
        if (pixels.rg) pixels.rg = pixels.rg.subarray(0, n * 2);
        if (pixels.indexed) pixels.indexed = pixels.indexed.copyWithin(n, u.w * sent).subarray(0, n + u.w);
      }
      const src = cropped && pixels.i420 ? { i420: pixels.i420, planeHeight: sent } : pixels;
      const pr = backend.upload(src, u.w, rows, u.tw, cropped ? rows : u.th, !!u.animation);
      u.image.close();
      putting.add(u.i);
      try { tex = pr instanceof Promise ? await pr : pr; } finally { putting.delete(u.i); }
      if (cropped) { tex.topRows = rows; tex.h = u.th; }
      UPT.n++; UPT.ms += performance.now() - tu; UPT.px += u.w * u.h;
    } catch (err) {
      u.image.close();
      if (u.native) nativePlanes = false;   // retry with the ordinary bitmap path
      if (/memory/i.test(String((err as Error)?.message))) shrink();
      return;
    }
    if (stopped || be !== backend) { backend.free(tex); return; }
    // The first upload for a page has no previous texture to hold in R.
    // An edit during that upload must still invalidate its old pixels.
    if (picKey !== pk || pending !== R.get(u.i) || revision !== P[u.i].revision) { be?.free(tex); return; }
    tex.of = pk;
    if (u.animation) { tex.animation = u.animation; hasAnimation = true; }
    P[u.i].textureCost = { w: u.tw, h: u.th, rows: tex.topRows || u.th, bytes: tex.bytes };
    const rf = R.get(u.i);
    if (rf) { if (rf.next) { texBytes -= rf.next.bytes; be?.free(rf.next); } rf.next = tex; texBytes += tex.bytes; refreshed(u.i); dirty = true; return; }
    drop(u.i);
    P[u.i].tex = tex; residents.add(u.i); texBytes += tex.bytes; P[u.i].used = performance.now();
    if (probe) putLog.push([u.i, performance.timeOrigin + performance.now(), u.at ?? 0]);
    dirty = true;
  }

  // A page decoded just after it went past can still serve the return
  // trip. Use only spare texture space, after the scheduled uploads.
  function keepForReturn(u: Done, pending: number) {
    if (!S || !burstCapacity || !cam.pageStep || !movingNow() || limited || hidden ||
        budgetShare < 1 || flip || R.size || P[u.i].tex || u.w !== u.tw || u.h !== u.th) return false;
    const home = originPages[0];
    if (home === undefined) return false;
    const reach = 2 * ports.length;
    if (Math.abs(u.i - home) > reach) {
      // A second half arriving just behind the camera can complete a
      // return spread. Only keep it on the path back to the starting row.
      if (!S.x) return false;
      const here = rowAt(S, cam.y);
      if (Math.abs(u.i - here) > reach || u.i < Math.min(home, here) || u.i > Math.max(home, here)) return false;
    }
    const rows = Math.min(u.rows ?? u.th, prefetchRows(u.i, u.th));
    const bytes = u.image.i420 ? planarBytes(u.tw, rows) : u.image.indexed ? u.tw * (rows + 1) :
      u.tw * rows * (u.image.mono ? 1 : u.image.rg ? 2 : 4);
    return texBytes + pending + bytes <= pageBudget();
  }

  async function uploadSome() {
    if (!be || !uploads.length) return;
    const t0 = performance.now();
    // on screen now first (a page decoded for where the camera was going may be on screen by now), then as wanted
    // (page modes: then the spreads between the one shown and the camera's, which show as they come, shownSpread)
    const between: number[] = [];
    if (!S && shownS >= 0 && shownS !== cam.s) {
      const dir = Math.sign(cam.s - shownS);
      // up to the nearest spread already ready: those past it would never show
      for (let k = cam.s, n = 0; k !== shownS && n < HOLD_LOOK; k -= dir, n++) {
        if (k !== cam.s && SP[k]?.every(shows)) break;
        for (const i of SP[k] || []) between.push(i);
      }
    }
    if (S && cam.pageStep && movingNow()) {
      const to = rowAt(S, cam.y), dir = Math.sign(vel);
      for (let k = 1; k <= ports.length; k++) between.push(to + dir * k);
    }
    if (!S && movingNow()) {
      // A decode can finish early. Keep it between the camera and its
      // projected target even after the prediction has moved past it.
      const dir = Math.sign(vel);
      for (let k = 1; k <= ports.length; k++) for (const i of SP[cam.s + dir * k] || []) between.push(i);
    }
    const rank = new Map<number, number>();
    for (const i of [...onScreen(cam.y, cam.s).map(idxOf), ...between, ...wanted().order]) if (!rank.has(i)) rank.set(i, rank.size);
    uploads.sort((a, b) => (rank.get(a.i) ?? 1e9) - (rank.get(b.i) ?? 1e9));
    const limit = limited ? 4 : be.sync ? UPLOAD_SYNC_MS : UPLOAD_MS;
    // Queue both halves of a spread before awaiting driver validation.
    // Bound work in flight and keep synchronous backends in this frame.
    const width = !limited && be.kind === 'webgpu' && budgetShare === 1 && movingNow() ? 2 : 1;
    const batch: Promise<void>[] = [];
    let pending = 0;
    while (uploads.length && (performance.now() - t0 < limit || performance.now() === t0)) {
      const u = uploads.shift()!;
      const g = target(u.i);
      if (g.tw !== u.tw || g.th !== u.th || (!rank.has(u.i) && !keepForReturn(u, pending))) { u.image.close(); if (statsOn) ST.drops.push(performance.now()); continue; }
      const begin = performance.now();
      batch.push(put(u));
      uploadWork += performance.now() - begin;
      if (be?.sync) batch.length = 0;
      else if (batch.length >= width) { await Promise.all(batch); batch.length = pending = 0; if (!be) break; }
      else pending += u.tw * u.th * 4;
    }
    await Promise.all(batch);
    uploadMs = uploadMs * 0.8 + (performance.now() - t0) * 0.2;
  }
  // Out of memory: keep three quarters of what was kept, at once.
  function shrink() {
    extra = 0;
    setDecodeLoan(0);
    setFileLoan(0);
    recentBits.clear(); returnKeys.clear(); returnBits.clear(); recentBytes = 0;
    budgetShare = Math.max(0.1, budgetShare * 0.75);
    const w = wanted();
    keepWithin(w.order, w.files);
  }

  // ── Decode threads ──
  function addPorts(list: MessagePort[]) {
    for (const port of list) {
      const p: Port = { port, job: null };
      port.onmessage = (ev) => {
        // The backend which actually opened decides whether it accepts
        // this format. A fallback can request the ordinary bitmap again.
        if (openingGpu) void openingGpu.then(() => onDecoded(p, ev.data));
        else onDecoded(p, ev.data);
      };
      ports.push(p);
    }
  }
  // Automatic thread count: while every thread is busy (more pages wanted than made) for a window, the pixels
  // made a second are measured; threads are added while that rises by TUNE_GAIN or more, and the last added let
  // go where it fell (memory bandwidth, or cores shared with the page): the most a machine gives, found as it reads.
  const TUNE_MS = 300, TUNE_BUSY = 0.85, TUNE_GAIN = 1.08;
  const tune = { max: 0, done: false, t0: 0, px: 0, busyMs: 0, allSince: 0, prev: 0, waiting: false, added: 0 };
  function tuneBusy() {
    if (!tune.max || tune.done) return;
    if (limited || hidden) { tune.t0 = tune.px = tune.busyMs = tune.allSince = 0; return; }
    const now = performance.now(), all = ports.length > 0 && ports.every((p) => p.job);
    if (all && !tune.allSince) tune.allSince = now;
    else if (!all && tune.allSince) { tune.busyMs += now - tune.allSince; tune.allSince = 0; }
    if (!tune.t0) { tune.t0 = now; return; }
    const span = now - tune.t0;
    if (span < TUNE_MS) return;
    const busy = tune.busyMs + (tune.allSince ? now - tune.allSince : 0);
    const rate = tune.px / span;
    const saturated = busy / span >= TUNE_BUSY && !tune.waiting;
    tune.t0 = now; tune.px = 0; tune.busyMs = 0; tune.allSince = all ? now : 0;
    if (!saturated) return;
    if (tune.prev && rate < tune.prev * TUNE_GAIN) {
      tune.done = true;
      if (tune.added && rate < tune.prev * 0.97) {   // the last added made it slower: let them go
        for (const p of ports.splice(ports.length - tune.added)) {
          if (p.job && p.job.id !== -1) {
            const i = p.job.i;
            P[i].busy = false;
            // A stopped decoder cannot return its transferred file.
            if (!(P[i].blob instanceof Blob)) setFile(i, null);
          }
          p.port.close();
        }
        post({ type: 'fewer', n: tune.added });
      }
      return;
    }
    tune.prev = Math.max(tune.prev, rate);
    if (ports.length >= tune.max) { tune.done = true; return; }
    tune.added = Math.min(tune.max - ports.length, Math.max(1, Math.ceil(ports.length / 4)));
    tune.waiting = true;
    post({ type: 'more', n: tune.added });
  }
  function onDecoded(port: Port, m: Pixels & { id: number; animation?: string; rows?: number; ok: boolean; file?: PageFile; image?: Done['image']; how?: string; w: number; h: number; ow?: number; oh?: number; ms: number }) {
    const packed = m.mono || m.i420 || m.indexed || m.rg;
    if (packed || m.raw) {
      if (probe && m.mono) monoPages++;
      m.image = { mono: m.mono, i420: m.i420, indexed: m.indexed, rg: m.rg, raw: m.raw, close() {} };
    }
    const job = port.job;
    port.job = null;
    if (!job || job.id !== m.id) { m.image?.close(); return; }
    // Only the matching job can restore a transferred file. A mode change
    // or a newer translation invalidates the job while it is decoding.
    if (m.file) P[job.i].blob = m.file;
    P[job.i].busy = false;
    // a file that can't be decoded let go and read again, once: kept, it was decoded again every frame, a decode
    // thread taken each time and its page grey for good (2026-12-17)
    if (!m.ok || !m.image) {
      const p = P[job.i];
      if (probe) textEv.push([performance.timeOrigin + performance.now(), 'decodeFail', job.i, String((m as { error?: string }).error)]);
      if (p.blob) setFile(job.i, null);
      p.fails = (p.fails || 0) + 1; lastWant = '';
      kick(); return;
    }
    if (stopped) { m.image.close(); return; }
    job.trace?.push(performance.timeOrigin + performance.now(), m.ms, Number(job.promoted));
    tune.px += m.w * m.h; tuneBusy();
    if (statsOn) { const f = String((m as { type?: string }).type || 'image/?').replace('image/', ''); const s = ST.formats[f] ||= { n: 0, ms: 0 }; s.n++; s.ms += m.ms; ST.decodes.push(performance.now()); }
    // what a page takes, decode to picture: an average leaning on the latest
    latency = latency * 0.8 + (performance.now() - job.at + 8) * 0.2;
    if (!dims[job.i] && m.ow && m.oh) post({ type: 'dims', i: job.i, w: m.ow, h: m.oh });
    if (m.ow && m.oh) { let o = ownSize.get(picKey); if (!o) ownSize.set(picKey, o = new Map()); o.set(job.i, { w: m.ow, h: m.oh }); }
    const glReady = be?.kind === 'webgl2' && (m.raw || m.indexed || m.rg || (m.mono && m.w === job.tw && m.h === job.th));
    if ((packed || m.raw) && be?.kind !== 'webgpu' && !glReady) { kick(); return; }
    if (m.w === job.tw && m.h === job.th) P[job.i].textureCost = {
      w: job.tw, h: job.th, rows: m.rows ?? job.th, bytes: (packed || m.raw)?.byteLength ?? job.tw * job.th * 4,
    };
    uploads.push({ i: job.i, animation: m.animation, rows: m.rows, native: !!packed || m.how === 'native', image: m.image, w: m.w, h: m.h, tw: job.tw, th: job.th, at: performance.timeOrigin + job.at });
    // Keep the already admitted queue moving between refreshes.
    // Reserve the completed image until the upload takes ownership.
    if (!limited && !flip && !R.size) dispatchDecodes();
    // Starting WebGPU validation at the following frame makes even a
    // just-in-time decode miss that frame. Start the same bounded batch
    // between ticks when a compact strip page is already available.
    const replacement = screenIdx.has(job.i) && (R.has(job.i) || flip) && !movingNow();
    if ((((packed || S?.x) && S && cam.pageStep && movingNow()) || (replacement && be?.kind === 'webgpu')) &&
        !limited && !hidden && budgetShare === 1) startUploads();
    kick();
  }

  // ── The frame loop: runs while something moves or is on its way, then sleeps until told otherwise ──
  let raf = 0, last = 0, dirty = true, uploading = false, viewDue = 0, viewGen = 0, sizeDue = 0, resizeDue = false;   // (viewGen: the view's number, told with where the camera is shown)
  let logBuf: number[] = [], lastLog = 0, lastLoaded = '';
  function kick() { if (!raf && !stopped) raf = scope.requestAnimationFrame(frame); }
  let lastSnap = -Infinity, beganUpload = false;
  function startUploads() {
    if (beganUpload || uploading || !uploads.length) return;
    beganUpload = uploading = true;
    uploadSome().finally(() => { uploading = false; kick(); });
  }
  function frame(t: number) {
    raf = 0;
    if (stopped || !be) return;
    if (pics.size) sweepPics();
    // An animation callback can have been timestamped before a turn
    // that was submitted directly in the preceding task.
    t = Math.max(t, last);
    const dt = last ? Math.min(100, t - last) : 16;
    last = t;
    if (cam.y !== cam.ty) {
      if (cam.smooth) glide(glideFirst ? 1 / 60 : dt / 1000);
      else if (!pace(dt)) { cam.y = cam.ty; camV = 0; }
      glideFirst = false;
      dirty = true;
    }
    if (performance.now() - lastMove > MOTION_MS && vel) { vel = 0; restFrame = frameNo; waiting.clear(); }
    // At 24 paired turns/s there is less than 42 ms per spread.
    // End the outline path promptly when input stops, including a reversal.
    const rapid = !!(S?.x && cam.pageStep && be.text === 'gpu' && needText?.size &&
      (deferSmall || track.length > 1) && Math.abs(vel) >= 24 * Math.max(1, S.h[rowAt(S, cam.ty)]) &&
      performance.now() - lastMove < 60);
    if (deferSmall && !rapid) dirty = true;
    deferSmall = rapid;
    adaptCache(dt);
    schedule();
    startUploads();
    beganUpload = false;
    if (nextScene.size) sceneIn();
    for (const i of R.keys()) refreshed(i);
    const ss = shownSpread();
    if (ss !== shownS) { shownS = ss; dirty = true; }
    const quads = onScreen(cam.y, ss);
    screenIdx = new Set((S || ss === cam.s ? quads : [...quads, ...onScreen(cam.y, cam.s)]).map(idxOf));   // (and the spread turned to: its fields may let others go, or it never shows)
    if (probe) {   // (probing: pages come to the screen with their text held at another size only, not yet read again)
      const now = performance.now();
      for (const i of screenIdx) { const sc = scenes.get(i); if (sc && !sized(i, sc) && !sizeDue && !unsizedOn.has(i)) { unsizedOn.set(i, now); unsizedShown++; textEv.push([performance.timeOrigin + now, 'unsized', i, nextScene.has(i), Math.round(now - viewAt)]); } }
      for (const [i, t0] of unsizedOn) { const sc = scenes.get(i); if (!screenIdx.has(i) || !sc || sized(i, sc)) { unsizedOn.delete(i); textEv.push([performance.timeOrigin + now, 'sized', i, Math.round(now - t0)]); } }
    }
    if (flip) dirty = true;
    if (viewDue && performance.now() > viewDue) viewDue = 0;
    // (a zoom: the screen kept as it was till the text of the pages it shows is read at the new size (the main thread
    // reads them at once, some 10-30 ms), at most SIZE_HOLD_MS, and the canvas sized for it then: drawn sooner, those
    // pages showed their pictures without their text for a frame or two, a flash, as text read at another size is
    // never drawn)
    // (and their small text's bitmaps at the new size: drawn by its curves till they came, a frame or two later)
    if (sizeDue && (performance.now() > sizeDue || !quads.some((q) => { const i = idxOf(q), sc = scenes.get(i); return !!sc && (!sized(i, sc) || !smallIn(i, sc)); }))) sizeDue = 0;
    // Each strip row stays at its own position. An unavailable picture or
    // missing lettering leaves just that row in the page placeholder colour.
    // A spread still waits as a unit for its last glyphs.
    let pendingSmall = false;
    if (dirty && !sizeDue && !flip) for (const q of quads as Q[]) {
      if (!q.tex || !q.sc || !textReady(q.i, q.sc) || smallIn(q.i, q.sc)) continue;
      // A complete outline rendering stays valid while the same
      // page gets its final small text after a rapid strip turn.
      if (!S) pendingSmall = true;
      else if (!S.x || !(onScreenNow as Q[]).some(prev => prev.i === q.i && prev.tex === q.tex && prev.sc === q.sc &&
          prev.t[0] === q.t[0] && prev.t[2] === q.t[2])) q.tex = null;
    }
    if (dirty && !pendingSmall && !heldBack(ss) && !viewDue && !sizeDue) {
      if (resizeDue) { resizeDue = false; be.resize(Math.round(view.vw * dpr), Math.round(view.vh * dpr)); }
      const fq = slidePages(ss, flipped(quads as Q[]), t);
      if (probe && fq.length && !fq.some((q) => q.tex)) textEv.push([performance.timeOrigin + performance.now(), 'blank', picKey, viewKey, flip && { ...flip, left: Math.round(flip.until - performance.now()) }, [...kept].map(([k, m]) => `${k}:${[...m.keys()]}`).join(' '), fq.map((q) => idxOf(q)).join(','), quads.map((q) => `${idxOf(q)}${P[idxOf(q)].tex ? 't' : ''}${shows(idxOf(q)) ? 's' : ''}`).join(',')]);
      const text = glyphsFor(fq);
      // Only the drawing backend sees the white half. It is neither a
      // requested page nor an unfinished image in the frame statistics.
      const paint = (view.mode === 'double' || view.mode === 'double-strip') && fq.some(q => q.paper)
        ? fq.flatMap(q => q.paper ? [q, q.paper] : [q]) : fq;
      be.draw(ground, card, paint, dim, text.inst, text.keys);
      dirty = slide?.start != null; onScreenNow = fq;
      drawnTex.clear(); for (const q of fq) if (q.tex && q.tex === P[idxOf(q)]?.tex) drawnTex.set(idxOf(q), q.tex);
      if (probe) noteMixed(fq);
      if (statsOn) noteFrame(t, fq);
      // the pages this frame shows sharp (what a test or a bench reads as "shown")
      const drawn = fq.filter((q) => q.tex && sharp(idxOf(q))).map(idxOf).join(',');
      if (drawn !== lastDrawn) { lastDrawn = drawn; post({ type: 'drawn', list: drawn }); }
      if (!S && spreadReady(ss)) { heldOnce = true; paintedS = ss; }
      else if (S) paintedS = -1;
    }
    if (hasAnimation) syncAnimations();
    if (statsOn) notePassed(t);
    if (statsOn && t - lastStats > 250) { lastStats = t; postStats(); }
    if (probe) {
      // (each frame: when, the camera (strip px, or the spread), and each page on screen as last drawn (a view's flip and
      // a spread held included): its picture's state, its text drawn)
      logBuf.push(performance.timeOrigin + performance.now(), onScreenNow.length, S ? cam.y : shownS);
      for (const q of onScreenNow) { const i = idxOf(q); logBuf.push(i, q.tex ? (sharp(i) ? 2 : 1) : 0, q.tex && q.glyphs ? 1 : 0); }
      if (t - lastLog > 250) { post({ type: 'log', buf: logBuf }); logBuf = []; lastLog = t; }
    }
    // where the camera is shown (the main thread's scrollbar and the bar's band follow it as it glides)
    // (ss: the spread drawn, which a page mode holds while the one turned to isn't ready: its text is kept; v: pages
  // (spreads) a second; pics: moving, with text over the pages, those whose pictures are on their way, nearest first:
  // their text is built for them, as a page shows only with both)
    if (cam.y !== toldY || cam.x !== toldX || cam.s !== toldS || ss !== toldSS || !!slide !== toldSliding) {
      toldSliding = !!slide;
      toldY = cam.y; toldX = cam.x; toldS = cam.s; toldSS = ss;
      const pics = vel && !(needText && !needText.size) ? wanted().order : undefined;
      post({ type: 'at', gen: viewGen, sliding: toldSliding, y: cam.y, x: cam.x, s: cam.s, ss, v: S ? vel / Math.max(1, S.total / Math.max(1, count)) : vel, pics });
    }
    // the pages drawn now or drawn as soon as they're on screen (the bar's debug view), told the frame they change
    const busy = ports.some((p) => p.job) || uploads.length || uploading;
    const going = cam.y !== cam.ty || busy || dirty || vel || (probe && logBuf.length) || statsOn;
    const loaded = [...residents].filter((i) => shows(i)).sort((a, b) => a - b).join(',');
    if (loaded !== lastLoaded) { lastLoaded = loaded; post({ type: 'loaded', list: loaded }); }
    // the pages whose text is held, told as that changes (the main thread reads no text for them again)
    // (not those read at another size (a zoom since): told held, they were read again only once on screen, a few px
    // from where the zoom put them, lines laid out at the new size falling elsewhere)
    const texted = [...scenes].filter(([i, sc]) => !stale.has(i) && sized(i, sc)).map(([i]) => i).sort((a, b) => a - b).join(',');
    if (texted !== lastTexted) { lastTexted = texted; post({ type: 'texted', list: texted }); }
    if (going) kick();
    else if (limited && !hidden && !resumeTimer) {
      resumeTimer = setTimeout(() => { resumeTimer = undefined; kick(); }, 260);
    }
  }
  let toldY = -1, toldX = 0, toldS = -1, toldSS = -1, toldSliding = false, lastDrawn = '', lastTexted = '', onScreenNow: Quad[] = [];

  // ── Stats for nerds (stats.ts): kept only while the panel is open, sent four times a second ──
  let statsOn = false, lastStats = 0, uploadMs = 0;
  const ST = {
    frames: [] as { t: number; dt: number; pages: number[]; greys: number[]; grey: number; n: number }[],
    passed: [] as [number, number][], at: null as null | { y: number; s: number },   // [time, page] for each page the view passed over
    evicted: [] as number[], switched: [] as [number, number][],
    decodes: [] as number[], drops: [] as number[], formats: {} as Record<string, { n: number; ms: number }>, lastDraw: 0,
  };
  function noteFrame(t: number, quads: Quad[]) {
    ST.frames.push({ t, dt: ST.lastDraw ? t - ST.lastDraw : 0, pages: quads.filter((q) => q.tex).map(idxOf), greys: quads.filter((q) => !q.tex).map(idxOf), grey: quads.filter((q) => !q.tex).length, n: quads.length });
    ST.lastDraw = t;
  }
  // The pages the view passed over since the last tick: in the strip each row whose place crossed the screen (those
  // between two ticks' cameras too, a fast wheel passing rows no frame showed), in page modes every page of each
  // spread turned past or to (spreads skipped by a jump along the bar aren't passed).
  function notePassed(t: number) {
    const was = ST.at ?? { y: cam.y, s: cam.s };
    if (S) {
      if (!count) return;
      // (a jump, more than two screens in a frame, passes none of the rows between: only those it lands on)
      // (the rows on screen now, and those crossed between the last frame's screen and this one's: not the rows on
      // the last frame's screen again, which that frame counted, else a row painted just before the window counts
      // as passed in it and never painted: the steady "1 missed" at speed)
      const H = view.vh - view.top, d = cam.y - was.y, jump = !cam.pageStep && Math.abs(d) > 2 * view.vh;
      const a = !jump && d > H ? was.y + H : cam.y, b = !jump && d < -H ? was.y : cam.y + H;
      for (let i = rowAt(S, Math.max(0, a)); i < count && S.y[i] < b; i++) ST.passed.push([t, i]);
    } else if (Math.abs(cam.s - was.s) <= 8 || !ST.at) {
      const d = Math.sign(cam.s - was.s);
      for (let k = was.s; ; k += d) { for (const i of SP[k] || []) ST.passed.push([t, i]); if (k === cam.s || !d) break; }
    } else for (const i of SP[cam.s] || []) ST.passed.push([t, i]);
    ST.at = { y: cam.y, s: cam.s };
  }
  function postStats() {
    const now = performance.now(), since = now - 1000;
    ST.frames = ST.frames.filter((f) => f.t >= since);
    ST.evicted = ST.evicted.filter(t => t >= since);
    ST.switched = ST.switched.filter(([t]) => t >= since);
    ST.passed = ST.passed.filter(([t]) => t >= since); ST.decodes = ST.decodes.filter((x) => x >= since); ST.drops = ST.drops.filter((x) => x >= since);
    const dts = ST.frames.map((f) => f.dt).filter((d) => d > 0 && d < 1000).sort((a, b) => a - b);
    const q = (p: number) => (dts.length ? dts[Math.min(dts.length - 1, Math.floor(dts.length * p))] : 0);
    const painted = new Set<number>(), seen = new Map<number, number>(); let grey = 0, all = 0;
    for (const f of ST.frames) { for (const i of f.pages) painted.add(i); for (const i of f.greys) seen.set(i, (seen.get(i) || 0) + 1); grey += f.grey; all += f.n; }
    // missed: passed over in the window, shown grey in a frame and never painted in it (those on screen now aren't
    // passed yet); a row the view crossed between two frames was on screen for less than a frame, seen by no one and
    // paintable by no engine: it is counted apart (unseen), not as missed
    const passed = new Set(ST.passed.map(([, i]) => i)), onNow = new Set(onScreen(cam.y, shownS < 0 ? cam.s : shownS).map(idxOf));
    let missed = 0, unseen = 0; const greyFrames: number[] = [];
    for (const i of passed) if (!painted.has(i) && !onNow.has(i)) { if (seen.has(i)) { missed++; greyFrames.push(seen.get(i)!); } else unseen++; }
    const resident = residents.size, files = filesHeld.size;
    const queued = wanted().order.filter((k) => P[k].blob && !P[k].busy && !sharp(k)).length;
    const lead = Math.abs(vel) * (latency + fileLat) / 1000;
    const page = S ? stripPage(view, S, cam.y) : (SP[cam.s]?.[0] ?? SP[cam.s - 1]?.at(-1) ?? 0);
    const aim = S ? stripPage(view, S, Math.max(0, cam.ty + vel * (latency + fileLat) / 1000)) : (SP[Math.max(0, Math.min(SP.length - 1, cam.s + Math.sign(vel) * Math.ceil(lead)))]?.[0] ?? page);
    post({ type: 'stats', s: {
      evicted: ST.evicted.length, switched: ST.switched.reduce((n, [, k]) => n + k, 0),
      fps: ST.frames.length, p50: q(0.5), p95: q(0.95), slow: dts.filter((d) => d > 20).length,
      painted: painted.size, passed: passed.size, missed, unseen, greyFrames, greyPct: all ? Math.round(grey / all * 100) : 0, page: page + 1, count, resident, files,
      texMB: (texBytes - keptBytes) / 2 ** 20, texBudgetMB: pageBudget() / 2 ** 20, textMB: be?.text === 'gpu' && viewKey !== 'off' ? atlasUsed() + storeTop * 16 / 2 ** 20 : 0, textBudgetMB: be?.text === 'gpu' && viewKey !== 'off' ? (be.atlasSize ** 2 + be.storeSize * 16) / 2 ** 20 : 0, glyphs: bitmapAt.size + placed.size, fileMB: fileBytes / 2 ** 20, fileBudgetMB: fileBudget * budgetShare / 2 ** 20,
      busy: ports.filter((p) => p.job).length, threads: ports.length, queued, uploads: uploads.length,
      decodes: ST.decodes.length, formats: Object.fromEntries(Object.entries(ST.formats).map(([k, v]) => [k, Math.round(v.ms / v.n)])),
      drops: ST.drops.length, uploadMs: Math.round(uploadMs * 10) / 10, vel: S ? vel / Math.max(1, S.total / Math.max(1, count)) : vel, aim: aim + 1,
    } });
  }

  // ── Device loss: a new device (or the WebGL context restored), every picture decoded again from the files still
  // held; never handed over: tried again, less often each time (at most every 10 s), for as long as the reader is open ──
  // (why: the reason WebGPU isn't drawing, told in stats for nerds' Renderer row: the override, its error, or the
  // losses; a canvas that took WebGL2 can't take WebGPU again, so a later opening tries it afresh)
  let why = '', errors = 0, gpuTaken = false;
  async function start(): Promise<boolean> {
    let gpuWhy = '';
    be = noGpu ? null : (onlyGl ? null : await webgpu(canvas, { grey: greyOn, atlas: atlasSide || ATLAS }, (s) => { gpuWhy = s; }).catch((e) => { gpuWhy = String(e?.message || e); return null; })) || (() => { try { return webgl2(canvas, atlasSide || ATLAS); } catch { return null; } })();
    // (no GPU context: the browser's 2D canvas, the last way, never handed over; a canvas that took a GPU context
    // can't take a 2D one, so only where none was taken)
    if (!be && !gpuTaken && !noDraw) be = (() => { try { return canvas2d(canvas); } catch { return null; } })();
    if (be && be.kind !== 'canvas2d') gpuTaken = true;
    if (be?.kind === 'webgl2') why = onlyGl ? 'set to WebGL2' : `WebGPU unavailable: ${gpuWhy}`;
    else if (be?.kind === 'canvas2d') why = noGpu ? 'set to no GPU' : `no WebGPU (${gpuWhy || 'none'}) nor WebGL2`;
    else if (be) why = '';
    if (!be) return false;
    be.onError?.((s) => { if (errors++ < 5) post({ type: 'gpuError', why: s }); });
    be.resize(Math.round(view.vw * dpr), Math.round(view.vh * dpr));
    be.onSaved?.((_t, bytes) => { texBytes -= bytes; kick(); });   // a grey page kept in a quarter: room for more
    be.onLost((lostWhy) => {
      stopAnimations();
      extra = burstCapacity = fileLoanLimit = 0;
      setDecodeLoan(0);
      setFileLoan(0);
      for (const i of residents) P[i].tex = null;
      residents.clear();
      for (const [i, r] of R) {
        if (r.scene) scenes.set(i, r.scene); else scenes.delete(i);
        stale.delete(i);
      }
      R.clear();
      kept.clear(); flip = null; forgetGlyphs(); pics.clear();   // (the glyphs drawn again into the new atlas, as asked; the pictures read again)
      texBytes = 0; keptBytes = 0; uploads.splice(0).forEach((u) => u.image.close());
      be = null;
      losses++; post({ type: 'gpuLost', losses, why: lostWhy });
      revive(0);
    });
    return true;
  }

  function revive(k: number) {
    setTimeout(async () => {
      if (stopped || be) return;
      const ok = await start().catch(() => false);
      if (ok) { budgetShare = Math.max(budgetShare, 0.5); dirty = true; kick(); post({ type: 'gpuBack', backend: be!.kind, why }); } else revive(k + 1);
    }, Math.min(10000, 250 * 2 ** k));
  }
  // (tests: the device lost on purpose)
  function loseNow() { be?.loseForTest?.(); }

  scope.onmessage = async (e: MessageEvent) => {
    const m = e.data;
    switch (m.type) {
      case 'init': {
        viewGen = m.gen || 0; picKey = m.pic || 'o'; viewKey = m.key || 'off'; picOfView.set(viewKey, picKey); if (!m.text) needText = new Set();
        canvas = m.canvas || new OffscreenCanvas(Math.max(1, Math.round(m.view.vw * m.dpr)), Math.max(1, Math.round(m.view.vh * m.dpr)));
        view = m.view; dpr = m.dpr; res = dpr; count = m.count; dims = m.dims.map((d: Dim | null) => d || undefined);
        ground = m.ground; card = m.card; onlyGl = m.backend === 'webgl2'; noGpu = m.backend === 'none' || m.backend === 'fail'; noDraw = m.backend === 'fail'; greyOn = m.grey === true; texBudget = m.textureBytes; fileBudget = m.fileBytes; probe = !!m.probe; atlasSide = probe && m.atlas || 0;
        P = Array.from({ length: count }, () => ({ tex: null, busy: false, blob: null, used: 0 }));
        for (const i of m.absent || []) absent.add(i);
        addPorts(m.ports);
        if (m.glyphPort) { glyphPort = m.glyphPort as MessagePort; glyphPort.onmessage = (e) => { if ('lcd' in e.data) { lcdText = !!e.data.lcd; dirty = true; kick(); return; } if (e.data.shaped) { onShaped(e.data.shaped, e.data.curves || [], e.data.own || []); return; } glyphWork.ms += e.data.ms || 0; glyphWork.n += e.data.glyphs.length; onGlyphs(e.data.glyphs); }; }
        burstCapacity = m.burst || 0;
        fileLoanLimit = m.fileReserve || 0;
        tune.max = m.adapt || 0;
        cam.y = cam.ty = m.cam.y; cam.s = m.cam.s;
        relayout();
        const opening = start();
        if (!onlyGl && !noGpu && burstCapacity && S && count) {
          // Decode the first two pages while the adapter is requested.
          // The opening read queue already supplies their files. Keep the
          // usual memory checks and a conservative texture dimension.
          openingGpu = opening;
          fitNow = new Set(wanted().order.slice(0, 2));
        }
        const ok = await opening;
        openingGpu = null;
        post(ok ? { type: 'ready', backend: be!.kind, maxDim: be!.maxDim, adapter: be!.adapter || '', why } : { type: 'fail' });
        // Recompute admission with the actual backend and memory limits.
        if (ok) { schedule(); kick(); }
        break;
      }
      case 'hold': viewDue = performance.now() + 100; break;   // (scenes at a new size come first, then the view: drawn together)
      case 'view': {
        slide = null;
        viewDue = 0; viewGen = m.gen; viewAt = performance.now();
        // Old spread indices refer to different pages after a cover toggle.
        // Install the new target with the layout, before a frame can run.
        if (m.pair !== undefined) {
          cam.s = m.pair;
          shownS = paintedS = -1;
          vel = 0; track.length = 0;
        }
        const resized = m.view.vw !== view.vw || m.view.vh !== view.vh || m.dpr !== dpr;
        view = m.view; dpr = m.dpr; pz = m.pz || { x: 0, y: 0, k: 1 }; res = dpr * pz.k;
        if (resized) resizeDue = true;
        sizeDue ||= performance.now() + SIZE_HOLD_MS;   // (not put off by those that follow: a window being resized held at most so long)
        relayout(); dirty = true; kick();
        break;
      }
      case 'swipe': {
        if (m.stop || S) slide = null;
        else if (m.dir && paintedS === cam.s && SP[cam.s + m.dir]?.length) {
          slide = { from: cam.s, to: cam.s + m.dir, y: cam.y, offset: m.offset, side: m.side, phase: 'drag' };
        } else if (slide?.phase === 'drag') slide.phase = 'back';
        dirty = true; kick();
        break;
      }
      case 'cam': {
        const now = performance.now();
        // speed (strip px a second; page modes spreads a second): over the last quarter second of moves, so input
        // arriving in bursts (several events a frame) reads as the pace it keeps, not as the burst's
        // (a zoom's camera (laid): the same point of the pages where the layout before had it, there at once, and no
        // move: paced as one, the point on the reading line went off by a fifth of a page each step and glided back)
        fitNow.clear();
        const pos = S ? m.ty : m.s, step = pos - (S ? cam.ty : cam.s);
        if (!S && step) {
          slide = m.slide && paintedS === cam.s && Math.abs(step) === 1
            ? { ...m.slide, from: cam.s, to: m.s, y: cam.y, phase: 'turn' } : null;
        }
        if (step && !m.laid) {
          // (a press there, the camera going to it: kept till it is there)
          const landing = restAt >= 0 && (S ? Math.abs(rowAt(S, Math.max(0, m.ty - view.top)) - restAt) <= 1 : (SP[m.s] || []).includes(restAt));
          if (!landing) restAt = -1;
          if (!vel || now - lastMove > MOTION_MS) originPages = S ? stripPair(S, stripPage(view, S, cam.y)) : SP[cam.s] || [];
          // Never let the forward samples predict the first backward turn.
          if (now - lastMove > MOTION_MS || step * vel < 0) track.length = 0;
          else inGap = inGap * 0.8 + Math.min(100, now - lastMove) * 0.2;
          // Timestamp the actual destination of a discrete strip turn.
          // At the second notch we know the time for one step, not two.
          const snap = S && m.pageStep && !m.smooth;
          // Check the row being left, after its entire display interval.
          // A reversal or a pause always starts with the nearby pairs.
          if (!snap || !S?.x || !track.length) {
            turnStarted = now;
            missedPairs = 0;
          } else if (missedPairs < PAIR_MISS_LIMIT) {
            missedPairs = stripPair(S, rowAt(S, cam.ty)).every(prepared) ? 0 : missedPairs + 1;
          }
          track.push([now, snap ? pos : S ? cam.ty : cam.s]);
          while (track.length > 1 && now - track[0][0] > 250) track.shift();
          const [t0, p0] = track[0], span = now - t0;
          // (page modes, a jump of more than a spread from rest (a press on the bar, a key to the end) is a jump, not a
          // pace: read as 16 ms of turning (some 3,000 spreads a second), it sent the decodes past the gallery's end
          // and the spread pressed waited 200 ms for the camera to count as stopped (a cold far press ~310 ms))
          const jump = !S && track.length === 1 && Math.abs(step) > 1;
          vel = jump ? 0 : span >= (snap ? 5 : 30) ? (pos - p0) / span * 1000 : Math.sign(step) * Math.max(Math.abs(vel), Math.abs(step) / 16 * 1000);
          if (jump) wentDir = Math.sign(step);
          lastMove = now;
        }
        if (m.smooth && cam.y === cam.ty) glideFirst = true;   // a glide from rest: its first frame counts as 1/60 s
        cam.ty = m.ty; cam.pageStep = !!m.pageStep; cam.smooth = !!m.smooth; cam.exact = !!m.exact; cam.x = m.x || 0;
        if (m.s !== cam.s) { cam.s = m.s; cam.y = m.ty; }
        if (cam.y === cam.ty || m.exact || m.laid || (!m.smooth && !(S && step && pace(0)))) { cam.y = m.ty; camV = 0; }
        dirty = true;
        // One spread at 120 pages/s has a single 60 Hz refresh. A worker
        // can submit a ready row now. Coalesce clustered events and leave
        // missing rows, transitions and the main thread on the usual loop.
        if (scope.cancelAnimationFrame && be && !hidden && !limited && !slide && !flip &&
            step && !m.laid && !cam.smooth && S?.x && cam.pageStep && now - lastSnap >= 6 &&
            stripPair(S, rowAt(S, cam.y)).every(i => prepared(i) && shows(i))) {
          if (raf) scope.cancelAnimationFrame(raf);
          lastSnap = now;
          frame(now);
        } else kick();
        break;
      }
      case 'file': {
        filesGot++; lastWant = '';   // (the list told again with its count: a page left out as on its way is asked again if it is still wanted)
        const p = P[m.i];
        if (!p) break;
        if (m.pic && m.pic !== picKey) break;
        if (probe && m.blob) fileLog.push([m.i, performance.timeOrigin + performance.now(), m.readMs]);
        if (m.blob && Number.isFinite(m.readMs)) fileLat = fileLat * 0.8 + m.readMs * 0.2;   // (read for a view left)
        if (m.blob && !p.blob) { setFile(m.i, m.blob); avgFile = avgFile * 0.9 + fileCost(m.blob) * 0.1; }
        if (m.blob && (flip || R.has(m.i)) && screenIdx.has(m.i) && !movingNow() && !limited && !hidden) schedule();
        else if (m.blob && !limited && !flip && !R.size && fitNow.has(m.i)) dispatchDecodes();
        kick();
        break;
      }
      case 'dims': {
        dims[m.i] = { w: m.w, h: m.h };
        relayout(); dirty = true; kick();
        break;
      }
      case 'dim': dim = m.value; dirty = true; kick(); break;
      case 'rest': restAt = m.i; dirty = true; kick(); break;
      case 'present': absent.delete(m.i); dirty = true; kick(); break;   // a page still to come came
      case 'count': {   // a gallery of no declared length grew (pages past its end came)
        while (P.length < m.count) P.push({ tex: null, busy: false, blob: null, used: 0 });
        while (dims.length < m.count) dims.push(undefined);
        for (let i = count; i < m.count; i++) if (!(m.present || []).includes(i)) absent.add(i);
        count = m.count; relayout(); dirty = true; kick();
        break;
      }
      case 'interaction': interaction.pause(performance.now()); kick(); break;
      case 'hidden': {
        if (hidden === m.hidden) break;
        if (!hidden) visibleShare = budgetShare;
        hidden = m.hidden;
        if (hidden) { stopAnimations(); extra = 0; setDecodeLoan(0); setFileLoan(0); recentBits.clear(); returnKeys.clear(); returnBits.clear(); recentBytes = 0; }
        // hidden: only what is on screen kept, on the GPU and in memory
        budgetShare = hidden ? 0.01 : visibleShare;
        if (hidden) {
          lastWant = ''; post({ type: 'want', list: [], got: filesGot });
          const w = wanted(); keepWithin(w.order.slice(0, 2), w.files.slice(0, 2));
        }
        else { dirty = true; kick(); }
        break;
      }
      case 'probe': probe = !!m.on; break;
      case 'text': {   // the pages with text, and those whose text is built (layers.ts)
        if (m.need) needText = new Set(m.need);
        dirty = true; kick();
        break;
      }
      case 'showView': setView(m); break;
      case 'refresh': {   // pages translated since read (engine.ts liveTranslation): read again, shown as before until then
        let ready = false;
        for (const { i, pic, text, blob } of m.list as { i: number; pic: boolean; text: boolean; blob?: Blob }[]) {
          if (!P[i]) continue;
          if (text && scenes.has(i)) stale.add(i);
          dropRefresh(i);
          nextScene.delete(i);
          for (const map of keptScenes.values()) map.delete(i);
          if (!text && !pic) scenes.delete(i);
          // A translation may replace every derived picture, but it cannot
          // change the original. Keep its warm texture for the next toggle.
          for (const [key, k] of kept) if (key !== 'o') freeKept(k, i);
          if (!pic) continue;   // (its text, read again, replaces the old as it comes)
          P[i].revision = (P[i].revision || 0) + 1;
          P[i].textureCost = undefined;
          for (const p of ports) if (p.job?.i === i) p.job.id = -1;
          for (let k = uploads.length - 1; k >= 0; k--) if (uploads[k].i === i) uploads.splice(k, 1)[0].image.close();
          P[i].busy = false; P[i].fails = 0;
          if (P[i].tex && screenIdx.has(i)) R.set(i, { next: null, text });
          else { drop(i); scenes.delete(i); stale.delete(i); }
          setFile(i, blob || null);
          if (blob && screenIdx.has(i)) ready = true;
          lastWant = '';
        }
        // Dispatch an already available update without spending another
        // refresh waiting to start the decode. Use the usual byte budget
        // and revision checks. The frame still waits for matching text.
        if (ready && !movingNow() && !limited && !hidden) schedule();
        dirty = true; kick();
        break;
      }
      case 'scene': onScene(m); break;
      case 'hover': hover = m.hover; dirty = true; kick(); break;
      case 'textOff': textOff = m.on === 'outline' ? 'outline' : !!m.on; dirty = true; kick(); break;   // (probing)
      case 'smallAs': smallAs = m.as || ''; only = m.only || null; dirty = true; kick(); break;   // (probing)
      case 'wordsAt': if (m.clear) { firstAt.clear(); lastAt.clear(); } post({ type: 'wordsAt', first: [...firstAt], last: [...lastAt] }); break;   // (probing)
      case 'faces': {   // (a 'fill' backend draws from the faces themselves: the page's, as the glyph worker has them)
        // (and the glyph worker told them on its port, before this page's text is asked of it there: told on its own
        // channel, a field asked first was drawn in a face the browser fell back to, kept as that glyph's)
        glyphPort?.postMessage({ faces: m.faces });
        const fonts = ((globalThis as any).fonts || (globalThis as any).document?.fonts) as FontFaceSet | undefined;
        if (fonts) void Promise.all((m.faces as Face[]).map((f) => addFace(fonts, f))).then(() => { dirty = true; kick(); });
        break;
      }
      case 'lose': loseNow(); break;
      case 'stats': statsOn = !!m.on; ST.evicted = []; ST.switched = []; if (!probe) lastSmall.clear(); ST.frames = []; ST.passed = []; ST.at = null; ST.decodes = []; ST.drops = []; ST.formats = {}; kick(); break;
      case 'ports': addPorts(m.ports); tune.waiting = false; tune.t0 = 0; kick(); break;
      case 'dump': post({ type: 'dump', state: { animating: [...playing].filter(([, p]) => p.bytes).map(([i]) => i), putLog, fileLog, decodeLog, sceneLog, unsizedShown, evictLog, textEv, mixed, R: [...R].map(([i, r]) => [i, !!r.next]), keptMB: keptBytes / 2 ** 20, kept: [...kept].map(([k, m]) => `${k}:${[...m.keys()]}`), scenes: [...scenes.keys()].join(','), glyphs: bitmapAt.size, curves: curves.size, storeMB: storeTop * 16 / 2 ** 20, words: shapes.size, unshaped: [...shapes].filter(([, v]) => v === null).map(([k]) => k).slice(0, 20), unshapedN: [...shapes.values()].filter((v) => v === null).length, curvesOnlyN: [...shapes.values()].filter((v) => v && !v.canvas).length, evictions, atlasSide: be?.atlasSize ?? 0, atlasGrows, swaps, pageBudgetMB: pageBudget() / 2 ** 20, avgFile, fileBudgetMB: fileBudget * budgetShare / 2 ** 20, textShareMB: textShare() / 2 ** 20, burstPeak, extra, reused, recentBytes, monoPages, texBudgetMB: texBudget / 2 ** 20, picMB: [...pics.values()].reduce((a, p) => a + (p.tex?.bytes || 0), 0) / 2 ** 20, texSizes: P.map((p, i) => (p.tex ? `${i}:${p.tex.w}x${p.tex.h}` : '')).filter(Boolean).join(' '), missingFrames, staleDrawn, wrongPhase, lacks: [...lacks], smallBy, bitmapKeys: [...bitmapAt.keys()].slice(0, 4), atlasMB: atlasUsed(), glyphWork, flip: flip && { ...flip, left: flip.until - performance.now() }, shows: onScreen(cam.y, shownS).map((q) => [idxOf(q), shows(idxOf(q)), !!P[idxOf(q)].tex, textReady(idxOf(q)), scenes.has(idxOf(q))]), picKey, viewKey, here: S ? rowAt(S, cam.y) : cam.s, texP: P.map((p, i) => (p.tex ? i : -1)).filter((i) => i >= 0).join(','), need: needText ? needText.size : -1, threads: ports.length, tune: { prev: Math.round(tune.prev * 1000), done: tune.done }, cam: { ...cam }, vel, latency, fileLat, texBytes, fileBytes, budgetShare, limited, uploads: uploads.length, jobs: ports.map((p) => p.job && p.job.i),
        indexed: [...residents].filter(i => P[i].tex?.indexed),
        topRows: Object.fromEntries([...residents].map(i => [i, P[i].tex?.topRows ?? 0])),
        tex: P.map((p, i) => (p.tex ? i : -1)).filter((i) => i >= 0), sizes: Object.fromEntries(P.flatMap((p, i) => (p.tex ? [[i, [p.tex.w, p.tex.h]]] : []))), blobs: P.map((p, i) => (p.blob ? i : -1)).filter((i) => i >= 0), busy: P.map((p, i) => (p.busy ? i : -1)).filter((i) => i >= 0), want: wanted(), backend: be?.kind, upt: UPT, quads: onScreenNow.map((q) => [idxOf(q), q.w, q.h]) } }); break;
      case 'stop': {
        stopped = true;
        stopAnimations();
        clearTimeout(resumeTimer);
        for (const u of uploads.splice(0)) u.image.close();
        for (let i = 0; i < P.length; i++) drop(i);
        be?.destroy();
        post({ type: 'stopped' });
        break;
      }
    }
  };
}
