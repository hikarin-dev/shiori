// picture.browser.mjs — the picture helper the engine hands a built-in source (app/js/picture.js), in Chrome: a
// picture whose pieces were moved, put back by the moves a module names, comes out a lossless WebP of the picture's
// own size, pixel for pixel what the moves make of it (odd sizes, pieces read from where others are drawn, edges
// never moved), with no encode on the page's main thread; a failing picture or arrangement fails; and the time one
// page-sized picture takes.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage } from './harness.mjs';

let server, origin, browser, page;
before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  page = await openPage(browser, origin);
  // A page of the built site's origin with no policy of its own, for the module to load into.
  await page.goto(`${origin}/app/js/picture.js`, { waitUntil: 'networkidle0' });
  page.problems.length = 0;
});
after(async () => { await browser?.close(); server?.close(); });

// In the page: a made-up opaque picture of `width` × `height` (noise over a gradient) as PNG, `moves` done by the
// helper; resolves what came out and whether its pixels are the moves done by hand on the picture's own pixels.
const putBack = (width, height, moves) => page.evaluate(async (width, height, moves) => {
  const { rearrange } = await import('/app/js/picture.js');
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d');
  const made = g.createImageData(width, height);
  for (let i = 0, seed = 7; i < made.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    made.data.set([(i / 4 % width) & 255, (i / 4 / width) & 255, seed >>> 24, 255], i);
  }
  g.putImageData(made, 0, 0);
  const bytes = await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
  const want = new Uint8ClampedArray(made.data);
  for (const [x, y, w, h, toX, toY] of moves) {
    for (let row = 0; row < h; row++) want.set(made.data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), ((toY + row) * width + toX) * 4);
  }
  let mainThreadEncodes = 0;
  const encode = OffscreenCanvas.prototype.convertToBlob;
  OffscreenCanvas.prototype.convertToBlob = function (...args) { mainThreadEncodes++; return encode.apply(this, args); };
  let asked = null;
  const started = performance.now();
  try {
    const out = await rearrange({ bytes, type: 'image/png' }, (w, h) => { asked = [w, h]; return moves; });
    const ms = Math.round(performance.now() - started);
    // The file's chunks: lossless is a VP8L chunk, lossy a 'VP8 ' one.
    const view = new DataView(out.bytes), chunks = [];
    for (let at = 12; at + 8 <= out.bytes.byteLength; at += 8 + view.getUint32(at + 4, true) + (view.getUint32(at + 4, true) & 1)) {
      chunks.push(String.fromCharCode(...new Uint8Array(out.bytes, at, 4)));
    }
    const bitmap = await createImageBitmap(new Blob([out.bytes], { type: out.type }));
    const back = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    back.drawImage(bitmap, 0, 0);
    const got = back.getImageData(0, 0, bitmap.width, bitmap.height).data;
    return { type: out.type, riff: String.fromCharCode(...new Uint8Array(out.bytes, 0, 4), ...new Uint8Array(out.bytes, 8, 4)), chunks, asked, size: [bitmap.width, bitmap.height],
      same: got.length === want.length && got.every((v, i) => v === want[i]), mainThreadEncodes, ms, kb: Math.round(out.bytes.byteLength / 1024) };
  } finally { OffscreenCanvas.prototype.convertToBlob = encode; }
}, width, height, moves);

test('pieces put back by the moves named: a lossless WebP of the picture\'s size, every pixel as the moves make it, encoded off the main thread', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  // Two pieces swapped, one read from where another is drawn, one at the picture's bottom-right edge; the rest stays.
  const moves = [[0, 0, 40, 64, 120, 0], [120, 0, 40, 64, 0, 0], [40, 64, 80, 64, 0, 64], [300, 500, 33, 17, 0, 300]];
  const out = await putBack(333, 517, moves);
  assert.deepEqual(out.asked, [333, 517], 'the module is told the picture\'s size');
  assert.equal(out.type, 'image/webp');
  assert.equal(out.riff, 'RIFFWEBP');
  assert.ok(out.chunks.includes('VP8L') && !out.chunks.includes('VP8 '), `a lossless WebP (its chunks: ${out.chunks})`);
  assert.deepEqual(out.size, [333, 517]);
  assert.ok(out.same, 'pixel for pixel');
  assert.equal(out.mainThreadEncodes, 0, 'encoded in the worker, not on the page\'s main thread');
  assert.deepEqual(page.problems, []);
});

test('no moves: the picture itself, without loss', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const out = await putBack(31, 7, []);
  assert.ok(out.same);
  assert.deepEqual(out.size, [31, 7]);
});

test('a picture that can\'t be decoded, or an arrangement that fails, fails the call; the next one still works', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const failures = await page.evaluate(async () => {
    const { rearrange } = await import('/app/js/picture.js');
    const blank = new OffscreenCanvas(8, 8);
    blank.getContext('2d');
    const png = await (await blank.convertToBlob({ type: 'image/png' })).arrayBuffer();
    const why = (p) => p.then(() => 'resolved', (e) => e.constructor.name);
    return [
      await why(rearrange({ bytes: new TextEncoder().encode('<html>not a picture</html>').buffer, type: 'image/jpeg' }, () => [])),
      await why(rearrange({ bytes: png, type: 'image/png' }, () => { throw new TypeError('odd size'); })),
      await why(rearrange({ bytes: png, type: 'image/png' }, () => [])),
    ];
  });
  assert.equal(failures[0] !== 'resolved', true);
  assert.equal(failures[1], 'TypeError');
  assert.equal(failures[2], 'resolved');
});

test('the time one page-sized picture takes (822 × 1200, the grid of sixteen cells across its diagonal)', async (t) => {
  if (!browser) { t.skip('Chrome not found (set CHROME_PATH)'); return; }
  const moves = [];
  for (let row = 0; row < 4; row++) for (let column = 0; column < 4; column++) moves.push([column * 200, row * 296, 200, 296, row * 200, column * 296]);
  const out = await putBack(822, 1200, moves);
  assert.ok(out.same);
  t.diagnostic(`822 × 1200 put back in ${out.ms} ms, ${out.kb} KB`);
});
