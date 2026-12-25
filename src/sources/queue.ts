// queue.ts — reading and downloading, around a source's `pages` and pictures (host.md, L5; traffic.md, L2.4).
// A source answers a page list and pictures. What's already stored, what to fetch next, whose turn it is, what
// a failure means for the job, and how far along it is are all decided here, once, for every source.
import { PRIORITY } from './budget.ts';
import type { Clock } from './clock.ts';
import { SourceError, asSourceError } from './errors.ts';
import { ratesOf } from './manifest.ts';
import { EXT, readPicture, type PictureType } from './pictures.ts';
import type { Source } from './source.ts';
import { pageKey } from './templates.ts';
import type { Chapter, Code, Item, Json, Page, PictureAnswer } from './types.ts';

/** One thing with pages: a work, or a chapter of a series. */
export interface Unit {
  /** Where its pages are stored: the host's own name for the gallery. */
  gallery: string;
  ref: string;
  kept?: Json;
  /** Which of the manifest's ref rules names its pages. */
  of: 'item' | 'chapter';
  /** Its page count, where the item or the chapter list said one. */
  pages?: number;
  /** Where only its pages from this one on are wanted: what comes before is neither fetched nor counted. */
  from?: number;
  /** A locked chapter is never asked for (L5.5). */
  locked?: boolean;
  /** What some of the source's settings stand at for its pages, in place of what the person chose (the quality they are fetched in). */
  settings?: Record<string, Json>;
}
export interface Job {
  id: string;
  source: string;
  units: Unit[];
  /** Each page is stored over its old copy. The gallery is never emptied first (L5.1). */
  overwrite?: boolean;
}

/** How far a job is, told to the host at every change (H5). */
export interface Progress {
  job: string;
  state: 'waiting' | 'running' | 'held' | 'done' | 'failed' | 'stopped';
  /** Chapters or works finished, of how many it has. A locked chapter isn't counted. */
  units: { done: number; of: number };
  /**
   * Pages stored, of how many. The ones already there when the job began are counted from the start, so a
   * download taken up again shows where it stands. `sure` is false while a chapter's count is still a guess.
   */
  pages: { done: number; of: number; sure: boolean };
  /** From 0 to 1: the pages stored and the part of each page still arriving, over all pages. It never moves back. */
  fraction: number;
  /** Pages and units that failed and can be tried again. */
  failed: { pages: number; units: number };
  /** Why it failed or stopped. */
  code?: Code;
  /** For `held`: when the site may be asked again. */
  until?: number;
}

export interface QueueHost {
  clock: Clock;
  /** The running source of that id. */
  source(id: string): Promise<Source>;
  /** Where pages are kept. */
  store: {
    /** The numbers of the gallery's pages already stored. */
    stored(gallery: string): Promise<Set<number>>;
    /** Stores a page as served, under its key, over any old copy (L4.5, L6.3). */
    store(gallery: string, n: number, key: string, picture: PictureAnswer): Promise<void>;
    /** Writes the gallery's page count, not known before it was read. */
    counted(gallery: string, pages: number): Promise<void>;
  };
  /** Where a series' chapters are kept. */
  series: {
    /** Writes the whole roster in one go. */
    write(gallery: string, item: Item, chapters: Chapter[]): Promise<void>;
    /** Writes one chapter's page count. */
    counted(gallery: string, chapter: string, pages: number): Promise<void>;
    exists(gallery: string): Promise<boolean>;
  };
  /** A whole work as one file (L5.4); left out where this host doesn't fetch one. */
  archive?: {
    /** Whether the source gives it now: always, or while the person is signed in where a sign-in unlocks it. */
    given(source: Source): Promise<boolean>;
    /** What the file holds, in the natural order of the names. */
    unpack(file: ArrayBuffer): Promise<{ read(): Promise<Uint8Array> }[]>;
  };
  report(progress: Progress): void;
}

const GUESS = 20;                    // a chapter's pages, where no chapter of the job has said yet
const HOLDS = 5;                     // throttles in a row on one unit before the job gives up
const NEAR = 5;                      // chapters each side of the one being read whose page counts come first
const STALE = [401, 403, 404, 410];  // what an address that went stale answers
/** Codes that are the whole source's matter, and codes that wait for the person. */
const SOURCE_STOPS: Code[] = ['banned', 'quota'];
const PERSON_STOPS: Code[] = ['sign-in', 'check'];

