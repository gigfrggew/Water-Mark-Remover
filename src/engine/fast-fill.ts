import type { Mask, Rect } from '../masks/mask';
import type { Pixels, RepairOptions } from './repair';
import { Pace } from './pace';
import { textureFill } from './texture-fill';

/**
 * Numbers kept per pixel: red, green, blue (all multiplied by alpha), alpha, and how busy the picture is there.
 * Without the last one, calm water passes for grass of the same average colour.
 */
export const DEPTH = 5;
const BUSY = 4, BUSY_WEIGHT = 12, BUSY_REACH = 4;

/** One size of the picture, which of its pixels are real, and which are wanted now. */
export interface Level { width: number; height: number; colour: Float32Array; known: Uint8Array; wanted: Uint8Array }

/** How much picture around the mark is studied, as a share of the mark's size. */
const SURROUNDINGS = 0.75, LEAST = 64, MOST = 320;
const OVER_RELAX = 1.7;

/**
 * Fills the marked pixels of `image` in place. A smooth surface that meets the surroundings comes first,
 * solved on small copies so large marks settle quickly. Where the surroundings have detail, matching
 * detail is then copied from them.
 */
export async function fastFill(image: Pixels, mask: Mask, bounds: Rect, { signal, onProgress }: RepairOptions) {
  const area = surroundings(bounds, image), pace = new Pace(signal);
  const levels = [readLevel(image, mask, area)];
  while (levels[levels.length - 1].known.includes(0)) {
    await pace.rest();
    levels.push(halve(levels[levels.length - 1]));
  }

  for (let i = levels.length - 2; i >= 0; i--) {
    await pace.rest();
    seed(levels[i], levels[i + 1]);
    await smooth(levels[i], i === 0 ? 10 : 24, pace);
  }
  onProgress?.(0.2);
  await textureFill(levels, pace, (done) => onProgress?.(0.2 + done * 0.8));
  writeLevel(image, mask, area, levels[0]);
  onProgress?.(1);
}

/** The area worth reading for a mark: the mark and enough picture around it to learn from. */
export function surroundings(r: Rect, { width, height }: { width: number; height: number }): Rect {
  const margin = Math.round(Math.min(MOST, Math.max(LEAST, Math.max(r.width, r.height) * SURROUNDINGS)));
  const x = Math.max(0, r.x - margin), y = Math.max(0, r.y - margin);
  return { x, y, width: Math.min(width, r.x + r.width + margin) - x, height: Math.min(height, r.y + r.height + margin) - y };
}

export function readLevel(image: Pixels, mask: Mask, area: Rect): Level {
  const { width, height } = area;
  const colour = new Float32Array(width * height * DEPTH), known = new Uint8Array(width * height), wanted = new Uint8Array(width * height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const p = (area.y + y) * image.width + area.x + x;
      if (mask.data[p]) { wanted[i] = mask.data[p] === 255 ? 1 : 0; continue; }
      known[i] = 1;
      const alpha = image.data[p * 4 + 3];
      for (let c = 0; c < 3; c++) colour[i * DEPTH + c] = (image.data[p * 4 + c] * alpha) / 255;
      colour[i * DEPTH + 3] = alpha;
    }
  }
  measureBusyness(width, height, colour, known);
  return { width, height, colour, known, wanted };
}

/** Sets the busyness of each real pixel: the average step between neighbours in the square around it. */
function measureBusyness(width: number, height: number, colour: Float32Array, known: Uint8Array) {
  const step = new Float32Array(width * height), across = new Float32Array(width * height), count = new Float32Array(width * height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (!known[i]) continue;
      for (const j of [x + 1 < width ? i + 1 : i, y + 1 < height ? i + width : i])
        if (known[j]) for (let c = 0; c < 3; c++) step[i] += Math.abs(colour[i * DEPTH + c] - colour[j * DEPTH + c]) / 6;
    }
  }
  for (let y = 0; y < height; y++) {
    let sum = 0, n = 0;
    for (let x = -BUSY_REACH; x < width; x++) {
      const enter = x + BUSY_REACH, leave = x - BUSY_REACH - 1;
      if (enter < width) { sum += step[y * width + enter]; n += known[y * width + enter]; }
      if (leave >= 0) { sum -= step[y * width + leave]; n -= known[y * width + leave]; }
      if (x >= 0) { across[y * width + x] = sum; count[y * width + x] = n; }
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0, n = 0;
    for (let y = -BUSY_REACH; y < height; y++) {
      const enter = y + BUSY_REACH, leave = y - BUSY_REACH - 1;
      if (enter < height) { sum += across[enter * width + x]; n += count[enter * width + x]; }
      if (leave >= 0) { sum -= across[leave * width + x]; n -= count[leave * width + x]; }
      const i = y * width + x;
      if (y >= 0 && known[i]) colour[i * DEPTH + BUSY] = (Math.max(0, sum) / n) * BUSY_WEIGHT;
    }
  }
}

