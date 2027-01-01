import type { Pixels } from '../engine/repair';
import type { Mask, Rect } from '../masks/mask';

/** The average colour of each small block around a mark. Averages hide camera noise but show real change. */
export type Surroundings = Float32Array;

const BLOCK = 8, REACH = 48;
/** A block counts as changed when its average moved by more than this, of 255. */
const STEP = 5;
/** Up to this share of changed blocks, the last repair still fits. */
const STILL = 0.02;

/** Looks at the picture just around `mark`. Marked pixels are left out: NaN means a block had nothing else. */
export function surroundingsOf({ width, height, data }: Pixels, mask: Mask, mark: Rect): Surroundings {
  const left = Math.max(0, mark.x - REACH), top = Math.max(0, mark.y - REACH);
  const right = Math.min(width, mark.x + mark.width + REACH), bottom = Math.min(height, mark.y + mark.height + REACH);
  const columns = Math.ceil((right - left) / BLOCK), rows = Math.ceil((bottom - top) / BLOCK);
  const sums = new Float32Array(columns * rows * 3), counts = new Uint16Array(columns * rows);
  for (let y = top; y < bottom; y++) {
    const row = Math.floor((y - top) / BLOCK) * columns;
    for (let x = left, p = y * width + left; x < right; x++, p++) {
      if (mask.data[p]) continue;
      const block = row + Math.floor((x - left) / BLOCK);
      counts[block]++;
      for (let c = 0; c < 3; c++) sums[block * 3 + c] += data[p * 4 + c];
    }
  }
  return sums.map((sum, i) => sum / counts[Math.floor(i / 3)]);
}

export interface Change {
  /** The share of blocks that changed, from 0 to 1. */
  share: number;
  /** How much red, green and blue moved on average, as when the light slowly changes. */
  shift: [number, number, number];
  still: boolean;
}

export function compare(then: Surroundings, now: Surroundings): Change {
  const shift: Change['shift'] = [0, 0, 0];
  let blocks = 0, changed = 0;
  for (let i = 0; i < then.length; i += 3) {
    // Another mark may have come or gone here, so there is nothing to compare.
    if (Number.isNaN(then[i]) || Number.isNaN(now[i])) continue;
    blocks++;
    let most = 0;
    for (let c = 0; c < 3; c++) {
      const moved = now[i + c] - then[i + c];
      shift[c] += moved;
      most = Math.max(most, Math.abs(moved));
    }
    if (most > STEP) changed++;
  }
  // With nothing around the mark to judge by, never assume the picture stayed the same.
  if (!blocks) return { share: 1, shift, still: false };
  const share = changed / blocks;
  return { share, shift: shift.map((s) => s / blocks) as Change['shift'], still: share <= STILL };
}

/** How much of a new repair to show at once. Small changes are eased in so nothing flickers; big ones can't wait, or the old picture would trail behind. */
export const takeUp = (share: number) => Math.min(1, 0.3 + share * 3);
