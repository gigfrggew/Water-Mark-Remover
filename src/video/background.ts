// Brings back what a mark hides, from nearby frames that show it. Nothing here is made up.
import type { Pace } from '../engine/pace';
import type { Pixels } from '../engine/repair';
import { agree, back, corners, dropStill, follow, greys, STAY, joined, type Grey, type Move } from './motion';

/** One frame, cut down to the area around a mark. */
export interface View {
  /** Left out of some frames to save memory, together with `grey`. */
  image?: Pixels;
  /** 255 is to be filled. Any other mark is 1. */
  mask: Uint8Array;
  /** The marks, and a little around them, where the colours have been smeared by compression. */
  blocked: Uint8Array;
  grey: Grey[];
  width: number;
  height: number;
  /** How the picture moved since the frame before. Null after a scene cut, or when that can't be told. */
  step: Move | null;
  corners?: Float32Array;
  /** How long each pixel has stood still while the picture moved: a title that wasn't marked, for example. From `STUCK` on it is not used for anything. */
  stuck?: Uint8Array;
  /** The last few frames, and how the picture moved from each of them to this one. Only the newest frame has them. */
  trail?: { grey: Uint8Array; move: Move }[];
  /** What was found to stand still, or nothing. */
  title?: Uint8Array;
}

const SMEAR = 2, STUCK = 4, SURE = 12;
const TRAIL = 8, AWAY = 12;

/** What is marked in the area, and what can't be used because of it. */
export interface Covered { mask: Uint8Array; blocked: Uint8Array }
export const covered = (mask: Uint8Array, width: number): Covered => ({ mask, blocked: widen(mask, width, SMEAR) });

/** `camera` is how the whole frame moved since `before`. */
export function viewOf(image: Pixels, { mask, blocked }: Covered, before: View | null, camera: Move | null): View {
  const { width, height } = image, grey = greys(image.data, width, height);
  const view: View = { image, width, height, mask, blocked, grey, step: null, stuck: new Uint8Array(mask.length) };
  if (before) {
    view.step = moveBetween(before, view, camera ?? STAY) ?? camera;
    if (view.step) {
      const { step } = view;
      view.trail = [...(before.trail ?? []).map(({ grey, move }) => ({ grey, move: joined(move, step) })), { grey: before.grey[0].data, move: step }].slice(-TRAIL);
      if (before.stuck) view.stuck!.set(before.stuck);
      findStuck(view);
    }
    before.trail = undefined;
  }
  return view;
}

function findStuck({ grey, trail, stuck: counts }: View) {
  // The inside of a wide letter looks the same a few pixels further, so compare with a frame from when the picture was well away.
  const { width, height, data } = grey[0], stuck = counts!, far = ({ move: m }: { move: Move }) => Math.hypot(m[0] * width / 2 + m[1] * height / 2 + m[2] - width / 2, m[3] * width / 2 + m[4] * height / 2 + m[5] - height / 2);
  const { grey: old, move } = trail!.findLast((t) => far(t) >= AWAY) ?? trail![0], [a, b, c, d, e, f] = back(move);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    const u = Math.round(a * x + b * y + c), v = Math.round(d * x + e * y + f);
    if (Math.abs(u - x) + Math.abs(v - y) < 2 || u < 0 || v < 0 || u >= width || v >= height) continue;
    const stayed = Math.abs(data[i] - old[i]), moved = Math.abs(data[i] - old[v * width + u]);
    if (moved > 28 + stayed * 3) { if (stuck[i] < SURE) stuck[i]++; } else if (stayed > 10 + moved * 2) stuck[i] >>= 1;
  }
}

/** How many frames it takes to notice what stands still. */
export const NOTICED = 5;

