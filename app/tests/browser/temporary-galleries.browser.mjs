// temporary-galleries.browser.mjs — a temporary gallery (storage/temporary.js) in a browser library whose default
// place is a library folder: it writes nothing in the folder (its pictures stay in the browser), and the library page
// open meanwhile neither shows it nor reads itself again for it, however many of its pages are stored. Kept, its card
// shows on that page at once and its pictures are carried into the folder as they were. The folder is in the
// browser's private file system (OPFS), as in library-folders.browser.mjs.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, chromePath, launch, openPage, until } from './harness.mjs';

let server, origin, browser, other;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TITLE = 'Read Not Kept';

before(async () => {
  if (!chromePath()) return;
  ({ server, origin } = await startServer());
  browser = await launch();
  other = await openPage(browser, origin);
  await other.goto(`${origin}/tasks`, { waitUntil: 'load' });
  await other.evaluate(async () => {
    const png = async (hue) => {
      const canvas = new OffscreenCanvas(300, 400);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = `hsl(${hue} 60% 50%)`;
      ctx.fillRect(0, 0, 300, 400);
      return canvas.convertToBlob({ type: 'image/png' });
    };
    const root = await navigator.storage.getDirectory();
    // Every file in folder `name`, as paths.
    const files = async (name) => {
      const out = [];
      const walk = async (dir, at) => { for await (const [n, h] of dir.entries()) { if (h.kind === 'file') out.push(at + n); else await walk(h, `${at}${n}/`); } };
      await walk(await root.getDirectoryHandle(name), '');
      return out.sort();
    };
    const bytes = async (blob) => [...new Uint8Array(await blob.arrayBuffer())];
    const fileBytes = async (name, path) => {
      let dir = await root.getDirectoryHandle(name);
      const parts = path.split('/');
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
      return bytes(await (await dir.getFileHandle(parts.at(-1))).getFile());
    };
    const api = window.__api = await import('/app/js/api.js');
    window.__t = { png, files, bytes, fileBytes };
    // The library folder where new galleries go, with one gallery of the library's in it.
    const { id } = await api.folders.add(await root.getDirectoryHandle('Temp Lib', { create: true }));
    await api.folders.setDefault(id);
    const gid = api.newGalleryId();
    await api.meta.put({ galleryId: gid, title: { english: 'In the library', japanese: '', pretty: '' }, numPages: 1 });
    await api.pages.put(gid, 1, await png(30));
  });
});

after(async () => {
  await other?.close();
  await browser?.close();
  server?.close();
});

test('a temporary gallery stays out of the library folder and the library page; kept, its card shows at once and its pictures reach the folder as they were', { skip: !chromePath() }, async () => {
  const library = await openPage(browser, origin);
  await library.goto(`${origin}/library`, { waitUntil: 'load' });
  await until(library, () => document.querySelectorAll('#grid > .card').length === 1, null, { what: 'the library\'s one card' });
  await sleep(1500);
  // In the library page: every read of a page of the library and of its totals, and each word heard about a gallery.
  await library.evaluate(async () => {
    const api = await import('/app/js/api.js');
    window.__reads = { page: 0, totals: 0 };
    const { page, stats } = api.galleries;
    api.galleries.page = (...a) => { window.__reads.page++; return page(...a); };
    api.galleries.stats = (...a) => { window.__reads.totals++; return stats(...a); };
    window.__heard = [];
    api.events.watch((gid) => window.__heard.push(String(gid)));
  });
  // (Counted from a quiet moment: a read the page's start left under way lands first.)
  await until(library, async () => {
    const was = window.__reads.page + window.__reads.totals;
    await new Promise((r) => setTimeout(r, 1500));
    return was === window.__reads.page + window.__reads.totals;
  }, null, { what: 'the library page quiet' });
  await library.evaluate(() => { window.__reads = { page: 0, totals: 0 }; window.__heard = []; });
  const before = await other.evaluate(() => window.__t.files('Temp Lib'));

  // Read elsewhere: made temporary, its pages stored one by one as a reader would.
  const gid = await other.evaluate(async (title) => {
    const api = window.__api, t = window.__t;
    const gid = api.newGalleryId();
    await api.galleries.create(gid, { title: { english: title, japanese: '', pretty: '' }, numPages: 3 }, { temp: true });
    for (let n = 1; n <= 3; n++) { await api.pages.put(gid, n, await t.png(n * 70)); await new Promise((r) => setTimeout(r, 300)); }
    return gid;
  }, TITLE);
  const stored = await other.evaluate(async (gid) => {
    const api = window.__api, t = window.__t;
    const entity = await api.galleries.get(gid);
    const inBrowser = (await api.maintenance.integritySnapshot()).images.filter((b) => b.includes(gid) && !b.startsWith('cover|'));
    return { temp: entity.temp, folder: entity.folder ?? null, inBrowser: inBrowser.length,
      pages: await Promise.all([1, 2, 3].map(async (n) => t.bytes(await api.pages.blob(gid, n)))) };
  }, gid);
  assert.equal(stored.temp, true);
  assert.ok(stored.inBrowser >= 3, 'its pictures are kept in the browser');
  assert.deepEqual(await other.evaluate(() => window.__t.files('Temp Lib')), before, 'nothing of it is written in the library folder');

  await until(library, (gid) => window.__heard.filter((id) => id === gid).length >= 3, gid, { what: 'the library page hearing of it' });
  await sleep(1500);   // past the page's and its totals' reads after a word (250 and 800 ms)
  const meanwhile = await library.evaluate((gid) => ({ reads: window.__reads, card: !!document.querySelector(`#grid > .card[data-gallery-id="${gid}"]`),
    cards: document.querySelectorAll('#grid > .card').length }), gid);
  assert.deepEqual(meanwhile, { reads: { page: 0, totals: 0 }, card: false, cards: 1 }, 'the library page neither shows it nor reads itself again');

  // Kept: its card shows at once, and its pictures are carried into the folder, as they were.
  const asked = Date.now();
  assert.equal(await other.evaluate((gid) => window.__api.galleries.keep(gid), gid), true);
  await until(library, (gid) => !!document.querySelector(`#grid > .card[data-gallery-id="${gid}"]`), gid, { timeout: 4000, what: 'its card, kept' });
  assert.ok(Date.now() - asked < 4000);
  const files = await until(other, async (title) => {
    const all = await window.__t.files('Temp Lib');
    return [1, 2, 3].every((n) => all.includes(`${title}/images/000${n}.png`)) && all;
  }, TITLE, { what: 'its pictures in the library folder' });
  assert.ok(files.length > before.length);
  const kept = await other.evaluate(async ({ gid, title }) => {
    const api = window.__api, t = window.__t;
    return { folder: (await api.galleries.get(gid)).folder,
      files: await Promise.all([1, 2, 3].map((n) => t.fileBytes('Temp Lib', `${title}/images/000${n}.png`))),
      pages: await Promise.all([1, 2, 3].map(async (n) => t.bytes(await api.pages.blob(gid, n)))) };
  }, { gid, title: TITLE });
  assert.ok(kept.folder && kept.folder !== 'browser', 'kept in the library folder');
  assert.deepEqual(kept.files, stored.pages, 'its pictures in the folder, byte for byte');
  assert.deepEqual(kept.pages, stored.pages, 'read back as they were');
  await until(other, async (gid) => (await window.__api.maintenance.integritySnapshot()).images.filter((b) => b.includes(gid) && !b.startsWith('cover|')).length === 0,
    gid, { what: 'none of its pictures left in the browser' });
  assert.deepEqual(library.problems, []);
  assert.deepEqual(other.problems, []);
  await library.close();
});