/** A page's picture as it may be stored. JXL never is (S6.3): a source that picks it needs a fix, so the page fails as `changed`. */
export function storable(picture: PictureAnswer): PictureAnswer {
  if (picture.type === 'image/jxl') throw new SourceError('changed', 'a page was answered in JXL');
  return picture;
}

/** Whether page `n` of `unit` is wanted, and how many of its `pages` are. */
const wanted = ({ from = 1 }: Unit) => (n: number) => n >= from;
const wantedOf = ({ from = 1 }: Unit, pages: number) => Math.max(0, pages - from + 1);
const settingsFor = ({ settings }: Unit) => (settings ? { settings } : {});

interface Doing {
  job: Job;
  state: Progress['state'];
  code?: Code;
  until?: number;
  /** The units still to do, by index, and the ones to do again when the job is taken up again. */
  left: number[];
  again: Set<number>;
  finished: Set<number>;
  /** Each unit's page count once its page list is read, and how many of its pages are stored. */
  counts: (number | undefined)[];
  stored: number[];
  /** The part arrived of each page still in flight. */
  arriving: Map<string, number>;
  failedPages: number;
  fraction: number;
  told: number;
  holds: number;
  /** A unit of it is in hand: pages of it may still be arriving. */
  busy: boolean;
  /** Ends the whole-work file arriving for it, which is no page to store. */
  unhand?: AbortController;
}
interface Lane { jobs: Doing[]; last: Doing | null; running: boolean }

export class Queue {
  private readonly host: QueueHost;
  private readonly lanes = new Map<string, Lane>();
  private readonly jobs = new Map<string, Doing>();
  private reading = 0;
  /** The pages read-ahead is fetching now, by gallery and number. */
  private readonly ahead = new Set<string>();

  constructor(host: QueueHost) { this.host = host; }

  /** Adds a download. Its pages already stored are counted at once, then it takes its turns on its source. */
  async download(job: Job): Promise<void> {
    const d: Doing = {
      job, state: 'waiting', left: job.units.map((_, i) => i), again: new Set(), finished: new Set(), counts: job.units.map(() => undefined),
      stored: job.units.map(() => 0), arriving: new Map(), failedPages: 0, fraction: 0, told: -1, holds: 0, busy: false,
    };
    this.jobs.set(job.id, d);
    if (!job.overwrite) {
      await Promise.all(job.units.map(async (unit, i) => {
        if (!unit.locked) d.stored[i] = Math.min([...await this.host.store.stored(unit.gallery)].filter(wanted(unit)).length, unit.pages === undefined ? Infinity : wantedOf(unit, unit.pages));
      }));
    }
    const lane = this.lanes.get(job.source) ?? { jobs: [], last: null, running: false };
    this.lanes.set(job.source, lane);
    lane.jobs.push(d);
    d.state = this.placed(d, lane);
    this.tell(d);
    void this.run(job.source, lane);
  }
  // A job waits only behind another of its source: alone, it has begun.
  private placed(d: Doing, lane: Lane): 'waiting' | 'running' {
    return lane.jobs.some((other) => other !== d && (other.state === 'waiting' || other.state === 'running')) ? 'waiting' : 'running';
  }
  /** Stops a job. A page already arriving is still stored, and the job says it stopped once none is. */
  stop(id: string): void {
    const d = this.jobs.get(id);
    if (!d || d.state === 'done') return;
    d.state = 'stopped';
    delete d.code;
    d.unhand?.abort();
    this.tell(d);
  }
  /** The person takes a job up again: what failed or was left is done, and a stopped source is asked again (L2.7). */
  async resume(id: string): Promise<void> {
    const d = this.jobs.get(id);
    if (!d || d.state === 'done' || d.state === 'running' || d.state === 'waiting' || d.state === 'held') return;
    (await this.host.source(d.job.source)).resume();
    d.left = [...new Set([...d.again, ...d.left])].sort((a, b) => a - b);
    d.again.clear();
    d.failedPages = 0;
    d.holds = 0;
    d.state = this.placed(d, this.lanes.get(d.job.source)!);
    delete d.code;
    this.tell(d);
    void this.run(d.job.source, this.lanes.get(d.job.source)!);
  }
  progress(id: string): Progress | null {
    const d = this.jobs.get(id);
    return d ? this.measured(d) : null;
  }

