import test from 'node:test';
import assert from 'node:assert/strict';
import type { Outgoing } from '../gate.ts';
import { Queue, type Job, type Progress, type QueueHost, type Unit } from '../queue.ts';
import type { Chapter, Item, Manifest, Open, PictureAnswer } from '../types.ts';
import { png, sourceOver, type Reply } from './kit.ts';

// A series source: a chapter's page list is one request, and each page a plain address.
const open: Open = (h) => ({
  list: async () => ({ items: [], next: null }),
  item: async (ref) => {
    const { json } = await h.fetch(`https://api.example.org/series/${ref}`, { as: 'json' });
    return json as unknown as Item;
  },
  pages: async (ref) => {
    const { json } = await h.fetch(`https://api.example.org/pages/${ref}`, { as: 'json' });
    return (json as string[]).map((picture) => ({ picture }));
  },
  derive: (kept) => kept as unknown as Item,
});
const pictures = (ref: string, n: number, token = '') => Array.from({ length: n }, (_, i) => `https://a.cdn.example.net/${ref}/${i + 1}.png${token}`);
const site = (counts: Record<string, number>, more: (request: Outgoing, n: number) => Reply | undefined = () => undefined) => (request: Outgoing, n: number): Reply => {
  const special = more(request, n);
  if (special) return special;
  const ref = /\/pages\/(.+)$/.exec(request.url)?.[1];
  if (ref) return counts[ref] === undefined ? { status: 404 } : { body: JSON.stringify(pictures(ref, counts[ref]!)) };
  return { body: png(), headers: { 'content-length': String(png().length) }, took: 10 };
};

async function queueOver(script: (request: Outgoing, n: number) => Reply, more: Partial<Manifest> = {}, archive?: QueueHost['archive'], opens = open) {
  const k = await sourceOver(opens, script, { refs: { item: { link: '{home}/title/{ref}' }, chapter: {} }, ...more });
  const shelves = new Map<string, Map<number, string>>();
  const reports: Progress[] = [];
  const roster: { written: Chapter[][]; counted: [string, number][]; gone: boolean } = { written: [], counted: [], gone: false };
  const queue = new Queue({
    clock: k.clock,
    source: async () => k.source,
    store: {
      stored: async (gallery) => new Set(shelves.get(gallery)?.keys()),
      store: async (gallery, n, key, _picture: PictureAnswer) => { shelves.set(gallery, (shelves.get(gallery) ?? new Map()).set(n, key)); },
      counted: async (gallery, pages) => { roster.counted.push([gallery, pages]); },
    },
    series: {
      write: async (_gallery, _item, chapters) => { roster.written.push(chapters); },
      counted: async (_gallery, chapter, pages) => { roster.counted.push([chapter, pages]); },
      exists: async () => !roster.gone,
    },
    ...(archive ? { archive } : {}),
    report: (progress) => reports.push(progress),
  });
  const ended = (id: string) => new Promise<Progress>((resolve) => {
    const look = () => {
      const last = queue.progress(id);
      if (last && ['done', 'failed', 'stopped'].includes(last.state)) resolve(last); else setTimeout(look, 1);
    };
    look();
  });
  const fetched = () => k.sent.filter((s) => s.url.includes('.cdn.')).map((s) => s.url.replace('https://a.cdn.example.net/', ''));
  const listed = () => k.sent.filter((s) => s.url.includes('/pages/')).map((s) => s.url.split('/pages/')[1]);
  return { ...k, queue, shelves, reports, roster, ended, fetched, listed };
}
const chapter = (ref: string, more: Partial<Unit> = {}): Unit => ({ gallery: ref, ref, of: 'chapter', ...more });
const job = (id: string, units: Unit[], more: Partial<Job> = {}): Job => ({ id, source: 'example', units, ...more });

