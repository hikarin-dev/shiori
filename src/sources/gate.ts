// gate.ts — every request of a source passes here (host.md, L1; traffic.md, L2.8, L2.9, L7).
//
// The gate holds its rules whatever the code asks: declared hosts over https, never a private address, only
// the headers a source may set. It attaches what a source never sees (the session, a key), sends what the
// manifest declares for the host (referer, origin, whose name), takes the request's turn at the budget, reads
// a code from the answer, and is the one place a failure is tried again.
import { PRIORITY, type Budget, type Priority } from './budget.ts';
import type { Clock } from './clock.ts';
import { SourceError, asSourceError } from './errors.ts';
import { declaredHosts, fitsAny, httpsAddress, type DeclaredHosts } from './hosts.ts';
import { mayset } from './manifest.ts';
import { readPicture } from './pictures.ts';
import { meaning, readsText, type Meaning } from './signs.ts';
import type { Answer, FetchOptions, HostRule, Json, Manifest, PictureAnswer } from './types.ts';

/** What the gate hands a host's sender (H1). The sender sends this and nothing else, and follows no redirect. */
export interface Outgoing {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
  referer?: string;
  origin?: string;
  /** Whether the site's session goes with it. */
  session: boolean;
  /** Whose name it carries: a browser's, or the app's own name and version. */
  as: 'browser' | 'client';
  /** Whether it may be answered from an HTTP cache: a picture may, text never (L1.6). */
  cache: boolean;
  /** A report (`h.tell`): nothing waits for its answer. */
  tell?: true;
  signal: AbortSignal;
}
export interface Incoming {
  status: number;
  /** The address that answered. */
  url: string;
  /** By name, in lower case. */
  headers: Record<string, string>;
  /** The body, whole. Rejects where it is longer than `most` bytes. `progress` hears how many have come so far. */
  read(most: number, progress?: (received: number) => void): Promise<ArrayBuffer>;
}
export interface Sender { send(request: Outgoing): Promise<Incoming> }

export interface GateHost {
  sender: Sender;
  clock: Clock;
  /** What the person entered for a secret setting of this source (an API key). */
  secret(source: string, setting: string): Promise<string | undefined>;
}

export const CAP = { text: 16 * 2 ** 20, picture: 64 * 2 ** 20 } as const;
export const TIMEOUT = { text: 20_000, picture: 60_000 } as const;
export const TRIES = 3;          // a failure of the network, a timeout and a 5xx
export const BACKOFF = 2000;     // then doubled
export const HOPS = 5;
const MAY_READ = ['content-type', 'content-length', 'content-range', 'last-modified', 'retry-after'];

type Kind = 'text' | 'picture';
/** Hears the part of a picture that has arrived, from 0 to 1. */
export type Progress = (part: number) => void;
interface Raw { incoming: Incoming; url: URL; rule: HostRule; bytes: ArrayBuffer | null; text?: string; means: Meaning; took: number }
const FAILED = Symbol('failed');   // the network failed, or the answer didn't come in time

export class Gate {
  private readonly manifest: Manifest;
  private readonly hosts: DeclaredHosts;
  private readonly budget: Budget;
  private readonly host: GateHost;
  private readonly flying = new Map<string, Promise<Answer | PictureAnswer>>();

  constructor(manifest: Manifest, budget: Budget, host: GateHost) {
    this.manifest = manifest;
    this.hosts = declaredHosts(manifest.hosts);
    this.budget = budget;
    this.host = host;
  }

  /** `h.fetch`: text, JSON or bytes from a declared host, at the source's pace. */
  fetch(address: string, o: FetchOptions = {}, priority: Priority = PRIORITY.asked): Promise<Answer> {
    return this.shared('text', address, o, priority, (raw) => {
      const { incoming, bytes, rule } = raw;
      const range = /\/(\d+)\s*$/.exec(incoming.headers['content-range'] ?? '');
      const answer: Answer = { url: incoming.url, status: incoming.status, headers: this.mayRead(incoming.headers, rule), ...(range ? { total: Number(range[1]) } : {}) };
      if (o.as === 'bytes') answer.bytes = bytes!;
      else {
        const text = raw.text ?? decode(bytes!, incoming.headers);
        if (o.as === 'json') {
          try { answer.json = JSON.parse(text) as Json; } catch { throw new SourceError('changed', 'the answer is not JSON', { status: incoming.status }); }
        } else answer.text = text;
      }
      return answer;
    }) as Promise<Answer>;
  }

  /** `h.picture`, and every picture the library fetches by its plain address: through the picture slots. */
  picture(address: string, o: { see?: number[]; progress?: Progress } = {}, priority: Priority = PRIORITY.asked): Promise<PictureAnswer> {
    return this.shared('picture', address, { ...(o.see ? { see: o.see } : {}) }, priority, (raw) => {
      if (raw.incoming.status < 200 || raw.incoming.status >= 300) throw new SourceError('unavailable', `the picture's address answered ${raw.incoming.status}`, { status: raw.incoming.status });
      return readPicture(raw.bytes!, this.mayRead(raw.incoming.headers, raw.rule), raw.took);
    }, o.progress) as Promise<PictureAnswer>;
  }

