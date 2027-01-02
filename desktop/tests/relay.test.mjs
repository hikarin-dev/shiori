// relay.test.mjs — the windows of one desktop library reach each other through it whatever their
// origin and browser (the desktop app's window, a site's tabs, a page the desktop app serves, a
// browser tab at its address): what one relays (job status, control signals) reaches the pages of
// other scopes, not those of its own (the same origin in the same browser has it from the sender
// already), and nothing but those two kinds is relayed. Who may connect: a page served here without
// a token; every other page with the token it was given; nothing naming another host.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { startServer } = await import('../server/server.js');
const { wire } = await import('../server/shared.js');

const SITE = 'https://shiori.example', APP = 'shiori-app://shiori';
const WINDOW_TOKEN = 'window-token-0123456789abcdef', SITE_TOKEN = 'site-token-0123456789abcdef';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-relay-'));
const library = await new Library({ dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'library') }).open();
const clients = { tokenFor: (o) => (o === SITE ? SITE_TOKEN : null), siteOf: (k) => (k === SITE_TOKEN ? SITE : null), approve: async () => null };
const server = await startServer({ library, token: WINDOW_TOKEN, origins: [APP], clients });
test.after(async () => { await server.close(); library.close(); fs.rmSync(dir, { recursive: true, force: true }); });

// A window: its connection (`query` its address's), and what reaches it unasked.
const connect = (origin, key) => connectWith(origin, `k=${encodeURIComponent(key)}`);
async function connectWith(origin, query, headers = {}, port = server.port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws?${query}`, { origin, headers });
  ws.pushes = [];
  ws.replies = new Map();
  ws.on('message', (data) => {
    const msg = wire.decode(data);
    if (msg.push) ws.pushes.push(msg);
    else ws.replies.get(msg.id)?.(msg);
  });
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
const settle = () => new Promise((r) => setTimeout(r, 100));

test('concurrent large page reads and metadata replies each arrive as one complete binary message',
  { timeout: 15000 }, async t => {
    // Writes can announce changes after the last read. Keep that feed
    // separate from the windows used to test announcement delivery.
    const pages = await new Library({ dataDir: path.join(dir, 'reads'), libraryDir: path.join(dir, 'pages') }).open();
    const endpoint = await startServer({ library: pages, token: WINDOW_TOKEN, origins: [APP], clients });
    t.after(async () => { await endpoint.close(); pages.close(); });
    const gid = '1790400000900', ws = await connectWith(SITE, `k=${SITE_TOKEN}`, {}, endpoint.port);
    try {
      await pages.metaPut({ galleryId: gid, title: { english: 'Concurrent reads' }, numPages: 4 });
      const pictures = [];
      for (let n = 1; n <= 4; n++) {
        const bytes = Buffer.alloc(300000 + n * 10000, n);
        bytes.set([0x89, 0x50, 0x4e, 0x47]);
        pictures[n] = bytes;
        await pages.pagePut(gid, n, new Blob([bytes], { type: 'image/png' }));
      }
      const at = { galleryId: gid, pageNum: 2 };
      const layer = n => new Blob([pictures[n]], { type: 'image/png' });
      await pages.putTranslatedPage(at, layer(3), { job: 'a', lines: ['saved'] });
      await pages.putPageStudy(at, { bg: layer(1), page: { w: 10, h: 12 },
        bubbles: [{ tr: 'first', src: 'original' }, { tr: 'second', text: layer(4) }] });
      await pages.files.flush();
      await Promise.all(Array.from({ length: 16 }, async (_, k) => {
        const n = k % 4 + 1, tiny = k % 3 === 0;
        const reply = await call(ws, 'pageGet', gid, n, undefined, tiny ? [] : ['blob']);
        assert.equal(reply.ok, true);
        assert.equal(reply.result.pageNum, n);
        if (tiny) assert.equal(reply.result.blob, true);
        else {
          assert.equal(reply.result.blob.type, 'image/png');
          assert.deepEqual(Buffer.from(await reply.result.blob.arrayBuffer()), pictures[n]);
        }
      }));
        const { createClient } = await import('../../app/js/desktop-backend.js');
        const client = createClient({ url: endpoint.url, token: WINDOW_TOKEN });
        try {
          // The byte view is local to its request. Another reader on the
          // same connection still gets a Blob, even for the same picture.
          const [direct, ordinary, multi, metadata] = await Promise.all([
            client.pageForDecoder(gid, 2, undefined, ['blob']),
            client.pageGet(gid, 2, undefined, ['blob']),
            client.pageForDecoder(gid, 3, undefined, ['blob', 'studyBg']),
            client.pageForDecoder(gid, 4, undefined, []),
          ]);
          const file = direct.blob;
          assert.equal(file.type, 'image/png');
          assert.equal(file.size, pictures[2].length);
          assert.equal(file.frameBytes, file.data.buffer.byteLength);
          assert.ok(file.frameBytes > file.size);
          const sent = structuredClone(file, { transfer: [file.data.buffer] });
          assert.equal(file.data.byteLength, 0);
          assert.deepEqual(Buffer.from(sent.data), pictures[2]);
          assert.deepEqual(Buffer.from(await ordinary.blob.arrayBuffer()), pictures[2]);
          assert.deepEqual(Buffer.from(await multi.blob.arrayBuffer()), pictures[3]);
          assert.equal(metadata.blob, true);

          // Decoder selection can change after the study list was fetched.
          // Keep the alternate image flags and the same order of bubble images.
          assert.deepEqual(direct.bubbles, [null, { text: true }]);
          assert.equal(direct.studyBg, true);
          assert.equal(direct.translated, true);
          assert.equal(direct.pipeline, undefined);
          assert.equal(ordinary.bubbles[1].tr, 'second');
          assert.deepEqual(ordinary.pipeline.lines, ['saved']);
          const clean = await client.pageForDecoder(gid, 2, undefined, ['studyBg']);
          assert.deepEqual(Buffer.from(clean.studyBg.data), pictures[1]);
          const translated = await client.pageForDecoder(gid, 2, undefined, ['translated']);
          assert.deepEqual(Buffer.from(translated.translated.data), pictures[3]);
          const layers = await client.pageForDecoder(gid, 2, undefined, ['studyBg', 'texts']);
          assert.equal(layers.bubbles[0].tr, 'first');
          assert.deepEqual(Buffer.from(await layers.bubbles[1].text.arrayBuffer()), pictures[4]);
          const read = await client.pageGet(gid, 2, undefined, []);
          assert.equal(read.bubbles[0].src, 'original');
          assert.equal(read.bubbles[1].text, true);
          await pages.putPageStudy(at, { bg: layer(4), bubbles: [{ tr: 'new' }] });
          const changed = await client.pageForDecoder(gid, 2, undefined, ['studyBg']);
          assert.deepEqual(changed.bubbles, [null]);
          assert.deepEqual(Buffer.from(changed.studyBg.data), pictures[4]);
        } finally { client.close(); }
    } finally { ws.close(); }
  });

test('what a window relays reaches the library\'s windows on other origins only', async () => {
  const tab = await connect(SITE, SITE_TOKEN);
  const otherTab = await connect(SITE, SITE_TOKEN);
  const desktopWindow = await connect(APP, WINDOW_TOKEN);
  const servedPage = await connect(`http://127.0.0.1:${server.port}`, SITE_TOKEN);
  try {
    const job = { gid: '1790400000000', kind: 'download', status: 'progress', done: 2, total: 5 };
    assert.equal((await call(servedPage, 'relay', 'jobs', job)).ok, true);
    await settle();
    for (const ws of [tab, otherTab, desktopWindow]) assert.deepEqual(ws.pushes, [{ push: 'jobs', msg: job }]);
    assert.deepEqual(servedPage.pushes, [], 'not back to the sender');

    const signal = { type: 'COVER_INVALIDATED', galleryId: '1790400000000' };
    assert.equal((await call(tab, 'relay', 'control', signal)).ok, true);
    await settle();
    assert.deepEqual(otherTab.pushes.slice(1), [], 'a tab of the same site has it from the sender already');
    assert.deepEqual(desktopWindow.pushes.at(-1), { push: 'control', msg: signal });
    assert.deepEqual(servedPage.pushes.at(-1), { push: 'control', msg: signal });

    const refused = await call(tab, 'relay', 'feed', { gid: '1' });
    assert.equal(refused.ok, false);
    assert.equal(refused.error.code, 'invalid');
    assert.equal((await call(tab, 'relay', 'jobs', 'not an object')).ok, false);
  } finally {
    for (const ws of [tab, otherTab, desktopWindow, servedPage]) ws.close();
  }
});

