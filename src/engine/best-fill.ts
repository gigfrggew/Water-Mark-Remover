import type { Mask, Rect } from '../masks/mask';
import { readLevel } from './fast-fill';
import type { Pixels, RepairOptions } from './repair';
import { detailAround } from './texture-fill';

/** The AI works on pictures of exactly this width and height. */
export const TILE = 512;

/**
 * Rebuilds the holes in one TILE x TILE picture.
 * `image` holds all red values, then green, then blue, from 0 to 1. `hole` is 1 where the picture is missing.
 * The answer has the same layout, from 0 to 255.
 */
export type Painter = (image: Float32Array, hole: Float32Array, options: Pick<RepairOptions, 'signal' | 'onStatus'>) => Promise<Float32Array>;

/** `target` is the part to rebuild; `crop` is the square of picture shown to the AI. */
export interface Tile { target: Rect; crop: { x: number; y: number; size: number } }

/** The largest piece rebuilt at once, how much neighbouring pieces overlap, and the largest square shown to the AI. */
const PIECE = 440, OVERLAP = 32, WIDEST = 768;
/** How much a mark's size is multiplied by to get enough picture around it. */
const CONTEXT = 1.75;
/** Below this share of detail around a mark, the smooth fill is already exact. One edge crossing the mark is above it. */
const PLAIN = 0.002;

/** Cuts a mark into pieces. Small marks stay whole, and are shown to the AI at full detail. */
export function planTiles(mark: Rect, picture: { width: number; height: number }): Tile[] {
  const tiles: Tile[] = [];
  for (const [y, height] of cut(mark.y, mark.height)) {
    for (const [x, width] of cut(mark.x, mark.width)) {
      const size = Math.min(WIDEST, Math.max(TILE, Math.ceil(Math.max(width, height) * CONTEXT)));
      tiles.push({ target: { x, y, width, height }, crop: { x: place(x + width / 2, size, picture.width), y: place(y + height / 2, size, picture.height), size } });
    }
  }
  return tiles;
}

function cut(start: number, length: number): [number, number][] {
  const n = Math.max(1, Math.ceil((length - OVERLAP) / (PIECE - OVERLAP))), step = (length - OVERLAP) / n;
  return Array.from({ length: n }, (_, i) => {
    const from = n === 1 ? 0 : Math.floor(i * step), to = i === n - 1 ? length : Math.ceil((i + 1) * step) + OVERLAP;
    return [start + from, to - from];
  });
}

/** Centres the square, then slides it inside the picture. In a smaller picture it hangs over both ends equally. */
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
    const { target, crop } = tiles[i], joins = joinsOf(image, mask, missing, target);
    const { picture, hole } = shrink(image, missing, crop, joins);
    const painted = await paint(picture, hole, { signal, onStatus });
    signal?.throwIfAborted();
    writeBack(image, mask, missing, tiles[i], joins, painted);
    onProgress?.((i + 1) / tiles.length);
  }
}

function holds(mask: Mask, r: Rect): boolean {
  for (let y = r.y; y < r.y + r.height; y++) if (mask.data.subarray(y * mask.width + r.x, y * mask.width + r.x + r.width).includes(255)) return true;
  return false;
}

/**
 * Where a piece overlaps one already painted, both versions are mixed so no seam shows.
 * Gives the share of the new version for each such pixel, from 0 at the outer edge to 1.
 */
function joinsOf(image: Pixels, mask: Mask, missing: Uint8Array, target: Rect): Map<number, number> {
  const joins = new Map<number, number>();
  for (let y = 0; y < target.height; y++) {
    for (let x = 0; x < target.width; x++) {
      const p = (target.y + y) * image.width + target.x + x;
      if (mask.data[p] !== 255 || missing[p]) continue;
      // Only the inner half is painted again. The outer half gives the AI something real to carry on from.
      const inside = Math.min(target.x > 0 && x < OVERLAP ? x : OVERLAP, target.y > 0 && y < OVERLAP ? y : OVERLAP);
      const share = Math.min(1, (inside - OVERLAP / 2) / (OVERLAP / 2));
      if (share > 0) joins.set(p, share);
    }
  }
  return joins;
}

