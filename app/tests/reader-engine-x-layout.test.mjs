import test from 'node:test';
import assert from 'node:assert/strict';
import { nextDecode } from '../../src/reader-x/decode-order.ts';
import { spreads, spreadOf, spreadBoxes, strip, rowAt, rowHeight, stripPage, stripY, stripOffset } from '../../src/reader-x/layout.ts';

const view = { mode: 'double', fit: 'height', zoom: 1, gap: 12, fitMax: 1, rtl: false, cover: true,
  vw: 1280, vh: 800, left: 3, right: 0, top: 50, bottom: 0 };

test('every chapter starts a new spread even after a lone final page', () => {
  for (const cards of [false, true]) for (const cover of [false, true]) {
    const list = spreads({ ...view, cards, cover, chapters: [0, 3, 7] }, 8);
    const expected = cover ? [[[0], [1, 2]], [[3], [4, 5], [6]], [[7]]]
      : [[[0, 1], [2]], [[3, 4], [5, 6]], [[7]]];
    assert.deepEqual(list, expected.flatMap(chapter => cards ? [...chapter, []] : chapter));
    for (let i = 0; i < 8; i++) assert.ok(list[spreadOf(list, i)].includes(i));
  }
});

test('double strip pairs within chapters, shares a top and advances after the taller half', () => {
  const dims = Array.from({ length: 9 }, (_, i) => ({ w: 600, h: i % 2 ? 1200 : 790 }));
  for (const cover of [false, true]) for (const rtl of [false, true]) for (const fit of ['width', 'off', 'height']) {
    const v = { ...view, mode: 'double-strip', chapters: [0, 3, 7], divider: 140, dpr: 1.25, cover, rtl, fit };
    const s = strip(v, dims);
    const pairs = spreads(v, dims.length);
    for (const [index, pair] of pairs.entries()) {
      const [i, j] = pair;
      assert.equal(rowAt(s, s.y[i]), i);
      assert.equal(stripPage(v, s, s.y[i]), i);
      if (j !== undefined) {
        assert.equal(s.y[i], s.y[j]);
        assert.ok(Math.abs((rtl ? s.x[i] - s.x[j] - s.w[j] : s.x[j] - s.x[i] - s.w[i]) - v.gap) < .001);
        assert.equal(rowHeight(s, j), Math.max(s.h[i], s.h[j]));
      }
      const next = pairs[index + 1]?.[0];
      if (next != null) {
        const expected = v.gap + (v.chapters.includes(next) ? v.divider : 0);
        assert.ok(Math.abs(s.y[next] - s.y[i] - rowHeight(s, i) - expected) <= 1);
      }
      const offset = i + pair.length * .4;
      assert.ok(Math.abs(stripOffset(s, stripY(s, offset)) - offset) < .001);
    }
  }
});

test('a blank half takes the same space as a real partner through fit, zoom, pan and RTL', () => {
  const size = { w: 600, h: 860 };
  for (const rtl of [false, true]) for (const fit of ['height', 'width', 'off']) {
    const v = { ...view, rtl, fit, zoom: 2 };
    const pair = spreadBoxes(v, [0, 1], [size, size], 100);
    const cover = spreadBoxes(v, [0], [size], 100);
    assert.deepEqual(cover.boxes, [pair.boxes.find(b => b.i === 0)]);
    assert.equal(cover.blankX, pair.boxes.find(b => b.i === 1).x);
    assert.equal(cover.over, pair.over);
    assert.equal(cover.scroll, pair.scroll);
    assert.equal(spreadBoxes(v, [], []).blankX, undefined);
    assert.equal(spreadBoxes({ ...v, mode: 'single' }, [0], [size]).blankX, undefined);
  }
});

test('a spare decoder can finish a pair in the direction of a rapid turn', () => {
  // A lone cover, two pairs, a lone chapter end and two more pairs.
  const strip = { x: new Float64Array(10), y: Float64Array.of(0, 100, 100, 200, 200, 300, 400, 400, 500, 500) };
  const turn = { strip, y: 200, velocity: 1000, latency: 200, visible: new Set([3, 4]),
    started: i => [0, 2, 5, 6, 9].includes(i) };
  const order = new Set([5, 1, 7, 8]);
  const ready = () => true;
  // Index 5 has no partner. Index 1 is behind, and 7 can finish 6.
  assert.deepEqual(nextDecode(order, ready, turn), { first: 5, i: 7 });
  assert.deepEqual(nextDecode(order, i => i !== 7, turn), { first: 5, i: 8 });
  assert.deepEqual(nextDecode(order, ready, { ...turn, velocity: -1000, y: 400 }), { first: 5, i: 1 });
  assert.deepEqual(nextDecode(order, ready), { first: 5, i: 5 });
  assert.equal(nextDecode(order, () => false, turn), undefined);
  // The first pending row on screen must keep its slot, even if the
  // next pair already has one half. A chapter end never pairs with 6.
  assert.deepEqual(nextDecode(new Set([4, 7]), ready, turn), { first: 4, i: 4 });
  assert.deepEqual(nextDecode(order, ready, { ...turn, visible: new Set([5]) }), { first: 5, i: 5 });
  assert.deepEqual(nextDecode(order, ready, { ...turn, started: i => i === 6 }), { first: 5, i: 7 });
  // With a faster camera, 7 is too close and 8 still has time.
  assert.deepEqual(nextDecode(order, ready, { ...turn, velocity: 2000 }), { first: 5, i: 8 });
});
