// page-thumbs-window.test.mjs — when the library is Shiori Desktop's, page thumbnails are stored by the desktop
// library alone, in its app data and on its write meter ('pageThumbnails'). The page that uses it (the desktop
// app's own window, or a browser tab on another site using the desktop library) keeps them in RAM for its
// visit only: nothing in that browser's IndexedDB, Cache Storage or origin private file system, nothing on
// its own write meter. It asks the desktop library for each one; a page the library has none for is made
// in the page and handed to the library, which stores it once.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { builtSite } from '../../build/built.mjs';
import { startServer as serveSite, chromePath, launch, openPage, until } from '../../app/tests/browser/harness.mjs';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { Library } = await import('../server/library.js');
const { startServer } = await import('../server/server.js');

const PAGES = 12;
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Every file of the built site, as the paths a cache entry of the site's own would have.
const siteFiles = (() => {
  const root = builtSite(), out = new Set();
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else out.add('/' + path.relative(root, p).split(path.sep).join('/'));
  } };
  walk(root);
  return [...out];
})();

// What this browser keeps of the page's own: 'thumb|' records in the browser library's store (if it was
// ever made), cache entries that are not the site's files, files in the origin private file system, and
// the thumbnails on its write meter.
const browserStores = (page) => page.evaluate(async (files) => {
  const site = new Set(files);
  const out = { idbThumbs: 0, idbBlobs: 0, cacheOther: [], opfs: [], metered: 0 };
  if ((await indexedDB.databases()).some((d) => d.name === 'shiori-cache')) {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('shiori-cache'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    if (db.objectStoreNames.contains('blobs')) {
      const keys = await new Promise((resolve) => { const r = db.transaction('blobs').objectStore('blobs').getAllKeys(); r.onsuccess = () => resolve(r.result); });
      out.idbBlobs = keys.length;
      out.idbThumbs = keys.filter((k) => String(k).startsWith('thumb|')).length;
    }
    db.close();
  }
  for (const name of await caches.keys()) {
    for (const req of await (await caches.open(name)).keys()) {
      const url = new URL(req.url);
      if (!site.has(url.pathname) && url.pathname !== '/' && !url.pathname.endsWith('/')) out.cacheOther.push(req.url);
    }
  }
  for await (const name of (await navigator.storage.getDirectory()).keys()) out.opfs.push(name);
  const platform = await import('/app/js/platform.js');
  out.metered = (await platform.writes.get()).by?.thumbnails || 0;
  return out;
}, siteFiles);

// A gallery of PAGES pages put into the desktop library through `page`, then its overview and its reader
// (the strip open) shown in a fresh page: every tile and thumb drawn.
async function seedAndVisit(page, open, base, gid) {
  await page.goto(`${base}/tasks`, { waitUntil: 'load' });
  await page.evaluate(async ({ gid, count }) => {
    const api = await import('/app/js/api.js');
    await api.meta.put({ galleryId: gid, title: { english: 'Desktop thumbnails fixture' }, numPages: count });
    for (let n = 1; n <= count; n++) {
      const c = new OffscreenCanvas(600, 850);
      const x = c.getContext('2d');
      x.fillStyle = `hsl(${n * 29} 50% 50%)`; x.fillRect(0, 0, 600, 850);
      await api.pages.put(gid, n, await c.convertToBlob({ type: 'image/png' }));
    }
  }, { gid, count: PAGES });
  await page.close();
  const visit = await open();
  await visit.evaluateOnNewDocument(() => {
    localStorage.setItem('shiori:readerMode', JSON.stringify('strip'));
    localStorage.setItem('shiori:readerFitMode', JSON.stringify('height'));
    localStorage.setItem('shiori:readerThumbsOpen', 'true');
  });
  await visit.goto(`${base}/overview?g=${gid}`, { waitUntil: 'load' });
  await until(visit, (n) => [...document.querySelectorAll('#ovContent .ov-page img')].filter((i) => i.getAttribute('src')).length === n, PAGES, { what: 'every tile shown', timeout: 30000 });
  await visit.evaluate(() => document.getElementById('readStart').click());
  await until(visit, (n) => [...document.querySelectorAll('#thumbStrip .thumb-item img')].filter((i) => i.getAttribute('src') && i.naturalWidth > 0).length === n, PAGES, { what: 'every thumb shown', timeout: 30000 });
  return visit;
}

async function desktop(t, origins = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-thumbs-window-'));
  const library = await new Library({ dataDir: path.join(dir, 'data'), libraryDir: path.join(dir, 'library'), placeDelay: 600_000, describeDelay: 600_000 }).open();
  const token = 'window-token-0123456789abcdef';
  const server = await startServer({ library, token, ports: [0], webRoot: builtSite(), origins });
  t.after(async () => { await server.close(); await library.files.flush(); library.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { library, server, token };
}

// Waits for the desktop library to hold every page's thumbnail (they are stored a second after they are made).
async function storedAll(library) {
  for (let i = 0; i < 100 && (await library.pageThumbsTotal()).count < PAGES; i++) await settle(100);
  return library.pageThumbsTotal();
}

test('the desktop app\'s window: thumbnails stored by the desktop library only, none in the browser', { skip: !chromePath() }, async (t) => {
  const { library, server, token } = await desktop(t);
  const browser = await launch();
  t.after(() => browser.close());
  const open = async () => {
    const page = await openPage(browser, server.url);
    await page.evaluateOnNewDocument((d) => { globalThis.shioriDesktop = d; }, { url: server.url, token });
    return page;
  };
  const visit = await seedAndVisit(await open(), open, server.url, '1790000000901');
  const stored = await storedAll(library);
  assert.equal(stored.count, PAGES, 'the desktop library stored each page\'s thumbnail');
  assert.equal(library.writes.snapshot().by.pageThumbnails, stored.bytes, 'every byte on the desktop library\'s meter');
  assert.equal(fs.readdirSync(library.thumbsDir).length, PAGES, 'as files in its app data');
  await settle(2500);   // past the browser meter's hand-over
  const kept = await browserStores(visit);
  assert.deepEqual(kept, { idbThumbs: 0, idbBlobs: 0, cacheOther: [], opfs: [], metered: 0 }, 'the window keeps none of its own');
  assert.deepEqual(visit.problems.filter((p) => p.startsWith('uncaught')), []);
});

test('a browser tab on another site using the desktop library: thumbnails stored by the desktop library only, none in the browser', { skip: !chromePath() }, async (t) => {
  const { server: site, origin } = await serveSite();
  t.after(() => site.close());
  const { library, server, token } = await desktop(t, [origin]);
  const browser = await launch();
  t.after(() => browser.close());
  const open = async () => {
    const page = await openPage(browser, origin, { allow: [server.url, server.url.replace(/^http/, 'ws')] });
    await page.evaluateOnNewDocument((loc) => localStorage.setItem('shiori:libraryLocation', JSON.stringify(loc)), { kind: 'desktop', url: server.url, token });
    return page;
  };
  const visit = await seedAndVisit(await open(), open, origin, '1790000000902');
  assert.equal(await visit.evaluate(async () => (await import('/app/js/api.js')).capabilities?.browserLibrary ?? null), false, 'the tab uses the desktop library');
  const stored = await storedAll(library);
  assert.equal(stored.count, PAGES, 'the desktop library stored each page\'s thumbnail');
  assert.equal(library.writes.snapshot().by.pageThumbnails, stored.bytes, 'every byte on the desktop library\'s meter');
  await settle(2500);
  const kept = await browserStores(visit);
  assert.deepEqual(kept, { idbThumbs: 0, idbBlobs: 0, cacheOther: [], opfs: [], metered: 0 }, 'the tab keeps none of its own');
  assert.deepEqual(visit.problems.filter((p) => p.startsWith('uncaught')), []);
});
