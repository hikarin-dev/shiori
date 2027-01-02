import { rowAt, rowFirst, rowLast, type Strip } from './layout.ts';

type Turn = {
  strip: Strip;
  y: number;
  velocity: number;
  latency: number;
  visible: ReadonlySet<number>;
  started: (i: number) => boolean;
};

// A spread only counts when both pages make the same deadline. Give
// one missing partner a chance while its row is still far enough ahead.
// The normal choice is retained for admission if the partner costs more.
export function nextDecode(order: ReadonlySet<number>, eligible: (i: number) => boolean, turn?: Turn) {
  let first: number | undefined;
  const here = turn ? rowAt(turn.strip, turn.y) : -1;
  for (const i of order) {
    if (!eligible(i)) continue;
    first ??= i;
    if (!turn || turn.visible.has(i)) break;
    const { strip, y, velocity, latency } = turn;
    const start = rowFirst(strip, i);
    if (start === here) break;
    const distance = (strip.y[start] - y) * Math.sign(velocity);
    // Use three quarters of the measured decode time. Closer rows
    // regularly pass before the second decode can finish.
    if (distance <= 0 || distance * 1000 < 0.75 * Math.abs(velocity) * latency) continue;
    const other = i === start ? rowLast(strip, i) : start;
    if (other !== i && turn.started(other)) return { first, i };
  }
  return first === undefined ? undefined : { first, i: first };
}
