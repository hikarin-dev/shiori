import test from 'node:test';
import assert from 'node:assert/strict';
import { SourceError } from '../errors.ts';
import { endsWhole, pictureType, readPicture } from '../pictures.ts';
import { gif, jpeg, png } from './kit.ts';

const buffer = (d: Uint8Array) => d.slice().buffer as ArrayBuffer;
const code = (run: () => unknown) => { try { run(); return 'none'; } catch (e) { return (e as SourceError).code; } };

test('L4.1 a picture\'s type is read from its bytes', () => {
  assert.equal(pictureType(png()), 'image/png');
  assert.equal(pictureType(jpeg()), 'image/jpeg');
  assert.equal(pictureType(gif()), 'image/gif');
  assert.equal(pictureType(new TextEncoder().encode('RIFF\x10\x00\x00\x00WEBPVP8 ')), 'image/webp');
  assert.equal(pictureType(new Uint8Array([0, 0, 0, 0x1c, ...new TextEncoder().encode('ftypavif'), 0, 0, 0, 0])), 'image/avif');
  assert.equal(pictureType(new TextEncoder().encode('<!DOCTYPE html><html>')), null);
  assert.equal(code(() => readPicture(buffer(new TextEncoder().encode('<!DOCTYPE html><html><body>Just a moment')), { 'content-type': 'image/jpeg' }, 5)), 'changed',
    'a page of markup served as a picture is caught');
});

test('L4.1 its size is read from the file\'s header', () => {
  assert.deepEqual((({ type, width, height, took }) => ({ type, width, height, took }))(readPicture(buffer(png(640, 960)), {}, 12)), { type: 'image/png', width: 640, height: 960, took: 12 });
  assert.deepEqual((({ width, height }) => ({ width, height }))(readPicture(buffer(jpeg(1280, 1800)), {}, 1)), { width: 1280, height: 1800 });
});

test('L4.2 a picture is checked whole: by the length the answer gave, and by how its format ends', () => {
  const whole = png();
  assert.ok(endsWhole(whole, 'image/png'));
  assert.ok(!endsWhole(whole.slice(0, whole.length - 5), 'image/png'));
  assert.ok(endsWhole(jpeg(), 'image/jpeg'));
  assert.ok(endsWhole(new Uint8Array([...jpeg(), 0, 0]), 'image/jpeg'), 'padding after the end is still whole');
  assert.ok(!endsWhole(jpeg().slice(0, -2), 'image/jpeg'));
  assert.ok(endsWhole(gif(), 'image/gif') && !endsWhole(gif().slice(0, -1), 'image/gif'));
  assert.equal(code(() => readPicture(buffer(whole.slice(0, -5)), {}, 1)), 'unavailable');
  assert.equal(code(() => readPicture(buffer(whole), { 'content-length': String(whole.length + 10) }, 1)), 'unavailable');
  assert.equal(code(() => readPicture(buffer(whole), { 'content-length': String(whole.length) }, 1)), 'none');
  assert.equal(code(() => readPicture(buffer(whole), { 'content-length': '5', 'content-encoding': 'gzip' }, 1)), 'none', 'a packed transfer\'s length isn\'t the picture\'s');
});
