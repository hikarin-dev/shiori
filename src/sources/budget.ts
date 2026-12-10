// budget.ts — how the library spends what a source declares (traffic.md, L2).
//
// A site sees one visitor, however many things are going on: one budget per source, or per group of sources
// that share servers. Every download, the reader's read-ahead and everything Browse asks take their turn
// here. The declared pace is a ceiling; a throttle slows everything; a ban or a used-up quota stops it all.
import type { Clock } from './clock.ts';
import { namedTime } from './clock.ts';
import { SourceError } from './errors.ts';
import { pattern, type Pattern } from './hosts.ts';
import { bucketInterval, type FullPace } from './manifest.ts';
import type { Bucket, Code } from './types.ts';

/** What the person waits for goes first (L2.5). */
export const PRIORITY = { reader: 1, asked: 2, download: 3, extra: 4 } as const;
export type Priority = typeof PRIORITY[keyof typeof PRIORITY];

export const HOLD = 30_000;        // a throttle that names no time
export const SLOWEST = 8;          // the pace is halved at each throttle, to an eighth at most
export const CLEAN_RUN = 20;       // answers in a row with no such sign, for one step back
export const SLOW_ANSWER = 10_000; // an answer this long in coming is written to the traffic log

export interface TrafficEntry {
  at: number;
  budget: string;
  sign: 'throttled' | 'banned' | 'quota' | 'slow';
  status?: number;
  took?: number;
  /** The pace at the time: the declared numbers, and how many times slower the budget was running. */
  pace: { interval: number; images: number; slow: number };
  until?: number;
}

/** One number for the pictures transferring at once over every source: the person's connection is the one thing they share (L2.10). */
export class PictureCap {
  inFlight = 0;
  readonly most: number;
  private readonly waking = new Set<() => void>();
  constructor(most: number) { this.most = most; }
  watch(wake: () => void) { this.waking.add(wake); }
  take() { this.inFlight++; }
  give() { this.inFlight--; for (const wake of this.waking) wake(); }
}

interface Waiter { priority: Priority; picture: boolean; bucket: Held | null; start: (release: () => void) => void; fail: (error: SourceError) => void; seq: number }
interface Held { fits(url: URL): boolean; interval: number; next: number; until: number; hold?: Bucket['hold'] }

export class Budget {
  readonly key: string;
  private pace: FullPace;
  private readonly clock: Clock;
  private readonly cap: PictureCap;
  private readonly log: (entry: TrafficEntry) => void;
  private readonly buckets: Held[] = [];
  private readonly waiting: Waiter[] = [];
  private seq = 0;
  private texts = 0;
  private pictures = 0;
  private next = 0;             // when the next request that isn't a picture may start
  private until = 0;            // a throttle's hold
  private slow = 1;
  private clean = 0;
  private stopped: Code | null = null;
  private wake: { at: number; cancel(): void } | null = null;
  private fetched = 0;
  private told = 0;

  constructor(key: string, pace: FullPace, buckets: Bucket[], o: { clock: Clock; cap: PictureCap; log?: (entry: TrafficEntry) => void }) {
    this.key = key;
    this.pace = pace;
    this.clock = o.clock;
    this.cap = o.cap;
    this.log = o.log ?? (() => {});
    this.cap.watch(() => this.pump());
    this.join(pace, buckets);
  }

  /** Another source on the same budget: one pace, the slowest declared among them, and every bucket. */
  join(pace: FullPace, buckets: Bucket[]) {
    this.pace = {
      interval: Math.max(this.pace.interval, pace.interval), jitter: Math.max(this.pace.jitter, pace.jitter),
      images: Math.min(this.pace.images, pace.images), concurrency: Math.min(this.pace.concurrency, pace.concurrency),
    };
    for (const bucket of buckets) {
      const [host = '', ...path] = bucket.match.split('/');
      const match: Pattern = pattern(host);
      const start = `/${path.join('/')}`;
      this.buckets.push({
        fits: (url) => match.fits(url.hostname, url.port) && url.pathname.startsWith(start),
        interval: bucketInterval(bucket), next: 0, until: 0, ...(bucket.hold ? { hold: bucket.hold } : {}),
      });
    }
  }

  /** The pace now: the declared one, as many times slower as the throttles have made it. */
  get running() { return { interval: this.pace.interval * this.slow, images: Math.max(1, Math.floor(this.pace.images / this.slow)), slow: this.slow }; }
  get held() { return Math.max(this.until, 0); }
  get halted() { return this.stopped; }

