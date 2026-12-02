// temporary-expiry.test.mjs — when a temporary gallery expires (storage/temporary.js): its last read plus the
// library's setting, or — never read — when it was made plus the setting; a change of the setting moves every one
// at once; a sweep never chooses one a reader shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KEEP_FOR, keepForOf, lastRead, expiresAt, dueOf } from '../js/storage/temporary.js';

const DAY = 86_400_000;
const made = (at) => ({ galleryId: String(at), addedAt: at });

test('a temporary gallery expires the setting after its last read; never read, after it was made', () => {
  assert.equal(KEEP_FOR, DAY, 'a day unless the library sets otherwise');
  assert.equal(expiresAt(made(1000), { readAt: 5000 }, 3 * DAY), 5000 + 3 * DAY);
  assert.equal(expiresAt(made(1000), null, 3 * DAY), 1000 + 3 * DAY);
  assert.equal(expiresAt(made(1000), { favorite: true }, 3 * DAY), 1000 + 3 * DAY, 'marks without a read');
  assert.equal(expiresAt({ galleryId: '2000' }, null, DAY), 2000 + DAY, 'a record without addedAt: its id\'s time');
  assert.equal(lastRead(made(1000), { readAt: 5000 }), 5000);
});

test('a setting that isn\'t a whole number of milliseconds above 0 is the default', () => {
  for (const bad of [undefined, null, 0, -1, 1.5, NaN, Infinity, '86400000', {}]) assert.equal(keepForOf(bad), DAY, String(bad));
  assert.equal(keepForOf(60_000), 60_000);
  assert.equal(expiresAt(made(1000), null, 'soon'), 1000 + DAY);
});

test('a change of the setting applies to every temporary gallery at once', () => {
  const entries = [
    { gid: 'a', stat: made(1000), marks: null },
    { gid: 'b', stat: made(1000), marks: { readAt: 10 * DAY } },
    { gid: 'c', stat: made(5.5 * DAY), marks: null },
  ];
  const now = 6 * DAY;
  assert.deepEqual(dueOf(entries, { keepFor: DAY, now, open: new Set() }), ['a'], 'a day: only the one made long ago');
  assert.deepEqual(dueOf(entries, { keepFor: 60_000, now, open: new Set() }), ['a', 'c'], 'a minute: every one not read since');
  assert.deepEqual(dueOf(entries, { keepFor: 30 * DAY, now, open: new Set() }), [], 'a month: none');
  assert.deepEqual(dueOf(entries, { keepFor: DAY, now: Infinity, open: new Set() }), ['a', 'b', 'c'], 'cleared: every one');
});

test('one a reader shows is never chosen, however long ago it expired', () => {
  const entries = [{ gid: '1', stat: made(1), marks: null }, { gid: '2', stat: made(1), marks: null }];
  assert.deepEqual(dueOf(entries, { keepFor: 1, now: 10 * DAY, open: new Set(['1']) }), ['2']);
  assert.deepEqual(dueOf(entries, { keepFor: 1, now: Infinity, open: new Set(['1', '2']) }), []);
  assert.equal(dueOf([{ gid: '3', stat: made(1000), marks: null }], { keepFor: 500, now: 1500, open: new Set() }).length, 1, 'due at its expiry');
});
