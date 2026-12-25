// download-plan.test.mjs — what each choice of a series' Download starts (src/lib/download-plan.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { lastRead, planOf } from '../../src/lib/download-plan.ts';

// Chapters 1 to `n`, each with a gallery of its number; those of `whole` have every page.
const list = (n, whole = []) => Array.from({ length: n }, (_, i) => ({ chapter: i + 1, title: `Chapter ${i + 1}`, gid: String(i + 1), lacks: !whole.includes(i + 1) }));
const said = (steps) => steps.map((s) => (s.from ? `${s.chapter} from ${s.from}` : s.chapter));
const plan = (chapters, marks = {}, stored = []) => {
  const read = new Map(Object.entries(marks)), at = lastRead(chapters, read);
  return Object.fromEntries(Object.entries(planOf(chapters, { at, left: read.get(chapters[at]?.gid), stored })).map(([k, v]) => [k, said(v)]));
};

test('the owner\'s example: chapter 1 left at page 3, then chapter 2 at page 6 of 10: the rest of chapter 2, then the next ones', () => {
  const marks = { 1: { page: 3, pages: 20, readAt: 100 }, 2: { page: 6, pages: 10, readAt: 200 } };
  const p = plan(list(30), marks, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(p['next-5'], ['2 from 7', 3, 4, 5, 6, 7]);
  assert.deepEqual(p['next-1'], ['2 from 7', 3]);
  assert.deepEqual([p['next-10'].length, p['next-25'].length], [11, 26]);
  assert.deepEqual([p.latest, p.all.length], [[30], 30], 'the latest and all are whole chapters');
});

test('the last read is by when, not by place', () => {
  assert.deepEqual(plan(list(9), { 8: { page: 1, pages: 5, readAt: 1 }, 3: { page: 5, pages: 5, readAt: 2 } })['next-1'], [4]);
});

test('nothing read: from the first one lacking pages', () => {
  assert.deepEqual(plan(list(8, [1, 2, 4]))['next-5'], [3, 5, 6, 7, 8]);
});

test('those saved already are not counted among the next; fewer left than asked, as many as there are', () => {
  const p = plan(list(6, [3, 4]), { 2: { page: 5, pages: 5, readAt: 1 } }, [1, 2, 3, 4, 5]);
  assert.deepEqual([p['next-1'], p['next-5']], [[5], [5, 6]], 'read to its end: nothing of it');
});

test('the rest of the one left is left out where it is here already, or was read to its end', () => {
  const left = { 2: { page: 2, pages: 4, readAt: 1 } };
  assert.deepEqual(plan(list(3), left, [2, 3, 4])['next-1'], [3], 'its later pages here, the first one not');
  assert.deepEqual(plan(list(3), left, [2, 3])['next-1'], ['2 from 3', 3]);
  assert.deepEqual(plan(list(3, [2]), left)['next-1'], [3], 'whole');
});

test('nothing left: no steps; the rest alone, where the last one is the one left', () => {
  assert.deepEqual(plan(list(3), { 3: { page: 9, pages: 9, readAt: 1 } }, [9]), { 'next-1': [], 'next-5': [], 'next-10': [], 'next-25': [], latest: [3], all: [1, 2, 3] });
  assert.deepEqual(plan(list(3, [3]), {}).latest, []);
  assert.deepEqual(plan(list(3), { 3: { page: 2, pages: 9, readAt: 1 } })['next-5'], ['3 from 3']);
  assert.deepEqual(plan([]), { 'next-1': [], 'next-5': [], 'next-10': [], 'next-25': [], latest: [], all: [] });
});

test('all may be more than the list (a series\' volumes beside its chapters)', () => {
  const chapters = list(2), all = [...chapters, { chapter: 'v1', title: 'Volume 1', gid: 'v', lacks: true }];
  assert.deepEqual(said(planOf(chapters, { all }).all), [1, 2, 'v1']);
});
