import type { Mask, Rect } from '../masks/mask';
import type { Pace } from './pace';
import type { Pixels } from './repair';

// A watermark drawn over a picture follows one rule everywhere: seen = picture * keep + add.
// `keep` is how much of the picture shows through (the same for all colours) and `add` is the watermark's own colour.
// The rule is learned from the watermark's edges, where the same bit of picture is seen with and without it.
// Then each pixel is judged to be under the watermark or not, and the rule is turned around to get the picture back.

/** The rule of one watermark. */
export interface Ink { keep: number; add: [number, number, number] }

/** A step in brightness smaller than this is not taken for an edge. */
const STEP = 14;
/** How far a colour may be from what the rule says, for JPG noise and uneven pictures. */
const CLOSE = 10;
const MOST_EDGES = 3000, FEWEST_EDGES = 60;
/** With less of the picture left than this, getting it back would mostly amplify noise, so the mark counts as solid. */
const LEAST_KEPT = 0.3;
/** Share of the outline that must follow the rule before it is trusted. */
const TRUST = 0.72;
/** How much each bit of outline must explain on average. Chance finds on rocks and clouds stay around 1.1, and watermarks 1.3 or more. */
const CERTAIN = 1.25;
/** A weaker mark than this can't be told from the picture. */
const MOST_KEPT = 0.9;
/** Pixels on each side of an outline that are a blend of both, and are painted new. JPG smears colours further than brightness. */
const RIM = 2, COLOURED_RIM = 4;
/** Picture read around a mark. */
const MARGIN = 8;
/** Strokes on top of each other, and pieces that only show once others are gone. */
const MOST_LAYERS = 4;

interface Area { width: number; height: number; colour: Float32Array; marked: Uint8Array; /** Above zero, steps are judged by how busy the picture is around them, and this is the least that counts as one unit of doubt. */ busy: number }
/** Colours on both sides of each edge, six numbers each: one side, then the other. */
type Edges = Float32Array;

/**
 * Takes a watermark off the marked part of `image`, in place, as far as it can be told apart from the picture.
 * Returns what still has to be painted, which is a thin rim. Null when no clear see-through watermark was found, and then
 * nothing has changed. That includes solid logos: they often have several colours, and finding one would leave the others.
 */
export async function takeOff(image: Pixels, mask: Mask, part: Rect, pace: Pace): Promise<Mask | null> {
  const x0 = Math.max(0, part.x - MARGIN), y0 = Math.max(0, part.y - MARGIN);
  const where = { x: x0, y: y0, width: Math.min(image.width, part.x + part.width + MARGIN) - x0, height: Math.min(image.height, part.y + part.height + MARGIN) - y0 };
  if (where.width < 12 || where.height < 12) return null;
  const area = readArea(image, mask, where);
  if (!area) return null;
  const touched = new Uint8Array(area.marked.length), rim = new Uint8Array(area.marked.length);
  const seen = area.colour.slice(), kept = new Float32Array(rim.length).fill(1), added = new Float32Array(seen.length);
  await pace.rest();
  const found = await findLayer(area, pace) ?? await findPlain(area, pace);
  if (!found) return null;
  const { ink } = found, wide = coloured(ink) ? COLOURED_RIM : RIM;
  const take = (rule: Ink, under: Uint8Array) => {
    const edge = rimOf(area, under, wide);
    lift(area, rule, under);
    for (let i = 0; i < edge.length; i++) {
      if (edge[i]) rim[i] = 1;
      if (!under[i]) continue;
      touched[i] = 1;
      for (let c = 0; c < 3; c++) added[i * 3 + c] += kept[i] * rule.add[c];
      kept[i] *= rule.keep;
    }
    bridge(area, edge, wide);
  };
  take(ink, found.under);
  const thick = thickness(area, found.under);
  // Letters and logo may overlap, and there the picture is covered twice. Every piece that is lifted uncovers the next one.
  for (let layer = 1; layer <= MOST_LAYERS; layer++) {
    const pieces = await findPieces(area, ink, touched, thick, pace), sure = pieces.filter((piece) => piece.share >= SURE);
    for (const { rule, pixels } of separate(sure.sort((a, b) => b.share - a.share))) take(rule, stencil(rim.length, pixels));
    if (sure.length && layer < MOST_LAYERS) continue;
    // What may or may not belong to the watermark is neither left in sight nor guessed at, but painted new.
    for (const { pixels, share } of pieces) {
      if (share >= SURE) continue;
      const under = stencil(rim.length, pixels), edge = rimOf(area, under, wide);
      for (let i = 0; i < edge.length; i++) if (under[i] || edge[i]) rim[i] = touched[i] = 1;
    }
    break;
  }
  // White ink hardly shows on a bright sky, and dark ink on a dark one. Now that the rule is known, smooth parts can be
  // searched for far smaller steps, anywhere in the mark.
  area.busy = FINE;
  for (let layer = 1; layer <= 2; layer++) {
    const pieces = await findFaint(area, ink, pace);
    // The strength that is known comes first, as it was listed.
    for (const { rule, pixels } of separate(pieces)) take(rule, stencil(rim.length, pixels));
    if (!pieces.length) break;
  }
  for (let i = 0; i < rim.length; i++) if (touched[i] && isLost(seen, area.colour, kept[i], added, i * 3)) rim[i] = 1;
  matchColours(area, touched, rim, wide);
  evenOut(area, ink, touched, rim, wide);
  return write(image, mask, part, where, area, rim, touched);
}

