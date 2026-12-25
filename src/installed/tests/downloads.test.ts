// downloads.test.ts — an installed source's galleries downloaded (../downloads.ts) on the runner's one queue, over the
// stand-ins of ./kit.ts: what the jobs channel hears, from the queue's report alone, and what the library then holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { manifest, png } from '../../sources/tests/kit.ts';
import type { Auth, Open } from '../../sources/types.ts';
import type { News } from '../downloads.ts';
import { json, paths, soon, standIn } from './kit.ts';
import { zipCreate } from '../../../app/js/zip.js';

// A source of works: a work's page list is one request saying how many pages it has, each page a plain address.
const WORKS: Open = (h) => ({
  list: async () => ({ items: [], next: null }),
  item: async (ref: string) => ({ ref, title: ref }),
  pages: async (ref: string) => Array.from({ length: await json(h, `pages/${ref}`) as number }, (_, i) => ({ picture: `https://img.cdn.example.net/${ref}/${i + 1}.png` })),
  derive: async () => ({ ref: 'x', title: 'x' }),
} as never);
const COUNTS: Record<string, number> = { w: 4, v: 3, y: 8 };
const body = (url: string) => (url.endsWith('.png') ? null : COUNTS[/\/pages\/(\w+)$/.exec(url)?.[1] ?? ''] ?? {});

function downloading(o: { status?: (url: string) => number | undefined; hold?: (url: string) => Promise<void> | undefined } = {}) {
  const k = standIn({ manifests: [manifest({ kind: 'works' })], opens: { example: WORKS }, body, ...o });
  // A gallery of the source, as Read or Download made it; `stored`: pages it has already, under the source's keys.
  const gallery = async (gid: string, ref: string, more: Record<string, unknown> = {}, stored: number[] = []) => {
    k.metas.set(gid, { source: 'example', sourceId: ref, ...more });
    for (const n of stored) await k.library.pages.put(gid, n, new Blob([png()], { type: 'image/png' }), { key: `example://${ref}/${n}.png`, mediaId: gid, existing: true });
  };
  const of = (gid: string) => k.said.filter((n) => n.gid === gid);
  const pictures = () => paths(k.sent).filter((p) => p.endsWith('.png'));
  return { ...k, gallery, of, pictures, downloads: k.reading.downloads };
}
const ended = (news: News[]) => news.filter((n) => n.status !== 'started' && n.status !== 'progress');

test('the pages stored already count from the first word with numbers; the bar moves as a page arrives, never back, and is whole only at its end', async () => {
  const k = downloading();
  await k.gallery('g1', 'w', {}, [1, 3]);
  await k.downloads.run({ galleryId: 'g1' });
  const all = k.of('g1');
  assert.deepEqual(k.kept, ['g1'], 'its gallery kept first');
  assert.deepEqual(all[0], { gid: 'g1', kind: 'download', status: 'started', labelKey: 'prog.starting' }, 'no numbers while its page count is a guess, and alone it waits for none');
  const news = all.filter((n) => n.status !== 'started');
  assert.deepEqual([news[0]!.done, news[0]!.skipped, news[0]!.total], [2, 2, 4], 'the first word with numbers counts what was there');
  assert.deepEqual(news.map((n) => n.skipped), news.map(() => 2), 'and every word after says so');
  assert.deepEqual(k.pictures(), ['w/2.png', 'w/4.png'], 'only what was missing fetched');
  const fill = news.map((n) => n.fraction!);
  assert.deepEqual(fill, [...fill].sort((a, b) => a - b), `it never moves back: ${fill.join(', ')}`);
  assert.ok(news.some((n) => n.status === 'progress' && n.total && n.fraction! * n.total > n.done! && n.fraction! < (n.done! + 1) / n.total),
    'a page still arriving moves it');
  assert.ok(fill.slice(0, -1).every((f) => f < 1), 'whole only at its end');
  assert.deepEqual(ended(news), [{ gid: 'g1', kind: 'download', status: 'done', done: 4, total: 4, skipped: 2, fraction: 1 }]);
  assert.deepEqual([...k.shelves.get('g1')!.keys()].sort(), [1, 2, 3, 4]);
  assert.equal(k.metas.get('g1')!.numPages, 4, 'a gallery made without its page count is given the page list\'s');
  assert.ok(k.told.some((e) => (e as { pageNum: number }).pageNum === 2), 'each page told as any page arriving is');
});

test('a gallery with its page count says it from the first word, and keeps it', async () => {
  const k = downloading();
  await k.gallery('g1', 'w', { numPages: 4 });
  const mutate = k.library.galleries.mutate;
  let changed = 0;
  k.library.galleries.mutate = async (...args) => { changed++; return mutate(...args); };
  await k.downloads.run({ galleryId: 'g1' });
  assert.deepEqual([k.of('g1')[0]!.total, changed, ended(k.of('g1'))[0]!.status], [4, 0, 'done']);
});

