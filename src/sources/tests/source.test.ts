import test from 'node:test';
import assert from 'node:assert/strict';
import { PRIORITY } from '../budget.ts';
import { SourceError } from '../errors.ts';
import type { Calls, Handles, Item, Open } from '../types.ts';
import { png, sourceOver, type Reply } from './kit.ts';

const code = async (work: Promise<unknown>) => { try { await work; return 'none'; } catch (e) { return (e as SourceError).code; } };
const json = (value: unknown): Reply => ({ body: JSON.stringify(value), headers: { 'content-type': 'application/json' } });
const item = (more: Partial<Item> = {}): Item => ({ ref: 'a1', title: 'A title', ...more });
// A source with the calls every one must have, and whatever a test adds.
const source = (more: (h: Handles) => Partial<Calls>): Open => (h) => ({
  list: async () => ({ items: [item()], next: null }),
  item: async (ref) => item({ ref }),
  pages: async () => [{ picture: 'https://example.org/1.png' }],
  derive: (kept) => item(kept as Partial<Item>),
  ...more(h),
});

test('a call is answered by the source in its frame, with what it asked of the site on the way', async () => {
  const k = await sourceOver(source((h) => ({
    item: async (ref) => {
      const { json: got } = await h.fetch(`https://api.example.org/title/${ref}`, { as: 'json' });
      return item({ ref, title: (got as { title: string }).title });
    },
  })), () => json({ title: 'From the site' }));
  assert.deepEqual(await k.source.item('a1'), { ref: 'a1', title: 'From the site' });
  assert.deepEqual(k.sent.map((s) => s.url), ['https://api.example.org/title/a1']);
  assert.deepEqual([...k.source.has].sort(), ['derive', 'item', 'list', 'pages']);
  k.close();
});

test('L3.1 an answer that doesn\'t fit the model fails the call as changed, and one that does is handed on without what the library doesn\'t know', async () => {
  const k = await sourceOver(source(() => ({
    item: async (ref) => (ref === 'bad' ? { ref, title: 5 } : { ref, title: 'T', sparkle: true, status: 'resting' }) as unknown as Item,
  })), () => ({}));
  assert.equal(await code(k.source.item('bad')), 'changed');
  assert.deepEqual(await k.source.item('a1'), { ref: 'a1', title: 'T' });
  assert.deepEqual(k.findings.map((f) => [f.call, f.at, f.fatal]), [['item', 'item.title', true], ['item', 'item.sparkle', false], ['item', 'item.status', false]]);
  k.close();
});

test('L7.1 an error keeps its code across the frame, and one with none is changed', async () => {
  const k = await sourceOver(source((h) => ({
    item: async (ref) => {
      if (ref === 'gone') await h.fetch('https://example.org/gone');
      if (ref === 'own') throw Object.assign(new Error('only the source can tell'), { code: 'sign-in' });
      if (ref === 'bug') (undefined as unknown as { x: { y: number } }).x.y++;
      if (ref === 'seen') { try { await h.fetch('https://example.org/gone'); } catch (e) { return item({ ref, title: `${(e as SourceError).code} ${(e as SourceError).status}` }); } }
      return item({ ref });
    },
  })), () => ({ status: 404 }));
  assert.equal(await code(k.source.item('gone')), 'not-found');
  assert.equal(await code(k.source.item('own')), 'sign-in');
  assert.equal(await code(k.source.item('bug')), 'changed');
  assert.equal((await k.source.item('seen')).title, 'not-found 404', 'a handle\'s error carries its code and its status to the source');
  k.close();
});

test('L2.9 a list\'s answer is kept five minutes, and a page list serves the reading that follows', async () => {
  let asked = 0;
  const k = await sourceOver(source(() => ({
    list: async (kind, next) => ({ items: [item({ title: `${kind} ${++asked}` })], next: next === null ? 2 : null }),
    pages: async () => { asked++; return [{ picture: 'https://example.org/1.png' }]; },
  })), () => ({}));
  const first = await k.source.list('popular');
  first.items[0]!.title = 'changed by whoever was handed it';
  assert.equal((await k.source.list('popular')).items[0]!.title, 'popular 1', 'kept, and not what a caller made of it');
  assert.equal((await k.source.list('popular', 2)).items[0]!.title, 'popular 2', 'another part is another answer');
  assert.equal((await k.source.list('popular', null, undefined, { fresh: true })).items[0]!.title, 'popular 3', 'asked again where the person asks again');
  await k.clock.wait(5 * 60_000).done;
  assert.equal((await k.source.list('popular')).items[0]!.title, 'popular 4', 'and after five minutes');
  assert.equal(await code(k.source.list('nowhere')), 'changed', 'a list the manifest doesn\'t name is never asked');
  asked = 0;
  await k.source.pages('a1');
  await k.source.pages('a1');
  assert.equal(asked, 1);
  k.close();
});

