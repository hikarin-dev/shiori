// covers.test.mjs — the library's covers (src/lib/covers.ts) and its sources' icons
// (src/lib/source-icons.ts), each in a world of its own: what is asked for, when, with what; what an
// answer or a push keeps and drops; the session's cache read and written in 1.3's form; and the
// icons' questions asked once at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coverCacheKey, coverTier, createCoverStore, SESSION_KEY } from '../../src/lib/covers.ts';
import { createIconStore } from '../../src/lib/source-icons.ts';

// A world: rpc calls kept, control messages and resizes sent by hand, timers run by hand.
function world({ width = 1280, dpr = 1, session = {}, canDownload = () => false } = {}) {
  const asked = [], timers = new Map(), stored = { ...session };
  let control = null, resize = null, next = 1;
  const view = { innerWidth: width, devicePixelRatio: dpr };
  const empty = [];
  const covers = createCoverStore({
    rpc: (msg) => { asked.push(msg); },
    onControl: (cb) => { control = cb; return () => { control = null; }; },
    canDownload,
    viewport: () => view,
    onResize: (cb) => { resize = cb; return () => { resize = null; }; },
    session: { getItem: (k) => stored[k] ?? null, setItem: (k, v) => { stored[k] = v; }, removeItem: (k) => { delete stored[k]; } },
    onEmptyCover: (gid) => empty.push(gid),
    timers: { setTimeout: (fn, ms) => { const h = next++; timers.set(h, { fn, ms }); return h; }, clearTimeout: (h) => { timers.delete(h); } },
  });
  const run = () => { for (const [h, { fn }] of [...timers]) { timers.delete(h); fn(); } };
  return { covers, asked, stored, empty, view, run, send: (msg) => control?.(msg), resized: () => resize?.(), get following() { return !!control && !!resize; } };
}

const g = (id, more = {}) => ({ id, source: '', count: 3, ...more });

test('the tier asked for is the smallest at least a fifth of the window in device pixels, as 1.3\'s', () => {
  for (const [w, dpr, tier] of [[1280, 1, 256], [1281, 1, 384], [1920, 1, 384], [1921, 1, 512], [1280, 1.25, 384], [1280, 2, 512], [2560, 2, 1024], [9000, 3, 1024], [390, 3, 256]]) {
    const old = [256, 384, 512, 768, 1024].find((t) => t >= Math.ceil((w / 5) * (dpr || 1))) ?? 1024;
    assert.equal(coverTier({ innerWidth: w, devicePixelRatio: dpr }), tier);
    assert.equal(tier, old);
  }
  assert.equal(coverCacheKey(17, true), '17:series');
  assert.equal(coverCacheKey('17', false), '17:gallery');
});

test('what is asked for: a gallery with pages, a merged series with pages in its chapters, an empty one the helper can fill; never one kept', () => {
  const w = world({ canDownload: (x) => x.id === 'e2' });
  w.covers.start();
  w.covers.show([g('a'), g('s', { isSeries: true, count: 0, aggPages: 4 }), g('e1', { count: 0 }), g('e2', { count: 0, source: 'x' }), g('u', { count: undefined })], true);
  assert.deepEqual(w.asked, [
    { type: 'GET_COVER', galleryId: 'a', source: '', thumbWidth: 256, page: 'library', preferSeries: false },
    { type: 'GET_COVER', galleryId: 's', source: '', thumbWidth: 256, page: 'library', preferSeries: true },
    { type: 'GET_COVER', galleryId: 'e2', source: 'x', thumbWidth: 256, page: 'library', preferSeries: false },
  ]);
  // Unmerged, the series is its own chapter-1 gallery: no pages of its own, nothing asked.
  w.asked.length = 0;
  w.covers.show([g('s', { isSeries: true, count: 0, aggPages: 4 })], false);
  assert.deepEqual(w.asked, []);
  // An answer kept: not asked again.
  w.covers.show([g('a')], true);
  w.send({ type: 'COVER_READY', page: 'library', galleryId: 'a', preferSeries: false, coverDataUrl: 'data:image/webp;base64,AA' });
  w.asked.length = 0;
  w.covers.show([g('a')], true);
  assert.deepEqual(w.asked, []);
  assert.equal(w.covers.get('a:gallery'), 'data:image/webp;base64,AA');
});

