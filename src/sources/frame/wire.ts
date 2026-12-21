// frame/wire.ts — what crosses the one port between a source's frame and the library (host.md, The wall).
// The library asks a call; the frame asks for a handle while it answers one. Everything else is refused.
import { SourceError, asSourceError } from '../errors.ts';
import type { CallName, Json } from '../types.ts';

export interface WireError { code: string; message: string; status?: number; until?: number; page?: string }
export const HANDLES = ['fetch', 'picture', 'arrange', 'page', 'cache.get', 'cache.set', 'cache.drop', 'setting'] as const;
export type HandleName = typeof HANDLES[number];

export type ToFrame = ({ t: 'call'; id: number; name: CallName; args: unknown[] }
  | { t: 'answer'; id: number; ok: true; value: unknown }
  | { t: 'answer'; id: number; ok: false; error: WireError })
  /** The clock's time, where the library's clock isn't the world's (a replay): the frame's `Date` follows it. */
  & { now?: number };

export type FromFrame =
  | { t: 'ready'; calls: CallName[] }
  | { t: 'failed'; error: WireError }
  | { t: 'ask'; id: number; call: number; handle: HandleName; args: unknown[] }
  | { t: 'tell'; call: number; args: unknown[] }
  | { t: 'done'; id: number; ok: true; value: unknown }
  | { t: 'done'; id: number; ok: false; error: WireError }
  /** The frame has handled the library's first `n` messages and everything they set off. */
  | { t: 'quiet'; n: number };

/** The first message a frame is sent, with its port. */
export interface Init {
  shioriSource: 1;
  /** The manifest's `site`: a family's values for this site. */
  site: Record<string, Json>;
  /** Whether the frame says when it has gone quiet, for a library on a clock of its own. */
  quiet?: boolean;
  now?: number;
}

/** The part of a message port both sides use. A browser's and Node's both fit. */
export interface Port {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  close(): void;
}

export function toWire(thrown: unknown): WireError {
  const error = asSourceError(thrown);
  return { code: error.code, message: error.message, ...(error.status !== undefined ? { status: error.status } : {}), ...(error.until !== undefined ? { until: error.until } : {}),
    ...(error.page !== undefined ? { page: error.page } : {}) };
}
export const fromWire = (error: WireError): SourceError => asSourceError(error);
