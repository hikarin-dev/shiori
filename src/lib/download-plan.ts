// download-plan.ts — what each choice of a series' Download starts (gallery-actions.ts askSeriesDownload), of its chapters
// in reading order, those locked left out. Pure.
//
//   next-n   the next chapters (the owner, 2026-12-25): from where the person left off, the chapter of the list last read.
//            The rest of that one, from the page after the one left, where some of it is not here, then the first `n` after
//            it that lack pages. Nothing read: the first `n` that lack pages.
//   latest   the last one, where it lacks pages.
//   all      every one that lacks pages (of `all`, where the list is a part of them).
export type Listed<T> = { chapter: T; title: string; gid: string | null; lacks: boolean };
/** A chapter to download, from page `from` on where only the rest of it is wanted. */
export type Step<T> = { chapter: T; title: string; from?: number };
/** Where the person left a gallery (@lib/storage/personal.js Marks). */
export type Left = { page?: number; pages?: number; readAt?: number };
export const NEXT = [1, 5, 10, 25];
export type Plan<T> = Record<string, Step<T>[]>;

/** The place in `list` of the chapter last read, by the `marks` of each gallery; -1 where none was. */
export function lastRead(list: Listed<unknown>[], marks: Map<string, Left>): number {
  const readAt = (x: Listed<unknown>) => (x.gid != null && marks.get(x.gid)?.readAt) || 0;
  return list.reduce((best, x, i) => (readAt(x) > (best < 0 ? 0 : readAt(list[best]!)) ? i : best), -1);
}

/** The plan of `list`, left at place `at` as `left` says, `stored` the pages of that chapter here. */
export function planOf<T>(list: Listed<T>[], { all = list, at = -1, left, stored = [] }: { all?: Listed<T>[]; at?: number; left?: Left; stored?: number[] } = {}): Plan<T> {
  const step = ({ chapter, title }: Listed<T>): Step<T> => ({ chapter, title });
  const lacking = (of: Listed<T>[]) => of.filter((x) => x.lacks).map(step);
  const from = (left?.page ?? 0) + 1, here = new Set(stored), last = list.at(-1);
  const missing = Array.from({ length: Math.max(0, (left?.pages ?? 0) - from + 1) }, (_, i) => from + i).some((n) => !here.has(n));
  const rest = at >= 0 && list[at]!.lacks && missing ? [{ ...step(list[at]!), from }] : [];
  const after = lacking(list.slice(at + 1));
  return { ...Object.fromEntries(NEXT.map((n) => [`next-${n}`, [...rest, ...after.slice(0, n)]])), latest: last ? lacking([last]) : [], all: lacking(all) };
}
