// translate-usage.test.mjs — an account's pages left: how they are said, which pages of a job fit
// them, and a gallery with more than are left (its first pages are sent, the rest left for later).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const CAPS = JSON.parse(readFileSync(new URL('./fixtures/capabilities.json', import.meta.url), 'utf8'));
const S = 'https://translate.test';

const api = await import('../js/api.js');
const { countdown, fullestWindow, getUsage, pagesAllowed, pagesThatFit, pageWeight, usageLine } = await import('../js/translate-usage.js');
const { startTranslation, pollTranslation } = await import('../js/translate.js');
const { translateResume } = await import('../js/platform.js');
const { migrateTranslateSettings } = await import('../js/translate-config.js');

const win = (window, limit, left, resets_in = 600) => ({ window, limit, used: limit - left, left, resets_in });
const usageOf = (left, windows, more = {}) => ({ plan: 'Basic', live: true, left, extra: 0, held: 0, windows,
  pagesPerJob: null, jobsAtOnce: null, megapixelsPerPage: null, ...more });
const say = { t: (key, vars) => `${key}${vars ? JSON.stringify(vars) : ''}`, count: String, lang: 'en' };

test('the line names the window that runs out first, and when it starts again', () => {
  assert.equal(usageLine(usageOf(42, [win('hour', 50, 42, 1390), win('day', 200, 150)]), say),
    'usage.left_hour{"n":"42"} · usage.resets{"time":"23:10"}');
  assert.equal(usageLine(usageOf(42, [win('hour', 50, 42, 1390)]), say, 10), 'usage.left_hour{"n":"42"} · usage.resets{"time":"23:00"}');
  assert.equal(usageLine(usageOf(3, [win('hour', 50, 42), win('day', 200, 3, 7325)]), say), 'usage.left_day{"n":"3"} · usage.resets{"time":"2:02:05"}');
  assert.equal(usageLine(usageOf(50, [win('hour', 50, 50, null)]), say), 'usage.left_hour{"n":"50"}', 'nothing used: nothing to wait for');
  assert.equal(usageLine(usageOf(null, []), say), '');
  assert.equal(usageLine(null, say), '');
  assert.equal(fullestWindow(usageOf(0, [win('hour', 5, 0, 60), win('day', 9, 0, 9000)])).window, 'day', 'the hour starting again would give no page');
});

test('a time to come, to the second under two days and then in days', () => {
  assert.deepEqual([0, 7, 247, 3600, 172799, 172800, 2500000].map((s) => countdown(s, 'en')),
    ['0:00', '0:07', '4:07', '1:00:00', '47:59:59', '2 days', '28 days']);
  assert.equal(countdown(-5, 'en'), '0:00');
});

test('the first pages that fit, one that needs none always', () => {
  const left = (n, more) => usageOf(n, [win('hour', 50, n)], more);
  assert.deepEqual(pagesThatFit(left(2), [1, 1, 1]), [true, true, false]);
  assert.deepEqual(pagesThatFit(left(2), [1, 2, 1]), [true, false, false], 'none after the first that does not fit: a job has no gap');
  assert.deepEqual(pagesThatFit(left(0), [0, 1, 0]), [true, false, true]);
  assert.deepEqual(pagesThatFit(left(9, { pagesPerJob: 1 }), [1, 1]), [true, false]);
  assert.deepEqual(pagesThatFit(usageOf(null, []), [1, 9]), [true, true]);
  assert.equal(pagesAllowed(null), Infinity);
  assert.equal(pageWeight(usageOf(5, [], { megapixelsPerPage: 6 }), { w: 1000, h: 20000 }), 4);
  assert.equal(pageWeight(usageOf(5, [], { megapixelsPerPage: 6 }), undefined), 1);
  assert.equal(pageWeight(usageOf(5, []), { w: 1000, h: 20000 }), 1);
});

