import { surroundings } from '../engine/fast-fill';
import { Pace } from '../engine/pace';
import { AiUnavailable, repair, type Pixels, type RepairOptions } from '../engine/repair';
import type { Mask, Rect } from '../masks/mask';
import { maskFor, splitMask } from '../masks/regions';
import type { Spot } from './ahead';
import { copy, hiddenIn, hide, misfit, moveBetween, search, show, type Found, type View } from './background';
import { hideSeams } from './seams';
import { back, greys, joined, STAY, type Move } from './motion';

export interface SpotOptions extends RepairOptions {
  /** Told when the AI can't be used. Fast mode then does the rest of the video. */
  onFallback: (why: AiUnavailable) => void;
}
type Canvas = OffscreenCanvasRenderingContext2D;

/** Where a filled pixel came from. Higher is better. */
const PATCHED = 1, PAINTED = 2, REAL = 3;
/** The name of a mix of two paintings, among the names of frames and keys. */
const BLENDED = 1 << 30;

/** A frame that was filled earlier. It is carried along with the picture, so the same filling can be used again. */
interface Key { view: View; kind: Uint8Array; /** From the frame being repaired to this one. */ move: Move; /** Below zero for a frame that is still to come. */ age: number; /** Below zero, to tell it from the frames. */ name: number; painted: boolean }
/** What is known about the hidden pixels of a frame, in the order of `hidden`. */
interface Filling { hidden: number[]; kind: Uint8Array; colour: Float32Array; source: Int32Array; /** How many come straight from other frames. */ fresh: number; /** How many were painted, and fit badly. */ wrong: number }

/** Marks the filled pixels of a key. */
const FILLED = 2;
const KEYS = 4;
/** New keys are at least this many frames apart, unless something was painted. */
const APART = 8;
/**
 * How well a key must fit to be used again. A filling that fits badly is further from the truth than a new one.
 * With a looser limit, things that move on their own, such as a sliding gate, leave a painted piece of themselves behind.
 */
const FITS = 0.45;
/** Gaps up to this share of the spot are closed with the colours next to them. Above it they are painted properly. */
const SLIVER = 0.06;
/** When more than this share is missing, the old paintings no longer fit, and everything that was painted is painted again. */
const AFRESH = 0.25;

/**
 * The AI is slow, so it paints one frame in so many, ahead of time. The frames in between show the painting before and the one after,
 * moved along with the picture, and go over from one to the other.
 */
const AHEAD = [30, 24, 18, 13, 9, 6, 4];
/** A painting is used for as long as no more than this share of the spot fits worse than this. */
const LOOSE = 0.6, PART = 0.15;
/** In parts where nothing fits for that long, one frame in so many is painted. The others are then next to one that is. */
const CLOSEST = 3;
/** Where more than `PART` of the spot fits this badly, a frame gets its own painting after all. */
const WRONG = 0.6;
/** When two paintings differ by more than this on average, mixing them would show both at once, so only one is used. */
const ALIKE = 9;

/** Repairs one spot through the whole video: with its real background where other frames show it, and with one painting, carried along, elsewhere. */
export class SpotRepair {
  private keys: Key[] = [];
  private names = 0;
  /** How often something had to be painted. */
  paintings = 0;
  /** How long painting took, and waiting for the AI to open before it, in milliseconds. */
  spent = 0;
  waited = 0;
  /** How many of the coming frames have their painting already. */
  get ahead() { return Math.max(0, ...this.keys.map((key) => -key.age)); }
  constructor(private readonly frame: { width: number; height: number }, private readonly spot: Spot, private readonly options: SpotOptions) {}

