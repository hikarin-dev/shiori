import test from 'node:test';
import assert from 'node:assert/strict';
import { SourceError } from '../errors.ts';
import { declaredHosts } from '../hosts.ts';
import { fit, givenBy, matchMoved, readAccount, readArchive, readCards, readChapters, readDerived, readItem, readMoved, readPages, readRead, readThumbs, refFault, shortIdFault, type ReadContext } from '../model.ts';
import type { Item } from '../types.ts';

import { wordsOf } from '../manifest.ts';

const ctx: ReadContext = { hosts: declaredHosts(['example.org', '*.cdn.example.net']), calls: { cover: false, page: false }, words: wordsOf({}) };
const full: Item = {
  ref: 'abc', title: { en: 'A title', ja: '題名', 'ja-Latn': 'Daimei' },
  altTitles: [{ lang: 'ko', text: '제목' }, { text: 'Another' }],
  description: 'First paragraph.\n\nSecond.',
  cover: 'https://a.cdn.example.net/c/abc.jpg',
  people: [{ name: 'Some One', roles: ['story', 'art'] }, { name: 'No Role' }],
  tags: [{ kind: 'genre', name: 'action' }, { kind: 'tag:female', name: 'glasses' }],
  category: 'manga', rating: 'suggestive', status: 'ongoing', years: { start: 2019 },
  posted: 1_700_000_000, updated: 1_750_000_000, language: 'en', original: 'ja',
  counts: { chapters: 2 }, direction: 'rtl', schedule: ['mon', 'thu'],
  links: [{ site: 'tracker', id: '1', url: 'https://tracker.example/manga/1' }],
  related: [{ ref: 'def', relation: 'sequel', title: 'Part two' }, { ref: 'ghi', relation: 'translation', language: 'fr' }],
  uploader: 'someone',
  chapters: [
    { ref: 'abc~1', number: 1, volume: 1, title: 'Start', posted: 1_700_000_100, groups: ['Group'], language: 'en', pages: 20 },
    { ref: 'abc~2', number: 2.5, lock: { kind: 'paid', freeAt: 1_800_000_000 }, thumbnail: 'https://example.org/t/2.jpg', extra: { id: 9 } },
    { ref: 'abc~v1', kind: 'volume', number: 1 },
  ],
  stats: { score: 8.4, votes: 120 },
  extra: { raw: { id: 'abc' } },
};

test('L3.1 an answer that fits comes back as it was written', () => {
  const reading = readItem(full, ctx);
  assert.deepEqual(reading.findings, []);
  assert.deepEqual(reading.value, full);
});

test('L3.1 an answer that doesn\'t fit fails the call as changed', () => {
  for (const bad of [null, 'text', {}, { ref: 'a' }, { ref: '', title: 'T' }, { ref: 'a', title: 5 }, { ref: 'a', title: 'T', posted: '2020' },
    { ref: 'a', title: 'T', rating: 'x' }, { ref: 'a', title: 'T', direction: 'up' }, { ref: 'a', title: 'T', tags: 'none' }, { ref: 'a', title: 'T', counts: { pages: 1.5 } },
    { ref: 'a', title: 'T', language: 'English' }, { ref: 'a', title: 'T', chapters: [{ ref: 'c', lock: {} }] }, { ref: 'a', title: 'T', people: [{ roles: ['art'] }] }]) {
    assert.throws(() => fit(readItem(bad, ctx)), (e) => e instanceof SourceError && e.code === 'changed', JSON.stringify(bad));
  }
});

test('L6.4 derive answers an item as far as the kept record holds it, or null: a field it lacks is left out, a title among them', () => {
  assert.deepEqual(fit(readDerived({ ref: 'a', tags: [{ kind: 'genre', name: 'action' }] }, ctx)), { ref: 'a', tags: [{ kind: 'genre', name: 'action' }] }, 'no title kept');
  assert.deepEqual(fit(readDerived({ category: 'manga' }, ctx)), { category: 'manga' }, 'no ref either: the gallery keeps its own');
  assert.deepEqual(fit(readDerived(null, ctx)), { none: true }, 'nothing it can read');
  for (const bad of ['text', { ref: '' }, { title: 5 }, { posted: '2020' }]) {
    assert.throws(() => fit(readDerived(bad, ctx)), (e) => e instanceof SourceError && e.code === 'changed', JSON.stringify(bad));
  }
});

