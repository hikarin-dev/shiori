// browse-helper.test.mjs — the sources a helper adds to the Browse page (browse-helper.js), through the engine
// (browse.js) over a stand-in helper answering as the bridge would: listed after the app's own, a helper's source named
// as a built-in one left out, what it said last kept for the next page and shown at once, a later answer replacing it,
// no answer meaning none; still awaited only while nothing is known; every page call forwarded as it is asked, with
// the same answers, codes and five-minute memory; a call before the first word waiting for it; nothing of a helper's
// source fetched here (pages, pictures) and nothing of a built-in one asked of the helper. Reading a helper's item
// makes its gallery from what item() said, asking for no page; its Download forwards the intent.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, postMessage() {} };
globalThis.location ??= new URL('http://localhost:5500/browse');

const api = await import('../js/api.js');
const { createBrowse } = await import('../js/browse.js');
const { createHelper } = await import('../js/browse-helper.js');
const { createReading } = await import('../js/browse-read.js');
const { createSeries } = await import('../js/browse-series.js');
const { BackendError } = await import('../js/backend-error.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const codeOf = (code) => (e) => e instanceof BackendError && e.code === code;
const PNG = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');

// A store with localStorage's shape.
function memoryStore(init = {}) {
  const map = new Map(Object.entries(init));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), map };
}

// A stand-in helper: `announce` its sources (null: no answer), `answers[call]` what each call answers ({ ok, answer } or
// { ok: false, code }, or a function of the message); every message asked kept in `asked`. `ready()` as the bridge says it.
function standIn({ announce = [{ id: 'side', name: 'Side', lists: ['latest', { id: 'top', name: 'Top' }], search: true }], answers = {}, store = memoryStore(), gate = null } = {}) {
  const asked = [];
  let readies = [];
  const request = async (msg) => {
    asked.push(msg);
    if (gate) await gate;
    if (msg.type === 'EXT_BROWSE_SOURCES') return announce == null ? null : { sources: announce };
    const a = answers[msg.call];
    return typeof a === 'function' ? a(msg) : a ?? null;
  };
  const helper = createHelper({ request, onReady: (cb) => readies.push(cb), store });
  return { helper, asked, store, ready: () => readies.forEach((cb) => cb()), set: (next) => { announce = next; } };
}

// A built-in stand-in source, its requests kept in `fetched`.
function builtIn() {
  const fetched = [];
  return {
    fetched,
    entry: {
      id: 'own', name: 'Own', hosts: ['own.test'], lists: ['popular'], search: true, signIn: false, pace: { interval: 0, jitter: 0, images: 2 },
      load: async () => ({ default: ({ fetch }) => ({
        list: async () => { await fetch('https://own.test/list'); return { items: [{ ref: 'o1', title: 'O1' }], next: null }; },
        search: async (q) => { await fetch(`https://own.test/search?q=${q}`); return { items: [], next: null }; },
        reads: (a) => (a.startsWith('https://own.test/') ? 'o1' : null),
      }) }),
    },
  };
}
const transportOf = (fetched) => async (id, { url }) => { fetched.push(url); return { status: 200, url, headers: {}, body: new TextEncoder().encode('x').buffer }; };

test('listed: the app\'s own sources, then the helper\'s; one named as a built-in left out; sources() the built-in ones alone', async () => {
  const own = builtIn();
  const s = standIn({ announce: [{ id: 'side', name: 'Side', lists: ['latest'], search: false }, { id: 'own', name: 'Imposter', lists: [], search: true }, { name: 'no id' }] });
  const browse = createBrowse({ registry: [own.entry], transport: transportOf(own.fetched), helper: s.helper });
  assert.deepEqual(browse.listed().map((x) => x.id), ['own'], 'nothing of the helper\'s before its word');
  await s.helper.heard();
  assert.deepEqual(browse.listed(), [
    { id: 'own', name: 'Own', lists: [{ id: 'popular', name: null }], search: true, signIn: false, filters: [], sorts: [], tags: [], legacy: true },
    { id: 'side', name: 'Side', lists: [{ id: 'latest', name: null }], search: false, signIn: false, detailsApart: true, filters: [], sorts: [], tags: [], legacy: true },
  ]);
  assert.deepEqual(browse.sources().map((x) => x.id), ['own']);
  // Where the app reaches no source of its own (a browser's page): the helper's alone.
  const site = createBrowse({ registry: [own.entry], transport: null, helper: standIn().helper });
  site.listed();
  await sleep(0);
  assert.deepEqual(site.listed().map((x) => x.id), ['side']);
  assert.deepEqual(site.sources(), []);
  assert.equal(site.builtIn('side'), null, 'never one of the app\'s own');
});

