import { describe, expect, test } from 'vitest';
import type { Painter } from '../../src/engine/best-fill';
import { AiUnavailable, type Pixels } from '../../src/engine/repair';
import { renderMask } from '../../src/masks/edits';
import { maskFor, splitMask } from '../../src/masks/regions';
import { covered, settle, viewOf, type View } from '../../src/video/background';
import { back, joined, STAY, type Move } from '../../src/video/motion';
import { SpotRepair, type SpotOptions } from '../../src/video/spot';
import { paint, type Paint } from '../fixtures/synthetic';

const W = 200, H = 140, whole = { x: 0, y: 0, width: W, height: H };
const box = (x0: number, y0: number, x1: number, y1: number) => ({ kind: 'box' as const, from: { x: x0, y: y0 }, to: { x: x1, y: y1 } });
const MARK = renderMask(W, H, [box(80, 50, 130, 80)]), NONE = renderMask(W, H, []);

/** Like the browser's own: its size is not copied by spreading, and a canvas takes nothing else. */
class Picture {
  readonly #size: [number, number];
  constructor(readonly data: Uint8ClampedArray, width: number, height: number) { this.#size = [width, height]; }
  get width() { return this.#size[0]; }
  get height() { return this.#size[1]; }
}

/** The parts of a canvas that the repair uses. */
function canvas(picture: Pixels) {
  const data = picture.data.slice();
  return {
    data,
    getImageData(x: number, y: number, width: number, height: number) {
      const out = this.createImageData(width, height);
      for (let row = 0; row < height; row++) out.data.set(data.subarray(((y + row) * W + x) * 4, ((y + row) * W + x + width) * 4), row * width * 4);
      return out;
    },
    createImageData: (width: number, height: number) => new Picture(new Uint8ClampedArray(width * height * 4), width, height),
    putImageData(image: Pixels, x: number, y: number, left: number, top: number, width: number, height: number) {
      if (!(image instanceof Picture)) throw new TypeError('Not an ImageData.');
      for (let row = top; row < top + height; row++) data.set(image.data.subarray((row * image.width + left) * 4, (row * image.width + left + width) * 4), ((y + row) * W + x + left) * 4);
    },
  };
}

interface Film { frames: number; at: (i: number) => Paint; move?: (i: number) => Move; cuts?: number[]; masks?: (i: number) => typeof MARK; options?: Partial<SpotOptions>; /** Whether the watermark can be seen in its box. */ see?: () => boolean }
/** Runs a repair over a film whose background is known. The mark is painted white. */
async function run({ frames, at, move = () => STAY, cuts = [], masks = () => MARK, options = {}, see = () => true }: Film) {
  const truth = Array.from({ length: frames }, (_, i) => paint(W, H, at(i))), all = { ...MARK, data: new Uint8Array(W * H) };
  for (let i = 0; i < frames; i++) masks(i).data.forEach((v, p) => { if (v) all.data[p] = 255; });
  const mark = { x: 80, y: 50, width: 50, height: 30 }, views: View[] = [], shown: Pixels[] = [];
  truth.forEach((full, i) => {
    const marked = { ...full, data: full.data.slice() }, mask = masks(i);
    mask.data.forEach((v, p) => { if (v && see()) marked.data.set([255, 255, 255], p * 4); });
    shown.push(marked);
    views.push(viewOf(marked, covered(maskFor(mask, whole, mark).data, W), i && !cuts.includes(i) ? views[i - 1] : null, i ? joined(move(i - 1), back(move(i))) : null));
  });
  views.forEach((view, i) => { let j = i; while (j < i + 5 && j + 1 < frames && !cuts.includes(j + 1)) j++; settle(view, { ...views[j] }); });
  const spot = new SpotRepair({ width: W, height: H }, { mark, area: whole }, { mode: 'fast', onFallback: () => {}, ...options }), out: Pixels[] = [], paintings: number[] = [];
  for (let i = 0; i < frames; i++) {
    const g = canvas(shown[i]);
    await spot.apply(g as unknown as OffscreenCanvasRenderingContext2D, masks(i), (d) => views[i + d] ?? null, cuts.includes(i));
    out.push({ width: W, height: H, data: g.data });
    paintings.push(spot.paintings);
  }
  return { truth, shown, out, paintings: spot.paintings, after: paintings };
}
const inside = ({ data }: Pixels) => [...data.subarray((65 * W + 105) * 4, (65 * W + 105) * 4 + 3)];
/** The average difference between two pictures in the middle of the mark. */
const apart = (a: Pixels, b: Pixels, dx = 0) => {
  let sum = 0;
  for (let y = 54; y < 76; y++) for (let x = 90; x < 120; x++) for (let c = 0; c < 3; c++) sum += Math.abs(a.data[(y * W + x) * 4 + c] - b.data[(y * W + x + dx) * 4 + c]);
  return sum / (22 * 30 * 3);
};

const noise = (x: number, y: number, seed: number) => { const v = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453; return v - Math.floor(v); };
const soft = (x: number, y: number, size: number, seed: number) => {
  const u = x / size, v = y / size, a = Math.floor(u), b = Math.floor(v), s = (t: number) => t * t * (3 - 2 * t), f = s(u - a), g = s(v - b);
  return (noise(a, b, seed) * (1 - f) + noise(a + 1, b, seed) * f) * (1 - g) + (noise(a, b + 1, seed) * (1 - f) + noise(a + 1, b + 1, seed) * f) * g;
};
const world = (seed = 0, light = 0): Paint => (x, y) => [0, 1, 2].map((c) => 30 + light + 90 * soft(x, y, 19, seed + c) + 50 * soft(x, y, 6, seed + 9 + c)).concat(255) as unknown as ReturnType<Paint>;
const grainy = (at: Paint, seed: number): Paint => (x, y) => at(x, y).map((v, c) => (c < 3 ? v + 8 * noise(x, y, seed + c * 50) - 4 : v)) as unknown as ReturnType<Paint>;
const moved = (at: Paint, [a, b, c, d, e, f]: Move): Paint => (x, y) => at(a * x + b * y + c, d * x + e * y + f);

describe('one mark through a whole video', () => {
  test('on a still background it is painted once and then stays the same', async () => {
    const { out, paintings } = await run({ frames: 12, at: (i) => grainy(world(), i * 7) });
    expect(paintings).toBe(1);
    for (const frame of out) { expect(Math.max(...inside(frame))).toBeLessThan(215); expect(apart(frame, out[0])).toBeLessThan(2); }
  });
  test('when the camera moves, the painting moves along instead of being made again', async () => {
    // Only 40 frames of 0.5 pixels: too little to see behind the mark, so most of it has to be painted.
    const move = (i: number): Move => [1, 0, i * 0.5, 0, 1, 0], { out, paintings } = await run({ frames: 24, at: (i) => moved(world(), move(i)), move });
    expect(paintings).toBeLessThan(4);
    for (let i = 2; i < 24; i += 2) expect(apart(out[i], out[i - 2], 1), `frame ${i}`).toBeLessThan(5);
  });
  describe('with the AI', () => {
    /** Paints plain green, and remembers how often it was asked. */
    const ai = () => { const sizes: number[] = [], painter: Painter = async (image, hole) => { sizes.push(hole.length); const n = hole.length; return image.map((v, i) => (hole[i % n] ? [40, 200, 40][Math.floor(i / n)] : v * 255)); }; return { sizes, painter }; };
    const still = (options: Partial<SpotOptions>, more: Partial<Film> = {}) => run({ frames: 60, at: (i) => grainy(world(), i * 7), options: { mode: 'best', ...options }, ...more });
    test('a calm second needs no more than two paintings', async () => {
      const { painter, sizes } = ai(), { out } = await still({ painter });
      expect(sizes.length).toBeLessThanOrEqual(3);
      for (let i = 1; i < 60; i++) expect(apart(out[i], out[i - 1]), `frame ${i}`).toBeLessThan(3);
    });
    test('a painting made ahead never crosses a scene cut, or the end of the mark', async () => {
      const other: Paint = () => [20, 30, 160, 255], { painter } = ai(), painted: number[] = [];
      const { out, shown } = await still({ painter }, { frames: 16, cuts: [8], at: (i) => (i < 8 ? world() : other), masks: (i) => (i < 13 ? MARK : NONE) });
      for (let i = 0; i < 16; i++) painted.push(inside(out[i])[1]);
      expect(Math.max(...painted.slice(0, 8)) - Math.min(...painted.slice(0, 8))).toBeLessThan(6);
      for (let i = 8; i < 13; i++) inside(out[i]).forEach((v, c) => expect(Math.abs(v - [20, 30, 160][c]), `frame ${i}`).toBeLessThan(6));
      for (let i = 13; i < 16; i++) expect(out[i].data).toEqual(shown[i].data);
    });
    test('two paintings that differ are never both seen', async () => {
      // The second painting is another colour. A mix of both would be neither.
      let n = 0;
      const painter: Painter = async (image, hole) => { const colour = n++ ? [200, 40, 40] : [40, 40, 200], N = hole.length; return image.map((v, i) => (hole[i % N] ? colour[Math.floor(i / N)] : v * 255)); };
      // The camera stands still while the picture turns into another one, so nothing real is found and the first painting stops fitting.
      const from = world(), to = world(5), at = (i: number): Paint => (x, y) => { const a = from(x, y), b = to(x, y), dark = x % 9 < 2 ? 60 : 0; return a.map((v, c) => v + (b[c] - v) * i / 39 - (c < 3 ? dark : 0)) as unknown as ReturnType<Paint>; };
      const { out } = await run({ frames: 40, at, options: { mode: 'best', painter } });
      expect(n).toBeGreaterThan(1);
      for (const [i, frame] of out.entries()) { const [r, , b] = inside(frame); expect(Math.abs(r - b), `frame ${i}`).toBeGreaterThan(60); }
    });
    test('when the AI stops working while it paints ahead, Fast mode does the rest', async () => {
      let n = 0;
      const why: AiUnavailable[] = [], painter: Painter = async (image, hole) => { if (n++) throw new AiUnavailable('device'); return ai().painter(image, hole, { width: 0, height: 0 }, {}); };
      const { out } = await still({ painter, onFallback: (e) => why.push(e) }, { frames: 8 });
      expect(why.length).toBeLessThanOrEqual(1);
      for (const frame of out) expect(Math.max(...inside(frame))).toBeLessThan(230);
    });
  });
  test('a box that is larger than its watermark changes nothing about that', async () => {
    const { paintings } = await run({ frames: 12, at: (i) => grainy(world(), i * 7), see: () => false });
    expect(paintings).toBe(1);
  });
  test('with a faster camera the real background comes back, and nothing is painted', async () => {
    const move = (i: number): Move => [1, 0, i * 4, 0, 1, i], { out, truth, paintings } = await run({ frames: 40, at: (i) => moved(world(), move(i)), move });
    expect(paintings).toBe(0);
    for (let i = 0; i < 40; i += 5) expect(apart(out[i], truth[i]), `frame ${i}`).toBeLessThan(5);
  });
  test('a slow fade is followed, without drifting away from the truth', async () => {
    const at = (i: number): Paint => (x, y) => [60 + i + x / 8, 90 + i, 80 + i * 0.5 + y / 8, 255], { out, truth } = await run({ frames: 41, at });
    for (const i of [0, 10, 25, 40]) expect(apart(out[i], truth[i])).toBeLessThan(4);
  });
  test('after a scene cut nothing of the old scene is left', async () => {
    const other: Paint = () => [20, 30, 160, 255], { out, after } = await run({ frames: 4, at: (i) => (i < 2 ? world() : other), cuts: [2] });
    expect(after).toEqual([1, 1, 2, 2]);
    inside(out[2]).forEach((v, c) => expect(Math.abs(v - [20, 30, 160][c])).toBeLessThan(4));
  });
  test('a change that no cut was seen for is noticed from the surroundings', async () => {
    const { after } = await run({ frames: 3, at: (i) => world(i === 2 ? 60 : 0) });
    expect(after).toEqual([1, 1, 2]);
  });
  test('unmarked pixels are never touched', async () => {
    const move = (i: number): Move => [1, 0, i * 3, 0, 1, 0], { out, shown } = await run({ frames: 5, at: (i) => moved(world(), move(i)), move });
    for (const [i, frame] of out.entries()) MARK.data.forEach((v, p) => { if (!v) for (let c = 0; c < 4; c++) if (frame.data[p * 4 + c] !== shown[i].data[p * 4 + c]) throw new Error(`frame ${i}, pixel ${p} changed`); });
  });
  test('a mark keeps its painting when another one starts next to it', async () => {
    const both = renderMask(W, H, [box(80, 50, 130, 80), box(20, 50, 46, 80)]), { out, after } = await run({ frames: 8, at: () => world(), masks: (i) => (i < 4 ? MARK : both) });
    expect(after).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(apart(out[7], out[3])).toBeLessThan(1);
    expect(splitMask(both)).toHaveLength(2);
  });
  test('frames without the mark are left alone', async () => {
    const { out, shown } = await run({ frames: 6, at: () => world(), masks: (i) => (i < 3 ? MARK : NONE) });
    for (const i of [3, 4, 5]) expect(out[i].data).toEqual(shown[i].data);
  });
  test('the AI is asked once for a still background', async () => {
    let asked = 0;
    const painter: Painter = async (image) => { asked++; return image.map((v) => v * 255); };
    await run({ frames: 6, at: (i) => grainy(world(), i), options: { mode: 'best', painter } });
    expect(asked).toBe(1);
  });
  test('when half of the picture changes, leftovers of the old painting do not guide the new one', async () => {
    const asked: number[] = [], painter: Painter = async (image, hole) => { asked.push(hole.reduce((n, v) => n + v, 0)); return image.map((v) => v * 255); };
    const one = grainy(world(), 1), other = grainy(world(0, 80), 1), half: Paint = (x, y) => (x < 105 ? one : other)(x, y);
    await run({ frames: 3, at: (i) => (i < 2 ? one : half), options: { mode: 'best', painter } });
    expect(asked).toHaveLength(2);
    expect(asked[1]).toBe(asked[0]);
  });
  test('when the AI fails, Fast mode finishes and it is reported once', async () => {
    let told = 0;
    const painter: Painter = async () => { throw new AiUnavailable('device'); };
    const { out } = await run({ frames: 6, at: (i) => grainy(world(i < 3 ? 0 : 60), i), cuts: [3], options: { mode: 'best', painter, onFallback: () => { told++; } } });
    expect(told).toBe(1);
    expect(Math.max(...inside(out[5]))).toBeLessThan(215);
  });
});
