// host.test.ts — the runner page's one instance of the installed sources (../host.ts), answering in today's shapes
// (../today.ts), over the stand-ins of ./kit.ts (the main process's surface, the app's library). What a call on an item
// is handed back, and a gallery read into the library (../reading.ts). And the runner's sender
// (../desktop.ts), stopping a request before its answer's head.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KEEP } from '../../sources/source.ts';
import { jpeg, manifest, png } from '../../sources/tests/kit.ts';
import type { Auth, Json, Manifest, Move, Open } from '../../sources/types.ts';
import { MOVES, type Draw } from '../arrange.ts';
import { senderFor, type Asked, type Surface } from '../desktop.ts';
import { busy, json, paths, soon, standIn } from './kit.ts';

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

const buffer = (d: Uint8Array) => d.slice().buffer as ArrayBuffer;

test('a picture put back together: drawn where the host draws, with moves that lie within it; what it makes read from its bytes; anything else changed', async () => {
  const entered: unknown[] = [];
  let made: () => Promise<ArrayBuffer> = async () => buffer(jpeg(2, 3));
  // (The stand-in draws nothing: it hands the moves it is given for the served picture's size, 2 by 3, and makes a JPEG.)
  const draw: Draw = async (served, arrange) => {
    entered.push(served.type);
    entered.push(arrange(2, 3));
    return { bytes: await made(), type: 'image/webp' };
  };
  const ARRANGES: Open = (h) => ({ ...(EXAMPLE(h, {}) as object),
    cover: async (o: { moves: Move[]; made?: string }) => {
      const served = await h.picture('https://img.cdn.example.net/a.png');
      const bytes = o.made === 'text' ? buffer(new TextEncoder().encode('<!DOCTYPE html>a page, not a picture'))
        : o.made === 'jxl' ? buffer(new Uint8Array([0xff, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])) : o.made === 'short' ? served.bytes.slice(0, 30) : served.bytes;
      return h.arrange({ ...served, bytes }, o.moves);
    } }) as never;
  const k = standIn({ manifests: [manifest()], opens: { example: ARRANGES }, draw });
  const free = busy(k);
  const cover = (value: Json) => k.installed.use('example', (s) => s.coverPicture(value));
  const code = (value: Json) => cover(value).then(() => 'none', (e: { code?: string }) => e.code);

  const moves: Move[] = [[0, 0, 1, 1, 1, 2], [1, 2, 1, 1, 0, 0]];
  const put = await cover({ moves });
  assert.deepEqual([put.type, put.width, put.height], ['image/jpeg', 2, 3], 'typed and measured by its own bytes');
  assert.deepEqual(entered.splice(0), ['image/png', moves], 'the served picture, typed by its bytes, and its moves');
  assert.equal(await code({ moves: [] }), 'none', 'no move: the picture as it was, encoded again');
  entered.length = 0;

  for (const wrong of [[[1, 0, 2, 1, 0, 0]], [[0, 0, 1, 1, 1, 2.5]], [[0, 0, 0, 1, 0, 0]], [[0, 0, 1, 1, 0]], [[0, -1, 1, 1, 0, 0]], [['0', 0, 1, 1, 0, 0]], [null]]) {
    assert.equal(await code({ moves: wrong as never }), 'changed', JSON.stringify(wrong));
  }
  assert.equal(entered.filter((e) => e === 'image/png').length, 7, 'refused as the picture\'s size is known');
  entered.length = 0;
  for (const wrong of [{ moves: 'all' }, { moves: Array.from({ length: MOVES + 1 }, () => [0, 0, 1, 1, 0, 0]) }, { moves, made: 'text' }, { moves, made: 'jxl' }, { moves, made: 'short' }]) {
    assert.equal(await code(wrong as never), 'changed', String(wrong.made ?? wrong.moves.length));
  }
  assert.deepEqual(entered, [], 'nothing drawn');
  made = async () => { throw new Error('the worker went'); };
  await assert.rejects(cover({ moves }), (e: { code?: string; message?: string }) => e.code === 'changed' && /the worker went/.test(String(e.message)));
  made = async () => buffer(new TextEncoder().encode('not a picture at all'));
  assert.equal(await code({ moves }), 'changed', 'what it makes is no picture');
  free();
});

