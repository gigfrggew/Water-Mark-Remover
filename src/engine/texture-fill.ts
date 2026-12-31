import { DEPTH, smooth, type Level } from './fast-fill';
import type { Pace } from './pace';

// Rebuilds detail by example. Every small patch that touches the mark looks for the most similar
// patch elsewhere in the picture, and the matches then vote on each missing pixel. Small copies of the
// picture settle the large shapes first; larger ones add the fine detail. The search follows PatchMatch
// (Barnes et al., 2009): good matches spread to neighbours, so few guesses are needed.

const HALF = 3;
/** A pixel this different from its neighbours is detail. With less than this share of it around the mark, the smooth fill is already right. */
const DETAIL_STEP = 3, DETAIL_SHARE = 0.02;
/** How much a match loses by being far away. Grass by the mark beats similar-looking water across the picture. */
const FARNESS = 60_000;
/** After the smallest copy, better matches are only looked for this near the current one. */
const NEARBY = 48;
const SMALLEST = 24;

interface Search {
  level: Level;
  /** Patches that touch the mark, by centre. */
  targets: Int32Array;
  /** Whether a patch centred here is whole and real, so it can be copied. */
  usable: Uint8Array;
  /** The best match found for each target, or -1. */
  match: Int32Array;
  cost: Float32Array;
  /** How far each wanted pixel is inside the mark. The rim is guided by real picture, so it leads. */
  trust: Float32Array;
  /** How far to look for matches at first. */
  reach: number;
}

export async function textureFill(levels: Level[], pace: Pace, onProgress: (done: number) => void) {
  await pace.rest();
  if (detailAround(levels[0]) < DETAIL_SHARE) return;
  let top = 0;
  while (top + 1 < levels.length && Math.min(levels[top + 1].width, levels[top + 1].height) >= SMALLEST && levels[top + 1].known.includes(0)) top++;

  const random = randomNumbers();
  let previous: Search | null = null;
  for (let l = top; l >= 0; l--) {
    await pace.rest();
    const search = prepare(levels[l]);
    await pace.rest();
    const sources = list(search.usable);
    if (!sources.length) continue;
    start(search, previous, sources, random);
    if (previous) search.reach = NEARBY;
    else await sketch(search, sources, pace);
    if (previous) await vote(search, pace);
    const rounds = previous ? [2, 3, 4][Math.min(l, 2)] : 12;
    for (let round = 0; round < rounds; round++) {
      await improve(search, random, pace);
      await vote(search, pace);
    }
    previous = search;
    onProgress((top - l + 1) / (top + 1));
  }
  if (previous?.level === levels[0]) await blendEdges(previous, pace);
}

/** The share of pixels around the mark that differ clearly from their neighbours. */
export function detailAround({ width, height, colour, known, wanted }: Level): number {
  const near = grow(wanted, width, height, 10);
  let detailed = 0, n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (!near[i] || !known[i] || !known[i - 1] || !known[i + 1] || !known[i - width] || !known[i + width]) continue;
      let sum = 0;
      for (let c = 0; c < 3; c++) {
        const o = i * DEPTH + c;
        sum += Math.abs(colour[o] - (colour[o - DEPTH] + colour[o + DEPTH] + colour[o - width * DEPTH] + colour[o + width * DEPTH]) / 4);
      }
      if (sum / 3 > DETAIL_STEP) detailed++;
      n++;
    }
  }
  return n ? detailed / n : 0;
}

/** Flags every pixel within `by` (square) of a flagged one. */
function grow(flags: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const across = new Uint8Array(width * height), out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0, last = -Infinity; x < width; x++) { if (flags[y * width + x]) last = x; if (x - last <= by) across[y * width + x] = 1; }
    for (let x = width - 1, last = Infinity; x >= 0; x--) { if (flags[y * width + x]) last = x; if (last - x <= by) across[y * width + x] = 1; }
  }
  for (let x = 0; x < width; x++) {
    for (let y = 0, last = -Infinity; y < height; y++) { if (across[y * width + x]) last = y; if (y - last <= by) out[y * width + x] = 1; }
    for (let y = height - 1, last = Infinity; y >= 0; y--) { if (across[y * width + x]) last = y; if (last - y <= by) out[y * width + x] = 1; }
  }
  return out;
}

const list = (flags: Uint8Array): Int32Array => {
  let n = 0;
  for (const f of flags) n += f;
  const out = new Int32Array(n);
  for (let i = 0, k = 0; i < flags.length; i++) if (flags[i]) out[k++] = i;
  return out;
};

function prepare(level: Level): Search {
  const { width, height, known, wanted } = level;
  const unreal = known.map((k) => (k ? 0 : 1));
  const touching = grow(unreal, width, height, HALF), usable = new Uint8Array(width * height);
  for (let y = HALF; y < height - HALF; y++)
    for (let x = HALF; x < width - HALF; x++) usable[y * width + x] = touching[y * width + x] ? 0 : 1;
  return {
    level, targets: list(grow(wanted, width, height, HALF)), usable, reach: Math.max(width, height), trust: trustOf(level),
    match: new Int32Array(width * height).fill(-1), cost: new Float32Array(width * height),
  };
}

