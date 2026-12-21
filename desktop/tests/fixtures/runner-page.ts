// runner-page.ts — a page standing in for the runner page, bundled by source-library.test.ts: through the surface the
// preload gives it (source-library/surface.ts) it lists the installed sources, takes a port to a source's frame, runs
// the library's own Source over it, and sends what the gate hands it through the main process's sender (the runner's
// own, src/installed/desktop.ts). Then it tries what the sender must refuse, and stopping a request before its answer's
// head. Its findings are what `scenario()` answers.
import { Budgets, PictureCap } from '../../../src/sources/budget.ts';
import { realClock } from '../../../src/sources/clock.ts';
import { paceOf } from '../../../src/sources/manifest.ts';
import { Source, type SourceHost } from '../../../src/sources/source.ts';
import type { Manifest } from '../../../src/sources/types.ts';
import type { Port } from '../../../src/sources/frame/wire.ts';
import { nextAsk, portsOn, senderFor, type Asked, type Read, type Surface } from '../../../src/installed/desktop.ts';

const desktop = (window as unknown as { shioriDesktop: { sources: Surface } }).shioriDesktop.sources;
const portOf = portsOn(window);
async function openFrame(id: string): Promise<{ frame: number; port: Port }> {
  const frame = await desktop.open(id);
  return { frame, port: await portOf(frame) };
}

const budgets = new Budgets({ clock: realClock, cap: new PictureCap(6) });
async function sourceOf(id: string, manifest: Manifest) {
  const { frame, port } = await openFrame(id);
  const host: SourceHost = {
    sender: senderFor(desktop, id), clock: realClock, secret: async () => undefined,
    arrange: async (picture) => picture, page: async () => null, pass: async () => {}, setting: async () => undefined,
  };
  const source = await Source.open(manifest, port, budgets.for(manifest, paceOf(manifest.pace), manifest.buckets ?? []), host);
  return { frame, source };
}
const outcome = (p: Promise<unknown>) => p.then((value) => ({ ok: value }), (e: Error) => ({ refused: e.message }));
const text = (read: Read) => ('bytes' in read ? new TextDecoder().decode(read.bytes) : read);
const raw = (url: string, more: Partial<Asked> = {}): Asked => ({ method: 'GET', url, headers: {}, session: false, as: 'browser', cache: false, ...more });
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
  // (Each request named by a number of the page's own, as the sender names it.)
  const send = async (request: Asked) => { const ask = nextAsk(); return { ...await desktop.send('example', request, ask), ask }; };
  const sent = async (request: Asked, most = 1000) => { const head = await send(request); return { status: head.status, headers: head.headers, body: text(await desktop.read(head.ask, most)) }; };
  out.set = await sent(www('set'));
  out.echo = await sent(www('echo'));
  out.plain = await sent(raw('https://example.org/set-plain'));
  out.echoAgain = await sent(www('echo'));
  out.client = await sent(raw('https://api.example.org/echo', { as: 'client' }));
  const heard: number[] = [];
  const big = await send(raw('https://example.org/big'));
  out.whole = text(await desktop.read(big.ask, 5000, (n) => heard.push(n)));
  out.heard = heard.length > 0 && heard[heard.length - 1] === 3000;
  out.over = text(await desktop.read((await send(raw('https://example.org/big'))).ask, 100));
  out.moved = await sent(raw('https://example.org/moved'));
  const slow = await send(raw('https://example.org/slow'));
  const reading = desktop.read(slow.ask, 1000);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await desktop.stop(slow.ask);
  out.stopped = await reading;
  // Stopped before its answer's head comes: the request is let go, and its sending fails.
  const ask = nextAsk();
  const never = outcome(desktop.send('example', raw('https://example.org/never'), ask));
  await new Promise((resolve) => setTimeout(resolve, 200));
  await desktop.stop(ask);
  out.stoppedEarly = await never;
  // So is one the gate's sender sends, its signal aborted before the head.
  const stop = new AbortController();
  const gated = outcome(senderFor(desktop, 'example').send({ ...raw('https://example.org/never-gated'), signal: stop.signal }));
  await new Promise((resolve) => setTimeout(resolve, 200));
  stop.abort();
  out.gatedStopped = await gated;
  out.numbered = await outcome(desktop.send('example', raw('https://example.org/'), 0));

  // What it refuses: a host the source doesn't declare, a name that resolves to a private address, a source that can't run.
  out.elsewhere = await outcome(desktop.send('example', raw('https://elsewhere.example.com/'), nextAsk()));
  out.private = await outcome(desktop.send('example', raw('https://private.example.org/'), nextAsk()));
  out.notRunnable = await outcome(desktop.send('pages', raw('https://example.org/'), nextAsk()));

  await desktop.close(example.frame);
  example.source.close();
  return out;
};
