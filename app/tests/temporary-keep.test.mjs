// temporary-keep.test.mjs — a job that makes lasting work for a temporary gallery (storage/temporary.js) keeps it
// first, on either library: a translation before it is handed anywhere (the desktop app, the service worker, this
// tab), a download before the intent is forwarded, a download the helper starts by itself as it is first said to have
// started. The bridge's answer about a gallery says when it is temporary. None of them throws for a gallery that
// isn't there.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const _store = new Map();
globalThis.localStorage = {
  getItem: (k) => (_store.has(k) ? _store.get(k) : null),
  setItem: (k, v) => _store.set(k, String(v)),
  removeItem: (k) => _store.delete(k),
};
const desktop = globalThis.__desktopLibrary || null;

// What each handover found: [where, gallery id, whether it was still temporary as it was handed].
const handed = [];
const stillTemp = async (gid) => (desktop ? !!desktop._statGet(String(gid))?.temp : !!(await db.galleryGet(String(gid)))?.temp);
// This browser's service worker, as the page reaches it: a translation it is handed is noted, never run.
Object.defineProperty(globalThis.navigator, 'serviceWorker', { configurable: true, value: {
  ready: new Promise(() => {}), addEventListener() {},
  controller: { postMessage: (m) => { if (m?.__shioriJob) handed.push(['worker', m.payload.galleryId, stillTemp(m.payload.galleryId)]); } },
} });
// The desktop app's runner: a translation it is handed is noted.
globalThis.__keeperJobs = (op, kind, payload) => {
  if (op === 'run') handed.push(['desktop', payload.galleryId, stillTemp(payload.galleryId)]);
  return { ok: true };
};
// The window: the bridge's two ends — the helper the page forwards a download to (noted, and answered as started),
// and the agent's pairing.
const listeners = [];
globalThis.window = {
  addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn); },
  removeEventListener() {},
  postMessage: (data) => {
    if (data?.__shiori !== 'to-ext' || data.msg?.type !== 'EXT_DOWNLOAD') return;
    handed.push(['helper', data.msg.galleryId, stillTemp(data.msg.galleryId)]);
    const reply = { source: globalThis.window, data: { __shiori: 'from-ext', replyTo: data.id, response: { ok: true, started: true } } };
    setTimeout(() => { for (const fn of listeners) fn(reply); });
  },
};
globalThis.window.parent = globalThis.window;
globalThis.location = new URL('http://localhost:5500/app/agent.html');

const api = await import('../js/api.js');
const db = await import('../js/db.js');
const { submitJob } = await import('../js/submit-job.js');
const { services } = await import('../js/services.js');
await import('../js/agent.js');

// ── A paired bridge session, as a client opens one ──
const SECRET = 'temporary-keep-pairing-secret-0123456789';
_store.set('shiori:agentPairSecret', JSON.stringify(SECRET));
const port = await new Promise((resolve) => {
  const event = {
    data: { __shioriAgentHello: true, secret: SECRET },
    origin: 'chrome-extension://temporarykeeptest',
    source: { postMessage: (msg, tgt, transfer) => { if (msg.__shioriAgentPaired) resolve(transfer[0]); } },
  };
  for (const fn of listeners) fn(event);
});
const pending = new Map();
let nextId = 1;
port.addEventListener('message', (ev) => {
  const p = pending.get(ev.data?.id);
  if (!p) return;
  pending.delete(ev.data.id);
  if (ev.data.ok) p.resolve(ev.data.data); else p.reject(new Error(ev.data.error));
});
port.start?.();
test.after(() => { try { port.close(); } catch {} delete globalThis.__keeperJobs; });
function op(name, data) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    port.postMessage({ id, op: name, data });
  });
}

const title = (english) => ({ english, japanese: '', pretty: '' });
const webp = (n) => new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, n])], { type: 'image/webp' });
async function temporary(name) {
  const gid = api.newGalleryId();
  await api.galleries.create(gid, { title: title(name), numPages: 1 }, { temp: true });
  await api.pages.put(gid, 1, webp(1));
  return gid;
}
const missing = '1700000000999';
// What was handed for `gid` (each: where, and whether it was still temporary then).
const handedFor = async (gid) => Promise.all(handed.filter(([, id]) => String(id) === gid).map(async ([where, , temp]) => [where, await temp]));

test('a translation keeps a temporary gallery before it is handed anywhere', async () => {
  const gid = await temporary('Translated');
  const where = await submitJob('translate', { galleryId: gid, settings: { serverUrl: 'http://127.0.0.1:1' } });
  assert.equal(where, desktop ? 'desktop' : 'sw');
  assert.deepEqual(await handedFor(gid), [[where === 'sw' ? 'worker' : 'desktop', false]], 'kept as it was handed');
  assert.equal((await api.galleries.get(gid)).temp, undefined);
  assert.equal(await api.galleries.keep(gid), false, 'kept once');
  // A gallery that isn't there: handed as before.
  assert.equal(await submitJob('translate', { galleryId: missing, settings: { serverUrl: 'http://127.0.0.1:1' } }), where);
});

test('a download keeps a temporary gallery before the intent is forwarded', async () => {
  const gid = await temporary('Downloaded');
  const answer = await services.handle({ type: 'CACHE_ALL_PAGES', galleryId: gid, source: 'test', overwrite: false });
  assert.deepEqual(answer, { ok: true, started: true });
  assert.deepEqual(await handedFor(gid), [['helper', false]], 'kept as it was forwarded');
  assert.equal((await api.galleries.get(gid)).temp, undefined);
  assert.deepEqual(await services.handle({ type: 'CACHE_ALL_PAGES', galleryId: missing, source: 'test' }), { ok: true, started: true });
});

test('a download the helper starts by itself keeps a temporary gallery as it is first said to have started', async () => {
  const gid = await temporary('Downloaded by the helper');
  await op('publish_job', { job: { gid, kind: 'download', status: 'progress', done: 0, total: 1 } });
  assert.equal((await api.galleries.get(gid)).temp, true, 'only a start keeps it');
  await op('publish_job', { job: { gid, kind: 'download', status: 'started', label: 'Fetching' } });
  assert.equal((await api.galleries.get(gid)).temp, undefined);
  assert.deepEqual(await op('publish_job', { job: { gid, kind: 'download', status: 'started' } }), { ok: true }, 'said again: nothing more');
  assert.deepEqual(await op('publish_job', { job: { gid: missing, kind: 'download', status: 'started' } }), { ok: true });
});

test('the bridge\'s answer about a gallery says when it is temporary', async () => {
  const gid = await temporary('Asked about');
  const info = await op('gallery_info', { galleryId: gid });
  assert.equal(info.temp, true);
  assert.equal(info.count, 1);
  await api.galleries.keep(gid);
  assert.ok(!('temp' in await op('gallery_info', { galleryId: gid })), 'none once kept');
  assert.ok(!('temp' in await op('gallery_info', { galleryId: missing })));
});
