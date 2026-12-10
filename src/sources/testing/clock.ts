// testing/clock.ts — a clock a test owns. Time moves only when nothing real is going on: each wait is kept
// in order, and the earliest is let go once every hold has been released. So a minute of pacing, a back-off
// or a time-out is checked in no time, and always in the same order.
import type { Clock } from '../clock.ts';

interface Timer { at: number; seq: number; fire(): void }

export class VirtualClock implements Clock {
  private t: number;
  private seq = 0;
  private busy = 0;
  private kicked = false;
  private readonly timers: Timer[] = [];

  constructor(start = 0) { this.t = start; }
  now() { return this.t; }
  random() { return 0; }

  wait(ms: number) {
    let timer: Timer;
    const done = new Promise<void>((resolve) => { timer = { at: this.t + Math.max(0, ms), seq: this.seq++, fire: resolve }; });
    this.timers.push(timer!);
    this.kick();
    return { done, cancel: () => { const i = this.timers.indexOf(timer); if (i >= 0) this.timers.splice(i, 1); } };
  }

  /** Something real is under way (a request in flight, a frame at work): no wait ends until it is released. */
  hold(): () => void {
    this.busy++;
    let held = true;
    return () => { if (held) { held = false; this.busy--; this.kick(); } };
  }
  /** `work`, with the clock held until it settles. */
  async during<T>(work: Promise<T>): Promise<T> {
    const release = this.hold();
    try { return await work; } finally { release(); }
  }

  // One wait is let go per turn of the real event loop, so everything it sets off has run before the next.
  private kick() {
    if (this.kicked) return;
    this.kicked = true;
    setTimeout(() => {
      this.kicked = false;
      if (this.busy > 0 || !this.timers.length) return;
      this.timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
      const next = this.timers.shift()!;
      this.t = Math.max(this.t, next.at);
      next.fire();
      this.kick();
    }, 0);
  }
}