test('a site page asked over the main process\'s: its answer handed back, its failure with its code, a refusal unavailable', async () => {
  const reader = { name: 'reader', url: 'https://example.org/read', run: 'read', routes: ['item'] };
  const asked: unknown[] = [];
  const k = standIn({ manifests: [manifest({ pages: [reader] })], opens: { example: (h) => ({ ...(EXAMPLE(h, {}) as object),
    item: async (ref: string) => ({ ref, title: String(await h.page('reader', 'item', ref)) }) }) as never },
  page: async (id, name, route, value) => {
    asked.push([id, name, route, value]);
    if (value === 'gone') throw new Error('is no source open here');
    return value === 'locked' ? { ok: false, code: 'sign-in', message: 'signed out', status: 401 } : { ok: true, value: `Page ${value}` };
  } });
  const one = await k.ask('example', 'item', 'one');
  assert.equal(one.ok && (one.value as { title: string }).title, 'Page one');
  const locked = await k.ask('example', 'item', 'locked'), gone = await k.ask('example', 'item', 'gone');
  assert.deepEqual([!locked.ok && locked.code, !gone.ok && gone.code], ['sign-in', 'unavailable']);
  assert.deepEqual(asked, [['example', 'reader', 'item', 'one'], ['example', 'reader', 'item', 'locked'], ['example', 'reader', 'item', 'gone']]);
});

test('who is signed in: asked of a source that signs in in Shiori Desktop\'s window, by its account(); null without asking one that doesn\'t', async () => {
  const auth: Auth = { kind: 'window', unlocks: ['adult'], page: 'https://example.org/login', cookies: ['example.org'] };
  const WHO: Open = (h) => ({ ...(EXAMPLE(h, {}) as object), account: async () => {
    const who = await json(h, 'me') as { name?: string };
    return who.name ? { name: who.name } : null;
  } }) as never;
  let name: string | undefined = 'reader';
  const body = (url: string) => (url.endsWith('/me') ? (name ? { name } : {}) : {});
  const k = standIn({ manifests: [manifest({ auth }), manifest({ id: 'plain' }), manifest({ id: 'pasted', auth: { kind: 'cookies', unlocks: ['adult'], cookies: ['example.org'], asks: ['s'] } }),
    manifest({ id: 'mute', auth })], opens: { example: WHO, plain: WHO, pasted: WHO, mute: EXAMPLE }, body });
  assert.deepEqual(await k.ask('example', 'account'), { ok: true, value: { name: 'reader' } });
  name = undefined;
  assert.deepEqual(await k.ask('example', 'account'), { ok: true, value: null }, 'no one');
  assert.deepEqual([await k.ask('plain', 'account'), await k.ask('pasted', 'account')], [{ ok: true, value: null }, { ok: true, value: null }]);
  assert.deepEqual(k.opened, ['example', 'pasted'], 'one that signs in by pasting is asked too; one with no sign-in never opened');
  assert.deepEqual(await k.ask('mute', 'account'), { ok: true, value: null }, 'a source with no account() can\'t tell');
  assert.deepEqual(paths(k.sent), ['me', 'me', 'me']);
});

test('a sign-in kept in Shiori Desktop counts as signed in, with no name, where the site names no one or the source can\'t say', async () => {
  const auth: Auth = { kind: 'window', unlocks: ['adult'], page: 'https://example.org/login', cookies: ['example.org'] };
  const WHO: Open = (h) => ({ ...(EXAMPLE(h, {}) as object), account: async () => {
    const who = await json(h, 'me') as { name?: string };
    return who.name ? { name: who.name } : null;
  } }) as never;
  let name: string | undefined = 'reader';
  const kept = new Set(['example', 'mute', 'plain']);
  const k = standIn({ manifests: [manifest({ auth }), manifest({ id: 'mute', auth }), manifest({ id: 'plain' })], opens: { example: WHO, mute: EXAMPLE, plain: WHO },
    body: (url) => (url.endsWith('/me') ? (name ? { name } : {}) : {}), signedIn: (id) => kept.has(id) });
  assert.deepEqual(await k.ask('example', 'account'), { ok: true, value: { name: 'reader' } }, 'the name its site gives, where it gives one');
  name = undefined;
  assert.deepEqual(await k.ask('example', 'account'), { ok: true, value: { name: '' } }, 'its site names no one: signed in, with no name');
  assert.deepEqual(await k.ask('mute', 'account'), { ok: true, value: { name: '' } }, 'no account() to ask');
  assert.deepEqual(await k.ask('plain', 'account'), { ok: true, value: null }, 'no sign-in here to keep');
  kept.clear();
  assert.deepEqual([await k.ask('example', 'account'), await k.ask('mute', 'account')], [{ ok: true, value: null }, { ok: true, value: null }], 'none kept: no one');
});

