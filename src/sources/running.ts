// running.ts — a source's frame, driven from the library's side of its one port. It asks the frame a call, and
// serves the handles the call asks for: requests through the source's gate at the call's place in line, the
// short-lived cache, the person's settings, a picture put back together, a site page.
import { PRIORITY, type Priority } from './budget.ts';
import { realClock, type Clock } from './clock.ts';
import { SourceError } from './errors.ts';
import type { Gate, Progress } from './gate.ts';
import { Kept } from './kept.ts';
import { PLAIN_CALLS, type CallName, type FetchOptions, type Json, type Manifest, type Move, type PictureAnswer } from './types.ts';
import { fromWire, toWire, type FromFrame, type HandleName, type Init, type Port, type ToFrame } from './frame/wire.ts';

export interface RunningHost {
  clock: Clock;
  /** `h.arrange`: the picture as served, each move drawn over it, encoded without loss, off the main thread (L4.4). */
  arrange(picture: PictureAnswer, moves: Move[]): Promise<PictureAnswer>;
  /** `h.page`: one exchange with a site page the manifest declares (H3). */
  page(source: string, name: string, route: string, value: Json | undefined, priority: Priority): Promise<Json>;
  /** What the person chose for a setting, or undefined where they chose nothing. */
  setting(source: string, id: string): Promise<Json | undefined>;
  /** For a host on a clock of its own: something real is under way (a frame at work), so its clock holds still. */
  hold?(): () => void;
}

/** A frame that neither asks nor answers for this long, by the world's clock, is taken for hung. */
export const THINK = 30_000;
/** `h.cache`: at most an hour, and little of it. */
export const CACHE = { most: 200, longest: 3600, size: 64 * 1024 } as const;

/** The first message for a frame of this source in this host. */
export const initFor = (manifest: Pick<Manifest, 'site'>, host: Pick<RunningHost, 'hold' | 'clock'>): Init => ({
  shioriSource: 1, site: manifest.site ?? {}, ...(host.hold ? { quiet: true, now: host.clock.now() } : {}),
});

interface Call { name: CallName; priority: Priority; progress?: Progress; plain: boolean; pending: number; think: { cancel(): void } | null; resolve(value: unknown): void; reject(error: SourceError): void }

export class Running {
  /** The calls the source has, once its frame has opened it. */
  readonly ready: Promise<ReadonlySet<CallName>>;
  private readonly manifest: Manifest;
  private readonly port: Port;
  private readonly gate: Gate;
  private readonly host: RunningHost;
  private readonly cache: Kept<Json>;
  private readonly calls = new Map<number, Call>();
  private readonly holds: (() => void)[] = [];
  private released = 0;
  private seq = 0;
  private broken: SourceError | null = null;

  constructor(manifest: Manifest, port: Port, gate: Gate, host: RunningHost) {
    this.manifest = manifest;
    this.port = port;
    this.gate = gate;
    this.host = host;
    this.cache = new Kept(host.clock, CACHE.most);
    const opening = host.hold?.();
    this.ready = new Promise((resolve, reject) => {
      port.onmessage = ({ data }) => {
        const message = data as FromFrame;
        if (message.t === 'ready') { opening?.(); resolve(new Set(message.calls)); }
        else if (message.t === 'failed') { opening?.(); this.broken = fromWire(message.error); reject(this.broken); }
        else if (message.t === 'quiet') while (this.released < message.n && this.holds.length) { this.holds.shift()!(); this.released++; }
        else if (message.t === 'ask') void this.answer(message.id, message.call, message.handle, message.args);
        else if (message.t === 'tell') { if (this.calls.has(message.call) && typeof message.args[0] === 'string') this.gate.tell(message.args[0], message.args[1] as Json); }
        else if (message.t === 'done') this.end(message.id, (call) => (message.ok ? call.resolve(message.value) : call.reject(fromWire(message.error))));
      };
    });
    this.ready.catch(() => {});
  }

