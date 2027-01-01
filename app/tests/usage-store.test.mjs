// usage-store.test.mjs — when the pages left are asked for (only while a translation runs or they
// are on the page), and when the line under a page shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ASK_MS, LINGER_MS, createUsageStore } from '../../src/lib/usage-store.ts';

const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function make(t, { current = [] } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const w = { asked: 0, left: 50, fail: false, emit: () => {}, listening: false };
  const store = createUsageStore({
    ask: async () => { w.asked++; if (w.fail) throw new Error('down'); return { left: w.left, windows: [] }; },
    jobs: { current: async () => current, subscribe: (fn) => { w.emit = fn; w.listening = true; return () => { w.listening = false; }; } },
    now: () => Date.now(),
  });
  const pass = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  return { w, store, pass };
}

test('nothing is asked until a translation runs; then as it starts, now and then, and at its end', async (t) => {
  const { w, store, pass } = make(t);
  const off = store.subscribe(() => {});
  await pass(ASK_MS * 3);
  w.emit({ gid: 1, kind: 'download', status: 'progress' });
  w.emit({ gid: 1, kind: 'translate' });
  await settle();
  assert.equal(w.asked, 0);
  w.emit({ gid: 1, kind: 'translate', status: 'started' });
  w.emit({ gid: 1, kind: 'translate', status: 'progress', labelKey: 'prog.uploading' });
  await settle();
  assert.deepEqual([w.asked, store.get().translating, store.get().usage.left], [1, true, 50]);
  w.left = 45;
  w.emit({ gid: 1, kind: 'translate', status: 'progress', labelKey: 'prog.reading' });
  w.emit({ gid: 1, kind: 'translate', status: 'progress', labelKey: 'prog.reading' });
  await settle();
  assert.deepEqual([w.asked, store.get().usage.left], [2, 45], 'asked again once its pages are set aside');
  await pass(ASK_MS);
  assert.equal(w.asked, 3);
  w.left = 40;
  w.emit({ gid: 2, kind: 'translate', status: 'progress' });
  w.emit({ gid: 1, kind: 'translate', status: 'done' });
  await pass(1000);
  assert.deepEqual([w.asked, store.get().usage.left, store.get().translating], [4, 40, true], 'another still runs');
  w.emit({ gid: 2, kind: 'translate', status: 'error' });
  await pass(1000);
  assert.deepEqual([w.asked, store.get().translating], [5, true], 'the count it left is seen a while');
  await pass(LINGER_MS);
  assert.equal(store.get().translating, false);
  await pass(ASK_MS * 4);
  assert.equal(w.asked, 5);
  off();
  assert.equal(w.listening, false);
});

test('a translation begun before the page is found; one that stopped long ago without an end is not', async (t) => {
  const old = make(t, { current: [{ gid: 1, kind: 'translate', status: 'progress', at: 1_000_000 - 10 * 60_000 }] });
  old.store.subscribe(() => {});
  await settle();
  assert.equal(old.store.get().translating, false);
  t.mock.timers.reset();
  const live = make(t, { current: [{ gid: 1, kind: 'translate', status: 'progress', at: 999_000 }] });
  live.store.subscribe(() => {});
  await settle();
  assert.equal(live.store.get().translating, true);
});

test('while shown it is kept fresh, and a server away for once takes nothing off the page', async (t) => {
  const { w, store, pass } = make(t);
  store.subscribe(() => {});
  const stop = store.watch();
  await settle();
  assert.equal(w.asked, 1);
  w.fail = true;
  await pass(ASK_MS);
  assert.deepEqual([w.asked, store.get().usage.left], [2, 50]);
  stop();
  await pass(ASK_MS * 3);
  assert.equal(w.asked, 3, 'one more at most, then none');
});