/** Reads the square around a piece at the size the AI needs. Past the edge of the picture it is mirrored. */
function shrink(image: Pixels, missing: Uint8Array, { x: left, y: top, size }: Tile['crop'], joins: Map<number, number>) {
  const area = TILE * TILE, picture = new Float32Array(3 * area), hole = new Float32Array(area), step = size / TILE;
  const columns = spans(left, step, image.width), rows = spans(top, step, image.height);
  for (let y = 0, i = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++, i++) {
      let r = 0, g = 0, b = 0, total = 0;
      for (const [sy, wy] of rows[y]) {
        for (const [sx, wx] of columns[x]) {
          const p = sy * image.width + sx, w = wx * wy;
          // One missing pixel makes the whole spot a hole, or the watermark's colour would leak in.
          if (missing[p] || joins.has(p)) { hole[i] = 1; continue; }
          r += image.data[p * 4] * w; g += image.data[p * 4 + 1] * w; b += image.data[p * 4 + 2] * w; total += w;
        }
      }
      if (hole[i]) continue;
      picture[i] = r / total / 255; picture[area + i] = g / total / 255; picture[2 * area + i] = b / total / 255;
    }
  }
  return { picture, hole };
}

/** For each of the AI's pixels, the picture pixels under it and how much of each. */
function spans(start: number, step: number, length: number): [number, number][][] {
  return Array.from({ length: TILE }, (_, i) => {
    const from = i * step, to = from + step, out: [number, number][] = [];
    for (let s = Math.floor(from); s < to - 1e-9; s++) out.push([mirror(start + s, length), Math.min(to, s + 1) - Math.max(from, s)]);
    return out;
  });
}

function mirror(at: number, length: number): number {
  if (length === 1) return 0;
  const round = 2 * (length - 1), m = ((at % round) + round) % round;
  return m < length ? m : round - m;
}

function writeBack(image: Pixels, mask: Mask, missing: Uint8Array, { target, crop }: Tile, joins: Map<number, number>, painted: Float32Array) {
  const area = TILE * TILE, step = crop.size / TILE;
  const columns = Array.from({ length: target.width }, (_, x) => curve((target.x + x - crop.x + 0.5) / step - 0.5));
  for (let y = 0; y < target.height; y++) {
    const row = curve((target.y + y - crop.y + 0.5) / step - 0.5);
    for (let x = 0; x < target.width; x++) {
      const p = (target.y + y) * image.width + target.x + x;
      if (mask.data[p] !== 255) continue;
      const share = missing[p] ? 1 : joins.get(p) ?? 0;
      if (!share) continue;
      for (let c = 0; c < 3; c++) {
        let value = 0;
        for (const [sy, wy] of row) for (const [sx, wx] of columns[x]) value += painted[c * area + sy * TILE + sx] * wx * wy;
        image.data[p * 4 + c] = value * share + image.data[p * 4 + c] * (1 - share);
      }
      image.data[p * 4 + 3] = 255;
      missing[p] = 0;
    }
  }
}

/** The AI's pixels to mix for a position between them. A Catmull-Rom curve, which stays sharper than a plain average. */
function curve(at: number): [number, number][] {
  const base = Math.floor(at), t = at - base;
  if (t < 1e-6) return [[clamp(base), 1]];
  return [
    [clamp(base - 1), ((-t + 2) * t - 1) * t / 2], [clamp(base), ((3 * t - 5) * t * t + 2) / 2],
    [clamp(base + 1), ((-3 * t + 4) * t + 1) * t / 2], [clamp(base + 2), (t - 1) * t * t / 2],
  ];
}
const clamp = (v: number) => Math.min(TILE - 1, Math.max(0, v));
