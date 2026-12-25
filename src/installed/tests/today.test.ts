// today.test.ts — the model's answers in the shapes Browse speaks today (../today.ts): data in, data out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { manifest } from '../../sources/tests/kit.ts';
import type { Auth, Item } from '../../sources/types.ts';
import { cardOf, chapterOf, failureOf, howOf, itemOf, pictureValue, sourceOf, tagsOf, thumbOf, titleOf } from '../today.ts';
import { SourceError } from '../../sources/errors.ts';

const listed = (more = {}) => ({ id: 'example', version: '1', name: 'Example', manifest: manifest(more), unavailable: [], without: [] });

test('a source as Browse lists it: its lists, search, filters, orders and the kinds of tag its search takes; one that can\'t run here, not at all', () => {
  assert.deepEqual(sourceOf(listed({
    names: { ja: 'エグザンプル' }, lists: ['popular', { id: 'weekly', name: 'Weekly' }],
    search: { tags: ['tag', 'tag:female', 'genre', 'parody'], sorts: ['latest', { id: 'views', name: 'Views' }] },
    filters: [{ id: 'genre', kind: 'one', on: ['popular'], options: ['all', { id: 'drama', name: 'Drama' }], default: 'all' }],
    details: 'apart',
  })), {
    id: 'example', name: 'Example', names: { ja: 'エグザンプル' }, lists: ['popular', { id: 'weekly', name: 'Weekly' }], search: true,
    filters: [{ id: 'genre', kind: 'one', on: ['popular'], options: ['all', { id: 'drama', name: 'Drama' }], default: 'all' }],
    sorts: ['latest', { id: 'views', name: 'Views' }], tags: ['tag', 'tag:female', 'parody'], detailsApart: true,
  });
  assert.deepEqual(sourceOf({ ...listed(), unreleased: true }), { id: 'example', name: 'Example', unreleased: true, lists: ['popular', 'latest'], search: false, detailsApart: false });
  assert.equal(sourceOf(listed({ settings: [{ id: 'quality', name: 'Quality', kind: 'one', options: ['original', 'light'], default: 'light' }] }))!.quality, true, 'its pictures in more than one quality');
  assert.equal(sourceOf(listed({ settings: [{ id: 'languages', name: 'Languages', kind: 'many', options: ['en', 'fr'], default: ['en'] }] }))!.languages, true, 'its series may be in several languages');
  assert.deepEqual(sourceOf(listed({ search: { tags: ['group'], people: ['translator', 'art'], languages: ['en'] } }))!.tags, ['group', 'artist', 'language'], 'an artist and a language where its search finds by them');
  assert.equal(sourceOf(listed({ search: { people: ['translator'] } }))!.tags, undefined, 'a translator is no artist');
  const groups = [{ id: 'genre', name: 'Genres', names: { ja: 'ジャンル' }, options: ['drama', { id: 'sf', name: 'Sci-fi', names: { ja: 'SF' } }] }];
  const laid = sourceOf(listed({ spec: '1.2', search: {}, layout: [['part', 'pages'], ['tags']], filters: [
    { id: 'part', name: 'Part', kind: 'many', columns: 3, options: [{ id: 'main', name: 'Main', hint: 'The site\'s own' }] },
    { id: 'pages', name: 'Pages', kind: 'range', of: 'number', max: 5000 },
    { id: 'tags', name: 'Tags', kind: 'tags', exclude: true, match: ['all', 'any'], groups }] }))!;
  assert.deepEqual([laid.layout, laid.filters], [[['part', 'pages'], ['tags']], [
    { id: 'part', name: 'Part', kind: 'many', columns: 3, options: [{ id: 'main', name: 'Main', hint: 'The site\'s own' }] },
    { id: 'pages', name: 'Pages', kind: 'range', of: 'number', max: 5000 },
    { id: 'tags', name: 'Tags', kind: 'tags', exclude: true, match: ['all', 'any'], groups: [{ id: 'genre', name: 'Genres', options: ['drama', { id: 'sf', name: 'Sci-fi' }] }] }]], 'its layout, and each filter with all its kind takes');
  assert.equal(sourceOf({ ...listed(), unavailable: [{ why: 'page', says: 'it opens pages of its site' }] }), null);
  assert.equal(sourceOf({ id: 'broken', version: '1', name: 'broken', unavailable: [{ why: 'manifest', says: 'no manifest' }], without: [] }), null);
});

