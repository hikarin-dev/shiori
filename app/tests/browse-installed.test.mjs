// browse-installed.test.mjs — the sources installed in Shiori Desktop on the Browse page (browse-installed.js), through
// the engine (browse.js) over a stand-in for the desktop app's answers: listed after the app's own and before a helper's,
// a helper's source of the same id left out (the installed one stands), an unreleased one saying so in its name, one
// signing in only where the desktop app's window signs in to it (and asked who is, there), each run installed (its galleries' pages the desktop app's); still awaited only until the app's first word, an app that refuses the
// question having none, one that goes keeping what it said until it is back; every page call forwarded as a helper's
// is, its answers as they come (a cover's bytes as they are), its codes, its short ids, and a page count, a gallery read
// at a page and left asked of the desktop app; a pasted address read by the
// app's own sources first, then the installed ones, then the helper's; turned off and ordered as every source is.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, postMessage() {} };
globalThis.location ??= new URL('http://localhost:5500/browse');

const { createBrowse } = await import('../js/browse.js');
const { createHelper } = await import('../js/browse-helper.js');
const { createInstalled } = await import('../js/browse-installed.js');
const { BackendError } = await import('../js/backend-error.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const codeOf = (code) => (e) => e instanceof BackendError && e.code === code;

// The desktop app stood in for: `listed` its sources' answer (a function: of the ask's number), `answers[call]` each
// call's reply (or a function of the call); every call kept in `asked`.
function desktop({ listed = [{ id: 'inst', name: 'Installed', lists: ['popular'], search: true, tags: ['tag'], detailsApart: false }], answers = {} } = {}) {
  const asked = [];
  let readies = [], n = 0;
  const ask = {
    sources: async () => { const reply = typeof listed === 'function' ? listed(++n) : { ok: true, value: listed }; if (reply instanceof Error) throw reply; return reply; },
    call: async (source, call, args) => {
      asked.push([source, call, args]);
      const a = answers[call];
      return typeof a === 'function' ? a(source, args) : a ?? { ok: false, code: 'not-found', message: `no ${call}` };
    },
  };
  return { installed: createInstalled({ ask, onReady: (cb) => readies.push(cb) }), asked, ready: () => readies.forEach((cb) => cb()) };
}
function helperOf(sources) {
  const asked = [];
  const helper = createHelper({ request: async (msg) => { asked.push(msg); return msg.type === 'EXT_BROWSE_SOURCES' ? { sources } : { ok: true, answer: { source: 'side', ref: 'h1' } }; }, onReady: () => {} });
  return { helper, asked };
}
const own = { id: 'own', name: 'Own', hosts: ['own.test'], lists: ['popular'], search: true, signIn: false, pace: { interval: 0, jitter: 0, images: 2 },
  load: async () => ({ default: () => ({ reads: (a) => (a.startsWith('https://own.test/') ? 'o1' : null) }) }) };
const transport = async (id, { url }) => ({ status: 200, url, headers: {}, body: new ArrayBuffer(1) });

test('listed after the app\'s own and before a helper\'s; a helper\'s of the same id left out; an unreleased one says so; none signs in', async () => {
  const d = desktop({ listed: [
    { id: 'inst', name: 'Installed', names: { ja: 'インストール' }, lists: ['popular', { id: 'weekly', name: 'Weekly' }], search: true, tags: ['tag', 'genre'], detailsApart: 'each' },
    { id: 'work', name: 'Working', unreleased: true, lists: ['latest'], search: false, detailsApart: false },
    { id: 'own', name: 'Imposter', lists: [], search: false } ] });
  const h = helperOf([{ id: 'inst', name: 'Helper copy', lists: ['popular'], search: true }, { id: 'side', name: 'Side', lists: ['latest'], search: false }]);
  const browse = createBrowse({ registry: [own], transport, installed: d.installed, helper: h.helper, off: null, order: null });
  assert.equal(browse.pending(), true, 'awaited until their first words');
  await Promise.all([d.installed.heard(), h.helper.heard()]);
  assert.equal(browse.pending(), false);
  assert.deepEqual(browse.listed(), [
    { id: 'own', name: 'Own', lists: [{ id: 'popular', name: null }], search: true, signIn: false, filters: [], sorts: [], tags: [], legacy: true },
    { id: 'inst', name: 'Installed', lists: [{ id: 'popular', name: null }, { id: 'weekly', name: 'Weekly' }], search: true, signIn: false, detailsApart: 'each',
      filters: [], sorts: [], tags: ['tag'] },
    { id: 'work', name: 'Working (unreleased)', lists: [{ id: 'latest', name: null }], search: false, signIn: false, detailsApart: false, filters: [], sorts: [], tags: [] },
    { id: 'side', name: 'Side', lists: [{ id: 'latest', name: null }], search: false, signIn: false, detailsApart: true, filters: [], sorts: [], tags: [], legacy: true },
  ]);
  assert.deepEqual(browse.sources().map((s) => s.id), ['own'], 'the app\'s own reading and downloading of a built-in source know only its own');
  assert.equal(browse.builtIn('inst'), null);
  assert.deepEqual(await Promise.all(['inst', 'work', 'own', 'side', 'none'].map((id) => browse.runsInstalled(id))), [true, true, false, false, false],
    'run installed: the desktop app\'s, a working folder\'s too; never the app\'s own or a helper\'s');
  const none = createBrowse({ registry: [own], transport, installed: null, helper: h.helper, off: null, order: null });
  assert.equal(await none.runsInstalled('inst'), false, 'none where no desktop app answers');
});

test('every call forwarded as a helper\'s is, through the desktop app alone: answers as they come, codes, short ids, a cover\'s bytes', async () => {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer;
  const d = desktop({ answers: {
    list: (_s, args) => ({ ok: true, value: { items: [{ ref: 'r1', title: 'One', cover: '"c1"', short: 'R-1' }], next: args[1] ? null : 'p2' } }),
    search: () => ({ ok: true, value: { items: [], next: null } }),
    item: () => ({ ok: true, value: { ref: 'lasting', title: 'Item', short: 'L' } }),
    cover: () => ({ ok: true, value: { bytes, type: 'image/png' } }),
    thumbs: () => ({ ok: false, code: 'throttled', message: 'slow down' }),
    length: () => ({ ok: true, value: 12 }), read: () => ({ ok: true, value: null }), leave: () => ({ ok: true, value: null }),
  } });
  const h = helperOf([]);
  const browse = createBrowse({ registry: [own], transport, installed: d.installed, helper: h.helper, off: null, order: null });
  // Asked before the app's first word: the call waits for it.
  assert.deepEqual((await browse.list('inst', 'popular')).items.map((x) => x.ref), ['r1']);
  await browse.list('inst', 'popular', null, true);
  await browse.list('inst', 'popular');
  await browse.search('inst', 'words tag:"school"', null, false);
  assert.deepEqual(d.asked, [['inst', 'list', ['popular', null]], ['inst', 'list', ['popular', null, true]],
    ['inst', 'search', ['words', null, false, { tags: [{ type: 'tag', name: 'school' }] }]]], 'each part asked once, kept as an answer of its own');
  assert.equal(browse.shortId('inst', 'r1'), 'R-1', 'the short id its answer came with');
  assert.equal(browse.shortId('inst', 'unseen'), 'unseen');
  assert.equal((await browse.item('inst', 'asked')).ref, 'lasting');
  assert.equal(browse.shortId('inst', 'lasting'), 'L');
  assert.deepEqual(await browse.cover('inst', '"c1"'), { bytes, type: 'image/png' });
  await assert.rejects(browse.thumbs('inst', 'lasting'), codeOf('throttled'));
  await assert.rejects(browse.link('inst', 'x'), codeOf('not-found'));
  assert.deepEqual(h.asked.filter((m) => m.type === 'EXT_BROWSE'), [], 'nothing of an installed source asked of the helper');
  await assert.rejects(browse.pages('inst', 'lasting'), codeOf('not-found'), 'its pages are not fetched here');
  assert.equal(await browse.length('inst', 'lasting'), 12);
  await browse.read('inst', 1700000000001, '3', 'all');
  await browse.leave('inst', 1700000000001);
  assert.deepEqual(d.asked.slice(-3), [['inst', 'length', ['lasting']], ['inst', 'read', ['1700000000001', 3, 'all']], ['inst', 'leave', ['1700000000001']]],
    'a gallery\'s id and its page as the desktop app takes them');
});

test('one that signs in in the desktop app\'s window is listed so, and asked who is signed in there; any other answers no one without asking', async () => {
  const d = desktop({ listed: [{ id: 'inst', name: 'Installed', lists: ['popular'], search: false, signIn: true }, { id: 'plain', name: 'Plain', lists: ['popular'], search: false }],
    answers: { account: (source) => ({ ok: true, value: source === 'inst' ? { name: 'reader' } : null }) } });
  const h = helperOf([{ id: 'side', name: 'Side', lists: ['latest'], search: false, signIn: true }]);
  const browse = createBrowse({ registry: [own], transport, installed: d.installed, helper: h.helper, off: null, order: null });
  assert.deepEqual(await browse.account('inst'), { name: 'reader' }, 'its first word awaited');
  assert.deepEqual(browse.all().map((s) => [s.id, s.signIn]), [['own', false], ['inst', true], ['plain', false], ['side', false]], 'a helper\'s never');
  assert.deepEqual([await browse.account('plain'), await browse.account('side').catch((e) => e.code)], [null, 'not-found']);
  assert.deepEqual(d.asked, [['inst', 'account', []]]);
  assert.deepEqual(h.asked.filter((m) => m.type !== 'EXT_BROWSE_SOURCES'), [], 'nothing asked of the helper');
  const failing = desktop({ listed: [{ id: 'inst', name: 'Installed', lists: ['popular'], search: false, signIn: true }],
    answers: { account: () => ({ ok: false, code: 'sign-in', message: 'signed out' }) } });
  const b = createBrowse({ registry: [], transport: null, installed: failing.installed, helper: null, off: null, order: null });
  await assert.rejects(b.account('inst'), codeOf('sign-in'));
});

test('a pasted address: the app\'s own sources first,then the installed ones, then the helper\'s; one turned off reads none', async () => {
  const d = desktop({ answers: { reads: (_s, [address]) => ({ ok: true, value: address.includes('inst') ? { source: 'inst', ref: 'i1' } : null }) } });
  const h = helperOf([{ id: 'side', name: 'Side', lists: ['latest'], search: false }]);
  let offIds = [];
  const browse = createBrowse({ registry: [own], transport, installed: d.installed, helper: h.helper, off: { ids: () => offIds, watch: () => () => {} }, order: null });
  await Promise.all([d.installed.heard(), h.helper.heard()]);
  assert.deepEqual(await browse.reads('https://own.test/inst'), { source: 'own', ref: 'o1' });
  assert.deepEqual(await browse.reads('https://elsewhere.example/inst'), { source: 'inst', ref: 'i1' });
  assert.deepEqual(await browse.reads('https://elsewhere.example/other'), { source: 'side', ref: 'h1' });
  offIds = ['inst'];
  assert.deepEqual(browse.listed().map((s) => s.id), ['own', 'side']);
  assert.deepEqual(browse.all().map((s) => s.id), ['own', 'inst', 'side'], 'Settings lists it still');
  assert.deepEqual(await browse.reads('https://elsewhere.example/inst'), { source: 'side', ref: 'h1' });
  await assert.rejects(browse.list('inst', 'popular'), codeOf('not-found'));
});

test('an app that refuses the question has none; one that goes keeps what it said, and is asked again as it comes back', async () => {
  const refusing = desktop({ listed: () => Object.assign(new Error('no operation installedSources'), { code: 'invalid' }) });
  const browse = createBrowse({ registry: [], transport: null, installed: refusing.installed, helper: null, off: null, order: null });
  browse.listed();
  await refusing.installed.heard();
  assert.deepEqual([browse.listed(), browse.pending()], [[], false]);

  const one = { id: 'inst', name: 'Installed', lists: ['popular'], search: false };
  const going = desktop({ listed: (n) => (n === 2 ? Object.assign(new Error('gone'), { code: 'unavailable' }) : { ok: true, value: n === 1 ? [one] : [one, { ...one, id: 'more', name: 'More' }] }) });
  const told = [];
  const b = createBrowse({ registry: [], transport: null, installed: going.installed, helper: null, off: null, order: null });
  b.watch(() => told.push(b.listed().map((s) => s.id)));
  b.listed();
  await going.installed.heard();
  going.ready();
  await going.installed.heard();
  assert.deepEqual(b.listed().map((s) => s.id), ['inst'], 'kept while the app is away');
  going.ready();
  await going.installed.heard();
  assert.deepEqual(told, [['inst'], ['inst', 'more']]);
  await sleep(0);
});