const coloured = ({ add }: Ink) => Math.max(...add) - Math.min(...add) > 25;

/** A connected part that may be one more bit of the watermark. `share` is how much of its outline follows the rule. */
interface Piece { rule: Ink; pixels: Int32Array; share: number }
/** From this share on a piece is certainly part of the watermark. Chance finds on rocks and water stay below. */
const SURE = 0.79;
/** From this share on it is likely enough to be painted new, whatever its shape. */
const LIKELY = 0.65;

/** Looks for pieces connected to what was found before. */
async function findPieces(area: Area, ink: Ink, touched: Uint8Array, thick: number, pace: Pace): Promise<Piece[]> {
  const mean = [0, 0, 0], pieces: Piece[] = [];
  // Touching is enough to be connected, also across the blurred edge in between.
  const near = rimOf(area, touched, 4);
  for (let i = 0; i < near.length; i++) if (touched[i]) near[i] = 1;
  let all = 0;
  for (let i = 0; i < touched.length; i++) if (touched[i]) { all++; for (let c = 0; c < 3; c++) mean[c] += area.colour[i * 3 + c]; }
  // Letters and logo are often not equally strong. On a bright sky that hardly shows, but on dark rocks it does. So rules
  // that look the same on the average colour, but are weaker or stronger, get a chance too.
  for (const keep of [0, -0.15, 0.1, 0.2].map((more) => ink.keep + more)) {
    if (keep < LEAST_KEPT || keep > MOST_KEPT) continue;
    const rule: Ink = { keep, add: ink.add.map((v, c) => v + (ink.keep - keep) * mean[c] / all) as Ink['add'] };
    await pace.rest();
    const { under } = await findStrokes(area, rule, pace, 6, near);
    for (const pixels of connected(area, under)) {
      if (pixels.length < all * 0.0005) continue;
      const only = stencil(under.length, pixels), edges = outlineOf(area, only), outline = edges.length / 6;
      if (!outline) continue;
      let good = 0;
      for (let e = 0; e < edges.length; e += 6) if (miss(rule, edges, e, e + 3) < CLOSE * 1.5) good++;
      // Speckles on rocks are thinner than the other strokes, and patches of water or sky are wider.
      // Tips of strokes are small too, but follow the rule better.
      const width = pixels.length / outline / thick;
      const tip = pixels.length < all * 0.01 && good >= outline * 0.5;
      // In a busy picture many things are as wide as a stroke, so there the width alone proves nothing.
      if (good >= outline * LIKELY || tip || (!area.busy && width > 0.55 && width < 1.08)) pieces.push({ rule, pixels, share: good / outline });
    }
  }
  return pieces;
}

/** The least that counts as one unit of doubt when looking for faint pieces. */
const FINE = 2.5;
const FAINT_SHARE = 0.54;

/** Looks for pieces anywhere that are hard to see, by comparing each step with what the rule says it should be there. */
async function findFaint(area: Area, ink: Ink, pace: Pace): Promise<Piece[]> {
  const found: Piece[] = [], colour = ink.add.map((v) => v / (1 - ink.keep));
  for (const keep of [ink.keep, ink.keep + 0.15]) {
    if (keep > MOST_KEPT) continue;
    const rule: Ink = { keep, add: colour.map((v) => v * (1 - keep)) as Ink['add'] }, { under } = await findStrokes(area, rule, pace, 6);
    for (const pixels of connected(area, under)) {
      const edges = outlineOf(area, stencil(under.length, pixels)), outline = edges.length / 6;
      if (outline < FEWEST_EDGES) continue;
      let good = 0;
      for (let e = 0; e < edges.length; e += 6) {
        const step = Math.max(Math.abs(edges[e] - edges[e + 3]), Math.abs(edges[e + 1] - edges[e + 4]), Math.abs(edges[e + 2] - edges[e + 5]));
        if (miss(rule, edges, e, e + 3) < Math.min(CLOSE * 1.5, step * 0.5)) good++;
      }
      if (good >= outline * FAINT_SHARE) found.push({ rule, pixels, share: good / outline });
    }
  }
  return found;
}

/** Pixels for each bit of outline. */
function thickness(area: Area, under: Uint8Array): number {
  return under.reduce((n, v) => n + v, 0) / (outlineOf(area, under).length / 6);
}

const stencil = (size: number, pixels: Int32Array) => { const out = new Uint8Array(size); for (const i of pixels) out[i] = 1; return out; };

/** Leaves out pieces that mostly cover the same pixels as an earlier one. */
function separate(pieces: Piece[]): Piece[] {
  const taken = new Set<number>();
  return pieces.filter(({ pixels }) => {
    let twice = 0;
    for (const i of pixels) if (taken.has(i)) twice++;
    if (twice > pixels.length * 0.1) return false;
    for (const i of pixels) taken.add(i);
    return true;
  });
}

