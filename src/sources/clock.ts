// clock.ts — the time everything here waits by. A host hands in the real one; the tester owns its own, so
// pace, turns and back-off are checked without waiting.

export interface Clock {
  /** Now, in milliseconds. */
  now(): number;
  /** A wait of `ms`. Cancelled, its promise never settles. */
  wait(ms: number): { done: Promise<void>; cancel(): void };
  /** A number from 0 up to 1, for a pace's jitter. */
  random(): number;
}

export const realClock: Clock = {
  now: () => Date.now(),
  wait(ms) {
    let timer: ReturnType<typeof setTimeout>;
    return { done: new Promise((resolve) => { timer = setTimeout(resolve, ms); }), cancel: () => clearTimeout(timer) };
  },
  random: () => Math.random(),
};

/** A time an answer names (a `retry-after`, a limit's reset): seconds from now, seconds since 1970, or a date. */
export function namedTime(value: string | undefined, now: number): number | null {
  if (!value?.trim()) return null;
  const n = Number(value);
  if (Number.isFinite(n) && n >= 0) return n > 1e9 ? n * 1000 : now + n * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : date;
}