/** Takes what stands still out of use, with a little around it. `later` is a frame that had time to notice it. */
export function settle(view: View, later: View) {
  const { width } = view, stuck = later.stuck!, found = new Uint8Array(stuck.length);
  let any = false;
  // One pixel can match by chance. A title has many together.
  for (let i = width + 1; i < found.length - width - 1; i++) {
    if (stuck[i] < STUCK) continue;
    let n = 0;
    for (const j of [i - 1, i + 1, i - width, i + width, i - width - 1, i - width + 1, i + width - 1, i + width + 1]) if (stuck[j] >= STUCK) n++;
    if (n >= 3) { found[i] = 1; any = true; }
  }
  if (!any) return;
  const wide = widen(found, width, SMEAR);
  view.title = wide;
  view.blocked = view.blocked.map((v, i) => v | wide[i]); // A new one, because the old one is shared with other frames.
  view.corners = undefined;
}

/** Gives a frame its picture, for as long as it is being repaired. */
export function show(view: View, image: Pixels) {
  view.image = image;
  view.grey = greys(image.data, image.width, image.height);
}
export function hide(view: View) { view.image = undefined; view.grey = []; }

const cornersOf = (view: View) => (view.corners ??= corners(view.grey[0], view.blocked));
export function moveBetween(from: View, to: View, guess: Move, sizes?: number): Move | null {
  const points = cornersOf(from);
  return agree(points, dropStill(points, follow(from.grey, to.grey, points, guess, sizes), guess));
}

function widen(mask: Uint8Array, width: number, by: number): Uint8Array {
  const across = new Uint8Array(mask.length), out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) if (mask[i]) {
    const x = i % width, row = i - x;
    across.fill(1, row + Math.max(0, x - by), row + Math.min(width, x + by + 1));
  }
  for (let i = 0; i < mask.length; i++) if (across[i]) for (let d = -by; d <= by; d++) { const j = i + d * width; if (j >= 0 && j < mask.length) out[j] = 1; }
  return out;
}

/** Colours closer than this to what the mark shows in the same place are taken for the mark itself. */
const ALIKE = 16;

const BLOCK = 8;
/** How many frames are combined for a pixel. */
const ENOUGH = 3;
/** How well the surroundings must fit, compared with how much they vary by themselves. */
const FIT = 0.6, SHIFT = 30;
/** From here on a frame fits well enough to stop looking. Each frame further away counts as a slightly worse fit. */
const GOOD = 0.35, AGING = 0.004;
const PLAIN = 1.5, DETAIL = 15;
/** The distances looked at on both sides, in frames. */
export const DISTANCES = [1, 2, 3, 4, 6, 8, 10, 13, 16, 20, 24, 29, 34, 39, 45];

/** What was found for the hidden pixels, in order: red, green, blue, and how many frames gave them. */
export interface Found { colour: Float32Array; count: Uint8Array; left: number; /** Pixels with the same number came from the same frames. */ source: Int32Array }

/** Where the mark hides the picture. */
export function hiddenIn({ mask }: View): number[] {
  const hidden: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i] === 255) hidden.push(i);
  return hidden;
}

/**
 * Looks for these `hidden` pixels of `view` in other frames. `views(d)` gives the frame `d` places away, or null.
 */
export async function search(view: View, hidden: readonly number[], views: (distance: number) => View | null, pace: Pace): Promise<Found> {
  const { width } = view;
  const samples = new Float32Array(hidden.length * 3 * ENOUGH), fits = new Float32Array(hidden.length * ENOUGH).fill(Infinity), frames = new Int32Array(hidden.length * ENOUGH), count = new Uint8Array(hidden.length);
  const chains: Record<number, { move: Move | null; at: number }> = { [-1]: { move: STAY, at: 0 }, [1]: { move: STAY, at: 0 } };
  let open = hidden.length;
  for (const wanted of DISTANCES) {
    for (const side of [-1, 1]) {
      if (pace.due()) await pace.rest();
      const chain = chains[side];
      let distance = Math.max(wanted, chain.at + 1);
      while (views(side * distance)?.image === undefined && views(side * distance)) distance++;
      if (distance > DISTANCES[DISTANCES.length - 1]) continue;
      while (chain.move && chain.at < distance) {
        // `step` leads from the frame before to this one.
        const step = views(side * (side < 0 ? chain.at : chain.at + 1))?.step, next = views(side * (chain.at + 1));
        chain.at++;
        chain.move = step && next ? joined(chain.move, side < 0 ? back(step) : step) : null;
      }
      const other = chain.move && views(side * distance);
      if (!other || !open || !shows(hidden, fits, width, other, chain.move!)) continue;
      const move = moveBetween(view, other, chain.move!, 2);
      if (!move) continue;
      chain.move = move; // Measured directly, which is better than many small steps added up.
      open = take(view, other, move, hidden, samples, count, fits, distance * AGING, frames, side * distance);
    }
    if (!open) break;
  }
  const colour = new Float32Array(hidden.length * 3), out = new Uint8Array(hidden.length);
  for (let k = 0; k < hidden.length; k++) {
    out[k] = count[k];
    for (let c = 0; c < 3; c++) colour[k * 3 + c] = middle(samples, k * 3 * ENOUGH + c, count[k]);
  }
  const source = Int32Array.from({ length: hidden.length }, (_, k) => frames[k * ENOUGH] ** 2 + frames[k * ENOUGH + 1] ** 2 + frames[k * ENOUGH + 2] ** 2);
  return { source, colour, count: out, left: out.reduce((n, v) => n + (v ? 0 : 1), 0) };
}

