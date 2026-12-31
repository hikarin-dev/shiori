// requests.test.mjs — a library connection carried by plain requests (app/js/desktop-socket.js and
// server/request-connection.js, one against the other): what a site's page on another device uses, as a
// WebSocket there has its browser mark the page insecure. It carries what a WebSocket does, both ways and in
// order; who may open one is who may open a WebSocket, and only the page that opened it sends on it; and a
// page falls back to a WebSocket with an app from before these, or with as many pages connected as may be.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { startServer } = await import('../server/server.js');
const { wire } = await import('../server/shared.js');
const { RequestSocket } = await import('../../app/js/desktop-socket.js');

const SITE = 'https://shiori.example', TOKEN = 'site-token-0123456789abcdef';
// (A browser names the page's origin by itself.)
const plainFetch = globalThis.fetch;
globalThis.fetch = (url, opts = {}) => plainFetch(url, { ...opts, headers: { ...opts.headers, origin: SITE } });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-requests-'));
const library = await new Library({ dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'library') }).open();
const clients = { tokenFor: (o) => (o === SITE ? TOKEN : null), siteOf: () => null, approve: async () => null };
const server = await startServer({ library, token: 'window-token-0123456789abcdef', clients });
test.after(async () => { await server.close(); library.close(); fs.rmSync(dir, { recursive: true, force: true }); });

let seq = 0;
async function page(t, { query = `k=${TOKEN}`, scope = `scope-${++seq}`, url = server.url } = {}) {
  const socket = new RequestSocket(url, `${query}&s=${scope}`);
  const replies = new Map(), got = [];
  socket.onmessage = ({ data }) => { const msg = wire.decode(data); got.push(msg); replies.get(msg.id)?.(msg); };
  const closed = new Promise((resolve) => { socket.onclose = resolve; });
  const open = await Promise.race([new Promise((resolve) => { socket.onopen = () => resolve(true); }), closed.then(() => false)]);
  t.after(() => socket.close());
  const call = async (op, ...args) => {
    const id = ++seq, reply = new Promise((resolve) => replies.set(id, resolve));
    socket.send(await wire.encode({ id, op, args }));
    return reply;
  };
  return { socket, open, closed, got, call };
}
const until = async (what, holds) => { for (let i = 0; i < 100; i++) { if (holds()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail(what); };

test('it carries what a WebSocket does: calls and answers, pictures, what the library announces, in the order sent', async (t) => {
  const { open, call, got, socket } = await page(t);
  assert.ok(open);
  const picture = new Uint8Array(3 * 1024 * 1024).map((_, i) => i * 7);
  const put = await call('metaPut', { galleryId: '1790000000001', title: { english: 'By requests' }, tags: [], numPages: 1 });
  assert.equal(put.ok, true);
  assert.equal((await call('pagePut', '1790000000001', 1, new Blob([picture], { type: 'image/png' }))).ok, true);
  const back = await call('getPageBlob', '1790000000001', 1);
  assert.deepEqual(new Uint8Array(await back.result.arrayBuffer()), picture);
  await until('the change announced', () => got.some((m) => m.push === 'feed'));
  const ids = [];
  for (let i = 0; i < 40; i++) { ids.push(++seq); socket.send(await wire.encode({ id: seq, op: 'fetchesSources', args: [] })); }
  await until('every answer', () => got.at(-1).id === ids.at(-1));
  assert.deepEqual(got.slice(-40).map((m) => m.id), ids);
  assert.equal((await call('folderAdd', dir)).ok, false, 'what only the app\'s own pages may do');
});

test('its pages and a WebSocket\'s hear one another', async (t) => {
  const { call, got } = await page(t);
  const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/ws?k=${TOKEN}&s=another`, { origin: SITE });
  t.after(() => ws.close());
  await new Promise((resolve) => ws.on('open', resolve));
  const heard = new Promise((resolve) => ws.on('message', (data) => resolve(wire.decode(data))));
  await call('relay', 'control', { type: 'HELLO' });
  assert.deepEqual(await heard, { push: 'control', msg: { type: 'HELLO' } });
  ws.send(await wire.encode({ id: 1, op: 'relay', args: ['control', { type: 'BACK' }] }));
  await until('the other way', () => got.some((m) => m.push === 'control' && m.msg.type === 'BACK'));
});

test('only a page let in opens one, and only that page sends on it', async (t) => {
  const refused = await page(t, { query: 'k=not-the-token' });
  assert.deepEqual([refused.open, refused.socket.fallBack], [false, false]);
  const other = (url, opts) => plainFetch(`${server.url}${url}`, { ...opts, headers: { origin: 'https://elsewhere.example' } });
  assert.equal((await other(`/api/stream?k=${TOKEN}`)).status, 403);
  const stream = await fetch(`${server.url}/api/stream?k=${TOKEN}&s=by-hand`);
  const reader = stream.body.getReader();
  t.after(() => reader.cancel());
  const id = Buffer.from((await reader.read()).value).subarray(4, 40).toString();
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal((await other(`/api/send?c=${id}`, { method: 'POST', body: '' })).status, 404);
  assert.equal((await fetch(`${server.url}/api/send?c=${id}`, { method: 'POST', body: '' })).status, 204);
});

test('a page gone leaves its reader; a site disconnected is closed; frames that don\'t add up end it', async (t) => {
  const left = [], leftReader = library.leftReader;
  library.leftReader = (gid) => left.push(gid);
  t.after(() => { library.leftReader = leftReader; });
  const reader = await page(t);
  await reader.call('reading', '1790000000001');
  reader.socket.close();
  await until('the reader left', () => left.includes('1790000000001'));
  const site = await page(t);
  server.dropSite(SITE);
  await site.closed;
  assert.equal(site.socket.readyState, 3);
  const stream = await fetch(`${server.url}/api/stream?k=${TOKEN}&s=broken`);
  const body = stream.body.getReader();
  const id = Buffer.from((await body.read()).value).subarray(4, 40).toString();
  await fetch(`${server.url}/api/send?c=${id}`, { method: 'POST', body: new Uint8Array([9, 0, 0, 0, 1]) });
  assert.ok(await body.read().then(({ done }) => done, () => true));
});

test('a WebSocket is fallen back to with three of a browser\'s pages connected, or an app from before; not when none answers', async (t) => {
  const pages = [];
  for (let i = 0; i < 4; i++) pages.push(await page(t, { scope: 'one-browser' }));
  assert.deepEqual(pages.map((p) => [p.open, p.socket.fallBack]), [[true, false], [true, false], [true, false], [false, true]]);
  pages[0].socket.close();
  await pages[0].closed;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await page(t, { scope: 'one-browser' })).open, true, 'room again');

  const older = http.createServer((req, res) => (req.url === '/api/ping' ? res.end(JSON.stringify({ app: 'shiori-desktop', protocol: 1 })) : req.socket.destroy()));
  await new Promise((r) => older.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${older.address().port}`;
  const before = await page(t, { url });
  assert.deepEqual([before.open, before.socket.fallBack], [false, true]);
  older.closeAllConnections();
  await new Promise((r) => older.close(r));
  const none = await page(t, { url });
  assert.deepEqual([none.open, none.socket.fallBack], [false, false]);
});
