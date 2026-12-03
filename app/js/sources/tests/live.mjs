// live.mjs — asks every built-in source's real site once, by hand only (never part of a test run), to notice
// a site whose pages changed: each of its lists, a search, the first series, its first free chapter's pages, that
// chapter's first picture (put back, for a source whose pages are scrambled) and the series' cover. Through the
// same path as Shiori Desktop: the engine (browse.js) and the source's module in a page (hidden), their requests
// carried out by the main process (desktop/source-fetch.js, on a session kept in memory only), at the source's
// pace. About eight requests a source; each is printed with its answer's status and headers, each step with the
// time it took.
//
// From desktop/, with ELECTRON_RUN_AS_NODE unset:
//   npx electron ../app/js/sources/tests/live.mjs [id…] [--short | --icon | --list | --filter | --sign-in] [--save <folder>] [--item <ref>]
// (--item last: npx loses what follows an address with a query in it.)
// Only the sources named, when some are; --item reads that series in place of the list's first (one short enough
// to list in a few requests); --save writes every answer's body there (#<n>-<source>) and each first picture as
// the engine gave it (<source>-page1.<type>), to look at. --short checks a site with the fewest requests: its lists,
// the first series, its first free chapter's pages and first picture (no search, no cover), and stops the site at
// its first failure. --icon asks each site for its icon alone (one request a site). --list asks each site for its
// first list alone (one request a site) and says what details its items carry. --filter asks each site for its first
// list that has filters, with its first filter's second option alone (a genre's, a weekday's: one request a site), else
// for its first list as --list does.
// --sign-in checks only the sources with accounts, two requests each and one site after another:
// its sign-in page answers (asked as the sign-in window asks it, redirects followed), and its account() answers no one
// signed in (the session has no cookies). It never signs in.
import { app, BrowserWindow, ipcMain, net, session } from 'electron';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const { SOURCES } = await import('../registry.js');
const { sourceFetcher, netSend } = await import('../../../../desktop/source-fetch.js');
const { prepareSession } = await import('../../../../desktop/source-sign-in.js');
const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith('live.mjs')) + 1);
const saveAt = args.includes('--save') ? path.resolve(args[args.indexOf('--save') + 1]) : null;
const given = args.includes('--item') ? args[args.indexOf('--item') + 1] : null;
const short = args.includes('--short');
const icons = args.includes('--icon');
const lists = args.includes('--list');
const filtered = args.includes('--filter');
const signIns = args.includes('--sign-in');
const only = args.filter((a, i) => !a.startsWith('--') && !['--save', '--item'].includes(args[i - 1]));
if (saveAt) fs.mkdirSync(saveAt, { recursive: true });