  /** `h.tell`: posted and not waited for, outside the pace, its failure ignored, at most one for each picture fetched. */
  tell(address: string, json: Json): void {
    try {
      const { url, rule } = this.declared(address);
      if (!this.budget.mayTell()) return;
      const outgoing: Outgoing = { ...this.outgoing(url, rule, 'POST', { 'content-type': 'application/json' }, JSON.stringify(json), false, new AbortController().signal), tell: true };
      void this.host.sender.send(outgoing).then((incoming) => incoming.read(64 * 1024)).catch(() => {});
    } catch { /* a `tell` never fails its source */ }
  }

  // Identical requests in flight share one answer (L2.9).
  private shared(kind: Kind, address: string, o: FetchOptions, priority: Priority, finish: (raw: Raw) => Answer | PictureAnswer, progress?: Progress): Promise<Answer | PictureAnswer> {
    let key: string;
    try { key = JSON.stringify([kind, address, o.method ?? 'GET', o.json ?? null, o.form ?? null, o.headers ?? null, o.as ?? 'text', o.see ?? null]); } catch { key = ''; }
    const flying = key && this.flying.get(key);
    if (flying) return flying.then((answer) => structuredClone(answer));
    const asked = this.ask(kind, address, o, priority, finish, progress);
    if (key) {
      this.flying.set(key, asked);
      void asked.catch(() => {}).finally(() => this.flying.delete(key));
    }
    return asked;
  }

  private declared(address: string): { url: URL; rule: HostRule } {
    const url = httpsAddress(address);
    const rule = url && this.hosts.ruleFor(url);
    if (!url || !rule) throw new SourceError('changed', `"${url ? url.host : address}" is not an https address on a host the manifest declares`);
    return { url, rule };
  }
  private mayRead(headers: Record<string, string>, rule: HostRule): Record<string, string> {
    return Object.fromEntries([...MAY_READ, ...(rule.sees ?? [])].filter((name) => headers[name] !== undefined).map((name) => [name, headers[name]!]));
  }
  private outgoing(url: URL, rule: HostRule, method: 'GET' | 'POST', headers: Record<string, string>, body: string | undefined, picture: boolean, signal: AbortSignal): Outgoing {
    return {
      method, url: url.href, headers, ...(body !== undefined ? { body } : {}),
      ...(rule.referer ? { referer: rule.referer } : {}), ...(rule.origin ? { origin: rule.origin } : {}),
      session: rule.session === true, as: rule.as ?? 'browser', cache: picture, signal,
    };
  }

  private async ask(kind: Kind, address: string, o: FetchOptions, priority: Priority, finish: (raw: Raw) => Answer | PictureAnswer, progress?: Progress): Promise<Answer | PictureAnswer> {
    const first = this.declared(address);
    const method = o.method ?? 'GET';
    if (method !== 'GET' && method !== 'POST') throw new SourceError('changed', 'a request is a GET or a POST');
    if (o.json !== undefined && o.form !== undefined) throw new SourceError('changed', 'a POST has one body: JSON or a form');
    if (method === 'GET' && (o.json !== undefined || o.form !== undefined)) throw new SourceError('changed', 'a GET has no body');
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(o.headers ?? {})) {
      if (!mayset(name) || typeof value !== 'string') throw new SourceError('changed', `a source may not set the header "${name}"`);
      headers[name.toLowerCase()] = value;
    }
    const body = o.json !== undefined ? JSON.stringify(o.json) : o.form !== undefined ? new URLSearchParams(o.form).toString() : undefined;
    if (o.json !== undefined) headers['content-type'] = 'application/json';
    if (o.form !== undefined) headers['content-type'] = 'application/x-www-form-urlencoded';

