// gate.ts — every request of a source passes here (host.md, L1; traffic.md, L2.8, L2.9, L7).
//
// The gate holds its rules whatever the code asks: declared hosts over https, never a private address, only
// the headers a source may set. It attaches what a source never sees (the session, a key, a token a site page
// earned), sends what the manifest declares for the host (referer, origin, whose name), takes the request's turn
// at the budget, reads a code from the answer, and is the one place a failure is tried again. An exchange with a
// site page takes its turn here too.
import { PRIORITY, scopesFit, type Budget, type Priority } from './budget.ts';
import type { Clock } from './clock.ts';
import { SourceError, asSourceError } from './errors.ts';
import { declaredHosts, fitsAny, httpsAddress, isPrivateHost, type DeclaredHosts } from './hosts.ts';
import { mayset } from './manifest.ts';
import { readPicture } from './pictures.ts';
import { meaning, readsText, signed, type Meaning, type Seen } from './signs.ts';
import type { Answer, FetchOptions, HostRule, Json, Manifest, PictureAnswer, SitePage, Token } from './types.ts';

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
  /** One exchange with a site page the manifest declares (H3): plain values in and out. Its turn is taken here. */
  page(source: string, name: string, route: string, value: Json | undefined): Promise<Json>;
  /**
   * Opens the site page `name` that earns a pass, on the sources' session, and resolves once it has loaded clear of the
   * site's check, its cookies then the session's. Rejects with `check` where it doesn't clear by itself. Its turn is taken here.
   */
  pass(source: string, name: string): Promise<void>;
}

export const CAP = { text: 16 * 2 ** 20, picture: 64 * 2 ** 20, file: 300 * 2 ** 20 } as const;
export const TIMEOUT = { text: 20_000, picture: 60_000, file: 20 * 60_000 } as const;
export const TRIES = 3;          // a failure of the network, a timeout and a 5xx
export const BACKOFF = 2000;     // then doubled
export const HOPS = 5;
const MAY_READ = ['content-type', 'content-length', 'content-range', 'last-modified', 'retry-after'];

type Kind = 'text' | 'picture' | 'file';
/** Hears the part of a picture or a file that has arrived, from 0 to 1. */
export type Progress = (part: number) => void;
type Earner = SitePage & { earns: Token };
interface Raw {
  incoming: Incoming; url: URL; rule: HostRule; bytes: ArrayBuffer | null; text?: string; means: Meaning; took: number;
  /** The site refused the token a page earned for this host (or the lack of one): which page, and the token sent. */
  refused?: { page: Earner; token: string | undefined };
  /** Why a redirect wasn't followed. */
  led?: string;
}
const FAILED = Symbol('failed');   // the network failed, or the answer didn't come in time

export class Gate {
  private readonly manifest: Manifest;
  private readonly hosts: DeclaredHosts;
  private readonly budget: Budget;
  private readonly host: GateHost;
  private readonly flying = new Map<string, Promise<Answer | PictureAnswer>>();
  /** The token each page that earns one has earned, by the page's name, while it holds (L1.8). */
  private readonly tokens = new Map<string, { earning: Promise<string>; token?: string }>();
  /** The page that earns a pass of the site's check, if the manifest declares one (L1.9). */
  private readonly passer: SitePage | undefined;
  /** A pass being earned, and when the last one was. */
  private passing: Promise<void> | null = null;
  private passed = -Infinity;
  /** Each page that earns a token, with the requests it goes on (`earns.on`). */
  private readonly earners: { page: Earner; fits: (url: URL, method: 'GET' | 'POST') => boolean }[];

  constructor(manifest: Manifest, budget: Budget, host: GateHost) {
    this.manifest = manifest;
    this.hosts = declaredHosts(manifest.hosts);
    this.budget = budget;
    this.host = host;
    this.passer = manifest.pages?.find((page) => page.earns === 'session');
    this.earners = (manifest.pages ?? []).filter((p): p is Earner => typeof p.earns === 'object').map((page) => ({ page, fits: scopesFit(page.earns.on) }));
  }

