// browse-engine.test.mjs — the Browse engine (browse.js) with a stand-in source on a virtual clock: page loads
// spaced by the source's pace, pictures sharing its slots; a throttle holding every request to the source until
// the time it names; retries with back-off for timeouts, network failures and 5xx, none for another 4xx; page loads
// of one address asked while one is out sharing it, pictures never; lists kept five minutes; an item carrying its
// ref (the module's own, else the one asked by); every failure a BackendError with its code (a 401: wanting a sign-in); a module handed the
// picture helper and its entry's site; a pasted address read by the first module that knows it, asking nothing; who is
// signed in, asked through the gate of a source with a sign-in only; and
// no built-in source where this context can't fetch for one.
import test from 'node:test';
import assert from 'node:assert/strict';

// (Run against a desktop library, the library's connection is a way to the sources: the cases of a context
// with none are npm test's alone.)
const nothingFetches = !!globalThis.__desktopLibrary && 'run by npm test';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { createBrowse, sources } = await import('../js/browse.js');
const { BackendError } = await import('../js/backend-error.js');

// Time that moves only when everything else waits: `run(promise)` lets the work settle, then wakes the
// earliest timer, until `promise` settles.
function virtualClock() {
  let t = 0;
  const timers = [];
  const idle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    now: () => t,
    wait: (ms) => new Promise((resolve) => timers.push({ at: t + ms, resolve })),
    async run(promise) {
      let settled = false;
      promise.then(() => { settled = true; }, () => { settled = true; });
      for (;;) {
        for (let i = 0; i < 5; i++) await idle();
        if (settled) return promise;
        assert.ok(timers.length, 'waiting with no timer to wake');
        timers.sort((a, b) => a.at - b.at);
        const next = timers.shift();
        t = Math.max(t, next.at);
        next.resolve();
      }
    },
  };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).buffer;
const text = (s) => new TextEncoder().encode(s).buffer;
const ok = (body, headers = {}) => ({ status: 200, url: 'https://stand-in.test/', headers, body });

// A stand-in source whose module asks for what each call names: pages(url) a page, page(url) a picture,
// list/search through `calls`.
function standIn(calls = {}) {
  const made = { count: 0 };
  const entry = {
    id: 'stand-in', name: 'Stand-in', hosts: ['stand-in.test'], lists: ['popular'], search: true, signIn: false,
    pace: { interval: 1000, jitter: 400, images: 2 },
    load: async () => ({ default: ({ fetch, html }) => {
      made.count++;
      return {
        pages: async (url) => html((await fetch(url)).text),
        page: (url) => fetch(url, { image: true, headers: { referer: 'https://stand-in.test/' } }),
        cover: (url) => fetch(url, { image: true }),
        item: async () => { throw Object.assign(new Error('wants a sign-in'), { code: 'sign-in' }); },
        ...calls,
      };
    } }),
  };
  return { entry, made };
}

// An engine over the stand-in whose transport answers `answer(request, log)` after `takes` ms, logging each.
function engine({ answer = () => ok(text('page')), takes = 100, calls } = {}) {
  const clock = virtualClock();
  const log = [];
  const { entry, made } = standIn(calls);
  const browse = createBrowse({
    registry: [entry], html: (s) => `parsed ${s}`, now: clock.now, wait: clock.wait, random: () => 0.5,
    transport: async (id, request) => {
      const entry = { t: clock.now(), id, ...request };
      log.push(entry);
      await clock.wait(takes);
      entry.done = clock.now();
      return answer(request, log);
    },
  });
  return { browse, clock, log, made };
}
const codeOf = (code) => (e) => e instanceof BackendError && e.code === code;

test('no built-in source where this context can\'t fetch for one', { skip: nothingFetches }, async () => {
  assert.deepEqual(sources(), [], 'node has no desktop main process to fetch for it');
  const { entry } = standIn();
  const nowhere = createBrowse({ registry: [entry], transport: null });
  assert.deepEqual(nowhere.sources(), []);
  await assert.rejects(nowhere.list('stand-in', 'popular'), codeOf('unavailable'));
  await assert.rejects(nowhere.item('stand-in', 'https://stand-in.test/a'), codeOf('unavailable'));
  const { browse } = engine();
  assert.deepEqual(browse.sources(), [{ id: 'stand-in', name: 'Stand-in', lists: [{ id: 'popular', name: null }], search: true, signIn: false, filters: [], sorts: [], tags: [] }]);
});

