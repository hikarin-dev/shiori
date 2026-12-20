// reader-x/decode-worker.ts — one of engine X's decode threads. It takes a page's file from the render worker
// (over the port the main thread joined them with) and answers with the page decoded, as a VideoFrame
// (ImageDecoder) or an ImageBitmap, handed over without a copy; the GPU makes it the size it is shown.
// A JPEG is decoded straight at the smallest of its own scales (1/2, 1/4, 1/8: the decoder's DCT scaling)
// still at least as large as the page is shown, so a 28 MP page shown 1000 px tall decodes a quarter of the
// pixels. A page larger than the GPU takes is made smaller here instead.
import { greyPlane } from './luma';
import { headerSize } from '@lib/page-size.js';

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null };

type Job = { id: number; blob: Blob; tw: number; th: number; maxDim: number; shrink?: boolean; raw?: boolean; planes?: boolean };
// A JPEG still more than this many times its box's area after the DCT's scaling is made its box's size here (below)
const FIT_OVER = 1.5;
type Decoder = { decode(o?: { frameIndex?: number }): Promise<{ image: { displayWidth: number; displayHeight: number; close(): void } }>; close(): void };
// (where the browser has none, or a test asks for createImageBitmap alone: the main thread's `bitmap`)
let ImageDecoderC = (globalThis as unknown as { ImageDecoder?: { new(init: object): Decoder; isTypeSupported(t: string): Promise<boolean> } }).ImageDecoder;

// A file's type from its first bytes (the library keeps files whose own type may be missing or wrong).
function sniff(b: Uint8Array, blob: Blob): string {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'image/avif';
  return blob.type || '';
}
// The JPEG's dimensions, from its frame header (SOF), for its DCT scale.
async function jpegSize(blob: Blob): Promise<{ w: number; h: number } | null> {
  const b = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
  let p = 2;
  while (p + 9 < b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1], len = (b[p + 2] << 8) | b[p + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[p + 5] << 8) | b[p + 6], w: (b[p + 7] << 8) | b[p + 8] };
    p += 2 + len;
  }
  return null;
}

async function decode(j: Job, type: string, header: Uint8Array): Promise<{ image: unknown; w: number; h: number; how: string; ow?: number; oh?: number }> {
  let full: { w: number; h: number } | null = null;
  // A page of a kind decoded whole (WebP, PNG, AVIF: no DCT scaling) and well over its box: decoded straight to the
  // box's size here ('high', as the reader's own copies at screen size are made), so it is held, sent and put on the
  // GPU at that size and not at its own (32 MB an 8 MP page).
  // (its own size from its header: a view's picture (a translation's) may be another size than its page's original)
  const own = type !== 'image/jpeg' ? headerSize(header) as { w: number; h: number } | null | undefined : null;
  // An opaque WebP can stay in the decoder's native planes until the GPU
  // samples it. Avoid an intermediate resized bitmap and an RGBA readback.
  if (j.planes && ImageDecoderC && type === 'image/webp' &&
      header[12] === 0x56 && header[13] === 0x50 && header[14] === 0x38 && header[15] === 0x20 &&
      own && own.w * own.h >= 2000000 && own.w * own.h <= 12000000 &&
      Math.max(own.w, own.h) <= j.maxDim) {
    try {
      const bytes = await j.blob.arrayBuffer();
      const dec = new ImageDecoderC({ data: bytes, transfer: [bytes], type });
      try {
        const { image } = await dec.decode({ frameIndex: 0 });
        if ((image as VideoFrame).format === 'I420') {
          return { image, w: image.displayWidth, h: image.displayHeight, how: 'native', ow: own.w, oh: own.h };
        }
        image.close();
      } finally { dec.close(); }
    } catch { /* fall through to the bitmap decoder */ }
  }
  if (own && j.tw > 0 && j.th > 0 && own.w * own.h > 2.25 * j.tw * j.th && j.tw <= j.maxDim && j.th <= j.maxDim) {
    const image = await createImageBitmap(j.blob, { resizeWidth: j.tw, resizeHeight: j.th, resizeQuality: 'high' });
    return { image, w: j.tw, h: j.th, how: 'cib-fit', ow: own.w, oh: own.h };
  }
  if (ImageDecoderC && type && await ImageDecoderC.isTypeSupported(type).catch(() => false)) {
    let desired: object = {};
    if (type === 'image/jpeg' && j.th > 0) {
      const s = full = await jpegSize(j.blob);
      if (s) {
        let k = 1;
        while (k < 8 && Math.ceil(s.h / (k * 2)) >= j.th && Math.ceil(s.w / (k * 2)) >= j.tw) k *= 2;
        if (k > 1) desired = { desiredWidth: Math.ceil(s.w / k), desiredHeight: Math.ceil(s.h / k) };
      }
    }
    const dec = new ImageDecoderC({ data: j.blob.stream(), type, ...desired });
    try {
      const { image } = await dec.decode({ frameIndex: 0 });
      const iw = image.displayWidth, ih = image.displayHeight;
      // Well over its box after the DCT's scaling, in the strip: made its box's size here ('high', as the rest): handed
      // to the GPU at its own size, Chrome holds a copy of the page so large on its way there (in the GPU process, a few
      // dozen while the pages move: some 650 MB of 2.3 MP pages in the strip, measured), and the GPU's own pass between.
      // (not in the page modes: 'high' is a soft cubic, and a page shown at fit, made its size here, was 0.93-0.96 as
      // sharp as the current engine's; made its size by the GPU's Lanczos-3 it is 1.12-1.21, without moire on the dot
      // screens, and the page modes' memory moving stays as it was (x-bench mj8/mj28 single and double at 45k, 2026-12-17);
      // in the strip the GPU's footprint went from 416-505 MB to 840-906)
      if (j.shrink && j.tw > 0 && j.th > 0 && iw * ih > FIT_OVER * j.tw * j.th && j.tw <= j.maxDim && j.th <= j.maxDim) {
        const small = await createImageBitmap(image as unknown as ImageBitmapSource, { resizeWidth: j.tw, resizeHeight: j.th, resizeQuality: 'high' });
        image.close();
        return { image: small, w: j.tw, h: j.th, how: 'id-fit', ow: full?.w ?? iw, oh: full?.h ?? ih };
      }
      if (iw <= j.maxDim && ih <= j.maxDim) return { image, w: iw, h: ih, how: 'id', ow: full?.w ?? iw, oh: full?.h ?? ih };
      image.close();
    } finally { dec.close(); }
  }
  // createImageBitmap: where ImageDecoder can't, and for a page larger than the GPU takes (made smaller here)
  const probe = await createImageBitmap(j.blob);
  if (probe.width <= j.maxDim && probe.height <= j.maxDim) return { image: probe, w: probe.width, h: probe.height, how: 'cib', ow: probe.width, oh: probe.height };
  const k = j.maxDim / Math.max(probe.width, probe.height);
  const rw = Math.floor(probe.width * k), rh = Math.floor(probe.height * k);
  const small = await createImageBitmap(probe, { resizeWidth: rw, resizeHeight: rh, resizeQuality: 'high' });
  const ow = probe.width, oh = probe.height;
  probe.close();
  return { image: small, w: rw, h: rh, how: 'cib-small', ow, oh };
}

