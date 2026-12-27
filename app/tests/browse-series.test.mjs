// browse-series.test.mjs — a built-in source's chapters the library holds, as one series of the library (browse-series.js),
// on either library, over a stand-in engine. One kept chapter makes its series with every chapter the source lists, in
// the source's order: the ones not held made empty (downloadable), the locked ones listed locked (their place and name
// only, not counted among the chapters); a later settle follows the source (a new chapter at its place, a locked one
// opened, an open one locked, a chapter held with pages never locked, a hand's order kept); a series reached by several
// refs is one, by the lasting ref its source answers (through the engine itself); two pages settling at once end in one
// series; a favorite and a translation keep, and make the series, as a download does; only read (temporary), nothing
// joins; a chapter is titled in its series as the source titles it, the series by the source's title and cover; one
// that couldn't join (the source unreachable) joins at the next settle; taking one out, deleting and ordering by hand
// work as for any series. A whole series downloaded from Browse: every chapter not locked the library's (none made
// temporary, a temporary one kept), the locked ones listed, a job each for those lacking pages, in order; a chapter
// made so is given its page count by its download.
// The library's series Download (services.js CACHE_ALL_PAGES `series`) starts a job only for chapters lacking pages, never
// a locked one;
// a series' Stop stops the running chapter and the waiting ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, postMessage() {} };
globalThis.location ??= new URL('http://localhost:5500/browse');
// This context fetches for the built-in sources (as a window of the desktop app does): every answer a 404.
globalThis.shioriDesktop = { ...(globalThis.shioriDesktop || {}), sourceFetch: async (id, { url }) => ({ status: 404, url, headers: {}, body: new ArrayBuffer(0) }) };

const api = await import('../js/api.js');
const platform = await import('../js/platform.js');
const { createReading } = await import('../js/browse-read.js');
const { createDownloads } = await import('../js/browse-download.js');
const { createSeries } = await import('../js/browse-series.js');
const { createBrowse } = await import('../js/browse.js');
const { services } = await import('../js/services.js');
const { submitJob } = await import('../js/submit-job.js');
const { SOURCES } = await import('../js/sources/registry.js');

// The id of a source the app has built in, read from its registry (no source is named outside app/js/sources/).
const OWN = SOURCES[0].id;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what) {
  for (let i = 0; i < 500; i++) { const v = await fn(); if (v) return v; await sleep(10); }
  assert.fail(`timed out waiting for ${what}`);
}

// A stand-in engine: source 'alpha', each item a series of `chapters` ("Chapter <i + 1>", ref "<ref>#<i>", `locked`
// by index), each chapter two pages. fail(true): item() fails as unavailable; list(chapters, locked): the source's
// list from now on; say(fields): what it says of each chapter besides, by index.
function standIn({ chapters = 5, locked = [] } = {}) {
  const asked = { item: 0, pages: [], cover: 0 };
  let failing = false, said = {};
  const engine = {
    sources: () => [{ id: 'alpha', name: 'Alpha', lists: [], search: false, signIn: false }],
    item: async (source, ref) => {
      asked.item++;
      if (failing) throw Object.assign(new Error('no answer'), { code: 'unavailable' });
      return { ref, title: `Series ${ref}`, cover: `cover:${ref}`, tags: ['Action'],
        chapters: Array.from({ length: chapters }, (_, i) => ({ ref: `${ref}#${i}`, title: `Chapter ${i + 1}`, locked: locked.includes(i), ...said[i] })) };
    },
    pages: async (source, ref) => { asked.pages.push(ref); return [`${ref}|1`, `${ref}|2`]; },
    page: async (source, value) => ({ bytes: new Uint8Array([Number(value.split('|').at(-1)), 7]).buffer, type: 'image/webp' }),
    cover: async () => { asked.cover++; return { bytes: new Uint8Array([9]).buffer, type: 'image/png' }; },
    link: async (source, ref) => `https://example.com/${source}/${ref}`,
  };
  return { engine, asked, fail: (on) => { failing = on; }, list: (n, l) => { chapters = n; locked = l; }, say: (fields) => { said = fields; } };
}

