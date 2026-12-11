// translate-streamed.test.mjs — a gallery uploaded in parts to a remote server: each part says where
// its pages sit, a server that starts the job on the first part has its results collected while the
// rest goes up, one that waits for the last part is left alone until then, and an upload interrupted
// after its job began starts over as a new job. The bar counts the pages uploaded either way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const CAPS = JSON.parse(readFileSync(new URL('./fixtures/capabilities.json', import.meta.url), 'utf8'));
const S = 'https://translate.test';

const api = await import('../js/api.js');
const { startTranslation, pollTranslation } = await import('../js/translate.js');
const { translateResume } = await import('../js/platform.js');
const { migrateTranslateSettings } = await import('../js/translate-config.js');

const BASE = migrateTranslateSettings({ serverUrl: S });
const SETTINGS = { ...BASE, params: { ...BASE.params, 'translator.translator': 'sugoi' } };
const BUILDS = { prepare: 'p1', detect: 'd1', ocr: 'o1', merge: 'm1', translate: 't1', mask: 'k1', inpaint: 'i1', bubbles: 'b1', render: 'r1' };
const PAGES = 20;   // three parts: 8, 8 and 4 pages

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const frame = (status, data) => {
  const out = new Uint8Array(5 + data.length);
  out[0] = status;
  new DataView(out.buffer).setUint32(1, data.length);
  out.set(data, 5);
  return out;
};
const text = (value) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
// One finished page of the job, with the server's progress in front of it.
const pagePoll = (token, idx, arrived) => {
  const t = text(token), image = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, idx]);
  const page = new Uint8Array(1 + t.length + 4 + image.length);
  page[0] = t.length; page.set(t, 1);
  new DataView(page.buffer).setUint32(1 + t.length, idx);
  page.set(image, 5 + t.length);
  const meta = frame(7, text({ cursor: 1, status: 'running', done: 1, total: PAGES, arrived, pre: 8, dispatched: true }));
  return new Response(new Uint8Array([...meta, ...frame(5, page)]));
};

let server;
globalThis.fetch = async (url, init = {}) => {
  const path = new URL(url).pathname;
  server.calls.push(path);
  const reply = await server.routes[path]?.(init);
  if (!reply) return new Response('not found', { status: 404 });
  return reply;
};

// `onPart(part)` runs while that part's request is open; `streams` is whether the server starts the
// job on its first part.
function useServer({ streams, onPart = () => {} }) {
  server = { calls: [], parts: [], cancelled: [], routes: {
    '/capabilities': () => json(CAPS),
    '/translate/gallery/resolve': (init) => json({ config: JSON.parse(init.body.get('config')), builds: BUILDS, fields: {}, signature: 'sig' }),
    '/translate/gallery/cancel': (init) => { server.cancelled.push(init.body.get('job_token')); return json({ ok: true }); },
    '/translate/gallery/start': async (init) => {
      const form = init.body, token = form.get('job_token'), part = Number(form.get('part')), parts = Number(form.get('parts'));
      server.parts.push({ token, part, parts, first: Number(form.get('first')), total: Number(form.get('total')), images: form.getAll('image').length });
      const hold = await onPart(part, token);
      if (hold) return hold;
      if (streams) return json(part === 0 ? { token, started: true } : { token, started: true, existing: true });
      return json(part < parts - 1 ? { token, part, received: true } : { token, started: true });
    },
  } };
}

async function seed(gid) {
  await api.meta.put({ galleryId: gid, numPages: PAGES, translated: false });
  for (let n = 1; n <= PAGES; n++) await api.pages.put(gid, n, new Blob([`original ${gid} ${n}`]), { key: `/${gid}/${n}.webp`, mediaId: gid });
}

test('each part says where its pages sit among the job\'s', async () => {
  await seed('1700000000201');
  useServer({ streams: false });
  await startTranslation('1700000000201', SETTINGS, () => {});
  assert.deepEqual(server.parts.map(p => [p.part, p.parts, p.first, p.total, p.images]), [[0, 3, 0, 20, 8], [1, 3, 8, 20, 8], [2, 3, 16, 20, 4]]);
});

test('a part holds a whole translation batch of ten', async () => {
  await seed('1700000000202');
  useServer({ streams: false });
  const ten = { ...SETTINGS, params: { ...SETTINGS.params, 'translator.translator': 'deepseek' }, batchCaps: { deepseek: 10 } };
  await startTranslation('1700000000202', ten, () => {});
  assert.deepEqual(server.parts.map(p => [p.part, p.parts, p.first, p.images]), [[0, 2, 0, 10], [1, 2, 10, 10]]);
});