/** The connected parts of a shape. */
function connected({ width }: Area, under: Uint8Array): Int32Array[] {
  const todo = under.slice(), queue = new Int32Array(todo.length), parts: Int32Array[] = [];
  for (let start = 0; start < todo.length; start++) {
    if (!todo[start]) continue;
    let tail = 1;
    queue[0] = start; todo[start] = 0;
    for (let head = 0; head < tail; head++) {
      const i = queue[head], x = i % width;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) if (j >= 0 && j < todo.length && todo[j]) { todo[j] = 0; queue[tail++] = j; }
    }
    parts.push(queue.slice(0, tail));
  }
  return parts;
}

/** The clearest watermark in the marked part, or null. */
async function findLayer(area: Area, pace: Pace): Promise<{ ink: Ink; under: Uint8Array } | null> {
  // Rocks and leaves have edges too, and together they can outvote a watermark. So each likely rule is tried on the
  // whole shape, and the one that explains most of the picture wins.
  let best: Strokes | null = null, ink: Ink | null = null;
  const small = area.marked.length > PLENTY ? half(area) : area;
  for (const guess of [...guessInks(findEdges(area)), ...guessInks(findEdges(half(area))).slice(0, 4)]) {
    const found = await findStrokes(small, guess, pace, 2);
    if (found.saved > (best?.saved ?? 0) * 1.03) { best = found; ink = guess; }
  }
  if (!best || !ink) return null;
  if (small !== area) best = await findStrokes(area, ink, pace, 3);
  // The first rule came from two edges. Now that the outline is known, all of it can be used, as long as that helps.
  for (let round = 0; round < 4; round++) {
    const better: Ink = refine(outlineOf(area, best.under), ink), found: Strokes = await findStrokes(area, better, pace, 4);
    if (found.saved < best.saved) break;
    best = found; ink = better;
  }
  const last = await findStrokes(area, ink, pace, 12);
  if (last.saved > best.saved) best = last;
  return trusted(area, ink, best) ? { ink, under: best.under } : null;
}

/** Strengths to try for white and black marks. Below LEAST_KEPT they only serve to recognise solid ones. */
const STRENGTHS = [0, 0.1, 0.2, 0.25, ...Array.from({ length: 12 }, (_, n) => 0.3 + n * 0.05)];
/** What each bit of outline must explain on average, and how much of it must follow the rule, when only white and black are tried. */
const PLAINLY = 1.18, PLAIN_SHARE = 0.4;

/**
 * On leaves, bricks and crowds the edges of the picture outnumber those of the watermark, and no rule can be learned from
 * them. But nearly all watermarks are white or black, which leaves only the strength to find. So every strength is tried,
 * with steps judged by how busy the picture is there.
 */
async function findPlain(area: Area, pace: Pace): Promise<{ ink: Ink; under: Uint8Array } | null> {
  area.busy = NOISE;
  const plain = (colour: number, keep: number): Ink => { const v = colour * (1 - keep); return { keep, add: [v, v, v] }; };
  const small = area.marked.length > PLENTY ? half(area) : area;
  // Wrong rules find a lot that barely fits. So only what goes beyond that counts.
  const excess = (where: Area, { under, saved }: Strokes) => saved - outlineOf(where, under).length / 6;
  let most = 0, colour = 255, ink: Ink | null = null;
  for (const c of [255, 0]) for (const keep of STRENGTHS) {
    const rule = plain(c, keep), score = excess(small, await findStrokes(small, rule, pace, 3));
    if (score > most) { most = score; ink = rule; colour = c; }
  }
  if (!ink) return null;
  let best = await findStrokes(area, ink, pace, 8);
  for (let round = 0; round < 3; round++) {
    const edges = outlineOf(area, best.under);
    let top = 0, low = 0;
    for (let e = 0; e < edges.length; e += 6) if (miss(ink, edges, e, e + 3) < CLOSE * 1.6) for (let c = 0; c < 3; c++) { const d = colour - edges[e + c]; top += d * (edges[e + 3 + c] - edges[e + c]); low += d * d; }
    if (!low) break;
    const better = plain(colour, 1 - top / low), found = await findStrokes(area, better, pace, 8);
    if (excess(area, found) <= excess(area, best)) break;
    best = found; ink = better;
  }
  return trusted(area, ink, best, PLAIN_SHARE, PLAINLY) ? { ink, under: best.under } : null;
}

function readArea(image: Pixels, mask: Mask, { x: left, y: top, width, height }: Rect): Area | null {
  const colour = new Float32Array(width * height * 3), marked = new Uint8Array(width * height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0, p = (top + y) * image.width + left; x < width; x++, i++, p++) {
      if (image.data[p * 4 + 3] < 255) return null;
      for (let c = 0; c < 3; c++) colour[i * 3 + c] = image.data[p * 4 + c];
      marked[i] = mask.data[p] ? 1 : 0;
    }
  }
  return { width, height, colour, marked, busy: 0 };
}

/** The same at half the size. JPG smears colours over a few pixels, which matters less there. */
function half({ width, height, colour, marked, busy }: Area): Area {
  const w = width >> 1, h = height >> 1, small: Area = { width: w, height: h, colour: new Float32Array(w * h * 3), marked: new Uint8Array(w * h), busy };
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const p = y * 2 * width + x * 2;
    for (let c = 0; c < 3; c++) small.colour[i * 3 + c] = (colour[p * 3 + c] + colour[(p + 1) * 3 + c] + colour[(p + width) * 3 + c] + colour[(p + width + 1) * 3 + c]) / 4;
    small.marked[i] = marked[p];
  }
  return small;
}

