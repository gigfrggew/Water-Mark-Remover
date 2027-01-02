import type { Mask, Rect } from '../masks/mask';
import { readLevel } from './fast-fill';
import type { Pixels, RepairOptions } from './repair';
import { detailAround } from './texture-fill';

/** The longest and shortest side of the pictures that the AI is given. It was trained on pictures with sides of 256. */
export const TILE = 512, LEAST = 256;
/** Its sides come in steps of this size. */
const SIDES = 32;

/**
 * Rebuilds the holes in one picture.
 * `image` holds all red values, then green, then blue, from 0 to 1. `hole` is 1 where the picture is missing.
 * The answer has the same layout, from 0 to 255.
 */
export type Painter = (image: Float32Array, hole: Float32Array, size: { width: number; height: number }, options: Pick<RepairOptions, 'signal' | 'onStatus'>) => Promise<Float32Array>;

/** `target` is the part to rebuild. The AI is shown a picture of `width` x `height` that starts at `x`, `y`. Each of its pixels covers `step` pixels of ours. */
export interface Tile { target: Rect; crop: { x: number; y: number; width: number; height: number; step: number } }

/** The largest piece rebuilt at once, how much neighbouring pieces overlap, and the longest side shown to the AI. */
const PIECE = 440, OVERLAP = 32, WIDEST = 768;
/** How much a mark's size is multiplied by to get enough picture around it. */
const CONTEXT = 1.75, AROUND = 100;
/** Below this share of detail around a mark, the smooth fill is already exact. One edge crossing the mark is above it. */
const PLAIN = 0.002;

/**
 * Cuts a mark into pieces. Small marks stay whole, and are shown to the AI at full detail.
 * The time the AI takes grows with the area it is shown, so it gets no more than helps.
 */
export function planTiles(mark: Rect, picture: { width: number; height: number }): Tile[] {
  const tiles: Tile[] = [];
  const rows = cut(mark.y, mark.height), columns = cut(mark.x, mark.width), part = rows.length * columns.length > 1;
  for (const [y, height] of rows) {
    for (const [x, width] of columns) {
      const across = wanted(width, picture.width, part), down = wanted(height, picture.height, part), step = Math.min(WIDEST, Math.max(TILE, across, down)) / TILE;
      const side = (length: number) => Math.min(TILE, Math.max(LEAST, Math.ceil(length / step / SIDES) * SIDES)), w = side(across), h = side(down);
      tiles.push({ target: { x, y, width, height }, crop: { x: place(x + width / 2, Math.ceil(w * step), picture.width), y: place(y + height / 2, Math.ceil(h * step), picture.height), width: w, height: h, step } });
    }
  }
  return tiles;
}

/** How much picture helps along one side. Parts of a larger mark have other parts beside them, so they get more. More than there is would only be a mirror image. */
const wanted = (length: number, picture: number, part: boolean) => Math.min(picture, Math.max(length * CONTEXT, part ? length + AROUND * 2 : 0));

function cut(start: number, length: number): [number, number][] {
  const n = Math.max(1, Math.ceil((length - OVERLAP) / (PIECE - OVERLAP))), step = (length - OVERLAP) / n;
  return Array.from({ length: n }, (_, i) => {
    const from = n === 1 ? 0 : Math.floor(i * step), to = i === n - 1 ? length : Math.ceil((i + 1) * step) + OVERLAP;
    return [start + from, to - from];
  });
}

/** Centres the crop, then slides it inside the picture. In a smaller picture it hangs over both ends equally. */
const place = (centre: number, size: number, length: number) =>
  size >= length ? Math.floor((length - size) / 2) : Math.min(length - size, Math.max(0, Math.round(centre - size / 2)));

/** Whether the AI has nothing to add: the surroundings are plain, or partly transparent, which it does not understand. */
export function suitsFastFill(image: Pixels, mask: Mask, mark: Rect): boolean {
  const near = widen(mark, 12, image), wide = widen(mark, 64, image);
  for (let y = wide.y; y < wide.y + wide.height; y++)
    for (let x = wide.x, i = y * image.width + x; x < wide.x + wide.width; x++, i++) if (!mask.data[i] && image.data[i * 4 + 3] < 255) return true;
  return detailAround(readLevel(image, mask, near)) < PLAIN;
}

const widen = (r: Rect, by: number, { width, height }: { width: number; height: number }): Rect => {
  const x = Math.max(0, r.x - by), y = Math.max(0, r.y - by);
  return { x, y, width: Math.min(width, r.x + r.width + by) - x, height: Math.min(height, r.y + r.height + by) - y };
};

/** Rebuilds the marked pixels of `image` in place, one piece after another. Later pieces build on earlier ones. */
export async function bestFill(image: Pixels, mask: Mask, mark: Rect, paint: Painter, { signal, onProgress, onStatus }: RepairOptions) {
  const missing = Uint8Array.from(mask.data);
  const tiles = planTiles(mark, image).filter(({ target }) => holds(mask, target));
  for (let i = 0; i < tiles.length; i++) {
    signal?.throwIfAborted();
    const { target, crop } = tiles[i], shares = sharesOf(mask, missing, target, mark);
    const { picture, hole } = shrink(image, missing, crop);
    const painted = await paint(picture, hole, crop, { signal, onStatus });
    signal?.throwIfAborted();
    writeBack(image, missing, tiles[i], shares, painted);
    onProgress?.((i + 1) / tiles.length);
  }
}

