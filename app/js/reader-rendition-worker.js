// reader-rendition-worker.js — decodes a page at the size it is shown, off the page's thread
// (reader-renditions.js). The page's thread decodes about 50 full pages a second whatever is asked of it;
// a few of these workers decode several times that. In memory only: one blob in, one bitmap out.
//
// Asked for a page at w × h device pixels (whole pixels: the size the browser paints its box at), it
// answers with the page scaled to exactly that, and the page's own size. A page that isn't larger than
// that both ways comes back as its size alone: it is shown as it is. Where the page's size is known (nw,
// nh: read from its header), it is decoded and scaled in one step, which is about twice as fast as
// decoding it whole first.

import { pageAnimation } from './page-animation.js';

const RESIZE = { resizeQuality: 'high' };

self.onmessage = async ({ data: { id, blob, w, h, nw: knownW, nh: knownH } }) => {
  let full = null;
  try {
    if (await pageAnimation(blob)) {
      self.postMessage({ id, animated: true });
      return;
    }
    if (knownW > w && knownH > h) {
      const out = await createImageBitmap(blob, { ...RESIZE, resizeWidth: w, resizeHeight: h });
      if (out.width === w && out.height === h) { self.postMessage({ id, nw: knownW, nh: knownH, bitmap: out }, [out]); return; }
      out.close();
    }
    full = await createImageBitmap(blob);
    const nw = full.width, nh = full.height;
    if (!(w < nw && h < nh)) { full.close(); self.postMessage({ id, nw, nh }); return; }
    let out = await createImageBitmap(full, { ...RESIZE, resizeWidth: w, resizeHeight: h });
    if (out.width !== w || out.height !== h) {   // a browser that ignores resizing: drawn instead
      out.close();
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(full, 0, 0, w, h);
      out = canvas.transferToImageBitmap();
    }
    full.close();
    self.postMessage({ id, nw, nh, bitmap: out }, [out]);
  } catch (err) {
    full?.close();
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