/** Looks across the spot between two neighbours from one pixel further out, so a soft edge does not hide the step. */
const biggest = (c: Float32Array, a: number, b: number) =>
  Math.max(Math.abs(c[a * 3] - c[b * 3]), Math.abs(c[a * 3 + 1] - c[b * 3 + 1]), Math.abs(c[a * 3 + 2] - c[b * 3 + 2]));

function findEdges({ width, height, colour, marked }: Area): Edges {
  const found: number[] = [];
  for (const [stride, endX, endY] of [[1, width - 4, height], [width, width, height - 4]]) {
    const fromX = stride === 1 ? 2 : 0, fromY = stride === 1 ? 0 : 2;
    for (let y = fromY; y < endY; y++) for (let x = fromX; x < endX; x++) {
      const i = y * width + x;
      if (!marked[i] && !marked[i + stride]) continue;
      const here = biggest(colour, i - stride, i + 2 * stride);
      if (here >= STEP && here > biggest(colour, i - 2 * stride, i + stride) && here >= biggest(colour, i, i + 3 * stride)) found.push(i, stride);
    }
  }
  const count = found.length / 2, kept = Math.min(count, MOST_EDGES), edges = new Float32Array(kept * 6);
  for (let n = 0; n < kept; n++) {
    const at = Math.floor(n * count / kept) * 2, i = found[at], stride = found[at + 1];
    for (let c = 0; c < 3; c++) { edges[n * 6 + c] = colour[(i - stride) * 3 + c]; edges[n * 6 + 3 + c] = colour[(i + 2 * stride) * 3 + c]; }
  }
  return edges;
}

/** How far `under` is from the rule applied to `beside`. */
const miss = ({ keep, add }: Ink, e: ArrayLike<number>, beside: number, under: number) =>
  Math.max(Math.abs(e[under] - e[beside] * keep - add[0]), Math.abs(e[under + 1] - e[beside + 1] * keep - add[1]), Math.abs(e[under + 2] - e[beside + 2] * keep - add[2]));

/** The colours a mark can have. */
const DARKEST = -20, BRIGHTEST = 300;
/** With more pixels than this, the first guesses are compared at half the size. */
const PLENTY = 500_000;
/** How many rules are tried on the whole shape. */
const GUESSES = 10;

/** Likely rules, each taken from one or two edges and agreed with by many others. The most agreed with comes first. */
function guessInks(edges: Edges): Ink[] {
  const count = edges.length / 6;
  if (count < FEWEST_EDGES) return [];
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const score = (ink: Ink) => {
    let sum = 0;
    for (let e = 0; e < edges.length; e += 6) {
      const step = Math.max(Math.abs(edges[e] - edges[e + 3]), Math.abs(edges[e + 1] - edges[e + 4]), Math.abs(edges[e + 2] - edges[e + 5]));
      // A small step fits many rules by chance, so it has to fit better and counts for less.
      const off = Math.min(miss(ink, edges, e, e + 3), miss(ink, edges, e + 3, e)) / Math.min(CLOSE, step * 0.35);
      if (off < 1) sum += (1 - off * off) * Math.min(1, step / 50);
    }
    return sum;
  };
  const tried: { ink: Ink; score: number }[] = [];
  const offer = (ink: Ink) => tried.push({ ink, score: score(ink) });
  for (let t = 0; t < 400; t++) {
    const a = random(count) * 6, flip = random(2) * 3, beside = a + flip, under = a + 3 - flip;
    // White and black marks are by far the most common, and one edge is enough to know how strong they are.
    for (const ink of [255, 0]) {
      let top = 0, low = 0;
      for (let c = 0; c < 3; c++) { const d = ink - edges[beside + c]; top += d * (edges[under + c] - edges[beside + c]); low += d * d; }
      const keep = 1 - top / low;
      if (low > 300 && keep > 0 && keep < MOST_KEPT) offer({ keep, add: [ink * (1 - keep), ink * (1 - keep), ink * (1 - keep)] });
    }
    offer({ keep: 0, add: [edges[under], edges[under + 1], edges[under + 2]] });
    const b = random(count) * 6 + random(2) * 3, other = b % 6 ? b - 3 : b + 3;
    let top = 0, low = 0;
    for (let c = 0; c < 3; c++) { const d = edges[beside + c] - edges[b + c]; top += d * (edges[under + c] - edges[other + c]); low += d * d; }
    const keep = top / low;
    if (low < 600 || !(keep > 0 && keep < MOST_KEPT)) continue;
    const add = [0, 1, 2].map((c) => (edges[under + c] + edges[other + c] - keep * (edges[beside + c] + edges[b + c])) / 2) as Ink['add'];
    if (add.every((v) => v > DARKEST * (1 - keep) && v < BRIGHTEST * (1 - keep))) offer({ keep, add });
  }
  const chosen: Ink[] = [];
  for (const { ink } of tried.sort((a, b) => b.score - a.score)) {
    if (chosen.length === GUESSES) break;
    if (!chosen.some((other) => [0, 255].every((v) => ink.add.every((_, c) => Math.abs(v * (ink.keep - other.keep) + ink.add[c] - other.add[c]) < 24)))) chosen.push(ink);
  }
  return chosen;
}

