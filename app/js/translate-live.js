// translate-live.js — pictures translated as they come, through a live session on the translation
// server: one opening, pictures added to it over time, each returned as it is done. Two kinds:
//   • pictures the caller holds: nothing is stored anywhere; each comes back as one flat image (the
//     server's render, or its study layers composed as page-image.js composes a page's);
//   • pages of a gallery in the library: stored as a gallery translation stores them (translate.js),
//     as a translation of only those pages would be (they keep its settings from then on).
// The same server, settings and account as gallery translation, and the same rules: nothing is asked
// of a server before translation is set up here; remote uploads are fitted copies of accepted types.
// Sessions live in this context's memory only: no job list, no history, no task.
//
// An error is a LiveError, whose `code` says what happened in a way a caller can act on:
//   not_set_up         translation has not been set up here (no server, no account)
//   model_unavailable  a model the settings name is not on this server
//   busy               a benchmark runs (here or on the server)
//   unsupported        the server has no live sessions
//   unreachable        no answer from the server that can be read: it is down or elsewhere, or it does
//                      not accept this app's address (a browser refusing the answer for its origin, CORS,
//                      looks the same here); or it could not describe its pipeline. Told at once, never
//                      retried here.
//   unauthorized / forbidden   the access token or key is missing, wrong or not allowed
//   page_limit         the account has none of its plan's pages left for now
//   not_in_plan        the account's plan has no live translation
//   rate_limited       an opening refused: too many translations at once
//   queue_full         an add refused: too many pictures wait; add again once some are done
//   session_full       the session has taken all the pictures it may: close it and open another
//   too_large          the server refused the request's size
//   unavailable        the server is at capacity
//   no_session         no such session here
//   server_error       any other refusal

import * as api from './api.js';
import * as platform from './platform.js';
import { refusedForNow } from './backend-error.js';
import { decodePageData } from './page-data.js';
import { hasTranslation, composeLayers } from './page-image.js';
import { imageToBlob, imageToDataUrl } from './image-util.js';
import { getCapabilities } from './capabilities.js';
import { BENCHMARK_LOCK } from './benchmark-core.js';
import { buildConfig, migrateTranslateSettings, batchCap, unavailableChoices } from './translate-config.js';
import {
  hasConfiguredServer, serverUrlFromSettings, isLocalServer, authHeaders, refusal, fitForUpload, uploadableMagic,
  PAGE_BYTE_CAP, resolvePipeline, translationEntry, newJobId, finishGallery, imageMime,
  pollFrames, pageFrame, studyLayers, storeTranslatedPage, storeStudyPage,
} from './translate.js';

export class LiveError extends Error {
  constructor(code, message = code) { super(message); this.name = 'LiveError'; this.code = code; }
}

// A remote server takes a request of up to 120 MB: eight pictures at their 8 MB cap each go in one.
const REMOTE_PER_ADD = 8;
// A session nobody asked about for this long is forgotten here (the server lets it go after 2 min).
const IDLE_MS = 10 * 60 * 1000;

const _sessions = new Map();    // id → session
const _ofGallery = new Map();   // gallery id → its session's id

// The library's translation settings, or not_set_up. Linking an account stores its server's address
// as if it had been typed, so a stored address covers both.
async function _settings() {
  const { translateSettings } = await platform.kv.get(['translateSettings']);
  if (!hasConfiguredServer(translateSettings)) throw new LiveError('not_set_up', 'translation is not set up');
  return migrateTranslateSettings(translateSettings);
}

// A limit of the account's plan says which by its own code.
const LIMIT_CODES = { pages: 'page_limit', live: 'not_in_plan', jobs_at_once: 'rate_limited', spending: 'unavailable' };

function _code(status, route) {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404 || status === 405) return route === 'open' ? 'unsupported' : 'no_session';
  if (status === 409) return 'busy';
  if (status === 413) return 'too_large';
  if (status === 429) return route === 'add' ? 'queue_full' : 'rate_limited';
  if (status === 503) return 'unavailable';
  return 'server_error';
}

