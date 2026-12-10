// source-installed-served.test.mjs — the sources installed in the app, asked over the library connection
// (server.js 'installedSources', 'installedCall'): by every page of the library — one at the server's address let in
// with no token, the app's window, a site's tab and a page a site's token was handed to — the answers as they came,
// a cover's bytes whole; refused by an app that has none to ask (as one from before them refuses: none). Then in a
// browser, the app at the server's address: Browse lists the installed source and shows its cards with their covers,
// through desktop-backend.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { builtSite } from '../../build/built.mjs';
import { chromePath, launch, openPage, until } from '../../app/tests/browser/harness.mjs';
import { DESKTOP_PORTS } from '../../app/js/library-location.js';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { startServer } = await import('../server/server.js');
const { wire } = await import('../server/shared.js');

const SITE = 'https://shiori.example', APP = 'shiori-app://shiori';
const WINDOW_TOKEN = 'window-token-0123456789abcdef', SITE_TOKEN = 'site-token-0123456789abcdef';
const clients = { tokenFor: (o) => (o === SITE ? SITE_TOKEN : null), siteOf: (k) => (k === SITE_TOKEN ? SITE : null), approve: async () => null };

// A whole 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const LISTED = [{ id: 'inst', name: 'Installed', lists: ['popular'], search: false, detailsApart: false }];
const asked = [];
// The main process's side stood in for (desktop/source-library/asking.ts): its answers as the runner page gives them.
const installed = {
  sources: async () => ({ ok: true, value: LISTED }),
  async call(source, call, args) {
    asked.push([source, call, args]);
    if (call === 'list') return { ok: true, value: { items: [1, 2].map((i) => ({ ref: `r${i}`, title: `Card ${i}`, cover: `"c${i}"`, short: `R-${i}` })), next: null } };
    if (call === 'cover') return { ok: true, value: { bytes: PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.length), type: 'image/png' } };
    return { ok: false, code: 'not-found', message: `no ${call}` };
  },
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-installed-served-'));
const library = await new Library({ dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'library') }).open();
const servers = [];
let browser = null;
test.after(async () => { await browser?.close(); for (const s of servers) await s.close(); library.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const serve = async (o) => { const s = await startServer({ library, token: WINDOW_TOKEN, origins: [APP], clients, ...o }); servers.push(s); return s; };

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

test('every page of the library asks the installed sources: their list, a call\'s answer as it came, a cover\'s bytes whole', async () => {
  const server = await serve({ installed });
  const pages = {};
  try {
    Object.assign(pages, { served: await connect(server.port, server.url, ''), window: await connect(server.port, APP, WINDOW_TOKEN),
      tab: await connect(server.port, SITE, SITE_TOKEN), handed: await connect(server.port, server.url, SITE_TOKEN) });
    for (const [name, ws] of Object.entries(pages)) {
      asked.length = 0;
      assert.deepEqual((await call(ws, 'installedSources')).result, { ok: true, value: LISTED }, name);
      assert.deepEqual((await call(ws, 'installedCall', 'inst', 'list', ['popular', null])).result.value.items.map((c) => c.short), ['R-1', 'R-2'], name);
      const cover = (await call(ws, 'installedCall', 'inst', 'cover', ['"c1"'])).result;
      assert.deepEqual([cover.ok, cover.value.type, Buffer.from(await cover.value.bytes.arrayBuffer())], [true, 'image/png', PNG], `${name}: the bytes as they came`);
      assert.deepEqual((await call(ws, 'installedCall', 'inst', 'pages', ['r1'])).result, { ok: false, code: 'not-found', message: 'no pages' }, `${name}: a refusal as an answer`);
      assert.deepEqual(asked, [['inst', 'list', ['popular', null]], ['inst', 'cover', ['"c1"']], ['inst', 'pages', ['r1']]], name);
    }
  } finally { for (const ws of Object.values(pages)) ws.close(); }
});

test('an app with no installed sources to ask refuses the question, as one from before them does', async () => {
  const bare = await serve({});
  const tab = await connect(bare.port, SITE, SITE_TOKEN);
  try {
    for (const op of ['installedSources', 'installedCall']) {
      const reply = await call(tab, op, 'inst', 'list', []);
      assert.deepEqual([reply.ok, reply.error?.code], [false, 'invalid'], op);
    }
  } finally { tab.close(); }
});

test('in a browser, the app at the server\'s address: Browse lists the installed source and shows its cards with their covers', async (t) => {
  if (!chromePath()) return t.skip('Chrome not found (set CHROME_PATH)');
  // (A page knows it is the desktop app's by its port: one of the app's own, the last of them first.)
  const server = await serve({ ports: [...DESKTOP_PORTS].reverse(), webRoot: builtSite(), installed });
  browser = await launch();
  const page = await openPage(browser, server.url);
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(`${server.url}/browse`, { waitUntil: 'load' });
  // (Its row after the app's own: brought into view, where a row's covers are asked for.)
  await until(page, () => { document.querySelector('[data-row^="inst:"]')?.scrollIntoView(); return !!document.querySelector('[data-row^="inst:"]'); }, null, { what: 'the installed source\'s row' });
  await until(page, () => [...document.querySelectorAll('[data-row^="inst:"] a.browse-card img[src^="blob:"]')].filter((i) => i.complete && i.naturalWidth > 0).length === 2,
  null, { what: 'the installed source\'s row, with its covers' });
  assert.deepEqual(await page.$$eval('[data-row^="inst:"] a.browse-card', (cs) => cs.map((c) => c.textContent)), ['Card 1', 'Card 2']);
  assert.equal(await page.$eval('[data-row^="inst:"] .browse-row-title', (h) => h.textContent), 'Installed · Popular');
});
