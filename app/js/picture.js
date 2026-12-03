// picture.js — a picture put back from pieces, for a built-in source whose pages are served scrambled
// (sources/README.md: the `picture` a module is handed). Decoded as served; the rectangles its module names drawn
// where they belong, over the picture as served; encoded without loss (image-util.js LOSSLESS) at the picture's own
// size. The drawing and the encoding run in a worker (picture-worker.js): a canvas encode on a page's main thread
// waits for the page's idle time, up to a second a picture on a busy one.
import { LOSSLESS } from './image-util.js';

let worker = null, asked = 0;
const waiting = new Map();   // request id → { resolve, reject }

function workerOf() {
  if (worker) return worker;
  worker = new Worker(new URL('./picture-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data: { id, bytes, error } }) => {
    const settle = waiting.get(id);
    waiting.delete(id);
    if (error) settle?.reject(new Error(error));
    else settle?.resolve(bytes);
  };
  worker.onerror = (e) => {
    for (const settle of waiting.values()) settle.reject(new Error(e.message || 'the picture could not be drawn'));
    waiting.clear();
    worker = null;
  };
  return worker;
}

// `served` ({ bytes, type }: a picture as the gate gives it) put back: `arrange(width, height)` names the moves, each
// [x, y, width, height, toX, toY], that rectangle of the served picture drawn in place of what is at (toX, toY).
// Resolves { bytes, type }.
export async function rearrange({ bytes, type }, arrange) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type }));
  let moves;
  try { moves = arrange(bitmap.width, bitmap.height); } catch (e) { bitmap.close(); throw e; }
  const id = ++asked;
  const drawn = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
  workerOf().postMessage({ id, bitmap, moves }, [bitmap]);
  return { bytes: await drawn, type: LOSSLESS.type };
}
