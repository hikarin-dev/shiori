// services.js — the in-tab service layer behind the UI's rpc() calls. Light work (covers,
// deletes) runs right here; durable jobs (upload, translate) go to submitJob, which prefers the
// PWA service worker so they survive the tab closing; anything needing cross-domain access
// (downloads, source-site metadata) is delegated to the extension over the bridge — the
// extension's agent runs it against this same database and progress comes back live via
// platform.jobs / the change feed. A gallery of one of the app's own sources (browse.js builtIn), or
// of a source the desktop app runs installed (browse.js runsInstalled), is the app's alone: its
// download is the app's own job (submit-job.js), and nothing about it goes over the bridge.

import * as platform from './platform.js';
import * as api from './api.js';
import { resizeCoverBlob, resizeToWidth, imageToDataUrl } from './image-util.js';
import { resolveSeries } from './series.js';
import { pingServer, revertGallery, followGallerySettings, serverUrlFromSettings, hasConfiguredServer } from './translate.js';
import { request as extRequest } from './ext-bridge.js';
import { helperAvailable } from './sites.js';
import { builtIn, runsInstalled } from './browse.js';
import { submitJob, cancelJob } from './submit-job.js';

// The source of a gallery the app downloads itself: a built-in one ({ id, reachable }: whether this window can
// fetch for it), or one the desktop app runs installed (reachable wherever it answers); null for any other.
async function ownSource(source) {
  return builtIn(source) ?? (source != null && await runsInstalled(source) ? { id: String(source), reachable: true } : null);
}

const _coverWork = new Map();
const _coverResizeWaiters = [];
let _activeCoverResizes = 0;
const MAX_COVER_RESIZES = 4;

async function withCoverResizeSlot(task) {
  if (_activeCoverResizes >= MAX_COVER_RESIZES) {
    await new Promise(resolve => _coverResizeWaiters.push(resolve));
  }
  _activeCoverResizes++;
  try { return await task(); }
  finally {
    _activeCoverResizes--;
    _coverResizeWaiters.shift()?.();
  }
}

