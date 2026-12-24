// series-members.test.mjs — what a series' list says of a member, kept whole wherever an entry is copied, and how its
// versions are named and told apart (app/js/storage/series-members.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { countOf, firstLanguage, memberFields, memberPlaces, membersOf, renamedVersion, shownVersion, versionFolders, versionKey, versionName, versionsOf, withVersions } from '../js/storage/series-members.js';
import { seriesManifest } from '../js/storage/gallery-files.js';
import { seriesOf } from '../js/storage/folder-content.js';
import { planAttach } from '../js/series-plan.js';

const title = (english) => ({ english, japanese: '', pretty: '' });
const WHOLE = { number: 34, language: 'en', groups: ['Home Hero Scans'] };

test('a member says its number, kind, lock, language and groups, and nothing empty', () => {
  assert.deepEqual(memberFields({ id: '1', title: 'x', ...WHOLE, kind: 'volume', locked: true, other: 1 }), { ...WHOLE, kind: 'volume', locked: true });
  assert.deepEqual(memberFields({ number: 0 }), { number: 0 });
  for (const entry of [null, {}, { number: '', kind: 'chapter', locked: false, language: '', groups: [] }]) assert.deepEqual(memberFields(entry), {});
});

test('a version is named by its language and groups', () => {
  assert.equal(versionName(WHOLE), 'English - Home Hero Scans');
  assert.equal(versionName({ language: 'en', groups: ['Dead-chan', 'Unknown III'] }), 'English - Dead-chan, Unknown III');
  assert.equal(versionName({ language: 'es-419', groups: ['Unofficial'] }), 'Spanish (Latin America) - Unofficial');
  assert.equal(versionName({ language: 'ja' }), 'Japanese');
  assert.equal(versionName({ groups: ['A'] }), 'A');
  assert.equal(versionName({}), '');
  assert.equal(versionName({ language: 'not a code' }), 'not a code');
});

test('the same groups in another order or case are the same version; another language isn\'t', () => {
  assert.equal(versionKey({ language: 'en', groups: ['A', 'B'] }), versionKey({ language: 'en', groups: ['b', 'a '] }));
  assert.notEqual(versionKey({ language: 'en', groups: ['A'] }), versionKey({ language: 'ja', groups: ['A'] }));
  assert.notEqual(versionKey({ language: 'en' }), versionKey({ language: 'en', groups: ['A'] }));
});

// Three English releases (Official has the most), one number only Japanese has, one French.
const ch = (id, number, language, group, more = {}) => ({ id, title: id, number, language, ...(group ? { groups: [group] } : {}), ...more });
const SERIES = [ch('a1', 1, 'en', 'Official'), ch('b1', 1, 'en', 'Fans'), ch('a2', 2, 'en', 'Official', { locked: true }), ch('b2', 2, 'en', 'Fans'),
  ch('b3', 3, 'en', 'Fans', { posted: 5 }), ch('c3', 3, 'en', 'Late', { posted: 9 }), ch('a5', 5, 'en', 'Official'), ch('a6', 6, 'en', 'Official'),
  ch('j1', 1, 'ja'), ch('j4', 4, 'ja'), ch('f1', 1, 'fr', 'Équipe')];
const names = (versions) => versions.map((v) => `${v.every ? 'every ' : ''}${versionName(v)}${v.empty ? ' (empty)' : ` ${v.count}`}`);
const ids = (list) => list.map((m) => m.id);

test('the language read first: the app\'s, its script told apart, then English, Japanese, then as they come', () => {
  assert.equal(firstLanguage(['fr', 'en', 'pt-BR'], ['pt-BR']), 'pt-BR');
  assert.equal(firstLanguage(['pt', 'pt-BR'], ['pt-BR']), 'pt-BR');
  assert.equal(firstLanguage(['en', 'pt'], ['pt-BR']), 'pt', 'the nearest of it');
  assert.equal(firstLanguage(['zh-Hans', 'zh-Hant'], ['zh-TW']), 'zh-Hant');
  assert.equal(firstLanguage(['fr', 'ja', 'en'], ['ko']), 'en');
  assert.equal(firstLanguage(['fr', 'ja'], []), 'ja');
  assert.equal(firstLanguage(['fr', 'es'], []), 'fr');
  assert.equal(firstLanguage([], []), undefined);
});