test('the helper\'s word: kept for the next page and shown at once; a later answer replaces it; no answer means none; awaited only with nothing known', async () => {
  const store = memoryStore();
  const first = standIn({ store, gate: sleep(20) });
  const told = [];
  first.helper.watch(() => told.push(first.helper.pending()));
  assert.deepEqual(first.helper.sources(), [], 'nothing known yet');
  assert.equal(first.helper.pending(), true, 'its first word awaited');
  await first.helper.heard();
  assert.equal(first.helper.pending(), false);
  assert.deepEqual(first.helper.sources().map((x) => x.id), ['side']);
  assert.deepEqual(told, [true, false], 'told as it was awaited, then as it came');
  assert.deepEqual(JSON.parse(store.map.get('shiori-helper-sources')).map((x) => x.id), ['side']);
  // The next page: the kept word at once, not awaited; asked again, the answer replacing it.
  const next = standIn({ store, announce: [{ id: 'other', name: 'Other', lists: ['popular'], search: false }], gate: sleep(20) });
  assert.deepEqual(next.helper.sources().map((x) => x.id), ['side']);
  assert.equal(next.helper.pending(), false);
  await next.helper.heard();
  assert.deepEqual(next.helper.sources().map((x) => x.id), ['other']);
  // A page with no helper answering: none, and nothing kept.
  const gone = standIn({ store, announce: null });
  gone.helper.sources();
  await gone.helper.heard();
  assert.deepEqual([gone.helper.sources(), store.map.has('shiori-helper-sources')], [[], false]);
});

test('asked again when the bridge says it is ready; an earlier ask\'s late "no answer" counts for nothing', async () => {
  let release;
  const lost = new Promise((r) => { release = r; });
  let n = 0;
  const helper = createHelper({
    request: async (msg) => (++n === 1 ? (await lost, null) : { sources: [{ id: 'side', name: 'Side', lists: ['latest'], search: false }] }),
    onReady: (cb) => { setTimeout(cb, 5); }, store: null,
  });
  helper.sources();
  await sleep(20);
  assert.deepEqual(helper.sources().map((x) => x.id), ['side'], 'the answer to the ask made on ready');
  release();
  await helper.heard();
  await sleep(0);
  assert.deepEqual(helper.sources().map((x) => x.id), ['side'], 'the first ask\'s "no answer" ignored');
});

