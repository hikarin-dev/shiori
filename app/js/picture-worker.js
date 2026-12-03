// picture-worker.js — draws a picture put back from pieces and encodes it without loss, off the page's main thread
// (picture.js). Each request: the decoded picture and its moves in, the encoded bytes out. Nothing is kept.
import { LOSSLESS } from './image-util.js';

self.onmessage = async ({ data: { id, bitmap, moves } }) => {
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const g = canvas.getContext('2d');
    g.drawImage(bitmap, 0, 0);
    // Each piece replaces what is under it (cleared first: a translucent piece is not blended over it).
    for (const [x, y, width, height, toX, toY] of moves) {
      g.clearRect(toX, toY, width, height);
      g.drawImage(bitmap, x, y, width, height, toX, toY, width, height);
    }
    const bytes = await (await canvas.convertToBlob(LOSSLESS)).arrayBuffer();
    self.postMessage({ id, bytes }, [bytes]);
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) });
  } finally {
    bitmap.close();
  }
};