  // One unit at a time on a source, the jobs taking turns by unit (L2.4): a short job finishes soon behind a
  // long series, and a job alone has the whole budget.
  private async run(id: string, lane: Lane): Promise<void> {
    if (lane.running) return;
    lane.running = true;
    try {
      for (;;) {
        const open = lane.jobs.filter((d) => d.state === 'waiting' || d.state === 'running');
        if (!open.length) return;
        let source: Source;
        try { source = await this.host.source(id); } catch (thrown) {
          for (const d of open) this.over(d, 'failed', asSourceError(thrown).code);
          return;
        }
        const taking = open.slice(0, ratesOf(source.manifest.rates).jobs);
        const doing = taking[(taking.indexOf(lane.last!) + 1) % taking.length]!;
        lane.last = doing;
        await this.unit(source, lane, doing);
      }
    } finally { lane.running = false; }
  }

  private async unit(source: Source, lane: Lane, d: Doing): Promise<void> {
    const i = d.left[0];
    if (i === undefined) { this.over(d, d.again.size ? 'failed' : 'done'); return; }
    const unit = d.job.units[i]!;
    d.state = 'running';
    // A job ends with its last unit, never a turn later: the turn is the next job's.
    const leave = (how: 'done' | 'again' | 'locked') => {
      d.left.shift();
      d.holds = 0;
      if (how === 'again') d.again.add(i); else if (how === 'done') d.finished.add(i);
      if (d.left.length) this.tell(d); else this.over(d, d.again.size ? 'failed' : 'done');
    };
    if (unit.locked) { leave('locked'); return; }
    d.busy = true;
    try {
      const ask = { priority: PRIORITY.download, ...settingsFor(unit) };
      let pages = await source.pages(unit.ref, unit.kept, ask);
      d.counts[i] = wantedOf(unit, pages.length);
      const have = d.job.overwrite ? new Set<number>() : await this.host.store.stored(unit.gallery);
      let todo = pages.map((_, at) => at + 1).filter((n) => wanted(unit)(n) && !have.has(n));
      d.stored[i] = d.counts[i]! - todo.length;
      this.tell(d);

      const rule = source.manifest.refs[unit.of] ?? source.manifest.refs.item;
      const { pages: atOnce } = ratesOf(source.manifest.rates);
      const whole = todo.length === pages.length ? await this.wholeWork(source, d, i) : null;
      const fetchAll = async (list: Page[], numbers: number[]): Promise<{ failed: number[]; stale: number[] }> => {
        const failed: number[] = [], stale: number[] = [];
        await pool(numbers, atOnce, async (n) => {
          if (d.state !== 'running') { failed.push(n); return; }
          const arriving = `${i}:${n}`;
          try {
            const picture = storable(whole?.[n - 1] ?? await source.pagePicture(list[n - 1]!, { ...ask, progress: (part) => { d.arriving.set(arriving, part); this.tell(d, true); } }));
            await this.host.store.store(unit.gallery, n, pageKey(source.manifest, rule, unit.ref, n, EXT[picture.type as PictureType], unit.kept), picture);
            d.arriving.delete(arriving);
            d.stored[i]!++;
            this.tell(d);
          } catch (thrown) {
            d.arriving.delete(arriving);
            const error = asSourceError(thrown);
            if (error.code === 'throttled' || SOURCE_STOPS.includes(error.code) || PERSON_STOPS.includes(error.code)) throw error;
            (error.status !== undefined && STALE.includes(error.status) ? stale : failed).push(n);
          }
        });
        return { failed, stale };
      };
      let { failed, stale } = await fetchAll(pages, todo);
      // An address that went stale is asked for again once, where the page list is the library's to refresh.
      if (stale.length && !source.has.has('page') && d.state === 'running') {
        pages = await source.pages(unit.ref, unit.kept, { ...ask, fresh: true });
        todo = stale.filter((n) => n <= pages.length);
        const second = await fetchAll(pages, todo);
        failed = [...failed, ...second.failed, ...second.stale];
        stale = [];
      }
      if (d.state !== 'running') return;   // stopped meanwhile: the unit stays where it is
      d.failedPages += failed.length + stale.length;
      leave(failed.length + stale.length ? 'again' : 'done');
    } catch (thrown) {
      const error = asSourceError(thrown);
      if (d.state !== 'running') return;
      if (error.code === 'throttled') {
        // The whole source is held. The unit is taken up again where it stopped, once the site may be asked.
        if (++d.holds > HOLDS) { d.left.shift(); d.again.add(i); this.over(d, 'failed', 'throttled'); return; }
        const until = error.until ?? this.host.clock.now();
        const waiting = lane.jobs.filter((other) => other.state === 'waiting' || other.state === 'running');
        for (const other of waiting) { other.state = 'held'; other.until = until; this.tell(other); }
        await this.host.clock.wait(Math.max(0, until - this.host.clock.now())).done;
        for (const other of waiting) if (other.state === 'held') { other.state = 'waiting'; delete other.until; this.tell(other); }
      } else if (SOURCE_STOPS.includes(error.code)) {
        // A ban or a used-up allowance stops every job on the source, until the person starts one again (L2.7).
        for (const other of lane.jobs) if (other.state === 'waiting' || other.state === 'running') this.over(other, 'stopped', error.code);
      } else if (PERSON_STOPS.includes(error.code)) {
        this.over(d, 'stopped', error.code);
      } else if (error.code === 'not-found') {
        // The unit is gone. The rest of the job goes on.
        d.counts[i] = d.stored[i];
        leave('again');
      } else {
        this.over(d, 'failed', error.code);
      }
    } finally {
      d.busy = false;
      if ((d.state as Progress['state']) === 'stopped') this.tell(d);   // stopped meanwhile, by stop()
    }
  }

