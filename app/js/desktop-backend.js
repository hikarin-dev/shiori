// desktop-backend.js — the library kept by the desktop app, reached over its local connection. It
// offers the operations db.js offers, under the same names, so api.js can use either one. This
// page's own desktop library is the one library-location.js names: the desktop app's window says
// so itself; a site that chose the desktop library keeps its address and token; a page the desktop
// app serves at its own address is handed a site's token, or — opened there in a browser — is let
// in for being the app's own. Without any, this module stays inactive and opens nothing.
//
// Every call is one message over one connection (desktop-wire.js), sent in the order made: a WebSocket,
// or WebRTC from a page of the site to another computer (desktop-rtc.js says why). What the
// library announces arrives on the same connection and is handed to this window's own listeners
// (platform.feed, platform.control), as db.js's announcements are, and so does what its windows on
// other origins relay (cover refreshes, job status). If the desktop app goes away,
// calls reject with a BackendError `unavailable` and the connection is tried again; a site's
// desktop app found on another of its ports is followed there.
//
// createClient(config) opens another desktop library for one purpose (moving a library into it);
// its announcements aren't this window's.

import * as platform from './platform.js';
import { encode, decode } from './desktop-wire.js';
import { BackendError } from './backend-error.js';
import { translatedImage } from './page-image.js';
import { imageToBlob } from './image-util.js';
import { RtcSocket } from './desktop-rtc.js';
import { activeDesktop, certificateAt, findDesktop, onThisComputer, savedLocation, setLocation } from './library-location.js';

// The operations forwarded as they are (db.js's names).
const OPS = ['galleriesPage', 'galleriesCount', 'galleryIdsSorted', 'getGallery', 'getGalleriesByIds', 'getStats', 'tagCounts',
  'metaGetAllMap', 'resolveGalleryId', 'findSourceGalleries', 'makeSourceGalleries', 'galleryCreate', 'galleryKeep', 'mutateGallery', 'rebuildGalleryEntry', 'deleteGallery',
  'temporaryList', 'temporarySweep', 'temporarySize', 'temporaryClear', 'temporaryKeepFor', 'temporarySetKeepFor',
  'metaGet', 'metaGetAll', 'metaPut', 'personalGet', 'personalAll', 'personalSet', 'seriesResolve', 'seriesChapters', 'seriesCommand', 'refreshSeriesAggregate',
  'pageList', 'pageDimensions', 'pageSources', 'pageHas', 'pageGet', 'getGalleryImageRecords', 'pagePut', 'deleteStaleGalleryImages',
  'pageThumbGet', 'pageThumbKeys', 'pageThumbsPut', 'pageThumbsTotal', 'pageThumbsClear',
  'putTranslatedPage', 'putTranslatedImage', 'putPageStudy', 'setPagesOwn', 'clearGalleryTranslations',
  'listGalleryStudyRecords', 'putPageData', 'coverGet', 'coverThumbnailGet', 'coverPreviewGet', 'coverThumbnailPut', 'coverPut',
  'sourceIconGet', 'sourceIconsAll', 'sourceIconPut', 'transferIds', 'transferRead', 'transferWrite',
  'changeRevision', 'changesSince', 'integritySnapshot', 'clearAll', 'archiveGallery', 'diskWrites', 'resetDiskWrites', 'upgradePending', 'upgradeBackup', 'upgradeGallery',
  'runJob', 'stopJob', 'sourceFetch', 'fetchesSources', 'installedSources', 'installedCall', 'foldersList', 'folderAdd', 'folderRemove', 'folderSetDefault', 'folderHide', 'folderShow', 'folderClaim', 'folderScan', 'folderDismiss', 'moveGallery', 'pdfsWaiting', 'pdfSource', 'addRendered', 'pdfFailed'];

// A unique id. (A page at an address that isn't a secure one — another device reaching the desktop
// app over its network — has no randomUUID.)
const uniqueId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

// This page's scope: the pages that hear one another without the desktop app (BroadcastChannel —
// the same origin in the same browser, which is also what shares localStorage). The app relays a
// page's messages to the pages of every other scope. A page that can't keep one gets its own.
function relayScope() {
  try {
    let scope = globalThis.localStorage?.getItem('shiori:relayScope');
    if (!scope) { scope = uniqueId(); globalThis.localStorage?.setItem('shiori:relayScope', scope); }
    return scope;
  } catch { return uniqueId(); }
}

