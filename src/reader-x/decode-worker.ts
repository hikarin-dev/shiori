// reader-x/decode-worker.ts — one of engine X's decode threads. It takes a page's file from the render worker
// (over the port the main thread joined them with) and answers with the page decoded, as a VideoFrame
// (ImageDecoder) or an ImageBitmap, handed over without a copy; the GPU makes it the size it is shown.
// A JPEG is decoded straight at the smallest of its own scales (1/2, 1/4, 1/8: the decoder's DCT scaling)
// still at least as large as the page is shown, so a 28 MP page shown 1000 px tall decodes a quarter of the
// pixels. A page larger than the GPU takes is made smaller here instead.
const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null };

type Job = { id: number; blob: Blob; tw: number; th: number; maxDim: number; ow?: number; oh?: number };
type Decoder = { decode(o?: { frameIndex?: number }): Promise<{ image: { displayWidth: number; displayHeight: number; close(): void } }>; close(): void };
const ImageDecoderC = (globalThis as unknown as { ImageDecoder?: { new(init: object): Decoder; isTypeSupported(t: string): Promise<boolean> } }).ImageDecoder;

// A file's type from its first bytes (the library keeps files whose own type may be missing or wrong).
async function sniff(blob: Blob): Promise<string> {
  const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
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

async function decode(j: Job): Promise<{ image: unknown; w: number; h: number; how: string; ow?: number; oh?: number }> {
  const type = await sniff(j.blob);
  let full: { w: number; h: number } | null = null;
  // A page of a kind decoded whole (WebP, PNG, AVIF: no DCT scaling) and well over its box: decoded straight to the
  // box's size here ('high', as the reader's own copies at screen size are made), so it is held, sent and put on the
  // GPU at that size and not at its own (32 MB an 8 MP page).
  if (type !== 'image/jpeg' && j.ow && j.oh && j.tw > 0 && j.th > 0 && j.ow * j.oh > 2.25 * j.tw * j.th && j.tw <= j.maxDim && j.th <= j.maxDim) {
    const image = await createImageBitmap(j.blob, { resizeWidth: j.tw, resizeHeight: j.th, resizeQuality: 'high' });
    return { image, w: j.tw, h: j.th, how: 'cib-fit', ow: j.ow, oh: j.oh };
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
      if (image.displayWidth <= j.maxDim && image.displayHeight <= j.maxDim) return { image, w: image.displayWidth, h: image.displayHeight, how: 'id', ow: full?.w ?? image.displayWidth, oh: full?.h ?? image.displayHeight };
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

let port: MessagePort | null = null;
scope.onmessage = (e: MessageEvent) => {
  if (!e.data?.port) return;
  port = e.data.port as MessagePort;
  port.onmessage = async (m: MessageEvent) => {
    const j = m.data as Job;
    const t0 = performance.now();
    try {
      const r = await decode(j);
      port!.postMessage({ id: j.id, ok: true, image: r.image, w: r.w, h: r.h, ow: r.ow, oh: r.oh, how: r.how, type: await sniff(j.blob), ms: performance.now() - t0 }, [r.image as Transferable]);
    } catch (err) {
      port!.postMessage({ id: j.id, ok: false, error: String((err as Error)?.message || err), ms: performance.now() - t0 });
    }
  };
};