test('every page call forwarded as asked: lists and searches kept five minutes, an item with its ref, a cover as served, a link, a pasted address; codes as the engine\'s', async () => {
  let at = 0;
  const s = standIn({
    answers: {
      list: (m) => ({ ok: true, answer: { items: [{ ref: `r-${m.args[0]}`, title: 'T', cover: 'c1' }], next: m.args[1] ?? 'p2' } }),
      search: (m) => ({ ok: true, answer: { items: [{ ref: 'found', title: m.args[0] }], next: null } }),
      item: (m) => (m.args[0] === 'locked' ? { ok: false, code: 'sign-in' } : m.args[0] === 'odd' ? { ok: false, code: 'weird' } : { ok: true, answer: { title: 'Work', cover: 'c1', length: 3 } }),
      cover: () => ({ ok: true, answer: { dataUrl: PNG } }),
      link: (m) => ({ ok: true, answer: `https://side.test/w/${m.args[0]}` }),
      reads: (m) => ({ ok: true, answer: m.args[0].includes('side.test') ? { source: 'side', ref: 'w1' } : m.args[0].includes('elsewhere') ? { source: 'unknown', ref: 'x' } : null }),
    },
  });
  const own = builtIn();
  const browse = createBrowse({ registry: [own.entry], transport: transportOf(own.fetched), helper: s.helper, now: () => at });
  const calls = () => s.asked.filter((m) => m.type === 'EXT_BROWSE');
  // Asked straight away (an address opened at a helper's list): waits for its word, then asks.
  assert.deepEqual(await browse.list('side', 'top'), { items: [{ ref: 'r-top', title: 'T', cover: 'c1' }], next: 'p2' });
  await browse.list('side', 'top');
  at += 5 * 60_000 - 1;
  await browse.list('side', 'top');
  assert.equal(calls().length, 1, 'kept five minutes');
  at += 1;
  await browse.list('side', 'top');
  await browse.list('side', 'top', 'p2');
  await browse.search('side', ' Cat  ears ');
  assert.deepEqual(calls().map(({ source, call, args }) => [source, call, args]), [
    ['side', 'list', ['top', null]], ['side', 'list', ['top', null]], ['side', 'list', ['top', 'p2']], ['side', 'search', [' Cat  ears ', null]],
  ], 'the search text as typed');
  await assert.rejects(browse.list('side', 'popular'), codeOf('not-found'), 'a list it didn\'t announce');
  assert.deepEqual(await browse.item('side', 'w1'), { title: 'Work', cover: 'c1', length: 3, ref: 'w1' });
  await assert.rejects(browse.item('side', 'locked'), codeOf('sign-in'));
  await assert.rejects(browse.item('side', 'odd'), codeOf('changed'));
  const cover = await browse.cover('side', 'c1');
  assert.equal(cover.type, 'image/png');
  assert.equal(cover.bytes.byteLength, 12);
  assert.equal(await browse.link('side', 'w1'), 'https://side.test/w/w1');
  assert.deepEqual(await browse.reads('https://side.test/w/w1'), { source: 'side', ref: 'w1' });
  assert.deepEqual(await browse.reads('https://own.test/x'), { source: 'own', ref: 'o1' }, 'a built-in module reads first');
  assert.equal(await browse.reads('https://elsewhere.test/x'), null, 'a source it didn\'t announce');
  assert.equal(await browse.reads('not an address'), null);
  assert.equal(calls().filter((m) => m.call === 'reads').length, 2, 'asked only for absolute addresses no module of the app reads');
  assert.equal(calls().find((m) => m.call === 'reads').source, undefined, 'asked of the helper itself');
  // Its pages are never asked for here, nor fetched.
  const before = calls().length;
  await assert.rejects(browse.pages('side', 'w1'), codeOf('not-found'));
  await assert.rejects(browse.page('side', 'v'), codeOf('not-found'));
  assert.equal(calls().length, before);
  assert.deepEqual(own.fetched, [], 'nothing of the helper\'s fetched by the app');
  // A built-in source's calls never reach the helper.
  await browse.list('own', 'popular');
  await browse.search('own', 'cat');
  assert.equal(calls().length, before);
  assert.deepEqual(own.fetched, ['https://own.test/list', 'https://own.test/search?q=cat']);
});

test('a list\'s and a search\'s details: a helper is told where the page shows them, asked apart from the row\'s; a built-in source\'s answer is the row\'s', async () => {
  const s = standIn({ answers: {
    list: (m) => ({ ok: true, answer: { items: [{ ref: 'r', title: 'T', ...(m.args[2] ? { details: { numPages: 9 } } : {}) }], next: null } }),
    search: () => ({ ok: true, answer: { items: [], next: null } }),
  } });
  const own = builtIn();
  const browse = createBrowse({ registry: [own.entry], transport: transportOf(own.fetched), helper: s.helper });
  const calls = () => s.asked.filter((m) => m.type === 'EXT_BROWSE').map((m) => m.args);
  assert.deepEqual((await browse.list('side', 'top')).items[0], { ref: 'r', title: 'T' }, 'a row: not told');
  assert.deepEqual((await browse.list('side', 'top', null, true)).items[0], { ref: 'r', title: 'T', details: { numPages: 9 } });
  await browse.list('side', 'top', null, true);
  await browse.search('side', 'cat');
  await browse.search('side', 'cat', null, true);
  assert.deepEqual(calls(), [['top', null], ['top', null, true], ['cat', null], ['cat', null, true]], 'told, and kept apart from the row\'s');
  await browse.list('side', 'top', null, 'r');
  await browse.list('side', 'top', null, 'r');
  await browse.list('side', 'top', null, 'q');
  assert.deepEqual(calls().slice(4), [['top', null, 'r'], ['top', null, 'q']], 'one card\'s, by its ref: each asked once');
  const row = await browse.list('own', 'popular');
  assert.equal(await browse.list('own', 'popular', null, true), row, 'a built-in source: the row\'s answer, not asked again');
  assert.deepEqual(own.fetched, ['https://own.test/list']);
});