test('L3.2 a field the library doesn\'t know is dropped, never refused', () => {
  const reading = readItem({ ref: 'a', title: 'T', mood: 'calm', chapters: [{ ref: 'c', colour: true }] }, ctx);
  assert.deepEqual(fit(reading), { ref: 'a', title: 'T', chapters: [{ ref: 'c' }] });
  assert.deepEqual(reading.findings.map((f) => [f.at, f.point, f.fatal]), [['item.mood', 'S2.1', false], ['item.chapters[0].colour', 'S2.1', false]]);
});

test('L3.3 a word the library doesn\'t know, in a list that can grow, reads as the list\'s general one', () => {
  const reading = readItem({
    ref: 'a', title: 'T', category: 'webcomic', status: 'paused',
    tags: [{ kind: 'mood', name: 'calm' }], people: [{ name: 'P', roles: ['letterer', 'art'] }],
    related: [{ ref: 'b', relation: 'spin-off' }], chapters: [{ ref: 'c', lock: { kind: 'region' } }],
  }, ctx);
  assert.deepEqual(fit(reading), {
    ref: 'a', title: 'T', category: 'misc',
    tags: [{ kind: 'other', name: 'calm' }], people: [{ name: 'P', roles: ['art'] }],
    related: [{ ref: 'b', relation: 'other' }], chapters: [{ ref: 'c', lock: {} }],
  });
  assert.ok(reading.findings.length === 6 && reading.findings.every((f) => f.point === 'S2.4' && !f.fatal));
});

test('S2.2 absence is absence: an empty value is left out, and found', () => {
  const reading = readItem({ ref: 'a', title: 'T', description: '  ', uploader: 'N/A', tags: [], counts: { pages: 0 }, posted: 0, years: {}, altTitles: [{ text: 'unknown' }] }, ctx);
  assert.deepEqual(fit(reading), { ref: 'a', title: 'T' });
  assert.deepEqual(new Set(reading.findings.map((f) => f.point)), new Set(['S2.2']));
  assert.equal(reading.findings.length, 8);
});

test('S2.3 text is text: markup and character entities are found', () => {
  const at = (item: object) => readItem({ ref: 'a', title: 'T', ...item }, ctx).findings.filter((f) => f.point === 'S2.3').map((f) => f.at);
  assert.deepEqual(at({ description: 'A <b>bold</b> claim' }), ['item.description']);
  assert.deepEqual(at({ uploader: 'Tom &amp; Jerry' }), ['item.uploader']);
  assert.deepEqual(at({ uploader: 'It&#39;s' }), ['item.uploader']);
  assert.deepEqual(at({ description: 'x < y and a & b; 3 > 2' }), []);
  assert.deepEqual(at({ description: 'A line<br/>and <a href="/x">a link</a>' }), ['item.description']);
  assert.deepEqual(at({ description: 'The spy known as <Twilight>, from <Studio one>' }), [], 'a site\'s own words in angle brackets are text');
});

test('L3.6 a category or a rating outside the app\'s own is known once its source declares it', () => {
  const declares = { ...ctx, words: wordsOf({ words: { category: [{ id: 'audio drama', name: 'Audio drama' }], rating: [{ id: 'mature', name: 'Mature' }] } }) };
  const answer = { ref: 'a', title: 'T', category: 'audio drama', rating: 'mature' };
  assert.deepEqual(fit(readItem(answer, declares)), answer);
  const undeclared = readItem(answer, ctx);
  assert.deepEqual(undeclared.findings.map((f) => [f.at, f.point, f.fatal]), [['item.category', 'S2.4', false], ['item.rating', 'S2.4', true]],
    'a category it doesn\'t know reads as misc, and a rating it doesn\'t know doesn\'t fit');
  assert.deepEqual(wordsOf({}), { category: ['manga', 'doujinshi', 'manhwa', 'manhua', 'novel', 'artist cg', 'game cg', 'image set', 'cosplay', 'western', 'anime', 'misc'], rating: ['safe', 'suggestive'] },
    'the words the app ships');
});

