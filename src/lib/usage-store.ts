// usage-store.ts — the pages an account may still translate, kept for what shows them (the line under
// a page while a translation runs, Settings → Translation). Outside React (useSyncExternalStore).
//
//   - It asks the server only while something needs it: a translation of this library running (as it
//     starts, as its first pages are on the server, which sets them aside, every ASK_MS and as it
//     ends), or a page showing the figures (watch()).
//   - `translating` holds LINGER_MS past the last one's end, for the count it left to be seen.
//   - A server that can't be reached for once doesn't take the last answer away; an account with no
//     limits, or none, answers null and nothing shows.
//
// Pure: the question, the jobs and the clock are handed in (app/tests/usage-store.test.mjs).
import { isRunning, type JobNews } from './job-view.ts';

export type UsageWindow = { window: 'hour' | 'day' | 'month'; limit: number; used: number; left: number; resets_in: number | null };
export type Usage = {
  plan: string; live: boolean; left: number | null; extra: number; held: number; windows: UsageWindow[];
  pagesPerJob: number | null; jobsAtOnce: number | null; megapixelsPerPage: number | null;
};
// `at`: when the answer came (the seconds it gives count from then).
export type UsageState = { usage: Usage | null; at: number; translating: boolean };
export type UsageDeps = {
  ask(): Promise<Usage | null>;
  jobs: { current(): Promise<JobNews[]>; subscribe(listener: (job: JobNews) => void): () => void };
  now(): number;
};

export const ASK_MS = 15_000;
export const LINGER_MS = 6_000;
const ENDED_MS = 800;              // a job's last pages are counted as they are collected, just before its end is told
const STALE_MS = 5 * 60_000;       // a job's news at load older than this is one that stopped without an end

export function createUsageStore(deps: UsageDeps) {
  let state: UsageState = { usage: null, at: 0, translating: false };
  const listeners = new Set<() => void>();
  const running = new Map<string, boolean>();   // a gallery being translated → whether its pages were set aside
  let watching = 0, asking = false, again = false;
  let timer: ReturnType<typeof setTimeout> | undefined, rest: ReturnType<typeof setTimeout> | undefined;
  let off: (() => void) | null = null;

  const publish = (next: Partial<UsageState>) => { state = { ...state, ...next }; for (const listener of [...listeners]) listener(); };

  async function ask() {
    clearTimeout(timer);
    if (asking) { again = true; return; }
    asking = true;
    try { publish({ usage: await deps.ask(), at: deps.now() }); } catch { /* the last answer stays */ }
    asking = false;
    if (again) { again = false; void ask(); } else if (running.size || watching) timer = setTimeout(ask, ASK_MS);
  }

  function onJob(job: JobNews) {
    if (job.kind !== 'translate' || job.gid == null || !job.status) return;
    const gid = String(job.gid), had = running.size;
    // (News of a job's pages uploading comes before the first are in; read or finished ones, after.)
    const taken = job.status === 'progress' && job.labelKey !== 'prog.uploading', before = running.get(gid);
    if (isRunning(job)) running.set(gid, before || taken);
    else if (!running.delete(gid)) return;
    if (taken && before === false) void ask();
    if (running.size && !had) {
      clearTimeout(rest);
      if (!state.translating) publish({ translating: true });
      void ask();
    } else if (running.size < had) {
      clearTimeout(timer);
      timer = setTimeout(ask, ENDED_MS);
      if (!running.size) rest = setTimeout(() => publish({ translating: false }), LINGER_MS);
    }
  }

  return {
    get: () => state,
    // Listens to the jobs while anything listens to it.
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (!off) {
        off = deps.jobs.subscribe(onJob);
        deps.jobs.current().then((jobs) => {
          for (const job of jobs) if (isRunning(job) && deps.now() - Number(job.at ?? 0) < STALE_MS) onJob(job);
        }).catch(() => {});
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        off?.(); off = null;
        running.clear();
        clearTimeout(timer); clearTimeout(rest);
        state = { ...state, translating: false };
      };
    },
    // The figures are on the page: asked now and kept fresh until let go.
    watch() {
      watching++;
      void ask();
      return () => { watching--; };
    },
    ask,
  };
}