test('L5.1 L5.7 a download skips the pages already stored, and its bar starts where it stands', async () => {
  const k = await queueOver(site({ c1: 5 }));
  k.shelves.set('c1', new Map([[1, 'old'], [2, 'old'], [4, 'old']]));
  await k.queue.download(job('j', [chapter('c1', { pages: 5 })]));
  assert.deepEqual([k.reports[0]!.pages, k.reports[0]!.fraction], [{ done: 3, of: 5, sure: true }, 0.6], 'the first report counts what was there');
  const last = await k.ended('j');
  assert.deepEqual(k.fetched(), ['c1/3.png', 'c1/5.png']);
  assert.deepEqual([last.state, last.pages, last.fraction, last.units], ['done', { done: 5, of: 5, sure: true }, 1, { done: 1, of: 1 }]);
  assert.equal(k.shelves.get('c1')!.get(3), 'example://c1/3.png', 'L6.3 a page\'s key ends with its number and its picture\'s real type');
  assert.equal(k.shelves.get('c1')!.get(1), 'old');
  k.close();
});

test('L5.1 a unit wanted from a page on: what comes before is neither fetched nor counted', async () => {
  const q = await queueOver(site({ a: 6, b: 2 }));
  q.shelves.set('a', new Map([[1, 'k1'], [5, 'k5']]));
  await q.queue.download({ id: 'j', source: 'example', units: [{ gallery: 'a', ref: 'a', of: 'chapter', pages: 6, from: 4 }, { gallery: 'b', ref: 'b', of: 'chapter', pages: 2 }] });
  assert.deepEqual(q.reports[0]!.pages, { done: 1, of: 5, sure: true }, 'pages 4 to 6, one of them here, and the two of b');
  const last = await q.ended('j');
  assert.deepEqual([last.state, last.pages], ['done', { done: 5, of: 5, sure: true }]);
  assert.deepEqual(q.fetched(), ['a/4.png', 'a/6.png', 'b/1.png', 'b/2.png']);
});

test('L5.1 overwriting stores each page over its old copy', async () => {
  const k = await queueOver(site({ c1: 3 }));
  k.shelves.set('c1', new Map([[1, 'old'], [2, 'old'], [3, 'old']]));
  await k.queue.download(job('j', [chapter('c1')], { overwrite: true }));
  assert.equal(k.reports[0]!.pages.done, 0);
  await k.ended('j');
  assert.deepEqual(k.fetched(), ['c1/1.png', 'c1/2.png', 'c1/3.png']);
  assert.deepEqual([...k.shelves.get('c1')!.values()], ['example://c1/1.png', 'example://c1/2.png', 'example://c1/3.png']);
  k.close();
});

test('L2.4 jobs on one source take turns by unit, so a short job finishes soon behind a long one', async () => {
  const k = await queueOver(site({ a1: 1, a2: 1, a3: 1, b1: 1, c1: 1 }));
  await k.queue.download(job('long', [chapter('a1'), chapter('a2'), chapter('a3')]));
  await k.queue.download(job('short', [chapter('b1')]));
  await k.queue.download(job('third', [chapter('c1')]));
  await Promise.all([k.ended('long'), k.ended('short'), k.ended('third')]);
  assert.deepEqual(k.listed(), ['a1', 'b1', 'a2', 'c1', 'a3'], 'two jobs take turns at once, and the third waits for one to end');
  const first = (id: string) => k.reports.find((r) => r.job === id)!.state;
  assert.deepEqual([first('long'), first('short')], ['running', 'waiting'], 'a job says it waits only behind another of its source');
  k.close();
});

test('L5.1 a job stopped while pages arrive says so once, after them, and stores nothing later', async () => {
  let stop = () => {};
  const k = await queueOver(site({ c1: 9 }, (request) => { if (request.url.endsWith('/c1/3.png')) stop(); return undefined; }));
  stop = () => k.queue.stop('j');
  await k.queue.download(job('j', [chapter('c1')]));
  while (!k.reports.some((r) => r.state === 'stopped')) await new Promise((resolve) => setTimeout(resolve, 1));
  const stopped = k.reports.filter((r) => r.state === 'stopped');
  assert.equal(stopped.length, 1, 'said once');
  assert.equal(k.reports.at(-1), stopped[0], 'and last');
  const kept = k.shelves.get('c1')!.size;
  assert.deepEqual([stopped[0]!.pages.done, kept > 0 && kept < 9], [kept, true], 'the pages that were arriving are stored and counted');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([k.shelves.get('c1')!.size, k.reports.at(-1)], [kept, stopped[0]], 'nothing after its last word');
  k.close();
});

