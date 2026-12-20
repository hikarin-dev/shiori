import test from 'node:test';
import assert from 'node:assert/strict';
import { greyPlane } from '../../src/reader-x/luma.ts';
import { budget, burstBytes, defaultThreads, GPU_KEY, RAM_KEY } from '../../src/reader-x/budget.ts';

test('one-channel pages require neutral chroma throughout and retain every luma sample', () => {
  const bytes = new Uint8Array(256 * 1.5).fill(128);
  for (let k = 0; k < 256; k++) bytes[k] = k;
  const plane = greyPlane(bytes.slice(), 256);
  assert.equal(plane.length, 256);
  for (let k = 0; k < 256; k++) assert.equal(plane[k], Math.max(0, Math.min(255, Math.round((k - 16) * 255 / 219))));
  for (const i of [256, 317, 320, 383]) {
    const colour = bytes.slice();
    colour[i] = 129;
    assert.equal(greyPlane(colour, 256), null);
    assert.deepEqual(colour.subarray(0, 256), bytes.subarray(0, 256));
  }
  assert.equal(greyPlane(new Uint8Array([16, 17, 234, 235, 128, 127]), 4), null);
  assert.equal(greyPlane(bytes.subarray(0, 380), 256), null);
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
    assert.equal(b.maxThreads, Math.max(threads, Math.min(12, (cores || 4) - 1)));
  }
  configure(16, undefined);
  assert.equal(burstBytes(), 0);
  configure(16, 4);
  assert.equal(burstBytes(), 0);
  configure(16, 8);
  settings.set('shiori:' + GPU_KEY, '128');
  assert.equal(burstBytes(), 0, 'explicit GPU budgets never grow');
  configure(4, 4);
  settings.set('shiori:' + GPU_KEY, '256');
  settings.set('shiori:' + RAM_KEY, '1024');
  assert.deepEqual(budget(10), {
    threads: 4, adapt: false, maxThreads: 4,
    textureBytes: 256 * 2 ** 20, fileBytes: 64 * 2 ** 20,
  }, 'a manual thread count is capped and an out-of-range file budget falls back to automatic');
});
