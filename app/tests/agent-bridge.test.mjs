// agent-bridge.test.mjs — the privileged bridge serves only a paired session: an unpaired or
// wrong-origin caller gets no reply at all, ops travel only on the dedicated MessagePort, and
// the kv surface never exposes credentials or the pairing capability itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';

class SilentBroadcastChannel {
  constructor(name) { this.name = name; this.onmessage = null; }
  postMessage() {}
  close() {}
}
globalThis.BroadcastChannel = SilentBroadcastChannel;

const _store = new Map();
globalThis.localStorage = {
  getItem: (k) => (_store.has(k) ? _store.get(k) : null),
  setItem: (k, v) => _store.set(k, String(v)),
  removeItem: (k) => _store.delete(k),
};

const _listeners = [];
globalThis.window = { addEventListener: (type, fn) => { if (type === 'message') _listeners.push(fn); } };
globalThis.window.parent = globalThis.window;
globalThis.location = new URL('http://localhost:5500/app/agent.html');

await import('../js/agent.js');

const dispatch = (event) => { for (const fn of _listeners) fn(event); };
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const SECRET = 'test-pairing-secret-0123456789abcdef';
const EXT_ORIGIN = 'chrome-extension://abcdefghijklmnop';
_store.set('shiori:agentPairSecret', JSON.stringify(SECRET));

const _openPorts = [];
test.after(() => { for (const p of _openPorts) { try { p.close(); } catch {} } });

function hello(origin, secret) {
  const replies = [];
  dispatch({
    data: { __shioriAgentHello: true, secret },
    origin,
    source: { postMessage: (msg, tgt, transfer) => replies.push({ msg, tgt, port: transfer?.[0] }) },
  });
  return replies;
}

function callOverPort(port, op, data) {
  return new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1e9);
    const onMsg = (ev) => {
      if (ev.data?.id !== id) return;
      port.removeEventListener('message', onMsg);
      resolve(ev.data);
    };
    port.addEventListener('message', onMsg);
    port.start?.();
    port.postMessage({ id, op, data });
    setTimeout(() => reject(new Error('no reply')), 2000);
  });
}

test('a wrong-origin caller gets no session even with the right secret', async () => {
  const replies = hello('https://evil.example.com', SECRET);
  await tick();
  assert.equal(replies.length, 0);
});

test('a wrong secret gets silence', async () => {
  const replies = hello(EXT_ORIGIN, 'not-the-secret-aaaaaaaaaaaaaaaa');
  await tick();
  assert.equal(replies.length, 0);
});

test('legacy ambient op messages are never answered', async () => {
  const replies = [];
  dispatch({
    data: { __shioriAgent: true, id: 1, op: 'kv_get', data: { keys: ['apiKey'] } },
    origin: EXT_ORIGIN,
    source: { postMessage: (msg) => replies.push(msg) },
  });
  await tick();
  assert.equal(replies.length, 0);
});

