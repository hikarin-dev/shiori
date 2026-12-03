// source-fetch-served.test.mjs — the requests of the app's built-in sources, made for a page over its library
// connection (server.js 'sourceFetch'): for every page of the library — one at the server's address let in with no
// token, the app's window, a site's tab and a page a site's token was handed to — only where the app offers it, and
// the question a site's page asks first ('fetchesSources'). A site's page asks the app it is connected to once per
// connection (desktop-backend.js): an app that refuses the question (an older one) makes none for it. Then the real
// thing in a browser: the app at the server's address, a page handed a site's token and a site's own page have
// something to browse, their requests reach the app's fetcher and come back whole, and a site's page offers no
// sign-in; a site's page whose app makes none has no Browse and asks nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket, { WebSocketServer } from 'ws';
import { builtSite } from '../../build/built.mjs';
import { startServer as serveSite, chromePath, launch, openPage, until } from '../../app/tests/browser/harness.mjs';
import { SOURCES } from '../../app/js/sources/registry.js';
import { DESKTOP_PORTS } from '../../app/js/library-location.js';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { startServer } = await import('../server/server.js');
const { wire } = await import('../server/shared.js');

const SITE = 'https://shiori.example', APP = 'shiori-app://shiori';
const WINDOW_TOKEN = 'window-token-0123456789abcdef', SITE_TOKEN = 'site-token-0123456789abcdef';
const sites = new Set([SITE]);   // (the site's page served in the browser test joins it)
const clients = { tokenFor: (o) => (sites.has(o) ? SITE_TOKEN : null), siteOf: (k) => (k === SITE_TOKEN ? SITE : null), approve: async () => null };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-source-fetch-'));
const library = await new Library({ dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'library') }).open();
const BYTES = Uint8Array.from({ length: 300 }, (_, i) => i % 251);
const asked = [];
// The app's fetcher, stood in for: it answers every request with the same bytes, and fails where asked to.
const sourceFetch = async (sourceId, request) => {
  asked.push([sourceId, request]);
  if (request.url.endsWith('/refused')) throw new Error(`refused: ${sourceId} may not reach ${request.url}`);
  return { status: request.url.endsWith('/missing') ? 404 : 200, url: `${request.url}?seen`, headers: { 'content-type': 'image/png' }, body: BYTES.buffer.slice(0) };
};
const server = await startServer({ library, token: WINDOW_TOKEN, origins: [APP], clients, sourceFetch });
const bare = await startServer({ library, token: WINDOW_TOKEN, origins: [APP], clients });
let browser = null;
test.after(async () => { await browser?.close(); await server.close(); await bare.close(); library.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function connect(port, origin, key) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws${key ? `?k=${encodeURIComponent(key)}` : ''}`, { origin });
  ws.replies = new Map();
  ws.on('message', (data) => { const msg = wire.decode(data); if (!msg.push) ws.replies.get(msg.id)?.(msg); });
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  return ws;
}
let seq = 0;
async function call(ws, op, ...args) {
  const id = ++seq;
  const reply = new Promise((resolve) => ws.replies.set(id, resolve));
  ws.send(await wire.encode({ id, op, args }));
  return reply;
}
const REQUEST = { url: 'https://stand-in.test/1.png', headers: { referer: 'https://stand-in.test/' } };

test('every page of the library has a source\'s request made — at the server\'s address, the app\'s window, a site\'s tab, a page handed a site\'s token: its answer whole, a failure as one', async () => {
  const pages = { served: await connect(server.port, server.url, ''), window: await connect(server.port, APP, WINDOW_TOKEN),
    tab: await connect(server.port, SITE, SITE_TOKEN), handed: await connect(server.port, server.url, SITE_TOKEN) };
  try {
    for (const [name, ws] of Object.entries(pages)) {
      assert.equal((await call(ws, 'fetchesSources')).result, true, `${name}: the app says it makes them`);
      asked.length = 0;
      const reply = await call(ws, 'sourceFetch', 'stand-in', REQUEST);
      assert.equal(reply.ok, true, name);
      const { body, ...rest } = reply.result;
      assert.deepEqual(rest, { status: 200, url: 'https://stand-in.test/1.png?seen', headers: { 'content-type': 'image/png' } }, name);
      assert.deepEqual(new Uint8Array(await body.arrayBuffer()), BYTES, `${name}: the bytes as they came`);
      assert.deepEqual(asked, [['stand-in', REQUEST]], `${name}: the source and the request as the page gave them`);
      assert.equal((await call(ws, 'sourceFetch', 'stand-in', { url: 'https://stand-in.test/missing' })).result.status, 404, `${name}: an answer of the source's, whatever it says`);
      const failed = await call(ws, 'sourceFetch', 'stand-in', { url: 'https://elsewhere.test/refused' });
      assert.deepEqual([failed.ok, failed.error.code, failed.error.message], [false, 'aborted', 'refused: stand-in may not reach https://elsewhere.test/refused'], `${name}: the fetcher's refusal`);
    }
    // What a site may do is otherwise as it was: the library's folders stay the app's own pages' to change.
    assert.deepEqual((await call(pages.tab, 'folderAdd', path.join(dir, 'elsewhere'))).error?.code, 'invalid');
  } finally { for (const ws of Object.values(pages)) ws.close(); }
});