  /** Repairs the frame on `g`. `near` gives this spot in the frames around it. */
  async apply(g: Canvas, mask: Mask, near: (distance: number) => View | null, newScene: boolean) {
    const { area, mark } = this.spot, view = near(0);
    if (newScene) this.keys = [];
    for (const key of this.keys) { key.move = joined(back(view?.step ?? STAY), key.move); key.age++; }
    if (!view?.mask.includes(255)) { this.keys = []; return; }
    const pace = new Pace(this.options.signal), lent = !view.image;
    if (lent) show(view, g.getImageData(area.x, area.y, area.width, area.height));
    for (const key of this.keys) key.move = moveBetween(view, key.view, key.move, 2) ?? key.move;

    const filled = g.createImageData(area.width, area.height), ai = () => this.options.mode === 'best';
    const hidden = hiddenIn(view), found = await search(view, hidden, near, pace);
    // Between two paintings every frame is made from both. Changing back and forth would flicker.
    const between = () => ai() && this.keys.some((key) => key.painted && key.age < 0);
    let filling = this.fill(view, hidden, found, this.keys, between()), kinds = this.finish(view, filling, filled), painted = false;
    const again = (blend: boolean) => { filling = this.fill(view, hidden, found, this.keys, blend); kinds = this.finish(view, filling, filled); };
    const share = () => hidden.reduce((n, i) => n + (kinds[i] === PATCHED ? 1 : 0), 0) / hidden.length;
    const paintThis = async () => { await this.paintAll(view, hidden, filled, kinds); this.keep(view, filled, kinds, true); painted = true; };
    if (ai() && share() > SLIVER && !between()) {
      // Paints this frame only when no painting fits it, and then one further on, so that the frames between have one on both sides.
      again(true);
      if (!this.keys.some((key) => key.painted) || filling.wrong > hidden.length * PART) { again(false); await paintThis(); }
      if (ai()) await this.lookAhead(g, view, hidden, near, pace);
      if (ai() && !painted) again(true);
    }
    if (ai() && !painted && filling.wrong > hidden.length * PART) { again(false); await paintThis(); }
    g.putImageData(filled, area.x, area.y, mark.x - area.x, mark.y - area.y, mark.width, mark.height);
    if (!ai() && !painted && share() > SLIVER) {
      const rest: Mask = { ...mask, data: this.without(mask, view) };
      for (const i of hidden) if (kinds[i] !== PATCHED) rest.data[this.place(i, mask)] = 0;
      for (const part of this.within(rest)) await this.paint(g, rest, part);
      filled.data.set(g.getImageData(area.x, area.y, area.width, area.height).data);
      for (const i of hidden) if (kinds[i] === PATCHED) kinds[i] = PAINTED;
      this.paintings++;
      this.keep(view, filled, kinds, true);
    } else if (!painted && (!this.keys.length || filling.fresh > hidden.length * 0.1 && this.newest().age >= APART)) this.keep(view, filled, kinds, false);
    if (lent) hide(view);
  }

  /** The key from the frame closest to this one, of those that have been. */
  private newest() { return this.keys.reduce((best, key) => (key.age >= 0 && (best.age < 0 || key.age < best.age) ? key : best)); }

  /** Puts together what the mark hides: first what was `found` in the frames nearby, then the keys. With `blend`, paintings are used even where they don't fit well. */
  private fill(view: View, hidden: number[], found: Found, keys: Key[], blend = false): Filling {
    const n = hidden.length, kind = new Uint8Array(n), colour = new Float32Array(n * 3), source = new Int32Array(n);
    const set = (k: number, what: number, r: number, green: number, b: number) => { kind[k] = what; colour[k * 3] = r; colour[k * 3 + 1] = green; colour[k * 3 + 2] = b; };
    const fromKeys = (least: number, limit: number, from = keys) => {
      for (const key of from) copy(view, key.view, key.move, hidden, (k) => !kind[k], (k, _, at, r, green, b) => {
        const what = key.kind[at] || REAL;
        if (what < least) return;
        set(k, what, r, green, b);
        source[k] = key.name;
      }, limit);
    };
    // The frames nearby come first: what a key shows has been copied before, and gets less exact each time.
    let wrong = 0;
    hidden.forEach((_, k) => { if (found.count[k]) { source[k] = found.source[k]; set(k, REAL, found.colour[k * 3], found.colour[k * 3 + 1], found.colour[k * 3 + 2]); } });
    if (found.left) {
      fromKeys(REAL, FITS);
      if (blend) wrong = this.blend(view, hidden, keys.filter((key) => key.painted), kind, set, source);
      else {
        fromKeys(PAINTED, FITS);
        fromKeys(PATCHED, FITS, keys.filter((key) => key.age >= 0).slice(-2).reverse());
      }
    }
    return { hidden, kind, colour, source, fresh: n - found.left, wrong };
  }