/** 1 at the rim of the mark, falling towards its middle. */
function trustOf({ width, height, known }: Level): Float32Array {
  const depth = new Float32Array(width * height);
  for (let i = 0; i < depth.length; i++) if (!known[i]) depth[i] = Math.min(i % width ? depth[i - 1] : 99, i >= width ? depth[i - width] : 99) + 1;
  for (let i = depth.length - 1; i >= 0; i--) if (!known[i]) depth[i] = Math.min(depth[i], ((i + 1) % width ? depth[i + 1] : 99) + 1, (i + width < depth.length ? depth[i + width] : 99) + 1);
  return depth.map((d) => 1.3 ** -Math.min(d, 40));
}

/** First matches: carried over from the smaller copy where there is one, otherwise random. */
function start({ level, targets, usable, match }: Search, previous: Search | null, sources: Int32Array, random: () => number) {
  const { width, height } = level;
  for (const t of targets) {
    const x = t % width, y = (t - x) / width;
    let found = -1;
    if (previous) {
      const small = previous.level, sx = Math.min(small.width - 1, x >> 1), sy = Math.min(small.height - 1, y >> 1);
      const s = previous.match[sy * small.width + sx];
      if (s >= 0) {
        const mx = (s % small.width) * 2 + (x & 1), my = Math.floor(s / small.width) * 2 + (y & 1);
        if (mx < width && my < height && usable[my * width + mx]) found = my * width + mx;
      }
    }
    match[t] = found >= 0 ? found : sources[Math.floor(random() * sources.length)];
  }
}

/**
 * The first guess, on the smallest copy. Works from the rim inwards and compares only with picture that is
 * real or already filled. Starting from the smooth fill would favour calm areas, because a blur looks like them.
 */
async function sketch({ level, targets, usable, match, trust }: Search, sources: Int32Array, pace: Pace) {
  const { width, height, colour, known, wanted } = level, settled = Uint8Array.from(known), stride = Math.ceil(sources.length / 3000);
  const farness = FARNESS / Math.max(width, height) / (HALF * 2 + 1) ** 2;
  for (const t of targets.filter((i) => wanted[i]).sort((a, b) => trust[b] - trust[a])) {
    if (settled[t]) continue;
    if (pace.due()) await pace.rest();
    const tx = t % width, ty = (t - tx) / width, around: number[] = [];
    for (let dy = Math.max(-HALF, -ty); dy <= Math.min(HALF, height - 1 - ty); dy++)
      for (let dx = Math.max(-HALF, -tx); dx <= Math.min(HALF, width - 1 - tx); dx++) around.push(dy * width + dx);
    const compare = around.filter((d) => settled[t + d]);
    let best = sources[0], least = Infinity;
    for (let k = 0; k < sources.length; k += stride) {
      const s = sources[k], sx = s % width;
      let sum = farness * Math.hypot(sx - tx, (s - sx) / width - ty) * compare.length;
      for (let j = 0; j < compare.length && sum < least; j++) {
        const a = (t + compare[j]) * DEPTH, b = (s + compare[j]) * DEPTH;
        for (let c = 0; c < DEPTH; c++) sum += (colour[a + c] - colour[b + c]) ** 2;
      }
      if (sum < least) { least = sum; best = s; }
    }
    for (const d of around) {
      if (settled[t + d] || !wanted[t + d]) continue;
      for (let c = 0; c < DEPTH; c++) colour[(t + d) * DEPTH + c] = colour[(best + d) * DEPTH + c];
      if (usable[best + d]) match[t + d] = best + d;
      settled[t + d] = 1;
    }
  }
}

/** How different two patches are. Gives up early once past `limit`. */
function difference({ width, height, colour }: Level, t: number, s: number, limit: number): number {
  const tx = t % width, ty = (t - tx) / width, ax = s % width - tx, ay = (s - s % width) / width - ty;
  const x0 = Math.max(-HALF, -tx), x1 = Math.min(HALF, width - 1 - tx);
  const y0 = Math.max(-HALF, -ty), y1 = Math.min(HALF, height - 1 - ty);
  let sum = FARNESS * Math.sqrt(ax * ax + ay * ay) / Math.max(width, height);
  for (let dy = y0; dy <= y1; dy++) {
    let a = (t + dy * width + x0) * DEPTH, b = (s + dy * width + x0) * DEPTH;
    for (let dx = x0; dx <= x1; dx++, a += DEPTH, b += DEPTH) {
      const r = colour[a] - colour[b], g = colour[a + 1] - colour[b + 1], u = colour[a + 2] - colour[b + 2], v = colour[a + 3] - colour[b + 3], w = colour[a + 4] - colour[b + 4];
      sum += r * r + g * g + u * u + v * v + w * w;
    }
    if (sum >= limit) return sum;
  }
  return sum;
}