test('a server not offered a fetcher says it makes none and refuses them, nothing asked', async () => {
  const tab = await connect(bare.port, SITE, SITE_TOKEN);
  const served = await connect(bare.port, bare.url, '');
  try {
    asked.length = 0;
    for (const ws of [tab, served]) {
      assert.equal((await call(ws, 'fetchesSources')).result, false);
      const reply = await call(ws, 'sourceFetch', 'stand-in', REQUEST);
      assert.deepEqual([reply.ok, reply.error?.code], [false, 'invalid']);
    }
    assert.deepEqual(asked, []);
  } finally { tab.close(); served.close(); }
});

test('a site\'s page asks the app it is connected to, once per connection: one that refuses the question makes none; asked again as it comes back', async () => {
  // An older app stood in for: every operation refused as one it doesn't have, until it is "updated".
  let updated = false;
  const questions = [];
  const older = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  older.on('connection', (ws) => ws.on('message', async (data) => {
    const { id, op } = wire.decode(data);
    if (op === 'fetchesSources') questions.push(updated);
    ws.send(await wire.encode(op === 'fetchesSources' && updated ? { id, ok: true, result: true } : { id, ok: false, error: { code: 'invalid', message: `no operation ${op}` } }));
  }));
  await new Promise((resolve) => older.on('listening', resolve));
  const url = `http://127.0.0.1:${older.address().port}`;
  const store = new Map([['shiori:libraryLocation', JSON.stringify({ kind: 'desktop', url, token: SITE_TOKEN })]]);
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const backend = await import('../../app/js/desktop-backend.js?older');
  const told = [];
  backend.watchSourceFetch(() => told.push(backend.sourceFetchOffered()));
  try {
    assert.equal(typeof backend.sourceFetch, 'function', 'a site\'s page is offered the requests');
    assert.equal(backend.sourceFetchOffered(), null, 'not known until the app answers');
    await new Promise((resolve) => { const off = backend.watchSourceFetch(() => { off(); resolve(); }); });
    assert.deepEqual([backend.sourceFetchOffered(), questions], [false, [false]], 'refused: none');
    backend.sourceFetchOffered(); backend.sourceFetchOffered();
    assert.equal(questions.length, 1, 'asked once on the connection');
    // The app goes and comes back, now one that makes them.
    updated = true;
    for (const ws of older.clients) ws.terminate();
    await new Promise((resolve) => { const off = backend.watchSourceFetch(() => { off(); resolve(); }); });
    assert.deepEqual([backend.sourceFetchOffered(), questions, told], [true, [false, true], [false, true]]);
  } finally {
    delete globalThis.localStorage;
    for (const ws of older.clients) ws.terminate();
    await new Promise((resolve) => older.close(resolve));
  }
});