  /**
   * The pages of a work none of which are stored, had as one file where its source gives one (L5.4). Null where there is
   * none, or it isn't the whole work: its pages are then fetched one by one.
   */
  private async wholeWork(source: Source, d: Doing, i: number): Promise<PictureAnswer[] | null> {
    const unit = d.job.units[i]!, count = d.counts[i]!, { archive } = this.host, arriving = `${i}:file`;
    if (!archive || unit.of !== 'item' || !source.has.has('archive') || !await archive.given(source)) return null;
    const ask = { priority: PRIORITY.download, ...settingsFor(unit) };
    d.unhand = new AbortController();
    try {
      const { url } = await source.archive(unit.ref, unit.kept, ask);
      const progress = (part: number) => { d.arriving.set(arriving, part * count); this.tell(d, true); };
      const pictures: PictureAnswer[] = [];
      for (const entry of await archive.unpack(await source.archiveFile(url, { progress, signal: d.unhand.signal }, ask))) {
        // (What is no picture by its bytes, a text beside them, is skipped, and takes no number.)
        const bytes = await entry.read();
        try { pictures.push(readPicture(bytes.slice().buffer as ArrayBuffer, {}, 0)); } catch { /* skipped */ }
      }
      if (pictures.length !== count) return null;
      for (let n = 1; n <= count; n++) d.arriving.set(`${i}:${n}`, 1);   // arrived, each till it is stored
      return pictures;
    } catch (thrown) {
      // (A sign-in it wants that has ended stops nothing the pages may still be had without.)
      const { code } = asSourceError(thrown);
      if (code === 'throttled' || code === 'check' || SOURCE_STOPS.includes(code)) throw thrown;
      return null;
    } finally { d.arriving.delete(arriving); delete d.unhand; }
  }

  private over(d: Doing, state: 'done' | 'failed' | 'stopped', code?: Code) {
    d.state = state;
    if (code) d.code = code; else delete d.code;
    this.tell(d);
  }

  // Told at every change. A change in bytes alone is told once the bar has moved by half a hundredth.
  // A stopped job is told once: when nothing of it is still arriving, so no page is stored after its last word.
  private tell(d: Doing, bytesOnly = false) {
    if (d.state === 'stopped' && d.busy) return;
    const progress = this.measured(d);
    if (bytesOnly && progress.fraction - d.told < 0.005) return;
    d.told = progress.fraction;
    this.host.report(progress);
  }
  private measured(d: Doing): Progress {
    const open = d.job.units.map((unit, i) => ({ unit, i })).filter(({ unit }) => !unit.locked);
    const said = open.map(({ unit, i }) => d.counts[i] ?? (unit.pages === undefined ? undefined : wantedOf(unit, unit.pages)));
    const known = said.filter((n): n is number => n !== undefined);
    const guess = known.length ? known.reduce((a, b) => a + b, 0) / known.length : GUESS;
    const done = open.reduce((sum, { i }) => sum + d.stored[i]!, 0);
    const of = Math.max(Math.round(said.reduce((sum: number, n) => sum + (n ?? guess), 0)), done);
    const arriving = [...d.arriving.values()].reduce((a, b) => a + b, 0);
    const raw = d.state === 'done' ? 1 : Math.min(0.999, of ? (done + arriving) / of : 0);
    d.fraction = Math.max(d.fraction, raw);
    return {
      job: d.job.id, state: d.state, units: { done: d.finished.size, of: open.length },
      pages: { done, of, sure: said.every((n) => n !== undefined) }, fraction: d.fraction,
      failed: { pages: d.failedPages, units: d.again.size },
      ...(d.code ? { code: d.code } : {}), ...(d.until !== undefined ? { until: d.until } : {}),
    };
  }

