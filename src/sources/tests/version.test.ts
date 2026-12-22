// version.test.ts — a source's version: read, compared and counted on (src/sources/version.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { isLater, nextVersion, versionIn } from '../version.ts';

test('a version is a major, then its releases; a whole number, as the first packages said it, is one too', () => {
  assert.deepEqual(['1', '1.1', '1.10', '12.3', 1, 3].map(versionIn), ['1', '1.1', '1.10', '12.3', '1', '3']);
  for (const not of ['', '0', '1.0', '1.01', '1.', 'v1', '1.1.1', '../1', 1.1, 0, -1, null, undefined, {}]) assert.equal(versionIn(not), null, String(not));
});

test('which comes later: by the major, then by the release, never as text or a decimal', () => {
  for (const [a, b] of [['1.1', '1'], ['1.10', '1.9'], ['2', '1.12'], ['2.1', '2']] as const) assert.deepEqual([isLater(a, b), isLater(b, a)], [true, false], `${a} after ${b}`);
  assert.equal(isLater('1.1', '1.1'), false);
});

test('the next release: a .x under the spec\'s major; a new major starts at its own number', () => {
  assert.deepEqual([nextVersion(undefined, '1.0'), nextVersion('1', '1.0'), nextVersion('1.9', '1.3'), nextVersion('1.4', '2.0')], ['1', '1.1', '1.10', '2']);
});
