// sender.ts — the installed sources' sender (host.md, H1), in the main process: it sends what the library's gate
// hands it, on the session the sources' requests use, and nothing else. The method, the body, the headers, the
// `referer` and `origin`; the session's cookies, or none at all (and then nothing an answer sets is kept); a
// browser's name or the app's own; from an HTTP cache, or never. It follows no redirect (the gate follows, checking
// each step), hands the body over whole as it comes, within the length it is asked to keep to, and can be stopped.
//
// It doesn't trust the page that asks. Each request is checked again here against the installed source it is for:
// https, a host the source's manifest declares, sent as that host's rule says (L1.4, L1.5), and never a private,
// loopback or link-local address, by its name or by what the name resolves to on the session (L1.1, L1.2).
import type { Session } from 'electron';
import type { Incoming, Outgoing } from '../../src/sources/gate.ts';
import { httpsAddress, isPrivateHost, type DeclaredHosts } from '../../src/sources/hosts.ts';

/** What a page hands over for a request: the gate's `Outgoing`, but for the signal, which stays with the page. */
export type Asked = Omit<Outgoing, 'signal'>;

/** The options of Electron's `net.request` the sender sets. */
export interface NetOptions {
  method: 'GET' | 'POST';
  url: string;
  credentials: 'include' | 'omit';
  redirect: 'manual';
  referrerPolicy: 'unsafe-url';
  cache: 'default' | 'no-store';
}
// The parts of Electron's ClientRequest and IncomingMessage the sender uses (a test hands its own).
type Listener = (...args: any[]) => void;
export interface NetRequest { setHeader(name: string, value: string): void; write(chunk: string): void; end(): void; abort(): void; on(event: string, listener: Listener): unknown }
export interface NetResponse { statusCode: number; headers: Record<string, string | string[]>; on(event: string, listener: Listener): unknown }

export interface SenderNet {
  request(options: NetOptions): NetRequest;
  /** The addresses a name resolves to, an IPv6 one in brackets. */
  resolve(host: string): Promise<string[]>;
}

/** A request this sender won't send, and why. */
export class Refused extends Error {}

/** Electron's `net` on `session`: its requests made there, and names resolved there. */
export const onSession = (net: { request(options: NetOptions & { session: Session }): NetRequest }, session: Session): SenderNet => ({
  request: (options) => net.request({ ...options, session }),
  resolve: async (host) => (await session.resolveHost(host)).endpoints.map((e) => (e.family === 'ipv6' ? `[${e.address}]` : e.address)),
});

export interface SourceSender {
  /** Sends `asked` for source `source`. Resolves once the answer's head has come; its body is read by `read`. */
  send(source: string, asked: unknown, signal: AbortSignal): Promise<Incoming>;
}

/**
 * The sender over `net`. `hostsOf` answers the declared hosts of an installed source that can run here, or null;
 * `client` is the app's own name and version, sent where a host's rule says `as: 'client'`.
 */
export function sender(o: SenderNet & { client: string; hostsOf(source: string): Promise<DeclaredHosts | null> }): SourceSender {
  return {
    async send(source, asked, signal) {
      const hosts = await o.hostsOf(source);
      if (!hosts) throw new Refused(`"${source}" is no source that runs here`);
      const { url, request } = checked(hosts, asked);
      const addresses = await o.resolve(url.hostname);
      if (!addresses.length || addresses.some(isPrivateHost)) throw new Refused(`${url.hostname} resolves to a private address`);
      signal.throwIfAborted();
      return sent(o, url, request, signal);
    },
  };
}

// The request as handed, held to the rules of its source's host.
function checked(hosts: DeclaredHosts, asked: unknown): { url: URL; request: Asked } {
  const a = (typeof asked === 'object' && asked !== null ? asked : {}) as Partial<Record<keyof Asked, unknown>>;
  const url = httpsAddress(a.url);
  if (!url) throw new Refused('a request is to an https address');
  const rule = hosts.ruleFor(url);
  if (!rule) throw new Refused(`${url.host} is not a host the source declares, or is a private one`);
  if (a.method !== 'GET' && a.method !== 'POST') throw new Refused('a request is a GET or a POST');
  if (a.body !== undefined && (a.method !== 'POST' || typeof a.body !== 'string')) throw new Refused('only a POST has a body, as text');
  const headers = a.headers ?? {};
  if (typeof headers !== 'object' || headers === null || Object.values(headers).some((value) => typeof value !== 'string')) throw new Refused('headers are text');
  if (a.session !== (rule.session === true) || a.as !== (rule.as ?? 'browser') || a.referer !== rule.referer || a.origin !== rule.origin) {
    throw new Refused(`a request to ${url.host} is sent as its rule declares`);
  }
  if (typeof a.cache !== 'boolean') throw new Refused('a request says whether a cache may answer it');
  return { url, request: { ...(a as Asked), headers: headers as Record<string, string> } };
}

function sent(o: SenderNet & { client: string }, url: URL, a: Asked, signal: AbortSignal): Promise<Incoming> {
  const request = o.request({
    method: a.method, url: url.href, credentials: a.session ? 'include' : 'omit', redirect: 'manual',
    referrerPolicy: 'unsafe-url', cache: a.cache ? 'default' : 'no-store',
  });
  for (const [name, value] of Object.entries(a.headers)) request.setHeader(name, value);
  if (a.referer) request.setHeader('referer', a.referer);
  if (a.origin) request.setHeader('origin', a.origin);
  if (a.as === 'client') request.setHeader('user-agent', o.client);
  const stop = () => request.abort();
  signal.addEventListener('abort', stop, { once: true });
  return new Promise<Incoming>((resolve, reject) => {
    // A redirect is answered as it is: its status, its headers (`location` among them), and no body.
    request.on('redirect', (status: number, _method: string, _to: string, headers: Record<string, string[]>) => {
      resolve({ status, url: url.href, headers: lowered(headers), read: async () => new ArrayBuffer(0) });
      signal.removeEventListener('abort', stop);
      request.abort();
    });
    request.on('response', (response: NetResponse) => resolve(incoming(url, response, request, signal)));
    request.on('error', (error: Error) => reject(error));
    request.on('abort', () => reject(new Error('the request was stopped')));
    if (a.body !== undefined) request.write(a.body);
    request.end();
  });
}

function incoming(url: URL, response: NetResponse, request: NetRequest, signal: AbortSignal): Incoming {
  let reading = false;
  return {
    status: response.statusCode, url: url.href, headers: lowered(response.headers),
    read: (most, progress) => new Promise<ArrayBuffer>((resolve, reject) => {
      if (reading) { reject(new Error('an answer is read once')); return; }
      reading = true;
      const chunks: Buffer[] = [];
      let received = 0;
      const fail = (error: Error) => { request.abort(); reject(error); };
      if (signal.aborted) { fail(new Error('the request was stopped')); return; }
      signal.addEventListener('abort', () => fail(new Error('the request was stopped')), { once: true });
      response.on('data', (chunk: Buffer) => {
        received += chunk.length;
        if (received > most) { fail(new RangeError(`the answer is longer than ${most} bytes`)); return; }
        chunks.push(chunk);
        progress?.(received);
      });
      response.on('end', () => { const all = Buffer.concat(chunks); resolve(all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer); });
      for (const from of [response, request]) from.on('error', (error: Error) => fail(error));
      response.on('aborted', () => fail(new Error('the answer was cut short')));
    }),
  };
}

const lowered = (headers: Record<string, string | string[]>): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value)]));