test('L5.5 a locked chapter is never asked for, and isn\'t counted', async () => {
  const k = await queueOver(site({ c1: 2, c2: 2, c3: 2 }));
  await k.queue.download(job('j', [chapter('c1'), chapter('c2', { locked: true }), chapter('c3')]));
  const last = await k.ended('j');
  assert.deepEqual(k.listed(), ['c1', 'c3']);
  assert.deepEqual([last.state, last.units, last.pages.of], ['done', { done: 2, of: 2 }, 4]);
  k.close();
});

test('L5.7 the bar of a series is by pages, never moves back, and shows a page while it arrives', async () => {
  const k = await queueOver(site({ c1: 4, c2: 40, c3: 4 }));
  await k.queue.download(job('j', [chapter('c1', { pages: 4 }), chapter('c2'), chapter('c3', { pages: 4 })]));
  const last = await k.ended('j');
  const fractions = k.reports.map((r) => r.fraction);
  assert.deepEqual(fractions, [...fractions].sort((a, b) => a - b), 'it never moves back, though a chapter turned out ten times the size guessed');
  assert.deepEqual([k.reports[0]!.pages.of, k.reports[0]!.pages.sure], [12, false], 'a chapter that hasn\'t said its count is guessed from the ones that have');
  assert.deepEqual([last.pages, last.fraction], [{ done: 48, of: 48, sure: true }, 1]);
  const afterFirstChapter = k.reports.find((r) => r.units.done === 1)!;
  assert.ok(afterFirstChapter.fraction < 0.4, `one chapter of three done isn't a third of the pages (${afterFirstChapter.fraction})`);
  const between = k.reports.filter((r) => r.pages.done === 0 && r.fraction > 0);
  assert.ok(between.length > 0, 'the first page shows before it is whole');
  k.close();
});

test('L2.6 a throttled answer holds the job until the time named, then it goes on where it stopped', async () => {
  let refused = false;
  const k = await queueOver(site({ c1: 3 }, (request) => {
    if (request.url.endsWith('/c1/2.png') && !refused) { refused = true; return { status: 429, headers: { 'retry-after': '120' } }; }
    return undefined;
  }));
  const from = k.clock.now();
  await k.queue.download(job('j', [chapter('c1')]));
  const last = await k.ended('j');
  assert.equal(last.state, 'done');
  const held = k.reports.find((r) => r.state === 'held')!;
  assert.ok(held.until! >= from + 120_000, 'held until the time the site named');
  assert.ok(k.sent.filter((s) => s.url.endsWith('/c1/2.png'))[1]!.at >= from + 120_000, 'and nothing asked sooner');
  assert.deepEqual(k.fetched().filter((u) => u === 'c1/1.png').length, 1, 'a page already stored isn\'t fetched again');
  k.close();
});

test('L2.7 a ban stops every job on the source until the person starts one again', async () => {
  let banned = true;
  const k = await queueOver(site({ c1: 1, c2: 1 }, (request) => (banned && request.url.includes('/pages/') ? { status: 403, body: 'banned' } : undefined)),
    { signs: [{ is: 'banned', status: 403, text: 'banned' }] });
  await k.queue.download(job('one', [chapter('c1')]));
  await k.queue.download(job('two', [chapter('c2')]));
  assert.deepEqual([(await k.ended('one')).code, (await k.ended('two')).code, k.sent.length], ['banned', 'banned', 1]);
  banned = false;
  await k.queue.resume('one');
  assert.equal((await k.ended('one')).state, 'done');
  assert.equal(k.queue.progress('two')!.state, 'stopped', 'only what the person started again');
  k.close();
});

