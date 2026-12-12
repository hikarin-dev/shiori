import test from 'node:test';
import assert from 'node:assert/strict';
import { Budget, Budgets, PictureCap, PRIORITY, bucketFits, type TrafficEntry } from '../budget.ts';
import { SourceError } from '../errors.ts';
import { VirtualClock } from '../testing/clock.ts';
import type { Bucket } from '../types.ts';

const basis = { from: 'measured', date: '2026-12-10' } as const;
function make(pace: Partial<{ interval: number; jitter: number; images: number; concurrency: number }> = {}, buckets: Bucket[] = [], most = 6) {
  const clock = new VirtualClock(0);
  const log: TrafficEntry[] = [];
  const cap = new PictureCap(most);
  const budget = new Budget('example', 'example', { interval: 1000, jitter: 0, images: 3, concurrency: 1, ...pace }, buckets, { clock, cap, log: (e) => log.push(e) });
  return { clock, log, cap, budget };
}
const page = new URL('https://example.org/list'), pic = new URL('https://img.example.org/1.jpg');
/** A request that takes `took` of the clock's time; the times it started are kept in `starts`. */
async function ask(k: ReturnType<typeof make>, starts: number[], o: { url?: URL; picture?: boolean; priority?: 1 | 2 | 3 | 4; took?: number; tag?: number[]; n?: number } = {}) {
  const release = await k.budget.turn(o.url ?? (o.picture ? pic : page), { priority: o.priority ?? PRIORITY.asked, picture: !!o.picture });
  starts.push(k.clock.now());
  if (o.tag && o.n !== undefined) o.tag.push(o.n);
  await k.clock.wait(o.took ?? 10).done;
  release();
  k.budget.answered(o.url ?? page, 'ok');
}

test('L2.2 the pace is a ceiling: requests start at least an interval apart', async () => {
  const k = make();
  const starts: number[] = [];
  await Promise.all([1, 2, 3, 4].map(() => ask(k, starts)));
  assert.deepEqual(starts, [0, 1000, 2000, 3000]);
});

test('L2.2 at most `concurrency` requests in flight, and `images` pictures', async () => {
  const k = make({ interval: 0, concurrency: 2 });
  const starts: number[] = [];
  await Promise.all([1, 2, 3, 4].map(() => ask(k, starts, { took: 500 })));
  assert.deepEqual(starts, [0, 0, 500, 500]);
  const pictures: number[] = [];
  await Promise.all([1, 2, 3, 4, 5].map(() => ask(k, pictures, { picture: true, took: 300 })));
  assert.deepEqual(pictures, [1000, 1000, 1000, 1300, 1300], 'three at once, and no interval between pictures');
});

test('L2.10 one number for the pictures in flight over every source', async () => {
  const clock = new VirtualClock(0);
  const budgets = new Budgets({ clock, cap: new PictureCap(2) });
  const pace = { interval: 0, jitter: 0, images: 3, concurrency: 1 };
  const a = budgets.for({ id: 'a' }, pace, []), b = budgets.for({ id: 'b' }, pace, []);
  const starts: [string, number][] = [];
  const one = async (budget: Budget, name: string) => {
    const release = await budget.turn(pic, { priority: PRIORITY.asked, picture: true });
    starts.push([name, clock.now()]);
    await clock.wait(100).done;
    release();
  };
  await Promise.all([one(a, 'a'), one(a, 'a'), one(b, 'b'), one(b, 'b')]);
  assert.deepEqual(starts, [['a', 0], ['a', 0], ['b', 100], ['b', 100]]);
});

test('L2.5 what the person waits for goes first', async () => {
  const k = make();
  const order: number[] = [], starts: number[] = [];
  const first = ask(k, starts);   // takes the turn at once
  const rest = [PRIORITY.extra, PRIORITY.download, PRIORITY.asked, PRIORITY.reader, PRIORITY.download]
    .map((priority, n) => ask(k, starts, { priority, tag: order, n }));
  await Promise.all([first, ...rest]);
  assert.deepEqual(order, [3, 2, 1, 4, 0], 'the reader, what was asked of Browse, downloads in the order asked, then extras');
});