async function _post(s, route, fields) {
  const form = new FormData();
  for (const [name, value, filename] of fields) filename ? form.append(name, value, filename) : form.append(name, value);
  let resp;
  try { resp = await fetch(`${s.serverUrl}/translate/live/${route}`, { method: 'POST', body: form, headers: authHeaders(s.ts) }); }
  catch { throw new LiveError('unreachable', 'could not reach translation server'); }
  if (!resp.ok) {
    const { code, error } = await refusal(resp);
    throw new LiveError(LIMIT_CODES[code] ?? _code(resp.status, route), error);
  }
  return resp;
}

// One request on a session at a time, in the order asked: a poll's cursor and an add's numbering
// never cross.
function _serial(s, fn) {
  const run = s.chain.then(fn);
  s.chain = run.catch(() => {});
  return run;
}

function _sweep() {
  const now = Date.now();
  for (const s of _sessions.values()) if (now - s.touched > IDLE_MS) _forget(s);
}

// Drops the session here and closes the server's (a 404 there: it is gone already).
function _forget(s) {
  _sessions.delete(s.id);
  if (s.gid != null && _ofGallery.get(s.gid) === s.id) _ofGallery.delete(s.gid);
  const closing = s.server ? _post(s, 'close', [['session', s.server.id]]).catch(() => {}) : Promise.resolve();
  s.server = null;
  return closing;
}

function _session(id) {
  _sweep();
  const s = _sessions.get(String(id ?? ''));
  if (!s) throw new LiveError('no_session', 'no such session');
  s.touched = Date.now();
  return s;
}

function _newSession(gid = null) {
  const id = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const s = {
    id, gid, ts: null, serverUrl: '', server: null, chain: Promise.resolve(), touched: Date.now(),
    lost: [],              // keys whose server session went away before they were done: failed at the next poll
    sources: new Map(),    // a gallery's page → what it showed when it was read (api.js pages.sources)
  };
  _sessions.set(id, s);
  if (gid != null) _ofGallery.set(gid, id);
  return s;
}

// Opens the server's session with the settings as they are now. A gallery's gets a translation of its
// own (`job`), recorded in the gallery's metadata before any page names it.
async function _open(s) {
  const ts = await _settings();
  const serverUrl = serverUrlFromSettings(ts);
  const { doc: caps } = await getCapabilities(serverUrl, ts);
  if (caps && unavailableChoices(ts, caps).length) {
    throw new LiveError('model_unavailable', 'a model chosen in Settings → Translation is not available on this translation server');
  }
  const config = buildConfig(ts, caps);
  Object.assign(s, { ts, serverUrl });
  let job = null, entry = null, sourceUrl = '';
  if (s.gid != null) {
    const resolved = await resolvePipeline(serverUrl, ts, config);
    if (!resolved) throw new LiveError('unreachable', 'the translation server could not describe its pipeline');
    job = newJobId();
    entry = translationEntry(resolved);
    sourceUrl = (await api.meta.get(s.gid))?.sourceUrl || '';
  }
  const capture = s.gid != null && !!ts.saveSnapshots;   // pipeline data only for a page kept with its snapshots
  const fields = [['config', JSON.stringify(config)], ['batch_size', String(batchCap(caps, config.translator.translator, ts.batchCaps))]];
  if (!capture) fields.push(['capture', '0']);
  if (sourceUrl) fields.push(['source_url', sourceUrl]);
  const open = async () => {
    const answer = await (await _post(s, 'open', fields)).json().catch(() => null);
    if (typeof answer?.session !== 'string') throw new LiveError('server_error', 'translation server returned no session');
    return answer;
  };
  // A benchmark measures the server alone, as for a gallery translation (translate.js startTranslation).
  const answer = globalThis.navigator?.locks
    ? await navigator.locks.request(BENCHMARK_LOCK, { mode: 'shared', ifAvailable: true }, (lock) => {
      if (!lock) throw new LiveError('busy', 'A translation benchmark is running. Try again after it finishes.');
      return open();
    })
    : await open();
  if (s.gid != null) {
    const meta = await api.meta.get(s.gid);
    if (meta) await api.galleries.mutate(s.gid, { translations: { ...(meta.translations || {}), [job]: entry } }, { silent: true, onlyIfExists: true });
  }
  s.server = {
    id: answer.session, limits: answer.limits || {}, cursor: 0, count: 0, sent: 0, queue: 0, job, entry,
    keys: new Map(),      // index → key, every picture added
    indexOf: new Map(),   // key → index
    pending: new Set(),   // indexes added and not yet done or failed
    awaiting: new Set(),  // indexes whose page came without an image: its study layers are next
    staged: new Map(),    // index → pipeline data (status 9) waiting for its page
  };
}