test('signed in or out: an open source lets go of the tokens its pages earned, its cache, and the lists and page lists it keeps', async () => {
  const gate = { name: 'gate', url: 'https://example.org/gate', run: 'gate', routes: ['token'], earns: { from: 'token', header: 'x-token', on: ['api.example.org'], refused: [403] } };
  let tokens = 0;
  const KEEPS: Open = (h) => ({ ...(EXAMPLE(h, {}) as object),
    item: async (ref: string) => {
      const had = await h.cache.get('who');
      const who = had ?? (await json(h, `who/${ref}`), `read ${ref}`);
      await h.cache.set('who', who, 600);
      return { ref, title: String(who) };
    },
    pages: async (ref: string) => { await json(h, `pages/${ref}`); return [{ picture: `https://img.cdn.example.net/${ref}/1.png` }]; },
  }) as never;
  const k = standIn({ manifests: [manifest({ pages: [gate] })], opens: { example: KEEPS }, page: async () => ({ ok: true, value: `t${++tokens}` }) });
  const free = busy(k);
  const round = async () => {
    await k.ask('example', 'list', 'popular', null);
    await k.ask('example', 'item', 'a');
    await k.ask('example', 'length', 'a');
  };
  await round();
  await round();
  assert.deepEqual(paths(k.sent), ['list/popular', 'who/a', 'pages/a'], 'kept: asked once');
  k.installed.signed('example');
  await round();
  assert.deepEqual(paths(k.sent), ['list/popular', 'who/a', 'pages/a', 'list/popular', 'who/a', 'pages/a'], 'asked again');
  assert.deepEqual(k.sent.map((r) => r.headers['x-token']), ['t1', 't1', 't1', 't2', 't2', 't2'], 'a token earned again');
  assert.deepEqual(k.opened, ['example'], 'the same frame: nothing under way is broken');
  k.installed.signed('nope');
  free();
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

test('details each: a card asked for by its ref is answered alone, from the list kept; one the part lacks, none', async () => {
  const k = standIn({ manifests: [manifest({ spec: '1.1', details: 'each' })], opens: { example: EXAMPLE } });
  await k.ask('example', 'list', 'popular', null);
  const one = await k.ask('example', 'list', 'popular', null, 'b');
  assert.deepEqual(one.ok && (one.value as { items: { ref: string; details?: unknown }[] }).items.map((c) => [c.ref, c.details]), [['b', { numPages: 20, tags: [{ type: 'tag', name: 'x' }] }]]);
  assert.deepEqual(await k.ask('example', 'list', 'popular', null, 'gone'), { ok: true, value: { items: [], next: null } });
  assert.deepEqual(paths(k.sent), ['list/popular', 'details/b'], 'the list once, that card alone');
});

test('an item: a series with its roster of every part, or a work where a source of both kinds lists no chapters', async () => {
  const series = standIn({ manifests: [manifest()], opens: { example: EXAMPLE } });
  assert.deepEqual(await series.ask('example', 'item', 'one'), { ok: true, value: {
    ref: 'one', title: 'Item one', short: 'one', chapters: [{ ref: 'c0', title: '#1', locked: false, number: 1 }, { ref: 'c1', title: '#2', locked: false, number: 2 }], versions: { source: '1', spec: '1.1' } } });
  const both = standIn({ manifests: [manifest({ kind: 'both' })], opens: { example: (h) => ({ ...(EXAMPLE(h, {}) as object), chapters: undefined }) as never } });
  assert.deepEqual(await both.ask('example', 'item', 'w'), { ok: true, value: { ref: 'w', title: 'Item w', short: 'w', versions: { source: '1', spec: '1.1' } } });
});

test('a series\' languages are the ones its list can be asked in; asked in one, its chapters there, whatever was chosen', async () => {
  const m = manifest({ settings: [{ id: 'languages', name: 'Languages', kind: 'many', options: ['en', 'fr'], default: ['en'] }] });
  const SAYS: Open = (h) => ({ ...EXAMPLE(h, m as never), item: async (ref: string) => ({ ref, title: 'T', languages: ['en', 'fr', 'de'] }),
    chapters: async () => ({ items: (await h.setting('languages') as string[]).map((language) => ({ ref: `c-${language}`, number: 1, language, groups: ['G'], posted: 1700000000 })), next: null }) }) as never;
  const k = standIn({ manifests: [m], opens: { example: SAYS } });
  const said = async (...how: unknown[]) => { const r = await k.ask('example', 'item', 'one', ...how); return r.ok && r.value as { languages?: string[]; chapters: unknown[] }; };
  let mine: string[] | null = null;
  const every = standIn({ manifests: [m], opens: { example: SAYS }, setting: () => mine });
  const first = async (language?: string) => { const r = await every.ask('example', 'item', 'one', { first: language }); return r.ok && (r.value as { languages: string[]; chapters: { language: string }[] }); };
  mine = [];
  for (const [app, loaded] of [['fr', 'fr'], ['ko', 'en'], [undefined, 'en']] as const) {
    const got = await first(app);
    assert.deepEqual(got && [got.languages, got.chapters.map((c) => c.language)], [['en', 'fr'], [loaded]], `none chosen: every language listed, the one read first loaded (${app})`);
  }
  mine = ['en', 'fr'];
  every.installed.signed('example');
  assert.deepEqual((await first('fr') as { chapters: { language: string }[] }).chapters.map((c) => c.language), ['en', 'fr'], 'those chosen, all of them');
  const chosen = await said();
  assert.deepEqual(chosen && chosen.languages, ['en', 'fr'], 'one its list can\'t be asked in is left out');
  assert.deepEqual(chosen && chosen.chapters, [{ ref: 'c-en', title: '#1', locked: false, number: 1, language: 'en', groups: ['G'], posted: 1700000000 }]);
  const french = await said({ language: 'fr' });
  assert.deepEqual(french && french.chapters, [{ ref: 'c-fr', title: '#1', locked: false, number: 1, language: 'fr', groups: ['G'], posted: 1700000000 }]);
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
    { ref: 'c1', title: '#1', locked: false, number: 1, length: 6, extra: { t: 'c1' } }, { ref: 'c2', title: '#2', locked: true, number: 2 }], 'each chapter\'s count where the list says it, and its extra');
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
  assert.deepEqual(work.ok && [(work.value as { extra: unknown }).extra, (work.value as { versions: unknown }).versions], [{ t: 'item' }, { source: '1', spec: '1.1' }]);
  const working = standIn({ manifests: [keptManifest()], opens: { example: KEPT }, listed: [{ version: null, unreleased: true }] });
  const own = await working.ask('example', 'item', 'a');
  assert.deepEqual(own.ok && (own.value as { versions: unknown }).versions, { source: null, spec: '1.1' });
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

test('a key the main process keeps for a source\'s sign-in goes with its requests to the hosts its manifest names, and none goes where none is kept', async () => {
  const auth: Auth = { kind: 'key', unlocks: ['archive'], key: { setting: 'key', header: 'authorization', format: 'Key {key}', on: ['api.example.org'] } };
  const m = manifest({ kind: 'both', search: {}, auth, settings: [{ id: 'key', name: 'API key', kind: 'secret' }] });
  const asked: string[] = [];
  let kept: string | null = 'made-up-key';
  const k = standIn({ manifests: [m], opens: { example: EXAMPLE }, secret: (id, setting) => { asked.push(`${id} ${setting}`); return kept; } });
  await k.ask('example', 'list', 'popular', null);
  kept = null;
  await k.ask('example', 'list', 'latest', null);
  assert.deepEqual(k.sent.map((r) => r.headers.authorization ?? null), ['Key made-up-key', null], 'asked afresh for each request');
  assert.deepEqual(asked, ['example key', 'example key'], 'by the setting `auth.key` names');
});

test('what the person chose of a source\'s settings is asked of the host as the source reads it; changed, what it kept of before is let go', async () => {
  const m = manifest({ settings: [{ id: 'languages', name: 'Languages', kind: 'many', options: ['en', 'fr'], default: ['en'] }] });
  const SAYS: Open = (h) => ({ ...EXAMPLE(h, m as never), list: async () => { const { json } = await h.fetch(`https://api.example.org/list/${(await h.setting('languages') as string[]).join('+')}`, { as: 'json' }); return { items: json as never, next: null }; } });
  let chosen: string[] | null = null;
  const k = standIn({ manifests: [m], opens: { example: SAYS }, setting: () => chosen });
  const list = () => k.ask('example', 'list', 'popular', null);
  await list(); await list();
  chosen = ['fr', 'en'];
  k.installed.signed('example');
  await list();
  assert.deepEqual(paths(k.sent), ['list/en', 'list/fr+en']);
});

test('L2.2 a source keeps to the limits it declares for a person signed in once a sign-in is kept, and to its own once it goes', async () => {
  const basis = { from: 'published' as const, url: 'https://example.org/limits' };
  const auth: Auth = { kind: 'key', unlocks: ['limits'], key: { setting: 'key', header: 'authorization', on: ['api.example.org'] }, pace: { interval: 100, basis } };
  let key: string | null = null;
  const k = standIn({ manifests: [manifest({ pace: { interval: 5000, jitter: 0, images: 3, basis }, auth, settings: [{ id: 'key', name: 'API key', kind: 'secret' }] })], opens: { example: EXAMPLE }, secret: () => key });
  let kinds = 0;
  const gap = async () => {
    const from = k.sent.length;
    await k.ask('example', 'search', `q${++kinds}`, null); await k.ask('example', 'search', `q${++kinds}`, null);
    return k.sent[from + 1]!.at - k.sent[from]!.at;
  };
  const tuned = async () => { k.installed.signed('example'); await new Promise((resolve) => setTimeout(resolve, 5)); };
  assert.ok(await gap() >= 5000);
  key = 'made-up-key';
  await tuned();
  await k.ask('example', 'search', 'between', null);
  assert.ok(await gap() < 5000, 'its higher limits');
  key = null;
  await tuned();
  assert.ok(await gap() >= 5000);
});