test('answers: another page\'s, a gallery not shown and the other role\'s are left; a role\'s answer drops the other; an empty gallery\'s says so', () => {
  const w = world();
  w.covers.start();
  let told = 0;
  w.covers.subscribe(() => told++);
  w.covers.show([g('s', { isSeries: true }), g('e', { count: 0 })], true);
  w.send({ type: 'COVER_READY', page: 'tasks', galleryId: 's', preferSeries: true, coverDataUrl: 'data:x' });
  w.send({ type: 'COVER_READY', page: 'library', galleryId: 'nope', preferSeries: false, coverDataUrl: 'data:x' });
  w.send({ type: 'COVER_READY', page: 'library', galleryId: 's', preferSeries: false, coverDataUrl: 'data:chapter' });
  assert.equal(w.covers.get('s:gallery'), null, 'a chapter\'s cover asked before it became a series is not taken');
  const before = told;
  w.send({ type: 'COVER_READY', page: 'library', galleryId: 's', preferSeries: true, coverDataUrl: 'data:series' });
  assert.equal(w.covers.get('s:series'), 'data:series');
  assert.equal(told, before + 1, 'its readers told');
  w.send({ type: 'COVER_READY', page: 'library', galleryId: 'e', preferSeries: false, coverDataUrl: 'data:e' });
  assert.deepEqual(w.empty, ['e']);
  // Invalidated: both roles dropped, asked again while shown.
  w.asked.length = 0;
  w.send({ type: 'COVER_INVALIDATED', galleryId: 's' });
  assert.equal(w.covers.get('s:series'), null);
  assert.deepEqual(w.asked.map((m) => [m.galleryId, m.preferSeries]), [['s', true]]);
  w.send({ type: 'COVER_INVALIDATED', galleryId: 'gone' });
  assert.equal(w.asked.length, 1, 'one not shown is not asked for');
});

// What the roles above rest on: the service that draws a cover says, with each result, the role it was
// asked for (a late answer of the other role is then told apart; 1.3's page held the same of it).
test('the cover service echoes the role asked for with each result', () => {
  const services = readFileSync(new URL('../js/services.js', import.meta.url), 'utf8');
  assert.match(services, /preferSeries: !!requester\.preferSeries/, 'the cover service must echo the requested role with each result');
});

test('the session\'s cache: read as the page starts (an entry from before roles as a gallery\'s own), written 800 ms after a change with the page\'s galleries only', () => {
  const w = world({ session: { [SESSION_KEY]: JSON.stringify({ a: 'data:old', 'b:series': 'data:b', 'z:gallery': 'data:z' }) } });
  w.covers.start();
  assert.equal(w.covers.get('a:gallery'), 'data:old');
  assert.equal(w.covers.get('a:series'), null);
  assert.equal(w.covers.get('b:series'), 'data:b');
  w.covers.show([g('a'), g('b', { isSeries: true })], true);
  assert.deepEqual(w.asked, [], 'what the session kept is not asked for');
  w.send({ type: 'COVER_READY', page: 'library', galleryId: 'a', preferSeries: false, coverDataUrl: 'data:new' });
  w.run();
  assert.deepEqual(JSON.parse(w.stored[SESSION_KEY]), { 'a:gallery': 'data:new', 'b:series': 'data:b' });
});

