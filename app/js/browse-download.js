// browse-download.js — a gallery of a built-in source (browse.js builtIn) downloaded into the library: the app's own
// download job, for every way a download is started (services.js CACHE_ALL_PAGES, through submit-job.js: on the
// desktop, in its runner). Knows no source.
//
// run({ galleryId, overwrite, source, from }) keeps the gallery first (api.galleries.keep: a temporary one becomes the
// library's, so nothing downloaded expires), then fetches each of its pages not stored yet, in order, through the
// engine — whose gate sets the pace, holds every request while the source asks for slower ones, and retries — storing
// and announcing each as reading does (browse-read.js fetchPage, with its page values); with `overwrite`, every page
// again; with `from`, its pages from that one on alone, counted as the whole job. A gallery made without its page count (a chapter of a series downloaded) is given it. One job a source at a
// time, first come first served — in the order started, when it is started with its `source` (a series' chapters, one
// after another); jobs for different sources run together.
//
// Said on the jobs channel as any download is (kind 'download'): started (waiting for the source's job before it, or
// starting), progress (done of total, `skipped` those stored already), then done; error, saying how many pages are
// left (its page values unread: the engine's line); or cancelled — stopped (stop, or STOP_DOWNLOAD on the jobs
// channel) after the page it is storing, or its gallery deleted meanwhile. What it stored stays; run again, it
// carries on from there.
import * as api from './api.js';
import * as platform from './platform.js';
import * as browse from './browse.js';
import { fetchPage, values } from './browse-read.js';
import { BackendError } from './backend-error.js';

export function createDownloads({ engine, reading, library = api, publish = (job) => platform.jobs.publish(job), observe = (cb) => platform.jobs.subscribe(cb) }) {
  const runs = new Map();    // gid → { stopped, stop: Promise } of the job running here
  const lines = new Map();   // source id → the end of its line of jobs (a promise)

  // A place at the end of `source`'s line: `ready` once every job before it has left, `leave` to let the next go.
  function inLine(source) {
    const before = lines.get(source);
    let leave;
    const mine = new Promise((resolve) => { leave = resolve; });
    const end = (before || Promise.resolve()).then(() => mine);
    lines.set(source, end);
    end.then(() => { if (lines.get(source) === end) lines.delete(source); });
    return { waits: !!before, ready: before || Promise.resolve(), leave };
  }

  async function run({ galleryId, overwrite = false, source: given = null, from = 1 } = {}) {
    const gid = String(galleryId);
    if (runs.has(gid)) return;
    let stopped;
    const job = { stopped: false, stop: new Promise((resolve) => { stopped = resolve; }) };
    job.end = () => { job.stopped = true; stopped(); };
    runs.set(gid, job);
    const say = (news) => publish({ gid, kind: 'download', ...news });
    // Its place in its source's line taken at once where the source is said, before anything is read.
    let place = given != null ? inLine(String(given)) : null, total = 0, done = 0;
    try {
      await library.galleries.keep(gid).catch(() => {});
      const meta = await library.meta.get(gid);
      const source = String(meta?.source ?? ''), ref = String(meta?.sourceId ?? '');
      if (!meta || !engine.sources().some((s) => s.id === source) || !ref) throw new BackendError('unavailable', `gallery ${gid}: no source this window fetches for`);
      if (place && String(given) !== source) { place.leave(); place = null; }
      place ??= inLine(source);
      await say({ status: 'started', labelKey: place.waits ? 'prog.waiting_download' : 'prog.starting' });
      await Promise.race([place.ready, job.stop]);
      if (job.stopped) { await say({ status: 'cancelled' }); return; }

      const pages = (await reading.values(source, ref)).length, first = overwrite ? 1 : from;
      total = Math.max(0, pages - first + 1);
      if (!(Number(meta.numPages) > 0)) await library.galleries.mutate(gid, { numPages: pages }, { touch: false, onlyIfExists: true });
      const stored = overwrite ? new Set() : new Set((await library.pages.list(gid)).map((p) => p.pageNum));
      const skipped = [...stored].filter((n) => n >= first && n <= pages).length;
      done = skipped;
      await say({ status: 'progress', done, total, skipped });
      const keys = [];
      for (let n = first; n <= pages; n++) {
        if (job.stopped) break;
        if (stored.has(n) || (!overwrite && await library.pages.has(gid, n))) continue;
        const key = await reading.fetchPage(gid, source, ref, n);
        if (!key) { await say({ status: 'cancelled' }); return; }   // its gallery deleted meanwhile
        keys.push(key);
        done++;
        await say({ status: 'progress', done, total, skipped });
      }
      if (job.stopped) { await say({ status: 'cancelled' }); return; }
      // Downloaded again whole: what an earlier download stored under other keys goes.
      if (overwrite) await library.pages.prune(gid, keys);
      await say({ status: 'done', done, total, skipped });
    } catch (e) {
      const left = total - done;
      await say({ status: 'error', error: String(e?.message || e), ...(total
        ? { errorKey: 'err.download_left', errorArgs: { n: left } }
        : e?.code ? { errorKey: `browse.err.${e.code}` } : {}) });
    } finally {
      place?.leave();
      if (runs.get(gid) === job) runs.delete(gid);
    }
  }

  // The job of gallery `gid` running here stopped, after the page it is storing.
  const stop = (gid) => runs.get(String(gid))?.end();
  observe((e) => { if (e?.type === 'STOP_DOWNLOAD') stop(e.galleryId); });

  return { run, stop };
}

export const { run, stop } = createDownloads({ engine: browse, reading: { values, fetchPage } });