test('S3.12 a call that makes no request can ask for nothing', async () => {
  const k = await sourceOver(source((h) => ({
    derive: (kept) => { void h.fetch('https://example.org/x').catch(() => {}); return item(kept as Partial<Item>); },
    shortId: (ref) => ref.slice(0, 8),
    moved: (ref) => (ref === 'old' ? 'new' : ref === '123' ? { series: 'a1', match: { number: 12, language: 'en', posted: 1_700_000_000 } }
      : ref === 'bad' ? { series: 'a1', match: { kind: 'volume' } } as never : null),
  })), () => ({}));
  assert.deepEqual(await k.source.derive({ ref: 'z9' }), { ref: 'z9', title: 'A title' });
  assert.equal(k.sent.length, 0, 'what it asked for was refused');
  assert.equal(await k.source.shortId('0123456789abcdef'), '01234567');
  assert.equal(await k.source.moved('old', null), 'new');
  assert.equal(await k.source.moved('same', null), null);
  assert.deepEqual(await k.source.moved('123', null), { series: 'a1', match: { number: 12, language: 'en', posted: 1_700_000_000 } }, 'what finds it in its series\' list');
  assert.equal(await code(k.source.moved('bad', null)), 'changed', 'a match says the number it finds');
  k.close();
});

test('what the manifest can say needs no call: a link, what an address is, a short id', async () => {
  const k = await sourceOver(source(() => ({})), () => ({}));
  assert.equal(await k.source.link('a1'), 'https://example.org/title/a1');
  assert.deepEqual(await k.source.reads('https://www.example.org/title/a1/?from=home#top'), { ref: 'a1' });
  assert.equal(await k.source.reads('https://example.org/about'), null);
  assert.equal(await k.source.shortId('a1'), 'a1');
  k.close();
});

test('a picture that is a plain address needs no code; a source with `page` is handed every page\'s picture as it answered it', async () => {
  const plain = await sourceOver(source(() => ({})), () => ({ body: png(10, 20) }));
  const [page] = await plain.source.pages('a1');
  const picture = await plain.source.pagePicture(page!, { priority: PRIORITY.download });
  assert.deepEqual([picture.type, picture.width, picture.height], ['image/png', 10, 20]);
  plain.close();

  const own = await sourceOver(source((h) => ({
    pages: async () => [{ picture: { n: 1, key: 'k' } }],
    page: async (picture) => {
      const got = await h.picture(`https://a.cdn.example.net/${(picture as { n: number }).n}.png`);
      return { ...got, type: 'image/jpeg', width: 1 };   // whatever it says of the picture, the bytes are read
    },
  })), () => ({ body: png(30, 40) }));
  const [scrambled] = await own.source.pages('a1');
  const answer = await own.source.pagePicture(scrambled!);
  assert.deepEqual([answer.type, answer.width, answer.height, own.sent[0]!.url], ['image/png', 30, 40, 'https://a.cdn.example.net/1.png']);
  own.close();
});

test('`h.cache` keeps a small value a while, and `h.setting` answers what the person chose, never a secret', async () => {
  const k = await sourceOver(source((h) => ({
    item: async (ref) => {
      if (ref === 'secret') return item({ ref, title: String(await h.setting('key')) });
      let server = await h.cache.get('server');
      if (!server) { server = (await h.fetch('https://api.example.org/server', { as: 'json' })).json!; await h.cache.set('server', server, 60); }
      return item({ ref, title: `${String(server)} ${String(await h.setting('quality'))} ${String(await h.setting('saver'))}` });
    },
  })), () => json('s1'), {
    settings: [{ id: 'quality', name: 'Quality', kind: 'one', options: ['full', 'small'], default: 'full' }, { id: 'saver', name: 'Saver', kind: 'toggle' }, { id: 'key', name: 'Key', kind: 'secret' }],
  }, { settings: { saver: true } });
  assert.equal((await k.source.item('a1')).title, 's1 full true');
  await k.source.item('a2');
  assert.equal(k.sent.length, 1, 'the second call found it kept');
  await k.clock.wait(61_000).done;
  await k.source.item('a3');
  assert.equal(k.sent.length, 2, 'and not after its time');
  assert.equal(await code(k.source.item('secret')), 'changed');
  k.close();
});

test('L2.5 a call\'s requests stand in line where the call does', async () => {
  const k = await sourceOver(source((h) => ({
    item: async (ref) => { await h.fetch(`https://example.org/${ref}`); return item({ ref }); },
  })), () => ({ took: 10 }));
  const order = Promise.all([
    k.source.item('first'),
    k.source.item('download', undefined, { priority: PRIORITY.download }),
    k.source.item('extra', undefined, { priority: PRIORITY.extra }),
    k.source.item('reader', undefined, { priority: PRIORITY.reader }),
  ]);
  await order;
  assert.deepEqual(k.sent.map((s) => s.url.split('/').pop()), ['first', 'reader', 'download', 'extra']);
  k.close();
});

test('a series\' whole roster: every part of the chapter list, and no more', async () => {
  const k = await sourceOver(source(() => ({
    chapters: async (_ref, next) => ({ items: [{ ref: `c${Number(next ?? 0)}`, number: Number(next ?? 0) + 1 }], next: Number(next ?? 0) < 2 ? Number(next ?? 0) + 1 : null }),
  })), () => ({}));
  assert.deepEqual((await k.source.roster(item())).map((c) => c.ref), ['c0', 'c1', 'c2']);
  assert.deepEqual(await k.source.roster(item({ chapters: [{ ref: 'own' }] })), [{ ref: 'own' }], 'the item\'s own, where its answer lists them');
  const endless = await sourceOver(source(() => ({ chapters: async () => ({ items: [{ ref: 'c' }], next: 1 }) })), () => ({}));
  assert.equal(await code(endless.source.roster(item())), 'changed');
  k.close(); endless.close();
});
