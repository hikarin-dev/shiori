import test from 'node:test';
import assert from 'node:assert/strict';
import { greyPlane, greyRgba, indexedRgba, pairedRgba } from '../../src/reader-x/luma.ts';
import { budget, burstBytes, fileReserveBytes, defaultThreads, GPU_KEY, RAM_KEY, interactionBudget,
  DECODE_BYTES, decodeReserveBytes } from '../../src/reader-x/budget.ts';

test('file space goes to decoding only when another full job can fit', () => {
  const mb = 2 ** 20, large = 4535 * 6307 * 4, regular = 2400 * 3400 * 4;
  const loan = (size, paired, n = 8, room = DECODE_BYTES) => decodeReserveBytes(size, paired, n, room, 32 * mb);
  assert.equal(loan(large, false), 64 * mb);
  assert.equal(loan(96 * mb, false), 32 * mb);
  assert.equal(loan(96 * mb + 1, true), 64 * mb);
  assert.equal(loan(112 * mb, true), 64 * mb);
  assert.equal(loan(112 * mb + 1, true), 0);
  assert.equal(loan(regular, true), 32 * mb);
  assert.equal(loan(regular, false), 0);
  assert.equal(loan(regular, true, 5), 0);
  assert.equal(loan(large, true, 1), 0);
  assert.equal(loan(large, false, 8, DECODE_BYTES - 8 * mb), 0);
  assert.equal(loan(113 * mb, false), 0);
  assert.equal(loan(2 * mb, true), 0);
  assert.equal(decodeReserveBytes(large, false, 8, DECODE_BYTES, 0), 0);
});

test('display-range grey packing checks every pixel without changing colour or alpha on rejection', () => {
  const n = 8193, data = new Uint8Array(4 * n + 8).subarray(4, -4);
  const expected = Uint8Array.from({ length: n }, (_, i) => i % 256);
  expected.forEach((v, i) => data.set([v, v, v, 255], 4 * i));
  const plane = greyRgba(data);
  assert.deepEqual(plane, expected);
  assert.equal(plane.buffer.byteLength, n);
  for (const i of [0, 4092, 4093, n - 1]) for (const channel of [0, 1, 2, 3]) {
    const copy = data.slice();
    copy[i * 4 + channel] ^= 1;
    const original = copy.slice();
    assert.equal(greyRgba(copy), null);
    assert.deepEqual(copy, original);
  }
  assert.equal(greyRgba(data.subarray(1)), null);
  assert.equal(greyRgba(data.subarray(0, -1)), null);
});

test('a two-channel fit preserves the resized green and rejects any differing blue or alpha', () => {
  const n = 8193, data = new Uint8Array(n * 4 + 2).subarray(1, -1);
  for (let i = 0; i < n; i++) data.set([i, i - 1, i, 255], 4 * i);
  const pairs = pairedRgba(data);
  assert.equal(pairs.buffer.byteLength, 2 * n);
  for (let i = 0; i < n; i++) {
    assert.equal(pairs[i * 2], data[i * 4]);
    assert.equal(pairs[i * 2 + 1], data[i * 4 + 1]);
  }
  for (const i of [0, 4092, 4093, n - 1]) for (const channel of [0, 2, 3]) {
    const invalid = data.slice();
    invalid[i * 4 + channel] ^= 1;
    const original = invalid.slice();
    assert.equal(pairedRgba(invalid), null);
    assert.deepEqual(invalid, original);
  }
  assert.equal(pairedRgba(data.subarray(1)), null);
});

test('read ahead retreats on sustained pressure and waits for the interaction to settle', () => {
  const b = interactionBudget();
  assert.deepEqual(b.frame(1, false, 90, 0), { limited: false, canGrow: true });
  assert.deepEqual(b.frame(30, true, 29, 0), { limited: false, canGrow: false });
  assert.equal(b.frame(38, true, 8, 0).canGrow, true);
  for (const t of [60, 80]) assert.equal(b.frame(t, true, 20, 19).limited, false);
  assert.equal(b.frame(100, true, 20, 19).limited, true);
  assert.equal(b.frame(340, false, 8, 0).limited, true);
  assert.equal(b.frame(350, true, 8, 0).canGrow, true);
  b.pause(360); b.pause(560);
  assert.equal(b.frame(809, false, 8, 0).limited, true);
  assert.equal(b.frame(810, true, 8, 0).canGrow, true);
});

test('one-channel pages require neutral chroma throughout and retain every luma sample', () => {
  const bytes = new Uint8Array(256 * 1.5).fill(128);
  for (let k = 0; k < 256; k++) bytes[k] = k;
  const plane = greyPlane(bytes.slice(), 16, 16);
  assert.equal(plane.length, 256);
  for (let k = 0; k < 256; k++) assert.equal(plane[k], Math.max(0, Math.min(255, Math.round((k - 16) * 255 / 219))));
  for (const i of [256, 317, 320, 383]) {
    const colour = bytes.slice();
    colour[i] = 129;
    assert.equal(greyPlane(colour, 16, 16), null);
    assert.deepEqual(colour.subarray(0, 256), bytes.subarray(0, 256));
  }
  assert.equal(greyPlane(new Uint8Array([16, 17, 234, 235, 128, 127]), 2, 2), null);
  assert.equal(greyPlane(bytes.subarray(0, 380), 16, 16), null);
});