// The server's session went away (closed, timed out, restarted): what was pending there fails at the
// next poll, for the caller to send again; the next add opens another.
function _lose(s) {
  for (const index of s.server?.pending || []) s.lost.push(s.server.keys.get(index));
  s.server = null;
}

// The copy sent: a remote server takes pictures of accepted types up to 8 MB (translate.js).
async function _uploadCopy(s, blob) {
  if (isLocalServer(s.serverUrl)) return blob;
  const copy = await fitForUpload(blob);
  const head = new Uint8Array(await copy.slice(0, 16).arrayBuffer());
  return copy.size <= PAGE_BYTE_CAP && uploadableMagic(head) ? copy : null;
}

// Adds pictures ({ key, blob, source? }) to the session, opening the server's session first when
// there is none. A key already waiting there is not sent again: it keeps the source it was sent with. Resolves { added: [key], failed: [{ key,
// reason }] }; throws when none could be added for a reason that is the session's, not a picture's.
async function _add(s, items) {
  if (!s.server) await _open(s);
  const added = [], failed = [], send = [];
  for (const item of items) {
    const index = s.server.indexOf.get(item.key);
    if (index != null && s.server.pending.has(index)) { added.push(item.key); continue; }
    if (!item.blob) { failed.push({ key: item.key, reason: 'unreadable' }); continue; }
    const copy = await _uploadCopy(s, item.blob);
    if (!copy) failed.push({ key: item.key, reason: 'unsupported' });
    else send.push({ key: item.key, blob: copy, source: item.source });
  }
  const limit = s.server.limits.pages;
  if (limit != null && send.length && s.server.count + send.length > limit) throw new LiveError('session_full', 'this session has taken all the pictures it may');
  const per = isLocalServer(s.serverUrl) ? Math.max(1, send.length) : REMOTE_PER_ADD;
  for (let i = 0; i < send.length; i += per) {
    const part = send.slice(i, i + per);
    let answer;
    try {
      answer = await _sendPart(s, part);
    } catch (e) {
      // Pictures already added stay; the rest fail with the reason, for the caller to send again.
      if (!added.length && !i) throw e;
      for (const { key } of send.slice(i)) failed.push({ key, reason: e.code || 'server_error' });
      break;
    }
    part.forEach(({ key, source }, j) => {
      const index = answer.indexes[j];
      if (source !== undefined) s.sources.set(key, source);
      s.server.keys.set(index, key);
      s.server.indexOf.set(key, index);
      s.server.pending.add(index);
      added.push(key);
    });
    s.server.count = Number(answer.pages) || s.server.count + part.length;
  }
  // A key sent again after its session went away is no longer lost.
  const taken = new Set(added);
  if (s.lost.length) s.lost = s.lost.filter((key) => !taken.has(key));
  return { added: items.map((item) => item.key).filter((key) => taken.has(key)), failed };
}

async function _sendPart(s, part, again = true) {
  const fields = [['session', s.server.id]];
  for (const { key, blob } of part) fields.push(['image', blob, 'page'], ['key', key]);
  try {
    const answer = await (await _post(s, 'add', fields)).json().catch(() => null);
    if (!Array.isArray(answer?.indexes) || answer.indexes.length !== part.length) throw new LiveError('server_error', 'translation server returned no numbering');
    return answer;
  } catch (e) {
    if (e.code !== 'no_session' || !again) throw e;
    _lose(s);
    await _open(s);
    return _sendPart(s, part, false);
  }
}

