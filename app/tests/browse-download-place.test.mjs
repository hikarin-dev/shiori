// browse-download-place.test.mjs — a download of a built-in source's gallery runs in one place at a time across the
// library's contexts (submit-job.js): a window that ran one itself, the desktop's runner not opening, and the runner
// resuming it as it opens later. Here a context that can fetch for the app's sources (the desktop's runner, as it opens:
// resumeDownloads) finds the job held elsewhere (the Web Lock named after it) and leaves it, replay entry and all; once
// it is let go, it runs it, holding that lock while it runs, so no other context starts it meanwhile.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, postMessage() {} };
globalThis.location ??= new URL('http://localhost:5500/runner.html');
// This context fetches for the built-in sources; every request is kept, and held until let go.
const asked = [];
let letGo;
const answered = new Promise((resolve) => { letGo = resolve; });
globalThis.shioriDesktop = {
  sourceFetch: async (id, { url }) => {
    asked.push(url);
    await answered;
    return { status: 404, url, headers: {}, body: new ArrayBuffer(0) };
  },
};

const api = await import('../js/api.js');
const platform = await import('../js/platform.js');
const { resumeDownloads } = await import('../js/submit-job.js');
const { SOURCES } = await import('../js/sources/registry.js');

const OWN = SOURCES[0].id;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what) {
  for (let i = 0; i < 400; i++) { if (await fn()) return; await sleep(10); }
  assert.fail(`timed out waiting for ${what}`);
}
const pending = async (key) => (await platform.jobsPending.all()).some((e) => e.key === key);
const free = (name) => navigator.locks.request(name, { ifAvailable: true }, (lock) => !!lock);

test('a download held in another context is left there; let go, it runs here, and here only', async () => {
  const gid = await api.galleries.resolveSource('https://example.com/work/1', OWN);
  await api.galleries.create(gid, { source: OWN, sourceId: 'https://example.com/work/1', numPages: 2 });
  const key = `${gid}:download`, lock = `shiori-job:${key}`;
  await platform.jobsPending.add({ key, kind: 'download', payload: { galleryId: gid, source: OWN } });

  // Another context runs it: it holds the job's lock.
  let elsewhereEnds;
  const ended = new Promise((resolve) => { elsewhereEnds = resolve; });
  let held;
  const holding = new Promise((resolve) => { held = resolve; });
  const elsewhere = navigator.locks.request(lock, () => { held(); return ended; });
  await holding;
  await resumeDownloads();
  await sleep(100);
  assert.deepEqual(asked, [], 'nothing asked of the source here');
  assert.ok(await pending(key), 'its replay entry left for the context running it');

  // That context goes (its job unfinished): the next resume here runs it, holding the lock meanwhile.
  elsewhereEnds();
  await elsewhere;
  await resumeDownloads();
  await until(() => asked.length === 1, 'the job running here');
  assert.equal(await free(lock), false, 'no other context may start it while it runs here');
  await resumeDownloads();
  await sleep(50);
  assert.equal(asked.length, 1, 'not started twice');
  letGo();
  await until(async () => !(await pending(key)), 'the job ended');
  assert.equal(await free(lock), true, 'let go as it ends');
});