test('a version renamed: a label on it, so what its source adds later is in it; emptied, gone', () => {
  const members = [{ id: '1', language: 'en', groups: ['North'], number: 1 }, { id: '2', language: 'en', groups: ['South'], number: 1 }];
  const listed = renamedVersion([{ language: 'fr' }], { language: 'en', groups: ['North'] }, 'Mine');
  assert.deepEqual(listed, [{ language: 'fr' }, { language: 'en', groups: ['North'], name: 'Mine' }]);
  const more = [...members, { id: '3', language: 'en', groups: ['north'], number: 2 }];
  assert.deepEqual(versionsOf(more, listed, ['en']).map((v) => [v.name, v.count, v.empty]), [['', 3, false], ['Mine', 2, false], ['', 1, false], ['', 0, true]]);
  assert.deepEqual(withVersions(listed, [{ language: 'en', groups: ['North'] }]), listed, 'listed again by its source, it keeps its name');
  assert.deepEqual(renamedVersion(renamedVersion(null, {}, 'Mine'), {}, ''), [], 'one that says nothing');
});

test('a series\' versions: by language as preferred, all of a language first, what it has nothing of last', () => {
  const listed = [{ language: 'de' }, { language: 'ja' }, { version: 'Mine' }];
  assert.deepEqual(names(versionsOf(SERIES, listed)), ['every English 8', 'English - Official 4', 'English - Fans 3', 'English - Late 1', 'Japanese 2', 'French - Équipe 1', 'German (empty)', 'Mine (empty)']);
  assert.deepEqual(names(versionsOf(SERIES, [], ['fr']))[0], 'French - Équipe 1');
  // One release: no "all" of it. A series that says nothing: one version, with no name.
  assert.deepEqual(names(versionsOf([ch('x', 1, 'en', 'A')])), ['English - A 1']);
  assert.deepEqual(names(versionsOf([{ id: 'x' }, { id: 'y' }])), [' 2']);
});

test('the version shown: the one chosen while it is there, else the first', () => {
  const versions = versionsOf(SERIES);
  assert.equal(shownVersion(versions, versionKey({ language: 'ja' })).language, 'ja');
  assert.equal(shownVersion(versions, 'gone').key, 'every:en');
  assert.equal(shownVersion([], null), null);
});

test('all of a language: each number once, the fullest release first, an open one before a locked one, a missing number from the next language', () => {
  const shown = (key, order) => ids(membersOf(SERIES, shownVersion(versionsOf(SERIES, [], order), key), order));
  assert.deepEqual(shown(null), ['a1', 'b2', 'b3', 'j4', 'a5', 'a6']);
  assert.deepEqual(shown(versionKey({ language: 'en', groups: ['Fans'] })), ['b1', 'b2', 'b3'], 'one release: its own alone');
  assert.deepEqual(shown(null, ['ja']), ['j1', 'j4']);
  // Two releases as full as each other: the one posted last.
  const two = [ch('o', 1, 'en', 'A', { posted: 1 }), ch('n', 1, 'en', 'B', { posted: 2 })];
  assert.deepEqual(ids(membersOf(two, shownVersion(versionsOf(two)))), ['n']);
});

test('a chapter that says nothing is in the series\' first language; one put in a version by hand is in that one alone', () => {
  const mixed = [ch('a', 1, 'en', 'A'), { id: 'added' }, { id: 'mine', version: 'Mine', number: 1 }];
  const versions = versionsOf(mixed);
  assert.deepEqual(names(versions), ['every English 2', 'English - A 1', 'English 1', 'Mine 1']);
  assert.deepEqual(ids(membersOf(mixed, versions[0])), ['a', 'added']);
  assert.deepEqual(ids(membersOf(mixed, versions[3])), ['mine']);
  // Galleries joined by hand, saying nothing: the series as it always was.
  const plain = [{ id: 'x' }, { id: 'y' }];
  assert.deepEqual(membersOf(plain, shownVersion(versionsOf(plain))), plain);
});