// ── Pictures the caller holds ────────────────────────────────────────────────────────────────
export async function openHeld() {
  _sweep();
  await _settings();
  const s = _newSession();
  try { await _serial(s, () => _open(s)); }
  catch (e) { _forget(s); throw e; }
  return { session: s.id };
}

// `images`: [{ key, blob }].
export async function addHeld(id, images) {
  const s = _session(id);
  if (s.gid != null) throw new LiveError('no_session', 'that session is a gallery\'s');
  return _serial(s, () => _add(s, images));
}

// ── Pages of a gallery in the library ────────────────────────────────────────────────────────
// Whether a translation of the gallery runs (or is queued) anywhere this library hears of.
async function _galleryBusy(gid) {
  if (await platform.translateResume.get(gid)) return true;
  if ((await platform.jobsPending.all()).some((e) => e.key === `${gid}:translate`)) return true;
  return (await platform.jobs.current()).some((j) => String(j.gid) === gid && j.kind === 'translate'
    && (j.status === 'started' || j.status === 'progress'));
}

// Adds the gallery's pages `urls` that have no translation yet to its session, opened on first use.
// Resolves { session, added: [url], skipped: [{ url, reason }], failed: [{ url, reason }] }; a page
// is skipped as 'not_stored', 'translated' or 'in_job' (a translation of the gallery runs).
export async function translatePages(galleryId, urls) {
  _sweep();
  const gid = String(galleryId);
  await _settings();
  let s = _sessions.get(_ofGallery.get(gid));
  const unique = [...new Set(urls)];
  if (await _galleryBusy(gid)) return { session: s?.id ?? null, added: [], skipped: unique.map((url) => ({ url, reason: 'in_job' })), failed: [] };
  // What each page shows, read before its picture is, as for a gallery translation.
  const sources = await api.pages.sources(gid);
  const byUrl = new Map((await api.pages.all(gid)).filter((r) => r.blob ?? r.dataUrl).map((r) => [r.url, r]));
  const skipped = [], wanted = [];
  for (const url of unique) {
    const rec = byUrl.get(url);
    if (!rec) skipped.push({ url, reason: 'not_stored' });
    else if (hasTranslation(rec)) skipped.push({ url, reason: 'translated' });
    else wanted.push(rec);
  }
  if (!wanted.length) return { session: s?.id ?? null, added: [], skipped, failed: [] };
  const fresh = !s;
  s ??= _newSession(gid);
  s.touched = Date.now();
  try {
    const { added, failed } = await _serial(s, async () => {
      const items = [];
      for (const rec of wanted) items.push({ key: rec.url, blob: await imageToBlob(rec.blob ?? rec.dataUrl), source: sources?.[rec.pageNum] ?? '' });
      return _add(s, items);
    });
    return { session: s.id, added, skipped, failed: failed.map(({ key, reason }) => ({ url: key, reason })) };
  } catch (e) {
    if (fresh && !s.server) _forget(s);
    throw e;
  }
}

// ── Both kinds ───────────────────────────────────────────────────────────────────────────────
// One poll of the server: what is done, what failed and what still waits, each by key (a gallery's
// by url). Done pictures the caller holds come back as data URLs; a gallery's pages are stored first.
export async function poll(id) {
  const s = _session(id);
  return _serial(s, () => _poll(s));
}