/** One search pass down the picture and one back up. */
async function improve({ level, targets, usable, match, cost, reach: widest }: Search, random: () => number, pace: Pace) {
  const { width, height } = level;
  for (let k = 0; k < targets.length; k++) {
    cost[targets[k]] = difference(level, targets[k], match[targets[k]], Infinity);
    if (!(k & 1023) && pace.due()) await pace.rest();
  }
  for (const step of [1, -1]) {
    for (let k = step > 0 ? 0 : targets.length - 1; k >= 0 && k < targets.length; k += step) {
      if (!(k & 255) && pace.due()) await pace.rest();
      const t = targets[k], x = t % width, y = (t - x) / width;
      let best = match[t], least = cost[t];
      const attempt = (s: number) => {
        if (s === best || !usable[s]) return;
        const d = difference(level, t, s, least);
        if (d < least) { least = d; best = s; }
      };
      const besideX = x - step, besideY = y - step;
      if (besideX >= 0 && besideX < width) { const m = match[t - step]; if (m >= 0) attempt(m + step); }
      if (besideY >= 0 && besideY < height) { const m = match[t - step * width]; if (m >= 0) { const s = m + step * width; if (s >= 0 && s < match.length) attempt(s); } }
      for (let reach = widest; reach >= 1; reach >>= 1) {
        const bx = best % width, by = (best - bx) / width;
        const sx = Math.round(bx + (random() * 2 - 1) * reach), sy = Math.round(by + (random() * 2 - 1) * reach);
        if (sx >= 0 && sy >= 0 && sx < width && sy < height) attempt(sy * width + sx);
      }
      match[t] = best;
      cost[t] = least;
    }
  }
}

/** Sets each missing pixel to what the patches covering it say, trusting close matches far more. */
async function vote(search: Search, pace: Pace) {
  const { level, targets, cost } = search, { colour, wanted } = level, next = new Float32Array(targets.length * DEPTH), scale = typical(targets, cost);
  for (let k = 0; k < targets.length; k++) {
    if (!(k & 1023) && pace.due()) await pace.rest();
    if (wanted[targets[k]]) poll(search, scale, targets[k], next, k * DEPTH);
  }
  for (let k = 0; k < targets.length; k++) if (wanted[targets[k]]) for (let c = 0; c < DEPTH; c++) colour[targets[k] * DEPTH + c] = next[k * DEPTH + c];
}

function typical(targets: Int32Array, cost: Float32Array): number {
  let sum = 0;
  for (const t of targets) sum += cost[t];
  return Math.max(1, (sum / targets.length) * 0.3);
}

/** Averages the matches of every patch covering pixel p into out, starting at o. */
function poll({ level: { width, height, colour }, match, cost, trust }: Search, scale: number, p: number, out: Float32Array, o: number): boolean {
  const x = p % width, y = (p - x) / width;
  let total = 0, r = 0, g = 0, b = 0, a = 0, busy = 0;
  for (let dy = Math.max(-HALF, -y); dy <= Math.min(HALF, height - 1 - y); dy++) {
    for (let dx = Math.max(-HALF, -x); dx <= Math.min(HALF, width - 1 - x); dx++) {
      const t = p + dy * width + dx;
      if (match[t] < 0) continue;
      const s = (match[t] - dy * width - dx) * DEPTH, weight = Math.exp(-cost[t] / scale) * trust[t] + 1e-12;
      total += weight;
      r += colour[s] * weight; g += colour[s + 1] * weight; b += colour[s + 2] * weight; a += colour[s + 3] * weight; busy += colour[s + 4] * weight;
    }
  }
  if (!total) return false;
  out[o] = r / total; out[o + 1] = g / total; out[o + 2] = b / total; out[o + 3] = a / total; out[o + 4] = busy / total;
  return true;
}

/** Copied detail can be slightly lighter or darker than the picture it meets. Spreads that difference across the mark. */
async function blendEdges(search: Search, pace: Pace) {
  const { level, targets, cost } = search, { width, height, colour, known, wanted } = level, said = new Float32Array(DEPTH), scale = typical(targets, cost);
  const offset: Level = { width, height, colour: new Float32Array(width * height * DEPTH), known, wanted };
  await pace.rest();
  for (const t of targets) {
    if (!known[t] || !poll(search, scale, t, said, 0)) continue;
    for (let c = 0; c < DEPTH; c++) offset.colour[t * DEPTH + c] = colour[t * DEPTH + c] - said[c];
  }
  await smooth(offset, 40, pace);
  for (const t of targets) {
    if (!wanted[t]) continue;
    for (let c = 0; c < DEPTH; c++) colour[t * DEPTH + c] = Math.min(255, Math.max(0, colour[t * DEPTH + c] + offset.colour[t * DEPTH + c]));
  }
}

/** Always the same numbers, so the same picture and marks always give the same result. */
function randomNumbers() {
  let seed = 48271;
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}