test('a page served here connects without a token; any other page, or one naming another host, can\'t', async () => {
  const here = `http://127.0.0.1:${server.port}`;
  const page = await connectWith(here, 's=a-browser');
  try { assert.equal((await call(page, 'galleriesCount')).ok, true, 'a browser tab at the desktop app\'s address'); } finally { page.close(); }
  (await connectWith(`http://localhost:${server.port}`, '')).close();
  await assert.rejects(connectWith(SITE, 's=x'), 'a site without its token');
  await assert.rejects(connectWith('https://elsewhere.example', ''), 'any other site');
  await assert.rejects(connectWith(here, 'k=not-a-token'), 'a page served here with a wrong token');
  await assert.rejects(connectWith(`http://evil.example:${server.port}`, '', { host: `evil.example:${server.port}` }), 'a domain rebound to this address');
});

test('the desktop app\'s window and a browser tab at its address share an origin, not a scope: each hears the other', async () => {
  const here = `http://127.0.0.1:${server.port}`;
  const desktopWindow = await connectWith(here, `k=${WINDOW_TOKEN}&s=the-window`);
  const tab = await connectWith(here, 's=a-browser');
  const otherTab = await connectWith(here, 's=a-browser');
  try {
    const job = { gid: '1790400000001', kind: 'download', status: 'progress', done: 1, total: 3 };
    assert.equal((await call(tab, 'relay', 'jobs', job)).ok, true);
    await settle();
    assert.deepEqual(desktopWindow.pushes, [{ push: 'jobs', msg: job }], 'the window, in another browser, hears it');
    assert.deepEqual(otherTab.pushes, [], 'a tab in the same browser has it from the sender already');
    const signal = { type: 'COVER_INVALIDATED', galleryId: '1790400000001' };
    assert.equal((await call(desktopWindow, 'relay', 'control', signal)).ok, true);
    await settle();
    assert.deepEqual([tab.pushes, otherTab.pushes].map(p => p.at(-1)), [{ push: 'control', msg: signal }, { push: 'control', msg: signal }]);
  } finally {
    for (const ws of [desktopWindow, tab, otherTab]) ws.close();
  }
});