/** The middle one of three, or the average of two. One odd frame can't spoil the result. */
function middle(s: Float32Array, at: number, n: number): number {
  const a = s[at], b = s[at + 3], c = s[at + 6];
  return n === 0 ? 0 : n === 1 ? a : n === 2 ? (a + b) / 2 : Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
}

/** Whether the other frame shows at least a few of the pixels that are still wanted. */
function shows(hidden: readonly number[], fits: Float32Array, width: number, { width: W, height: H, blocked }: View, [a, b, c, d, e, f]: Move): boolean {
  let seen = 0;
  for (let k = 0; k < hidden.length; k += 7) {
    if (worst(fits, k) < GOOD) continue;
    const x = hidden[k] % width, y = (hidden[k] - x) / width, u = Math.round(a * x + b * y + c), v = Math.round(d * x + e * y + f);
    if (u >= 0 && v >= 0 && u < W && v < H && !blocked[v * W + u] && ++seen > 3) return true;
  }
  return false;
}

/** Copies the wanted pixels that the other frame shows, where the picture around them fits. Returns how many could still be better. */
function take(view: View, other: View, move: Move, hidden: readonly number[], samples: Float32Array, count: Uint8Array, fits: Float32Array, late: number, frames: Int32Array, name: number): number {
  let open = 0;
  const wanted = (k: number) => { const go = worst(fits, k) >= GOOD; if (go) open++; return go; };
  copy(view, other, move, hidden, wanted, (k, off, _, r, g, b) => {
    const quality = off + late;
    if (quality > worst(fits, k) - 0.05) return;
    let place = 0;
    for (let i = 1; i < ENOUGH; i++) if (fits[k * ENOUGH + i] > fits[k * ENOUGH + place]) place = i;
    const n = (k * ENOUGH + place) * 3;
    samples[n] = r; samples[n + 1] = g; samples[n + 2] = b;
    fits[k * ENOUGH + place] = quality;
    frames[k * ENOUGH + place] = name + 100;
    if (count[k] < ENOUGH) count[k]++;
  });
  return open;
}
const worst = (fits: Float32Array, k: number) => Math.max(fits[k * ENOUGH], fits[k * ENOUGH + 1], fits[k * ENOUGH + 2]);

/**
 * Reads hidden pixels of `view` from another picture, wherever that shows them and fits. `give` gets the place in `hidden`,
 * how badly it fits, the pixel of the other picture nearest to it, and the colour.
 */
