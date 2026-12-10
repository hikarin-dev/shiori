// kept.ts — values kept a while, in memory only: a source's `h.cache` (calls.md), and the answers the library
// itself keeps so nothing is asked twice (L2.9). Each has a time it's good until, and there are only so many.
import type { Clock } from './clock.ts';

export class Kept<T> {
  private readonly values = new Map<string, { value: T; until: number }>();
  private readonly clock: Clock;
  private readonly most: number;
  constructor(clock: Clock, most: number) { this.clock = clock; this.most = most; }

  get(key: string): T | undefined {
    const entry = this.values.get(key);
    if (!entry) return undefined;
    if (entry.until <= this.clock.now()) { this.values.delete(key); return undefined; }
    return entry.value;
  }
  set(key: string, value: T, ms: number): void {
    this.values.delete(key);
    this.values.set(key, { value, until: this.clock.now() + ms });
    // The oldest goes first once there are too many.
    for (const first of this.values.keys()) { if (this.values.size <= this.most) break; this.values.delete(first); }
  }
  drop(key: string): void { this.values.delete(key); }
  clear(): void { this.values.clear(); }
}