test('where the desktop app is still asked whether it fetches for this page: nothing yet, pending; then as it says', async () => {
  const { entry } = standIn({ list: async () => ({ items: [], next: null }) });
  let offered = null;
  const heard = new Set(), told = [], asked = [];
  const fetching = { offered: () => offered, watch: (cb) => { heard.add(cb); return () => heard.delete(cb); } };
  const say = (value) => { offered = value; for (const cb of heard) cb(); };
  // (No installed sources: where the desktop app keeps the library, its first word on them would be awaited too.)
  const browse = createBrowse({ registry: [entry], transport: async (id, request) => { asked.push(request.url); return ok(text('page')); }, fetching, installed: null });
  const stop = browse.watch(() => told.push([browse.sources().length, browse.pending()]));
  assert.deepEqual([browse.sources(), browse.listed(), browse.pending(), browse.builtIn('stand-in').reachable], [[], [], true, false]);
  await assert.rejects(browse.list('stand-in', 'popular'), codeOf('unavailable'));
  assert.equal(await browse.reads('https://stand-in.test/a'), null);
  say(true);
  assert.deepEqual([browse.sources().length, browse.pending(), browse.builtIn('stand-in').reachable], [1, false, true]);
  assert.deepEqual(await browse.list('stand-in', 'popular'), { items: [], next: null });
  say(false);   // (an app that makes none: an older one)
  assert.deepEqual([browse.sources(), browse.listed(), browse.pending(), browse.builtIn('stand-in').reachable], [[], [], false, false]);
  stop();
  say(true);
  assert.deepEqual(told, [[1, false], [0, false]], 'told of each change, until stopped');
  assert.deepEqual(asked, [], 'nothing asked of the source meanwhile');
  // Where no transport is, the question is never asked.
  let questions = 0;
  const none = createBrowse({ registry: [entry], transport: null, fetching: { offered: () => { questions++; return null; }, watch: () => () => {} }, installed: null });
  assert.deepEqual([none.sources(), none.pending(), questions], [[], false, 0]);
});

test('a source\'s lists: a kind the page names, or one the source names itself, asked by its id; no other', async () => {
  const asked = [];
  const { entry } = standIn({ list: async (kind) => { asked.push(kind); return { items: [], next: null }; } });
  const browse = createBrowse({ registry: [{ ...entry, lists: ['latest', { id: 'top-week', name: 'Top of the week' }] }], transport: async () => ok(text('page')) });
  assert.deepEqual(browse.sources()[0].lists, [{ id: 'latest', name: null }, { id: 'top-week', name: 'Top of the week' }]);
  await browse.list('stand-in', 'top-week');
  await browse.list('stand-in', 'latest');
  await assert.rejects(browse.list('stand-in', 'popular'), codeOf('not-found'));
  assert.deepEqual(asked, ['top-week', 'latest']);
});

test('a source is named in the app\'s language where its entry has a name for it, else by its name', () => {
  const registry = [{ ...standIn().entry, names: { ja: 'スタンドイン' } }, { ...standIn().entry, id: 'plain', name: 'Plain' }];
  let lang = 'en';
  const browse = createBrowse({ registry, transport: async () => ok(text('')), lang: () => lang });
  const names = () => [browse.sources().map((s) => s.name), browse.builtIn('stand-in').name, browse.builtIn('plain').name];
  assert.deepEqual(names(), [['Stand-in', 'Plain'], 'Stand-in', 'Plain']);
  lang = 'ja';
  assert.deepEqual(names(), [['スタンドイン', 'Plain'], 'スタンドイン', 'Plain'], 'as the language changes, with no reload');
  lang = 'zh-CN';
  assert.deepEqual(names(), [['Stand-in', 'Plain'], 'Stand-in', 'Plain']);
  // Where there is no page to say a language (a worker), its name.
  assert.equal(createBrowse({ registry, transport: null }).builtIn('stand-in').name, 'Stand-in');
});