export function copy(view: View, other: View, move: Move, hidden: readonly number[], wanted: (k: number) => boolean, give: (k: number, off: number, from: number, r: number, g: number, b: number) => void, limit = FIT) {
  const { width } = view, fit = compareAround(view, other, move), [a, b, c, d, e, f] = move, { blocked, width: W, height: H } = other, s = other.image!.data;
  for (let k = 0; k < hidden.length; k++) {
    if (!wanted(k)) continue;
    const x = hidden[k] % width, y = (hidden[k] - x) / width, u = a * x + b * y + c, v = d * x + e * y + f;
    if (u < -0.01 || v < -0.01 || u > W - 0.99 || v > H - 0.99) continue;
    const x0 = Math.min(W - 2, Math.max(0, u | 0)), y0 = Math.min(H - 2, Math.max(0, v | 0)), i = y0 * W + x0;
    if (blocked[i] || blocked[i + 1] || blocked[i + W] || blocked[i + W + 1] || isMark(view, other, i)) continue;
    fit.at(x, y);
    if (fit.off > limit) continue;
    const fx = u - x0, fy = v - y0, p = i * 4, q = p + W * 4, { shift } = fit;
    const read = (ch: number) => (s[p + ch] * (1 - fx) + s[p + 4 + ch] * fx) * (1 - fy) + (s[q + ch] * (1 - fx) + s[q + 4 + ch] * fx) * fy + shift[ch];
    give(k, fit.off, i + (fx > 0.5 ? 1 : 0) + (fy > 0.5 ? W : 0), read(0), read(1), read(2));
  }
}

/** Whether the other frame still shows the mark here. A start or end that was set a little off must not bring the mark back. */
function isMark({ mask, image, width }: View, other: View, i: number): boolean {
  for (const j of [i, i - 2, i + 2, i - 2 * width, i + 2 * width]) {
    if (mask[j] !== 255 || other.mask[j]) continue;
    const a = image!.data, b = other.image!.data, p = j * 4;
    if (Math.abs(a[p] - b[p]) + Math.abs(a[p + 1] - b[p + 1]) + Math.abs(a[p + 2] - b[p + 2]) < ALIKE * 3) return true;
  }
  return false;
}

/**
 * Compares two frames where both can be seen, block by block, and spreads the answer into the hidden part.
 * `off` tells how badly they fit near a pixel, and `shift` how much lighter or darker this frame is there.
 */
function compareAround(view: View, other: View, [a, b, c, d, e, f]: Move) {
  const { width, height } = view, { data } = view.image!, { width: W, height: H } = other, s = other.image!.data;
  const columns = Math.ceil(width / BLOCK), rows = Math.ceil(height / BLOCK), grid: Grid = { columns, rows, values: new Float32Array(columns * rows * 5) };
  for (let row = 0, g = 0; row < rows; row++) for (let column = 0; column < columns; column++, g += 5) {
    let n = 0, r0 = 0, g0 = 0, b0 = 0, level = 0, level2 = 0, gap = 0, gap2 = 0;
    for (let y = row * BLOCK + 1; y < Math.min(height, (row + 1) * BLOCK); y += 2) for (let x = column * BLOCK + 1; x < Math.min(width, (column + 1) * BLOCK); x += 2) {
      if (view.blocked[y * width + x]) continue;
      const u = a * x + b * y + c, v = d * x + e * y + f;
      if (u < 0 || v < 0 || u >= W - 1 || v >= H - 1) continue;
      const x0 = u | 0, y0 = v | 0, i = y0 * W + x0;
      if (other.blocked[i] || other.blocked[i + 1] || other.blocked[i + W] || other.blocked[i + W + 1]) continue;
      const fx = u - x0, fy = v - y0, p = i * 4, q = p + W * 4, o = (y * width + x) * 4;
      const read = (ch: number) => (s[p + ch] * (1 - fx) + s[p + 4 + ch] * fx) * (1 - fy) + (s[q + ch] * (1 - fx) + s[q + 4 + ch] * fx) * fy;
      const dr = data[o] - read(0), dg = data[o + 1] - read(1), db = data[o + 2] - read(2), l = (data[o] + data[o + 1] + data[o + 2]) / 3, m = (dr + dg + db) / 3;
      n++; r0 += dr; g0 += dg; b0 += db; level += l; level2 += l * l; gap += m; gap2 += m * m;
    }
    if (n < 4) continue;
    const spread = Math.sqrt(Math.max(0, level2 / n - (level / n) ** 2)), wrong = Math.sqrt(Math.max(0, gap2 / n - (gap / n) ** 2));
    const values = grid.values;
    // Plain wall fits anywhere, so blocks with detail have more to say.
    values[g + 4] = Math.min(1, (spread + PLAIN) / DETAIL);
    // Camera noise alone is no reason to refuse: a few steps are always allowed.
    values[g + 3] = Math.max(wrong / (spread + 8), Math.max(Math.abs(r0), Math.abs(g0), Math.abs(b0)) / n / SHIFT * FIT);
    // Where the pictures don't fit, their difference says nothing about the light.
    const light = Math.max(0, 1 - wrong / (spread + 8) / FIT);
    values[g] = r0 / n * light; values[g + 1] = g0 / n * light; values[g + 2] = b0 / n * light;
  }
  spread(grid);
  const { values } = grid, shift = [0, 0, 0], out = {
    shift, off: 0,
    at(x: number, y: number) {
      const gx = Math.min(columns - 1, Math.max(0, (x - BLOCK / 2 + 0.5) / BLOCK)), gy = Math.min(rows - 1, Math.max(0, (y - BLOCK / 2 + 0.5) / BLOCK));
      const x0 = gx | 0, y0 = gy | 0, fx = gx - x0, fy = gy - y0, p = (y0 * columns + x0) * 5, right = x0 < columns - 1 ? 5 : 0, down = y0 < rows - 1 ? columns * 5 : 0;
      const mix = (ch: number) => (values[p + ch] * (1 - fx) + values[p + right + ch] * fx) * (1 - fy) + (values[p + down + ch] * (1 - fx) + values[p + down + right + ch] * fx) * fy;
      shift[0] = mix(0); shift[1] = mix(1); shift[2] = mix(2); out.off = mix(3);
    },
  };
  return out;
}

