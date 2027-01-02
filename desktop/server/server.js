// server.js — the desktop app's local server: the app's own files for its windows, and the library
// over one connection per window or tab: a WebSocket, or WebRTC for the website's pages on another device
// (rtc.js). It listens on 127.0.0.1 only, and every request must name
// this server as its host (so a page that rebinds its own domain to this address gets nowhere).
// A library connection carries a token: the desktop app's own (for its windows) or the one a site
// was given when the person allowed it (/api/pair), which opens connections from that site only —
// and from the pages this server serves, which a helper of that site embeds handing them its token
// (a site's page can't always reach this server, a page served here always can). A page this server
// served, connecting without a token, is let in as the app's own: a browser names a page's origin
// truthfully, only this app's pages run at its address, the host check keeps a rebound domain out,
// and a program on this computer that could fake the origin can read the library's files anyway.
// The library's pages reach each other through it ('relay'), whatever their origin and browser, and
// a reader says which gallery it shows ('reading'). Any page of the library — the app's own, a site's —
// may also have the requests of the app's built-in sources made for it ('sourceFetch'), as the app's
// window has; a site's page, which may be newer than this app, asks first whether it makes them
// ('fetchesSources'). And any may ask the sources installed in the app ('installedSources', 'installedCall'),
// as its windows do; an app from before them refuses the question, and has none.
//
// Opened to the person's network (`lan`), it listens on every address of this computer, and its
// addresses and name there count as its own: any device on that network that reaches it is let in
// as a page it served — the person's choice, made knowing that. A domain rebound to one of those
// addresses still gets nowhere. The website's own pages on those devices connect by the link the app
// shows (connectLink; /connect leads there from a typed address), which carries this computer's
// addresses, the fingerprint of its certificate and a key: a page with that key is the website's.
import http from 'node:http';
import os from 'node:os';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { wire, BackendError, UI_DIR, pages } from './shared.js';
import { listenRtc } from './rtc.js';

export const PROTOCOL = 1;

// The library operations a window may call: the ones the app's library interface (api.js) uses.
export const OPS = new Set([
  'galleriesPage', 'galleriesCount', 'galleryIdsSorted', 'getGallery', 'getGalleriesByIds', 'getStats', 'tagCounts',
  'metaGetAllMap', 'resolveGalleryId', 'findSourceGalleries', 'makeSourceGalleries', 'galleryCreate', 'galleryKeep', 'mutateGallery', 'rebuildGalleryEntry', 'deleteGallery',
  'temporaryList', 'temporarySweep', 'temporarySize', 'temporaryClear', 'temporaryKeepFor', 'temporarySetKeepFor',
  'metaGet', 'metaGetAll', 'metaPut', 'personalGet', 'personalAll', 'personalSet',
  'seriesResolve', 'seriesChapters', 'seriesCommand', 'refreshSeriesAggregate',
  'pageList', 'pageDimensions', 'pageSources', 'pageHas', 'pageGet', 'getGalleryImageRecords', 'getPageBlob', 'pagePut', 'deleteStaleGalleryImages',
  'pageThumbGet', 'pageThumbKeys', 'pageThumbsPut', 'pageThumbsTotal', 'pageThumbsClear',
  'putTranslatedPage', 'putTranslatedImage', 'putPageStudy', 'setPagesOwn', 'clearGalleryTranslations',
  'listGalleryStudyRecords', 'putPageData',
  'coverGet', 'coverThumbnailGet', 'coverPreviewGet', 'coverThumbnailPut', 'coverPut',
  'sourceIconGet', 'sourceIconsAll', 'sourceIconPut',
  'transferIds', 'transferRead', 'transferWrite',
  'publishFeed', 'changeRevision', 'changesSince', 'integritySnapshot', 'clearAll', 'archiveGallery',
  'diskWrites', 'resetDiskWrites', 'upgradePending', 'upgradeBackup', 'upgradeGallery',
  'foldersList', 'folderAdd', 'folderRemove', 'folderSetDefault', 'folderHide', 'folderShow', 'folderClaim', 'folderScan', 'folderDismiss', 'moveGallery', 'pdfsWaiting', 'pdfSource', 'addRendered',
  'pdfFailed',
]);
// Of those, what only the app's own pages may do: change which folders the library is kept in.
const OWN_OPS = new Set(['folderAdd', 'folderRemove', 'folderSetDefault', 'folderHide', 'folderShow', 'folderClaim', 'folderDismiss']);
const MAX_ARGS = 8;
// What a window may hand the library's other windows: control signals and job status.
const RELAY_CHANNELS = new Set(['control', 'jobs']);
// The jobs a page may hand the app itself (runJob/stopJob), which runs them in its runner page so
// they go on whatever the page that asked does next: a translation, the polling that collects what
// the translation server has done ('poll'), and a download of a built-in source's gallery.
const RUN_KINDS = new Set(['translate', 'poll', 'download']);
// A job no longer running — done, failed or cancelled — has its gallery's files brought up to date
// then (library.js settle), rather than once the gallery has been left alone a while.
const JOB_ENDED = new Set(['done', 'error', 'cancelled']);
const MAX_FRAME = 1 << 30;