async function _poll(s) {
  const gallery = s.gid != null;
  const name = gallery ? 'url' : 'key';
  const done = [], failed = [];
  const fail = (key, reason) => failed.push({ [name]: key, reason });
  const lost = () => { for (const key of s.lost.splice(0)) fail(key, 'session_lost'); };
  const result = () => {
    const { pending = new Set(), keys, sent = 0, queue = 0 } = s.server || {};
    return { done, failed, queue,
      pending: [...pending].sort((a, b) => a - b).map((index) => ({ [name]: keys.get(index), state: index < sent && !queue ? 'reading' : 'waiting' })) };
  };
  if (!s.server) { lost(); return result(); }
  const server = s.server;
  let resp;
  try { resp = await _post(s, 'poll', [['session', server.id], ['since', String(server.cursor)]]); }
  catch (e) {
    if (e.code !== 'no_session') throw e;
    _lose(s);
    lost();
    return result();
  }
  const buf = new Uint8Array(await resp.arrayBuffer());
  const dec = new TextDecoder();
  let meta = null, nums = null, stored = false;
  const numOf = async (url) => { nums ??= new Map((await api.pages.list(s.gid)).map((p) => [p.url, p.pageNum])); return nums.get(url); };
  // A page the library refuses to change now (its folder hidden, or another app's for now) fails.
  const store = (write) => write().catch((e) => { if (refusedForNow(e) || e?.reason === 'hidden') return { refused: true }; throw e; });
  const finish = (index, ok, reason) => {
    server.pending.delete(index);
    server.awaiting.delete(index);
    if (ok) done.push(gallery ? { url: server.keys.get(index) } : ok);
    else fail(server.keys.get(index), reason);
  };

  for (const { status, data } of pollFrames(buf)) {
    if (status === 7) { try { meta = JSON.parse(dec.decode(data)); } catch {} continue; }
    if (status !== 9 && status !== 5 && status !== 6 && status !== 8) continue;
    const frame = pageFrame(data, server.id);
    if (!frame || !server.keys.has(frame.index)) continue;
    const { index, payload } = frame;
    const key = server.keys.get(index);
    if (status === 9) {
      if (!gallery) continue;
      const page = decodePageData(payload);
      if (page) server.staged.set(index, page);
    } else if (status === 8) {
      if (server.pending.has(index)) finish(index, false, 'failed');
    } else if (status === 5) {
      if (!server.pending.has(index) || server.awaiting.has(index)) continue;
      if (!gallery) {
        if (!payload.length) server.awaiting.add(index);   // the page is its study layers, next
        else finish(index, { key, dataUrl: await imageToDataUrl(new Blob([payload], { type: imageMime(payload) })) });
        continue;
      }
      const n = await numOf(key);
      const staged = server.staged.get(index);
      server.staged.delete(index);
      if (n == null) { finish(index, false, 'not_stored'); continue; }
      const put = await store(() => storeTranslatedPage(s.gid, n, payload, staged, { job: server.job, own: server.job, source: s.sources.get(key) }));
      if (put?.refused) finish(index, false, 'refused');
      else if (put?.stale) finish(index, false, 'changed');
      else {
        stored = true;
        if (payload.length) finish(index, true);
        else server.awaiting.add(index);
      }
    } else {
      // Study layers: a gallery's page keeps them as a gallery translation does; a page that came
      // without an image is shown by them.
      const study = await studyLayers(payload);
      if (gallery) {
        const n = study ? await numOf(key) : null;
        const put = n == null ? null : await store(async () => { await storeStudyPage(s.gid, n, study, server.job); return {}; });
        if (server.awaiting.has(index)) {
          if (put && !put.refused) finish(index, true);
          else finish(index, false, put?.refused ? 'refused' : 'no_image');
        }
      } else if (server.awaiting.has(index)) {
        const image = study ? await composeLayers(study.bg, study.bubbles) : null;
        if (image) finish(index, { key, dataUrl: await imageToDataUrl(image) });
        else finish(index, false, 'no_image');
      }
    }
  }
  if (stored) await finishGallery(s.gid, { job: server.job, entry: server.entry });
  if (meta) Object.assign(server, { cursor: Number(meta.cursor) || server.cursor, sent: Number(meta.sent) || 0, queue: Number(meta.queue) || 0 });
  lost();
  return result();
}

export async function close(id) {
  const s = _sessions.get(String(id ?? ''));
  if (!s) return;
  await s.chain;
  await _forget(s);
}
