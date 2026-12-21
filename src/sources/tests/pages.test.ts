// pages.test.ts — a site page as the library meets it (requests.md, Site pages): an exchange takes its turn at the
// source's pace and is logged as an answer is (L2.12, L2.11), only by a route the manifest lists; and a token a page
// earns is the gate's (L1.8): earned once, sent where the manifest says and nowhere else, earned once more when the
// site refuses it, a second refusal the `check` error, and never in anything a source is handed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SourceError } from '../errors.ts';
import { CAP } from '../gate.ts';
import type { Calls, Handles, Item, Json, Manifest, Open, SitePage } from '../types.ts';
import { gateOver, sourceOver, type Reply } from './kit.ts';

const code = async (work: Promise<unknown>) => { try { await work; return 'none'; } catch (e) { return (e as SourceError).code; } };
const ok = (body = 'fine'): Reply => ({ body });
const READER: SitePage = { name: 'reader', url: 'https://example.org/read', run: 'read', routes: ['pages', 'item'] };
const GATE = (earns: { param?: string; header?: string } = { header: 'x-token' }): SitePage => ({
  name: 'gate', url: 'https://example.org/', run: 'gate', routes: ['token', 'other'], earns: { from: 'token', on: ['api.example.org'], refused: [403, 419], ...earns },
});
// A page that answers each token it is asked for in turn: tok-1, tok-2, …
const tokens = () => { let n = 0; return async (_name: string, route: string): Promise<Json> => (route === 'token' ? `tok-${++n}` : { route }); };
const tokenOf = (s: { url: string; headers: Record<string, string> }) => s.headers['x-token'] ?? new URL(s.url).searchParams.get('t') ?? null;

test('L2.12 an exchange with a site page takes its turn at the source\'s pace, and goes to the page the source names', async () => {
  const k = gateOver(() => ok(), { pages: [READER] }, { page: async (_name, route, value) => ({ route, value: value ?? null }) });
  const start = k.clock.now();
  const [first, second, third] = await Promise.all([
    k.gate.fetch('https://example.org/a'), k.gate.page('reader', 'pages', { ref: 'x' }), k.gate.page('reader', 'item', ['y', 2]),
  ]);
  assert.equal(first.text, 'fine');
  assert.deepEqual([second, third], [{ route: 'pages', value: { ref: 'x' } }, { route: 'item', value: ['y', 2] }]);
  assert.deepEqual(k.exchanges.map((e) => [e.source, e.name, e.route, e.at - start]), [['example', 'reader', 'pages', 1000], ['example', 'reader', 'item', 2000]],
    'a second apart, after the request before them');
});

test('an exchange is asked only by a route the manifest lists for that page; the route that earns a token is the gate\'s alone', async () => {
  const k = gateOver(() => ok(), { pages: [READER, GATE()] }, { page: tokens() });
  assert.equal(await code(k.gate.page('reader', 'search')), 'changed');
  assert.equal(await code(k.gate.page('nowhere', 'pages')), 'changed');
  assert.equal(await code(k.gate.page('gate', 'token')), 'changed');
  assert.deepEqual(await k.gate.page('gate', 'other'), { route: 'other' });
  assert.deepEqual(k.exchanges.map((e) => e.route), ['other']);
});

test('L2.11 L2.6 L7.1 an exchange that fails keeps its code; a throttle holds the source and a slow one is logged, as an answer would be', async () => {
  const k = gateOver(() => ok(), { pages: [READER] }, {
    page: async (_name, route) => {
      if (route === 'item') throw Object.assign(new Error('slow down'), { code: 'throttled' });
      await k.clock.wait(12_000).done;
      return 'late';
    },
  });
  const start = k.clock.now();
  assert.equal(await k.gate.page('reader', 'pages'), 'late');
  const error = await k.gate.page('reader', 'item').catch((e) => e as SourceError);
  assert.ok(error instanceof SourceError && error.code === 'throttled');
  await k.gate.fetch('https://example.org/after');
  assert.ok(k.sent[0]!.at >= start + 12_000 + 30_000, 'held for the library\'s 30 seconds, since the page named no time');
  assert.deepEqual(k.log.map((e) => e.sign), ['slow', 'throttled']);
  const thrown = gateOver(() => ok(), { pages: [READER] }, { page: async () => { throw new Error('the page\'s own words'); } });
  assert.equal(await code(thrown.gate.page('reader', 'pages')), 'changed', 'an error with no code');
  const large = gateOver(() => ok(), { pages: [READER] }, { page: async () => 'x'.repeat(CAP.text) });
  assert.equal(await code(large.gate.page('reader', 'pages')), 'changed', 'an answer over a text answer\'s size');
});

