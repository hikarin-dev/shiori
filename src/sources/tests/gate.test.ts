import test from 'node:test';
import assert from 'node:assert/strict';
import { PRIORITY } from '../budget.ts';
import { SourceError } from '../errors.ts';
import { gateOver, jpeg, png, type Reply } from './kit.ts';

const code = async (work: Promise<unknown>) => { try { await work; return 'none'; } catch (e) { return (e as SourceError).code; } };
const ok = (body = 'fine'): Reply => ({ body });

test('L1.1 a request goes to a declared host over https, or not at all', async () => {
  const k = gateOver(() => ok());
  for (const address of ['https://elsewhere.example/a', 'http://example.org/a', 'ftp://example.org/a', 'example.org/a', 'https://cdn.example.net/a', 'https://example.org:8443/a']) {
    assert.equal(await code(k.gate.fetch(address)), 'changed', address);
  }
  assert.equal(k.sent.length, 0, 'nothing was sent');
  await assert.rejects(k.gate.fetch('https://elsewhere.example/a'), { message: 'elsewhere.example is a host the manifest doesn\'t declare' }, 'the error says what happened');
  await assert.rejects(k.gate.fetch('http://example.org/a'), { message: '"http://example.org/a" is not an https address' });
  assert.equal((await k.gate.fetch('https://a.b.cdn.example.net/x')).text, 'fine');
});

test('L1.1 a redirect is followed only to another declared host, each step checked', async () => {
  const k = gateOver((r) => (r.url.endsWith('/a') ? { status: 302, headers: { location: 'https://api.example.org/b' } }
    : r.url.endsWith('/b') ? { status: 301, headers: { location: '/c' } }
      : r.url.endsWith('/out') ? { status: 302, headers: { location: 'https://elsewhere.example/' } }
        : r.url.endsWith('/round') ? { status: 302, headers: { location: '/round' } } : ok('landed')));
  const answer = await k.gate.fetch('https://example.org/a');
  assert.equal(answer.text, 'landed');
  assert.equal(answer.url, 'https://api.example.org/c');
  assert.deepEqual(k.sent.map((s) => [s.url, s.as]), [['https://example.org/a', 'browser'], ['https://api.example.org/b', 'client'], ['https://api.example.org/c', 'client']],
    'each step carries what its own host\'s rule declares');
  await assert.rejects(k.gate.fetch('https://example.org/out'), { code: 'unavailable', message: 'the site redirects outside its declared hosts' });
  await assert.rejects(k.gate.fetch('https://example.org/round'), { code: 'unavailable', message: 'the site redirects more than 5 times' });
  assert.ok(!k.sent.some((s) => s.url.includes('elsewhere')));
});

test('L1.2 never a private or loopback address, though a pattern were to name one', async () => {
  const k = gateOver(() => ok(), { hosts: ['example.org', 'printer.localhost'] });
  assert.equal(await code(k.gate.fetch('https://printer.localhost/')), 'changed');
  assert.equal(await code(k.gate.fetch('https://127.0.0.1/')), 'changed');
  await assert.rejects(k.gate.fetch('https://printer.localhost/'), { message: 'printer.localhost is a private address, which no source may ask' });
  assert.equal(k.sent.length, 0);
});

test('L1.3 only the headers a source may set are taken from it', async () => {
  const k = gateOver(() => ok());
  await k.gate.fetch('https://example.org/a', { headers: { accept: 'application/json', 'x-requested-with': 'XMLHttpRequest', range: 'bytes=0-9' } });
  assert.deepEqual(k.sent[0]!.headers, { accept: 'application/json', 'x-requested-with': 'XMLHttpRequest', range: 'bytes=0-9' });
  for (const name of ['cookie', 'authorization', 'referer', 'origin', 'user-agent', 'Cookie']) {
    assert.equal(await code(k.gate.fetch('https://example.org/a', { headers: { [name]: 'x' } as never })), 'changed', name);
  }
  assert.equal(k.sent.length, 1);
});