test('L3.4 sizes are capped', () => {
  const fatal = (item: object) => readItem({ ref: 'a', title: 'T', ...item }, ctx).findings.filter((f) => f.fatal).map((f) => f.point);
  assert.deepEqual(fatal({ uploader: 'x'.repeat(2001) }), ['L3.4']);
  assert.deepEqual(fatal({ description: 'x'.repeat(20000) }), []);
  assert.deepEqual(fatal({ description: 'x'.repeat(20001) }), ['L3.4']);
  assert.deepEqual(fatal({ extra: 'x'.repeat(128 * 1024) }), ['L3.4']);
  assert.deepEqual(fatal({ tags: Array.from({ length: 20001 }, () => ({ kind: 'tag', name: 't' })) }), ['L3.4']);
  assert.deepEqual(readItem({ ref: 'r'.repeat(129), title: 'T' }, ctx).findings.map((f) => f.point), ['L3.4']);
});

test('L3.5 an address is https, and a picture\'s is on a declared host', () => {
  const fatal = (item: object, c = ctx) => readItem({ ref: 'a', title: 'T', ...item }, c).findings.filter((f) => f.fatal).map((f) => [f.at, f.point]);
  assert.deepEqual(fatal({ cover: 'https://elsewhere.example/c.jpg' }), [['item.cover', 'L3.5']]);
  assert.throws(() => fit(readItem({ ref: 'a', title: 'T', cover: 'https://elsewhere.example/c.jpg' }, ctx)),
    { message: 'item.cover is on elsewhere.example, a host the manifest doesn\'t declare' }, 'the error says what happened');
  assert.deepEqual(fatal({ cover: 'http://example.org/c.jpg' }), [['item.cover', 'L3.5']]);
  assert.deepEqual(fatal({ cover: { id: 5 } }), [['item.cover', 'L3.5']], 'a value is for a source that has the call');
  assert.deepEqual(fatal({ cover: { id: 5 } }, { ...ctx, calls: { cover: true, page: false } }), []);
  assert.deepEqual(fatal({ links: [{ site: 'x', url: 'ftp://x.org/1' }] }), [['item.links[0].url', 'L3.5']]);
});