test('a search\'s filters and order: declared by the source (a built-in entry\'s, a helper\'s), kept where usable; a search handed those chosen that are its own and not defaults, each set its own answer', async () => {
  const FILTERS = [
    { id: 'cat', name: 'Category', kind: 'many', options: [{ id: 'a', name: 'A' }, 'b', { id: 'c', name: 'C' }] },
    { id: 'lang', name: 'Language', kind: 'one', options: ['any', 'en'] },
    { id: 'gone', name: 'Removed', kind: 'toggle' },
    { id: 'not', name: 'Leave out', kind: 'text' },
    { id: 'odd', name: 'Odd', kind: 'slider' }, { id: 'none', kind: 'one', options: [] }, { kind: 'text' }, { id: 'cat', kind: 'text' },
  ];
  const s = standIn({ announce: [{ id: 'side', name: 'Side', lists: ['latest'], search: true, filters: FILTERS, sorts: ['latest', { id: 'top', name: 'Top' }, 'top'] }],
    answers: { search: (m) => ({ ok: true, answer: { items: [], next: `${m.args.length}` } }) } });
  const own = builtIn();
  let handed = null;
  own.entry.filters = [{ id: 'kind', name: 'Kind', kind: 'one', options: ['all', 'new'], default: 'all' }];
  own.entry.sorts = ['popular', 'latest'];
  const load = own.entry.load;
  own.entry.load = async () => { const m = await load(); return { default: (...a) => ({ ...m.default(...a), search: async (q, next, how) => { handed = [q, next, how]; return { items: [], next: null }; } }) }; };
  const browse = createBrowse({ registry: [own.entry], transport: transportOf(own.fetched), helper: s.helper });
  browse.listed();
  await s.helper.heard();
  const side = browse.all().find((x) => x.id === 'side');
  assert.deepEqual(side.filters, [
    { id: 'cat', name: 'Category', kind: 'many', on: ['search'], options: [{ id: 'a', name: 'A' }, { id: 'b', name: null }, { id: 'c', name: 'C' }], default: [] },
    { id: 'lang', name: 'Language', kind: 'one', on: ['search'], options: [{ id: 'any', name: null }, { id: 'en', name: null }], default: 'any' },
    { id: 'gone', name: 'Removed', kind: 'toggle', on: ['search'], default: false },
    { id: 'not', name: 'Leave out', kind: 'text', on: ['search'], default: '' },
  ], 'what no kind or no options make usable left out, an id once; a string option named by the page (null); the search where none says');
  assert.deepEqual(side.sorts, [{ id: 'latest', name: null }, { id: 'top', name: 'Top' }]);
  assert.deepEqual(browse.all().find((x) => x.id === 'own').sorts, [{ id: 'popular', name: null }, { id: 'latest', name: null }]);
  // A helper's search: (query, next, details, how) where some are chosen; the defaults, unknown ids and values dropped.
  await browse.search('side', '', null, true, { filters: { cat: ['c', 'a', 'x'], lang: ['any'], gone: ['1'], not: ['  x y '], odd: ['1'] }, sort: 'top' });
  await browse.search('side', '', null, true, { filters: { cat: ['c', 'a', 'x'], lang: ['any'], gone: ['1'], not: ['  x y '] }, sort: 'top' });
  await browse.search('side', 'q', null, false, { filters: { lang: ['en'] }, sort: 'latest' });
  await browse.search('side', 'q', null, false, { filters: { lang: ['any'] } });
  const calls = s.asked.filter((m) => m.type === 'EXT_BROWSE' && m.call === 'search').map((m) => m.args);
  assert.deepEqual(calls, [
    ['', null, true, { filters: { cat: ['a', 'c'], gone: true, not: 'x y' }, sort: 'top' }],
    ['q', null, false, { filters: { lang: 'en' } }],
    ['q', null],
  ], 'the same set asked once; the source\'s own order and every default: a plain search');
  // A built-in module's: search(query, next, how).
  await browse.search('own', '', null, false, { filters: { kind: ['new'] }, sort: 'latest' });
  assert.deepEqual(handed, ['', null, { filters: { kind: 'new' }, sort: 'latest' }]);
  await browse.search('own', 'w', null, false, { filters: { kind: ['all'] }, sort: 'popular' });
  assert.deepEqual(handed, ['w', null, undefined], 'no how: a plain search');
});

