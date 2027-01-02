import test from 'node:test';
import assert from 'node:assert/strict';
import { tapMap, tapInversions, tapColumns } from '../js/reader-gestures.js';
import { speedLabel } from '../js/reader-speed-drag.js';

test('auto-scroll speed uses pixels per second in both strip modes', () => {
  for (const mode of ['strip', 'double-strip']) assert.equal(speedLabel(150, mode), '150 px/s');
  for (const mode of ['single', 'double']) assert.match(speedLabel(150, mode), / s\/page$/);
});

function gridOf(...args) {
  const areas = tapMap(...args);
  return Array.from({ length: 9 }, (_, i) => {
    const here = areas.filter(r => r.contains(i % 3, Math.floor(i / 3)));
    assert.equal(here.length, 1);
    return here[0].dir;
  });
}

test('tap layouts and mirrors have the same nine actions as the diagram', () => {
  for (const [layout, expected] of Object.entries({
    l: '----0++++',
    kindle: '000-++-++', edge: '+0++0++-+', sides: '-0+-0+-0+', disabled: '000000000',
  })) for (const invert of tapInversions) {
    const grid = gridOf(layout, invert, false);
    const read = (x, y) => grid[(invert === 'vertical' || invert === 'both' ? 2 - y : y) * 3 +
      (invert === 'horizontal' || invert === 'both' ? 2 - x : x)];
    const actual = grid.map((_, i) => '-0+'[read(i % 3, Math.floor(i / 3)) + 1]).join('');
    assert.equal(actual, expected, layout + ' ' + invert);
  }
  assert.deepEqual(gridOf('default', 'none', true), gridOf('l', 'none', false));
  assert.deepEqual(gridOf('default', 'horizontal', false), [1,0,-1,1,0,-1,1,0,-1]);
});

test('the outer columns take the margins and a third of the narrowest visible page', () => {
  assert.deepEqual(tapColumns([], 1200), [400, 800]);
  assert.deepEqual(tapColumns([[300, 600]], 1200), [500, 700]);
  assert.deepEqual(tapColumns([[300, 600], [450, 300]], 1200), [550, 650]);
  assert.deepEqual(tapColumns([[140, 300], [440, 600]], 1200), [540, 640]);
  assert.deepEqual(tapColumns([[-90, 1500]], 1200), [400, 800]);
});
