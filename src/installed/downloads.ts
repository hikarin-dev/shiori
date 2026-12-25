// downloads.ts — an installed source's galleries downloaded into the app's library, in the runner page: one queue job a
// gallery (src/sources/queue.ts; its id the gallery's, its one unit the gallery as reading has it, ./reading.ts unit),
// on the queue read-ahead uses, so downloads and the reader take the source's turns together (L2.4). A series' chapters
// are each a job of their own, started in the series' order.
//
// run({ galleryId, overwrite, quality }) keeps the gallery first (a temporary one becomes the library's), then downloads it; it
// settles once its job has ended and said so. Started again after a stop or a failure, the queue's job is taken up
// where it stood (L5.1), the source asked again where a ban or a used-up allowance stopped it (L2.7); with `overwrite`,
// each page is stored over its old copy, and once every page is, the copies an earlier download stored under other
// keys go. A gallery made without its page count is given it once the source's page list says it. `quality`: the one it
// is to be in, of a source with more than one (./quality.ts); where its pages are in another, it is an overwrite, and
// the gallery is said to be in the new one once every page is. One with translations, which an overwrite takes with it,
// keeps its quality unless `overwrite` is said (the person agreed to it: src/lib/gallery-actions.ts askDownload).
//
// Said on the jobs channel as any download is (kind 'download'), from the queue's report alone (L5.7), each word after
// the one before it: started while its page count is still a guess (the words of a download waiting, or starting);
// progress (`done` of `total` pages, `skipped` those the first report with a sure count counted stored already, and
// `fraction`, the bar's fill, which moves as a page arrives and never back; while its turn hasn't come, the words of a
// download waiting), then done; error (the code's words for the person where the job stopped on one, else how many
// pages are left); or cancelled: stopped (stop(), STOP_DOWNLOAD on the jobs channel), or its gallery deleted meanwhile.
import { SourceError, asSourceError } from '../sources/errors.ts';
import type { Progress, Queue, Unit } from '../sources/queue.ts';
import type { Installed } from './host.ts';
import type { Quality } from './quality.ts';
import type { Library } from './reading.ts';
import { failureOf } from './today.ts';

/** A download's word on the jobs channel (app/js/platform.js jobs.publish). */
export interface News {
  gid: string;
  kind: 'download';
  status: 'started' | 'progress' | 'done' | 'error' | 'cancelled';
  done?: number; total?: number; skipped?: number; fraction?: number;
  labelKey?: string;
  error?: string; errorKey?: string; errorArgs?: Record<string, number>;
}
export type Publish = (news: News) => unknown;
/** What starts a download (app/js/submit-job.js, the runner's payload). */
export interface Asked { galleryId: string | number; overwrite?: boolean; quality?: string; /** Its pages from this one on alone (not with an overwrite). */ from?: number }

/** A gallery as the queue has it, and the quality it is downloaded in (./reading.ts). */
interface Units {
  unit(source: string, gallery: string, quality: Quality | null): Promise<Unit>;
  quality(source: string, gallery: string, download: { asked?: unknown }): Promise<Quality | null>;
}
interface Run {
  gid: string;
  overwrite: boolean;
  /** The quality its pages change to, by an overwrite. */
  quality: string | null;
  /** What the job's first report counted stored already. */
  skipped: number | null;
  /** The gallery has its page count. */
  counted: boolean;
  /** Each page stored by this run, by number: what an overwrite keeps. */
  keys: Map<number, string>;
  /** Stopped before its job reached the queue. */
  stopped: boolean;
  /** Its last word said (or being said); none after it. */
  over: boolean;
  /** The words said, one after another. */
  saying: Promise<unknown>;
  ended(): void;
}

export class Downloads {
  private readonly installed: Installed;
  private readonly library: Library;
  private readonly queue: Queue;
  private readonly unit: Units['unit'];
  private readonly quality: Units['quality'];
  private readonly publish: Publish;
  private readonly running = new Map<string, Run>();
  /** What each gallery's latest queue job was: an overwrite or not, its quality, and the page it began at. */
  private readonly latest = new Map<string, string>();
  /** Settles once the latest run started has its job in the queue (or has ended without one). */
  private line: Promise<void> = Promise.resolve();

  constructor(o: Units & { installed: Installed; library: Library; queue: Queue; publish: Publish }) {
    this.installed = o.installed;
    this.library = o.library;
    this.queue = o.queue;
    this.unit = o.unit;
    this.quality = o.quality;
    this.publish = o.publish;
  }

  /** Whether source `id` runs installed here: its galleries are downloaded here. */
  runs(id: string): Promise<boolean> { return this.installed.find(id).then(() => true, () => false); }