test('a search\'s tags: the kinds a source declares its search takes (a built-in entry\'s, a helper\'s), kept where usable; a query\'s tag terms handed as how.tags with its words alone, to a source taking every kind among them; one that doesn\'t is not asked and found nothing', async () => {
  const s = standIn({ announce: [{ id: 'side', name: 'Side', lists: ['latest'], search: true, tags: ['artist', 'tag:female', 'tag', 'odd', 'language', 'artist'] },
    { id: 'quiet', name: 'Quiet', lists: ['latest'], search: false, tags: ['artist'] }],
    answers: { search: () => ({ ok: true, answer: { items: [{ ref: 'r', title: 'T' }], next: null } }) } });
  const own = builtIn();
  let handed = null;
  const load = own.entry.load;
  own.entry.load = async () => { const m = await load(); return { default: (...a) => ({ ...m.default(...a), search: async (q, next, how) => { handed = [q, next, how]; return { items: [{ ref: 'o', title: 'O' }], next: null }; } }) }; };
  const browse = createBrowse({ registry: [own.entry], transport: transportOf(own.fetched), helper: s.helper });
  browse.listed();
  await s.helper.heard();
  assert.deepEqual(browse.all().find((x) => x.id === 'side').tags, ['tag', 'artist', 'tag:female', 'language'], 'known kinds, once, in the library\'s order');
  assert.deepEqual(browse.all().find((x) => x.id === 'quiet').tags, [], 'none where it doesn\'t search');
  assert.deepEqual(browse.all().find((x) => x.id === 'own').tags, []);
  // A helper's search: the words as the query, the terms (female: tag:female; lower-cased; once) as how.tags.
  await browse.search('side', 'big  artist:"Ann B" female:"Glasses" artist:"ann b" cat', null, true);
  await browse.search('side', 'language:"english"', null, false, { sort: 'x' });
  await browse.search('side', ' plain  words ', null, false);
  const calls = s.asked.filter((m) => m.type === 'EXT_BROWSE' && m.call === 'search').map((m) => m.args);
  assert.deepEqual(calls, [
    ['big cat', null, true, { tags: [{ type: 'artist', name: 'ann b' }, { type: 'tag:female', name: 'glasses' }] }],
    ['', null, false, { tags: [{ type: 'language', name: 'english' }] }],
    [' plain  words ', null],
  ], 'no term: the text as typed');
  // A kind it doesn't take: not asked, nothing found. A key that is no tag's: words, as typed.
  const before = s.asked.length;
  assert.deepEqual(await browse.search('side', 'parody:"x"'), { items: [], next: null });
  assert.equal(s.asked.length, before);
  await browse.search('side', 'favorite:"yes" re:zero');
  assert.deepEqual(s.asked.at(-1).args, ['favorite:"yes" re:zero', null]);
  // A built-in source that declares none: a search of tags asks it nothing; its words alone, as before.
  assert.deepEqual(await browse.search('own', 'w artist:"ann"'), { items: [], next: null });
  assert.equal(handed, null);
  await browse.search('own', 'w');
  assert.deepEqual(handed, ['w', null, undefined]);
  // A built-in entry that declares some: search(words, next, { tags }).
  own.entry.tags = ['artist'];
  const declared = createBrowse({ registry: [own.entry], transport: transportOf(own.fetched), helper: null });
  await declared.search('own', 'w artist:"ann"');
  assert.deepEqual(handed, ['w', null, { tags: [{ type: 'artist', name: 'ann' }] }]);
});