// What of the web root is served: the app (its pages, the one page with its first script and its
// bundle in assets/) and what its pages load, nothing else. The root is the built site; its service
// worker (sw.js, and the list of files it keeps, shell-files.js) is not among it — a page this server
// serves has the files at hand, and no worker.
const PUBLIC = new Set(['app', 'assets', 'icons', 'vendor', 'index.html', 'start.js', 'CHANGELOG.md']);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.wasm': 'application/wasm', '.mjs.map': 'application/json', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
};

// A failure as the window receives it: a BackendError's code, out of space as `quota`, anything
// else `aborted`.
function errorOf(e) {
  if (e instanceof BackendError) return { code: e.code, message: e.message, ...(e.reason ? { reason: e.reason } : {}), ...(e.owner ? { owner: e.owner } : {}),
    ...(e.galleries != null ? { galleries: e.galleries } : {}) };
  const text = String(e?.message || e);
  const quota = e?.code === 'ENOSPC' || /SQLITE_FULL|disk is full/i.test(text);
  return { code: quota ? 'quota' : 'aborted', message: text };
}

// A page opened as a window (a document, never a frame) is cross-origin isolated, so Chromium never
// gives it one renderer process with a frame of this address embedded elsewhere. On Windows a
// process smooths all its text one way, as the page that last said so asked: a frame whose embedder
// asks for no ClearType would turn the window's text greyscale. Credentialless: what a page loads
// from other addresses still loads, without cookies. A worker such a page starts (a picture put
// back, a thumbnail drawn) is refused unless its script says the same of itself.
const isolated = (req, file) => {
  const dest = req.headers['sec-fetch-dest'];
  if (dest === 'document' && file.endsWith('.html')) return { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };
  return dest === 'worker' ? { 'Cross-Origin-Embedder-Policy': 'credentialless' } : {};
};

// What a site's page needs to read an answer (its own origin, never a wildcard with credentials).
const cors = (origin) => (origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {});

const sameToken = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// This computer's IPv4 addresses on its networks (not loopback, not link-local): where other devices
// reach it. Read when asked, as they change (another network, a new lease).
export function networkAddresses() {
  const found = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) found.push(a.address);
  }
  return found;
}