test('from a page on: those pages alone, counted as the job; an overwrite is of the whole gallery', async () => {
  const k = downloading();
  await k.gallery('g1', 'y', {}, [1, 2]);
  await k.downloads.run({ galleryId: 'g1', from: 7 });
  assert.deepEqual(k.pictures(), ['y/7.png', 'y/8.png']);
  assert.deepEqual([ended(k.of('g1'))[0]!.done, ended(k.of('g1'))[0]!.total], [2, 2]);
  assert.equal(k.metas.get('g1')!.numPages, undefined, 'a part\'s count is never taken for the gallery\'s');
  await k.downloads.run({ galleryId: 'g1' });
  assert.deepEqual([...k.shelves.get('g1')!.keys()].sort(), [1, 2, 3, 4, 5, 6, 7, 8], 'downloaded whole after');
  await k.gallery('g2', 'v', {}, [1]);
  await k.downloads.run({ galleryId: 'g2', from: 3, overwrite: true });
  assert.deepEqual(k.pictures().filter((p) => p.startsWith('v/')), ['v/1.png', 'v/2.png', 'v/3.png']);
});

test('stopped part-way it ends cancelled, what was arriving stored; started again its first word says where it stands, and it ends whole', async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let holding = true;
  // (Every page from the third on waits until released: those asked by then are arriving as it stops.)
  const k = downloading({ hold: (url) => (holding && Number(/\/(\d+)\.png$/.exec(url)?.[1]) >= 3 ? held : undefined) });
  await k.gallery('g1', 'y', { numPages: 8 });
  const first = k.downloads.run({ galleryId: 'g1' });
  await soon(() => k.pictures().includes('y/3.png') && k.shelves.get('g1')?.size === 2);
  k.downloads.stop('g1');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(ended(k.of('g1')), [], 'not ended while pages of it arrive');
  const arriving = k.pictures().length;
  assert.ok(arriving < 8, 'stopped part-way');
  holding = false;
  release();
  await first;
  assert.deepEqual(ended(k.of('g1')), [{ gid: 'g1', kind: 'download', status: 'cancelled' }]);
  assert.equal(k.shelves.get('g1')!.size, arriving, 'the pages arriving as it stopped are stored by then');
  assert.equal(k.pictures().length, arriving, 'nothing more asked');

  const before = k.said.length;
  await k.downloads.run({ galleryId: 'g1' });
  const again = k.said.slice(before);
  assert.deepEqual([again[0]!.status, again[0]!.done, again[0]!.total], ['progress', arriving, 8], 'its first word: where it stands');
  assert.deepEqual(ended(again), [{ gid: 'g1', kind: 'download', status: 'done', done: 8, total: 8, skipped: arriving, fraction: 1 }]);
  assert.deepEqual(new Set(k.pictures()).size, k.pictures().length, 'no page asked twice');
});

test('a stop before its job reaches the queue ends it cancelled, nothing asked', async () => {
  const k = downloading();
  await k.gallery('g1', 'w');
  const running = k.downloads.run({ galleryId: 'g1' });
  k.downloads.stop('g1');
  await running;
  assert.deepEqual([ended(k.of('g1')).map((n) => n.status), k.pictures()], [['cancelled'], []]);
});

test('its gallery deleted meanwhile, it ends cancelled, nothing thrown', async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const k = downloading({ hold: (url) => (url.endsWith('/w/2.png') ? held : undefined) });
  await k.gallery('g1', 'w', { numPages: 4 });
  const running = k.downloads.run({ galleryId: 'g1' });
  await soon(() => k.pictures().includes('w/2.png'));
  k.metas.delete('g1');
  release();
  await running;
  assert.deepEqual(ended(k.of('g1')).map((n) => n.status), ['cancelled']);
  // And one deleted before it starts.
  await k.downloads.run({ galleryId: 'gone' });
  assert.deepEqual(ended(k.of('gone')), [{ gid: 'gone', kind: 'download', status: 'cancelled' }]);
});

test('pages that failed end it with how many are left; started again, it fetches them and ends whole', async () => {
  let failing = true;
  const k = downloading({ status: (url) => (failing && url.endsWith('/w/2.png') ? 500 : undefined) });
  await k.gallery('g1', 'w', { numPages: 4 });
  await k.downloads.run({ galleryId: 'g1' });
  assert.deepEqual(ended(k.of('g1')).map(({ status, done, total, errorKey, errorArgs }) => ({ status, done, total, errorKey, errorArgs })),
    [{ status: 'error', done: 3, total: 4, errorKey: 'err.download_left', errorArgs: { n: 1 } }]);
  failing = false;
  const before = k.said.length;
  await k.downloads.run({ galleryId: 'g1' });
  const again = k.said.slice(before);
  assert.deepEqual([again[0]!.done, ended(again).map((n) => n.status)], [3, ['done']]);
  assert.deepEqual([...k.shelves.get('g1')!.keys()].sort(), [1, 2, 3, 4]);
});

