import test from 'node:test';
import assert from 'node:assert/strict';
import { budget, defaultThreads, GPU_KEY, RAM_KEY } from '../../src/reader-x/budget.ts';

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
    assert.equal(b.maxThreads, Math.max(threads, (cores || 4) - 1));
  }
  configure(4, 4);
  settings.set('shiori:' + GPU_KEY, '256');
  settings.set('shiori:' + RAM_KEY, '1024');
  assert.deepEqual(budget(10), {
    threads: 4, adapt: false, maxThreads: 4,
    textureBytes: 256 * 2 ** 20, fileBytes: 64 * 2 ** 20,
  }, 'a manual thread count is capped and an out-of-range file budget falls back to automatic');
});
