// source-sender.test.ts — the installed sources' sender (source-library/sender.ts) over a network the test stands
// in for: it sends every field of the gate's request as handed and nothing else, follows no redirect, keeps to
// the length it is asked to, can be stopped, and refuses what the source it is for may not ask, by the name and
// by what the name resolves to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { declaredHosts } from '../../src/sources/hosts.ts';
import type { Manifest } from '../../src/sources/types.ts';
import { Refused, sender, type Asked, type NetOptions } from '../source-library/sender.ts';

const HOSTS: Manifest['hosts'] = [
  'example.org',
  { host: 'api.example.org', as: 'client' },
  { host: 'www.example.org', session: true, referer: 'https://www.example.org/', origin: 'https://www.example.org' },
  '*.cdn.example.net',
  '*.example.local',
];

// A request as the stand-in network takes it: what was set on it, and what became of it.
class Request extends EventEmitter {
  options: NetOptions;
  headers: Record<string, string> = {};
  written = '';
  ended = false;
  aborted = false;
  constructor(options: NetOptions) { super(); this.options = options; }
  setHeader(name: string, value: string) { this.headers[name] = value; }
  write(chunk: string) { this.written += chunk; }
  end() { this.ended = true; }
  abort() { if (!this.aborted) { this.aborted = true; this.emit('abort'); } }
}
// An answer whose body starts coming once someone reads it, as a stream does.
class Response extends EventEmitter {
  statusCode: number;
  headers: Record<string, string | string[]>;
  chunks: Buffer[];
  constructor(status: number, headers: Record<string, string | string[]>, chunks: Buffer[]) { super(); this.statusCode = status; this.headers = headers; this.chunks = chunks; }
  override on(event: string, listener: (...args: any[]) => void) {
    super.on(event, listener);
    if (event === 'data') setImmediate(() => { for (const chunk of this.chunks) this.emit('data', chunk); if (this.chunks.length < 99) this.emit('end'); });
    return this;
  }
}

function over(answer: (request: Request) => void, resolved: string[] = ['192.0.2.10']) {
  const made: Request[] = [], resolving: string[] = [];
  const s = sender({
    client: 'Shiori/9.9.9',
    request: (options) => { const request = new Request(options); made.push(request); setImmediate(() => answer(request)); return request; },
    resolve: async (host) => { resolving.push(host); return resolved; },
    hostsOf: async (id) => (id === 'example' ? declaredHosts(HOSTS) : null),
  });
  return { send: (asked: unknown, signal = new AbortController().signal) => s.send('example', asked, signal), s, made, resolving };
}
const ok = (body = 'hello', headers: Record<string, string | string[]> = { 'Content-Type': 'text/plain', 'X-Two': ['a', 'b'] }) =>
  (request: Request) => request.emit('response', new Response(200, headers, [Buffer.from(body)]));
const asked = (more: Partial<Asked> = {}): Asked => ({ method: 'GET', url: 'https://example.org/list', headers: {}, session: false, as: 'browser', cache: false, ...more });

test('every field of the request is sent as handed, and nothing else', async () => {
  const k = over(ok());
  const incoming = await k.send(asked({ method: 'POST', url: 'https://www.example.org/search?q=1', headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: '{"q":1}', session: true, referer: 'https://www.example.org/', origin: 'https://www.example.org', cache: true }));
  const [request] = k.made;
  assert.deepEqual(request!.options, { method: 'POST', url: 'https://www.example.org/search?q=1', credentials: 'include', redirect: 'manual', referrerPolicy: 'unsafe-url', cache: 'default' });
  assert.deepEqual(request!.headers, { accept: 'application/json', 'content-type': 'application/json', referer: 'https://www.example.org/', origin: 'https://www.example.org' });
  assert.equal(request!.written, '{"q":1}');
  assert.ok(request!.ended);
  assert.deepEqual(k.resolving, ['www.example.org']);
  assert.deepEqual({ status: incoming.status, url: incoming.url, headers: incoming.headers }, { status: 200, url: 'https://www.example.org/search?q=1', headers: { 'content-type': 'text/plain', 'x-two': 'a, b' } });
  assert.equal(new TextDecoder().decode(await incoming.read(100)), 'hello');
});

test('a request with no session carries no cookie and keeps none; one never answered from a cache says so; the app\'s own name where the rule says', async () => {
  const k = over(ok());
  await k.send(asked());
  await k.send(asked({ url: 'https://api.example.org/v1/items', as: 'client' }));
  assert.deepEqual(k.made.map((r) => [r.options.credentials, r.options.cache, r.headers['user-agent'] ?? null]), [['omit', 'no-store', null], ['omit', 'no-store', 'Shiori/9.9.9']]);
});