test('L2.3 a bucket holds its own pace, and holds on the headers that say none are left', async () => {
  const bucket: Bucket = { match: 'api.example.org/servers/', perMinute: 20, hold: { remaining: 'x-left', resume: 'x-resume' }, basis };
  const k = make({ interval: 100 }, [bucket]);
  const fits = new URL('https://api.example.org/servers/1'), other = new URL('https://api.example.org/list');
  const inBucket: number[] = [], outside: number[] = [];
  await Promise.all([ask(k, inBucket, { url: fits }), ask(k, inBucket, { url: fits }), ask(k, outside, { url: other }), ask(k, outside, { url: other })]);
  assert.deepEqual(inBucket, [0, 3000], 'twenty a minute is one every three seconds');
  assert.deepEqual(outside, [100, 200], 'a request that fits no bucket goes at the pace alone');
  k.budget.answered(fits, 'ok', { headers: { 'x-left': '0', 'x-resume': '60' } });
  const after: number[] = [];
  const at = k.clock.now();
  await Promise.all([ask(k, after, { url: fits }), ask(k, after, { url: other })]);
  assert.deepEqual(after.sort((a, b) => a - b), [3100, at + 60_000], 'the bucket waits for the time named; the rest goes on at the pace');
});

test('L2.3 a bucket may name a method and the pattern a path fits, beside its host and its path\'s start', () => {
  const download = bucketFits({ match: 'api.example.org/galleries/', method: 'POST', path: '/galleries/{id}/download', perMinute: 2, basis });
  const at = (path: string) => new URL(`https://api.example.org${path}`);
  assert.equal(download(at('/galleries/12/download?format=zip'), 'POST'), true, 'a parameter the pattern doesn\'t name is ignored');
  assert.equal(download(at('/galleries/12/download/'), 'POST'), true);
  assert.equal(download(at('/galleries/12/download'), 'GET'), false, 'another method');
  assert.equal(download(at('/galleries/12'), 'POST'), false, 'another path');
  assert.equal(download(at('/galleries/12/pages/download'), 'POST'), false, 'a hole fits one segment');
  assert.equal(download(new URL('https://example.org/galleries/12/download'), 'POST'), false, 'another host');
  const any = bucketFits({ match: 'api.example.org/galleries/', perMinute: 15, basis });
  assert.equal(any(at('/galleries/12/download'), 'POST'), true, 'one that names neither fits every method and path under its start');
});

test('L2.3 a request is held by the first bucket it fits, in the order declared', async () => {
  const gallery: Bucket = { match: 'api.example.org/galleries/', method: 'GET', perMinute: 20, basis };
  const download: Bucket = { match: 'api.example.org/galleries/', method: 'POST', path: '/galleries/{id}/download', perMinute: 2, basis };
  const k = make({ interval: 0, concurrency: 4 }, [gallery, download]);
  const one = async (starts: number[], url: string, method: 'GET' | 'POST') => {
    const release = await k.budget.turn(new URL(url), { priority: PRIORITY.asked, picture: false, method });
    starts.push(k.clock.now());
    release();
  };
  const read: number[] = [], downloads: number[] = [];
  await Promise.all([
    one(read, 'https://api.example.org/galleries/1', 'GET'), one(downloads, 'https://api.example.org/galleries/1/download', 'POST'),
    one(read, 'https://api.example.org/galleries/2', 'GET'), one(downloads, 'https://api.example.org/galleries/2/download', 'POST'),
  ]);
  assert.deepEqual([read, downloads], [[0, 3000], [0, 30_000]], 'the gallery\'s limit and the download\'s, apart');
});

test('L2.6 a throttle holds everything, halves the pace, and the pace steps back after twenty clean answers', async () => {
  const k = make();
  const starts: number[] = [];
  await ask(k, starts);
  k.budget.answered(page, 'throttled', { status: 429, until: 45_000 });
  assert.deepEqual(k.budget.running, { interval: 2000, images: 1, slow: 2 });
  await Promise.all([ask(k, starts), ask(k, starts, { picture: true }), ask(k, starts)]);
  assert.deepEqual(starts, [0, 45_000, 45_000, 47_000], 'nothing before the time named, pictures included, then at half the pace');
  k.budget.answered(page, 'throttled', { status: 429 });
  assert.equal(k.budget.held, k.clock.now() + 30_000, 'thirty seconds where the answer names no time');
  assert.equal(k.budget.running.slow, 4);
  for (let i = 0; i < 4; i++) k.budget.answered(page, 'throttled');
  assert.equal(k.budget.running.slow, 8, 'to an eighth at most');
  for (let i = 0; i < 19; i++) k.budget.answered(page, 'ok');
  assert.equal(k.budget.running.slow, 8);
  k.budget.answered(page, 'ok');
  assert.equal(k.budget.running.slow, 4, 'one step back after twenty in a row');
  for (let i = 0; i < 40; i++) k.budget.answered(page, 'ok');
  assert.equal(k.budget.running.slow, 1, 'never faster than declared');
});