test('a page\'s answer that is the site\'s own ({ status, type, data }) is read by the declared signs alone: a check names its page, a throttle holds the source', async () => {
  const answers: Record<string, Json> = {
    pages: { status: 403, type: 'text/html', data: '<title>Just a moment</title>' },
    item: { status: 429, type: 'application/json', data: { message: 'too many' } },
    plain: { status: 404, data: null },
  };
  const k = gateOver(() => ok(), {
    pages: [{ ...READER, routes: ['pages', 'item', 'plain', 'other'] }],
    signs: [{ is: 'check', status: 403, text: 'Just a moment', page: '{url}' }, { is: 'throttled', status: 429, wait: 60 }],
  }, { page: async (_name, route) => answers[route] ?? { route } });
  const start = k.clock.now();
  const checked = await k.gate.page('reader', 'pages').then(() => null, (e: SourceError) => e);
  assert.deepEqual([checked?.code, checked?.status, checked?.page], ['check', 403, 'https://example.org/read'], 'on the page\'s own address');
  assert.equal(await code(k.gate.page('reader', 'item')), 'throttled');
  assert.deepEqual(await k.gate.page('reader', 'plain'), { status: 404, data: null }, 'no sign holds: the source reads it');
  assert.deepEqual(await k.gate.page('reader', 'other'), { route: 'other' });
  assert.ok(k.exchanges.at(-2)!.at >= start + 60_000, 'held for the sign\'s minute');
  assert.deepEqual(k.log.map((e) => [e.sign, e.status, e.until! - start >= 60_000]), [['throttled', 429, true]]);
});

test('L1.8 a token is earned once, before the request that needs it, and sent as the manifest says on its hosts alone', async () => {
  const k = gateOver(() => ok(), { pages: [GATE()] }, { page: tokens() });
  await Promise.all([k.gate.fetch('https://api.example.org/a'), k.gate.fetch('https://api.example.org/b', { as: 'json' }).catch(() => null)]);
  await k.gate.fetch('https://example.org/c');
  await k.gate.fetch('https://a.cdn.example.net/p');
  await k.gate.fetch('https://api.example.org/d');
  assert.deepEqual(k.exchanges.map((e) => [e.name, e.route, e.value]), [['gate', 'token', undefined]], 'earned once, for every request waiting for it');
  assert.deepEqual(k.sent.map((s) => [new URL(s.url).pathname, tokenOf(s)]), [['/a', 'tok-1'], ['/b', 'tok-1'], ['/c', null], ['/p', null], ['/d', 'tok-1']]);
  assert.ok(k.exchanges[0]!.at < k.sent[0]!.at, 'earned before the request was sent');

  // As a parameter: sent in the address, and never in the address the answer says.
  const p = gateOver(() => ok(), { pages: [GATE({ param: 't' })] }, { page: tokens() });
  const answer = await p.gate.fetch('https://api.example.org/a?x=1');
  assert.equal(p.sent[0]!.url, 'https://api.example.org/a?x=1&t=tok-1');
  assert.deepEqual(p.sent[0]!.headers, {});
  assert.equal(answer.url, 'https://api.example.org/a?x=1');
});