test('a code the source stopped on is said in its words', async () => {
  const k = downloading({ status: (url) => (url.endsWith('/pages/w') ? 401 : undefined) });
  await k.gallery('g1', 'w', { numPages: 4 });
  await k.downloads.run({ galleryId: 'g1' });
  assert.deepEqual(ended(k.of('g1')).map(({ status, errorKey }) => ({ status, errorKey })), [{ status: 'error', errorKey: 'browse.err.sign-in' }]);
});

test('overwritten: each page stored over its old copy, and the copies an earlier download stored under other keys go once it is whole', async () => {
  const k = downloading();
  await k.gallery('g1', 'w', { numPages: 4 }, [1, 2]);
  await k.library.pages.put('g1', 3, new Blob([png()], { type: 'image/png' }), { key: 'local://g1/3.jpg', mediaId: 'g1', existing: true });
  await k.downloads.run({ galleryId: 'g1', overwrite: true });
  assert.deepEqual([k.of('g1')[0]!.done, k.pictures()], [0, ['w/1.png', 'w/2.png', 'w/3.png', 'w/4.png']], 'every page again');
  assert.deepEqual([...k.copies.get('g1')!].sort(), ['example://w/1.png', 'example://w/2.png', 'example://w/3.png', 'example://w/4.png']);
  assert.equal(ended(k.of('g1'))[0]!.status, 'done');
});

test('galleries started one after another are each a job of their own, in that order: one waits its turn and says so', async () => {
  const k = downloading();
  await k.gallery('g1', 'w', { numPages: 4 });
  await k.gallery('g2', 'v', { numPages: 3 });
  // (The first slowest to keep: each still takes its place as started.)
  const keep = k.library.galleries.keep;
  k.library.galleries.keep = async (gid) => { if (gid === 'g1') await new Promise((resolve) => setTimeout(resolve, 50)); return keep(gid); };
  await Promise.all([k.downloads.run({ galleryId: 'g1' }), k.downloads.run({ galleryId: 'g2' })]);
  assert.deepEqual(paths(k.sent).filter((p) => p.startsWith('pages/')), ['pages/w', 'pages/v']);
  assert.equal(k.of('g2')[0]!.labelKey, 'prog.waiting_download');
  assert.deepEqual([ended(k.of('g1'))[0]!.status, ended(k.of('g2'))[0]!.status], ['done', 'done']);
  // Each gallery's words are its own.
  assert.ok(k.of('g2').every((n) => n.total === 3));
});

test('a work its source gives as one file once signed in is had so, its pictures in the natural order of their names', async () => {
  const auth: Auth = { kind: 'key', unlocks: ['archive'], key: { setting: 'key', header: 'authorization', on: ['api.example.org'] } };
  const zip = zipCreate([['10.png', 10], ['2.png', 2], ['1.png', 1], ['meta.json', 0]].map(([name, n]) => ({ name, data: n ? png(n as number, 1) : new Uint8Array(3) })));
  let key: string | null = 'made-up-key', session: boolean | null = false, account: string | null = null;
  const ARCHIVED: Open = (h, m) => ({ ...WORKS(h, m), pages: async (ref: string) => [1, 2, 3].map((n) => ({ picture: `https://img.cdn.example.net/${ref}/${n}.png` })),
    archive: async (ref: string) => ({ url: `https://img.cdn.example.net/${ref}.zip` }), account: async () => (account ? { name: account } : null) });
  const run = async (signIn: Auth) => {
    const k = standIn({ manifests: [manifest({ kind: 'works', auth: signIn, ...(signIn.key ? { settings: [{ id: 'key', name: 'API key', kind: 'secret' }] } : {}) })], opens: { example: ARCHIVED },
      secret: () => key, signedIn: () => session, bytes: (url) => (url.endsWith('.zip') ? zip : undefined) });
    k.metas.set('g1', { source: 'example', sourceId: 'w' });
    await k.reading.downloads.run({ galleryId: 'g1' });
    return { asked: paths(k.sent).filter((p) => /zip|png/.test(p)), widths: await Promise.all([...k.shelves.get('g1')!].map(async ([, { image }]) => new DataView(await image.arrayBuffer()).getUint32(16))) };
  };
  assert.deepEqual(await run(auth), { asked: ['w.zip'], widths: [1, 2, 10] });
  key = null;
  assert.deepEqual((await run(auth)).asked, ['w/1.png', 'w/2.png', 'w/3.png'], 'page by page with no key');
  const window: Auth = { kind: 'window', unlocks: ['archive'], page: 'https://example.org/login', cookies: ['example.org'] };
  assert.deepEqual((await run(window)).asked.length, 3, 'or signed out');
  session = true;
  assert.deepEqual((await run(window)).asked, ['w.zip'], 'signed in');
  session = null;
  assert.deepEqual((await run(window)).asked.length, 3, 'where the host can\'t tell, the site says no one is');
  account = 'someone';
  assert.deepEqual((await run(window)).asked, ['w.zip'], '…or who is');
});