  /** Downloads gallery `galleryId`: settles once its job has ended. One already running here is left to run. */
  async run({ galleryId, overwrite = false, quality: asked, from: first }: Asked): Promise<void> {
    const gid = String(galleryId);
    if (this.running.has(gid)) return;
    let ended = () => {};
    const end = new Promise<void>((resolve) => { ended = resolve; });
    const run: Run = { gid, overwrite, quality: null, skipped: null, counted: false, keys: new Map(), stopped: false, over: false, saying: Promise.resolve(), ended };
    this.running.set(gid, run);
    // Its place taken at once: its job joins the queue after those started before it, whatever each reads first.
    const before = this.line;
    let joined = () => {};
    this.line = new Promise<void>((resolve) => { joined = resolve; });
    try {
      await before;
      await this.library.galleries.keep(gid).catch(() => {});
      const meta = await this.library.meta.get(gid);
      if (!meta) { this.end(run, { status: 'cancelled' }); return; }   // deleted meanwhile
      const source = String(meta.source ?? '');
      let quality = await this.quality(source, gid, { asked });
      if (quality?.held != null && meta.translated && !overwrite) quality = { ...quality, use: quality.held };
      if (quality?.held != null && quality.held !== quality.use) { run.overwrite = true; run.quality = quality.use; }
      // (An overwrite is of the whole gallery: its pages are all in the one quality after.)
      const from = first !== undefined && first > 1 && !run.overwrite ? first : undefined;
      const unit = { ...await this.unit(source, gid, quality), ...(from ? { from } : {}) }, what = JSON.stringify([run.overwrite, quality?.use ?? null, from ?? null]);
      // (A part's count is not the gallery's.)
      run.counted = unit.pages !== undefined || from !== undefined;
      // The source held open while the job runs, as the reader holds it.
      await this.installed.use(source, async () => {
        if (run.stopped) { this.end(run, { status: 'cancelled' }); return; }
        const was = this.queue.progress(gid);
        if (was && (was.state === 'stopped' || was.state === 'failed') && this.latest.get(gid) === what) await this.queue.resume(gid);
        else {
          this.latest.set(gid, what);
          await this.queue.download({ id: gid, source, units: [unit], overwrite: run.overwrite });
        }
        joined();
        await end;
      });
    } catch (thrown) {
      this.end(run, { status: 'error', error: asSourceError(thrown).message, errorKey: `browse.err.${failureOf(thrown).code}` });
    } finally {
      joined();
      await run.saying;
      if (this.running.get(gid) === run) this.running.delete(gid);
    }
  }

  /** Stops gallery `gid`'s download running here (whether there was one): what is arriving is still stored, and it ends cancelled. */
  stop(gid: string): boolean {
    const run = this.running.get(gid);
    if (!run || run.over) return false;
    run.stopped = true;
    this.queue.stop(gid);
    return true;
  }

  /** The queue's report, as the job's word (above). */
  report(p: Progress): void {
    const run = this.running.get(p.job);
    // (none after its end, nor an earlier job's of the same gallery: its in-flight page told late)
    if (!run || run.over || this.queue.progress(p.job)?.state !== p.state) return;
    // (Until its page count is sure, the job's numbers are a guess: it says only that it waits or starts, as a download
    // whose page list isn't read yet does.)
    if (p.pages.sure) run.skipped ??= p.pages.done;
    const counts = p.pages.sure ? { done: p.pages.done, total: p.pages.of, skipped: run.skipped ?? 0, fraction: p.fraction } : {};
    switch (p.state) {
      case 'waiting': case 'running': case 'held':
        if (!p.pages.sure) {
          this.say(run, { status: 'started', labelKey: p.state === 'waiting' ? 'prog.waiting_download' : 'prog.starting' });
          return;
        }
        if (p.state === 'waiting') { this.say(run, { status: 'progress', labelKey: 'prog.waiting_download', ...counts }); return; }
        if (!run.counted && p.state === 'running') {
          run.counted = true;
          void this.library.galleries.mutate(run.gid, { numPages: p.pages.of }, { touch: false, onlyIfExists: true }).catch(() => {});
        }
        this.say(run, { status: 'progress', ...counts });
        return;
      case 'done':
        // Downloaded whole: after an overwrite, what an earlier download stored under other keys goes first.
        this.end(run, { status: 'done', ...counts }, async () => {
          if (run.quality) await this.library.galleries.mutate(run.gid, { quality: run.quality }, { touch: false, onlyIfExists: true });
          if (run.overwrite) await this.library.pages.prune(run.gid, [...run.keys.values()]);
        });
        return;
      case 'stopped':
        // Stopped by the person, or its gallery gone; a source that stopped it says why.
        if (!p.code) { this.end(run, { status: 'cancelled' }); return; }
        this.end(run, { status: 'error', ...counts, error: p.code, errorKey: `browse.err.${failureOf(new SourceError(p.code)).code}` });
        return;
      case 'failed':
        this.end(run, { status: 'error', ...counts, ...(p.code
          ? { error: p.code, errorKey: `browse.err.${failureOf(new SourceError(p.code)).code}` }
          : { error: `${p.failed.pages} pages failed`, errorKey: 'err.download_left', errorArgs: { n: p.pages.of - p.pages.done } }) });
    }
  }

  /** Page `n` of gallery `gallery` stored under `key`. */
  stored(gallery: string, n: number, key: string): void {
    const run = this.running.get(gallery);
    if (run?.overwrite && !run.over) run.keys.set(n, key);
  }
  /** Gallery `gallery` refused a page: it was deleted, and its download ends. */
  gone(gallery: string): void { this.stop(gallery); }

  // A word said once every word before it has been (and `first` done), so none overtakes another.
  private say(run: Run, news: Omit<News, 'gid' | 'kind'>, first: () => unknown = () => null) {
    const word: News = { gid: run.gid, kind: 'download', ...news };
    run.saying = run.saying.then(first).catch(() => {}).then(() => this.publish(word)).catch(() => {});
  }
  // Its last word: nothing is said after it, and run() settles once it has been said.
  private end(run: Run, news: Omit<News, 'gid' | 'kind'>, first?: () => unknown) {
    if (run.over) return;
    run.over = true;
    this.say(run, news, first);
    void run.saying.then(run.ended);
  }
}