/** Half size. Each pixel averages the real pixels it covers, and is unknown when there are none. */
export function halve(from: Level): Level {
  const width = Math.ceil(from.width / 2), height = Math.ceil(from.height / 2);
  const colour = new Float32Array(width * height * DEPTH), known = new Uint8Array(width * height), wanted = new Uint8Array(width * height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      let n = 0;
      for (let sy = y * 2; sy < Math.min(from.height, y * 2 + 2); sy++) {
        for (let sx = x * 2; sx < Math.min(from.width, x * 2 + 2); sx++) {
          const s = sy * from.width + sx;
          if (!from.known[s]) { wanted[i] |= from.wanted[s]; continue; }
          n++;
          for (let c = 0; c < DEPTH; c++) colour[i * DEPTH + c] += from.colour[s * DEPTH + c];
        }
      }
      if (!n) continue;
      known[i] = 1;
      wanted[i] = 0;
      for (let c = 0; c < DEPTH; c++) colour[i * DEPTH + c] /= n;
    }
  }
  return { width, height, colour, known, wanted };
}

/** First guess for the unknown pixels, blended from the next smaller size. */
export function seed(level: Level, small: Level) {
  for (let y = 0, i = 0; y < level.height; y++) {
    const sy = Math.max(0, Math.min(small.height - 1, (y - 0.5) / 2)), y0 = Math.floor(sy), y1 = Math.min(small.height - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < level.width; x++, i++) {
      if (level.known[i]) continue;
      const sx = Math.max(0, Math.min(small.width - 1, (x - 0.5) / 2)), x0 = Math.floor(sx), x1 = Math.min(small.width - 1, x0 + 1), fx = sx - x0;
      for (let c = 0; c < DEPTH; c++) {
        const s = small.colour, w = small.width;
        level.colour[i * DEPTH + c] =
          (s[(y0 * w + x0) * DEPTH + c] * (1 - fx) + s[(y0 * w + x1) * DEPTH + c] * fx) * (1 - fy) +
          (s[(y1 * w + x0) * DEPTH + c] * (1 - fx) + s[(y1 * w + x1) * DEPTH + c] * fx) * fy;
      }
    }
  }
}

/** Moves each unknown pixel towards the average of its neighbours, over and over. */
export async function smooth({ width, height, colour, known }: Level, rounds: number, pace: Pace) {
  const missing = listZeros(known);
  for (let round = 0; round < rounds; round++) {
    for (let k = 0; k < missing.length; k++) {
      if (!(k & 4095) && pace.due()) await pace.rest();
      const i = missing[k], x = i % width;
      const left = (x > 0 ? i - 1 : i) * DEPTH, right = (x < width - 1 ? i + 1 : i) * DEPTH;
      const up = (i >= width ? i - width : i) * DEPTH, down = (i < width * (height - 1) ? i + width : i) * DEPTH;
      for (let c = 0; c < DEPTH; c++) {
        const o = i * DEPTH + c;
        colour[o] += ((colour[left + c] + colour[right + c] + colour[up + c] + colour[down + c]) / 4 - colour[o]) * OVER_RELAX;
      }
    }
  }
}

function listZeros(flags: Uint8Array): Int32Array {
  let n = 0;
  for (const f of flags) if (!f) n++;
  const out = new Int32Array(n);
  for (let i = 0, k = 0; i < flags.length; i++) if (!flags[i]) out[k++] = i;
  return out;
}

function writeLevel(image: Pixels, mask: Mask, area: Rect, { width, height, colour }: Level) {
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const p = (area.y + y) * image.width + area.x + x;
      if (!mask.data[p]) continue;
      const alpha = colour[i * DEPTH + 3];
      for (let c = 0; c < 3; c++) image.data[p * 4 + c] = alpha > 0 ? (colour[i * DEPTH + c] * 255) / alpha : 0;
      image.data[p * 4 + 3] = alpha;
    }
  }
}
