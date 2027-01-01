import { surroundings } from '../engine/fast-fill';
import { Pace } from '../engine/pace';
import { AiUnavailable, repair, type Pixels, type RepairOptions } from '../engine/repair';
import { around } from '../image/remove';
import type { Mask, Rect } from '../masks/mask';
import { maskFor, splitMask } from '../masks/regions';
import type { Spot } from './ahead';
import { copy, hiddenIn, hide, moveBetween, search, show, type View } from './background';
import { hideSeams } from './seams';
import { back, greys, joined, STAY, type Move } from './motion';

export interface SpotOptions extends RepairOptions {
  /** Told when the AI can't be used. Fast mode then does the rest of the video. */
  onFallback: (why: AiUnavailable) => void;
}
type Canvas = OffscreenCanvasRenderingContext2D;

/** Where a filled pixel came from. Higher is better. */
const PATCHED = 1, PAINTED = 2, REAL = 3;

/** A frame that was filled earlier. It is carried along with the picture, so the same filling can be used again. */
interface Key { view: View; kind: Uint8Array; /** From the frame being repaired to this one. */ move: Move; age: number; /** Below zero, to tell it from the frames. */ name: number }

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

/** Repairs one spot through the whole video: with its real background where other frames show it, and with one painting, carried along, elsewhere. */
export class SpotRepair {
  private keys: Key[] = [];
  private names = 0;
  /** How often something had to be painted. */
  paintings = 0;
  constructor(private readonly frame: { width: number; height: number }, private readonly spot: Spot, private readonly options: SpotOptions) {}

  /** Repairs the frame on `g`. `near` gives this spot in the frames around it. */
  async apply(g: Canvas, mask: Mask, near: (distance: number) => View | null, newScene: boolean) {
    const { area, mark } = this.spot, view = near(0);
    if (newScene) this.keys = [];
    for (const key of this.keys) { key.move = joined(back(view?.step ?? STAY), key.move); key.age++; }
    if (!view?.mask.includes(255)) { this.keys = []; return; }
    const pace = new Pace(this.options.signal), lent = !view.image;
    if (lent) show(view, g.getImageData(area.x, area.y, area.width, area.height));

    const hidden = hiddenIn(view), kind = new Uint8Array(hidden.length), colour = new Float32Array(hidden.length * 3), source = new Int32Array(hidden.length);
    const set = (k: number, what: number, r: number, green: number, b: number) => { kind[k] = what; colour[k * 3] = r; colour[k * 3 + 1] = green; colour[k * 3 + 2] = b; };
    for (const key of this.keys) key.move = moveBetween(view, key.view, key.move, 2) ?? key.move;
    const fromKeys = (least: number, limit: number, keys = this.keys) => {
      for (const key of keys) copy(view, key.view, key.move, hidden, (k) => !kind[k], (k, _, from, r, green, b) => {
        const what = key.kind[from] || REAL;
        if (what < least) return;
        set(k, what, r, green, b);
        source[k] = key.name;
      }, limit);
    };
    // The frames nearby come first: what a key shows has been copied before, and gets less exact each time.
    const found = await search(view, hidden, near, pace), fresh = hidden.length - found.left;
    hidden.forEach((_, k) => { if (found.count[k]) { source[k] = found.source[k]; set(k, REAL, found.colour[k * 3], found.colour[k * 3 + 1], found.colour[k * 3 + 2]); } });
    if (found.left) {
      fromKeys(REAL, FITS);
      fromKeys(PAINTED, FITS);
      fromKeys(PATCHED, FITS, this.keys.slice(-2).reverse());
    }

    const filled = g.createImageData(area.width, area.height), kinds = new Uint8Array(view.mask.length);
    filled.data.set(view.image!.data);
    hidden.forEach((i, k) => { kinds[i] = kind[k]; if (kind[k]) for (let c = 0; c < 3; c++) filled.data[i * 4 + c] = colour[k * 3 + c]; });
    const origin = new Int32Array(view.mask.length), smooth = (which: number[]) => hideSeams(filled.data, area.width, origin, which, (i) => !view.blocked[i]);
    hidden.forEach((i, k) => { origin[i] = source[k]; });
    smooth(hidden.filter((_, k) => kind[k]));
    const patched = close(filled, view, hidden, kinds) + kind.reduce((n, v) => n + (v === PATCHED ? 1 : 0), 0);
    g.putImageData(filled, area.x, area.y, mark.x - area.x, mark.y - area.y, mark.width, mark.height);
    let painted = false;
    if (patched > hidden.length * SLIVER) {
      // A leftover of an old painting would guide the AI, grow with each frame, and stay for good.
      if (this.options.mode === 'best' && patched > hidden.length * AFRESH) for (const i of hidden) if (kinds[i] === PAINTED) kinds[i] = PATCHED;
      const rest: Mask = { ...mask, data: this.without(mask, view) };
      for (let n = 0; n < hidden.length; n++) if (kinds[hidden[n]] !== PATCHED) rest.data[this.place(hidden[n], mask)] = 0;
      for (const part of this.within(rest)) await this.paint(g, rest, part);
      filled.data.set(g.getImageData(area.x, area.y, area.width, area.height).data);
      for (const i of hidden) if (kinds[i] === PATCHED) kinds[i] = PAINTED;
      this.paintings++;
      painted = true;
    }
    if (painted || !this.keys.length || fresh > hidden.length * 0.1 && this.keys[this.keys.length - 1].age >= APART) this.keep(view, filled, kinds);
    if (lent) hide(view);
  }

  /** Makes a key of the finished frame. */
  private keep(view: View, filled: Pixels, kind: Uint8Array) {
    const { width, height } = view, blocked = new Uint8Array(view.mask.length);
    for (let i = 0; i < blocked.length; i++) blocked[i] = view.mask[i] === 1 || view.title?.[i] && view.mask[i] !== 255 ? 1 : 0;
    this.keys.push({ view: { image: filled, width, height, mask: blocked.map((v, i) => v || (view.mask[i] ? FILLED : 0)), blocked, grey: greys(filled.data, width, height), step: null }, kind, move: STAY, age: 0, name: --this.names });
    if (this.keys.length > KEYS) this.keys.shift();
  }

  private async paint(g: Canvas, whole: Mask, mark: Rect) {
    const { options } = this, area = options.mode === 'best' ? around(mark, this.frame) : surroundings(mark, this.frame);
    const image = g.getImageData(area.x, area.y, area.width, area.height), mask = maskFor(whole, area, mark);
    let fixed: Pixels;
    try {
      fixed = await repair(image, mask, options);
    } catch (error) {
      if (!(error instanceof AiUnavailable) || options.mode === 'fast') throw error;
      options.onFallback(error);
      options.mode = 'fast';
      fixed = await repair(image, mask, options);
    }
    image.data.set(fixed.data);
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

/** Fills what is still missing with the colours next to it, from the outside in. Returns how many pixels that were. */
function close({ width, height, data }: Pixels, { mask }: View, hidden: number[], kinds: Uint8Array): number {
  const known = (i: number) => mask[i] !== 255 && mask[i] !== 1 || kinds[i] > 0;
  let open = hidden.filter((i) => !kinds[i]);
  const count = open.length;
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
  return count;
}
