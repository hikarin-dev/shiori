// desktop.ts — what the runner page has of Shiori Desktop's main process for the installed sources
// (desktop/source-library/surface.ts, given to the runner page alone as `shioriDesktop.sources`): the sources, a port
// to a source's frame, and the gate's sender over the main process's.
import type { Incoming, Outgoing, Sender } from '../sources/gate.ts';
import type { Manifest } from '../sources/types.ts';
import type { Port } from '../sources/frame/wire.ts';

export interface Reason { why: string; says: string }
/** An installed source as the main process lists it (packages.ts Installed, without its script). */
export interface Listed {
  id: string;
  version: number | null;
  name: string;
  manifest?: Manifest;
  unreleased?: true;
  unavailable: Reason[];
  without: Reason[];
}
export type Asked = Omit<Outgoing, 'signal'>;
export type Read = { bytes: ArrayBuffer } | { over: true } | { failed: string };
export interface Surface {
  list(): Promise<Listed[]>;
  /** A frame's number. Its port comes as a message on the window (portsOn). */
  open(id: string): Promise<number>;
  close(frame: number): Promise<void>;
  /** A request, named by `ask` (a number this page gives it, never one still in use), so it can be stopped from the moment it is handed over. */
  send(id: string, request: Asked, ask: number): Promise<{ status: number; url: string; headers: Record<string, string> }>;
  read(ask: number, most: number, progress?: (received: number) => void): Promise<Read>;
  stop(ask: number): Promise<void>;
}

/** A frame's port, as the preload posts it on `target`: { shioriSourcePort: frame } with the port, before or after `open` answers. */
export function portsOn(target: Window): (frame: number) => Promise<Port> {
  const ports = new Map<number, MessagePort>(), waiting = new Map<number, (port: MessagePort) => void>();
  target.addEventListener('message', (event) => {
    const frame = event.source === target ? (event.data as { shioriSourcePort?: number } | null)?.shioriSourcePort : undefined;
    if (typeof frame !== 'number' || !event.ports[0]) return;
    const taker = waiting.get(frame);
    if (taker) { waiting.delete(frame); taker(event.ports[0]); } else ports.set(frame, event.ports[0]);
  });
  return async (frame) => {
    const port = ports.get(frame) ?? await new Promise<MessagePort>((resolve) => waiting.set(frame, resolve));
    ports.delete(frame);
    return port as unknown as Port;
  };
}

// Every request this page hands over has a number of its own.
let asks = 0;
export const nextAsk = () => ++asks;

/** The gate's sender for source `id`, as the main process's: the request named as it is handed over, so stopping it
 * reaches the main process whenever it comes; the answer's head first, its body read when the gate wants it. */
export const senderFor = (surface: Surface, id: string): Sender => ({
  async send({ signal, ...request }): Promise<Incoming> {
    signal.throwIfAborted();
    const ask = nextAsk();
    signal.addEventListener('abort', () => void surface.stop(ask), { once: true });
    const head = await surface.send(id, request, ask);
    return {
      ...head,
      async read(most, progress) {
        const read = await surface.read(ask, most, progress);
        if ('over' in read) throw new RangeError('over');
        if ('failed' in read) throw new Error(read.failed);
        return read.bytes;
      },
    };
  },
});