test('a list\'s filters: a filter says where it applies (`on`), kept only where it can; a list handed those chosen that are its own, a search only the search\'s, each set its own answer', async () => {
  const s = standIn({ announce: [{ id: 'side', name: 'Side', lists: ['latest', 'top'], search: false, filters: [
    { id: 'day', kind: 'many', on: ['latest', 'search', 'gone'], options: ['mon', 'tue'] },
    { id: 'nowhere', kind: 'toggle', on: ['search'] },
  ] }], answers: { list: (m) => ({ ok: true, answer: { items: [], next: `${m.args.length}` } }) } });
  const own = builtIn();
  const handed = [];
  own.entry.filters = [
    { id: 'genre', kind: 'one', on: ['popular'], options: ['all', 'drama'] },
    { id: 'kind', kind: 'many', options: ['a', 'b'] },
  ];
  const load = own.entry.load;
  own.entry.load = async () => { const m = await load(); return { default: (...a) => ({ ...m.default(...a),
    list: async (...args) => { handed.push(args); return { items: [], next: null }; },
    search: async (...args) => { handed.push(['search', ...args]); return { items: [], next: null }; } }) }; };
  const browse = createBrowse({ registry: [own.entry], transport: transportOf(own.fetched), helper: s.helper });
  browse.listed();
  await s.helper.heard();
  assert.deepEqual(browse.all().find((x) => x.id === 'side').filters.map((f) => [f.id, f.on]), [['day', ['latest']]],
    'a source that doesn\'t search: no filter of its search; no list it lacks');
  assert.deepEqual(browse.all().find((x) => x.id === 'own').filters.map((f) => [f.id, f.on]), [['genre', ['popular']], ['kind', ['search']]]);
  // A built-in module's list(kind, next, how): the list's own filters alone; the search's own alone.
  await browse.list('own', 'popular', null, true, { filters: { genre: ['drama'], kind: ['a'] } });
  await browse.list('own', 'popular', null, false, { filters: { genre: ['drama'] } });
  await browse.list('own', 'popular', null, false, { filters: { genre: ['all'] } });
  await browse.search('own', '', null, false, { filters: { genre: ['drama'], kind: ['b'] } });
  assert.deepEqual(handed, [['popular', null, { filters: { genre: 'drama' } }], ['popular', null], ['search', '', null, { filters: { kind: ['b'] } }]],
    'the same set asked once; the default: the plain list');
  // A helper's list(kind, next, details, how).
  await browse.list('side', 'latest', null, true, { filters: { day: ['tue'], nowhere: ['1'] } });
  await browse.list('side', 'top', null, true, { filters: { day: ['tue'] } });
  const calls = s.asked.filter((m) => m.type === 'EXT_BROWSE' && m.call === 'list').map((m) => m.args);
  assert.deepEqual(calls, [['latest', null, true, { filters: { day: ['tue'] } }], ['top', null, true]], 'a filter not of that list: the list as it is');
});

test('no answer is unavailable; a cover that is no picture is changed; a source it doesn\'t name is not found', async () => {
  const s = standIn({ answers: { cover: () => ({ ok: true, answer: { dataUrl: 'data:text/html;base64,PGh0bWw+' } }) } });
  const browse = createBrowse({ registry: [], transport: null, helper: s.helper });
  await assert.rejects(browse.list('side', 'latest'), codeOf('unavailable'));
  await assert.rejects(browse.cover('side', 'c'), codeOf('changed'));
  await assert.rejects(browse.item('nobody', 'x'), codeOf('unavailable'), 'as a source unreachable from here');
  const desktop = createBrowse({ registry: [builtIn().entry], transport: async () => ({}), helper: s.helper });
  await assert.rejects(desktop.item('nobody', 'x'), codeOf('not-found'));
});