// A connection to the desktop library `config` names ({ url, token }; `own` for a page the desktop
// app serves itself, its window or a page at its address, whose address never changes — without a
// token when the app lets the page in for being its own). `announce`: hand what it announces to
// this window.
// A gallery written to the app goes in parts of about this many bytes of pictures: a message
// carries every picture it names, whole (held in memory on both sides while it travels), and the
// app takes messages only up to a size (server.js). The parts of one gallery are recorded together.
const PART_BYTES = 64 * 1024 * 1024;

// The bytes of the pictures in `value` (a page record, a cover).
function blobBytes(value) {
  if (value instanceof Blob) return value.size;
  if (!value || typeof value !== 'object') return 0;
  let n = 0;
  for (const v of Array.isArray(value) ? value : Object.values(value)) n += blobBytes(v);
  return n;
}

// `bundle` (transferWrite's) as bundles of at most `partBytes` of pictures each (a page larger than
// that goes on its own). Pages replace their own and leave the others, so the parts add up to the
// gallery. Its details and cover go with the first part, which holds its first pages (a cover is
// matched against the first page written with it).
function transferParts(bundle, partBytes) {
  const { pages = [], ...rest } = bundle || {};
  const galleryId = rest.galleryId ?? rest.meta?.galleryId ?? rest.stat?.galleryId ?? pages[0]?.galleryId;
  const groups = [[]];
  let size = blobBytes(rest.cover);
  for (const page of pages) {
    const n = blobBytes(page);
    if (groups.at(-1).length && size + n > partBytes) { groups.push([]); size = 0; }
    groups.at(-1).push(page);
    size += n;
  }
  return groups.map((group, i) => (i === 0 ? { ...rest, pages: group } : { galleryId, pages: group }));
}

