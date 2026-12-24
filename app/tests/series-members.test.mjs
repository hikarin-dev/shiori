// series-members.test.mjs — what a series' list says of a member, kept whole wherever an entry is copied, and how its
// versions are named and told apart (app/js/storage/series-members.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { memberFields, versionKey, versionName } from '../js/storage/series-members.js';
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
