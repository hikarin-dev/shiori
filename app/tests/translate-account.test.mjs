// translate-account.test.mjs — the link client against an account service that is a function here:
// what it asks, and what it makes of each answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT_SITE, LinkError, createAccountClient, deviceName, isAccountKey } from '../js/translate-account.js';

const SITE = 'https://accounts.example/account';

// An account service: `answers` by path, each a [status, body], a function of the request, or
// 'down' (nothing answers). Keeps what it was asked.
function service(answers) {
  const asked = [];
  const fetch = async (url, init = {}) => {
    const path = url.slice(`${SITE}/api`.length);
    const request = { path, method: init.method, key: init.headers?.authorization ?? null, body: init.body ? JSON.parse(init.body) : null };
    asked.push(request);
    let answer = answers[path];
    if (typeof answer === 'function') answer = answer(request);
    if (answer === 'down') throw new TypeError('Failed to fetch');
    const [status, body] = answer;
    return { status, json: async () => { if (body === undefined) throw new SyntaxError('not JSON'); return body; } };
  };
  return { fetch, asked };
}

// Turns of waiting pass at once; the clock moves by what was waited.
function clock() {
  const c = { time: 1_000_000, waited: [] };
  c.now = () => c.time;
  c.wait = async (ms, signal) => { if (signal?.aborted) throw new LinkError('cancelled'); c.waited.push(ms); c.time += ms; };
  return c;
}

const REQUEST = { code: 'ABCD-2345', poll: 'poll-secret', page: `${SITE}/link?code=ABCD-2345`, expires: 1_600_000, interval: 3 };
const code = (run) => run.then(() => 'no error', (error) => (error instanceof LinkError ? error.code : `threw ${error}`));

test('an account key is told from a token a server\'s owner handed out', () => {
  assert.deepEqual(['shiori_abc', '  shiori_abc ', 'Shiori_abc', 'my-token', '', undefined, 7].map(isAccountKey), [true, true, false, false, false, false, false]);
  assert.equal(ACCOUNT_SITE, 'https://translate.shiori.cc/account');
});