// The page's pixels, RGBA in sRGB, for a GPU that takes them as bytes (WebGPU: render-thread.ts). Handed over as an
// image, WebGPU's copy of it (copyExternalImageToTexture) goes through the browser's own cache of decoded pictures: every
// page turned to stayed in it, some 7 MB a page, its uploads kept in the GPU process (desk path, single page turned to
// the end: the renderer's cc 1.27 GB, the GPU process 765-779 MB against 567-570 by bytes, 2026-12-19). Converted
// here, off the render thread (5-6 ms a 1136x1600 page); null where it can't be (the image goes as it is)
async function rgba(image: VideoFrame | ImageBitmap, w: number, h: number): Promise<Uint8Array | null> {
  if (typeof VideoFrame === 'undefined') return null;
  let vf: VideoFrame | null = null;
  try {
    vf = image instanceof VideoFrame ? image : new VideoFrame(image, { timestamp: 0 });
    if (vf.visibleRect?.width !== w || vf.visibleRect?.height !== h) return null;
    const data = new Uint8Array(w * h * 4);
    await vf.copyTo(data, { format: 'RGBA', colorSpace: 'srgb' } as VideoFrameCopyToOptions);
    image.close();
    return data;
  } catch { return null; } finally { if (vf && vf !== image) vf.close(); }
}

async function monochrome(frame: VideoFrame) {
  const { displayWidth: w, displayHeight: h, colorSpace: c } = frame;
  if (w % 2 || h % 2 || frame.visibleRect?.width !== w || frame.visibleRect?.height !== h ||
      c.fullRange !== false || c.matrix !== 'smpte170m' || c.primaries !== 'bt709' || c.transfer !== 'iec61966-2-1') return null;
  try {
    const data = new Uint8Array(frame.allocationSize());
    const layout = await frame.copyTo(data);
    if (layout.length !== 3 || layout[0].offset || layout[0].stride !== w ||
        layout[1].offset !== w * h || layout[2].offset !== w * h * 1.25 ||
        layout[1].stride !== w / 2 || layout[2].stride !== w / 2) return null;
    return greyPlane(data, w * h);
  } catch { return null; }
}

let port: MessagePort | null = null;
scope.onmessage = (e: MessageEvent) => {
  if (!e.data?.port) return;
  port = e.data.port as MessagePort;
  if (e.data.bitmap) ImageDecoderC = undefined;
  port.onmessage = async (m: MessageEvent) => {
    const j = m.data as Job;
    const t0 = performance.now();
    try {
      const header = new Uint8Array(await j.blob.slice(0, 4096).arrayBuffer());
      const type = sniff(header, j.blob), r = await decode(j, type, header);
      if (r.how === 'native') {
        const frame = r.image as VideoFrame;
        const mono = await monochrome(frame);
        if (mono) {
          frame.close();
          port!.postMessage({ id: j.id, ok: true, mono, w: r.w, h: r.h, ow: r.ow, oh: r.oh, how: 'mono', type, ms: performance.now() - t0 }, [mono.buffer]);
          return;
        }
      }
      const raw = j.raw && r.how !== 'native' ? await rgba(r.image as VideoFrame | ImageBitmap, r.w, r.h) : null;
      if (raw) port!.postMessage({ id: j.id, ok: true, raw, w: r.w, h: r.h, ow: r.ow, oh: r.oh, how: r.how, type, ms: performance.now() - t0 }, [raw.buffer]);
      else port!.postMessage({ id: j.id, ok: true, image: r.image, w: r.w, h: r.h, ow: r.ow, oh: r.oh, how: r.how, type, ms: performance.now() - t0 }, [r.image as Transferable]);
    } catch (err) {
      port!.postMessage({ id: j.id, ok: false, error: String((err as Error)?.message || err), ms: performance.now() - t0 });
    }
  };
};
