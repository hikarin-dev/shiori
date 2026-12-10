// runner-page.ts — a page standing in for the runner page, bundled by source-library.test.ts: through the surface the
// preload gives it (source-library/surface.ts) it lists the installed sources, takes a port to a source's frame, runs
// the library's own Source over it, and sends what the gate hands it through the main process's sender. Then it
// tries what the sender must refuse. Its findings are what `scenario()` answers.
import { Budgets, PictureCap } from '../../../src/sources/budget.ts';
import { realClock } from '../../../src/sources/clock.ts';
import type { Incoming, Outgoing, Sender } from '../../../src/sources/gate.ts';
import { paceOf } from '../../../src/sources/manifest.ts';
import { Source, type SourceHost } from '../../../src/sources/source.ts';
import type { Manifest } from '../../../src/sources/types.ts';
import type { Port } from '../../../src/sources/frame/wire.ts';

type Head = { ask: number; status: number; url: string; headers: Record<string, string> };
type Read = { bytes: ArrayBuffer } | { over: true } | { failed: string };
interface Sources {
  list(): Promise<{ id: string; manifest?: Manifest; unavailable: { why: string }[]; without: { why: string }[] }[]>;
  open(id: string): Promise<number>;
  close(frame: number): Promise<void>;
  send(id: string, request: Omit<Outgoing, 'signal'>): Promise<Head>;
  read(ask: number, most: number, progress?: (received: number) => void): Promise<Read>;
  stop(ask: number): Promise<void>;
}
const desktop = (window as unknown as { shioriDesktop: { sources: Sources } }).shioriDesktop.sources;

// A frame's port comes as a message on the window, before or after `open` answers.
const ports = new Map<number, MessagePort>(), waiting = new Map<number, (port: MessagePort) => void>();
addEventListener('message', (event) => {
  const frame = event.source === window ? (event.data as { shioriSourcePort?: number } | null)?.shioriSourcePort : undefined;
  if (typeof frame !== 'number' || !event.ports[0]) return;
  const taker = waiting.get(frame);
  if (taker) { waiting.delete(frame); taker(event.ports[0]); } else ports.set(frame, event.ports[0]);
});
async function openFrame(id: string): Promise<{ frame: number; port: MessagePort }> {
  const frame = await desktop.open(id);
  const port = ports.get(frame) ?? await new Promise<MessagePort>((resolve) => waiting.set(frame, resolve));
  ports.delete(frame);
  return { frame, port };
}

// The gate's sender, as the main process's: the answer's head first, its body read when the gate wants it.
const senderFor = (id: string): Sender => ({
  async send({ signal, ...request }): Promise<Incoming> {
    const head = await desktop.send(id, request);
    signal.addEventListener('abort', () => void desktop.stop(head.ask), { once: true });
    return {
      status: head.status, url: head.url, headers: head.headers,
      async read(most, progress) {
        const read = await desktop.read(head.ask, most, progress);
        if ('over' in read) throw new RangeError('over');
        if ('failed' in read) throw new Error(read.failed);
        return read.bytes;
      },
    };
  },
});

const budgets = new Budgets({ clock: realClock, cap: new PictureCap(6) });
async function sourceOf(id: string, manifest: Manifest) {
  const { frame, port } = await openFrame(id);
  const host: SourceHost = {
    sender: senderFor(id), clock: realClock, secret: async () => undefined,
    arrange: async (picture) => picture, page: async () => null, setting: async () => undefined,
  };
  const source = await Source.open(manifest, port as unknown as Port, budgets.for(manifest, paceOf(manifest.pace), manifest.buckets ?? []), host);
  return { frame, source };
}
const outcome = (p: Promise<unknown>) => p.then((value) => ({ ok: value }), (e: Error) => ({ refused: e.message }));
const text = (read: Read) => ('bytes' in read ? new TextDecoder().decode(read.bytes) : read);
const raw = (url: string, more: Partial<Omit<Outgoing, 'signal'>> = {}): Omit<Outgoing, 'signal'> => ({ method: 'GET', url, headers: {}, session: false, as: 'browser', cache: false, ...more });
const www = (path: string) => raw(`https://www.example.org/${path}`, { session: true, referer: 'https://www.example.org/', origin: 'https://www.example.org' });

(window as unknown as { scenario(): Promise<unknown> }).scenario = async () => {
  const out: Record<string, unknown> = {};
  const listed = await desktop.list();
  out.listed = listed.map((p) => [p.id, p.unavailable.map((r) => r.why), p.without.map((r) => r.why)]);
  const manifestOf = (id: string) => listed.find((p) => p.id === id)!.manifest!;

  // The library's own Source, over the port to the source's frame, its requests through the main process's sender.
  const example = await sourceOf('example', manifestOf('example'));
  out.calls = [...example.source.has].sort();
  out.item = await example.source.item('one');
  out.list = await example.source.list('popular');

  // A source that hangs is closed with its window, alone: the other answers while it spins, and after it's gone.
  const hangs = await sourceOf('hangs', manifestOf('hangs'));
  const spinning = outcome(hangs.source.item('x'));
  out.whileHung = await example.source.item('two');
  await desktop.close(hangs.frame);
  hangs.source.close();
  out.hung = await spinning;
  out.afterHung = await example.source.item('three', undefined, { fresh: true });

  out.unavailable = await outcome(desktop.open('pages'));
  out.unknown = await outcome(desktop.open('nope'));

  // The sender, asked directly: cookies with and without the session, whose name, the cap, a redirect, stopping.
  const sent = async (request: Omit<Outgoing, 'signal'>, most = 1000) => { const head = await desktop.send('example', request); return { status: head.status, headers: head.headers, body: text(await desktop.read(head.ask, most)) }; };
  out.set = await sent(www('set'));
  out.echo = await sent(www('echo'));
  out.plain = await sent(raw('https://example.org/set-plain'));
  out.echoAgain = await sent(www('echo'));
  out.client = await sent(raw('https://api.example.org/echo', { as: 'client' }));
  const heard: number[] = [];
  const big = await desktop.send('example', raw('https://example.org/big'));
  out.whole = text(await desktop.read(big.ask, 5000, (n) => heard.push(n)));
  out.heard = heard.length > 0 && heard[heard.length - 1] === 3000;
  out.over = text(await desktop.read((await desktop.send('example', raw('https://example.org/big'))).ask, 100));
  out.moved = await sent(raw('https://example.org/moved'));
  const slow = await desktop.send('example', raw('https://example.org/slow'));
  const reading = desktop.read(slow.ask, 1000);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await desktop.stop(slow.ask);
  out.stopped = await reading;

  // What it refuses: a host the source doesn't declare, a name that resolves to a private address, a source that can't run.
  out.elsewhere = await outcome(desktop.send('example', raw('https://elsewhere.example.com/')));
  out.private = await outcome(desktop.send('example', raw('https://private.example.org/')));
  out.notRunnable = await outcome(desktop.send('pages', raw('https://example.org/')));

  await desktop.close(example.frame);
  example.source.close();
  return out;
};