export function createClient(config, { announce = false, partBytes = PART_BYTES } = {}) {
  let socket = null, opening = null, connected = false, retry = null, sent = Promise.resolve(), seq = 0, closed = false, refused = false;
  let shown = null;   // the gallery this page's reader shows
  const pending = new Map();
  const reconnects = new Set();
  const unavailable = new Set();
  const scope = relayScope();

  async function connect(url) {
    const query = `${config.token ? `k=${encodeURIComponent(config.token)}&` : ''}s=${encodeURIComponent(scope)}`;
    const overRtc = (certificate) => opened(new RtcSocket([url], certificate, query));
    if (config.certificate) return overRtc(config.certificate);
    // An app on another computer connected to by a typed address alone: how it is known is asked for, and
    // kept once it has worked. One from before this has no certificate, and is reached as it was.
    const certificate = globalThis.isSecureContext && !onThisComputer(url) ? await certificateAt(url) : null;
    if (certificate) {
      try {
        const rtc = await overRtc(certificate);
        config.certificate = certificate;
        keep({ url, certificate });
        return rtc;
      } catch {}
    }
    const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/api/ws?${query}`);
    ws.binaryType = 'arraybuffer';
    return opened(ws);
  }
  // This site's own location, when it is this one.
  function keep(now) {
    const saved = savedLocation();
    if (saved && saved.token === config.token) setLocation({ ...saved, ...now });
  }
  const opened = (ws) => new Promise((resolve, reject) => {
    let open = false;
    ws.onopen = () => { open = true; resolve(ws); };
    ws.onmessage = (ev) => receive(ev.data);
    ws.onclose = () => {
      refused = !open && !!ws.refused;
      if (!open) { reject(new BackendError('unavailable', 'the desktop app is not running')); return; }
      if (socket === ws) socket = null;
      for (const p of pending.values()) p.reject(new BackendError('unavailable', 'the desktop app closed the connection'));
      pending.clear();
      for (const cb of [...unavailable]) { try { cb(); } catch {} }
      // Keep listening for what the library announces: come back as soon as the app does.
      if (!closed && !retry) {
        retry = setTimeout(() => { retry = null; open_().catch(() => {}); }, 2000);
        retry.unref?.();   // (in Node, where tests run, waiting to reconnect keeps nothing alive)
      }
    };
    ws.onerror = () => {};
  });

  function open_() {
    if (socket?.readyState === 1) return Promise.resolve(socket);
    if (opening) return opening;
    opening = (async () => {
      try {
        let ws;
        try { ws = await connect(config.url); } catch (e) {
          // A site's desktop app may have started on another of its ports: follow it there. (Not one known by
          // its certificate: looking asks plain addresses, which the browser may ask the person about.)
          if (config.own || config.certificate) throw e;
          const url = await findDesktop({ preferred: config.url });
          if (!url || url === config.url) throw e;
          ws = await connect(url);
          config.url = url;
          keep({ url });
        }
        socket = ws;
        const again = connected;
        connected = true;
        if (again && shown != null) call('reading', shown).catch(() => {});
        if (again) for (const cb of [...reconnects]) { try { cb(); } catch {} }
        return ws;
      } finally { opening = null; }
    })();
    return opening;
  }

  function receive(data) {
    let msg;
    try { msg = decode(data, id => pending.get(id)?.decoderField); } catch { return; }
    if (msg?.push) {
      if (!announce) return;
      if (msg.push === 'feed') platform.feed.receive(msg.msg);
      else if (msg.push === 'control') platform.control.receive(msg.msg);
      else if (msg.push === 'jobs') platform.jobs.receive(msg.msg);
      return;
    }
    const p = pending.get(msg?.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(Object.assign(new BackendError(msg.error?.code || 'aborted', msg.error?.message || 'the desktop library refused'),
      msg.error?.reason ? { reason: msg.error.reason } : {}, msg.error?.owner ? { owner: msg.error.owner } : {},
      msg.error?.galleries != null ? { galleries: msg.error.galleries } : {}));
  }

  function call(op, ...args) { return request(op, args); }
  async function request(op, args, decoderField) {
    const ws = await open_();
    const id = ++seq;
    const result = new Promise((resolve, reject) => pending.set(id, { resolve, reject, decoderField }));
    // Frames go out in the order calls were made, though encoding one with images takes a moment.
    const frame = encode({ id, op, args });
    sent = sent.then(() => frame).then((bytes) => {
      if (!pending.has(id)) return;
      if (ws.readyState !== 1) throw new BackendError('unavailable', 'the desktop app closed the connection');
      ws.send(bytes);
    }).catch((e) => {
      const p = pending.get(id);
      if (p) { pending.delete(id); p.reject(e instanceof BackendError ? e : new BackendError('invalid', String(e?.message || e))); }
    });
    return result;
  }

  const client = Object.fromEntries(OPS.map(op => [op, (...args) => call(op, ...args)]));
  return Object.assign(client, {
    pageForDecoder(gid, n, key, pictures) {
      const field = pictures?.length === 1 && ['blob', 'translated', 'studyBg'].includes(pictures[0]) ? pictures[0] : null;
      return request('pageGet', [gid, n, key, pictures, field], field);
    },
    // A gallery in parts (transferParts) under one transfer id: the library records it with the last
    // part, whole, and drops what the others wrote should one fail. Resolves the library's { pages }.
    async transferWrite(bundle, opts = {}) {
      const parts = transferParts(bundle, partBytes);
      if (parts.length === 1) return call('transferWrite', parts[0], opts);
      const id = uniqueId();
      try {
        let result;
        for (let i = 0; i < parts.length; i++) {
          result = await call('transferWrite', parts[i], { ...opts, transfer: { id, first: i === 0, last: i === parts.length - 1 } });
        }
        return result;
      } catch (e) {
        call('transferAbort', id).catch(() => {});
        throw e;
      }
    },
    // Ends a run of silent writes; like db.js's, it returns at once.
    publishFeed(galleryId) { call('publishFeed', galleryId).catch(() => {}); },
    // Hands a message to this library's windows on other origins (platform.relayTo).
    relay(channel, msg) { call('relay', channel, msg).catch(() => {}); },
    // The gallery this page's reader shows (null: none), said again after a break in the connection:
    // the library writes a gallery's files once the reader leaves it.
    reading(gid) {
      shown = gid ?? null;
      call('reading', shown).catch(() => {});
    },
    // A page's image. A translated page kept as its study layers is composed here, where it can be
    // drawn; anything else comes as stored.
    async getPageBlob(galleryId, pageNum, variant) {
      if (variant !== 'translated') return call('getPageBlob', galleryId, pageNum, variant);
      const rec = await client.pageGet(galleryId, pageNum);
      if (!rec) return null;
      const translated = await translatedImage(rec);
      return imageToBlob(translated ?? rec.blob ?? rec.dataUrl);
    },
    // Called whenever the connection comes back after a break (api.events.watch catches up then),
    // and whenever it is lost.
    onReconnect(cb) { reconnects.add(cb); return () => reconnects.delete(cb); },
    onUnavailable(cb) { unavailable.add(cb); return () => unavailable.delete(cb); },
    // Whether the desktop library can be reached now (opening the connection if need be).
    reachable: () => open_().then(() => true, () => false),
    // Whether the app answered the last try, over WebRTC, and didn't let this page in.
    refused: () => refused,
    close() { closed = true; clearTimeout(retry); socket?.close(); },
  });
}

// ── This page's desktop library ──
const config = activeDesktop();
export const active = !!config;
const own = active ? createClient(config, { announce: true }) : null;
if (own) platform.relayTo((channel, msg) => own.relay(channel, msg));
const ownCall = (name) => (...args) => {
  if (!own) return Promise.reject(new BackendError('unavailable', 'this page has no desktop library'));
  return own[name](...args);
};

// ── Gallery ids are minted here, as in db.js (a timestamp, monotonic in this window) ──
let _lastGeneratedGalleryId = 0;
export function nextGalleryId() {
  _lastGeneratedGalleryId = Math.max(Date.now(), _lastGeneratedGalleryId + 1);
  return String(_lastGeneratedGalleryId);
}

export const galleriesPage = ownCall('galleriesPage');
export const galleriesCount = ownCall('galleriesCount');
export const galleryIdsSorted = ownCall('galleryIdsSorted');
export const getGallery = ownCall('getGallery');
export const getGalleriesByIds = ownCall('getGalleriesByIds');
export const getStats = ownCall('getStats');
export const tagCounts = ownCall('tagCounts');
export const metaGetAllMap = ownCall('metaGetAllMap');
export const resolveGalleryId = ownCall('resolveGalleryId');
export const findSourceGalleries = ownCall('findSourceGalleries');
export const makeSourceGalleries = ownCall('makeSourceGalleries');
export const galleryCreate = ownCall('galleryCreate');
export const galleryKeep = ownCall('galleryKeep');
export const mutateGallery = ownCall('mutateGallery');
export const rebuildGalleryEntry = ownCall('rebuildGalleryEntry');
export const deleteGallery = ownCall('deleteGallery');
// Temporary galleries (storage/temporary.js): the sweep asked here runs in the desktop app, which knows every reader.
export const temporaryList = ownCall('temporaryList');
export const temporarySweep = ownCall('temporarySweep');
export const temporarySize = ownCall('temporarySize');
export const temporaryClear = ownCall('temporaryClear');
export const temporaryKeepFor = ownCall('temporaryKeepFor');
export const temporarySetKeepFor = ownCall('temporarySetKeepFor');
export const metaGet = ownCall('metaGet');
export const metaGetAll = ownCall('metaGetAll');
export const metaPut = ownCall('metaPut');
export const personalGet = ownCall('personalGet');
export const personalAll = ownCall('personalAll');
export const personalSet = ownCall('personalSet');
export const seriesResolve = ownCall('seriesResolve');
export const seriesChapters = ownCall('seriesChapters');
export const seriesCommand = ownCall('seriesCommand');
export const refreshSeriesAggregate = ownCall('refreshSeriesAggregate');
export const pageList = ownCall('pageList');
export const pageDimensions = ownCall('pageDimensions');
export const pageThumbGet = ownCall('pageThumbGet');
export const pageThumbKeys = ownCall('pageThumbKeys');
export const pageThumbsPut = ownCall('pageThumbsPut');
export const pageThumbsTotal = ownCall('pageThumbsTotal');
export const pageThumbsClear = ownCall('pageThumbsClear');
export const pageSources = ownCall('pageSources');
export const pageHas = ownCall('pageHas');
export const pageGet = ownCall('pageGet');
export const pageForDecoder = ownCall('pageForDecoder');
export const getGalleryImageRecords = ownCall('getGalleryImageRecords');
export const pagePut = ownCall('pagePut');
export const deleteStaleGalleryImages = ownCall('deleteStaleGalleryImages');
export const putTranslatedPage = ownCall('putTranslatedPage');
export const putTranslatedImage = ownCall('putTranslatedImage');
export const putPageStudy = ownCall('putPageStudy');
export const setPagesOwn = ownCall('setPagesOwn');
export const clearGalleryTranslations = ownCall('clearGalleryTranslations');
export const listGalleryStudyRecords = ownCall('listGalleryStudyRecords');
export const putPageData = ownCall('putPageData');
export const coverGet = ownCall('coverGet');
export const coverThumbnailGet = ownCall('coverThumbnailGet');
export const coverPreviewGet = ownCall('coverPreviewGet');
export const coverThumbnailPut = ownCall('coverThumbnailPut');
export const coverPut = ownCall('coverPut');
export const sourceIconGet = ownCall('sourceIconGet');
export const sourceIconsAll = ownCall('sourceIconsAll');
export const sourceIconPut = ownCall('sourceIconPut');
export const transferIds = ownCall('transferIds');
export const transferRead = ownCall('transferRead');
export const transferWrite = ownCall('transferWrite');
export const changeRevision = ownCall('changeRevision');
export const changesSince = ownCall('changesSince');
export const integritySnapshot = ownCall('integritySnapshot');
export const clearAll = ownCall('clearAll');
export const archiveGallery = ownCall('archiveGallery');
export const diskWrites = ownCall('diskWrites');
export const resetDiskWrites = ownCall('resetDiskWrites');
export const upgradePending = ownCall('upgradePending');
export const upgradeBackup = ownCall('upgradeBackup');
export const upgradeGallery = ownCall('upgradeGallery');
export const getPageBlob = ownCall('getPageBlob');
// The library's folders (the desktop app keeps it in one or several: server/library.js).
export const foldersList = ownCall('foldersList');
export const folderAdd = (dir, opts = {}) => ownCall('folderAdd')(dir, opts);
export const folderClaim = ownCall('folderClaim');
export const pdfsWaiting = ownCall('pdfsWaiting');
export const pdfSource = ownCall('pdfSource');
export const addRendered = ownCall('addRendered');
export const pdfFailed = ownCall('pdfFailed');
export const folderRemove = (id, opts = {}) => ownCall('folderRemove')(id, opts);
export const folderSetDefault = ownCall('folderSetDefault');
export const folderHide = ownCall('folderHide');
export const folderShow = ownCall('folderShow');
export const folderDismiss = ownCall('folderDismiss');
// The app checks it as a job of its own (no progress handed back here).
export const folderScan = (id) => ownCall('folderScan')(id);
// The app moves it and answers once it has (no progress on the way).
export const moveGallery = (gid, to, { series = true } = {}) => ownCall('moveGallery')(gid, to, { series });
// A job handed to the desktop app itself (server.js runJob), which runs it whatever this page does next.
export const runJob = ownCall('runJob');
export const stopJob = ownCall('stopJob');
// A request of one of the app's built-in sources (browse.js), carried out by the desktop app (server.js
// sourceFetch) for any page whose library it keeps: one at its own address (opened there in a browser, or handed a
// site's token) and a site's own. (The app's window asks the app itself: platform.js sourceFetch.)
export const sourceFetch = own ? async (sourceId, request) => {
  const answer = await own.sourceFetch(sourceId, request);
  return { ...answer, body: await answer.body.arrayBuffer() };
} : null;
// Whether the desktop app makes them for this page: true, false, or null while that is still asked. A page the app
// serves itself is of its own version: it does. A site's page may be newer than the app (the site updates on its own,
// the app when the person lets it), so it asks the app it is connected to, once per connection (server.js
// fetchesSources): an app that doesn't answer the question makes none. `watchSourceFetch(cb)` tells of every change,
// until the stop it returns.
let fetching = !own ? false : config.own ? true : null;
let fetchingAsked = false;
const fetchingHeard = new Set();
function askFetching() {
  own.fetchesSources().then((yes) => yes === true, (e) => (e?.code === 'unavailable' ? fetching : false)).then((now) => {
    if (now === fetching) return;
    fetching = now;
    for (const cb of [...fetchingHeard]) { try { cb(); } catch {} }
  });
}
export function sourceFetchOffered() {
  if (fetching === null && !fetchingAsked) { fetchingAsked = true; own.onReconnect(askFetching); askFetching(); }
  return fetching;
}
export function watchSourceFetch(cb) { fetchingHeard.add(cb); return () => fetchingHeard.delete(cb); }
// The sources installed in the desktop app, asked by any page whose library it keeps (server.js installedSources,
// installedCall; the app's window asks the app itself: platform.js installed): sources() and call(source, call, args),
// each { ok, value } or { ok: false, code, message }, a picture's bytes as an ArrayBuffer. An app from before them
// refuses the question.
export const installed = own ? {
  sources: () => own.installedSources(),
  async call(source, call, args) {
    const reply = await own.installedCall(source, call, args);
    return reply.ok && reply.value?.bytes instanceof Blob ? { ...reply, value: { ...reply.value, bytes: await reply.value.bytes.arrayBuffer() } } : reply;
  },
} : null;
export function publishFeed(galleryId) { own?.publishFeed(galleryId); }
export function reading(galleryId) { own?.reading(galleryId); }
export function onReconnect(cb) { return own ? own.onReconnect(cb) : () => {}; }
export function onUnavailable(cb) { return own ? own.onUnavailable(cb) : () => {}; }
export const reachable = () => (own ? own.reachable() : Promise.resolve(false));
export const refused = () => !!own?.refused();