/** The colours on both sides of the outline that was found. */
function outlineOf({ width, height, colour }: Area, under: Uint8Array): Edges {
  const found: number[] = [];
  for (let y = 2; y < height - 3; y++) for (let x = 2; x < width - 3; x++) {
    const i = y * width + x;
    for (const stride of [1, width]) {
      if (under[i] === under[i + stride]) continue;
      // JPG smears colours across an edge, so look one pixel further where the stroke is wide enough.
      const a = under[i - 2 * stride] === under[i] ? i - 2 * stride : i - stride, b = under[i + 3 * stride] === under[i + stride] ? i + 3 * stride : i + 2 * stride;
      found.push(under[i] ? b : a, under[i] ? a : b);
    }
  }
  const edges = new Float32Array(found.length * 3);
  found.forEach((i, n) => { for (let c = 0; c < 3; c++) edges[n * 3 + c] = colour[i * 3 + c]; });
  return edges;
}

/** Fits the rule to all the edges that agree with it. The side without the watermark comes first. */
function refine(edges: Edges, ink: Ink): Ink {
  const pairs: number[] = [], mean = new Float64Array(6);
  for (let e = 0; e < edges.length; e += 6) if (miss(ink, edges, e, e + 3) < CLOSE * 1.6) pairs.push(e);
  if (pairs.length < 20) return ink;
  for (const e of pairs) for (let c = 0; c < 6; c++) mean[c] += edges[e + c] / pairs.length;
  const through = (keep: number): Ink => ({ keep, add: [0, 1, 2].map((c) => mean[c + 3] - keep * mean[c]) as Ink['add'] });
  const error = (rule: Ink) => { let sum = 0; for (const e of pairs) sum += Math.min(CLOSE * 2, miss(rule, edges, e, e + 3)); return sum; };

  let beside = 0, under = 0, both = 0;
  for (const e of pairs) for (let c = 0; c < 3; c++) {
    const b = edges[e + c] - mean[c], u = edges[e + 3 + c] - mean[c + 3];
    beside += b * b; under += u * u; both += b * u;
  }
  // An even background says nothing about the strength, so then the earlier answer stands. Otherwise an ordinary line fit
  // comes out too low, because the picture itself differs a little between the two sides, and comparing how much each side
  // varies comes out too high. The truth is in between.
  let keep = ink.keep;
  if (beside / pairs.length / 3 > 100) keep = Math.min(0.95, Math.max(0, (both / beside + Math.sqrt(under / beside)) / 2));
  // Layer effects can make a mark a little brighter than white, but not more.
  while (keep > 0 && through(keep).add.some((v) => v < DARKEST * (1 - keep) || v > BRIGHTEST * (1 - keep))) keep -= 0.02;
  const free = through(Math.max(0, keep));
  // White and black marks are the most common and can be measured far more exactly, so they win unless they clearly fit worse.
  const plain = [255, 0].map((colour) => {
    let top = 0, low = 0;
    for (const e of pairs) for (let c = 0; c < 3; c++) { const d = colour - edges[e + c]; top += d * (edges[e + 3 + c] - edges[e + c]); low += d * d; }
    const add = colour * top / low;
    return { keep: 1 - top / low, add: [add, add, add] } as Ink;
  }).filter((rule) => rule.keep >= 0 && rule.keep < MOST_KEPT).sort((a, b) => error(a) - error(b))[0];
  return plain && error(plain) < error(free) * 1.05 ? plain : free;
}

/** Which pixels are under the watermark, and how much better that explains the picture than no watermark at all. */
interface Strokes { under: Uint8Array; saved: number }

/** What one unit of doubt is at least, in colour steps; the most one pair of pixels may say; and the cost of any outline. */
const NOISE = 7, LOUDEST = 3, OUTLINE = 0.35, NEVER = 1e4;
/** What each bit of outline must explain on average before a shape is believed. */
const CLEAR = 0.85;
/** The same for shapes connected to a watermark that was already found, which are far more likely to be part of it. */
const CONNECTED = 0;

/**
 * Decides for each pixel whether it is under the watermark. Every pair of neighbours has an opinion: "we are the same",
 * or "one of us is under it", depending on which the rule explains better. Opinions are passed along rows and columns
 * until they settle (belief propagation), so the middle of a stroke learns from its edges.
 * With `touched`, only shapes that are connected to those pixels count.
 */