test('a redirect is answered as it is and never followed', async () => {
  const k = over((request) => request.emit('redirect', 302, 'GET', 'https://elsewhere.example.net/x', { Location: ['https://elsewhere.example.net/x'] }));
  const incoming = await k.send(asked());
  assert.equal(incoming.status, 302);
  assert.equal(incoming.url, 'https://example.org/list');
  assert.equal(incoming.headers.location, 'https://elsewhere.example.net/x');
  assert.equal((await incoming.read(100)).byteLength, 0);
  assert.equal(k.made.length, 1, 'nothing asked of the place it leads to');
  assert.ok(k.made[0]!.aborted, 'the request led on is let go');
});

test('the body is read within the length asked for, its progress told; one longer is stopped', async () => {
  const k = over((request) => request.emit('response', new Response(200, {}, [Buffer.from('12345'), Buffer.from('67890')])));
  const heard: number[] = [];
  assert.equal(new TextDecoder().decode(await (await k.send(asked())).read(10, (n) => heard.push(n))), '1234567890');
  assert.deepEqual(heard, [5, 10]);
  const long = await k.send(asked());
  await assert.rejects(long.read(7), RangeError);
  assert.ok(k.made[1]!.aborted, 'its transfer stopped');
});

test('a request is stopped by its signal: before its answer, and while its body comes', async () => {
  const silent = over(() => {});
  const stop = new AbortController();
  const sending = silent.send(asked(), stop.signal);
  await new Promise((resolve) => setImmediate(resolve));
  stop.abort();
  await assert.rejects(sending, /stopped/);
  assert.ok(silent.made[0]!.aborted);

  const endless = over((request) => request.emit('response', new Response(200, {}, Array.from({ length: 99 }, () => Buffer.from('x')))));
  const stopping = new AbortController();
  const incoming = await endless.send(asked(), stopping.signal);
  const reading = incoming.read(1000);
  stopping.abort();
  await assert.rejects(reading, /stopped/);
  assert.ok(endless.made[0]!.aborted);

  const before = new AbortController();
  before.abort();
  await assert.rejects(over(ok()).send(asked(), before.signal));
});

test('it refuses what the source may not ask, before anything is sent', async () => {
  const k = over(ok());
  const refusals: [string, unknown, RegExp][] = [
    ['not https', asked({ url: 'http://example.org/list' }), /https/],
    ['a name and password in it', asked({ url: 'https://me:pw@example.org/list' }), /https/],
    ['a host outside its patterns', asked({ url: 'https://elsewhere.example.com/' }), /not a host the source declares/],
    ['a port its pattern doesn\'t give', asked({ url: 'https://example.org:8443/' }), /not a host the source declares/],
    ['a private name its pattern fits', asked({ url: 'https://box.example.local/' }), /private/],
    ['a method that isn\'t GET or POST', asked({ method: 'PUT' as 'GET' }), /GET or a POST/],
    ['a GET with a body', asked({ body: 'x' }), /only a POST/],
    ['headers that aren\'t text', asked({ headers: { accept: 1 as unknown as string } }), /headers are text/],
    ['the session where its host\'s rule gives none', asked({ session: true }), /as its rule declares/],
    ['no session where its rule gives one', asked({ url: 'https://www.example.org/', referer: 'https://www.example.org/', origin: 'https://www.example.org' }), /as its rule declares/],
    ['a referer of its own', asked({ referer: 'https://example.org/elsewhere' }), /as its rule declares/],
    ['the app\'s name where its rule says a browser\'s', asked({ as: 'client' }), /as its rule declares/],
    ['nothing said of a cache', { ...asked(), cache: undefined }, /cache/],
    ['nothing at all', null, /https/],
  ];
  for (const [what, request, why] of refusals) await assert.rejects(k.send(request), (e: Error) => e instanceof Refused && why.test(e.message), what);
  await assert.rejects(k.s.send('another', asked(), new AbortController().signal), /no source that runs here/);
  assert.deepEqual(k.made, [], 'nothing was sent');
});

test('it refuses a name that resolves to a private, loopback or link-local address', async () => {
  for (const resolved of [['10.1.2.3'], ['192.0.2.10', '127.0.0.1'], ['[::1]'], ['169.254.1.1'], ['[fe80::1]'], ['[::ffff:192.168.0.1]'], []]) {
    const k = over(ok(), resolved);
    await assert.rejects(k.send(asked()), (e: Error) => e instanceof Refused && /resolves to a private address/.test(e.message), String(resolved));
    assert.deepEqual(k.made, []);
  }
  const k = over(ok(), ['192.0.2.10', '[2001:db8::1]']);
  assert.equal((await k.send(asked())).status, 200);
});