  /** Asks the frame one call. The requests it makes take their turn at `priority`; `progress` hears of the picture it fetches. */
  call(name: CallName, args: unknown[], priority: Priority = PRIORITY.asked, progress?: Progress): Promise<unknown> {
    if (this.broken) return Promise.reject(this.broken);
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const call: Call = { name, priority, ...(progress ? { progress } : {}), plain: PLAIN_CALLS.includes(name), pending: 0, think: null, resolve, reject };
      this.calls.set(id, call);
      try { this.post({ t: 'call', id, name, args }); } catch (thrown) {
        this.calls.delete(id);
        reject(new SourceError('changed', `a call was handed what can't be sent: ${String(thrown)}`));
        return;
      }
      this.thinking(call);
    });
  }

  /** Whether the frame's use has ended: closed, failed to open, or taken for hung. */
  get closed(): boolean { return this.broken !== null; }
  /** Ends the frame's use: every call still open fails. The host closes the frame itself. */
  close(why = new SourceError('unavailable', 'the source was closed')): void {
    this.broken ??= why;
    for (const id of [...this.calls.keys()]) this.end(id, (call) => call.reject(why));
    for (const release of this.holds.splice(0)) release();
    this.port.close();
  }

  private post(message: ToFrame) {
    const { hold, clock } = this.host;
    this.port.postMessage(hold ? { ...message, now: clock.now() } : message);
    if (hold) this.holds.push(hold());
  }
  private end(id: number, settle: (call: Call) => void) {
    const call = this.calls.get(id);
    if (!call) return;
    this.calls.delete(id);
    call.think?.cancel();
    settle(call);
  }
  // A call that has nothing asked of the library is the frame's to answer. One that never does is hung.
  private thinking(call: Call) {
    call.think?.cancel();
    const wait = realClock.wait(THINK);
    call.think = wait;
    void wait.done.then(() => this.close(new SourceError('changed', `the source's "${call.name}" neither asked nor answered`)));
  }

  private async answer(id: number, of: number, handle: HandleName, args: unknown[]) {
    const call = this.calls.get(of);
    let reply: ToFrame;
    try {
      if (!call) throw new SourceError('changed', 'a handle was used after its call ended');
      if (call.plain) throw new SourceError('changed', `"${call.name}" makes no request and waits for nothing`);
      call.pending++;
      call.think?.cancel();
      try { reply = { t: 'answer', id, ok: true, value: await this.handle(handle, args, call) }; } finally { call.pending--; }
    } catch (thrown) {
      reply = { t: 'answer', id, ok: false, error: toWire(thrown) };
    }
    if (this.broken) return;
    this.post(reply);
    if (call && !call.pending && this.calls.get(of) === call) this.thinking(call);
  }

  private async handle(handle: HandleName, args: unknown[], { priority, progress }: Call): Promise<unknown> {
    const { id } = this.manifest;
    const text = (value: unknown, what: string): string => {
      if (typeof value !== 'string' || !value) throw new SourceError('changed', `${handle} is handed ${what}`);
      return value;
    };
    switch (handle) {
      case 'fetch': return this.gate.fetch(text(args[0], 'an address'), (args[1] ?? {}) as FetchOptions, priority);
      case 'picture': return this.gate.picture(text(args[0], 'an address'), { ...(args[1] as { see?: number[] } | undefined), ...(progress ? { progress } : {}) }, priority);
      case 'arrange': return this.host.arrange(args[0] as PictureAnswer, args[1] as Move[]);
      case 'page': {
        const name = text(args[0], 'a page\'s name'), route = text(args[1], 'a route');
        const page = this.manifest.pages?.find((p) => p.name === name);
        if (!page?.routes?.includes(route)) throw new SourceError('changed', `the manifest declares no route "${route}" of a page "${name}"`);
        return this.host.page(id, name, route, args[2] as Json | undefined, priority);
      }
      case 'cache.get': return this.cache.get(text(args[0], 'a key'));
      case 'cache.set': {
        const key = text(args[0], 'a key'), seconds = Number(args[2]);
        if (!(seconds > 0)) throw new SourceError('changed', 'cache.set is handed the seconds to keep the value');
        let size: number;
        try { size = JSON.stringify(args[1]).length; } catch { size = Infinity; }
        if (!(size <= CACHE.size)) throw new SourceError('changed', `cache.set is handed JSON of at most ${CACHE.size / 1024} KB`);
        this.cache.set(key, args[1] as Json, Math.min(seconds, CACHE.longest) * 1000);
        return undefined;
      }
      case 'cache.drop': this.cache.drop(text(args[0], 'a key')); return undefined;
      case 'setting': {
        const setting = this.manifest.settings?.find((s) => s.id === args[0]);
        if (!setting) throw new SourceError('changed', `the manifest declares no setting "${String(args[0])}"`);
        // A secret is never answered: the gate sends it where the manifest says (L1.4).
        if (setting.kind === 'secret') throw new SourceError('changed', `"${setting.id}" is a secret, and no source reads one`);
        return (await this.host.setting(id, setting.id)) ?? setting.default ?? null;
      }
      default: throw new SourceError('changed', `there is no handle "${String(handle)}"`);
    }
  }
}