function holds(mask: Mask, r: Rect): boolean {
  for (let y = r.y; y < r.y + r.height; y++) if (mask.data.subarray(y * mask.width + r.x, y * mask.width + r.x + r.width).includes(255)) return true;
  return false;
}

/**
 * How much of the new version each pixel of a piece takes, from 0 to 1, and flags those pixels as missing.
 * Where the piece overlaps one already painted, both versions are mixed so no seam shows.
 */
function sharesOf(mask: Mask, missing: Uint8Array, target: Rect, mark: Rect): Float32Array {
  // Only sides with a piece before them are mixed. The others are the edge of the mark itself.
  const left = target.x > mark.x, above = target.y > mark.y;
  const shares = new Float32Array(target.width * target.height);
  for (let y = 0, i = 0; y < target.height; y++) {
    for (let x = 0, p = (target.y + y) * mask.width + target.x; x < target.width; x++, i++, p++) {
      if (mask.data[p] !== 255) continue;
      // Of an overlap, only the inner half is painted again. The outer half gives the AI something real to carry on from.
      shares[i] = missing[p] ? 1 : Math.min(1, Math.max(0, Math.min(left ? x : OVERLAP, above ? y : OVERLAP) / (OVERLAP / 2) - 1));
      if (shares[i]) missing[p] = 1;
    }
  }
  return shares;
}

/** Reads the picture around a piece at the size the AI needs. Past the edge of the picture it is mirrored. */
function shrink({ width, height, data }: Pixels, missing: Uint8Array, { x: left, y: top, width: w, height: h, step }: Tile['crop']) {
  const area = w * h, picture = new Float32Array(3 * area), hole = new Float32Array(area);
  const across = spans(left, step, w, width), down = spans(top, step, h, height);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      let r = 0, g = 0, b = 0, total = 0;
      for (let j = y * SPAN; j < (y + 1) * SPAN; j++) {
        if (!down.share[j]) continue;
        for (let k = x * SPAN; k < (x + 1) * SPAN; k++) {
          const w = across.share[k] * down.share[j], p = down.at[j] * width + across.at[k];
          if (!w) continue;
          // One missing pixel makes the whole spot a hole, or the watermark's colour would leak in.
          if (missing[p]) { hole[i] = 1; continue; }
          r += data[p * 4] * w; g += data[p * 4 + 1] * w; b += data[p * 4 + 2] * w; total += w;
        }
      }
      if (hole[i]) continue;
      picture[i] = r / total / 255; picture[area + i] = g / total / 255; picture[2 * area + i] = b / total / 255;
    }
  }
  return { picture, hole };
}

/** The most picture pixels under one of the AI's pixels, in one direction. */
const SPAN = Math.ceil(WIDEST / TILE) + 1;

/** For each of the AI's pixels, the picture pixels under it and how much of each. */
function spans(start: number, step: number, count: number, length: number) {
  const at = new Int32Array(count * SPAN), share = new Float32Array(count * SPAN);
  for (let i = 0; i < count; i++) {
    const from = i * step, to = from + step, first = Math.floor(from);
    for (let k = 0; k < SPAN; k++) {
      at[i * SPAN + k] = mirror(start + first + k, length);
      share[i * SPAN + k] = Math.max(0, Math.min(to, first + k + 1) - Math.max(from, first + k));
    }
  }
  return { at, share };
}

function mirror(at: number, length: number): number {
  if (length === 1) return 0;
  const round = 2 * (length - 1), m = ((at % round) + round) % round;
  return m < length ? m : round - m;
}

function writeBack({ width, data }: Pixels, missing: Uint8Array, { target, crop }: Tile, shares: Float32Array, painted: Float32Array) {
  const area = crop.width * crop.height;
  const across = curves(target.x - crop.x, target.width, crop.step, crop.width), down = curves(target.y - crop.y, target.height, crop.step, crop.height);
  for (let y = 0, i = 0; y < target.height; y++) {
    for (let x = 0, p = (target.y + y) * width + target.x; x < target.width; x++, i++, p++) {
      const share = shares[i];
      if (!share) continue;
      for (let c = 0; c < 3; c++) {
        let value = 0;
        for (let j = y * 4; j < y * 4 + 4; j++) {
          if (!down.share[j]) continue;
          const row = c * area + down.at[j] * crop.width;
          for (let k = x * 4; k < x * 4 + 4; k++) value += painted[row + across.at[k]] * across.share[k] * down.share[j];
        }
        data[p * 4 + c] = value * share + data[p * 4 + c] * (1 - share);
      }
      data[p * 4 + 3] = 255;
      missing[p] = 0;
    }
  }
}

/** For each picture pixel, the four AI pixels to mix. A Catmull-Rom curve, which stays sharper than a plain average. */
function curves(start: number, length: number, step: number, count: number) {
  const at = new Int32Array(length * 4), share = new Float32Array(length * 4);
  for (let i = 0; i < length; i++) {
    const place = (start + i + 0.5) / step - 0.5, base = Math.floor(place), t = place - base;
    const mix = [((2 - t) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((4 - 3 * t) * t + 1) * t / 2, (t - 1) * t * t / 2];
    for (let k = 0; k < 4; k++) { at[i * 4 + k] = Math.min(count - 1, Math.max(0, base - 1 + k)); share[i * 4 + k] = mix[k]; }
  }
  return { at, share };
}