// Any failure is printed and ends the run: never Electron's error dialog, which waits for someone to press OK.
process.on('uncaughtException', (e) => { console.error(`live.mjs failed: ${e?.stack || e}`); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error(`live.mjs failed: ${e?.stack || e}`); process.exit(1); });

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-live-'));
app.setPath('userData', scratch);
const preload = path.join(scratch, 'preload.cjs');
fs.writeFileSync(preload, "const { contextBridge, ipcRenderer } = require('electron');"
  + "contextBridge.exposeInMainWorld('live', (id, request) => ipcRenderer.invoke('live:fetch', id, request));"
  + "contextBridge.exposeInMainWorld('liveSignInPage', (id) => ipcRenderer.invoke('live:sign-in-page', id));");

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
async function walk(only, given, short, icons, signIns, lists, filtered) {
  const { createBrowse } = await import('/app/js/browse.js');
  const { SOURCES } = await import('/app/js/sources/registry.js');
  const browse = createBrowse({ registry: SOURCES, transport: window.live });
  const out = [], pictures = [];
  if (signIns) {
    for (const source of browse.sources().filter((s) => s.signIn && (!only.length || only.includes(s.id)))) {
      out.push(`${source.name} (${source.id})`);
      try { out.push(`  sign-in page: ${await window.liveSignInPage(source.id)}`); } catch (e) { out.push(`  sign-in page: FAILED ${e.message}`); }
      try { out.push(`  account: ${JSON.stringify(await browse.account(source.id))}`); } catch (e) { out.push(`  account: FAILED ${e.code} ${e.message}`); }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return { text: out.join('\n'), pictures };
  }
  let failed = false;   // (--short: the site's first failure ends its check)
  const step = async (what, run, show) => {
    if (failed) return null;
    const started = performance.now();
    try {
      const value = await run();
      out.push(`  ${what} (${Math.round(performance.now() - started)} ms): ${show(value)}`);
      return value;
    } catch (e) { out.push(`  ${what}: FAILED ${e.code} ${e.message}`); failed = short; return null; }
  };
  for (const source of browse.sources().filter((s) => !only.length || only.includes(s.id))) {
    out.push(`${source.name} (${source.id})`);
    failed = false;
    if (icons) {
      await step('icon', () => browse.icon(source.id), (p) => `${p.type}, ${p.bytes.byteLength} bytes`);
      continue;
    }
    if (filtered) {
      const f = source.filters.find((x) => x.on.some((on) => on !== 'search') && x.options?.length > 1);
      const kind = f ? f.on.find((on) => on !== 'search') : source.lists[0].id;
      const how = f ? { filters: { [f.id]: [f.options[1].id] } } : {};
      await step(`list ${kind} ${JSON.stringify(how)}`, () => browse.list(source.id, kind, null, false, how),
        (l) => `${l.items.length} items, ${l.items.filter((i) => i.details).length} with details; first: ${l.items.slice(0, 3).map((i) => `${i.title} <${i.ref}>`).join(' | ')}`);
      continue;
    }
    if (lists) {
      await step(`list ${source.lists[0].id}`, () => browse.list(source.id, source.lists[0].id),
        (l) => `${l.items.length} items, ${l.items.filter((i) => i.details).length} with details; the first's: ${JSON.stringify(l.items.find((i) => i.details)?.details ?? null)}`);
      continue;
    }
    let listed;
    for (const { id: kind } of source.lists) {
      const part = await step(`list ${kind}`, () => browse.list(source.id, kind),
        (l) => `${l.items.length} items, next ${l.next}; first: ${l.items.slice(0, 3).map((i) => `${i.title} <${i.ref}> cover ${i.cover}`).join(' | ')}`);
      listed ??= part?.items.length ? part.items : null;
    }
    const first = listed?.[0];
    if (source.search && first && !short) {
      const word = first.title.split(/\s+/).find((w) => w.length > 3) || first.title;
      await step(`search "${word}"`, () => browse.search(source.id, word), (l) => `${l.items.length} items, next ${l.next}; first: ${l.items[0]?.title}`);
    }
    if (!first && !given) continue;
    // The series given, else the first anyone may read (one that wants a sign-in, the next: at most three).
    let item = null;
    for (const entry of given ? [{ title: 'given', ref: given }] : listed.slice(0, short ? 1 : 3)) {
      let refused = false;
      item = await step(`item ${entry.title}`, () => browse.item(source.id, entry.ref).catch((e) => { refused = e.code === 'sign-in'; throw e; }),
        (i) => `${i.title}, ${i.direction}, cover ${i.cover}, ${i.chapters?.length ?? 0} chapters (${i.chapters?.filter((c) => c.locked).length ?? 0} locked); first: ${JSON.stringify(i.chapters?.[0])}, last: ${JSON.stringify(i.chapters?.at(-1))}`);
      if (!refused) break;
    }
    const chapter = item?.chapters?.find((c) => !c.locked);
    const values = chapter && await step('pages', () => browse.pages(source.id, chapter.ref), (v) => `${v.length}; first: ${JSON.stringify(v[0])}`);
    const picture = values?.length && await step('page 1', () => browse.page(source.id, values[0]), (p) => `${p.type}, ${p.bytes.byteLength} bytes`);
    if (picture) {
      const bytes = new Uint8Array(picture.bytes);
      let text = '';
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      pictures.push({ name: `${source.id}-page1.${picture.type.split('/')[1]}`, base64: btoa(text) });
    }
    if (item?.cover && !short) await step('cover', () => browse.cover(source.id, item.cover), (p) => `${p.type}, ${p.bytes.byteLength} bytes`);
  }
  return { text: out.join('\n'), pictures };
}

app.whenReady().then(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  // The sources' session as Shiori Desktop prepares it (its user agent), kept in memory only.
  const ses = session.fromPartition('sources-live');
  prepareSession(ses);
  const fetchFor = sourceFetcher({ sources: SOURCES, send: netSend(net, ses) });
  // A sign-in page, asked as its window would ask it (redirects followed): its status and where it ended.
  ipcMain.handle('live:sign-in-page', (_event, id) => new Promise((resolve, reject) => {
    const page = SOURCES.find((s) => s.id === id)?.signIn?.page;
    if (!page) { reject(new Error(`no sign-in for ${id}`)); return; }
    const request = net.request({ url: page, session: ses, useSessionCookies: true });
    let at = page;
    request.on('redirect', (_status, _method, next) => { at = next; request.followRedirect(); });
    request.on('response', (response) => {
      let bytes = 0;
      response.on('data', (chunk) => { bytes += chunk.length; });
      response.on('end', () => {
        console.log(`#${++n} ${((Date.now() - started) / 1000).toFixed(1)}s ${page} → ${response.statusCode} ${at === page ? '' : `(at ${at}) `}${bytes} bytes`);
        resolve(`${response.statusCode}${at === page ? '' : ` at ${at}`}, ${bytes} bytes`);
      });
    });
    request.on('error', reject);
    request.end();
  }));
  let n = 0;
  const started = Date.now();
  ipcMain.handle('live:fetch', async (_event, id, request) => {
    const at = ((Date.now() - started) / 1000).toFixed(1);
    try {
      const answer = await fetchFor(id, request);
      console.log(`#${++n} ${at}s ${request.url} ${JSON.stringify(request.headers || {})} → ${answer.status} ${answer.url === request.url ? '' : `(at ${answer.url}) `}${JSON.stringify(answer.headers)} ${answer.body.byteLength} bytes`);
      if (saveAt) fs.writeFileSync(path.join(saveAt, `#${n}-${id}`), Buffer.from(answer.body));
      return answer;
    } catch (e) {
      console.log(`#${++n} ${at}s ${request.url} → failed: ${e.message}`);
      throw e;
    }
  });
  const win = new BrowserWindow({ show: false, webPreferences: { preload } });
  await win.loadURL(`http://127.0.0.1:${server.address().port}/live.html`);
  try {
    const { text, pictures } = await win.webContents.executeJavaScript(`(${walk})(${JSON.stringify(only)}, ${JSON.stringify(given)}, ${short}, ${icons}, ${signIns}, ${lists}, ${filtered})`);
    console.log(`\n${text}`);
    for (const p of saveAt ? pictures : []) fs.writeFileSync(path.join(saveAt, p.name), Buffer.from(p.base64, 'base64'));
  } catch (e) { console.log(`the walk failed: ${e.message}`); }
  server.close();
  app.quit();
});
// Chromium may still hold files of its folder as the app quits: tried a while, else left in the temp folder.
app.on('quit', () => {
  try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.log(`left ${scratch}: ${e.code}`); }
});