test('page loads go one at a time, spaced by the source\'s pace; pictures share its slots, unspaced', async () => {
  const { browse, clock, log } = engine({
    answer: (request) => (request.url.endsWith('.png') ? ok(PNG) : ok(text(`page ${request.url}`))),
  });
  const pagesAsked = ['a', 'b', 'c'].map((n) => browse.pages('stand-in', `https://stand-in.test/${n}`));
  const answers = await clock.run(Promise.all(pagesAsked));
  assert.deepEqual(answers, ['parsed page https://stand-in.test/a', 'parsed page https://stand-in.test/b', 'parsed page https://stand-in.test/c']);
  // Each 1000 ms + half of the 400 ms jitter after the one before it started, and never while one is out.
  assert.deepEqual(log.map((r) => r.t), [0, 1200, 2400]);

  log.length = 0;
  const start = clock.now();
  const pictures = await clock.run(Promise.all([1, 2, 3, 4, 5].map((n) => browse.page('stand-in', `https://stand-in.test/${n}.png`))));
  assert.ok(pictures.every((p) => p.type === 'image/png' && p.bytes === PNG));
  assert.deepEqual(log.map((r) => r.t - start), [0, 0, 100, 100, 200], 'two slots, the next as one frees');
  assert.deepEqual(log[0].headers, { referer: 'https://stand-in.test/' }, 'the module\'s headers go with it');
  assert.equal(log[0].id, 'stand-in');
});

test('a throttle holds every request to the source until the time it names, then the request is tried again', async () => {
  let throttled = 0;
  const { browse, clock, log } = engine({
    answer: (request) => {
      if (request.url.endsWith('/slow') && throttled++ === 0) return { status: 429, url: request.url, headers: { 'retry-after': '10' }, body: text('') };
      return request.url.endsWith('.png') ? ok(PNG) : ok(text('fine'));
    },
  });
  const page = browse.pages('stand-in', 'https://stand-in.test/slow');
  // A picture asked for once the throttle came back (at 100 ms).
  const later = clock.wait(150).then(() => browse.page('stand-in', 'https://stand-in.test/1.png'));
  const [answer] = await clock.run(Promise.all([page, later]));
  assert.equal(answer, 'parsed fine');
  const slow = log.filter((r) => r.url.endsWith('/slow'));
  assert.deepEqual(slow.map((r) => r.t), [0, 10_100], 'tried again when the hold ends, no sooner');
  assert.ok(log.find((r) => r.url.endsWith('.png')).t >= 10_100, 'a picture waited for the hold too');

  // A 503 holds only when it names a time (here a date); a date in the past, or none, holds for 30 s.
  const at = engine({ answer: (r, l) => (l.length === 1 ? { status: 503, url: r.url, headers: { 'retry-after': new Date(20_000).toUTCString() }, body: text('') } : ok(text('x'))) });
  await at.clock.run(at.browse.pages('stand-in', 'https://stand-in.test/x'));
  assert.equal(at.log[1].t, 20_000);
  const bare = engine({ answer: (r, l) => (l.length === 1 ? { status: 429, url: r.url, headers: {}, body: text('') } : ok(text('x'))) });
  await bare.clock.run(bare.browse.pages('stand-in', 'https://stand-in.test/x'));
  assert.equal(bare.log[1].t, 30_100);
});

test('a source that keeps throttling fails "throttled" after three more tries', async () => {
  const { browse, clock, log } = engine({ answer: (r) => ({ status: 429, url: r.url, headers: { 'retry-after': '1' }, body: text('') }) });
  await assert.rejects(clock.run(browse.pages('stand-in', 'https://stand-in.test/x')), codeOf('throttled'));
  assert.equal(log.length, 4);
});

test('timeouts, network failures and 5xx are tried three more times with back-off; another 4xx never', async () => {
  // A 500 each time: tried at 0, then 2 s, 4 s and 8 s after each failure (each answer takes 100 ms).
  const failing = engine({ answer: (r) => ({ status: 500, url: r.url, headers: {}, body: text('') }) });
  await assert.rejects(failing.clock.run(failing.browse.pages('stand-in', 'https://stand-in.test/x')), codeOf('unavailable'));
  assert.deepEqual(failing.log.map((r) => r.t), [0, 2100, 6200, 14_300]);

  // A network failure, then a success.
  let thrown = 0;
  const flaky = engine();
  const flakyBrowse = createBrowse({
    registry: [standIn().entry], html: (s) => s, now: flaky.clock.now, wait: flaky.clock.wait, random: () => 0,
    transport: async () => { if (thrown++ < 2) throw new TypeError('net::ERR_CONNECTION_RESET'); return ok(text('after')); },
  });
  assert.equal(await flaky.clock.run(flakyBrowse.pages('stand-in', 'https://stand-in.test/x')), 'after');
  assert.equal(thrown, 3);

  // No answer within 20 s, four times.
  const silent = virtualClock();
  let asked = 0;
  const hung = createBrowse({
    registry: [standIn().entry], html: (s) => s, now: silent.now, wait: silent.wait, random: () => 0,
    transport: () => { asked++; return new Promise(() => {}); },
  });
  await assert.rejects(silent.run(hung.pages('stand-in', 'https://stand-in.test/x')), codeOf('unavailable'));
  assert.equal(asked, 4);

  for (const [status, code] of [[404, 'not-found'], [410, 'not-found'], [401, 'sign-in'], [403, 'unavailable'], [400, 'unavailable']]) {
    const once = engine({ answer: (r) => ({ status, url: r.url, headers: {}, body: text('') }) });
    await assert.rejects(once.clock.run(once.browse.pages('stand-in', 'https://stand-in.test/x')), codeOf(code), String(status));
    assert.equal(once.log.length, 1, `${status} is not tried again`);
  }
});

