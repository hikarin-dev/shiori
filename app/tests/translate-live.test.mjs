// translate-live.test.mjs — pictures translated as they come, through a live session (translate-live.js,
// the agent's translate_* ops), against a stand-in server answering the live session contract: pictures
// a caller holds come back each as one image and nothing is kept anywhere; a gallery's pages without a
// translation are stored as a translation of only those pages is; nothing is asked of a server before
// translation is set up; the server's refusals reach the caller as codes; a session the server lost
// fails what was pending there, and the next add opens another.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const _kept = new Map();
globalThis.localStorage = {
  getItem: (k) => (_kept.has(k) ? _kept.get(k) : null),
  setItem: (k, v) => _kept.set(k, String(v)),
  removeItem: (k) => _kept.delete(k),
};
// Canvas stand-ins: a composed image names what was drawn into it, in order.
globalThis.createImageBitmap = async (blob) => ({ width: 800, height: 600, blob, close() {} });
globalThis.OffscreenCanvas = class {
  constructor(w, h) { this.width = w; this.height = h; this.drawn = []; }
  getContext() { return { drawImage: (b) => this.drawn.push(b.blob), measureText: () => ({ width: 1 }), fillText() {}, strokeText() {} }; }
  async convertToBlob(opts) {
    const parts = await Promise.all(this.drawn.map((b) => (b instanceof Blob ? b.text() : 'canvas')));
    return new Blob([`composed ${parts.join('+')}`], { type: opts.type });
  }
};

const CAPS = JSON.parse(readFileSync(new URL('./fixtures/capabilities.json', import.meta.url), 'utf8'));
const LOCAL = 'http://127.0.0.1:5003';
const REMOTE = 'https://mt.example.test';

const api = await import('../js/api.js');
const platform = await import('../js/platform.js');
const live = await import('../js/translate-live.js');
const { migrateTranslateSettings } = await import('../js/translate-config.js');

const BASE = migrateTranslateSettings({ serverUrl: LOCAL });
const SETTINGS = { ...BASE, params: { ...BASE.params, 'translator.translator': 'sugoi', 'render.renderer': 'manga2eng' } };
const useSettings = (ts) => (ts ? localStorage.setItem('shiori:translateSettings', JSON.stringify(ts)) : localStorage.removeItem('shiori:translateSettings'));