test('L1.4 L1.5 the session, the key, referer, origin and the name are attached by the gate, as the manifest declares', async () => {
  const k = gateOver(() => ok(), {
    hosts: ['example.org', { host: 'api.example.org', as: 'client', session: true, referer: 'https://example.org/', origin: 'https://example.org' }, 'img.example.org'],
    auth: { kind: 'key', unlocks: ['limits'], key: { setting: 'key', header: 'x-api-key', format: 'Key {key}', on: ['api.example.org'] } },
    settings: [{ id: 'key', name: 'API key', kind: 'secret' }],
  }, { secret: 's3cret' });
  await k.gate.fetch('https://api.example.org/me');
  await k.gate.fetch('https://example.org/page');
  const [api, page] = k.sent;
  assert.deepEqual([api!.session, api!.as, api!.referer, api!.origin, api!.headers], [true, 'client', 'https://example.org/', 'https://example.org', { 'x-api-key': 'Key s3cret' }]);
  assert.deepEqual([page!.session, page!.as, page!.referer, page!.origin, page!.headers], [false, 'browser', undefined, undefined, {}], 'a host with no rule carries none of it');
  const byParam = gateOver(() => ok(), {
    auth: { kind: 'key', unlocks: ['limits'], key: { setting: 'key', param: 'api_key', on: ['api.example.org'] } },
    settings: [{ id: 'key', name: 'API key', kind: 'secret' }],
  }, { secret: 'k' });
  await byParam.gate.fetch('https://api.example.org/list?page=2');
  assert.equal(byParam.sent[0]!.url, 'https://api.example.org/list?page=2&api_key=k');
});

test('L2.3 a request takes its turn in the bucket its method and path fit', async () => {
  const basis = { from: 'published', url: 'https://example.org/limits' } as const;
  const k = gateOver(() => ok('{}'), {
    pace: { interval: 0, concurrency: 2, basis },
    buckets: [
      { match: 'api.example.org/g/', method: 'POST', path: '/g/{id}/download', perMinute: 2, basis },
      { match: 'api.example.org/g/', perMinute: 20, basis },
    ],
  });
  await Promise.all([
    k.gate.fetch('https://api.example.org/g/1/download', { method: 'POST' }), k.gate.fetch('https://api.example.org/g/1'),
    k.gate.fetch('https://api.example.org/g/2/download', { method: 'POST' }), k.gate.fetch('https://api.example.org/g/2'),
  ]);
  const at = (method: string) => k.sent.filter((s) => s.method === method).map((s) => s.at - k.sent[0]!.at);
  // (A published limit is kept with a fifth to spare: 2 a minute as one in 37.5 seconds, 20 as one in 3.75.)
  assert.deepEqual([at('POST'), at('GET')], [[0, 37_500], [0, 3750]]);
});

test('L1.6 text is never answered from an HTTP cache; a picture may be', async () => {
  const k = gateOver((r) => (r.url.endsWith('.png') ? { body: png() } : ok()));
  await k.gate.fetch('https://example.org/a');
  await k.gate.picture('https://example.org/a.png');
  assert.deepEqual(k.sent.map((s) => s.cache), [false, true]);
});

test('L1.7 sizes are capped', async () => {
  const k = gateOver(() => ({ body: new Uint8Array(16 * 2 ** 20 + 1) }));
  assert.equal(await code(k.gate.fetch('https://example.org/huge')), 'changed');
});

test('what a request may be: a GET, or a POST with no body, JSON or a form', async () => {
  const k = gateOver(() => ok('{"a":1}'));
  await k.gate.fetch('https://example.org/a', { method: 'POST', json: { q: 'x' }, as: 'json' });
  await k.gate.fetch('https://example.org/b', { method: 'POST', form: { q: 'a b', n: '1' } });
  await k.gate.fetch('https://example.org/c', { method: 'POST' });
  assert.deepEqual(k.sent.map((s) => [s.method, s.body, s.headers['content-type']]), [
    ['POST', '{"q":"x"}', 'application/json'], ['POST', 'q=a+b&n=1', 'application/x-www-form-urlencoded'], ['POST', undefined, undefined]]);
  assert.equal(await code(k.gate.fetch('https://example.org/d', { json: {} })), 'changed', 'a GET has no body');
  assert.equal(await code(k.gate.fetch('https://example.org/d', { method: 'POST', json: {}, form: {} })), 'changed');
  assert.equal(await code(k.gate.fetch('https://example.org/d', { method: 'PUT' as never })), 'changed');
});