  /** Mixes the painting before this frame with the one after it. Returns how many pixels fit neither. */
  private blend(view: View, hidden: number[], painted: Key[], kind: Uint8Array, set: (k: number, what: number, r: number, g: number, b: number) => void, source: Int32Array): number {
    const before = painted.filter((key) => key.age >= 0).sort((a, b) => a.age - b.age)[0], after = painted.find((key) => key.age < 0);
    const open = (k: number) => !kind[k], span = before && after ? before.age - after.age : 1;
    const read = [before, after].filter((key) => !!key).map((key) => {
      const colour = new Float32Array(hidden.length * 3), off = new Float32Array(hidden.length).fill(Infinity);
      let sum = 0, n = 0;
      copy(view, key.view, key.move, hidden, open, (k, o, _, r, g, b) => { colour[k * 3] = r; colour[k * 3 + 1] = g; colour[k * 3 + 2] = b; off[k] = o; sum += Math.min(2, o); n++; }, Infinity);
      const time = Math.abs(key.age) / span;
      return { colour, off, near: Math.max(0.02, 1 - time), worse: (n ? sum / n : 9) + time * 0.3 };
    });
    if (read.length === 2) {
      let apart = 0, n = 0;
      for (let k = 0; k < hidden.length; k++) if (open(k) && read[0].off[k] + read[1].off[k] < Infinity) for (let c = 0; c < 3; c++, n++) apart += Math.abs(read[0].colour[k * 3 + c] - read[1].colour[k * 3 + c]);
      if (apart > n * ALIKE) { const [a, b] = read, one = a.worse <= b.worse ? a : b, other = one === a ? b : a; one.near = 1; other.near = 0; }
    }
    let wrong = 0;
    for (let k = 0; k < hidden.length; k++) {
      if (!open(k)) continue;
      let total = 0, r = 0, g = 0, b = 0, off = Infinity;
      for (const one of read) {
        if (one.off[k] === Infinity) continue;
        // One that isn't wanted here is only for what the other doesn't show.
        const weight = (one.near * one.near + 1e-6) / (0.1 + one.off[k] ** 2);
        total += weight; r += one.colour[k * 3] * weight; g += one.colour[k * 3 + 1] * weight; b += one.colour[k * 3 + 2] * weight;
        if (one.near > 0) off = Math.min(off, one.off[k]);
      }
      if (off > WRONG) wrong++;
      if (total) { set(k, PAINTED, r / total, g / total, b / total); source[k] = BLENDED; }
    }
    return wrong;
  }

  /** Puts the filling into the picture, evens out the steps in it, and closes what is left. Returns where each pixel came from. */
  private finish(view: View, { hidden, kind, colour, source }: Filling, filled: Pixels): Uint8Array {
    const { width } = view, kinds = new Uint8Array(view.mask.length), origin = new Int32Array(view.mask.length);
    filled.data.set(view.image!.data);
    hidden.forEach((i, k) => { kinds[i] = kind[k]; origin[i] = source[k]; if (kind[k]) for (let c = 0; c < 3; c++) filled.data[i * 4 + c] = colour[k * 3 + c]; });
    hideSeams(filled.data, width, origin, hidden.filter((_, k) => kind[k]), (i) => !view.blocked[i]);
    close(filled, view, hidden, kinds);
    return kinds;
  }

  /** Paints a frame that is still to come: the furthest in this scene that the picture still fits, with the mark still there. */
  private async lookAhead(g: Canvas, view: View, hidden: number[], near: (distance: number) => View | null, pace: Pace) {
    const moves: Move[] = [STAY];
    while (moves.length <= AHEAD[0]) {
      const next = near(moves.length);
      if (!next?.step || !next.mask.includes(255)) break;
      moves.push(joined(moves[moves.length - 1], next.step));
    }
    let distance = 0, there: Move | null = null;
    for (const wanted of [...AHEAD, CLOSEST]) {
      let d = Math.min(wanted, moves.length - 1);
      while (d > 1 && !near(d)!.image) d--;
      if (d < 2) return;
      if (d === distance && wanted !== CLOSEST) continue;
      if (pace.due()) await pace.rest();
      const move = moveBetween(view, near(d)!, moves[d], 2);
      distance = d;
      if (wanted === CLOSEST ? d <= CLOSEST || move : move && misfit(view, near(d)!, move, hidden, LOOSE) <= PART) { there = move ?? moves[d]; break; }
    }
    if (!there) return;
    const later = near(distance)!;
    const keys = this.keys.map((key) => ({ ...key, move: joined(back(there), key.move), age: key.age + distance }));
    for (const key of keys) key.move = moveBetween(later, key.view, key.move, 2) ?? key.move;
    const filled = g.createImageData(later.width, later.height), covered = hiddenIn(later);
    const filling = this.fill(later, covered, await search(later, covered, (d) => near(distance + d), pace), keys), kinds = this.finish(later, filling, filled);
    if (covered.some((i) => kinds[i] === PATCHED)) await this.paintAll(later, covered, filled, kinds);
    if (this.options.mode === 'best') this.keep(later, filled, kinds, true, there, -distance);
  }