test('in a browser: the app at the server\'s address, a page handed a site\'s token and a site\'s own page browse through the app, no sign-in offered on the site; a site whose app makes none has no Browse and asks nothing', async (t) => {
  if (!chromePath()) return t.skip('Chrome not found (set CHROME_PATH)');
  // A page knows it is the desktop app's by its port (library-location.js): one of the app's own, the last
  // of them first, away from an app running on this computer.
  const server = await startServer({ library, token: WINDOW_TOKEN, ports: [...DESKTOP_PORTS].reverse(), webRoot: builtSite(), origins: [APP], clients, sourceFetch });
  const { server: site, origin: siteOrigin } = await serveSite();
  sites.add(siteOrigin);
  t.after(async () => { site.close(); await server.close(); });
  browser = await launch();

  // The rows of Browse ask their sources through the app.
  async function browses(page, what) {
    await page.waitForSelector('#browseBtn');
    asked.length = 0;
    await page.click('#browseBtn');
    await until(page, () => location.pathname === '/browse' && document.querySelectorAll('.browse-row').length > 0, null, { what: `${what}: Browse` });
    for (let i = 0; i < 100 && !asked.length; i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(asked.length > 0 && asked.every(([id]) => SOURCES.some((s) => s.id === id)), `${what}: the rows' requests reach the app (${asked.length})`);
  }

  const page = await openPage(browser, server.url);
  await page.goto(`${server.url}/library`, { waitUntil: 'load' });
  await page.waitForSelector('#browseBtn');
  asked.length = 0;
  const answer = await page.evaluate(async (request) => {
    const { sources } = await import('/app/js/browse.js');
    const { sourceFetch } = await import('/app/js/api.js');
    const a = await sourceFetch(sources()[0].id, request);
    return { listed: sources().length, status: a.status, url: a.url, headers: a.headers, buffer: a.body instanceof ArrayBuffer, bytes: [...new Uint8Array(a.body)] };
  }, REQUEST);
  assert.deepEqual(answer, { listed: SOURCES.length, status: 200, url: 'https://stand-in.test/1.png?seen', headers: { 'content-type': 'image/png' }, buffer: true, bytes: [...BYTES] });
  assert.deepEqual(asked, [[SOURCES[0].id, REQUEST]]);
  await browses(page, 'at the app\'s address');
  await page.close();

  // A page a site's token was handed to (a helper embeds it): that site's library, browsing through the app.
  const handed = await openPage(browser, server.url);
  await handed.goto(`${server.url}/library#library=${SITE_TOKEN}`, { waitUntil: 'load' });
  await browses(handed, 'handed a site\'s token');
  await handed.close();

  // A site's own page whose library is the app's.
  const atSite = async (url) => {
    const p = await openPage(browser, siteOrigin, { allow: [url] });
    await p.evaluateOnNewDocument((loc) => { localStorage.setItem('shiori:libraryLocation', loc); }, JSON.stringify({ kind: 'desktop', url, token: SITE_TOKEN }));
    return p;
  };
  const tab = await atSite(server.url);
  await tab.goto(`${siteOrigin}/library`, { waitUntil: 'load' });
  await browses(tab, 'a site\'s tab');
  // No sign-in there: Settings has Browse's section but no accounts, and the page can't offer one.
  await tab.goto(`${siteOrigin}/settings`, { waitUntil: 'load' });
  await tab.waitForSelector('#browseSection');
  assert.deepEqual(await tab.evaluate(async () => [!!document.getElementById('browseAccounts'), (await import('/app/js/browse-accounts.js')).accounts.offered]), [false, false]);
  await tab.close();

  // A site's page whose app makes none (as an app from before it did): nothing to browse, nothing asked.
  const away = await atSite(bare.url);
  await away.goto(`${siteOrigin}/library`, { waitUntil: 'load' });
  await until(away, () => !!document.getElementById('safeBtn'), null, { what: 'the library' });
  asked.length = 0;
  assert.equal(await until(away, async () => {
    const [{ browsable }, { sourceFetching }] = await Promise.all([import('/app/js/browsable.js'), import('/app/js/api.js')]);
    return browsable() === false && sourceFetching.offered() === false && 'none';
  }, null, { what: 'the app\'s answer' }), 'none');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([await away.$('#browseBtn'), await away.evaluate(async () => (await import('/app/js/browse.js')).sources().length), asked], [null, 0, []]);
  await away.close();
  assert.deepEqual([page.problems, handed.problems, tab.problems, away.problems], [[], [], [], []]);
});
