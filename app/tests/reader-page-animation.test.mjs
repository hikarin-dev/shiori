import test from 'node:test';
import assert from 'node:assert/strict';
import { animationType, pageAnimation } from '../js/page-animation.js';

const bytes = (...items) => Buffer.concat(items.map(x => Buffer.isBuffer(x) ? x : Buffer.from(x)));
const size = n => { const u = Buffer.alloc(4); u.writeUInt32BE(n); return u; };

test('animation detection uses container boundaries and leaves stills alone', async () => {
  assert.equal(animationType(bytes('RIFF', size(0), 'WEBPVP8X', size(0), [2])), 'image/webp');
  assert.equal(animationType(bytes('RIFF', size(0), 'WEBPVP8X', size(0), [16])), '');
  assert.equal(animationType(bytes(size(24), 'ftypavif', size(0), 'mif1avis')), 'image/avif');
  assert.equal(animationType(bytes(size(20), 'ftypavif', size(0), 'mif1avis')), '');
  const gif = bytes('GIF89a', [1, 0, 1, 0, 128, 0, 0], Buffer.alloc(6, 44));
  const frame = bytes([44, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 68, 1, 0]);
  const comment = bytes([33, 254, 3, 44, 44, 44, 0]);
  assert.equal(animationType(bytes(gif, frame, comment, [59])), '');
  const file = bytes(gif, frame, comment, frame, [59]);
  assert.equal(await pageAnimation(new Blob([file], { type: 'image/jpeg' }), file.subarray(0, 25)), 'image/gif');
  const png = bytes([137, 80, 78, 71, 13, 10, 26, 10], size(5000), 'iCCP', Buffer.alloc(5000), size(0));
  const still = bytes(png, size(4), 'IDATacTL', size(0));
  assert.equal(await pageAnimation(new Blob([still])), '');
  const animated = bytes(png, size(8), 'acTL', size(2), size(0), size(0));
  assert.equal(await pageAnimation(new Blob([animated])), 'image/png');
  assert.equal(await pageAnimation({ data: animated, size: animated.length }, animated.subarray(0, 4096)), 'image/png');
});

test('animation checks skip large PNG metadata and bound reads across GIF sub-blocks', async () => {
  const reads = [];
  class Tracked extends Blob {
    slice(start, end) { reads.push([start, end - start]); return super.slice(start, end); }
    arrayBuffer() { throw new Error('read the entire file'); }
  }
  const profile = Buffer.alloc(200000);
  const png = new Tracked([bytes([137, 80, 78, 71, 13, 10, 26, 10], size(profile.length), 'iCCP',
    profile, size(0), size(8), 'acTL', size(2), size(0), size(0)), profile]);
  assert.equal(await pageAnimation(png), 'image/png');
  assert.deepEqual(reads.splice(0), [[0, 4096], [profile.length + 20, 65536]]);
  const gif = bytes('GIF89a', [1, 0, 1, 0, 0, 0, 0]);
  const descriptor = bytes([44, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2]);
  const data = Buffer.alloc(256 * 300, 255);
  for (const end of [44, 59]) {
    const file = new Tracked([gif, descriptor, data, bytes([0, end]), profile]);
    assert.equal(await pageAnimation(file, bytes(gif, [44])), end === 44 ? 'image/gif' : '');
    assert.deepEqual(reads.splice(0), [[13, 65536], [13 + 11 + 256 * 256, 65536]]);
  }
});