test('L1.8 a token named on paths, as a bucket names them, is earned and sent for those requests alone: the rest of its host goes without', async () => {
  const scoped: SitePage = { ...GATE(), earns: { ...(GATE().earns as object), on: ['api.example.org/data/', { match: 'api.example.org/detail/', method: 'POST', path: '/detail/{id}/{key}' }] } as SitePage['earns'] };
  const k = gateOver(() => ok(), { pages: [scoped] }, { page: tokens() });
  await k.gate.fetch('https://api.example.org/list');
  await k.gate.fetch('https://api.example.org/detail/1/k');
  await k.gate.fetch('https://api.example.org/detail/1', { method: 'POST' });
  assert.deepEqual(k.exchanges.length, 0, 'nothing that needs it yet: none earned');
  await k.gate.fetch('https://api.example.org/detail/1/k', { method: 'POST' });
  await k.gate.fetch('https://api.example.org/data/1/2');
  assert.deepEqual(k.exchanges.length, 1, 'earned once');
  assert.deepEqual(k.sent.map((s) => [s.method ?? 'GET', new URL(s.url).pathname, tokenOf(s)]), [
    ['GET', '/list', null], ['GET', '/detail/1/k', null], ['POST', '/detail/1', null], ['POST', '/detail/1/k', 'tok-1'], ['GET', '/data/1/2', 'tok-1'],
  ]);
});

test('L1.8 a refused token is dropped and earned once more for one more try; refused again, it is the check error', async () => {
  const once = gateOver((r) => (tokenOf(r) === 'tok-1' ? { status: 403 } : ok('let in')), { pages: [GATE()] }, { page: tokens() });
  assert.equal((await once.gate.fetch('https://api.example.org/a')).text, 'let in');
  assert.deepEqual(once.sent.map(tokenOf), ['tok-1', 'tok-2']);
  await once.gate.fetch('https://api.example.org/b');
  assert.deepEqual(once.sent.map(tokenOf), ['tok-1', 'tok-2', 'tok-2'], 'the fresh token is kept');
  assert.equal(once.exchanges.length, 2);

  const never = gateOver(() => ({ status: 419 }), { pages: [GATE()] }, { page: tokens() });
  const error = await never.gate.fetch('https://api.example.org/a').catch((e) => e as SourceError);
  assert.ok(error instanceof SourceError && error.code === 'check' && error.status === 419);
  assert.doesNotMatch(error.message, /tok-/);
  assert.deepEqual(never.sent.map(tokenOf), ['tok-1', 'tok-2']);
  assert.equal(never.exchanges.length, 2, 'earned twice, never a third time');
  // A status the token's page doesn't name is read as any other, and a host it doesn't name carries none.
  const other = gateOver(() => ({ status: 403 }), { pages: [GATE()] }, { page: tokens() });
  assert.equal(await code(other.gate.fetch('https://example.org/a')), 'unavailable');
  assert.equal(other.exchanges.length, 0);
});

test('L1.8 a page that earns nothing fails the request, and is asked again by the next', async () => {
  let n = 0;
  const k = gateOver(() => ok(), { pages: [GATE()] }, { page: async () => (++n === 1 ? null : 'tok') });
  assert.equal(await code(k.gate.fetch('https://api.example.org/a')), 'changed');
  assert.equal(k.sent.length, 0);
  assert.equal((await k.gate.fetch('https://api.example.org/a')).text, 'fine');
  assert.equal(tokenOf(k.sent[0]!), 'tok');
});

// A source with the calls every one must have, and whatever a test adds.
const item = (more: Partial<Item> = {}): Item => ({ ref: 'a1', title: 'A title', ...more });
const source = (more: (h: Handles) => Partial<Calls>): Open => (h) => ({
  list: async () => ({ items: [item()], next: null }),
  item: async (ref) => item({ ref }),
  pages: async () => [{ picture: 'https://example.org/1.png' }],
  derive: (kept) => item(kept as Partial<Item>),
  ...more(h),
});

const PASS: SitePage = { name: 'door', url: 'https://example.org/door', earns: 'session' };
const CHECKED: Partial<Manifest> = { pages: [PASS], signs: [{ is: 'check', text: 'not a bot' }] };
// A site that shows its check until its page has passed it.
const behind = () => {
  const site = { open: false };
  return { site, answer: () => ok(site.open ? 'the list' : 'Making sure you are not a bot!') };
};