  /** Has the AI paint what no frame and no painting shows. */
  private async paintAll(view: View, hidden: number[], filled: Pixels, kinds: Uint8Array) {
    const { width, height } = view, patched = hidden.reduce((n, i) => n + (kinds[i] === PATCHED ? 1 : 0), 0);
    // A leftover of an old painting would guide the AI, grow with each frame, and stay for good.
    if (patched > hidden.length * AFRESH) for (const i of hidden) if (kinds[i] === PAINTED) kinds[i] = PATCHED;
    const rest: Mask = { width, height, data: view.mask.map((v, i) => (v === 255 && kinds[i] !== PATCHED ? 0 : v || (view.title?.[i] ? 1 : 0))) };
    for (const part of splitMask(rest)) filled.data.set((await this.ask(filled, maskFor(rest, { x: 0, y: 0, width, height }, part))).data);
    for (const i of hidden) if (kinds[i] === PATCHED) kinds[i] = PAINTED;
    this.paintings++;
  }

  private async ask(image: Pixels, mask: Mask): Promise<Pixels> {
    const { options } = this, asked = performance.now();
    let began = asked;
    try {
      return await repair(image, mask, { ...options, onStatus: (status) => { if (status.step === 'paint' && began === asked) began = performance.now(); options.onStatus?.(status); } });
    } catch (error) {
      if (!(error instanceof AiUnavailable) || options.mode === 'fast') throw error;
      options.onFallback(error);
      options.mode = 'fast';
      return await repair(image, mask, options);
    } finally {
      this.waited += began - asked;
      this.spent += performance.now() - began;
    }
  }

  /** Makes a key of the finished frame. */
  private keep(view: View, filled: Pixels, kind: Uint8Array, painted: boolean, move = STAY, age = 0) {
    const { width, height } = view, blocked = new Uint8Array(view.mask.length);
    for (let i = 0; i < blocked.length; i++) blocked[i] = view.mask[i] === 1 || view.title?.[i] && view.mask[i] !== 255 ? 1 : 0;
    this.keys.push({ view: { image: filled, width, height, mask: blocked.map((v, i) => v || (view.mask[i] ? FILLED : 0)), blocked, grey: greys(filled.data, width, height), step: null }, kind, move, age, name: --this.names, painted });
    // The ones still to come stay, and so does the last painting: the frames until then are made from both.
    if (this.keys.length > KEYS) this.keys.splice(this.keys.findIndex((key) => key.age >= 0 && key !== this.keys.findLast((k) => k.painted && k.age >= 0)), 1);
  }

  private async paint(g: Canvas, whole: Mask, mark: Rect) {
    const area = surroundings(mark, this.frame), image = g.getImageData(area.x, area.y, area.width, area.height);
    image.data.set((await this.ask(image, maskFor(whole, area, mark))).data);
    g.putImageData(image, area.x, area.y, mark.x - area.x, mark.y - area.y, mark.width, mark.height);
  }

  /** From a pixel of the area to the same one of the frame. */
  private place(i: number, { width }: Mask): number {
    const { area } = this.spot, x = i % area.width;
    return ((i - x) / area.width + area.y) * width + x + area.x;
  }

  /** Keeps a title that lies over the picture from being copied into the repair. */
  private without(mask: Mask, { title }: View): Uint8Array {
    const data = new Uint8Array(mask.data);
    title?.forEach((v, i) => { if (v) data[this.place(i, mask)] ||= 1; });
    return data;
  }

  private within(mask: Mask): Rect[] {
    const { x, y, width, height } = this.spot.mark;
    return splitMask(mask).filter((r) => r.x >= x && r.y >= y && r.x < x + width && r.y < y + height);
  }
}

/** Fills what is still missing with the colours next to it, from the outside in. */
function close({ width, height, data }: Pixels, { mask }: View, hidden: number[], kinds: Uint8Array) {
  const known = (i: number) => mask[i] !== 255 && mask[i] !== 1 || kinds[i] > 0;
  let open = hidden.filter((i) => !kinds[i]);
  while (open.length) {
    const later: number[] = [], ready: number[] = [];
    for (const i of open) {
      const x = i % width, y = (i - x) / width;
      let n = 0, r = 0, g = 0, b = 0;
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) {
        const j = v * width + u;
        if (known(j)) { n++; r += data[j * 4]; g += data[j * 4 + 1]; b += data[j * 4 + 2]; }
      }
      if (!n) { later.push(i); continue; }
      data[i * 4] = r / n; data[i * 4 + 1] = g / n; data[i * 4 + 2] = b / n;
      ready.push(i);
    }
    if (!ready.length) { for (const i of later) kinds[i] = PATCHED; break; }
    for (const i of ready) kinds[i] = PATCHED;
    open = later;
  }
}