async function findStrokes(area: Area, ink: Ink, pace: Pace, rounds: number, touched?: Uint8Array): Promise<Strokes> {
  const { width, height, colour, marked } = area, n = width * height, { keep, add } = ink;
  // Above zero means "probably not under the watermark".
  const own = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!marked[i]) { own[i] = NEVER; continue; }
    let over = 0;
    // Some colours can't come from the rule at all: nothing under a white mark is darker than the mark itself adds.
    for (let c = 0; c < 3; c++) { const v = colour[i * 3 + c] - add[c]; over = Math.max(over, -v - add[c] * 0.12, v - 255 * keep); }
    own[i] = 0.001 + Math.min(LOUDEST, Math.max(0, over - 6) / NOISE);
  }
  const smeared = coloured(ink);
  const links = [1, width].map((stride) => {
    const doubt = restless(area, stride), same = new Float32Array(n), into = new Float32Array(n), outOf = new Float32Array(n);
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
      if (stride === 1 ? x === width - 1 : y === height - 1) continue;
      const a = (stride === 1 ? x > 0 : y > 0) ? i - stride : i, b = (stride === 1 ? x < width - 2 : y < height - 2) ? i + 2 * stride : i + stride;
      let s = 0, p = 0, q = 0, farP = 0, farQ = 0;
      const far = smeared && (stride === 1 ? x > 1 && x < width - 3 : y > 1 && y < height - 3), a2 = far ? i - 2 * stride : a, b2 = far ? i + 3 * stride : b;
      for (let c = 0; c < 3; c++) {
        const u = colour[a * 3 + c], v = colour[b * 3 + c], u2 = colour[a2 * 3 + c], v2 = colour[b2 * 3 + c];
        s += Math.abs(u - v); p += Math.abs(v - u * keep - add[c]); q += Math.abs(u - v * keep - add[c]);
        farP += Math.abs(v2 - u2 * keep - add[c]); farQ += Math.abs(u2 - v2 * keep - add[c]);
      }
      // A smeared edge only shows the full step a little further out, and a thin stroke only close by.
      p = Math.min(p, farP); q = Math.min(q, farQ);
      // People mark around a watermark, so it hardly ever ends exactly where the mark does.
      const change = OUTLINE + (marked[i] === marked[i + stride] ? 0 : LOUDEST * 3);
      same[i] = Math.min(LOUDEST, s / 3 / doubt[i]);
      into[i] = Math.min(LOUDEST, p / 3 / doubt[i]) + change;
      outOf[i] = Math.min(LOUDEST, q / 3 / doubt[i]) + change;
    }
    return { stride, same, into, outOf };
  });
  // What each pixel last heard from its left, right, upper and lower neighbour.
  const heard = Array.from({ length: 4 }, () => new Float32Array(n));
  const belief = own.slice();
  const say = (from: number, to: number, slot: number, back: number, s: number, in01: number, in10: number) => {
    const h = belief[from] - heard[back][from];
    const message = Math.min(in01, h + s) - Math.min(s, h + in10);
    belief[to] += message - heard[slot][to];
    heard[slot][to] = message;
  };
  for (let round = 0; round < rounds; round++) {
    const [across, down] = links;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let i = row; i < row + width - 1; i++) say(i, i + 1, 0, 1, across.same[i], across.into[i], across.outOf[i]);
      for (let i = row + width - 2; i >= row; i--) say(i + 1, i, 1, 0, across.same[i], across.outOf[i], across.into[i]);
    }
    if (pace.due()) await pace.rest();
    for (let i = 0; i < n - width; i++) say(i, i + width, 2, 3, down.same[i], down.into[i], down.outOf[i]);
    for (let i = n - width - 1; i >= 0; i--) say(i + width, i, 3, 2, down.same[i], down.outOf[i], down.into[i]);
    if (pace.due()) await pace.rest();
  }
  const under = new Uint8Array(n);
  for (let i = 0; i < n; i++) under[i] = belief[i] < 0 ? 1 : 0;
  // Strokes first. Then the gaps in what is left, which need less proof.
  dropChance(area, under, links, 1, touched ? CONNECTED : CLEAR, touched);
  dropChance(area, under, links, 0, CLEAR / 2);
  let saved = 0;
  for (const link of links) for (let i = 0; i < n - link.stride; i++) saved += gain(link, under, i);
  for (let i = 0; i < n; i++) if (under[i]) saved -= own[i];
  return { under, saved };
}

/** How much more than the usual change between neighbours counts as one unit of doubt. */
const RESTLESS = 1.5;

/**
 * How much the picture changes around each pixel anyway. On leaves and bricks that is a lot, so there a step says little,
 * and on a smooth sky even a small one says much.
 */
function restless({ width, height, colour, busy }: Area, stride: number): Float32Array {
  const n = width * height, change = new Float32Array(n);
  if (!busy) return change.fill(NOISE);
  for (let i = 0; i < n - 3 * stride; i++) {
    let sum = 0;
    for (let c = 0; c < 3; c++) sum += Math.abs(colour[i * 3 + c] - colour[(i + 3 * stride) * 3 + c]);
    // Without a limit, one hard edge would drown everything near it.
    change[i] = Math.min(60, sum / 3);
  }
  for (let round = 0; round < 2; round++) blur(change, width, height, 8);
  for (let i = 0; i < n; i++) change[i] = Math.max(busy, change[i] * RESTLESS);
  return change;
}

interface Link { stride: number; same: Float32Array; into: Float32Array; outOf: Float32Array }
/** How much better an outline between two neighbours explains them than none. */
const gain = ({ stride, same, into, outOf }: Link, under: Uint8Array, i: number) =>
  under[i] === under[i + stride] ? 0 : same[i] - (under[i] ? outOf[i] : into[i]);