test('a list\'s part, a chapter list\'s, pages and thumbnails', () => {
  assert.deepEqual(fit(readCards({ items: [{ ref: 'a', title: 'T' }], next: { page: 2 } }, ctx)), { items: [{ ref: 'a', title: 'T' }], next: { page: 2 } });
  assert.deepEqual(fit(readCards({ items: [], next: null }, ctx)), { items: [], next: null }, 'a part may be empty');
  assert.throws(() => fit(readCards({ items: [{ ref: 'a', title: 'T' }] }, ctx)), /next/);
  assert.deepEqual(fit(readChapters({ items: [{ ref: 'c1', number: 1 }], next: null }, ctx)), { items: [{ ref: 'c1', number: 1 }], next: null });
  assert.deepEqual(fit(readPages([{ picture: 'https://a.cdn.example.net/1.jpg', width: 800, height: 1200 }], ctx)), [{ picture: 'https://a.cdn.example.net/1.jpg', width: 800, height: 1200 }]);
  assert.throws(() => fit(readPages([], ctx)), /at least one page/);
  assert.throws(() => fit(readPages([{ picture: 'https://elsewhere.example/1.jpg' }], ctx)), /doesn't declare/);
  assert.deepEqual(fit(readPages([{ picture: ['hash', 3] }], { ...ctx, calls: { cover: false, page: true } })), [{ picture: ['hash', 3] }]);
  const sheet = { picture: 'https://example.org/sheet.jpg', x: 0, y: 0, w: 100, h: 140 };
  assert.deepEqual(fit(readThumbs({ items: [{ page: 1, picture: sheet }, { page: 2, picture: 'https://example.org/t2.jpg' }], next: null }, ctx)).items.length, 2);
  assert.deepEqual(fit(readArchive({ url: 'https://example.org/a.zip' }, ctx)), { url: 'https://example.org/a.zip' });
  assert.throws(() => fit(readArchive({ url: 'https://elsewhere.example/a.zip' }, ctx)));
  assert.deepEqual(fit(readAccount({ name: 'me' })), { name: 'me' });
  assert.deepEqual(fit(readAccount(null)), { none: true });
  assert.deepEqual(fit(readRead({ ref: 'a', kept: { token: 't' }, chapter: 'a~1' })), { ref: 'a', kept: { token: 't' }, chapter: 'a~1' });
});

test('S9.3 moved answers today\'s ref, or the series and what finds it in its chapter list', () => {
  assert.equal(fit(readMoved('a~1')), 'a~1');
  assert.deepEqual(fit(readMoved(null)), { none: true });
  const match = { number: 3, kind: 'volume', language: 'en', posted: 1_700_000_000, extra: { type: 'official' } };
  assert.deepEqual(fit(readMoved({ series: 'a', match })), { series: 'a', match });
  for (const bad of ['', { series: 'a' }, { series: 'a', match: {} }, { series: 'a', match: { number: 'three' } }, { series: 'a', match: { number: 3, kind: 'chapter' } }, { series: 'a', match: { number: 3, extra: 'x' } }, { match: { number: 3 } }]) {
    assert.throws(() => fit(readMoved(bad)), SourceError, JSON.stringify(bad));
  }

  const chapters = [
    { ref: 'a~1', number: 3, language: 'en', posted: 1_600_000_000, extra: { type: 'unofficial' } },
    { ref: 'a~2', number: 3, language: 'en', posted: 1_700_000_000, extra: { type: 'official' } },
    { ref: 'a~3', number: 3, language: 'es', posted: 1_700_000_000 },
    { ref: 'a~v-1', kind: 'volume' as const, number: 3, language: 'en' },
  ];
  const found = (m: object) => matchMoved({ number: 3, ...m }, chapters)?.ref ?? null;
  assert.equal(found({ language: 'en', posted: 1_700_000_000 }), 'a~2', 'the one posted when it says');
  assert.equal(found({ language: 'en', extra: { type: 'official' } }), 'a~2', 'else the one whose extra holds what it names');
  assert.equal(found({ language: 'en', posted: 1, extra: { type: 'unofficial' } }), 'a~1');
  assert.equal(found({ language: 'en' }), 'a~1', 'else the first of its number');
  assert.equal(found({ language: 'es' }), 'a~3');
  assert.equal(found({ kind: 'volume' }), 'a~v-1', 'a volume is found among the volumes');
  assert.equal(found({ language: 'fr' }), null, 'none of its number and language: it stays as it is');
  assert.equal(matchMoved({ number: 4 }, chapters), null);
});

test('S1.13 S1.14 what a ref and a short id may be', () => {
  for (const good of ['abc', '123', 'a.b_c~d:e-f', '9f2c1a3e-7b4d-4c1e-9a55-0d6f2b1c3e4f', '123456789012']) assert.equal(refFault(good), null, good);
  for (const bad of ['', '-abc', 'a/b', 'a b', 'https://example.org/a', '1234567890123', 'x'.repeat(129), 'a?b']) assert.notEqual(refFault(bad), null, bad);
  assert.equal(shortIdFault('9f2c1a3e'), null);
  assert.notEqual(shortIdFault('x'.repeat(25)), null);
  assert.notEqual(shortIdFault('a.b'), null);
});

test('S1.8 the fields an answer fills, by the names `gives` uses', () => {
  assert.deepEqual([...givenBy(full)].sort(), ['altTitles', 'category', 'chapter.extra', 'chapter.groups', 'chapter.kind', 'chapter.language', 'chapter.lock',
    'chapter.number', 'chapter.pages', 'chapter.posted', 'chapter.thumbnail', 'chapter.title', 'chapter.volume', 'chapters', 'counts.chapters', 'cover',
    'description', 'direction', 'language', 'links', 'original', 'people', 'posted', 'rating', 'related', 'schedule', 'stats.score', 'stats.votes', 'status',
    'tags', 'updated', 'uploader', 'years'].filter((name) => name !== 'chapter.extra'));
});