test('a source signs in where its sign-in is in a window of Shiori Desktop\'s (its site\'s page, or its cookies pasted) and the main process gives it; else it says none', () => {
  const auth: Auth = { kind: 'window', unlocks: ['adult'], page: 'https://www.example.org/login', cookies: ['example.org'] };
  const pasted: Auth = { kind: 'cookies', unlocks: ['adult'], cookies: ['example.org'], asks: ['s'] };
  assert.equal(sourceOf(listed({ auth }))!.signIn, true);
  assert.equal(sourceOf({ ...listed({ auth }), without: [{ why: 'sign-in', says: 'it runs signed out' }] })!.signIn, undefined);
  assert.equal(sourceOf(listed({ auth: pasted }))!.signIn, true);
  assert.equal(sourceOf({ ...listed({ auth: pasted }), without: [{ why: 'sign-in', says: 'it runs signed out' }] })!.signIn, undefined);
  assert.equal(sourceOf(listed({ auth: { kind: 'key', unlocks: ['archive'], key: { setting: 'k', header: 'x-key', on: ['example.org'] } } }))!.signIn, undefined);
  assert.equal(sourceOf(listed())!.signIn, undefined);
});

test('one title to show:the plain one, else English, else Japanese in Latin letters, else the first', () => {
  assert.equal(titleOf('Plain'), 'Plain');
  assert.equal(titleOf({ ja: '日本語', 'ja-Latn': 'Nihongo', en: 'English' }), 'English');
  assert.equal(titleOf({ ja: '日本語', 'ja-Latn': 'Nihongo' }), 'Nihongo');
  assert.equal(titleOf({ ko: '한국어', ja: '日本語' }), '한국어');
});

test('tags in the library\'s types: category, rating and language (the manifest\'s where the card says none), artists, then tags of a kind the library has', () => {
  const m = manifest({ defaults: { category: 'manga', language: 'ja' } });
  const card: Item = {
    ref: 'a', title: 'A', rating: 'safe',
    people: [{ name: 'Writer', roles: ['story'] }, { name: 'Drawer', roles: ['art'] }, { name: 'Plain' }, { name: 'Translator', roles: ['translator'] }],
    tags: [{ kind: 'tag', name: 'school' }, { kind: 'tag:female', name: 'glasses' }, { kind: 'genre', name: 'drama' }, { kind: 'parody', name: 'original' },
      { kind: 'character', name: 'someone' }, { kind: 'group', name: 'circle' }, { kind: 'cosplayer', name: 'model' }, { kind: 'magazine', name: 'weekly' },
      { kind: 'tag', name: 'school' }],
  };
  assert.deepEqual(tagsOf(card, m), [
    { type: 'category', name: 'manga' }, { type: 'rating', name: 'safe' }, { type: 'language', name: 'japanese' },
    { type: 'artist', name: 'Writer' }, { type: 'artist', name: 'Drawer' }, { type: 'artist', name: 'Plain' },
    { type: 'tag', name: 'school' }, { type: 'tag:female', name: 'glasses' }, { type: 'tag', name: 'drama' }, { type: 'parody', name: 'original' },
    { type: 'character', name: 'someone' }, { type: 'group', name: 'circle' }, { type: 'artist', name: 'model' },
  ]);
  // A language by its code, else by its primary part; one the library has no name for, none.
  const lang = (language: string) => tagsOf({ ref: 'a', title: 'A', language }, manifest()).map((t) => t.name);
  assert.deepEqual([lang('pt-BR'), lang('en-GB'), lang('zh-TW'), lang('xx')], [['portuguese (brazil)'], ['english'], ['chinese (traditional)'], []]);
});

test('a card: its title, its cover as a value cover() takes back, its details where it has any, its short id', () => {
  const m = manifest();
  assert.deepEqual(cardOf({ ref: 'a', title: { en: 'A' }, cover: 'https://img.cdn.example.net/a.png', counts: { pages: 20, chapters: 3 }, posted: 5 }, m, 'A1'), {
    ref: 'a', title: 'A', cover: '"https://img.cdn.example.net/a.png"', details: { numPages: 20, numChapters: 3 }, short: 'A1',
  });
  assert.deepEqual(cardOf({ ref: 'b', title: 'B', cover: { id: 7 } }, m), { ref: 'b', title: 'B', cover: '{"id":7}' });
  assert.equal(pictureValue({ id: 7 }), '{"id":7}');
});