test('the paired session works over its port, and kv is allowlisted', async () => {
  _store.set('shiori:apiKey', JSON.stringify('k-123'));
  _store.set('shiori:translateSettings', JSON.stringify({ serverUrl: 'http://x', token: 'hush' }));

  const replies = hello(EXT_ORIGIN, SECRET);
  await tick();
  assert.equal(replies.length, 1);
  assert.ok(replies[0].msg.__shioriAgentPaired);
  assert.equal(replies[0].tgt, EXT_ORIGIN);
  const port = replies[0].port;
  assert.ok(port, 'a MessagePort must be transferred');
  _openPorts.push(port);

  const kv = await callOverPort(port, 'kv_get', { keys: ['apiKey', 'translateSettings', 'agentPairSecret', 'cacheEnabled'] });
  assert.equal(kv.ok, true);
  assert.equal(kv.data.apiKey, 'k-123');
  assert.equal(kv.data.translateSettings, undefined, 'credentials must not be readable');
  assert.equal(kv.data.agentPairSecret, undefined, 'the pairing capability must not be readable');

  const has = await callOverPort(port, 'kv_has', { keys: ['translateSettings', 'agentPairSecret'] });
  assert.deepEqual(has.data, { translateSettings: true }, 'presence only, and never for the pairing secret');

  await callOverPort(port, 'kv_set', { values: { cacheEnabled: true, countsRepaired: 'evil', agentPairSecret: 'stolen' } });
  assert.equal(_store.get('shiori:cacheEnabled'), 'true');
  assert.equal(_store.has('shiori:countsRepaired'), false, 'non-allowlisted keys are dropped');
  assert.equal(JSON.parse(_store.get('shiori:agentPairSecret')), SECRET, 'the secret cannot be overwritten');

  const bad = await callOverPort(port, 'delete_gallery', { galleryId: '"><svg onload=alert(1)>' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /invalid gallery id/);

  const largeRoster = Array.from({ length: 501 }, (_, i) => ({ id: String(i + 1) }));
  largeRoster[500].id = 'invalid-child';
  const checkedLargeRoster = await callOverPort(port, 'meta_put', {
    meta: { galleryId: '123', chapters: largeRoster },
  });
  assert.equal(checkedLargeRoster.ok, false);
  assert.match(checkedLargeRoster.error, /invalid gallery id/,
    'a roster above the per-message batch size must still validate every chapter id');

  const oversizedRoster = await callOverPort(port, 'meta_put', {
    meta: { galleryId: '123', chapters: Array.from({ length: 2001 }, (_, i) => ({ id: String(i + 1) })) },
  });
  assert.equal(oversizedRoster.ok, false);
  assert.match(oversizedRoster.error, /chapters exceeds the allowed size/);
});

test('a metadata write over the bridge keeps the record of how the gallery was translated', async () => {
  const api = await import('../js/api.js');
  const metaPut = api.meta.put, metaGet = api.meta.get;
  const translations = { j1: { at: 1, config: { render: { renderer: 'shiori_v2' } }, builds: { render: 'r1' } } };
  await metaPut({ galleryId: '4242', title: { english: 'Old', japanese: '', pretty: 'Old' }, tags: [], translations });

  const replies = hello(EXT_ORIGIN, SECRET);
  await tick();
  const port = replies[0].port;
  _openPorts.push(port);
  const res = await callOverPort(port, 'meta_put', { meta: { galleryId: '4242', title: { english: 'Fresh', japanese: '', pretty: 'Fresh' }, tags: [] } });
  assert.equal(res.ok, true);
  const meta = await metaGet('4242');
  assert.equal(meta.title.english, 'Fresh');
  assert.deepEqual(meta.translations, translations);
});

test('a metadata write over the bridge keeps the gallery a favorite — the person\'s own mark, not its metadata', async () => {
  const api = await import('../js/api.js');
  const metaPut = api.meta.put, metaGet = api.meta.get;
  await metaPut({ galleryId: '4343', title: { english: 'Old', japanese: '', pretty: 'Old' }, tags: [] });
  await api.personal.favorite('4343', true);

  const replies = hello(EXT_ORIGIN, SECRET);
  await tick();
  const port = replies[0].port;
  _openPorts.push(port);
  const res = await callOverPort(port, 'meta_put', { meta: { galleryId: '4343', title: { english: 'Fresh', japanese: '', pretty: 'Fresh' }, tags: [] } });
  assert.equal(res.ok, true);
  assert.equal((await api.personal.get('4343')).favorite, true);
  assert.equal((await metaGet('4343')).favorite, undefined, 'never in the metadata');
});

async function session() {
  const replies = hello(EXT_ORIGIN, SECRET);
  await tick();
  const port = replies[0].port;
  _openPorts.push(port);
  return port;
}
const pageBytes = () => new Uint8Array([1, 2, 3]).buffer;

test('source resolution and cached-page reads keep identical IDs on different sources separate', async () => {
  const port = await session();
  const sid = '910099';
  const resolve = async source => {
    const reply = await callOverPort(port, 'resolve_gid', { source, sourceRef: sid });
    assert.equal(reply.ok, true);
    return reply.data.gid;
  };
  const a = await resolve('source-a');
  const b = await resolve('source-b');
  assert.notEqual(a, b);
  const batch = await callOverPort(port, 'resolve_gids', { source: 'source-b', sourceRefs: [sid, '910100', sid] });
  assert.equal(batch.ok, true);
  assert.equal(batch.data.gids[0], b);
  assert.equal(batch.data.gids[2], b);
  assert.notEqual(batch.data.gids[1], b);
  for (const [galleryId, source, value] of [[a, 'source-a', 1], [b, 'source-b', 2]]) {
    const reply = await callOverPort(port, 'store_page', {
      galleryId, pageNum: 1, url: `saved://${source}/${sid}/1.jpg`,
      bytes: new Uint8Array([value]).buffer, mime: 'image/jpeg',
      meta: { galleryId, sourceId: sid, source, title: { english: 'Same title' } },
    });
    assert.equal(reply.ok, true);
  }
  for (const [source, expected] of [['source-a', 'data:image/jpeg;base64,AQ=='], ['source-b', 'data:image/jpeg;base64,Ag==']]) {
    const all = await callOverPort(port, 'gallery_pages', { galleryId: sid, source });
    assert.equal(all.ok, true);
    assert.equal(all.data.pages[0].dataUrl, expected);
    const window = await callOverPort(port, 'pages_window', { galleryId: sid, source, startPage: 1, endPage: 1 });
    assert.equal(window.ok, true);
    assert.equal(window.data.pages[0].dataUrl, expected);
    const images = await callOverPort(port, 'images_batch', { galleryId: sid, source, queries: [{ url: 'query', pageNum: 1 }] });
    assert.equal(images.ok, true);
    assert.equal(images.data.results.query, expected, 'page-number fallback stays within the source');
  }
  assert.equal((await callOverPort(port, 'resolve_gid', { sourceRef: sid })).ok, false);
  assert.equal((await callOverPort(port, 'gallery_pages', { galleryId: sid })).ok, false);
  const internal = await callOverPort(port, 'gallery_pages', { galleryId: a });
  assert.equal(internal.ok, true);
  assert.equal(internal.data.pages[0].dataUrl, 'data:image/jpeg;base64,AQ==');
});

test('a source whose references are not numbers resolves and serves its galleries; markup never passes', async () => {
  const port = await session();
  const ref = '7d3f0c2e-41b5-4c8a-9e6f-2b1a0d9c8e7f';
  const first = await callOverPort(port, 'resolve_gid', { source: 'source-c', sourceRef: ref });
  assert.equal(first.ok, true);
  assert.match(first.data.gid, /^\d+$/, 'the gallery id is still the app’s own');
  const batch = await callOverPort(port, 'resolve_gids', { source: 'source-c', sourceRefs: [ref, 'ab12-cd34'] });
  assert.equal(batch.data.gids[0], first.data.gid);
  const galleryId = first.data.gid;
  await callOverPort(port, 'store_page', { galleryId, pageNum: 1, url: `saved://source-c/${ref}/1.jpg`, bytes: new Uint8Array([3]).buffer, mime: 'image/jpeg' });
  const images = await callOverPort(port, 'images_batch', { galleryId: ref, source: 'source-c', queries: [{ url: 'q', pageNum: 1 }] });
  assert.equal(images.data.results.q, 'data:image/jpeg;base64,Aw==');
  for (const bad of ['"><svg onload=alert(1)>', '../../etc', 'a b', '', '-lead', 'x'.repeat(129)]) {
    assert.equal((await callOverPort(port, 'resolve_gid', { source: 'source-c', sourceRef: bad })).ok, false, bad);
    assert.equal((await callOverPort(port, 'gallery_pages', { galleryId: bad, source: 'source-c' })).ok, false, bad);
  }
  assert.match((await callOverPort(port, 'resolve_gid', { source: 'source-c', sourceRef: '1234567890123' })).error, /internal id space/);
});

test("a page can carry its own gallery's metadata — never another gallery's", async () => {
  const api = await import('../js/api.js');
  const metaPut = api.meta.put, metaGet = api.meta.get, galleryGet = api.galleries.get;
  await metaPut({ galleryId: '5151' });   // a placeholder the user already favorited
  await api.personal.favorite('5151', true);
  const port = await session();
  const title = { english: 'Arrived', japanese: '', pretty: 'Arrived' };

  const res = await callOverPort(port, 'store_page', {
    galleryId: '5151', url: 'src://5151/1.jpg', pageNum: 1, bytes: pageBytes(), mime: 'image/jpeg',
    meta: { galleryId: '5151', title, tags: [] },
  });
  assert.equal(res.ok, true);
  assert.equal(res.data.metaStored, true, 'the caller learns the metadata was taken');
  const meta = await metaGet('5151');
  assert.equal(meta.title.english, 'Arrived');
  assert.equal((await galleryGet('5151')).favorite, true, 'the favorite stays, as with meta_put');
  assert.equal((await galleryGet('5151')).count, 1);

  const crossed = await callOverPort(port, 'store_page', {
    galleryId: '5152', url: 'src://5152/1.jpg', pageNum: 1, bytes: pageBytes(), mime: 'image/jpeg',
    meta: { galleryId: '5151', title, tags: [] },
  });
  assert.equal(crossed.ok, false);
  assert.match(crossed.error, /another gallery/);
  assert.equal(await galleryGet('5152'), null, 'nothing is stored when the metadata is refused');
});

test('prune_pages keeps only the named pages, and never empties a gallery', async () => {
  const api = await import('../js/api.js');
  const getGalleryImageRecords = api.pages.all, galleryGet = api.galleries.get;
  const port = await session();
  for (const n of [1, 2, 3]) {
    await callOverPort(port, 'store_page', { galleryId: '5253', url: `src://5253/${n}.jpg`, pageNum: n, bytes: pageBytes(), mime: 'image/jpeg' });
  }
  const res = await callOverPort(port, 'prune_pages', { galleryId: '5253', keepUrls: ['src://5253/1.jpg', 'src://5253/2.jpg'] });
  assert.equal(res.ok, true);
  assert.equal(res.data.removed, 1);
  assert.deepEqual((await getGalleryImageRecords('5253')).map(r => r.url).sort(), ['src://5253/1.jpg', 'src://5253/2.jpg']);
  assert.equal((await galleryGet('5253')).count, 2);

  const empty = await callOverPort(port, 'prune_pages', { galleryId: '5253', keepUrls: [] });
  assert.equal(empty.ok, false);
  assert.match(empty.error, /empty/);
  assert.equal((await galleryGet('5253')).count, 2);
});

// A source's series sync that moves ownership (a new first chapter appeared) arrives as one batch:
// the old owner becomes a chapter, every chapter points at the new owner. Applied in any order, the
// library ends with one whole series.
test('a series sync that moves ownership leaves one whole series', async () => {
  const api = await import('../js/api.js');
  const { checkInvariants } = await import('../js/library-check.js');
  const port = await session();
  const ids = ['6001', '6002', '6003', '6004'];
  for (const gid of ids) {
    await callOverPort(port, 'store_page', { galleryId: gid, url: `src://${gid}/1.jpg`, pageNum: 1, bytes: pageBytes(), mime: 'image/jpeg',
      meta: { galleryId: gid, title: { english: gid, japanese: '', pretty: '' }, tags: [] } });
  }
  const ref = (gid) => ({ id: gid, title: gid });
  const roster = (owner, members) => [
    { galleryId: owner, patch: { parentId: null, chapters: members.map(ref) } },
    ...members.filter(g => g !== owner).map(g => ({ galleryId: g, patch: { parentId: owner, chapters: null } })),
  ];
  await callOverPort(port, 'gallery_batch', { mutations: roster('6002', ['6002', '6003', '6004']) });
  // 6001 is the new first chapter: the old owner's patch comes last in the batch.
  const moved = roster('6001', ids);
  const res = await callOverPort(port, 'gallery_batch', { mutations: [moved[0], ...moved.slice(2), moved[1]] });
  assert.equal(res.ok, true);
  assert.deepEqual((await api.meta.get('6001')).chapters.map(c => c.id), ids);
  for (const gid of ids.slice(1)) assert.equal((await api.meta.get(gid)).parentId, '6001', gid);
  const errors = checkInvariants(await api.maintenance.integritySnapshot()).violations.filter(v => v.severity === 'error' && ids.includes(v.gid));
  assert.deepEqual(errors, []);
});

test('the agent says where its library is, so its embedder can reach that library itself', async (t) => {
  const port = await session();
  // (Run as the desktop app's window — npm run test:desktop — this is a site's agent.)
  const desktopWindow = globalThis.shioriDesktop;
  delete globalThis.shioriDesktop;
  t.after(() => { if (desktopWindow) globalThis.shioriDesktop = desktopWindow; });
  assert.deepEqual((await callOverPort(port, 'library_location', {})).data, { kind: 'browser' });
  _store.set('shiori:libraryLocation', JSON.stringify({ kind: 'desktop', url: 'http://127.0.0.1:47153', token: 'site-token-0123456789abcdef' }));
  try {
    assert.deepEqual((await callOverPort(port, 'library_location', {})).data,
      { kind: 'desktop', url: 'http://127.0.0.1:47153', token: 'site-token-0123456789abcdef' });
    _store.set('shiori:libraryFallback', JSON.stringify({ since: Date.now() }));
    assert.deepEqual((await callOverPort(port, 'library_location', {})).data, { kind: 'browser' },
      'continuing in the browser for now, the library is this browser\'s');
    _store.delete('shiori:libraryFallback');
    _store.set('shiori:libraryLocation', JSON.stringify({ kind: 'desktop', url: location.origin, token: 'window-token-0123456789abcdef' }));
    assert.deepEqual((await callOverPort(port, 'library_location', {})).data, { kind: 'here' },
      'at the desktop app\'s own address, this agent holds the library itself');
  } finally {
    _store.delete('shiori:libraryLocation');
    _store.delete('shiori:libraryFallback');
  }
});

test('every call the app\'s own code makes of the library for a source is one the embedder may make', async () => {
  const of = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const listed = of('../js/agent.js').match(/const LIBRARY = \{[\s\S]*?\n\};/)[0];
  const allowed = new Set([...listed.matchAll(/^ {2}'(\w+\.\w+)':/gm)].map((m) => m[1]));
  const code = ['../js/browse-read.js', '../js/browse-series.js', '../../src/installed/reading.ts', '../../src/installed/downloads.ts'].map(of).join('\n');
  const used = new Set([...code.matchAll(/\blibrary\.(\w+\.\w+)\(/g)].map((m) => m[1]));
  assert.ok(used.size > 15, 'the calls are found');
  assert.deepEqual([...used].filter((name) => !allowed.has(name)), []);
});

test('a source\'s library calls: those listed and no other, a gallery never deleted, its series\' fields never set', async () => {
  const port = hello(EXT_ORIGIN, SECRET);
  await tick();
  _openPorts.push(port[0].port);
  const call = (name, ...args) => callOverPort(port[0].port, 'library', { call: name, args });
  for (const name of ['galleries.delete', 'pages.delete', 'series.delete', 'kv.get', 'constructor', '__proto__', 'galleries']) {
    const said = await call(name, '123');
    assert.equal(said.ok, false, name);
    assert.match(said.error, /unknown library call/, name);
  }
  const refused = [
    [['galleries.mutate', '123', { parentId: '4' }], /series/], [['galleries.create', '123', { chapters: [] }], /invalid gallery/],
    [['galleries.create', '"><svg>', {}], /invalid gallery id/], [['galleries.resolveSource', '1234567890123', 'example.org'], /collides/],
    [['galleries.makeSource', 'example.org', [{ ref: '1234567890123', meta: {} }]], /collides/],
    [['pages.put', '123', 1, 'not a picture', { key: 'https://img.example.org/1.png' }], /invalid page/], [['covers.put', '123', 'x'], /invalid cover/],
    [['series.attach', '123', [{ id: '<b>' }]], /invalid gallery id/], [['series.resolve', '<b>'], /invalid gallery id/],
    [['series.setVersions', '123', { add: [{ version: 'Mine' }] }], /invalid language/],
  ];
  for (const [args, why] of refused) {
    const said = await call(...args);
    assert.equal(said.ok, false, args[0]);
    assert.match(said.error, why, args[0]);
  }
});