test('page loads of one address and headers asked while one is out share it and its answer or failure; one asked after is asked anew; pictures never', async () => {
  const clock = virtualClock();
  const log = [];
  let answered = 0, failing = false;
  const entry = {
    id: 'stand-in', name: 'Stand-in', hosts: ['stand-in.test'], lists: [], search: false, signIn: false, pace: { interval: 1000, jitter: 0, images: 2 },
    load: async () => ({ default: ({ fetch }) => ({
      pages: async ({ url, headers }) => (await fetch(url, { headers })).text,
      page: (url) => fetch(url, { image: true }),
    }) }),
  };
  const browse = createBrowse({
    registry: [entry], now: clock.now, wait: clock.wait, random: () => 0,
    transport: async (id, request) => {
      log.push(request);
      await clock.wait(100);
      if (request.url.endsWith('.png')) return ok(PNG);
      return failing ? { status: 404, url: request.url, headers: {}, body: text('') } : ok(text(`answer ${++answered}`));
    },
  });
  const LIST = { url: 'https://stand-in.test/list' };
  const both = await clock.run(Promise.all([browse.pages('stand-in', LIST), browse.pages('stand-in', LIST),
    browse.pages('stand-in', { ...LIST, headers: { referer: 'https://stand-in.test/' } })]));
  assert.deepEqual(both, ['answer 1', 'answer 1', 'answer 2'], 'one request and one answer for the two alike; other headers, another');
  assert.deepEqual(log.map((r) => [r.url, r.headers]), [[LIST.url, {}], [LIST.url, { referer: 'https://stand-in.test/' }]]);
  assert.equal(await clock.run(browse.pages('stand-in', LIST)), 'answer 3', 'asked after the first answered: asked anew, nothing kept');
  assert.equal(log.length, 3);

  failing = true;
  const failed = await clock.run(Promise.allSettled([browse.pages('stand-in', LIST), browse.pages('stand-in', LIST)]));
  assert.deepEqual(failed.map((f) => f.reason?.code), ['not-found', 'not-found'], 'the one failure reaches both');
  assert.equal(log.length, 4);
  failing = false;
  assert.equal(await clock.run(browse.pages('stand-in', LIST)), 'answer 4', 'the failure is not remembered');

  log.length = 0;
  await clock.run(Promise.all([browse.page('stand-in', 'https://stand-in.test/1.png'), browse.page('stand-in', 'https://stand-in.test/1.png')]));
  assert.equal(log.length, 2, 'a picture asked twice at once is asked twice');
});

test('an item carries its ref: the module\'s own, whatever ref it was asked by, else the one it was asked by', async () => {
  const { browse, log } = engine({ calls: { item: async (ref) => (ref.startsWith('by-') ? { ref: 'lasting', title: 'One' } : { title: 'Other' }) } });
  assert.deepEqual(await browse.item('stand-in', 'by-first'), { ref: 'lasting', title: 'One' });
  assert.deepEqual(await browse.item('stand-in', 'by-third'), { ref: 'lasting', title: 'One' });
  assert.deepEqual(await browse.item('stand-in', 'plain'), { ref: 'plain', title: 'Other' });
  assert.deepEqual(log, []);
});