  /** A turn: resolves when the request may start, with what to call when its answer has come. */
  turn(url: URL, o: { priority: Priority; picture: boolean }): Promise<() => void> {
    if (this.stopped) return Promise.reject(new SourceError(this.stopped));
    return new Promise((start, fail) => {
      this.waiting.push({ priority: o.priority, picture: o.picture, bucket: this.buckets.find((b) => b.fits(url)) ?? null, start, fail, seq: this.seq++ });
      this.pump();
    });
  }

  private pump() {
    if (this.stopped) {
      for (const waiter of this.waiting.splice(0)) waiter.fail(new SourceError(this.stopped));
      return;
    }
    const now = this.clock.now();
    let soonest = Infinity;
    const order = [...this.waiting].sort((a, b) => a.priority - b.priority || a.seq - b.seq);
    for (const waiter of order) {
      const room = waiter.picture ? this.pictures < this.running.images && this.cap.inFlight < this.cap.most : this.texts < this.pace.concurrency;
      if (!room) continue;   // woken when an answer comes
      const ready = Math.max(this.until, waiter.picture ? 0 : this.next, waiter.bucket?.next ?? 0, waiter.bucket?.until ?? 0);
      if (ready > now) { soonest = Math.min(soonest, ready); continue; }
      this.waiting.splice(this.waiting.indexOf(waiter), 1);
      if (waiter.picture) { this.pictures++; this.cap.take(); } else {
        this.texts++;
        this.next = now + (this.pace.interval + this.pace.jitter * this.clock.random()) * this.slow;
      }
      if (waiter.bucket) waiter.bucket.next = now + waiter.bucket.interval * this.slow;
      let released = false;
      waiter.start(() => {
        if (released) return;
        released = true;
        if (waiter.picture) { this.pictures--; this.fetched++; this.cap.give(); } else this.texts--;
        this.pump();
      });
    }
    if (soonest === Infinity) return;
    if (this.wake && this.wake.at <= soonest) return;
    this.wake?.cancel();
    const wait = this.clock.wait(soonest - now);
    this.wake = { at: soonest, cancel: wait.cancel };
    void wait.done.then(() => { this.wake = null; this.pump(); });
  }

  /** What an answer said about the pace. Every answer is told here, with the code read from it. */
  answered(url: URL, code: Code | 'ok', o: { status?: number; headers?: Record<string, string>; until?: number | null; took?: number } = {}) {
    const now = this.clock.now();
    const entry = (sign: TrafficEntry['sign'], more: Partial<TrafficEntry> = {}) => this.log({
      at: now, budget: this.key, sign, pace: { interval: this.pace.interval, images: this.pace.images, slow: this.slow },
      ...(o.status !== undefined ? { status: o.status } : {}), ...(o.took !== undefined ? { took: o.took } : {}), ...more,
    });
    if (code === 'throttled') {
      const until = Math.max(o.until ?? 0, 0) > now ? o.until! : now + HOLD;
      entry('throttled', { until });
      this.until = Math.max(this.until, until);
      this.slow = Math.min(this.slow * 2, SLOWEST);
      this.clean = 0;
    } else if (code === 'banned' || code === 'quota') {
      entry(code);
      this.stopped = code;
    } else {
      if (o.took !== undefined && o.took >= SLOW_ANSWER) entry('slow');
      if (++this.clean >= CLEAN_RUN && this.slow > 1) { this.slow /= 2; this.clean = 0; }
    }
    const bucket = this.buckets.find((b) => b.fits(url));
    if (bucket?.hold && o.headers) {
      const left = Number(o.headers[bucket.hold.remaining]);
      const resume = namedTime(o.headers[bucket.hold.resume], now);
      if (Number.isFinite(left) && left <= 0 && resume !== null && resume > now) bucket.until = resume;
    }
    this.pump();
  }

  /** The person started something again: a stopped source is asked once more (L2.7). */
  resume() { this.stopped = null; }

  /** Whether one more `tell` may go: at most one for each picture fetched (L2.12). */
  mayTell(): boolean { return this.told < this.fetched ? (this.told++, true) : false; }
}

/** Every budget of a host, by source id or by the name several sources share. */
export class Budgets {
  private readonly all = new Map<string, Budget>();
  private readonly o: { clock: Clock; cap: PictureCap; log?: (entry: TrafficEntry) => void };
  constructor(o: { clock: Clock; cap: PictureCap; log?: (entry: TrafficEntry) => void }) { this.o = o; }
  for(source: { id: string; shares?: string }, pace: FullPace, buckets: Bucket[]): Budget {
    const key = source.shares ? `shares:${source.shares}` : source.id;
    const have = this.all.get(key);
    if (have) { have.join(pace, buckets); return have; }
    const made = new Budget(key, pace, buckets, this.o);
    this.all.set(key, made);
    return made;
  }
}