// A source whose pictures come in two qualities (S6.4), its site's reader showing the lighter.
const TWO: Open = (h) => ({ ...WORKS(h, undefined as never),
  pages: async (ref: string) => { const q = String(await h.setting('quality')); return Array.from({ length: 3 }, (_, i) => ({ picture: `https://img.cdn.example.net/${q}/${ref}/${i + 1}.png` })); } } as never);
function qualities(chosen: string | null = null) {
  const m = manifest({ kind: 'works', settings: [{ id: 'quality', name: 'Picture quality', kind: 'one', options: [{ id: 'original', name: 'Original' }, { id: 'light', name: 'Light' }], default: 'light' }] });
  const state = { chosen };
  const k = standIn({ manifests: [m], opens: { example: TWO }, body, setting: () => state.chosen, choose: (_id, _setting, value) => { state.chosen = value as string; return true; } });
  const read = async (gid: string, page: number) => { await (await k.reading.around('example', gid, page, 0))!.arrived; };
  const asked = () => paths(k.sent.splice(0));
  k.metas.set('g1', { source: 'example', sourceId: 'w' });
  return { ...k, state, read, asked, downloads: k.reading.downloads, says: async (...args: unknown[]) => { const r = await k.ask('example', 'quality', ...args); return r.ok && r.value; } };
}

test('a gallery is read in the quality of the site\'s own reader, and on in the quality its pages have, whatever is chosen later', async () => {
  const k = qualities();
  await k.read('g1', 1);
  assert.deepEqual(k.asked(), ['light/w/1.png']);
  assert.equal(k.metas.get('g1')!.quality, undefined, 'the reader\'s own needs no mark');
  k.state.chosen = 'original';
  await k.read('g1', 2);
  assert.ok(k.asked().includes('light/w/2.png'), 'one with pages goes on in theirs');
  k.metas.set('g2', { source: 'example', sourceId: 'v' });
  await k.read('g2', 1);
  assert.ok(k.asked().includes('original/v/1.png'), 'one with none is read in the one chosen');
  assert.equal(k.metas.get('g2')!.quality, 'original');
});

test('downloaded in another quality than its pages have, every page is stored again and the gallery is then in that one; in the same, only what is missing', async () => {
  const k = qualities();
  await k.read('g1', 1);
  k.asked();
  await k.downloads.run({ galleryId: 'g1', quality: 'light' });
  assert.deepEqual(k.asked(), ['light/w/2.png', 'light/w/3.png']);
  await k.downloads.run({ galleryId: 'g1', quality: 'original' });
  assert.deepEqual(k.asked(), ['original/w/1.png', 'original/w/2.png', 'original/w/3.png']);
  assert.equal(k.metas.get('g1')!.quality, 'original');
  assert.deepEqual(await k.says('g1'), { options: [{ id: 'original', name: 'Original' }, { id: 'light', name: 'Light' }], chosen: null, held: 'original' });
});

test('one with translations keeps its quality, unless replacing them was agreed to (overwrite)', async () => {
  const k = qualities();
  await k.read('g1', 1);
  k.asked();
  k.metas.get('g1')!.translated = true;
  await k.downloads.run({ galleryId: 'g1', quality: 'original' });
  assert.deepEqual(k.asked(), ['light/w/2.png', 'light/w/3.png']);
  assert.equal(k.metas.get('g1')!.quality, undefined);
  await k.downloads.run({ galleryId: 'g1', quality: 'original', overwrite: true });
  assert.deepEqual(k.asked(), ['original/w/1.png', 'original/w/2.png', 'original/w/3.png']);
  assert.equal(k.metas.get('g1')!.quality, 'original');
});

test('a quality remembered is every download\'s from then on; one asked for with a download comes before it', async () => {
  const k = qualities();
  assert.deepEqual([(await k.says(null) as { chosen: unknown }).chosen, (await k.says(null, 'original') as { chosen: unknown }).chosen], [null, 'original']);
  await k.downloads.run({ galleryId: 'g1' });
  assert.deepEqual([...new Set(k.asked().map((p) => p.split('/')[0]))], ['original']);
  k.metas.set('g2', { source: 'example', sourceId: 'v' });
  await k.downloads.run({ galleryId: 'g2', quality: 'light' });
  assert.deepEqual([...new Set(k.asked().map((p) => p.split('/')[0]))], ['light']);
});