test('the window grown into another tier: every cover dropped and the page asked for again; shrunk, nothing', () => {
  const w = world({ width: 1280 });
  w.covers.start();
  w.covers.show([g('a'), g('b')], true);
  for (const id of ['a', 'b']) w.send({ type: 'COVER_READY', page: 'library', galleryId: id, preferSeries: false, coverDataUrl: `data:${id}` });
  w.run();
  w.asked.length = 0;
  w.view.innerWidth = 1000; w.resized(); w.run();
  assert.deepEqual(w.asked, [], 'smaller: the sharper covers kept');
  w.view.innerWidth = 1300; w.resized(); w.run();
  assert.deepEqual(w.asked.map((m) => [m.galleryId, m.thumbWidth]), [['a', 384], ['b', 384]]);
  assert.equal(w.covers.get('a:gallery'), null);
  assert.equal(w.stored[SESSION_KEY], undefined, 'the session\'s cache dropped with them');
  w.covers.stop();
  assert.equal(w.following, false, 'stopped: nothing followed');
});

test('icons: read from the library first, asked for once at a time, kept when given; warmed for every source of the site map', async () => {
  const asked = [], puts = [], gets = [];
  let answer = null;
  const icons = createIconStore({
    all: async () => [{ source: 'a', dataUrl: 'data:image/png;base64,A', url: 'https://a.example/i' }, { source: 'bad', dataUrl: 'nope' }],
    get: async (s) => { gets.push(s); return null; },
    put: async (s, rec) => { puts.push([s, rec.dataUrl]); },
    request: (msg) => { asked.push(msg); return new Promise((r) => { answer = r; }); },
    sources: () => ['a', 'b'],
    builtIn: () => null,
    icon: async () => { throw new Error("a helper's source asked of the engine"); },
    now: () => 1,
  });
  await icons.hydrate();
  assert.equal(icons.get('a'), 'data:image/png;base64,A');
  assert.equal(icons.get('bad'), '');
  icons.want('a');
  assert.deepEqual(asked, [], 'one kept is not asked for');
  icons.want('b'); icons.want('b');
  assert.deepEqual(gets, ['b']);
  assert.deepEqual(asked, [{ type: 'EXT_FETCH_ICON', source: 'b', have: null }], 'asked once while the question is open');
  answer({ ok: true, url: 'u', dataUrl: 'data:image/png;base64,B' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(icons.get('b'), 'data:image/png;base64,B');
  assert.deepEqual(puts, [['b', 'data:image/png;base64,B']]);
  asked.length = 0;
  icons.warm();
  assert.deepEqual(asked.map((m) => [m.source, m.have]), [['a', 'https://a.example/i'], ['b', 'u']]);
});

test("icons of the sources the desktop app's repositories have: the library's first, else the desktop app asked once, kept; the helper or the engine where it has none", async () => {
  const offered = [], asked = [], engine = [], puts = [], D = 'data:image/png;base64,D';
  const icons = createIconStore({
    all: async () => [], get: async (s) => (s === 'kept' ? { source: s, dataUrl: D } : null), put: async (s, rec) => { puts.push([s, rec.dataUrl]); },
    request: async (msg) => { asked.push(msg.source); return null; }, sources: () => [],
    builtIn: (s) => (s.startsWith('own') ? { reachable: true } : null),
    icon: async (s) => { engine.push(s); return { bytes: new Uint8Array([1]), type: 'image/png' }; },
    offered: async (s) => { offered.push(s); if (s === 'fails') throw new Error('gone'); return s.endsWith('offered') ? D : null; },
  });
  for (const s of ['kept', 'offered', 'own offered', 'theirs', 'fails', 'own']) icons.want(s);
  await new Promise((r) => setTimeout(r, 0));
  for (const s of ['kept', 'offered', 'own offered', 'theirs', 'fails', 'own']) icons.want(s);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(offered.sort(), ['fails', 'offered', 'own', 'own offered', 'theirs'], 'each once, none the library keeps');
  assert.deepEqual([icons.get('kept'), icons.get('offered'), icons.get('own offered')], [D, D, D]);
  assert.deepEqual(engine, ['own'], 'the engine for the one it had none of');
  assert.deepEqual(puts.map(([s]) => s).sort(), ['offered', 'own', 'own offered']);
  assert.deepEqual([...new Set(asked)].sort(), ['fails', 'theirs'], 'the helper for the others alone');
});

test("icons of the app's own sources: the library's first, else the engine asked once where this window reaches it, kept; never the helper", async () => {
  const world = (reachable, kept = {}, fails = false) => {
    const asked = [], engine = [], puts = [], gets = [];
    const deps = {
      all: async () => Object.values(kept),
      get: async (s) => { gets.push(s); return kept[s] ?? null; },
      put: async (s, rec) => { puts.push([s, rec.dataUrl]); },
      request: async (msg) => { asked.push(msg); return null; },
      sources: () => ['own', 'theirs'],
      builtIn: (s) => (s === 'own' || s === 'kept' ? { reachable } : null),
      icon: async (s) => { engine.push(s); if (fails) throw new Error('unavailable'); return { bytes: new Uint8Array([137, 80, 78, 71]).buffer, type: 'image/png' }; },
      now: () => 1,
    };
    return { icons: createIconStore(deps), deps, asked, engine, puts, gets };
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  const w = world(true, { kept: { source: 'kept', dataUrl: 'data:image/png;base64,K' } });
  w.icons.want('own'); w.icons.want('own');
  await settle();
  assert.deepEqual(w.gets, ['own'], 'the library read first, once');
  assert.deepEqual(w.engine, ['own'], 'then the engine, once');
  assert.equal(w.icons.get('own'), 'data:image/png;base64,iVBORw==');
  assert.deepEqual(w.puts, [['own', 'data:image/png;base64,iVBORw==']], 'kept in the library');
  w.icons.want('kept');
  await settle();
  assert.equal(w.icons.get('kept'), 'data:image/png;base64,K');
  assert.deepEqual(w.engine, ['own'], 'one the library keeps is not asked for');
  w.icons.warm();
  await settle();
  w.icons.want('theirs');
  await settle();
  assert.deepEqual(w.asked.map((m) => [m.type, m.source]), [['EXT_FETCH_ICON', 'theirs'], ['EXT_FETCH_ICON', 'theirs']], 'the helper for its own sources alone');
  assert.deepEqual(w.engine, ['own'], 'and the engine never for them');

  const failing = world(true, {}, true);
  failing.icons.want('own');
  await settle();
  assert.equal(failing.icons.get('own'), '');
  failing.icons.want('own');
  await settle();
  assert.deepEqual(failing.engine, ['own'], 'a failure is not asked again');

  const site = world(false, { kept: { source: 'kept', dataUrl: 'data:image/png;base64,K' } });
  await site.icons.hydrate();
  site.icons.want('own'); site.icons.want('kept');
  site.icons.warm();
  await settle();
  assert.equal(site.icons.get('kept'), 'data:image/png;base64,K', "where it can't reach the source, a kept icon still shows");
  assert.equal(site.icons.get('own'), '');
  assert.deepEqual([site.engine, site.asked.map((m) => m.source)], [[], ['theirs']], 'and nothing is asked for it');

  // A site's page reaches the sources only once the desktop app says it fetches for it: wanted again after that, the
  // engine is asked, once; the library was read once.
  let reached = false;
  const late = world(false);
  const lateIcons = createIconStore({ ...late.deps, builtIn: (s) => (s === 'own' ? { reachable: reached } : null) });
  lateIcons.want('own');
  await settle();
  assert.deepEqual([late.gets, late.engine], [['own'], []]);
  reached = true;
  lateIcons.want('own'); lateIcons.want('own');
  await settle();
  assert.deepEqual([late.gets, late.engine], [['own'], ['own']]);
  assert.equal(lateIcons.get('own'), 'data:image/png;base64,iVBORw==');
});