test('an answer: text, JSON or bytes, the few headers a source may read, and a ranged read\'s whole length', async () => {
  const k = gateOver(() => ({ status: 206, body: '{"n":1}', headers: { 'content-type': 'application/json', 'content-range': 'bytes 0-6/4096', 'set-cookie': 'a=b', 'x-pages': '12', server: 'x' } }),
    { hosts: [{ host: 'example.org', sees: ['x-pages'] }] });
  const answer = await k.gate.fetch('https://example.org/a', { as: 'json', headers: { range: 'bytes=0-6' } });
  assert.deepEqual(answer, { url: 'https://example.org/a', status: 206, headers: { 'content-type': 'application/json', 'content-range': 'bytes 0-6/4096', 'x-pages': '12' }, total: 4096, json: { n: 1 } });
  assert.equal(new TextDecoder().decode((await k.gate.fetch('https://example.org/b', { as: 'bytes' })).bytes), '{"n":1}');
  const broken = gateOver(() => ok('<html>'));
  assert.equal(await code(broken.gate.fetch('https://example.org/a', { as: 'json' })), 'changed', 'markup where JSON was asked for');
});

test('L7.1 L7.2 every failure carries one code, read from the answer', async () => {
  const cases: [Reply, string][] = [[{ status: 404 }, 'not-found'], [{ status: 410 }, 'not-found'], [{ status: 401 }, 'sign-in'], [{ status: 403 }, 'unavailable'], [{ status: 429 }, 'throttled']];
  for (const [reply, expected] of cases) {
    const k = gateOver(() => reply);
    assert.equal(await code(k.gate.fetch('https://example.org/a')), expected, String(reply.status));
    assert.equal(k.sent.length, 1, `${reply.status} is not tried again`);
  }
  const seen = gateOver(() => ({ status: 403, body: 'stale' }));
  assert.equal((await seen.gate.fetch('https://example.org/a', { see: [403] })).status, 403, 'a status the source wants to see for itself');
});

test('S4.7 a sign the manifest declares is read first: a ban, a check, a redirect that is a signal', async () => {
  const k = gateOver((r): Reply => (r.url.endsWith('/ban') ? { status: 403, body: 'Your IP has been banned' }
    : r.url.endsWith('/check') ? { status: 403, headers: { 'cf-mitigated': 'challenge' }, body: 'Just a moment' }
      : { status: 302, headers: { location: 'https://example.org/login?next=x' } }), {
    signs: [{ is: 'banned', status: 403, text: 'has been banned' }, { is: 'check', header: 'cf-mitigated', value: 'challenge' }, { is: 'sign-in', redirect: '{home}/login' }],
  });
  assert.equal(await code(k.gate.fetch('https://example.org/check')), 'check');
  assert.equal(await code(k.gate.fetch('https://example.org/private')), 'sign-in');
  assert.equal(k.sent.length, 2, 'the redirect was never followed');
  assert.equal(await code(k.gate.fetch('https://example.org/ban')), 'banned');
  assert.equal(await code(k.gate.fetch('https://example.org/after')), 'banned', 'L2.7: nothing more is asked');
  assert.equal(k.sent.length, 3);
});

test('S4.7 a check fails with the page a person passes it on: the address of the answer that met it, where the sign says {url}', async () => {
  const k = gateOver((r): Reply => (r.url.endsWith('/g/1/') ? { status: 302, headers: { location: 'https://example.org/g/1/ab/' } } : { status: 200, body: 'Continue to the gallery' }), {
    signs: [{ is: 'check', text: 'Continue to the gallery', page: '{url}' }],
  });
  const error = await k.gate.fetch('https://example.org/g/1/').then(() => null, (e: SourceError) => e);
  assert.ok(error);
  assert.equal(error.code, 'check');
  assert.equal(error.page, 'https://example.org/g/1/ab/');
});

test('L2.6 a throttled answer fails its call, holds the source and is written to the log', async () => {
  const k = gateOver((_r, n) => (n === 1 ? { status: 429, headers: { 'retry-after': '40' } } : ok()));
  const started = k.clock.now();
  const error = await k.gate.fetch('https://example.org/a').catch((e) => e as SourceError);
  assert.ok(error instanceof SourceError && error.code === 'throttled' && error.until === started + 40_000);
  await k.gate.fetch('https://example.org/b');
  assert.equal(k.sent[1]!.at, started + 40_000);
  assert.deepEqual(k.log.map((e) => [e.sign, e.status]), [['throttled', 429]]);
});