test('a series counts each number once, and what has no number by its fullest version', () => {
  assert.equal(countOf(SERIES), 6);
  assert.equal(countOf([{ id: 'x' }, { id: 'y' }, { id: 'z', locked: true }]), 2);
  assert.equal(countOf([{ id: 'x' }, { id: 'v', version: 'Mine' }]), 1);
  assert.equal(countOf([{ number: 1 }, { number: 1, kind: 'volume' }]), 2);
});

test('a series\' versions have folders from its second on, each name kept once given', () => {
  const en = { id: '1', number: 1, language: 'en', groups: ['One'] }, ja = { id: '2', number: 1, language: 'ja' };
  assert.equal(versionFolders([en], [], null), null);
  assert.equal(versionFolders([en], [{ language: 'fr', empty: true }], null), null, 'one listed, with no chapter of it here, makes none');
  const had = versionFolders([en, ja], [], null);
  assert.deepEqual(had, { [versionKey(en)]: 'English - One', [versionKey(ja)]: 'Japanese' });
  assert.deepEqual(versionFolders([ja], [], had), had, 'left with one: they stay');
  const named = versionFolders([en, { ...ja, version: 'english - ONE' }], [], had);
  assert.equal(named['own:english - ONE'], 'english - ONE (2)', 'never two that differ only in case');
  assert.deepEqual(Object.values(versionFolders([{ id: '1' }, { id: '2', version: 'a/b: c?' }], [], null)), ['1', 'a b c'], 'no language: "1"; only what a folder may be called');
  assert.deepEqual(Object.values(versionFolders([{ id: '1' }, { id: '2', version: 'Mine' }], [], null, { language: 'en' })), ['English', 'Mine'], 'what the series\' tags say');
});

test('where a series\' chapters go in its folder', () => {
  const chapters = [{ id: '1' }, { id: '2', version: 'Mine' }, { id: '3', version: 'Mine' }];
  const at = (owner) => [...memberPlaces(owner)].map(([id, p]) => [id, p.folder, p.index, p.at]);
  assert.deepEqual(at({ chapters }), [['1', '', 0, 0], ['2', '', 1, 1], ['3', '', 2, 2]]);
  assert.deepEqual(at({ chapters, versionFolders: versionFolders(chapters, [], null) }), [['1', '1', 0, 0], ['2', 'Mine', 0, 1], ['3', 'Mine', 1, 2]]);
  // One that says nothing stays in the folder it has, though a chapter in a language, which it would be shown with, joins.
  const more = [...chapters, { id: '4', language: 'ja' }];
  assert.deepEqual(at({ chapters: more, versionFolders: versionFolders(more, [], versionFolders(chapters, [], null)) }).map(([id, folder]) => [id, folder]), [['1', '1'], ['2', 'Mine'], ['3', 'Mine'], ['4', 'Japanese']]);
  assert.deepEqual(at(null), []);
});

test('joining a series and its folder\'s series.json keep all of it', () => {
  const metas = { 1: { galleryId: '1', title: title('One') }, 2: { galleryId: '2', title: title('Two') }, 5: { galleryId: '5', title: title('Five') } };
  const read = { meta: (id) => metas[id] ?? null, stat: () => null, children: () => [], need: () => { throw new Error('nothing to load'); } };
  const made = planAttach(read, '1', [{ id: '2', title: 'Two', ...WHOLE }]).writes.get('1');
  assert.deepEqual(made.chapters[1], { id: '2', title: 'Two', ...WHOLE });
  // The series joined into another: its members keep theirs.
  Object.assign(metas[1], made);
  assert.deepEqual(planAttach(read, '5', '1').writes.get('5').chapters.at(-1), { id: '2', title: 'Two', ...WHOLE });
  assert.deepEqual(memberFields(seriesOf(JSON.stringify(seriesManifest(metas[1]))).chapters[1]), WHOLE);
});
