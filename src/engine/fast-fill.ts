import type { Mask, Rect } from '../masks/mask';
import type { Pixels, RepairOptions } from './repair';

/** One size of the picture: colour multiplied by alpha, four numbers per pixel, and which pixels are real. */
interface Level { width: number; height: number; colour: Float32Array; known: Uint8Array }

const MARGIN = 16;
const OVER_RELAX = 1.7;

/**
 * Fills the marked pixels of `image` in place with the smoothest surface that meets their surroundings.
 * Solves small copies first, so large marks settle quickly.
 */
export async function fastFill(image: Pixels, mask: Mask, bounds: Rect, { signal, onProgress }: RepairOptions) {
  const levels = [readLevel(image, mask, grow(bounds, image))];
  while (levels[levels.length - 1].known.includes(0)) levels.push(halve(levels[levels.length - 1]));

  for (let i = levels.length - 2; i >= 0; i--) {
    await nextTask();
    signal?.throwIfAborted();
    seed(levels[i], levels[i + 1]);
    smooth(levels[i], i === 0 ? 10 : 24);
    onProgress?.(1 - i / (levels.length - 1));
  }
  writeLevel(image, mask, grow(bounds, image), levels[0]);
}

/** Lets the page respond, so a cancel can arrive between steps. */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve));

function grow(r: Rect, { width, height }: Pixels): Rect {
  const x = Math.max(0, r.x - MARGIN), y = Math.max(0, r.y - MARGIN);
  return { x, y, width: Math.min(width, r.x + r.width + MARGIN) - x, height: Math.min(height, r.y + r.height + MARGIN) - y };
}

function readLevel(image: Pixels, mask: Mask, area: Rect): Level {
  const { width, height } = area;
  const colour = new Float32Array(width * height * 4), known = new Uint8Array(width * height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const p = (area.y + y) * image.width + area.x + x;
      if (mask.data[p]) continue;
      known[i] = 1;
      const alpha = image.data[p * 4 + 3];
      for (let c = 0; c < 3; c++) colour[i * 4 + c] = (image.data[p * 4 + c] * alpha) / 255;
      colour[i * 4 + 3] = alpha;
    }
  }
  return { width, height, colour, known };
}

/** Half size. Each pixel averages the real pixels it covers, and is unknown when there are none. */
function halve(from: Level): Level {
  const width = Math.ceil(from.width / 2), height = Math.ceil(from.height / 2);
  const colour = new Float32Array(width * height * 4), known = new Uint8Array(width * height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      let n = 0;
      for (let sy = y * 2; sy < Math.min(from.height, y * 2 + 2); sy++) {
        for (let sx = x * 2; sx < Math.min(from.width, x * 2 + 2); sx++) {
          const s = sy * from.width + sx;
          if (!from.known[s]) continue;
          n++;
          for (let c = 0; c < 4; c++) colour[i * 4 + c] += from.colour[s * 4 + c];
        }
      }
      if (!n) continue;
      known[i] = 1;
      for (let c = 0; c < 4; c++) colour[i * 4 + c] /= n;
    }
  }
  return { width, height, colour, known };
}

/** First guess for the unknown pixels, blended from the next smaller size. */
function seed(level: Level, small: Level) {
  for (let y = 0, i = 0; y < level.height; y++) {
    const sy = Math.max(0, Math.min(small.height - 1, (y - 0.5) / 2)), y0 = Math.floor(sy), y1 = Math.min(small.height - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < level.width; x++, i++) {
      if (level.known[i]) continue;
      const sx = Math.max(0, Math.min(small.width - 1, (x - 0.5) / 2)), x0 = Math.floor(sx), x1 = Math.min(small.width - 1, x0 + 1), fx = sx - x0;
      for (let c = 0; c < 4; c++) {
        const s = small.colour, w = small.width;
        level.colour[i * 4 + c] =
          (s[(y0 * w + x0) * 4 + c] * (1 - fx) + s[(y0 * w + x1) * 4 + c] * fx) * (1 - fy) +
          (s[(y1 * w + x0) * 4 + c] * (1 - fx) + s[(y1 * w + x1) * 4 + c] * fx) * fy;
      }
    }
  }
}

/** Moves each unknown pixel towards the average of its neighbours, over and over. */
function smooth({ width, height, colour, known }: Level, rounds: number) {
  for (let round = 0; round < rounds; round++) {
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        if (known[i]) continue;
        const left = x > 0 ? i - 1 : i, right = x < width - 1 ? i + 1 : i;
        const up = y > 0 ? i - width : i, down = y < height - 1 ? i + width : i;
        for (let c = 0; c < 4; c++) {
          const o = i * 4 + c;
          const mean = (colour[left * 4 + c] + colour[right * 4 + c] + colour[up * 4 + c] + colour[down * 4 + c]) / 4;
          colour[o] += (mean - colour[o]) * OVER_RELAX;
        }
      }
    }
  }
}

function writeLevel(image: Pixels, mask: Mask, area: Rect, { width, height, colour }: Level) {
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const p = (area.y + y) * image.width + area.x + x;
      if (!mask.data[p]) continue;
      const alpha = colour[i * 4 + 3];
      for (let c = 0; c < 3; c++) image.data[p * 4 + c] = alpha > 0 ? (colour[i * 4 + c] * 255) / alpha : 0;
      image.data[p * 4 + 3] = alpha;
    }
  }
}
