// gigaviewer.test.mjs — the family's grid arithmetic (gigaviewer.js unshuffle), on made-up pictures held as numbers:
// a page shuffled as the viewer serves one, put back by its moves, is the page again, pixel for pixel, whatever its
// size, and what lies outside the grid never moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { unshuffle } from '../gigaviewer.js';

// A picture as one number a pixel, each its own.
const picture = (width, height) => Array.from({ length: width * height }, (_, i) => i);
// `moves` done as picture() draws them: each rectangle of the served picture over a copy of it.
function drawn(served, width, moves) {
  const out = served.slice();
  for (const [x, y, w, h, toX, toY] of moves) {
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) out[(toY + row) * width + toX + col] = served[(y + row) * width + x + col];
  }
  return out;
}
// The viewer's shuffle, written out on its own: cell (column c, row r) of the 4 × 4 grid of cells a multiple of 8
// pixels shows cell (column r, row c).
function shuffle(whole, width, height) {
  const cw = Math.floor(width / 32) * 8, ch = Math.floor(height / 32) * 8;
  const out = whole.slice();
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) out[(r * ch + y) * width + c * cw + x] = whole[(c * ch + y) * width + r * cw + x];
    }
  }
  return out;
}

test('a page of the sites\' usual size: sixteen cells of 200 × 296, each to its place across the diagonal', () => {
  const moves = unshuffle(822, 1200);
  assert.equal(moves.length, 16);
  assert.deepEqual(moves[0], [0, 0, 200, 296, 0, 0]);
  assert.deepEqual(moves[1], [200, 0, 200, 296, 0, 296], 'the second cell of the first row is the first column\'s second');
  assert.deepEqual(moves[4], [0, 296, 200, 296, 200, 0]);
  assert.deepEqual(moves[15], [600, 888, 200, 296, 600, 888]);
  assert.ok(moves.every(([x, y, w, h, toX, toY]) => x + w <= 800 && y + h <= 1184 && toX + w <= 800 && toY + h <= 1184), 'nothing reaches the strips');
});

test('a shuffled page put back is the page, pixel for pixel; the strips right of and below the grid stay as served', () => {
  for (const [width, height] of [[64, 64], [203, 301], [822, 1200], [1001, 1503], [37, 999]]) {
    const whole = picture(width, height);
    const served = shuffle(whole, width, height);
    assert.deepEqual(drawn(served, width, unshuffle(width, height)), whole, `${width} × ${height}`);
    const grid = [Math.floor(width / 32) * 32, Math.floor(height / 32) * 32];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) if (x >= grid[0] || y >= grid[1]) assert.equal(served[y * width + x], whole[y * width + x], 'the shuffle leaves the strips');
    }
  }
});

test('a picture too small for a cell of 8 pixels has nothing to move', () => {
  assert.deepEqual(unshuffle(31, 500), []);
  assert.deepEqual(unshuffle(500, 31), []);
  assert.equal(unshuffle(32, 32).length, 16);
});