test('reading a helper\'s item: its gallery made from what item() said, its cover and link the helper\'s, no page asked for; its Download the intent forwarded', async () => {
  const s = standIn({
    answers: {
      cover: () => ({ ok: true, answer: { dataUrl: PNG } }),
      link: (m) => ({ ok: true, answer: `https://side.test/w/${m.args[0]}` }),
      item: (m) => ({ ok: true, answer: { title: 'One', length: m.args[0] === 'hu#1' ? 6 : 0 } }),
    },
  });
  const browse = createBrowse({ registry: [], transport: null, helper: s.helper });
  await s.helper.heard();
  const reading = createReading({ engine: browse, signal: () => {}, observe: () => () => {} });
  const work = { ref: 'hw-1', title: 'A work', cover: 'c1', tags: ['Tag'], length: 7 };
  const gid = await reading.open('side', work);
  assert.equal(await reading.open('side', work), gid, 'the same gallery again');
  const meta = await api.meta.get(gid);
  assert.deepEqual({ source: meta.source, sourceId: meta.sourceId, sourceUrl: meta.sourceUrl, numPages: meta.numPages, title: meta.title.english, temp: (await api.galleries.get(gid)).temp },
    { source: 'side', sourceId: 'hw-1', sourceUrl: 'https://side.test/w/hw-1', numPages: 7, title: 'A work', temp: true });
  assert.ok(await api.covers.get(gid), 'the cover as the helper gave it');
  assert.deepEqual((await api.pages.list(gid)).length, 0, 'no page fetched');
  assert.deepEqual(s.asked.filter((m) => m.type === 'EXT_BROWSE').map((m) => m.call).sort(), ['cover', 'link']);
  await assert.rejects(reading.open('side', { ref: 'hw-2', title: 'No count' }), codeOf('changed'), 'no page count: nothing made');
  // A chapter its list gives no length: asked by its own ref, once, as it is opened.
  const before = s.asked.filter((m) => m.call === 'item').length;
  const unsized = { ref: 'hu', title: 'Series', chapters: [{ ref: 'hu#1', title: 'One' }] };
  const chapterGid = await reading.open('side', unsized, unsized.chapters[0]);
  assert.equal((await api.meta.get(chapterGid)).numPages, 6);
  assert.deepEqual(s.asked.filter((m) => m.call === 'item').slice(before).map((m) => m.args), [['hu#1', { first: 'en' }]]);
  // A helper's chapters downloaded: each made as Read makes it, the intent forwarded, nothing started here.
  const forwarded = [], started = [];
  const series = createSeries({ engine: browse, reading, forward: async (g, source) => { forwarded.push([g, source]); return { ok: true }; }, start: async (g) => { started.push(g); return 'job'; } });
  const item = { ref: 'hs', title: 'Series', chapters: [{ ref: 'hs#1', title: 'One', length: 4 }, { ref: 'hs#2', title: 'Two', length: 5 }] };
  assert.equal(await series.download('side', item), 2);
  assert.deepEqual([forwarded.map(([, source]) => source), started], [['side', 'side'], []]);
  assert.deepEqual(await Promise.all(forwarded.map(async ([g]) => (await api.meta.get(g)).numPages)), [4, 5]);
});

// A store with platform.kv's shape over a Map; `other(key, value)` is another window's change.
function kvStore() {
  const map = new Map(), heard = new Set();
  return {
    map,
    get: async (keys) => Object.fromEntries(keys.filter((k) => map.has(k)).map((k) => [k, JSON.parse(map.get(k))])),
    set: (values) => { for (const [k, v] of Object.entries(values)) map.set(k, JSON.stringify(v)); },
    watch: (cb) => { heard.add(cb); return () => heard.delete(cb); },
    other: (key, value) => { if (value === undefined) map.delete(key); else map.set(key, JSON.stringify(value)); for (const cb of heard) cb(key); },
  };
}

test('sources turned off: kept as a list of ids, read again on another window\'s change, a change told once', async () => {
  const { createSourcesOff } = await import('../js/source-settings.js');
  const kv = kvStore();
  kv.other('browseSourcesOff', ['side', 'side', 7, '']);
  const off = createSourcesOff(kv);
  const told = [];
  off.watch(() => told.push(off.ids()));
  await sleep(0);
  assert.deepEqual(off.ids(), ['side'], 'what is not an id left out');
  off.set('own', true);
  off.set('own', true);
  assert.deepEqual([off.ids(), JSON.parse(kv.map.get('browseSourcesOff'))], [['side', 'own'], ['side', 'own']], 'kept at once');
  off.set('side', false);
  kv.other('browseSourcesOff', undefined);
  await sleep(0);
  assert.deepEqual(told, [['side'], ['side', 'own'], ['own'], []], 'told of each change once; another window\'s too');
  // A read that started before a write never lands over it.
  kv.other('browseSourcesOff', ['side']);
  off.set('own', true);
  await sleep(0);
  assert.deepEqual(off.ids(), ['own']);
});