test('a picture is typed by its bytes; something else in its place is tried again, then "changed"', async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]).buffer;
  const { browse, clock } = engine({ answer: () => ok(jpeg, { 'content-type': 'image/png' }) });
  assert.deepEqual(await clock.run(browse.cover('stand-in', 'https://stand-in.test/c')), { bytes: jpeg, type: 'image/jpeg' });
  const page = engine({ answer: () => ok(text('<html>sign in</html>'), { 'content-type': 'image/jpeg' }) });
  await assert.rejects(page.clock.run(page.browse.page('stand-in', 'https://stand-in.test/1')), codeOf('changed'));
  assert.equal(page.log.length, 4);
});

test('a source\'s icon: its module\'s, through its gate, typed by its bytes (an .ico too); none where it offers none; one past an icon\'s size refused', async () => {
  const ico = new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0]).buffer;
  const served = (bytes, icon = true) => {
    const log = [];
    const entry = {
      id: 'one', name: 'One', hosts: ['stand-in.test'], lists: [], search: false, signIn: false, pace: { interval: 0, jitter: 0, images: 1 },
      load: async () => ({ default: ({ fetch }) => (icon ? { icon: () => fetch('https://stand-in.test/icon', { image: true }) } : {}) }),
    };
    const browse = createBrowse({ registry: [entry], now: () => 0, wait: () => new Promise(() => {}),
      transport: async (id, request) => { log.push([id, request.url]); return ok(bytes, { 'content-type': 'text/plain' }); } });
    return { browse, log };
  };
  const one = served(ico);
  assert.deepEqual(await one.browse.icon('one'), { bytes: ico, type: 'image/x-icon' });
  assert.deepEqual(one.log, [['one', 'https://stand-in.test/icon']]);
  assert.deepEqual(await served(PNG).browse.icon('one'), { bytes: PNG, type: 'image/png' });
  const none = served(PNG, false);
  await assert.rejects(none.browse.icon('one'), codeOf('not-found'));
  assert.deepEqual(none.log, [], 'nothing asked');
  const big = new Uint8Array(128 * 1024 + 1);
  big.set(new Uint8Array(PNG));
  await assert.rejects(served(big.buffer).browse.icon('one'), codeOf('changed'));
  const atMost = new Uint8Array(128 * 1024);
  atMost.set(new Uint8Array(PNG));
  assert.equal((await served(atMost.buffer).browse.icon('one')).type, 'image/png', 'one of 128 KB at most kept');
});

test('a module is handed the picture helper, and its registry entry\'s `site`', async () => {
  const handed = [];
  const picture = async (served, arrange) => ({ bytes: served.bytes, type: 'image/webp', moves: arrange(4, 2) });
  const entry = (id, site) => ({
    id, name: id, hosts: ['stand-in.test'], lists: [], search: false, signIn: false, pace: { interval: 0, jitter: 0, images: 1 }, ...(site ? { site } : {}),
    load: async () => ({ default: (tools, given) => {
      handed.push({ id, tools: Object.keys(tools).sort(), given });
      return { page: async (url) => tools.picture(await tools.fetch(url, { image: true }), (w, h) => [[0, 0, w, h, 0, 0]]) };
    } }),
  });
  const browse = createBrowse({ registry: [entry('one'), entry('two', { root: 'https://stand-in.test/', list: 'series' })], picture,
    transport: async () => ok(PNG), now: () => 0, wait: () => new Promise(() => {}) });
  assert.deepEqual(await browse.page('one', 'https://stand-in.test/1.png'), { bytes: PNG, type: 'image/webp', moves: [[0, 0, 4, 2, 0, 0]] });
  await browse.page('two', 'https://stand-in.test/1.png');
  assert.deepEqual(handed, [
    { id: 'one', tools: ['fetch', 'html', 'picture'], given: undefined },
    { id: 'two', tools: ['fetch', 'html', 'picture'], given: { root: 'https://stand-in.test/', list: 'series' } },
  ]);
});

