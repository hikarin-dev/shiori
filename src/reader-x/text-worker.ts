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

scope.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.port) { out = m.port; canvas = m.canvas; ctx = canvas!.getContext('2d') as Ctx; return; }
  const im = m.im as { close?(): void };
  let bmp: ImageBitmap | null = null;
  try {
    // (grown to the largest asked, never shrunk: the picture is its top left w × h, taken from the bitmap)
    if (canvas!.width < m.w || canvas!.height < m.h) { canvas!.width = Math.max(canvas!.width, m.w); canvas!.height = Math.max(canvas!.height, m.h); }
    ctx!.drawElementImage(im, 0, 0, m.w, m.h);
    bmp = canvas!.transferToImageBitmap();
  } catch { /* (a picture the browser let go of, or no room: none; the page's text is asked again as it is built again) */ }
  im.close?.();
  out?.postMessage({ type: 'textBitmap', i: m.i, key: m.key, cap: m.cap, w: m.w, h: m.h, bmp }, bmp ? [bmp] : []);
  (self as unknown as Worker).postMessage({ drawn: m.i });   // (drawing it placed it here for the pointer: engine.ts places it again)
};

export {};   // (a module: its names its own)
