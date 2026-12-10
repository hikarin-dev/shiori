// browse-installed-download.test.mjs — a gallery of a source the desktop app runs installed is downloaded as a built-in
// source's is (services.js CACHE_ALL_PAGES, submit-job.js), on a stand-in for the desktop app's word on its sources: the
// app's own job, run by the installed sources' downloads where the runner page hands them over (runInstalled), never
// forwarded to a helper nor said to be contacting one; the library's series Download starts a job for each chapter
// lacking pages, in the series' order, never a locked one; Stop goes to where it runs; one left waiting is resumed there;
// a series downloaded from Browse goes the app's own way (browse-series.js download).
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const posted = [];
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, postMessage: (m) => posted.push(m.msg) };
globalThis.location ??= new URL('http://localhost:5500/browse');
// The desktop app's word on its installed sources: one, 'inst'.
globalThis.shioriDesktop = { ...(globalThis.shioriDesktop || {}), installed: {
  sources: async () => ({ ok: true, value: [{ id: 'inst', name: 'Installed', lists: ['popular'], search: false, detailsApart: false }] }),
  call: async (source, call) => ({ ok: false, code: 'not-found', message: `no ${call}` }),
} };

const api = await import('../js/api.js');
const platform = await import('../js/platform.js');
const { services } = await import('../js/services.js');
const { runInstalled, resumeDownloads } = await import('../js/submit-job.js');
const { createReading } = await import('../js/browse-read.js');
const { createSeries } = await import('../js/browse-series.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what) {
  for (let i = 0; i < 400; i++) { const v = await fn(); if (v) return v; await sleep(10); }
  assert.fail(`timed out waiting for ${what}`);
}

// The installed sources' downloads, stood in for: each run kept, and held until let go.
const ran = [];
let letGo = () => {};
let held = Promise.resolve();
const hold = () => { held = new Promise((resolve) => { letGo = resolve; }); };
runInstalled({ runs: async (source) => source === 'inst', run: async (payload) => { ran.push(payload); await held; } });
const heard = [];
platform.jobs.subscribe((e) => heard.push(e));

// A gallery of 'inst' in the library, with `pages` of `numPages` stored.
async function gallery(ref, { numPages = 2, pages = 0 } = {}) {
  const gid = await api.galleries.resolveSource(ref, 'inst');
  await api.galleries.create(gid, { source: 'inst', sourceId: ref, numPages, title: { english: ref, japanese: '', pretty: '' } });
  for (let n = 1; n <= pages; n++) await api.pages.put(gid, n, new Blob([new Uint8Array([n])], { type: 'image/webp' }));
  return gid;
}
const pending = async (gid) => (await platform.jobsPending.all()).some((e) => e.key === `${gid}:download`);

test('a gallery of an installed source is the app\'s own download: run where the installed sources run, nothing forwarded, no helper\'s words', async () => {
  const gid = await gallery('work-1');
  posted.length = 0; heard.length = 0; ran.length = 0;
  hold();
  assert.deepEqual(await services.handle({ type: 'CACHE_ALL_PAGES', galleryId: gid, source: 'inst' }), { ok: true, started: true });
  await until(() => ran.length, 'its run');
  assert.deepEqual(ran, [{ galleryId: gid, overwrite: false, source: 'inst' }]);
  assert.ok(await pending(gid), 'its replay entry kept while it runs');
  letGo();
  await until(async () => !await pending(gid), 'its replay entry gone once it ended');
  assert.deepEqual(posted, [], 'nothing went to a helper');
  assert.ok(!heard.some((e) => e?.labelKey === 'prog.contacting_helper'), 'nor was one said to be contacted');
});

test('the library\'s series Download starts a job for each chapter lacking pages, in the series\' order, never a locked one', async () => {
  const [a, b, c, d] = [await gallery('lib-0', { pages: 2 }), await gallery('lib-1', { pages: 1 }), await gallery('lib-2'), await gallery('lib-3')];
  await api.series.attach(a, c);
  await api.series.attach(a, d, { locked: true });
  await api.series.attach(a, b);
  posted.length = 0; ran.length = 0;
  hold();
  assert.deepEqual(await services.handle({ type: 'CACHE_ALL_PAGES', galleryId: a, source: 'inst', series: true }), { ok: true, started: true });
  await until(() => ran.length === 2, 'both runs');
  assert.deepEqual(ran.map((p) => p.galleryId), [c, b], 'the whole one and the locked one left out');
  letGo();
  assert.deepEqual(posted, []);
});

test('Stop reaches the download where it runs, and its replay entry goes; nothing is asked of a helper', async () => {
  const gid = await gallery('stop-1');
  await platform.jobsPending.add({ key: `${gid}:download`, kind: 'download', payload: { galleryId: gid, source: 'inst' } });
  posted.length = 0; heard.length = 0;
  assert.deepEqual(await services.handle({ type: 'STOP_JOB', galleryId: gid, kind: 'download' }), { ok: true });
  assert.ok(heard.some((e) => e?.type === 'STOP_DOWNLOAD' && e.galleryId === gid));
  assert.equal(await pending(gid), false);
  assert.deepEqual(posted, []);
});

test('a download left waiting is resumed where the installed sources run', async () => {
  const gid = await gallery('resume-1');
  ran.length = 0;
  hold();
  await platform.jobsPending.add({ key: `${gid}:download`, kind: 'download', payload: { galleryId: gid, overwrite: false, source: 'inst' } });
  await resumeDownloads();
  await until(() => ran.length, 'its run');
  assert.deepEqual(ran.map((p) => p.galleryId), [gid]);
  letGo();
  await until(async () => !await pending(gid), 'ended');
});

test('a series downloaded from Browse: its chapters made the library\'s and a job started for each, in order, none forwarded', async () => {
  const item = { ref: 'srs', title: 'Series', chapters: [0, 1, 2].map((i) => ({ ref: `srs#${i}`, title: `Chapter ${i + 1}`, locked: i === 1 })) };
  // The engine as Browse has it where the desktop app runs 'inst': no built-in source reached here.
  const engine = { sources: () => [], runsInstalled: async (source) => source === 'inst', item: async () => item, link: async () => null, cover: async () => null };
  const started = [], forwarded = [];
  const series = createSeries({ engine, reading: createReading({ engine, signal: () => {}, observe: () => () => {} }),
    start: async (gid, source) => { started.push([gid, source]); return 'tab'; }, forward: async (gid) => { forwarded.push(gid); return { ok: true }; } });
  assert.equal(await series.download('inst', item), 2);
  const found = await api.galleries.findSource(['srs#0', 'srs#2'], 'inst');
  const gidOf = (ref) => String(found.find((f) => f.ref === ref).gid);
  assert.deepEqual(started, [[gidOf('srs#0'), 'inst'], [gidOf('srs#2'), 'inst']], 'in the source\'s order, never the locked one');
  assert.deepEqual(forwarded, []);
  for (const ref of ['srs#0', 'srs#2']) assert.equal((await api.galleries.get(gidOf(ref))).temp, undefined, 'made the library\'s');
});