test('a list\'s and a search\'s answers are kept five minutes, by source, list or query, and cursor', async () => {
  let asked = 0;
  const { browse, clock } = engine({ calls: {
    list: async (kind, next) => ({ items: [{ ref: `${kind}:${next}`, title: 'T', cover: null }], next: String(++asked) }),
    search: async (query, next) => ({ items: [], next: `${query}:${next}:${++asked}` }),
  } });
  const first = await browse.list('stand-in', 'popular');
  assert.equal(await browse.list('stand-in', 'popular'), first, 'the same answer, not asked again');
  await browse.list('stand-in', 'popular', '1');
  assert.equal(asked, 2, 'another cursor is another answer');
  assert.deepEqual(await browse.search('stand-in', 'q'), { items: [], next: 'q:null:3' });
  assert.deepEqual(await browse.search('stand-in', 'q'), { items: [], next: 'q:null:3' });
  await browse.search('stand-in', 'r');
  assert.equal(asked, 4);
  await clock.run(clock.wait(5 * 60_000 - 1));
  await browse.list('stand-in', 'popular');
  assert.equal(asked, 4, 'still kept just before five minutes');
  await clock.run(clock.wait(1));
  assert.notEqual(await browse.list('stand-in', 'popular'), first, 'asked again once five minutes have passed');
  assert.equal(asked, 5);

  // A failure is not kept.
  let fails = 1;
  const failing = engine({ calls: { list: async () => { if (fails-- > 0) throw new Error('odd page'); return { items: [], next: null }; } } });
  await assert.rejects(failing.browse.list('stand-in', 'popular'), codeOf('changed'));
  assert.deepEqual(await failing.browse.list('stand-in', 'popular'), { items: [], next: null });
});

test('a single work\'s page thumbnails: a part kept as a list\'s is, by item and cursor; not found where the module gives none', async () => {
  let asked = 0;
  const { browse } = engine({ calls: { thumbs: async (ref, next) => ({ items: [{ page: 1, picture: `${ref}:${next}` }], next: ++asked } ) } });
  const first = await browse.thumbs('stand-in', 'a');
  assert.deepEqual(first, { items: [{ page: 1, picture: 'a:null' }], next: 1 });
  assert.equal(await browse.thumbs('stand-in', 'a'), first, 'the same answer, not asked again');
  await browse.thumbs('stand-in', 'a', 1);
  await browse.thumbs('stand-in', 'b');
  assert.equal(asked, 3, 'another cursor or item is another answer');
  await assert.rejects(engine().browse.thumbs('stand-in', 'a'), codeOf('not-found'));
});

test('every failure leaves as a BackendError with a code the page can say a line for', async () => {
  const { browse, made } = engine({ calls: { pages: async () => { throw new TypeError('x is undefined'); } } });
  await assert.rejects(browse.pages('stand-in', 'r'), codeOf('changed'), 'a module that no longer understands the page');
  await assert.rejects(browse.item('stand-in', 'r'), codeOf('sign-in'), 'a module\'s own verdict');
  await assert.rejects(browse.item('elsewhere', 'r'), codeOf('not-found'));
  await assert.rejects(browse.list('stand-in', 'latest'), codeOf('not-found'));
  assert.equal(made.count, 1, 'the module is opened once');
  const { entry } = standIn();
  const quiet = createBrowse({ registry: [{ ...entry, search: false }], transport: async () => ok(text('')) });
  await assert.rejects(quiet.search('stand-in', 'q'), codeOf('not-found'));
});

test('a pasted address is the item of the first source whose module reads it, asking no source anything; else no one\'s', async () => {
  const reader = (prefix) => ({ reads: (address) => (address.startsWith(prefix) ? address.slice(prefix.length) : null) });
  const one = standIn(reader('https://one.test/item/'));
  const two = standIn({ ...reader('https://two.test/'), reads: async (address) => (address.startsWith('https://two.test/') ? `two:${address.slice(17)}` : null) });
  const none = standIn({ reads: undefined });
  const broken = standIn({ reads: () => { throw new Error('a module that fails on a stranger\'s address'); } });
  const asked = [];
  const browse = createBrowse({
    registry: [{ ...none.entry, id: 'none' }, { ...broken.entry, id: 'broken' }, { ...one.entry, id: 'one' }, { ...two.entry, id: 'two' }],
    transport: async (id, request) => { asked.push(request.url); return ok(text('')); },
  });
  assert.deepEqual(await browse.reads('https://one.test/item/42'), { source: 'one', ref: '42' });
  assert.deepEqual(await browse.reads('  https://two.test/x  '), { source: 'two', ref: 'two:x' }, 'trimmed; a module may answer late');
  assert.equal(await browse.reads('https://elsewhere.test/item/42'), null);
  assert.equal(await browse.reads('one.test/item/42'), null, 'no absolute address: no module is asked');
  assert.equal(await browse.reads('cats'), null);
  assert.deepEqual(asked, []);
  const nowhere = createBrowse({ registry: [{ ...one.entry, id: 'one' }], transport: null });
  assert.equal(await nowhere.reads('https://one.test/item/42'), null, 'nothing read where no source can be reached');
});

