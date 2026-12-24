// desktop.ts — what the runner page has of Shiori Desktop's main process for the installed sources
// (desktop/source-library/surface.ts, given to the runner page alone as `shioriDesktop.sources`): the sources, a port
// to a source's frame, the gate's sender over the main process's, an exchange with a source's site page, and the key
// a person entered for a source's sign-in, and whether a sign-in to a source is kept.
import { SourceError } from '../sources/errors.ts';
import type { Incoming, Outgoing, Sender } from '../sources/gate.ts';
import type { Code, Json, Manifest } from '../sources/types.ts';
import type { Port } from '../sources/frame/wire.ts';

export interface Reason { why: string; says: string }
/** An installed source as the main process lists it (packages.ts Installed, without its script). */
export interface Listed {
  id: string;
  version: string | null;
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
  /** One exchange with site page `name` of source `id`, whose frame this page has open. */
  page(id: string, name: string, route: string, value: Json | undefined): Promise<PageAnswer>;
  /** Site page `name` of source `id`, which earns a pass, opened until it has loaded clear of the site's check. */
  pass(id: string, name: string): Promise<PageAnswer>;
  /** The key the person entered for source `id`'s sign-in (its secret setting `setting`), or null where none is kept. */
  secret(id: string, setting: string): Promise<string | null>;
  /** What the person chose for source `id`'s setting `setting`, or null where it stands at its default. */
  setting(id: string, setting: string): Promise<Json | null>;
  /** Keeps `value` as what the person chose for it. Whether it could. */
  choose(id: string, setting: string, value: Json): Promise<boolean>;
  /** Whether a sign-in to source `id` is kept (a key, pasted cookies, or the session its window set), whether or not its
   * site names the account; null where this host can't tell (the session is the person's own browser's). */
  signedIn(id: string): Promise<boolean | null>;
}
export type PageAnswer = { ok: true; value: Json } | { ok: false; code: Code; message: string; status?: number; page?: string };

/** The gate's way to a source's site page, over the main process's: the page's answer, or its failure with its code. */
export const pageFor = (surface: Surface) => (id: string, name: string, route: string, value: Json | undefined): Promise<Json> => answered(surface.page(id, name, route, value));
/** The same for a page that earns a pass: resolves once it has. */
export const passFor = (surface: Surface) => async (id: string, name: string): Promise<void> => { await answered(surface.pass(id, name)); };
async function answered(asked: Promise<PageAnswer>): Promise<Json> {
  let answer: PageAnswer;
  try { answer = await asked; } catch (e) {
    // (Refused: the source's frame was closed meanwhile.)
    throw new SourceError('unavailable', (e as Error).message);
  }
  if (answer.ok) return answer.value;
  throw new SourceError(answer.code, answer.message, { ...(answer.status !== undefined ? { status: answer.status } : {}), ...(answer.page !== undefined ? { page: answer.page } : {}) });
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