test('a chapter that is gone is skipped, a page that fails can be tried again, and an address gone stale is asked for once more', async () => {
  let fresh = false;
  const k = await queueOver(site({ c1: 2, c3: 2 }, (request, n) => {
    if (request.url.includes('/pages/c3')) { const token = fresh ? '?t=2' : '?t=1'; fresh = true; return { body: JSON.stringify(pictures('c3', 2, token)) }; }
    if (request.url.endsWith('?t=1')) return { status: 403 };
    if (request.url.endsWith('/c1/2.png') && n < 8) return { status: 500 };
    return undefined;
  }));
  await k.queue.download(job('j', [chapter('c1'), chapter('c2'), chapter('c3')]));
  const last = await k.ended('j');
  assert.deepEqual([last.state, last.failed, last.units], ['failed', { pages: 1, units: 2 }, { done: 1, of: 3 }]);
  assert.deepEqual(k.listed(), ['c1', 'c2', 'c3', 'c3'], 'the stale page list was asked for again, once');
  assert.deepEqual([...k.shelves.get('c3')!.keys()], [1, 2]);
  await k.queue.resume('j');
  const again = await k.ended('j');
  assert.deepEqual([...k.shelves.get('c1')!.keys()].sort(), [1, 2], 'taken up again, the page that failed is fetched');
  assert.deepEqual([again.state, again.failed.units], ['failed', 1], 'and the chapter that is gone still is');
  k.close();
});

test('S6.3 L6.3 a page answered in JXL is never stored: it fails, in a download and in read-ahead', async () => {
  const k = await queueOver(site({ c1: 3, c2: 2 }));
  // Whatever answers it (a source's own picture, an arranged one), the queue is where it stops.
  const real = k.source.pagePicture.bind(k.source);
  k.source.pagePicture = async (page, ask) => {
    const picture = await real(page, ask);
    return String(page.picture).endsWith('/2.png') ? { ...picture, type: 'image/jxl' } : picture;
  };
  await k.queue.download(job('j', [chapter('c1')]));
  const last = await k.ended('j');
  assert.deepEqual([last.state, last.failed, last.pages], ['failed', { pages: 1, units: 1 }, { done: 2, of: 3, sure: true }]);
  assert.deepEqual([...k.shelves.get('c1')!.keys()].sort(), [1, 3]);
  await k.queue.readAhead('example', chapter('c2'), 1);
  assert.deepEqual([...k.shelves.get('c2')!.keys()], [1]);
  k.close();
});

test('L5.2 read-ahead stores what\'s missing around the page on screen, nearest first', async () => {
  const k = await queueOver(site({ c1: 10 }), { pace: { interval: 0, images: 1, basis: { from: 'measured', date: '2026-12-10' } } });
  k.shelves.set('c1', new Map([[6, 'have']]));
  await k.queue.readAhead('example', chapter('c1'), 5);
  assert.deepEqual(k.fetched(), ['c1/5.png', 'c1/4.png', 'c1/7.png', 'c1/3.png'], 'that page, the page after (stored), the page before, then two away');
  k.close();
});

test('L5.2 read-ahead goes as many pages away as the person chose; a gallery of unknown length has it written; it fails as the page on screen did', async () => {
  const k = await queueOver(site({ c1: 10, c2: 3 }, (request) => (/c2\/[12]\.png$/.test(request.url) ? { status: 404 } : undefined)));
  await k.queue.readAhead('example', chapter('c1'), 5, 0);
  assert.deepEqual([k.fetched(), k.roster.counted], [['c1/5.png'], [['c1', 10]]]);
  await k.queue.readAhead('example', chapter('c1', { pages: 10 }), 5, 3);
  assert.deepEqual([[...k.shelves.get('c1')!.keys()].sort(), k.roster.counted.length], [[2, 3, 4, 5, 6, 7, 8], 1], 'one known is left as it is');
  await k.queue.readAhead('example', chapter('c1', { pages: 10 }), 5, Infinity);
  assert.equal(k.shelves.get('c1')!.size, 10, 'without end: every page of the chapter');
  await assert.rejects(k.queue.readAhead('example', chapter('c2'), 1), { code: 'not-found' });
  await k.queue.readAhead('example', chapter('c2'), 3);
  assert.deepEqual([...k.shelves.get('c2')!.keys()], [3], 'another page failing is no failure of the one read');
  k.close();
});