interface Grid { columns: number; rows: number; /** Four numbers and how sure they are. */ values: Float32Array }

/** Fills the unknown blocks from the known ones around them, by way of ever smaller copies. */
function spread(grid: Grid) {
  const { columns, rows, values } = grid;
  if (columns === 1 && rows === 1) { if (!values[4]) values[3] = Infinity; return; }
  const small: Grid = { columns: Math.ceil(columns / 2), rows: Math.ceil(rows / 2), values: new Float32Array(Math.ceil(columns / 2) * Math.ceil(rows / 2) * 5) };
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const p = (y * columns + x) * 5, q = ((y >> 1) * small.columns + (x >> 1)) * 5, sure = values[p + 4];
    if (!sure) continue;
    for (let c = 0; c < 4; c++) small.values[q + c] += values[p + c] * sure;
    small.values[q + 4] += sure;
  }
  for (let q = 0; q < small.values.length; q += 5) { const sure = small.values[q + 4]; if (sure) { for (let c = 0; c < 4; c++) small.values[q + c] /= sure; small.values[q + 4] = Math.min(1, sure); } }
  spread(small);
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const p = (y * columns + x) * 5;
    if (values[p + 4]) continue;
    const sx = Math.min(small.columns - 1, Math.max(0, (x - 0.5) / 2)), sy = Math.min(small.rows - 1, Math.max(0, (y - 0.5) / 2)), x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
    const q = (y0 * small.columns + x0) * 5, right = x0 < small.columns - 1 ? 5 : 0, down = y0 < small.rows - 1 ? small.columns * 5 : 0;
    for (let c = 0; c < 4; c++) values[p + c] = (small.values[q + c] * (1 - fx) + small.values[q + right + c] * fx) * (1 - fy) + (small.values[q + down + c] * (1 - fx) + small.values[q + down + right + c] * fx) * fy;
  }
}

/** Which share of the hidden pixels lies where these two pictures fit worse than `limit`. */
export function misfit(view: View, other: View, move: Move, hidden: readonly number[], limit: number): number {
  const { width } = view, fit = compareAround(view, other, move), [a, b, c, d, e, f] = move;
  let bad = 0, all = 0;
  for (let k = 0; k < hidden.length; k += 5) {
    const x = hidden[k] % width, y = (hidden[k] - x) / width, u = a * x + b * y + c, v = d * x + e * y + f;
    fit.at(x, y);
    all++;
    if (u < 0 || v < 0 || u > other.width - 1 || v > other.height - 1 || fit.off > limit) bad++;
  }
  return all ? bad / all : 0;
}