// A page's reading and series over `engine`; with `listen`, joining on every keep here (as boot-core.js wires it).
function page(t, engine, { listen = true, start = async () => 'tab' } = {}) {
  const reading = createReading({ engine, signal: () => {}, observe: () => () => {} });
  const series = createSeries({ engine, reading, start });
  if (listen) t.after(api.onKept((gid) => { series.join(gid).catch(() => {}); }));
  return { reading, series };
}
// Chapters `indices` of series `ref` read from Browse (temporary galleries), by index.
async function readAll(p, engine, ref, indices) {
  const item = await engine.item('alpha', ref);
  const out = {};
  for (const i of indices) out[i] = await p.reading.open('alpha', item, item.chapters[i]);
  return out;
}
// The series gallery `gid` is in, as the library says: its chapters' ids, titles and which are locked, its owner.
async function seriesOf(gid) {
  const s = await api.series.resolve(gid);
  return s && { owner: String(s.ownerId), ids: s.chapters.map((c) => String(c.id)), titles: s.chapters.map((c) => c.title),
    locked: s.chapters.map((c, i) => (c.locked ? i : -1)).filter((i) => i >= 0) };
}
// The library's galleries of series `ref`'s chapters `indices`, by index (null: none).
const gidsOf = async (ref, indices) => {
  const found = await api.galleries.findSource(indices.map((i) => `${ref}#${i}`), 'alpha');
  return indices.map((i) => found.find((f) => f.ref === `${ref}#${i}`)?.gid ?? null);
};
// Series `ref`'s chapters `indices`, once the library has a gallery of each.
const madeAll = (ref, indices) => until(async () => { const g = await gidsOf(ref, indices); return g.every(Boolean) && g; }, `every chapter of ${ref} made`);
// Gallery `gid`'s series once it is `ids` and settled: a settle makes a series in several commands (attached, titled,
// placed) and clears its chapters' marks last, so none of them still carries one.
const inSeries = (gid, ids) => until(async () => {
  if ((await seriesOf(gid))?.ids.join() !== ids.join()) return false;
  if ((await Promise.all(ids.map((id) => api.meta.get(id)))).some((m) => m?.joinsSeries)) return false;
  return seriesOf(gid);
}, `series ${ids}`);
const picture = (n) => new Blob([new Uint8Array([n])], { type: 'image/webp' });

test('a kept chapter of a source this window doesn\'t reach: its keep told to whoever supplies the source, nothing asked here', async () => {
  const s = standIn({ chapters: 2 });
  const [gid] = Object.values(await readAll(page({ after() {} }, s.engine, { listen: false }), s.engine, 'afar', [0]));
  const told = [], asked = s.asked.item;
  const engine = { ...s.engine, sources: () => [], runsInstalled: async () => false };
  const series = createSeries({ engine, reading: createReading({ engine, signal: () => {}, observe: () => () => {} }), tell: async (...args) => { told.push(args); } });
  await series.join(gid);
  assert.deepEqual([told, s.asked.item - asked], [[[String(gid), 'alpha']], 0]);
});

