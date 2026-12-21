// tests/kit.ts — what the library's own tests share: a manifest that fits, a sender that answers from a
// script on the test's clock, and the smallest whole pictures.
import { afterEach } from 'node:test';
import { Budgets, PictureCap, type TrafficEntry } from '../budget.ts';
import { Gate, type GateHost, type Incoming, type Outgoing, type Sender } from '../gate.ts';
import { paceOf, signedInOf } from '../manifest.ts';
import { VirtualClock } from '../testing/clock.ts';
import { serve } from '../frame/serve.ts';
import type { Port } from '../frame/wire.ts';
import type { Finding } from '../model.ts';
import { initFor } from '../running.ts';
import { Source } from '../source.ts';
import type { CallName, Json, Manifest, Open } from '../types.ts';

export const manifest = (more: Partial<Manifest> = {}): Manifest => ({
  spec: '1.0', id: 'example', name: 'Example', home: 'https://example.org', kind: 'series', adult: false, languages: ['en'],
  hosts: ['example.org', { host: 'api.example.org', as: 'client' }, '*.cdn.example.net'],
  pace: { interval: 1000, images: 3, basis: { from: 'published', url: 'https://example.org/limits' } },
  lists: ['popular', 'latest'],
  refs: { item: { link: '{home}/title/{ref}', reads: ['{home}/title/{ref}'] } },
  gives: ['cover'],
  ...more,
});

export interface Reply { status?: number; headers?: Record<string, string>; body?: string | Uint8Array; took?: number; fail?: true; never?: true }
export interface Sent extends Outgoing { at: number }

/** A sender that answers each request by `script`, after `took` of the clock's milliseconds. */
export function scripted(clock: VirtualClock, script: (request: Outgoing, n: number) => Reply): Sender & { sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    async send(request): Promise<Incoming> {
      sent.push({ ...request, at: clock.now() });
      const reply = script(request, sent.length);
      if (reply.never) await new Promise(() => {});
      await clock.wait(reply.took ?? 0).done;
      if (reply.fail) throw new TypeError('network');
      const bytes = typeof reply.body === 'string' ? new TextEncoder().encode(reply.body) : reply.body ?? new Uint8Array();
      return {
        status: reply.status ?? 200, url: request.url, headers: reply.headers ?? {},
        async read(most, progress) {
          if (bytes.length > most) throw new RangeError('too long');
          progress?.(Math.floor(bytes.length / 2));
          progress?.(bytes.length);
          return bytes.slice().buffer as ArrayBuffer;
        },
      };
    },
  };
}

/** An exchange with a site page, as the host was asked it. */
export interface Exchange { source: string; name: string; route: string; value: Json | undefined; at: number }

/**
 * A gate over a scripted sender, with its clock, its traffic log and what was sent. `page` answers an exchange with a
 * site page (null where left out), and every one is kept in `exchanges`; `pass` opens the page that earns a pass (one
 * that passes where left out), each opening kept in `passes`.
 */
export function gateOver(script: (request: Outgoing, n: number) => Reply, more: Partial<Manifest> = {},
  o: { secret?: string; pictures?: number; page?: (name: string, route: string, value: Json | undefined) => Promise<Json>; pass?: (name: string) => Promise<void> } = {}) {
  const clock = new VirtualClock(1_000_000);
  const log: TrafficEntry[] = [];
  const m = manifest(more);
  const budgets = new Budgets({ clock, cap: new PictureCap(o.pictures ?? 6), log: (entry) => log.push(entry) });
  const budget = budgets.for(m, paceOf(m.pace), m.buckets ?? [], signedInOf(m.auth));
  const sender = scripted(clock, script);
  const exchanges: Exchange[] = [];
  const passes: { source: string; name: string; at: number }[] = [];
  const host: GateHost = {
    sender, clock, secret: async () => o.secret,
    page: async (source, name, route, value) => { exchanges.push({ source, name, route, value, at: clock.now() }); return o.page ? o.page(name, route, value) : null; },
    pass: async (source, name) => { passes.push({ source, name, at: clock.now() }); if (o.pass) await o.pass(name); },
  };
  const gate = new Gate(m, budget, host);
  return { gate, budget, budgets, clock, log, sent: sender.sent, manifest: m, sender, host, exchanges, passes };
}

// An open port keeps a test's process alive, so each is closed when its test ends, pass or fail.
const opened: (() => void)[] = [];
afterEach(() => { for (const close of opened.splice(0)) close(); });

/** A source opened over a real port, its frame's side served in this same process, as the tester's browser does it. */
export async function sourceOver(open: Open, script: (request: Outgoing, n: number) => Reply, more: Partial<Manifest> = {},
  o: { settings?: Record<string, Json>; page?: (name: string, route: string, value: Json | undefined) => Promise<Json> } = {}) {
  const k = gateOver(script, more, o.page ? { page: o.page } : {});
  const { port1, port2 } = new MessageChannel();
  const findings: (Finding & { call: CallName })[] = [];
  const host = {
    ...k.host,
    arrange: async (picture: never) => picture, setting: async (_source: string, id: string) => o.settings?.[id],
    hold: () => k.clock.hold(), finding: (_source: string, call: CallName, finding: Finding) => { findings.push({ ...finding, call }); },
  };
  const turns: (() => void)[] = [];
  const own = new MessageChannel();
  own.port1.onmessage = () => turns.shift()?.();
  serve(port2 as unknown as Port, open, initFor(k.manifest, host), { later: (run) => { turns.push(run); own.port2.postMessage(0); } });
  const source = await Source.open(k.manifest, port1 as unknown as Port, k.budget, host);
  let live = true;
  const close = () => { if (!live) return; live = false; source.close(); port2.close(); own.port1.close(); own.port2.close(); };
  opened.push(close);
  return { ...k, source, findings, close };
}

const bytes = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
/** A whole PNG of the size given (its pixels are no one's business here). */
export const png = (w = 2, h = 3) => bytes('\x89PNG\r\n\x1a\n', u32(13), 'IHDR', u32(w), u32(h), [8, 2, 0, 0, 0], u32(0), u32(1), 'IDAT', [0], u32(0), u32(0), 'IEND', [0xae, 0x42, 0x60, 0x82]);
/** A whole JPEG of the size given. */
export const jpeg = (w = 4, h = 5) => bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0], [0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0], [0xff, 0xd9]);
export const gif = (w = 6, h = 7) => bytes('GIF89a', [w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0], [0x3b]);