/** Rocks, leaves and waves match the rule here and there by chance. Shapes whose outline doesn't clearly match go back to what is around them. */
function dropChance({ width, marked }: Area, under: Uint8Array, links: Link[], kind: 0 | 1, clear: number, touched?: Uint8Array) {
  const n = under.length, shape = new Int32Array(n).fill(-1), queue = new Int32Array(n), saved: number[] = [], outline: number[] = [], open: boolean[] = [];
  for (let start = 0; start < n; start++) {
    if (shape[start] >= 0 || under[start] !== kind) continue;
    const id = saved.length;
    let head = 0, tail = 1, free = false, alone = !!touched;
    queue[0] = start; shape[start] = id;
    while (head < tail) {
      const i = queue[head++], x = i % width;
      if (!marked[i]) free = true;
      if (touched?.[i]) alone = false;
      if (x > 0 && shape[i - 1] < 0 && under[i - 1] === kind) { shape[i - 1] = id; queue[tail++] = i - 1; }
      if (x < width - 1 && shape[i + 1] < 0 && under[i + 1] === kind) { shape[i + 1] = id; queue[tail++] = i + 1; }
      if (i >= width && shape[i - width] < 0 && under[i - width] === kind) { shape[i - width] = id; queue[tail++] = i - width; }
      if (i < n - width && shape[i + width] < 0 && under[i + width] === kind) { shape[i + width] = id; queue[tail++] = i + width; }
    }
    saved.push(alone ? -Infinity : 0); outline.push(0); open.push(free);
  }
  for (const link of links) for (let i = 0; i < n - link.stride; i++) {
    if (under[i] === under[i + link.stride]) continue;
    const id = shape[under[i] === kind ? i : i + link.stride];
    saved[id] += gain(link, under, i);
    outline[id]++;
  }
  for (let i = 0; i < n; i++) {
    const id = shape[i];
    // What reaches past the mark is picture for certain.
    if (id >= 0 && outline[id] && !open[id] && (saved[id] < outline[id] * clear || saved[id] < 12)) under[i] = 1 - kind;
  }
}

/** Whether the outline that was found really looks like a watermark's. */
function trusted(area: Area, ink: Ink, { under, saved }: Strokes, trust = TRUST, certain = CERTAIN): boolean {
  const edges = outlineOf(area, under), outline = edges.length / 6;
  let good = 0, strokes = 0, all = 0;
  for (let e = 0; e < edges.length; e += 6) if (miss(ink, edges, e, e + 3) < CLOSE * 1.5) good++;
  for (let i = 0; i < under.length; i++) { strokes += under[i]; all += area.marked[i]; }
  return ink.keep >= LEAST_KEPT && outline >= FEWEST_EDGES && good >= outline * trust && saved >= outline * certain && strokes > all * 0.02;
}

/** How far the difference along an outline is spread into the stroke, in pixels, and the largest one that is not a real edge in the picture. */
const SPREAD = 20, SMALL = 28;
/** With little outline nearby, the measurement is mostly noise, so then it counts for less. */
const DOUBT = 200;

/**
 * Some programs mix a watermark in slightly differently for red, green and blue. So each colour gets one small correction,
 * a straight line that fits the whole outline. It is the same everywhere, so it can't invent tints in one place.
 */
function matchColours({ width, height, colour }: Area, under: Uint8Array, rim: Uint8Array, wide: number) {
  const pairs: number[] = [];
  for (let y = wide; y < height - wide - 1; y++) for (let x = wide; x < width - wide - 1; x++) {
    const i = y * width + x;
    for (const stride of [1, width]) {
      if (under[i] === under[i + stride]) continue;
      const out = under[i] ? stride : -stride, last = under[i] ? i : i + stride, inside = last - wide * out, beside = last + (wide + 1) * out;
      if (!under[inside] || under[beside] || rim[inside] || rim[beside]) continue;
      if ([0, 1, 2].every((c) => Math.abs(colour[inside * 3 + c] - colour[beside * 3 + c]) < SMALL)) pairs.push(inside, beside);
    }
  }
  const count = pairs.length / 2;
  if (count < 200) return;
  for (let c = 0; c < 3; c++) {
    let u = 0, v = 0, uu = 0, vv = 0, uv = 0;
    for (let p = 0; p < pairs.length; p += 2) { u += colour[pairs[p] * 3 + c] / count; v += colour[pairs[p + 1] * 3 + c] / count; }
    for (let p = 0; p < pairs.length; p += 2) {
      const a = colour[pairs[p] * 3 + c] - u, b = colour[pairs[p + 1] * 3 + c] - v;
      uu += a * a; vv += b * b; uv += a * b;
    }
    // As in refine(): one way to fit a line comes out too flat and the other too steep.
    const slope = uu / count < 100 ? 1 : Math.min(1.2, Math.max(0.8, (uv / uu + Math.sqrt(vv / uu)) / 2));
    for (let i = 0; i < under.length; i++) if (under[i]) colour[i * 3 + c] = v + (colour[i * 3 + c] - u) * slope;
  }
}

/**
 * Some marks are a little stronger in one place than another, which would leave a faint ghost. This measures along the
 * outline how much stronger or weaker, and spreads the answer smoothly over the stroke. Only the strength may differ:
 * correcting red, green and blue separately would invent tints.
 */