test('L5.2 a newer place takes over, a page already arriving isn\'t asked twice, and the reader leaving starts nothing more', async () => {
  // (The clock held once page 5 is asked for, so pages 5 and 6 are still arriving when the reader moves on.)
  const hold = { release: null as (() => void) | null };
  const k = await queueOver(site({ c1: 20 }, (request) => { if (!hold.release && request.url.endsWith('/5.png')) hold.release = k.clock.hold(); return undefined; }),
    { pace: { interval: 0, images: 1, basis: { from: 'measured', date: '2026-12-10' } } });
  const first = k.queue.readAhead('example', chapter('c1'), 5);
  while (!hold.release) await new Promise((resolve) => setTimeout(resolve, 1));
  const second = k.queue.readAhead('example', chapter('c1'), 6);
  await new Promise((resolve) => setTimeout(resolve, 10));
  hold.release();
  await Promise.all([first, second]);
  assert.deepEqual(k.fetched(), ['c1/5.png', 'c1/6.png', 'c1/7.png', 'c1/8.png', 'c1/4.png'], 'the two arriving stored, then the rest around 6, nothing twice');
  assert.deepEqual([...k.shelves.get('c1')!.keys()].sort((a, b) => a - b), [4, 5, 6, 7, 8]);
  const third = k.queue.readAhead('example', chapter('c1'), 15);
  k.queue.stopReading();
  await third;
  assert.equal(k.fetched().length, 5, 'left before it started: nothing asked');
  k.close();
});

test('L5.5 a locked chapter is never asked for by read-ahead', async () => {
  const k = await queueOver(site({ c1: 5 }));
  await k.queue.readAhead('example', chapter('c1', { locked: true }), 1);
  assert.deepEqual([k.listed(), k.fetched()], [[], []]);
  k.close();
});

test('L5.3 a series\' roster is written whole first, then the page counts the list lacks, nearest the chapter being read', async () => {
  const chapters: Chapter[] = [{ ref: 'c1' }, { ref: 'c2', pages: 9 }, { ref: 'c3', lock: { kind: 'paid' } }, { ref: 'c4' }, { ref: 'c5' }];
  const k = await queueOver(site({ c1: 3, c5: 7 }, (request) => (request.url.includes('/series/') ? { body: JSON.stringify({ ref: 's1', title: 'S', chapters }) } : undefined)));
  const got = await k.queue.roster('example', { gallery: 's1', ref: 's1' }, 'c5');
  assert.deepEqual([got.length, k.roster.written.length, k.roster.counted.length], [5, 1, 0], 'every chapter in one go, before any count');
  await k.clock.wait(60_000).done;
  assert.deepEqual(k.listed(), ['c5', 'c4', 'c1'], 'nearest first; one with a count and a locked one are never asked');
  assert.deepEqual(k.roster.counted, [['c5', 7], ['c1', 3]], 'a chapter that fails is skipped');
  k.close();
});

// A source of works that gives each as one file: what is in it, by the work's ref, in the order of the names.
const files: Open = (h, manifest) => ({ ...open(h, manifest), archive: async (ref) => ({ url: `https://a.cdn.example.net/${ref}.zip` }) });
const NOTE = new TextEncoder().encode('{"title":"a text beside the pictures"}');
const work = (ref: string): Unit => ({ gallery: ref, ref, of: 'item' });
const holding = (inside: Uint8Array[], given = true): NonNullable<QueueHost['archive']> => ({
  given: async () => given, unpack: async () => inside.map((bytes) => ({ read: async () => bytes })),
});