test('one kept chapter makes its series with every chapter of the source, in its order: the rest empty, the locked ones listed locked', async (t) => {
  const s = standIn({ chapters: 6, locked: [2, 3] });
  const p = page(t, s.engine);
  const c = await readAll(p, s.engine, 'order', [1, 4]);
  await api.pages.put(c[4], 1, picture(1));
  await api.galleries.keep(c[4]);
  const all = await madeAll('order', [0, 1, 2, 3, 4, 5]);
  const series = await inSeries(c[4], all);
  assert.equal(series.owner, all[0], 'the first at the source owns it');
  assert.deepEqual(series.titles, ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4', 'Chapter 5', 'Chapter 6'], 'each titled as the source titles it');
  assert.deepEqual(series.locked, [2, 3], 'the locked ones listed locked');
  assert.equal(all[1], c[1], 'the one read is the one in it');
  for (const gid of all) assert.equal((await api.galleries.get(gid)).temp, undefined, 'every one the library\'s, the one read kept');
  assert.deepEqual((await api.galleries.byIds(all)).map((g) => g.count), [0, 0, 0, 0, 1, 0], 'the rest empty');
  const owner = await api.meta.get(all[0]);
  assert.equal(owner.seriesTitle.english, 'Series order', 'the series\' title at the source');
  assert.equal(owner.title.english, 'Series order - Chapter 1', 'the chapter\'s own title');
  assert.equal(owner.sourceId, 'order#0');
  await until(() => api.covers.get(all[0], { seriesOnly: true }), 'the source\'s cover, the series\'');
  assert.equal((await api.galleries.get(all[0])).chapterCount, 4, 'locked ones not counted among its chapters');
  assert.deepEqual((await api.series.chapters(all[0])).map((m) => !!m.locked), [false, false, true, true, false, false], 'its members, locked as listed');
  s.asked.pages.length = 0;
  // Kept later (a favorite), a chapter already in it stays where it is.
  await api.personal.favorite(all[5], true);
  await sleep(150);
  assert.deepEqual((await inSeries(all[0], all)).locked, [2, 3]);
  assert.deepEqual(s.asked.pages, [], 'nothing of any chapter\'s pages asked');
});

test('a later settle follows the source: a new chapter at its place, locked ones opened and closed, one held with pages never locked, a hand\'s order kept', async (t) => {
  const s = standIn({ chapters: 4, locked: [1, 2] });
  const p = page(t, s.engine);
  const { 0: c0 } = await readAll(p, s.engine, 'later-on', [0]);
  await api.galleries.keep(c0);
  const all = await madeAll('later-on', [0, 1, 2, 3]);
  assert.deepEqual((await inSeries(c0, all)).locked, [1, 2]);
  // The library holds a page of the third (read while it was open, say); the fourth put before the second by hand.
  await api.pages.put(all[2], 1, picture(1));
  await api.series.reorder(c0, [all[0], all[3], all[1], all[2]]);
  // The source now: the second open, the fourth locked, the third still locked, and a fifth chapter.
  s.list(5, [2, 3]);
  await p.series.settle('alpha', 'later-on', await s.engine.item('alpha', 'later-on'));
  const [c4] = await gidsOf('later-on', [4]);
  assert.ok(c4, 'the new chapter made');
  const series = await inSeries(c0, [all[0], all[3], all[1], all[2], c4]);
  assert.deepEqual(series.locked, [1], 'the fourth locked; the second opened; the third, holding a page, not locked');
  assert.equal((await api.galleries.get(c4)).count, 0, 'the new one empty');
  assert.equal((await api.galleries.get(c0)).chapterCount, 4);
  // The source locks the first, which the library holds empty too: the head stays the head, locked.
  s.list(5, [0, 3]);
  await p.series.settle('alpha', 'later-on', await s.engine.item('alpha', 'later-on'));
  assert.deepEqual((await inSeries(c0, [all[0], all[3], all[1], all[2], c4])).locked, [0, 1]);
  assert.equal((await api.galleries.get(c0)).chapterCount, 3);
  // The source stops listing some: they stay as they were.
  s.list(2, []);
  await p.series.settle('alpha', 'later-on', await s.engine.item('alpha', 'later-on'));
  assert.deepEqual((await inSeries(c0, [all[0], all[3], all[1], all[2], c4])).locked, [1], 'the first opened; what it no longer lists as it was');
});

test('each chapter carries its number, language and groups into the series, one there already is given them, and nothing said is lost', async (t) => {
  const s = standIn({ chapters: 2 });
  const p = page(t, s.engine);
  const { 0: c0 } = await readAll(p, s.engine, 'released', [0]);
  await api.galleries.keep(c0);
  const first = await madeAll('released', [0, 1]);
  await inSeries(c0, first);
  const says = async () => (await api.meta.get(c0)).chapters.map(({ id: _, title: __, ...rest }) => rest);
  assert.deepEqual(await says(), [{}, {}], 'a source that says nothing');
  const one = { number: 1, language: 'en', groups: ['Alpha Team'] }, two = { number: 2, language: 'ja' }, vol = { number: 1, kind: 'volume', language: 'en' };
  s.say({ 0: one, 1: two, 2: vol });
  s.list(3, [1]);
  await p.series.settle('alpha', 'released', await s.engine.item('alpha', 'released'));
  assert.deepEqual(await says(), [one, { ...two, locked: true }, vol]);
  assert.deepEqual((await api.series.chapters(c0)).map((m) => m.groups ?? null), [['Alpha Team'], null, null], 'the members as the overview is given them');
  const [volume] = await gidsOf('released', [2]);
  assert.equal((await api.meta.get(volume)).kind, 'volume', 'a volume\'s own gallery is one');
  // The source says less, and unlocks the second: what it said before stays.
  s.say({});
  s.list(3, []);
  await p.series.settle('alpha', 'released', await s.engine.item('alpha', 'released'));
  assert.deepEqual(await says(), [one, two, vol]);
});

test('a series\' other languages are listed as versions, and one is loaded when picked; a chapter kept in another joins the same series', async (t) => {
  const said = (language) => (language === 'ja' ? [['j1', 1], ['j2', 2]] : [['e1', 1], ['e2', 2]]);
  const asked = [];
  const engine = { ...standIn().engine, cover: async () => { throw new Error('none'); },
    item: async (source, ref, { language = 'en' } = {}) => { asked.push(language); return { ref, title: 'Told', cover: null, tags: [], languages: ['en', 'ja'],
      chapters: said(language).map(([c, number]) => ({ ref: `told#${c}`, title: `#${number}`, locked: false, number, language, groups: ['G'] })) }; } };
  const p = page(t, engine);
  const at = async (refs) => { const f = await api.galleries.findSource(refs.map((r) => `told#${r}`), 'alpha'); return refs.map((r) => f.find((x) => x.ref === `told#${r}`)?.gid ?? null); };
  const e1 = await p.reading.open('alpha', await engine.item('alpha', 'told'), (await engine.item('alpha', 'told')).chapters[0]);
  await api.galleries.keep(e1);
  const [, e2] = await until(async () => { const g = await at(['e1', 'e2']); return g.every(Boolean) && g; }, 'the English chapters');
  await inSeries(e1, [e1, e2]);
  assert.deepEqual((await api.meta.get(e1)).versions, [{ language: 'en' }, { language: 'ja' }]);
  assert.deepEqual(await at(['j1', 'j2']), [null, null], 'nothing of the other language made until it is picked');
  assert.equal(await p.series.load(e1, 'ja'), true);
  const [j1, j2] = await at(['j1', 'j2']);
  const series = await inSeries(e1, [e1, e2, j1, j2]);
  assert.equal(series.owner, e1);
  assert.deepEqual((await api.meta.get(e1)).chapters.map((c) => c.language), ['en', 'en', 'ja', 'ja']);
  assert.equal((await api.galleries.get(e1)).chapterCount, 2, 'each number counted once');
  assert.equal((await api.galleries.get(j1)).count, 0, 'no page asked');
  assert.ok(asked.includes('ja'));

  // Another series, its first chapter kept in Japanese: joined with the languages chosen, as one series.
  const item = { ...(await engine.item('alpha', 'told-2', { language: 'ja' })) };
  item.chapters = item.chapters.map((c) => ({ ...c, ref: c.ref.replace('told#', 'told2#') }));
  const second = { ...engine, item: async (source, ref, how) => { const i = await engine.item(source, ref, how); return { ...i, chapters: i.chapters.map((c) => ({ ...c, ref: c.ref.replace('told#', 'told2#') })) }; } };
  const settled = createSeries({ engine: second, reading: p.reading, start: async () => 'tab' });
  const kept = await p.reading.hold('alpha', item, item.chapters[1]);
  await settled.join(kept);
  const joined = await api.series.resolve(kept);
  assert.deepEqual(joined.chapters.map((c) => `${c.language}${c.number}`).sort(), ['en1', 'en2', 'ja1', 'ja2']);
  assert.equal((await api.meta.get(kept)).joinsSeries ?? null, null);
});

test('a single work\'s versions, works of their own at the source: its other languages listed, one loaded when picked, the work said in its own', async (t) => {
  const works = { w1: ['ja', 'japanese', 24], w2: ['en', 'english', 21], w3: ['en', 'english', 20] };
  const engine = { ...standIn().engine, pages: async (source, ref) => Array.from({ length: works[ref][2] }, (_, i) => `${ref}|${i + 1}`),
    item: async (source, ref) => ({ ref, title: `Work ${ref}`, cover: null, language: works[ref][0], details: { tags: [{ type: 'language', name: works[ref][1] }] },
      others: Object.keys(works).filter((o) => o !== ref).map((o) => ({ ref: o, language: works[o][0] })) }) };
  const p = page(t, engine);
  const w1 = await p.reading.open('alpha', await engine.item('alpha', 'w1'));
  await api.galleries.keep(w1);
  assert.deepEqual((await api.meta.get(w1)).versions, [{ language: 'en' }], 'each other language once');
  assert.equal(await p.series.load(w1, 'fr'), false, 'one its source has not');
  assert.equal(await p.series.load(w1, 'en'), true);
  const [w2] = await api.galleries.findSource(['w2'], 'alpha');
  const series = await api.series.resolve(w1);
  assert.deepEqual(series.chapters.map((c) => [c.id, c.language]), [[w1, 'ja'], [w2.gid, 'en']]);
  const [shown] = await api.galleries.byIds([w2.gid]);
  assert.deepEqual([w2.temp, shown.numPages, Number(shown.count) || 0], [false, 21, 0], 'the library\'s, with no page asked');
});

test('a version whose source nothing here supplies is said so at once, not waited for', async () => {
  await api.meta.put({ galleryId: '1791111111112', source: 'gone.example', sourceId: 'g1', title: { english: 'x', japanese: '', pretty: '' }, tags: [] });
  const load = createSeries({ engine: { ...standIn().engine, runsInstalled: async () => false }, reading: {} }).load('1791111111112', 'ja');
  assert.equal(await Promise.race([load, sleep(4000).then(() => 'still waiting')]), false);
});

test('a gallery no source gave has no other language to load', async () => {
  await api.meta.put({ galleryId: '1791111111111', title: { english: 'x', japanese: '', pretty: '' }, tags: [] });
  assert.equal(await createSeries({ engine: standIn().engine, reading: {} }).load('1791111111111', 'ja'), false);
});

test('a series reached by two refs that answer one lasting ref is one series: a chapter kept from each joins it', async (t) => {
  // The engine itself (browse.js) over a module whose series is reached by any of its chapters ("by:<n>") and answers
  // its own lasting ref ("lasting"), and is asked by it too.
  const asked = [];
  const chapters = Array.from({ length: 4 }, (_, i) => ({ ref: `lasting#${i}`, title: `Chapter ${i + 1}`, locked: false }));
  const engine = createBrowse({
    registry: [{ id: 'alpha', name: 'Alpha', hosts: [], lists: [], search: false, signIn: false, pace: { interval: 0, jitter: 0, images: 1 },
      load: async () => ({ default: () => ({
        item: async (ref) => {
          asked.push(ref);
          if (ref !== 'lasting' && !ref.startsWith('by:')) throw Object.assign(new Error('no such series'), { code: 'not-found' });
          return { ref: 'lasting', title: 'Series lasting', cover: 'cover:lasting', chapters };
        },
        pages: async (ref) => [`${ref}|1`, `${ref}|2`],
        page: async (value) => ({ bytes: new Uint8Array([Number(value.split('|').at(-1))]).buffer, type: 'image/webp' }),
        cover: async () => ({ bytes: new Uint8Array([9]).buffer, type: 'image/png' }),
      }) }) }],
    transport: async () => { throw new Error('nothing is fetched'); },
  });
  const p = page(t, engine);
  const [first, third] = [await engine.item('alpha', 'by:1'), await engine.item('alpha', 'by:3')];
  assert.deepEqual([first.ref, third.ref], ['lasting', 'lasting'], 'one ref, whichever way it was reached');
  const a = await p.reading.open('alpha', first, first.chapters[0]);
  const b = await p.reading.open('alpha', third, third.chapters[2]);
  assert.deepEqual([(await api.meta.get(a)).seriesSourceId, (await api.meta.get(b)).seriesSourceId], ['lasting', 'lasting']);
  asked.length = 0;
  await api.galleries.keep(b);
  const [, c, , d] = await madeAll('lasting', [0, 1, 2, 3]);
  const series = await inSeries(a, [a, c, b, d]);
  assert.deepEqual(series.titles, ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4'], 'the one read the other way in it too');
  assert.ok(asked.length && asked.every((ref) => ref === 'lasting'), `the series settled by its lasting ref (${asked})`);
  // Reached the third way (by the lasting ref itself): the one in it already.
  const own = await engine.item('alpha', 'lasting');
  assert.equal(await p.reading.open('alpha', own, own.chapters[1]), c);
  await api.galleries.keep(a);
  await inSeries(a, [a, c, b, d]);
});

test('chapters kept at the same moment, settled by two pages at once, end in one series in the source\'s order', async (t) => {
  const s = standIn({ chapters: 4 });
  const a = page(t, s.engine, { listen: false }), b = page(t, s.engine, { listen: false });
  const c = await readAll(a, s.engine, 'twice', [0, 1, 2, 3]);
  await Promise.all([
    api.galleries.keep(c[2]).then(() => a.series.join(c[2])),
    api.galleries.keep(c[0]).then(() => b.series.join(c[0])),
    api.galleries.keep(c[3]).then(() => a.series.join(c[3])),
    api.galleries.keep(c[1]).then(() => b.series.join(c[1])),
  ]);
  const series = await inSeries(c[0], [c[0], c[1], c[2], c[3]]);
  assert.deepEqual(series.titles, ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
  for (const gid of Object.values(c)) assert.ok(!(await api.meta.get(gid)).joinsSeries);
});

test('a favorite and a translation keep a chapter and make its series, as a download does; only read, nothing joins', async (t) => {
  const s = standIn({ chapters: 3 });
  const p = page(t, s.engine);
  const c = await readAll(p, s.engine, 'ways', [0, 1, 2]);
  // Read, not kept: in no series, whatever is settled; nothing made.
  await p.series.settle('alpha', 'ways');
  for (const gid of Object.values(c)) assert.equal(await seriesOf(gid), null);
  assert.ok((await api.galleries.get(c[0])).temp);
  await api.personal.favorite(c[0], true);
  assert.ok(!(await api.galleries.get(c[0])).temp, 'a favorite keeps it');
  assert.deepEqual((await inSeries(c[0], [c[0], c[1], c[2]])).locked, []);
  for (const gid of Object.values(c)) assert.ok(!(await api.galleries.get(gid)).temp, 'the ones read kept with it');
  // A translation keeps its gallery first (submit-job.js), whatever becomes of it after: another series' chapter so.
  const d = await readAll(p, s.engine, 'ways-2', [1]);
  await submitJob('translate', { galleryId: d[1], settings: {} }).catch(() => {});
  assert.ok(!(await api.galleries.get(d[1])).temp, 'a translation keeps it');
  await inSeries(d[1], await madeAll('ways-2', [0, 1, 2]));
  await platform.jobsPending.remove(`${d[1]}:translate`).catch(() => {});
});

test('a chapter that can\'t join now (the source unreachable) joins at the next settle of its series', async (t) => {
  const s = standIn({ chapters: 3 });
  const p = page(t, s.engine);
  const c = await readAll(p, s.engine, 'later', [0, 1, 2]);
  s.fail(true);
  await api.galleries.keep(c[1]);
  await api.galleries.keep(c[0]);
  await sleep(200);
  assert.equal(await seriesOf(c[0]), null);
  assert.ok((await api.meta.get(c[0])).joinsSeries && (await api.meta.get(c[1])).joinsSeries, 'both still to join');
  assert.ok(!(await api.galleries.get(c[0])).temp, 'the keep itself went through');
  s.fail(false);
  await api.galleries.keep(c[2]);
  await inSeries(c[0], [c[0], c[1], c[2]]);
});

test('taking a chapter out, deleting and ordering by hand work as for any series: what the hand did stays, a deleted chapter\'s place comes back empty', async (t) => {
  const s = standIn({ chapters: 6 });
  const p = page(t, s.engine);
  const c = await readAll(p, s.engine, 'hand', [0, 1, 2, 3, 4, 5]);
  // (a chapter with no pages can't be taken out of its series: series-plan.js canDetachChapter)
  for (const gid of Object.values(c)) await api.pages.put(gid, 1, picture(1));
  await api.galleries.keep(c[0]);
  await inSeries(c[0], [c[0], c[1], c[2], c[3], c[4], c[5]]);
  // Taken out by hand: it stays out at the next settle.
  await api.series.remove(c[0], c[1]);
  await p.series.settle('alpha', 'hand');
  await inSeries(c[0], [c[0], c[2], c[3], c[4], c[5]]);
  assert.equal(await seriesOf(c[1]), null, 'out stays out');
  // Ordered by hand: the order stays at the next settle.
  await api.series.reorder(c[0], [c[0], c[3], c[2], c[4], c[5]]);
  await p.series.settle('alpha', 'hand');
  await inSeries(c[0], [c[0], c[3], c[2], c[4], c[5]]);
  // The head deleted: the next heads it; at the next settle its place comes back as an empty chapter, at the head.
  await api.galleries.delete(c[0]);
  assert.equal((await seriesOf(c[3])).owner, c[3]);
  await p.series.settle('alpha', 'hand');
  const [again] = await gidsOf('hand', [0]);
  assert.ok(again && again !== c[0]);
  assert.equal((await inSeries(again, [again, c[3], c[2], c[4], c[5]])).owner, again);
  assert.equal((await api.galleries.get(again)).count, 0);
});

test('a whole series downloaded: every chapter not locked the library\'s (none made temporary), grouped, a job each lacking pages, in order', async (t) => {
  const s = standIn({ chapters: 5, locked: [3] });
  const started = [];
  const p = page(t, s.engine, { start: async (gid, source) => { started.push([gid, source]); return 'tab'; } });
  const item = await s.engine.item('alpha', 'whole');
  const read = await p.reading.open('alpha', item, item.chapters[1]);
  // One the library holds whole already.
  const done = await p.reading.open('alpha', item, item.chapters[2]);
  await api.galleries.keep(done);
  for (const n of [1, 2]) await api.pages.put(done, n, picture(n));
  s.asked.pages.length = 0;
  const made = [];
  const off = api.onKept((gid) => made.push(gid));
  t.after(off);
  assert.equal(await p.series.download('alpha', item), 3);
  const [c0, c3, c4] = await gidsOf('whole', [0, 3, 4]);
  assert.deepEqual(started, [[c0, 'alpha'], [read, 'alpha'], [c4, 'alpha']], 'the ones lacking pages, in the source\'s order: never the locked one');
  assert.deepEqual(s.asked.pages, [], 'nothing asked of the source to make them');
  for (const gid of [c0, c3, c4]) assert.equal((await api.galleries.get(gid)).temp, undefined, 'made the library\'s');
  // (the one read may have been kept already by the settle keeping `done` began)
  assert.deepEqual(made.filter((g) => g !== read), [], 'none made temporary: only the one read was kept');
  assert.equal((await api.galleries.get(read)).temp, undefined, 'the one read kept');
  const series = await inSeries(c0, [c0, read, done, c3, c4]);
  assert.deepEqual(series.titles, ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4', 'Chapter 5']);
  assert.deepEqual(series.locked, [3], 'the locked one listed, locked');
  // A chapter made so is given its page count by its download.
  assert.equal((await api.meta.get(c4)).numPages, undefined);
  const jobs = createDownloads({ engine: s.engine, reading: p.reading, publish: async () => {} });
  await jobs.run({ galleryId: c4, source: 'alpha' });
  assert.equal((await api.meta.get(c4)).numPages, 2);
  assert.deepEqual((await api.pages.list(c4)).map((x) => x.pageNum), [1, 2]);
});

test('chapters of a series downloaded, one of them from a page on: its job alone is told so', async (t) => {
  const s = standIn({ chapters: 3 });
  const started = [];
  const p = page(t, s.engine, { start: async (...args) => { started.push(args); return 'tab'; } });
  const item = await s.engine.item('alpha', 'parts');
  await p.series.download('alpha', item, item.chapters.slice(1), undefined, new Map([[item.chapters[1].ref, 4]]));
  const [c1, c2] = await gidsOf('parts', [1, 2]);
  assert.deepEqual(started, [[c1, 'alpha', undefined, 4], [c2, 'alpha', undefined, undefined]]);
});

test('downloads started one after another with their source run in that order', async () => {
  const s = standIn({ chapters: 3 });
  const reading = createReading({ engine: s.engine, signal: () => {}, observe: () => () => {} });
  const order = [];
  const item = await s.engine.item('alpha', 'line');
  const gids = [];
  for (const chapter of item.chapters) gids.push(await reading.hold('alpha', item, chapter));
  // The first slowest to read: each still takes its place as started.
  const library = { ...api, galleries: { ...api.galleries, keep: async (gid) => { if (gid === gids[0]) await sleep(80); return api.galleries.keep(gid); } } };
  const jobs = createDownloads({ engine: s.engine, reading, library, publish: async (job) => { if (job.status === 'done') order.push(job.gid); } });
  await Promise.all(gids.map((gid) => jobs.run({ galleryId: gid, source: 'alpha' })));
  assert.deepEqual(order, gids);
});

// A gallery of the built-in source OWN, in the library, with `pages` of `numPages` stored.
async function own(ref, { numPages = 2, pages = 0 } = {}) {
  const gid = await api.galleries.resolveSource(ref, OWN);
  await api.galleries.create(gid, { source: OWN, sourceId: ref, numPages, title: { english: ref, japanese: '', pretty: '' } });
  for (let n = 1; n <= pages; n++) await api.pages.put(gid, n, picture(n));
  return gid;
}

test('the library\'s series Download starts a job only for the chapters lacking pages, in the series\' order, never a locked one', async () => {
  const [a, b, c, d] = [await own('lib-0', { pages: 2 }), await own('lib-1', { pages: 1 }), await own('lib-2'), await own('lib-3')];
  await api.series.attach(a, c);
  await api.series.attach(a, d, { locked: true });
  await api.series.attach(a, b);
  assert.equal((await api.galleries.get(a)).chapterCount, 3, 'the locked one not counted');
  // Where the jobs go: the desktop app's runner (desktop library), else this page (its replay entries).
  const queued = [];
  globalThis.__keeperJobs = async (op, kind, payload) => {
    if (op === 'run' && kind === 'download') { queued.push(String(payload.galleryId)); return { ok: true }; }
    return null;
  };
  const add = platform.jobsPending.add;
  platform.jobsPending.add = async (entry) => { if (entry.kind === 'download' && !queued.includes(String(entry.payload.galleryId))) queued.push(String(entry.payload.galleryId)); return add(entry); };
  try {
    assert.deepEqual(await services.handle({ type: 'CACHE_ALL_PAGES', galleryId: a, source: OWN, series: true }), { ok: true, started: true });
    assert.deepEqual(queued, [c, b], 'the whole one and the locked one left out');
  } finally {
    platform.jobsPending.add = add;
    delete globalThis.__keeperJobs;
  }
  await sleep(300);   // (a job this page ran meets the stand-in's 404 and ends)
});

test('a series\' Stop stops the chapter running and the ones waiting; one chapter\'s Stop stops it alone', async () => {
  const s = standIn();
  const engine = { ...s.engine, sources: () => [{ id: OWN, name: 'Own', lists: [], search: false, signIn: false }] };
  let release;
  const held = new Promise((r) => { release = r; });
  const asked = [];
  engine.page = async (source, value) => { asked.push(value); await held; return s.engine.page(source, value); };
  const [a, b, c, d] = [await own('stop-0'), await own('stop-1'), await own('stop-2'), await own('stop-3')];
  await api.series.attach(a, b);
  await api.series.attach(a, c);
  await api.series.attach(a, d);
  const jobs = createDownloads({ engine, reading: createReading({ engine, signal: () => {}, observe: () => () => {} }) });
  const runs = [a, b, c].map((gid) => jobs.run({ galleryId: gid, source: OWN }));
  await until(() => asked.length === 1, 'the first chapter\'s first page asked');
  const status = async (gid) => (await platform.jobs.current()).find((j) => String(j.gid) === gid && j.kind === 'download')?.status;
  await until(async () => (await status(c)) === 'started', 'the third waiting');
  // One chapter's Stop: the waiting one alone.
  await services.handle({ type: 'STOP_JOB', galleryId: c, kind: 'download' });
  await until(async () => (await status(c)) === 'cancelled', 'the third stopped');
  assert.equal(await status(b), 'started', 'the second still waits');
  // The series': the running one, after its page, and the one waiting.
  await services.handle({ type: 'STOP_JOB', galleryId: a, kind: 'download', series: true });
  release();
  await Promise.all(runs);
  assert.deepEqual([await status(a), await status(b)], ['cancelled', 'cancelled']);
  assert.deepEqual(asked.map((v) => v.split('|')[0]), ['stop-0'], 'nothing of the waiting ones asked');
  assert.deepEqual((await api.pages.list(a)).map((x) => x.pageNum), [1], 'the page under way stored');
});
