// The download jobs the Browse page follows: an item view's (its chapters', its single work's) and a grid card's (those
// its own Download started), from the overview's store of a gallery's latest news (../overview/jobs.ts: its 4 s last
// word, what runs as the page opens).
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as platform from '@lib/platform.js';
import type { JobNews } from '@/lib/job-view';
import { createChapterJobs, isEnded, type ChapterJobs } from '../overview/jobs';

// A store of the jobs, while the page that asks shows: the library's marks read again as one ends.
export function useChapterJobs() {
  const client = useQueryClient();
  const [jobs] = useState(() => createChapterJobs({ jobs: platform.jobs as never, now: Date.now,
    reread: () => { client.invalidateQueries({ queryKey: ['browse', 'held'] }).catch(() => {}); } }));
  useEffect(() => { jobs.start(); return () => jobs.stop(); }, [jobs]);
  return jobs;
}

const NO_JOB = () => () => {};
// A gallery's job: its latest news, while it runs or has just ended.
export function useJob(jobs: ChapterJobs, gid: string | undefined) {
  const follow = useCallback((cb: () => void) => (gid ? jobs.subscribe(gid, cb) : NO_JOB()), [jobs, gid]);
  return useSyncExternalStore(follow, () => (gid ? jobs.get(gid) : null));
}

// The job of several galleries as one (a series' chapters, downloaded one after another): the first of them still
// running, else the last to have ended while its last word stays. None without a store.
export function useJobOf(jobs: ChapterJobs | null, gids: readonly string[]): JobNews | null {
  const key = gids.join('\n');
  const follow = useCallback((cb: () => void) => {
    const offs = jobs ? gids.map((gid) => jobs.subscribe(gid, cb)) : [];
    return () => { for (const off of offs) off(); };
  }, [jobs, key]);   // eslint-disable-line react-hooks/exhaustive-deps
  return useSyncExternalStore(follow, () => {
    if (!jobs) return null;
    const news = gids.map((gid) => jobs.get(gid)).filter((n): n is JobNews => !!n);
    return news.find((n) => !isEnded(n)) ?? news.reduce<JobNews | null>((last, n) => (!last || Number(n.at ?? 0) >= Number(last.at ?? 0) ? n : last), null);
  });
}
// Those of `gids` whose download runs.
export const running = (jobs: ChapterJobs, gids: readonly string[]) => gids.filter((gid) => { const n = jobs.get(gid); return !!n && n.kind === 'download' && !isEnded(n); });

// The galleries a grid card's Download started, by the card's source and ref: kept while the app runs, so a card drawn
// again (its grid left and come back to) follows them still.
const started = new Map<string, readonly string[]>();
export const startedKey = (source: string, ref: string) => `${source}\u0000${ref}`;
export const startedOf = (key: string): readonly string[] => started.get(key) ?? [];
export const startedNow = (key: string, gids: readonly string[]) => { started.set(key, gids); };
