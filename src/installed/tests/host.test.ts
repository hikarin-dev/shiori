// host.test.ts — the runner page's one instance of the installed sources (../host.ts), answering in today's shapes
// (../today.ts), over a stand-in for the main process's surface: each frame served in this same process (as the
// library's own tests serve one), each request answered by a script on the test's clock. What a call on an item is
// handed back, and a gallery read into a stand-in for the app's library (../reading.ts). And the runner's sender
// (../desktop.ts), stopping a request before its answer's head.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { serve } from '../../sources/frame/serve.ts';
import type { Port } from '../../sources/frame/wire.ts';
import { initFor } from '../../sources/running.ts';
import { VirtualClock } from '../../sources/testing/clock.ts';
import { KEEP } from '../../sources/source.ts';
import { manifest, png } from '../../sources/tests/kit.ts';
import type { Handles, Json, Manifest, Open } from '../../sources/types.ts';
import { senderFor, type Asked, type Listed, type Surface } from '../desktop.ts';
import { Installed } from '../host.ts';
import { Reading, type Library } from '../reading.ts';
import { reply } from '../today.ts';

const ports: { close(): void }[] = [];
afterEach(() => { for (const port of ports.splice(0)) port.close(); });

const json = (h: Handles, path: string) => h.fetch(`https://api.example.org/${path}`, { as: 'json' }).then((a) => a.json);
// A source of the test's own: its lists, details apart, a series' chapters in parts, covers by their addresses.
const EXAMPLE: Open = (h) => ({
  list: async (kind: string) => ({ items: await json(h, `list/${kind}`), next: null }),
  search: async (query: string) => ({ items: await json(h, `search?q=${query}`), next: null }),
  detailsOf: async (cards: { ref: string }[]) => Promise.all(cards.map(async (card) => ({ ...card, ...(await json(h, `details/${card.ref}`) as object) }))),
  item: async (ref: string) => ({ ref, title: `Item ${ref}` }),
  chapters: async (_ref: string, next: number | null) => ({ items: [{ ref: `c${next ?? 0}`, number: (next ?? 0) + 1 }], next: next ? null : 1 }),
  pages: async () => [],
  derive: async () => ({ ref: 'x', title: 'x' }),
} as never);

