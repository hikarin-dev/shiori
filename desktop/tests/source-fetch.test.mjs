// source-fetch.test.mjs — the main process's requests for the app's built-in sources (source-fetch.js) go
// nowhere but to an https host the registry lists for the source asking, redirects included, set only the
// few headers a source may set, and tell only a few of the answer's. Two stand-in sources, a stand-in send.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceFetcher, REQUEST_HEADERS } from '../source-fetch.js';

const SOURCES = [
  { id: 'one', hosts: ['www.one.test', 'img.one.test'] },
  { id: 'two', hosts: ['two.test'] },
];

// A send that answers `answer` (and records what it was asked), following each redirect of `redirects` that
// `follow` allows and throwing at the first it refuses, as netSend does.
function stand({ answer = {}, redirects = [] } = {}) {
  const asked = [];
  const send = async ({ url, headers, follow, signal }) => {
    asked.push({ url, headers, signal });
    let at = url;
    for (const next of redirects) {
      if (!follow(next)) throw new Error(`refused: a redirect to ${next}`);
      at = next;
    }
    return { status: 200, url: at, headers: {}, body: new Uint8Array([1, 2, 3]), ...answer };
  };
  return { asked, fetchFor: sourceFetcher({ sources: SOURCES, send }) };
}

test('a request goes only to an https host its own source lists', async () => {
  const { asked, fetchFor } = stand();
  const answer = await fetchFor('one', { url: 'https://img.one.test/a.jpg' });
  assert.equal(answer.status, 200);
  assert.equal(answer.url, 'https://img.one.test/a.jpg');
  assert.deepEqual([...new Uint8Array(answer.body)], [1, 2, 3]);
  assert.ok(answer.body instanceof ArrayBuffer, 'the body crosses to the page as an ArrayBuffer');
  for (const [id, url] of [
    ['one', 'https://elsewhere.test/'],              // a host no source lists
    ['one', 'https://two.test/'],                     // a host of another source
    ['two', 'https://www.one.test/'],
    ['one', 'http://www.one.test/'],                  // not https
    ['one', 'https://www.one.test:8443/'],            // another port
    ['one', 'https://user:pw@www.one.test/'],
    ['one', 'https://sub.www.one.test/'],
    ['one', 'not an address'],
    ['three', 'https://www.one.test/'],               // no such source
  ]) await assert.rejects(fetchFor(id, { url }), /refused/, `${id} ${url}`);
  await assert.rejects(fetchFor('one', null), /refused/);
  await assert.rejects(fetchFor('one', { url: 42 }), /refused/);
  assert.equal(asked.length, 1, 'nothing refused was sent');
});

test('a redirect is followed only to a host of the same source, and the answer says where it ended', async () => {
  const within = stand({ redirects: ['https://img.one.test/b.jpg'] });
  assert.equal((await within.fetchFor('one', { url: 'https://www.one.test/a' })).url, 'https://img.one.test/b.jpg');
  for (const away of ['https://two.test/', 'https://elsewhere.test/', 'http://www.one.test/a']) {
    await assert.rejects(stand({ redirects: [away] }).fetchFor('one', { url: 'https://www.one.test/a' }), /refused: a redirect/, away);
  }
});

test('only a few request headers may be set, and only a few of the answer\'s come back', async () => {
  const { asked, fetchFor } = stand({ answer: { status: 429, headers: {
    'content-type': 'image/jpeg', 'retry-after': '5', 'set-cookie': ['a=1', 'b=2'], 'x-other': 'no', 'last-modified': ['x', 'y'],
  } } });
  const answer = await fetchFor('one', { url: 'https://www.one.test/', headers: { Referer: 'https://www.one.test/', 'X-Requested-With': 'one', accept: 'text/html' } });
  assert.deepEqual(asked[0].headers, { referer: 'https://www.one.test/', 'x-requested-with': 'one', accept: 'text/html' });
  assert.ok(asked[0].signal instanceof AbortSignal, 'every request has a time limit');
  assert.equal(answer.status, 429);
  assert.deepEqual(answer.headers, { 'content-type': 'image/jpeg', 'retry-after': '5', 'last-modified': 'x, y' });
  assert.deepEqual(REQUEST_HEADERS, ['accept', 'referer', 'x-requested-with']);
  for (const headers of [{ cookie: 'a=1' }, { 'user-agent': 'x' }, { host: 'two.test' }, { referer: 5 }]) {
    await assert.rejects(fetchFor('one', { url: 'https://www.one.test/', headers }), /refused: header/, JSON.stringify(headers));
  }
  assert.equal(asked.length, 1);
});

test('a failed request fails', async () => {
  const fetchFor = sourceFetcher({ sources: SOURCES, send: async () => { throw new Error('net::ERR_CONNECTION_RESET'); } });
  await assert.rejects(fetchFor('one', { url: 'https://www.one.test/' }), /ERR_CONNECTION_RESET/);
});
