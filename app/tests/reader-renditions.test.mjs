// reader-renditions.test.mjs — the device pixels a page's copy is made at (plans/reader-spec.md §1): exactly
// those the browser paints the page's box across. One pixel off draws the copy scaled, visibly softer, so the
// rounding is the browser's: edges on its grid of 64ths of a device pixel, halves up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { paintedSpan, stripLead } from '../js/reader-renditions.js';

test('strip lookahead can reach both ends of a scoped chapter even at very high speed', () => {
  assert.equal(stripLead(46, 105, 101, 10, 1, 50), 5);
  assert.equal(stripLead(46, 105, 101, 10, -1, 50), 4);
  assert.equal(stripLead(46, 110, 101, 10, 1, 50), 0);
  assert.equal(stripLead(46, 101, 101, 10, -1, 50), 0);
  assert.equal(stripLead(6, 301, 1, 800, -1, 50), 6);
  assert.equal(stripLead(120, 301, 1, 800, 1, 50), 50);
});

test('a box is painted from its rounded left edge to its rounded right edge', () => {
  assert.equal(paintedSpan(0, 895.73, 1), 896);
  assert.equal(paintedSpan(474.109375, 635.765625, 1), 636);   // 474 to 1110 (the right edge at 1109.875)
  assert.equal(paintedSpan(0.6, 100.6, 1), 100);                // 1 to 101 (101.2): a box 100.6 wide painted 100
  assert.equal(paintedSpan(0.4, 100.6, 1), 101);                // 0 to 101: the same box painted 101 elsewhere
});

test('an edge on half a device pixel rounds up, as the browser does, though read back a hair below it', () => {
  // A spread's left page at a pixel ratio of 1.25, as getBoundingClientRect gives it: laid out at 191.734375 and
  // 795.765625 device px (64ths), so its right edge is 987.5, painted to 988. In floats the sum is 987.49998.
  const left = 153.3874969482422, width = 636.6124877929688;
  assert.ok((left + width) * 1.25 < 987.5);
  assert.equal(paintedSpan(left, width, 1.25), 796);
  assert.equal(paintedSpan(0, 0.4, 1), 0);
  assert.equal(paintedSpan(0, 0.5, 1), 1);
});