test('L2.7 a ban or a used-up quota stops the source until the person starts something again', async () => {
  const k = make();
  const starts: number[] = [];
  const first = ask(k, starts);
  const waiting = ask(k, starts);
  await first;
  k.budget.answered(page, 'banned', { status: 403 });
  await assert.rejects(waiting, (e) => e instanceof SourceError && e.code === 'banned');
  await assert.rejects(k.budget.turn(page, { priority: PRIORITY.reader, picture: false }), (e) => e instanceof SourceError && e.code === 'banned');
  assert.equal(k.budget.halted, 'banned');
  k.budget.resume();
  await ask(k, starts);
  assert.equal(starts.length, 2);
});

test('L2.11 each throttle, ban and slow answer is written to the traffic log, with the pace at the time', () => {
  const k = make();
  k.budget.answered(page, 'throttled', { status: 429, until: 5000 });
  k.budget.answered(page, 'ok', { took: 12_000 });
  k.budget.answered(page, 'quota', { status: 509 });
  assert.deepEqual(k.log, [
    { at: 0, budget: 'example', sign: 'throttled', status: 429, until: 5000, pace: { interval: 1000, images: 3, slow: 1 } },
    { at: 0, budget: 'example', sign: 'slow', took: 12_000, pace: { interval: 1000, images: 3, slow: 2 } },
    { at: 0, budget: 'example', sign: 'quota', status: 509, pace: { interval: 1000, images: 3, slow: 2 } },
  ]);
});

test('L2.1 S8.4 sources that share servers are one visitor: one pace, the slowest declared among them', async () => {
  const clock = new VirtualClock(0);
  const budgets = new Budgets({ clock, cap: new PictureCap(6) });
  const a = budgets.for({ id: 'a', shares: 'servers' }, { interval: 500, jitter: 0, images: 4, concurrency: 2 }, []);
  const b = budgets.for({ id: 'b', shares: 'servers' }, { interval: 1500, jitter: 0, images: 2, concurrency: 1 }, []);
  const c = budgets.for({ id: 'c' }, { interval: 100, jitter: 0, images: 3, concurrency: 1 }, []);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.deepEqual(a.running, { interval: 1500, images: 2, slow: 1 });
  a.answered(page, 'banned');
  assert.equal(b.halted, 'banned', 'one ban');
  assert.equal(c.halted, null);
});

test('L2.2 L2.3 while the person is signed in, the pace and the buckets declared for it are kept to in place of the source\'s own', async () => {
  const clock = new VirtualClock(0);
  const budgets = new Budgets({ clock, cap: new PictureCap(6) });
  const own = { interval: 1000, jitter: 0, images: 3, concurrency: 1 };
  const search: Bucket = { match: 'example.org/search', perMinute: 10, basis };
  const budget = budgets.for({ id: 'a' }, own, [search], { pace: { ...own, interval: 250 }, buckets: [{ ...search, perMinute: 20 }] });
  const starts: number[] = [];
  const one = async (url: URL) => { const release = await budget.turn(url, { priority: PRIORITY.asked, picture: false }); starts.push(clock.now()); release(); budget.answered(url, 'ok'); };
  const searched = new URL('https://example.org/search?q=a');
  await Promise.all([one(page), one(page)]);
  assert.deepEqual(starts, [0, 1000], 'signed out: its own pace');
  budget.signed('a', true);
  assert.deepEqual(budget.running, { interval: 250, images: 3, slow: 1 });
  starts.length = 0;
  await Promise.all([one(page), one(page), one(searched), one(searched)]);
  assert.deepEqual(starts.map((t) => t - starts[0]!), [0, 250, 500, 3500], 'signed in: its pace, and its bucket of 20 a minute');
  budget.signed('a', false);
  assert.deepEqual(budget.running, { interval: 1000, images: 3, slow: 1 }, 'signed out again: its own');
  const other = budgets.for({ id: 'b' }, own, []);
  other.signed('b', true);
  assert.deepEqual(other.running, { interval: 1000, images: 3, slow: 1 }, 'a source that declares nothing for it keeps its own');
});

test('L2.1 a shared budget keeps to the slowest of its sources, each as it stands signed in or out', async () => {
  const clock = new VirtualClock(0);
  const budgets = new Budgets({ clock, cap: new PictureCap(6) });
  const own = { interval: 1000, jitter: 0, images: 3, concurrency: 1 };
  const a = budgets.for({ id: 'a', shares: 'servers' }, own, [], { pace: { ...own, interval: 250 } });
  budgets.for({ id: 'b', shares: 'servers' }, { ...own, interval: 500 }, []);
  a.signed('a', true);
  assert.equal(a.running.interval, 500, 'b, signed out, is the slower');
});

test('L2.12 a `tell` is outside the pace, and capped at one for each picture fetched', async () => {
  const k = make();
  assert.equal(k.budget.mayTell(), false);
  await ask(k, [], { picture: true });
  assert.equal(k.budget.mayTell(), true);
  assert.equal(k.budget.mayTell(), false);
});