const PNG = (n) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n]);
const WEBP = (n) => new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80, n]);
const dataUrl = (bytes, type) => `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
const text = (blobOrUrl) => (typeof blobOrUrl === 'string' ? realFetch(blobOrUrl).then((r) => r.text()) : blobOrUrl.text());
const bytesOf = async (u) => new Uint8Array(await (await realFetch(u)).arrayBuffer());

// ── The stand-in server ──
const frame = (status, data) => {
  const out = new Uint8Array(5 + data.length);
  out[0] = status; new DataView(out.buffer).setUint32(1, data.length); out.set(data, 5);
  return out;
};
const pageFrame = (status, token, idx, payload) => {
  const t = new TextEncoder().encode(token);
  const out = new Uint8Array(1 + t.length + 4 + payload.length);
  out[0] = t.length; out.set(t, 1); new DataView(out.buffer).setUint32(1 + t.length, idx); out.set(payload, 5 + t.length);
  return frame(status, out);
};
const MASKS = { raw: new Uint8Array([82, 73, 70, 70, 1]), text: new Uint8Array([82, 73, 70, 70, 2]) };
function container() {
  const rec = { lines: [{ pts: [[0, 0], [9, 0], [9, 9], [0, 9]], score: 0.9, text: 'あ' }], read: [0], regions: [{ lines: [0], lang: 'ja', tr: 'hi' }], bubbles: [] };
  const head = new TextEncoder().encode(JSON.stringify({ ...rec, blobs: { raw: MASKS.raw.length, text: MASKS.text.length } }));
  const out = new Uint8Array(4 + head.length + MASKS.raw.length + MASKS.text.length);
  new DataView(out.buffer).setUint32(0, head.length);
  out.set(head, 4); out.set(MASKS.raw, 4 + head.length); out.set(MASKS.text, 4 + head.length + MASKS.raw.length);
  return out;
}
const STUDY = () => new TextEncoder().encode(JSON.stringify({
  bg: dataUrl(new TextEncoder().encode('bg'), 'image/webp'), page: { w: 800, h: 600 },
  bubbles: [{ box: { x: 0, y: 0, w: 0.5, h: 0.5 }, tr: 'Hi', src: 'やあ', text: dataUrl(new TextEncoder().encode('t0'), 'image/png') }],
}));

const realFetch = globalThis.fetch;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let server;
globalThis.fetch = async (url, init = {}) => {
  if (String(url).startsWith('data:')) return realFetch(url, init);
  const path = new URL(url).pathname;
  server.requests.push(path);
  const refusal = server.refuse[path];
  if (refusal) { delete server.refuse[path]; return json({ detail: refusal.detail, ...(refusal.code ? { code: refusal.code } : {}) }, refusal.status); }
  const reply = await server.routes[path]?.(init.body, init);
  return reply || new Response('not found', { status: 404 });
};

function useServer({ limits = { pages: null, waiting: null, max_page_bytes: null, idle_s: 120 } } = {}) {
  let n = 0;
  server = {
    requests: [], refuse: {}, sessions: new Map(), opened: [], adds: [],
    routes: {
      '/capabilities': () => json(CAPS),
      '/translate/gallery/resolve': (form) => json({ config: JSON.parse(form.get('config')), builds: { translate: 't' }, fields: {}, signature: 'sig' }),
      '/translate/live/open': (form, init) => {
        const id = `live-session-${String(++n).padStart(11, '0')}`;
        server.sessions.set(id, { keys: [], frames: [], sent: 0, done: 0, failed: 0, queue: 0 });
        server.opened.push({ id, config: JSON.parse(form.get('config')), capture: form.get('capture'), batch: form.get('batch_size'),
          source: form.get('source_url'), token: init.headers?.['X-Access-Token'] ?? null });
        return json({ session: id, limits });
      },
      '/translate/live/add': (form) => {
        const sess = server.sessions.get(form.get('session'));
        if (!sess) return json({ detail: 'no such live session' }, 404);
        const images = form.getAll('image'), keys = form.getAll('key');
        server.adds.push({ session: form.get('session'), images, keys });
        const indexes = keys.map((key) => {
          const at = sess.keys.indexOf(key);
          if (at >= 0) return at;
          sess.keys.push(key);
          return sess.keys.length - 1;
        });
        return json({ indexes, pages: sess.keys.length });
      },
      '/translate/live/poll': (form) => {
        const id = form.get('session');
        const sess = server.sessions.get(id);
        if (!sess) return json({ detail: 'no such live session' }, 404);
        const since = Number(form.get('since'));
        const meta = { cursor: sess.frames.length, status: 'open', pages: sess.keys.length, sent: sess.sent, done: sess.done, failed: sess.failed, queue: sess.queue };
        const parts = [frame(7, new TextEncoder().encode(JSON.stringify(meta))), ...sess.frames.slice(since)];
        return new Response(new Uint8Array(parts.flatMap((p) => [...p])));
      },
      '/translate/live/close': (form) => {
        if (!server.sessions.delete(form.get('session'))) return json({ detail: 'no such live session' }, 404);
        return json({ closed: true });
      },
    },
  };
}
// The server finishes the picture `key` of the session last opened: with an image, as study layers only,
// or not at all.
function finish(key, how = 'image', { id = server.opened.at(-1).id, data = false } = {}) {
  const sess = server.sessions.get(id);
  const idx = sess.keys.indexOf(key);
  assert.ok(idx >= 0, `${key} was added`);
  if (how === 'fail') { sess.frames.push(pageFrame(8, id, idx, new TextEncoder().encode(''))); sess.failed++; return; }
  if (data) sess.frames.push(pageFrame(9, id, idx, container()));
  sess.frames.push(pageFrame(5, id, idx, how === 'image' ? WEBP(idx) : new Uint8Array(0)));
  if (how === 'study') sess.frames.push(pageFrame(6, id, idx, STUDY()));
  sess.done++;
}
const opens = () => server.requests.filter((p) => p === '/translate/live/open').length;
const codeOf = async (promise) => { try { await promise; } catch (e) { return e.code; } return 'resolved'; };

test('not set up: no server is asked, the caller is told not_set_up', async () => {
  useSettings(null);
  useServer();
  assert.equal(await codeOf(live.openHeld()), 'not_set_up');
  assert.equal(await codeOf(live.translatePages('1700000000001', ['/1/1.webp'])), 'not_set_up');
  assert.deepEqual(server.requests, [], 'not even the default server');
});

test('pictures the caller holds come back each as one image; nothing is kept and no job is listed', async () => {
  useSettings({ ...SETTINGS, serverToken: 'tok' });
  useServer();
  const galleriesBefore = await api.galleries.count();
  const { session } = await live.openHeld();
  const opened = server.opened.at(-1);
  assert.equal(opened.capture, '0', 'no pipeline data is asked for');
  assert.equal(opened.source, null, 'no address is named');
  assert.equal(opened.token, 'tok', 'the access token rides along');
  assert.equal(opened.config.translator.translator, 'sugoi', 'the library\'s settings');

  const added = await live.addHeld(session, [{ key: 'a', blob: new Blob([PNG(1)], { type: 'image/png' }) }, { key: 'b', blob: new Blob([PNG(2)]) }]);
  assert.deepEqual(added, { added: ['a', 'b'], failed: [] });
  assert.deepEqual(server.adds.at(-1).keys, ['a', 'b'], 'each picture under its key, in order');

  let polled = await live.poll(session);
  assert.deepEqual(polled, { done: [], failed: [], queue: 0, pending: [{ key: 'a', state: 'waiting' }, { key: 'b', state: 'waiting' }] });
  server.sessions.get(opened.id).sent = 1;
  polled = await live.poll(session);
  assert.deepEqual(polled.pending, [{ key: 'a', state: 'reading' }, { key: 'b', state: 'waiting' }], 'pages handed to a batch are being read');

  finish('a', 'image');
  finish('b', 'study');
  polled = await live.poll(session);
  assert.deepEqual(polled.pending, []);
  assert.deepEqual(polled.done.map((d) => d.key), ['a', 'b']);
  assert.deepEqual(await bytesOf(polled.done[0].dataUrl), WEBP(0), 'the server\'s image as it came');
  assert.match(polled.done[0].dataUrl, /^data:image\/webp;/);
  assert.equal(await text(polled.done[1].dataUrl), 'composed bg+t0', 'study layers composed as a page\'s are');
  assert.deepEqual(await live.poll(session), { done: [], failed: [], queue: 0, pending: [] }, 'each is told once');

  assert.equal(await api.galleries.count(), galleriesBefore, 'no gallery');
  assert.deepEqual(await platform.jobs.current(), [], 'no job');
  assert.deepEqual(await platform.jobsPending.all(), []);
  await live.close(session);
  assert.equal(server.sessions.size, 0, 'closed on the server');
  assert.equal(await codeOf(live.poll(session)), 'no_session');
});

test('a picture the server could not translate, or one without an image to show, fails by key', async () => {
  useSettings(SETTINGS);
  useServer();
  const { session } = await live.openHeld();
  await live.addHeld(session, [{ key: 'x', blob: new Blob([PNG(1)]) }, { key: 'y', blob: new Blob([PNG(2)]) }]);
  finish('x', 'fail');
  const sess = server.sessions.get(server.opened.at(-1).id);
  sess.frames.push(pageFrame(5, server.opened.at(-1).id, 1, new Uint8Array(0)));   // study only, and its layers have nothing
  sess.frames.push(pageFrame(6, server.opened.at(-1).id, 1, new TextEncoder().encode(JSON.stringify({ bubbles: [] }))));
  const polled = await live.poll(session);
  assert.deepEqual(polled.failed, [{ key: 'x', reason: 'failed' }, { key: 'y', reason: 'no_image' }]);
  // Sent again under the same key: a new page.
  await live.addHeld(session, [{ key: 'x', blob: new Blob([PNG(1)]) }]);
  assert.deepEqual((await live.poll(session)).pending.map((p) => p.key), ['x']);
  await live.close(session);
});

test('a session the server lost: what was pending fails for the caller to send again, and the next add opens another', async () => {
  useSettings(SETTINGS);
  useServer();
  const { session } = await live.openHeld();
  await live.addHeld(session, [{ key: 'a', blob: new Blob([PNG(1)]) }, { key: 'b', blob: new Blob([PNG(2)]) }]);
  finish('a');
  assert.deepEqual((await live.poll(session)).done.map((d) => d.key), ['a']);
  server.sessions.clear();   // timed out, or the server restarted
  let polled = await live.poll(session);
  assert.deepEqual(polled.failed, [{ key: 'b', reason: 'session_lost' }]);
  assert.deepEqual(polled.pending, []);
  assert.equal(opens(), 1);
  await live.addHeld(session, [{ key: 'b', blob: new Blob([PNG(2)]) }]);
  assert.equal(opens(), 2, 'opened again on the add');
  finish('b');
  polled = await live.poll(session);
  assert.deepEqual(polled.done.map((d) => d.key), ['b']);

  // Lost under an add: the add goes to a new session, and what was pending fails at the next poll.
  await live.addHeld(session, [{ key: 'c', blob: new Blob([PNG(3)]) }]);
  server.sessions.clear();
  await live.addHeld(session, [{ key: 'd', blob: new Blob([PNG(4)]) }]);
  assert.equal(opens(), 3);
  polled = await live.poll(session);
  assert.deepEqual(polled.failed, [{ key: 'c', reason: 'session_lost' }]);
  assert.deepEqual(polled.pending, [{ key: 'd', state: 'waiting' }]);
  await live.close(session);
});

test('the server\'s refusals reach the caller as codes', async () => {
  useSettings(SETTINGS);
  const cases = [
    ['/translate/live/open', 401, 'unauthorized'], ['/translate/live/open', 403, 'forbidden'],
    ['/translate/live/open', 429, 'rate_limited'], ['/translate/live/open', 503, 'unavailable'],
    ['/translate/live/open', 409, 'busy'], ['/translate/live/open', 404, 'unsupported'],
  ];
  for (const [path, status, code] of cases) {
    useServer();
    server.refuse[path] = { status, detail: `refused ${status}` };
    let error = null;
    try { await live.openHeld(); } catch (e) { error = e; }
    assert.equal(error?.code, code, `${status} at open`);
    assert.equal(error.message, `refused ${status}`, 'with the server\'s own words');
  }
  // The account's own limits say which they are; the same statuses without a code stay as above.
  for (const [status, said, code] of [[429, 'pages', 'page_limit'], [403, 'live', 'not_in_plan'], [429, 'jobs_at_once', 'rate_limited'], [503, 'spending', 'unavailable']]) {
    useServer();
    server.refuse['/translate/live/open'] = { status, detail: 'refused', code: said };
    assert.equal(await codeOf(live.openHeld()), code);
  }
  useServer();
  const { session } = await live.openHeld();
  server.refuse['/translate/live/add'] = { status: 429, detail: '0 pages left this hour', code: 'pages' };
  assert.equal(await codeOf(live.addHeld(session, [{ key: 'a', blob: new Blob([PNG(1)]) }])), 'page_limit');
  server.refuse['/translate/live/add'] = { status: 429, detail: 'too many pages waiting (max 60) — add more once some are done' };
  assert.equal(await codeOf(live.addHeld(session, [{ key: 'a', blob: new Blob([PNG(1)]) }])), 'queue_full');
  server.refuse['/translate/live/add'] = { status: 413, detail: 'too large' };
  assert.equal(await codeOf(live.addHeld(session, [{ key: 'a', blob: new Blob([PNG(1)]) }])), 'too_large');
  server.routes['/translate/live/poll'] = () => { throw new TypeError('network'); };
  assert.equal(await codeOf(live.poll(session)), 'unreachable');
  await live.close(session);

  // A session that has taken all the pictures it may is told so before anything is sent.
  useServer({ limits: { pages: 2, waiting: 60, max_page_bytes: 8388608, idle_s: 120 } });
  const full = await live.openHeld();
  await live.addHeld(full.session, [{ key: 'a', blob: new Blob([PNG(1)]) }, { key: 'b', blob: new Blob([PNG(2)]) }]);
  const sent = server.adds.length;
  assert.equal(await codeOf(live.addHeld(full.session, [{ key: 'c', blob: new Blob([PNG(3)]) }])), 'session_full');
  assert.equal(server.adds.length, sent);
  assert.deepEqual(await live.addHeld(full.session, [{ key: 'a', blob: new Blob([PNG(1)]) }]), { added: ['a'], failed: [] }, 'one already waiting is not sent again');
  assert.equal(server.adds.length, sent);
  await live.close(full.session);
});

test('a server whose answers can\'t be read (down, or refusing this app\'s address) is told unreachable at once, and asked once', async () => {
  // A browser that refuses an answer for its origin (CORS) throws as for no answer at all.
  useSettings({ ...SETTINGS, serverUrl: REMOTE });
  useServer();
  for (const path of Object.keys(server.routes)) server.routes[path] = () => { throw new TypeError('Failed to fetch'); };
  const gid = '1700000000131';
  await seed(gid, 2);
  const started = Date.now();
  assert.equal(await codeOf(live.openHeld()), 'unreachable');
  assert.deepEqual(server.requests, ['/capabilities', '/translate/live/open'], 'one try');
  server.requests.length = 0;
  assert.equal(await codeOf(live.translatePages(gid, [url(gid, 1), url(gid, 2)])), 'unreachable');
  assert.deepEqual(server.requests, ['/capabilities', '/translate/gallery/resolve'], 'one try, before any session');
  assert.ok(Date.now() - started < 2000, 'at once');
  assert.deepEqual((await api.meta.get(gid)).translations ?? {}, {}, 'no translation recorded');
  // Asked again, it is tried again (the caller paces it).
  assert.equal(await codeOf(live.translatePages(gid, [url(gid, 1)])), 'unreachable');
});

test('a remote server gets accepted types only, eight to a request', async () => {
  useSettings({ ...SETTINGS, serverUrl: REMOTE });
  useServer();
  const { session } = await live.openHeld();
  const pictures = Array.from({ length: 10 }, (_, i) => ({ key: `p${i}`, blob: new Blob([PNG(i)]) }));
  pictures.push({ key: 'odd', blob: new Blob(['not a picture']) });   // re-encoding it gives no accepted type either
  const added = await live.addHeld(session, pictures);
  assert.deepEqual(added.failed, [{ key: 'odd', reason: 'unsupported' }]);
  assert.equal(added.added.length, 10);
  assert.deepEqual(server.adds.map((a) => a.keys.length), [8, 2]);
  await live.close(session);
});

const url = (gid, n) => `/${gid}/${n}.webp`;
async function seed(gid, pages = 3) {
  await api.meta.put({ galleryId: gid, numPages: pages, translated: false, sourceUrl: 'https://example.test/g/1' });
  for (let n = 1; n <= pages; n++) await api.pages.put(gid, n, new Blob([PNG(n)], { type: 'image/png' }), { key: url(gid, n), mediaId: gid });
}

test('a gallery\'s pages are stored as a translation of only those pages; translated and missing ones are skipped', async () => {
  useSettings({ ...SETTINGS, saveSnapshots: true });
  useServer();
  const gid = '1700000000101';
  await seed(gid, 4);
  await api.derived.putTranslation(gid, 4, { image: new Blob([WEBP(9)]), pipeline: { job: 'old' } });

  const first = await live.translatePages(gid, [url(gid, 1), url(gid, 2), url(gid, 4), '/nope/1.webp', url(gid, 1)]);
  assert.deepEqual(first.added, [url(gid, 1), url(gid, 2)]);
  assert.deepEqual(first.skipped, [{ url: url(gid, 4), reason: 'translated' }, { url: '/nope/1.webp', reason: 'not_stored' }]);
  assert.deepEqual(first.failed, []);
  const opened = server.opened.at(-1);
  assert.equal(opened.capture, null, 'snapshots on: pipeline data comes back');
  assert.equal(opened.source, 'https://example.test/g/1', 'the gallery\'s own address, as a gallery translation sends it');
  const job = Object.keys((await api.meta.get(gid)).translations)[0];
  assert.ok(job, 'the translation is recorded before any page names it');

  // Page 3 asked for later goes to the same session.
  const second = await live.translatePages(gid, [url(gid, 3), url(gid, 1)]);
  assert.equal(second.session, first.session);
  assert.deepEqual(second.added, [url(gid, 3), url(gid, 1)]);
  assert.equal(opens(), 1);
  assert.deepEqual(server.adds.at(-1).keys, [url(gid, 3)], 'page 1 waits already: not sent again');

  finish(url(gid, 1), 'image', { data: true });
  finish(url(gid, 2), 'study');
  let polled = await live.poll(first.session);
  assert.deepEqual(polled.done, [{ url: url(gid, 1) }, { url: url(gid, 2) }]);
  assert.deepEqual(polled.pending, [{ url: url(gid, 3), state: 'waiting' }]);
  const p1 = await api.pages.get(gid, 1), p2 = await api.pages.get(gid, 2);
  assert.deepEqual(new Uint8Array(await p1.translated.arrayBuffer()), WEBP(0));
  assert.equal(p1.pipeline.job, job);
  assert.equal(p1.own, job, 'pages asked for by themselves keep this translation\'s settings');
  assert.equal(p1.pipeline.regions[0].tr, 'hi', 'with the pipeline data, snapshots being on');
  assert.equal(p2.translatedLayers, true, 'a page that is its study layers');
  assert.equal(p2.bubbles[0].tr, 'Hi');
  assert.equal(await text(p2.studyBg), 'bg');
  assert.equal((await api.meta.get(gid)).translated, 'partial');

  finish(url(gid, 3));
  polled = await live.poll(first.session);
  assert.deepEqual(polled.done, [{ url: url(gid, 3) }]);
  const meta = await api.meta.get(gid);
  assert.equal(meta.translated, true, 'every page translated');
  assert.ok(job in meta.translations, 'the translation is kept while its pages refer to it');
  assert.deepEqual((await live.translatePages(gid, [url(gid, 1)])).skipped, [{ url: url(gid, 1), reason: 'translated' }]);
  assert.deepEqual(await platform.jobs.current(), [], 'no job is listed');
  await live.close(first.session);
});

test('a gallery\'s pages are not added while a translation of it runs; a page that shows another picture now is not kept', async () => {
  useSettings(SETTINGS);
  useServer();
  const gid = '1700000000102';
  await seed(gid, 2);
  await platform.translateResume.set({ gid, token: 'running', phase: 'polling', pendingUrls: [] });
  const busy = await live.translatePages(gid, [url(gid, 1)]);
  assert.deepEqual(busy.skipped, [{ url: url(gid, 1), reason: 'in_job' }]);
  assert.deepEqual(server.requests, []);
  await platform.translateResume.remove(gid, 'running');

  const { session } = await live.translatePages(gid, [url(gid, 1), url(gid, 2)]);
  assert.equal(server.opened.at(-1).capture, '0', 'snapshots off: no pipeline data');
  await api.pages.put(gid, 2, new Blob([PNG(42)], { type: 'image/png' }), { key: url(gid, 2), mediaId: gid });   // replaced meanwhile
  const sent = server.adds.length;
  assert.deepEqual((await live.translatePages(gid, [url(gid, 2)])).added, [url(gid, 2)], 'asked for again while it waits');
  assert.equal(server.adds.length, sent, 'not sent again: what waits is the picture read first');
  finish(url(gid, 1));
  finish(url(gid, 2));
  const polled = await live.poll(session);
  assert.deepEqual(polled.done, [{ url: url(gid, 1) }]);
  assert.deepEqual(polled.failed, [{ url: url(gid, 2), reason: 'changed' }]);
  assert.equal((await api.pages.get(gid, 2)).translated, undefined);
  assert.equal((await api.pages.get(gid, 1)).pipeline.regions, undefined, 'which translation made it, and nothing else');
  await live.close(session);
});

test('the agent\'s ops: pictures checked at the door, refusals with their code, a held picture there and back', async (t) => {
  const listeners = [];
  globalThis.window = { addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn); } };
  globalThis.location = new URL('http://localhost:5500/app/agent.html');
  const secret = 'live-test-pairing-secret-0123456789';
  localStorage.setItem('shiori:agentPairSecret', JSON.stringify(secret));
  await import('../js/agent.js');
  const replies = [];
  for (const fn of listeners) fn({ data: { __shioriAgentHello: true, secret }, origin: 'chrome-extension://abcdefghijklmnop',
    source: { postMessage: (msg, origin, transfer) => replies.push(transfer?.[0]) } });
  for (let i = 0; i < 50 && !replies.length; i++) await new Promise((r) => setTimeout(r, 10));
  const port = replies[0];
  assert.ok(port, 'paired');
  t.after(() => port.close());
  let id = 0;
  const call = (op, data) => new Promise((resolve) => {
    const mine = ++id;
    const on = (ev) => { if (ev.data?.id === mine) { port.removeEventListener('message', on); resolve(ev.data); } };
    port.addEventListener('message', on);
    port.start();
    port.postMessage({ id: mine, op, data });
  });

  useSettings(null);
  useServer();
  const unset = await call('translate_open', {});
  assert.equal(unset.ok, false);
  assert.equal(unset.code, 'not_set_up', 'a code the caller can act on');
  assert.deepEqual(server.requests, []);

  useSettings(SETTINGS);
  const opened = await call('translate_open', {});
  assert.equal(opened.ok, true);
  const { session } = opened.data;
  const away = await call('translate_add', { session, images: [{ key: 'a', dataUrl: 'https://example.test/a.png' }] });
  assert.equal(away.ok, false, 'a picture is bytes or a data URL, never an address to fetch');
  assert.match(away.error, /invalid picture/);
  assert.equal(away.code, undefined);
  assert.equal((await call('translate_add', { session, images: [{ key: '', bytes: PNG(1) }] })).ok, false);
  const added = await call('translate_add', { session, images: [{ key: 'a', bytes: PNG(1).buffer, mime: 'image/png' }, { key: 'b', dataUrl: dataUrl(PNG(2), 'image/png') }] });
  assert.deepEqual(added.data, { added: ['a', 'b'], failed: [] });
  assert.deepEqual(new Uint8Array(await server.adds.at(-1).images[1].arrayBuffer()), PNG(2), 'a data URL is sent as its bytes');
  finish('a');
  const polled = await call('translate_poll', { session });
  assert.deepEqual(polled.data.done.map((d) => d.key), ['a']);
  assert.deepEqual(polled.data.pending, [{ key: 'b', state: 'waiting' }]);
  assert.deepEqual((await call('translate_close', { session })).data, { ok: true });
  assert.equal((await call('translate_poll', { session })).code, 'no_session');
  assert.match((await call('translate_pages', { galleryId: 'x', urls: [] })).error, /invalid gallery id/);
});