test('L2.8 a failure of the network, a timeout and a 5xx are tried three times, 2 seconds apart and then doubled', async () => {
  for (const failing of [{ fail: true }, { status: 502 }, { never: true }] as Reply[]) {
    const k = gateOver((_r, n) => (n < 3 ? failing : ok('third time')), { pace: { interval: 0, basis: { from: 'measured', date: '2026-12-10' } } });
    const from = k.clock.now();
    assert.equal((await k.gate.fetch('https://example.org/a')).text, 'third time');
    const waited = failing.never ? 20_000 : 0;   // a request has 20 seconds
    assert.deepEqual(k.sent.map((s) => s.at - from), [0, waited + 2000, waited * 2 + 6000], JSON.stringify(failing));
    const never = gateOver(() => failing, { pace: { interval: 0, basis: { from: 'measured', date: '2026-12-10' } } });
    assert.equal(await code(never.gate.fetch('https://example.org/a')), 'unavailable');
    assert.equal(never.sent.length, 3, 'and no more');
  }
});

test('L2.8 a host\'s retry rule adds its statuses, after its own wait', async () => {
  const k = gateOver((_r, n) => (n === 1 ? { status: 400 } : ok('second')), {
    hosts: [{ host: 'example.org', retry: { on: [400], wait: 2500, times: 1 } }], pace: { interval: 0, basis: { from: 'measured', date: '2026-12-10' } },
  });
  const from = k.clock.now();
  assert.equal((await k.gate.fetch('https://example.org/a')).text, 'second');
  assert.deepEqual(k.sent.map((s) => s.at - from), [0, 2500]);
  const twice = gateOver(() => ({ status: 400 }), { hosts: [{ host: 'example.org', retry: { on: [400], wait: 100, times: 1 } }] });
  assert.equal(await code(twice.gate.fetch('https://example.org/a')), 'unavailable');
  assert.equal(twice.sent.length, 2);
});

test('L2.9 identical requests in flight share one answer', async () => {
  const k = gateOver(() => ({ body: 'once', took: 50 }));
  const [a, b, c] = await Promise.all([k.gate.fetch('https://example.org/a'), k.gate.fetch('https://example.org/a'), k.gate.fetch('https://example.org/a', { as: 'bytes' })]);
  assert.equal(a.text, 'once');
  assert.deepEqual(b, a);
  assert.ok(c.bytes);
  assert.equal(k.sent.length, 2, 'the same request was sent once; one read another way is another request');
  await k.gate.fetch('https://example.org/a');
  assert.equal(k.sent.length, 3, 'only while in flight');
});

test('L4.1 L4.2 a picture is typed by its bytes, and one cut short is tried again', async () => {
  const whole = jpeg(800, 1200);
  const k = gateOver((_r, n): Reply => (n === 1 ? { body: whole.slice(0, -2), headers: { 'content-type': 'image/jpeg' } } : { body: whole, headers: { 'content-type': 'image/png', 'content-length': String(whole.length) }, took: 30 }),
    { pace: { interval: 0, basis: { from: 'measured', date: '2026-12-10' } } });
  const picture = await k.gate.picture('https://example.org/1.jpg', {}, PRIORITY.download);
  assert.deepEqual([picture.type, picture.width, picture.height, picture.took, picture.bytes.byteLength], ['image/jpeg', 800, 1200, 30, whole.length]);
  assert.equal(k.sent.length, 2);
  const page = gateOver(() => ({ body: '<!DOCTYPE html><title>Just a moment</title>', headers: { 'content-type': 'image/jpeg' } }));
  assert.equal(await code(page.gate.picture('https://example.org/1.jpg')), 'changed');
  const stale = gateOver(() => ({ status: 503 }));
  const error = await stale.gate.picture('https://example.org/1.jpg', { see: [503] }).catch((e) => e as SourceError);
  assert.ok(error instanceof SourceError && error.status === 503 && stale.sent.length === 1, 'a status the source asked to see is thrown at once');
});

test('L2.12 a `tell` is posted outside the pace, at most one a picture, and never fails its source', async () => {
  const k = gateOver((r) => (r.method === 'POST' ? { fail: true } : { body: png() }));
  k.gate.tell('https://api.example.org/report', { ok: true });
  assert.equal(k.sent.length, 0, 'none before a picture was fetched');
  await k.gate.picture('https://example.org/1.png');
  k.gate.tell('https://api.example.org/report', { ok: true, bytes: 67 });
  k.gate.tell('https://api.example.org/report', { ok: true });
  k.gate.tell('https://elsewhere.example/report', { ok: true });
  await k.clock.wait(1).done;
  const told = k.sent.filter((s) => s.method === 'POST');
  assert.deepEqual(told.map((s) => [s.url, s.body, s.as]), [['https://api.example.org/report', '{"ok":true,"bytes":67}', 'client']]);
  assert.deepEqual(k.sent.map((s) => s.tell ?? false), [false, true], 'a report is marked, so a host can tell it from a request');
});
