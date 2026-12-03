// source-fetch-served.test.mjs — the requests of the app's built-in sources, made for a page over its library
// connection (server.js 'sourceFetch'): for the app's own pages — one at the server's address, let in with no
// token, and the app's window — never a site's tab or a page a site's token was handed to, and only where the
// app offers it. Then the real thing: the app opened at the server's address in a browser has something to
// browse, and its requests reach the app's fetcher and come back whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { builtSite } from '../../build/built.mjs';
import { chromePath, launch, openPage, until } from '../../app/tests/browser/harness.mjs';
import { SOURCES } from '../../app/js/sources/registry.js';
import { DESKTOP_PORTS } from '../../app/js/library-location.js';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { startServer } = await import('../server/server.js');
const { wire } = await import('../server/shared.js');

const SITE = 'https://shiori.example', APP = 'shiori-app://shiori';
const WINDOW_TOKEN = 'window-token-0123456789abcdef', SITE_TOKEN = 'site-token-0123456789abcdef';
const clients = { tokenFor: (o) => (o === SITE ? SITE_TOKEN : null), siteOf: (k) => (k === SITE_TOKEN ? SITE : null), approve: async () => null };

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

test('a page at the server\'s address, and the app\'s window, have a source\'s request made: its answer whole, a failure as one', async () => {
  const served = await connect(server.port, server.url, '');
  const window = await connect(server.port, APP, WINDOW_TOKEN);
  try {
    for (const ws of [served, window]) {
      asked.length = 0;
      const reply = await call(ws, 'sourceFetch', 'stand-in', REQUEST);
      assert.equal(reply.ok, true);
      const { body, ...rest } = reply.result;
      assert.deepEqual(rest, { status: 200, url: 'https://stand-in.test/1.png?seen', headers: { 'content-type': 'image/png' } });
      assert.deepEqual(new Uint8Array(await body.arrayBuffer()), BYTES, 'the bytes as they came');
      assert.deepEqual(asked, [['stand-in', REQUEST]], 'the source and the request as the page gave them');
    }
    assert.equal((await call(served, 'sourceFetch', 'stand-in', { url: 'https://stand-in.test/missing' })).result.status, 404, 'an answer of the source\'s, whatever it says');
    const failed = await call(served, 'sourceFetch', 'stand-in', { url: 'https://elsewhere.test/refused' });
    assert.deepEqual([failed.ok, failed.error.code, failed.error.message], [false, 'aborted', 'refused: stand-in may not reach https://elsewhere.test/refused']);
  } finally { served.close(); window.close(); }
});

test('a site\'s tab, a page handed a site\'s token, and a server not offered it are refused, nothing asked', async () => {
  const tab = await connect(server.port, SITE, SITE_TOKEN);
  const handed = await connect(server.port, server.url, SITE_TOKEN);
  const unoffered = await connect(bare.port, bare.url, '');
  try {
    asked.length = 0;
    for (const ws of [tab, handed, unoffered]) {
      const reply = await call(ws, 'sourceFetch', 'stand-in', REQUEST);
      assert.deepEqual([reply.ok, reply.error?.code], [false, 'invalid']);
    }
    assert.deepEqual(asked, []);
  } finally { tab.close(); handed.close(); unoffered.close(); }
});

test('the app opened at the server\'s address in a browser: something to browse, its requests made by the app and answered whole; none for a page handed a site\'s token', async (t) => {
  if (!chromePath()) return t.skip('Chrome not found (set CHROME_PATH)');
  // A page knows it is the desktop app's by its port (library-location.js): one of the app's own, the last
  // of them first, away from an app running on this computer.
  const server = await startServer({ library, token: WINDOW_TOKEN, ports: [...DESKTOP_PORTS].reverse(), webRoot: builtSite(), origins: [APP], clients, sourceFetch });
  t.after(() => server.close());
  browser = await launch();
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
  // The Browse page itself: its rows ask their sources through the app.
  asked.length = 0;
  await page.click('#browseBtn');
  await until(page, () => location.pathname === '/browse' && document.querySelectorAll('.browse-row').length > 0, null, { what: 'Browse' });
  for (let i = 0; i < 100 && !asked.length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(asked.length > 0 && asked.every(([id]) => SOURCES.some((s) => s.id === id)), `the rows' requests reach the app (${asked.length})`);
  await page.close();

  // A page a site's token was handed to (a helper embeds it): that site's library, nothing to browse.
  const handed = await openPage(browser, server.url);
  await handed.goto(`${server.url}/library#library=${SITE_TOKEN}`, { waitUntil: 'load' });
  await until(handed, () => !!document.getElementById('safeBtn'), null, { what: 'the library' });
  assert.deepEqual(await handed.evaluate(async () => [(await import('/app/js/api.js')).sourceFetch, (await import('/app/js/browse.js')).sources().length, !!document.getElementById('browseBtn')]), [null, 0, false]);
  await handed.close();
  assert.deepEqual([page.problems, handed.problems], [[], []]);
});