// ── A gallery with more pages than are left ──────────────────────────────────────────────────
const BASE = migrateTranslateSettings({ serverUrl: S, serverToken: 'shiori_k' });
const SETTINGS = { ...BASE, params: { ...BASE.params, 'translator.translator': 'sugoi' } };
const BUILDS = { prepare: 'p1', detect: 'd1', ocr: 'o1', merge: 'm1', translate: 't1', mask: 'k1', inpaint: 'i1', bubbles: 'b1', render: 'r1' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const text = (value) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
const frame = (status, data) => { const out = new Uint8Array(5 + data.length); out[0] = status; new DataView(out.buffer).setUint32(1, data.length); out.set(data, 5); return [...out]; };

let server;
globalThis.fetch = async (url, init = {}) => (await server.routes[new URL(url).pathname]?.(init)) ?? new Response('not found', { status: 404 });
function useServer(usage, { refuse = null } = {}) {
  server = { sent: [], keys: [], routes: {
    '/capabilities': () => json(CAPS),
    '/usage': (init) => { server.keys.push(init.headers['X-Access-Token']); return usage === undefined ? null : json(usage); },
    '/translate/gallery/resolve': (init) => json({ config: JSON.parse(init.body.get('config')), builds: BUILDS, fields: {}, signature: 'sig' }),
    '/translate/gallery/cancel': () => json({ ok: true }),
    '/translate/gallery/start': async (init) => {
      const form = init.body;
      if (refuse) return json(refuse.body, refuse.status);
      server.sent.push({ total: Number(form.get('total')), names: await Promise.all(form.getAll('image').map((b) => b.text())) });
      return json({ token: form.get('job_token'), started: true });
    },
    '/translate/gallery/poll': (init) => {
      const token = text(init.body.get('job_token')), n = server.sent[0].total, out = [];
      for (let i = 0; i < n; i++) {
        const image = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, i]), head = new Uint8Array(1 + token.length + 4);
        head[0] = token.length; head.set(token, 1); new DataView(head.buffer).setUint32(1 + token.length, i);
        out.push(...frame(5, new Uint8Array([...head, ...image])));
      }
      return new Response(new Uint8Array([...frame(7, text({ cursor: n, status: 'done', done: n, total: n })), ...out, ...frame(0, text({ count: n, failed: [] }))]));
    },
  } };
}
// The Desktop contract persists these fixtures in folders with numeric gallery IDs.
async function seed(gid, pages) {
  await api.meta.put({ galleryId: gid, numPages: pages, translated: false });
  // (Real bytes of an accepted type, so nothing is made over for the upload.)
  for (let n = 1; n <= pages; n++) await api.pages.put(gid, n, new Blob([new Uint8Array([0xff, 0xd8, 0xff]), `${n}`]), { key: `/${gid}/${n}.jpg`, mediaId: gid });
}
const numbers = (names) => names.map((name) => Number(name.replace(/\D/g, '')));

test('its first pages are translated and counted alone; the rest the next time', async () => {
  const gid = '1790000000321';
  await seed(gid, 5);
  useServer(usageOf(3, [win('hour', 50, 3)]));
  const said = [];
  await startTranslation(gid, SETTINGS, (m) => said.push(m));
  assert.deepEqual(server.keys, ['shiori_k']);
  assert.equal(server.sent[0].total, 3);
  assert.deepEqual(numbers(server.sent[0].names), [1, 2, 3]);
  assert.equal(said[0].done, 0, 'the two left out are not told as done');
  await pollTranslation(gid, (m) => said.push(m));
  const end = said.at(-1);
  assert.deepEqual([end.status, end.done, end.total, end.failed, end.rest], ['done', 3, 5, 0, 2]);
  assert.equal((await api.meta.get(gid)).translated, 'partial');

  useServer(usageOf(50, [win('hour', 50, 50, null)]));
  await startTranslation(gid, SETTINGS, () => {});
  assert.deepEqual(numbers(server.sent[0].names), [4, 5]);
  said.length = 0;
  await pollTranslation(gid, (m) => said.push(m));
  assert.deepEqual([said.at(-1).done, said.at(-1).rest], [5, undefined]);
  assert.equal((await api.meta.get(gid)).translated, true);
});

test('with none left nothing is sent, and it says so', async () => {
  const gid = '1790000000322';
  await seed(gid, 2);
  useServer(usageOf(0, [win('hour', 50, 0)]));
  const said = [];
  await startTranslation(gid, SETTINGS, (m) => said.push(m));
  assert.equal(server.sent.length, 0);
  assert.deepEqual([said.at(-1).status, said.at(-1).errorKey], ['error', 'usage.limit_reached']);
  assert.equal(await translateResume.get(gid), null, 'no job is left behind');
});

test('a re-run is every page or none: it could not go on where it stopped', async () => {
  const gid = '1790000000323';
  await seed(gid, 4);
  useServer(usageOf(3, [win('hour', 50, 3)]));
  const said = [];
  await startTranslation(gid, SETTINGS, (m) => said.push(m), { forceFrom: 'translate' });
  assert.equal(server.sent.length, 0);
  assert.equal(said.at(-1).errorKey, 'usage.limit_reached');
});

test('a server that keeps no count, or limits nothing, is sent everything', async () => {
  const gid = '1790000000324';
  await seed(gid, 4);
  for (const usage of [undefined, null, usageOf(null, [])]) {
    useServer(usage);
    await startTranslation(gid, SETTINGS, () => {});
    assert.equal(server.sent[0].total, 4);
    await translateResume.remove(gid);
  }
  assert.equal(await getUsage(S, SETTINGS).then((u) => u.left), null);
});

test('a limit the server refuses by is told in the app\'s words', async () => {
  const gid = '1790000000325';
  await seed(gid, 2);
  for (const [code, key] of [['pages', 'usage.limit_reached'], ['spending', 'err.limit_spending'], ['jobs_at_once', 'err.limit_at_once'],
    ['pages_per_job', 'err.limit_job'], ['no_pipeline', 'err.no_pipeline'], ['busy', 'err.server_busy'], ['other', undefined]]) {
    useServer(null, { refuse: { status: 429, body: { detail: 'in English', code } } });
    const said = [];
    await startTranslation(gid, SETTINGS, (m) => said.push(m));
    assert.deepEqual([said.at(-1).status, said.at(-1).error, said.at(-1).errorKey], ['error', 'in English', key], code);
  }
});