  /** `h.fetch`: text, JSON or bytes from a declared host, at the source's pace. */
  fetch(address: string, o: FetchOptions = {}, priority: Priority = PRIORITY.asked): Promise<Answer> {
    return this.shared('text', address, o, priority, (raw) => {
      const { incoming, bytes, rule } = raw;
      const range = /\/(\d+)\s*$/.exec(incoming.headers['content-range'] ?? '');
      // (The address as the source may know it: without a key or a token the gate put in it.)
      const answer: Answer = { url: raw.url.href, status: incoming.status, headers: this.mayRead(incoming.headers, rule), ...(range ? { total: Number(range[1]) } : {}) };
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

  /** The file at an address `archive` answered, whole, through the picture slots. Aborted, it fails at once. */
  async file(address: string, o: { progress?: Progress; signal?: AbortSignal } = {}, priority: Priority = PRIORITY.asked): Promise<ArrayBuffer> {
    return (await this.ask('file', address, {}, priority, (raw): Answer => ({ url: raw.url.href, status: raw.incoming.status, headers: {}, bytes: raw.bytes! }), o.progress, o.signal) as Answer).bytes!;
  }

  /**
   * `h.page`: one exchange with a site page the manifest declares, by one of the routes it lists. It takes its turn
   * like any request before the page sends anything (L2.12). The route a page earns a token by is the gate's alone.
   */
  page(name: string, route: string, value?: Json, priority: Priority = PRIORITY.asked): Promise<Json> {
    const page = this.manifest.pages?.find((p) => p.name === name);
    if (!page?.routes?.includes(route)) return Promise.reject(new SourceError('changed', `the manifest declares no route "${route}" of a page "${name}"`));
    if (typeof page.earns === 'object' && page.earns.from === route) return Promise.reject(new SourceError('changed', `"${route}" earns the gate a token, and no source asks it`));
    return this.exchange(page, route, value, priority);
  }
  private async exchange(page: SitePage, route: string, value: Json | undefined, priority: Priority): Promise<Json> {
    const url = new URL(page.url);
    const { clock } = this.host;
    const release = await this.budget.turn(url, { priority, picture: false });
    const started = clock.now();
    let answer: Json;
    try {
      answer = await this.host.page(this.manifest.id, page.name, route, value);
      // (Held to a text answer's size.)
      if (JSON.stringify(answer).length > CAP.text) throw new SourceError('changed', `the page's answer is over ${CAP.text / 2 ** 20} MB`);
    } catch (thrown) {
      const error = asSourceError(thrown);
      this.budget.answered(url, error.code, {
        took: clock.now() - started, ...(error.status !== undefined ? { status: error.status } : {}), ...(error.until !== undefined ? { until: error.until } : {}),
      });
      throw error;
    } finally { release(); }
    // The site's own answer, as the page's client got it, is read by the declared signs alone: the source reads the rest.
    const site = siteAnswer(answer) ? answer : null;
    const means = site && signed(this.manifest.signs, seenOf(url, site), { home: this.manifest.home, now: clock.now() });
    if (!site || !means) {
      this.budget.answered(url, 'ok', { took: clock.now() - started });
      return answer;
    }
    this.budget.answered(url, means.is, { status: site.status, until: means.until ?? null, took: clock.now() - started });
    throw new SourceError(means.is, `the site answered ${site.status}`, { status: site.status, ...(means.is === 'throttled' ? { until: this.budget.held } : {}), ...(means.page ? { page: means.page } : {}) });
  }

  // ── A pass a site page earns (L1.9) ──

  // The site's check passed on the page that earns it, once for every request that met it: one asked before the last
  // pass came (`asked`) is only tried again. Opening the page takes a turn, as an exchange does.
  private clear(page: SitePage, asked: number, priority: Priority): Promise<void> {
    if (this.passed >= asked) return Promise.resolve();
    this.passing ??= (async () => {
      const release = await this.budget.turn(new URL(page.url), { priority, picture: false });
      try { await this.host.pass(this.manifest.id, page.name); this.passed = this.host.clock.now(); } finally { release(); }
    })().finally(() => { this.passing = null; });
    return this.passing;
  }

  // ── Tokens a site page earns (L1.8) ──

  /** The page that earns a token for a request to `url` by `method`, if one does: its host, path and method fit `earns.on`. */
  private earner(url: URL, method: 'GET' | 'POST'): Earner | undefined {
    return this.earners.find((one) => one.fits(url, method))?.page;
  }
  /** The token `page` earned: asked of it once, and kept while it holds. Requests waiting for one share the asking. */
  private earned(page: Earner, priority: Priority): Promise<string> {
    const held = this.tokens.get(page.name);
    if (held) return held.earning;
    const entry: { earning: Promise<string>; token?: string } = {
      earning: this.exchange(page, page.earns.from, undefined, priority).then((token) => {
        if (typeof token !== 'string' || !token) throw new SourceError('changed', `the page "${page.name}" earned no token`);
        entry.token = token;
        return token;
      }),
    };
    this.tokens.set(page.name, entry);
    // One that wasn't earned is asked for again by the next request.
    entry.earning.catch(() => { if (this.tokens.get(page.name) === entry) this.tokens.delete(page.name); });
    return entry.earning;
  }
  /** A token the site refused is dropped, unless another request has earned a fresh one since. */
  private drop(page: Earner, token: string | undefined) {
    const held = this.tokens.get(page.name);
    if (held?.token !== undefined && held.token === token) this.tokens.delete(page.name);
  }
  /** The site's session changed (signed in or out): every token earned is dropped, and no request asked from now on
   * shares an answer one asked before is still waiting for. */
  forget(): void {
    this.tokens.clear();
    this.flying.clear();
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
      void asked.catch(() => {}).finally(() => { if (this.flying.get(key) === asked) this.flying.delete(key); });
    }
    return asked;
  }

  private declared(address: string): { url: URL; rule: HostRule } {
    const url = httpsAddress(address);
    const rule = url && this.hosts.ruleFor(url);
    if (!url) throw new SourceError('changed', `"${address}" is not an https address`);
    if (!rule) throw new SourceError('changed', isPrivateHost(url.hostname) ? `${url.host} is a private address, which no source may ask` : `${url.host} is a host the manifest doesn't declare`);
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

  private async ask(kind: Kind, address: string, o: FetchOptions, priority: Priority, finish: (raw: Raw) => Answer | PictureAnswer, progress?: Progress, signal?: AbortSignal): Promise<Answer | PictureAnswer> {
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
    let failures = 0, again = 0, refusals = 0, cleared = false;
    for (;;) {
      // A token the request needs is earned before its own turn: earning takes a turn of its own.
      const earner = this.earner(first.url, method);
      if (earner) await this.earned(earner, priority);
      const release = await this.budget.turn(first.url, { priority, picture: kind !== 'text', method });
      const asked = clock.now();
      let raw: Raw | typeof FAILED;
      try { raw = await this.once(kind, first, method, headers, body, o.see, progress, signal); } finally { release(); }

      // A refused token is dropped and earned once more, for one more try. Refused again, the site wants a check.
      if (raw !== FAILED && raw.refused) {
        this.budget.answered(first.url, 'check', { method, status: raw.incoming.status, took: raw.took });
        this.drop(raw.refused.page, raw.refused.token);
        if (++refusals > 1) throw new SourceError('check', `the site refused the token its page "${raw.refused.page.name}" earned, earned once more`, { status: raw.incoming.status });
        continue;
      }
      if (raw !== FAILED) {
        const { means, incoming } = raw;
        this.budget.answered(first.url, means.is === 'redirect' ? 'unavailable' : means.is, { method, status: incoming.status, headers: incoming.headers, until: means.until ?? null, took: raw.took });
        if (means.is === 'ok') {
          try { return finish(raw); } catch (thrown) {
            const error = asSourceError(thrown);
            // A picture cut short is a failed transfer, tried again like any other (L4.2).
            if (!(kind === 'picture' && error.code === 'unavailable' && error.status === undefined)) throw error;
          }
        } else if (means.is === 'check' && !means.page && this.passer && !cleared) {
          // The site's check, which its own page passes (one whose sign names a page is a person's to pass): once, for
          // one more try.
          cleared = true;
          await this.clear(this.passer, asked, priority);
          continue;
        } else if (means.is === 'throttled') {
          throw new SourceError('throttled', 'the site said to slow down', { until: this.budget.held, status: incoming.status });
        } else if (means.is !== 'unavailable' && means.is !== 'redirect') {
          throw new SourceError(means.is, `the site answered ${incoming.status}`, { status: incoming.status, ...(means.page ? { page: means.page } : means.is === 'check' && this.passer ? { page: this.passer.url } : {}) });
        } else if (raw.rule.retry?.on.includes(incoming.status) && again < raw.rule.retry.times) {
          again++;
          await clock.wait(raw.rule.retry.wait).done;
          continue;
        } else if (means.is === 'redirect' || incoming.status < 500) {
          throw new SourceError('unavailable', raw.led ?? `the site answered ${incoming.status}`, { status: incoming.status });
        }
      }

      if (++failures >= TRIES) throw new SourceError('unavailable', 'the site didn\'t answer');
      await clock.wait(BACKOFF * 2 ** (failures - 1)).done;
    }
  }

  // One try: the request, each redirect it is led through, and its body, all within the time a request has.
  private async once(kind: Kind, first: { url: URL; rule: HostRule }, method: 'GET' | 'POST', headers: Record<string, string>, body: string | undefined, see: number[] | undefined, progress?: Progress, signal?: AbortSignal): Promise<Raw | typeof FAILED> {
    const { clock, sender } = this.host;
    const abort = new AbortController();
    const limit = clock.wait(TIMEOUT[kind]);
    const started = clock.now();
    const work = async (): Promise<Raw | typeof FAILED> => {
      let { url, rule } = first;
      let how = method, sent = body, sentHeaders = headers;
      for (let hop = 0; ; hop++) {
        const target = await this.attached(url, how);
        let incoming: Incoming;
        try { incoming = await sender.send(this.outgoing(target.url, rule, how, { ...sentHeaders, ...target.headers }, sent, kind === 'picture', abort.signal)); } catch { return FAILED; }
        const earner = this.earner(url, how);
        if (earner?.earns.refused.includes(incoming.status)) {
          return { incoming, url, rule, bytes: null, means: { is: 'check' }, took: clock.now() - started, refused: { page: earner, token: target.token } };
        }
        const to = incoming.headers.location ? absolute(incoming.headers.location, url) : undefined;
        const seen = { url, status: incoming.status, headers: incoming.headers, ...(to ? { location: to } : {}) };
        const o = { home: this.manifest.home, now: clock.now(), ...(see ? { see } : {}) };
        let means = meaning(this.manifest.signs, seen, o);
        if (means.is === 'redirect') {
          const next = to ? httpsAddress(to) : null;
          const nextRule = next && this.hosts.ruleFor(next);
          if (!next || !nextRule || hop >= HOPS) return { incoming, url, rule, bytes: null, means, took: clock.now() - started, led: nextRule ? `the site redirects more than ${HOPS} times` : 'the site redirects outside its declared hosts' };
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
    let stopped = () => {};
    const stop = new Promise<never>((_resolve, reject) => { stopped = () => { abort.abort(); reject(new SourceError('unavailable', 'it was stopped')); }; });
    stop.catch(() => {});
    if (signal?.aborted) stopped(); else signal?.addEventListener('abort', stopped, { once: true });
    try {
      return await Promise.race([working, stop, limit.done.then((): typeof FAILED => { abort.abort(); return FAILED; })]);
    } finally { limit.cancel(); signal?.removeEventListener('abort', stopped); }
  }

  // A key the person entered and a token a site page earned (the one held when the request goes: a step of a
  // redirect is sent with none until one is earned), each attached where the manifest says. The source never sees
  // either (L1.4, L1.8).
  private async attached(url: URL, method: 'GET' | 'POST'): Promise<{ url: URL; headers: Record<string, string>; token?: string }> {
    const out = new URL(url.href);
    const headers: Record<string, string> = {};
    const put = (where: { header?: string; param?: string }, value: string) => {
      if (where.header) headers[where.header] = value;
      else out.searchParams.set(where.param!, value);
    };
    const key = this.manifest.auth?.key;
    const secret = key && fitsAny(key.on, url) ? await this.host.secret(this.manifest.id, key.setting) : undefined;
    if (key && secret) put(key, (key.format ?? '{key}').replace('{key}', secret));
    const earner = this.earner(url, method);
    const token = earner && this.tokens.get(earner.name)?.token;
    if (earner && token) put(earner.earns, token);
    return { url: out.href === url.href ? url : out, headers, ...(token ? { token } : {}) };
  }
}

/** A page's answer that is the site's own (requests.md, Site pages): its status, its type and its body, as the page's client got them. */
interface SiteAnswer { status: number; type?: Json; data?: Json }
const siteAnswer = (answer: Json): answer is Json & SiteAnswer => typeof answer === 'object' && answer !== null && !Array.isArray(answer)
  && Number.isInteger(answer.status) && (answer.status as number) >= 100 && (answer.status as number) < 600;
/** …as the signs read an answer: on the page's address, `type` its content type, `data` its text. */
function seenOf(url: URL, { status, type, data }: SiteAnswer): Seen {
  const text = data === undefined || data === null ? '' : typeof data === 'string' ? data : JSON.stringify(data);
  return { url, status, headers: typeof type === 'string' ? { 'content-type': type } : {}, text, length: text.length };
}
const absolute = (location: string, from: URL): string | undefined => { try { return new URL(location, from).href; } catch { return undefined; } };
const textual = (headers: Record<string, string>) => /^(?:text\/|application\/(?:json|xml|[a-z.+-]*\+json))/i.test(headers['content-type'] ?? '');
function decode(bytes: ArrayBuffer, headers: Record<string, string>): string {
  const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(headers['content-type'] ?? '')?.[1];
  try { return new TextDecoder(charset ?? 'utf-8').decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}