test('a source turned off: not listed (a built-in one, a helper\'s), its lists and searches refused and nothing asked, a pasted address of it read as no one\'s; the library\'s calls answered as before; a change told to watchers', async () => {
  const own = builtIn();
  const s = standIn({
    answers: {
      list: () => ({ ok: true, answer: { items: [], next: null } }),
      item: () => ({ ok: true, answer: { title: 'Work', length: 3 } }),
      reads: (m) => ({ ok: true, answer: m.args[0].includes('side.test') ? { source: 'side', ref: 'w1' } : null }),
    },
  });
  let ids = [];
  const heard = new Set();
  const off = { ids: () => ids, watch: (cb) => { heard.add(cb); return () => heard.delete(cb); } };
  const turn = (next) => { ids = next; for (const cb of heard) cb(); };
  const browse = createBrowse({ registry: [own.entry], transport: transportOf(own.fetched), helper: s.helper, off });
  await s.helper.heard();
  const told = [];
  const stop = browse.watch(() => told.push(browse.listed().map((x) => x.id)));
  const calls = () => s.asked.filter((m) => m.type === 'EXT_BROWSE');

  turn(['own', 'side']);
  assert.deepEqual([browse.listed(), browse.all().map((x) => x.id)], [[], ['own', 'side']], 'listed: none; all: both still');
  await assert.rejects(browse.list('own', 'popular'), codeOf('not-found'));
  await assert.rejects(browse.search('own', 'cat'), codeOf('not-found'));
  await assert.rejects(browse.list('side', 'latest'), codeOf('not-found'));
  await assert.rejects(browse.search('side', 'cat'), codeOf('not-found'));
  assert.equal(await browse.reads('https://own.test/x'), null);
  assert.equal(await browse.reads('https://side.test/w/w1'), null);
  assert.deepEqual([own.fetched, calls()], [[], []], 'nothing asked of either');
  // What the library's own galleries of them ask is answered as before.
  assert.deepEqual(await browse.item('side', 'w1'), { title: 'Work', length: 3, ref: 'w1' });
  assert.deepEqual(browse.sources().map((x) => x.id), ['own'], 'the app\'s reading and downloading still reach its own');

  turn(['own']);
  assert.deepEqual(browse.listed().map((x) => x.id), ['side']);
  assert.deepEqual(await browse.reads('https://side.test/w/w1'), { source: 'side', ref: 'w1' });
  assert.deepEqual(await browse.list('side', 'latest'), { items: [], next: null });
  turn([]);
  assert.deepEqual(await browse.reads('https://own.test/x'), { source: 'own', ref: 'o1' });
  stop();
  turn(['side']);
  assert.deepEqual(told, [[], ['side'], ['own', 'side']], 'each change told, until stopped');
});

test("the sources' order: kept as a list of ids; all() and listed() in it, a source not placed after the placed ones in the engine's own order, a helper's among the built-in ones; a change told to watchers", async () => {
  const { createSourcesOrder } = await import('../js/source-settings.js');
  const kv = kvStore();
  const kept = createSourcesOrder(kv);
  kept.set(['side', 'own', 'side', 3]);
  assert.deepEqual([kept.ids(), JSON.parse(kv.map.get('browseSourcesOrder'))], [['side', 'own'], ['side', 'own']], 'kept at once, what is no id left out');

  const own = builtIn(), other = builtIn();
  other.entry = { ...other.entry, id: 'two', name: 'Two' };
  const s = standIn({});
  let ids = [];
  const heard = new Set();
  const order = { ids: () => ids, watch: (cb) => { heard.add(cb); return () => heard.delete(cb); } };
  const place = (next) => { ids = next; for (const cb of heard) cb(); };
  const browse = createBrowse({ registry: [own.entry, other.entry], transport: transportOf(own.fetched), helper: s.helper, off: null, order });
  await s.helper.heard();
  const told = [];
  const stop = browse.watch(() => told.push(browse.listed().map((x) => x.id)));
  assert.deepEqual(browse.all().map((x) => x.id), ['own', 'two', 'side'], "none placed: the engine's own order");
  place(['side', 'two']);
  assert.deepEqual([browse.all().map((x) => x.id), browse.listed().map((x) => x.id)], [['side', 'two', 'own'], ['side', 'two', 'own']], 'the placed first, then the rest');
  place(['two', 'gone', 'side', 'own']);
  assert.deepEqual(browse.all().map((x) => x.id), ['two', 'side', 'own'], 'an id of no source passed over');
  assert.deepEqual(browse.sources().map((x) => x.id), ['own', 'two'], "what the app's reading reaches: its own, unordered");
  stop();
  place([]);
  assert.deepEqual(told, [['side', 'two', 'own'], ['two', 'side', 'own']], 'each change told, until stopped');
});