    const { clock } = this.host;
    let failures = 0, again = 0;
    for (;;) {
      const release = await this.budget.turn(first.url, { priority, picture: kind === 'picture' });
      let raw: Raw | typeof FAILED;
      try { raw = await this.once(kind, first, method, headers, body, o.see, progress); } finally { release(); }

      if (raw !== FAILED) {
        const { means, incoming } = raw;
        this.budget.answered(first.url, means.is === 'redirect' ? 'unavailable' : means.is, { status: incoming.status, headers: incoming.headers, until: means.until ?? null, took: raw.took });
        if (means.is === 'ok') {
          try { return finish(raw); } catch (thrown) {
            const error = asSourceError(thrown);
            // A picture cut short is a failed transfer, tried again like any other (L4.2).
            if (!(kind === 'picture' && error.code === 'unavailable' && error.status === undefined)) throw error;
          }
        } else if (means.is === 'throttled') {
          throw new SourceError('throttled', 'the site said to slow down', { until: this.budget.held, status: incoming.status });
        } else if (means.is !== 'unavailable' && means.is !== 'redirect') {
          throw new SourceError(means.is, `the site answered ${incoming.status}`, { status: incoming.status });
        } else if (raw.rule.retry?.on.includes(incoming.status) && again < raw.rule.retry.times) {
          again++;
          await clock.wait(raw.rule.retry.wait).done;
          continue;
        } else if (means.is === 'redirect' || incoming.status < 500) {
          throw new SourceError('unavailable', means.is === 'redirect' ? 'the site redirects outside its declared hosts' : `the site answered ${incoming.status}`, { status: incoming.status });
        }
      }

      if (++failures >= TRIES) throw new SourceError('unavailable', 'the site didn\'t answer');
      await clock.wait(BACKOFF * 2 ** (failures - 1)).done;
    }
  }

  // One try: the request, each redirect it is led through, and its body, all within the time a request has.
  private async once(kind: Kind, first: { url: URL; rule: HostRule }, method: 'GET' | 'POST', headers: Record<string, string>, body: string | undefined, see: number[] | undefined, progress?: Progress): Promise<Raw | typeof FAILED> {
    const { clock, sender } = this.host;
    const abort = new AbortController();
    const limit = clock.wait(TIMEOUT[kind]);
    const started = clock.now();
    const work = async (): Promise<Raw | typeof FAILED> => {
      let { url, rule } = first;
      let how = method, sent = body, sentHeaders = headers;
      for (let hop = 0; ; hop++) {
        const target = await this.keyed(url);
        let incoming: Incoming;
        try { incoming = await sender.send(this.outgoing(target.url, rule, how, { ...sentHeaders, ...target.headers }, sent, kind === 'picture', abort.signal)); } catch { return FAILED; }
        const to = incoming.headers.location ? absolute(incoming.headers.location, url) : undefined;
        const seen = { url, status: incoming.status, headers: incoming.headers, ...(to ? { location: to } : {}) };
        const o = { home: this.manifest.home, now: clock.now(), ...(see ? { see } : {}) };
        let means = meaning(this.manifest.signs, seen, o);
        if (means.is === 'redirect') {
          const next = to ? httpsAddress(to) : null;
          const nextRule = next && this.hosts.ruleFor(next);
          if (!next || !nextRule || hop >= HOPS) return { incoming, url, rule, bytes: null, means, took: clock.now() - started };
          if (incoming.status !== 307 && incoming.status !== 308) { how = 'GET'; sent = undefined; sentHeaders = Object.fromEntries(Object.entries(headers).filter(([name]) => name !== 'content-type')); }
          url = next; rule = nextRule;
          continue;
        }
        // The body is read where it is wanted (an answer to hand on) or where a sign reads it.
        const wanted = means.is === 'ok' || readsText(this.manifest.signs);
        let bytes: ArrayBuffer | null = null, text: string | undefined;
        if (wanted) {
          // How much of it has come, for whoever shows a download's progress: only where the answer says its length.
          const length = Number(incoming.headers['content-length']);
          const heard = progress && length > 0 && means.is === 'ok' ? (received: number) => progress(Math.min(1, received / length)) : undefined;
          try { bytes = await incoming.read(CAP[kind], heard); } catch (thrown) {
            if (thrown instanceof RangeError) throw new SourceError('changed', `the answer is over ${CAP[kind] / 2 ** 20} MB`, { status: incoming.status });
            return FAILED;
          }
          if (readsText(this.manifest.signs) && (kind === 'text' || textual(incoming.headers))) {
            text = decode(bytes, incoming.headers);
            means = meaning(this.manifest.signs, { ...seen, text, length: bytes.byteLength }, o);
          }
        }
        return { incoming, url, rule, bytes, ...(text !== undefined ? { text } : {}), means, took: clock.now() - started };
      }
    };
    const working = work();
    working.catch(() => {});   // one that fails after its time is up has no one waiting
    try {
      return await Promise.race([working, limit.done.then((): typeof FAILED => { abort.abort(); return FAILED; })]);
    } finally { limit.cancel(); }
  }

  // A key the person entered, attached where the manifest says. The source never sees it (L1.4).
  private async keyed(url: URL): Promise<{ url: URL; headers: Record<string, string> }> {
    const key = this.manifest.auth?.key;
    const secret = key && fitsAny(key.on, url) ? await this.host.secret(this.manifest.id, key.setting) : undefined;
    if (!key || !secret) return { url, headers: {} };
    const value = (key.format ?? '{key}').replace('{key}', secret);
    if (key.header) return { url, headers: { [key.header]: value } };
    const withKey = new URL(url.href);
    withKey.searchParams.set(key.param!, value);
    return { url: withKey, headers: {} };
  }
}

const absolute = (location: string, from: URL): string | undefined => { try { return new URL(location, from).href; } catch { return undefined; } };
const textual = (headers: Record<string, string>) => /^(?:text\/|application\/(?:json|xml|[a-z.+-]*\+json))/i.test(headers['content-type'] ?? '');
function decode(bytes: ArrayBuffer, headers: Record<string, string>): string {
  const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(headers['content-type'] ?? '')?.[1];
  try { return new TextDecoder(charset ?? 'utf-8').decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}