test('the device is named by what it runs in and on', () => {
  assert.equal(deviceName('desktop', { userAgentData: { platform: 'Windows' } }), 'Shiori Desktop on Windows');
  assert.equal(deviceName('Chrome', { userAgentData: { platform: 'macOS' } }), 'Chrome on macOS');
  assert.equal(deviceName('Firefox', { userAgent: 'Mozilla/5.0 (Android 16; Mobile; rv:158.0) Gecko/158.0 Firefox/158.0' }), 'Firefox on Android');
  assert.equal(deviceName('Firefox', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:158.0)' }), 'Firefox on Linux');
  assert.equal(deviceName('Edge', {}), 'Edge');
  assert.equal(deviceName('', undefined), 'Browser');
});

test('a link request is asked for with the device\'s name, and read as the service gives it', async () => {
  const s = service({ '/link/start': [200, REQUEST] });
  const client = createAccountClient({ site: `${SITE}/`, fetch: s.fetch });
  assert.deepEqual(await client.start('Chrome on Windows'), REQUEST);
  assert.deepEqual(s.asked, [{ path: '/link/start', method: 'POST', key: null, body: { device: 'Chrome on Windows' } }]);
  assert.deepEqual(client.pages, { account: SITE, register: `${SITE}/login` });
});

test('the page to approve on is the account service\'s own, whatever the answer says', async () => {
  const c = clock();
  for (const page of ['https://elsewhere.example/link?code=ABCD-2345', `${SITE}.elsewhere.example/x`, 'javascript:alert(1)', undefined]) {
    const s = service({ '/link/start': [200, { code: 'ABCD-2345', poll: 'p', page }] });
    const request = await createAccountClient({ site: SITE, fetch: s.fetch, now: c.now }).start('x');
    assert.deepEqual(request, { code: 'ABCD-2345', poll: 'p', page: `${SITE}/link?code=ABCD-2345`, expires: c.time + 600_000, interval: 3 }, String(page));
  }
});

test('a request that cannot be had says why', async () => {
  const answers = { wait: [429, { error: 'wait' }], failed: [500, { error: 'failed' }] };
  for (const [why, answer] of Object.entries(answers)) assert.equal(await code(createAccountClient({ site: SITE, fetch: service({ '/link/start': answer }).fetch }).start('x')), why);
  for (const answer of ['down', [200, undefined], [200, { code: 'ABCD-2345' }], [200, { poll: 'p' }]]) {
    assert.equal(await code(createAccountClient({ site: SITE, fetch: service({ '/link/start': answer }).fetch }).start('x')), 'failed', JSON.stringify(answer));
  }
});

test('the request is asked about at the pace the service set, until it is approved', async () => {
  const c = clock();
  const states = [[200, { state: 'pending' }], 'down', [502, undefined], [200, { state: 'pending' }],
    [200, { state: 'approved', key: 'shiori_key', name: 'jane@example.org', serverUrl: 'https://translate.example/' }]];
  const s = service({ '/link/poll': () => states.shift() });
  const client = createAccountClient({ site: SITE, fetch: s.fetch, wait: c.wait, now: c.now });
  assert.deepEqual(await client.approved(REQUEST), { key: 'shiori_key', name: 'jane@example.org', serverUrl: 'https://translate.example' });
  assert.deepEqual(c.waited, [3000, 3000, 3000, 3000, 3000], 'a turn waited before each ask, the first too');
  assert.deepEqual(s.asked.at(-1), { path: '/link/poll', method: 'POST', key: null, body: { poll: 'poll-secret' } });
});

test('turned down, expired, out of time, cancelled or answered oddly: no key', async () => {
  const client = (answer, c = clock()) => createAccountClient({ site: SITE, fetch: service({ '/link/poll': answer }).fetch, wait: c.wait, now: c.now });
  assert.equal(await code(client([200, { state: 'denied' }]).approved(REQUEST)), 'denied');
  assert.equal(await code(client([200, { state: 'expired' }]).approved(REQUEST)), 'expired');
  // Nothing answers: asked each turn until the request's own time is up, and no longer.
  const c = clock();
  assert.equal(await code(client('down', c).approved(REQUEST)), 'expired');
  assert.equal(c.waited.length, 200);
  // A key that is not one, or an address that is not a web address, is not stored.
  for (const answer of [{ key: 'something-else', serverUrl: 'https://translate.example' }, { key: 'shiori_key', serverUrl: 'javascript:alert(1)' }, { key: 'shiori_key' }]) {
    assert.equal(await code(client([200, { state: 'approved', name: 'x', ...answer }]).approved(REQUEST)), 'failed', JSON.stringify(answer));
  }
  // Cancelled while waiting, and while asking.
  const stop = new AbortController();
  stop.abort();
  assert.equal(await code(client([200, { state: 'pending' }]).approved(REQUEST, stop.signal)), 'cancelled');
  const during = new AbortController();
  const hung = createAccountClient({ site: SITE, wait: clock().wait, fetch: async () => { during.abort(); throw new DOMException('aborted', 'AbortError'); } });
  assert.equal(await code(hung.approved(REQUEST, during.signal)), 'cancelled');
});

test('the real waiting stops at once when cancelled', async () => {
  const stop = new AbortController();
  const client = createAccountClient({ site: SITE, fetch: service({ '/link/poll': [200, { state: 'pending' }] }).fetch });
  const waiting = code(client.approved({ ...REQUEST, interval: 60 }, stop.signal));
  stop.abort();
  assert.equal(await waiting, 'cancelled');
});

test('whose key it is: a name, no longer good, or not known for now', async () => {
  const who = (answer) => { const s = service({ '/me': answer }); return createAccountClient({ site: SITE, fetch: s.fetch }).who('shiori_key').then((said) => [said, s.asked[0]]); };
  assert.deepEqual(await who([200, { name: 'jane@example.org' }]), [{ name: 'jane@example.org' }, { path: '/me', method: 'GET', key: 'Bearer shiori_key', body: null }]);
  assert.equal((await who([401, { error: 'key' }]))[0], null);
  for (const answer of ['down', [500, undefined], [200, {}], [404, { error: 'not-found' }]]) assert.equal((await who(answer))[0], undefined, JSON.stringify(answer));
});

test('unlinking gives the key up, and is no error when nothing answers', async () => {
  const s = service({ '/link/revoke': [200, { ok: true }] });
  await createAccountClient({ site: SITE, fetch: s.fetch }).unlink('shiori_key');
  assert.deepEqual(s.asked, [{ path: '/link/revoke', method: 'POST', key: 'Bearer shiori_key', body: {} }]);
  await createAccountClient({ site: SITE, fetch: service({ '/link/revoke': 'down' }).fetch }).unlink('shiori_key');
});