// Start serving. `ports` are tried in turn (the first free one is used; 0 picks any). `origins` are
// the web origins allowed besides this server's own. `clients`, when given, lets sites ask to use
// the library: { tokenFor(origin) → its token or null, siteOf(token) → the site it was given to or
// null, approve(origin) → a new token once the person allows it, or null }. `lan`: open to the
// person's network as well. `sourceFetch(sourceId, request)`, when given, makes a built-in source's
// request (desktop/source-fetch.js) for the library's pages. `installed`, when given, asks the installed sources
// (desktop/source-library/asking.ts: sources(), call(source, call, args), each answering { ok, value } or
// { ok: false, code, message }). `site` and `identity` (identity.js), for the website's pages on other
// devices while it is open to them: the website's address, and what they know this computer by.
export async function startServer({ library, token, ports = [0], webRoot = path.dirname(UI_DIR), origins = [], version = '', clients = null, lan = false, jobs = null, sourceFetch = null, installed = null, site = null, identity = null }) {
  const root = path.resolve(webRoot);
  let port = 0, rtc = null;
  const names = () => (lan ? ['127.0.0.1', 'localhost', ...networkAddresses(), os.hostname().toLowerCase(), `${os.hostname().toLowerCase()}.local`]
    : ['127.0.0.1', 'localhost']);
  const hosts = () => new Set(names().map(name => `${name}:${port}`));
  const served = () => new Set(names().map(name => `http://${name}:${port}`));
  const allowed = () => new Set([...served(), ...origins]);

  async function serveFile(req, res, pathname) {
    // The app's pages at their clean addresses, by the app's own map (app/js/pages.js: its service
    // worker, its dev server and its preview answer them alike).
    const page = pages.pageFile(pathname.replace(/^\/+|\/+$/g, ''));
    const rel = page || decodeURIComponent(pathname).replace(/^\/+/, '');
    const parts = rel.split('/');
    if (!PUBLIC.has(parts[0]) || parts.some(p => p === '..' || p === '') || (parts[0] === 'app' && parts[1] === 'tests')) {
      res.writeHead(404).end();
      return;
    }
    let file = path.resolve(root, ...parts);
    if (!file.startsWith(root + path.sep)) { res.writeHead(404).end(); return; }
    let stat = await fsp.stat(file).catch(() => null);
    if (!stat && !path.extname(file)) { file += '.html'; stat = await fsp.stat(file).catch(() => null); }
    if (!stat?.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size, 'Cache-Control': 'no-cache', ...isolated(req, file) });
    if (req.method === 'HEAD') { res.end(); return; }
    res.end(await fsp.readFile(file));
  }

  // Where a page of the website connects to this library (app/js/library-location.js linkedLibrary), or
  // null while no other device can.
  function connectLink() {
    const addresses = rtc ? networkAddresses() : [];
    return addresses.length ? `${site}/#desktop=${addresses.join(',')}:${port}&certificate=${identity.fingerprint}&key=${identity.linkKey}` : null;
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (!hosts().has(String(req.headers.host || ''))) { res.writeHead(421).end(); return; }
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      const origin = req.headers.origin;
      // A site's page may ask first (CORS, and its browser's check before it reaches a local app).
      if (req.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
        res.writeHead(204, { ...cors(origin), 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'content-type',
          'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '600' }).end();
        return;
      }
      if (url.pathname === '/api/ping') {
        // Lets any page find the desktop app; it says nothing about the library.
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(origin) })
          .end(JSON.stringify({ app: 'shiori-desktop', protocol: PROTOCOL, version, ...(rtc ? { certificate: identity.fingerprint } : {}) }));
        return;
      }
      if (url.pathname === '/api/pair') {
        // A site asks to use the library: the person decides, in the desktop app.
        if (req.method !== 'POST' || !origin || !clients || allowed().has(origin)) { res.writeHead(403, cors(origin)).end(); return; }
        const given = clients.tokenFor(origin) || await clients.approve(origin);
        if (!given) { res.writeHead(403, cors(origin)).end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(origin) }).end(JSON.stringify({ token: given }));
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
      if (url.pathname === '/connect' && connectLink()) { res.writeHead(302, { Location: connectLink(), 'Cache-Control': 'no-store' }).end(); return; }
      // An old page's file, gone since the app's one page draws its address: sent on to that address.
      const moved = pages.movedTo(url.pathname.slice(1));
      if (moved != null) { res.writeHead(301, { Location: `/${moved}${url.search}`, 'Cache-Control': 'no-cache' }).end(); return; }
      await serveFile(req, res, url.pathname);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const origin = req.headers.origin;
    const key = url.searchParams.get('k');
    // The app's own windows (and a client with no page, as tests are) present the app's token; a
    // site presents the one it was given, from that site or from a page served here; any other page
    // served here comes without one.
    const own = (!!token && (!origin || allowed().has(origin)) && sameToken(key, token)) || (!key && served().has(origin));
    const siteToken = origin && clients ? clients.tokenFor(origin) : null;
    let site = siteToken && sameToken(key, siteToken) ? origin : null;
    if (!site && !own && clients && served().has(origin)) site = clients.siteOf(key);
    const ok = url.pathname === '/api/ws' && hosts().has(String(req.headers.host || '')) && (own || !!site);
    if (!ok) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    // scope: the pages that hear one another without this server (the same origin in the same browser).
    wss.handleUpgrade(req, socket, head, (ws) => connected(Object.assign(ws, { site, scope: url.searchParams.get('s') || origin || null })));
  });

  const send = async (ws, message) => {
    if (ws.readyState !== ws.OPEN) return;
    ws.send(await wire.encode(message));
  };
  // Every library connection open, however it is carried.
  const connections = new Set();
  function connected(ws) {
    connections.add(ws);
    // A gallery arriving in parts (transferWrite's `transfer`) is this connection's own: its id is
    // made unique here, and what its parts wrote goes if the connection does before the last part.
    ws.transferKey = crypto.randomUUID();
    ws.transfers = new Set();
    ws.on('close', () => {
      connections.delete(ws);
      if (ws.reading) library.leftReader(ws.reading);
      for (const id of ws.transfers) library.transferAbort(id).catch(() => {});
      ws.transfers.clear();
    });
    // A frame it won't take (past MAX_FRAME, or no proper frame) ends that connection, which ws
    // closes itself; unheard, the error would take the whole app down.
    ws.on('error', () => {});
    ws.on('message', async (data, isBinary) => {
      if (!isBinary) { ws.close(1003, 'binary frames only'); return; }
      let msg;
      try { msg = wire.decode(data); } catch { ws.close(1007, 'unreadable frame'); return; }
      const { id, op, args } = msg || {};
      try {
        if (op === 'relay') {
          // To the library's pages in other scopes: those in the sender's own get it from the sender.
          // (The desktop app's window and a browser tab at its address share an origin, not a scope.)
          const [channel, payload] = Array.isArray(args) ? args : [];
          if (!RELAY_CHANNELS.has(channel) || !payload || typeof payload !== 'object') throw new BackendError('invalid', 'nothing to relay');
          for (const other of connections) if (other !== ws && other.scope !== ws.scope) send(other, { push: channel, msg: payload }).catch(() => {});
          if (channel === 'jobs' && payload.gid != null && JOB_ENDED.has(payload.status)) library.settle(String(payload.gid));
          // The tasks page stopping a check of a library folder the app runs.
          if (channel === 'jobs' && payload.type === 'STOP_FOLDER_SCAN') library.stopFolderScan?.(String(payload.folder));
          await send(ws, { id, ok: true, result: true });
          return;
        }
        if (op === 'runJob' || op === 'stopJob') {
          // A job handed to the app (`jobs`, desktop/main.js: its runner page), from any page of the
          // library — its own window, or a site's tab that keeps its library here.
          const [kind, payload] = Array.isArray(args) ? args : [];
          if (!jobs || !RUN_KINDS.has(kind) || !payload || typeof payload !== 'object') throw new BackendError('invalid', 'no such job');
          const result = await jobs[op === 'runJob' ? 'run' : 'stop'](kind, payload);
          await send(ws, { id, ok: true, result: result ?? null });
          return;
        }
        if (op === 'sourceFetch') {
          // A built-in source's request, for any page of the library (the app's own, a site's tab, a
          // page a site's token was handed to), under the fetcher's rules alone: its bytes go back as
          // they came.
          const [sourceId, request] = Array.isArray(args) ? args : [];
          if (!sourceFetch) throw new BackendError('invalid', 'no operation sourceFetch');
          const answer = await sourceFetch(sourceId, request);
          await send(ws, { id, ok: true, result: { ...answer, body: new Uint8Array(answer.body) } });
          return;
        }
        if (op === 'installedSources' || op === 'installedCall') {
          // The installed sources, for any page of the library, as the app's windows ask them: the answer as it
          // came, a picture's bytes as they came.
          if (!installed) throw new BackendError('invalid', `no operation ${op}`);
          const [source, call, callArgs] = Array.isArray(args) ? args : [];
          const reply = op === 'installedSources' ? await installed.sources() : await installed.call(source, call, callArgs);
          const bytes = reply.ok && reply.value?.bytes instanceof ArrayBuffer;
          await send(ws, { id, ok: true, result: bytes ? { ...reply, value: { ...reply.value, bytes: new Uint8Array(reply.value.bytes) } } : reply });
          return;
        }
        if (op === 'fetchesSources') {
          // Whether this app makes those requests (an app from before it did has no such operation).
          await send(ws, { id, ok: true, result: !!sourceFetch });
          return;
        }
        if (op === 'reading') {
          // The gallery this page's reader shows now (null: none): in use (never archived meanwhile).
          // The one it leaves — for another, or by closing or going to another page — has its files
          // brought up to date then.
          const [gid] = Array.isArray(args) ? args : [];
          if (gid != null && typeof gid !== 'string') throw new BackendError('invalid', 'no gallery');
          const next = gid ?? null;
          if (ws.reading !== next) {
            if (ws.reading) library.leftReader(ws.reading);
            if (next) library.openedInReader(next);
            ws.reading = next;
          }
          await send(ws, { id, ok: true, result: true });
          return;
        }
        if (op === 'transferAbort') {
          const [transferId] = Array.isArray(args) ? args : [];
          const key = `${ws.transferKey}:${String(transferId)}`;
          ws.transfers.delete(key);
          await library.transferAbort(key);
          await send(ws, { id, ok: true, result: true });
          return;
        }
        if (!OPS.has(op) || !Array.isArray(args) || args.length > MAX_ARGS) throw new BackendError('invalid', `no operation ${op}`);
        if (OWN_OPS.has(op) && ws.site) throw new BackendError('invalid', `${op} is for the app's own pages`);
        const transfer = op === 'transferWrite' && args[1]?.transfer?.id != null ? args[1].transfer : null;
        if (transfer) {
          const key = `${ws.transferKey}:${String(transfer.id)}`;
          args[1] = { ...args[1], transfer: { id: key, first: transfer.first !== false, last: !!transfer.last } };
          ws.transfers.add(key);
          try {
            const result = await library.transferWrite(...args);
            if (transfer.last) ws.transfers.delete(key);
            await send(ws, { id, ok: true, result });
          } catch (e) {
            ws.transfers.delete(key);
            throw e;
          }
          return;
        }
        if (op === 'pageGet') {
          const result = await library.pageGet(args[0], args[1], args[2], args[3], wire.pageBytes, args[4]);
          const parts = await wire.encodePage({ id, ok: true, result });
          // No await between fragments. A simultaneous reply cannot enter
          // this message, even when several page reads finish together.
          if (ws.readyState === ws.OPEN) {
            for (let i = 0; i < parts.length; i++) ws.send(parts[i], { fin: i === parts.length - 1 });
          }
          return;
        }
        const result = await library[op](...args);
        await send(ws, { id, ok: true, result });
      } catch (e) {
        await send(ws, { id, ok: false, error: errorOf(e) }).catch(() => {});
      }
    });
  }
  const offPush = library.onPush((channel, msg) => {
    for (const ws of connections) send(ws, { push: channel, msg }).catch(() => {});
  });

  for (const candidate of ports) {
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(candidate, lan ? '0.0.0.0' : '127.0.0.1', () => { server.off('error', reject); resolve(); });
      });
      port = server.address().port;
      break;
    } catch (e) {
      if (e.code !== 'EADDRINUSE' || candidate === ports.at(-1)) throw e;
    }
  }
  // The website's pages on other devices. Without it (the port taken for UDP, say) they connect as before it.
  if (lan && site && identity) {
    const admit = (query) => {
      const of = sameToken(query.get('k'), identity.linkKey) ? site : clients?.siteOf(query.get('k'));
      return of ? { site: of, scope: query.get('s') || of } : null;
    };
    rtc = await listenRtc({ port, identity, maxFrame: MAX_FRAME, admit, connected })
      .catch((e) => { console.warn('[shiori] no connections over WebRTC:', String(e?.message || e)); return null; });
  }

  return {
    port,
    url: `http://127.0.0.1:${port}`,
    lan,
    connectLink,
    // Close the library connections a site has open (it was disconnected).
    dropSite(origin) { for (const ws of connections) if (ws.site === origin) ws.terminate(); },
    async close() {
      offPush();
      for (const ws of connections) ws.terminate();
      await rtc?.close();
      await new Promise(resolve => wss.close(() => resolve()));
      await new Promise(resolve => server.close(() => resolve()));
    },
  };
}