test('odd I420 dimensions keep the last luma and both chroma edges', () => {
  for (const [w, h] of [[1, 1], [7, 4], [3, 5], [6, 3], [2287, 4], [2287, 5]]) {
    const pixels = w * h, plane = Math.ceil(w / 2) * Math.ceil(h / 2);
    const bytes = new Uint8Array(pixels + 2 * plane).fill(128);
    for (let i = 0; i < pixels; i++) bytes[i] = 16 + i % 220;
    const expanded = bytes.slice(0, pixels).map(y => Math.round((y - 16) * 255 / 219));
    assert.deepEqual(greyPlane(bytes.slice(), w, h), expanded);
    assert.equal(greyPlane(bytes.slice(0, -1), w, h), null);
    for (const k of [pixels, pixels + plane - 1, pixels + plane, bytes.length - 1]) {
      const coloured = bytes.slice();
      coloured[k] = 127;
      const original = coloured.slice();
      assert.equal(greyPlane(coloured, w, h), null);
      assert.deepEqual(coloured, original);
    }
  }
});

test('an indexed strip page retains every sRGB value and rejects any palette conflict or transparency', () => {
  const w = 1096, pixels = w * 8;
  const rgba = new Uint8Array(pixels * 4);
  for (let k = 0; k < pixels; k++) {
    const r = k & 255;
    rgba.set([r, r ^ 1, r ^ 127, 255], 4 * k);
  }
  const packed = indexedRgba(rgba, w);
  assert.equal(packed.buffer.byteLength, pixels + w, 'release the large RGBA buffer');
  const decoded = new Uint8Array(rgba.length);
  for (let k = 0; k < pixels; k++) {
    const offset = pixels + 4 * packed[k];
    decoded.set(packed.subarray(offset, offset + 4), k * 4);
  }
  assert.deepEqual(decoded, rgba);
  for (const k of [0, 1, 2, 3, 5111, 7701, rgba.length - 2, rgba.length - 1]) {
    const copy = rgba.slice();
    copy[k] ^= 1;
    const original = copy.slice();
    assert.equal(indexedRgba(copy, w), null);
    assert.deepEqual(copy, original, 'colour or alpha preserved for the normal upload');
  }
  assert.equal(indexedRgba(rgba.subarray(0, -1), w), null);
  assert.equal(indexedRgba(rgba, w / 2), null);
});

test('packed luma conversion is exact for every byte pair at a nonzero offset', () => {
  const pixels = 65536 * 2;
  const buf = new Uint8Array(8 + pixels * 1.5).fill(128);
  const input = buf.subarray(4, -4);
  for (let k = 0; k < 65536; k++) { input[k * 2] = k & 255; input[k * 2 + 1] = k >>> 8; }
  const expected = input.slice(0, pixels).map(y => Math.max(0, Math.min(255, Math.round((y - 16) * 255 / 219))));
  assert.deepEqual(greyPlane(input, 512, 256), expected);
  assert.ok(buf.subarray(0, 4).every(b => b === 128));
  assert.ok(buf.subarray(4 + pixels).every(b => b === 128));
});

// These are the inputs a browser reports. Throughput and process memory still
// have to be measured on hardware, separately from these cache limits.
test('automatic reader budgets on small, minimum and recommended configurations', () => {
  const settings = new Map();
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: key => settings.get(key) ?? null }, configurable: true });
  const configure = (cores, memory) => {
    Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: cores, deviceMemory: memory }, configurable: true });
  };
  for (const [cores, gb, threads, gpu, files] of [
    [1, 2, 1, 24, 32],
    [4, 4, 2, 48, 64],
    [4, 8, 2, 96, 128],
    [8, 16, 4, 96, 128],
    [32, 8, 8, 96, 128],
    [undefined, undefined, 2, 96, 128],
  ]) {
    configure(cores, gb);
    const b = budget();
    assert.deepEqual([b.threads, b.textureBytes / 2 ** 20, b.fileBytes / 2 ** 20], [threads, gpu, files]);
    assert.equal(defaultThreads(), threads);
    assert.equal(b.adapt, true);
    assert.equal(burstBytes() / 2 ** 20, cores >= 8 && gb >= 8 ? 32 : 0);
    assert.equal(fileReserveBytes(), burstBytes());
    assert.equal(b.maxThreads, Math.max(threads, Math.min(12, (cores || 4) - 1)));
  }
  configure(16, undefined);
  assert.equal(burstBytes(), 0);
  configure(16, 4);
  assert.equal(burstBytes(), 0);
  configure(16, 8);
  settings.set('shiori:' + RAM_KEY, '192');
  assert.equal(fileReserveBytes(), 0, 'manual file budget stays fixed');
  settings.delete('shiori:' + RAM_KEY);
  settings.set('shiori:' + GPU_KEY, '128');
  assert.equal(burstBytes(), 0, 'explicit GPU budgets never grow');
  assert.equal(fileReserveBytes(), 0);
  configure(4, 4);
  settings.set('shiori:' + GPU_KEY, '256');
  settings.set('shiori:' + RAM_KEY, '1024');
  assert.deepEqual(budget(10), {
    threads: 4, adapt: false, maxThreads: 4,
    textureBytes: 256 * 2 ** 20, fileBytes: 64 * 2 ** 20,
  }, 'a manual thread count is capped and an out-of-range file budget falls back to automatic');
});