test('L5.4 a work none of whose pages are stored is had as one file, its pictures its pages in order, whatever is beside them skipped', async () => {
  const k = await queueOver(site({ w: 3 }), {}, holding([NOTE, png(10, 1), png(20, 1), NOTE, png(30, 1)]), files);
  await k.queue.download(job('j', [work('w')]));
  const last = await k.ended('j');
  assert.deepEqual(k.fetched(), ['w.zip'], 'one request, and no page asked for');
  assert.deepEqual([last.state, last.pages], ['done', { done: 3, of: 3, sure: true }]);
  assert.deepEqual([...k.shelves.get('w')!], [[1, 'example://w/1.png'], [2, 'example://w/2.png'], [3, 'example://w/3.png']]);
  const fill = k.reports.map((r) => r.fraction);
  assert.ok(fill.some((f) => f > 0.4 && f < 1) && fill.every((f, i) => !i || f >= fill[i - 1]!), `the bar moves while the file arrives, never back: ${fill.join(', ')}`);
  k.close();
});

test('L5.4 a file that is not the whole work, that fails, or that a sign-in no longer gives, is left for the pages one by one', async () => {
  const pages = ['w/1.png', 'w/2.png', 'w/3.png'];
  for (const [why, script, inside] of [
    ['too few pictures', site({ w: 3 }), [png(), png()]],
    ['gone', site({ w: 3 }, (r) => (r.url.endsWith('.zip') ? { status: 404 } : undefined)), [png(), png(), png()]],
    ['signed out', site({ w: 3 }, (r) => (r.url.endsWith('.zip') ? { status: 401 } : undefined)), [png(), png(), png()]],
  ] as const) {
    const k = await queueOver(script, { signs: [{ status: 401, is: 'sign-in' }] }, holding([...inside]), files);
    await k.queue.download(job('j', [work('w')]));
    const last = await k.ended('j');
    assert.deepEqual([last.state, last.pages.done, k.fetched()], ['done', 3, ['w.zip', ...pages]], why);
    k.close();
  }
});

test('L5.4 no file is asked for where it is not given now, for a chapter, for a work partly stored, or by read-ahead', async () => {
  const whole = [png(), png(), png()];
  const asked = async (given: boolean, run: (k: Awaited<ReturnType<typeof queueOver>>) => Promise<unknown>) => {
    const k = await queueOver(site({ w: 3 }), {}, holding(whole, given), files);
    await run(k);
    k.close();
    return k.fetched().includes('w.zip');
  };
  const download = (unit: Unit) => async (k: Awaited<ReturnType<typeof queueOver>>) => { await k.queue.download(job('j', [unit])); await k.ended('j'); };
  assert.equal(await asked(false, download(work('w'))), false, 'not given');
  assert.equal(await asked(true, download(chapter('w'))), false, 'a chapter');
  assert.equal(await asked(true, async (k) => { k.shelves.set('w', new Map([[2, 'old']])); await download(work('w'))(k); }), false, 'partly stored');
  assert.equal(await asked(true, (k) => k.queue.readAhead('example', work('w'), 1)), false, 'read-ahead');
  assert.equal(await asked(true, download(work('w'))), true);
});

test('L5.4 a job stopped while its file arrives stores nothing of it', async () => {
  let stop = () => {};
  const k = await queueOver(site({ w: 3 }, (r) => (r.url.endsWith('.zip') ? (stop(), { took: 1000 }) : undefined)), {}, holding([png(), png(), png()]), files);
  stop = () => k.queue.stop('j');
  await k.queue.download(job('j', [work('w')]));
  await k.ended('j');
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([k.fetched(), k.shelves.get('w')?.size ?? 0, k.reports.filter((r) => r.state === 'stopped').length], [['w.zip'], 0, 1]);
  k.close();
});
