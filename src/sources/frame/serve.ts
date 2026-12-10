// frame/serve.ts — the frame's side of the port. It opens the source afresh for each call, hands it handles
// that ask the library, and answers with what the call gave or the code it failed with.
//
// A source is opened once per call, never once per frame: each call gets handles of its own, so every request
// is known by the call that made it (its place in line, its count), and nothing a call set aside inside `open`
// is there for the next one.
import { SourceError } from '../errors.ts';
import { CALLS, type Calls, type Handles, type Open } from '../types.ts';
import { fromWire, toWire, type FromFrame, type HandleName, type Init, type Port, type ToFrame } from './wire.ts';

export interface FrameEnv {
  /** Runs `run` once everything the current message set off has run. */
  later(run: () => void): void;
  /** Sets the frame's clock, where the library's isn't the world's. */
  setNow?(ms: number): void;
}

export function serve(port: Port, open: Open, init: Init, env: FrameEnv): void {
  const post = (message: FromFrame) => port.postMessage(message);
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: SourceError): void }>();
  let asked = 0, handled = 0;

  const ask = (call: number, handle: HandleName, args: unknown[]) => new Promise<unknown>((resolve, reject) => {
    const id = ++asked;
    waiting.set(id, { resolve, reject });
    try { post({ t: 'ask', id, call, handle, args }); } catch (thrown) { waiting.delete(id); reject(new SourceError('changed', `a handle was handed what can't be sent: ${String(thrown)}`)); }
  });
  const handles = (call: number): Handles => ({
    fetch: (url, o) => ask(call, 'fetch', [url, o]) as ReturnType<Handles['fetch']>,
    picture: (url, o) => ask(call, 'picture', [url, o]) as ReturnType<Handles['picture']>,
    arrange: (picture, moves) => ask(call, 'arrange', [picture, moves]) as ReturnType<Handles['arrange']>,
    page: (name, route, value) => ask(call, 'page', [name, route, value]) as ReturnType<Handles['page']>,
    cache: {
      get: (key) => ask(call, 'cache.get', [key]) as ReturnType<Handles['cache']['get']>,
      set: (key, value, seconds) => ask(call, 'cache.set', [key, value, seconds]) as Promise<void>,
      drop: (key) => ask(call, 'cache.drop', [key]) as Promise<void>,
    },
    setting: (id) => ask(call, 'setting', [id]) as ReturnType<Handles['setting']>,
    tell: (url, json) => { try { post({ t: 'tell', call, args: [url, json] }); } catch { /* a `tell` never fails its source */ } },
  });

  const run = async (id: number, name: string, args: unknown[]) => {
    try {
      const calls = open(handles(id), init.site) as unknown as Record<string, unknown>;
      const call = (CALLS as readonly string[]).includes(name) ? calls[name] : undefined;
      if (typeof call !== 'function') throw new SourceError('changed', `the source has no "${name}"`);
      const value: unknown = await (call as (...a: unknown[]) => unknown)(...args);
      post({ t: 'done', id, ok: true, value });
    } catch (thrown) {
      post({ t: 'done', id, ok: false, error: toWire(thrown) });
    }
  };

  port.onmessage = ({ data }) => {
    const message = data as ToFrame;
    if (message.now !== undefined) env.setNow?.(message.now);
    if (message.t === 'call') void run(message.id, message.name, message.args);
    else if (message.t === 'answer') {
      const asker = waiting.get(message.id);
      waiting.delete(message.id);
      if (asker) message.ok ? asker.resolve(message.value) : asker.reject(fromWire(message.error));
    }
    if (init.quiet) { const n = ++handled; env.later(() => post({ t: 'quiet', n })); }
  };

  // Which calls the source has. It is opened with handles that refuse, since nothing may be asked outside a call.
  try {
    const refuse = () => Promise.reject(new SourceError('changed', 'a handle was used outside a call'));
    const none = { fetch: refuse, picture: refuse, arrange: refuse, page: refuse, cache: { get: refuse, set: refuse, drop: refuse }, setting: refuse, tell: () => {} } as unknown as Handles;
    const calls = open(none, init.site) as Partial<Calls>;
    post({ t: 'ready', calls: CALLS.filter((name) => typeof calls[name] === 'function') });
  } catch (thrown) {
    post({ t: 'failed', error: toWire(thrown) });
  }
}
