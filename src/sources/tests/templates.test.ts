import test from 'node:test';
import assert from 'node:assert/strict';
import { fill, holes, linkOf, pageKey, readAddress, readPattern, refParts, shortOf, templateFault } from '../templates.ts';
import { manifest } from './kit.ts';

test('a template is text with holes', () => {
  assert.deepEqual(holes('{home}/g/{ref}/{token:8}'), [{ name: 'home' }, { name: 'ref' }, { name: 'token', take: 8 }]);
  assert.equal(fill('{a}-{b:2}', { a: 'x', b: 'wxyz' }), 'x-wx');
  assert.equal(fill('{a}-{b}', { a: 'x' }), null);
  assert.equal(templateFault('{ref}'), null);
  assert.notEqual(templateFault('{ref'), null);
  assert.notEqual(templateFault('{Ref}'), null);
  assert.notEqual(templateFault(''), null);
});

test('a ref with a shape is read into its parts', () => {
  assert.deepEqual(refParts({}, 'abc'), { ref: 'abc' });
  assert.deepEqual(refParts({ shape: '{title}~{chapter}' }, 'one-piece~1050.5'), { ref: 'one-piece~1050.5', title: 'one-piece', chapter: '1050.5' });
  assert.equal(refParts({ shape: '{title}~{chapter}' }, 'no-separator'), null);
});

test('S1.15 an item\'s own page: link, and reads back to the same ref', () => {
  const m = manifest({ refs: { item: { link: '{home}/g/{ref}/{token}/', reads: ['{home}/g/{ref}/{token}'], short: '{ref:8}' } } });
  assert.equal(linkOf(m, m.refs.item, '123', { token: 'abc' }), 'https://example.org/g/123/abc/');
  assert.equal(linkOf(m, m.refs.item, '123'), null, 'a value it names and hasn\'t is no address');
  for (const address of ['https://example.org/g/123/abc/', 'http://www.example.org/g/123/abc?p=2#top', 'example.org/g/123/abc']) {
    assert.deepEqual(readAddress(m, address), { ref: '123', kept: { token: 'abc' } }, address);
  }
  assert.equal(readAddress(m, 'https://example.org/g/123'), null);
  assert.equal(readAddress(m, 'https://other.example/g/123/abc'), null);
  assert.equal(shortOf(m.refs.item, '1234567890'), '12345678');
  assert.equal(shortOf({}, 'abc'), 'abc');
});

test('a pattern reads a parameter\'s value, whatever else the address carries', () => {
  assert.deepEqual(readPattern('{home}/view?id={ref}', 'https://example.org/view?lang=en&id=77', 'https://example.org'), { ref: '77' });
  assert.equal(readPattern('{home}/view?id={ref}', 'https://example.org/view?lang=en', 'https://example.org'), null);
  assert.deepEqual(readPattern('{home}/c/{title}-chapter-{n}', 'https://example.org/c/abc-chapter-12', 'https://example.org'), { title: 'abc', n: '12' });
});

test('in one segment, each hole but the last stops at the first text after it', () => {
  const m = manifest({ refs: { item: { link: '{home}/title/{ref}-{slug}', reads: ['{home}/title/{ref}-{slug}', '{home}/title/{ref}'] } } });
  assert.deepEqual(readAddress(m, 'https://example.org/title/ab12-some-long-title'), { ref: 'ab12', kept: { slug: 'some-long-title' } });
  assert.deepEqual(readAddress(m, 'https://example.org/title/ab12'), { ref: 'ab12' }, 'an address with no slug reads by the next pattern');
  assert.equal(linkOf(m, m.refs.item, 'ab12', { slug: 'some-long-title' }), 'https://example.org/title/ab12-some-long-title');
  assert.deepEqual(readPattern('{home}/r/{a}.{b}.{c}', 'https://example.org/r/x.y.z.w', 'https://example.org'), { a: 'x', b: 'y', c: 'z.w' });
});

test('a chapter\'s address opens its series', () => {
  const m = manifest({ refs: {
    item: { reads: ['{home}/title/{ref}'] },
    chapter: { shape: '{title}~{chapter}', of: '{title}', reads: ['{home}/title/{title}/chapter/{chapter}'] },
  } });
  assert.deepEqual(readAddress(m, 'https://example.org/title/abc/chapter/12'), { ref: 'abc', chapter: 'abc~12' });
  assert.deepEqual(readAddress(m, 'https://example.org/title/abc'), { ref: 'abc' });
});

test('L6.3 a stored page\'s key: the library\'s own, or the one a source declares', () => {
  const m = manifest();
  assert.equal(pageKey(m, {}, 'abc', 3, 'jpg'), 'example://abc/3.jpg');
  assert.equal(pageKey(m, { shape: '{title}~{chapter}' }, 't~12', 3, 'png'), 'example://t/12/3.png');
  const old = manifest({ continuity: { pageKey: 'ex://{title}/c{chapter}/{n}.{ext}' } });
  assert.equal(pageKey(old, { shape: '{title}~{chapter}' }, 't~12', 3, 'webp'), 'ex://t/c12/3.webp');
});

test('L6.3 a declared key may name a value its gallery keeps, from its extra', () => {
  const kept = manifest({ continuity: { pageKey: 'https://img.example.org/g/{extra.media_id}/{n}.{ext}' } });
  assert.equal(pageKey(kept, {}, '123', 1, 'jpg', { media_id: 987, title: 'x' }), 'https://img.example.org/g/987/1.jpg', 'a number is written as text');
  assert.equal(pageKey(kept, {}, '123', 2, 'png', { media_id: '987' }), 'https://img.example.org/g/987/2.png');
  assert.throws(() => pageKey(kept, {}, '123', 1, 'jpg'), /doesn't keep/, 'a gallery that keeps none has no key');
  assert.throws(() => pageKey(kept, {}, '123', 1, 'jpg', { media_id: { id: 1 } }), /doesn't keep/, 'only text or a number');
  assert.equal(pageKey(manifest(), {}, 'abc', 1, 'jpg', { ref: 'other' }), 'example://abc/1.jpg', 'what is kept never stands for the ref');
});