function evenOut({ width, height, colour }: Area, { keep, add }: Ink, under: Uint8Array, rim: Uint8Array, wide: number) {
  const n = under.length, off = new Float32Array(n), weight = new Float32Array(n), own = add.map((v) => v / (1 - keep));
  const far = wide + 4, usable = (i: number, kind: number) => !rim[i] && !under[i] === !kind;
  for (let y = far; y < height - far - 1; y++) for (let x = far; x < width - far - 1; x++) {
    const i = y * width + x;
    for (const stride of [1, width]) {
      if (under[i] === under[i + stride]) continue;
      const out = under[i] ? stride : -stride, last = under[i] ? i : i + stride;
      const inside = last - wide * out, beside = last + (wide + 1) * out, deeper = inside - 3 * out, further = beside + 3 * out;
      if (!usable(inside, 1) || !usable(beside, 0)) continue;
      const sloped = usable(deeper, 1) && usable(further, 0);
      let top = 0, low = 0, most = 0;
      for (let c = 0; c < 3; c++) {
        const v = colour[inside * 3 + c], w = colour[beside * 3 + c];
        // What the picture itself changes over that distance, going by how it changes on both sides.
        const slope = sloped ? (v - colour[deeper * 3 + c] + colour[further * 3 + c] - w) / 6 * (2 * wide + 1) : 0;
        const d = w - v - slope, room = v - own[c];
        most = Math.max(most, Math.abs(w - v), Math.abs(d));
        top += d * room; low += room * room;
      }
      if (most > SMALL) continue;
      off[inside] += top; weight[inside] += low;
    }
  }
  // Three running averages come close to a smooth bell shape.
  for (let round = 0; round < 3; round++) { blur(weight, width, height, SPREAD); blur(off, width, height, SPREAD); }
  for (let i = 0; i < n; i++) if (under[i]) for (let c = 0; c < 3; c++) colour[i * 3 + c] += (colour[i * 3 + c] - own[c]) * off[i] / (weight[i] + DOUBT);
}

/** A running average over `spread` pixels to each side, along rows and then columns. */
function blur(data: Float32Array, width: number, height: number, spread: number) {
  const line = new Float32Array(Math.max(width, height));
  for (const [count, length, stride, next] of [[height, width, 1, width], [width, height, width, 1]]) {
    for (let k = 0; k < count; k++) {
      const from = k * next;
      let total = 0;
      for (let i = 0; i < length; i++) line[i] = data[from + i * stride];
      for (let i = 0; i < Math.min(spread, length); i++) total += line[i];
      for (let i = 0; i < length; i++) {
        if (i + spread < length) total += line[i + spread];
        if (i - spread - 1 >= 0) total -= line[i - spread - 1];
        data[from + i * stride] = total / (2 * spread + 1);
      }
    }
  }
}

/** Turns the rule around for every pixel under the watermark, which gives the picture back. */
function lift({ colour }: Area, { keep, add }: Ink, under: Uint8Array) {
  for (let i = 0; i < under.length; i++) if (under[i]) for (let c = 0; c < 3; c++) colour[i * 3 + c] = (colour[i * 3 + c] - add[c]) / keep;
}

/** Whether too little of the picture is left at a pixel, a colour was pushed past white or black, where it was cut off, or the answer can't be a colour. */
function isLost(seen: Float32Array, now: Float32Array, kept: number, added: Float32Array, at: number): boolean {
  if (kept < LEAST_KEPT) return true;
  for (let i = at; i < at + 3; i++) if (now[i] < -8 || now[i] > 270 || (seen[i] > 251 && kept * 255 + added[i] > 260) || (seen[i] < 4 && added[i] < -5)) return true;
  return false;
}

/** The pixels along an outline, which are a blend of both sides. */
function rimOf({ width, height }: Area, under: Uint8Array, wide: number): Uint8Array {
  const rim = new Uint8Array(under.length);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    if (!(x + 1 < width && under[i] !== under[i + 1]) && !(y + 1 < height && under[i] !== under[i + width])) continue;
    for (let v = Math.max(0, y - wide + 1); v <= Math.min(height - 1, y + wide); v++) rim.fill(1, v * width + Math.max(0, x - wide + 1), v * width + Math.min(width - 1, x + wide) + 1);
  }
  return rim;
}

/** Fills the rim with the colours next to it, roughly, so that it does not look like an edge itself. */
function bridge({ width, height, colour }: Area, rim: Uint8Array, wide: number) {
  const open = rim.slice();
  for (let round = 0; round < wide * 2 && open.includes(1); round++) {
    const closed: number[] = [];
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (!open[i]) continue;
      const near = [i - 1, i + 1, i - width, i + width].filter((p) => !open[p]);
      if (!near.length) continue;
      for (let c = 0; c < 3; c++) colour[i * 3 + c] = near.reduce((sum, p) => sum + colour[p * 3 + c], 0) / near.length;
      closed.push(i);
    }
    for (const i of closed) open[i] = 0;
  }
}

/** Puts the recovered pixels in the picture, and returns the mask of what still has to be painted. */
function write(image: Pixels, mask: Mask, part: Rect, where: Rect, { width, colour }: Area, rim: Uint8Array, under: Uint8Array): Mask {
  const left = new Uint8Array(mask.data);
  for (let y = part.y; y < part.y + part.height; y++) for (let x = part.x; x < part.x + part.width; x++) {
    const i = (y - where.y) * width + x - where.x, p = y * image.width + x;
    if (mask.data[p] !== 255 || rim[i]) continue;
    left[p] = 0;
    if (under[i]) for (let c = 0; c < 3; c++) image.data[p * 4 + c] = colour[i * 3 + c];
  }
  return { width: mask.width, height: mask.height, data: left };
}