  /**
   * Read-ahead (L5.2): stores what's missing around the page on screen, nearest first: that page, then
   * outwards, the page after before the page before. A newer place takes over from an older one, and a page
   * already arriving for an older one isn't asked for again. A locked chapter is never asked for (L5.5). As many pages
   * away as `ahead`, where the person chose one (Infinity: every page there is), else as the source's rates say. Fails as the page on screen did.
   */
  async readAhead(sourceId: string, unit: Unit, n: number, ahead?: number): Promise<void> {
    const mine = ++this.reading;
    // What an older place is fetching still arrives and is stored, so it isn't asked for again.
    const arriving = new Set(this.ahead);
    if (unit.locked) return;
    const source = await this.host.source(sourceId);
    const ask = { priority: PRIORITY.reader, ...settingsFor(unit) };
    const pages = await source.pages(unit.ref, unit.kept, ask);
    if (unit.pages === undefined) await this.host.store.counted(unit.gallery, pages.length);
    const have = await this.host.store.stored(unit.gallery);
    const order = [n];
    let onScreen: { failed: unknown } | null = null;
    for (let step = 1; step <= Math.min(ahead ?? ratesOf(source.manifest.rates).ahead, pages.length); step++) order.push(n + step, n - step);
    const rule = source.manifest.refs[unit.of] ?? source.manifest.refs.item;
    const key = (p: number) => `${unit.gallery}\n${p}`;
    await pool(order.filter((p) => p >= 1 && p <= pages.length && !have.has(p) && !arriving.has(key(p))), 2, async (p) => {
      if (mine !== this.reading) return;
      this.ahead.add(key(p));
      try {
        const picture = storable(await source.pagePicture(pages[p - 1]!, ask));
        await this.host.store.store(unit.gallery, p, pageKey(source.manifest, rule, unit.ref, p, EXT[picture.type as PictureType], unit.kept), picture);
      } catch (failed) { if (p === n) onScreen = { failed }; } finally { this.ahead.delete(key(p)); }
    });
    if (onScreen) throw (onScreen as { failed: unknown }).failed;
  }
  /** The reader left: read-ahead starts nothing more. A page already arriving is still stored. */
  stopReading(): void { this.reading++; }

  /**
   * A series' roster (L5.3): every chapter written in one go from the chapter list, then the page counts the
   * list lacks, nearest the chapter being read first, a failing chapter skipped.
   */
  async roster(sourceId: string, series: { gallery: string; ref: string; kept?: Json }, reading?: string): Promise<Chapter[]> {
    const source = await this.host.source(sourceId);
    const item = await source.item(series.ref, series.kept);
    const chapters = await source.roster(item);
    await this.host.series.write(series.gallery, item, chapters);
    const from = Math.max(0, chapters.findIndex((ch) => ch.ref === reading));
    const lacking = chapters.map((ch, at) => ({ ch, far: Math.abs(at - from) })).filter(({ ch }) => ch.pages === undefined && !ch.lock).sort((a, b) => a.far - b.far);
    void pool(lacking, 2, async ({ ch, far }) => {
      if (!await this.host.series.exists(series.gallery)) return;
      try {
        const pages = await source.pages(ch.ref, ch.extra, { priority: far <= NEAR ? PRIORITY.download : PRIORITY.extra });
        await this.host.series.counted(series.gallery, ch.ref, pages.length);
      } catch { /* a chapter that fails is skipped */ }
    }).catch(() => {});
    return chapters;
  }
}

/** Runs `work` over `items`, at most `atOnce` together, in order. The first failure is thrown once all in flight have ended. */
async function pool<T>(items: T[], atOnce: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0, failed: unknown, failedAny = false;
  const worker = async () => {
    while (next < items.length && !failedAny) {
      try { await work(items[next++]!); } catch (thrown) { if (!failedAny) { failedAny = true; failed = thrown; } }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(atOnce, items.length)) }, worker));
  if (failedAny) throw failed;
}
