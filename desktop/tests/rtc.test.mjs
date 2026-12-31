// rtc.test.mjs — library connections over WebRTC (server/rtc.js, against the page's side, app/js/desktop-rtc.js, in a
// WebRTC for Node): what the website's pages on other devices use. It carries what a WebSocket does, both ways, whole
// and in order; the link's key or a site's token opens one, nothing else does; a page takes no computer but the one
// whose certificate it was handed; and what the app shows for connecting is there only while it is open to its network.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import datachannel from 'node-datachannel';
import polyfill from 'node-datachannel/polyfill';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
globalThis.RTCPeerConnection = polyfill.RTCPeerConnection;
const { Library } = await import('../server/library.js');
const { startServer, networkAddresses } = await import('../server/server.js');
const { identityIn } = await import('../server/identity.js');
const { wire } = await import('../server/shared.js');
const { RtcSocket } = await import('../../app/js/desktop-rtc.js');

const SITE = 'https://shiori.example', TOKEN = 'site-token-0123456789abcdef';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-rtc-'));
const library = await new Library({ dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'library') }).open();
const clients = { tokenFor: () => null, siteOf: (token) => (token === TOKEN ? 'https://typed.example' : null), approve: async () => null };
const identity = identityIn(path.join(dir, 'identity.json'));
const server = await startServer({ library, token: 'window-token-0123456789abcdef', clients, lan: true, site: SITE, identity });
const here = `http://127.0.0.1:${server.port}`;
test.after(async () => {
  await server.close(); library.close(); fs.rmSync(dir, { recursive: true, force: true });
  // (The pages' sides, which a browser has: one still closing as Node exits brings it down.)
  datachannel.cleanup();
  await new Promise((resolve) => setTimeout(resolve, 500));
});

let seq = 0;
async function page(t, { key = identity.linkKey, certificate = identity.fingerprint, urls = [here] } = {}) {
  const socket = new RtcSocket(urls, certificate, `k=${key}&s=scope-${++seq}`);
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

test('it carries what a WebSocket does: calls and answers, pictures, what the library announces, in the order sent', { timeout: 20000 }, async (t) => {
  const { open, call, got, socket } = await page(t);
  assert.ok(open);
  const picture = new Uint8Array(3 * 1024 * 1024 + 7).map((_, i) => i * 7);
  assert.equal((await call('metaPut', { galleryId: '1790000000001', title: { english: 'Over WebRTC' }, tags: [], numPages: 1 })).ok, true);
  assert.equal((await call('pagePut', '1790000000001', 1, new Blob([picture], { type: 'image/png' }))).ok, true);
  const back = await Promise.all(Array.from({ length: 4 }, () => call('getPageBlob', '1790000000001', 1)));
  for (const { result } of back) assert.deepEqual(new Uint8Array(await result.arrayBuffer()), picture);
  await until('the change announced', () => got.some((m) => m.push === 'feed'));
  const ids = [];
  for (let i = 0; i < 40; i++) { ids.push(++seq); socket.send(await wire.encode({ id: seq, op: 'fetchesSources', args: [] })); }
  await until('every answer', () => got.at(-1).id === ids.at(-1));
  assert.deepEqual(got.slice(-40).map((m) => m.id), ids);
  assert.equal((await call('folderAdd', dir)).ok, false, 'what only the app\'s own pages may do');
});

test('its pages and a WebSocket\'s hear one another', { timeout: 20000 }, async (t) => {
  const { call, got } = await page(t);
  const ws = new WebSocket(`${here.replace('http', 'ws')}/api/ws?s=another`, { origin: here });
  t.after(() => ws.close());
  await new Promise((resolve) => ws.on('open', resolve));
  const heard = new Promise((resolve) => ws.on('message', (data) => resolve(wire.decode(data))));
  await call('relay', 'control', { type: 'HELLO' });
  assert.deepEqual(await heard, { push: 'control', msg: { type: 'HELLO' } });
  ws.send(await wire.encode({ id: 1, op: 'relay', args: ['control', { type: 'BACK' }] }));
  await until('the other way', () => got.some((m) => m.push === 'control' && m.msg.type === 'BACK'));
});

test('the link\'s key or a site\'s token opens one; another is refused, and another computer\'s certificate taken for none', { timeout: 20000 }, async (t) => {
  assert.equal((await page(t, { key: TOKEN })).open, true);
  const refused = await page(t, { key: 'not-the-key' });
  assert.deepEqual([refused.open, refused.socket.refused], [false, true]);
  const other = await page(t, { certificate: crypto.randomBytes(32).toString('base64url') });
  assert.deepEqual([other.open, other.socket.refused], [false, false]);
});

test('a page gone leaves its reader; a site disconnected is closed; the address that answers is told', { timeout: 20000 }, async (t) => {
  const left = [], leftReader = library.leftReader;
  library.leftReader = (gid) => left.push(gid);
  t.after(() => { library.leftReader = leftReader; });
  const reader = await page(t);
  await reader.call('reading', '1790000000001');
  reader.socket.close();
  await until('the reader left', () => left.includes('1790000000001'));
  const site = await page(t, { key: TOKEN });
  server.dropSite('https://typed.example');
  await site.closed;
  assert.equal(site.socket.readyState, 3);
});

test('its certificate is kept, and made again when it can\'t be read', () => {
  const file = path.join(dir, 'identity.json');
  assert.deepEqual(identityIn(file), identity);
  const cert = new crypto.X509Certificate(identity.certificate);
  assert.ok(cert.verify(cert.publicKey) && Date.parse(cert.validTo) > Date.now());
  const broken = path.join(dir, 'broken.json');
  fs.writeFileSync(broken, '{"linkKey":"x"');
  assert.notEqual(identityIn(broken).fingerprint, identity.fingerprint);
  assert.equal(identityIn(broken).linkKey, identityIn(broken).linkKey);
});

test('the connecting link: every address of this computer, its certificate and the key; none while closed to the network', { skip: !networkAddresses().length }, async (t) => {
  const link = `${SITE}/#desktop=${networkAddresses().join(',')}:${server.port}&certificate=${identity.fingerprint}&key=${identity.linkKey}`;
  assert.equal(server.connectLink(), link);
  const sent = await fetch(`${here}/connect`, { redirect: 'manual' });
  assert.deepEqual([sent.status, sent.headers.get('location'), sent.headers.get('access-control-allow-origin')], [302, link, null]);
  assert.equal((await (await fetch(`${here}/api/ping`)).json()).certificate, identity.fingerprint);
  const closed = await startServer({ library, token: 'window-token-0123456789abcdef', clients, site: SITE, identity });
  t.after(() => closed.close());
  assert.equal(closed.connectLink(), null);
  assert.equal((await fetch(`${closed.url}/connect`)).status, 404);
  assert.equal((await (await fetch(`${closed.url}/api/ping`)).json()).certificate, undefined);
});