test('a server that starts on the first part has its pages collected while the rest goes up', async () => {
  await seed('1700000000203');
  const sent = [];
  const send = (m) => sent.push([m.labelKey || m.status, m.done, m.uploaded, m.read]);
  // The poll comes from the app's timer, not from inside the upload: it waits here, outside it, for the second part.
  let secondPart;
  const reached = new Promise((resolve) => { secondPart = resolve; });
  const polled = (async () => {
    const token = await reached;
    // The second part is on its way: the job is known to run, its translation is on the gallery, and a poll stores a page.
    const rec = await translateResume.get('1700000000203');
    server.routes['/translate/gallery/poll'] = () => pagePoll(token, 0, 16);
    await pollTranslation('1700000000203', send);
    return { phase: rec.phase, live: rec.live, entry: Object.keys((await api.meta.get('1700000000203')).translations || {}),
      page: (await api.pages.get('1700000000203', 1)).pipeline, cursor: (await translateResume.get('1700000000203')).cursor };
  })();
  useServer({ streams: true, onPart: async (part, token) => { if (part === 1) { secondPart(token); await polled; } } });
  await startTranslation('1700000000203', SETTINGS, send);
  const during = await polled;
  assert.equal(during.phase, 'uploading');
  assert.equal(during.live, true);
  assert.equal(during.entry.length, 1);
  assert.equal(during.page.job, during.entry[0]);
  assert.equal(during.cursor, 1);
  assert.equal(server.parts.length, 3);
  assert.equal((await translateResume.get('1700000000203')).phase, 'polling');
  // The upload's own count until the part that starts the job is in; from then on the server says how
  // far the upload and the work are. With every page in, the label moves on. Each says the pages
  // finished, uploaded and read: the bar's fill and the two layers behind it.
  server.routes['/translate/gallery/poll'] = () => new Response(frame(7, text({ cursor: 1, status: 'running', done: 1, total: PAGES, arrived: PAGES, pre: 8, dispatched: true })));
  await pollTranslation('1700000000203', send);
  assert.deepEqual(sent, [['prog.preparing', 0, undefined, undefined], ['prog.uploading', 0, 0, 0], ['prog.uploading', 0, 8, 0],
    ['prog.uploading', 1, 16, 8], ['prog.reading_text', 1, 20, 8]]);
});

test('a server that waits for the last part is not asked before it', async () => {
  await seed('1700000000204');
  const sent = [];
  let during = null;
  useServer({ streams: false, onPart: async (part) => {
    if (part !== 1) return;
    await pollTranslation('1700000000204', () => {});
    during = { live: (await translateResume.get('1700000000204')).live, entry: (await api.meta.get('1700000000204')).translations };
  } });
  await startTranslation('1700000000204', SETTINGS, (m) => sent.push([m.labelKey || m.status, m.uploaded, m.read]));
  assert.equal(during.live, undefined);
  assert.equal(during.entry, undefined);
  assert.ok(!server.calls.includes('/translate/gallery/poll'));
  assert.equal(Object.keys((await api.meta.get('1700000000204')).translations).length, 1);
  assert.equal((await translateResume.get('1700000000204')).phase, 'polling');
  // The pages uploaded, a part at a time; none is read before the job starts.
  assert.deepEqual(sent, [['prog.preparing', undefined, undefined], ['prog.uploading', 0, 0], ['prog.uploading', 8, 0],
    ['prog.uploading', 16, 0], ['prog.starting', undefined, undefined]]);
});

test('a job the server lost during the upload is left to the upload to end', async () => {
  await seed('1700000000205');
  const sent = [];
  useServer({ streams: true, onPart: async (part) => {
    if (part === 1) {
      server.routes['/translate/gallery/poll'] = () => new Response(frame(7, text({ cursor: 0, status: 'notfound', done: 0, total: 0 })));
      await pollTranslation('1700000000205', (m) => sent.push(m.labelKey || m.status));
      assert.equal((await translateResume.get('1700000000205')).phase, 'uploading');   // not restarted by the poll
      return json({ detail: 'the translation server lost this upload — try again' }, 409);
    }
  } });
  await startTranslation('1700000000205', SETTINGS, (m) => sent.push(m.error || m.labelKey || m.status));
  assert.equal(await translateResume.get('1700000000205'), null);
  assert.deepEqual(sent, ['prog.preparing', 'prog.uploading', 'prog.uploading', 'the translation server lost this upload — try again']);
});

test('an upload interrupted after its job began starts over as a new job', async () => {
  await seed('1700000000206');
  let reached;
  const second = new Promise((resolve) => { reached = resolve; });
  // The second part never answers: the context that sent it is taken to be gone.
  useServer({ streams: true, onPart: (part) => (part === 1 ? (reached(), new Promise(() => {})) : null) });
  startTranslation('1700000000206', SETTINGS, () => {});
  await second;
  const old = await translateResume.get('1700000000206');
  assert.equal(old.live, true);

  // Another context replays it (a second copy of the module: this one still holds the first run).
  const again = await import('../js/translate.js?replay');
  useServer({ streams: true });
  await again.startTranslation('1700000000206', SETTINGS, () => {});
  assert.deepEqual(server.cancelled, [old.token]);
  const now = await translateResume.get('1700000000206');
  assert.notEqual(now.token, old.token);
  assert.equal(now.phase, 'polling');
  assert.equal(now.cursor || 0, 0);
  assert.deepEqual(server.parts.map(p => [p.token, p.first]), [[now.token, 0], [now.token, 8], [now.token, 16]]);
});
