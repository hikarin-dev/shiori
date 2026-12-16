// reader-x/text-worker.ts — the pages' text layers, as the browser painted them (ElementImages of the text canvas's
// drawable children, HTML-in-canvas: layers.ts), each drawn into a picture here and handed to the render worker (its
// port), which uploads it as it uploads a page. Drawing an ElementImage rasterizes it on the thread that draws it,
// some 30 ms for a page of translated text and up to 80: on the render thread that held its frames back (a
// translation shown as text moved at some 15 frames a second, unevenly); here it holds nothing back. A layer's
// picture is drawn only by the canvas it is a child of, so the text canvas is this worker's (engine.ts); each is
// drawn at its top left and taken at once (transferToImageBitmap, which leaves it clear: nothing is ever shown).
const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null };
type Ctx = OffscreenCanvasRenderingContext2D & { drawElementImage(im: unknown, x: number, y: number, w: number, h: number): void };
let out: MessagePort | null = null, canvas: OffscreenCanvas | null = null, ctx: Ctx | null = null;

// Taken faster than drawn (a page a frame, against 30-80 ms to draw one), the captures wait here, the newest of each
// page only, and those of a view left let go as one of the next comes: never drawn behind a backlog of what no
// longer shows (a thousand captures behind, a switched view's text came seconds late).
type Cap = { i: number; im: { close?(): void }; w: number; h: number; key: string; cap: number; d: number; same?: boolean };
const waiting = new Map<number, Cap>();
let key = '', draining = false;

function drawOne() {
  draining = false;
  let m: Cap | null = null;
  for (const c of waiting.values()) if (!m || c.d < m.d) m = c;   // (the page nearest the one read first: those on screen)
  if (!m) return;
  waiting.delete(m.i);
  let bmp: ImageBitmap | null = null, ms: number[] = [];
  try {
    // (grown to the largest asked, never shrunk: the picture is its top left w × h, taken from the bitmap)
    if (canvas!.width < m.w || canvas!.height < m.h) { canvas!.width = Math.max(canvas!.width, m.w); canvas!.height = Math.max(canvas!.height, m.h); }
    const t0 = performance.now();
    ctx!.drawElementImage(m.im, 0, 0, m.w, m.h);
    const t1 = performance.now();
    bmp = canvas!.transferToImageBitmap();
    ms = [t1 - t0, performance.now() - t1, m.w, m.h];
  } catch { /* (a picture the browser let go of, or no room: none; the page's text is asked again as it is built again) */ }
  m.im.close?.();
  out?.postMessage({ type: 'textBitmap', i: m.i, key: m.key, cap: m.cap, w: m.w, h: m.h, same: m.same, bmp }, bmp ? [bmp] : []);
  (self as unknown as Worker).postMessage({ drawn: m.i, ms });   // (drawing it placed it here for the pointer: engine.ts places it again)
  later();
}
// (the next drawn after the messages come meanwhile: a newer capture of a page waiting takes its place)
function later() { if (!draining && waiting.size) { draining = true; setTimeout(drawOne, 0); } }

scope.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.port) { out = m.port; canvas = m.canvas; ctx = canvas!.getContext('2d') as Ctx; return; }
  const c = m as Cap;
  const view = m.view ?? c.key;
  if (view !== key) { key = view; for (const w of waiting.values()) w.im.close?.(); waiting.clear(); }
  if (m.view) return;
  const old = waiting.get(c.i);
  if (old) { old.im.close?.(); c.same = c.same && old.same; }   // (a change waiting is still a change)
  waiting.set(c.i, c);
  later();
};

export {};   // (a module: its names its own)