test('L1.9 a request that meets the site\'s check opens the page that earns a pass, in a turn of its own, and is tried once more', async () => {
  const { site, answer } = behind();
  const k = gateOver(answer, CHECKED, { pass: async () => { site.open = true; } });
  assert.equal((await k.gate.fetch('https://example.org/a')).text, 'the list');
  assert.deepEqual([k.sent.length, k.passes.map((p) => [p.source, p.name])], [2, [[k.manifest.id, 'door']]]);
  assert.ok(k.passes[0]!.at > 1_000_000, 'the opening waited for its turn');
  await k.gate.fetch('https://example.org/b');
  assert.deepEqual([k.sent.length, k.passes.length], [3, 1], 'the pass holds: nothing more is opened');
});

test('L1.9 requests that meet the check together open its page once', async () => {
  const { site, answer } = behind();
  const k = gateOver(answer, { ...CHECKED, pace: { interval: 100, concurrency: 3, basis: { from: 'measured', date: '2026-01-01' } } }, { pass: async () => { site.open = true; } });
  const got = await Promise.all(['a', 'b', 'c'].map((p) => k.gate.fetch(`https://example.org/${p}`)));
  assert.deepEqual([got.map((a) => a.text), k.passes.length], [['the list', 'the list', 'the list'], 1]);
});

test('L1.9 a check that stays is the check error, naming the page that earns the pass; one whose page doesn\'t pass it isn\'t tried again', async () => {
  const still = gateOver(() => ok('Making sure you are not a bot!'), CHECKED);
  const error = await still.gate.fetch('https://example.org/a').catch((e) => e as SourceError);
  assert.deepEqual([(error as SourceError).code, (error as SourceError).page, still.sent.length, still.passes.length], ['check', 'https://example.org/door', 2, 1]);
  const shut = gateOver(() => ok('Making sure you are not a bot!'), CHECKED, { pass: async () => { throw new SourceError('check', 'it waits for a person', { page: PASS.url }); } });
  assert.equal(await code(shut.gate.fetch('https://example.org/a')), 'check');
  assert.deepEqual([shut.sent.length, shut.passes.length], [1, 1]);
  // Without such a page, or where the sign names one for a person, the check is the person's at once.
  const theirs = gateOver(() => ok('Making sure you are not a bot!'), { ...CHECKED, signs: [{ is: 'check', text: 'not a bot', page: '{url}' }] });
  const asked = await theirs.gate.fetch('https://example.org/a').catch((e) => e as SourceError);
  assert.deepEqual([(asked as SourceError).code, (asked as SourceError).page, theirs.passes.length], ['check', 'https://example.org/a', 0]);
  const none = gateOver(() => ok('Making sure you are not a bot!'), { signs: [{ is: 'check', text: 'not a bot', page: '{url}' }] });
  assert.equal(await code(none.gate.fetch('https://example.org/a')), 'check');
  assert.deepEqual([none.sent.length, none.passes.length], [1, 0]);
});

test('h.page from a source\'s frame: plain values in and out, its turn taken; the token never reaches the source', async () => {
  const k = await sourceOver(source((h) => ({
    item: async (ref) => {
      const asked = await h.page('reader', 'item', { ref }) as { title: string };
      const answer = await h.fetch('https://api.example.org/item', { as: 'json' });
      return item({ ref, title: asked.title, extra: { answer: answer as unknown as Json } });
    },
    list: async () => { await h.page('gate', 'token'); return { items: [], next: null }; },
  })), (r) => ({ body: '{"ok":true}', headers: { 'content-type': 'application/json', 'x-token': tokenOf(r) ?? '' } }),
  { pages: [READER, GATE()] }, { page: async (_name, route, value) => (route === 'token' ? 'tok-secret' : { title: `Read ${(value as { ref: string }).ref}` }) });
  const got = await k.source.item('a1');
  assert.equal(got.title, 'Read a1');
  assert.equal(k.sent[0]!.headers['x-token'], 'tok-secret', 'sent');
  assert.doesNotMatch(JSON.stringify(got), /tok-secret/, 'and nowhere in what the source was handed');
  assert.equal(await code(k.source.list('popular')), 'changed', 'a source asking the earning route is refused');
  assert.deepEqual(k.exchanges.map((e) => e.route), ['item', 'token']);
  k.close();
});