interface Request extends Asked { ask: number; at: number }
// The stand-in site's answers: a picture by its .png, else JSON by its path.
function bodyOf(url: string): unknown {
  const path = url.replace(/^https:\/\/[^/]+\//, '');
  return path.endsWith('.png') ? null
    : path.startsWith('list/') ? [{ ref: 'a', title: 'A', cover: 'https://img.cdn.example.net/a.png' }, { ref: 'b', title: { en: 'B' } }]
    : path.startsWith('details/') ? { counts: { pages: path.endsWith('a') ? 10 : 20 }, tags: [{ kind: 'tag', name: 'x' }] }
    : path.startsWith('search') ? [{ ref: 's', title: 'S' }] : {};
}
// The app's library stood in for: each gallery's metadata by its id, its pages by number (each its key and picture),
// and what was told to every page.
function libraryOf() {
  const metas = new Map<string, Record<string, unknown>>(), shelves = new Map<string, Map<number, { key: string; image: Blob }>>(), told: unknown[] = [];
  const library: Library = {
    galleries: { findSource: async (refs, source) => [...metas].filter(([, m]) => m.source === source && refs.includes(String(m.sourceId))).map(([gid, m]) => ({ ref: String(m.sourceId), gid })) },
    meta: { get: async (gid) => metas.get(gid) ?? null },
    pages: {
      list: async (gid) => [...(shelves.get(gid)?.keys() ?? [])].map((pageNum) => ({ pageNum })),
      put: async (gid, n, image, o) => { shelves.set(gid, (shelves.get(gid) ?? new Map()).set(n, { key: o.key, image })); },
    },
  };
  return { library, metas, shelves, told };
}
function standIn(o: { manifests: Manifest[]; opens: Record<string, Open>; listed?: Partial<Listed>[] }) {
  const clock = new VirtualClock(1_000_000);
  const sent: Request[] = [], stopped: number[] = [], opened: string[] = [], closed: number[] = [];
  const frames = new Map<number, Port>();
  let seq = 0;
  const surface: Surface = {
    list: async () => o.manifests.map((m, i) => ({ id: m.id, version: 1, name: m.name, manifest: m, unavailable: [], without: [], ...o.listed?.[i] })),
    async open(id) {
      const m = o.manifests.find((x) => x.id === id)!;
      const frame = ++seq, { port1, port2 } = new MessageChannel(), turns = new MessageChannel();
      const later: (() => void)[] = [];
      turns.port1.onmessage = () => later.shift()?.();
      serve(port2 as unknown as Port, o.opens[id]!, initFor(m, { clock }), { later: (run) => { later.push(run); turns.port2.postMessage(0); } });
      ports.push(port1, port2, turns.port1, turns.port2);
      frames.set(frame, port1 as unknown as Port);
      opened.push(id);
      return frame;
    },
    async close(frame) { closed.push(frame); },
    async send(_id, request, ask) {
      sent.push({ ...request, ask, at: clock.now() });
      return { status: 200, url: request.url, headers: { 'content-type': bodyOf(request.url) ? 'application/json' : 'image/png' } };
    },
    async read(ask) {
      const body = bodyOf(sent.find((r) => r.ask === ask)!.url);
      return { bytes: (body ? new TextEncoder().encode(JSON.stringify(body)) : png()).slice().buffer as ArrayBuffer };
    },
    async stop(ask) { stopped.push(ask); },
  };
  const installed = new Installed({ surface, port: async (frame) => frames.get(frame)!, clock });
  const lib = libraryOf();
  const reading = new Reading({ installed, library: lib.library, signal: (event) => lib.told.push(event) });
  return { installed, clock, sent, stopped, opened, closed, ...lib, ask: (source: string | null, call: string, ...args: unknown[]) => reply(reading, source, call, args) };
}
const paths = (sent: Request[]) => sent.map((r) => r.url.replace(/^https:\/\/[^/]+\//, ''));

test('one source opened once for every asker, its requests at one pace; cards as Browse shows them, covers as bytes', async () => {
  const k = standIn({ manifests: [manifest({ kind: 'both', search: {} })], opens: { example: EXAMPLE } });
  const [popular, latest, search] = await Promise.all([k.ask('example', 'list', 'popular', null), k.ask('example', 'list', 'latest', null), k.ask('example', 'search', 'words', null)]);
  assert.deepEqual(k.opened, ['example'], 'one frame for every call');
  assert.deepEqual(popular, { ok: true, value: { items: [
    { ref: 'a', title: 'A', cover: '"https://img.cdn.example.net/a.png"', short: 'a' }, { ref: 'b', title: 'B', short: 'b' }], next: null } });
  assert.deepEqual(latest.ok && search.ok && [(latest.value as { items: unknown[] }).items.length, search.value], [2, { items: [{ ref: 's', title: 'S', short: 's' }], next: null }]);
  const at = k.sent.map((r) => r.at);
  assert.equal(at.length, 3);
  for (let i = 1; i < at.length; i++) assert.ok(at[i]! - at[i - 1]! >= 1000, `requests a pace apart: ${at.join(', ')}`);

  const cover = await k.ask('example', 'cover', '"https://img.cdn.example.net/a.png"');
  assert.ok(cover.ok && (cover.value as { bytes: ArrayBuffer }).bytes instanceof ArrayBuffer);
  assert.deepEqual(cover.ok && [new Uint8Array((cover.value as { bytes: ArrayBuffer }).bytes), (cover.value as { type: string }).type], [png(), 'image/png']);
  assert.equal(paths(k.sent).at(-1), 'a.png');
});

test('a picture put back together, which this host doesn\'t give yet, fails as unavailable', async () => {
  const k = standIn({ manifests: [manifest()], opens: { example: (h) => ({ ...(EXAMPLE(h, {}) as object),
    cover: async (picture: string) => h.arrange(await h.picture(picture), []) }) as never } });
  const cover = await k.ask('example', 'cover', '"https://img.cdn.example.net/a.png"');
  assert.deepEqual(!cover.ok && [cover.code, cover.message], ['unavailable', 'this host doesn\'t put pictures back together yet']);
});

test('details apart: the part asked again told they show, its cards\' details from detailsOf behind everything else, the list kept', async () => {
  const k = standIn({ manifests: [manifest({ details: 'apart' })], opens: { example: EXAMPLE } });
  const plain = await k.ask('example', 'list', 'popular', null);
  const detailed = await k.ask('example', 'list', 'popular', null, true);
  assert.deepEqual(plain.ok && (plain.value as { items: { details?: unknown }[] }).items.map((c) => c.details), [undefined, undefined]);
  assert.deepEqual(detailed.ok && (detailed.value as { items: { details?: unknown }[] }).items.map((c) => c.details),
    [{ numPages: 10, tags: [{ type: 'tag', name: 'x' }] }, { numPages: 20, tags: [{ type: 'tag', name: 'x' }] }]);
  assert.deepEqual(paths(k.sent), ['list/popular', 'details/a', 'details/b'], 'the list asked once');
});

test('an item: a series with its roster of every part, or a work where a source of both kinds lists no chapters', async () => {
  const series = standIn({ manifests: [manifest()], opens: { example: EXAMPLE } });
  assert.deepEqual(await series.ask('example', 'item', 'one'), { ok: true, value: {
    ref: 'one', title: 'Item one', short: 'one', chapters: [{ ref: 'c0', title: '#1', locked: false }, { ref: 'c1', title: '#2', locked: false }], versions: { source: 1, spec: '1.0' } } });
  const both = standIn({ manifests: [manifest({ kind: 'both' })], opens: { example: (h) => ({ ...(EXAMPLE(h, {}) as object), chapters: undefined }) as never } });
  assert.deepEqual(await both.ask('example', 'item', 'w'), { ok: true, value: { ref: 'w', title: 'Item w', short: 'w', versions: { source: 1, spec: '1.0' } } });
});

test('a pasted address read by a source\'s templates opens no frame; the link from its template; what isn\'t there, not found', async () => {
  // (A published source says which calls it has: this one has no reads() of its own.)
  const k = standIn({ manifests: [{ ...manifest(), calls: ['list', 'item', 'pages', 'derive'] } as Manifest], opens: { example: EXAMPLE } });
  assert.deepEqual(await k.ask(null, 'reads', 'https://example.org/title/abc'), { ok: true, value: { source: 'example', ref: 'abc' } });
  assert.deepEqual(await k.ask(null, 'reads', 'https://elsewhere.example/title/abc'), { ok: true, value: null });
  assert.deepEqual(k.opened, [], 'no frame opened');
  assert.deepEqual(await k.ask('example', 'link', 'abc'), { ok: true, value: 'https://example.org/title/abc' });
  assert.deepEqual(await k.ask(null, 'sources'), { ok: true, value: [{ id: 'example', name: 'Example', lists: ['popular', 'latest'], search: false, detailsApart: false }] });
  for (const [source, call] of [['nope', 'item'], ['example', 'pages'], [null, 'nope']] as const) {
    const answer = await k.ask(source, call, 'x');
    assert.deepEqual(!answer.ok && answer.code, 'not-found', `${source} ${call}`);
  }
});

test('a source that can\'t run here is not listed and not run', async () => {
  const k = standIn({ manifests: [manifest(), manifest({ id: 'pages' })], opens: { example: EXAMPLE },
    listed: [{}, { unavailable: [{ why: 'page', says: 'it opens pages of its site' }] }] });
  assert.deepEqual((await k.ask(null, 'sources') as { value: { id: string }[] }).value.map((s) => s.id), ['example']);
  const answer = await k.ask('pages', 'list', 'popular', null);
  assert.deepEqual(!answer.ok && answer.code, 'not-found');
  assert.deepEqual(k.opened, []);
});

test('a source no call has used for a while is closed, and opened again by the next call', async () => {
  const k = standIn({ manifests: [manifest()], opens: { example: EXAMPLE } });
  await k.ask('example', 'item', 'one');
  // (The clock moves on while nothing holds it: the idle wait is let go.)
  for (let i = 0; i < 50 && !k.closed.length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(k.closed, [1], 'its frame closed');
  assert.deepEqual(await k.ask('example', 'item', 'two').then((a) => a.ok), true);
  assert.deepEqual(k.opened, ['example', 'example']);
});

// A source that needs what it kept beside a ref (a token, `t`): its card, its item, and its chapters keep one each, and
// every call that's handed one asks the site with it. A page list is six plain addresses.
type T = { t?: string } | undefined;
const KEPT: Open = (h) => ({
  list: async () => ({ items: [{ ref: 'a', title: 'A', extra: { t: 'card' } }], next: null }),
  item: async (ref: string, kept: T) => {
    await json(h, `item/${ref}?t=${kept?.t ?? ''}`);
    return { ref, title: 'A', extra: { t: 'item' }, ...(ref === 's' ? { chapters: [{ ref: 'c1', number: 1, pages: 6, extra: { t: 'c1' } }, { ref: 'c2', number: 2, lock: { kind: 'paid' } }] } : {}) };
  },
  pages: async (ref: string, kept: T) => {
    await json(h, `pages/${ref}?t=${kept?.t ?? ''}`);
    return Array.from({ length: 6 }, (_, i) => ({ picture: `https://img.cdn.example.net/${ref}/${i + 1}.png` }));
  },
  thumbs: async (ref: string, _next: Json, kept: T) => { await json(h, `thumbs/${ref}?t=${kept?.t ?? ''}`); return { items: [], next: null }; },
  derive: async () => ({ ref: 'x', title: 'x' }),
} as never);
const keptManifest = (more: Partial<Manifest> = {}) => manifest({ kind: 'both', refs: { item: { link: '{home}/title/{ref}?t={t}' }, chapter: { link: '{home}/chapter/{ref}' } }, ...more });
// (A call kept in flight, so the source isn't closed between the test's calls and the clock moves only as they ask.)
function busy(k: ReturnType<typeof standIn>) {
  let done = () => {};
  void k.installed.use('example', () => new Promise<void>((resolve) => { done = resolve; }));
  return () => done();
}
const soon = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((resolve) => setTimeout(resolve, 5)); };

test('kept handed back: a card\'s, then an item\'s and its chapters\', on item, thumbs, link and a page list; else what the gallery keeps', async () => {
  const k = standIn({ manifests: [keptManifest()], opens: { example: KEPT } });
  const free = busy(k);
  await k.ask('example', 'list', 'popular', null);
  assert.equal((await k.ask('example', 'item', 'a')).ok, true);
  assert.equal(paths(k.sent).at(-1), 'item/a?t=card', 'the card\'s');
  await k.ask('example', 'thumbs', 'a', null);
  assert.equal(paths(k.sent).at(-1), 'thumbs/a?t=item', 'the item\'s, once it answered');
  assert.deepEqual(await k.ask('example', 'link', 'a'), { ok: true, value: 'https://example.org/title/a?t=item' });
  const series = await k.ask('example', 'item', 's');
  assert.deepEqual(series.ok && (series.value as { chapters: unknown[] }).chapters, [
    { ref: 'c1', title: '#1', locked: false, length: 6, extra: { t: 'c1' } }, { ref: 'c2', title: '#2', locked: true }], 'each chapter\'s count where the list says it, and its extra');
  assert.deepEqual(await k.ask('example', 'length', 'c1'), { ok: true, value: 6 });
  assert.equal(paths(k.sent).at(-1), 'pages/c1?t=c1', 'a chapter\'s page list: the chapter\'s own');
  assert.deepEqual(await k.ask('example', 'link', 'c1'), { ok: true, value: 'https://example.org/chapter/c1' }, 'a chapter\'s link by the chapter\'s rule');
  // Once the answers are no longer kept, what the library's gallery of it keeps.
  await k.clock.wait(KEEP + 1).done;
  k.metas.set('g-a', { source: 'example', sourceId: 'a', sourceMetadata: { t: 'stored' } });
  await k.ask('example', 'item', 'a');
  assert.equal(paths(k.sent).at(-1), 'item/a?t=stored');
  await k.ask('example', 'item', 'b');
  assert.equal(paths(k.sent).at(-1), 'item/b?t=', 'none where nothing kept anything');
  k.library.galleries.findSource = async () => { throw new Error('the library is away'); };
  assert.equal((await k.ask('example', 'item', 'b')).ok, true, 'nor where the library can\'t be read');
  free();
});

test('an item says what a gallery of it stores of the source: its extra, its chapters\', and the versions that read it, a working folder\'s none', async () => {
  const released = standIn({ manifests: [keptManifest()], opens: { example: KEPT } });
  const work = await released.ask('example', 'item', 'a');
  assert.deepEqual(work.ok && [(work.value as { extra: unknown }).extra, (work.value as { versions: unknown }).versions], [{ t: 'item' }, { source: 1, spec: '1.0' }]);
  const working = standIn({ manifests: [keptManifest()], opens: { example: KEPT }, listed: [{ version: null, unreleased: true }] });
  const own = await working.ask('example', 'item', 'a');
  assert.deepEqual(own.ok && (own.value as { versions: unknown }).versions, { source: null, spec: '1.0' });
});

test('a gallery read: the pages around the place stored under the template\'s keys, as served and told, those it has skipped; a newer place takes over', async () => {
  const k = standIn({ manifests: [keptManifest({ continuity: { pageKey: 'today://{ref}/{n}.{ext}' }, rates: { ahead: 1 } })], opens: { example: KEPT } });
  const free = busy(k);
  // A gallery as today's sources make one: the same source and ref, what it keeps of the site, its page 2 stored under today's key.
  k.metas.set('g1', { source: 'example', sourceId: 'w', numPages: 6, sourceMetadata: { t: 'today' } });
  await k.library.pages.put('g1', 2, new Blob([png()], { type: 'image/png' }), { key: 'today://w/2.png', mediaId: 'g1', existing: true });
  assert.deepEqual(await k.ask('example', 'read', 'g1', 1), { ok: true, value: null });
  const pictures = () => paths(k.sent).filter((p) => p.endsWith('.png'));
  await soon(() => k.shelves.get('g1')!.size === 3);
  assert.deepEqual(pictures(), ['w/1.png'], 'page 1; page 2, the page after, stored already');
  assert.equal(paths(k.sent).find((p) => p.startsWith('pages/')), 'pages/w?t=today', 'its page list asked with what the gallery keeps');
  const one = k.shelves.get('g1')!.get(1)!;
  assert.deepEqual([one.key, one.image.type, [...new Uint8Array(await one.image.arrayBuffer())]], ['today://w/1.png', 'image/png', [...png()]], 'under the template\'s key, the picture as served');
  assert.deepEqual(k.told, [{ type: 'PAGE_STORED', galleryId: 'g1', pageNum: 1, url: 'today://w/1.png' }]);
  // Read on to page 5, the reader having left another gallery meanwhile (which changes nothing here).
  await k.ask('example', 'leave', 'other');
  await k.ask('example', 'read', 'g1', 5);
  await soon(() => k.shelves.get('g1')!.size === 5);
  assert.deepEqual(pictures().slice(1), ['w/5.png', 'w/6.png', 'w/4.png'], 'that page, the page after, the page before');
  assert.equal(paths(k.sent).filter((p) => p.startsWith('pages/')).length, 1, 'its page list asked once');
  // Another source's gallery, or none, isn't read.
  for (const gid of ['nope', 'g2']) {
    k.metas.set('g2', { source: 'other', sourceId: 'w' });
    const answer = await k.ask('example', 'read', gid, 1);
    assert.deepEqual(!answer.ok && answer.code, 'not-found');
  }
  free();
});

test('a locked chapter is never read', async () => {
  const k = standIn({ manifests: [keptManifest()], opens: { example: KEPT } });
  const free = busy(k);
  await k.ask('example', 'item', 's');
  k.metas.set('g3', { source: 'example', sourceId: 'c2', seriesSourceId: 's' });
  await k.ask('example', 'read', 'g3', 1);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(paths(k.sent).filter((p) => p.startsWith('pages/') || p.endsWith('.png')), []);
  free();
});

test('the runner\'s sender names a request as it hands it over, so stopping it before its answer\'s head reaches the main process', async () => {
  const asked: number[] = [], stopped: number[] = [];
  let head: (value: { status: number; url: string; headers: Record<string, string> }) => void = () => {};
  const surface = { send: async (_id: string, _r: Asked, ask: number) => { asked.push(ask); return new Promise<never>((_resolve, reject) => { head = reject as never; }); },
    stop: async (ask: number) => { stopped.push(ask); head({ status: 0, url: '', headers: {} }); } } as unknown as Surface;
  const stop = new AbortController();
  const sending = senderFor(surface, 'example').send({ method: 'GET', url: 'https://example.org/', headers: {}, session: false, as: 'browser', cache: false, signal: stop.signal });
  await new Promise((resolve) => setTimeout(resolve, 10));
  stop.abort();
  await assert.rejects(sending);
  assert.equal(asked.length, 1);
  assert.deepEqual(stopped, asked, 'the same number stopped, before any head came');
  // One already stopped isn't handed over at all.
  await assert.rejects(senderFor(surface, 'example').send({ method: 'GET', url: 'https://example.org/', headers: {}, session: false, as: 'browser', cache: false, signal: stop.signal }));
  assert.equal(asked.length, 1);
});
