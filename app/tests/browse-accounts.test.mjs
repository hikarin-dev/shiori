// browse-accounts.test.mjs — who is signed in to the built-in sources (browse-accounts.js): nothing offered where this
// window can't sign in; a site asked when its sign-in window closes, what it says kept; Settings' refresh asking only the
// sources kept as signed in, one that now answers no one becoming signed out, one that can't be reached kept as it was;
// signing out removing what is kept. A stand-in engine, sign-in and storage.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { createAccounts, accounts } = await import('../js/browse-accounts.js');

const SOURCES = [
  { id: 'one', name: 'One', signIn: true }, { id: 'two', name: 'Two', signIn: true },
  { id: 'three', name: 'Three', signIn: true }, { id: 'plain', name: 'Plain', signIn: false },
];

function stand({ kept = {}, says = {} } = {}) {
  const store = { sourceAccounts: kept };
  const asked = [], signed = [];
  const kv = { get: async (k) => (k in store ? { [k]: structuredClone(store[k]) } : {}), set: (o) => Object.assign(store, structuredClone(o)) };
  const made = createAccounts({
    kv, sources: () => SOURCES,
    account: async (id) => { asked.push(id); if (says[id] instanceof Error) throw says[id]; return says[id] ?? null; },
    sign: { signIn: async (id) => { signed.push(['in', id]); }, signOut: async (id) => { signed.push(['out', id]); } },
  });
  return { made, store, asked, signed, says };
}

test('nothing is offered where this window can\'t sign in (node: no desktop app)', async () => {
  assert.equal(accounts.offered, false);
  assert.deepEqual(await accounts.list(), []);
  await assert.rejects(accounts.signIn('one'), /no sign-in here/);
});

test('the lines: the sources with accounts, each with who is kept as signed in', async () => {
  const { made, asked } = stand({ kept: { two: { name: 'reader' } } });
  assert.deepEqual(await made.list(), [
    { id: 'one', name: 'One', account: null }, { id: 'two', name: 'Two', account: { name: 'reader' } }, { id: 'three', name: 'Three', account: null },
  ]);
  assert.deepEqual(asked, [], 'listing asks no site');
});

test('a sign-in asks the site once its window is closed, and keeps the answer', async () => {
  const { made, store, asked, signed, says } = stand();
  let told = 0;
  made.watch(() => { told++; });
  says.one = { name: '' };
  assert.deepEqual(await made.signIn('one'), { name: '' });
  assert.deepEqual(signed, [['in', 'one']]);
  assert.deepEqual(asked, ['one']);
  assert.deepEqual(store.sourceAccounts, { one: { name: '' } });
  says.two = null;
  assert.equal(await made.signIn('two'), null, 'closed without signing in');
  assert.deepEqual(store.sourceAccounts, { one: { name: '' } });
  says.one = new Error('unreachable');
  assert.deepEqual(await made.signIn('one'), { name: '' }, 'a site that can\'t be reached keeps what it said');
  assert.ok(told >= 2);
});

test('refresh asks only the sources kept as signed in; one that answers no one is signed out', async () => {
  const { made, store, asked, says } = stand({ kept: { one: { name: 'a' }, two: { name: '' }, three: { name: 'c' }, gone: { name: 'x' } } });
  says.one = { name: 'a2' };
  says.two = null;
  says.three = new Error('unreachable');
  await made.refresh();
  assert.deepEqual(asked.sort(), ['one', 'three', 'two'], 'never a source not kept as signed in');
  assert.deepEqual(store.sourceAccounts, { one: { name: 'a2' }, three: { name: 'c' } }, 'a source no longer offered is dropped');
});

test('refresh waits for the installed sources\' first word: one of theirs kept as signed in isn\'t dropped before they are listed', async () => {
  const store = { sourceAccounts: { inst: { name: 'a' } } };
  const listed = [];
  let heard;
  const made = createAccounts({
    kv: { get: async (k) => ({ [k]: structuredClone(store[k]) }), set: (o) => Object.assign(store, structuredClone(o)) },
    sources: () => listed, account: async () => ({ name: 'a2' }), sign: { signIn: async () => {}, signOut: async () => {} },
    ready: () => new Promise((resolve) => { heard = resolve; }),
  });
  const refreshing = made.refresh();
  await new Promise((resolve) => setTimeout(resolve, 0));
  listed.push({ id: 'inst', name: 'Installed', signIn: true });
  heard();
  await refreshing;
  assert.deepEqual(store.sourceAccounts, { inst: { name: 'a2' } });
});

test('signing out removes the site\'s cookies (the desktop app\'s) and what is kept', async () => {
  const { made, store, signed, asked } = stand({ kept: { one: { name: 'a' }, two: { name: 'b' } } });
  await made.signOut('one');
  assert.deepEqual(signed, [['out', 'one']]);
  assert.deepEqual(store.sourceAccounts, { two: { name: 'b' } });
  assert.deepEqual(asked, []);
});