test('an item: a series with its chapters, or a single work with its length and thumbnails; its Japanese title and when it was posted', () => {
  const m = manifest({ defaults: { direction: 'rtl' } });
  const item: Item = { ref: 'w', title: { en: 'Work', ja: '作品' }, cover: 'https://img.cdn.example.net/w.png', counts: { pages: 12 }, posted: 100, thumbs: true };
  assert.deepEqual(itemOf(item, null, m, 'W'), {
    ref: 'w', title: 'Work', cover: '"https://img.cdn.example.net/w.png"', short: 'W',
    details: { numPages: 12, japanese: '作品', posted: 100 }, direction: 'rtl', length: 12, thumbs: true,
  });
  // The other versions its source links, each with its language, and its own; a series' are its chapters'.
  const versions: Item = { ref: 'w', title: 'Work', language: 'ja', related: [{ ref: 'x', relation: 'translation', title: 'Work EN', language: 'en' }, { ref: 'y', relation: 'similar' }] };
  assert.deepEqual(itemOf(versions, null, m), { ref: 'w', title: 'Work', details: { tags: [{ type: 'language', name: 'japanese' }] }, direction: 'rtl', language: 'ja', others: [{ ref: 'x', title: 'Work EN', language: 'en' }] });
  assert.equal(itemOf(versions, [], m).others, undefined);
  const series = itemOf({ ref: 's', title: 'Series', direction: 'vertical', altTitles: [{ lang: 'ja', text: 'シリーズ' }] }, [
    { ref: 'c1', number: 1, title: 'Start' }, { ref: 'c2', number: 2 }, { ref: 'c3', title: 'Extra', lock: { kind: 'paid' } }, { ref: 'c4' },
  ], m);
  assert.deepEqual(series, {
    ref: 's', title: 'Series', details: { japanese: 'シリーズ' }, direction: 'vertical',
    chapters: [{ ref: 'c1', title: '#1 Start', locked: false, number: 1 }, { ref: 'c2', title: '#2', locked: false, number: 2 }, { ref: 'c3', title: 'Extra', locked: true }, { ref: 'c4', title: 'c4', locked: false }],
  });
  assert.deepEqual(chapterOf({ ref: 'v', kind: 'volume', number: 3 }), { ref: 'v', title: '#3', locked: false, number: 3, kind: 'volume' });
  assert.deepEqual(chapterOf({ ref: 'r', number: 34, title: 'Home', language: 'en', groups: ['A', 'B'] }),
    { ref: 'r', title: '#34 Home', locked: false, number: 34, language: 'en', groups: ['A', 'B'] });
  assert.deepEqual(chapterOf({ ref: 'p', number: 4, pages: 9, thumbs: true }), { ref: 'p', title: '#4', locked: false, number: 4, length: 9, thumbs: true });
  // A Japanese title the same as the one shown says nothing more.
  assert.equal(itemOf({ ref: 'j', title: 'タイトル' }, null, manifest({ defaults: { title: 'ja' } })).details, undefined);
});

test('thumbnails: a picture as a value, or the part of a sheet with the sheet as one', () => {
  assert.deepEqual(thumbOf({ page: 1, picture: 'https://img.cdn.example.net/t1.png' }), { page: 1, picture: '"https://img.cdn.example.net/t1.png"' });
  assert.deepEqual(thumbOf({ page: 2, picture: { picture: 'https://img.cdn.example.net/sheet.png', x: 10, y: 0, w: 10, h: 14 } }),
    { page: 2, picture: { picture: '"https://img.cdn.example.net/sheet.png"', x: 10, y: 0, w: 10, h: 14 } });
});

test('an artist or a language pressed is searched as a person by the role the search finds one by, and as a language\'s code; a language it doesn\'t name, not at all', () => {
  const m = manifest({ search: { tags: ['group'], people: ['art'], languages: ['en', 'ja'] } });
  assert.deepEqual(howOf({ tags: [{ type: 'artist', name: 'someone' }, { type: 'group', name: 'circle' }, { type: 'language', name: 'Japanese' }] }, m),
    { tags: [{ kind: 'group', name: 'circle' }], people: [{ name: 'someone', role: 'art' }], language: 'ja' });
  assert.equal(howOf({ tags: [{ type: 'language', name: 'chinese' }] }, m), null);
  assert.equal(howOf({ tags: [{ type: 'language', name: 'english' }, { type: 'language', name: 'japanese' }] }, m), null, 'a work is in one language');
});

test('what the page chose, in the model\'s terms; a failure in the page\'s codes', () => {
  const m = manifest();
  assert.equal(howOf(undefined, m), undefined);
  assert.equal(howOf({}, m), undefined);
  assert.deepEqual(howOf({ filters: { genre: 'drama' }, sort: 'views', tags: [{ type: 'tag:female', name: 'glasses' }] }, m),
    { filters: { genre: 'drama' }, sort: 'views', tags: [{ kind: 'tag:female', name: 'glasses' }] });
  assert.deepEqual(failureOf(new SourceError('banned', 'banned for a day')), { code: 'unavailable', message: 'banned for a day' });
  assert.deepEqual(failureOf(new SourceError('check', 'a warning', { page: 'https://example.org/one' })), { code: 'check', message: 'a warning', page: 'https://example.org/one' });
  assert.deepEqual(failureOf(new SourceError('check', 'no page to pass it on')), { code: 'unavailable', message: 'no page to pass it on' });
  assert.deepEqual(failureOf(new SourceError('sign-in')), { code: 'sign-in', message: 'sign-in' });
  assert.deepEqual(failureOf(new Error('odd')), { code: 'changed', message: 'odd' });
});
