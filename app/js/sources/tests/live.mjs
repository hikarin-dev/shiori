// live.mjs — asks every built-in source's real site once, by hand only (never part of a test run), to notice
// a site whose pages changed: its first list, a search, the first series, its first chapter's pages, that
// chapter's first picture and the series' cover. Through the same path as Shiori Desktop: the engine
// (browse.js) and the source's module in a page (hidden), their requests carried out by the main process
// (desktop/source-fetch.js, on a session kept in memory only), at the source's pace. About seven requests a
// source; each is printed with its answer's status and headers.
//
// From desktop/, with ELECTRON_RUN_AS_NODE unset:  npx electron ../app/js/sources/tests/live.mjs
import { app, BrowserWindow, ipcMain, net, session } from 'electron';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const { SOURCES } = await import('../registry.js');
const { sourceFetcher, netSend } = await import('../../../../desktop/source-fetch.js');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-live-'));
app.setPath('userData', scratch);
const preload = path.join(scratch, 'preload.cjs');
fs.writeFileSync(preload, "require('electron').contextBridge.exposeInMainWorld('live', (id, request) => require('electron').ipcRenderer.invoke('live:fetch', id, request));");

// The app's folder, for the page to load the engine and the modules from.
const TYPES = { '.js': 'text/javascript', '.html': 'text/html' };
const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname === '/live.html') { res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>live</title>'); return; }
  const file = path.resolve(appDir, '.' + decodeURIComponent(pathname).replace(/^\/app/, ''));
  if (!pathname.startsWith('/app/') || !file.startsWith(appDir + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
});

// In the page: each source's calls, one after the other, with what each gave.
async function walk() {
  const { createBrowse } = await import('/app/js/browse.js');
  const { SOURCES } = await import('/app/js/sources/registry.js');
  const browse = createBrowse({ registry: SOURCES, transport: window.live });
  const out = [];
  const step = async (what, run, show) => {
    try { const value = await run(); out.push(`  ${what}: ${show(value)}`); return value; } catch (e) { out.push(`  ${what}: FAILED ${e.code} ${e.message}`); return null; }
  };
  for (const source of browse.sources()) {
    out.push(`${source.name} (${source.id})`);
    const listed = await step(`list ${source.lists[0]}`, () => browse.list(source.id, source.lists[0]),
      (l) => `${l.items.length} items, next ${l.next}; first: ${l.items.slice(0, 3).map((i) => `${i.title} <${i.ref}> cover ${i.cover}`).join(' | ')}`);
    const first = listed?.items[0];
    if (source.search && first) {
      const word = first.title.split(/\s+/).find((w) => w.length > 3) || first.title;
      await step(`search "${word}"`, () => browse.search(source.id, word), (l) => `${l.items.length} items, next ${l.next}; first: ${l.items[0]?.title}`);
    }
    if (!first) continue;
    const item = await step('item', () => browse.item(source.id, first.ref),
      (i) => `${i.title}, ${i.direction}, cover ${i.cover}, ${i.chapters?.length ?? 0} chapters (${i.chapters?.filter((c) => c.locked).length ?? 0} locked); first: ${JSON.stringify(i.chapters?.[0])}, last: ${JSON.stringify(i.chapters?.at(-1))}`);
    const chapter = item?.chapters?.find((c) => !c.locked);
    const values = chapter && await step('pages', () => browse.pages(source.id, chapter.ref), (v) => `${v.length}; first: ${JSON.stringify(v[0])}`);
    if (values?.length) await step('page 1', () => browse.page(source.id, values[0]), (p) => `${p.type}, ${p.bytes.byteLength} bytes`);
    if (item?.cover) await step('cover', () => browse.cover(source.id, item.cover), (p) => `${p.type}, ${p.bytes.byteLength} bytes`);
  }
  return out.join('\n');
}

app.whenReady().then(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const fetchFor = sourceFetcher({ sources: SOURCES, send: netSend(net, session.fromPartition('sources-live')) });
  let n = 0;
  const started = Date.now();
  ipcMain.handle('live:fetch', async (_event, id, request) => {
    const at = ((Date.now() - started) / 1000).toFixed(1);
    try {
      const answer = await fetchFor(id, request);
      console.log(`#${++n} ${at}s ${request.url} ${JSON.stringify(request.headers || {})} → ${answer.status} ${answer.url === request.url ? '' : `(at ${answer.url}) `}${JSON.stringify(answer.headers)} ${answer.body.byteLength} bytes`);
      return answer;
    } catch (e) {
      console.log(`#${++n} ${at}s ${request.url} → failed: ${e.message}`);
      throw e;
    }
  });
  const win = new BrowserWindow({ show: false, webPreferences: { preload } });
  await win.loadURL(`http://127.0.0.1:${server.address().port}/live.html`);
  try { console.log(`\n${await win.webContents.executeJavaScript(`(${walk})()`)}`); } catch (e) { console.log(`the walk failed: ${e.message}`); }
  server.close();
  app.quit();
});
app.on('quit', () => fs.rmSync(scratch, { recursive: true, force: true }));