test('the short id shown for a ref: the source\'s own reading of it, the ref itself where it reads none or is not built in', () => {
  // (Each built-in source's own: app/js/sources/tests/registry.test.mjs.)
  const made = (id, more = {}) => ({ id, name: id, hosts: [], lists: [], search: false, pace: { interval: 0, jitter: 0, images: 1 }, load: async () => ({ default: () => ({}) }), ...more });
  const registry = [made('alpha', { shortId: (ref) => new URL(ref).searchParams.get('n') }), made('plain')];
  const browse = createBrowse({ registry, transport: async () => ({ status: 200, headers: {}, body: new ArrayBuffer(0) }), helper: null });
  assert.equal(browse.shortId('alpha', 'https://alpha.example/item?n=4821'), '4821');
  assert.equal(browse.shortId('alpha', 'https://alpha.example/item'), 'https://alpha.example/item', 'none read from it: the ref');
  assert.equal(browse.shortId('alpha', 'not an address'), 'not an address', 'a ref it can\'t read: the ref');
  assert.equal(browse.shortId('plain', 'abc'), 'abc');
  assert.equal(browse.shortId('nowhere', '77'), '77');
});

test('who is signed in: the module asks through the gate, for a source with a sign-in only; the page sees whether it has one', async () => {
  const SIGN_IN = { page: 'https://stand-in.test/sign-in', cookies: ['stand-in.test'] };
  let answer = { name: 'reader' };
  const calls = { account: async function account() { return answer; } };
  const asking = (signIn, own = calls) => {
    const clock = virtualClock(), log = [];
    const { entry } = standIn({ ...own, account: own.account && (async () => { log.push('account'); return own.account(); }) });
    const browse = createBrowse({ registry: [{ ...entry, ...(signIn ? { signIn } : { signIn: undefined }) }], now: clock.now, wait: clock.wait, random: () => 0,
      transport: async () => ok(text('')) });
    return { browse, clock, log };
  };
  const { browse, log } = asking(SIGN_IN);
  assert.equal(browse.sources()[0].signIn, true, 'the page sees a boolean');
  assert.deepEqual(await browse.account('stand-in'), { name: 'reader' });
  answer = { name: '' };
  assert.deepEqual(await browse.account('stand-in'), { name: '' }, 'a site that names no one');
  answer = {};
  assert.deepEqual(await browse.account('stand-in'), { name: '' });
  answer = null;
  assert.equal(await browse.account('stand-in'), null, 'no one signed in');
  assert.equal(log.length, 4, 'asked each time: nothing kept');
  const none = asking(null);
  assert.equal(none.browse.sources()[0].signIn, false);
  assert.equal(await none.browse.account('stand-in'), null, 'a source with no sign-in is not asked');
  assert.deepEqual(none.log, []);
  assert.equal(await asking(SIGN_IN, {}).browse.account('stand-in'), null, 'a module that can\'t tell');
  await assert.rejects(browse.account('three'), codeOf('not-found'));
  const failing = asking(SIGN_IN, { account: async () => { throw new Error('the status page changed'); } });
  await assert.rejects(failing.browse.account('stand-in'), codeOf('changed'));

  // Through the gate: the module's request waits its turn after a page load, at the source's pace.
  const clock2 = virtualClock(), requests = [];
  const { entry: gatedEntry } = standIn();
  const base = (await gatedEntry.load()).default;
  const gated = createBrowse({
    registry: [{ ...gatedEntry, signIn: SIGN_IN, load: async () => ({ default: (tools) => ({
      ...base(tools),
      account: async () => (JSON.parse((await tools.fetch('https://stand-in.test/me')).text).in ? { name: '' } : null),
    }) }) }],
    html: (s) => s, now: clock2.now, wait: clock2.wait, random: () => 0,
    transport: async (id, request) => { requests.push({ t: clock2.now(), url: request.url }); return ok(text(request.url.endsWith('/me') ? '{"in":true}' : 'page')); },
  });
  const both = Promise.all([gated.pages('stand-in', 'https://stand-in.test/a'), gated.account('stand-in')]);
  const [, who] = await clock2.run(both);
  assert.deepEqual(who, { name: '' });
  assert.deepEqual(requests, [{ t: 0, url: 'https://stand-in.test/a' }, { t: 1000, url: 'https://stand-in.test/me' }]);
});