// A cover's copy is made in a worker (thumb-worker.js): a canvas encode on the page's thread holds the
// page for as long as it takes (a 480px cover for the overview, about 230 ms as it opens) or waits for
// its idle time. The worker is made when a copy is asked for and ended when none is left to make; here
// only if it can't run.
let coverWorker = null, coverWorkerFailed = false, coverAsked = 0;
const coverWaiting = new Map();   // request id → { blob, width, options, resolve, reject }
function resizeInWorker(blob, width, options) {
  if (coverWorkerFailed) return resizeToWidth(blob, width, options);
  if (!coverWorker) {
    const worker = coverWorker = new Worker(new URL('./thumb-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { id, blob: made, error } }) => {
      const job = coverWaiting.get(id);
      coverWaiting.delete(id);
      if (!coverWaiting.size) { worker.terminate(); coverWorker = null; }
      if (error) job?.reject(new Error(error));
      else job?.resolve(made);
    };
    worker.onerror = () => {
      worker.terminate();
      coverWorker = null;
      coverWorkerFailed = true;
      for (const job of coverWaiting.values()) resizeToWidth(job.blob, job.width, job.options).then(job.resolve, job.reject);
      coverWaiting.clear();
    };
  }
  const id = ++coverAsked;
  return new Promise((resolve, reject) => {
    coverWaiting.set(id, { blob, width, options, resolve, reject });
    coverWorker.postMessage({ id, blob, width, ...options });
  });
}

function normalizedCoverWidth(value) {
  const width = Math.round(Number(value));
  return Number.isFinite(width) && width > 0 ? width : 0;
}

function coverWorkKey(msg) {
  return JSON.stringify([
    String(msg.galleryId), normalizedCoverWidth(msg.thumbWidth),
    !!msg.preferSeries, String(msg.source || ''),
  ]);
}

function coverRequesterKey(msg) {
  return JSON.stringify([msg.page ?? null, msg.requester ?? null, msg.requestId ?? null]);
}

// GET_COVER is request→push: compute the thumbnail, deliver via COVER_READY. A gallery that
// lacks a cover but has a source broadcasts that one-way fact; whoever can supply covers decides
// whether to act, how often, and when to give up (no scheduling or dedup state lives here). When
// a cover is stored, the change feed re-triggers this request.
async function buildCover(msg) {
  const preferSeries = !!msg.preferSeries;
  const width = normalizedCoverWidth(msg.thumbWidth);
  let entry = await api.covers.thumbnail(msg.galleryId, width, { preferSeries });
  if (!entry.source) {
    if (msg.source) extRequest({ type: 'EXT_FETCH_COVER', galleryId: msg.galleryId, source: msg.source, preferSeries });
    return null;
  }
  if (preferSeries && !entry.hasSeriesCover && msg.source) {
    extRequest({ type: 'EXT_FETCH_COVER', galleryId: msg.galleryId, source: msg.source, preferSeries });
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    let thumbnail = entry.thumbnail;
    let stored = true;
    if (!thumbnail) {
      thumbnail = await withCoverResizeSlot(() => resizeCoverBlob(entry.source, width, resizeInWorker));
      if (thumbnail) {
        stored = await api.covers.putThumbnail(msg.galleryId, entry.role, width, thumbnail, entry.revision);
      }
    }

    const coverDataUrl = await imageToDataUrl(thumbnail);
    // A series cover may land while its gallery fallback is being prepared. Recheck that fallback
    // before emitting; a duplicate invalidation request may have joined this same in-flight work.
    if (stored && !(preferSeries && entry.role === 'gallery')) return { coverDataUrl };
    const latest = await api.covers.thumbnail(msg.galleryId, width, { preferSeries });
    if (latest.source && latest.role === entry.role && latest.revision === entry.revision) {
      return { coverDataUrl };
    }
    if (!latest.source) return null;
    entry = latest;
  }
  return null;
}

// A job asked to stop at `asked` that nothing answers for — its runner gone (a service worker stopped,
// a tab or the desktop app closed) — ended here, so its row doesn't sit there for good: once longer
// than a running job takes to say it is alive (a folder job does every 5 s, saved at most as often)
// has passed with no word from it. Quiet is counted from the later of the Stop and the job's last
// word, so a last update in Stop's own millisecond doesn't keep the row, and a runner that answers
// after the Stop and then dies is watched on until it has been quiet that long; a live one is heard
// sooner and never ended here. Each Stop watches on its own: once the row ends, the others let go.
const SILENT_MS = 12000;
function endIfSilent(gid, kind, asked) {
  const watch = (wait) => setTimeout(async () => {
    const row = (await platform.jobs.current()).find(j => String(j.gid) === gid && j.kind === kind);
    if (!row || ['done', 'error', 'cancelled'].includes(row.status)) return;
    const quiet = Date.now() - Math.max(asked, row.at || 0);
    if (quiet >= SILENT_MS) platform.jobs.publish({ gid, kind, status: 'cancelled' });
    else watch(SILENT_MS - quiet);
  }, wait);
  watch(SILENT_MS);
}

function getCover(msg) {
  const key = coverWorkKey(msg);
  const requesterKey = coverRequesterKey(msg);
  const pending = _coverWork.get(key);
  if (pending) {
    pending.requesters.set(requesterKey, msg);
    return;
  }

  const work = { requesters: new Map([[requesterKey, msg]]) };
  _coverWork.set(key, work);
  buildCover(msg).then((result) => {
    if (!result) return;
    for (const requester of work.requesters.values()) {
      const ready = {
        type: 'COVER_READY', galleryId: msg.galleryId,
        coverDataUrl: result.coverDataUrl, page: requester.page,
        preferSeries: !!requester.preferSeries,
      };
      if (requester.requester != null) ready.requester = requester.requester;
      if (requester.requestId != null) ready.requestId = requester.requestId;
      platform.emitControl(ready);
    }
  }).catch(() => {}).finally(() => {
    if (_coverWork.get(key) === work) _coverWork.delete(key);
  });
}

export const services = {
  async handle(msg) {
    switch (msg && msg.type) {
      case 'GET_COVER':      getCover(msg); return null;                  // result arrives via COVER_READY
      case 'DELETE_GALLERY': await api.galleries.delete(msg.galleryId); return { ok: true };
      case 'DELETE_SERIES': await api.series.delete(msg.galleryId); return { ok: true };

      case 'IMPORT_CBZ': {                                                // upload → durable runner
        // started:true only after the durable enqueue acknowledgement inside submitJob.
        const routed = await submitJob('upload', { galleryId: msg.galleryId, tempFile: msg.tempFile, filename: msg.filename, skipExisting: msg.skipExisting, importHash: msg.importHash ?? null });
        return { ok: routed != null, started: routed != null };
      }

      case 'TRANSLATE_GALLERY': {                                         // translate → durable runner
        const { translateSettings } = await platform.kv.get(['translateSettings']);
        const routed = await submitJob('translate', { galleryId: msg.galleryId, settings: translateSettings,
          ...(msg.forceFrom ? { forceFrom: msg.forceFrom } : {}) });
        return { ok: routed != null, started: routed != null };
      }

      case 'TRANSLATE_PAGES': {                                           // some pages → durable runner
        // One translation at a time per gallery: a page waits for the gallery's to finish.
        const gid = String(msg.galleryId);
        const busy = await platform.translateResume.get(gid)
          || (await platform.jobsPending.all()).some(entry => entry.key === `${gid}:translate`);
        if (busy) return { ok: false, busy: true };
        const { translateSettings } = await platform.kv.get(['translateSettings']);
        const routed = await submitJob('translate', { galleryId: gid, settings: translateSettings, pages: msg.urls });
        if (routed === 'busy') return { ok: false, busy: true };   // the desktop app is translating it
        return { ok: routed != null, started: routed != null };
      }

      case 'FOLLOW_GALLERY_SETTINGS': await followGallerySettings(msg.galleryId, msg.urls); return { ok: true };

      case 'CANCEL_TRANSLATE': {
        const gid = String(msg.galleryId);
        // One the desktop app runs (submit-job.js) is stopped there; what follows clears one this
        // context kept itself, as before.
        if (platform.runner.kind !== 'desktop-background') await api.keeperJobs.stop('translate', { galleryId: gid });
        const rec = await platform.translateResume.get(gid);          // token/serverUrl so the cancel reaches the job from any context
        cancelJob('translate', { galleryId: gid, token: rec && rec.token, serverUrl: rec && rec.serverUrl, settings: rec && rec.settings });  // token-scoped server cancel (settings carry the access token)
        // Authoritative stop: clear the durable state too, so Stop also recovers an ORPHANED
        // job — one whose runner (e.g. the SW) was killed by a browser close. Its abort handle
        // is gone, so cancelJob can't reach it; without this, the stale 'progress' row keeps the
        // card stuck in Stop mode forever (until the 10-min purge) and Stop appears to do nothing.
        let removePending = !rec;
        if (rec?.token) {
          removePending = await platform.translateResume.remove(gid, rec.token);
          // A failed compare can mean the old token was already replaced. Preserve that newer
          // job's replay entry; only clear a stale pending row when no replacement exists.
          if (!removePending) removePending = !(await platform.translateResume.get(gid));
        }
        if (removePending) await platform.jobsPending.remove(`${gid}:translate`);
        platform.jobs.publish({ gid, kind: 'translate', status: 'cancelled' });  // drop the registry row + reset every tab
        return { ok: true };
      }

      // Stop one job of a gallery, whatever kind and wherever it runs. A job this page can't reach
      // (its runner gone, nothing answering) is over all the same: its row is cleared, so it never
      // sits there for good.
      case 'STOP_JOB': {
        const gid = String(msg.galleryId);
        const kind = String(msg.kind || '');
        if (kind === 'translate') return services.handle({ type: 'CANCEL_TRANSLATE', galleryId: gid });
        // A batch of imports (import-batch.js) stops where it runs, after the page it is storing,
        // and says so itself.
        if (kind === 'import') { platform.jobs.signal({ type: 'STOP_IMPORT_BATCH', batch: gid }); return { ok: true }; }
        // A library folder's job (folder-scan.js, a PDF's pages being drawn — library-folders.js — or
        // the desktop app's) stops where it runs, and says so; one whose runner is gone is ended here.
        if (kind === 'folder') {
          const asked = Date.now();
          platform.jobs.signal({ type: 'STOP_FOLDER_SCAN', folder: gid.replace(/^folder-/, ''), job: gid });
          endIfSilent(gid, kind, asked);
          return { ok: true };
        }
        if (kind === 'upload') {
          // Never replayed, and stopped where it runs (jobs-runner.js).
          await platform.jobsPending.remove(`${gid}:upload`);
          platform.jobs.signal({ type: 'STOP_IMPORT', galleryId: gid });
          platform.jobs.publish({ gid, kind, status: 'cancelled' });
          return { ok: true };
        }
        // A download the app runs itself (ownSource) stops where it runs, after the page it is storing,
        // and says so; one whose runner is gone is ended here. It isn't resumed. A series' (`series`: its
        // card's Stop) stops every chapter's: the one running and those waiting.
        if (kind === 'download' && await ownSource((await api.meta.get(gid).catch(() => null))?.source)) {
          const asked = Date.now();
          const ids = msg.series ? ((await resolveSeries(gid))?.chapters.map((c) => String(c.id)) ?? [gid]) : [gid];
          const running = new Set((await platform.jobs.current()).filter((j) => j.kind === 'download' && !['done', 'error', 'cancelled'].includes(j.status)).map((j) => String(j.gid)));
          for (const id of ids) {
            if (id !== gid && !running.has(id)) continue;
            await platform.jobsPending.remove(`${id}:download`);
            platform.jobs.signal({ type: 'STOP_DOWNLOAD', galleryId: id });
            endIfSilent(id, kind, asked);
          }
          return { ok: true };
        }
        // The rest (a download) is the helper's: it stops its run and says so on the job channel.
        const resp = helperAvailable() ? await extRequest({ type: 'EXT_STOP_JOB', galleryId: gid, kind }, 4000) : null;
        if (!resp?.stopped) platform.jobs.publish({ gid, kind, status: 'cancelled' });
        return { ok: true };
      }

      case 'REVERT_GALLERY': {
        const { translateSettings: ts } = await platform.kv.get(['translateSettings']);
        await revertGallery(msg.galleryId, { keepSnapshots: !!ts?.keepSnapshotsOnRevert });
        return { ok: true };
      }

      case 'CACHE_ALL_PAGES': {                                          // download → external helper
        const gid = String(msg.galleryId);
        // A gallery the app downloads itself (ownSource): its own job, where this window can fetch for it, or
        // the desktop app runs its source (it keeps the gallery first). A series (`series`): a job for each
        // chapter of it (of `chapters`, where the page says which: a version's) lacking pages (every one, with
        // `overwrite`), in the series' order, but a locked one —
        // chapters the library doesn't hold are not looked for. `from`: one gallery's pages from that one on alone.
        const own = await ownSource(msg.source ?? (await api.meta.get(gid).catch(() => null))?.source);
        if (own) {
          if (!own.reachable) return { ok: false, started: false };
          const ids = msg.series ? (msg.chapters ?? (await resolveSeries(gid))?.chapters.filter((c) => !c.locked).map((c) => c.id) ?? [gid]).map(String) : [gid];
          const shown = msg.series ? await api.galleries.byIds(ids) : [];
          let routed = null;
          for (const [i, id] of ids.entries()) {
            const g = shown[i];
            if (msg.series && (String(g?.source ?? '') !== own.id || (!msg.overwrite && g.numPages > 0 && g.count >= g.numPages))) continue;
            routed = (await submitJob('download', { galleryId: id, overwrite: !!msg.overwrite, source: own.id, ...(msg.quality ? { quality: msg.quality } : {}), ...(msg.from && !msg.series ? { from: msg.from } : {}) })) ?? routed;
          }
          return { ok: routed != null, started: routed != null };
        }
        // A download is lasting work: a temporary gallery is kept first (storage/temporary.js).
        await api.galleries.keep(gid).catch(() => {});
        platform.jobs.publish({ gid, kind: 'download', status: 'started', labelKey: 'prog.contacting_helper', runner: { kind: 'helper', host: platform.helperHost } });
        // One forwarded intent. `series` means "this item and whatever belongs with it" — the
        // receiver expands that; the app neither enumerates chapters nor schedules the work.
        const resp = await extRequest({ type: 'EXT_DOWNLOAD', galleryId: gid, source: msg.source, overwrite: !!msg.overwrite, ...(msg.quality ? { quality: msg.quality } : {}), ...(msg.from ? { from: msg.from } : {}), series: !!msg.series, ...(msg.series && msg.chapters ? { chapters: msg.chapters.map(String) } : {}) });
        // Any failure to hand off — no helper, no reply, or a refusal — must end the job, or the
        // card would sit on the contacting label forever. Error keys keep the copy generic and
        // localized; a helper-supplied error string passes through as-is.
        if (!resp || resp.ok === false || resp.started === false) {
          platform.jobs.publish({ gid, kind: 'download', status: 'error', ...(!resp
            ? { errorKey: 'err.helper_unreachable', error: 'download helper not reachable' }
            : resp.error ? { error: resp.error }
            : { errorKey: 'err.helper_start_failed', error: 'download helper could not start' }) });
          return { ok: false };
        }
        return resp;
      }

      case 'SET_SOURCE': {
        const gid = String(msg.galleryId);
        const meta = await api.meta.get(gid);
        if (!meta) return { ok: false };

        // Normally just this gallery. When asked, the whole series (owner + every chapter) so one
        // link enriches all of them with the same source metadata. Each write spreads the chapter's
        // existing meta, so series grouping (chapters / parentId) is left intact.
        let targetIds = [gid];
        if (msg.applyToChapters) {
          const series = await resolveSeries(gid);
          if (series) targetIds = series.chapters.map(c => String(c.id));
        }

        for (const id of targetIds) {
          const m = id === gid ? meta : await api.meta.get(id);
          if (!m) continue;
          const updated = { ...m, source: msg.source };
          if (msg.sourceId) updated.sourceId = String(msg.sourceId);
          if (msg.sourceUrl) updated.sourceUrl = String(msg.sourceUrl);
          await api.meta.put(updated);
          // Offer the new source to the extension for metadata enrichment; the change feed
          // updates the card when it lands. Fire-and-forget — no extension, no enrichment.
          if (msg.source) extRequest({ type: 'EXT_FETCH_META', galleryId: id, source: msg.source, sourceId: msg.sourceId || null });
        }
        return { ok: true, newGalleryId: gid };
      }

      case 'TRANSLATOR_PING': {
        const { translateSettings } = await platform.kv.get(['translateSettings']);
        // Background status polling only — never touch the network for a server the user has
        // not configured (see hasConfiguredServer). Unconfigured simply reads as offline.
        if (!hasConfiguredServer(translateSettings)) return { online: false, serverUrl: '', configured: false };
        const serverUrl = serverUrlFromSettings(translateSettings);
        return { online: await pingServer(serverUrl, translateSettings), serverUrl, configured: true };
      }

      default: return null;
    }
  },
};
