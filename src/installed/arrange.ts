// arrange.ts — `h.arrange` in the runner page (L4.4): a scrambled picture put back by the app's own helper
// (app/js/picture.js: decoded as handed, each move drawn over it in a worker, encoded without loss at its own size).
// What a source hands is checked first, as anything from its frame is: a whole picture of a type the library stores,
// typed by its bytes, and moves that each lie within it. The answer is read again from its own bytes.
import { rearrange } from '../../app/js/picture.js';
import { SourceError } from '../sources/errors.ts';
import { readPicture } from '../sources/pictures.ts';
import type { Move, PictureAnswer } from '../sources/types.ts';

/** Draws `served` again with the moves `arrange(width, height)` names for its decoded size; the encoded result. */
export type Draw = (served: { bytes: ArrayBuffer; type: string }, arrange: (width: number, height: number) => Move[]) => Promise<{ bytes: ArrayBuffer; type: string }>;

/** Moves one picture may be put back with: far more than any grid of tiles. */
export const MOVES = 65_536;

export function arranger(draw: Draw = rearrange as Draw): (picture: PictureAnswer, moves: Move[]) => Promise<PictureAnswer> {
  return async (picture, moves) => {
    if (!Array.isArray(moves) || moves.length > MOVES) throw new SourceError('changed', `arrange is handed at most ${MOVES} moves`);
    // (h.picture answers only whole pictures: one that isn't was made in the source's frame.)
    const served = whole(picture?.bytes, 'arrange is handed no whole picture');
    // A JXL picture is never stored (S6.3), so it is never put back either.
    if (served.type === 'image/jxl') throw new SourceError('changed', 'arrange is handed a JXL picture');
    let drawn: { bytes: ArrayBuffer; type: string };
    try {
      drawn = await draw({ bytes: served.bytes, type: served.type }, (width, height) => moves.map((move, i) => checked(move, i, width, height)));
    } catch (e) {
      throw e instanceof SourceError ? e : new SourceError('changed', `the picture can't be put back: ${(e as Error)?.message || e}`);
    }
    return { ...whole(drawn?.bytes, 'the picture put back is no whole picture'), took: typeof picture.took === 'number' ? picture.took : 0 };
  };
}

// `bytes` read as a picture, or a failure as `changed` that says `why`.
function whole(bytes: unknown, why: string): PictureAnswer {
  try {
    if (bytes instanceof ArrayBuffer) return readPicture(bytes, {}, 0);
  } catch {}
  throw new SourceError('changed', why);
}

// A move [x, y, width, height, toX, toY]: whole numbers, a rectangle of at least a pixel, taken from and drawn within
// a picture `w` by `h`.
function checked(move: unknown, i: number, w: number, h: number): Move {
  const n = Array.isArray(move) && move.length === 6 && move.every((v) => Number.isInteger(v) && v >= 0) ? move as Move : null;
  if (!n || n[2] < 1 || n[3] < 1 || n[0] + n[2] > w || n[1] + n[3] > h || n[4] + n[2] > w || n[5] + n[3] > h) {
    throw new SourceError('changed', `move ${i + 1} isn't six whole numbers naming a part within the picture, ${w} by ${h}`);
  }
  return [n[0], n[1], n[2], n[3], n[4], n[5]];
}
